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
//
// Vague « réalisme des instruments » (verdict Lorenzo 2026-12-17 : « trop
// faux instruments »). Diagnostic des tells synthétiques corrigés ici :
//   - tous les modes partaient en phase nulle (pile cohérente d'orgue) →
//     phases physiques/seedées par mode ;
//   - décroissance simple exponentielle → double décroissance (prompt +
//     aftersound : couplage table d'harmonie / deux polarisations) ;
//   - crête normalisée identique à toute vélocité et RMS parfois inversé
//     (doux plus fort que fort) → niveau de couche qui suit le jeu ;
//   - même buffer clone à chaque répétition → variation seedée par note
//     (round-robin de modèle : désaccord, point de frappe/pincement,
//     excitation, décroissance), déterministe à graine égale ;
//   - corps = sinus fixes identiques pour toutes les notes → résonateurs
//     modaux pilotés par le signal de la note (commuted body) ;
//   - vélocité = simple brillance globale → temps de contact de
//     l'excitateur (marteau feutre, maillet, médiator) qui filtre les
//     modes aigus quand on joue doux, bruits de jeu proportionnels.
// Sources consultées (aucun code/preset copié) : voir le rapport de vague ;
// notamment CCRMA/J.O. Smith (EKS, waveguide), inharmonicité B et double
// décroissance du piano, modes de barre libre 1 : 2,756 : 5,404 : 8,933,
// modes de cantilever 6,27/17,55 (tine), round-robin anti-mitraillette.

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

/** Articulations de base du rendu par note (optionnelles, rétrocompatibles). */
export type ModelArticulation = 'normal' | 'staccato' | 'mute' | 'accent' | 'legato';

export interface RenderModelOptions {
  /**
   * Graine de variation par note (round-robin de modèle) : deux notes
   * identiques avec des graines différentes ne sont pas des clones
   * (micro-désaccord, point de frappe/pincement, bruit d'excitation,
   * phases, décroissance ± quelques %), mais la même graine rend
   * exactement le même buffer (A/B et projets reproductibles).
   * Sans graine : variation par défaut dérivée du modèle/de la note.
   */
  seed?: number;
  /** Raccourci : index de répétition 0,1,2… converti en graine. */
  variant?: number;
  articulation?: ModelArticulation;
}

/** Graine stable pour la n-ième répétition d'une note (anti-mitraillette). */
export function modelVariantSeed(base: number, repeat: number): number {
  let h = (Math.floor(base) ^ Math.imul(Math.floor(repeat) + 1, 2654435761)) >>> 0;
  h ^= h >> 13; h = Math.imul(h, 1274126177); h ^= h >> 16;
  return h >>> 0;
}

/** Micro-variations d'exécution dérivées d'une graine (bornées, musicales). */
interface Variation {
  seed: number;
  detuneCents: number; // ±2,5 cents : jamais faux, jamais clone
  brightMul: number; // 0,92..1,08
  decayMul: number; // 0,94..1,06
  strikeJitter: number; // ±0,012 sur le point de frappe/pincement (fraction)
  noiseMul: number; // 0,75..1,25 bruits de jeu
  bodyMul: number; // 0,85..1,15 résonances de corps
  phaseSeed: number;
}

function variation(seed: number): Variation {
  const rng = new Rng(seed);
  return {
    seed,
    detuneCents: rng.float(-2.5, 2.5),
    brightMul: rng.float(0.92, 1.08),
    decayMul: rng.float(0.94, 1.06),
    strikeJitter: rng.float(-0.012, 0.012),
    noiseMul: rng.float(0.75, 1.25),
    bodyMul: rng.float(0.85, 1.15),
    phaseSeed: Math.floor(rng.float(0, 1e9)),
  };
}

interface Mode {
  /** frequency in Hz */
  f: number;
  /** amplitude */
  a: number;
  /** seconds to fall by 60 dB (composante rapide / prompt) */
  t60: number;
  /** double décroissance : t60 de la composante lente (aftersound) */
  t60Slow?: number;
  /** part 0..1 de l'amplitude portée par la composante lente */
  slowMix?: number;
  /** phase de départ (rad) ; défaut : étalée par hash de la fréquence */
  phase?: number;
}

/** Phase déterministe étalée : casse la pile cohérente « orgue » des modes. */
function modePhase(f: number, phaseSeed: number): number {
  let h = (Math.round(f * 16) ^ phaseSeed) >>> 0;
  h ^= h >> 13; h = Math.imul(h, 1274126177); h ^= h >> 16;
  return ((h >>> 0) / 4294967295 - 0.5) * 1.7; // ±0,85 rad
}

/** Adds decaying sine modes (recursive oscillators: no sin() per sample). */
function addModes(out: Float32Array, sr: number, modes: Mode[], phaseSeed = 0): void {
  for (const m of modes) {
    if (m.f <= 0 || m.f >= sr * 0.45 || m.a <= 0) continue;
    const w = (2 * Math.PI * m.f) / sr;
    const cw = Math.cos(w);
    const sw = Math.sin(w);
    const ph = m.phase ?? modePhase(m.f, phaseSeed);
    let c = Math.cos(ph);
    let s = Math.sin(ph);
    const slowMix = clamp(m.slowMix ?? 0, 0, 0.9);
    let ampFast = m.a * (1 - slowMix);
    let ampSlow = m.a * slowMix;
    const kFast = Math.exp(Math.log(0.001) / Math.max(1, m.t60 * sr));
    const tSlow = Math.max(m.t60, m.t60Slow ?? m.t60);
    const kSlow = Math.exp(Math.log(0.001) / Math.max(1, tSlow * sr));
    const n = Math.min(out.length, Math.ceil(tSlow * sr * 1.05));
    for (let i = 0; i < n; i++) {
      out[i] += (ampFast + ampSlow) * s;
      const nc = c * cw - s * sw;
      s = s * cw + c * sw;
      c = nc;
      ampFast *= kFast;
      ampSlow *= kSlow;
    }
  }
}

