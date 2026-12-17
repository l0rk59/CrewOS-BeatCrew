// Spectral timbres for the sustained instruments. A sine, a saw or a square
// through a filter all end up sounding like "a synth"; real sustained
// instruments are defined by which harmonics they have and by the fixed
// resonances that shape them: the drawbars of an organ, the body of a violin,
// the bell of a trumpet, the reed of a clarinet (odd harmonics), the vowels
// of a choir (formants). Each timbre gives the harmonic amplitudes for a note,
// played back by the oscillators as a custom waveform.
//
// Vague réalisme (2026-12-17) : le tell principal ici était la wavetable
// statique — même spectre doux/fort, toutes harmoniques en phase sinus,
// aucun bruit d'archet/souffle, aucun vibrato ni évolution d'attaque.
// Ajouts rétrocompatibles : vélocité spectrale par famille (enrichissement
// des cuivres, ouverture de l'anche, souffle de flûte ; orgue quasi
// insensible, comme le vrai), phases d'harmoniques seedées
// (timbreWaveform) et spécification d'exécution (timbrePerformance :
// attaque, vibrato retardé, bruit de jeu, évolution spectrale) que le
// moteur de voix peut brancher sans changer les appelants actuels.

import type { Timbre } from '../../core/types';

export type { Timbre };

interface Formant {
  /** centre, Hz */
  f: number;
  /** bandwidth, Hz */
  bw: number;
  /** level, dB */
  db: number;
}

interface TimbreSpec {
  label: string;
  /** the oscillator runs at this ratio of the note (an organ's 16' foot sounds an octave down) */
  ratio: number;
  /** amplitude of harmonic n (1-based) before the formants */
  source: (n: number) => number;
  /** fixed resonances in Hz, added on top of a floor (dB) */
  formants?: Formant[];
  floorDb?: number;
  /** highest harmonic frequency kept, Hz */
  maxHz?: number;
}

/** Hammond-style drawbar levels (0-8) for 16', 5 1/3', 8', 4', 2 2/3', 2', 1 3/5', 1 1/3', 1'. */
function drawbars(levels: number[]): (n: number) => number {
  // in harmonics of the 16' foot: 1, 3, 2, 4, 6, 8, 10, 12, 16
  const slots = [1, 3, 2, 4, 6, 8, 10, 12, 16];
  const amp = new Map<number, number>();
  slots.forEach((h, i) => {
    if (levels[i] > 0) amp.set(h, Math.pow(10, ((levels[i] - 8) * 3) / 20));
  });
  return (n) => amp.get(n) ?? 0;
}

