// The mixing graph, built the same way on a live AudioContext and on an
// OfflineAudioContext (export), so what you hear is what you export.
// Costly stages (saturation, compression, chorus, reverb) are only wired in
// when they are used, which keeps phones and offline renders light.

import type { AudioData, ChannelSettings, FxReturns, InternalPluginInstance, MasterSettings, MixBus, Project, Track, TrackRole, TrackRouting } from '../../core/types';
import { wouldCycle } from '../../core/routing';
import { dbToGain } from '../../core/theory';
import { audibleTracks, stepSeconds } from '../../core/project';
import { automatedTracks } from '../../core/automation';
import { LruCache } from '../../core/lru';
import { makeImpulse } from '../dsp/impulse';
import { vinylize } from '../dsp/vinyl';
import { sharedAudioBuffer } from './buffers';
import { disconnectWhenEnded } from './disconnect';
import { planSync, type SyncSnapshot } from './sync-diff';
import {
  automationSegments, effectiveParamValue, insertLatencySamples, isInsertPlugin, type InsertPluginId,
} from '../plugins/realtime';
import {
  INSERT_PARAM_DEFAULTS, INSERT_WORKLET_PARAMS, createInsertNode,
  ensureInsertWorklet, insertWorkletReady,
} from '../plugins/worklet';
import { clamp } from '../../core/util';

/**
 * disconnect(cible) lève InvalidAccessError si la connexion
 * n'existe pas (spec) : les recâblages inf23 débranchent des
 * paires dont l'état dépend du câblage précédent, on tolère.
 */
function tryDisconnect(node: AudioNode, dest?: AudioNode): void {
  try {
    if (dest) node.disconnect(dest);
    else node.disconnect();
  } catch { /* paire déjà débranchée */ }
}

/** Poids mémoire d'un AudioData, en octets (échantillons float32). */
function audioBytes(data: AudioData): number {
  return data.channels.reduce((sum, channel) => sum + channel.length * 4, 0);
}

/** Niveau de crête d'une fenêtre d'analyseur, 0..1 (vu-mètres). */
export function peakLevel(buf: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
  return peak;
}

type Param = AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };

export function holdAt(p: AudioParam, t: number): void {
  const q = p as Param;
  if (typeof q.cancelAndHoldAtTime === 'function') q.cancelAndHoldAtTime(t);
  else p.cancelScheduledValues(t);
}

function setSmooth(p: AudioParam, v: number, ctx: BaseAudioContext, immediate: boolean): void {
  if (!Number.isFinite(v)) return;
  if (immediate || ctx instanceof OfflineAudioContext) {
    p.value = v;
    return;
  }
  const t = ctx.currentTime;
  p.cancelScheduledValues(t);
  p.setTargetAtTime(v, t, 0.02);
}

// Borné (audit P4) : la clé est le montant au millième, un drag de slider
// créait des centaines de courbes de 2 048 à 8 192 floats jamais relâchées.
// 96 entrées gardent largement les réglages en cours d'écoute.
const curves = new LruCache<string, Float32Array<ArrayBuffer>>({ maxEntries: 96 });

/**
 * Saturation tape mesurée (v4). Avant : tanh impair pur en parallèle
 * sans compensation — mesuré +19 % de gain à sat 0,15 et +27 % à 0,3
 * sur les signaux faibles, crête 0,9 → 1,02-1,05 avant limiteur :
 * surtout du niveau, écrasé ensuite par le limiteur. Maintenant :
 * - légère asymétrie (eps = 5 % de la quantité) : harmoniques paires
 *   de corps, zéro à silence exact, pente quasi unité à l'origine ;
 * - compensation du sec (tapeDryGain) : le corps monte, les crêtes
 *   restent ~unité, la glue dépend du niveau au lieu de pousser tout.
 * Fonctions pures exportées : la mesure avant/après est testable.
 */
export function tapeSample(x: number, amount: number): number {
  const a = Math.max(0, Math.min(1, amount));
  const k = 1 + a * 2;
  const eps = 0.05 * a;
  return (Math.tanh(k * (x + eps)) - Math.tanh(k * eps)) / k;
}

/** Part de la copie saturée parallèle selon la saturation demandée. */
export function tapeBlend(amount: number): number {
  const a = Math.max(0, Math.min(1, amount));
  return a > 0.001 ? 0.12 + a * 0.5 : 0;
}

/** Compensation du chemin sec : 1 - 0,72 × blend (crêtes <= unité). */
export function tapeDryGain(amount: number): number {
  return 1 - 0.72 * tapeBlend(amount);
}

/**
 * Attaque de la glue selon sa quantité (v9, mesuré v8) : à 30 ms
 * fixes, les transitoires shekere/kick afro-amapiano (glue
 * 0,50-0,54) passaient entières et mangeaient le budget limiteur
 * (punch 14-16 dB, loudness -16/-18 LUFS pour -12 visés). Glue
 * forte = attaque plus franche (plancher 12 ms, palette club
 * 15-16 ms documentée mais jamais appliquée) ; glue ≤0,45
 * (rap 0,35, flamenco 0,43, maqâm/raga ≤0,27) inchangée à 30 ms.
 */
export function glueAttackSec(glue: number): number {
  const g = Math.max(0, Math.min(1, glue));
  return g <= 0.45 ? 0.03 : Math.max(0.012, 0.03 - (g - 0.45) * 0.12);
}

/**
 * Release du limiteur selon la glue (v10, mesuré avant) : à 90 ms
 * fixes, l'amapiano (glue 0,50) s'arrêtait à -16,5 LUFS pour -12
 * visés avec un punch de 15 dB — le limiteur restait en réduction
 * entre les coups de log drum/shekeré au lieu de récupérer. Glue
 * forte (club afro/amapiano 0,50-0,54) = release plus courte
 * (plancher 55 ms, encore loin de la distorsion du grave) ; glue
 * ≤0,45 (rap/flamenco/maqâm/raga) inchangée à 90 ms.
 */
export function limiterReleaseSec(glue: number): number {
  const g = Math.max(0, Math.min(1, glue));
  return g <= 0.45 ? 0.09 : Math.max(0.055, 0.09 - (g - 0.45) * 0.35);
}

/**
 * Soft-clip pré-limiteur (v10) : le clipper prend les crêtes les
 * plus rapides sans mouvement d'attaque/release, le limiteur
 * derrière tient le plafond — pratique club documentée (1-2 dB
 * par étage plutôt que tout au limiteur). Scopé glue forte
 * (>0,45 : afro/amapiano) ; en dessous, courbe identité, le
 * chemin rap/flamenco/maqâm/raga est inchangé. Genou 4,6 dB
 * au-dessus du plafond, asymptote +5,8 : sous le genou le signal
 * passe intact (un projet club à drive bas n'est jamais touché),
 * seules les crêtes qui auraient mangé le budget limiteur sont
 * arrondies. Premier essai mesuré genou +2,2 : afrobeat +1,0 dB
 * RMS mais amapiano -0,25 (le corps tenu du log drum, drive +7,
 * était saturé en continu, pas seulement ses crêtes) — genou
 * relevé deux fois (essai +3,4 : amapiano encore -0,48 dB RMS vs avant, afro +0,69) pour ne prendre que le haut des transitoires.
 * Exporté (tests).
 */
/** Oversampling du clip final master : 'none' (v12, ringing 2x > plafond mesuré bulerías). Exporté (tests). */
export const FINAL_CLIP_OVERSAMPLE: OverSampleType = 'none';

/**
 * Garde true-peak v13 : passe-bas doux juste avant le clip final.
 * Mesuré sur le WAV bulerías v12 (plafond échantillon -2,0 tenu) :
 * true-peak PAR CANAL +0,88 dBTP (polyphase 4x et FFT 4x d'accord ;
 * le -0,62 du rapport v12 était une mesure mono qui sous-estimait).
 * L'excès inter-échantillon (+2,9 dB) vient du contenu HF des
 * palmas près de Nyquist : un tone à fs/4 cache jusqu'à 3 dB entre
 * échantillons (BS.1770, gazillionindustries.com/true-peak).
 * Simulation hors-ligne sur ce WAV : LP Butterworth 2e ordre
 * 16 kHz + re-clip au même plafond -> TP -0,98, RMS -0,01 dB ;
 * afro -0,84 -> -1,32, libre -0,42 -> -1,40, soleá -0,78 -> -1,48,
 * amapiano -1,02 -> -1,55, RMS tous à ±0,04 dB. L'air 6-14 kHz
 * (signature palmas/shaker) est préservé, seule l'extrême HF qui
 * reconstruit au-dessus du plafond est roulée — comme le filtre de
 * décimation d'un limiteur true-peak oversamplé, sans son ringing
 * au-dessus de l'asymptote (v12). Fréquence ~0,363 x fs (16 kHz à
 * 44,1 kHz, 17,4 à 48 kHz), plafonnée 17,5 kHz ; sous 40 kHz
 * v14 : 0,374 x fs (16,5 kHz à 44,1 kHz) — l'air palmas bulerías
 * reculait 1,5 -> 0,8 % en v13. Premier essai 17,0 kHz : air
 * bulerías inchangé 0,8 % (le coupe-bas 10 kHz posé par l'airCut
 * sur les palmas était le vrai verrou, exempté en v14) et TP
 * maqâm dégradé -0,78 -> -0,15 (riq près de Nyquist). 16,5 kHz
 * partage : simulation bulerías pré-garde air ~1,36 %, et le
 * plafond adaptatif (visée -2,6, compensation drive 50 %) tient
 * le TP sans regonfler les crêtes HF.
 * (rendus de mesure internes 22,05 kHz) le garde est neutre pour
 * ne pas fausser les mesures loudness/garde-fou. Exporté (tests).
 */
export function truePeakGuardHz(sampleRate: number): number {
  if (!Number.isFinite(sampleRate) || sampleRate < 40000) return 20000;
  return Math.round(Math.min(17500, sampleRate * 0.374));
}

export function preLimiterClip(glue: number, ceilingDb: number): {
  enabled: boolean; kneeDb: number; asymptoteDb: number;
} {
  const enabled = glue > 0.45;
  return { enabled, kneeDb: ceilingDb + 4.6, asymptoteDb: ceilingDb + 5.8 };
}

/** Échantillon master complet (sec compensé + copie saturée), hors LP 6,5 kHz. */
export function parallelTapeSample(x: number, amount: number): number {
  return tapeDryGain(amount) * x + tapeBlend(amount) * tapeSample(x, amount);
}

/**
 * Tape-like saturation for the master. The curve covers ±2 (fed at
 * half level): a hot bus bends instead of clipping.
 */
export function tapeCurve(amount: number): Float32Array<ArrayBuffer> {
  const key = `tape|${amount.toFixed(3)}`;
  let c = curves.get(key);
  if (!c) {
    const n = 4096;
    c = new Float32Array(new ArrayBuffer(n * 4));
    for (let i = 0; i < n; i++) {
      const x = ((i / (n - 1)) * 2 - 1) * 2;
      c[i] = tapeSample(x, amount);
    }
    curves.set(key, c);
  }
  return c;
}

/**
 * Pré-delay d'envoi reverb par rôle (v4, ms ajoutés au pré-delay du
 * retour partagé 52-64 ms) : le premier plan garde son attaque claire
 * devant la pièce, le fond fusionne avec elle. Cohérent avec
 * ROLE_DEPTH (effects-rack.ts) : send, passe-bas et pré-delay disent
 * la même distance. Un DelayNode par strip, coût négligeable Xiaomi.
 */
const DEPTH_PREDELAY_MS: Record<TrackRole, number> = {
  kick: 12, bass: 12, voice: 14, snare: 10, melody: 16, clap: 8,
  sample: 8, chops: 8, audio: 8, hat: 6, perc: 6, openhat: 4,
  arp: 7, cymbal: 4, counter: 6, chords: 4, fx: 2, pad: 0,
};

export function depthPredelayMs(role: TrackRole | undefined): number {
  return role ? DEPTH_PREDELAY_MS[role] : 0;
}

/**
 * Wow/flutter master très subtil (v4), seulement quand le projet
 * demande du lofi (lofi/boombap/phonk…) : profondeur bornée à
 * ~±3 cents de hauteur, jamais un effet gratuit sur les autres
 * genres. LFO master uniques, créés seulement si lofi > 0.
 */
export function wowFlutterDepth(lofi: number): {
  enabled: boolean; wowMs: number; flutterMs: number; wowHz: number; flutterHz: number; maxCents: number;
} {
  const amount = Math.max(0, Math.min(0.6, Number.isFinite(lofi) ? lofi : 0)) / 0.6;
  const wowMs = 0.22 * amount;
  const flutterMs = 0.025 * amount;
  const wowHz = 0.55;
  const flutterHz = 6.1;
  // déviation de hauteur max ≈ d(retard)/dt, en cents
  const dev = 2 * Math.PI * (wowHz * wowMs + flutterHz * flutterMs) / 1000;
  return {
    enabled: lofi > 0.02,
    wowMs, flutterMs, wowHz, flutterHz,
    maxCents: 1200 * Math.log2(1 + dev),
  };
}

/** tanh saturation curve, cached per amount (channel drive: it lifts the body and clips the peaks). */
/** Bit crusher: the signal rounded to fewer levels (16 bits at 0, 4 bits at 1). */
export function crushCurve(amount: number): Float32Array<ArrayBuffer> {
  const key = `crush|${amount.toFixed(3)}`;
  let c = curves.get(key);
  if (!c) {
    const n = 8192;
    c = new Float32Array(new ArrayBuffer(n * 4));
    const levels = Math.pow(2, 16 - Math.max(0, Math.min(1, amount)) * 12) / 2;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.round(x * levels) / levels;
    }
    curves.set(key, c);
  }
  return c;
}

export function driveCurve(amount: number, ceiling = 1): Float32Array<ArrayBuffer> {
  const key = `${amount.toFixed(3)}|${ceiling.toFixed(3)}`;
  let c = curves.get(key);
  if (!c) {
    const n = 2048;
    c = new Float32Array(new ArrayBuffer(n * 4));
    const k = 1 + amount * 10;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = (Math.tanh(x * k) / Math.tanh(k)) * ceiling;
    }
    curves.set(key, c);
  }
  return c;
}

/**
 * Soft clipper. The shaper is fed half the signal (its input is [-1, 1]),
 * so the curve covers [-2, 2]: unity below 80 % of the ceiling, then a
 * smooth bend that never goes past the ceiling.
 */
function clipCurve(ceiling: number, kneeRatio = 0.8): Float32Array<ArrayBuffer> {
  // inf15 : même cache LRU que tape/drive/crush — avant, chaque
  // graphe de mesure recalculait 3-5 courbes de 8192 tanh (clip,
  // clip2, pré-clip) alors que l'argument d'assignCurve est évalué
  // même quand la clé est déjà posée. Même tableau partagé, valeurs
  // au bit près (le moteur copie la courbe à l'assignation).
  const key = `clip|${ceiling.toFixed(6)}|${kneeRatio.toFixed(6)}`;
  let c = curves.get(key);
  if (!c) {
    const n = 8192;
    c = new Float32Array(new ArrayBuffer(n * 4));
    const knee = kneeRatio * ceiling;
    for (let i = 0; i < n; i++) {
      const x = ((i / (n - 1)) * 2 - 1) * 2;
      const a = Math.abs(x);
      let y = a;
      if (a > knee) y = knee + (ceiling - knee) * Math.tanh((a - knee) / (ceiling - knee));
      c[i] = Math.sign(x) * y;
    }
    curves.set(key, c);
  }
  return c;
}

