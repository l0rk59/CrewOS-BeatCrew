// Modelled instruments. Simple oscillators sound like toys; these models
// follow how the real instruments make sound, and each note is rendered once
// (every three semitones, two strengths) then played back like a sampler:
//   - piano: two or three slightly detuned strings per note, stretched
//     (inharmonic) partials, higher partials dying faster, the hammer's thump,
//     a brighter spectrum when struck harder;
//   - electric piano: a tine and its pickup (FM), with the "bark" of hard hits;
//   - bells, music box, kalimba, marimba: the vibration modes of metal bars,
//     tines and wooden bars, each with its own decay, and the mallet's click;
//   - guitar and harp: a plucked string (Karplus-Strong with a pick position
//     and a fractional delay for exact tuning), a wooden body for the guitar;
//   - and their cousins: nylon and electric guitars, koto, harpsichord (with
//     its 4' string), clavinet, pizzicato strings, Wurlitzer, celesta,
//     vibraphone (with its motor), steel pan.

import { Biquad, OnePole } from './filters';
import { Rng } from '../../core/random';
import { clamp } from '../../core/theory';
import type { InstrumentModel } from '../../core/types';

export type { InstrumentModel };

export const MODELS: InstrumentModel[] = [
  'piano', 'epiano', 'wurli', 'bell', 'celesta', 'musicbox', 'kalimba', 'marimba', 'vibraphone', 'steelpan',
  'guitar', 'nylon', 'eguitar', 'harp', 'koto', 'harpsichord', 'clav', 'pizzicato',
];

/** Notes are rendered at this rate; the audio context resamples them. */
export const MODEL_SR = 44100;

/** Rendered roots, every three semitones: playback never shifts a note by more than 1.5 semitones. */
export function modelRoot(pitch: number): number {
  return Math.round(pitch / 3) * 3;
}

/** Two strengths: soft (darker) and hard (brighter). */
export function modelLayer(vel: number): 0 | 1 {
  return vel < 0.62 ? 0 : 1;
}

const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

interface Mode {
  /** frequency in Hz */
  f: number;
  /** amplitude */
  a: number;
  /** seconds to fall by 60 dB */
  t60: number;
}

/** Adds decaying sine modes (recursive oscillators: no sin() per sample). */
function addModes(out: Float32Array, sr: number, modes: Mode[]): void {
  for (const m of modes) {
    if (m.f <= 0 || m.f >= sr * 0.45 || m.a <= 0) continue;
    const w = (2 * Math.PI * m.f) / sr;
    const cw = Math.cos(w);
    const sw = Math.sin(w);
    let c = 1;
    let s = 0;
    let amp = m.a;
    const k = Math.exp(Math.log(0.001) / Math.max(1, m.t60 * sr));
    const n = Math.min(out.length, Math.ceil(m.t60 * sr * 1.1));
    for (let i = 0; i < n; i++) {
      out[i] += amp * s;
      const nc = c * cw - s * sw;
      s = s * cw + c * sw;
      c = nc;
      amp *= k;
    }
  }
}

/** A short filtered noise burst: hammer, mallet or pick. */
function addClick(out: Float32Array, sr: number, ms: number, cutoff: number, amp: number, seed: number, highpass = 0): void {
  const rng = new Rng(seed);
  const lp = new OnePole(cutoff, sr);
  const hp = highpass > 0 ? new Biquad('highpass', highpass, 0.7, sr) : null;
  const n = Math.min(out.length, Math.round((ms / 1000) * sr));
  for (let i = 0; i < n; i++) {
    const env = Math.exp((-6 * i) / n);
    let x = lp.process(rng.float(-1, 1));
    if (hp) x = hp.process(x);
    out[i] += x * amp * env;
  }
}

