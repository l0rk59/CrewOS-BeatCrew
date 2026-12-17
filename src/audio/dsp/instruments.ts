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
  'oud', 'qanun', 'sitar', 'tanpura', 'kora', 'ngoni', 'guzheng',
  'balafon', 'mbira', 'saron', 'gender', 'gong', 'handpan',
  'xylophone', 'glockenspiel', 'tubular',
];

/** Notes are rendered at this rate; the audio context resamples them. */
export const MODEL_SR = 44100;

/** Rendered roots, every three semitones: playback never shifts a note by more than 1.5 semitones. */
export function modelRoot(pitch: number): number {
  return Math.round(pitch / 3) * 3;
}

/**
 * Brillance continue selon la vélocité (anti-cartoon : avant, deux couches
 * seulement, le timbre sautait d'un coup à vel 0,62 comme un jouet).
 * Quantifiée en 4 pas pour le cache de rendus : 0 = doux/sombre,
 * 1 = fort/brillant, interpolée dans chaque modèle.
 */
export function modelLayer(vel: number): number {
  const b = Math.max(0, Math.min(1, (vel - 0.3) / 0.65));
  return Math.round(b * 3) / 3;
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

function finish(out: Float32Array, sr: number, midi = 60): Float32Array {
  // saturation parallèle douce passe-bas ~6 kHz : une copie saturée et
  // assombrie sous le signal propre — corps et harmoniques paires sans
  // l'agressivité métallique des partiels aigus nus (anti-cartoon)
  const lp = new OnePole(7800, sr);
  for (let i = 0; i < out.length; i++) {
    const x = out[i];
    // légère asymétrie (v4) : harmoniques paires de corps, zéro exact
    // à silence, crête renormalisée juste après donc bornée
    out[i] = x + 0.16 * (Math.tanh(1.8 * lp.process(x) + 0.06) - Math.tanh(0.06));
  }
  // a 1.5 ms fade in (no click), 40 ms fade out at the end of the render
  const fin = Math.round(0.0015 * sr);
  for (let i = 0; i < fin && i < out.length; i++) out[i] *= i / fin;
  const fout = Math.min(out.length, Math.round(0.04 * sr));
  for (let i = 0; i < fout; i++) out[out.length - 1 - i] *= i / fout;
  // compensation de registre : -2 dB/octave au-dessus de MIDI 72, au lieu
  // du pic constant 0,85 qui rendait les aigus aussi forts que le médium
  // (la mélodie aiguë écrasait tout, effet comptine)
  const peak = 0.85 * Math.pow(10, (-2 * Math.max(0, midi - 72)) / 12 / 20);
  let max = 0;
  for (let i = 0; i < out.length; i++) max = Math.max(max, Math.abs(out[i]));
  if (max > 0) for (let i = 0; i < out.length; i++) out[i] *= peak / max;
  return out;
}

/** Modes de corps 180-400 Hz + bruit de résonateur : la caisse derrière la lame. */
function addBody(out: Float32Array, sr: number, seed: number, amount = 1): void {
  addModes(out, sr, [
    { f: 205, a: 0.05 * amount, t60: 0.2 },
    { f: 315, a: 0.035 * amount, t60: 0.13 },
    { f: 395, a: 0.02 * amount, t60: 0.09 },
  ]);
  addClick(out, sr, 55, 850, 0.02 * amount, seed);
}

// ------------------------------------------------------------------ piano

function piano(midi: number, bright: number, sr: number): Float32Array {
  const f0 = midiHz(midi);
  const dur = clamp(5.2 - (midi - 36) * 0.055, 1.4, 5);
  const out = new Float32Array(Math.round(dur * sr));
  // stiffness stretches the partials, more in the treble
  const B = clamp(0.00006 * Math.pow(2, ((midi - 40) / 12) * 1.25), 0.00002, 0.004);
  const detune = midi < 40 ? [-0.7, 0.7] : [-1.1, 0.15, 1.2];
  const maxN = Math.max(1, Math.min(36, Math.floor((sr * 0.44) / f0), Math.floor(11000 / f0)));
  const rolloff = 1.55 - bright * 0.5;
  const strike = 1 / 7.6; // the hammer hits near 1/8 of the string: those partials are weak
  const base = clamp(5.5 * Math.pow(261.6 / f0, 0.55), 0.8, 12);
  const modes: Mode[] = [];
  for (const cents of detune) {
    const dt = Math.pow(2, cents / 1200);
    for (let n = 1; n <= maxN; n++) {
      const fn = n * f0 * Math.sqrt(1 + B * n * n) * dt;
      const a = (Math.abs(Math.sin(Math.PI * n * strike)) + 0.08) / Math.pow(n, rolloff) / detune.length;
      const t60 = base / (1 + 0.045 * Math.pow(n, 1.6) * (1 + bright * 0.25));
      modes.push({ f: fn, a, t60 });
    }
  }
  addModes(out, sr, modes);
  // the thump of the hammer and the soundboard
  addClick(out, sr, 10 + bright * 4, 1800 + bright * 2400, 0.05 + bright * 0.04, midi * 7 + Math.round(bright * 3));
  // table d'harmonie relevée dans le bas-médium (180/320 Hz) : le corps
  // du piano là où l'oreille l'attend, pas un grondement sous 100 Hz
  addModes(out, sr, [{ f: 180, a: 0.035, t60: 0.14 }, { f: 320, a: 0.02, t60: 0.1 }]);
  return finish(out, sr, midi);
}

// ------------------------------------------------------------------ electric piano

function epiano(midi: number, bright: number, sr: number): Float32Array {
  const f0 = midiHz(midi);
  const dur = clamp(4.2 - (midi - 48) * 0.045, 1.2, 4.5);
  const out = new Float32Array(Math.round(dur * sr));
  const tau = clamp(1.7 * Math.pow(261.6 / f0, 0.45), 0.35, 4);
  // hard hits drive the pickup: more FM, the bark
  const i0 = 0.9 + bright * 1.5;
  const tauI = 0.22;
  const w = (2 * Math.PI * f0) / sr;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const idx = i0 * Math.exp(-t / tauI) + 0.25;
    const mod = Math.sin(w * i);
    out[i] = Math.exp(-t / tau) * Math.sin(w * i + idx * mod);
  }
  // the tine: a high, quickly dying partial
  addModes(out, sr, [{ f: f0 * 7.1, a: 0.07 + bright * 0.11, t60: 0.12 }, { f: f0 * 2, a: 0.08, t60: tau * 1.5 }]);
  addClick(out, sr, 6, 3000, 0.025 + bright * 0.025, midi * 13 + Math.round(bright * 3));
  return finish(out, sr, midi);
}

