// The crew's ear. Listens to a finished production and measures what makes
// it sound the way it does: tempo, the bar grid and the downbeat, the swing,
// the drum pattern (kick, snare, hats on the sixteenth grid, with accents),
// the chords bar by bar, the energy of every bar and the sections, the tonal
// balance (third-octave bands), the stereo width and the loudness.
//
// It runs on the device (a reference track the user imports) and in Node
// (training on freely licensed productions, see training/). Pure functions of
// the audio data: no Web Audio needed.

import type { AudioData, DrumGrid, ProductionProfile } from '../../core/types';

export type { DrumGrid, ProductionProfile };
import { measureLoudness, realFramePower } from './analysis';
import { percentile as percentileSorted } from '../../core/util';
import { Biquad } from './filters';

const HANN_2048 = Float64Array.from(
  { length: 2048 }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 2047),
);
const THIRD_OCTAVES = [31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000];
const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const percentile = (values: number[], p: number): number =>
  percentileSorted([...values].sort((a, b) => a - b), p);

/** What the spectrum pass gives: energy, chroma and the mean spectrum (46 ms frames). */
interface Frames {
  /** frames per second */
  fps: number;
  energy: Float32Array;
  chroma: Float32Array[];
  power: Float64Array;
  binHz: number;
}

function analyseFrames(mono: Float32Array, sr: number, withChroma = true): Frames {
  const size = 2048;
  const hop = 1024;
  const n = Math.max(0, Math.floor((mono.length - size) / hop) + 1);
  const bins = size / 2;
  const binHz = sr / size;
  // Fenêtre de Hann 2048 en cache module (inf15 : recalculée en
  // cosinus à chaque analyse) ; puissance par FFT réelle packée
  // taille moitié, même définition (voir analysis.realFramePower).
  const w = HANN_2048;
  const re = new Float64Array(size / 2);
  const im = new Float64Array(size / 2);
  const framePower = new Float64Array(size / 2);
  const energy = new Float32Array(n);
  const chroma: Float32Array[] = [];
  const power = new Float64Array(bins);
  const lowBin = Math.ceil(55 / binHz);
  const highBin = Math.floor(2000 / binHz);
  const mag = new Float64Array(bins);
  for (let f = 0; f < n; f++) {
    const start = f * hop;
    realFramePower(mono, start, size, w, re, im, framePower);
    let e = 0;
    for (let k = 1; k < bins; k++) {
      const p = framePower[k];
      power[k] += p;
      // inf16 : l'énergie par trame ne sert qu'au chroma/tempo —
      // tonalBalance (mastering) la calculait sans la lire.
      if (withChroma) e += p;
      // mag ne sert qu'au chroma : sans lui (tonalBalance du
      // mastering), 1024 racines carrées par trame étaient mortes.
      if (withChroma) mag[k] = Math.sqrt(p);
    }
    energy[f] = e;
    if (!withChroma) continue;
    // chroma from the tonal peaks only: a peak well above its neighbourhood,
    // its frequency refined between bins, so drums and noise don't blur the notes
    const ch = new Float32Array(12);
    let local = 0;
    const half = 6;
    for (let k = lowBin - half; k <= lowBin + half; k++) local += mag[Math.max(1, k)];
    for (let k = lowBin; k <= highBin; k++) {
      if (k > lowBin) local += mag[Math.min(bins - 1, k + half)] - mag[Math.max(1, k - half - 1)];
      const m = mag[k];
      if (m <= mag[k - 1] || m < mag[k + 1] || m < (2.2 * local) / (2 * half + 1)) continue;
      const a = mag[k - 1];
      const c = mag[k + 1];
      const den = a - 2 * m + c;
      const shift = den !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
      const freq = (k + shift) * binHz;
      const pc = ((Math.round(12 * Math.log2(freq / 440)) + 69) % 12 + 12) % 12;
      ch[pc] += Math.log1p(m * 20);
    }
    chroma.push(ch);
  }
  // séparation harmonique/percussive légère : une hauteur tenue survit
  // au min temporel (±2 frames ≈ ±93 ms), le pic tonal bref d'un kick
  // ou d'une membrane non — sans elle, les harmoniques du kick
  // faisaient entendre Fm sur un accord de F
  if (withChroma && chroma.length > 4) {
    const src = chroma.map((c) => Float32Array.from(c));
    for (let f = 0; f < chroma.length; f++) {
      for (let i = 0; i < 12; i++) {
        let m = Infinity;
        for (let d = -2; d <= 2; d++) {
          const g = Math.max(0, Math.min(chroma.length - 1, f + d));
          if (src[g][i] < m) m = src[g][i];
        }
        chroma[f][i] = m;
      }
    }
  }
  for (let k = 0; k < bins; k++) power[k] /= Math.max(1, n);
  return { fps: sr / hop, energy, chroma, power, binHz };
}

