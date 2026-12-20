// Listening tools for the agents: transients, tempo, key, loudness, balance.

import type { AudioData } from '../../core/types';
import { KK_MAJOR, KK_MINOR, NOTE_NAMES, mod } from '../../core/theory';
import { approximateTruePeakDb } from './excellence';

/** Facteurs tournants FFT en cache par taille (cos/sin de -2πk/n). */
const twiddles = new Map<number, { cos: Float64Array; sin: Float64Array }>();
function twiddleTable(n: number): { cos: Float64Array; sin: Float64Array } {
  let t = twiddles.get(n);
  if (!t) {
    const cos = new Float64Array(n / 2);
    const sin = new Float64Array(n / 2);
    for (let k = 0; k < n / 2; k++) {
      const ang = (-2 * Math.PI * k) / n;
      cos[k] = Math.cos(ang);
      sin[k] = Math.sin(ang);
    }
    t = { cos, sin };
    if (twiddles.size > 8) twiddles.clear();
    twiddles.set(n, t);
  }
  return t;
}

/** In-place iterative radix-2 FFT. n must be a power of two. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  const { cos, sin } = twiddleTable(n);
  for (let len = 2; len <= n; len <<= 1) {
    const half = len / 2;
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let j = 0; j < half; j++) {
        const wr = cos[j * step];
        const wi = sin[j * step];
        const a = i + j;
        const b = a + half;
        const xr = re[b];
        const xi = im[b];
        const tr = xr * wr - xi * wi;
        const ti = xr * wi + xi * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

export function toMono(audio: AudioData): Float32Array {
  const [l, r] = audio.channels;
  // Aucun canal (audio dégénéré) : un silence vide plutôt qu'un plantage ;
  // les analyses en aval rendent alors leurs valeurs « rien entendu ».
  if (!l) return new Float32Array(0);
  if (!r) return l;
  const n = Math.min(l.length, r.length);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (l[i] + r[i]) * 0.5;
  return out;
}

export function peakOf(data: Float32Array): number {
  let p = 0;
  for (let i = 0; i < data.length; i++) {
    const a = Math.abs(data[i]);
    if (a > p) p = a;
  }
  return p;
}

export function rmsOf(data: Float32Array, start = 0, end = data.length): number {
  let s = 0;
  const n = Math.max(1, end - start);
  for (let i = start; i < end; i++) s += data[i] * data[i];
  return Math.sqrt(s / n);
}

export function audioPeak(audio: AudioData): number {
  // Math.max() sans argument vaut -Infinity : sans canal, la crête est 0.
  let peak = 0;
  for (const ch of audio.channels) peak = Math.max(peak, peakOf(ch));
  return peak;
}

const hann = new Map<number, Float64Array>();
function hannWindow(n: number): Float64Array {
  let w = hann.get(n);
  if (!w) {
    w = new Float64Array(n);
    for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    hann.set(n, w);
  }
  return w;
}

/** Magnitude spectrogram: frames x (size/2) bins. */
export function spectrogram(data: Float32Array, size = 1024, hop = 512): Float32Array[] {
  const w = hannWindow(size);
  const frames: Float32Array[] = [];
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let start = 0; start + size <= data.length; start += hop) {
    for (let i = 0; i < size; i++) {
      re[i] = data[start + i] * w[i];
      im[i] = 0;
    }
    fft(re, im);
    const mag = new Float32Array(size / 2);
    for (let k = 0; k < size / 2; k++) mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    frames.push(mag);
  }
  return frames;
}

/** Spectral-flux onset strength, one value per hop. */
export function onsetStrength(data: Float32Array, size = 1024, hop = 512): Float32Array {
  const frames = spectrogram(data, size, hop);
  const out = new Float32Array(frames.length);
  for (let f = 1; f < frames.length; f++) {
    let s = 0;
    const a = frames[f];
    const b = frames[f - 1];
    for (let k = 1; k < a.length; k++) {
      const d = Math.log1p(100 * a[k]) - Math.log1p(100 * b[k]);
      if (d > 0) s += d;
    }
    out[f] = s;
  }
  let max = 0;
  for (const v of out) max = Math.max(max, v);
  if (max > 0) for (let i = 0; i < out.length; i++) out[i] /= max;
  return out;
}

export interface OnsetOptions {
  /** 0..1, higher finds more onsets */
  sensitivity?: number;
  /** minimum seconds between two onsets */
  minGap?: number;
}

