import type {
  BassPatch,
  Track,
  TrackMacros,
  ChannelSettings,
  DrumSound,
  DrumType,
  MasterSettings,
  FxReturns,
  SamplerSettings,
  SynthPatch,
  TrackRole,
} from './types';

export const DEFAULT_CHANNEL: ChannelSettings = {
  volume: 0,
  pan: 0,
  mute: false,
  solo: false,
  reverb: 0,
  delay: 0,
  eqLow: 0,
  eqMid: 0,
  eqHigh: 0,
  lowCut: 20,
  highCut: 20000,
  drive: 0,
  comp: 0,
  sidechain: 0,
  chorus: 0,
};

export const DEFAULT_MASTER: MasterSettings = {
  volume: 0,
  drive: 0,
  glue: 0.3,
  saturation: 0.1,
  lofi: 0,
  eqLow: 0,
  eqHigh: 0,
  ceiling: -1,
  width: 1,
};

export const DEFAULT_FX: FxReturns = {
  reverbSize: 2.2,
  // anti-cartoon : retour sombre, pré-delay qui laisse l'attaque sèche
  // devant, échos passe-bas qui s'assombrissent (pas de brillance jouet)
  reverbTone: 0.42,
  reverbPredelayMs: 56,
  delaySteps: 3,
  delayFeedback: 0.28,
  delayTone: 0.24,
  delayPingPong: true,
  delayDucking: 0.4,
  fxMode: 'auto',
};

export const DEFAULT_SAMPLER: SamplerSettings = {
  mode: 'oneshot',
  rootNote: 60,
  start: 0,
  end: 1,
  slices: [],
  attack: 0.002,
  release: 0.05,
  loop: false,
  reverse: false,
  gain: 0,
  pitch: 0,
  choke: false,
};

export const ROLE_COLORS: Record<TrackRole, string> = {
  kick: '#ff5d73',
  snare: '#ffb347',
  clap: '#ffd166',
  hat: '#7bdff2',
  openhat: '#5ec8e5',
  perc: '#b8f2a6',
  cymbal: '#9ad1d4',
  fx: '#c3b1e1',
  bass: '#ff7eb6',
  chords: '#8c9eff',
  melody: '#64ffda',
  counter: '#4dd0e1',
  pad: '#b39ddb',
  arp: '#80deea',
  sample: '#ffab91',
  chops: '#ff8a65',
  voice: '#f9a8d4',
  audio: '#a5b4fc',
};

export const ROLE_LABELS: Record<TrackRole, string> = {
  kick: 'Kick',
  snare: 'Snare',
  clap: 'Clap',
  hat: 'Hi-hat',
  openhat: 'Open hat',
  perc: 'Percu',
  cymbal: 'Cymbale',
  fx: 'FX',
  bass: 'Basse',
  chords: 'Accords',
  melody: 'Mélodie',
  counter: 'Contre-chant',
  pad: 'Nappe',
  arp: 'Arpège',
  sample: 'Sample',
  chops: 'Chops',
  voice: 'Voix',
  audio: 'Audio',
};

export const DRUM_LABELS: Record<DrumType, string> = {
  kick: 'Kick',
  kick808: 'Kick 808',
  snare: 'Snare',
  clap: 'Clap',
  snap: 'Snap',
  rim: 'Rim',
  hat: 'Hi-hat',
  openhat: 'Open hat',
  ride: 'Ride',
  crash: 'Crash',
  tom: 'Tom',
  conga: 'Conga',
  perc: 'Percu',
  cowbell: 'Cowbell',
  shaker: 'Shaker',
  woodblock: 'Woodblock',
  bongo: 'Bongo',
  tambourine: 'Tambourin',
  clave: 'Clave',
  triangle: 'Triangle',
  riser: 'Riser',
  impact: 'Impact',
  'darbuka-dum': 'Darbuka dum',
  'darbuka-tek': 'Darbuka tek',
  'darbuka-ka': 'Darbuka ka',
  'tabla-dayan': 'Tabla dayan',
  'tabla-bayan': 'Tabla bayan',
  'djembe-bass': 'Djembé basse',
  'djembe-tone': 'Djembé ton',
  'djembe-slap': 'Djembé slap',
  'cajon-bass': 'Cajón basse',
  'cajon-slap': 'Cajón slap',
  palmas: 'Palmas',
  timbale: 'Timbale',
  agogo: 'Agogô',
  guiro: 'Güiro',
  shekere: 'Shekere',
  riq: 'Riq',
  'conga-slap': 'Conga slap',
  'conga-muted': 'Conga étouffée',
};

// DB(decay, tone, punch, drive, noise) — tune vaut 0 pour toute la base.
const DB = (decay: number, tone: number, punch: number, drive: number, noise: number): Omit<DrumSound, 'type' | 'seed'> =>
  ({ tune: 0, decay, tone, punch, drive, noise });