/** Onset strength of one band, from a band-passed envelope sampled every `hop` samples. */
function bandOnsets(mono: Float32Array, sr: number, hop: number, filters: Biquad[], smooth: number): Float32Array {
  const n = Math.floor(mono.length / hop);
  // band energy, smoothed over `smooth` seconds: a ringing low note gives one
  // bump, not one per cycle
  const env = new Float32Array(n);
  const k = 1 - Math.exp(-1 / (smooth * sr));
  let e = 0;
  for (let i = 0, f = 0; f < n; f++) {
    for (let j = 0; j < hop; j++, i++) {
      let x = mono[i];
      for (const b of filters) x = b.process(x);
      e += k * (x * x - e);
    }
    env[f] = Math.sqrt(Math.max(0, e));
  }
  const lag = Math.max(2, Math.round((smooth * sr) / hop));
  const rise = new Float32Array(n);
  // gently compressed level: a kick over a ringing kick still rises clearly,
  // while a faint leak from another drum barely moves it
  const ref = percentile(Array.from(env).filter((_, i) => i % 4 === 0), 0.95) || 1;
  const level = (v: number) => Math.log1p((2 * v) / ref);
  for (let f = lag; f < n; f++) {
    const d = level(env[f]) - level(env[f - lag]);
    rise[f] = d > 0.03 ? d : 0;
  }
  // one hit, one peak: the strongest rise within 45 ms wins
  const out = new Float32Array(n);
  const near = Math.max(2, Math.round((0.045 * sr) / hop));
  for (let f = 0; f < n; f++) {
    const v = rise[f];
    if (v <= 0) continue;
    let top = true;
    for (let g = Math.max(0, f - near); g <= Math.min(n - 1, f + near) && top; g++) if (rise[g] > v || (rise[g] === v && g < f)) top = false;
    if (top) out[f] = v;
  }
  return out;
}

/** Scales an onset function (sparse peaks) so that a typical strong hit is 1. */
function normalise(x: Float32Array): Float32Array {
  const peaks = Array.from(x).filter((v) => v > 0);
  const p = percentile(peaks, 0.9) || 1;
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = Math.min(1.5, x[i] / p);
  return out;
}

/** Tempo by autocorrelation of the onset envelope, with a prior around 90-140. */
function tempoOf(env: Float32Array, fps: number): { bpm: number; confidence: number } {
  const n = env.length;
  let mean = 0;
  for (const v of env) mean += v;
  mean /= Math.max(1, n);
  const x = Float64Array.from(env, (v) => v - mean);
  const minLag = Math.floor((60 * fps) / 190);
  const maxLag = Math.min(n - 2, Math.ceil((60 * fps) / 60));
  const ac = new Float64Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += x[i] * x[i + lag];
    ac[lag] = s / Math.max(1, n - lag);
  }
  let best = minLag;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 115) / 0.9, 2));
    const four = 4 * lag <= maxLag + 1 ? ac[4 * lag] * 0.25 : 0;
    const two = 2 * lag <= maxLag + 1 ? ac[2 * lag] * 0.5 : 0;
    const score = (ac[lag] + two + four) * (0.6 + 0.4 * prior);
    if (score > bestScore) {
      bestScore = score;
      best = lag;
    }
  }
  const a = ac[best - 1];
  const b = ac[best];
  const c = ac[best + 1];
  const den = a - 2 * b + c;
  const lag = best + (den !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0);
  const zero = x.reduce((s, v) => s + v * v, 0) / Math.max(1, n);
  return { bpm: (60 * fps) / lag, confidence: Math.max(0, Math.min(1, b / (zero || 1))) };
}

