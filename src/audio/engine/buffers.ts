import type { AudioData, DrumSound, InstrumentModel, Project, Timbre, Track } from '../../core/types';
import { stableTrackKey } from '../../core/project';
import { INSTRUMENT_PLUGIN_FAMILIES } from '../plugins/realtime';
import { drumKey, renderDrum } from '../dsp/drums';
import { MODEL_SR, modelLayer, modelRoot, modelVariantSeed, renderModelNote } from '../dsp/instruments';
import { renderBowedString, renderWind, type WindKind } from '../dsp/realistic';
import { samples, type SampleStore } from '../samples';
import { banks } from '../banks';
import { LruCache } from '../../core/lru';
import { hash32 } from '../../core/util';

/** Notes of the modelled instruments, rendered once and shared by every context. */
// Bornés en LRU (audit P4) : mêmes plafonds qu'avant (500/600), mais une
// entrée relue redevient récente au lieu d'être évincée en pleine lecture.
const modelData = new LruCache<string, Float32Array>({
  maxEntries: 500, maxWeight: 64 * 1024 * 1024, weightOf: (d) => d.byteLength,
});

/**
 * Round-robin des instruments modélisés (vague réalisme) : chaque
 * (modèle, racine, couche) existe en MODEL_VARIANTS prises seedées.
 * Avant, deux notes identiques consécutives rejouaient le même buffer
 * au bit près (effet mitraillette) ; une graine unique par note est
 * impossible en temps réel (un piano coûte ~50 ms de rendu, fenêtre
 * d'avance 140 ms) donc pool pré-rendu par warmInstruments, compteur
 * par piste dans le scheduler : deux répétitions consécutives ne
 * tombent jamais sur la même prise, et un rendu/export repartant du
 * début retrouve exactement la même séquence (déterminisme projet).
 */
export const MODEL_VARIANTS = 4;
/**
 * Prises par famille (lot inst-suite) : les lames/lamelles courtes et
 * bon marché à rendre (2,8-6,3 ms/note mesurées, contre ~35 ms pour
 * le piano) existent en 8 prises — ce sont aussi les plus répétées
 * en arpège et historiquement les plus « clones » (corrélations
 * > 0,91 avant geste seedé). Le warm rend les prises 0 d'abord puis
 * complète en tranches budgétées : le pool élargi ne retarde pas le
 * premier temps.
 */
const MODEL_VARIANTS_BY_MODEL: Partial<Record<InstrumentModel, number>> = {
  marimba: 8, kalimba: 8, xylophone: 8, balafon: 8,
  // lot inst4 : familles courtes/bon marché dont le geste seedé vient
  // d'être étendu — 8 prises comme les lames (warm budgété, prises 0
  // d'abord). Les longues (gender/handpan/tubular/vibraphone) restent
  // à 4 : mémoire du pool avant tout.
  musicbox: 8, mbira: 8, saron: 8, glockenspiel: 8, celesta: 8, steelpan: 8,
  // lot inst6 : ngoni court (1,6 s) mais famille la plus clone des
  // cordes du monde (0,60 mesuré, buzz qui verrouille la forme
  // d'onde) — 8 prises allongent le cycle de répétition
  ngoni: 8,
  // lot inst8 : pizzicato court (1 s) et plus clone en doux mesuré
  // (0,62 de corrélation moyenne, paires consécutives 0,93)
  pizzicato: 8,
};
export function modelVariants(model: InstrumentModel): number {
  return MODEL_VARIANTS_BY_MODEL[model] ?? MODEL_VARIANTS;
}
/** Prises par note soutenue (cordes/vents) : notes longues, pool de 2. */
export const SUSTAINED_VARIANTS = 2;

export const hashKey = hash32;

/** Graine de base commune au pool d'une note modélisée (lot inst10). */
export function modelBaseSeed(model: InstrumentModel, root: number, layer: number): number {
  return hashKey(`${model}|${root}|${layer}`);
}

/** Graine de la prise `variant` d'une note modélisée (clé de cache incluse). */
export function modelSeed(model: InstrumentModel, root: number, layer: number, variant: number): number {
  return modelVariantSeed(modelBaseSeed(model, root, layer), variant);
}

