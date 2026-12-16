// Sample editing: everything the sampler and the digger agent do to audio.

import type { AudioData } from '../../core/types';

export function emptyAudio(sampleRate: number, length: number, channels = 2): AudioData {
  return { sampleRate, channels: Array.from({ length: channels }, () => new Float32Array(length)) };
}

export function cloneAudio(a: AudioData): AudioData {
  return { sampleRate: a.sampleRate, channels: a.channels.map((c) => new Float32Array(c)) };
}

export function durationOf(a: AudioData): number {
  return a.channels[0].length / a.sampleRate;
}

export function reverseAudio(a: AudioData): AudioData {
  return { sampleRate: a.sampleRate, channels: a.channels.map((c) => new Float32Array(c).reverse()) };
}

export function normalizeAudio(a: AudioData, target = 0.98): AudioData {
  let peak = 0;
  for (const c of a.channels) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
  if (peak === 0) return cloneAudio(a);
  return gainAudio(a, target / peak);
}

export function gainAudio(a: AudioData, g: number): AudioData {
  return {
    sampleRate: a.sampleRate,
    channels: a.channels.map((c) => {
      const o = new Float32Array(c.length);
      for (let i = 0; i < c.length; i++) o[i] = c[i] * g;
      return o;
    }),
  };
}

export function fadeAudio(a: AudioData, fadeIn: number, fadeOut: number): AudioData {
  const out = cloneAudio(a);
  const fi = Math.floor(fadeIn * a.sampleRate);
  const fo = Math.floor(fadeOut * a.sampleRate);
  for (const c of out.channels) {
    const n = c.length;
    for (let i = 0; i < Math.min(fi, n); i++) c[i] *= i / fi;
    for (let i = 0; i < Math.min(fo, n); i++) c[n - 1 - i] *= i / fo;
  }
  return out;
}

/** Copy of [start, end) in seconds. */
export function sliceAudio(a: AudioData, start: number, end: number): AudioData {
  const s = Math.max(0, Math.floor(start * a.sampleRate));
  const e = Math.min(a.channels[0].length, Math.max(s + 1, Math.floor(end * a.sampleRate)));
  return { sampleRate: a.sampleRate, channels: a.channels.map((c) => c.slice(s, e)) };
}

export function concatAudio(parts: AudioData[]): AudioData {
  const sr = parts[0]?.sampleRate ?? 44100;
  const chans = Math.max(...parts.map((p) => p.channels.length));
  const len = parts.reduce((s, p) => s + p.channels[0].length, 0);
  const out = emptyAudio(sr, len, chans);
  let off = 0;
  for (const p of parts) {
    for (let c = 0; c < chans; c++) out.channels[c].set(p.channels[Math.min(c, p.channels.length - 1)], off);
    off += p.channels[0].length;
  }
  return out;
}

export function toStereo(a: AudioData): AudioData {
  if (a.channels.length >= 2) return a;
  return { sampleRate: a.sampleRate, channels: [a.channels[0], new Float32Array(a.channels[0])] };
}

/** Reads a channel at a fractional position (linear interpolation). */
function readAt(c: Float32Array, pos: number): number {
  const i = Math.floor(pos);
  const f = pos - i;
  const a = c[i] ?? 0;
  const b = c[i + 1] ?? 0;
  return a + (b - a) * f;
}

/** Changes speed and pitch together (like a turntable). rate 2 = twice faster, an octave up. */
export function resampleAudio(a: AudioData, rate: number): AudioData {
  const n = Math.max(1, Math.floor(a.channels[0].length / rate));
  return {
    sampleRate: a.sampleRate,
    channels: a.channels.map((c) => {
      const o = new Float32Array(n);
      for (let i = 0; i < n; i++) o[i] = readAt(c, i * rate);
      return o;
    }),
  };
}

/** Converts to another sample rate, same pitch and duration. */
export function convertSampleRate(a: AudioData, sampleRate: number): AudioData {
  if (a.sampleRate === sampleRate) return a;
  const r = resampleAudio(a, a.sampleRate / sampleRate);
  return { sampleRate, channels: r.channels };
}

/**
 * Time stretch keeping the pitch (WSOLA). factor 2 = twice as long.
 * Good enough for loops and chops; transients may soften a little.
 */