/** Transient times in seconds. */
export function detectOnsets(audio: AudioData, opts: OnsetOptions = {}): number[] {
  const sensitivity = opts.sensitivity ?? 0.5;
  const minGap = opts.minGap ?? 0.07;
  const data = toMono(audio);
  const size = 1024;
  const hop = 256;
  const env = onsetStrength(data, size, hop);
  const sr = audio.sampleRate;
  const out: number[] = [];
  const win = 8;
  const delta = 0.12 - sensitivity * 0.1;
  let last = -Infinity;
  for (let i = 1; i < env.length - 1; i++) {
    if (env[i] < env[i - 1] || env[i] < env[i + 1]) continue;
    let sum = 0;
    let cnt = 0;
    for (let j = Math.max(0, i - win); j <= Math.min(env.length - 1, i + win); j++) {
      sum += env[j];
      cnt++;
    }
    const threshold = (sum / cnt) * (1.6 - sensitivity * 0.8) + delta;
    if (env[i] < threshold) continue;
    // the flux peak sits a little after the attack starts
    const t = Math.max(0, ((i - 1) * hop + size / 2) / sr - 0.012);
    if (t - last < minGap) continue;
    out.push(t);
    last = t;
  }
  return refineOnsets(data, sr, out);
}

/** Moves each onset to the sample where the energy actually starts rising. */
function refineOnsets(data: Float32Array, sr: number, onsets: number[]): number[] {
  const w = Math.floor(sr * 0.002);
  return onsets.map((t) => {
    const center = Math.floor(t * sr);
    const from = Math.max(0, center - Math.floor(sr * 0.02));
    const to = Math.min(data.length - w, center + Math.floor(sr * 0.03));
    let bestI = center;
    let best = 0;
    let prev = rmsOf(data, from, Math.min(data.length, from + w));
    for (let i = from + w; i < to; i += w) {
      const cur = rmsOf(data, i, i + w);
      const rise = cur - prev;
      if (rise > best) {
        best = rise;
        bestI = i - w;
      }
      prev = cur;
    }
    return Math.max(0, bestI / sr);
  });
}

export interface TempoEstimate {
  bpm: number;
  confidence: number;
}

/** Tempo from the autocorrelation of the onset envelope. */
export function estimateBpm(audio: AudioData, min = 60, max = 190): TempoEstimate {
  const data = toMono(audio);
  const hop = 256;
  const env = onsetStrength(data, 1024, hop);
  const fps = audio.sampleRate / hop;
  const n = env.length;
  if (n < 16) return { bpm: 120, confidence: 0 };
  let mean = 0;
  for (const v of env) mean += v;
  mean /= n;
  const x = Array.from(env, (v) => v - mean);
  const minLag = Math.floor((60 * fps) / max);
  const maxLag = Math.min(n - 1, Math.ceil((60 * fps) / min));
  const ac = new Float64Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1 && lag < n; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += x[i] * x[i + lag];
    ac[lag] = s / (n - lag);
  }
  let bestLag = minLag;
  let best = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * fps) / lag;
    // prefer usual tempos, around 100-130
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 115) / 0.9, 2));
    // reward lags whose double also correlates (a real beat repeats)
    const dbl = 2 * lag <= maxLag + 1 ? ac[2 * lag] * 0.5 : 0;
    const score = (ac[lag] + dbl) * (0.6 + 0.4 * prior);
    if (score > best) {
      best = score;
      bestLag = lag;
    }
  }
  // parabolic interpolation for sub-frame precision
  const a = ac[bestLag - 1] ?? 0;
  const b = ac[bestLag];
  const c = ac[bestLag + 1] ?? 0;
  const denom = a - 2 * b + c;
  const shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
  const lag = bestLag + Math.max(-0.5, Math.min(0.5, shift));
  let bpm = (60 * fps) / lag;
  while (bpm < min) bpm *= 2;
  while (bpm > max) bpm /= 2;
  const zero = ac[0] || x.reduce((s, v) => s + v * v, 0) / n;
  const confidence = Math.max(0, Math.min(1, b / (zero || 1)));
  return { bpm: Math.round(bpm * 10) / 10, confidence };
}

export interface KeyEstimate {
  root: number;
  mode: 'major' | 'minor';
  name: string;
  confidence: number;
}