function sampleAt(env: Float32Array, pos: number, radius: number): { v: number; at: number } {
  let v = 0;
  let at = pos;
  for (let i = Math.max(0, Math.floor(pos - radius)); i <= Math.min(env.length - 1, Math.ceil(pos + radius)); i++) {
    if (env[i] > v) {
      v = env[i];
      at = i;
    }
  }
  return { v, at };
}

const TEMPLATES: Array<{ name: string; iv: number[] }> = [
  { name: '', iv: [0, 4, 7] },
  { name: 'm', iv: [0, 3, 7] },
  { name: '7', iv: [0, 4, 7, 10] },
  { name: 'maj7', iv: [0, 4, 7, 11] },
  { name: 'm7', iv: [0, 3, 7, 10] },
];

function chordOf(ch: Float64Array): string {
  let total = 0;
  for (const v of ch) total += v;
  if (total <= 0) return 'N';
  const c = Array.from(ch, (v) => v / total);
  if (Math.max(...c) < 0.13) return 'N';
  const len = Math.sqrt(c.reduce((a, v) => a + v * v, 0)) || 1;
  let best = 'N';
  let bestScore = -Infinity;
  for (let r = 0; r < 12; r++) {
    for (const t of TEMPLATES) {
      let inside = 0;
      for (const i of t.iv) inside += c[(r + i) % 12];
      // cosine between the bar's notes and the chord's: a triad and a seventh
      // chord compete fairly; the root sounding strongly helps
      const score = inside / (Math.sqrt(t.iv.length) * len) + c[r] * 0.15;
      if (score > bestScore) {
        bestScore = score;
        best = `${NOTE[r]}${t.name}`;
      }
    }
  }
  return best;
}

const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function keyOf(ch: Float64Array): { root: number; minor: boolean; confidence: number } {
  const corr = (prof: number[], r: number) => {
    let mx = 0;
    let my = 0;
    for (let i = 0; i < 12; i++) {
      mx += ch[(i + r) % 12];
      my += prof[i];
    }
    mx /= 12;
    my /= 12;
    let num = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < 12; i++) {
      const a = ch[(i + r) % 12] - mx;
      const b = prof[i] - my;
      num += a * b;
      dx += a * a;
      dy += b * b;
    }
    return num / Math.sqrt(dx * dy || 1);
  };
  let best = { root: 0, minor: false, confidence: -1 };
  const scores: number[] = [];
  for (let r = 0; r < 12; r++) {
    for (const minor of [false, true]) {
      const s = corr(minor ? KK_MINOR : KK_MAJOR, r);
      scores.push(s);
      if (s > best.confidence) best = { root: r, minor, confidence: s };
    }
  }
  scores.sort((a, b) => b - a);
  return { ...best, confidence: Math.max(0, Math.min(1, (scores[0] - scores[1]) * 4 + scores[0] * 0.5)) };
}

function lane(values: number[], vel: number[]): string {
  return values.map((v, i) => (v ? (vel[i] > 0.75 ? 'X' : vel[i] > 0.4 ? 'x' : 'o') : '.')).join('');
}

/** Share of the power in each third octave (dB) and the slope from 100 Hz to 8 kHz (dB per octave). */
function balanceOf(power: Float64Array, binHz: number): { db: number[]; tilt: number } {
  const bandPow = THIRD_OCTAVES.map((fc) => {
    const lo = fc / Math.pow(2, 1 / 6);
    const hi = fc * Math.pow(2, 1 / 6);
    let s = 0;
    for (let k = Math.max(1, Math.floor(lo / binHz)); k <= Math.min(power.length - 1, Math.ceil(hi / binHz)); k++) s += power[k];
    return s;
  });
  const sumPow = bandPow.reduce((a, b) => a + b, 0) || 1;
  const db = bandPow.map((p) => 10 * Math.log10(p / sumPow + 1e-12));
  const xs: number[] = [];
  const ys: number[] = [];
  THIRD_OCTAVES.forEach((fc, i) => {
    if (fc >= 100 && fc <= 8000) {
      xs.push(Math.log2(fc));
      ys.push(db[i]);
    }
  });
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  xs.forEach((x, i) => {
    num += (x - mx) * (ys[i] - my);
    den += (x - mx) * (x - mx);
  });
  return { db, tilt: den ? num / den : 0 };
}