/**
 * Filtre de contact de l'excitateur : un marteau/maillet/médiator doux
 * reste en contact plus longtemps et n'excite presque pas les modes dont
 * la période est plus courte que le contact. fc monte avec la vélocité.
 */
function contactGain(f: number, fc: number): number {
  const x = f / Math.max(200, fc);
  return 1 / Math.sqrt(1 + x * x * x * x);
}

/**
 * Corps résonant piloté par la note (modal body commuté) : banque de
 * résonateurs deux-pôles nourris par le signal déjà rendu, ajoutée en
 * parallèle. Le corps sonne donc avec l'énergie et la décroissance de la
 * note, au lieu de sinus fixes identiques pour toutes les hauteurs.
 */
function addResonantBody(
  out: Float32Array, sr: number,
  modes: Array<{ f: number; q: number; gain: number }>,
): void {
  if (!modes.length) return;
  const src = out.slice();
  for (const m of modes) {
    if (m.f <= 20 || m.f >= sr * 0.45 || m.gain <= 0) continue;
    // rayon du pôle depuis le Q : décroissance du mode ≈ Q/(π f) secondes
    const r = Math.exp((-Math.PI * m.f) / (Math.max(1, m.q) * sr));
    const cos = Math.cos((2 * Math.PI * m.f) / sr);
    // gain crête ≈ m.gain à la résonance : |dénominateur| ≈ 2(1-r)·sin(ω)
    const g = m.gain * 2 * (1 - r) * Math.sin((2 * Math.PI * m.f) / sr);
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < out.length; i++) {
      const y = g * src[i] + 2 * r * cos * y1 - r * r * y2;
      y2 = y1;
      y1 = y;
      out[i] += y;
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

interface FinishOpts {
  /** couche de vélocité 0..1 : le niveau suit le jeu (plus de crête unique) */
  bright?: number;
  /** calibration de niveau par famille (dB), ex. keys trop grasses */
  levelDb?: number;
  articulation?: ModelArticulation;
  seed?: number;
}

function finish(out: Float32Array, sr: number, midi = 60, opts: FinishOpts = {}): Float32Array {
  const bright = clamp(opts.bright ?? 0.66, 0, 1);
  // articulations : étouffement (mute/staccato) = décroissance imposée
  // par la main/l'étouffoir + petit bruit d'étouffement à l'attaque
  if (opts.articulation === 'mute' || opts.articulation === 'staccato') {
    const tau = opts.articulation === 'mute' ? 0.07 : 0.15;
    for (let i = 0; i < out.length; i++) out[i] *= Math.exp(-i / (tau * sr));
    addClick(out, sr, 14, 900, 0.05, (opts.seed ?? midi) * 97 + 5);
  }
  // saturation parallèle douce passe-bas ~6 kHz : une copie saturée et
  // assombrie sous le signal propre — corps et harmoniques paires sans
  // l'agressivité métallique des partiels aigus nus (anti-cartoon)
  // bloque-DC (~14 Hz) : bark asymétrique, buzz jawari et excitations
  // ne doivent pas laisser d'offset qui mange la crête
  let dcX = 0;
  let dcY = 0;
  for (let i = 0; i < out.length; i++) {
    const x = out[i];
    dcY = x - dcX + 0.998 * dcY;
    dcX = x;
    out[i] = dcY;
  }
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
  const fout = Math.min(out.length, Math.round(0.09 * sr));
  for (let i = 0; i < fout; i++) out[out.length - 1 - i] *= i / fout;
  // compensation de registre : -2 dB/octave au-dessus de MIDI 72, au lieu
  // du pic constant 0,85 qui rendait les aigus aussi forts que le médium
  // (la mélodie aiguë écrasait tout, effet comptine).
  // Niveau de couche : avant, crête 0,85 à toute vélocité et RMS parfois
  // inversé (doux plus « gros » que fort, mesuré piano/bell/marimba).
  // La couche porte maintenant une part de dynamique (le gain de lecture
  // fait le reste) : doux ≈ -3,5 dB sous fort, accent +1 dB.
  const layerGain = (0.56 + 0.44 * bright) * (opts.articulation === 'accent' ? 1.12 : 1);
  const peak = Math.min(0.92, 0.85 * layerGain
    * Math.pow(10, ((opts.levelDb ?? 0) - (2 * Math.max(0, midi - 72)) / 12) / 20));
  let max = 0;
  for (let i = 0; i < out.length; i++) max = Math.max(max, Math.abs(out[i]));
  if (max > 0) for (let i = 0; i < out.length; i++) out[i] *= peak / max;
  return out;
}

/**
 * Caisse derrière la lame : résonateurs de corps pilotés par la note
 * (avant : sinus 205/315/395 Hz identiques, en phase, pour toutes les
 * notes et toutes les familles — un « boum » de synthèse reconnaissable)
 * + bruit de résonateur très court.
 */
function addBody(out: Float32Array, sr: number, seed: number, amount = 1, tubeHz = 0): void {
  const modes = [
    { f: 205, q: 9, gain: 0.5 * amount },
    { f: 315, q: 11, gain: 0.34 * amount },
    { f: 470, q: 13, gain: 0.2 * amount },
  ];
  // tube résonateur accordé sur la note (marimba/vibraphone/celesta) :
  // il renforce le fondamental et allonge sa queue, comme le vrai tube.
  if (tubeHz > 40) modes.push({ f: tubeHz, q: 16, gain: 0.38 * amount });
  addResonantBody(out, sr, modes);
  addClick(out, sr, 40, 850, 0.012 * amount, seed);
}

// ------------------------------------------------------------------ piano

/**
 * Coefficient d'inharmonicité B du piano (f_n = n·f0·√(1+B·n²)) :
 * cordes filées graves et aigus courts plus raides, médium plus souple.
 * Ordres de grandeur publiés : ~5·10⁻⁵ à 10⁻³ selon registre/instrument.
 */
export function pianoInharmonicityB(midi: number): number {
  const m = clamp(midi, 12, 115);
  return clamp(0.00007 * Math.pow(2, ((m - 42) / 12) * 1.15), 0.00003, 0.004);
}

function piano(midi: number, bright: number, sr: number, v: Variation, art: ModelArticulation): Float32Array {
  const f0 = midiHz(midi) * Math.pow(2, v.detuneCents / 1200);
  const dur = clamp(5.2 - (midi - 36) * 0.055, 1.4, 5);
  const out = new Float32Array(Math.round(dur * sr));
  const B = pianoInharmonicityB(midi);
  const detune = midi < 40 ? [-0.7, 0.7] : [-1.1, 0.15, 1.2];
  const maxN = Math.max(1, Math.min(40, Math.floor((sr * 0.44) / f0), Math.floor(13000 / f0)));
  // feutre non linéaire : doux = contact long, spectre rond ; fort =
  // feutre qui se raidit, contact court, partiels aigus en force.
  const rolloff = 1.8 - bright * 0.85;
  const contactFc = 1600 + 9500 * bright * bright;
  const strike = 1 / 7.6 + v.strikeJitter; // marteau vers 1/8 de la corde
  const base = clamp(5.5 * Math.pow(261.6 / f0, 0.55), 0.8, 12) * v.decayMul * (0.92 + bright * 0.16);
  const modes: Mode[] = [];
  for (const cents of detune) {
    const dt = Math.pow(2, (cents + v.detuneCents * 0.4) / 1200);
    for (let n = 1; n <= maxN; n++) {
      const fn = n * f0 * Math.sqrt(1 + B * n * n) * dt;
      const a = ((Math.abs(Math.sin(Math.PI * n * strike)) + 0.08) / Math.pow(n, rolloff))
        * contactGain(fn, contactFc) / detune.length;
      const t60 = base / (1 + 0.045 * Math.pow(n, 1.6) * (1 + bright * 0.25));
      // double décroissance (compound decay) : chute rapide couplée à la
      // table, puis queue lente des cordes désaccordées — le « chant »
      // du piano, absent d'une exponentielle unique. Surtout les graves
      // partiels ; les aigus meurent d'un bloc.
      modes.push({
        f: fn, a, t60: t60 * 0.5,
        t60Slow: t60 * 2.1, slowMix: clamp(0.42 / (1 + n * 0.22), 0.03, 0.42),
      });
    }
  }
  // modes longitudinaux (compression le long de la corde) : partiels
  // inharmoniques aigus, brefs, surtout quand on frappe fort
  modes.push(
    { f: f0 * 6.31, a: 0.012 + bright * 0.03, t60: 0.22 },
    { f: f0 * 12.9, a: 0.006 + bright * 0.018, t60: 0.1 },
    // duplex / segment sympathique : halo aigu très faible et long
    { f: f0 * 4.02, a: 0.01, t60: base * 0.7 },
    { f: f0 * 8.05, a: 0.005, t60: base * 0.45 },
  );
  addModes(out, sr, modes, v.phaseSeed);
  // bruits de jeu : feutre (grave, suit la force), excitation de corde
  // (bande aiguë, quasi absente en doux), mécanique de touche discrète
  const nm = v.noiseMul * (art === 'legato' ? 0.45 : 1);
  addClick(out, sr, 16 + bright * 8, 420 + bright * 500, (0.03 + bright * 0.055) * nm, v.seed * 7 + 11);
  addClick(out, sr, 5 + bright * 4, 2600 + bright * 3800, (0.004 + bright * bright * 0.05) * nm, v.seed * 13 + 7, 1400);
  addClick(out, sr, 26, 300, 0.012 * nm, v.seed * 17 + 3);
  // table d'harmonie : résonateurs pilotés par la note (bas-médium),
  // plus des sinus fixes en phase identiques pour toutes les notes
  addResonantBody(out, sr, [
    { f: 98, q: 7, gain: 0.32 * v.bodyMul },
    { f: 185, q: 9, gain: 0.42 * v.bodyMul },
    { f: 325, q: 11, gain: 0.3 * v.bodyMul },
    { f: 540, q: 13, gain: 0.16 * v.bodyMul },
  ]);
  return finish(out, sr, midi, { bright, articulation: art, seed: v.seed });
}

// ------------------------------------------------------------------ electric piano

function epiano(midi: number, bright: number, sr: number, v: Variation, art: ModelArticulation): Float32Array {
  // Tine + tonebar (diapason asymétrique), pas un FM sinus : modes de
  // cantilever inharmoniques 6,27 / 17,55 qui meurent vite (l'attaque
  // « cloche »), fondamental couplé au tonebar (paire battante, double
  // décroissance), puis micro magnétique non linéaire : le bark naît de
  // l'amplitude du tine dans le champ, donc il s'éteint avec la note.
  const f0 = midiHz(midi) * Math.pow(2, v.detuneCents / 1200);
  const dur = clamp(4.2 - (midi - 48) * 0.045, 1.2, 4.5);
  const out = new Float32Array(Math.round(dur * sr));
  const t60 = clamp(3.4 * Math.pow(261.6 / f0, 0.45), 0.7, 6) * v.decayMul;
  const contactFc = 1400 + 8000 * bright * bright;
  const modes: Mode[] = [
    { f: f0, a: 1 + bright * 0.55, t60: t60 * 0.42, t60Slow: t60 * (1.2 + bright * 0.45), slowMix: 0.3 + bright * 0.22 },
    // tonebar : légèrement désaccordé, l'énergie va et vient (battement lent)
    { f: f0 * Math.pow(2, (4 + v.detuneCents) / 1200), a: 0.42, t60: t60 * 0.8, t60Slow: t60 * 1.5, slowMix: 0.3 },
    { f: f0 * 2.001, a: (0.1 + bright * 0.16) * contactGain(f0 * 2, contactFc), t60: t60 * 0.5 },
    { f: f0 * 3.02, a: (0.03 + bright * 0.1) * contactGain(f0 * 3, contactFc), t60: 0.5 },
    { f: f0 * 6.27, a: (0.04 + bright * 0.2) * contactGain(f0 * 6.27, contactFc), t60: 0.16 },
    { f: f0 * 17.55, a: (0.01 + bright * 0.1) * contactGain(f0 * 17.55, contactFc), t60: 0.05 },
  ];
  addModes(out, sr, modes, v.phaseSeed);
  // micro : asymétrie (harmoniques paires) ∝ amplitude instantanée —
  // fort = bark à l'attaque qui fond dans un sustain presque pur
  let env = 0;
  const envK = Math.exp(-1 / (0.09 * sr));
  const bark = 0.04 + bright * bright * 0.3;
  for (let i = 0; i < out.length; i++) {
    const x = out[i];
    env = Math.max(Math.abs(x), env * envK);
    out[i] = x + bark * env * x * x + 0.12 * bark * env * env * x * x * x;
  }
  const nm = v.noiseMul * (art === 'legato' ? 0.45 : 1);
  addClick(out, sr, 7, 2400 + bright * 2600, (0.012 + bright * 0.04) * nm, v.seed * 19 + 5, 700);
  addClick(out, sr, 18, 380, 0.02 * nm, v.seed * 23 + 9); // marteau néoprène / mécanique
  return finish(out, sr, midi, { bright, articulation: art, seed: v.seed, levelDb: -3.5 + bright * 3 });
}

/** Wurlitzer: a steel reed near a pickup, more odd harmonics, a growl when struck hard. */
function wurli(midi: number, bright: number, sr: number, v: Variation, art: ModelArticulation): Float32Array {
  // Anche d'acier frappée + micro électrostatique : harmoniques plutôt
  // impaires, mode d'anche inharmonique bref, growl d'ampli ∝ amplitude
  // (il s'éteint avec la note, pas un drive constant de preset).
  const f0 = midiHz(midi) * Math.pow(2, v.detuneCents / 1200);
  const dur = clamp(3 - (midi - 48) * 0.035, 1, 3.4);
  const out = new Float32Array(Math.round(dur * sr));
  const t60 = clamp(2.4 * Math.pow(261.6 / f0, 0.45), 0.6, 4.5) * v.decayMul;
  const contactFc = 1200 + 6500 * bright * bright;
  const modes: Mode[] = [];
  for (let n = 1; n <= 9; n++) {
    const odd = n % 2 === 1;
    modes.push({
      f: f0 * n * Math.sqrt(1 + 0.0004 * n * n),
      a: (odd ? 1 : 0.38) / Math.pow(n, 1.35 - bright * 0.6) * contactGain(f0 * n, contactFc),
      t60: (t60 / (1 + 0.35 * (n - 1))) * (n === 1 ? 0.55 : 1),
      t60Slow: n === 1 ? t60 * 1.3 : undefined,
      slowMix: n === 1 ? 0.34 : 0,
    });
  }
  modes.push({ f: f0 * 5.9, a: (0.03 + bright * 0.14) * contactGain(f0 * 5.9, contactFc), t60: 0.12 });
  addModes(out, sr, modes, v.phaseSeed);
  let env = 0;
  const envK = Math.exp(-1 / (0.07 * sr));
  for (let i = 0; i < out.length; i++) {
    const x = out[i];
    env = Math.max(Math.abs(x), env * envK);
    const drive = 1 + (0.25 + bright * 1.5) * Math.min(1, env * 1.6);
    out[i] = Math.tanh(x * drive) / Math.tanh(1 + (0.25 + bright * 1.5) * 0.8);
  }
  const nm = v.noiseMul * (art === 'legato' ? 0.45 : 1);
  addClick(out, sr, 6, 2200 + bright * 2400, (0.01 + bright * 0.035) * nm, v.seed * 29 + 4, 600);
  addClick(out, sr, 20, 340, 0.018 * nm, v.seed * 31 + 8);
  return finish(out, sr, midi, { bright, articulation: art, seed: v.seed, levelDb: -6 });
}

// ------------------------------------------------------------------ bars and tines

type BarKind = 'bell' | 'celesta' | 'musicbox' | 'kalimba' | 'marimba' | 'vibraphone' | 'steelpan';

function bars(midi: number, bright01: number, sr: number, kind: BarKind, v: Variation, art: ModelArticulation): Float32Array {
  const f0 = midiHz(midi) * Math.pow(2, v.detuneCents / 1200);
  const reg = Math.pow(523.25 / f0, 0.35);
  let modes: Mode[];
  let dur: number;
  let click: [number, number, number, number];
  // avant : 0,45..1,0 — mesuré marimba centroïde identique doux/fort.
  // Le maillet doux ne réveille presque que le fondamental.
  const bright = 0.28 + bright01 * 1.0;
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
        { f: f0 * 13.34, a: 0.035 * bright, t60: 0.09 * reg },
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
        { f: f0 * 34.4, a: 0.015 * bright, t60: 0.03 },
      ];
      click = [3, 5600, 0.05 * bright, 2200];
      break;
    case 'kalimba':
      // a tine on a wooden box
      dur = clamp(1.8 * reg, 0.7, 2.4);
      modes = [
        { f: f0, a: 1, t60: 1.5 * reg },
        { f: f0 * 5.8, a: 0.4 * bright, t60: 0.16 },
        { f: f0 * 14.9, a: 0.05 * bright, t60: 0.05 },
      ];
      click = [5, 4000, 0.06 * bright, 0];
      break;
    case 'celesta':
      // hammered steel plates over wooden resonators: a softer, shorter bell
      dur = clamp(2.2 * reg, 0.9, 2.8);
      modes = [
        { f: f0, a: 1, t60: 2 * reg },
        { f: f0 * 2.0, a: 0.18 * bright, t60: 0.8 * reg },
        { f: f0 * 3.9, a: 0.06 * bright, t60: 0.25 * reg },
        { f: f0 * 6.8, a: 0.02 * bright, t60: 0.09 * reg },
      ];
      click = [5, 3500, 0.05 * bright, 0];
      break;
    case 'vibraphone':
      // aluminium bars tuned 1:4:10, long sustain (the motor is added below)
      dur = clamp(4 * reg, 1.6, 5);
      modes = [
        { f: f0, a: 1, t60: 4 * reg },
        { f: f0 * 3.93, a: 0.34 * bright, t60: 0.9 * reg },
        { f: f0 * 9.02, a: 0.05 * bright, t60: 0.2 * reg },
        { f: f0 * 16.1, a: 0.015 * bright, t60: 0.06 * reg },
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
        { f: f0 * 3.98, a: 0.48 * bright, t60: 0.18 * reg },
        { f: f0 * 9.86, a: 0.12 * bright, t60: 0.05 },
        { f: f0 * 16.4, a: 0.02 * bright, t60: 0.025 },
      ];
      click = [6, 2500, 0.08 * bright, 0];
  }
  const out = new Float32Array(Math.round(dur * sr));
  // contact du maillet : dureté par famille, fc monte avec la vélocité
  const hardness = kind === 'bell' || kind === 'musicbox' ? 2600
    : kind === 'steelpan' || kind === 'kalimba' ? 1500 : 680;
  const contactFc = hardness + 7500 * bright01 * bright01;
  const shaped: Mode[] = [];
  for (const m of modes) {
    const ratio = m.f / f0;
    const a = m.a * (ratio > 1.4 ? contactGain(m.f, contactFc) : 1);
    const t60 = m.t60 * v.decayMul * (0.94 + bright01 * 0.12);
    if (ratio < 1.4 && ratio > 0.7) {
      // fondamental : double décroissance (lame + tube/caisse couplés)
      shaped.push({ f: m.f, a, t60: t60 * 0.55, t60Slow: t60 * 1.5, slowMix: 0.32 });
    } else {
      shaped.push({ f: m.f, a, t60 });
      // paire dédoublée (mode dégénéré fendu par les imperfections de la
      // lame) : battement lent, le « shimmer » des vraies lames/cloches
      if (ratio > 1.8 && a > 0.02) {
        const cents = 2.5 + (v.phaseSeed % 40) / 10;
        shaped.push({ f: m.f * Math.pow(2, cents / 1200), a: a * 0.38, t60: t60 * 0.9 });
      }
    }
  }
  addModes(out, sr, shaped, v.phaseSeed);
  // bruit de maillet : feutre/bois selon famille, ∝ vélocité, seedé
  const nm = v.noiseMul * (art === 'legato' ? 0.45 : 1);
  addClick(out, sr, click[0] + bright01 * 2, click[1] * (0.55 + bright01 * 0.7),
    click[2] * (0.35 + bright01 * 0.9) * nm, v.seed * 37 + kind.length, click[3]);
  const tube = kind === 'marimba' || kind === 'vibraphone' || kind === 'celesta' ? f0 : 0;
  addBody(out, sr, v.seed * 41 + kind.length,
    (kind === 'marimba' || kind === 'kalimba' ? 1.2 : 0.8) * v.bodyMul, tube);
  if (kind === 'vibraphone') {
    // the motor turns the resonator lids: a slow, deep tremolo
    for (let i = 0; i < out.length; i++) out[i] *= 0.78 + 0.22 * Math.cos((2 * Math.PI * 5.2 * i) / sr);
  }
  const levelDb = kind === 'bell' ? 2.5 : kind === 'musicbox' ? 1.5
    : kind === 'marimba' ? -3 : kind === 'vibraphone' ? -3
    : kind === 'kalimba' || kind === 'steelpan' ? -2 : 0;
  return finish(out, sr, midi, { bright: bright01, articulation: art, seed: v.seed, levelDb });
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
  /** raideur de corde 0..1 : dispersion allpass (partiels étirés) */
  stiffness: number;
  /** perte de boucle : 0,5 = moyenne KS classique (sombre vite), bas = acier qui garde ses aigus */
  blend: number;
  /** modes de corps pilotés par la note [Hz, Q, gain] */
  bodyModes?: Array<[number, number, number]>;
  /** resonances of the body or pickup after the string */
  body?: (sr: number) => Biquad[];
}