function finish(out: Float32Array, sr: number, peak = 0.85): Float32Array {
  // a 1.5 ms fade in (no click), 40 ms fade out at the end of the render, peak level
  const fin = Math.round(0.0015 * sr);
  for (let i = 0; i < fin && i < out.length; i++) out[i] *= i / fin;
  const fout = Math.min(out.length, Math.round(0.04 * sr));
  for (let i = 0; i < fout; i++) out[out.length - 1 - i] *= i / fout;
  let max = 0;
  for (let i = 0; i < out.length; i++) max = Math.max(max, Math.abs(out[i]));
  if (max > 0) for (let i = 0; i < out.length; i++) out[i] *= peak / max;
  return out;
}

// ------------------------------------------------------------------ piano

function piano(midi: number, layer: 0 | 1, sr: number): Float32Array {
  const f0 = midiHz(midi);
  const dur = clamp(5.2 - (midi - 36) * 0.055, 1.4, 5);
  const out = new Float32Array(Math.round(dur * sr));
  // stiffness stretches the partials, more in the treble
  const B = clamp(0.00006 * Math.pow(2, ((midi - 40) / 12) * 1.25), 0.00002, 0.004);
  const detune = midi < 40 ? [-0.7, 0.7] : [-1.1, 0.15, 1.2];
  const maxN = Math.max(1, Math.min(36, Math.floor((sr * 0.44) / f0), Math.floor(11000 / f0)));
  const rolloff = layer ? 1.05 : 1.55;
  const strike = 1 / 7.6; // the hammer hits near 1/8 of the string: those partials are weak
  const base = clamp(5.5 * Math.pow(261.6 / f0, 0.55), 0.8, 12);
  const modes: Mode[] = [];
  for (const cents of detune) {
    const dt = Math.pow(2, cents / 1200);
    for (let n = 1; n <= maxN; n++) {
      const fn = n * f0 * Math.sqrt(1 + B * n * n) * dt;
      const a = (Math.abs(Math.sin(Math.PI * n * strike)) + 0.08) / Math.pow(n, rolloff) / detune.length;
      const t60 = base / (1 + 0.045 * Math.pow(n, 1.6) * (layer ? 1.25 : 1));
      modes.push({ f: fn, a, t60 });
    }
  }
  addModes(out, sr, modes);
  // the thump of the hammer and the soundboard
  addClick(out, sr, layer ? 14 : 10, layer ? 4200 : 1800, layer ? 0.09 : 0.05, midi * 7 + layer);
  addModes(out, sr, [{ f: 98, a: 0.02, t60: 0.08 }, { f: 186, a: 0.012, t60: 0.06 }]);
  return finish(out, sr);
}

// ------------------------------------------------------------------ electric piano

function epiano(midi: number, layer: 0 | 1, sr: number): Float32Array {
  const f0 = midiHz(midi);
  const dur = clamp(4.2 - (midi - 48) * 0.045, 1.2, 4.5);
  const out = new Float32Array(Math.round(dur * sr));
  const tau = clamp(1.7 * Math.pow(261.6 / f0, 0.45), 0.35, 4);
  // hard hits drive the pickup: more FM, the bark
  const i0 = layer ? 2.4 : 0.9;
  const tauI = 0.22;
  const w = (2 * Math.PI * f0) / sr;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const idx = i0 * Math.exp(-t / tauI) + 0.25;
    const mod = Math.sin(w * i);
    out[i] = Math.exp(-t / tau) * Math.sin(w * i + idx * mod);
  }
  // the tine: a high, quickly dying partial
  addModes(out, sr, [{ f: f0 * 7.1, a: layer ? 0.18 : 0.07, t60: 0.12 }, { f: f0 * 2, a: 0.08, t60: tau * 1.5 }]);
  addClick(out, sr, 6, 3000, layer ? 0.05 : 0.025, midi * 13 + layer);
  return finish(out, sr);
}