/** Courbe identité sur [-2, 2] (pré-clip désactivé, jamais de null). */
let identityCurveCache: Float32Array<ArrayBuffer> | null = null;
function identityCurve(): Float32Array<ArrayBuffer> {
  if (!identityCurveCache) {
    const n = 8192;
    const c = new Float32Array(new ArrayBuffer(n * 4));
    for (let i = 0; i < n; i++) c[i] = ((i / (n - 1)) * 2 - 1) * 2;
    identityCurveCache = c;
  }
  return identityCurveCache;
}

/**
 * Pose une courbe sur un WaveShaper sans jamais la reposer à l'identique :
 * certains moteurs (rendu offline hors navigateur) refusent une seconde
 * assignation de `curve` sur le même nœud. Clé = identité du réglage ;
 * si le moteur refuse quand même un changement, l'ancienne courbe reste
 * (dégradation douce) au lieu d'un crash du rendu.
 */
const assignedCurves = new WeakMap<WaveShaperNode, string>();
export function assignCurve(node: WaveShaperNode, key: string, curve: Float32Array<ArrayBuffer> | null): void {
  if (assignedCurves.get(node) === key) return;
  try {
    node.curve = curve;
    assignedCurves.set(node, key);
  } catch {
    // moteur strict : la courbe déjà posée reste en place
  }
}

// Quelques variantes seulement (fréquence d'échantillonnage × quantité de
// lofi), mais borné comme les autres caches audio (audit P4).
const vinylCache = new LruCache<number, AudioData>({ maxEntries: 8, maxWeight: 32 * 1024 * 1024, weightOf: audioBytes });
function vinylNoise(sampleRate: number, amount: number): AudioData {
  const key = sampleRate * 10 + Math.round(amount * 4);
  let v = vinylCache.get(key);
  if (!v) {
    const n = sampleRate * 4;
    v = vinylize({ sampleRate, channels: [new Float32Array(n), new Float32Array(n)] }, { amount, seed: 11, width: 0.6 });
    vinylCache.set(key, v);
  }
  return v;
}

// 12 impulsions au plus (comme avant), et un plafond en octets : une
// reverb de 8 s en stéréo pèse ~2,8 Mo, le compte seul ne bornait pas assez.
const irCache = new LruCache<string, AudioData>({ maxEntries: 12, maxWeight: 64 * 1024 * 1024, weightOf: audioBytes });
function impulse(sampleRate: number, size: number, tone: number): AudioData {
  const key = `${sampleRate}|${size.toFixed(2)}|${tone.toFixed(2)}`;
  let ir = irCache.get(key);
  if (!ir) {
    ir = makeImpulse(sampleRate, size, tone);
    irCache.set(key, ir);
  }
  return ir;
}


/** Valeur d'un paramètre de plugin à un step (automation linéaire). */
export function pluginParamAt(inst: InternalPluginInstance, param: string, step = 0): number {
  // Verrou manuel inviolable : l'automation d'un paramètre verrouillé est gelée.
  return effectiveParamValue(inst, param, step);
}

/** Liaison paramètre plugin -> AudioParam, pour l'automation en rampes. */
export interface PluginBinding {
  inst: InternalPluginInstance;
  param: string;
  audioParam: AudioParam;
  transform: (value: number) => number;
  exponential?: boolean;
}

/**
 * Planifie l'automation plugin sur [from, to] en rampes AudioParam exactes
 * (points de rupture interpolés aux bornes). Même code live et offline :
 * l'export suit la courbe dessinée, pas un échantillon par fenêtre.
 * Les lanes de paramètres verrouillés sont ignorées (gel manuel).
 */
export function schedulePluginBindings(
  ctx: BaseAudioContext,
  bindings: PluginBinding[],
  from: number,
  to: number,
  toTime: (step: number) => number,
): void {
  for (const binding of bindings) {
    const { inst, param, audioParam, transform } = binding;
    if (inst.bypass || inst.locked.includes(param)) continue;
    if (!inst.automation.some((a) => a.param === param && a.points.length)) continue;
    const segments = automationSegments(inst, param, from, to);
    const t0 = Math.max(ctx.currentTime, toTime(from));
    holdAt(audioParam, t0);
    audioParam.setValueAtTime(transform(segments[0]!.value), t0);
    for (const segment of segments.slice(1)) {
      const t = Math.max(t0, toTime(segment.step));
      const value = transform(segment.value);
      if (binding.exponential && value > 0.01) audioParam.exponentialRampToValueAtTime(value, t);
      else audioParam.linearRampToValueAtTime(value, t);
    }
  }
}

/** Chaîne d'inserts AudioWorklet (gate/de-esser/restauration/pitch-formant). */
export class InsertChain {
  readonly input: GainNode;
  readonly output: GainNode;
  private nodes: AudioWorkletNode[] = [];
  private keys: string[] = [];
  constructor(private ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.input.connect(this.output);
  }
  /**
   * Aligne les nœuds sur les instances demandées. Sans worklet prêt, la
   * chaîne reste sèche (jamais silencieuse) et renvoie une map vide ;
   * MixGraph re-synchronise quand le module est chargé.
   */
  sync(instances: InternalPluginInstance[]): Map<InternalPluginInstance, AudioWorkletNode> {
    const desired = instances.filter((inst) => !inst.bypass && isInsertPlugin(inst.pluginId));
    const byInstance = new Map<InternalPluginInstance, AudioWorkletNode>();
    if (!desired.length || !insertWorkletReady(this.ctx)) {
      if (this.keys.length) this.rebuild([]);
      return byInstance;
    }
    const keys = desired.map((inst, i) => `${i}:${inst.pluginId}`);
    if (keys.join('|') !== this.keys.join('|')) this.rebuild(desired.map((inst) => inst.pluginId as InsertPluginId), keys);
    desired.forEach((inst, i) => byInstance.set(inst, this.nodes[i]!));
    return byInstance;
  }
  private rebuild(pluginIds: InsertPluginId[], keys: string[] = []): void {
    this.input.disconnect();
    for (const node of this.nodes) node.disconnect();
    this.nodes = pluginIds.map((id) => createInsertNode(this.ctx, id));
    this.keys = keys;
    let node: AudioNode = this.input;
    for (const insert of this.nodes) { node.connect(insert); node = insert; }
    node.connect(this.output);
  }
  dispose(): void {
    this.input.disconnect();
    for (const node of this.nodes) node.disconnect();
    this.output.disconnect();
    this.nodes = [];
    this.keys = [];
  }
}

/** Lie les paramètres d'un insert worklet (défauts registre si absents). */
export function bindInsertParams(
  bindings: PluginBinding[],
  inst: InternalPluginInstance,
  node: AudioWorkletNode,
): void {
  const pluginId = inst.pluginId as InsertPluginId;
  for (const param of INSERT_WORKLET_PARAMS[pluginId]) {
    const audioParam = node.parameters.get(param);
    if (!audioParam) continue;
    const fallback = INSERT_PARAM_DEFAULTS[pluginId][param] ?? 0;
    bindings.push({
      inst, param, audioParam,
      transform: (value) => (Number.isFinite(value) ? value : fallback),
      exponential: param === 'freq',
    });
  }
}

/**
 * Fabrique de bindings partagée par les chaînes piste et master :
 * priorité explicite vague 4 (un AudioParam partagé appartient au
 * PREMIER plugin attaché qui le réclame, les suivants sont ignorés et
 * le conflit journalisé), valeurs courantes appliquées sauf lanes
 * automatisées planifiées par le scheduler, verrous gelés.
 */
function createPluginBinder(c: BaseAudioContext, step: number, skipAutomated?: boolean) {
  const bindings: PluginBinding[] = [];
  const conflicts: string[] = [];
  const claimed = new Map<AudioParam, InternalPluginInstance>();
  const automated = (inst: InternalPluginInstance, param: string) =>
    !inst.locked.includes(param) && inst.automation.some((a) => a.param === param && a.points.length);
  const value = (inst: InternalPluginInstance, param: string, fallback: number) => {
    const v = pluginParamAt(inst, param, step);
    return Number.isFinite(v) ? v : fallback;
  };
  const bind = (
    inst: InternalPluginInstance, param: string, audioParam: AudioParam,
    transform: (value: number) => number, fallback: number, exponential = false,
  ) => {
    const owner = claimed.get(audioParam);
    if (owner && owner !== inst) {
      conflicts.push(`${inst.pluginId}.${param} ignoré : nœud déjà piloté par ${owner.pluginId} (premier attaché gagne)`);
      return;
    }
    claimed.set(audioParam, inst);
    bindings.push({ inst, param, audioParam, transform, exponential });
    if (!(skipAutomated && automated(inst, param))) {
      setSmooth(audioParam, transform(value(inst, param, fallback)), c, false);
    }
  };
  /** Lie un insert worklet et applique ses valeurs courantes. */
  const applyInsert = (inst: InternalPluginInstance, node: AudioWorkletNode) => {
    const before = bindings.length;
    bindInsertParams(bindings, inst, node);
    for (const binding of bindings.slice(before)) {
      if (!(skipAutomated && automated(inst, binding.param))) {
        const fallback = INSERT_PARAM_DEFAULTS[inst.pluginId as InsertPluginId][binding.param] ?? 0;
        setSmooth(binding.audioParam, binding.transform(value(inst, binding.param, fallback)), c, false);
      }
    }
  };
  return { bindings, conflicts, bind, applyInsert, value };
}

export class ChannelStrip {
  readonly input: GainNode;
  readonly duck: GainNode;
  readonly analyser: AnalyserNode;
  private hp: BiquadFilterNode;
  private low: BiquadFilterNode;
  private mid: BiquadFilterNode;
  private high: BiquadFilterNode;
  private shaper: WaveShaperNode;
  /** pré-gain automatisable devant le shaper (drive plugin en rampe) */
  private satIn: GainNode;
  private inserts: InsertChain;
  /** inserts post-fader (position 'post'), entre mute et sortie */
  private postInserts: InsertChain;
  /** sortie routable (master ou bus) */
  private outputNode: GainNode;
  private sendGains = new Map<string, GainNode>();
  private sendKey = '';
  private outputDest: AudioNode | null = null;
  routing: TrackRouting | undefined;
  private pluginBindings: PluginBinding[] = [];
  private lastSettings: ChannelSettings | null = null;
  private lastAudible = true;
  private comp: DynamicsCompressorNode;
  private makeup: GainNode;
  private lp: BiquadFilterNode;
  private chorusWet: GainNode | null = null;
  private chorusLfo: OscillatorNode | null = null;
  private side: GainNode | null = null;
  private sideLfo: OscillatorNode | null = null;
  private phaserWet: GainNode | null = null;
  private phaserLfo: OscillatorNode | null = null;
  private flangerWet: GainNode | null = null;
  private flangerLfo: OscillatorNode | null = null;
  private crusher: WaveShaperNode | null = null;
  private lastCrush = -1;
  private wiredCrush = false;
  private pan: StereoPannerNode;
  private fader: GainNode;
  /** drawn automation: a low-pass, a pan and a gain after the fader (neutral when no curve is drawn) */
  private autoFilter: BiquadFilterNode;
  private autoPan: StereoPannerNode;
  private autoGain: GainNode;
  private autoRev: GainNode;
  private autoDel: GainNode;
  private muteGain: GainNode;
  private sendRev: GainNode;
  private sendDel: GainNode;
  /** pré-delay d'envoi reverb par rôle (profondeur v4) */
  private revPredelay: DelayNode;
  private depthPredelaySec = 0;
  /** gains de sortie DÉDIÉS par plugin (output) : plus de conflit partagé */
  private satGain: GainNode;
  private excGain: GainNode;
  private modGain: GainNode;
  private chorusFbL: GainNode | null = null;
  private chorusFbR: GainNode | null = null;
  private sideHp: BiquadFilterNode | null = null;
  private sidePan: StereoPannerNode | null = null;
  private dynEq: { bp: BiquadFilterNode; comp: DynamicsCompressorNode; inv: GainNode } | null = null;
  /** conflits de nœuds résolus par priorité explicite (premier attaché gagne) */
  lastPluginConflicts: string[] = [];
  /** compensation de latence des inserts (PDC) : retarde cette piste
   *  pour l'aligner sur la piste la plus lente du projet */
  private compDelay: DelayNode;
  private chorusDepthL: GainNode | null = null;
  private chorusDepthR: GainNode | null = null;
  /** destinations des envois + état de câblage (inf21, voir wireSends) */
  private revDest: AudioNode;
  private delDest: AudioNode;
  private revWired = true;
  private delWired = true;
  private revPlugin = false;
  private delPlugin = false;
  sidechainAttackSec = 0.004;
  sidechainReleaseSec: number | null = null;
  private lastDrive = -1;
  private wiredDrive = false;
  private wiredComp = false;
  private wiredEqLow = true;
  private wiredEqMid = true;
  private wiredEqHigh = true;
  /** plugin exciter présent : il pilote la bande high (inf22) */
  private exciterPlugin = false;
  /** plugin comp/transient : il pilote le makeup (inf23) */
  private compPlugin = false;
  /** lane d'automation dessinée sur cette piste (inf23, voir rewireTail) */
  private automationActive = true;
  private wiredMakeup = true;
  private tailKey = 'auto';
  private wired = false;
  sidechain = 0;
  reverbSend = 0;

  constructor(private ctx: BaseAudioContext, master: AudioNode, reverb: AudioNode, delay: AudioNode) {
    const c = ctx;
    this.revDest = reverb;
    this.delDest = delay;
    this.input = c.createGain();
    this.hp = c.createBiquadFilter();
    this.hp.type = 'highpass';
    this.hp.Q.value = 0.7;
    this.low = c.createBiquadFilter();
    this.low.type = 'lowshelf';
    this.low.frequency.value = 110;
    this.mid = c.createBiquadFilter();
    this.mid.type = 'peaking';
    this.mid.frequency.value = 1100;
    this.mid.Q.value = 0.8;
    this.high = c.createBiquadFilter();
    this.high.type = 'highshelf';
    this.high.frequency.value = 7000;
    this.shaper = c.createWaveShaper();
    this.satIn = c.createGain();
    this.inserts = new InsertChain(c);
    this.postInserts = new InsertChain(c);
    this.outputNode = c.createGain();
    this.comp = c.createDynamicsCompressor();
    this.comp.attack.value = 0.006;
    this.comp.release.value = 0.14;
    this.comp.knee.value = 6;
    this.makeup = c.createGain();
    this.lp = c.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.Q.value = 0.7;
    this.duck = c.createGain();
    this.pan = c.createStereoPanner();
    this.fader = c.createGain();
    this.autoFilter = c.createBiquadFilter();
    this.autoFilter.type = 'lowpass';
    this.autoFilter.Q.value = 0.9;
    this.autoFilter.frequency.value = 20000;
    this.autoPan = c.createStereoPanner();
    this.autoGain = c.createGain();
    this.autoRev = c.createGain();
    this.autoDel = c.createGain();
    this.muteGain = c.createGain();
    this.analyser = c.createAnalyser();
    this.analyser.fftSize = 512;
    this.sendRev = c.createGain();
    this.sendDel = c.createGain();
    this.revPredelay = c.createDelay(0.05);
    this.revPredelay.delayTime.value = 0;
    this.satGain = c.createGain();
    this.excGain = c.createGain();
    this.modGain = c.createGain();
    this.compDelay = c.createDelay(0.25);
    this.compDelay.delayTime.value = 0;

    this.inserts.output.connect(this.duck);
    this.duck.connect(this.pan);
    this.pan.connect(this.fader);
    // the curves act after the fader, so the sends follow a fade like the dry sound
    this.fader.connect(this.autoFilter).connect(this.autoPan).connect(this.autoGain).connect(this.muteGain);
    // sortie plugin + compensation de latence avant master ET envois :
    // le sec et ses retours restent alignés entre pistes
    this.muteGain.connect(this.postInserts.input);
    this.postInserts.output.connect(this.satGain).connect(this.excGain).connect(this.modGain).connect(this.compDelay);
    this.compDelay.connect(this.outputNode);
    this.outputNode.connect(master);
    this.outputDest = master;
    if (!(ctx instanceof OfflineAudioContext)) this.compDelay.connect(this.analyser);
    // drawn send curves (delay throws, reverb swells) multiply the mixed sends
    this.compDelay.connect(this.autoRev).connect(this.sendRev).connect(this.revPredelay).connect(reverb);
    this.compDelay.connect(this.autoDel).connect(this.sendDel).connect(delay);
  }