function correlate(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return num / Math.sqrt(da * db || 1);
}

/** Pitch-class energy profile (12 values). */
export function chroma(audio: AudioData): number[] {
  const data = toMono(audio);
  const size = 4096;
  const sr = audio.sampleRate;
  // analyse at most ~45 s, spread over the file
  const hop = Math.max(2048, Math.floor(data.length / 220));
  const frames = spectrogram(data, size, hop);
  const out = new Array(12).fill(0);
  const binHz = sr / size;
  // from 100 Hz, with compressed magnitudes: the bass (often the root and
  // the fifth over and over) must not outweigh the chords
  const kLow = Math.ceil(100 / binHz);
  const kHigh = Math.min(size / 2 - 1, Math.floor(4200 / binHz));
  for (const mag of frames) {
    let frameMax = 0;
    for (let k = kLow; k <= kHigh; k++) frameMax = Math.max(frameMax, mag[k]);
    if (frameMax <= 0) continue;
    for (let k = kLow; k <= kHigh; k++) {
      const m = mag[k] / frameMax;
      if (m < 0.05) continue;
      const f = k * binHz;
      const midi = 69 + 12 * Math.log2(f / 440);
      const pc = mod(Math.round(midi), 12);
      const w = 1 - Math.min(1, Math.abs(midi - Math.round(midi)) * 2);
      out[pc] += Math.sqrt(m) * w;
    }
  }
  const max = Math.max(...out) || 1;
  return out.map((v) => v / max);
}

export function detectKey(audio: AudioData): KeyEstimate {
  const c = chroma(audio);
  let best: KeyEstimate = { root: 0, mode: 'major', name: 'C', confidence: 0 };
  let bestR = -Infinity;
  let second = -Infinity;
  for (let root = 0; root < 12; root++) {
    for (const mode of ['major', 'minor'] as const) {
      const prof = mode === 'major' ? KK_MAJOR : KK_MINOR;
      const rotated = c.map((_, i) => prof[mod(i - root, 12)]);
      const r = correlate(c, rotated);
      if (r > bestR) {
        second = bestR;
        bestR = r;
        best = { root, mode, name: `${NOTE_NAMES[root]}${mode === 'minor' ? 'm' : ''}`, confidence: 0 };
      } else if (r > second) second = r;
    }
  }
  best.confidence = Math.max(0, Math.min(1, (bestR - second) * 4 + bestR * 0.5));
  return best;
}

/** K-weighting filters of ITU-R BS.1770 for any sample rate (libebur128 design). */
type BiquadCoeffs = [number, number, number, number, number];

/**
 * Coefficients K BS.1770 (shelf + passe-haut), mêmes formules que
 * l'ancien couple de Biquad : measureLoudness les applique en ligne
 * (inf16 vitesse : 2 appels de méthode + accès propriétés par
 * échantillon et par canal sur chaque fenêtre mesurée, arithmétique
 * et ordre strictement identiques, y compris la remise à zéro si
 * l'état devient non fini).
 */
function kWeightingCoeffs(sr: number): [BiquadCoeffs, BiquadCoeffs] {
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / sr);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const shelf: BiquadCoeffs = [
    (Vh + (Vb * K) / Q + K * K) / a0,
    (2 * (K * K - Vh)) / a0,
    (Vh - (Vb * K) / Q + K * K) / a0,
    (2 * (K * K - 1)) / a0,
    (1 - K / Q + K * K) / a0,
  ];
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / sr);
  a0 = 1 + K / Q + K * K;
  const hp: BiquadCoeffs = [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  return [shelf, hp];
}

/** Crête échantillon dBFS, exactement le peakDb de measureLoudness
 * (échantillons non finis ignorés, plancher 1e-9) sans payer la
 * pondération K quand seule la crête est lue (gain staging, inf16). */
export function peakDbOf(audio: AudioData): number {
  let peak = 0;
  for (const ch of audio.channels) {
    for (let i = 0; i < ch.length; i++) {
      const raw = Number.isFinite(ch[i]) ? ch[i] : 0;
      const abs = Math.abs(raw);
      if (abs > peak) peak = abs;
    }
  }
  return 20 * Math.log10(Math.max(peak, 1e-9));
}

/** True-peak dBTP, exactement le truePeakDb de measureLoudness,
 * sans la pondération K/blocs quand seul le TP est lu (sonde
 * frontière livraison, inf16). */