export const TIMBRES: Record<Timbre, TimbreSpec> = {
  'organ-gospel': { label: 'Orgue gospel', ratio: 0.5, source: drawbars([8, 8, 8, 8, 0, 0, 0, 0, 0]) },
  'organ-jazz': { label: 'Orgue jazz', ratio: 0.5, source: drawbars([8, 8, 8, 0, 0, 0, 0, 0, 0]) },
  'organ-full': { label: 'Orgue plein', ratio: 0.5, source: drawbars([8, 8, 8, 8, 8, 8, 8, 8, 8]) },
  'organ-house': { label: 'Orgue house', ratio: 0.5, source: drawbars([0, 0, 8, 8, 6, 8, 0, 0, 8]) },
  strings: {
    label: 'Cordes (violons)',
    ratio: 1,
    // archet à ~1/8 de la corde : les harmoniques nodales à ce point
    // sont affaiblies (creux vers la 8e), pas une dent de scie pure
    source: (n) => (0.5 + 0.5 * Math.abs(Math.sin(n * Math.PI * 0.125))) / n,
    // air and wood modes of the body, the bridge hill around 2.5-3 kHz
    formants: [{ f: 280, bw: 90, db: 6 }, { f: 480, bw: 150, db: 3 }, { f: 1000, bw: 300, db: 2 }, { f: 2700, bw: 1100, db: 7 }],
    floorDb: -6,
    maxHz: 9000,
  },
  cello: {
    label: 'Violoncelle',
    ratio: 1,
    source: (n) => (0.55 + 0.45 * Math.abs(Math.sin(n * Math.PI * 0.16))) / n,
    formants: [{ f: 110, bw: 50, db: 5 }, { f: 220, bw: 90, db: 4 }, { f: 420, bw: 200, db: 3 }, { f: 1500, bw: 700, db: 5 }],
    floorDb: -6,
    maxHz: 6000,
  },
  brass: {
    label: 'Trompette',
    ratio: 1,
    source: (n) => Math.pow(n, -0.6),
    formants: [{ f: 1200, bw: 900, db: 8 }, { f: 2500, bw: 1200, db: 2 }],
    floorDb: -10,
    maxHz: 7000,
  },
  horn: {
    label: 'Cor',
    ratio: 1,
    source: (n) => Math.pow(n, -0.9),
    formants: [{ f: 450, bw: 300, db: 8 }, { f: 900, bw: 500, db: 3 }],
    floorDb: -14,
    maxHz: 3500,
  },
  sax: {
    label: 'Saxophone',
    ratio: 1,
    source: (n) => Math.pow(n, -0.7),
    formants: [{ f: 500, bw: 200, db: 6 }, { f: 1500, bw: 500, db: 7 }, { f: 2700, bw: 700, db: 3 }],
    floorDb: -10,
    maxHz: 8000,
  },
  clarinet: {
    label: 'Clarinette',
    ratio: 1,
    // a closed pipe: the odd harmonics carry the sound in the low register
    source: (n) => (n % 2 === 1 ? 1 / n : 0.12 / n),
    formants: [{ f: 1500, bw: 1500, db: 2 }],
    floorDb: -2,
    maxHz: 6000,
  },
  flute: {
    label: 'Flûte',
    ratio: 1,
    source: (n) => [1, 0.32, 0.14, 0.06, 0.03, 0.015][n - 1] ?? 0,
  },
  whistle: {
    label: 'Sifflement',
    ratio: 1,
    source: (n) => [1, 0.06, 0.01][n - 1] ?? 0,
  },
  'choir-ah': {
    label: 'Chœur « ah »',
    ratio: 1,
    source: (n) => 1 / n,
    formants: [{ f: 800, bw: 80, db: 0 }, { f: 1150, bw: 90, db: -6 }, { f: 2900, bw: 120, db: -32 }, { f: 3900, bw: 130, db: -20 }],
    floorDb: -40,
    maxHz: 5000,
  },
  'choir-oo': {
    label: 'Chœur « ou »',
    ratio: 1,
    source: (n) => 1 / n,
    formants: [{ f: 325, bw: 50, db: 0 }, { f: 700, bw: 60, db: -12 }, { f: 2530, bw: 170, db: -30 }],
    floorDb: -44,
    maxHz: 4000,
  },
  accordion: {
    label: 'Accordéon',
    ratio: 1,
    source: (n) => Math.pow(n, -0.45),
    formants: [{ f: 1200, bw: 1400, db: 4 }],
    floorDb: -6,
    maxHz: 7000,
  },
  harmonica: {
    label: 'Harmonica',
    ratio: 1,
    source: (n) => Math.pow(n, -0.5),
    formants: [{ f: 1800, bw: 900, db: 7 }, { f: 3200, bw: 900, db: 3 }],
    floorDb: -8,
    maxHz: 8000,
  },
  'choir-ee': {
    label: 'Chœur « i »',
    ratio: 1,
    source: (n) => 1 / n,
    formants: [{ f: 270, bw: 60, db: -6 }, { f: 2290, bw: 110, db: 0 }, { f: 3010, bw: 140, db: -8 }],
    floorDb: -42,
    maxHz: 6000,
  },
  'string-machine': {
    // divide-down + ensemble : harmoniques pleines, formant de caisse
    // d'orgue à cordes, le chorus d'ensemble vient de l'unison du preset
    label: 'String machine',
    ratio: 1,
    source: (n) => Math.pow(n, -0.75),
    formants: [{ f: 600, bw: 500, db: 3 }, { f: 2400, bw: 1000, db: 4 }],
    floorDb: -8,
    maxHz: 9000,
  },
};

/** Gain in dB of a set of formants (resonances on a floor), at frequency f. */
function formantDb(f: number, formants: Formant[], floorDb: number): number {
  // sum the resonances' powers: each a band-pass with its own bandwidth
  let power = Math.pow(10, floorDb / 10);
  for (const r of formants) {
    const x = (f - r.f) / (r.bw / 2);
    power += Math.pow(10, r.db / 10) / (1 + x * x);
  }
  return 10 * Math.log10(power);
}

export interface TimbreOptions {
  /**
   * Vélocité 0..1 : le spectre s'ouvre quand on joue fort (enrichissement
   * spectral des cuivres, anche qui se ferme, souffle, archet qui mord).
   * Neutre ≈ 0,65 (spectre historique) ; l'orgue bouge à peine, comme
   * le vrai (la dynamique y est au pied, pas à la touche).
   */
  velocity?: number;
  /** Graine des phases d'harmoniques (timbreWaveform) / micro-variation. */
  seed?: number;
}