function modelKey(model: InstrumentModel, root: number, layer: number, seed: number): string {
  return `${model}|${root}|${layer}|${seed}`;
}

/**
 * Échantillons d'une note modélisée. Avec `variant`, `seed` est la
 * graine de BASE du pool : la clé de cache reste la graine de prise
 * (modelVariantSeed, inchangée) et le rendu reçoit base + index pour
 * le geste stratifié anti-paires-clones (lot inst10). Sans variant,
 * `seed` est la graine libre historique.
 */
export function modelSamples(
  model: InstrumentModel, root: number, layer: number, seed?: number, variant?: number,
): Float32Array {
  const keySeed = variant !== undefined && seed !== undefined
    ? modelVariantSeed(seed, variant)
    : seed ?? 0;
  const key = modelKey(model, root, layer, keySeed);
  let d = modelData.get(key);
  if (!d) {
    d = renderModelNote(model, root, layer, MODEL_SR,
      seed === undefined ? {} : variant === undefined ? { seed } : { seed, variant, pool: modelVariants(model) });
    modelData.set(key, d);
  }
  return d;
}

/**
 * Compteur round-robin par clé (piste+note), en pas de 3 quand le
 * pool le permet (lot inst10) : les prises d'index adjacent sont les
 * plus proches en geste stratifié (écart de phase minimal de la
 * grille) — les enchaîner en répétition consécutive, c'est offrir
 * la paire la plus clone du pool à deux coups de suite (marimba
 * prises 4→5 corrélées 0,94 mesurées). Pas 3, premier avec 4 et 8 :
 * tout le pool est visité, deux coups de suite sont toujours loin
 * dans la grille. Pool 2 (soutenus) : alternance simple.
 */
export class RoundRobin {
  private counts = new Map<string, number>();
  next(key: string, pool: number): number {
    const n = this.counts.get(key) ?? 0;
    this.counts.set(key, n + 1);
    if (this.counts.size > 512) this.counts.clear();
    const stride = pool >= 4 ? 3 : 1;
    return (((n * stride) % pool) + pool) % pool;
  }
  reset(): void { this.counts.clear(); }
}

/* ---------------------------------- cordes/vents soutenus (waveguide) */

/** Timbres soutenus routés vers les modèles physiques du lot A. */
export type SustainedKind = 'bowed' | WindKind;
const SUSTAINED: Partial<Record<Timbre, SustainedKind>> = {
  strings: 'bowed', cello: 'bowed',
  flute: 'flute', sax: 'sax', clarinet: 'clarinet', brass: 'brass', horn: 'brass',
};
export function sustainedKind(timbre: Timbre | undefined): SustainedKind | null {
  return timbre ? SUSTAINED[timbre] ?? null : null;
}

/** Couche de vélocité soutenue : 3 prises de souffle/archet pour le cache. */
export function sustainedLayer(vel: number): number {
  return vel < 0.45 ? 0.35 : vel < 0.78 ? 0.65 : 0.9;
}

export interface SustainedData { data: Float32Array; loopStart: number; loopEnd: number }
const sustainedData = new LruCache<string, SustainedData>({
  maxEntries: 160, maxWeight: 32 * 1024 * 1024, weightOf: (d) => d.data.byteLength,
});

/**
 * Note soutenue pré-rendue (archet stick-slip / vent waveguide) avec
 * boucle de sustain crossfadée : l'attaque et le vibrato retardé sont
 * dans le buffer, la boucle (un nombre entier de cycles de vibrato)
 * tient les notes longues sans clic ni redémarrage de phase brutal.
 */