export function truePeakDbOf(audio: AudioData): number {
  let peak = 0;
  let allFinite = true;
  for (const ch of audio.channels) {
    for (let i = 0; i < ch.length; i++) {
      const v = ch[i];
      const raw = Number.isFinite(v) ? v : 0;
      if (raw !== v) allFinite = false;
      const abs = Math.abs(raw);
      if (abs > peak) peak = abs;
    }
  }
  const tpDb = approximateTruePeakDb(audio, { peak, allFinite });
  const tp = Number.isFinite(tpDb) ? Math.pow(10, tpDb / 20) : peak;
  return 20 * Math.log10(Math.max(tp, 1e-9));
}

export interface LoudnessReport {
  /** integrated loudness, LUFS */
  lufs: number;
  /** énergies K-pondérées des blocs 400 ms (hop 100 ms) : permet de
   * pooler plusieurs fenêtres en un LUFS intégré BS.1770 unique
   * (gating global) au lieu de moyenner des LUFS déjà gatés par
   * fenêtre, biaisé selon la densité des sections (v17) */
  blocks: number[];
  /** loudest 3 s window, LUFS */
  shortTermMax: number;
  /** loudness range (EBU R128 LRA), LU: how much the loudness moves over the track */
  lra: number;
  /** sample peak, dBFS */
  peakDb: number;
  /** estimated true peak (4x interpolation), dBFS */
  truePeakDb: number;
}

export interface LoudnessOptions {
  /**
   * false = ne pas calculer le true-peak FIR 4x (le poste le plus cher
   * de la mesure) quand l'appelant ne lit que lufs/blocks/peakDb.
   * truePeakDb vaut alors peakDb (borne inférieure, pas une mesure).
   */
  truePeak?: boolean;
  /**
   * false = ne pas calculer short-term/LRA quand l'appelant ne les lit
   * pas. shortTermMax vaut alors lufs et lra 0 (non mesurés).
   */
  shortTerm?: boolean;
}

// Sommes cumulées K : un seul buffer de travail réutilisé (borné,
// ~8 Mo max) au lieu d'un Float64Array par canal à chaque mesure —
// les analyses sont synchrones sur le thread principal, aucun risque
// de réentrance, et le pic mémoire d'une mesure fenêtre chute d'un
// canal entier. Au-delà du plafond (morceau complet), allocation
// transitoire comme avant.
let cumScratch = new Float64Array(0);
const CUM_SCRATCH_MAX = 1 << 20;