const STRINGS: Record<StringKind, StringSpec> = {
  guitar: { dur: 3, t60: 4.2, soft: 1700, hard: 6500, pick: 0.14, stiffness: 0.45, blend: 0.42, bodyModes: [[98, 8, 0.5], [196, 10, 0.42], [392, 12, 0.24], [620, 14, 0.12]], body: (sr) => [new Biquad('peaking', 105, 2.5, sr, 5), new Biquad('peaking', 220, 3, sr, 3), new Biquad('highshelf', 4500, 0.7, sr, -3)] },
  nylon: { dur: 3, t60: 3.4, soft: 1100, hard: 3600, pick: 0.2, stiffness: 0.15, blend: 0.5, bodyModes: [[95, 8, 0.55], [200, 10, 0.4], [410, 12, 0.2]], body: (sr) => [new Biquad('peaking', 95, 2.5, sr, 6), new Biquad('highshelf', 3000, 0.7, sr, -6)] },
  eguitar: { dur: 3.6, t60: 6, soft: 2000, hard: 7000, pick: 0.12, stiffness: 0.5, blend: 0.36, body: (sr) => [new Biquad('peaking', 1800, 1.2, sr, 4), new Biquad('lowpass', 5600, 0.8, sr), new Biquad('highpass', 90, 0.7, sr)] },
  harp: { dur: 4.2, t60: 6, soft: 1700, hard: 6200, pick: 0.3, stiffness: 0.35, blend: 0.4, bodyModes: [[110, 7, 0.3], [240, 9, 0.22], [520, 12, 0.1]] },
  koto: { dur: 2.6, t60: 3, soft: 2800, hard: 8500, pick: 0.08, stiffness: 0.55, blend: 0.38, bodyModes: [[300, 9, 0.3], [800, 12, 0.16]], body: (sr) => [new Biquad('peaking', 300, 2, sr, 3), new Biquad('highshelf', 5000, 0.7, sr, -2)] },
  harpsichord: { dur: 2.2, t60: 2.4, soft: 5500, hard: 11000, pick: 0.07, stiffness: 0.7, blend: 0.3, bodyModes: [[250, 9, 0.26], [900, 12, 0.12]], body: (sr) => [new Biquad('peaking', 2500, 1.5, sr, 3)] },
  clav: { dur: 1.2, t60: 0.9, soft: 3800, hard: 10000, pick: 0.1, stiffness: 0.65, blend: 0.32, body: (sr) => [new Biquad('peaking', 1200, 2, sr, 6), new Biquad('highpass', 120, 0.7, sr)] },
  pizzicato: { dur: 1, t60: 0.7, soft: 1400, hard: 4200, pick: 0.25, stiffness: 0.2, blend: 0.48, bodyModes: [[280, 9, 0.45], [480, 11, 0.28], [1200, 14, 0.1]], body: (sr) => [new Biquad('peaking', 2700, 1, sr, 4), new Biquad('highshelf', 5000, 0.7, sr, -5)] },
};