  /** Sortie routée : master ou entrée d'un bus (groupe/aux). */
  setOutput(dest: AudioNode): void {
    if (this.outputDest === dest) return;
    this.outputNode.disconnect();
    this.outputNode.connect(dest);
    this.outputDest = dest;
  }

  /**
   * Envois multiples vers des bus : pré-fader (tap au duck, avant pan/
   * fader) ou post-fader (tap après compensation). Réconciliés par clé :
   * aucun recâblage si rien n'a changé.
   */
  setSends(sends: Array<{ busId: string; level: number; preFader: boolean; dest: AudioNode }>): void {
    const key = sends.map((x) => `${x.busId}:${x.level.toFixed(3)}:${x.preFader ? 'pre' : 'post'}`).join('|');
    if (key === this.sendKey) return;
    this.sendKey = key;
    for (const g of this.sendGains.values()) g.disconnect();
    this.sendGains.clear();
    for (const send of sends) {
      const g = this.ctx.createGain();
      g.gain.value = Math.max(0, Math.min(1.5, send.level));
      (send.preFader ? this.duck : this.compDelay).connect(g);
      g.connect(send.dest);
      this.sendGains.set(`${send.busId}:${send.preFader ? 'pre' : 'post'}`, g);
    }
  }

  /** The audio parameter a drawn curve moves. */
  automation(param: 'volume' | 'pan' | 'filter' | 'reverb' | 'delay'): AudioParam {
    switch (param) {
      case 'volume':
        return this.autoGain.gain;
      case 'pan':
        return this.autoPan.pan;
      case 'reverb':
        return this.autoRev.gain;
      case 'delay':
        return this.autoDel.gain;
      default:
        return this.autoFilter.frequency;
    }
  }

  /** Back to neutral (no curve), from time t. */
  resetAutomation(t: number): void {
    for (const [p, v] of [[this.autoGain.gain, 1], [this.autoPan.pan, 0], [this.autoFilter.frequency, 20000], [this.autoRev.gain, 1], [this.autoDel.gain, 1]] as Array<[AudioParam, number]>) {
      p.cancelScheduledValues(t);
      p.setValueAtTime(v, t);
    }
  }

  /**
   * inf22 : bandes EQ à gain exactement 0 dB débranchées hors ligne.
   * Un shelf/peaking à 0 dB a des coefficients b = a : identité
   * mathématique, mais le biquad traitait chaque échantillon de
   * chaque fenêtre de mesure (3 bandes × chaque strip, souvent à 0
   * sur les pistes générées). `high` reste câblé si un plugin
   * exciter le pilote. En live la chaîne reste complète (un gain
   * relevé en cours de lecture ne recâble rien).
   */
  private eqWanted(s: ChannelSettings): { low: boolean; mid: boolean; high: boolean } {
    if (!(this.ctx instanceof OfflineAudioContext)) return { low: true, mid: true, high: true };
    const bypass = s.fxBypass === true;
    return {
      low: !bypass && s.eqLow !== 0,
      mid: !bypass && s.eqMid !== 0,
      high: this.exciterPlugin || (!bypass && s.eqHigh !== 0),
    };
  }

  private rewire(drive: boolean, comp: boolean, crush: boolean): void {
    const eq = this.lastSettings
      ? this.eqWanted(this.lastSettings)
      : { low: true, mid: true, high: true };
    // inf23 : makeup à gain exactement 1 débranché hors ligne
    // (identité exacte ; un plugin comp/transient le pilote et
    // force le câblage). Le lp highCut 20 kHz RESTE câblé : son
    // retrait déplaçait le true-peak de 0,11-0,13 dB au bench
    // inf23 (résonance HF des strips kick/snare/clap/bass).
    // Live : chaîne complète.
    const s = this.lastSettings;
    const offline = this.ctx instanceof OfflineAudioContext;
    const makeup = !offline || this.compPlugin || !s
      || dbToGain(s.comp * 6 - s.drive * 3 + (s.transient ?? 0) * 1.5) !== 1;
    if (this.wired && drive === this.wiredDrive && comp === this.wiredComp && crush === this.wiredCrush
      && eq.low === this.wiredEqLow && eq.mid === this.wiredEqMid && eq.high === this.wiredEqHigh
      && makeup === this.wiredMakeup) return;
    for (const n of [this.input, this.hp, this.low, this.mid, this.high, this.satIn, this.shaper, this.comp, this.makeup, this.lp]) n.disconnect();
    this.crusher?.disconnect();
    const chain: AudioNode[] = [this.input, this.hp];
    if (eq.low) chain.push(this.low);
    if (eq.mid) chain.push(this.mid);
    if (eq.high) chain.push(this.high);
    if (drive) chain.push(this.satIn, this.shaper);
    if (crush) {
      if (!this.crusher) this.crusher = this.ctx.createWaveShaper();
      chain.push(this.crusher);
    }
    if (comp) chain.push(this.comp);
    if (makeup) chain.push(this.makeup);
    chain.push(this.lp);
    chain.push(this.inserts.input);
    for (let i = 0; i < chain.length - 1; i++) chain[i].connect(chain[i + 1]);
    this.wired = true;
    this.wiredDrive = drive;
    this.wiredComp = comp;
    this.wiredCrush = crush;
    this.wiredEqLow = eq.low;
    this.wiredEqMid = eq.mid;
    this.wiredEqHigh = eq.high;
    this.wiredMakeup = makeup;
  }

  /**
   * Queue de strip débranchée hors ligne quand elle est neutre
   * (inf23) : sans lane d'automation dessinée sur la piste, le trio
   * autoFilter LP 20 kHz / autoPan / autoGain + les gains
   * autoRev/autoDel des envois — 3 biquads/panners/gains traversés
   * par chaque échantillon de chaque fenêtre de mesure alors que
   * rien ne les pilote (le scheduler ne les écrit que si une lane
   * existe). Équivalence mesurée au bench inf23. Le pan du mixer
   * reste toujours câblé, même au centre : sur un signal mono
   * (kick/snare/bass) le StereoPanner centre convertit en stéréo
   * à 0,707/canal — le retirer avec l'autoPan remontait ces
   * pistes de +3 dB/canal (mesuré +0,41 LUFS fenêtre milieu au
   * bench, rejeté). En live la chaîne reste complète (une lane
   * dessinée en lecture ne recâble rien). Déconnexions ciblées :
   * compDelay porte aussi sortie et envois bus.
   */
  private rewireTail(): void {
    const offline = this.ctx instanceof OfflineAudioContext;
    const auto = !offline || this.automationActive;
    const key = auto ? 'auto' : '-';
    if (key === this.tailKey) return;
    this.tailKey = key;
    this.fader.disconnect();
    this.autoFilter.disconnect();
    this.autoPan.disconnect();
    this.autoGain.disconnect();
    this.autoRev.disconnect();
    this.autoDel.disconnect();
    tryDisconnect(this.compDelay, this.sendRev);
    tryDisconnect(this.compDelay, this.sendDel);
    if (auto) {
      this.fader.connect(this.autoFilter).connect(this.autoPan).connect(this.autoGain).connect(this.muteGain);
      this.compDelay.connect(this.autoRev).connect(this.sendRev);
      this.compDelay.connect(this.autoDel).connect(this.sendDel);
    } else {
      // autoFilter reste câblé : sa résonance HF par piste
      // participe au true-peak (retrait mesuré TP 0,18-0,28 dB
      // au bench inf23, rejeté) ; autoPan/autoGain/autoRev/
      // autoDel neutres partent.
      this.fader.connect(this.autoFilter).connect(this.muteGain);
      this.compDelay.connect(this.sendRev);
      this.compDelay.connect(this.sendDel);
    }
  }

  /** Lane d'automation dessinée présente (MixGraph.sync, inf23). */
  setAutomationActive(active: boolean): void {
    if (active === this.automationActive) return;
    this.automationActive = active;
    this.rewireTail();
  }

  /** Six all-pass stages swept by a slow LFO, mixed with the dry signal: moving notches. */
  private ensurePhaser(): GainNode {
    if (this.phaserWet) return this.phaserWet;
    const c = this.ctx;
    this.phaserLfo = c.createOscillator();
    this.phaserLfo.frequency.value = 0.27;
    const depth = c.createGain();
    depth.gain.value = 700;
    this.phaserLfo.connect(depth);
    let node: AudioNode = this.duck;
    for (let i = 0; i < 6; i++) {
      const ap = c.createBiquadFilter();
      ap.type = 'allpass';
      ap.frequency.value = 900 * Math.pow(1.35, i);
      ap.Q.value = 0.6;
      depth.connect(ap.frequency);
      node.connect(ap);
      node = ap;
    }
    this.phaserLfo.start();
    this.phaserWet = c.createGain();
    this.phaserWet.gain.value = 0;
    node.connect(this.phaserWet).connect(this.fader);
    return this.phaserWet;
  }

  private ensureFlanger(): GainNode {
    if (this.flangerWet) return this.flangerWet;
    const c = this.ctx;
    const delay = c.createDelay(0.02);
    delay.delayTime.value = 0.0035;
    this.flangerLfo = c.createOscillator();
    this.flangerLfo.frequency.value = 0.35;
    const depth = c.createGain();
    depth.gain.value = 0.0018;
    this.flangerLfo.connect(depth).connect(delay.delayTime);
    this.flangerLfo.start();
    const feedback = c.createGain();
    feedback.gain.value = 0.32;
    this.flangerWet = c.createGain();
    this.flangerWet.gain.value = 0;
    this.duck.connect(delay);
    delay.connect(feedback).connect(delay);
    delay.connect(this.flangerWet).connect(this.fader);
    return this.flangerWet;
  }

  private ensureChorus(): GainNode {
    if (this.chorusWet) return this.chorusWet;
    const c = this.ctx;
    const dl = c.createDelay(0.05);
    const dr = c.createDelay(0.05);
    dl.delayTime.value = 0.012;
    dr.delayTime.value = 0.016;
    this.chorusLfo = c.createOscillator();
    this.chorusLfo.frequency.value = 0.7;
    const depthL = c.createGain();
    const depthR = c.createGain();
    depthL.gain.value = 0.0025;
    depthR.gain.value = -0.0025;
    this.chorusDepthL = depthL;
    this.chorusDepthR = depthR;
    this.chorusLfo.connect(depthL).connect(dl.delayTime);
    this.chorusLfo.connect(depthR).connect(dr.delayTime);
    this.chorusLfo.start();
    const pl = c.createStereoPanner();
    const pr = c.createStereoPanner();
    pl.pan.value = -1;
    pr.pan.value = 1;
    this.chorusWet = c.createGain();
    this.chorusWet.gain.value = 0;
    this.chorusFbL = c.createGain();
    this.chorusFbR = c.createGain();
    this.chorusFbL.gain.value = 0;
    this.chorusFbR.gain.value = 0;
    dl.connect(this.chorusFbL).connect(dl);
    dr.connect(this.chorusFbR).connect(dr);
    this.duck.connect(dl).connect(pl).connect(this.chorusWet);
    this.duck.connect(dr).connect(pr).connect(this.chorusWet);
    this.chorusWet.connect(this.fader);
    return this.chorusWet;
  }

  /**
   * Width without phase trouble: a delayed, high-passed copy goes to the left
   * and, inverted, to the right. It cancels when summed to mono; the lows stay centred.
   */
  private ensureSide(): GainNode {
    if (this.side) return this.side;
    const c = this.ctx;
    const dl = c.createDelay(0.05);
    dl.delayTime.value = 0.0137;
    // the delay drifts slowly (±1.2 ms): no fixed comb colours the sound
    this.sideLfo = c.createOscillator();
    this.sideLfo.frequency.value = 0.21;
    const depth = c.createGain();
    depth.gain.value = 0.0012;
    this.sideLfo.connect(depth).connect(dl.delayTime);
    this.sideLfo.start();
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 250;
    hp.Q.value = 0.6;
    this.sideHp = hp;
    this.side = c.createGain();
    this.side.gain.value = 0;
    const invert = c.createGain();
    invert.gain.value = -1;
    const merge = c.createChannelMerger(2);
    this.sidePan = c.createStereoPanner();
    this.duck.connect(dl).connect(hp).connect(this.side);
    this.side.connect(merge, 0, 0);
    this.side.connect(invert).connect(merge, 0, 1);
    merge.connect(this.sidePan).connect(this.fader);
    return this.side;
  }

  /**
   * Dynamic-EQ RÉEL (vague 4) : chemin parallèle bande -> compresseur ->
   * réinjection signée. Le seuil pilote le compresseur de bande : la
   * bande ne bouge que quand le signal dépasse le seuil (live + export,
   * même graphe). Nœuds dédiés : le mid EQ du mixer reste libre.
   */
  private ensureDynEq(): { bp: BiquadFilterNode; comp: DynamicsCompressorNode; inv: GainNode } {
    if (this.dynEq) return this.dynEq;
    const c = this.ctx;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 300;
    bp.Q.value = 1.2;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -24;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.12;
    comp.knee.value = 6;
    const inv = c.createGain();
    inv.gain.value = 0;
    this.duck.connect(bp).connect(comp).connect(inv).connect(this.fader);
    this.dynEq = { bp, comp, inv };
    return this.dynEq;
  }