export function measureLoudness(audio: AudioData, opts: LoudnessOptions = {}): LoudnessReport {
  const sr = audio.sampleRate;
  const block = Math.floor(sr * 0.4);
  const step = Math.floor(sr * 0.1);
  const len = audio.channels[0]?.length ?? 0;
  const wantShortTerm = opts.shortTerm !== false;
  const st = Math.floor(sr * 3);
  const stStep = Math.floor(sr * 0.5);
  const nBlocks = block > 0 && step > 0 && len >= block
    ? Math.floor((len - block) / step) + 1 : 0;
  const nShort = wantShortTerm && st > 0 && stStep > 0 && len >= st
    ? Math.floor((len - st) / stStep) + 1 : 0;
  const blockZ = new Float64Array(Math.max(nBlocks, len > 0 ? 1 : 0));
  const shortZ = new Float64Array(nShort);
  // Pondération K + sommes cumulées de carrés en une passe par canal,
  // contributions aux blocs accumulées canal par canal (même ordre
  // d'addition par bloc qu'avant : résultats au bit près) ; la crête
  // échantillon est relevée dans la même boucle.
  let peak = 0;
  let allFinite = true;
  const [[ab0, ab1, ab2, aa1, aa2], [bb0, bb1, bb2, ba1, ba2]] = kWeightingCoeffs(sr);
  for (const ch of audio.channels) {
    let az1 = 0; let az2 = 0; let bz1 = 0; let bz2 = 0;
    let c: Float64Array;
    if (ch.length === len && len + 1 <= CUM_SCRATCH_MAX) {
      if (cumScratch.length < len + 1) cumScratch = new Float64Array(len + 1);
      c = cumScratch;
    } else {
      c = new Float64Array(Math.max(ch.length, len) + 1);
      // canal plus court que le premier : queue NaN, comme l'accès
      // hors limites historique (blocs NaN, exclus par le gating)
      if (ch.length < len) c.fill(Number.NaN, ch.length + 1);
    }
    c[0] = 0;
    for (let i = 0; i < ch.length; i++) {
      const v = ch[i];
      const raw = Number.isFinite(v) ? v : 0;
      if (raw !== v) allFinite = false;
      const abs = Math.abs(raw);
      if (abs > peak) peak = abs;
      // Biquad.process en ligne, même arithmétique (voir kWeightingCoeffs)
      let y = ab0 * raw + az1;
      az1 = ab1 * raw - aa1 * y + az2;
      az2 = ab2 * raw - aa2 * y;
      if (!Number.isFinite(y) || !Number.isFinite(az1) || !Number.isFinite(az2)) {
        az1 = 0; az2 = 0; y = 0;
      }
      let w = bb0 * y + bz1;
      bz1 = bb1 * y - ba1 * w + bz2;
      bz2 = bb2 * y - ba2 * w;
      if (!Number.isFinite(w) || !Number.isFinite(bz1) || !Number.isFinite(bz2)) {
        bz1 = 0; bz2 = 0; w = 0;
      }
      c[i + 1] = c[i] + w * w;
    }
    if (nBlocks > 0) {
      for (let j = 0, s = 0; j < nBlocks; j++, s += step) {
        blockZ[j] += (c[s + block] - c[s]) / block;
      }
    } else if (len > 0) {
      blockZ[0] += c[len] / len;
    }
    for (let j = 0, s = 0; j < nShort; j++, s += stStep) {
      shortZ[j] += (c[s + st] - c[s]) / st;
    }
  }
  const blocks = Array.from(blockZ);
  const lk = (z: number) => -0.691 + 10 * Math.log10(Math.max(z, 1e-12));
  const lufs = gatedLufsFromBlocks([{ blocks, weight: 1 }]);
  let shortTermMax = -70;
  let lra = 0;
  if (wantShortTerm) {
    const shortTerms = Array.from(shortZ);
    for (const z of shortTerms) shortTermMax = Math.max(shortTermMax, lk(z));
    if (len < st) shortTermMax = lufs;
    // LRA: 10th to 95th percentile of the short-term loudness, gated at -70 LUFS and 20 LU under the mean
    const stAbs = shortTerms.filter((z) => lk(z) > -70);
    if (stAbs.length > 1) {
      const rel = lk(stAbs.reduce((a, b) => a + b, 0) / stAbs.length) - 20;
      const levels = stAbs.map(lk).filter((l) => l > rel).sort((a, b) => a - b);
      if (levels.length > 1) lra = levels[Math.round((levels.length - 1) * 0.95)] - levels[Math.round((levels.length - 1) * 0.1)];
    }
  } else {
    shortTermMax = lufs;
  }
  const toDb = (g: number) => 20 * Math.log10(Math.max(g, 1e-9));
  // même true-peak polyphase FIR 4x que l'export (approximatif, étiqueté),
  // seulement quand l'appelant le lit (inf14 : solos/bus/itérations
  // drive ne lisent que LUFS ou crête échantillon)
  let truePeakDb = toDb(peak);
  if (opts.truePeak !== false) {
    const tpDb = approximateTruePeakDb(audio, { peak, allFinite });
    const tp = Number.isFinite(tpDb) ? Math.pow(10, tpDb / 20) : peak;
    truePeakDb = toDb(tp);
  }
  return { lufs, blocks, shortTermMax, lra, peakDb: toDb(peak), truePeakDb };
}

/**
 * LUFS intégré BS.1770 depuis des blocs 400 ms poolés de plusieurs
 * fenêtres, chaque fenêtre pondérée par la durée qu'elle représente
 * (poids total de la fenêtre, réparti sur ses blocs). Le gating
 * (absolu -70, relatif -10 LU) s'applique une seule fois, globalement,
 * comme sur le morceau complet. Moyenner en puissance les LUFS déjà
 * gatés par fenêtre (v16) surestime les sections éparses (leur gating
 * interne exclut les creux) et sous-estime les sections denses hors
 * fenêtres : écart fenêtres→morceau mesuré jusqu'à ±2-3 LU selon la
 * graine app, première cause de la variance LUFS entre appuis.
 * Pur, testé (v17).
 */
