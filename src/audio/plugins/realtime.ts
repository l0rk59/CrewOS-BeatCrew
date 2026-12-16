/**
 * Noyaux temps réel des plugins internes « difficiles » (gate, de-esser,
 * restauration, pitch/formant) + règles partagées moteur/plugins :
 * verrous manuels inviolables (automation comprise), segments d'automation
 * fidèles, A/B à niveau égal, CPU mesuré, mastering/QC hors-ligne.
 *
 * Ces noyaux purs sont la référence testable ; le même algorithme tourne
 * dans l'AudioWorklet (worklet.ts) pour le live et l'export offline, avec
 * des AudioParam a-rate donc une automation échantillon-précise.
 * Aucun code/preset/sample/interface de plugin externe : DSP original,
 * formules biquad RBJ standard du domaine public.
 */
import type { InternalPluginInstance } from '../../core/types';
import { approximateTruePeakDb, audioQc, softClipCeiling, translationAudit } from '../dsp/excellence';

export type PluginParams = Record<string, number>;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
const dbToGain = (db: number) => Math.pow(10, db / 20);
const gainToDb = (g: number) => 20 * Math.log10(Math.max(1e-9, g));

/** Familles d'instruments jouables par le moteur (id plugin -> famille). */
export const INSTRUMENT_PLUGIN_FAMILIES: Record<string, string> = {
  'sub-synth': 'synth-subtractive', 'fm-synth': 'synth-fm', wavetable: 'synth-wavetable',
  additive: 'synth-additive', granular: 'synth-granular', physical: 'synth-physical',
  sampler: 'sampler', drums: 'drums', bass: 'bass', 'keys-strings': 'keys-strings',
  guitar: 'guitar', winds: 'winds', 'world-perc': 'world-percussion', voice: 'voice',
};
/** Effets insérés en AudioWorklet (pas de nœud natif fidèle équivalent). */
export const INSERT_PLUGIN_IDS = ['gate', 'deesser', 'restoration', 'pitch-formant'] as const;
export type InsertPluginId = (typeof INSERT_PLUGIN_IDS)[number];
export const isInsertPlugin = (id: string): id is InsertPluginId =>
  (INSERT_PLUGIN_IDS as readonly string[]).includes(id);

/** Latence algorithmique réelle de chaque insert (échantillons). */
export const INSERT_LATENCY_SAMPLES: Record<InsertPluginId, number> = {
  gate: 128, deesser: 0, restoration: 2, 'pitch-formant': 1024,
};

/** Latence totale des inserts actifs d'une chaîne (compensation PDC). */
export function insertLatencySamples(
  instances: InternalPluginInstance[] | undefined,
): number {
  return (instances ?? [])
    .filter((inst) => !inst.bypass && isInsertPlugin(inst.pluginId))
    .reduce((sum, inst) => sum + INSERT_LATENCY_SAMPLES[inst.pluginId as InsertPluginId], 0);
}