  apply(s: ChannelSettings, audible: boolean, immediate = false): void {
    this.lastSettings = s;
    this.lastAudible = audible;
    const c = this.ctx;
    const bypass = s.fxBypass === true;
    const crush = bypass ? 0 : s.crush ?? 0;
    this.rewire(!bypass && s.drive > 0.001, !bypass && s.comp > 0.001, crush > 0.001);
    if (crush > 0.001 && Math.abs(crush - this.lastCrush) > 0.001) {
      assignCurve(this.crusher!, `crush|${crush.toFixed(3)}`, crushCurve(crush));
      this.lastCrush = crush;
    }
    setSmooth(this.hp.frequency, Math.max(10, s.lowCut), c, immediate);
    setSmooth(this.lp.frequency, Math.min(20000, Math.max(200, s.highCut)), c, immediate);
    setSmooth(this.low.gain, bypass ? 0 : s.eqLow, c, immediate);
    setSmooth(this.mid.gain, bypass ? 0 : s.eqMid, c, immediate);
    setSmooth(this.high.gain, bypass ? 0 : s.eqHigh, c, immediate);
    if (Math.abs(s.drive - this.lastDrive) > 0.001) {
      this.satIn.gain.value = 1;
      assignCurve(this.shaper, `drive|${(s.drive * 0.65).toFixed(3)}`, s.drive > 0.001 ? driveCurve(s.drive * 0.65) : null);
      this.shaper.oversample = s.drive > 0.001 ? '2x' : 'none';
      this.lastDrive = s.drive;
    }
    const transient = bypass ? 0 : s.transient ?? 0;
    setSmooth(this.comp.threshold, -s.comp * 32, c, immediate);
    setSmooth(this.comp.ratio, 1 + s.comp * 7, c, immediate);
    setSmooth(this.comp.attack, Math.max(0.001, 0.006 - transient * 0.004), c, immediate);
    setSmooth(this.makeup.gain, dbToGain(s.comp * 6 - s.drive * 3 + transient * 1.5), c, immediate);
    if (s.chorus > 0.001 || this.chorusWet) setSmooth(this.ensureChorus().gain, bypass ? 0 : s.chorus * 0.55, c, immediate);
    const width = bypass ? 0 : s.width ?? 0;
    if (width > 0.001 || this.side) setSmooth(this.ensureSide().gain, width * 0.7, c, immediate);
    const phaser = bypass ? 0 : s.phaser ?? 0;
    if (phaser > 0.001 || this.phaserWet) setSmooth(this.ensurePhaser().gain, phaser * 0.8, c, immediate);
    const flanger = bypass ? 0 : s.flanger ?? 0;
    if (flanger > 0.001 || this.flangerWet) setSmooth(this.ensureFlanger().gain, flanger * 0.5, c, immediate);
    setSmooth(this.pan.pan, Math.max(-1, Math.min(1, s.pan)), c, immediate);
    setSmooth(this.fader.gain, s.volume <= -59 ? 0 : dbToGain(s.volume), c, immediate);
    setSmooth(this.muteGain.gain, audible ? 1 : 0, c, immediate);
    setSmooth(this.sendRev.gain, bypass ? 0 : s.reverb, c, immediate);
    setSmooth(this.sendDel.gain, bypass ? 0 : s.delay, c, immediate);
    this.sidechain = bypass ? 0 : s.sidechain;
    this.reverbSend = audible && !bypass ? s.reverb : 0;
    this.rewireTail();
    this.wireSends();
  }

  /**
   * Envois reverb/delay débranchés hors ligne quand ils ne peuvent
   * porter aucun signal (inf21) : envoi mixer à 0 (ou fxBypass, ou
   * piste inaudible — le mute est avant l'envoi) et pas de plugin
   * reverb/delay qui pilote l'envoi. Avant, chaque rendu de mesure
   * payait le pré-delay + les gains d'envoi de chaque piste et
   * alimentait les retours partagés en silence (convolver, boucle
   * delay) — les solos kick/basse mesuraient une reverb muette.
   * Hors ligne seulement : état initial nul, sortie strictement
   * identique ; en live on ne coupe jamais une queue en vol.
   * La lane d'automation reverb/delay multiplie AVANT le gain
   * d'envoi : à envoi 0 elle ne peut rien créer.
   */
  private wireSends(): void {
    if (!(this.ctx instanceof OfflineAudioContext)) return;
    const s = this.lastSettings;
    const live = !!s && this.lastAudible && !s.fxBypass;
    const wantRev = this.revPlugin || (live && s.reverb > 0.001);
    const wantDel = this.delPlugin || (live && s.delay > 0.001);
    if (wantRev !== this.revWired) {
      if (wantRev) {
        this.sendRev.connect(this.revPredelay);
        this.revPredelay.connect(this.revDest);
      } else {
        this.sendRev.disconnect();
        this.revPredelay.disconnect();
      }
      this.revWired = wantRev;
    }
    if (wantDel !== this.delWired) {
      if (wantDel) this.sendDel.connect(this.delDest);
      else this.sendDel.disconnect();
      this.delWired = wantDel;
    }
  }

  /**
   * Branche les effets internes de la piste sur les nœuds temps réel du strip
   * (même graphe live/offline). Gate/de-esser/restauration/pitch-formant
   * passent par l'AudioWorklet (insert entre le low-pass et le duck) ;
   * les autres familles pilotent les nœuds natifs du strip. Chaque paramètre
   * automatisable devient une PluginBinding : schedulePluginAutomation en
   * fait des rampes exactes. Bypass = aucun effet ; détacher un plugin
   * restaure les réglages du mixer. Verrous : valeur manuelle gelée.
   */
  applyPlugins(
    instances: InternalPluginInstance[] | undefined,
    step = 0,
    opts: { skipAutomated?: boolean } = {},
  ): void {
    const c = this.ctx;
    const list = (instances ?? []).filter((inst) => !inst.bypass);
    const has = (id: string) => list.some((inst) => inst.pluginId === id);
    this.revPlugin = has('reverb');
    this.delPlugin = has('delay');
    this.exciterPlugin = has('exciter');
    this.compPlugin = has('compressor') || has('transient');
    const insertNodes = new Map([
      ...this.inserts.sync(list.filter((inst) => inst.position !== 'post')),
      ...this.postInserts.sync(list.filter((inst) => inst.position === 'post')),
    ]);
    const { bindings, conflicts, bind, applyInsert, value } =
      createPluginBinder(c, step, opts.skipAutomated);
    for (const inst of list) {
      const v = (param: string, fallback: number) => value(inst, param, fallback);
      const insertNode = insertNodes.get(inst);
      if (insertNode) {
        applyInsert(inst, insertNode);
        continue;
      }
      switch (inst.pluginId) {
        case 'dynamic-eq': {
          const dyn = this.ensureDynEq();
          bind(inst, 'freq', dyn.bp.frequency, (x) => clamp(x, 40, 16000), 300, true);
          bind(inst, 'q', dyn.bp.Q, (x) => clamp(x, 0.3, 12), 1.2);
          bind(inst, 'threshold', dyn.comp.threshold, (x) => clamp(x, -60, 0), -24);
          bind(inst, 'gain', dyn.inv.gain, (x) => clamp(x, -18, 18) / 20, -3);
          break;
        }
        case 'compressor':
          this.rewire(this.wiredDrive, true, this.wiredCrush);
          bind(inst, 'threshold', this.comp.threshold, (x) => clamp(x, -60, 0), -16);
          bind(inst, 'ratio', this.comp.ratio, (x) => clamp(x, 1, 20), 3);
          bind(inst, 'attack', this.comp.attack, (x) => clamp(x / 1000, 0.0001, 0.5), 18);
          bind(inst, 'release', this.comp.release, (x) => clamp(x / 1000, 0.01, 1), 180);
          bind(inst, 'makeup', this.makeup.gain, (x) => dbToGain(clamp(x, 0, 24)), 2);
          break;
        case 'saturation': {
          const mix = clamp(v('mix', 0.3), 0, 1);
          const drive = clamp(v('drive', 0.3), 0, 1);
          this.rewire(true, this.wiredComp, this.wiredCrush);
          assignCurve(this.shaper, 'drive|0.550', driveCurve(0.55));
          this.shaper.oversample = '4x';
          this.lastDrive = -1; // le mixer reprendra la main au détachement
          bind(inst, 'drive', this.satIn.gain, (x) => 0.25 + clamp(x, 0, 1) * mix * 2.2, 0.3);
          bind(inst, 'mix', this.satIn.gain, (x) => 0.25 + drive * clamp(x, 0, 1) * 2.2, 0.3);
          bind(inst, 'tone', this.lp.frequency, (x) => 800 * Math.pow(18000 / 800, clamp(x, 0, 1)), 0.5, true);
          bind(inst, 'output', this.satGain.gain, (x) => dbToGain(clamp(x, -24, 12)), 0);
          break;
        }
        case 'exciter': {
          const excMix = clamp(v('mix', 0.3), 0, 1);
          const excAmount = clamp(v('amount', 0.25), 0, 1);
          bind(inst, 'freq', this.high.frequency, (x) => clamp(x, 2000, 16000), 8000, true);
          bind(inst, 'amount', this.high.gain, (x) => clamp(x, 0, 1) * 6 * excMix, 0.25);
          bind(inst, 'mix', this.high.gain, (x) => excAmount * 6 * clamp(x, 0, 1), 0.3);
          bind(inst, 'output', this.excGain.gain, (x) => dbToGain(clamp(x, -24, 12)), 0);
          break;
        }
        case 'modulation':
          bind(inst, 'mix', this.ensureChorus().gain, (x) => clamp(x, 0, 1) * 0.8, 0.3);
          if (this.chorusLfo) bind(inst, 'rate', this.chorusLfo.frequency, (x) => clamp(x, 0.01, 8), 0.3, true);
          if (this.chorusDepthL) bind(inst, 'depth', this.chorusDepthL.gain, (x) => clamp(x, 0, 1) * 0.006, 0.4);
          if (this.chorusDepthR) bind(inst, 'depth', this.chorusDepthR.gain, (x) => -clamp(x, 0, 1) * 0.006, 0.4);
          if (this.chorusFbL) bind(inst, 'feedback', this.chorusFbL.gain, (x) => clamp(x, 0, 0.85), 0.25);
          if (this.chorusFbR) bind(inst, 'feedback', this.chorusFbR.gain, (x) => clamp(x, 0, 0.85), 0.25);
          bind(inst, 'output', this.modGain.gain, (x) => dbToGain(clamp(x, -24, 12)), 0);
          break;
        case 'spatial': {
          bind(inst, 'width', this.ensureSide().gain, (x) => clamp(x - 0.5, 0, 1.5) * 0.6, 1);
          if (this.sideHp) bind(inst, 'monoBelow', this.sideHp.frequency, (x) => clamp(x, 40, 500), 130, true);
          if (this.sidePan) bind(inst, 'rotation', this.sidePan.pan, (x) => clamp(x / 45, -1, 1) * 0.7, 0);
          break;
        }
        case 'transient':
          bind(inst, 'attack', this.comp.attack, (x) => clamp(0.006 - x * 0.004, 0.0005, 0.05), 0.25);
          if (has('compressor')) {
            // priorité explicite : le compresseur garde seuil/release,
            // le transient ne garde que l'attaque (journalisé)
            conflicts.push('transient.sustain/sensitivity ignorés : compresseur présent (il garde seuil et release)');
          } else {
            bind(inst, 'sustain', this.comp.release, (x) => clamp(0.14 + x * 0.3, 0.02, 0.8), -0.1);
            bind(inst, 'sensitivity', this.comp.threshold, (x) => -6 - clamp(x, 0, 1) * 30, 0.55);
          }
          break;
        case 'sidechain':
          this.sidechain = clamp(Math.abs(v('amountDb', -5)) / 24, 0, 1);
          this.sidechainAttackSec = clamp(v('attack', 4), 0.1, 100) / 1000;
          this.sidechainReleaseSec = clamp(v('release', 160), 10, 800) / 1000;
          break;
        case 'reverb':
          bind(inst, 'mix', this.sendRev.gain, (x) => clamp(x, 0, 1), 0.3);
          this.reverbSend = clamp(v('mix', 0.3), 0, 1);
          break;
        case 'delay':
          bind(inst, 'mix', this.sendDel.gain, (x) => clamp(x, 0, 1), 0.3);
          break;
        case 'mastering':
          conflicts.push('mastering sur une piste ignoré : il ne vit que sur le bus master (matrice piste/master)');
          break;
        default:
          break; // instruments : joués par le scheduler (voices.ts), pas d'insert
      }
    }
    // Détachement : sans le plugin, le mixer reprend exactement ses valeurs.
    const s = this.lastSettings;
    if (s) {
      if (!has('dynamic-eq') && this.dynEq) {
        setSmooth(this.dynEq.inv.gain, 0, c, false);
      }
      if (!has('exciter')) {
        setSmooth(this.high.frequency, 7000, c, false);
        setSmooth(this.high.gain, s.fxBypass ? 0 : s.eqHigh, c, false);
      }
      if (!has('compressor') && !has('transient')) {
        setSmooth(this.comp.threshold, -s.comp * 32, c, false);
        setSmooth(this.comp.ratio, 1 + s.comp * 7, c, false);
        setSmooth(this.comp.attack, Math.max(0.001, 0.006 - (s.transient ?? 0) * 0.004), c, false);
        setSmooth(this.comp.release, 0.14, c, false);
        setSmooth(this.makeup.gain, dbToGain(s.comp * 6 - s.drive * 3 + (s.transient ?? 0) * 1.5), c, false);
      }
      if (!has('saturation')) {
        this.satIn.gain.value = 1;
        setSmooth(this.lp.frequency, Math.min(20000, Math.max(200, s.highCut)), c, false);
      }
      if (!has('saturation')) setSmooth(this.satGain.gain, 1, c, false);
      if (!has('exciter')) setSmooth(this.excGain.gain, 1, c, false);
      if (!has('modulation')) {
        setSmooth(this.modGain.gain, 1, c, false);
        if (this.chorusFbL) setSmooth(this.chorusFbL.gain, 0, c, false);
        if (this.chorusFbR) setSmooth(this.chorusFbR.gain, 0, c, false);
      }
      if (!has('spatial')) {
        if (this.sideHp) setSmooth(this.sideHp.frequency, 250, c, false);
        if (this.sidePan) setSmooth(this.sidePan.pan, 0, c, false);
      }
      if (!has('sidechain')) { this.sidechainAttackSec = 0.004; this.sidechainReleaseSec = null; }
      if (!has('reverb')) {
        setSmooth(this.sendRev.gain, s.fxBypass ? 0 : s.reverb, c, false);
        this.reverbSend = this.lastAudible && !s.fxBypass ? s.reverb : 0;
      }
      if (!has('delay')) setSmooth(this.sendDel.gain, s.fxBypass ? 0 : s.delay, c, false);
      if (!has('sidechain')) this.sidechain = s.fxBypass ? 0 : s.sidechain;
      if (!has('spatial') && this.side) setSmooth(this.side.gain, (s.fxBypass ? 0 : s.width ?? 0) * 0.7, c, false);
      if (!has('modulation') && this.chorusWet) setSmooth(this.chorusWet.gain, s.fxBypass ? 0 : s.chorus * 0.55, c, false);
    }
    // inf22 : l'exciter (ou son absence) décide du câblage de la
    // bande high hors ligne — recâblage seulement si l'état change.
    if (this.wired) this.rewire(this.wiredDrive, this.wiredComp, this.wiredCrush);
    this.wireSends();
    this.pluginBindings = bindings;
    this.lastPluginConflicts = conflicts;
  }

  /** Automation plugin en rampes exactes sur [from, to] (live + offline). */
  schedulePluginAutomation(
    instances: InternalPluginInstance[] | undefined,
    from: number,
    to: number,
    toTime: (step: number) => number,
  ): void {
    if (!instances?.length) return;
    this.applyPlugins(instances, from, { skipAutomated: true });
    schedulePluginBindings(this.ctx, this.pluginBindings, from, to, toTime);
  }