export function gatedLufsFromBlocks(
  parts: Array<{ blocks: number[]; weight: number }>,
): number {
  const lk = (z: number) => -0.691 + 10 * Math.log10(Math.max(z, 1e-12));
  let absSum = 0;
  let absWeight = 0;
  const kept: Array<{ z: number; w: number }> = [];
  for (const part of parts) {
    if (!part.blocks.length || !(part.weight > 0)) continue;
    const w = part.weight / part.blocks.length;
    for (const z of part.blocks) {
      if (lk(z) > -70) {
        kept.push({ z, w });
        absSum += z * w;
        absWeight += w;
      }
    }
  }
  if (!absWeight) return -70;
  const rel = lk(absSum / absWeight) - 10;
  let sum = 0;
  let weight = 0;
  for (const { z, w } of kept) {
    if (lk(z) > rel) {
      sum += z * w;
      weight += w;
    }
  }
  return weight ? lk(sum / weight) : -70;
}

export interface SpectralBalance {
  sub: number;
  low: number;
  mid: number;
  high: number;
  air: number;
  /** spectral centroid in Hz */
  centroid: number;
}

const BANDS: Array<[keyof Omit<SpectralBalance, 'centroid'>, number, number]> = [
  ['sub', 20, 60],
  ['low', 60, 250],
  ['mid', 250, 2000],
  ['high', 2000, 6000],
  ['air', 6000, 20000],
];


/**
 * Énergie par bande sans allouer le spectrogramme : FFT en place,
 * puissance directe re²+im² (avant : hypot puis carré, frames
 * Float32Array allouées, boucle bande×bin). L'index de bande de
 * chaque bin est précalculé une fois par (taille, fréquence, bandes).
 * Même définition Welch/Hann que spectrogram() : seuls les arrondis
 * flottants changent (~1e-12 relatif), pas les cibles mesurées.
 */
const bandIndexCache = new Map<string, Int16Array>();
function bandIndex(size: number, sampleRate: number, bands: Array<readonly [string, number, number]>): Int16Array {
  const key = `${size}|${sampleRate}|${bands.map((b) => `${b[1]}-${b[2]}`).join(',')}`;
  let idx = bandIndexCache.get(key);
  if (!idx) {
    idx = new Int16Array(size / 2).fill(-1);
    const binHz = sampleRate / size;
    for (let k = 1; k < size / 2; k++) {
      const f = k * binHz;
      for (let b = 0; b < bands.length; b++) {
        if (f >= bands[b][1] && f < bands[b][2]) { idx[k] = b; break; }
      }
    }
    if (bandIndexCache.size > 8) bandIndexCache.clear();
    bandIndexCache.set(key, idx);
  }
  return idx;
}

/**
 * Puissance spectrale d'une trame RÉELLE fenêtrée (inf15 vitesse) :
 * les échantillons pairs/impairs sont packés en une FFT complexe de
 * taille moitié (z[n] = x[2n] + i·x[2n+1]), puis
 * X[k] = E[k] + W_N^k·O[k] reconstruit les bins 0..N/2-1. Même
 * définition que la FFT pleine sur signal réel, ~2× moins de
 * papillons — c'était le poste d'analyse dominant de chaque fenêtre
 * de mesure (bandShares 8192, tonalBalance 2048). Écarts flottants
 * ~1e-12 relatif (vérifiés en test contre la FFT pleine), aucune
 * cible mesurée ne bouge. `re`/`im`/`power` = tampons de taille
 * size/2 réutilisés par l'appelant, `window` de taille size.
 */
const realTwiddles = new Map<number, { cos: Float64Array; sin: Float64Array }>();
export function realFramePower(
  data: Float32Array, start: number, size: number, window: Float64Array,
  re: Float64Array, im: Float64Array, power: Float64Array,
): void {
  const half = size / 2;
  for (let n = 0; n < half; n++) {
    re[n] = data[start + 2 * n] * window[2 * n];
    im[n] = data[start + 2 * n + 1] * window[2 * n + 1];
  }
  fft(re, im);
  let tw = realTwiddles.get(size);
  if (!tw) {
    const cos = new Float64Array(half);
    const sin = new Float64Array(half);
    for (let k = 0; k < half; k++) {
      const ang = (-2 * Math.PI * k) / size;
      cos[k] = Math.cos(ang);
      sin[k] = Math.sin(ang);
    }
    tw = { cos, sin };
    if (realTwiddles.size > 8) realTwiddles.clear();
    realTwiddles.set(size, tw);
  }
  for (let k = 0; k < half; k++) {
    const km = (half - k) % half;
    // E = (Z[k] + conj(Z[half-k]))/2 (FFT des pairs),
    // O = (Z[k] - conj(Z[half-k]))/(2i) (FFT des impairs)
    const er = (re[k] + re[km]) / 2;
    const ei = (im[k] - im[km]) / 2;
    const or = (im[k] + im[km]) / 2;
    const oi = -(re[k] - re[km]) / 2;
    const xr = er + or * tw.cos[k] - oi * tw.sin[k];
    const xi = ei + or * tw.sin[k] + oi * tw.cos[k];
    power[k] = xr * xr + xi * xi;
  }
}