const DRUM_BASE: Record<DrumType, Omit<DrumSound, 'type' | 'seed'>> = {
  kick: DB(1, 0.5, 0.6, 0.15, 0.1),
  kick808: DB(1.6, 0.4, 0.5, 0.2, 0),
  snare: DB(1, 0.6, 0.5, 0.1, 0.65),
  clap: DB(1, 0.55, 0.5, 0.05, 1),
  snap: DB(0.8, 0.7, 0.7, 0, 1),
  rim: DB(0.8, 0.6, 0.8, 0.1, 0.2),
  hat: DB(1, 0.7, 0.5, 0, 0.6),
  openhat: DB(1, 0.65, 0.4, 0, 0.6),
  ride: DB(1, 0.6, 0.4, 0, 0.3),
  crash: DB(1, 0.6, 0.5, 0, 0.7),
  tom: DB(1, 0.5, 0.5, 0.1, 0.1),
  conga: DB(1, 0.5, 0.6, 0, 0.15),
  perc: DB(1, 0.6, 0.6, 0, 0.1),
  cowbell: DB(1, 0.6, 0.5, 0.1, 0),
  shaker: DB(1, 0.7, 0.3, 0, 1),
  woodblock: DB(1, 0.6, 0.7, 0, 0),
  bongo: DB(1, 0.55, 0.6, 0, 0.2),
  tambourine: DB(1, 0.6, 0.5, 0, 0.5),
  clave: DB(1, 0.6, 0.6, 0, 0),
  triangle: DB(1, 0.6, 0.4, 0, 0),
  riser: DB(1, 0.6, 0, 0, 1),
  impact: DB(1, 0.4, 0.8, 0.2, 0.5),
  'darbuka-dum': DB(1, 0.45, 0.7, 0, 0.15),
  'darbuka-tek': DB(0.8, 0.7, 0.8, 0, 0.3),
  'darbuka-ka': DB(0.7, 0.75, 0.7, 0, 0.4),
  'tabla-dayan': DB(1, 0.6, 0.6, 0, 0.1),
  'tabla-bayan': DB(1.1, 0.4, 0.6, 0, 0.15),
  'djembe-bass': DB(1, 0.4, 0.7, 0, 0.1),
  'djembe-tone': DB(1, 0.55, 0.7, 0, 0.15),
  'djembe-slap': DB(0.8, 0.75, 0.85, 0, 0.35),
  'cajon-bass': DB(1, 0.4, 0.7, 0, 0.2),
  'cajon-slap': DB(0.8, 0.65, 0.8, 0, 0.5),
  palmas: DB(0.9, 0.6, 0.7, 0, 1),
  timbale: DB(1, 0.65, 0.8, 0.05, 0.2),
  agogo: DB(1, 0.65, 0.7, 0, 0.05),
  guiro: DB(1, 0.65, 0.5, 0, 1),
  shekere: DB(1, 0.7, 0.5, 0, 1),
  riq: DB(1, 0.7, 0.7, 0, 0.5),
  'conga-slap': DB(0.7, 0.7, 0.9, 0, 0.4),
  'conga-muted': DB(0.6, 0.45, 0.6, 0, 0.2),
};

export function drumSound(type: DrumType, over: Partial<DrumSound> = {}): DrumSound {
  return { type, seed: 1, ...DRUM_BASE[type], ...over };
}

export function roleForDrum(type: DrumType): TrackRole {
  switch (type) {
    case 'kick':
    case 'kick808':
      return 'kick';
    case 'snare':
      return 'snare';
    case 'clap':
    case 'snap':
      return 'clap';
    case 'hat':
    case 'shaker':
      return 'hat';
    case 'openhat':
      return 'openhat';
    case 'ride':
    case 'crash':
      return 'cymbal';
    case 'riser':
    case 'impact':
      return 'fx';
    default:
      return 'perc';
  }
}

const SYNTH_BASE: SynthPatch = {
  preset: 'init',
  wave1: 'sawtooth',
  wave2: 'sawtooth',
  oct2: 0,
  detune2: 7,
  mix2: 0,
  unison: 1,
  spread: 12,
  fm: 0,
  fmRatio: 1,
  fmDecay: 0.5,
  sub: 0,
  noise: 0,
  filterType: 'lowpass',
  cutoff: 8000,
  reso: 0.7,
  envAmt: 0,
  fAttack: 0.005,
  fDecay: 0.3,
  fSustain: 0.5,
  fRelease: 0.3,
  attack: 0.005,
  decay: 0.3,
  sustain: 0.7,
  release: 0.25,
  glide: 0,
  mono: false,
  vibRate: 5,
  vibDepth: 0,
  gain: -6,
};

export interface SynthPresetInfo {
  label: string;
  /** what the agents use it for */
  tags: string[];
  /** comfortable MIDI range */
  range: [number, number];
  patch: Partial<SynthPatch>;
}