/** Pente spectrale selon vélocité, par famille (0 = insensible). */
const VELOCITY_TILT: Record<Timbre, number> = {
  'organ-gospel': 0.05, 'organ-jazz': 0.05, 'organ-full': 0.05, 'organ-house': 0.08,
  strings: 0.85, cello: 0.8, brass: 1.25, horn: 0.95, sax: 0.95,
  clarinet: 0.7, flute: 1.1, whistle: 0.25,
  'choir-ah': 0.4, 'choir-oo': 0.35, 'choir-ee': 0.4,
  accordion: 0.55, harmonica: 0.8, 'string-machine': 0.3,
};

/**
 * Harmonic amplitudes (index n = harmonic n of the oscillator, index 0 unused)
 * for a note of frequency `hz`, up to the sample rate's limit.
 */
export function timbreHarmonics(timbre: Timbre, hz: number, sampleRate: number, options: TimbreOptions = {}): Float32Array {
  const spec = TIMBRES[timbre];
  const f0 = hz * spec.ratio;
  const vel = Math.max(0, Math.min(1, Number.isFinite(options.velocity) ? options.velocity! : 0.65));
  const tilt = VELOCITY_TILT[timbre];
  // plafond spectral qui monte avec la dynamique (pavillon/anche/archet)
  const top = Math.min(sampleRate * 0.45, (spec.maxHz ?? 12000) * (0.62 + 0.58 * vel));
  const count = Math.max(1, Math.min(96, Math.floor(top / f0)));
  const amps = new Float32Array(count + 1);
  for (let n = 1; n <= count; n++) {
    let a = spec.source(n);
    if (a > 0 && spec.formants) a *= Math.pow(10, formantDb(n * f0, spec.formants, spec.floorDb ?? -12) / 20);
    if (n >= 2 && a > 0) {
      // doux = pente plus raide, fort = harmoniques aigus en force
      a *= Math.pow(n, -tilt * (0.65 - vel));
      // clarinette : les harmoniques paires, quasi absentes en doux,
      // apparaissent quand l'anche se ferme en fort
      if (timbre === 'clarinet' && n % 2 === 0) a *= (0.3 + 1.6 * vel) / 1.34;
      // flûte : le 2e harmonique porte l'attaque en fort
      if (timbre === 'flute' && n === 2) a *= 0.55 + 0.9 * vel;
    }
    amps[n] = a;
  }
  return amps;
}

/**
 * Forme d'onde complète (amplitudes + phases) pour createPeriodicWave :
 * avant, real = 0 partout (toutes harmoniques en sinus, pile cohérente
 * de synthèse). Ici phases seedées par harmonique — alignement partiel
 * type dent de scie pour cordes/cuivres (mouvement de Helmholtz /
 * fermeture des lèvres), étalement plus libre pour voix/flûte.
 * Même graine = même forme ; graine différente = autre « prise ».
 */
export function timbreWaveform(
  timbre: Timbre, hz: number, sampleRate: number, options: TimbreOptions = {},
): { real: Float32Array; imag: Float32Array; ratio: number } {
  const amps = timbreHarmonics(timbre, hz, sampleRate, options);
  const real = new Float32Array(amps.length);
  const imag = new Float32Array(amps.length);
  let h = (options.seed ?? 0) >>> 0;
  if (!h) {
    h = 2166136261;
    const key = `${timbre}|${Math.round(hz)}`;
    for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
    h >>>= 0;
  }
  const coherent = timbre === 'strings' || timbre === 'cello' || timbre === 'brass'
    || timbre === 'sax' || timbre === 'accordion' || timbre === 'harmonica';
  for (let n = 1; n < amps.length; n++) {
    let x = (h ^ Math.imul(n, 2654435761)) >>> 0;
    x ^= x >> 13; x = Math.imul(x, 1274126177); x ^= x >> 16;
    const u = (x >>> 0) / 4294967295 - 0.5;
    const spread = (coherent ? 0.55 : 1.5) * Math.min(1, n / 5);
    const phase = u * 2 * spread + (coherent ? -0.12 * n : 0);
    real[n] = amps[n] * Math.sin(phase);
    imag[n] = amps[n] * Math.cos(phase);
  }
  return { real, imag, ratio: TIMBRES[timbre].ratio };
}

export interface TimbrePerformance {
  /** temps d'établissement de l'attaque (ms) */
  attackMs: number;
  releaseMs: number;
  /** vibrato : retard avant entrée, vitesse, profondeur */
  vibrato: { delayMs: number; hz: number; cents: number };
  /** bruit de jeu : archet, souffle, anche, mécanique */
  noise: { kind: 'bow' | 'breath' | 'reed' | 'key' | 'none'; level: number; bandHz: [number, number] };
  /**
   * Évolution spectrale : brillance relative à l'attaque vs sustain
   * (1 = neutre) et constante de temps du fondu entre les deux.
   */
  spectralEvolution: { attackBright: number; sustainBright: number; tauMs: number };
  /** désaccord d'ensemble conseillé (cents, ±) pour unison/section */
  ensembleDetuneCents: number;
}

