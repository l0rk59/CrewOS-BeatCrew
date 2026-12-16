// The AI watermark (AI Act, article 50: generated content is marked in a
// machine-readable way that a detector can find).
//
// Every exported file carries an inaudible fingerprint: a keyed
// pseudo-random ripple of about ±0.26 dB across the spectrum from 500 Hz to
// 10 kHz, on bins 5 Hz wide, whose sign flips every 1.5 seconds. The ear
// integrates over bands of a hundred hertz or more and cannot hear it. A
// detector that knows the key takes the fine spectrum of every frame (its
// envelope removed), adds the frames of the "plus" blocks and subtracts those
// of the "minus" blocks, and correlates the result with the key's pattern: the
// music's own fine structure (held notes, the 808, the key's harmonics) is the
// same in both kinds of blocks and cancels, the mark adds up. The detector
// finds the blocks by itself, so trimming, shifting, a change of level, mono
// and lossy compression (MP3, AAC) leave it readable. It is not meant to
// resist someone who sets out to remove it (nothing open and inaudible does);
// the metadata of every file also says that it was made with AI agents.

import type { AudioData } from '../../core/types';
import { fft } from './analysis';

const N = 8192;
const HOP = N / 2;
const LO_HZ = 500;
const HI_HZ = 10000;
/** depth of the ripple: ln(1.03), about ±0.26 dB */
const ALPHA = 0.03;
/** length of a block with one sign of the pattern, in seconds */
const BLOCK_S = 1.5;
export const WATERMARK_KEY = 'BeatCrew/AI-generated/v1';
/** correlation (in standard deviations) above which a track is called marked */
export const WATERMARK_THRESHOLD = 6;

/** The key's pattern: +1 or -1 for each bin of the band (same on every channel and frame). */
function pattern(key: string, sampleRate: number): { lo: number; signs: Int8Array } {
  const lo = Math.max(1, Math.round((LO_HZ * N) / sampleRate));
  const hi = Math.min(N / 2 - 1, Math.round((HI_HZ * N) / sampleRate));
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619) >>> 0;
  let s = h || 1;
  const signs = new Int8Array(hi - lo + 1);
  for (let k = 0; k < signs.length; k++) {
    // xorshift32
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    signs[k] = s & 1 ? 1 : -1;
  }
  return { lo, signs };
}