// MP(model, wave1, cutoff, attack, decay, sustain, release, gain) :
// patch des presets à modèle physique (même forme pour 34 presets).
const MP = (model: SynthPatch['model'], wave1: SynthPatch['wave1'], cutoff: number, attack: number, decay: number, sustain: number, release: number, gain: number): Partial<SynthPatch> =>
  ({ model, wave1, cutoff, attack, decay, sustain, release, gain });
// SP(label, tags, range, patch).
const SP = (label: string, tags: string[], range: [number, number], patch: Partial<SynthPatch>): SynthPresetInfo =>
  ({ label, tags, range, patch });
export const SYNTH_PRESETS: Record<string, SynthPresetInfo> = {
  piano: SP('Piano', ['chords', 'melody', 'dark', 'soft'], [45, 84], MP('piano', 'triangle', 18000, 0.001, 3, 1, 0.35, -3)),
  epiano: SP('Piano électrique', ['chords', 'soul', 'lofi', 'rnb', 'jazz'], [45, 84], MP('epiano', 'sine', 18000, 0.001, 3, 1, 0.45, -3)),
  bells: SP('Cloches', ['melody', 'trap', 'dark', 'bright'], [64, 96], MP('bell', 'sine', 18000, 0.001, 3, 1, 1.2, -7)),
  musicbox: SP('Boîte à musique', ['melody', 'plugg', 'cute'], [69, 100], MP('musicbox', 'sine', 18000, 0.001, 2, 1, 0.8, -6)),
  pluck: SP('Pluck', ['melody', 'chords', 'afro', 'house', 'reggaeton'], [52, 88], {
      wave1: 'sawtooth', unison: 3, spread: 10, cutoff: 380, reso: 2, envAmt: 4.2,
      fDecay: 0.17, fSustain: 0, attack: 0.002, decay: 0.42, sustain: 0, release: 0.22, gain: -8,
    }),
  guitar: SP('Guitare', ['melody', 'chords', 'afro', 'highlife'], [48, 84], MP('guitar', 'sawtooth', 18000, 0.001, 3, 1, 0.25, -4)),
  marimba: SP('Marimba', ['melody', 'afro', 'amapiano', 'bright'], [57, 93], MP('marimba', 'sine', 18000, 0.001, 2, 1, 0.4, -4)),
  kalimba: SP('Kalimba', ['melody', 'afro', 'lofi', 'chill'], [60, 96], MP('kalimba', 'sine', 18000, 0.001, 2, 1, 0.5, -5)),
  harp: SP('Harpe', ['melody', 'dreamy', 'cinematic', 'soft'], [48, 91], MP('harp', 'sine', 18000, 0.001, 4, 1, 0.9, -5)),
  pad: SP('Nappe', ['pad', 'chords', 'ambient', 'rnb', 'dnb'], [48, 79], {
      wave1: 'sawtooth', unison: 5, spread: 16, wave2: 'triangle', oct2: 1, mix2: 0.3,
      cutoff: 2100, reso: 0.5, attack: 0.65, decay: 1, sustain: 0.85, release: 1.3, gain: -12,
    }),
  strings: SP('Cordes', ['pad', 'chords', 'melody', 'drill', 'dark', 'epic', 'cinematic'], [48, 88], {
      timbre: 'strings', wave1: 'sawtooth', unison: 3, spread: 10, noise: 0.015, cutoff: 9000, reso: 0.5,
      attack: 0.28, decay: 0.8, sustain: 0.9, release: 0.7, vibRate: 5.5, vibDepth: 9, gain: -9,
    }),
  choir: SP('Chœur « ah »', ['pad', 'counter', 'drill', 'dark', 'epic', 'gospel'], [52, 79], {
      timbre: 'choir-ah', wave1: 'sawtooth', unison: 4, spread: 14, noise: 0.01, cutoff: 7000, reso: 0.5,
      attack: 0.38, decay: 1, sustain: 0.9, release: 0.9, vibRate: 5, vibDepth: 8, gain: -3,
    }),
  lead: SP('Lead', ['melody', 'rage', 'pop', 'bright'], [60, 91], {
      wave1: 'square', wave2: 'sawtooth', mix2: 0.5, detune2: 9, mono: true, glide: 0.05,
      cutoff: 3600, envAmt: 1, fDecay: 0.25, fSustain: 0.6, sustain: 0.8, release: 0.15,
      vibRate: 5.5, vibDepth: 14, gain: -11,
    }),
  supersaw: SP('Supersaw', ['melody', 'chords', 'rage', 'edm', 'bright'], [55, 91], {
      wave1: 'sawtooth', unison: 7, spread: 32, cutoff: 9000, attack: 0.004, decay: 0.25,
      sustain: 0.8, release: 0.25, gain: -14,
    }),
  organ: SP('Orgue gospel', ['chords', 'house', 'gospel', 'ukg', 'soul'], [48, 84], {
      timbre: 'organ-gospel', wave1: 'sine', cutoff: 12000, attack: 0.004, decay: 0.1, sustain: 1, release: 0.08,
      vibRate: 6.7, vibDepth: 5, gain: -7,
    }),
  flute: SP('Flûte', ['melody', 'trap', 'drill', 'chill', 'soft'], [62, 96], {
      timbre: 'flute', wave1: 'sine', noise: 0.07, cutoff: 7000, mono: true, glide: 0.04,
      attack: 0.06, decay: 0.3, sustain: 0.85, release: 0.22, vibRate: 5.2, vibDepth: 12, gain: -5,
    }),
  brass: SP('Trompette', ['chords', 'melody', 'epic', 'drill', 'afro', 'reggaeton'], [52, 86], {
      timbre: 'brass', wave1: 'sawtooth', unison: 2, spread: 7, cutoff: 1500, reso: 0.7, envAmt: 2,
      fAttack: 0.05, fDecay: 0.3, fSustain: 0.6, attack: 0.035, decay: 0.4, sustain: 0.8, release: 0.18,
      vibRate: 5.3, vibDepth: 6, gain: -8,
    }),
  jazzorgan: SP('Orgue jazz', ['chords', 'soul', 'jazz', 'lofi', 'boombap'], [48, 84], {
      timbre: 'organ-jazz', wave1: 'sine', cutoff: 9000, attack: 0.004, decay: 0.1, sustain: 1, release: 0.1,
      vibRate: 6.7, vibDepth: 8, gain: -6,
    }),
  houseorgan: SP('Orgue house', ['chords', 'house', 'ukg', 'bright'], [48, 84], {
      timbre: 'organ-house', wave1: 'sine', cutoff: 14000, attack: 0.002, decay: 0.25, sustain: 0.6, release: 0.06, gain: -8,
    }),
  cello: SP('Violoncelle', ['counter', 'chords', 'dark', 'drill', 'cinematic'], [36, 72], {
      timbre: 'cello', wave1: 'sawtooth', unison: 2, spread: 8, noise: 0.015, cutoff: 6000, reso: 0.5,
      attack: 0.16, decay: 0.8, sustain: 0.9, release: 0.6, vibRate: 5.2, vibDepth: 10, gain: -7,
    }),
  horns: SP('Cors', ['chords', 'counter', 'epic', 'cinematic', 'dark'], [41, 77], {
      timbre: 'horn', wave1: 'sawtooth', unison: 2, spread: 9, cutoff: 2200, envAmt: 1.2, fAttack: 0.12, fDecay: 0.4, fSustain: 0.7,
      attack: 0.09, decay: 0.5, sustain: 0.85, release: 0.3, vibRate: 5, vibDepth: 4, gain: -7,
    }),
  sax: SP('Saxophone', ['melody', 'soul', 'jazz', 'rnb', 'afro', 'lofi'], [49, 82], {
      timbre: 'sax', wave1: 'sawtooth', noise: 0.035, cutoff: 5200, reso: 0.6, envAmt: 0.8, fAttack: 0.04, fDecay: 0.3, fSustain: 0.7,
      mono: true, glide: 0.05, attack: 0.03, decay: 0.3, sustain: 0.85, release: 0.15, vibRate: 5, vibDepth: 11, gain: -7,
    }),
  clarinet: SP('Clarinette', ['melody', 'counter', 'soft', 'jazz', 'cinematic'], [50, 89], {
      timbre: 'clarinet', wave1: 'sawtooth', noise: 0.02, cutoff: 6000, mono: true, glide: 0.04,
      attack: 0.04, decay: 0.3, sustain: 0.9, release: 0.16, vibRate: 4.8, vibDepth: 5, gain: -6,
    }),
  choiroo: SP('Chœur « ou »', ['pad', 'counter', 'dark', 'ambient', 'soft'], [52, 79], {
      timbre: 'choir-oo', wave1: 'sawtooth', unison: 4, spread: 12, noise: 0.008, cutoff: 5000,
      attack: 0.45, decay: 1, sustain: 0.9, release: 1, vibRate: 4.6, vibDepth: 7, gain: -3,
    }),
  accordion: SP('Accordéon', ['chords', 'melody', 'latin', 'happy'], [53, 89], {
      timbre: 'accordion', wave1: 'sawtooth', unison: 2, spread: 14, cutoff: 7000,
      attack: 0.03, decay: 0.2, sustain: 0.9, release: 0.12, gain: -9,
    }),
  harmonica: SP('Harmonica', ['melody', 'soul', 'blues', 'country'], [60, 89], {
      timbre: 'harmonica', wave1: 'sawtooth', noise: 0.03, cutoff: 7000, mono: true, glide: 0.07,
      attack: 0.025, decay: 0.3, sustain: 0.85, release: 0.12, vibRate: 5.6, vibDepth: 18, gain: -8,
    }),
  whistle: SP('Sifflement', ['melody', 'drill', 'phonk', 'trap', 'dark'], [72, 100], {
      timbre: 'whistle', wave1: 'sine', noise: 0.04, cutoff: 9000, mono: true, glide: 0.07,
      attack: 0.05, decay: 0.3, sustain: 0.9, release: 0.18, vibRate: 6, vibDepth: 22, gain: -6,
    }),
  wurli: SP('Wurlitzer', ['chords', 'soul', 'rnb', 'lofi', 'boombap'], [45, 84], MP('wurli', 'sine', 14000, 0.001, 3, 1, 0.35, -4)),
  celesta: SP('Célesta', ['melody', 'dreamy', 'dark', 'lofi', 'plugg'], [60, 96], MP('celesta', 'sine', 18000, 0.001, 2, 1, 0.9, -6)),
  vibraphone: SP('Vibraphone', ['melody', 'chords', 'jazz', 'lofi', 'boombap', 'soft'], [53, 89], MP('vibraphone', 'sine', 18000, 0.001, 4, 1, 1, -5)),
  steelpan: SP('Steelpan', ['melody', 'afro', 'dancehall', 'happy', 'bright'], [57, 89], MP('steelpan', 'sine', 18000, 0.001, 2, 1, 0.6, -5)),
  nylon: SP('Guitare nylon', ['melody', 'chords', 'latin', 'reggaeton', 'trap', 'sad', 'rnb'], [45, 81], MP('nylon', 'sine', 18000, 0.001, 3, 1, 0.3, -4)),
  eguitar: SP('Guitare électrique', ['melody', 'chords', 'afro', 'highlife', 'rnb', 'soul'], [45, 84], MP('eguitar', 'sine', 16000, 0.001, 3, 1, 0.25, -5)),
  koto: SP('Koto', ['melody', 'trap', 'drill', 'dark', 'asian'], [55, 88], MP('koto', 'sine', 18000, 0.001, 2, 1, 0.4, -5)),
  harpsichord: SP('Clavecin', ['melody', 'chords', 'dark', 'baroque', 'trap'], [48, 88], MP('harpsichord', 'sine', 18000, 0.001, 2, 1, 0.25, -6)),
  clav: SP('Clavinet', ['chords', 'melody', 'funk', 'soul', 'bright'], [48, 84], MP('clav', 'sine', 16000, 0.001, 1, 1, 0.12, -6)),
  pizzicato: SP('Cordes pizzicato', ['melody', 'counter', 'drill', 'trap', 'dark'], [55, 91], MP('pizzicato', 'sine', 18000, 0.001, 1, 1, 0.2, -5)),
  squarelead: SP('Lead carré (8 bits)', ['melody', 'rage', 'plugg', 'bright', 'jersey'], [60, 96], {
      wave1: 'square', mono: true, glide: 0.03, cutoff: 7000, attack: 0.002, decay: 0.2, sustain: 0.75, release: 0.08,
      vibRate: 6, vibDepth: 10, gain: -13,
    }),
  sawlead: SP('Lead scie résonant', ['melody', 'rage', 'edm', 'dnb', 'jersey', 'bright'], [57, 93], {
      wave1: 'sawtooth', unison: 3, spread: 24, cutoff: 700, reso: 7, envAmt: 3.6, fAttack: 0.002, fDecay: 0.22, fSustain: 0.35,
      mono: true, glide: 0.05, attack: 0.003, decay: 0.3, sustain: 0.8, release: 0.15, gain: -14,
    }),
  glasspad: SP('Nappe de verre', ['pad', 'ambient', 'dreamy', 'rnb', 'plugg'], [52, 84], {
      wave1: 'sine', fm: 1.4, fmRatio: 3.5, fmDecay: 1.5, unison: 3, spread: 9, cutoff: 9000,
      attack: 0.35, decay: 1.2, sustain: 0.8, release: 1.4, gain: -9,
    }),
  darkpad: SP('Nappe sombre', ['pad', 'dark', 'drill', 'trap', 'ambient'], [43, 76], {
      wave1: 'sawtooth', unison: 5, spread: 22, sub: 0.3, cutoff: 750, reso: 0.8,
      attack: 0.9, decay: 1, sustain: 0.9, release: 1.6, gain: -10,
    }),
  synthkeys: SP('Synth keys', ['chords', 'pop', 'plugg', 'bright'], [48, 88], {
      wave1: 'square', wave2: 'sawtooth', mix2: 0.5, detune2: 6, cutoff: 2500, envAmt: 1.6,
      fDecay: 0.35, fSustain: 0.35, attack: 0.003, decay: 0.6, sustain: 0.4, release: 0.3, gain: -11,
    }),
  // --- banque monde vague 4 : modèles physiques, presets branchés
  // palettes/blueprints/agents (voir direction.ts, worldDeep.ts, sounds.ts)
  oud: SP('Oud', ['melody', 'counter', 'maqam', 'world', 'soft'], [45, 79], MP('oud', 'sine', 18000, 0.001, 3, 1, 0.35, -4)),
  // tessiture v10 : qanun réel ~3,5 octaves dès sol2 ; [55,88] repliait la racine grave du voicing bourdon large (47)
  qanun: SP('Qanun', ['melody', 'arp', 'maqam', 'world', 'bright'], [43, 88], MP('qanun', 'sine', 18000, 0.001, 2, 1, 0.3, -6)),
  sitar: SP('Sitar', ['melody', 'raga', 'world', 'bright'], [48, 84], MP('sitar', 'sine', 18000, 0.001, 3, 1, 0.5, -5)),
  tanpura: SP('Tanpura (bourdon)', ['pad', 'chords', 'raga', 'world', 'drone'], [40, 64], MP('tanpura', 'sine', 12000, 0.01, 5, 1, 1.2, -8)),
  kora: SP('Kora', ['melody', 'arp', 'afro', 'world', 'soft'], [48, 84], MP('kora', 'sine', 18000, 0.001, 3, 1, 0.5, -5)),
  ngoni: SP('Ngoni', ['melody', 'counter', 'afro', 'world'], [48, 81], MP('ngoni', 'sine', 16000, 0.001, 2, 1, 0.25, -5)),
  guzheng: SP('Guzheng', ['melody', 'arp', 'world', 'bright', 'dreamy'], [50, 88], MP('guzheng', 'sine', 18000, 0.001, 3, 1, 0.6, -6)),
  balafon: SP('Balafon', ['melody', 'afro', 'world', 'bright'], [53, 89], MP('balafon', 'sine', 18000, 0.001, 2, 1, 0.35, -5)),
  mbira: SP('Mbira', ['melody', 'arp', 'afro', 'world', 'chill'], [57, 91], MP('mbira', 'sine', 18000, 0.001, 2, 1, 0.5, -6)),
  saron: SP('Saron (gamelan)', ['melody', 'counter', 'gamelan', 'world'], [55, 88], MP('saron', 'sine', 18000, 0.001, 2, 1, 0.5, -6)),
  gender: SP('Gender (gamelan)', ['counter', 'pad', 'gamelan', 'world', 'soft'], [50, 84], MP('gender', 'sine', 16000, 0.001, 4, 1, 0.9, -7)),
  gong: SP('Gong', ['fx', 'counter', 'gamelan', 'world', 'dark', 'epic'], [36, 64], MP('gong', 'sine', 12000, 0.005, 5, 1, 1.6, -6)),
  handpan: SP('Handpan', ['melody', 'chords', 'world', 'chill', 'dreamy'], [50, 82], MP('handpan', 'sine', 16000, 0.001, 3, 1, 0.8, -5)),
  xylophone: SP('Xylophone', ['melody', 'bright', 'happy', 'world'], [60, 96], MP('xylophone', 'sine', 18000, 0.001, 1, 1, 0.25, -6)),
  glockenspiel: SP('Glockenspiel', ['melody', 'arp', 'bright', 'dreamy'], [72, 103], MP('glockenspiel', 'sine', 18000, 0.001, 2, 1, 0.7, -8)),
  tubular: SP('Cloches tubulaires', ['melody', 'counter', 'epic', 'cinematic', 'dark'], [48, 84], MP('tubular', 'sine', 16000, 0.001, 4, 1, 1.2, -7)),
  organfull: SP('Orgue plein', ['chords', 'pad', 'gospel', 'epic'], [41, 84], { timbre: 'organ-full', wave1: 'sine', cutoff: 14000, attack: 0.004, decay: 0.1, sustain: 1, release: 0.1, vibRate: 6.7, vibDepth: 6, gain: -8 }),
  choirmorph: SP('Chœur morphing', ['pad', 'counter', 'epic', 'ambient', 'gospel'], [50, 79], { timbre: 'choir-ah', morph: 0.65, wave1: 'sawtooth', unison: 4, spread: 13, noise: 0.01, cutoff: 7500, attack: 0.4, decay: 1, sustain: 0.9, release: 1, vibRate: 4.9, vibDepth: 8, gain: -3 }),
  stringmachine: SP('String machine', ['pad', 'chords', 'retro', 'disco', 'dreamy'], [45, 84], { timbre: 'string-machine', wave1: 'sawtooth', unison: 5, spread: 18, cutoff: 8500, attack: 0.18, decay: 0.8, sustain: 0.9, release: 0.8, vibRate: 5.8, vibDepth: 7, gain: -10 }),
  supersawcurve: SP('Supersaw courbe', ['melody', 'chords', 'edm', 'rage', 'bright'], [55, 91], { wave1: 'sawtooth', unison: 7, spread: 36, cutoff: 900, reso: 2.2, envAmt: 3.4, fAttack: 0.004, fDecay: 0.28, fSustain: 0.55, attack: 0.004, decay: 0.3, sustain: 0.82, release: 0.28, gain: -14 }),
  fmkeys: SP('FM keys', ['chords', 'melody', 'rnb', 'pop', 'bright'], [48, 88], { wave1: 'sine', fm: 2.6, fmRatio: 3.01, fmDecay: 0.5, cutoff: 12000, attack: 0.002, decay: 0.9, sustain: 0.35, release: 0.4, gain: -7 }),
};