/** Wurlitzer: a steel reed near a pickup, more odd harmonics, a growl when struck hard. */
function wurli(midi: number, layer: 0 | 1, sr: number): Float32Array {
  const f0 = midiHz(midi);
  const dur = clamp(3 - (midi - 48) * 0.035, 1, 3.4);
  const out = new Float32Array(Math.round(dur * sr));
  const tau = clamp(1.15 * Math.pow(261.6 / f0, 0.45), 0.3, 2.8);
  const i0 = layer ? 1.9 : 0.7;
  const w = (2 * Math.PI * f0) / sr;
  const growl = layer ? 2.2 : 1.3;
  const norm = Math.tanh(growl);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const idx = i0 * Math.exp(-t / 0.16) + 0.35;
    const x = Math.exp(-t / tau) * Math.sin(w * i + idx * Math.sin(w * i));
    // the amp breaks up a little: odd harmonics
    out[i] = Math.tanh(x * growl) / norm;
  }
  addClick(out, sr, 5, 2500, layer ? 0.04 : 0.02, midi * 19 + layer);
  return finish(out, sr);
}

// ------------------------------------------------------------------ bars and tines

type BarKind = 'bell' | 'celesta' | 'musicbox' | 'kalimba' | 'marimba' | 'vibraphone' | 'steelpan';

function bars(midi: number, layer: 0 | 1, sr: number, kind: BarKind): Float32Array {
  const f0 = midiHz(midi);
  const reg = Math.pow(523.25 / f0, 0.35);
  let modes: Mode[];
  let dur: number;
  let click: [number, number, number, number];
  const bright = layer ? 1 : 0.55;
  switch (kind) {
    case 'bell':
      // a glockenspiel-like bar with a bell's octave: shimmering, long
      dur = clamp(3.2 * reg, 1.2, 4);
      modes = [
        { f: f0 * 0.5, a: 0.06, t60: 3.8 * reg },
        { f: f0, a: 1, t60: 3.2 * reg },
        { f: f0 * 2.0, a: 0.16 * bright, t60: 1.8 * reg },
        { f: f0 * 2.756, a: 0.42 * bright, t60: 1.1 * reg },
        { f: f0 * 5.404, a: 0.2 * bright, t60: 0.45 * reg },
        { f: f0 * 8.933, a: 0.08 * bright, t60: 0.2 * reg },
      ];
      click = [4, 8000, 0.04 * bright, 2000];
      break;
    case 'musicbox':
      // a steel comb tine, plucked
      dur = clamp(2.2 * reg, 0.8, 2.6);
      modes = [
        { f: f0, a: 1, t60: 2 * reg },
        { f: f0 * 6.27, a: 0.22 * bright, t60: 0.3 * reg },
        { f: f0 * 17.55, a: 0.05 * bright, t60: 0.08 },
      ];
      click = [3, 9000, 0.05 * bright, 3000];
      break;
    case 'kalimba':
      // a tine on a wooden box
      dur = clamp(1.8 * reg, 0.7, 2.4);
      modes = [
        { f: f0, a: 1, t60: 1.5 * reg },
        { f: f0 * 5.8, a: 0.26 * bright, t60: 0.16 },
        { f: f0 * 14.9, a: 0.05 * bright, t60: 0.05 },
        { f: 210, a: 0.06, t60: 0.12 },
      ];
      click = [5, 4000, 0.06 * bright, 0];
      break;
    case 'celesta':
      // hammered steel plates over wooden resonators: a softer, shorter bell
      dur = clamp(2.2 * reg, 0.9, 2.8);
      modes = [
        { f: f0, a: 1, t60: 2 * reg },
        { f: f0 * 2.0, a: 0.12 * bright, t60: 0.8 * reg },
        { f: f0 * 3.9, a: 0.06 * bright, t60: 0.25 * reg },
      ];
      click = [5, 3500, 0.05 * bright, 0];
      break;
    case 'vibraphone':
      // aluminium bars tuned 1:4:10, long sustain (the motor is added below)
      dur = clamp(4 * reg, 1.6, 5);
      modes = [
        { f: f0, a: 1, t60: 4 * reg },
        { f: f0 * 3.93, a: 0.22 * bright, t60: 0.9 * reg },
        { f: f0 * 9.02, a: 0.05 * bright, t60: 0.2 * reg },
      ];
      click = [4, 3000, 0.04 * bright, 0];
      break;
    case 'steelpan':
      // a hammered note area of a steel drum: almost harmonic partials, a bright strike
      dur = clamp(2 * reg, 0.8, 2.6);
      modes = [
        { f: f0, a: 1, t60: 1.6 * reg },
        { f: f0 * 2.004, a: 0.6 * bright, t60: 1.1 * reg },
        { f: f0 * 2.997, a: 0.3 * bright, t60: 0.6 * reg },
        { f: f0 * 4.01, a: 0.14 * bright, t60: 0.35 * reg },
        { f: f0 * 5.02, a: 0.06 * bright, t60: 0.2 * reg },
      ];
      click = [6, 2200, 0.07 * bright, 0];
      break;
    default:
      // a rosewood bar tuned 1:4:10 over its resonator tube
      dur = clamp(1.4 * reg, 0.5, 2);
      modes = [
        { f: f0, a: 1, t60: 1.2 * reg },
        { f: f0 * 3.98, a: 0.3 * bright, t60: 0.18 * reg },
        { f: f0 * 9.86, a: 0.07 * bright, t60: 0.05 },
      ];
      click = [6, 2500, 0.08 * bright, 0];
  }
  const out = new Float32Array(Math.round(dur * sr));
  addModes(out, sr, modes);
  addClick(out, sr, click[0], click[1], click[2], midi * 17 + layer + kind.length, click[3]);
  if (kind === 'vibraphone') {
    // the motor turns the resonator lids: a slow, deep tremolo
    for (let i = 0; i < out.length; i++) out[i] *= 0.78 + 0.22 * Math.cos((2 * Math.PI * 5.2 * i) / sr);
  }
  return finish(out, sr);
}