/** Wurlitzer: a steel reed near a pickup, more odd harmonics, a growl when struck hard. */
function wurli(midi: number, bright: number, sr: number): Float32Array {
  const f0 = midiHz(midi);
  const dur = clamp(3 - (midi - 48) * 0.035, 1, 3.4);
  const out = new Float32Array(Math.round(dur * sr));
  const tau = clamp(1.15 * Math.pow(261.6 / f0, 0.45), 0.3, 2.8);
  const i0 = 0.7 + bright * 1.2;
  const w = (2 * Math.PI * f0) / sr;
  const growl = 1.3 + bright * 0.9;
  const norm = Math.tanh(growl);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const idx = i0 * Math.exp(-t / 0.16) + 0.35;
    const x = Math.exp(-t / tau) * Math.sin(w * i + idx * Math.sin(w * i));
    // the amp breaks up a little: odd harmonics
    out[i] = Math.tanh(x * growl) / norm;
  }
  addClick(out, sr, 5, 2500, 0.02 + bright * 0.02, midi * 19 + Math.round(bright * 3));
  return finish(out, sr, midi);
}

// ------------------------------------------------------------------ bars and tines

type BarKind = 'bell' | 'celesta' | 'musicbox' | 'kalimba' | 'marimba' | 'vibraphone' | 'steelpan';