export function synthPreset(name: string, over: Partial<SynthPatch> = {}): SynthPatch {
  const p = SYNTH_PRESETS[name] ?? SYNTH_PRESETS.piano;
  return { ...SYNTH_BASE, ...p.patch, preset: SYNTH_PRESETS[name] ? name : 'piano', ...over };
}

export interface BassPresetInfo {
  label: string;
  patch: BassPatch;
}

// BP(label, preset, type, decay, punch, drive, glide, tone, gain).
const BP = (label: string, preset: string, type: BassPatch['type'], decay: number, punch: number, drive: number, glide: number, tone: number, gain: number): BassPresetInfo =>
  ({ label, patch: { preset, type, decay, punch, drive, glide, tone, gain } });
export const BASS_PRESETS: Record<string, BassPresetInfo> = {
  '808': BP('808', '808', '808', 1.5, 0.5, 0.22, 0.08, 0.55, -3),
  '808dist': BP('808 saturée', '808dist', '808', 1.7, 0.6, 0.75, 0.09, 0.7, -6),
  sub: BP('Sub', 'sub', 'sub', 0, 0, 0.05, 0.04, 0.3, -3),
  reese: BP('Reese', 'reese', 'reese', 0, 0, 0.35, 0.05, 0.45, -9),
  synthbass: BP('Synth bass', 'synthbass', 'synth', 0.3, 0.2, 0.15, 0.03, 0.45, -6),
  // v11 : queue sub allongée (decay 0,45→0,8, tau ~130→230 ms) —
  // le log drum réel tient 400-600 ms de queue grave ; à tau court
  // le crest amapiano restait ~18 et le budget limiteur partait en
  // crêtes. Queue plus longue = plus de RMS par crête, pas plus fort
  // en pointe (le fader mesuré compense le niveau solo).
  logdrum: BP('Log drum', 'logdrum', 'log', 0.8, 0.7, 0.25, 0.06, 0.55, -4),
  finger: BP('Basse électrique', 'finger', 'finger', 0.8, 0.4, 0.25, 0.04, 0.5, -4),
  slapfunk: BP('Basse électrique claquée', 'slapfunk', 'finger', 0.5, 0.8, 0.45, 0.03, 0.85, -5),
  moog: BP('Basse analogique', 'moog', 'moog', 0.35, 0.4, 0.2, 0.04, 0.45, -6),
  acid: BP('Basse acide', 'acid', 'acid', 0.3, 0.6, 0.35, 0.07, 0.5, -9),
  '808punch': BP('808 courte et sèche', '808punch', '808', 0.7, 0.85, 0.4, 0.06, 0.75, -4),
  '808deep': BP('808 profonde', '808deep', '808', 2.4, 0.3, 0.12, 0.11, 0.35, -3),
  upright: BP('Contrebasse', 'upright', 'upright', 0.7, 0.25, 0.05, 0.02, 0.35, -3),
  pickbass: BP('Basse au médiator', 'pickbass', 'pick', 0.55, 0.75, 0.3, 0.02, 0.8, -5),
  mutedbass: BP('Basse mutée', 'mutedbass', 'muted', 0.28, 0.6, 0.15, 0.02, 0.45, -4),
  logfm: BP('Log drum FM', 'logfm', 'logfm', 0.85, 0.7, 0.2, 0.06, 0.6, -4),
  '808par': BP('808 saturation parallèle', '808par', '808par', 1.6, 0.55, 0.65, 0.08, 0.6, -4),
};