// ------------------------------------------------------------------ plucked strings

type StringKind = 'guitar' | 'nylon' | 'eguitar' | 'harp' | 'koto' | 'harpsichord' | 'clav' | 'pizzicato';

interface StringSpec {
  /** seconds of note at middle C */
  dur: number;
  /** seconds to fall by 60 dB at middle C */
  t60: number;
  /** excitation brightness (Hz) for soft and hard plucks */
  soft: number;
  hard: number;
  /** pluck position along the string (removes those harmonics) */
  pick: number;
  /** resonances of the body or pickup after the string */
  body?: (sr: number) => Biquad[];
}

const STRINGS: Record<StringKind, StringSpec> = {
  guitar: { dur: 3, t60: 4.2, soft: 2200, hard: 5500, pick: 0.14, body: (sr) => [new Biquad('peaking', 105, 2.5, sr, 6), new Biquad('peaking', 220, 3, sr, 4), new Biquad('peaking', 480, 2, sr, 2.5), new Biquad('highshelf', 4500, 0.7, sr, -4)] },
  nylon: { dur: 3, t60: 3.4, soft: 1500, hard: 3200, pick: 0.2, body: (sr) => [new Biquad('peaking', 95, 2.5, sr, 7), new Biquad('peaking', 200, 2.5, sr, 4), new Biquad('peaking', 400, 2, sr, 2), new Biquad('highshelf', 3000, 0.7, sr, -7)] },
  eguitar: { dur: 3.6, t60: 6, soft: 2600, hard: 6000, pick: 0.12, body: (sr) => [new Biquad('peaking', 1800, 1.2, sr, 4), new Biquad('lowpass', 5200, 0.8, sr), new Biquad('highpass', 90, 0.7, sr)] },
  harp: { dur: 4.2, t60: 6, soft: 2200, hard: 5500, pick: 0.3 },
  koto: { dur: 2.6, t60: 3, soft: 3500, hard: 7500, pick: 0.08, body: (sr) => [new Biquad('peaking', 300, 2, sr, 4), new Biquad('peaking', 800, 2, sr, 3), new Biquad('highshelf', 5000, 0.7, sr, -2)] },
  harpsichord: { dur: 2.2, t60: 2.4, soft: 7000, hard: 10000, pick: 0.07, body: (sr) => [new Biquad('peaking', 250, 2, sr, 3), new Biquad('peaking', 2500, 1.5, sr, 3)] },
  clav: { dur: 1.2, t60: 0.9, soft: 4500, hard: 9000, pick: 0.1, body: (sr) => [new Biquad('peaking', 1200, 2, sr, 6), new Biquad('highpass', 120, 0.7, sr)] },
  pizzicato: { dur: 1, t60: 0.7, soft: 1800, hard: 3500, pick: 0.25, body: (sr) => [new Biquad('peaking', 280, 2, sr, 6), new Biquad('peaking', 480, 2, sr, 3), new Biquad('peaking', 2700, 1, sr, 5), new Biquad('highshelf', 5000, 0.7, sr, -6)] },
};