function bars(midi: number, bright01: number, sr: number, kind: BarKind): Float32Array {
  const f0 = midiHz(midi);
  const reg = Math.pow(523.25 / f0, 0.35);
  let modes: Mode[];
  let dur: number;
  let click: [number, number, number, number];
  const bright = 0.45 + bright01 * 0.55;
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
      click = [4, 5200, 0.04 * bright, 1600];
      break;
    case 'musicbox':
      // a steel comb tine, plucked
      dur = clamp(2.2 * reg, 0.8, 2.6);
      modes = [
        { f: f0, a: 1, t60: 2 * reg },
        { f: f0 * 6.27, a: 0.22 * bright, t60: 0.3 * reg },
        { f: f0 * 17.55, a: 0.05 * bright, t60: 0.08 },
      ];
      click = [3, 5600, 0.05 * bright, 2200];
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
  // clic de maillet adouci (×0,55) + corps de résonateur : une lame
  // posée sur une caisse, pas un échantillon de sonnette de jeu vidéo
  addClick(out, sr, click[0], click[1], click[2] * 0.55, midi * 17 + Math.round(bright01 * 3) + kind.length, click[3]);
  addBody(out, sr, midi * 23 + kind.length, kind === 'marimba' || kind === 'kalimba' ? 1.2 : 0.8);
  if (kind === 'vibraphone') {
    // the motor turns the resonator lids: a slow, deep tremolo
    for (let i = 0; i < out.length; i++) out[i] *= 0.78 + 0.22 * Math.cos((2 * Math.PI * 5.2 * i) / sr);
  }
  return finish(out, sr, midi);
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

function plucked(midi: number, bright: number, sr: number, kind: StringKind): Float32Array {
  const spec = STRINGS[kind];
  const f0 = midiHz(midi);
  const reg = Math.pow(261.6 / f0, 0.35);
  const out = new Float32Array(Math.round(clamp(spec.dur * reg, 0.5, 5.5) * sr));
  const t60 = clamp(spec.t60 * Math.pow(261.6 / f0, 0.3), 0.3, 9);
  pluck(out, sr, f0, t60, spec.soft * Math.pow(spec.hard / spec.soft, bright), spec.pick, midi * 31 + Math.round(bright * 3) + kind.length);
  // a harpsichord couples a second string an octave up (the 4' choir)
  if (kind === 'harpsichord') pluck(out, sr, f0 * 2, t60 * 0.7, spec.hard, 0.09, midi * 37 + Math.round(bright * 3), 0.35);
  if (spec.body) {
    const body = spec.body(sr);
    for (let i = 0; i < out.length; i++) {
      let x = out[i];
      for (const b of body) x = b.process(x);
      out[i] = x;
    }
  }
  return finish(out, sr, midi);
}


// ------------------------------------------------------------------ monde (vague 4)
// Mécanismes distincts, pas des renommages : chœurs de cordes désaccordées
// (oud double, qanun triple), chevalet jawari qui bourdonne + cordes
// sympathiques (sitar, tanpura), mirliton/buzz (balafon, mbira, ngoni),
// bronze en paires ombak désaccordées de quelques cents (saron, gender,
// gong), modes de coque accordés 1:2:3 (handpan), lames bois/métal et
// tubes (xylophone, glockenspiel, tubular). Tout est synthèse locale,
// rendu par note comme les autres modèles : aucun fichier audio.

type WorldStringKind = 'oud' | 'qanun' | 'sitar' | 'tanpura' | 'kora' | 'ngoni' | 'guzheng';

interface WorldStringSpec {
  dur: number; t60: number; soft: number; hard: number; pick: number;
  /** cordes du chœur, désaccord en cents */
  courses: number[];
  /** jawari/buzz 0..1 : saturation asymétrique + bruit de chevalet */
  buzz: number;
  /** cordes sympathiques : ratios excités en retard, niveau relatif */
  sympathetic?: number[];
  body: Array<[number, number, number]>; // [freq, Q, gain dB] résonances caisse
}

const WORLD_STRINGS: Record<WorldStringKind, WorldStringSpec> = {
  // oud : chœurs doubles, risha (médiator long) brillant, caisse en poire grave
  oud: { dur: 2.6, t60: 2.8, soft: 2600, hard: 6500, pick: 0.16, courses: [-2.5, 2.5], buzz: 0.08, body: [[140, 2, 6], [320, 2.5, 4], [900, 2, 2]] },
  // qanun : chœurs triples métalliques, onglet dur, table mince brillante, court
  qanun: { dur: 2.0, t60: 1.9, soft: 4200, hard: 9500, pick: 0.07, courses: [-3, 0, 3], buzz: 0.05, body: [[420, 2, 4], [1400, 2, 4], [3200, 1.5, 3]] },
  // sitar : jawari (chevalet plat = buzz harmonique), chikari + sympathiques
  sitar: { dur: 3.4, t60: 3.6, soft: 3000, hard: 7000, pick: 0.1, courses: [0], buzz: 0.55, sympathetic: [2, 3, 4, 5, 6], body: [[260, 2, 5], [700, 2, 3], [1800, 1.5, 3]] },
  // tanpura : bourdon jawari long, harmoniques qui « chantent » en tournant
  tanpura: { dur: 5.0, t60: 6.5, soft: 1800, hard: 3600, pick: 0.22, courses: [-2, 2], buzz: 0.7, sympathetic: [2, 3, 4], body: [[180, 2, 6], [520, 2, 3]] },
  // kora : cordes nylon sur calebasse, attaque douce, résonance grave ronde
  kora: { dur: 3.0, t60: 3.4, soft: 2000, hard: 4800, pick: 0.24, courses: [0], buzz: 0.04, body: [[110, 2.5, 7], [240, 2, 4], [600, 2, 2]] },
  // ngoni : corde peau/calebasse + anneau buzz qui grésille à l'attaque
  ngoni: { dur: 1.6, t60: 1.5, soft: 2400, hard: 5600, pick: 0.14, courses: [0], buzz: 0.85, body: [[200, 2, 6], [800, 2, 3]] },
  // guzheng : onglet brillant, longue résonance, ponts mobiles (aigus libres)
  guzheng: { dur: 3.6, t60: 4.2, soft: 3800, hard: 9000, pick: 0.08, courses: [-2, 2], buzz: 0.03, body: [[300, 2, 4], [1000, 2, 3], [2600, 1.5, 2]] },
};

function worldString(midi: number, bright: number, sr: number, kind: WorldStringKind): Float32Array {
  const spec = WORLD_STRINGS[kind];
  const f0 = midiHz(midi);
  const reg = Math.pow(261.6 / f0, 0.3);
  const out = new Float32Array(Math.round(clamp(spec.dur * reg, 0.5, 6) * sr));
  const t60 = clamp(spec.t60 * reg, 0.3, 9);
  const cutoff = spec.soft * Math.pow(spec.hard / spec.soft, bright);
  spec.courses.forEach((cents, i) => {
    pluck(out, sr, f0 * Math.pow(2, cents / 1200), t60, cutoff, spec.pick,
      midi * 41 + Math.round(bright * 3) * 7 + i * 131 + kind.length,
      (i === 0 ? 1 : 0.72) / Math.sqrt(spec.courses.length));
  });
  // sympathiques : excitées par la note, elles montent en retard puis tiennent
  if (spec.sympathetic) {
    const modes: Mode[] = spec.sympathetic.map((r, i) => ({
      f: f0 * r, a: 0.16 / r, t60: t60 * (0.75 - i * 0.08),
    }));
    const tail = new Float32Array(out.length);
    addModes(tail, sr, modes);
    const rise = Math.round(0.09 * sr);
    for (let i = 0; i < out.length; i++) out[i] += tail[i] * Math.min(1, i / rise) * (0.7 + bright * 0.3);
  }
  // jawari : le chevalet mange le fondamental, la corde le garde quand même
  if (spec.buzz > 0.4) addModes(out, sr, [{ f: f0, a: 0.32, t60: t60 * 0.75 }]);
  // caisse : résonances fixes du corps
  const body = spec.body.map(([f, q, g]) => new Biquad('peaking', f, q, sr, g));
  for (let i = 0; i < out.length; i++) {
    let x = out[i];
    for (const b of body) x = b.process(x);
    out[i] = x;
  }
  if (spec.buzz > 0.02) {
    // jawari / mirliton : la corde frotte le chevalet plat — saturation
    // asymétrique qui crée les harmoniques + grésillement proportionnel
    // à l'amplitude (le buzz suit la note, il ne la précède pas).
    const rng = new Rng(midi * 53 + Math.round(bright * 3) + kind.length);
    const hp = new Biquad('highpass', 1800, 0.7, sr);
    const drive = 1 + spec.buzz * 3.2;
    const norm = Math.tanh(drive);
    for (let i = 0; i < out.length; i++) {
      const x = out[i];
      const shaped = Math.tanh(x * drive + spec.buzz * 0.18 * x * x) / norm;
      out[i] = shaped * 0.92 + hp.process(rng.float(-1, 1)) * Math.abs(x) * spec.buzz * 0.1;
    }
  }
  addClick(out, sr, 3 + bright * 2, cutoff, 0.04 + bright * 0.03, midi * 59 + Math.round(bright * 3));
  return finish(out, sr, midi);
}

type ModalKind = 'balafon' | 'mbira' | 'saron' | 'gender' | 'gong' | 'handpan'
  | 'xylophone' | 'glockenspiel' | 'tubular';

interface ModalSpec {
  dur: number;
  /** [ratio, amplitude, t60 relatif] des modes */
  modes: Array<[number, number, number]>;
  /** paire ombak : second jeu désaccordé de N cents (battement lent) */
  ombakCents: number;
  /** mirliton/buzz 0..1 */
  buzz: number;
  click: [number, number, number];
  /** montée lente du gong (les modes graves arrivent après l'impact) */
  swell?: number;
}

const MODALS: Record<ModalKind, ModalSpec> = {
  // balafon : lame de bois sur calebasse + mirliton qui bourdonne
  balafon: { dur: 1.5, modes: [[1, 1, 1], [3.92, 0.32, 0.22], [9.4, 0.08, 0.07], [0.5, 0.12, 0.5]], ombakCents: 0, buzz: 0.8, click: [6, 2200, 0.09] },
  // mbira : lamelle métal sur caisse, buzz des capsules
  mbira: { dur: 2.2, modes: [[1, 1, 1], [4.6, 0.24, 0.18], [11.2, 0.06, 0.05], [0.98, 0.2, 0.8]], ombakCents: 0, buzz: 0.65, click: [4, 5200, 0.06] },
  // saron : lame de bronze épaisse, paire ombak, amortissement main (court)
  saron: { dur: 2.4, modes: [[1, 1, 1], [2.76, 0.42, 0.5], [5.4, 0.18, 0.22], [8.9, 0.06, 0.1]], ombakCents: 7, buzz: 0, click: [4, 6400, 0.05] },
  // gender : lame bronze mince sur tubes résonateurs, long et doux, ombak
  gender: { dur: 4.2, modes: [[1, 1, 1], [2.74, 0.3, 0.55], [5.43, 0.1, 0.25]], ombakCents: 5, buzz: 0, click: [5, 3600, 0.035] },
  // gong : modes inharmoniques graves, montée après l'impact, ombak large
  gong: { dur: 6.0, modes: [[1, 1, 1], [1.48, 0.7, 0.9], [2.09, 0.55, 0.8], [2.94, 0.4, 0.65], [4.2, 0.26, 0.5], [5.9, 0.14, 0.35]], ombakCents: 9, buzz: 0.12, click: [8, 1600, 0.06], swell: 0.55 },
  // handpan : coque acier, modes accordés 1:2:3 (fondamentale/octave/quinte)
  handpan: { dur: 3.6, modes: [[1, 1, 1], [2, 0.55, 0.8], [3.01, 0.3, 0.55], [4.16, 0.1, 0.3]], ombakCents: 0, buzz: 0, click: [5, 2800, 0.045] },
  // xylophone : lame bois dure, modes 1:3:6, très court et claquant
  xylophone: { dur: 0.9, modes: [[1, 1, 1], [3.01, 0.4, 0.25], [6.2, 0.12, 0.08]], ombakCents: 0, buzz: 0, click: [3, 7000, 0.1] },
  // glockenspiel : lame acier aiguë, modes hauts inharmoniques, brillant long
  glockenspiel: { dur: 2.8, modes: [[1, 1, 1], [2.99, 0.35, 0.6], [5.8, 0.16, 0.3], [9.7, 0.05, 0.12]], ombakCents: 0, buzz: 0, click: [3, 10000, 0.06] },
  // tubular : tube suspendu, partiels de cloche étirés, hum grave
  tubular: { dur: 4.6, modes: [[0.5, 0.35, 1], [1, 1, 0.9], [2.02, 0.5, 0.6], [2.74, 0.34, 0.45], [3.76, 0.2, 0.3], [5.4, 0.08, 0.16]], ombakCents: 0, buzz: 0, click: [4, 4200, 0.05] },
};

function modal(midi: number, bright01: number, sr: number, kind: ModalKind): Float32Array {
  const spec = MODALS[kind];
  const f0 = midiHz(midi);
  const reg = Math.pow(523.25 / f0, 0.32);
  const dur = clamp(spec.dur * reg, 0.4, 7);
  const out = new Float32Array(Math.round(dur * sr));
  const bright = 0.45 + bright01 * 0.55;
  const sets = spec.ombakCents > 0 ? [0, spec.ombakCents] : [0];
  sets.forEach((cents, setIdx) => {
    const dt = Math.pow(2, cents / 1200);
    // le jeu ombak désaccordé bat contre le principal, plus faible que lui
    const setGain = setIdx === 0 ? 1 : 0.55;
    addModes(out, sr, spec.modes.map(([r, a, t], i) => ({
      f: f0 * r * dt,
      a: a * (i === 0 ? 1 : bright) * setGain / (sets.length > 1 ? 1.55 : 1),
      t60: Math.max(0.03, dur * 0.82 * t),
    })));
  });
  if (spec.swell) {
    // le gong « s'ouvre » : les modes graves montent après l'impact
    const rise = Math.round(spec.swell * sr);
    for (let i = 0; i < Math.min(rise, out.length); i++) {
      const x = i / rise;
      out[i] *= 0.35 + 0.65 * x * x;
    }
  }
  if (spec.buzz > 0.02) {
    const rng = new Rng(midi * 67 + Math.round(bright01 * 3) + kind.length);
    const bp = new Biquad('bandpass', 2600, 0.8, sr);
    for (let i = 0; i < out.length; i++) {
      out[i] += bp.process(rng.float(-1, 1)) * Math.abs(out[i]) * spec.buzz * 0.35;
    }
  }
  addClick(out, sr, spec.click[0], Math.min(spec.click[1], 6000), spec.click[2] * bright * 0.6, midi * 71 + Math.round(bright01 * 3) + kind.length);
  if (kind !== 'gong') addBody(out, sr, midi * 29 + kind.length, 0.7);
  return finish(out, sr, midi);
}

/** Renders one note of a modelled instrument (mono, MODEL_SR unless given). */
export function renderModelNote(model: InstrumentModel, midi: number, layer: number, sr = MODEL_SR): Float32Array {
  const m = clamp(Math.round(midi), 12, 115);
  const bright = clamp(layer, 0, 1);
  switch (model) {
    case 'piano':
      return piano(m, bright, sr);
    case 'epiano':
      return epiano(m, bright, sr);
    case 'wurli':
      return wurli(m, bright, sr);
    case 'guitar':
    case 'nylon':
    case 'eguitar':
    case 'harp':
    case 'koto':
    case 'harpsichord':
    case 'clav':
    case 'pizzicato':
      return plucked(m, bright, sr, model);
    case 'oud':
    case 'qanun':
    case 'sitar':
    case 'tanpura':
    case 'kora':
    case 'ngoni':
    case 'guzheng':
      return worldString(m, bright, sr, model);
    case 'balafon':
    case 'mbira':
    case 'saron':
    case 'gender':
    case 'gong':
    case 'handpan':
    case 'xylophone':
    case 'glockenspiel':
    case 'tubular':
      return modal(m, bright, sr, model);
    default:
      return bars(m, bright, sr, model);
  }
}