export function sustainedSamples(timbre: Timbre, root: number, layer: number, seed: number): SustainedData {
  const kind = sustainedKind(timbre)!;
  const key = `${timbre}|${root}|${layer}|${seed}`;
  let d = sustainedData.get(key);
  if (d) return d;
  const seconds = 4.2;
  const raw = kind === 'bowed'
    ? renderBowedString(root, {
      seconds, velocity: layer, seed, vibrato: 0.75,
      // pression d'archet recalée (lot inst3) : à 0,53 en doux le modèle
      // ne verrouillait pas Helmholtz (bruit inter-harmonique -5..-11 dB
      // selon graine) ; Schelleng : doux = moins de pression
      bowPressure: 0.28 + layer * 0.38, body: timbre === 'cello' ? 0.75 : 0.55,
    })
    : renderWind(root, kind, {
      seconds, velocity: timbre === 'horn' ? layer * 0.72 : layer, seed, vibrato: 0.65,
    });
  const data = new Float32Array(raw);
  const loopStart = 1.1;
  // longueur de boucle = cycles entiers du vibrato du modèle
  const loopLen = kind === 'bowed' ? 11 / 5.35 : 10 / 5.1;
  const loopEnd = loopStart + loopLen;
  const fade = Math.round(0.09 * MODEL_SR);
  const ls = Math.round(loopStart * MODEL_SR);
  const le = Math.round(loopEnd * MODEL_SR);
  for (let i = 0; i < fade; i++) {
    const a = i / fade;
    data[le - fade + i] = data[le - fade + i] * (1 - a) + data[ls + i] * a;
  }
  // mémoire (lot inst2) : la lecture boucle sur [loopStart, loopEnd] et
  // ne joue jamais au-delà — on ne garde pas la queue 3,2→4,2 s dans le
  // cache ni dans l'AudioBuffer (×2 copies). Audio identique au bit près
  // sur la zone jouée, -25 % de RAM par prise soutenue.
  d = { data: data.slice(0, le), loopStart: (ls + fade) / MODEL_SR, loopEnd };
  sustainedData.set(key, d);
  return d;
}

interface WarmJob {
  key: string;
  trackId: string;
  /** 0 = première prise (indispensable avant le premier temps), puis round-robin */
  priority: number;
  cached: () => boolean;
  render: () => void;
}

function warmPlan(project: Project): WarmJob[] {
  const jobs: WarmJob[] = [];
  const seen = new Set<string>();
  for (const t of project.tracks) {
    if (t.kind !== 'synth' || !t.synth) continue;
    const model = t.synth.model;
    const timbre = sustainedKind(t.synth.timbre) && !(t.synth.bank && banks.preset(t.synth.bank))
      ? t.synth.timbre : undefined;
    if (!model && !timbre) continue;
    for (const pt of project.patterns) {
      for (const note of pt.notes[t.id] ?? []) {
        const root = modelRoot(note.pitch);
        if (model) {
          const layer = modelLayer(note.vel);
          for (let v = 0; v < modelVariants(model); v++) {
            const seed = modelSeed(model, root, layer, v);
            const key = modelKey(model, root, layer, seed);
            if (seen.has(key)) continue;
            seen.add(key);
            jobs.push({
              key, trackId: t.id, priority: v,
              cached: () => modelData.has(key),
              render: () => { modelSamples(model, root, layer, modelBaseSeed(model, root, layer), v); },
            });
          }
        }
        if (timbre) {
          const layer = sustainedLayer(note.vel);
          for (let v = 0; v < SUSTAINED_VARIANTS; v++) {
            const seed = modelVariantSeed(hashKey(`${timbre}|${root}|${layer}`), v);
            const key = `sus|${timbre}|${root}|${layer}|${seed}`;
            if (seen.has(key)) continue;
            seen.add(key);
            jobs.push({
              key, trackId: t.id, priority: v,
              cached: () => sustainedData.has(key.slice(4)),
              render: () => { sustainedSamples(timbre, root, layer, seed); },
            });
          }
        }
      }
    }
  }
  // premières prises d'abord (ordre d'apparition conservé à priorité égale)
  return jobs.sort((a, b) => a.priority - b.priority);
}

/**
 * Plan de warm en cache (inf14) : renderProject appelle
 * warmInstruments à CHAQUE rendu de mesure (14-29 par génération),
 * et warmPlan rescannait toutes les notes de tous les patterns +
 * triait les jobs même quand tout était déjà en cache. Le plan ne
 * dépend que des patterns (notes) et de la signature sonore des
 * pistes (modèle/timbre/banque présente) — pas du mixer/master, qui
 * changent entre mesures : cache par identité des patterns +
 * signature, invalidé naturellement quand les notes changent
 * (nouveau tableau) ou qu'un pack s'installe (flag banque).
 */