  /** Ducks the channel at time t (sidechain from the kick). */
  duckAt(t: number, releaseSec: number, amount?: number): void {
    const depth = amount ?? this.sidechain;
    if (depth <= 0.001) return;
    const g = this.duck.gain;
    g.setTargetAtTime(1 - depth * 0.9, t, Math.max(0.0005, this.sidechainAttackSec / 3));
    g.setTargetAtTime(1, t + 0.03, (this.sidechainReleaseSec ?? releaseSec) / 3);
  }

  /** Pré-delay d'envoi reverb selon le rôle (profondeur v4, live = export). */
  setDepthPredelay(role: TrackRole | undefined): void {
    const seconds = depthPredelayMs(role) / 1000;
    if (Math.abs(seconds - this.depthPredelaySec) < 1e-6) return;
    this.depthPredelaySec = seconds;
    setSmooth(this.revPredelay.delayTime, seconds, this.ctx, false);
  }

  /** Compensation de latence (PDC) en échantillons, bornée à 0,25 s. */
  setLatencyCompensation(samples: number): void {
    const seconds = Math.max(0, Math.min(0.25, samples / this.ctx.sampleRate));
    if (Math.abs(this.compDelay.delayTime.value - seconds) > 1e-6) {
      this.compDelay.delayTime.value = seconds;
    }
  }

  resetDuck(): void {
    const g = this.duck.gain;
    g.cancelScheduledValues(0);
    g.value = 1;
  }

  /** Peak level of the last few milliseconds, 0..1. */
  level(buf: Float32Array<ArrayBuffer>): number {
    this.analyser.getFloatTimeDomainData(buf);
    return peakLevel(buf);
  }

  dispose(): void {
    for (const lfo of [this.chorusLfo, this.sideLfo, this.phaserLfo, this.flangerLfo]) {
      try {
        lfo?.stop();
      } catch {
        /* already stopped */
      }
    }
    this.inserts.dispose();
    this.postInserts.dispose();
    for (const g of this.sendGains.values()) g.disconnect();
    this.outputNode.disconnect();
    this.muteGain.disconnect();
    this.input.disconnect();
  }
}

export class MasterBus {
  readonly input: GainNode;
  readonly analyser: AnalyserNode;
  readonly output: GainNode;
  /**
   * Gain de coupure anti-clic (pause/reprise/stop depuis pause), entre le
   * soft-clip et le volume : le moteur le rampe en ~12 ms sans jamais
   * toucher au volume du projet. Neutre (1) en lecture et en export.
   */
  readonly gate: GainNode;
  readonly sweep: BiquadFilterNode;
  /**
   * Plafond de confort HearingGuard (point 7) : atténuation après le
   * volume, avant l'analyseur et la sortie — le niveau mesuré est donc
   * celui réellement entendu. Neutre (1) par défaut et en export.
   */
  readonly comfort: GainNode;
  private glue: DynamicsCompressorNode;
  private glueMakeup: GainNode;
  private low: BiquadFilterNode;
  private lowMid: BiquadFilterNode;
  private presence: BiquadFilterNode;
  private high: BiquadFilterNode;
  private sat: WaveShaperNode;
  /** halves the signal into the tape curve, which covers ±2 (+6 dBFS): a hot bus bends instead of clipping */
  private satIn: GainNode;
  private lofiLp: BiquadFilterNode;
  private widthLL: GainNode;
  private widthLR: GainNode;
  private widthRL: GainNode;
  private widthRR: GainNode;
  private pre: GainNode;
  /** soft-clip pré-limiteur club (v10, identité hors glue forte) */
  private preClipIn: GainNode;
  private preClip: WaveShaperNode;
  private lastPreClip = '';
  private limiter: DynamicsCompressorNode;
  /** garde true-peak : LP 16,5 kHz ENTRE les deux clips finaux (v14) */
  private tpGuard: BiquadFilterNode;
  private clipIn: GainNode;
  private clip: WaveShaperNode;
  private clip2In: GainNode;
  private clip2: WaveShaperNode;
  private vinylGain: GainNode;
  private vinylSource: AudioBufferSourceNode | null = null;
  /** automation master dessinée : filtre/pan/gain après le limiteur */
  private autoFilter: BiquadFilterNode;
  private autoPan: StereoPannerNode;
  private autoGain: GainNode;
  private lastSat = -1;
  /** copie saturée parallèle câblée (inf21, voir setSatWired) */
  private satWired = true;
  /** inf22 : façade glue/EQ câblée (voir rewireFront) */
  private frontTail: AudioNode;
  private frontKey = '';
  private gluePlugin = false;
  private exciterPlugin = false;
  private lastCeiling = 99;
  private inserts: InsertChain;
  private pluginBindings: PluginBinding[] = [];
  private lastMaster: MasterSettings | null = null;
  private satTone: BiquadFilterNode;
  private satBlend: GainNode;
  /** compensation du sec de la saturation parallèle (glue mesurée v4) */
  private satDry: GainNode;
  private satOut: GainNode;
  /** wow/flutter master (lofi seulement, créé paresseusement) */
  private wowDelay: DelayNode | null = null;
  private wowDepthGain: GainNode | null = null;
  private flutterDepthGain: GainNode | null = null;
  private wowWired = false;
  private excOut: GainNode;
  private dynEq: { bp: BiquadFilterNode; comp: DynamicsCompressorNode; inv: GainNode } | null = null;
  lastPluginConflicts: string[] = [];
  private lofi = 0;
  /** entrées du crossover mono<120 Hz (recâblage milieu inf23) */
  private crossHp: BiquadFilterNode | null = null;
  private crossLp: BiquadFilterNode | null = null;
  /** lane d'automation master dessinée (MixGraph.sync, inf23) */
  private automationActive = true;
  private midKey = '';
  private tailKey = 'auto';

  constructor(private ctx: BaseAudioContext, destination: AudioNode) {
    const c = ctx;
    this.input = c.createGain();
    this.glue = c.createDynamicsCompressor();
    // 30 ms: the kick and snare attacks pass before the glue reacts (punch kept)
    this.glue.attack.value = 0.03;
    this.glue.release.value = 0.2;
    this.glue.knee.value = 10;
    this.glueMakeup = c.createGain();
    this.low = c.createBiquadFilter();
    this.low.type = 'lowshelf';
    this.low.frequency.value = 90;
    this.high = c.createBiquadFilter();
    this.high.type = 'highshelf';
    this.high.frequency.value = 9000;
    this.lowMid = c.createBiquadFilter();
    this.lowMid.type = 'peaking';
    this.lowMid.frequency.value = 350;
    this.lowMid.Q.value = 0.8;
    this.presence = c.createBiquadFilter();
    this.presence.type = 'peaking';
    this.presence.frequency.value = 3000;
    this.presence.Q.value = 0.8;
    this.sat = c.createWaveShaper();
    this.satIn = c.createGain();
    this.satTone = c.createBiquadFilter();
    this.satTone.type = 'lowpass';
    // saturation master PARALLÈLE passe-bas ~6,5 kHz : le sec garde son
    // air, la copie saturée apporte le corps sans dureté métallique
    this.satTone.frequency.value = 6500;
    this.satOut = c.createGain();
    this.satBlend = c.createGain();
    this.satBlend.gain.value = 0;
    this.satDry = c.createGain();
    this.satDry.gain.value = 1;
    this.excOut = c.createGain();
    this.sweep = c.createBiquadFilter();
    this.sweep.type = 'lowpass';
    this.sweep.frequency.value = 20000;
    this.sweep.Q.value = 0.9;
    this.lofiLp = c.createBiquadFilter();
    this.lofiLp.type = 'lowpass';
    this.lofiLp.frequency.value = 20000;
    const split = c.createChannelSplitter(2);
    const merge = c.createChannelMerger(2);
    this.widthLL = c.createGain();
    this.widthLR = c.createGain();
    this.widthRL = c.createGain();
    this.widthRR = c.createGain();
    this.pre = c.createGain();
    this.preClipIn = c.createGain();
    this.preClipIn.gain.value = 0.5;
    this.preClip = c.createWaveShaper();
    this.preClip.oversample = '2x';
    this.limiter = c.createDynamicsCompressor();
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.001;
    this.limiter.release.value = 0.09;
    this.tpGuard = c.createBiquadFilter();
    this.tpGuard.type = 'lowpass';
    this.tpGuard.frequency.value = truePeakGuardHz(c.sampleRate);
    this.tpGuard.Q.value = 0.707;
    this.clipIn = c.createGain();
    this.clipIn.gain.value = 0.5;
    this.clip = c.createWaveShaper();
    // v12 : PAS d'oversampling sur le clip final. En 2x, les filtres
    // d'interpolation/décimation sonnent après la courbe et repassent
    // au-dessus de l'asymptote : crête mesurée -0,4 dBTP pour un
    // plafond -1,4 sur le hook bulerías (palmas brillantes, drive
    // faible, limiteur à peine engagé), 0,00 dBFS sur le morceau ;
    // soleá/libre -0,88/-0,89, afro -1,05, amapiano/rap au plafond.
    // Le genou est doux (80 % du plafond, tanh) : l'aliasing du clip
    // sans oversampling reste sous les harmoniques du pré-clip 2x,
    // qui lui est avant le limiteur (son ringing est rattrapé ici).
    // Plafond échantillon tenu exactement ; la marge -1,4 couvre
    // l'inter-échantillon résiduel (cible -1 dBTP). v13 : elle ne
    // suffisait pas (bulerías +0,88 dBTP par canal mesuré) — le
    // passe-bas tpGuard juste avant ce clip roule l'extrême HF qui
    // reconstruit entre échantillons, et autoMaster vérifie le
    // true-peak mesuré du hook à 44,1 kHz (plafond adaptatif).
    this.clip.oversample = FINAL_CLIP_OVERSAMPLE;
    // v14 : le clip régénère l'extrême HF qu'il écrête (riq maqâm :
    // échantillons alternés ±0,68, TP -0,15 pour plafond -2,9,
    // garde pré-clip impuissante). La garde passe donc APRÈS le
    // clip, suivie d'un second clip au même plafond qui rattrape
    // le dépassement échantillon du filtre. Simulation sur le WAV
    // maqâm v14 : LP16,5k post-clip + re-clip -> TP -2,3, RMS
    // inchangé, air 2,1 -> 2,0 % ; bulerías air 1,4 % préservé.
    this.clip2In = c.createGain();
    this.clip2In.gain.value = 0.5;
    this.clip2 = c.createWaveShaper();
    this.clip2.oversample = FINAL_CLIP_OVERSAMPLE;
    this.gate = c.createGain();
    this.autoFilter = c.createBiquadFilter();
    this.autoFilter.type = 'lowpass';
    this.autoFilter.frequency.value = 20000;
    this.autoPan = c.createStereoPanner();
    this.autoGain = c.createGain();
    this.output = c.createGain();
    this.comfort = c.createGain();
    this.analyser = c.createAnalyser();
    this.analyser.fftSize = 2048;
    this.vinylGain = c.createGain();
    this.vinylGain.gain.value = 0;

    this.input.connect(this.glue).connect(this.glueMakeup).connect(this.low).connect(this.lowMid).connect(this.presence).connect(this.high);
    // sec compensé + saturation parallèle (pilotés par apply/applyPlugins)
    this.frontTail = this.high;
    this.high.connect(this.satDry).connect(this.sweep);
    this.high.connect(this.satIn).connect(this.sat).connect(this.satTone).connect(this.satBlend).connect(this.sweep);
    this.sweep.connect(this.lofiLp);
    // mono sous 120 Hz (crossover Linkwitz-Riley 2×12 dB/oct) : la largeur
    // ne s'applique qu'au-dessus, le grave reste centré et mono-compatible
    const hp1 = c.createBiquadFilter(); hp1.type = 'highpass'; hp1.frequency.value = 120; hp1.Q.value = 0.707;
    this.crossHp = hp1;
    const hp2 = c.createBiquadFilter(); hp2.type = 'highpass'; hp2.frequency.value = 120; hp2.Q.value = 0.707;
    const lp1 = c.createBiquadFilter(); lp1.type = 'lowpass'; lp1.frequency.value = 120; lp1.Q.value = 0.707;
    this.crossLp = lp1;
    const lp2 = c.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = 120; lp2.Q.value = 0.707;
    this.lofiLp.connect(hp1).connect(hp2).connect(split);
    const splitLow = c.createChannelSplitter(2);
    this.lofiLp.connect(lp1).connect(lp2).connect(splitLow);
    const monoL = c.createGain(); monoL.gain.value = 0.5;
    const monoR = c.createGain(); monoR.gain.value = 0.5;
    splitLow.connect(monoL, 0);
    splitLow.connect(monoR, 1);
    monoL.connect(merge, 0, 0); monoL.connect(merge, 0, 1);
    monoR.connect(merge, 0, 0); monoR.connect(merge, 0, 1);
    split.connect(this.widthLL, 0);
    split.connect(this.widthLR, 0);
    split.connect(this.widthRL, 1);
    split.connect(this.widthRR, 1);
    this.widthLL.connect(merge, 0, 0);
    this.widthRL.connect(merge, 0, 0);
    this.widthRR.connect(merge, 0, 1);
    this.widthLR.connect(merge, 0, 1);
    merge.connect(this.pre);
    this.vinylGain.connect(this.pre);
    this.inserts = new InsertChain(c);
    this.pre.connect(this.satOut).connect(this.excOut).connect(this.inserts.input);
    this.inserts.output.connect(this.preClipIn).connect(this.preClip).connect(this.limiter);
    // v12 : le clip final est le DERNIER étage avant le volume de
    // sortie. Avant, il était avant gate/autoFilter(20 kHz, Q 0,9)/
    // autoPan/autoGain : la résonance du passe-bas d'automation et
    // les gains d'automation repassaient au-dessus du plafond
    // (bulerías morceau crête 0,97 pour plafond -1,4 malgré le clip
    // sans oversampling, afro -1,15, amapiano -1,20 pour -1,8).
    // Ici, crête échantillon <= plafond quoi qu'il arrive en amont ;
    // seul le volume master de Lorenzo (après) peut dépasser, c'est
    // son réglage explicite.
    this.limiter.connect(this.gate)
      .connect(this.autoFilter).connect(this.autoPan).connect(this.autoGain)
      .connect(this.clipIn).connect(this.clip).connect(this.tpGuard).connect(this.clip2In).connect(this.clip2).connect(this.output);
    this.output.connect(this.comfort);
    if (!(ctx instanceof OfflineAudioContext)) this.comfort.connect(this.analyser);
    this.comfort.connect(destination);
  }

  /** Plafond de confort en dB d'atténuation (≤0), rampe douce anti-clic. */
  setComfortCapDb(db: number | null): void {
    const gain = db === null ? 1 : Math.pow(10, Math.min(0, Math.max(-24, db)) / 20);
    const t = this.ctx.currentTime;
    this.comfort.gain.cancelScheduledValues(t);
    this.comfort.gain.setTargetAtTime(gain, t, 0.05);
  }