function sqrtHann(): Float64Array {
  const w = new Float64Array(N);
  for (let i = 0; i < N; i++) w[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  return w;
}

/** Inverse FFT through the forward one (conjugate, transform, conjugate, scale). */
function ifft(re: Float64Array, im: Float64Array): void {
  for (let i = 0; i < im.length; i++) im[i] = -im[i];
  fft(re, im);
  const n = re.length;
  for (let i = 0; i < n; i++) {
    re[i] /= n;
    im[i] = -im[i] / n;
  }
}

/** Returns a marked copy of the audio (every channel gets the same pattern, so a mono mix keeps it). */
export function embedWatermark(audio: AudioData, key = WATERMARK_KEY): AudioData {
  const { lo, signs } = pattern(key, audio.sampleRate);
  const plus = new Float64Array(N / 2 + 1).fill(1);
  const minus = new Float64Array(N / 2 + 1).fill(1);
  for (let k = 0; k < signs.length; k++) {
    plus[lo + k] = Math.exp(ALPHA * signs[k]);
    minus[lo + k] = Math.exp(-ALPHA * signs[k]);
  }
  const block = Math.round(BLOCK_S * audio.sampleRate);
  const w = sqrtHann();
  // two channels at once: left in the real part, right in the imaginary part. The
  // gains are real and the same on both halves of the spectrum (a real filter), so
  // each channel comes back filtered on its own side.
  const out: Float32Array[] = [];
  for (let c = 0; c < audio.channels.length; c += 2) {
    const x = audio.channels[c];
    const y = audio.channels[c + 1];
    const len = x.length;
    const outL = new Float64Array(len + 2 * N);
    const outR = new Float64Array(len + 2 * N);
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    // frames start half a frame before the audio so every sample is covered twice
    for (let start = -HOP; start < len; start += HOP) {
      for (let i = 0; i < N; i++) {
        const j = start + i;
        const inside = j >= 0 && j < len;
        re[i] = inside ? x[j] * w[i] : 0;
        im[i] = inside && y ? y[j] * w[i] : 0;
      }
      fft(re, im);
      // the sign of the block the frame's centre falls in (overlapping frames crossfade the change)
      const gain = Math.floor((start + N / 2) / block) % 2 === 0 ? plus : minus;
      for (let k = 1; k < N / 2; k++) {
        const g = gain[k];
        if (g === 1) continue;
        re[k] *= g;
        im[k] *= g;
        re[N - k] *= g;
        im[N - k] *= g;
      }
      ifft(re, im);
      for (let i = 0; i < N; i++) {
        outL[start + i + N] += re[i] * w[i];
        outR[start + i + N] += im[i] * w[i];
      }
    }
    const l = new Float32Array(len);
    for (let i = 0; i < len; i++) l[i] = outL[i + N];
    out.push(l);
    if (y) {
      const r = new Float32Array(len);
      for (let i = 0; i < len; i++) r[i] = outR[i + N];
      out.push(r);
    }
  }
  return { sampleRate: audio.sampleRate, channels: out };
}

export interface WatermarkResult {
  found: boolean;
  /** correlation with the key's pattern, in standard deviations (noise: about ±3) */
  score: number;
  /** frames of the audio that were loud enough to be read */
  frames: number;
}

/**
 * Looks for the mark (audio at 44.1 kHz; resample first otherwise). A few
 * seconds of music are enough; silence carries nothing.
 */
export function detectWatermark(audio: AudioData, key = WATERMARK_KEY): WatermarkResult {
  const { lo, signs } = pattern(key, audio.sampleRate);
  const K = signs.length;
  const len = audio.channels[0]?.length ?? 0;
  const mono = new Float64Array(len);
  for (const ch of audio.channels) for (let i = 0; i < len; i++) mono[i] += ch[i] / audio.channels.length;
  const hann = new Float64Array(N);
  for (let i = 0; i < N; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  // the block boundaries are unknown (the file may have been cut): every offset
  // of the frame grid inside a pair of blocks is tried
  const block = Math.round(BLOCK_S * audio.sampleRate);
  const offsets = Math.max(1, Math.round(block / HOP));
  const acc = Array.from({ length: offsets }, () => new Float64Array(K));
  const logs = new Float64Array(K + 64);
  const resid = new Float64Array(K);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  let frames = 0;
  const R = 16;
  for (let start = 0; start + N <= len; start += HOP) {
    let energy = 0;
    for (let i = 0; i < N; i++) {
      const v = mono[start + i];
      energy += v * v;
      re[i] = v * hann[i];
      im[i] = 0;
    }
    // silent frames say nothing
    if (energy / N < 1e-7) continue;
    fft(re, im);
    for (let j = 0; j < K + 2 * R && lo - R + j < N / 2; j++) {
      const k = lo - R + j;
      logs[j] = Math.log(re[k] * re[k] + im[k] * im[k] + 1e-20) * 0.5;
    }
    // the fine structure that is left once the envelope (a running mean) is removed
    let sum = 0;
    for (let j = 0; j < 2 * R + 1; j++) sum += logs[j];
    for (let k = 0; k < K; k++) {
      const j = k + R;
      resid[k] = logs[j] - sum / (2 * R + 1);
      if (j + R + 1 < K + 2 * R) sum += logs[j + R + 1] - logs[j - R];
    }
    const centre = start + N / 2;
    for (let o = 0; o < offsets; o++) {
      const sign = Math.floor((centre + o * HOP) / block) % 2 === 0 ? 1 : -1;
      const a = acc[o];
      for (let k = 0; k < K; k++) a[k] += sign * resid[k];
    }
    frames++;
  }
  if (frames === 0) return { found: false, score: 0, frames };
  let best = 0;
  for (const a of acc) {
    let dot = 0;
    let norm = 0;
    for (let k = 0; k < K; k++) {
      dot += a[k] * signs[k];
      norm += a[k] * a[k];
    }
    // either sign: the first block of a cut file may be a "minus" one
    const z = norm > 0 ? Math.abs(dot) / Math.sqrt(norm) : 0;
    if (z > best) best = z;
  }
  return { found: best >= WATERMARK_THRESHOLD, score: Math.round(best * 10) / 10, frames };
}