/** One plucked string: Karplus-Strong with an exact fractional tuning. */
function pluck(out: Float32Array, sr: number, f0: number, t60: number, cutoff: number, pickAt: number, seed: number, gain = 1): void {
  const period = sr / f0;
  // total loop delay = ring + 0.5 (averaging) + fractional allpass
  const L = Math.max(2, Math.floor(period - 0.5 - 0.001));
  const frac = period - 0.5 - L;
  const C = (1 - frac) / (1 + frac);
  const g = Math.pow(10, -3 / (t60 * f0));
  // the excitation: noise shaped by the pluck (soft = finger, hard = nail / pick)
  const rng = new Rng(seed);
  const ring = new Float32Array(L);
  const smooth = new OnePole(cutoff, sr);
  for (let i = 0; i < L; i++) ring[i] = smooth.process(rng.float(-1, 1));
  // pick position: plucking at a fraction of the string removes those harmonics
  const pick = Math.max(1, Math.round(L * pickAt));
  const ex = ring.slice();
  for (let i = 0; i < L; i++) ring[i] = ex[i] - 0.85 * ex[(i + pick) % L];
  let idx = 0;
  let prev = 0;
  let apx = 0;
  let apy = 0;
  for (let i = 0; i < out.length; i++) {
    const y = ring[idx];
    const avg = g * 0.5 * (y + prev);
    const ap = C * avg + apx - C * apy;
    apx = avg;
    apy = ap;
    ring[idx] = ap;
    prev = y;
    idx = idx + 1 >= L ? 0 : idx + 1;
    out[i] += y * gain;
  }
}

function plucked(midi: number, layer: 0 | 1, sr: number, kind: StringKind): Float32Array {
  const spec = STRINGS[kind];
  const f0 = midiHz(midi);
  const reg = Math.pow(261.6 / f0, 0.35);
  const out = new Float32Array(Math.round(clamp(spec.dur * reg, 0.5, 5.5) * sr));
  const t60 = clamp(spec.t60 * Math.pow(261.6 / f0, 0.3), 0.3, 9);
  pluck(out, sr, f0, t60, layer ? spec.hard : spec.soft, spec.pick, midi * 31 + layer + kind.length);
  // a harpsichord couples a second string an octave up (the 4' choir)
  if (kind === 'harpsichord') pluck(out, sr, f0 * 2, t60 * 0.7, spec.hard, 0.09, midi * 37 + layer, 0.35);
  if (spec.body) {
    const body = spec.body(sr);
    for (let i = 0; i < out.length; i++) {
      let x = out[i];
      for (const b of body) x = b.process(x);
      out[i] = x;
    }
  }
  return finish(out, sr);
}

/** Renders one note of a modelled instrument (mono, MODEL_SR unless given). */
export function renderModelNote(model: InstrumentModel, midi: number, layer: 0 | 1, sr = MODEL_SR): Float32Array {
  const m = clamp(Math.round(midi), 12, 115);
  switch (model) {
    case 'piano':
      return piano(m, layer, sr);
    case 'epiano':
      return epiano(m, layer, sr);
    case 'wurli':
      return wurli(m, layer, sr);
    case 'guitar':
    case 'nylon':
    case 'eguitar':
    case 'harp':
    case 'koto':
    case 'harpsichord':
    case 'clav':
    case 'pizzicato':
      return plucked(m, layer, sr, model);
    default:
      return bars(m, layer, sr, model);
  }
}