function bandEnergies(
  data: Float32Array, size: number, hop: number, sampleRate: number,
  bands: Array<readonly [string, number, number]>,
  wantCentroid = true,
): { acc: number[]; num: number; den: number } {
  const w = hannWindow(size);
  const idx = bandIndex(size, sampleRate, bands);
  const binHz = sampleRate / size;
  const acc = new Array<number>(bands.length).fill(0);
  const re = new Float64Array(size / 2);
  const im = new Float64Array(size / 2);
  const power = new Float64Array(size / 2);
  let num = 0;
  let den = 0;
  // inf21 : sans centroïde (bandShares), seuls les bins des bandes
  // comptent — à 44,1 kHz les bins >20 kHz et <20 Hz (~10 % de la
  // boucle par trame) n'ajoutaient rien. Même ordre d'addition.
  const kMin = wantCentroid ? 1 : Math.max(1, Math.floor(Math.min(...bands.map((b) => b[1])) / binHz));
  const kMax = wantCentroid ? size / 2
    : Math.min(size / 2, Math.ceil(Math.max(...bands.map((b) => b[2])) / binHz));
  for (let start = 0; start + size <= data.length; start += hop) {
    realFramePower(data, start, size, w, re, im, power);
    for (let k = kMin; k < kMax; k++) {
      const e = power[k];
      if (e === 0) continue;
      // inf16 : bandShares ne lit ni centroïde ni dénominateur —
      // la multiplication k·binHz·e par bin était morte. acc
      // strictement identique (même ordre d'addition).
      if (wantCentroid) {
        num += k * binHz * e;
        den += e;
      }
      const b = idx[k];
      if (b >= 0) acc[b] += e;
    }
  }
  return { acc, num, den };
}

/** Share of energy per band (sums to 1) and centroid. */
export function spectralBalance(audio: AudioData, maxFrames = 200): SpectralBalance {
  const data = toMono(audio);
  const size = 2048;
  const hop = Math.max(1024, Math.floor(data.length / maxFrames));
  const { acc, num, den } = bandEnergies(data, size, hop, audio.sampleRate, BANDS);
  const total = acc.reduce((a, b) => a + b, 0) || 1;
  return {
    sub: acc[0] / total,
    low: acc[1] / total,
    mid: acc[2] / total,
    high: acc[3] / total,
    air: acc[4] / total,
    centroid: den > 0 ? num / den : 0,
  };
}

export interface BandShares {
  /** part d'énergie 20-60 Hz (0..1) */
  sub: number;
  /** 60-120 Hz : le corps de la basse/kick, là où vivent les harmoniques 2 */
  low: number;
  /** 120-500 Hz */
  lowMid: number;
  /** 500-2000 Hz */
  mid: number;
  /** 2000-6000 Hz */
  presence: number;
  /** >6000 Hz (jusqu'à 20 kHz) */
  air: number;
  /** énergie side / énergie mid (0 = mono) */
  sideMid: number;
  /** énergie moyenne du mid (mean square) : pondération entre patterns */
  midEnergy: number;
}

/** Combine des parts mesurées sur plusieurs patterns, pondérées par
 * l'énergie mid × le poids (mesures) de chaque pattern : l'image
 * spectrale du morceau, pas seulement du hook (l'intro amapiano
 * kick/hat/pad ne ressemble pas au drop, audit v3). */
