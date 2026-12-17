// Realistic Audio Engine BeatCrew : réalisme sans gros modèle obligatoire.
// Modélisation physique (cordes Karplus-Strong étendu, membranes modales,
// corps résonants), multisamples round-robin/vélocités/articulations/legato,
// convolution IR (FFT), neural DSP minuscule (MLP résiduel réel), rendu
// hybride par piste, freeze/bounce et QC A/B de réalisme.
//
// Honnêteté : ceci rapproche du réalisme acoustique pour cordes, peaux,
// piano/keys et textures ; ce n'est pas une génération audio neuronale
// type diffusion et ne remplace ni de vrais multisamples licenciés, ni
// l'écoute de Lorenzo.

import type { AudioData, Project, Track } from '../../core/types';
import { audioQc } from './excellence';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const finite = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);

/** PRNG déterministe (mulberry32) : rendus reproductibles, A/B honnêtes. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const midiToFreq = (midi: number) => 440 * 2 ** ((clamp(midi, 0, 127) - 69) / 12);

/* ------------------------------------------------- modélisation physique */

export interface PluckedStringOptions {
  sampleRate?: number;
  seconds?: number;
  velocity?: number; // 0..1
  brightness?: number; // 0..1 position/attaque du médiator
  damping?: number; // 0..1 étouffement
  body?: number; // 0..1 résonance du corps
  seed?: number;
}

/**
 * Corde pincée Karplus-Strong étendu : excitation bruit filtrée selon la
 * vélocité, boucle avec allpass fractionnaire (accordage fin), pertes
 * fréquentielles, puis corps résonant modal. Léger : O(n) par voix.
 */
export function renderPluckedString(midi: number, options: PluckedStringOptions = {}): Float32Array {
  const sr = clamp(Math.round(finite(options.sampleRate ?? 44100, 44100)), 8000, 192000);
  const seconds = clamp(finite(options.seconds ?? 2.5, 2.5), 0.05, 12);
  const velocity = clamp(finite(options.velocity ?? 0.8, 0.8), 0.01, 1);
  const brightness = clamp(finite(options.brightness ?? 0.55, 0.55), 0, 1);
  const damping = clamp(finite(options.damping ?? 0.25, 0.25), 0, 1);
  const body = clamp(finite(options.body ?? 0.5, 0.5), 0, 1);
  const freq = midiToFreq(midi);
  const period = sr / freq;
  const delayLen = Math.max(2, Math.floor(period));
  const frac = period - delayLen;
  const out = new Float32Array(Math.round(sr * seconds));
  const rand = seededRandom(options.seed ?? (midi * 2654435761));
  const line = new Float32Array(delayLen);
  // Excitation : bruit façon médiator, plus doux à basse vélocité.
  let lp = 0;
  const lpCoef = 0.15 + 0.75 * brightness * (0.4 + 0.6 * velocity);
  for (let i = 0; i < delayLen; i++) {
    const noise = rand() * 2 - 1;
    lp += lpCoef * (noise - lp);
    line[i] = lp * velocity;
  }
  const loss = 0.996 - 0.05 * damping - 0.012 * (freq / 4000);
  const stretch = 0.5 - 0.28 * brightness; // filtre de boucle
  let idx = 0;
  let apPrevIn = 0;
  let apPrevOut = 0;
  const apCoef = frac > 0.001 ? (1 - frac) / (1 + frac) : 0;
  for (let n = 0; n < out.length; n++) {
    const cur = line[idx];
    const next = line[(idx + 1) % delayLen];
    let filtered = loss * ((1 - stretch) * cur + stretch * next);
    // Allpass fractionnaire pour l'accordage sous-échantillon.
    const ap = apCoef * filtered + apPrevIn - apCoef * apPrevOut;
    apPrevIn = filtered;
    apPrevOut = ap;
    filtered = ap;
    line[idx] = filtered;
    out[n] = cur;
    idx = (idx + 1) % delayLen;
  }
  if (body > 0.01) {
    const resonated = modalBody(out, sr, [freq * 0.5, freq, freq * 2.76, 110, 220], body * 0.35);
    for (let i = 0; i < out.length; i++) out[i] = out[i] * (1 - body * 0.4) + resonated[i] * body * 0.8;
  }
  return normalizePeak(out, 0.89 * velocity + 0.05);
}