interface PluckOpts {
  stiffness?: number; // 0..1 dispersion
  blend?: number; // perte de boucle (0,5 = KS classique)
  bright?: number; // 0..1 vélocité : excitation + perte
}

/**
 * Corde pincée Karplus-Strong étendu (EKS) : excitation en déplacement
 * triangulaire au point de pincement (harmoniques en sin(nπp)/n²) mêlée
 * au bruit d'onglet/médiator selon la vélocité, filtre de perte de boucle
 * réglable par matériau, allpass de dispersion (raideur : partiels aigus
 * étirés, retard de groupe compensé dans l'accordage), accordage
 * fractionnaire exact.
 */
function pluck(out: Float32Array, sr: number, f0: number, t60: number, cutoff: number, pickAt: number, seed: number, gain = 1, opts: PluckOpts = {}): void {
  const period = sr / f0;
  const bright = clamp(opts.bright ?? 0.66, 0, 1);
  const blend = clamp((opts.blend ?? 0.5) - bright * 0.1, 0.18, 0.5);
  // dispersion : allpass a<0, les aigus voyagent plus vite (raideur)
  const stiff = clamp(opts.stiffness ?? 0.3, 0, 1);
  const aDisp = -0.32 * stiff;
  const dispDelay = stiff > 0.01 ? (1 - aDisp) / (1 + aDisp) : 0; // retard DC de l'allpass
  // délai total = anneau + blend (perte) + dispersion + fractionnaire
  const budget = period - blend - dispDelay;
  const L = Math.max(2, Math.floor(budget - 0.001));
  const frac = clamp(budget - L, 0.001, 0.999);
  const C = (1 - frac) / (1 + frac);
  const g = Math.pow(10, -3 / (t60 * f0));
  const rng = new Rng(seed);
  const ring = new Float32Array(L);
  const smooth = new OnePole(cutoff, sr);
  const pick = clamp(pickAt, 0.03, 0.5);
  // déplacement triangulaire initial (doigt qui tire puis lâche) :
  // doux = surtout le triangle (rond), fort = bruit d'onglet en plus
  const noiseMix = 0.5 + bright * 0.85;
  for (let i = 0; i < L; i++) {
    const x = i / L;
    const tri = x < pick ? x / pick : (1 - x) / (1 - pick);
    ring[i] = (tri - 0.5) * 0.6 + smooth.process(rng.float(-1, 1)) * noiseMix;
  }
  // position de pincement sur la composante bruit : peigne d'excitation
  const pickN = Math.max(1, Math.round(L * pick));
  const ex = ring.slice();
  for (let i = 0; i < L; i++) ring[i] = ex[i] - 0.55 * ex[(i + pickN) % L];
  // moyenne nulle : sinon le mode DC de la boucle sonne en grondement
  let mean = 0;
  for (let i = 0; i < L; i++) mean += ring[i];
  mean /= L;
  for (let i = 0; i < L; i++) ring[i] -= mean;
  let idx = 0;
  let prev = 0;
  let apx = 0;
  let apy = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < out.length; i++) {
    const y = ring[idx];
    let v = g * ((1 - blend) * y + blend * prev);
    if (stiff > 0.01) {
      const d = aDisp * v + dx - aDisp * dy;
      dx = v;
      dy = d;
      v = d;
    }
    const ap = C * v + apx - C * apy;
    apx = v;
    apy = ap;
    ring[idx] = ap;
    prev = y;
    idx = idx + 1 >= L ? 0 : idx + 1;
    out[i] += y * gain;
  }
}