/** Side energy against mid energy, overall and under 150 Hz. */
function stereoOf(L: Float32Array, R: Float32Array, sr: number): { width: number; lowWidth: number } {
  let m2 = 0;
  let s2 = 0;
  let lm2 = 0;
  let ls2 = 0;
  let lpL = 0;
  let lpR = 0;
  const a = Math.exp((-2 * Math.PI * 150) / sr);
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    const r = R[i];
    m2 += (l + r) * (l + r);
    s2 += (l - r) * (l - r);
    lpL = l + a * (lpL - l);
    lpR = r + a * (lpR - r);
    lm2 += (lpL + lpR) * (lpL + lpR);
    ls2 += (lpL - lpR) * (lpL - lpR);
  }
  return { width: s2 / (m2 || 1), lowWidth: ls2 / (lm2 || 1) };
}

/** The bands of the tonal balance (third octaves, Hz). */
export const BALANCE_BANDS = THIRD_OCTAVES;

/** Tonal balance of a render: what the mastering engineer compares with the references. */
export function tonalBalance(audio: AudioData): { bands: number[]; db: number[]; tilt: number } {
  const L = audio.channels[0];
  const R = audio.channels[1] ?? L;
  const mono = new Float32Array(L.length);
  for (let i = 0; i < L.length; i++) mono[i] = 0.5 * (L[i] + R[i]);
  const fr = analyseFrames(mono, audio.sampleRate, false);
  return { bands: THIRD_OCTAVES, ...balanceOf(fr.power, fr.binHz) };
}

/** Stereo width of a render (side energy over mid energy). */
export function stereoWidth(audio: AudioData): { width: number; lowWidth: number } {
  const L = audio.channels[0];
  return stereoOf(L, audio.channels[1] ?? L, audio.sampleRate);
}

export interface ListenHint {
  /** a tempo the track is known to be near (a tag, the style): picks between half and double */
  bpm?: number;
  /** plausible tempo range of the style */
  range?: [number, number];
}