  apply(m: MasterSettings, immediate = false): void {
    this.lastMaster = m;
    const c = this.ctx;
    setSmooth(this.glue.threshold, -m.glue * 22, c, immediate);
    setSmooth(this.glue.ratio, 1 + m.glue * 2.5, c, immediate);
    setSmooth(this.glue.attack, glueAttackSec(m.glue), c, immediate);
    setSmooth(this.glueMakeup.gain, dbToGain(m.glue * 6.5), c, immediate);
    setSmooth(this.low.gain, m.eqLow, c, immediate);
    setSmooth(this.lowMid.gain, m.eqLowMid ?? 0, c, immediate);
    setSmooth(this.lowMid.frequency, Math.max(120, Math.min(600, m.eqLowMidFreq ?? 350)), c, immediate);
    setSmooth(this.presence.gain, m.eqPresence ?? 0, c, immediate);
    setSmooth(this.high.gain, m.eqHigh, c, immediate);
    if (Math.abs(m.saturation - this.lastSat) > 0.001) {
      assignCurve(this.sat, `tape|${m.saturation.toFixed(3)}`, m.saturation > 0.001 ? tapeCurve(m.saturation) : null);
      this.sat.oversample = m.saturation > 0.001 ? '2x' : 'none';
      this.satIn.gain.value = m.saturation > 0.001 ? 0.5 : 1;
      // copie parallèle douce + sec compensé (glue mesurée v4)
      this.satBlend.gain.value = tapeBlend(m.saturation);
      setSmooth(this.satDry.gain, tapeDryGain(m.saturation), c, immediate);
      this.setSatWired(m.saturation > 0.001);
      this.lastSat = m.saturation;
    }
    setSmooth(this.lofiLp.frequency, m.lofi > 0.001 ? 16000 - m.lofi * 11500 : 20000, c, immediate);
    this.applyWow(m.lofi, immediate);
    const w = Math.max(0, Math.min(2, m.width));
    setSmooth(this.widthLL.gain, (1 + w) / 2, c, immediate);
    setSmooth(this.widthRR.gain, (1 + w) / 2, c, immediate);
    setSmooth(this.widthLR.gain, (1 - w) / 2, c, immediate);
    setSmooth(this.widthRL.gain, (1 - w) / 2, c, immediate);
    setSmooth(this.pre.gain, dbToGain(m.drive), c, immediate);
    const ceiling = Math.max(-12, Math.min(0, m.ceiling));
    setSmooth(this.limiter.threshold, ceiling - 2, c, immediate);
    setSmooth(this.limiter.release, limiterReleaseSec(m.glue), c, immediate);
    const pc = preLimiterClip(m.glue, ceiling);
    const pcKey = pc.enabled ? `preclip|${ceiling.toFixed(3)}` : 'preclip|off';
    if (pcKey !== this.lastPreClip) {
      assignCurve(this.preClip, pcKey, pc.enabled
        ? clipCurve(dbToGain(pc.asymptoteDb), dbToGain(pc.kneeDb) / dbToGain(pc.asymptoteDb))
        : identityCurve());
      // inf21 : hors glue forte le pré-clip est une identité — il
      // payait quand même l'oversampling 2x (filtres d'interpolation
      // sur chaque échantillon de chaque rendu de mesure, glue
      // trap 0,35 comprise). Identité sans oversampling = identité
      // mathématique exacte jusqu'à |x|=2 (entrée halée), là où le
      // 2x colorait l'extrême HF ; écart mesuré au bench inf21.
      this.preClip.oversample = pc.enabled ? '2x' : 'none';
      this.lastPreClip = pcKey;
    }
    if (ceiling !== this.lastCeiling) {
      assignCurve(this.clip, `clip|${ceiling.toFixed(3)}`, clipCurve(dbToGain(ceiling)));
      assignCurve(this.clip2, `clip|${ceiling.toFixed(3)}`, clipCurve(dbToGain(ceiling)));
      this.lastCeiling = ceiling;
    }
    // v23 : trim de livraison post-limiteur (voir MasterSettings.
    // trimDb) additionné au volume d'écoute, borné ±3 dB moteur —
    // le mastering le borne à ±1,5, le volume de Lorenzo reste le sien.
    const trimDb = Math.max(-3, Math.min(3, m.trimDb ?? 0));
    setSmooth(this.output.gain, dbToGain(m.volume + trimDb), c, immediate);
    this.lofi = m.lofi;
    this.rewireFront();
    this.rewireMid();
  }

  /**
   * Recâblage du milieu master (inf23) : insertion du wow lofi
   * entre sweep et lofiLp, tête du blend saturation. Sweep et
   * lofiLp LP 20 kHz restent toujours câblés : leur retrait
   * déplaçait le true-peak de ±0,16 à 0,26 dB au bench inf23
   * (résonances HF en cascade pré-limiteur) — rejeté.
   */
  private rewireMid(): void {
    if (!this.crossHp || !this.crossLp) return;
    const key = `${this.wowWired}|${this.satWired}`;
    if (key === this.midKey) return;
    this.midKey = key;
    this.satDry.disconnect();
    this.satBlend.disconnect();
    this.sweep.disconnect();
    this.wowDelay?.disconnect();
    this.lofiLp.disconnect();
    if (this.wowWired && this.wowDelay) {
      this.sweep.connect(this.wowDelay).connect(this.lofiLp);
    } else {
      this.sweep.connect(this.lofiLp);
    }
    this.lofiLp.connect(this.crossHp);
    this.lofiLp.connect(this.crossLp);
    this.satDry.connect(this.sweep);
    if (this.satWired) this.satBlend.connect(this.sweep);
  }

  /**
   * Queue master neutre débranchée hors ligne (inf23) : gate
   * (pause live, gain 1 en rendu) + autoPan (identité sur le
   * signal stéréo du crossover) / autoGain sans lane
   * d'automation master dessinée — le scheduler ne les écrit
   * que si une lane existe. L'autoFilter LP 20 kHz RESTE câblé :
   * sa résonance HF post-limiteur participe au true-peak livré
   * (retrait mesuré TP ±0,16/0,26 dB au bench, rejeté).
   * Live : chaîne complète.
   */
  private rewireTail(): void {
    const auto = !(this.ctx instanceof OfflineAudioContext) || this.automationActive;
    const key = auto ? 'auto' : '-';
    if (key === this.tailKey) return;
    this.tailKey = key;
    this.limiter.disconnect();
    this.gate.disconnect();
    this.autoFilter.disconnect();
    this.autoPan.disconnect();
    this.autoGain.disconnect();
    if (auto) {
      this.limiter.connect(this.gate).connect(this.autoFilter)
        .connect(this.autoPan).connect(this.autoGain).connect(this.clipIn);
    } else {
      this.limiter.connect(this.autoFilter).connect(this.clipIn);
    }
  }

  /** Lane d'automation master dessinée présente (MixGraph.sync, inf23). */
  setAutomationActive(active: boolean): void {
    if (active === this.automationActive) return;
    this.automationActive = active;
    this.rewireTail();
  }

  /**
   * Téléphone-instrument : inclinaison live → filtre + pan master
   * (autoFilter/autoPan, après le limiteur). null = neutre (20 kHz, centre).
   * Si une automation master dessinée joue, le scheduler la réécrit :
   * elle prime, c'est voulu et dit dans l'UI.
   */
  liveTilt(filter01: number | null, pan: number): void {
    const t = this.ctx.currentTime;
    const freq = filter01 === null
      ? 20000
      : 240 * Math.pow(20000 / 240, Math.max(0, Math.min(1, filter01)));
    this.autoFilter.frequency.setTargetAtTime(freq, t, 0.045);
    this.autoPan.pan.setTargetAtTime(
      filter01 === null ? 0 : Math.max(-1, Math.min(1, pan)) * 0.7, t, 0.045);
  }

  /**
   * Wow/flutter master (v4) : retard modulé inséré entre sweep et
   * lofiLp seulement quand le projet demande du lofi ; sinon le chemin
   * est exactement celui d'avant (aucune latence ajoutée aux autres
   * genres). Profondeur bornée ~±3 cents (wowFlutterDepth).
   */
  private applyWow(lofi: number, immediate: boolean): void {
    const depth = wowFlutterDepth(lofi);
    if (!depth.enabled) {
      if (this.wowWired) {
        this.wowWired = false;
        this.rewireMid();
      }
      return;
    }
    const c = this.ctx;
    // contexte partiel (tests/mocks sans createDelay) : pas de wow,
    // jamais un crash du master pour un caractère analogique
    if (typeof c.createDelay !== 'function' || typeof c.createOscillator !== 'function') return;
    if (!this.wowDelay) {
      this.wowDelay = c.createDelay(0.01);
      this.wowDelay.delayTime.value = 0.0012;
      const wowLfo = c.createOscillator();
      wowLfo.frequency.value = depth.wowHz;
      this.wowDepthGain = c.createGain();
      wowLfo.connect(this.wowDepthGain).connect(this.wowDelay.delayTime);
      const flutterLfo = c.createOscillator();
      flutterLfo.frequency.value = depth.flutterHz;
      this.flutterDepthGain = c.createGain();
      flutterLfo.connect(this.flutterDepthGain).connect(this.wowDelay.delayTime);
      wowLfo.start();
      flutterLfo.start();
    }
    if (!this.wowWired) {
      this.wowWired = true;
      this.rewireMid();
    }
    if (this.wowDepthGain) setSmooth(this.wowDepthGain.gain, depth.wowMs / 1000, c, immediate);
    if (this.flutterDepthGain) setSmooth(this.flutterDepthGain.gain, depth.flutterMs / 1000, c, immediate);
  }

  /** Paramètre d'automation master dessinée (volume/pan/filtre). */
  automation(param: 'volume' | 'pan' | 'filter'): AudioParam {
    return param === 'volume' ? this.autoGain.gain : param === 'pan' ? this.autoPan.pan : this.autoFilter.frequency;
  }

  resetAutomation(t: number): void {
    for (const [p, v] of [[this.autoGain.gain, 1], [this.autoPan.pan, 0], [this.autoFilter.frequency, 20000]] as Array<[AudioParam, number]>) {
      p.cancelScheduledValues(t);
      p.setValueAtTime(v, t);
    }
  }

  /** Dynamic-EQ master réel : bande parallèle compressée réinjectée signée. */
  private ensureDynEq(): { bp: BiquadFilterNode; comp: DynamicsCompressorNode; inv: GainNode } {
    if (this.dynEq) return this.dynEq;
    const c = this.ctx;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 3000;
    bp.Q.value = 0.8;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -24;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.12;
    comp.knee.value = 6;
    const inv = c.createGain();
    inv.gain.value = 0;
    this.input.connect(bp).connect(comp).connect(inv).connect(this.pre);
    this.dynEq = { bp, comp, inv };
    return this.dynEq;
  }

  /**
   * Copie saturée parallèle débranchée quand son blend est 0
   * (inf21) : saturation master à 0 (rendus neutres solos/bus du
   * mix mesuré, genres sans saturation) payait shaper + passe-bas
   * 6,5 kHz multipliés par 0 à chaque échantillon. Blend 0 =
   * contribution exactement nulle, sortie identique ; le plugin
   * saturation rebranche (blend 0,45).
   */
  private setSatWired(on: boolean): void {
    if (on === this.satWired) return;
    this.satWired = on;
    if (on) {
      // inf22 : la copie saturée est alimentée par la queue de la
      // façade (EQ/glue éventuellement débranchés) — connexion
      // dupliquée ignorée par la spec si déjà en place.
      this.frontTail.connect(this.satIn);
      this.satIn.connect(this.sat);
    } else {
      this.satIn.disconnect();
    }
    // inf23 : la sortie du blend rejoint la tête du milieu
    // (sweep/wow/lofiLp/crossover selon recâblage), pas le sweep
    // en dur.
    this.rewireMid();
  }

  /**
   * inf22 : façade master débranchée hors ligne quand elle est
   * identité — glue à 0 (ratio 1, seuil 0, makeup 0 dB : rendus
   * neutres solos/bus du mix mesuré) et bandes EQ à 0 dB
   * (coefficients b = a). Un plugin mastering/compresseur pilote
   * la glue, un exciter la bande high : ils forcent le câblage.
   * En live la chaîne reste complète. Équivalence mesurée au bench
   * inf22 (LUFS/TP/boue, hash solo).
   */
  private rewireFront(): void {
    if (!(this.ctx instanceof OfflineAudioContext)) return;
    const m = this.lastMaster;
    if (!m) return;
    const glue = m.glue > 0.001 || this.gluePlugin;
    const low = m.eqLow !== 0;
    const lowMid = (m.eqLowMid ?? 0) !== 0;
    const presence = (m.eqPresence ?? 0) !== 0;
    const high = m.eqHigh !== 0 || this.exciterPlugin;
    const key = `${glue}|${low}|${lowMid}|${presence}|${high}`;
    if (key === this.frontKey) return;
    this.frontKey = key;
    for (const n of [this.input, this.glue, this.glueMakeup, this.low, this.lowMid, this.presence, this.high]) {
      n.disconnect();
    }
    const chain: AudioNode[] = [this.input];
    if (glue) chain.push(this.glue, this.glueMakeup);
    if (low) chain.push(this.low);
    if (lowMid) chain.push(this.lowMid);
    if (presence) chain.push(this.presence);
    if (high) chain.push(this.high);
    for (let i = 0; i < chain.length - 1; i++) chain[i].connect(chain[i + 1]);
    this.frontTail = chain[chain.length - 1];
    this.frontTail.connect(this.satDry);
    if (this.satWired) this.frontTail.connect(this.satIn);
    // le dynamic-EQ parallèle est alimenté par l'entrée master
    if (this.dynEq) this.input.connect(this.dynEq.bp);
  }