function plucked(midi: number, bright: number, sr: number, kind: StringKind, v: Variation, art: ModelArticulation): Float32Array {
  const spec = STRINGS[kind];
  const f0 = midiHz(midi) * Math.pow(2, v.detuneCents / 1200);
  const reg = Math.pow(261.6 / f0, 0.35);
  const out = new Float32Array(Math.round(clamp(spec.dur * reg, 0.5, 5.5) * sr));
  const t60 = clamp(spec.t60 * Math.pow(261.6 / f0, 0.3), 0.3, 9) * v.decayMul * (0.92 + bright * 0.18);
  const cutoff = spec.soft * Math.pow(spec.hard / spec.soft, bright);
  // fort = on pince plus près du chevalet (plus brillant), doux = plus rond
  const pickAt = clamp(spec.pick * (1.12 - bright * 0.3) + v.strikeJitter, 0.04, 0.45);
  const opts: PluckOpts = { stiffness: spec.stiffness, blend: spec.blend, bright };
  pluck(out, sr, f0, t60, cutoff, pickAt, v.seed * 31 + kind.length, 1, opts);
  // deuxième polarisation : la corde vibre aussi dans l'autre plan,
  // légèrement désaccordé et couplé au corps (décroît plus vite) —
  // battement et double décroissance des vraies cordes pincées
  const polCents = 1.6 + (v.phaseSeed % 30) / 10;
  pluck(out, sr, f0 * Math.pow(2, polCents / 1200), t60 * 0.55, cutoff * 0.8,
    pickAt, v.seed * 43 + kind.length, 0.34, opts);
  // a harpsichord couples a second string an octave up (the 4' choir)
  if (kind === 'harpsichord') {
    pluck(out, sr, f0 * 2, t60 * 0.7, spec.hard, 0.09, v.seed * 37 + 3, 0.35, opts);
  }
  if (kind === 'eguitar') {
    // micro magnétique : peigne de position (le point écouté de la corde)
    // + légère saturation d'entrée d'ampli ∝ vélocité
    const delay = Math.max(1, Math.round((sr / f0) * 0.22));
    const src = out.slice();
    const drive = 1 + bright * 0.9;
    for (let i = 0; i < out.length; i++) {
      const comb = src[i] - 0.55 * (i >= delay ? src[i - delay] : 0);
      out[i] = Math.tanh(comb * drive) / Math.tanh(drive);
    }
  }
  if (spec.bodyModes) {
    addResonantBody(out, sr, spec.bodyModes.map(([f, q, gain]) => ({ f, q, gain: gain * v.bodyMul })));
  }
  if (spec.body) {
    const body = spec.body(sr);
    for (let i = 0; i < out.length; i++) {
      let x = out[i];
      for (const b of body) x = b.process(x);
      out[i] = x;
    }
  }
  // bruits de jeu : médiator/onglet qui racle (aigu, ∝ vélocité²),
  // doigt sur la corde (grave, surtout doux), frette discrète en fort
  const nm = v.noiseMul * (art === 'legato' ? 0.4 : 1);
  addClick(out, sr, 4 + bright * 7, 3200 + bright * 4200, (0.006 + bright * bright * 0.04) * nm, v.seed * 47 + kind.length, 1600);
  addClick(out, sr, 22, 650, (0.03 - bright * 0.014) * nm, v.seed * 53 + kind.length);
  if (bright > 0.72 && (kind === 'guitar' || kind === 'eguitar')) {
    addClick(out, sr, 9, 5200, 0.016 * nm, v.seed * 59 + 1, 2600);
  }
  return finish(out, sr, midi, {
    bright, articulation: art, seed: v.seed,
    levelDb: kind === 'eguitar' ? -2 : kind === 'pizzicato' ? -1.5 : 0,
  });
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

function worldString(midi: number, bright: number, sr: number, kind: WorldStringKind, v: Variation, art: ModelArticulation): Float32Array {
  const spec = WORLD_STRINGS[kind];
  const f0 = midiHz(midi) * Math.pow(2, v.detuneCents / 1200);
  const reg = Math.pow(261.6 / f0, 0.3);
  const out = new Float32Array(Math.round(clamp(spec.dur * reg, 0.5, 6) * sr));
  const t60 = clamp(spec.t60 * reg, 0.3, 9) * v.decayMul * (0.92 + bright * 0.18);
  const cutoff = spec.soft * Math.pow(spec.hard / spec.soft, bright);
  spec.courses.forEach((cents, i) => {
    pluck(out, sr, f0 * Math.pow(2, cents / 1200), t60, cutoff,
      clamp(spec.pick * (1.1 - bright * 0.25) + v.strikeJitter, 0.04, 0.45),
      v.seed * 41 + i * 131 + kind.length,
      (i === 0 ? 1 : 0.72) / Math.sqrt(spec.courses.length),
      { stiffness: 0.4, blend: 0.42, bright });
  });
  // sympathiques : excitées par la note, elles montent en retard puis tiennent
  if (spec.sympathetic) {
    const modes: Mode[] = spec.sympathetic.map((r, i) => ({
      f: f0 * r, a: 0.16 / r, t60: t60 * (0.75 - i * 0.08),
    }));
    const tail = new Float32Array(out.length);
    addModes(tail, sr, modes, v.phaseSeed);
    const rise = Math.round(0.09 * sr);
    for (let i = 0; i < out.length; i++) out[i] += tail[i] * Math.min(1, i / rise) * (0.7 + bright * 0.3);
  }
  // jawari : le chevalet mange le fondamental, la corde le garde quand même
  if (spec.buzz > 0.4) addModes(out, sr, [{ f: f0, a: 0.32, t60: t60 * 0.4, t60Slow: t60 * 0.95, slowMix: 0.35 }], v.phaseSeed);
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
    const rng = new Rng(v.seed * 53 + kind.length);
    const hp = new Biquad('highpass', 1800, 0.7, sr);
    const drive = 1 + spec.buzz * 3.2;
    const norm = Math.tanh(drive);
    for (let i = 0; i < out.length; i++) {
      const x = out[i];
      const shaped = Math.tanh(x * drive + spec.buzz * 0.18 * x * x) / norm;
      out[i] = shaped * 0.92 + hp.process(rng.float(-1, 1)) * Math.abs(x) * spec.buzz * 0.1;
    }
  }
  addClick(out, sr, 3 + bright * 5, cutoff, (0.015 + bright * bright * 0.05) * v.noiseMul, v.seed * 59 + 2, 1200);
  const levelDb = spec.buzz > 0.4 ? -5 : -2;
  return finish(out, sr, midi, { bright, articulation: art, seed: v.seed, levelDb });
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

function modal(midi: number, bright01: number, sr: number, kind: ModalKind, v: Variation, art: ModelArticulation): Float32Array {
  const spec = MODALS[kind];
  const f0 = midiHz(midi) * Math.pow(2, v.detuneCents / 1200);
  const reg = Math.pow(523.25 / f0, 0.32);
  const dur = clamp(spec.dur * reg, 0.4, 7);
  const out = new Float32Array(Math.round(dur * sr));
  const bright = 0.28 + bright01 * 1.0; // contact maillet : doux = fondamental presque seul
  const contactFc = 1100 + 8000 * bright01 * bright01;
  const sets = spec.ombakCents > 0 ? [0, spec.ombakCents] : [0];
  sets.forEach((cents, setIdx) => {
    const dt = Math.pow(2, cents / 1200);
    // le jeu ombak désaccordé bat contre le principal, plus faible que lui
    const setGain = setIdx === 0 ? 1 : 0.55;
    const shaped: Mode[] = [];
    for (const [r, a, t] of spec.modes) {
      const amp = a * (r > 1.4 ? bright * contactGain(f0 * r, contactFc) : 1)
        * setGain / (sets.length > 1 ? 1.55 : 1);
      const t60 = Math.max(0.03, dur * 0.82 * t) * v.decayMul * (0.94 + bright01 * 0.12);
      if (r > 0.7 && r < 1.4) {
        shaped.push({ f: f0 * r * dt, a: amp, t60: t60 * 0.55, t60Slow: t60 * 1.45, slowMix: 0.3 });
      } else {
        shaped.push({ f: f0 * r * dt, a: amp, t60 });
        // paire dédoublée des modes aigus (battement), sauf ombak déjà double
        if (r > 1.8 && amp > 0.02 && sets.length === 1) {
          shaped.push({ f: f0 * r * dt * Math.pow(2, (2.5 + (v.phaseSeed % 40) / 10) / 1200), a: amp * 0.36, t60: t60 * 0.9 });
        }
      }
    }
    addModes(out, sr, shaped, v.phaseSeed + setIdx * 7919);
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
    const rng = new Rng(v.seed * 67 + kind.length);
    const bp = new Biquad('bandpass', 2600, 0.8, sr);
    for (let i = 0; i < out.length; i++) {
      out[i] += bp.process(rng.float(-1, 1)) * Math.abs(out[i]) * spec.buzz * 0.35;
    }
  }
  addClick(out, sr, spec.click[0] + bright01 * 2, Math.min(spec.click[1], 7000) * (0.55 + bright01 * 0.7), spec.click[2] * (0.3 + bright01 * 0.85) * v.noiseMul, v.seed * 71 + kind.length, 900);
  if (kind !== 'gong') addBody(out, sr, v.seed * 29 + kind.length, 0.7 * v.bodyMul, kind === 'gender' ? f0 : 0);
  const levelDb = kind === 'handpan' || kind === 'gender' || kind === 'tubular' ? 2
    : kind === 'gong' || kind === 'balafon' || kind === 'xylophone' ? -2
    : kind === 'mbira' ? -1 : kind === 'glockenspiel' ? 1 : 0;
  return finish(out, sr, midi, { bright: bright01, articulation: art, seed: v.seed, levelDb });
}

/**
 * Renders one note of a modelled instrument (mono, MODEL_SR unless given).
 * Options seed/variant/articulation : variation par note déterministe
 * (anti-mitraillette) sans casser les appelants historiques — sans
 * option, graine par défaut dérivée du modèle et de la note.
 * Pour brancher le round-robin en lecture, l'appelant doit inclure la
 * graine dans sa clé de cache (ex. modelVariantSeed(hashPistePas, 0)).
 */
export function renderModelNote(
  model: InstrumentModel, midi: number, layer: number, sr = MODEL_SR,
  options: RenderModelOptions = {},
): Float32Array {
  const m = clamp(Math.round(midi), 12, 115);
  const art: ModelArticulation = options.articulation ?? 'normal';
  let bright = clamp(layer, 0, 1);
  if (art === 'accent') bright = clamp(bright + 0.18, 0, 1);
  if (art === 'legato') bright = clamp(bright - 0.06, 0, 1);
  const modelHash = [...model].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0, 2166136261);
  const baseSeed = options.seed ?? modelHash ^ Math.imul(m + 1, 2654435761);
  const seed = options.variant !== undefined && options.seed === undefined
    ? modelVariantSeed(baseSeed, options.variant)
    : baseSeed >>> 0;
  const v = variation(seed);
  bright = clamp(bright * v.brightMul, 0, 1);
  switch (model) {
    case 'piano':
      return piano(m, bright, sr, v, art);
    case 'epiano':
      return epiano(m, bright, sr, v, art);
    case 'wurli':
      return wurli(m, bright, sr, v, art);
    case 'guitar':
    case 'nylon':
    case 'eguitar':
    case 'harp':
    case 'koto':
    case 'harpsichord':
    case 'clav':
    case 'pizzicato':
      return plucked(m, bright, sr, model, v, art);
    case 'oud':
    case 'qanun':
    case 'sitar':
    case 'tanpura':
    case 'kora':
    case 'ngoni':
    case 'guzheng':
      return worldString(m, bright, sr, model, v, art);
    case 'balafon':
    case 'mbira':
    case 'saron':
    case 'gender':
    case 'gong':
    case 'handpan':
    case 'xylophone':
    case 'glockenspiel':
    case 'tubular':
      return modal(m, bright, sr, model, v, art);
    default:
      return bars(m, bright, sr, model, v, art);
  }
}