const warmPlanCache = new WeakMap<Project['patterns'], Map<string, WarmJob[]>>();
function warmPlanCached(project: Project): WarmJob[] {
  const sig = project.tracks.map((t) => {
    if (t.kind !== 'synth' || !t.synth) return '';
    const bank = t.synth.bank;
    const bankReady = bank && banks.preset(bank) ? 1 : 0;
    return `${t.id}:${t.synth.model ?? ''}/${t.synth.timbre ?? ''}/${bank ? `${bank.id}:${bank.bank}:${bank.program}:${bank.preset ?? ''}` : ''}/${bankReady}`;
  }).join('|');
  let bySig = warmPlanCache.get(project.patterns);
  if (!bySig) {
    bySig = new Map();
    warmPlanCache.set(project.patterns, bySig);
  }
  let plan = bySig.get(sig);
  if (!plan) {
    // borné : quelques signatures par jeu de patterns (changements
    // de preset pendant l'édition), pas une croissance de session
    if (bySig.size >= 8) bySig.clear();
    plan = warmPlan(project);
    bySig.set(sig, plan);
  }
  return plan;
}

/** Combien de buffers du projet ne sont pas encore rendus. */
export function warmRemaining(project: Project): number {
  return warmPlanCached(project).filter((j) => !j.cached()).length;
}

/**
 * Renders ahead every note the project's modelled/sustained instruments
 * will need, toutes prises round-robin comprises (sinon la 2e répétition
 * paierait le rendu dans la fenêtre d'avance). Returns how many buffers
 * were rendered.
 *
 * Coût rendu/thermique (lot inst2) : avant, tout le pool (notes × couches
 * × 4 prises, soutenus 4,2 s) était rendu en un bloc synchrone avant le
 * premier temps — pic CPU/chaleur et démarrage lent sur téléphone.
 * Maintenant : priorité aux premières prises, budget temps optionnel ;
 * le moteur rend l'essentiel avant de jouer puis complète le round-robin
 * en tranches idle pendant la lecture. L'export garde le warm complet
 * (déterminisme). Une prise pas encore chaude se rend à la demande dans
 * le scheduler, comme avant : rien ne se perd, ça se répartit.
 */
export function warmInstruments(
  project: Project,
  budgetMs = Number.POSITIVE_INFINITY,
  maxPriority = Number.POSITIVE_INFINITY,
): number {
  const deadline = performance.now() + budgetMs;
  let n = 0;
  for (const job of warmPlanCached(project)) {
    if (job.priority > maxPriority || job.cached()) continue;
    if (n > 0 && performance.now() >= deadline) break;
    job.render();
    n++;
  }
  return n;
}

/** Événement minimal pour le warm ciblé (sous-ensemble de TimelineEvent). */
export interface WarmEvent {
  track: Track;
  pitch: number;
  vel: number;
  cents?: number;
  ornament?: string;
}

/**
 * Warm ciblé fenêtre (inf14) : ne rend avant le rendu que les prises
 * que le scheduler demandera réellement pour CES événements — même
 * clé round-robin (piste|modèle|racine|couche|pitch), prises
 * 0..min(pool, répétitions)-1. Les variantes jamais atteintes dans
 * une fenêtre de mesure (solo, hook, livraison) ne sont pas payées
 * pendant la génération, et aucun buffer ne se crée pendant le
 * rendu progressif (le moteur Node paniquait sur la création de
 * buffers en suspension ; Chromium n'a pas à porter ce risque).
 * Cas incertains (instrument plugin, banque présente, ornement qui
 * ajoute des notes de grâce) : warm complet de la piste, comme
 * avant. Audio identique : mêmes buffers seedés, rendus plus tôt.
 */