export interface MembraneOptions {
  sampleRate?: number;
  seconds?: number;
  velocity?: number;
  tension?: number; // 0..1
  damping?: number;
  seed?: number;
}

/**
 * Inclinaison spectrale de membrane selon la frappe (v4) : un coup
 * fort excite les modes aigus, un coup doux ne garde que le fondamental.
 * Facteur du mode m, borné, neutre ≈ vel 0,6 pour les modes graves.
 */
export function membraneModeTilt(velocity: number, mode: number): number {
  const v = clamp(finite(velocity, 0.85), 0.01, 1);
  return Math.pow(0.45 + 0.75 * v, Math.max(0, mode) * 0.55);
}

/** Membrane modale (kick/snare/tom acoustiques) : modes de Bessel approchés. */
export function renderMembrane(midi: number, options: MembraneOptions = {}): Float32Array {
  const sr = clamp(Math.round(finite(options.sampleRate ?? 44100, 44100)), 8000, 192000);
  const seconds = clamp(finite(options.seconds ?? 1.2, 1.2), 0.05, 6);
  const velocity = clamp(finite(options.velocity ?? 0.85, 0.85), 0.01, 1);
  const tension = clamp(finite(options.tension ?? 0.5, 0.5), 0, 1);
  const damping = clamp(finite(options.damping ?? 0.4, 0.4), 0, 1);
  const base = midiToFreq(midi) * (0.7 + 0.6 * tension);
  const ratios = [1, 1.59, 2.14, 2.3, 2.65, 2.92, 3.5, 4.06];
  const out = new Float32Array(Math.round(sr * seconds));
  const rand = seededRandom(options.seed ?? 987654321);
  const phases = ratios.map(() => rand() * Math.PI * 2);
  for (let n = 0; n < out.length; n++) {
    const t = n / sr;
    let v = 0;
    for (let m = 0; m < ratios.length; m++) {
      const decay = Math.exp(-t * (6 + damping * 26) * (1 + m * 0.55));
      v += Math.sin(2 * Math.PI * base * ratios[m] * t + phases[m]) * decay
        * membraneModeTilt(velocity, m) / (1 + m * 0.9);
    }
    // Bruit d'attaque de baguette/peau, très court, suit la frappe.
    if (n < sr * 0.012) v += (rand() * 2 - 1) * (1 - n / (sr * 0.012)) * 0.35 * (0.4 + 0.6 * velocity);
    out[n] = v * velocity;
  }
  // Avant : crête normalisée à 0,92 quelle que soit la vélocité —
  // la dynamique était effacée. Maintenant le niveau suit la frappe.
  return normalizePeak(out, 0.3 + 0.62 * velocity);
}

/** Corps résonant : banque de résonateurs deux-pôles (modal synthesis). */
export function modalBody(input: Float32Array, sampleRate: number, modesHz: number[], amount = 0.4): Float32Array {
  const out = new Float32Array(input.length);
  const states = modesHz.slice(0, 12).map((hz) => {
    const f = clamp(hz, 30, sampleRate / 2 - 100);
    const r = 0.995 - Math.min(0.02, f / sampleRate);
    return { r, cos: Math.cos((2 * Math.PI * f) / sampleRate), y1: 0, y2: 0, gain: amount / Math.max(1, modesHz.length) };
  });
  for (let n = 0; n < input.length; n++) {
    let v = 0;
    for (const s of states) {
      const y = input[n] * s.gain + 2 * s.r * s.cos * s.y1 - s.r * s.r * s.y2;
      s.y2 = s.y1;
      s.y1 = y;
      v += y;
    }
    out[n] = v;
  }
  return out;
}

