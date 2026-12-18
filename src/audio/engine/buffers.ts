import type { AudioData, DrumSound, InstrumentModel, Project, Timbre } from '../../core/types';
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
};
export function modelVariants(model: InstrumentModel): number {
  return MODEL_VARIANTS_BY_MODEL[model] ?? MODEL_VARIANTS;
}
/** Prises par note soutenue (cordes/vents) : notes longues, pool de 2. */
export const SUSTAINED_VARIANTS = 2;

export const hashKey = hash32;

/** Graine de la prise `variant` d'une note modélisée (clé de cache incluse). */
export function modelSeed(model: InstrumentModel, root: number, layer: number, variant: number): number {
  return modelVariantSeed(hashKey(`${model}|${root}|${layer}`), variant);
}

function modelKey(model: InstrumentModel, root: number, layer: number, seed: number): string {
  return `${model}|${root}|${layer}|${seed}`;
}

export function modelSamples(model: InstrumentModel, root: number, layer: number, seed?: number): Float32Array {
  const key = modelKey(model, root, layer, seed ?? 0);
  let d = modelData.get(key);
  if (!d) {
    d = renderModelNote(model, root, layer, MODEL_SR, seed === undefined ? {} : { seed });
    modelData.set(key, d);
  }
  return d;
}

/** Compteur round-robin par clé (piste+note) : 0,1,2… modulo pool. */
export class RoundRobin {
  private counts = new Map<string, number>();
  next(key: string, pool: number): number {
    const n = this.counts.get(key) ?? 0;
    this.counts.set(key, n + 1);
    if (this.counts.size > 512) this.counts.clear();
    return ((n % pool) + pool) % pool;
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
              key, priority: v,
              cached: () => modelData.has(key),
              render: () => { modelSamples(model, root, layer, seed); },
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
              key, priority: v,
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

/** Combien de buffers du projet ne sont pas encore rendus. */
export function warmRemaining(project: Project): number {
  return warmPlan(project).filter((j) => !j.cached()).length;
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
  for (const job of warmPlan(project)) {
    if (job.priority > maxPriority || job.cached()) continue;
    if (n > 0 && performance.now() >= deadline) break;
    job.render();
    n++;
  }
  return n;
}

export function toAudioBuffer(ctx: BaseAudioContext, data: AudioData): AudioBuffer {
  const chans = Math.max(1, data.channels.length);
  const len = Math.max(1, data.channels[0]?.length ?? 1);
  const buf = ctx.createBuffer(chans, len, data.sampleRate);
  data.channels.forEach((c, i) => buf.getChannelData(i).set(c.subarray(0, len)));
  return buf;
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

interface SampleBuffers {
  version: number;
  fwd: AudioBuffer;
  rev?: AudioBuffer;
}

/** Audio buffers for one context: rendered drums, samples, noise. */
export class BufferCache {
  // Une seule borne LRU pour les quatre familles qui partagent cette map
  // (batteries, notes modélisées, échantillons de banques, batteries
  // inversées) : avant, seul drum() évacuait, les trois autres chemins
  // grossissaient sans limite dans la même map (audit P4). Plafond
  // historique de 400 entrées, conservé.
  private drums = new LruCache<string, AudioBuffer>({
    maxEntries: 400, maxWeight: 96 * 1024 * 1024, weightOf: bufferBytes,
  });
  // Les AudioBuffers des samples des projets précédents restaient en mémoire
  // toute la session. Bornés en nombre et en octets ; un buffer évincé est
  // simplement recréé au prochain appel, et une source en cours de lecture
  // garde sa propre référence, donc l'éviction ne coupe aucun son.
  private sampleBufs = new LruCache<string, SampleBuffers>({
    maxEntries: 64,
    maxWeight: 128 * 1024 * 1024,
    weightOf: (c) => bufferBytes(c.fwd) + (c.rev ? bufferBytes(c.rev) : 0),
  });
  private noiseBuf: AudioBuffer | null = null;

  /**
   * `store` is where sample audio is read from: the live library by
   * default, or a staged one while a new beat is being generated, so the
   * agents hear their samples before the library is swapped in.
   */
  constructor(
    private ctx: BaseAudioContext,
    private store: SampleStore = samples,
  ) {}

  drum(sound: DrumSound): AudioBuffer {
    const key = drumKey(sound);
    let b = this.drums.get(key);
    if (!b) {
      const data = drumSamples(sound, this.ctx.sampleRate);
      b = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
      b.getChannelData(0).set(data);
      this.drums.set(key, b);
    }
    return b;
  }

  /** One rendered note of a modelled instrument (at MODEL_SR: the context resamples it). */
  model(model: InstrumentModel, root: number, layer: number, seed?: number): AudioBuffer {
    const key = `model|${modelKey(model, root, layer, seed ?? 0)}`;
    let b = this.drums.get(key);
    if (!b) {
      const data = modelSamples(model, root, layer, seed);
      b = this.ctx.createBuffer(1, data.length, MODEL_SR);
      b.getChannelData(0).set(data);
      this.drums.set(key, b);
    }
    return b;
  }

  /** Note soutenue physique (archet/vent) bouclée, prise seedée. */
  sustained(timbre: Timbre, root: number, layer: number, seed: number): { buffer: AudioBuffer; loopStart: number; loopEnd: number } {
    const key = `sus|${timbre}|${root}|${layer}|${seed}`;
    let b = this.drums.get(key);
    const d = sustainedSamples(timbre, root, layer, seed);
    if (!b) {
      b = this.ctx.createBuffer(1, d.data.length, MODEL_SR);
      b.getChannelData(0).set(d.data);
      this.drums.set(key, b);
    }
    return { buffer: b, loopStart: d.loopStart, loopEnd: d.loopEnd };
  }

  /** A decoded sample of a SoundFont bank (warmed by banks.warm), or null if it is not ready. */
  bank(id: string, index: number): AudioBuffer | null {
    const key = `bank|${id}|${index}`;
    let b = this.drums.get(key);
    if (!b) {
      const audio = banks.sample(id, index);
      if (!audio || !audio.channels[0] || audio.channels[0].length < 2) return null;
      // stéréo préservée : buffer au nombre de canaux du sample SFZ
      const chans = Math.max(1, Math.min(2, audio.channels.length));
      b = this.ctx.createBuffer(chans, audio.channels[0].length, audio.sampleRate);
      for (let i = 0; i < chans; i++) b.getChannelData(i).set(audio.channels[i]);
      this.drums.set(key, b);
    }
    return b;
  }

  /** A synthesized drum played backwards (reverse cymbal swells). */
  reversedDrum(sound: DrumSound): AudioBuffer {
    const key = `rev|${drumKey(sound)}`;
    let b = this.drums.get(key);
    if (!b) {
      const data = drumSamples(sound, this.ctx.sampleRate);
      b = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
      b.getChannelData(0).set(new Float32Array(data).reverse());
      this.drums.set(key, b);
    }
    return b;
  }

  sample(id: string | undefined, reverse = false): AudioBuffer | null {
    const entry = this.store.get(id);
    if (!entry || !id) return null;
    let c = this.sampleBufs.get(id);
    if (!c || c.version !== entry.version) {
      c = { version: entry.version, fwd: toAudioBuffer(this.ctx, entry.data) };
      this.sampleBufs.set(id, c);
    }
    if (!reverse) return c.fwd;
    if (!c.rev) {
      c.rev = toAudioBuffer(this.ctx, {
        sampleRate: entry.data.sampleRate,
        channels: entry.data.channels.map((ch) => new Float32Array(ch).reverse()),
      });
      // le poids de l'entrée vient de doubler : reposer pour le comptabiliser
      this.sampleBufs.set(id, c);
    }
    return c.rev;
  }

  noise(): AudioBuffer {
    if (!this.noiseBuf) {
      const len = this.ctx.sampleRate * 2;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      let s = 12345;
      for (let i = 0; i < len; i++) {
        s = (s * 1664525 + 1013904223) >>> 0;
        d[i] = (s / 4294967296) * 2 - 1;
      }
    }
    return this.noiseBuf;
  }
}