export function warmEvents(project: Project, events: WarmEvent[]): number {
  let rendered = 0;
  const byTrack = new Map<string, WarmEvent[]>();
  for (const e of events) {
    const list = byTrack.get(e.track.id);
    if (list) list.push(e); else byTrack.set(e.track.id, [e]);
  }
  const fullTrack = (trackId: string) => {
    for (const job of warmPlanCached(project)) {
      if (job.trackId !== trackId || job.cached()) continue;
      job.render();
      rendered++;
    }
  };
  for (const [trackId, list] of byTrack) {
    const track = list[0].track;
    if (track.kind !== 'synth' || !track.synth) continue;
    const synth = track.synth;
    const model = synth.model;
    const timbre = sustainedKind(synth.timbre) ? synth.timbre : undefined;
    if (!model && !timbre) continue;
    const plugin = track.plugins?.some((inst) => !inst.bypass && inst.pluginId in INSTRUMENT_PLUGIN_FAMILIES);
    const bankReady = !!(synth.bank && banks.preset(synth.bank));
    if (plugin || bankReady || list.some((e) => e.ornament)) {
      fullTrack(trackId);
      continue;
    }
    const trackKey = stableTrackKey(project, track);
    if (model) {
      const counts = new Map<string, { root: number; layer: number; n: number }>();
      for (const e of list) {
        const root = modelRoot(e.pitch + (e.cents ?? 0) / 100);
        const layer = modelLayer(e.vel);
        const key = `${trackKey}|${model}|${root}|${layer}|${Math.round(e.pitch)}`;
        const c = counts.get(key);
        if (c) c.n++; else counts.set(key, { root, layer, n: 1 });
      }
      for (const { root, layer, n } of counts.values()) {
        const takes = Math.min(modelVariants(model), n);
        for (let v = 0; v < takes; v++) {
          const seed = modelSeed(model, root, layer, v);
          if (!modelData.has(modelKey(model, root, layer, seed))) rendered++;
          modelSamples(model, root, layer, seed);
        }
      }
      continue;
    }
    // soutenu : seulement si la branche scheduler sera prise
    if (!timbre || synth.fm > 0.001 || synth.sub > 0.001 || synth.mix2 > 0.001
      || (synth.morph && synth.morph > 0.01)) continue;
    const voices = Math.max(1, Math.min(3, Math.round(synth.unison)));
    const needed = new Map<string, { root: number; layer: number; takes: Set<number> }>();
    const counts = new Map<string, number>();
    for (const e of list) {
      const root = modelRoot(e.pitch + (e.cents ?? 0) / 100);
      const layer = sustainedLayer(e.vel);
      const rrKey = `${trackKey}|${timbre}|${root}|${layer}|${Math.round(e.pitch)}`;
      const take = (counts.get(rrKey) ?? 0) % SUSTAINED_VARIANTS;
      counts.set(rrKey, (counts.get(rrKey) ?? 0) + 1);
      const bufKey = `${timbre}|${root}|${layer}`;
      let entry = needed.get(bufKey);
      if (!entry) { entry = { root, layer, takes: new Set() }; needed.set(bufKey, entry); }
      for (let i = 0; i < voices; i++) entry.takes.add((take + i) % SUSTAINED_VARIANTS);
    }
    for (const { root, layer, takes } of needed.values()) {
      const base = hashKey(`${timbre}|${root}|${layer}`);
      for (const v of takes) {
        const seed = modelVariantSeed(base, v);
        if (!sustainedData.has(`${timbre}|${root}|${layer}|${seed}`)) rendered++;
        sustainedSamples(timbre, root, layer, seed);
      }
    }
  }
  return rendered;
}

export function toAudioBuffer(ctx: BaseAudioContext, data: AudioData): AudioBuffer {
  const chans = Math.max(1, data.channels.length);
  const len = Math.max(1, data.channels[0]?.length ?? 1);
  const buf = ctx.createBuffer(chans, len, data.sampleRate);
  data.channels.forEach((c, i) => buf.getChannelData(i).set(c.subarray(0, len)));
  return buf;
}

/**
 * AudioBuffer partagé par identité des données (inf23) : un
 * AudioBuffer n'est pas lié au contexte qui l'a créé (spec Web
 * Audio, Chromium/WebView comme le harnais Node) et les sources ne
 * le mutent jamais. Avant, chaque rendu de mesure (43 en
 * mastering) recopait l'IR reverb, le vinyle et chaque note
 * modèle/drum/banque/sample dans un AudioBuffer neuf
 * (createBuffer + memcpy, le convolver re-préparant en plus son
 * IR). Cache par identité d'objet : une banque réinstallée ou un
 * sample édité produit un nouvel objet de données, donc jamais de
 * buffer périmé ; WeakMap = la mémoire suit les caches de données
 * LRU qui détiennent les objets.
 */