export function combineBandShares(parts: Array<{ shares: BandShares; weight: number }>): BandShares {
  const w = parts.map(({ shares, weight }) => Math.max(0, weight) * Math.max(shares.midEnergy, 1e-12));
  const total = w.reduce((a, b) => a + b, 0) || 1;
  const mix = (key: keyof BandShares) =>
    parts.reduce((s, { shares }, i) => s + shares[key] * w[i], 0) / total;
  return {
    sub: mix('sub'), low: mix('low'), lowMid: mix('lowMid'), mid: mix('mid'),
    presence: mix('presence'), air: mix('air'), sideMid: mix('sideMid'),
    midEnergy: parts.reduce((s, { shares, weight }) => s + shares.midEnergy * weight, 0)
      / Math.max(1, parts.reduce((s, { weight }) => s + weight, 0)),
  };
}

const SHARE_BANDS: Array<[keyof Omit<BandShares, 'sideMid'>, number, number]> = [
  ['sub', 20, 60],
  ['low', 60, 120],
  ['lowMid', 120, 500],
  ['mid', 500, 2000],
  ['presence', 2000, 6000],
  ['air', 6000, 20000],
];

/**
 * Parts d'énergie par bande, façon Welch (fenêtres de Hann recouvrantes,
 * puissance moyennée) sur le canal mid — la même définition que l'audit
 * externe des WAV (scipy.signal.welch, nperseg 16384 à 44,1 kHz).
 * Anti-cartoon 2026-12-17 : les écarts en tiers d'octave vs références
 * laissaient passer un sub à 68 % de l'énergie et des aigus à 3,6 % ;
 * le garde-fou spectral du master mesure donc directement ces parts.
 * À 22,05 kHz la bande air est tronquée à 11 kHz : mesurer à 44,1 kHz
 * pour comparer aux cibles.
 */
export function bandShares(audio: AudioData): BandShares {
  const sr = audio.sampleRate;
  const L = audio.channels[0];
  const R = audio.channels[1] ?? L;
  const empty: BandShares = { sub: 0, low: 0, lowMid: 0, mid: 0, presence: 0, air: 0, sideMid: 0, midEnergy: 0 };
  if (!L || L.length === 0) return empty;
  const n = Math.min(L.length, R.length);
  let midE = 0;
  let sideE = 0;
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const l = Number.isFinite(L[i]) ? L[i] : 0;
    const r = Number.isFinite(R[i]) ? R[i] : 0;
    mono[i] = (l + r) * 0.5;
    midE += (l + r) * (l + r);
    sideE += (l - r) * (l - r);
  }
  // ~5,4 Hz/bin aux deux fréquences usuelles, comme le Welch d'audit
  // (2,7 Hz/bin) à un facteur 2 près : assez fin pour séparer 49 Hz de 98.
  const size = sr >= 40000 ? 8192 : 4096;
  const maxFrames = 600;
  const hop = Math.max(size / 2, Math.floor(Math.max(1, n - size) / maxFrames));
  const { acc } = bandEnergies(mono, size, hop, sr, SHARE_BANDS, false);
  const total = acc.reduce((a, b) => a + b, 0);
  if (total <= 0) return { ...empty, sideMid: midE > 0 ? sideE / midE : 0, midEnergy: midE / (4 * Math.max(1, n)) };
  return {
    sub: acc[0] / total,
    low: acc[1] / total,
    lowMid: acc[2] / total,
    mid: acc[3] / total,
    presence: acc[4] / total,
    air: acc[5] / total,
    sideMid: midE > 0 ? sideE / midE : 0,
    midEnergy: midE / (4 * Math.max(1, n)),
  };
}

export type HitClass = 'kick' | 'snare' | 'hat' | 'other';

/** Rough drum-hit class from a short segment (used to chop breaks). */
export function classifyHit(audio: AudioData): HitClass {
  const b = spectralBalance(audio, 20);
  const body = b.sub + b.low + b.mid;
  if (b.sub + b.low > 0.55 && b.centroid < 900) return 'kick';
  if (body < 0.05 && b.air > 0.6) return 'hat';
  // hat à chick : beaucoup de 2-6 kHz mais aucun corps grave (< 250 Hz),
  // là où une vraie snare a toujours sa membrane — surtout à 22,05 kHz
  // où l'air est tronqué par Nyquist
  if (b.sub + b.low < 0.02 && b.high + b.air > 0.85) return 'hat';
  if (b.high + b.air > 0.25 && b.low + b.mid > 0.06) return 'snare';
  if (b.mid + b.high > 0.6 && b.centroid > 1500) return 'snare';
  return 'other';
}