export function bassPreset(name: string, over: Partial<BassPatch> = {}): BassPatch {
  const p = BASS_PRESETS[name] ?? BASS_PRESETS['808'];
  return { ...p.patch, ...over };
}

/* ------------------------------------------------------------------ */
/* Macros famille (vague 4)                                            */
/* ------------------------------------------------------------------ */

export const MACRO_IDS = ['brightness', 'body', 'attack', 'buzz'] as const;
export type MacroId = (typeof MACRO_IDS)[number];
export const MACRO_LABELS: Record<MacroId, string> = {
  brightness: 'Brillance', body: 'Corps', attack: 'Attaque', buzz: 'Buzz-Espace',
};
export const DEFAULT_MACROS: TrackMacros = { brightness: 0.55, body: 0.55, attack: 0.6, buzz: 0.3 };

const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));

/**
 * Applique les macros famille aux paramètres réels de la piste (audible
 * immédiatement, pas un réglage décoratif) : Brillance = cutoff/tone,
 * Corps = niveau/durée, Attaque = attack/punch, Buzz-Espace = bruit/
 * drive/chorus-largeur selon la famille. Source 'agent' : les macros
 * verrouillées par Lorenzo sont ignorées ; source 'manuel' : la macro
 * touchée se verrouille. Retourne les macros réellement appliquées.
 */
