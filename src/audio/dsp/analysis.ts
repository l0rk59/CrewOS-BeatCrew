// Listening tools for the agents: transients, tempo, key, loudness, balance.

import type { AudioData } from '../../core/types';
import { KK_MAJOR, KK_MINOR, NOTE_NAMES, mod } from '../../core/theory';
import { Biquad } from './filters';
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
function kWeighting(sr: number): [Biquad, Biquad] {
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / sr);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const shelf = new Biquad('peaking', 1000, 1, sr);
  shelf.setCoefficients(
    (Vh + (Vb * K) / Q + K * K) / a0,
    (2 * (K * K - Vh)) / a0,
    (Vh - (Vb * K) / Q + K * K) / a0,
    (2 * (K * K - 1)) / a0,
    (1 - K / Q + K * K) / a0,
  );
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / sr);
  a0 = 1 + K / Q + K * K;
  const hp = new Biquad('highpass', 40, 0.5, sr);
  hp.setCoefficients(1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0);
  return [shelf, hp];
}

export interface LoudnessReport {
  /** integrated loudness, LUFS */
  lufs: number;
  /** loudest 3 s window, LUFS */
  shortTermMax: number;
  /** loudness range (EBU R128 LRA), LU: how much the loudness moves over the track */
  lra: number;
  /** sample peak, dBFS */
  peakDb: number;
  /** estimated true peak (4x interpolation), dBFS */
  truePeakDb: number;
}

export function measureLoudness(audio: AudioData): LoudnessReport {
  const sr = audio.sampleRate;
  const block = Math.floor(sr * 0.4);
  const step = Math.floor(sr * 0.1);
  const len = audio.channels[0]?.length ?? 0;
  // Pondération K + sommes cumulées de carrés en une passe (avant :
  // copie pondérée complète par canal puis seconde passe) ; la crête
  // échantillon est relevée dans la même boucle.
  let peak = 0;
  const cums = audio.channels.map((ch) => {
    const [a, b] = kWeighting(sr);
    const c = new Float64Array(ch.length + 1);
    for (let i = 0; i < ch.length; i++) {
      const raw = Number.isFinite(ch[i]) ? ch[i] : 0;
      const abs = Math.abs(raw);
      if (abs > peak) peak = abs;
      const w = b.process(a.process(raw));
      c[i + 1] = c[i] + w * w;
    }
    return c;
  });
  const blocks: number[] = [];
  for (let s = 0; s + block <= len; s += step) {
    let z = 0;
    for (const c of cums) z += (c[s + block] - c[s]) / block;
    blocks.push(z);
  }
  if (blocks.length === 0 && len > 0) {
    let z = 0;
    for (const c of cums) z += c[len] / len;
    blocks.push(z);
  }
  const lk = (z: number) => -0.691 + 10 * Math.log10(Math.max(z, 1e-12));
  const abs = blocks.filter((z) => lk(z) > -70);
  let lufs = -70;
  if (abs.length) {
    const meanAbs = abs.reduce((a, b) => a + b, 0) / abs.length;
    const rel = lk(meanAbs) - 10;
    const gated = abs.filter((z) => lk(z) > rel);
    if (gated.length) lufs = lk(gated.reduce((a, b) => a + b, 0) / gated.length);
  }
  // short-term: 3 s windows
  const st = Math.floor(sr * 3);
  let shortTermMax = -70;
  const shortTerms: number[] = [];
  for (let s = 0; s + st <= len; s += Math.floor(sr * 0.5)) {
    let z = 0;
    for (const c of cums) z += (c[s + st] - c[s]) / st;
    shortTermMax = Math.max(shortTermMax, lk(z));
    shortTerms.push(z);
  }
  if (len < st) shortTermMax = lufs;
  // LRA: 10th to 95th percentile of the short-term loudness, gated at -70 LUFS and 20 LU under the mean
  let lra = 0;
  const stAbs = shortTerms.filter((z) => lk(z) > -70);
  if (stAbs.length > 1) {
    const rel = lk(stAbs.reduce((a, b) => a + b, 0) / stAbs.length) - 20;
    const levels = stAbs.map(lk).filter((l) => l > rel).sort((a, b) => a - b);
    if (levels.length > 1) lra = levels[Math.round((levels.length - 1) * 0.95)] - levels[Math.round((levels.length - 1) * 0.1)];
  }
  // même true-peak polyphase FIR 4x que l'export (approximatif, étiqueté)
  const tpDb = approximateTruePeakDb(audio);
  const tp = Number.isFinite(tpDb) ? Math.pow(10, tpDb / 20) : peak;
  const toDb = (g: number) => 20 * Math.log10(Math.max(g, 1e-9));
  return { lufs, shortTermMax, lra, peakDb: toDb(peak), truePeakDb: toDb(tp) };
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

function bandEnergies(
  data: Float32Array, size: number, hop: number, sampleRate: number,
  bands: Array<readonly [string, number, number]>,
): { acc: number[]; num: number; den: number } {
  const w = hannWindow(size);
  const idx = bandIndex(size, sampleRate, bands);
  const binHz = sampleRate / size;
  const acc = new Array<number>(bands.length).fill(0);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  let num = 0;
  let den = 0;
  for (let start = 0; start + size <= data.length; start += hop) {
    for (let i = 0; i < size; i++) {
      re[i] = data[start + i] * w[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 1; k < size / 2; k++) {
      const e = re[k] * re[k] + im[k] * im[k];
      if (e === 0) continue;
      num += k * binHz * e;
      den += e;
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
  const { acc } = bandEnergies(mono, size, hop, sr, SHARE_BANDS);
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