const sharedDataBuffers = new WeakMap<AudioData, { fwd: AudioBuffer; rev?: AudioBuffer }>();
export function sharedAudioBuffer(ctx: BaseAudioContext, data: AudioData, reverse = false): AudioBuffer {
  let entry = sharedDataBuffers.get(data);
  if (!entry) {
    entry = { fwd: toAudioBuffer(ctx, data) };
    sharedDataBuffers.set(data, entry);
  }
  if (!reverse) return entry.fwd;
  if (!entry.rev) {
    entry.rev = toAudioBuffer(ctx, {
      sampleRate: data.sampleRate,
      channels: data.channels.map((ch) => new Float32Array(ch).reverse()),
    });
  }
  return entry.rev;
}

export function fromAudioBuffer(buf: AudioBuffer): AudioData {
  const channels: Float32Array[] = [];
  for (let i = 0; i < buf.numberOfChannels; i++) channels.push(new Float32Array(buf.getChannelData(i)));
  return { sampleRate: buf.sampleRate, channels };
}

/** Synthesized drums are pure functions of their parameters: shared by every context. */
const drumData = new LruCache<string, Float32Array>({ maxEntries: 600 });

function drumSamples(sound: DrumSound, sampleRate: number): Float32Array {
  const key = `${drumKey(sound)}@${sampleRate}`;
  let d = drumData.get(key);
  if (!d) {
    d = renderDrum(sound, sampleRate);
    drumData.set(key, d);
  }
  return d;
}

/** Poids mémoire d'un AudioBuffer, en octets (échantillons float32). */
function bufferBytes(buf: AudioBuffer): number {
  return buf.length * buf.numberOfChannels * 4;
}

/**
 * AudioBuffers partagés entre contextes (inf23) : avant, chaque
 * rendu de mesure créait un BufferCache neuf et recopait chaque
 * drum/note modèle/soutenue/bruit dans un AudioBuffer neuf
 * (createBuffer + memcpy par buffer et par rendu, 43 rendus en
 * mastering), alors que les données Float32 étaient déjà en cache
 * et qu'un AudioBuffer n'est pas lié à son contexte créateur.
 * Une seule borne LRU pour les familles à clé déterministe
 * (batteries au taux du contexte, notes modélisées/soutenues à
 * MODEL_SR, bruit) : plafond historique 400 entrées / 96 Mio,
 * conservé — la rétention devient de session au lieu de par
 * rendu, bornée pareil. Banque par identité d'objet (WeakMap), samples en LRU bornée
 * validée par identité : réinstallation ou édition = nouvel
 * objet, jamais de buffer périmé.
 */
const sharedBuffers = new LruCache<string, AudioBuffer>({
  maxEntries: 400, maxWeight: 96 * 1024 * 1024, weightOf: bufferBytes,
});
const bankBuffers = new WeakMap<object, AudioBuffer>();
// Samples : borne historique 64 entrées / 128 Mio conservée en session
// partagée (la WeakMap par identité retenait une copie AudioBuffer de
// chaque sample joué tant qu'il restait en bibliothèque, sans borne).
// Clé id + identité des données validée : store stagé/live et édition
// (nouvel objet) ne servent jamais un buffer périmé.
interface SharedSampleBuffers { data: AudioData; fwd: AudioBuffer; rev?: AudioBuffer }
const sharedSampleBufs = new LruCache<string, SharedSampleBuffers>({
  maxEntries: 64,
  maxWeight: 128 * 1024 * 1024,
  weightOf: (c) => bufferBytes(c.fwd) + (c.rev ? bufferBytes(c.rev) : 0),
});

/** Audio buffers: rendered drums, samples, noise (partagés, voir ci-dessus). */
export class BufferCache {
  /**
   * `store` is where sample audio is read from: the live library by
   * default, or a staged one while a new beat is being generated, so the
   * agents hear their samples before the library is swapped in.
   */
  constructor(
    private ctx: BaseAudioContext,
    private store: SampleStore = samples,
  ) {}