  /**
   * Chaîne mastering interne sur le bus master : mastering (glue/largeur/
   * ceiling), saturation, compresseur, dynamic-EQ, exciter en nœuds natifs ;
   * gate/de-esser/restauration/pitch-formant en insert AudioWorklet avant
   * le limiteur. Bindings automatisables en rampes, verrous gelés,
   * détachement = retour exact aux réglages master du projet.
   */
  applyPlugins(
    instances: InternalPluginInstance[] | undefined,
    step = 0,
    opts: { skipAutomated?: boolean } = {},
  ): void {
    const c = this.ctx;
    const list = (instances ?? []).filter((inst) => !inst.bypass);
    const has = (id: string) => list.some((inst) => inst.pluginId === id);
    this.gluePlugin = has('mastering') || has('compressor');
    this.exciterPlugin = has('exciter');
    const insertNodes = this.inserts.sync(list);
    const { bindings, conflicts, bind, applyInsert, value } =
      createPluginBinder(c, step, opts.skipAutomated);
    for (const inst of list) {
      const v = (param: string, fallback: number) => value(inst, param, fallback);
      const insertNode = insertNodes.get(inst);
      if (insertNode) {
        applyInsert(inst, insertNode);
        continue;
      }
      switch (inst.pluginId) {
        case 'mastering': {
          if (has('compressor')) {
            conflicts.push('mastering.glue ignoré : compresseur master présent (il garde seuil et ratio)');
          } else {
            bind(inst, 'glue', this.glue.threshold, (x) => -clamp(x, 0, 1) * 22, 0.4);
            bind(inst, 'glue', this.glue.ratio, (x) => 1 + clamp(x, 0, 1) * 2.5, 0.4);
          }
          // loudness : gain pré-limiteur dérivé de la cible (approx. assumée,
          // unité « LUFS approx. »), par-dessus le drive du projet
          bind(inst, 'loudness', this.pre.gain,
            (x) => dbToGain(clamp((clamp(x, -23, -8) + 14) * 0.7, -6, 6) + (this.lastMaster?.drive ?? 0)), -14);
          bind(inst, 'width', this.widthLL.gain, (x) => (1 + clamp(x, 0, 1.5)) / 2, 0.95);
          bind(inst, 'width', this.widthRR.gain, (x) => (1 + clamp(x, 0, 1.5)) / 2, 0.95);
          bind(inst, 'width', this.widthLR.gain, (x) => (1 - clamp(x, 0, 1.5)) / 2, 0.95);
          bind(inst, 'width', this.widthRL.gain, (x) => (1 - clamp(x, 0, 1.5)) / 2, 0.95);
          bind(inst, 'ceiling', this.limiter.threshold, (x) => clamp(x, -6, 0) - 2, -1);
          const ceiling = clamp(v('ceiling', -1), -6, 0);
          assignCurve(this.clip, `clip|${ceiling.toFixed(3)}`, clipCurve(dbToGain(ceiling)));
          assignCurve(this.clip2, `clip|${ceiling.toFixed(3)}`, clipCurve(dbToGain(ceiling)));
          this.lastCeiling = ceiling;
          break;
        }
        case 'saturation': {
          assignCurve(this.sat, 'tape|0.500', tapeCurve(0.5));
          this.sat.oversample = '4x';
          this.lastSat = -1;
          this.satBlend.gain.value = 0.45;
          this.setSatWired(true);
          // plugin : drive/mix pilotent déjà le niveau, sec non compensé
          setSmooth(this.satDry.gain, 1, c, false);
          const satMix = clamp(v('mix', 0.3), 0, 1);
          const satDrive = clamp(v('drive', 0.3), 0, 1);
          bind(inst, 'drive', this.satIn.gain, (x) => 0.15 + clamp(x, 0, 1) * satMix * 1.6, 0.3);
          bind(inst, 'mix', this.satIn.gain, (x) => 0.15 + satDrive * clamp(x, 0, 1) * 1.6, 0.3);
          bind(inst, 'tone', this.satTone.frequency, (x) => 800 * Math.pow(20000 / 800, clamp(x, 0, 1)), 0.5, true);
          bind(inst, 'output', this.satOut.gain, (x) => dbToGain(clamp(x, -24, 12)), 0);
          break;
        }
        case 'compressor':
          bind(inst, 'threshold', this.glue.threshold, (x) => clamp(x, -60, 0), -16);
          bind(inst, 'ratio', this.glue.ratio, (x) => clamp(x, 1, 20), 3);
          bind(inst, 'attack', this.glue.attack, (x) => clamp(x / 1000, 0.0001, 0.5), 18);
          bind(inst, 'release', this.glue.release, (x) => clamp(x / 1000, 0.01, 1), 180);
          bind(inst, 'makeup', this.glueMakeup.gain, (x) => dbToGain(clamp(x, 0, 24)), 2);
          break;
        case 'dynamic-eq': {
          const dyn = this.ensureDynEq();
          bind(inst, 'freq', dyn.bp.frequency, (x) => clamp(x, 40, 16000), 3000, true);
          bind(inst, 'q', dyn.bp.Q, (x) => clamp(x, 0.3, 12), 0.8);
          bind(inst, 'threshold', dyn.comp.threshold, (x) => clamp(x, -60, 0), -24);
          bind(inst, 'gain', dyn.inv.gain, (x) => clamp(x, -18, 18) / 20, -3);
          break;
        }
        case 'exciter': {
          const excMix = clamp(v('mix', 0.3), 0, 1);
          const excAmount = clamp(v('amount', 0.25), 0, 1);
          bind(inst, 'freq', this.high.frequency, (x) => clamp(x, 2000, 16000), 9000, true);
          bind(inst, 'amount', this.high.gain, (x) => clamp(x, 0, 1) * 6 * excMix, 0.25);
          bind(inst, 'mix', this.high.gain, (x) => excAmount * 6 * clamp(x, 0, 1), 0.3);
          bind(inst, 'output', this.excOut.gain, (x) => dbToGain(clamp(x, -24, 12)), 0);
          break;
        }
        case 'modulation':
        case 'spatial':
        case 'transient':
        case 'sidechain':
          conflicts.push(`${inst.pluginId} sur le master ignoré : effet de piste (matrice piste/master)`);
          break;
        case 'reverb':
        case 'delay':
          // pas un insert master : ses paramètres pilotent le retour
          // partagé (resolveFxPluginOverrides dans MixGraph.sync)
          break;
        default:
          if (!['gate', 'deesser', 'restoration', 'pitch-formant'].includes(inst.pluginId)) {
            conflicts.push(`${inst.pluginId} sur le master ignoré : instrument de piste (matrice piste/master)`);
          }
          break;
      }
    }
    const m = this.lastMaster;
    if (m) {
      if (!has('mastering') && !has('compressor')) {
        setSmooth(this.glue.threshold, -m.glue * 22, c, false);
        setSmooth(this.glue.ratio, 1 + m.glue * 2.5, c, false);
      }
      if (!has('mastering')) {
        const w = Math.max(0, Math.min(2, m.width));
        setSmooth(this.widthLL.gain, (1 + w) / 2, c, false);
        setSmooth(this.widthRR.gain, (1 + w) / 2, c, false);
        setSmooth(this.widthLR.gain, (1 - w) / 2, c, false);
        setSmooth(this.widthRL.gain, (1 - w) / 2, c, false);
        const ceiling = Math.max(-12, Math.min(0, m.ceiling));
        setSmooth(this.limiter.threshold, ceiling - 2, c, false);
        if (ceiling !== this.lastCeiling) {
          assignCurve(this.clip, `clip|${ceiling.toFixed(3)}`, clipCurve(dbToGain(ceiling)));
          assignCurve(this.clip2, `clip|${ceiling.toFixed(3)}`, clipCurve(dbToGain(ceiling)));
          this.lastCeiling = ceiling;
        }
      }
      if (!has('dynamic-eq') && this.dynEq) setSmooth(this.dynEq.inv.gain, 0, c, false);
      if (!has('exciter')) {
        setSmooth(this.high.frequency, 9000, c, false);
        setSmooth(this.high.gain, m.eqHigh, c, false);
        setSmooth(this.excOut.gain, 1, c, false);
      }
      if (!has('saturation')) {
        setSmooth(this.satTone.frequency, 6500, c, false);
        setSmooth(this.satOut.gain, 1, c, false);
        assignCurve(this.sat, `tape|${m.saturation.toFixed(3)}`, m.saturation > 0.001 ? tapeCurve(m.saturation) : null);
        this.sat.oversample = m.saturation > 0.001 ? '2x' : 'none';
        this.satIn.gain.value = m.saturation > 0.001 ? 0.5 : 1;
        this.satBlend.gain.value = tapeBlend(m.saturation);
        setSmooth(this.satDry.gain, tapeDryGain(m.saturation), c, false);
        this.setSatWired(m.saturation > 0.001);
        this.lastSat = m.saturation;
      }
      if (!has('mastering')) setSmooth(this.pre.gain, dbToGain(m.drive), c, false);
      if (!has('compressor')) {
        setSmooth(this.glue.attack, 0.03, c, false);
        setSmooth(this.glue.release, 0.2, c, false);
        setSmooth(this.glueMakeup.gain, dbToGain(m.glue * 6.5), c, false);
      }
    }
    this.rewireFront();
    this.pluginBindings = bindings;
    this.lastPluginConflicts = conflicts;
  }

  /** Automation master en rampes exactes sur [from, to] (live + offline). */
  schedulePluginAutomation(
    instances: InternalPluginInstance[] | undefined,
    from: number,
    to: number,
    toTime: (step: number) => number,
  ): void {
    if (!instances?.length) return;
    this.applyPlugins(instances, from, { skipAutomated: true });
    schedulePluginBindings(this.ctx, this.pluginBindings, from, to, toTime);
  }

  /** Starts the vinyl crackle loop (only heard when lofi > 0). */
  startVinyl(at: number): void {
    if (this.lofi <= 0.001 || this.vinylSource) return;
    const noise = vinylNoise(this.ctx.sampleRate, Math.min(1, 0.4 + this.lofi));
    const src = this.ctx.createBufferSource();
    src.buffer = sharedAudioBuffer(this.ctx, noise);
    src.loop = true;
    src.connect(this.vinylGain);
    src.start(at);
    // Comme les voix (audit R1) : la source se déconnecte quand elle se
    // termine, sinon chaque play/stop avec lofi laisse une source branchée
    // sur le gain vinyle pour le reste de la session. Le gain, lui, fait
    // partie du graphe permanent et reste.
    disconnectWhenEnded([src], [src]);
    this.vinylSource = src;
    this.vinylGain.gain.setValueAtTime(Math.min(1.5, this.lofi * 1.6), at);
  }

  stopVinyl(at: number): void {
    if (!this.vinylSource) return;
    this.vinylGain.gain.setTargetAtTime(0, at, 0.05);
    try {
      this.vinylSource.stop(at + 0.3);
    } catch {
      /* ignore */
    }
    this.vinylSource = null;
  }
}

export interface FxPluginOverrides {
  fx: Partial<FxReturns>;
  reverbOutputDb?: number;
  delayOutputDb?: number;
  reverbDucking?: number;
  delayLowCut?: number;
  reasons: string[];
}

/**
 * Retours partagés pilotés par les plugins reverb/delay attachés
 * (vague 4) : decay/pré-delay/damping/ducking/output et division/
 * feedback/low-cut/ducking/output agissent enfin sur le retour commun.
 * Priorité explicite : instance manuelle/verrouillée d'abord, sinon la
 * première attachée ; le choix est journalisé dans `reasons`.
 */
export function resolveFxPluginOverrides(project: Project): FxPluginOverrides {
  const all: Array<{ inst: InternalPluginInstance; where: string }> = [
    ...project.tracks.flatMap((t) => (t.plugins ?? []).map((inst) => ({ inst, where: `piste ${t.name}` }))),
    ...(project.masterPlugins ?? []).map((inst) => ({ inst, where: 'master' })),
  ].filter(({ inst }) => !inst.bypass && (inst.pluginId === 'reverb' || inst.pluginId === 'delay'));
  const rank = (inst: InternalPluginInstance) =>
    (inst.mode === 'manuel' ? 2 : 0) + (inst.locked.length ? 1 : 0);
  const pick = (id: string) => all
    .filter(({ inst }) => inst.pluginId === id)
    .sort((a, b) => rank(b.inst) - rank(a.inst))[0];
  const out: FxPluginOverrides = { fx: {}, reasons: [] };
  const val = (inst: InternalPluginInstance, param: string, fallback: number) => {
    const v = pluginParamAt(inst, param, 0);
    return Number.isFinite(v) ? v : fallback;
  };
  const rev = pick('reverb');
  if (rev) {
    out.fx.reverbSize = clamp(val(rev.inst, 'decay', 2.4), 0.2, 8);
    out.fx.reverbPredelayMs = clamp(val(rev.inst, 'preDelay', 34), 0, 200);
    out.fx.reverbTone = clamp(1 - val(rev.inst, 'damping', 0.45), 0.05, 1);
    out.reverbDucking = clamp(Math.abs(val(rev.inst, 'duckDb', -4)) / 18, 0, 1);
    out.reverbOutputDb = clamp(val(rev.inst, 'output', 0), -24, 12);
    out.reasons.push(`Retour reverb piloté par le plugin de ${rev.where} (decay ${out.fx.reverbSize.toFixed(1)} s, pré-delay ${Math.round(out.fx.reverbPredelayMs)} ms, damping, ducking, sortie) — retour partagé, priorité ${rev.inst.mode === 'manuel' || rev.inst.locked.length ? 'manuelle/verrouillée' : 'première attachée'}.`);
  }
  const del = pick('delay');
  if (del) {
    out.fx.delaySteps = clamp(val(del.inst, 'division', 0.75) * 4, 0.5, 8);
    out.fx.delayFeedback = clamp(val(del.inst, 'feedback', 0.38), 0, 0.85);
    out.fx.delayDucking = clamp(Math.abs(val(del.inst, 'duckDb', -5)) / 18, 0, 1);
    out.delayLowCut = clamp(val(del.inst, 'lowCut', 220), 40, 2000);
    out.delayOutputDb = clamp(val(del.inst, 'output', 0), -24, 12);
    out.reasons.push(`Retour delay piloté par le plugin de ${del.where} (division ${val(del.inst, 'division', 0.75)} temps, feedback, low-cut ${Math.round(out.delayLowCut)} Hz, ducking, sortie) — retour partagé.`);
  }
  return out;
}

export class FxBuses {
  readonly reverbIn: GainNode;
  readonly delayIn: GainNode;
  private convolver: ConvolverNode;
  private reverbReturn: GainNode;
  private reverbOut: GainNode;
  private delayOut: GainNode;
  private delHp: BiquadFilterNode;
  private revHp: BiquadFilterNode;
  private reverbDucking = 0;
  private delayA: DelayNode;
  private delayB: DelayNode;
  private fbA: GainNode;
  private fbB: GainNode;
  private toneA: BiquadFilterNode;
  private toneB: BiquadFilterNode;
  private predelay: DelayNode;
  private panA: StereoPannerNode;
  private panB: StereoPannerNode;
  /** gain de retour delay, ducké sur le kick (delayDucking réel) */
  private delayReturn: GainNode;
  private ducking = 0;
  private irKey = '';
  /** destination master + câblage des retours (inf21, voir apply) */
  private masterDest: AudioNode;
  private revWired = true;
  private delWired = true;

  constructor(private ctx: BaseAudioContext, master: AudioNode) {
    const c = ctx;
    this.masterDest = master;
    this.reverbIn = c.createGain();
    this.convolver = c.createConvolver();
    const revHp = c.createBiquadFilter();
    revHp.type = 'highpass';
    revHp.frequency.value = 220;
    this.revHp = revHp;
    this.predelay = c.createDelay(0.3);
    this.predelay.delayTime.value = 0.032;
    this.reverbReturn = c.createGain();
    this.reverbOut = c.createGain();
    this.reverbIn.connect(revHp).connect(this.predelay).connect(this.convolver)
      .connect(this.reverbReturn).connect(this.reverbOut).connect(master);

    this.delayIn = c.createGain();
    const delHp = c.createBiquadFilter();
    delHp.type = 'highpass';
    delHp.frequency.value = 280;
    this.delHp = delHp;
    this.delayA = c.createDelay(4);
    this.delayB = c.createDelay(4);
    this.fbA = c.createGain();
    this.fbB = c.createGain();
    this.toneA = c.createBiquadFilter();
    this.toneB = c.createBiquadFilter();
    this.toneA.type = 'lowpass';
    this.toneB.type = 'lowpass';
    this.panA = c.createStereoPanner();
    this.panB = c.createStereoPanner();
    this.panA.pan.value = -0.7;
    this.panB.pan.value = 0.7;
    this.delayReturn = c.createGain();
    this.delayOut = c.createGain();
    this.delayReturn.connect(this.delayOut).connect(master);
    this.delayIn.connect(delHp).connect(this.delayA);
    this.delayA.connect(this.panA).connect(this.delayReturn);
    this.delayA.connect(this.fbA).connect(this.toneA).connect(this.delayB);
    this.delayB.connect(this.panB).connect(this.delayReturn);
    this.delayB.connect(this.fbB).connect(this.toneB).connect(this.delayA);
  }