/** Listens to a production. `audio` can be stereo; 22.05 kHz is enough. */
export function listen(audio: AudioData, hint: ListenHint = {}): ProductionProfile {
  const sr = audio.sampleRate;
  const L = audio.channels[0];
  const R = audio.channels[1] ?? audio.channels[0];
  const len = L.length;
  const mono = new Float32Array(len);
  for (let i = 0; i < len; i++) mono[i] = 0.5 * (L[i] + R[i]);
  const fr = analyseFrames(mono, sr);
  // hits are found on band envelopes every 64 samples (about 3 ms at 22 kHz)
  const hop = 64;
  const fps = sr / hop;
  // a gentle low-pass keeps the kick's attack on time; the snare body that leaks
  // into it is taken out on the grid below
  const kick = normalise(bandOnsets(mono, sr, hop, [new Biquad('lowpass', 120, 0.7, sr), new Biquad('highpass', 30, 0.7, sr)], 0.008));
  const snare = normalise(bandOnsets(mono, sr, hop, [new Biquad('highpass', 1500, 0.7, sr), new Biquad('lowpass', 5000, 0.7, sr)], 0.005));
  const hat = normalise(bandOnsets(mono, sr, hop, [new Biquad('highpass', 7000, 0.7, sr), new Biquad('highpass', 7000, 0.7, sr)], 0.003));
  const hits = new Float32Array(kick.length);
  for (let i = 0; i < hits.length; i++) hits[i] = kick[i] + snare[i] * 0.8 + hat[i] * 0.5;
  // the hits blurred over ~10 ms: periodicity and phase survive small timing differences
  const all = new Float32Array(hits.length);
  {
    const g = [0.05, 0.12, 0.2, 0.26, 0.2, 0.12, 0.05];
    for (let i = 0; i < all.length; i++) {
      let v = 0;
      for (let j = 0; j < g.length; j++) {
        const k = i + (j - 3) * 2;
        if (k >= 0 && k < hits.length) v += hits[k] * g[j];
      }
      all[i] = v;
    }
  }

  // ---- tempo (half / double resolved by the hint), beat phase, downbeat
  const t = tempoOf(all, fps);
  let bpm = t.bpm;
  // how well a beat grid at this tempo lands on the hits (best phase), on average
  const alignment = (tempo: number) => {
    const b = (60 * fps) / tempo;
    let best = 0;
    for (let ph = 0; ph < b; ph += 2) {
      let sum = 0;
      let n = 0;
      for (let p = ph; p < all.length - 1; p += b) {
        sum += all[Math.floor(p)];
        n++;
      }
      if (n) best = Math.max(best, sum / n);
    }
    return best;
  };
  if (hint.bpm) {
    const cands = [bpm / 2, bpm, bpm * 2].filter((x) => x >= 50 && x <= 210);
    bpm = cands.reduce((b, x) => (Math.abs(Math.log2(x / hint.bpm!)) < Math.abs(Math.log2(b / hint.bpm!)) ? x : b), bpm);
  } else {
    // half, double, and the 3:2 / 4:3 relations that triplet feels and
    // syncopated kicks put into the autocorrelation: inside the plausible range,
    // the grid that lands best on the hits wins (the simple ratios get a head start)
    const [lo, hi] = hint.range ?? [70, 180];
    const fits = (x: number) => x >= lo * 0.97 && x <= hi * 1.03;
    const family: Array<[number, boolean]> = [[0.5, true], [2 / 3, false], [0.75, false], [1, true], [4 / 3, false], [1.5, false], [2, true]];
    const inside = family.map(([f, simple]) => ({ x: bpm * f, simple })).filter((c) => fits(c.x));
    if (inside.length === 1) bpm = inside[0].x;
    else if (inside.length > 1) {
      const scored = inside.map((c) => ({ x: c.x, a: alignment(c.x) * (c.simple ? 1 : 0.93) }));
      const top = Math.max(...scored.map((c) => c.a));
      // a near tie goes to the tempo closest to the middle of the range
      const good = scored.filter((c) => c.a >= top * 0.97);
      bpm = good.reduce((b, c) => (Math.abs(c.x - (lo + hi) / 2) < Math.abs(b - (lo + hi) / 2) ? c.x : b), good[0].x);
    }
  }
  // fine tempo and phase together: the grid that lands on the most hits over the
  // whole track (a 0.3 % error drifts by most of a sixteenth over a minute)
  const at = (x: number) => {
    const i = Math.floor(x);
    if (i < 0 || i + 1 >= all.length) return 0;
    return all[i] + (all[i + 1] - all[i]) * (x - i);
  };
  const coarse = bpm;
  let phase = 0;
  let gridScore = -1;
  for (let f = -0.008; f <= 0.00801; f += 0.0004) {
    const tryBpm = coarse * (1 + f);
    const b = (60 * fps) / tryBpm;
    for (let ph = 0; ph < b; ph += 1) {
      let s = 0;
      for (let p = ph; p < all.length; p += b) s += at(p);
      if (s > gridScore) {
        gridScore = s;
        phase = ph;
        bpm = tryBpm;
      }
    }
  }
  const beat = (60 * fps) / bpm;
  // the downbeat: kick on one, snare on the backbeat (or on three in half time),
  // and the chords change on the bar line rather than in the middle of the bar
  const rhythmScores: number[] = [];
  const harmonyScores: number[] = [];
  const toSpecFrame = fr.fps / fps;
  const chromaAround = (x: number, from: number, to: number): Float64Array => {
    const c = new Float64Array(12);
    const a = Math.max(0, Math.floor((x + from) * toSpecFrame));
    const z = Math.min(fr.chroma.length, Math.floor((x + to) * toSpecFrame));
    for (let f = a; f < z; f++) {
      // chroma harmonique : chaque frame pèse pareil, une hauteur tenue
      // toute la mesure bat les pics tonaux brefs d'une membrane de snare
      const fr8 = fr.chroma[f];
      const sum = fr8.reduce((x, y) => x + y, 0);
      if (sum > 0) for (let i = 0; i < 12; i++) c[i] += fr8[i] / sum;
    }
    return c;
  };
  const cosine = (a: Float64Array, b: Float64Array) => {
    let ab = 0;
    let aa = 0;
    let bb = 0;
    for (let i = 0; i < 12; i++) {
      ab += a[i] * b[i];
      aa += a[i] * a[i];
      bb += b[i] * b[i];
    }
    return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 1;
  };
  for (let d = 0; d < 4; d++) {
    let s = 0;
    let h = 0;
    for (let b = phase + d * beat; b + 3 * beat < all.length; b += 4 * beat) {
      const r = beat / 16;
      const sn = (x: number) => Math.max(0, sampleAt(snare, x, r).v - 0.6 * sampleAt(kick, x, r).v);
      const backbeat = sn(b + beat) + sn(b + 3 * beat) - 0.5 * (sn(b) + sn(b + 2 * beat));
      const halfTime = 1.6 * sn(b + 2 * beat) - 0.5 * (sn(b) + sn(b + beat) + sn(b + 3 * beat));
      s += sampleAt(kick, b, r).v + Math.max(backbeat, halfTime) * 0.8;
      h += 1 - cosine(chromaAround(b, -beat, -beat / 8), chromaAround(b, beat / 8, beat));
    }
    rhythmScores.push(s);
    harmonyScores.push(h);
  }
  const rMax = Math.max(...rhythmScores.map(Math.abs)) || 1;
  const hMax = Math.max(...harmonyScores) || 1;
  let down = 0;
  let downScore = -Infinity;
  for (let d = 0; d < 4; d++) {
    const v = rhythmScores[d] / rMax + 0.5 * (harmonyScores[d] / hMax);
    if (v > downScore) {
      downScore = v;
      down = d;
    }
  }
  let start = phase + down * beat;
  const step = beat / 4;
  // the envelopes lag the attacks a little: centre the grid on the strong hits
  {
    const offs: number[] = [];
    for (let p = start; p < all.length; p += step) {
      const m = sampleAt(all, p, step * 0.45);
      if (m.v > 0.5) offs.push(m.at - p);
    }
    if (offs.length > 8) start += percentile(offs, 0.5);
    // a first bar that starts a hair before the file is still the first bar
    if (start < 0 && start > -step) start = 0;
    while (start < 0) start += 4 * beat;
  }
  const bars = Math.max(0, Math.floor((all.length - start) / (16 * step)));

  // ---- drums on the sixteenth grid
  const slots = (env: Float32Array) => {
    const v: number[][] = [];
    const off: number[][] = [];
    for (let b = 0; b < bars; b++) {
      const row: number[] = [];
      const orow: number[] = [];
      for (let s = 0; s < 16; s++) {
        const c = start + (b * 16 + s) * step;
        const m = sampleAt(env, c, step * 0.4);
        row.push(m.v);
        orow.push((m.at - c) / step);
      }
      v.push(row);
      off.push(orow);
    }
    return { v, off };
  };
  const K0 = slots(kick);
  const S0 = slots(snare);
  const H0 = slots(hat);
  const minus = (a: { v: number[][]; off: number[][] }, b: { v: number[][] }, k: number) => ({ v: a.v.map((row, i) => row.map((x, j) => Math.max(0, x - k * b.v[i][j]))), off: a.off });
  // each band hears a little of the others: the body of a snare in the kick band,
  // the click of a kick in the snare band, the snare's noise in the hat band
  const K = minus(K0, S0, 0.5);
  // le « chick » grave-médium d'un vrai hat fuit dans la bande snare
  // (1,5-5 kHz) : on le retire comme les autres fuites croisées, sinon
  // chaque hat seul devient un fantôme de snare
  const S = minus(minus(S0, K0, 0.6), H0, 0.3);
  const H = minus(H0, S0, 0.5);
  const hitsOf = (x: { v: number[][] }, rel: number) => {
    const flat = x.v.flat();
    const top = percentile(flat, 0.95) || 1;
    // relative to the strong hits only: a hat on every sixteenth is a pattern, not noise
    const floor = Math.max(0.12, top * rel);
    return x.v.map((row) => row.map((v) => (v >= floor ? Math.min(1, v / top) : 0)));
  };
  const kh = hitsOf(K, 0.35);
  const sh = hitsOf(S, 0.4);
  const hh = hitsOf(H, 0.3);
  // only bars where something plays count for the pattern statistics
  const playing = kh.map((row, b) => row.some((v) => v > 0) || sh[b].some((v) => v > 0));
  const nPlaying = playing.filter(Boolean).length || 1;
  const prob = (h: number[][]) => Array.from({ length: 16 }, (_, s) => h.reduce((a, row, b) => a + (playing[b] && row[s] > 0 ? 1 : 0), 0) / nPlaying);
  const vel = (h: number[][]) => Array.from({ length: 16 }, (_, s) => {
    let sum = 0;
    let cnt = 0;
    h.forEach((row, b) => {
      if (playing[b] && row[s] > 0) {
        sum += row[s];
        cnt++;
      }
    });
    return cnt ? sum / cnt : 0;
  });
  const counts = new Map<string, number>();
  for (let b = 0; b < bars; b++) {
    if (!playing[b]) continue;
    const key = `${lane(kh[b], kh[b])}|${lane(sh[b], sh[b])}|${lane(hh[b], hh[b])}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const patterns = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => {
    const [kk, ss, hhh] = k.split('|');
    return { k: kk, s: ss, h: hhh, n };
  });
  // how well the hits sit on the grid: mean |offset| of strong hits
  let offSum = 0;
  let offN = 0;
  for (let b = 0; b < bars; b++) for (let s = 0; s < 16; s++) {
    for (const [hits, x] of [[kh, K], [sh, S]] as const) {
      if (hits[b][s] > 0.5) {
        offSum += Math.abs(x.off[b][s]);
        offN++;
      }
    }
  }
  const gridFit = offN ? Math.max(0, 1 - (offSum / offN) / 0.4) : 0;
  // swing: the hats on the off sixteenths (or off eighths) arrive late
  const swingAt = (positions: number[]) => {
    let s = 0;
    let n = 0;
    for (let b = 0; b < bars; b++) for (const p of positions) {
      if (hh[b][p] > 0.3) {
        s += H.off[b][p];
        n++;
      }
    }
    return n > 4 ? s / n : 0;
  };
  const onBeat = swingAt([0, 4, 8, 12]);
  const s16 = Math.max(0, Math.min(0.5, swingAt([1, 3, 5, 7, 9, 11, 13, 15]) - onBeat));
  const s8 = Math.max(0, Math.min(0.5, (swingAt([2, 6, 10, 14]) - onBeat) / 2));
  const perBar = (h: number[][]) => h.reduce((a, row, b) => a + (playing[b] ? row.filter((v) => v > 0).length : 0), 0) / nPlaying;

  // ---- energy per bar and sections
  const barEnergy: number[] = [];
  const barChroma: Float64Array[] = [];
  const toSpec = fr.fps / fps;
  for (let b = 0; b < bars; b++) {
    const a = Math.max(0, Math.floor((start + b * 16 * step) * toSpec));
    const z = Math.min(fr.energy.length, Math.floor((start + (b + 1) * 16 * step) * toSpec));
    let e = 0;
    const ch = new Float64Array(12);
    for (let f = a; f < z; f++) {
      e += fr.energy[f];
      const c = fr.chroma[f];
      const sum = c.reduce((x, y) => x + y, 0);
      if (sum > 0) for (let i = 0; i < 12; i++) ch[i] += c[i] / sum;
    }
    barEnergy.push(10 * Math.log10(e / Math.max(1, z - a) + 1e-12));
    if (z <= a) barChroma.push(new Float64Array(12));
    if (z > a) barChroma.push(ch);
  }
  const maxE = barEnergy.length ? Math.max(...barEnergy) : 0;
  const energy = barEnergy.map((e) => Math.round((e - maxE) * 10) / 10);
  // sections: where the bars before and after differ most (level, drums, harmony)
  const featureOf = (b: number): number[] => {
    const ch = barChroma[b];
    const sum = ch.reduce((x, y) => x + y, 0) || 1;
    const count = (h: number[][]) => h[b].filter((v) => v > 0).length;
    return [energy[b] / 4, count(kh) / 3, count(sh) / 3, count(hh) / 6, ...Array.from(ch, (v) => (v / sum) * 1.5)];
  };
  const feats = Array.from({ length: bars }, (_, b) => featureOf(b));
  const span = 4;
  const novelty = feats.map((_, b) => {
    // full windows only: a boundary needs four bars on each side to be judged
    if (b < span || b > bars - span) return 0;
    const mean = (from: number, to: number) => {
      const m = new Array(feats[0].length).fill(0);
      const k = Math.max(1, to - from);
      for (let i = from; i < to; i++) feats[i].forEach((v, j) => (m[j] += v / k));
      return m;
    };
    const a = mean(Math.max(0, b - span), b);
    const z = mean(b, Math.min(bars, b + span));
    return Math.sqrt(a.reduce((s, v, j) => s + (v - z[j]) * (v - z[j]), 0));
  });
  const sections: number[] = [0];
  const peaks = novelty
    .map((v, b) => ({ v, b }))
    .filter(({ v, b }) => {
      // a new chord alone is not a new section: the arrangement has to move too
      if (v <= 0.8 || v < Math.max(...novelty.slice(Math.max(0, b - 2), b + 3))) return false;
      // and stand out from its surroundings (the bar itself and its neighbours aside)
      const around = novelty.slice(Math.max(0, b - 8), b + 9).filter((_, i) => Math.abs(i - Math.min(8, b)) > 1);
      const mean = around.reduce((x, y) => x + y, 0) / Math.max(1, around.length);
      return v > 1.3 * mean;
    })
    .sort((x, y) => y.v - x.v);
  for (const { b } of peaks) {
    // musicians count in fours: a boundary one bar off a multiple of four is that multiple
    const snapped = Math.abs(b - Math.round(b / 4) * 4) === 1 ? Math.round(b / 4) * 4 : b;
    if (snapped > 0 && snapped < bars && sections.every((x) => Math.abs(x - snapped) >= 4)) sections.push(snapped);
  }
  sections.sort((x, y) => x - y);

  // ---- harmony
  const chords = barChroma.map(chordOf);
  let changes = 0;
  let considered = 0;
  for (let b = 1; b < chords.length; b++) {
    if (chords[b] === 'N' || chords[b - 1] === 'N') continue;
    considered++;
    if (chords[b] !== chords[b - 1]) changes++;
  }
  const total = new Float64Array(12);
  for (const c of barChroma) for (let i = 0; i < 12; i++) total[i] += c[i];
  const key = keyOf(total);

  // ---- tonal balance, stereo, loudness
  const { db, tilt } = balanceOf(fr.power, fr.binHz);
  const stereo = stereoOf(L, R, sr);
  let peak = 0;
  let sq = 0;
  for (let i = 0; i < len; i++) {
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    sq += 0.5 * (L[i] * L[i] + R[i] * R[i]);
  }
  const loud = measureLoudness(audio);
  const rms = Math.sqrt(sq / Math.max(1, len));
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  bpm = Math.round(bpm * 10) / 10;
  return {
    seconds: r2(len / sr),
    gridStart: r3(start / fps),
    bpm,
    bpmConfidence: r2(t.confidence),
    gridFit: r2(gridFit),
    swing16: Math.round((50 + 50 * s16) * 10) / 10,
    swing8: Math.round((50 + 50 * s8) * 10) / 10,
    key: { root: key.root, minor: key.minor, confidence: r2(key.confidence) },
    chords,
    harmonicRhythm: considered ? r2(changes / considered) : 0,
    energy,
    sections,
    drums: {
      kick: prob(kh).map(r3),
      snare: prob(sh).map(r3),
      hat: prob(hh).map(r3),
      kickVel: vel(kh).map(r2),
      snareVel: vel(sh).map(r2),
      hatVel: vel(hh).map(r2),
      patterns,
    },
    density: { kick: r2(perBar(kh)), snare: r2(perBar(sh)), hat: r2(perBar(hh)) },
    spectrum: { bands: THIRD_OCTAVES, db: db.map((x) => Math.round(x * 10) / 10), tilt: r2(tilt) },
    stereo: { width: r3(stereo.width), lowWidth: r3(stereo.lowWidth) },
    loudness: {
      lufs: r2(loud.lufs),
      truePeakDb: r2(loud.truePeakDb),
      crestDb: r2(20 * Math.log10((peak || 1e-9) / (rms || 1e-9))),
      psrDb: r2(loud.truePeakDb - loud.shortTermMax),
      lra: r2(loud.lra),
    },
  };
}