  private mono(key: string, data: Float32Array, sampleRate: number): AudioBuffer {
    let b = sharedBuffers.get(key);
    if (!b) {
      b = this.ctx.createBuffer(1, data.length, sampleRate);
      b.getChannelData(0).set(data);
      sharedBuffers.set(key, b);
    }
    return b;
  }

  drum(sound: DrumSound): AudioBuffer {
    const rate = this.ctx.sampleRate;
    return this.mono(`drum|${drumKey(sound)}@${rate}`, drumSamples(sound, rate), rate);
  }

  /** One rendered note of a modelled instrument (at MODEL_SR: the context resamples it). */
  model(model: InstrumentModel, root: number, layer: number, seed?: number, variant?: number): AudioBuffer {
    const keySeed = variant !== undefined && seed !== undefined
      ? modelVariantSeed(seed, variant)
      : seed ?? 0;
    const key = `model|${modelKey(model, root, layer, keySeed)}`;
    let b = sharedBuffers.get(key);
    if (!b) b = this.mono(key, modelSamples(model, root, layer, seed, variant), MODEL_SR);
    return b;
  }

  /** Note soutenue physique (archet/vent) bouclée, prise seedée. */
  sustained(timbre: Timbre, root: number, layer: number, seed: number): { buffer: AudioBuffer; loopStart: number; loopEnd: number } {
    const d = sustainedSamples(timbre, root, layer, seed);
    const b = this.mono(`sus|${timbre}|${root}|${layer}|${seed}`, d.data, MODEL_SR);
    return { buffer: b, loopStart: d.loopStart, loopEnd: d.loopEnd };
  }

  /** A decoded sample of a SoundFont bank (warmed by banks.warm), or null if it is not ready. */
  bank(id: string, index: number): AudioBuffer | null {
    const audio = banks.sample(id, index);
    if (!audio || !audio.channels[0] || audio.channels[0].length < 2) return null;
    let b = bankBuffers.get(audio);
    if (!b) {
      // stéréo préservée : buffer au nombre de canaux du sample SFZ
      const chans = Math.max(1, Math.min(2, audio.channels.length));
      b = this.ctx.createBuffer(chans, audio.channels[0].length, audio.sampleRate);
      for (let i = 0; i < chans; i++) b.getChannelData(i).set(audio.channels[i]);
      bankBuffers.set(audio, b);
    }
    return b;
  }

  /** A synthesized drum played backwards (reverse cymbal swells). */
  reversedDrum(sound: DrumSound): AudioBuffer {
    const rate = this.ctx.sampleRate;
    const key = `rev|${drumKey(sound)}@${rate}`;
    let b = sharedBuffers.get(key);
    if (!b) b = this.mono(key, new Float32Array(drumSamples(sound, rate)).reverse(), rate);
    return b;
  }

  sample(id: string | undefined, reverse = false): AudioBuffer | null {
    const entry = this.store.get(id);
    if (!entry || !id) return null;
    let c = sharedSampleBufs.get(id);
    if (!c || c.data !== entry.data) {
      c = { data: entry.data, fwd: toAudioBuffer(this.ctx, entry.data) };
      sharedSampleBufs.set(id, c);
    }
    if (!reverse) return c.fwd;
    if (!c.rev) {
      c.rev = toAudioBuffer(this.ctx, {
        sampleRate: entry.data.sampleRate,
        channels: entry.data.channels.map((ch) => new Float32Array(ch).reverse()),
      });
      sharedSampleBufs.set(id, c); // poids doublé comptabilisé
    }
    return c.rev;
  }

  noise(): AudioBuffer {
    const rate = this.ctx.sampleRate;
    const key = `noise@${rate}`;
    let b = sharedBuffers.get(key);
    if (!b) {
      const len = rate * 2;
      b = this.ctx.createBuffer(1, len, rate);
      const d = b.getChannelData(0);
      let s = 12345;
      for (let i = 0; i < len; i++) {
        s = (s * 1664525 + 1013904223) >>> 0;
        d[i] = (s / 4294967296) * 2 - 1;
      }
      sharedBuffers.set(key, b);
    }
    return b;
  }
}