/* ---------------------------------------------------------- biquad RBJ */
export class Biquad {
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  constructor(private sr: number) {}
  set(type: 'lowpass' | 'highpass' | 'peaking' | 'notch', freq: number, q = 0.707, gainDb = 0): this {
    const f = clamp(freq, 10, this.sr * 0.49);
    const w = (2 * Math.PI * f) / this.sr;
    const alpha = Math.sin(w) / (2 * Math.min(100, Math.max(0.1, Number.isFinite(q) ? q : 0.707)));
    const cos = Math.cos(w);
    const A = Math.pow(10, (Number.isFinite(gainDb) ? Math.max(-48, Math.min(48, gainDb)) : 0) / 40);
    let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
    if (type === 'lowpass') { b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; }
    else if (type === 'highpass') { b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; }
    else if (type === 'peaking') { b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A; }
    else { b0 = 1; b1 = -2 * cos; b2 = 1; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
    return this;
  }
  process(x: number): number {
    const v = Number.isFinite(x) ? x : 0;
    const y = this.b0 * v + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    if (!Number.isFinite(y)) { this.reset(); return 0; }
    this.x2 = this.x1; this.x1 = v; this.y2 = this.y1; this.y1 = y;
    return y;
  }
  reset(): void { this.x1 = this.x2 = this.y1 = this.y2 = 0; }
}

/* ------------------------------------------------- processeurs étatiques */
export interface ProcessOptions {
  sidechain?: Float32Array;
  /** Trajectoire d'automation : paramètres cibles à l'échantillon i (lissés en interne, anti-zipper). */
  paramAt?: (sample: number) => PluginParams;
}
export interface RealtimeProcessor {
  readonly id: InsertPluginId;
  readonly latencySamples: number;
  reset(): void;
  process(input: Float32Array, params: PluginParams, opts?: ProcessOptions): Float32Array;
}

/** Lissage de paramètres un-pôle (~5 ms) : aucune automation ne « zippe ». */
abstract class Base implements RealtimeProcessor {
  abstract readonly id: InsertPluginId;
  abstract readonly latencySamples: number;
  protected smooth: PluginParams | null = null;
  constructor(protected sr: number) {}
  reset(): void { this.smooth = null; this.resetState(); }
  protected abstract resetState(): void;
  protected abstract step(x: number, p: PluginParams, side: number): number;
  process(input: Float32Array, params: PluginParams, opts: ProcessOptions = {}): Float32Array {
    const out = new Float32Array(input.length);
    if (!this.smooth) this.smooth = { ...params }; // premier bloc : pas de rampe depuis des défauts
    const k = 1 - Math.exp(-1 / (this.sr * 0.005));
    const keys = Object.keys(params);
    let settled = false;
    for (let i = 0; i < input.length; i++) {
      if (!settled) {
        const target = opts.paramAt ? opts.paramAt(i) : params;
        let maxDiff = 0;
        for (const key of keys) {
          const cur = this.smooth[key];
          const goal = target[key]!;
          if (cur === undefined) this.smooth[key] = goal;
          else {
            const diff = goal - cur;
            maxDiff = Math.max(maxDiff, Math.abs(diff));
            this.smooth[key] = cur + diff * k;
          }
        }
        // paramètres statiques convergés : plus aucun coût de lissage
        if (!opts.paramAt && maxDiff < 1e-7) settled = true;
      }
      const x = Number.isFinite(input[i]) ? input[i]! : 0;
      const side = opts.sidechain && Number.isFinite(opts.sidechain[i]) ? opts.sidechain[i]! : x;
      out[i] = this.step(x, this.smooth, side);
    }
    return out;
  }
}

/** Gate/expander lookahead : le détecteur voit le signal avant la sortie retardée. */
export class GateProcessor extends Base {
  readonly id = 'gate' as const;
  readonly latencySamples = 128;
  private delay = new Float32Array(128);
  private pos = 0;
  private env = 0;
  private gain = 0;
  private holdLeft = 0;
  private open = false;
  protected resetState(): void {
    this.delay.fill(0); this.pos = 0; this.env = 0; this.gain = 0; this.holdLeft = 0; this.open = false;
  }
  protected step(x: number, p: PluginParams, side: number): number {
    const threshold = dbToGain(clamp(p.threshold ?? -42, -80, 0));
    const floor = dbToGain(-clamp(p.range ?? 24, 0, 60));
    const attackMs = clamp(p.attack ?? 1, 0.05, 100);
    const releaseMs = clamp(p.release ?? 120, 5, 2000);
    const det = Math.abs(side);
    const aEnv = Math.exp(-1 / (this.sr * 0.001));
    const rEnv = Math.exp(-1 / (this.sr * 0.05));
    this.env = det > this.env ? aEnv * this.env + (1 - aEnv) * det : rEnv * this.env + (1 - rEnv) * det;
    // hystérésis 3 dB : pas de battement autour du seuil
    if (!this.open && this.env >= threshold) { this.open = true; this.holdLeft = Math.round((clamp(p.hold ?? 40, 0, 500) / 1000) * this.sr); }
    else if (this.open) {
      if (this.env >= threshold * dbToGain(-3)) this.holdLeft = Math.round((clamp(p.hold ?? 40, 0, 500) / 1000) * this.sr);
      else if (this.holdLeft > 0) this.holdLeft--;
      else this.open = false;
    }
    const target = this.open ? 1 : floor;
    const tau = target > this.gain ? attackMs / 1000 : releaseMs / 1000;
    const k = 1 - Math.exp(-1 / (this.sr * tau));
    this.gain += (target - this.gain) * k;
    const delayed = this.delay[this.pos]!;
    this.delay[this.pos] = x;
    this.pos = (this.pos + 1) % this.delay.length;
    return delayed * this.gain;
  }
}

/** De-esser split-band : seule la bande aiguë au-dessus du crossover est réduite. */
export class DeEsserProcessor extends Base {
  readonly id = 'deesser' as const;
  readonly latencySamples = 0;
  private lp: Biquad;
  private env = 0;
  private gainHigh = 1;
  private lastFreq = -1;
  constructor(sr: number) { super(sr); this.lp = new Biquad(sr); }
  protected resetState(): void { this.lp.reset(); this.env = 0; this.gainHigh = 1; this.lastFreq = -1; }
  protected step(x: number, p: PluginParams): number {
    const freq = clamp(p.freq ?? 6500, 2000, 14000);
    if (Math.abs(freq - this.lastFreq) > 1) { this.lp.set('lowpass', freq, 0.707); this.lastFreq = freq; }
    const low = this.lp.process(x);
    const high = x - low;
    const det = Math.abs(high);
    const a = Math.exp(-1 / (this.sr * (clamp(p.attack ?? 1, 0.05, 50) / 1000)));
    const r = Math.exp(-1 / (this.sr * (clamp(p.release ?? 60, 5, 1000) / 1000)));
    this.env = det > this.env ? a * this.env + (1 - a) * det : r * this.env + (1 - r) * det;
    const overDb = gainToDb(this.env) - clamp(p.threshold ?? -22, -60, 0);
    const reductionDb = clamp(overDb * 0.9, 0, clamp(p.range ?? 6, 0, 18));
    const target = dbToGain(-reductionDb);
    const k = 1 - Math.exp(-1 / (this.sr * 0.003));
    this.gainHigh += (target - this.gainHigh) * k;
    return low + high * this.gainHigh;
  }
}

/**
 * Restauration douce : de-click médian (lookahead 2 éch.), de-hum notch
 * harmonique 50/60 Hz, de-noise expander sur la bande aiguë.
 * Ne prétend pas à une restauration spectrale ML : bornée et sans artefact
 * musical majeur sur signal propre (testé).
 */
export class RestorationProcessor extends Base {
  readonly id = 'restoration' as const;
  readonly latencySamples = 2;
  private hist = new Float32Array(5);
  private scratch = new Float32Array(5);
  private notches: Biquad[];
  private lp: Biquad;
  private envHigh = 0;
  private lastHum = -1;
  constructor(sr: number) {
    super(sr);
    this.notches = [0, 1, 2, 3].map(() => new Biquad(sr));
    this.lp = new Biquad(sr).set('lowpass', 4000, 0.707);
  }
  protected resetState(): void {
    this.hist.fill(0); this.notches.forEach((n) => n.reset()); this.lp.reset();
    this.envHigh = 0; this.lastHum = -1;
  }
  protected step(x: number, p: PluginParams): number {
    this.hist.copyWithin(0, 1);
    this.hist[4] = x;
    const centre = this.hist[2]!;
    const declick = clamp(p.declick ?? 0.5, 0, 1);
    let y = centre;
    if (declick > 0.001) {
      this.scratch.set(this.hist);
      this.scratch.sort();
      const median = this.scratch[2]!;
      const threshold = 0.55 - 0.45 * declick;
      if (Math.abs(centre - median) > threshold) y = centre + (median - centre) * declick;
    }
    const dehum = clamp(p.dehum ?? 0.4, 0, 1);
    if (dehum > 0.001) {
      const hum = (p.humFreq ?? 50) >= 55 ? 60 : 50;
      if (hum !== this.lastHum) {
        this.notches.forEach((n, i) => n.set('notch', hum * (i + 1), 18));
        this.lastHum = hum;
      }
      let notched = y;
      for (const n of this.notches) notched = n.process(notched);
      y = y * (1 - dehum) + notched * dehum;
    }
    const denoise = clamp(p.denoise ?? 0.35, 0, 1);
    if (denoise > 0.001) {
      const low = this.lp.process(y);
      const high = y - low;
      const det = Math.abs(high);
      const r = Math.exp(-1 / (this.sr * 0.08));
      this.envHigh = det > this.envHigh ? 0.7 * this.envHigh + 0.3 * det : r * this.envHigh + (1 - r) * det;
      const floor = 1 - 0.85 * denoise;
      const gainHigh = floor + (1 - floor) * clamp(this.envHigh / 0.03, 0, 1);
      y = low + high * gainHigh;
    }
    return y;
  }
}

/**
 * Pitch/formant granulaire OLA : deux grains Hann décalés d'un demi-cycle,
 * délai modulé en dent de scie. Formant = paire de peaking décalée en
 * fréquence (approximation étiquetée, pas un vocodeur spectral).
 */
export class PitchFormantProcessor extends Base {
  readonly id = 'pitch-formant' as const;
  readonly latencySamples = 1024;
  private ring = new Float32Array(16384);
  private write = 0;
  private phase = 0;
  private formantA: Biquad;
  private formantB: Biquad;
  private lastFormant = 999;
  constructor(sr: number) {
    super(sr);
    this.formantA = new Biquad(sr);
    this.formantB = new Biquad(sr);
  }
  protected resetState(): void {
    this.ring.fill(0); this.write = 0; this.phase = 0;
    this.formantA.reset(); this.formantB.reset(); this.lastFormant = 999;
  }
  private read(delaySamples: number): number {
    const size = this.ring.length;
    const pos = ((this.write - delaySamples) % size + size) % size;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    return this.ring[i0]! * (1 - frac) + this.ring[(i0 + 1) % size]! * frac;
  }
  protected step(x: number, p: PluginParams): number {
    const semis = clamp(p.semitones ?? 0, -24, 24) + clamp(p.cents ?? 0, -100, 100) / 100;
    const ratio = Math.pow(2, semis / 12);
    const window = 2048;
    this.ring[this.write] = x;
    this.write = (this.write + 1) % this.ring.length;
    // ratio > 1 : le délai décroît (lecture plus rapide que l'écriture)
    this.phase += (1 - ratio) / window;
    this.phase -= Math.floor(this.phase);
    let wet = 0;
    for (let g = 0; g < 2; g++) {
      const ph = (this.phase + g * 0.5) % 1;
      const hann = Math.sin(Math.PI * ph) ** 2;
      wet += this.read(64 + ph * window) * hann;
    }
    const formant = clamp(p.formant ?? 0, -12, 12);
    if (Math.abs(formant - this.lastFormant) > 0.05) {
      const scale = Math.pow(2, formant / 12);
      const gainDb = clamp(formant * 0.7, -8, 8);
      this.formantA.set('peaking', 800 * scale, 1.1, gainDb);
      this.formantB.set('peaking', 2400 * scale, 1.1, gainDb * 0.7);
      this.lastFormant = formant;
    }
    if (Math.abs(formant) > 0.01) wet = this.formantB.process(this.formantA.process(wet));
    const mix = clamp(p.mix ?? 0.3, 0, 1);
    const outGain = dbToGain(clamp(p.output ?? 0, -24, 12));
    return Math.tanh((x * (1 - mix) + wet * mix) * outGain);
  }
}

export function createInsertProcessor(id: InsertPluginId, sampleRate = 44100): RealtimeProcessor {
  switch (id) {
    case 'gate': return new GateProcessor(sampleRate);
    case 'deesser': return new DeEsserProcessor(sampleRate);
    case 'restoration': return new RestorationProcessor(sampleRate);
    case 'pitch-formant': return new PitchFormantProcessor(sampleRate);
  }
}

/** Traitement hors-ligne d'un insert, automation échantillon par échantillon incluse. */
export function processInsertOffline(
  id: InsertPluginId, input: Float32Array, params: PluginParams,
  opts: ProcessOptions & { sampleRate?: number } = {},
): Float32Array {
  return createInsertProcessor(id, opts.sampleRate ?? 44100).process(input, params, opts);
}

/* ------------------------------------------- verrous + automation fidèle */
/**
 * Valeur effective d'un paramètre à un step. Un paramètre verrouillé
 * manuellement est GELÉ : ni un agent ni une lane d'automation (qui a pu
 * être écrite par un agent) ne peuvent le déplacer. C'est l'inviolabilité
 * demandée, appliquée dans le moteur comme dans le registre.
 */
export function effectiveParamValue(inst: InternalPluginInstance, param: string, step = 0): number {
  const base = inst.params[param] ?? 0;
  if (inst.locked.includes(param)) return base;
  const lane = inst.automation.find((a) => a.param === param);
  if (!lane?.points.length) return base;
  const pts = [...lane.points].sort((a, b) => a.step - b.step);
  if (step <= pts[0]!.step) return pts[0]!.value;
  for (let i = 1; i < pts.length; i++) {
    if (step <= pts[i]!.step) {
      const a = pts[i - 1]!, b = pts[i]!;
      return a.value + (b.value - a.value) * ((step - a.step) / Math.max(1, b.step - a.step));
    }
  }
  return pts[pts.length - 1]!.value;
}

export interface AutomationSegment { step: number; value: number }
/**
 * Points de rupture exacts d'une lane sur [from, to] : valeur interpolée aux
 * bornes + points intérieurs. Le moteur en fait des rampes AudioParam, donc
 * l'export offline suit la même courbe que le live (pas un échantillon par
 * fenêtre). Paramètre verrouillé : un seul segment constant.
 */
export function automationSegments(
  inst: InternalPluginInstance, param: string, from: number, to: number,
): AutomationSegment[] {
  if (inst.locked.includes(param) || !inst.automation.some((a) => a.param === param && a.points.length)) {
    return [{ step: from, value: effectiveParamValue(inst, param, from) }];
  }
  const lane = inst.automation.find((a) => a.param === param)!;
  const interior = lane.points
    .filter((pt) => pt.step > from && pt.step < to)
    .sort((a, b) => a.step - b.step)
    .map((pt) => ({ step: pt.step, value: pt.value }));
  const segments = [
    { step: from, value: effectiveParamValue(inst, param, from) },
    ...interior,
    { step: to, value: effectiveParamValue(inst, param, to) },
  ];
  return segments.filter((s, i) => i === 0 || s.step > segments[i - 1]!.step);
}

/** Écriture agent en lot : refuse verrouillés et mode manuel, rapporte quoi. */
export function agentApplyParams(
  inst: InternalPluginInstance,
  patch: PluginParams,
  clampTo?: (param: string, value: number) => number,
): { instance: InternalPluginInstance; applied: string[]; refused: string[] } {
  const applied: string[] = [];
  const refused: string[] = [];
  const params = { ...inst.params };
  for (const [param, value] of Object.entries(patch)) {
    if (inst.mode === 'manuel' || inst.locked.includes(param) || !Number.isFinite(value)) {
      refused.push(param);
    } else {
      params[param] = clampTo ? clampTo(param, value) : value;
      applied.push(param);
    }
  }
  return { instance: applied.length ? { ...inst, params } : inst, applied, refused };
}

/* ------------------------------------------------- CPU mesuré / latence */
export interface CpuBenchmark {
  id: InsertPluginId;
  /** % d'un cœur pour traiter en temps réel, MESURÉ sur cette machine. */
  cpuPercentMeasured: number;
  medianMs: number;
  audioSeconds: number;
  latencySamples: number;
  latencyMs: number;
  label: string;
}
export function benchmarkInsert(id: InsertPluginId, sampleRate = 44100, audioSeconds = 0.5, runs = 5): CpuBenchmark {
  const n = Math.round(sampleRate * audioSeconds);
  const input = new Float32Array(n);
  let seed = 22222;
  for (let i = 0; i < n; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    input[i] = 0.4 * Math.sin((2 * Math.PI * 440 * i) / sampleRate) + 0.2 * (seed / 4294967296 - 0.5);
  }
  const params: PluginParams = {
    threshold: -24, range: 12, hold: 40, attack: 1, release: 120, freq: 6500,
    declick: 0.5, denoise: 0.35, dehum: 0.4, humFreq: 50,
    semitones: 5, cents: 0, formant: 2, mix: 0.5, output: 0,
  };
  const times: number[] = [];
  for (let r = 0; r < runs + 1; r++) {
    const proc = createInsertProcessor(id, sampleRate);
    const t0 = performance.now();
    proc.process(input, params);
    const ms = performance.now() - t0;
    if (r > 0) times.push(ms); // premier run = échauffement JIT, écarté
  }
  times.sort((a, b) => a - b);
  const medianMs = times[Math.floor(times.length / 2)]!;
  const latencySamples = createInsertProcessor(id, sampleRate).latencySamples;
  return {
    id,
    cpuPercentMeasured: Math.round((medianMs / (audioSeconds * 1000)) * 100 * 100) / 100,
    medianMs: Math.round(medianMs * 100) / 100,
    audioSeconds,
    latencySamples,
    latencyMs: Math.round((latencySamples / sampleRate) * 1000 * 100) / 100,
    label: 'CPU mesuré localement (machine-dépendant), pas une estimation catalogue.',
  };
}

/* ------------------------------------------------------------ A/B honnête */
export interface AbLevelMatched {
  gainDbAppliedToB: number;
  a: { peakDb: number; rmsDb: number; crestDb: number; zeroCrossRate: number };
  b: { peakDb: number; rmsDb: number; crestDb: number; zeroCrossRate: number };
  crestDeltaDb: number;
  verdict: string;
  label: string;
}
function bufferStats(buf: Float32Array, gain = 1) {
  let peak = 0, sumSq = 0, crossings = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i]! * gain;
    peak = Math.max(peak, Math.abs(x));
    sumSq += x * x;
    if (i > 0 && (buf[i - 1]! < 0) !== (buf[i]! < 0)) crossings++;
  }
  const rms = buf.length ? Math.sqrt(sumSq / buf.length) : 0;
  return {
    peakDb: peak > 0 ? gainToDb(peak) : -Infinity,
    rmsDb: rms > 0 ? gainToDb(rms) : -Infinity,
    crestDb: peak > 0 && rms > 0 ? gainToDb(peak / rms) : 0,
    zeroCrossRate: buf.length ? crossings / buf.length : 0,
  };
}
/** A/B à RMS égal : le plus fort ne gagne plus par défaut. */
export function abLevelMatched(a: Float32Array, b: Float32Array): AbLevelMatched {
  const statsA = bufferStats(a);
  const statsBraw = bufferStats(b);
  const gainDb = clamp(statsA.rmsDb - statsBraw.rmsDb, -12, 12);
  const statsB = bufferStats(b, dbToGain(gainDb));
  const crestDeltaDb = Math.round((statsB.crestDb - statsA.crestDb) * 100) / 100;
  return {
    gainDbAppliedToB: Math.round(gainDb * 100) / 100,
    a: statsA, b: statsB, crestDeltaDb,
    verdict: Math.abs(crestDeltaDb) < 0.5
      ? 'Dynamique quasi identique à niveau égal : choisir à l’oreille.'
      : crestDeltaDb > 0
        ? 'B garde plus de crête/dynamique à niveau égal.'
        : 'B est plus dense/compressé à niveau égal.',
    label: 'Comparaison RMS-égalée ; ne remplace pas une écoute aveugle.',
  };
}