const PERF = (
  attackMs: number, releaseMs: number,
  vibrato: [number, number, number],
  noise: TimbrePerformance['noise'],
  evo: [number, number, number],
  ensembleDetuneCents: number,
): TimbrePerformance => ({
  attackMs, releaseMs,
  vibrato: { delayMs: vibrato[0], hz: vibrato[1], cents: vibrato[2] },
  noise,
  spectralEvolution: { attackBright: evo[0], sustainBright: evo[1], tauMs: evo[2] },
  ensembleDetuneCents,
});

/**
 * Spécification d'exécution par timbre soutenu : ce qui manque à une
 * wavetable statique pour sonner « joué » — attaque qui s'établit,
 * vibrato retardé, bruit d'archet/souffle/anche proportionnel, spectre
 * qui s'ouvre puis se pose. À brancher dans le moteur de voix (enveloppe
 * de filtre, LFO detune retardé, source de bruit bandpass) ; valeurs
 * d'ordre de grandeur acoustique, pas des presets propriétaires.
 */
export const TIMBRE_PERFORMANCE: Record<Timbre, TimbrePerformance> = {
  'organ-gospel': PERF(18, 90, [0, 0, 0], { kind: 'key', level: 0.05, bandHz: [900, 3200] }, [1.05, 1, 60], 2),
  'organ-jazz': PERF(16, 80, [0, 0, 0], { kind: 'key', level: 0.05, bandHz: [900, 3200] }, [1.05, 1, 60], 2),
  'organ-full': PERF(22, 110, [0, 0, 0], { kind: 'key', level: 0.06, bandHz: [800, 3000] }, [1.08, 1, 70], 2),
  'organ-house': PERF(10, 60, [0, 0, 0], { kind: 'key', level: 0.04, bandHz: [1000, 3400] }, [1.1, 1, 40], 1),
  strings: PERF(85, 160, [320, 5.4, 22], { kind: 'bow', level: 0.16, bandHz: [1800, 6500] }, [0.82, 1.05, 140], 7),
  cello: PERF(110, 190, [380, 5.0, 20], { kind: 'bow', level: 0.14, bandHz: [1200, 4800] }, [0.8, 1.04, 170], 5),
  brass: PERF(38, 90, [420, 5.2, 14], { kind: 'breath', level: 0.07, bandHz: [700, 2800] }, [1.18, 1, 90], 4),
  horn: PERF(65, 130, [450, 4.8, 12], { kind: 'breath', level: 0.05, bandHz: [500, 2000] }, [1.1, 1, 120], 4),
  sax: PERF(42, 80, [300, 5.0, 18], { kind: 'reed', level: 0.12, bandHz: [900, 4200] }, [1.15, 1, 80], 3),
  clarinet: PERF(48, 85, [520, 4.6, 8], { kind: 'reed', level: 0.09, bandHz: [800, 3600] }, [1.08, 1, 90], 3),
  flute: PERF(55, 95, [340, 5.3, 16], { kind: 'breath', level: 0.2, bandHz: [1600, 7000] }, [1.25, 1, 110], 3),
  whistle: PERF(40, 70, [260, 5.6, 20], { kind: 'breath', level: 0.14, bandHz: [2200, 8000] }, [1.15, 1, 80], 2),
  'choir-ah': PERF(130, 220, [420, 5.1, 24], { kind: 'breath', level: 0.06, bandHz: [600, 2600] }, [0.88, 1.03, 200], 9),
  'choir-oo': PERF(140, 230, [430, 5.0, 22], { kind: 'breath', level: 0.05, bandHz: [500, 2200] }, [0.9, 1.02, 210], 9),
  'choir-ee': PERF(120, 210, [410, 5.2, 24], { kind: 'breath', level: 0.06, bandHz: [700, 3000] }, [0.9, 1.03, 190], 9),
  accordion: PERF(60, 120, [600, 4.4, 10], { kind: 'reed', level: 0.08, bandHz: [700, 3200] }, [1.06, 1, 100], 6),
  harmonica: PERF(35, 70, [300, 5.4, 18], { kind: 'reed', level: 0.13, bandHz: [1000, 4600] }, [1.16, 1, 70], 4),
  'string-machine': PERF(95, 180, [0, 0, 0], { kind: 'none', level: 0, bandHz: [1000, 4000] }, [0.92, 1, 160], 11),
};

export function timbrePerformance(timbre: Timbre): TimbrePerformance {
  return TIMBRE_PERFORMANCE[timbre];
}

export const TIMBRE_NAMES = Object.keys(TIMBRES) as Timbre[];
