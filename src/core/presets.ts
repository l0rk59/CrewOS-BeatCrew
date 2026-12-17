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

const DRUM_BASE: Record<DrumType, Omit<DrumSound, 'type' | 'seed'>> = {
  kick: { tune: 0, decay: 1, tone: 0.5, punch: 0.6, drive: 0.15, noise: 0.1 },
  kick808: { tune: 0, decay: 1.6, tone: 0.4, punch: 0.5, drive: 0.2, noise: 0 },
  snare: { tune: 0, decay: 1, tone: 0.6, punch: 0.5, drive: 0.1, noise: 0.65 },
  clap: { tune: 0, decay: 1, tone: 0.55, punch: 0.5, drive: 0.05, noise: 1 },
  snap: { tune: 0, decay: 0.8, tone: 0.7, punch: 0.7, drive: 0, noise: 1 },
  rim: { tune: 0, decay: 0.8, tone: 0.6, punch: 0.8, drive: 0.1, noise: 0.2 },
  hat: { tune: 0, decay: 1, tone: 0.7, punch: 0.5, drive: 0, noise: 0.6 },
  openhat: { tune: 0, decay: 1, tone: 0.65, punch: 0.4, drive: 0, noise: 0.6 },
  ride: { tune: 0, decay: 1, tone: 0.6, punch: 0.4, drive: 0, noise: 0.3 },
  crash: { tune: 0, decay: 1, tone: 0.6, punch: 0.5, drive: 0, noise: 0.7 },
  tom: { tune: 0, decay: 1, tone: 0.5, punch: 0.5, drive: 0.1, noise: 0.1 },
  conga: { tune: 0, decay: 1, tone: 0.5, punch: 0.6, drive: 0, noise: 0.15 },
  perc: { tune: 0, decay: 1, tone: 0.6, punch: 0.6, drive: 0, noise: 0.1 },
  cowbell: { tune: 0, decay: 1, tone: 0.6, punch: 0.5, drive: 0.1, noise: 0 },
  shaker: { tune: 0, decay: 1, tone: 0.7, punch: 0.3, drive: 0, noise: 1 },
  woodblock: { tune: 0, decay: 1, tone: 0.6, punch: 0.7, drive: 0, noise: 0 },
  bongo: { tune: 0, decay: 1, tone: 0.55, punch: 0.6, drive: 0, noise: 0.2 },
  tambourine: { tune: 0, decay: 1, tone: 0.6, punch: 0.5, drive: 0, noise: 0.5 },
  clave: { tune: 0, decay: 1, tone: 0.6, punch: 0.6, drive: 0, noise: 0 },
  triangle: { tune: 0, decay: 1, tone: 0.6, punch: 0.4, drive: 0, noise: 0 },
  riser: { tune: 0, decay: 1, tone: 0.6, punch: 0, drive: 0, noise: 1 },
  impact: { tune: 0, decay: 1, tone: 0.4, punch: 0.8, drive: 0.2, noise: 0.5 },
  'darbuka-dum': { tune: 0, decay: 1, tone: 0.45, punch: 0.7, drive: 0, noise: 0.15 },
  'darbuka-tek': { tune: 0, decay: 0.8, tone: 0.7, punch: 0.8, drive: 0, noise: 0.3 },
  'darbuka-ka': { tune: 0, decay: 0.7, tone: 0.75, punch: 0.7, drive: 0, noise: 0.4 },
  'tabla-dayan': { tune: 0, decay: 1, tone: 0.6, punch: 0.6, drive: 0, noise: 0.1 },
  'tabla-bayan': { tune: 0, decay: 1.1, tone: 0.4, punch: 0.6, drive: 0, noise: 0.15 },
  'djembe-bass': { tune: 0, decay: 1, tone: 0.4, punch: 0.7, drive: 0, noise: 0.1 },
  'djembe-tone': { tune: 0, decay: 1, tone: 0.55, punch: 0.7, drive: 0, noise: 0.15 },
  'djembe-slap': { tune: 0, decay: 0.8, tone: 0.75, punch: 0.85, drive: 0, noise: 0.35 },
  'cajon-bass': { tune: 0, decay: 1, tone: 0.4, punch: 0.7, drive: 0, noise: 0.2 },
  'cajon-slap': { tune: 0, decay: 0.8, tone: 0.65, punch: 0.8, drive: 0, noise: 0.5 },
  palmas: { tune: 0, decay: 0.9, tone: 0.6, punch: 0.7, drive: 0, noise: 1 },
  timbale: { tune: 0, decay: 1, tone: 0.65, punch: 0.8, drive: 0.05, noise: 0.2 },
  agogo: { tune: 0, decay: 1, tone: 0.65, punch: 0.7, drive: 0, noise: 0.05 },
  guiro: { tune: 0, decay: 1, tone: 0.65, punch: 0.5, drive: 0, noise: 1 },
  shekere: { tune: 0, decay: 1, tone: 0.7, punch: 0.5, drive: 0, noise: 1 },
  riq: { tune: 0, decay: 1, tone: 0.7, punch: 0.7, drive: 0, noise: 0.5 },
  'conga-slap': { tune: 0, decay: 0.7, tone: 0.7, punch: 0.9, drive: 0, noise: 0.4 },
  'conga-muted': { tune: 0, decay: 0.6, tone: 0.45, punch: 0.6, drive: 0, noise: 0.2 },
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

export const SYNTH_PRESETS: Record<string, SynthPresetInfo> = {
  piano: {
    label: 'Piano',
    tags: ['chords', 'melody', 'dark', 'soft'],
    range: [45, 84],
    patch: {
      model: 'piano', wave1: 'triangle', cutoff: 18000, attack: 0.001, decay: 3, sustain: 1, release: 0.35, gain: -3,
    },
  },
  epiano: {
    label: 'Piano électrique',
    tags: ['chords', 'soul', 'lofi', 'rnb', 'jazz'],
    range: [45, 84],
    patch: {
      model: 'epiano', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 3, sustain: 1, release: 0.45, gain: -3,
    },
  },
  bells: {
    label: 'Cloches',
    tags: ['melody', 'trap', 'dark', 'bright'],
    range: [64, 96],
    patch: {
      model: 'bell', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 3, sustain: 1, release: 1.2, gain: -7,
    },
  },
  musicbox: {
    label: 'Boîte à musique',
    tags: ['melody', 'plugg', 'cute'],
    range: [69, 100],
    patch: {
      model: 'musicbox', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 2, sustain: 1, release: 0.8, gain: -6,
    },
  },
  pluck: {
    label: 'Pluck',
    tags: ['melody', 'chords', 'afro', 'house', 'reggaeton'],
    range: [52, 88],
    patch: {
      wave1: 'sawtooth', unison: 3, spread: 10, cutoff: 380, reso: 2, envAmt: 4.2,
      fDecay: 0.17, fSustain: 0, attack: 0.002, decay: 0.42, sustain: 0, release: 0.22, gain: -8,
    },
  },
  guitar: {
    label: 'Guitare',
    tags: ['melody', 'chords', 'afro', 'highlife'],
    range: [48, 84],
    patch: {
      model: 'guitar', wave1: 'sawtooth', cutoff: 18000, attack: 0.001, decay: 3, sustain: 1, release: 0.25, gain: -4,
    },
  },
  marimba: {
    label: 'Marimba',
    tags: ['melody', 'afro', 'amapiano', 'bright'],
    range: [57, 93],
    patch: {
      model: 'marimba', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 2, sustain: 1, release: 0.4, gain: -4,
    },
  },
  kalimba: {
    label: 'Kalimba',
    tags: ['melody', 'afro', 'lofi', 'chill'],
    range: [60, 96],
    patch: {
      model: 'kalimba', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 2, sustain: 1, release: 0.5, gain: -5,
    },
  },
  harp: {
    label: 'Harpe',
    tags: ['melody', 'dreamy', 'cinematic', 'soft'],
    range: [48, 91],
    patch: {
      model: 'harp', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 4, sustain: 1, release: 0.9, gain: -5,
    },
  },
  pad: {
    label: 'Nappe',
    tags: ['pad', 'chords', 'ambient', 'rnb', 'dnb'],
    range: [48, 79],
    patch: {
      wave1: 'sawtooth', unison: 5, spread: 16, wave2: 'triangle', oct2: 1, mix2: 0.3,
      cutoff: 2100, reso: 0.5, attack: 0.65, decay: 1, sustain: 0.85, release: 1.3, gain: -12,
    },
  },
  strings: {
    label: 'Cordes',
    tags: ['pad', 'chords', 'melody', 'drill', 'dark', 'epic', 'cinematic'],
    range: [48, 88],
    patch: {
      timbre: 'strings', wave1: 'sawtooth', unison: 3, spread: 10, noise: 0.015, cutoff: 9000, reso: 0.5,
      attack: 0.28, decay: 0.8, sustain: 0.9, release: 0.7, vibRate: 5.5, vibDepth: 9, gain: -9,
    },
  },
  choir: {
    label: 'Chœur « ah »',
    tags: ['pad', 'counter', 'drill', 'dark', 'epic', 'gospel'],
    range: [52, 79],
    patch: {
      timbre: 'choir-ah', wave1: 'sawtooth', unison: 4, spread: 14, noise: 0.01, cutoff: 7000, reso: 0.5,
      attack: 0.38, decay: 1, sustain: 0.9, release: 0.9, vibRate: 5, vibDepth: 8, gain: -3,
    },
  },
  lead: {
    label: 'Lead',
    tags: ['melody', 'rage', 'pop', 'bright'],
    range: [60, 91],
    patch: {
      wave1: 'square', wave2: 'sawtooth', mix2: 0.5, detune2: 9, mono: true, glide: 0.05,
      cutoff: 3600, envAmt: 1, fDecay: 0.25, fSustain: 0.6, sustain: 0.8, release: 0.15,
      vibRate: 5.5, vibDepth: 14, gain: -11,
    },
  },
  supersaw: {
    label: 'Supersaw',
    tags: ['melody', 'chords', 'rage', 'edm', 'bright'],
    range: [55, 91],
    patch: {
      wave1: 'sawtooth', unison: 7, spread: 32, cutoff: 9000, attack: 0.004, decay: 0.25,
      sustain: 0.8, release: 0.25, gain: -14,
    },
  },
  organ: {
    label: 'Orgue gospel',
    tags: ['chords', 'house', 'gospel', 'ukg', 'soul'],
    range: [48, 84],
    patch: {
      timbre: 'organ-gospel', wave1: 'sine', cutoff: 12000, attack: 0.004, decay: 0.1, sustain: 1, release: 0.08,
      vibRate: 6.7, vibDepth: 5, gain: -7,
    },
  },
  flute: {
    label: 'Flûte',
    tags: ['melody', 'trap', 'drill', 'chill', 'soft'],
    range: [62, 96],
    patch: {
      timbre: 'flute', wave1: 'sine', noise: 0.07, cutoff: 7000, mono: true, glide: 0.04,
      attack: 0.06, decay: 0.3, sustain: 0.85, release: 0.22, vibRate: 5.2, vibDepth: 12, gain: -5,
    },
  },
  brass: {
    label: 'Trompette',
    tags: ['chords', 'melody', 'epic', 'drill', 'afro', 'reggaeton'],
    range: [52, 86],
    patch: {
      timbre: 'brass', wave1: 'sawtooth', unison: 2, spread: 7, cutoff: 1500, reso: 0.7, envAmt: 2,
      fAttack: 0.05, fDecay: 0.3, fSustain: 0.6, attack: 0.035, decay: 0.4, sustain: 0.8, release: 0.18,
      vibRate: 5.3, vibDepth: 6, gain: -8,
    },
  },
  jazzorgan: {
    label: 'Orgue jazz',
    tags: ['chords', 'soul', 'jazz', 'lofi', 'boombap'],
    range: [48, 84],
    patch: {
      timbre: 'organ-jazz', wave1: 'sine', cutoff: 9000, attack: 0.004, decay: 0.1, sustain: 1, release: 0.1,
      vibRate: 6.7, vibDepth: 8, gain: -6,
    },
  },
  houseorgan: {
    label: 'Orgue house',
    tags: ['chords', 'house', 'ukg', 'bright'],
    range: [48, 84],
    patch: {
      timbre: 'organ-house', wave1: 'sine', cutoff: 14000, attack: 0.002, decay: 0.25, sustain: 0.6, release: 0.06, gain: -8,
    },
  },
  cello: {
    label: 'Violoncelle',
    tags: ['counter', 'chords', 'dark', 'drill', 'cinematic'],
    range: [36, 72],
    patch: {
      timbre: 'cello', wave1: 'sawtooth', unison: 2, spread: 8, noise: 0.015, cutoff: 6000, reso: 0.5,
      attack: 0.16, decay: 0.8, sustain: 0.9, release: 0.6, vibRate: 5.2, vibDepth: 10, gain: -7,
    },
  },
  horns: {
    label: 'Cors',
    tags: ['chords', 'counter', 'epic', 'cinematic', 'dark'],
    range: [41, 77],
    patch: {
      timbre: 'horn', wave1: 'sawtooth', unison: 2, spread: 9, cutoff: 2200, envAmt: 1.2, fAttack: 0.12, fDecay: 0.4, fSustain: 0.7,
      attack: 0.09, decay: 0.5, sustain: 0.85, release: 0.3, vibRate: 5, vibDepth: 4, gain: -7,
    },
  },
  sax: {
    label: 'Saxophone',
    tags: ['melody', 'soul', 'jazz', 'rnb', 'afro', 'lofi'],
    range: [49, 82],
    patch: {
      timbre: 'sax', wave1: 'sawtooth', noise: 0.035, cutoff: 5200, reso: 0.6, envAmt: 0.8, fAttack: 0.04, fDecay: 0.3, fSustain: 0.7,
      mono: true, glide: 0.05, attack: 0.03, decay: 0.3, sustain: 0.85, release: 0.15, vibRate: 5, vibDepth: 11, gain: -7,
    },
  },
  clarinet: {
    label: 'Clarinette',
    tags: ['melody', 'counter', 'soft', 'jazz', 'cinematic'],
    range: [50, 89],
    patch: {
      timbre: 'clarinet', wave1: 'sawtooth', noise: 0.02, cutoff: 6000, mono: true, glide: 0.04,
      attack: 0.04, decay: 0.3, sustain: 0.9, release: 0.16, vibRate: 4.8, vibDepth: 5, gain: -6,
    },
  },
  choiroo: {
    label: 'Chœur « ou »',
    tags: ['pad', 'counter', 'dark', 'ambient', 'soft'],
    range: [52, 79],
    patch: {
      timbre: 'choir-oo', wave1: 'sawtooth', unison: 4, spread: 12, noise: 0.008, cutoff: 5000,
      attack: 0.45, decay: 1, sustain: 0.9, release: 1, vibRate: 4.6, vibDepth: 7, gain: -3,
    },
  },
  accordion: {
    label: 'Accordéon',
    tags: ['chords', 'melody', 'latin', 'happy'],
    range: [53, 89],
    patch: {
      timbre: 'accordion', wave1: 'sawtooth', unison: 2, spread: 14, cutoff: 7000,
      attack: 0.03, decay: 0.2, sustain: 0.9, release: 0.12, gain: -9,
    },
  },
  harmonica: {
    label: 'Harmonica',
    tags: ['melody', 'soul', 'blues', 'country'],
    range: [60, 89],
    patch: {
      timbre: 'harmonica', wave1: 'sawtooth', noise: 0.03, cutoff: 7000, mono: true, glide: 0.07,
      attack: 0.025, decay: 0.3, sustain: 0.85, release: 0.12, vibRate: 5.6, vibDepth: 18, gain: -8,
    },
  },
  whistle: {
    label: 'Sifflement',
    tags: ['melody', 'drill', 'phonk', 'trap', 'dark'],
    range: [72, 100],
    patch: {
      timbre: 'whistle', wave1: 'sine', noise: 0.04, cutoff: 9000, mono: true, glide: 0.07,
      attack: 0.05, decay: 0.3, sustain: 0.9, release: 0.18, vibRate: 6, vibDepth: 22, gain: -6,
    },
  },
  wurli: {
    label: 'Wurlitzer',
    tags: ['chords', 'soul', 'rnb', 'lofi', 'boombap'],
    range: [45, 84],
    patch: { model: 'wurli', wave1: 'sine', cutoff: 14000, attack: 0.001, decay: 3, sustain: 1, release: 0.35, gain: -4 },
  },
  celesta: {
    label: 'Célesta',
    tags: ['melody', 'dreamy', 'dark', 'lofi', 'plugg'],
    range: [60, 96],
    patch: { model: 'celesta', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 2, sustain: 1, release: 0.9, gain: -6 },
  },
  vibraphone: {
    label: 'Vibraphone',
    tags: ['melody', 'chords', 'jazz', 'lofi', 'boombap', 'soft'],
    range: [53, 89],
    patch: { model: 'vibraphone', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 4, sustain: 1, release: 1, gain: -5 },
  },
  steelpan: {
    label: 'Steelpan',
    tags: ['melody', 'afro', 'dancehall', 'happy', 'bright'],
    range: [57, 89],
    patch: { model: 'steelpan', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 2, sustain: 1, release: 0.6, gain: -5 },
  },
  nylon: {
    label: 'Guitare nylon',
    tags: ['melody', 'chords', 'latin', 'reggaeton', 'trap', 'sad', 'rnb'],
    range: [45, 81],
    patch: { model: 'nylon', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 3, sustain: 1, release: 0.3, gain: -4 },
  },
  eguitar: {
    label: 'Guitare électrique',
    tags: ['melody', 'chords', 'afro', 'highlife', 'rnb', 'soul'],
    range: [45, 84],
    patch: { model: 'eguitar', wave1: 'sine', cutoff: 16000, attack: 0.001, decay: 3, sustain: 1, release: 0.25, gain: -5 },
  },
  koto: {
    label: 'Koto',
    tags: ['melody', 'trap', 'drill', 'dark', 'asian'],
    range: [55, 88],
    patch: { model: 'koto', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 2, sustain: 1, release: 0.4, gain: -5 },
  },
  harpsichord: {
    label: 'Clavecin',
    tags: ['melody', 'chords', 'dark', 'baroque', 'trap'],
    range: [48, 88],
    patch: { model: 'harpsichord', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 2, sustain: 1, release: 0.25, gain: -6 },
  },
  clav: {
    label: 'Clavinet',
    tags: ['chords', 'melody', 'funk', 'soul', 'bright'],
    range: [48, 84],
    patch: { model: 'clav', wave1: 'sine', cutoff: 16000, attack: 0.001, decay: 1, sustain: 1, release: 0.12, gain: -6 },
  },
  pizzicato: {
    label: 'Cordes pizzicato',
    tags: ['melody', 'counter', 'drill', 'trap', 'dark'],
    range: [55, 91],
    patch: { model: 'pizzicato', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 1, sustain: 1, release: 0.2, gain: -5 },
  },
  squarelead: {
    label: 'Lead carré (8 bits)',
    tags: ['melody', 'rage', 'plugg', 'bright', 'jersey'],
    range: [60, 96],
    patch: {
      wave1: 'square', mono: true, glide: 0.03, cutoff: 7000, attack: 0.002, decay: 0.2, sustain: 0.75, release: 0.08,
      vibRate: 6, vibDepth: 10, gain: -13,
    },
  },
  sawlead: {
    label: 'Lead scie résonant',
    tags: ['melody', 'rage', 'edm', 'dnb', 'jersey', 'bright'],
    range: [57, 93],
    patch: {
      wave1: 'sawtooth', unison: 3, spread: 24, cutoff: 700, reso: 7, envAmt: 3.6, fAttack: 0.002, fDecay: 0.22, fSustain: 0.35,
      mono: true, glide: 0.05, attack: 0.003, decay: 0.3, sustain: 0.8, release: 0.15, gain: -14,
    },
  },
  glasspad: {
    label: 'Nappe de verre',
    tags: ['pad', 'ambient', 'dreamy', 'rnb', 'plugg'],
    range: [52, 84],
    patch: {
      wave1: 'sine', fm: 1.4, fmRatio: 3.5, fmDecay: 1.5, unison: 3, spread: 9, cutoff: 9000,
      attack: 0.35, decay: 1.2, sustain: 0.8, release: 1.4, gain: -9,
    },
  },
  darkpad: {
    label: 'Nappe sombre',
    tags: ['pad', 'dark', 'drill', 'trap', 'ambient'],
    range: [43, 76],
    patch: {
      wave1: 'sawtooth', unison: 5, spread: 22, sub: 0.3, cutoff: 750, reso: 0.8,
      attack: 0.9, decay: 1, sustain: 0.9, release: 1.6, gain: -10,
    },
  },
  synthkeys: {
    label: 'Synth keys',
    tags: ['chords', 'pop', 'plugg', 'bright'],
    range: [48, 88],
    patch: {
      wave1: 'square', wave2: 'sawtooth', mix2: 0.5, detune2: 6, cutoff: 2500, envAmt: 1.6,
      fDecay: 0.35, fSustain: 0.35, attack: 0.003, decay: 0.6, sustain: 0.4, release: 0.3, gain: -11,
    },
  },
  // --- banque monde vague 4 : modèles physiques, presets branchés
  // palettes/blueprints/agents (voir direction.ts, worldDeep.ts, sounds.ts)
  oud: { label: 'Oud', tags: ['melody', 'counter', 'maqam', 'world', 'soft'], range: [45, 79], patch: { model: 'oud', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 3, sustain: 1, release: 0.35, gain: -4 } },
  qanun: { label: 'Qanun', tags: ['melody', 'arp', 'maqam', 'world', 'bright'], range: [55, 88], patch: { model: 'qanun', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 2, sustain: 1, release: 0.3, gain: -6 } },
  sitar: { label: 'Sitar', tags: ['melody', 'raga', 'world', 'bright'], range: [48, 84], patch: { model: 'sitar', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 3, sustain: 1, release: 0.5, gain: -5 } },
  tanpura: { label: 'Tanpura (bourdon)', tags: ['pad', 'chords', 'raga', 'world', 'drone'], range: [40, 64], patch: { model: 'tanpura', wave1: 'sine', cutoff: 12000, attack: 0.01, decay: 5, sustain: 1, release: 1.2, gain: -8 } },
  kora: { label: 'Kora', tags: ['melody', 'arp', 'afro', 'world', 'soft'], range: [48, 84], patch: { model: 'kora', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 3, sustain: 1, release: 0.5, gain: -5 } },
  ngoni: { label: 'Ngoni', tags: ['melody', 'counter', 'afro', 'world'], range: [48, 81], patch: { model: 'ngoni', wave1: 'sine', cutoff: 16000, attack: 0.001, decay: 2, sustain: 1, release: 0.25, gain: -5 } },
  guzheng: { label: 'Guzheng', tags: ['melody', 'arp', 'world', 'bright', 'dreamy'], range: [50, 88], patch: { model: 'guzheng', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 3, sustain: 1, release: 0.6, gain: -6 } },
  balafon: { label: 'Balafon', tags: ['melody', 'afro', 'world', 'bright'], range: [53, 89], patch: { model: 'balafon', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 2, sustain: 1, release: 0.35, gain: -5 } },
  mbira: { label: 'Mbira', tags: ['melody', 'arp', 'afro', 'world', 'chill'], range: [57, 91], patch: { model: 'mbira', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 2, sustain: 1, release: 0.5, gain: -6 } },
  saron: { label: 'Saron (gamelan)', tags: ['melody', 'counter', 'gamelan', 'world'], range: [55, 88], patch: { model: 'saron', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 2, sustain: 1, release: 0.5, gain: -6 } },
  gender: { label: 'Gender (gamelan)', tags: ['counter', 'pad', 'gamelan', 'world', 'soft'], range: [50, 84], patch: { model: 'gender', wave1: 'sine', cutoff: 16000, attack: 0.001, decay: 4, sustain: 1, release: 0.9, gain: -7 } },
  gong: { label: 'Gong', tags: ['fx', 'counter', 'gamelan', 'world', 'dark', 'epic'], range: [36, 64], patch: { model: 'gong', wave1: 'sine', cutoff: 12000, attack: 0.005, decay: 5, sustain: 1, release: 1.6, gain: -6 } },
  handpan: { label: 'Handpan', tags: ['melody', 'chords', 'world', 'chill', 'dreamy'], range: [50, 82], patch: { model: 'handpan', wave1: 'sine', cutoff: 16000, attack: 0.001, decay: 3, sustain: 1, release: 0.8, gain: -5 } },
  xylophone: { label: 'Xylophone', tags: ['melody', 'bright', 'happy', 'world'], range: [60, 96], patch: { model: 'xylophone', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 1, sustain: 1, release: 0.25, gain: -6 } },
  glockenspiel: { label: 'Glockenspiel', tags: ['melody', 'arp', 'bright', 'dreamy'], range: [72, 103], patch: { model: 'glockenspiel', wave1: 'sine', cutoff: 18000, attack: 0.001, decay: 2, sustain: 1, release: 0.7, gain: -8 } },
  tubular: { label: 'Cloches tubulaires', tags: ['melody', 'counter', 'epic', 'cinematic', 'dark'], range: [48, 84], patch: { model: 'tubular', wave1: 'sine', cutoff: 16000, attack: 0.001, decay: 4, sustain: 1, release: 1.2, gain: -7 } },
  organfull: { label: 'Orgue plein', tags: ['chords', 'pad', 'gospel', 'epic'], range: [41, 84], patch: { timbre: 'organ-full', wave1: 'sine', cutoff: 14000, attack: 0.004, decay: 0.1, sustain: 1, release: 0.1, vibRate: 6.7, vibDepth: 6, gain: -8 } },
  choirmorph: { label: 'Chœur morphing', tags: ['pad', 'counter', 'epic', 'ambient', 'gospel'], range: [50, 79], patch: { timbre: 'choir-ah', morph: 0.65, wave1: 'sawtooth', unison: 4, spread: 13, noise: 0.01, cutoff: 7500, attack: 0.4, decay: 1, sustain: 0.9, release: 1, vibRate: 4.9, vibDepth: 8, gain: -3 } },
  stringmachine: { label: 'String machine', tags: ['pad', 'chords', 'retro', 'disco', 'dreamy'], range: [45, 84], patch: { timbre: 'string-machine', wave1: 'sawtooth', unison: 5, spread: 18, cutoff: 8500, attack: 0.18, decay: 0.8, sustain: 0.9, release: 0.8, vibRate: 5.8, vibDepth: 7, gain: -10 } },
  supersawcurve: { label: 'Supersaw courbe', tags: ['melody', 'chords', 'edm', 'rage', 'bright'], range: [55, 91], patch: { wave1: 'sawtooth', unison: 7, spread: 36, cutoff: 900, reso: 2.2, envAmt: 3.4, fAttack: 0.004, fDecay: 0.28, fSustain: 0.55, attack: 0.004, decay: 0.3, sustain: 0.82, release: 0.28, gain: -14 } },
  fmkeys: { label: 'FM keys', tags: ['chords', 'melody', 'rnb', 'pop', 'bright'], range: [48, 88], patch: { wave1: 'sine', fm: 2.6, fmRatio: 3.01, fmDecay: 0.5, cutoff: 12000, attack: 0.002, decay: 0.9, sustain: 0.35, release: 0.4, gain: -7 } },
};

export function synthPreset(name: string, over: Partial<SynthPatch> = {}): SynthPatch {
  const p = SYNTH_PRESETS[name] ?? SYNTH_PRESETS.piano;
  return { ...SYNTH_BASE, ...p.patch, preset: SYNTH_PRESETS[name] ? name : 'piano', ...over };
}

export interface BassPresetInfo {
  label: string;
  patch: BassPatch;
}

export const BASS_PRESETS: Record<string, BassPresetInfo> = {
  '808': {
    label: '808',
    patch: { preset: '808', type: '808', decay: 1.5, punch: 0.5, drive: 0.22, glide: 0.08, tone: 0.55, gain: -3 },
  },
  '808dist': {
    label: '808 saturée',
    patch: { preset: '808dist', type: '808', decay: 1.7, punch: 0.6, drive: 0.75, glide: 0.09, tone: 0.7, gain: -6 },
  },
  sub: {
    label: 'Sub',
    patch: { preset: 'sub', type: 'sub', decay: 0, punch: 0, drive: 0.05, glide: 0.04, tone: 0.3, gain: -3 },
  },
  reese: {
    label: 'Reese',
    patch: { preset: 'reese', type: 'reese', decay: 0, punch: 0, drive: 0.35, glide: 0.05, tone: 0.45, gain: -9 },
  },
  synthbass: {
    label: 'Synth bass',
    patch: { preset: 'synthbass', type: 'synth', decay: 0.3, punch: 0.2, drive: 0.15, glide: 0.03, tone: 0.45, gain: -6 },
  },
  logdrum: {
    label: 'Log drum',
    patch: { preset: 'logdrum', type: 'log', decay: 0.45, punch: 0.7, drive: 0.25, glide: 0.06, tone: 0.55, gain: -4 },
  },
  finger: {
    label: 'Basse électrique',
    patch: { preset: 'finger', type: 'finger', decay: 0.8, punch: 0.4, drive: 0.25, glide: 0.04, tone: 0.5, gain: -4 },
  },
  slapfunk: {
    label: 'Basse électrique claquée',
    patch: { preset: 'slapfunk', type: 'finger', decay: 0.5, punch: 0.8, drive: 0.45, glide: 0.03, tone: 0.85, gain: -5 },
  },
  moog: {
    label: 'Basse analogique',
    patch: { preset: 'moog', type: 'moog', decay: 0.35, punch: 0.4, drive: 0.2, glide: 0.04, tone: 0.45, gain: -6 },
  },
  acid: {
    label: 'Basse acide',
    patch: { preset: 'acid', type: 'acid', decay: 0.3, punch: 0.6, drive: 0.35, glide: 0.07, tone: 0.5, gain: -9 },
  },
  '808punch': {
    label: '808 courte et sèche',
    patch: { preset: '808punch', type: '808', decay: 0.7, punch: 0.85, drive: 0.4, glide: 0.06, tone: 0.75, gain: -4 },
  },
  '808deep': {
    label: '808 profonde',
    patch: { preset: '808deep', type: '808', decay: 2.4, punch: 0.3, drive: 0.12, glide: 0.11, tone: 0.35, gain: -3 },
  },
  upright: {
    label: 'Contrebasse',
    patch: { preset: 'upright', type: 'upright', decay: 0.7, punch: 0.25, drive: 0.05, glide: 0.02, tone: 0.35, gain: -3 },
  },
  pickbass: { label: 'Basse au médiator', patch: { preset: 'pickbass', type: 'pick', decay: 0.55, punch: 0.75, drive: 0.3, glide: 0.02, tone: 0.8, gain: -5 } },
  mutedbass: { label: 'Basse mutée', patch: { preset: 'mutedbass', type: 'muted', decay: 0.28, punch: 0.6, drive: 0.15, glide: 0.02, tone: 0.45, gain: -4 } },
  logfm: { label: 'Log drum FM', patch: { preset: 'logfm', type: 'logfm', decay: 0.5, punch: 0.7, drive: 0.2, glide: 0.06, tone: 0.6, gain: -4 } },
  '808par': { label: '808 saturation parallèle', patch: { preset: '808par', type: '808par', decay: 1.6, punch: 0.55, drive: 0.65, glide: 0.08, tone: 0.6, gain: -4 } },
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