/* ------------------------------------------------ mastering / QC offline */
export interface MasterOfflineResult {
  channels: Float32Array[];
  loudnessApproxLufs: number;
  truePeakDbApprox: number;
  gainAppliedDb: number;
  qc: ReturnType<typeof audioQc>;
  translation: ReturnType<typeof translationAudit>;
  label: string;
}
/**
 * Mastering hors-ligne déterministe : largeur M/S, glue stéréo-liée,
 * ceiling soft-clip puis trim itératif sur true-peak approximatif.
 * Loudness = RMS pondéré simple, étiqueté approximatif (pas BS.1770 certifié).
 */
export function masterOffline(
  channels: Float32Array[], sampleRate: number, params: PluginParams = {},
): MasterOfflineResult {
  const ceilingDb = clamp(params.ceiling ?? -1, -6, 0);
  const width = clamp(params.width ?? 0.95, 0, 1.5);
  const glue = clamp(params.glue ?? 0.4, 0, 1);
  const frames = channels[0]?.length ?? 0;
  const stereo = channels.length >= 2;
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  let env = 0;
  const threshold = dbToGain(-glue * 18);
  const ratio = 1 + glue * 2.5;
  const aEnv = Math.exp(-1 / (sampleRate * 0.03));
  const rEnv = Math.exp(-1 / (sampleRate * 0.2));
  for (let i = 0; i < frames; i++) {
    let l = Number.isFinite(channels[0]![i]) ? channels[0]![i]! : 0;
    let r = stereo ? (Number.isFinite(channels[1]![i]) ? channels[1]![i]! : 0) : l;
    if (stereo && width !== 1) {
      const mid = (l + r) / 2;
      const side = ((l - r) / 2) * width;
      l = mid + side; r = mid - side;
    }
    const det = Math.max(Math.abs(l), Math.abs(r));
    env = det > env ? aEnv * env + (1 - aEnv) * det : rEnv * env + (1 - rEnv) * det;
    if (!Number.isFinite(env)) env = 0;
    const gain = env > threshold ? Math.pow(threshold / env, 1 - 1 / ratio) : 1;
    const makeup = dbToGain(glue * 3);
    const ceiling = dbToGain(ceilingDb);
    // genou transparent : identité sous 70 % du plafond (avant : tanh
    // pleine bande, -0,85 dB et harmoniques -32 dB dès -6 dBFS, glue à 0)
    left[i] = softClipCeiling(l * gain * makeup, ceiling);
    right[i] = softClipCeiling(r * gain * makeup, ceiling);
  }
  const out = stereo ? [left, right] : [left];
  // trim true-peak approximatif : jamais au-dessus du ceiling annoncé
  let gainAppliedDb = 0;
  const tp = approximateTruePeakDb({ sampleRate, channels: out });
  if (Number.isFinite(tp) && tp > ceilingDb) {
    const trim = dbToGain(ceilingDb - tp);
    gainAppliedDb = ceilingDb - tp;
    for (const ch of out) for (let i = 0; i < ch.length; i++) ch[i] *= trim;
  }
  const audio = { sampleRate, channels: out };
  const qc = audioQc(audio);
  return {
    channels: out,
    loudnessApproxLufs: Math.round((qc.rmsDb - 0.7) * 10) / 10,
    truePeakDbApprox: Math.round(approximateTruePeakDb(audio) * 100) / 100,
    gainAppliedDb: Math.round(gainAppliedDb * 100) / 100,
    qc,
    translation: translationAudit(audio),
    label: 'Mastering/QC approximatifs (true-peak 4×, loudness non certifiée BS.1770), écoute réelle requise.',
  };
}