export function timeStretch(a: AudioData, factor: number): AudioData {
  if (Math.abs(factor - 1) < 1e-3) return cloneAudio(a);
  const sr = a.sampleRate;
  const frame = Math.pow(2, Math.round(Math.log2(sr * 0.046)));
  const hopOut = frame / 2;
  const hopIn = hopOut / factor;
  const tol = Math.floor(sr * 0.01);
  const inLen = a.channels[0].length;
  const outLen = Math.max(1, Math.floor(inLen * factor));
  const win = new Float32Array(frame);
  for (let i = 0; i < frame; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / frame);
  const mono = a.channels.length > 1
    ? Float32Array.from(a.channels[0], (v, i) => (v + a.channels[1][i]) * 0.5)
    : a.channels[0];
  const outs = a.channels.map(() => new Float32Array(outLen + frame));
  const norm = new Float32Array(outLen + frame);
  let prevStart = 0;
  for (let outPos = 0, k = 0; outPos < outLen; outPos += hopOut, k++) {
    const target = Math.round(k * hopIn);
    let best = target;
    if (k > 0) {
      // find the input offset whose start best continues the previous frame
      const natural = prevStart + hopOut;
      let bestScore = -Infinity;
      const lo = Math.max(0, target - tol);
      const hi = Math.min(inLen - frame, target + tol);
      const step = Math.max(1, Math.floor(tol / 64));
      for (let s = lo; s <= hi; s += step) {
        let score = 0;
        for (let i = 0; i < hopOut; i += 4) score += (mono[natural + i] ?? 0) * (mono[s + i] ?? 0);
        if (score > bestScore) {
          bestScore = score;
          best = s;
        }
      }
    }
    best = Math.max(0, Math.min(inLen - 1, best));
    for (let c = 0; c < a.channels.length; c++) {
      const src = a.channels[c];
      const dst = outs[c];
      for (let i = 0; i < frame; i++) dst[outPos + i] += (src[best + i] ?? 0) * win[i];
    }
    for (let i = 0; i < frame; i++) norm[outPos + i] += win[i];
    prevStart = best;
  }
  return {
    sampleRate: sr,
    channels: outs.map((o) => {
      const r = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) r[i] = norm[i] > 1e-3 ? o[i] / norm[i] : o[i];
      return r;
    }),
  };
}

/** Pitch shift keeping the duration. */
export function pitchShift(a: AudioData, semitones: number): AudioData {
  if (semitones === 0) return cloneAudio(a);
  const ratio = Math.pow(2, semitones / 12);
  const stretched = timeStretch(a, ratio);
  const back = resampleAudio(stretched, ratio);
  const n = a.channels[0].length;
  return { sampleRate: a.sampleRate, channels: back.channels.map((c) => {
    const o = new Float32Array(n);
    o.set(c.subarray(0, Math.min(n, c.length)));
    return o;
  }) };
}

/** Start times of n equal slices. */
export function equalSlices(duration: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => (duration * i) / n);
}

/** Slices on the beat grid: one slice every `beats` beats. */
export function gridSlices(duration: number, bpm: number, beats = 1, offset = 0): number[] {
  const len = (60 / bpm) * beats;
  const out: number[] = [];
  for (let t = offset; t < duration - len * 0.25; t += len) out.push(Math.max(0, t));
  return out;
}

/** Keeps at most n slice points, preferring the strongest spread. */
export function limitSlices(points: number[], n: number): number[] {
  if (points.length <= n) return points;
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(points[Math.floor((i * points.length) / n)]);
  return out;
}

/** End of slice i (start of the next one, or the end of the sample). */
export function sliceEnd(slices: number[], i: number, duration: number): number {
  return i + 1 < slices.length ? slices[i + 1] : duration;
}

/** Mixes b into a at offset seconds (a is extended if needed). */
export function mixInto(a: AudioData, b: AudioData, offset: number, gain = 1): AudioData {
  const off = Math.floor(offset * a.sampleRate);
  const len = Math.max(a.channels[0].length, off + b.channels[0].length);
  const out = emptyAudio(a.sampleRate, len, Math.max(a.channels.length, b.channels.length));
  for (let c = 0; c < out.channels.length; c++) {
    const src = a.channels[Math.min(c, a.channels.length - 1)];
    out.channels[c].set(src);
    const add = b.channels[Math.min(c, b.channels.length - 1)];
    for (let i = 0; i < add.length; i++) out.channels[c][off + i] += add[i] * gain;
  }
  return out;
}