  /**
   * reverbUsed/delayUsed: some heard track sends to the return.
   * Hors ligne, un retour sans aucun envoi est débranché du master
   * (inf21) : convolver et boucle delay en feedback ne traitent
   * plus du silence pendant les solos/bus qui ne les alimentent
   * pas. État initial nul hors ligne = sortie identique ; en live
   * on ne coupe jamais une queue en vol.
   */
  apply(fxIn: FxReturns, bpm: number, immediate: boolean, reverbUsed: boolean, overrides?: FxPluginOverrides, delayUsed = true): void {
    if (this.ctx instanceof OfflineAudioContext) {
      if (reverbUsed !== this.revWired) {
        if (reverbUsed) this.reverbOut.connect(this.masterDest);
        else this.reverbOut.disconnect();
        this.revWired = reverbUsed;
      }
      if (delayUsed !== this.delWired) {
        if (delayUsed) this.delayOut.connect(this.masterDest);
        else this.delayOut.disconnect();
        this.delWired = delayUsed;
      }
    }
    const fx: FxReturns = overrides ? { ...fxIn, ...overrides.fx } : fxIn;
    const key = `${fx.reverbSize.toFixed(2)}|${fx.reverbTone.toFixed(2)}`;
    if (reverbUsed && key !== this.irKey) {
      const ir = impulse(this.ctx.sampleRate, Math.max(0.3, Math.min(8, fx.reverbSize)), fx.reverbTone);
      this.convolver.buffer = sharedAudioBuffer(this.ctx, ir);
      this.irKey = key;
    }
    const time = Math.min(3.9, stepSeconds(bpm) * Math.max(0.5, fx.delaySteps));
    setSmooth(this.delayA.delayTime, time, this.ctx, immediate);
    setSmooth(this.delayB.delayTime, time, this.ctx, immediate);
    setSmooth(this.predelay.delayTime, Math.max(0, Math.min(0.25, (fx.reverbPredelayMs ?? 32) / 1000)), this.ctx, immediate);
    const pingPong = fx.delayPingPong !== false;
    setSmooth(this.panA.pan, pingPong ? -0.7 : -0.15, this.ctx, immediate);
    setSmooth(this.panB.pan, pingPong ? 0.7 : 0.15, this.ctx, immediate);
    this.ducking = Math.max(0, Math.min(1, fx.delayDucking ?? 0));
    const fb = Math.max(0, Math.min(0.85, fx.delayFeedback));
    setSmooth(this.fbA.gain, fb, this.ctx, immediate);
    setSmooth(this.fbB.gain, fb, this.ctx, immediate);
    const tone = 1200 + fx.delayTone * 9000;
    setSmooth(this.toneA.frequency, tone, this.ctx, immediate);
    setSmooth(this.toneB.frequency, tone, this.ctx, immediate);
    setSmooth(this.delHp.frequency, overrides?.delayLowCut ?? fx.delayLowCut ?? 280, this.ctx, immediate);
    // v10 : coupe-bas retour reverb piloté par le projet (garde-fou
    // boue) ; défaut 220 inchangé quand le champ est absent
    setSmooth(this.revHp.frequency, fx.reverbLowCut ?? 220, this.ctx, immediate);
    setSmooth(this.reverbOut.gain, dbToGain(overrides?.reverbOutputDb ?? 0), this.ctx, immediate);
    setSmooth(this.delayOut.gain, dbToGain(overrides?.delayOutputDb ?? 0), this.ctx, immediate);
    this.reverbDucking = overrides?.reverbDucking ?? 0;
  }

  /** Ducking du retour reverb sur le kick (plugin reverb duckDb). */
  duckReverb(t: number, releaseSec: number): void {
    if (this.reverbDucking <= 0.001) return;
    const g = this.reverbReturn.gain;
    g.setTargetAtTime(1 - this.reverbDucking * 0.7, t, 0.006);
    g.setTargetAtTime(1, t + 0.05, Math.max(0.03, releaseSec) / 3);
  }

  /**
   * Ducking réel du retour delay sur le kick : le retour s'efface sous
   * l'attaque puis remonte entre les coups, au lieu d'une simple
   * réduction statique du feedback.
   */
  duckDelay(t: number, releaseSec: number): void {
    if (this.ducking <= 0.001) return;
    const g = this.delayReturn.gain;
    g.setTargetAtTime(1 - this.ducking * 0.75, t, 0.004);
    g.setTargetAtTime(1, t + 0.04, Math.max(0.02, releaseSec) / 3);
  }

  /** Annule les duckings planifiés (stop/seek) : retour à gain neutre. */
  resetDelayDuck(t: number): void {
    const g = this.delayReturn.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(1, t);
    this.reverbReturn.gain.cancelScheduledValues(t);
    this.reverbReturn.gain.setValueAtTime(1, t);
  }
}

/** All the mixing for one context: a strip per track, FX returns, master. */
export class MixGraph {
  /** État du worklet d'inserts : 'unavailable' = inserts secs, jamais silencieux. */
  pluginWorkletStatus: 'not-needed' | 'pending' | 'ready' | 'unavailable' = 'not-needed';
  private workletPending = false;
  private lastProject: Project | null = null;
  readonly master: MasterBus;
  readonly fx: FxBuses;
  readonly strips = new Map<string, ChannelStrip>();
  readonly busStrips = new Map<string, ChannelStrip>();
  /** dernière synchronisation appliquée, pour le diff par référence (P5) */
  private lastSync: SyncSnapshot | null = null;
  /** direct line into the master, for transitions (risers, impacts) */
  readonly fxInput: GainNode;
  /** journal des retours pilotés par plugins (priorité explicite) */
  fxPluginReasons: string[] = [];

  constructor(readonly ctx: BaseAudioContext, destination: AudioNode = ctx.destination) {
    this.master = new MasterBus(ctx, destination);
    this.fx = new FxBuses(ctx, this.master.input);
    this.fxInput = ctx.createGain();
    this.fxInput.gain.value = 0.7;
    this.fxInput.connect(this.master.input);
  }

  private static needsInserts(project: Project): boolean {
    const needs = (list?: InternalPluginInstance[]) =>
      !!list?.some((inst) => !inst.bypass && isInsertPlugin(inst.pluginId));
    return needs(project.masterPlugins) || project.tracks.some((t) => needs(t.plugins))
      || (project.buses ?? []).some((b) => needs(b.plugins));
  }

  /**
   * Charge l'AudioWorklet d'inserts si le projet en utilise. À attendre
   * avant lecture/export pour que gate/de-esser/restauration/pitch-formant
   * soient audibles dès la première note ; false = repli sec documenté.
   */
  async preparePlugins(project: Project): Promise<boolean> {
    if (!MixGraph.needsInserts(project)) {
      this.pluginWorkletStatus = 'not-needed';
      return true;
    }
    if (insertWorkletReady(this.ctx)) {
      this.pluginWorkletStatus = 'ready';
      return true;
    }
    this.pluginWorkletStatus = 'pending';
    const ok = await ensureInsertWorklet(this.ctx);
    this.pluginWorkletStatus = ok ? 'ready' : 'unavailable';
    // Insert ajouté en cours de lecture : le premier sync (worklet pas
    // encore prêt) a enregistré le snapshot du diff par référence, donc
    // un re-sync ordinaire ne réappliquerait RIEN et l'insert resterait
    // sec jusqu'au prochain Play. Re-sync immédiate (live seulement :
    // l'offline prépare avant de rendre, avec ses propres options).
    if (ok && this.lastProject
      && !(typeof OfflineAudioContext !== 'undefined' && this.ctx instanceof OfflineAudioContext)) {
      this.sync(this.lastProject, { immediate: true });
    }
    return ok;
  }

  strip(track: Track): ChannelStrip {
    let s = this.strips.get(track.id);
    if (!s) {
      s = new ChannelStrip(this.ctx, this.master.input, this.fx.reverbIn, this.fx.delayIn);
      s.apply(track.mixer, true, true);
      this.strips.set(track.id, s);
    }
    return s;
  }

  busStrip(bus: MixBus): ChannelStrip {
    let s = this.busStrips.get(bus.id);
    if (!s) {
      s = new ChannelStrip(this.ctx, this.master.input, this.fx.reverbIn, this.fx.delayIn);
      s.apply(bus.mixer, true, true);
      this.busStrips.set(bus.id, s);
    }
    return s;
  }

  /**
   * Réconcilie sorties et envois (pistes + bus) : cible absente ou cycle
   * -> master, envoi vers soi-même/absent ignoré. Jamais de silence
   * par routage invalide.
   */
  private syncRouting(project: Project, onlyAudible = false, heard?: Set<string>): void {
    const buses = new Map((project.buses ?? []).map((b) => [b.id, b]));
    const offline = this.ctx instanceof OfflineAudioContext;
    const destFor = (item: Track | MixBus): AudioNode => {
      const out = item.routing?.outputId;
      if (!out || out === 'master') return this.master.input;
      const bus = buses.get(out);
      if (!bus || wouldCycle(project, item.id, out)) return this.master.input;
      return this.busStrip(bus).input;
    };
    // inf22 : hors ligne, un envoi bus à niveau 0 ne crée ni gain ni
    // strip de bus (contribution exactement nulle) ; en live le
    // câblage reste prêt pour un niveau relevé en cours de lecture.
    const sendsFor = (item: Track | MixBus) => (item.routing?.sends ?? [])
      .filter((send) => buses.has(send.busId) && send.busId !== item.id
        && (!offline || send.level > 0.001))
      .map((send) => ({ ...send, dest: this.busStrip(buses.get(send.busId)!).input }));
    for (const track of project.tracks) {
      const strip = this.strips.get(track.id);
      if (!strip) continue;
      strip.routing = track.routing;
      strip.setOutput(destFor(track));
      strip.setSends(sendsFor(track));
    }
    for (const bus of project.buses ?? []) {
      // inf22 : bus non alimenté dans la fenêtre rendue — pas de
      // strip (voir renderAudibleSet) ; en live tous les bus vivent.
      if (onlyAudible && heard && !heard.has(bus.id)) continue;
      const strip = this.busStrip(bus);
      strip.routing = bus.routing;
      strip.setOutput(destFor(bus));
      strip.setSends(sendsFor(bus));
    }
  }

  /**
   * Brings the graph in line with the project. `audible` overrides mute/solo
   * (stems); `onlyAudible` skips strips of silent tracks (offline renders).
   */
  sync(project: Project, opts: { immediate?: boolean; audible?: Set<string>; neutralMaster?: boolean; onlyAudible?: boolean } = {}): void {
    this.lastProject = project;
    // Insert ajouté en cours de session : charge le worklet puis re-synchronise
    // (live seulement ; l'offline attend preparePlugins avant de rendre).
    if (
      MixGraph.needsInserts(project) && !insertWorkletReady(this.ctx) && !this.workletPending
      && this.pluginWorkletStatus !== 'unavailable'
      && !(typeof OfflineAudioContext !== 'undefined' && this.ctx instanceof OfflineAudioContext)
    ) {
      this.workletPending = true;
      // preparePlugins re-synchronise en immédiat dès le module prêt.
      void this.preparePlugins(project).then(() => {
        this.workletPending = false;
      });
    }
    const heard = opts.audible ?? audibleTracks(project);
    const ids = new Set(project.tracks.map((t) => t.id));
    for (const [id, strip] of this.strips) {
      if (!ids.has(id)) {
        strip.dispose();
        this.strips.delete(id);
      }
    }
    const busIds = new Set((project.buses ?? []).map((b) => b.id));
    for (const [id, strip] of this.busStrips) {
      if (!busIds.has(id)) {
        strip.dispose();
        this.busStrips.delete(id);
      }
    }
    // Diff par référence (voir sync-diff.ts) : pendant un drag de slider,
    // seule la piste touchée est réappliquée, pas les ~20 paramètres de
    // toutes les pistes. `immediate` réapplique toujours tout.
    const plan = planSync(this.lastSync, project, heard, opts);
    // Compensation de latence des inserts (gate 128, pitch-formant 1024
    // échantillons…) : chaque piste audible est retardée de
    // (max - sa latence) pour rester alignée, live comme export.
    // Sans worklet prêt les inserts sonnent secs (latence 0) : pas de PDC.
    const workletReady = insertWorkletReady(this.ctx);
    const trackLatency = new Map<string, number>();
    let maxLatency = 0;
    for (const t of project.tracks) {
      const latency = workletReady && heard.has(t.id) ? insertLatencySamples(t.plugins) : 0;
      trackLatency.set(t.id, latency);
      if (latency > maxLatency) maxLatency = latency;
    }
    // inf23 : lanes dessinées -> queues auto câblées, sinon
    // débranchées hors ligne (voir ChannelStrip.rewireTail /
    // MasterBus.rewireTail).
    const automated = automatedTracks(project);
    this.master.setAutomationActive(
      (project.masterAutomation ?? []).some((l) => l.points.length > 0));
    for (const t of project.tracks) {
      if (opts.onlyAudible && !heard.has(t.id)) continue;
      const strip = this.strip(t);
      strip.setAutomationActive(automated.has(t.id));
      strip.setDepthPredelay(t.role);
      strip.setLatencyCompensation(maxLatency - (trackLatency.get(t.id) ?? 0));
      if (plan.applyTracks.has(t.id)) { strip.apply(t.mixer, heard.has(t.id), opts.immediate); strip.applyPlugins(t.plugins); }
    }
    if (plan.applyMaster) {
      const master = opts.neutralMaster
        ? { ...project.master, glue: 0, drive: 0, trimDb: 0, saturation: 0, lofi: 0, eqLow: 0, eqHigh: 0, width: 1 }
        : project.master;
      this.master.apply(master, opts.immediate);
      if (!opts.neutralMaster) this.master.applyPlugins(project.masterPlugins);
    }
    // bus groupes/aux : même strip que les pistes (mixer, plugins, envois)
    const anyBusSolo = (project.buses ?? []).some((b) => b.mixer.solo);
    for (const bus of project.buses ?? []) {
      // inf22 : hors ligne, seuls les bus alimentés dans la fenêtre
      // (présents dans `heard`) reçoivent un strip.
      if (opts.onlyAudible && !heard.has(bus.id)) continue;
      const strip = this.busStrip(bus);
      strip.setAutomationActive(automated.has(bus.id));
      const audible = !bus.mixer.mute && (!anyBusSolo || bus.mixer.solo);
      strip.apply(bus.mixer, audible, opts.immediate);
      strip.applyPlugins(bus.plugins);
    }
    this.syncRouting(project, opts.onlyAudible, heard);
    const fxOverrides = resolveFxPluginOverrides(project);
    this.fxPluginReasons = fxOverrides.reasons;
    if (plan.applyFx || fxOverrides.reasons.length) {
      this.fx.apply(project.fx, project.bpm, !!opts.immediate, plan.reverbUsed, fxOverrides, plan.delayUsed);
    }
    this.lastSync = plan.snapshot;
  }

  duckAll(t: number, releaseSec: number): void {
    // historique : le kick duck les pistes sans source explicite
    for (const s of this.strips.values()) {
      if (!s.routing?.sidechainSourceId) s.duckAt(t, releaseSec);
    }
    this.fx.duckDelay(t, releaseSec);
    this.fx.duckReverb(t, releaseSec);
  }

  /**
   * Sidechain routable : les attaques de `sourceId` (piste) duckent les
   * pistes/bus qui l'ont choisi comme source, à leur profondeur propre.
   */
  duckFrom(sourceId: string, t: number, releaseSec: number): void {
    for (const s of [...this.strips.values(), ...this.busStrips.values()]) {
      if (s.routing?.sidechainSourceId === sourceId) {
        s.duckAt(t, releaseSec, s.routing.sidechainAmount ?? 0.5);
      }
    }
  }
}