export function normalizePeak(channel: Float32Array, peak = 0.89): Float32Array {
  let max = 0;
  for (const v of channel) max = Math.max(max, Math.abs(v));
  if (max <= 1e-9) return channel;
  const g = clamp(peak, 0.01, 1) / max;
  if (Math.abs(g - 1) < 1e-6) return channel;
  const out = new Float32Array(channel.length);
  for (let i = 0; i < channel.length; i++) out[i] = channel[i] * g;
  return out;
}

/* ---------------------------------------------------------- convolution IR */

function fft(re: Float64Array, im: Float64Array, invert: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((invert ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1;
      let cwi = 0;
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j];
        const ui = im[i + j];
        const vr = re[i + j + len / 2] * cwr - im[i + j + len / 2] * cwi;
        const vi = re[i + j + len / 2] * cwi + im[i + j + len / 2] * cwr;
        re[i + j] = ur + vr;
        im[i + j] = ui + vi;
        re[i + j + len / 2] = ur - vr;
        im[i + j + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
  if (invert) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/** Convolution FFT mono (IR réverbération / corps / ampli). Bornée en taille. */
export function convolveIr(input: Float32Array, ir: Float32Array, wet = 0.35): Float32Array {
  const maxLen = 1 << 21;
  const size = Math.min(maxLen, 1 << Math.ceil(Math.log2(Math.max(2, input.length + ir.length))));
  const aRe = new Float64Array(size);
  const aIm = new Float64Array(size);
  const bRe = new Float64Array(size);
  const bIm = new Float64Array(size);
  aRe.set(input.subarray(0, size));
  // Normalisation d'énergie de l'IR : sans elle, une IR longue explose le
  // gain (mesuré +13 dB de crête sur la reverb noyau).
  let irEnergy = 0;
  for (let i = 0; i < Math.min(ir.length, size); i++) irEnergy += ir[i]! * ir[i]!;
  const irScale = irEnergy > 0 ? 1 / Math.sqrt(irEnergy) : 1;
  for (let i = 0; i < Math.min(ir.length, size); i++) bRe[i] = ir[i]! * irScale;
  fft(aRe, aIm, false);
  fft(bRe, bIm, false);
  for (let i = 0; i < size; i++) {
    const re = aRe[i] * bRe[i] - aIm[i] * bIm[i];
    const im = aRe[i] * bIm[i] + aIm[i] * bRe[i];
    aRe[i] = re;
    aIm[i] = im;
  }
  fft(aRe, aIm, true);
  const outLen = Math.min(maxLen, input.length + ir.length - 1);
  const out = new Float32Array(outLen);
  const w = clamp(wet, 0, 1);
  for (let i = 0; i < outLen; i++) {
    const dry = i < input.length ? input[i] : 0;
    out[i] = dry * (1 - w) + aRe[i] * w;
  }
  return out;
}

/** IR synthétique d'espace (studio/room/hall) déterministe, pré-delay inclus. */
export function syntheticImpulseResponse(
  sampleRate: number,
  kind: 'studio' | 'room' | 'hall' | 'plate' = 'room',
  seed = 424242,
): Float32Array {
  const seconds = kind === 'hall' ? 2.8 : kind === 'plate' ? 1.8 : kind === 'room' ? 1.1 : 0.55;
  const preDelay = Math.round(sampleRate * (kind === 'hall' ? 0.045 : 0.018));
  const out = new Float32Array(Math.round(sampleRate * seconds));
  const rand = seededRandom(seed);
  let lp = 0;
  const damp = kind === 'plate' ? 0.35 : 0.55;
  for (let i = preDelay; i < out.length; i++) {
    const t = (i - preDelay) / sampleRate;
    const noise = rand() * 2 - 1;
    lp += damp * (noise - lp);
    const early = t < 0.08 && rand() > 0.92 ? noise * 0.7 : 0;
    out[i] = (lp + early) * Math.exp(-t * (kind === 'hall' ? 2.2 : 4.5)) * 0.5;
  }
  return out;
}

/* ------------------------------------------------------------ multisamples */

export type Articulation = 'normal' | 'staccato' | 'legato' | 'pizzicato' | 'mute' | 'accent';

export interface MultisampleZone {
  id: string;
  sampleId: string;
  rootMidi: number;
  lowMidi: number;
  highMidi: number;
  velocityLow: number; // 0..127
  velocityHigh: number;
  roundRobin: number;
  articulation: Articulation;
  license: string;
  provenance: string;
}

export interface MultisampleChoice {
  zone: MultisampleZone;
  pitchRatio: number;
  gain: number;
  crossfadeMs: number;
  humanize: { timingMs: number; velocityDelta: number; detuneCents: number };
  reason: string;
}

/**
 * Choix multisample : zone note+vélocité+articulation, round-robin qui
 * évite la répétition immédiate, legato = crossfade, humanisation bornée
 * et déterministe. Aucune zone sans licence claire n'est choisie.
 */
export function chooseMultisample(
  zones: MultisampleZone[],
  input: { midi: number; velocity: number; articulation?: Articulation; previousZoneId?: string; seed?: number; humanize?: number },
): MultisampleChoice | null {
  const velocity = clamp(Math.round(input.velocity), 1, 127);
  const articulation = input.articulation ?? 'normal';
  const usable = zones.filter((z) =>
    z.license.trim().length > 0
    && !/unknown|unclear|non.?commercial/i.test(z.license)
    && input.midi >= z.lowMidi && input.midi <= z.highMidi);
  if (!usable.length) return null;
  const scored = usable.map((zone) => {
    let score = 100;
    if (zone.articulation === articulation) score += 40;
    else if (articulation === 'legato' && zone.articulation === 'normal') score += 10;
    else score -= 25;
    if (velocity >= zone.velocityLow && velocity <= zone.velocityHigh) score += 30;
    else score -= Math.min(30, Math.abs(velocity - (velocity < zone.velocityLow ? zone.velocityLow : zone.velocityHigh)) / 3);
    score -= Math.abs(input.midi - zone.rootMidi) * 2;
    if (zone.id === input.previousZoneId) score -= 18; // anti mitraillette
    return { zone, score };
  }).sort((a, b) => b.score - a.score || a.zone.roundRobin - b.zone.roundRobin);
  const best = scored[0].zone;
  const rand = seededRandom(input.seed ?? (input.midi * 131 + velocity * 17 + best.roundRobin));
  const humanize = clamp(input.humanize ?? 0.5, 0, 1);
  return {
    zone: best,
    pitchRatio: 2 ** ((input.midi - best.rootMidi) / 12),
    gain: 0.35 + 0.65 * (velocity / 127),
    crossfadeMs: articulation === 'legato' ? 90 : articulation === 'staccato' ? 12 : 35,
    humanize: {
      timingMs: (rand() * 2 - 1) * 9 * humanize,
      velocityDelta: Math.round((rand() * 2 - 1) * 7 * humanize),
      detuneCents: (rand() * 2 - 1) * 6 * humanize,
    },
    reason: `Zone ${best.id} (${best.articulation}, RR${best.roundRobin}, racine MIDI ${best.rootMidi}) choisie pour note ${input.midi}, vélocité ${velocity} ; licence « ${best.license} ».`,
  };
}

/* -------------------------------------------------------------- neural DSP */

export interface NeuralDspModel {
  id: string;
  kind: 'saturation' | 'amp' | 'reverb-tail' | 'restore' | 'width';
  format: 'mlp-json' | 'onnx' | 'litert' | 'executorch';
  license: string;
  sizeMb: number;
  /** MLP minuscule intégré : couches [entrée...cachées, sortie]. */
  weights?: number[][][];
  biases?: number[][];
}

export const BUILTIN_NEURAL_DSP: NeuralDspModel[] = [
  {
    id: 'crew-neural-saturation-v1', kind: 'saturation', format: 'mlp-json',
    license: 'CrewOS/BeatCrew local — poids synthétiques maison', sizeMb: 0.01,
    weights: [
      [[1.4], [-1.1], [0.7], [-0.5]],
      [[0.9, -0.8, 0.45, -0.35]],
    ],
    biases: [[0.05, -0.04, 0.02, -0.01], [0]],
  },
  {
    id: 'crew-neural-amp-clean-v1', kind: 'amp', format: 'mlp-json',
    license: 'CrewOS/BeatCrew local — poids synthétiques maison', sizeMb: 0.01,
    weights: [
      [[1.1], [-0.9], [0.45]],
      [[0.95, -0.85, 0.3]],
    ],
    biases: [[0.02, -0.02, 0], [0]],
  },
];

/** Inférence MLP résiduelle réelle, bornée ; modèles externes = adaptateurs. */
export function applyNeuralDsp(channel: Float32Array, model: NeuralDspModel, amount = 0.6): Float32Array {
  if (!model.weights?.length || !model.biases?.length) return channel;
  const out = new Float32Array(channel.length);
  const mix = clamp(amount, 0, 1);
  let lp = 0;
  for (let n = 0; n < channel.length; n++) {
    lp += 0.25 * (channel[n] - lp);
    let activations = [channel[n], lp].slice(0, model.weights[0][0]?.length ?? 1);
    for (let layer = 0; layer < model.weights.length; layer++) {
      const w = model.weights[layer];
      const b = model.biases[layer] ?? [];
      const next: number[] = [];
      for (let unit = 0; unit < w.length; unit++) {
        let sum = b[unit] ?? 0;
        for (let i = 0; i < Math.min(activations.length, w[unit].length); i++) sum += activations[i] * w[unit][i];
        next.push(layer === model.weights.length - 1 ? Math.tanh(sum) : Math.tanh(sum));
      }
      activations = next;
    }
    out[n] = channel[n] * (1 - mix) + activations[0] * mix;
  }
  return out;
}

/* --------------------------------------------------------- rendu hybride */

export type RealisticEngineKind = 'physical-string' | 'physical-membrane' | 'multisample' | 'synth' | 'cloud-audio' | 'cluster-render';

export interface TrackRenderPlan {
  trackId: string;
  trackName: string;
  engine: RealisticEngineKind;
  realism: number; // 0..100 estimé, à valider à l'oreille
  cpuPercent: number;
  freezeRecommended: boolean;
  steps: string[];
  reason: string;
}

export function planHybridRender(project: Project, options: { multisampleZones?: number; cloudAllowed?: boolean; clusterNodes?: number } = {}): TrackRenderPlan[] {
  return project.tracks.map((track: Track) => {
    const role = `${track.role} ${track.name}`.toLowerCase();
    let engine: RealisticEngineKind = 'synth';
    let realism = 62;
    let cpu = 4;
    let reason = 'Synthèse BeatCrew propre et légère, adaptée au PC faible.';
    if (/guitar|guitare|piano|keys|clavier|harp|corde|string/.test(role)) {
      engine = (options.multisampleZones ?? 0) > 0 ? 'multisample' : 'physical-string';
      realism = engine === 'multisample' ? 88 : 78;
      cpu = engine === 'multisample' ? 6 : 9;
      reason = engine === 'multisample'
        ? 'Multisamples licenciés round-robin/vélocités : le plus réaliste en local.'
        : 'Corde pincée modélisée + corps résonant, sans gros modèle.';
    } else if (track.kind === 'drum' || /kick|snare|tom|perc/.test(role)) {
      engine = 'physical-membrane';
      realism = 80;
      cpu = 5;
      reason = 'Membrane modale + attaque, layering avec les drums synthétisés.';
    } else if (/texture|pad|ambient|choir|orchestr/.test(role) && options.cloudAllowed) {
      engine = 'cloud-audio';
      realism = 90;
      cpu = 1;
      reason = 'Texture réaliste via cloud gratuit configuré, puis import/quarantaine/droits.';
    } else if ((options.clusterNodes ?? 0) >= 2 && /master|stem|render/.test(role)) {
      engine = 'cluster-render';
      realism = 84;
      cpu = 2;
      reason = 'Rendu lourd réparti CrewMesh PC + Android.';
    }
    return {
      trackId: track.id,
      trackName: track.name,
      engine,
      realism,
      cpuPercent: cpu,
      freezeRecommended: cpu >= 9,
      steps: [
        `Moteur ${engine}`,
        'Humanisation timing/vélocité bornée',
        'Convolution IR espace + effets auto/manuel verrous préservés',
        'QC réalisme A/B avant freeze',
      ],
      reason,
    };
  });
}

export interface FreezeBounceManifest {
  kind: 'beatcrew-freeze-bounce';
  version: 1;
  projectId: string;
  trackId: string;
  engine: RealisticEngineKind;
  sampleRate: number;
  bitDepth: 24 | 32;
  sourceHash: string;
  frozenAt: string;
  reversible: true;
  note: string;
}

export function freezeBounceManifest(input: {
  project: Project; plan: TrackRenderPlan; sampleRate?: number; bitDepth?: 24 | 32; now?: Date;
}): FreezeBounceManifest {
  const source = `${input.project.id}:${input.plan.trackId}:${input.project.updatedAt}:${input.plan.engine}`;
  let h = 2166136261;
  for (const ch of source) { h ^= ch.codePointAt(0) ?? 0; h = Math.imul(h, 16777619); }
  return {
    kind: 'beatcrew-freeze-bounce', version: 1,
    projectId: input.project.id, trackId: input.plan.trackId, engine: input.plan.engine,
    sampleRate: input.sampleRate ?? 48000, bitDepth: input.bitDepth ?? 32,
    sourceHash: `fnv1a-${(h >>> 0).toString(16).padStart(8, '0')}`,
    frozenAt: (input.now ?? new Date()).toISOString(), reversible: true,
    note: 'Freeze réversible : le MIDI et les réglages manuels verrouillés restent la source de vérité.',
  };
}

/* -------------------------------------------------------------- QC réalisme */

export interface RealismQc {
  score: number;
  spectralCentroidHz: number;
  transientRatio: number;
  dynamicRangeDb: number;
  noiseFloorDb: number;
  issues: string[];
  verdict: 'convaincant' | 'a-ameliorer' | 'synthetique';
}

export function realismQc(audio: AudioData): RealismQc {
  const channel = audio.channels[0] ?? new Float32Array(0);
  const sr = audio.sampleRate || 44100;
  let crossings = 0;
  let peak = 0;
  let sumSq = 0;
  let transientEnergy = 0;
  let totalEnergy = 0;
  const transientSamples = Math.min(channel.length, Math.round(sr * 0.03));
  for (let i = 0; i < channel.length; i++) {
    const v = channel[i];
    peak = Math.max(peak, Math.abs(v));
    sumSq += v * v;
    totalEnergy += v * v;
    if (i < transientSamples) transientEnergy += v * v;
    if (i > 0 && Math.sign(v) !== Math.sign(channel[i - 1]) && Math.abs(v) > 0.01) crossings++;
  }
  const duration = Math.max(0.001, channel.length / sr);
  const centroidProxy = clamp((crossings / duration) * 0.5, 40, 16000);
  const rms = Math.sqrt(sumSq / Math.max(1, channel.length));
  const dynamicRangeDb = rms > 1e-9 ? 20 * Math.log10(Math.max(peak, 1e-9) / rms) : 0;
  const tail = channel.subarray(Math.floor(channel.length * 0.9));
  const tailRms = Math.sqrt([...tail].reduce((s, v) => s + v * v, 0) / Math.max(1, tail.length));
  const noiseFloorDb = tailRms > 1e-9 ? 20 * Math.log10(tailRms) : -120;
  const transientRatio = totalEnergy > 0 ? transientEnergy / totalEnergy : 0;
  const qc = audioQc(audio);
  const issues: string[] = [];
  if (centroidProxy < 300) issues.push('Spectre trop sombre : attaque/réalisme faibles.');
  if (centroidProxy > 9000) issues.push('Spectre trop brillant/numérique : adoucir ou filtrer.');
  if (dynamicRangeDb < 6) issues.push('Dynamique écrasée : vélocités/humanisation à renforcer.');
  if (transientRatio < 0.02) issues.push('Attaque peu lisible : transient ou articulation à revoir.');
  if (noiseFloorDb > -45) issues.push('Queue/bruit trop présent pour un rendu propre.');
  issues.push(...qc.issues.slice(0, 3));
  const score = Math.round(clamp(
    92 - issues.length * 9 - Math.abs(centroidProxy - 2200) / 220 - Math.max(0, 10 - dynamicRangeDb) * 1.5,
    5, 98,
  ));
  return {
    score,
    spectralCentroidHz: Math.round(centroidProxy),
    transientRatio: Number(transientRatio.toFixed(4)),
    dynamicRangeDb: Number(dynamicRangeDb.toFixed(2)),
    noiseFloorDb: Number(noiseFloorDb.toFixed(2)),
    issues,
    verdict: score >= 78 ? 'convaincant' : score >= 55 ? 'a-ameliorer' : 'synthetique',
  };
}

export function compareRealismAb(a: AudioData, b: AudioData): { winner: 'A' | 'B' | 'egalite'; a: RealismQc; b: RealismQc; explanationFr: string } {
  const qa = realismQc(a);
  const qb = realismQc(b);
  const winner = Math.abs(qa.score - qb.score) <= 3 ? 'egalite' : qa.score > qb.score ? 'A' : 'B';
  return {
    winner, a: qa, b: qb,
    explanationFr: winner === 'egalite'
      ? `A/B réalisme quasi égal (${qa.score} vs ${qb.score}) : tranche à l'oreille, en aveugle si possible.`
      : `Version ${winner} plus convaincante au QC proxy (${qa.score} vs ${qb.score}) ; validation à l'oreille toujours requise.`,
  };
}

export const REALISTIC_PRESETS = {
  'piano-rap-fr-melancolique': {
    label: 'Piano rap FR mélancolique', engine: 'multisample' as RealisticEngineKind,
    articulation: 'normal' as Articulation, humanize: 0.55, ir: 'room' as const, wet: 0.28,
    note: 'Mineur, espace voix, vélocités douces, reverb courte contrôlée.',
  },
  'guitare-cloud': {
    label: 'Guitare cloud pincée', engine: 'physical-string' as RealisticEngineKind,
    articulation: 'pizzicato' as Articulation, humanize: 0.7, ir: 'hall' as const, wet: 0.38,
    note: 'Cordes modélisées, corps résonant, delay tempo-sync en send.',
  },
  'drums-acoustiques-drill': {
    label: 'Drums acoustiques drill', engine: 'physical-membrane' as RealisticEngineKind,
    articulation: 'accent' as Articulation, humanize: 0.35, ir: 'studio' as const, wet: 0.16,
    note: 'Membranes modales layerées, centre solide, mono compatible.',
  },
  'texture-cinematique': {
    label: 'Texture cinématique hybride', engine: 'cloud-audio' as RealisticEngineKind,
    articulation: 'legato' as Articulation, humanize: 0.45, ir: 'plate' as const, wet: 0.42,
    note: 'Cloud gratuit configuré ou cluster, puis édition locale et droits vérifiés.',
  },
} as const;