export function applyMacros(
  track: Track, values: Partial<TrackMacros>, source: 'agent' | 'manuel',
): MacroId[] {
  const macros: TrackMacros = { ...DEFAULT_MACROS, ...track.macros };
  const applied: MacroId[] = [];
  for (const id of MACRO_IDS) {
    const v = values[id];
    if (v === undefined) continue;
    if (source === 'agent' && track.macroLocks?.includes(id)) continue;
    macros[id] = clamp01(v);
    applied.push(id);
    if (source === 'manuel') {
      track.macroLocks = [...new Set([...(track.macroLocks ?? []), id])];
    }
  }
  if (!applied.length) return applied;
  // Anti-cartoon (verdict Lorenzo : « jeux vidéos / enfantin ») : les macros
  // sont RELATIVES au preset, plus des valeurs absolues. Avant, une ambiance
  // mélancolique posait cutoff 2,2 kHz et attack 81 ms sur TOUS les
  // instruments (piano étouffé, pad sans attaque, cloches sans air) et le
  // corps posait gain/sub absolus qui gonflaient le grave. Maintenant :
  // brillance 0,58 = le preset tel quel, ±~1 octave autour ; gain du preset
  // ±3 dB ; attaque du preset modulée, jamais écrasée si elle est lente ;
  // sub/noise jamais ajoutés aux instruments modélisés (leur timbre est
  // déjà la vraie matière, pas un oscillateur à épaissir).
  const prevMacros = track.macros;
  track.macros = macros;
  const { brightness: br, body: bo, attack: at, buzz: bz } = macros;
  if (track.synth) {
    const s = track.synth;
    const base = synthPreset(s.preset);
    if (applied.includes('brightness')) {
      // référence = cutoff courant dés-macroté (préserve la variation
      // varySynth de makeInstrument et tout réglage manuel proportionnel)
      const prevBr = prevMacros?.brightness ?? 0.58;
      const refCutoff = s.cutoff / Math.pow(2, (prevBr - 0.58) * 2);
      const floor = s.model ? 7000 : 280;
      s.cutoff = Math.round(Math.max(floor, Math.min(18000, refCutoff * Math.pow(2, (br - 0.58) * 2))));
    }
    if (applied.includes('body')) {
      s.gain = Math.round((base.gain + Math.max(-3, Math.min(3, (bo - 0.52) * 6.25))) * 10) / 10;
      if (!s.model) s.sub = Math.round(Math.max(0, Math.min(0.5, base.sub + (bo - 0.52) * 0.3)) * 100) / 100;
    }
    if (applied.includes('attack')) {
      const scaled = base.attack * Math.pow(2, -(at - 0.5) * 2);
      // une attaque lente de preset (pad, cordes, chœur) reste lente :
      // au moins 70 % de sa valeur, sinon tout devient un pluck de jeu vidéo
      const floor = base.attack > 0.1 ? base.attack * 0.7 : 0.0008;
      s.attack = Math.round(Math.max(floor, Math.min(2, scaled)) * 1000) / 1000;
    }
    if (applied.includes('buzz')) {
      if (!s.model) s.noise = Math.round(Math.max(0, Math.min(0.25, base.noise + (bz - 0.28) * 0.15)) * 1000) / 1000;
      track.mixer.chorus = Math.round(bz * 0.55 * 100) / 100;
      track.mixer.width = Math.round(bz * 0.9 * 100) / 100;
    }
  } else if (track.drum) {
    const d = track.drum;
    if (applied.includes('brightness')) d.tone = br;
    // mapping identité avec buildKit (body = decay / 2,2) : avant,
    // 0,35 + body×1,9 regonflait chaque decay de ~20 % (kick afro
    // 0,9 → 1,13) et le sub tenait toute la mesure
    if (applied.includes('body')) d.decay = Math.round(Math.max(0.2, Math.min(2.6, bo * 2.2)) * 100) / 100;
    if (applied.includes('attack')) d.punch = at;
    if (applied.includes('buzz')) d.noise = bz;
  } else if (track.bass) {
    const b = track.bass;
    if (applied.includes('brightness')) b.tone = br;
    // identité avec makeBass (body = decay / 2,4) : le log drum passait
    // de 0,45 à 0,61 s (+36 %) avant même de jouer
    if (applied.includes('body')) b.decay = Math.round(Math.max(0.15, Math.min(3, bo * 2.4)) * 100) / 100;
    if (applied.includes('attack')) b.punch = at;
    if (applied.includes('buzz')) b.drive = bz;
  } else if (track.sampler) {
    const sm = track.sampler;
    if (applied.includes('brightness')) sm.gain = Math.round((-12 + br * 14) * 10) / 10;
    if (applied.includes('body')) sm.release = Math.round((0.02 + bo * 1.4) * 1000) / 1000;
    if (applied.includes('attack')) sm.attack = Math.round((0.25 * Math.pow(0.001 / 0.25, at)) * 1000) / 1000;
    if (applied.includes('buzz')) track.mixer.chorus = Math.round(bz * 0.5 * 100) / 100;
  }
  return applied;
}
