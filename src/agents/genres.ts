// What the crew knows about each style. Drum patterns use one character per
// sixteenth: X accent, x hit, o soft (ghost), . rest. 16 characters = one bar.

import type { ChordSpec } from '../core/theory';
import type { DrumSound, DrumType, ScaleName, SectionFx, TrackRole } from '../core/types';

/**
 * The fifteen styles. Every table keyed by style is typed
 * `Record<GenreId, ...>` (or `Partial<Record<GenreId, ...>>` when a style
 * deliberately falls back to a default), so adding a style here makes the
 * compiler list every table that still owes it an entry instead of letting
 * it degrade silently (audit A1). The ids that arrive from outside (a brief,
 * an imported project) stay plain strings and go through `genreById` /
 * `isGenreId` at the boundary.
 */
export const GENRE_IDS = [
  'trap', 'drill', 'boombap', 'lofi', 'rnb', 'afrobeats', 'amapiano', 'afrotrap',
  'reggaeton', 'house', 'ukg', 'dnb', 'jerseyclub', 'phonk', 'rage',
] as const;
export type GenreId = (typeof GENRE_IDS)[number];

export function isGenreId(id: string | undefined): id is GenreId {
  return id !== undefined && (GENRE_IDS as readonly string[]).includes(id);
}

export type ChordRhythm = 'sustain' | 'stabs' | 'arp' | 'comp' | 'strum' | 'pulse' | 'syncopated';
export type MelodyStyle = 'hook' | 'arp' | 'sparse' | 'riff';
export type BassStyle = '808' | 'drill808' | 'walking' | 'offbeat' | 'dembow' | 'afro' | 'log' | 'reese' | 'garage';
export type RollKind = '32' | '24t' | '48' | '64';
export type DigStyle = 'soul' | 'jazz' | 'gospel' | 'orchestral' | 'dreamy' | 'choir' | 'break';

export interface DrumSpec {
  role: TrackRole;
  type: DrumType;
  name?: string;
  patterns: string[];
  /** chance this voice is in the kit (default 1) */
  presence?: number;
  sound?: Partial<DrumSound>;
  /** humanize: velocities follow the beat (hats) */
  accentByBeat?: boolean;
}

export interface Progression {
  chords: ChordSpec[];
  weight: number;
  /** the mode the template was written for; unset = works in both */
  family?: 'major' | 'minor';
}

export interface SectionTemplate {
  name: string;
  bars: number;
  pattern: 'A' | 'B';
  mute: TrackRole[];
  fx?: SectionFx;
}

export interface GenreProfile {
  id: GenreId;
  name: string;
  description: string;
  bpm: [number, number];
  swing: [number, number];
  scales: Array<[ScaleName, number]>;
  progressions: Progression[];
  /** notes per chord: 3 triads, 4 sevenths, 5 ninths */
  chordSize: [number, number];
  drums: DrumSpec[];
  /** chance per bar of a hi-hat roll */
  hatRolls: number;
  rollKinds: Array<[RollKind, number]>;
  pitchedRolls: number;
  ghostSnares: number;
  fills: number;
  /** timing looseness in steps */
  humanize: number;
  bass: { preset: string; style: BassStyle; glide: number; octaveJumps: number; low: number; high: number };
  chords: { presets: string[]; rhythm: ChordRhythm; low: number; high: number; presence: number } | null;
  melody: { presets: string[]; style: MelodyStyle; density: number; triplets: number; presence: number } | null;
  counter: { presets: string[]; presence: number } | null;
  /** chance the digger samples a record when sampling is "auto" */
  sampling: number;
  digStyles: DigStyle[];
  /**
   * Fusion genre×genre uniquement (music/fusion.ts) : presets du genre B
   * injectés dans les pools de lane du genre A, dosés par `share`
   * (part de B). Sans ce champ, la direction ne voyait que la palette
   * de la lane A : une fusion à 75 % gardait le timbre de A.
   */
  paletteBlend?: { share: number; chords: string[]; melody: string[]; counter: string[] };
  structure: SectionTemplate[];
  mix: { lufs: number; lofi: number; reverbSize: number; delaySteps: number; sidechain: number; drumDrive: number; bassDrive: number; glue: number };
  moods: string[];
}

const D: Record<string, TrackRole[]> = {
  drums: ['kick', 'snare', 'clap', 'hat', 'openhat', 'perc', 'cymbal'],
  drumsBass: ['kick', 'snare', 'clap', 'hat', 'openhat', 'perc', 'cymbal', 'bass'],
  music: ['chords', 'melody', 'counter', 'pad', 'arp', 'sample', 'chops'],
};

function hipHopSong(): SectionTemplate[] {
  return [
    { name: 'Intro', bars: 8, pattern: 'A', mute: D.drumsBass, fx: { filterSweep: true, riser: true, dropLastBeat: true } },
    { name: 'Refrain', bars: 16, pattern: 'A', mute: [], fx: { impact: true } },
    { name: 'Couplet 1', bars: 16, pattern: 'B', mute: ['counter'], fx: { dropLastBeat: true } },
    { name: 'Refrain', bars: 16, pattern: 'A', mute: [], fx: { impact: true } },
    { name: 'Couplet 2', bars: 16, pattern: 'B', mute: ['counter'], fx: {} },
    { name: 'Pont', bars: 8, pattern: 'B', mute: ['kick', 'snare', 'clap', 'openhat', 'bass'], fx: { riser: true, dropLastBeat: true } },
    { name: 'Refrain', bars: 16, pattern: 'A', mute: [], fx: { impact: true } },
    { name: 'Outro', bars: 8, pattern: 'A', mute: D.drumsBass, fx: {} },
  ];
}

function clubSong(): SectionTemplate[] {
  return [
    { name: 'Intro', bars: 16, pattern: 'B', mute: ['chords', 'melody', 'counter', 'pad', 'bass', 'sample', 'chops'], fx: {} },
    { name: 'Montée', bars: 8, pattern: 'B', mute: ['kick', 'melody'], fx: { riser: true, filterSweep: true, dropLastBeat: true } },
    { name: 'Drop', bars: 16, pattern: 'A', mute: [], fx: { impact: true } },
    { name: 'Break', bars: 8, pattern: 'B', mute: ['kick', 'snare', 'clap', 'hat', 'bass'], fx: { riser: true, dropLastBeat: true } },
    { name: 'Drop 2', bars: 16, pattern: 'A', mute: [], fx: { impact: true } },
    { name: 'Outro', bars: 16, pattern: 'B', mute: ['melody', 'counter', 'chords'], fx: {} },
  ];
}

function sampleSong(): SectionTemplate[] {
  return [
    { name: 'Intro', bars: 4, pattern: 'A', mute: D.drumsBass, fx: { dropLastBeat: true } },
    { name: 'Couplet 1', bars: 16, pattern: 'B', mute: ['counter'], fx: { impact: true } },
    { name: 'Refrain', bars: 8, pattern: 'A', mute: [], fx: {} },
    { name: 'Couplet 2', bars: 16, pattern: 'B', mute: ['counter'], fx: {} },
    { name: 'Refrain', bars: 8, pattern: 'A', mute: [], fx: {} },
    { name: 'Pont', bars: 4, pattern: 'A', mute: ['kick', 'snare', 'clap', 'bass'], fx: { dropLastBeat: true } },
    { name: 'Refrain', bars: 8, pattern: 'A', mute: [], fx: {} },
    { name: 'Outro', bars: 4, pattern: 'A', mute: D.drumsBass, fx: {} },
  ];
}

function popSong(): SectionTemplate[] {
  return [
    { name: 'Intro', bars: 8, pattern: 'B', mute: ['kick', 'snare', 'clap', 'bass', 'melody'], fx: { filterSweep: true } },
    { name: 'Couplet 1', bars: 16, pattern: 'B', mute: ['counter'], fx: {} },
    { name: 'Refrain', bars: 16, pattern: 'A', mute: [], fx: { impact: true } },
    { name: 'Couplet 2', bars: 16, pattern: 'B', mute: ['counter'], fx: { dropLastBeat: true } },
    { name: 'Refrain', bars: 16, pattern: 'A', mute: [], fx: { impact: true } },
    { name: 'Pont', bars: 8, pattern: 'B', mute: ['kick', 'snare', 'bass'], fx: { riser: true, dropLastBeat: true } },
    { name: 'Refrain', bars: 16, pattern: 'A', mute: [], fx: { impact: true } },
    { name: 'Outro', bars: 8, pattern: 'B', mute: ['melody', 'bass'], fx: {} },
  ];
}

// progressions use scale degrees 0..6 of the key (minor: 0=i 2=III 3=iv 4=v 5=VI 6=VII)
const c = (degree: number, extra: Partial<ChordSpec> = {}): ChordSpec => ({ degree, ...extra });
const V = (extra: Partial<ChordSpec> = {}): ChordSpec => ({ degree: 4, scale: 'harmonicMinor', ...extra });
const prog = (weight: number, ...chords: ChordSpec[]): Progression => ({ weight, chords });
const maj = (weight: number, ...chords: ChordSpec[]): Progression => ({ weight, chords, family: 'major' });
const min = (weight: number, ...chords: ChordSpec[]): Progression => ({ weight, chords, family: 'minor' });

export const GENRES: GenreProfile[] = [
  {
    id: 'trap',
    name: 'Trap',
    description: '808 longues et glissées, hi-hats en rolls, snare sur le 3e temps, mélodies sombres en cloches ou piano.',
    bpm: [130, 160],
    swing: [50, 54],
    scales: [['minor', 4], ['harmonicMinor', 2], ['phrygian', 1]],
    progressions: [
      prog(3, c(0), c(5), c(2), c(6)),
      prog(2, c(0), c(3), c(5), c(4)),
      prog(2, c(0), c(6), c(5), c(6)),
      prog(2, c(0), c(0), c(5), c(6)),
      prog(1, c(0), c(3), c(0), V()),
      prog(1, c(5), c(6), c(0), c(0)),
    ],
    chordSize: [3, 4],
    drums: [
      { role: 'kick', type: 'kick', patterns: ['x.........x.....x.....x...x.....', 'x......x..x.....x.........x..x..', 'x.....x.......x.x.....x...x.....', 'x..........x....x......x..x.....'], sound: { decay: 0.65 } },
      { role: 'snare', type: 'snare', patterns: ['........x...............x.......', '........x...............x.....x.'], sound: { tone: 0.65, decay: 0.9 } },
      { role: 'clap', type: 'clap', patterns: ['........x...............x.......'] },
      { role: 'hat', type: 'hat', accentByBeat: true, patterns: ['x.x.x.x.x.x.x.x.', 'xxxxxxxxxxxxxxxx', 'x.xxx.x.x.xxx.x.', 'x.x.x.xxx.x.x.xx'] },
      { role: 'openhat', type: 'openhat', presence: 0.55, patterns: ['......x.......x.', '..............x.', '......x.........'] },
      { role: 'perc', type: 'rim', name: 'Rim', presence: 0.6, patterns: ['...x......x.....', '.......x.....x..', '...x.......x..x.'] },
    ],
    hatRolls: 0.6,
    rollKinds: [['32', 4], ['24t', 3], ['48', 2], ['64', 1]],
    pitchedRolls: 0.3,
    ghostSnares: 0.1,
    fills: 0.6,
    humanize: 0.02,
    bass: { preset: '808', style: '808', glide: 0.4, octaveJumps: 0.3, low: 28, high: 43 },
    chords: { presets: ['piano', 'strings', 'pad', 'choir'], rhythm: 'sustain', low: 55, high: 76, presence: 0.8 },
    melody: { presets: ['bells', 'piano', 'flute', 'musicbox', 'pluck'], style: 'hook', density: 0.5, triplets: 0.25, presence: 1 },
    counter: { presets: ['choir', 'strings', 'pad'], presence: 0.5 },
    sampling: 0.2,
    digStyles: ['orchestral', 'soul', 'choir'],
    structure: hipHopSong(),
    mix: { lufs: -8, lofi: 0, reverbSize: 2.2, delaySteps: 3, sidechain: 0.15, drumDrive: 0.15, bassDrive: 0.3, glue: 0.35 },
    moods: ['sombre', 'mélancolique', 'agressif', 'épique'],
  },
  {
    id: 'drill',
    name: 'Drill',
    description: '808 qui glissent sans arrêt, hi-hats en triolets, snares décalés, cordes et chœurs sombres.',
    bpm: [138, 146],
    swing: [50, 53],
    scales: [['harmonicMinor', 4], ['minor', 3], ['phrygian', 1]],
    progressions: [
      prog(3, c(0), c(5), V(), V()),
      prog(2, c(0), c(5), c(3), V()),
      prog(2, c(0), c(0), c(5), V()),
      prog(1, c(0), c(1), V(), c(0)),
      prog(1, c(5), V(), c(0), c(0)),
      prog(1, c(0), c(6), c(5), V()),
    ],
    chordSize: [3, 3],
    drums: [
      { role: 'kick', type: 'kick', patterns: ['x.........x.............x.......', 'x......x........x..........x....', 'x.........x..x..x.......x.......'], sound: { decay: 0.8, punch: 0.7 } },
      { role: 'snare', type: 'snare', patterns: ['........x...............x.....x.', '........x..............x.....x..', '........x...............x..x....'], sound: { tone: 0.75, tune: 2, decay: 0.8 } },
      { role: 'hat', type: 'hat', accentByBeat: true, patterns: ['x..x..x.x..x..x.', 'x.x..x.x.x..x.x.', 'xx.x.x.xx.x.x.x.', 'x..x..x...x..x..'], sound: { decay: 0.8 } },
      { role: 'perc', type: 'rim', name: 'Rim', presence: 0.7, patterns: ['...x.....x...x..', '......x.......x.', '...x..x....x....'] },
      { role: 'openhat', type: 'openhat', presence: 0.3, patterns: ['..............x.'] },
    ],
    hatRolls: 0.5,
    rollKinds: [['24t', 5], ['32', 2], ['48', 2]],
    pitchedRolls: 0.15,
    ghostSnares: 0.25,
    fills: 0.5,
    humanize: 0.015,
    bass: { preset: '808', style: 'drill808', glide: 0.7, octaveJumps: 0.25, low: 28, high: 43 },
    chords: { presets: ['strings', 'choir', 'piano'], rhythm: 'sustain', low: 55, high: 74, presence: 0.7 },
    melody: { presets: ['piano', 'strings', 'bells', 'brass'], style: 'sparse', density: 0.35, triplets: 0.3, presence: 1 },
    counter: { presets: ['choir', 'strings'], presence: 0.6 },
    sampling: 0.25,
    digStyles: ['orchestral', 'choir'],
    structure: hipHopSong(),
    mix: { lufs: -8, lofi: 0, reverbSize: 2.6, delaySteps: 3, sidechain: 0.1, drumDrive: 0.2, bassDrive: 0.35, glue: 0.35 },
    moods: ['sombre', 'agressif', 'épique'],
  },
  {
    id: 'boombap',
    name: 'Boom bap',
    description: 'Le hip-hop des années 90 : batterie qui claque et swingue, sample soul ou jazz découpé, basse ronde.',
    bpm: [84, 98],
    swing: [56, 64],
    scales: [['dorian', 3], ['minor', 3], ['major', 1]],
    progressions: [
      prog(3, c(0, { size: 4 }), c(3, { size: 4 })),
      min(2, c(0), c(5), c(3), c(4)),
      min(2, c(0), c(6), c(5), c(4)),
      prog(1, c(3), c(4), c(0), c(0)),
      maj(1, c(1, { size: 4 }), c(4, { size: 4 }), c(0, { size: 4 }), c(0, { size: 4 })),
      min(1, c(1, { size: 4 }), V({ size: 4 }), c(0, { size: 4 }), c(0, { size: 4 })),
    ],
    chordSize: [4, 4],
    drums: [
      { role: 'kick', type: 'kick', patterns: ['x.........x.x...x......x..x.....', 'x......x..x.....x.......x.x.....', 'x.......x.x.....x.........x..x..', 'x.........xx....x.....x...x.....'], sound: { decay: 1.2, punch: 0.7, drive: 0.35, tone: 0.6 } },
      { role: 'snare', type: 'snare', patterns: ['....x.......x...', '....x.......x..o', '....x..o....x...'], sound: { decay: 1.1, drive: 0.35, tone: 0.5, noise: 0.55 } },
      { role: 'hat', type: 'hat', accentByBeat: true, patterns: ['x.x.x.x.x.x.x.x.', 'x.x.x.x.x.x.x.xx', 'xxxxxxxxxxxxxxxx'], sound: { tone: 0.5, decay: 1.3 } },
      { role: 'openhat', type: 'openhat', presence: 0.4, patterns: ['..............x.', '......x.........'] },
      { role: 'perc', type: 'tom', name: 'Tom', presence: 0.25, patterns: ['..............xo'] },
    ],
    hatRolls: 0,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0.5,
    fills: 0.5,
    humanize: 0.06,
    bass: { preset: 'upright', style: 'walking', glide: 0.05, octaveJumps: 0.15, low: 33, high: 50 },
    chords: { presets: ['epiano', 'piano', 'organ'], rhythm: 'comp', low: 53, high: 74, presence: 0.6 },
    melody: { presets: ['epiano', 'flute', 'piano', 'brass'], style: 'hook', density: 0.35, triplets: 0.1, presence: 0.6 },
    counter: { presets: ['strings', 'pad'], presence: 0.3 },
    sampling: 0.8,
    digStyles: ['soul', 'jazz', 'gospel', 'break'],
    structure: sampleSong(),
    mix: { lufs: -9.5, lofi: 0.2, reverbSize: 1.4, delaySteps: 3, sidechain: 0, drumDrive: 0.35, bassDrive: 0.1, glue: 0.45 },
    moods: ['mélancolique', 'chill', 'sombre', 'joyeux'],
  },
  {
    id: 'lofi',
    name: 'Lo-fi',
    description: 'Accords jazzy au piano électrique, batterie feutrée et paresseuse, craquements de vinyle, ambiance pour réviser.',
    bpm: [70, 88],
    swing: [58, 66],
    scales: [['major', 3], ['dorian', 3], ['minor', 1], ['lydian', 1]],
    progressions: [
      maj(3, c(1, { size: 4 }), c(4, { size: 4 }), c(0, { size: 4 }), c(0, { size: 4 })),
      maj(2, c(3, { size: 4 }), c(2, { size: 4 }), c(1, { size: 4 }), c(0, { size: 4 })),
      maj(2, c(0, { size: 4 }), c(5, { size: 4 }), c(1, { size: 4 }), c(4, { size: 4 })),
      maj(2, c(3, { size: 4 }), c(4, { size: 4 }), c(2, { size: 4 }), c(5, { size: 4 })),
      min(3, c(0, { size: 4 }), c(3, { size: 4 }), c(6, { size: 4 }), c(2, { size: 4 })),
      min(2, c(0, { size: 4 }), c(3, { size: 4 })),
      min(2, c(5, { size: 4 }), c(6, { size: 4 }), c(0, { size: 4 }), c(0, { size: 4 })),
    ],
    chordSize: [4, 5],
    drums: [
      { role: 'kick', type: 'kick', patterns: ['x......x..x.....x.........x.....', 'x.......x.x.....x.......x.......', 'x...x.....x.....x.........x..x..'], sound: { decay: 1.1, punch: 0.35, tone: 0.35, drive: 0.25 } },
      { role: 'snare', type: 'rim', name: 'Rim', patterns: ['....x.......x...', '....x.......x..o'], sound: { tone: 0.45, decay: 1.1 } },
      { role: 'hat', type: 'hat', accentByBeat: true, patterns: ['x.x.x.x.x.x.x.x.', 'x.xxx.x.x.xxx.x.'], sound: { tone: 0.35, decay: 1.4, noise: 0.8 } },
      { role: 'perc', type: 'shaker', name: 'Shaker', presence: 0.5, patterns: ['oooooooooooooooo', '..o...o...o...o.'] },
    ],
    hatRolls: 0,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0.3,
    fills: 0.2,
    humanize: 0.09,
    bass: { preset: 'upright', style: 'walking', glide: 0.05, octaveJumps: 0.1, low: 33, high: 50 },
    chords: { presets: ['epiano', 'piano'], rhythm: 'comp', low: 52, high: 74, presence: 1 },
    melody: { presets: ['flute', 'kalimba', 'musicbox', 'epiano'], style: 'sparse', density: 0.3, triplets: 0.15, presence: 0.7 },
    counter: { presets: ['pad'], presence: 0.4 },
    sampling: 0.35,
    digStyles: ['jazz', 'soul', 'dreamy'],
    structure: sampleSong(),
    mix: { lufs: -13, lofi: 0.55, reverbSize: 1.8, delaySteps: 6, sidechain: 0.1, drumDrive: 0.2, bassDrive: 0, glue: 0.4 },
    moods: ['chill', 'mélancolique', 'planant', 'romantique'],
  },
  {
    id: 'rnb',
    name: 'R&B / Trap soul',
    description: 'Accords riches (septièmes, neuvièmes), snaps, 808 douce, ambiance nocturne et sensuelle.',
    bpm: [120, 150],
    swing: [52, 58],
    scales: [['dorian', 3], ['minor', 2], ['major', 2]],
    progressions: [
      maj(3, c(3, { size: 4 }), c(4, { size: 4 }), c(2, { size: 4 }), c(5, { size: 4 })),
      prog(2, c(0, { size: 4 }), c(3, { size: 4 })),
      maj(2, c(5, { size: 4 }), c(3, { size: 4 }), c(0, { size: 4 }), c(4, { size: 4 })),
      maj(1, c(1, { size: 4 }), c(4, { size: 4 }), c(0, { size: 4 }), c(5, { size: 4 })),
      min(3, c(0, { size: 4 }), c(3, { size: 4 }), c(6, { size: 4 }), c(2, { size: 4 })),
      min(2, c(5, { size: 4 }), c(6, { size: 4 }), c(0, { size: 4 }), c(0, { size: 4 })),
    ],
    chordSize: [4, 5],
    drums: [
      { role: 'kick', type: 'kick', patterns: ['x.........x.............x.......', 'x......x..........x.....x.......', 'x.........x..x..........x..x....'], sound: { decay: 0.9, tone: 0.4 } },
      { role: 'clap', type: 'snap', name: 'Snap', patterns: ['........x...............x.......'] },
      { role: 'hat', type: 'hat', accentByBeat: true, patterns: ['x.x.x.x.x.x.x.x.', 'x...x.x.x...x.x.', 'x.x.x.x.xxx.x.x.'], sound: { tone: 0.55 } },
      { role: 'openhat', type: 'openhat', presence: 0.35, patterns: ['..............x.'] },
      { role: 'perc', type: 'rim', name: 'Rim', presence: 0.4, patterns: ['.......x......x.'] },
    ],
    hatRolls: 0.35,
    rollKinds: [['32', 3], ['24t', 3]],
    pitchedRolls: 0.1,
    ghostSnares: 0.1,
    fills: 0.3,
    humanize: 0.025,
    bass: { preset: '808', style: '808', glide: 0.35, octaveJumps: 0.2, low: 28, high: 43 },
    chords: { presets: ['epiano', 'pad', 'synthkeys'], rhythm: 'sustain', low: 52, high: 76, presence: 1 },
    melody: { presets: ['epiano', 'flute', 'bells', 'pluck'], style: 'sparse', density: 0.35, triplets: 0.2, presence: 0.7 },
    counter: { presets: ['pad', 'strings'], presence: 0.4 },
    sampling: 0.25,
    digStyles: ['soul', 'dreamy', 'choir'],
    structure: popSong(),
    mix: { lufs: -10, lofi: 0.05, reverbSize: 2.8, delaySteps: 3, sidechain: 0.15, drumDrive: 0.1, bassDrive: 0.15, glue: 0.3 },
    moods: ['romantique', 'planant', 'mélancolique', 'chill'],
  },
  {
    id: 'afrobeats',
    name: 'Afrobeats',
    description: 'Groove chaloupé en 3-3-2, shakers, congas, guitare ou marimba, accords lumineux.',
    bpm: [98, 112],
    swing: [52, 57],
    scales: [['major', 4], ['mixolydian', 1], ['minor', 2], ['dorian', 1]],
    progressions: [
      maj(3, c(0), c(4), c(5), c(3)),
      maj(2, c(5), c(3), c(0), c(4)),
      maj(2, c(1, { size: 4 }), c(4), c(0), c(0)),
      maj(1, c(3), c(4), c(5), c(5)),
      min(3, c(0), c(5), c(6), c(6)),
      min(2, c(0), c(3), c(6), c(2)),
      min(2, c(5), c(6), c(0), c(0)),
    ],
    chordSize: [3, 4],
    drums: [
      { role: 'kick', type: 'kick', patterns: ['x..x...x..x.....', 'x......x..x..x..', 'x..x..x...x.....', 'x..x...x..x...x.'], sound: { decay: 0.55, punch: 0.6 } },
      { role: 'clap', type: 'clap', patterns: ['....x.......x...', '....x.......x..x'] },
      { role: 'snare', type: 'rim', name: 'Rim', patterns: ['..x..x....x..x..', '...x..x....x..x.', '..x...x...x..x..'] },
      { role: 'hat', type: 'shaker', name: 'Shaker', accentByBeat: true, patterns: ['x.xxx.xxx.xxx.xx', 'xxxxxxxxxxxxxxxx'] },
      { role: 'perc', type: 'conga', name: 'Conga', patterns: ['...x..x....x.x..', '..x.x...x..x...x', '...x..x...xx..x.'] },
      { role: 'openhat', type: 'hat', name: 'Hi-hat', presence: 0.5, patterns: ['x.x.x.x.x.x.x.x.', '..x...x...x...x.'] },
    ],
    hatRolls: 0.05,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0.2,
    fills: 0.35,
    humanize: 0.03,
    bass: { preset: 'synthbass', style: 'afro', glide: 0.1, octaveJumps: 0.2, low: 33, high: 50 },
    chords: { presets: ['guitar', 'pluck', 'epiano'], rhythm: 'strum', low: 55, high: 76, presence: 1 },
    melody: { presets: ['marimba', 'kalimba', 'pluck', 'flute'], style: 'riff', density: 0.55, triplets: 0.05, presence: 1 },
    counter: { presets: ['pad', 'strings'], presence: 0.35 },
    sampling: 0.1,
    digStyles: ['choir', 'soul'],
    structure: popSong(),
    mix: { lufs: -9, lofi: 0, reverbSize: 1.8, delaySteps: 3, sidechain: 0.25, drumDrive: 0.1, bassDrive: 0.15, glue: 0.35 },
    moods: ['joyeux', 'chill', 'romantique', 'énergique'],
  },
  {
    id: 'amapiano',
    name: 'Amapiano',
    description: 'Log drum qui rebondit, piano jazzy, shakers, kick régulier et percussions en bois.',
    bpm: [110, 115],
    swing: [54, 60],
    scales: [['minor', 3], ['dorian', 2], ['major', 1]],
    progressions: [
      min(3, c(0, { size: 4 }), c(3, { size: 4 }), c(6, { size: 4 }), c(2, { size: 4 })),
      maj(2, c(1, { size: 4 }), c(4, { size: 4 }), c(0, { size: 4 }), c(5, { size: 4 })),
      prog(2, c(0, { size: 4 }), c(5, { size: 4 })),
      min(1, c(5, { size: 4 }), c(6, { size: 4 }), c(0, { size: 4 }), c(0, { size: 4 })),
    ],
    chordSize: [4, 5],
    drums: [
      { role: 'kick', type: 'kick', patterns: ['x...x...x.....x.', 'x.....x...x...x.', 'x...x.....x...x.'], sound: { decay: 0.5, punch: 0.5, tone: 0.4 } },
      { role: 'clap', type: 'clap', patterns: ['....x.......x...'] },
      { role: 'snare', type: 'woodblock', name: 'Woodblock', patterns: ['...x..x....x..x.', '..x...x...x..x..', '...x...x..x...x.'] },
      { role: 'hat', type: 'shaker', name: 'Shaker', accentByBeat: true, patterns: ['xxxxxxxxxxxxxxxx', 'x.xxx.xxx.xxx.xx'] },
      { role: 'openhat', type: 'openhat', presence: 0.5, patterns: ['..x...x...x...x.'] },
      { role: 'perc', type: 'perc', name: 'Percu', presence: 0.6, patterns: ['.x.....x.x......', '......x.......x.'] },
    ],
    hatRolls: 0,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0.1,
    fills: 0.3,
    humanize: 0.025,
    bass: { preset: 'logdrum', style: 'log', glide: 0.4, octaveJumps: 0.35, low: 36, high: 55 },
    chords: { presets: ['piano', 'epiano', 'pad'], rhythm: 'comp', low: 55, high: 77, presence: 1 },
    melody: { presets: ['piano', 'marimba', 'flute'], style: 'riff', density: 0.4, triplets: 0, presence: 0.7 },
    counter: { presets: ['pad'], presence: 0.5 },
    sampling: 0.1,
    digStyles: ['choir', 'jazz'],
    structure: clubSong(),
    mix: { lufs: -9, lofi: 0, reverbSize: 2, delaySteps: 3, sidechain: 0.3, drumDrive: 0.1, bassDrive: 0.2, glue: 0.35 },
    moods: ['chill', 'joyeux', 'planant', 'énergique'],
  },
  {
    id: 'afrotrap',
    name: 'Afro-trap',
    description: 'Le mélange afro et trap : percussions africaines, hi-hats trap, 808, mélodies entraînantes.',
    bpm: [100, 112],
    swing: [50, 55],
    scales: [['minor', 4], ['dorian', 1], ['major', 1]],
    progressions: [
      prog(3, c(0), c(5), c(2), c(6)),
      prog(2, c(0), c(6), c(5), c(6)),
      prog(2, c(0), c(3), c(5), c(4)),
    ],
    chordSize: [3, 3],
    drums: [
      { role: 'kick', type: 'kick', patterns: ['x..x..x...x.....', 'x..x...x..x..x..', 'x.....x...x..x..'], sound: { punch: 0.7 } },
      { role: 'clap', type: 'clap', patterns: ['....x.......x...'] },
      { role: 'hat', type: 'hat', accentByBeat: true, patterns: ['xxxxxxxxxxxxxxxx', 'x.xxx.xxx.xxx.xx'] },
      { role: 'perc', type: 'conga', name: 'Conga', patterns: ['..x..x....x..x..', '...x..x....x.x..'] },
      { role: 'snare', type: 'rim', name: 'Rim', presence: 0.6, patterns: ['......x.......x.', '...x.......x....'] },
    ],
    hatRolls: 0.35,
    rollKinds: [['32', 3], ['24t', 2]],
    pitchedRolls: 0.15,
    ghostSnares: 0.1,
    fills: 0.4,
    humanize: 0.02,
    bass: { preset: '808', style: '808', glide: 0.3, octaveJumps: 0.3, low: 28, high: 43 },
    chords: { presets: ['pluck', 'guitar', 'synthkeys'], rhythm: 'strum', low: 55, high: 76, presence: 0.8 },
    melody: { presets: ['marimba', 'pluck', 'flute', 'kalimba'], style: 'riff', density: 0.55, triplets: 0.05, presence: 1 },
    counter: { presets: ['pad'], presence: 0.3 },
    sampling: 0.1,
    digStyles: ['choir'],
    structure: hipHopSong(),
    mix: { lufs: -8.5, lofi: 0, reverbSize: 1.8, delaySteps: 3, sidechain: 0.2, drumDrive: 0.15, bassDrive: 0.25, glue: 0.35 },
    moods: ['énergique', 'joyeux', 'mélancolique'],
  },
  {
    id: 'reggaeton',
    name: 'Reggaeton',
    description: 'Le rythme dembow « boum-tchi-boum-tchic », basse sur les kicks, plucks et pianos.',
    bpm: [88, 100],
    swing: [50, 53],
    scales: [['minor', 4], ['harmonicMinor', 1], ['major', 1]],
    progressions: [
      min(3, c(0), c(5), c(2), c(6)),
      min(2, c(0), c(6), c(5), c(6)),
      maj(2, c(5), c(3), c(0), c(4)),
      maj(2, c(0), c(4), c(5), c(3)),
    ],
    chordSize: [3, 3],
    drums: [
      { role: 'kick', type: 'kick', patterns: ['x...x...x...x...'], sound: { decay: 0.9, punch: 0.65 } },
      { role: 'snare', type: 'snare', patterns: ['...x..x....x..x.', '...x..x....x..xx'], sound: { tone: 0.6, decay: 0.7 } },
      { role: 'hat', type: 'hat', accentByBeat: true, patterns: ['x.x.x.x.x.x.x.x.', 'xxxxxxxxxxxxxxxx'] },
      { role: 'perc', type: 'perc', name: 'Timbal', presence: 0.6, patterns: ['......x.......x.', '..x...x...x...xx'] },
      { role: 'clap', type: 'clap', presence: 0.4, patterns: ['...x..x....x..x.'] },
    ],
    hatRolls: 0.1,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0.05,
    fills: 0.4,
    humanize: 0.015,
    bass: { preset: '808', style: 'dembow', glide: 0.15, octaveJumps: 0.2, low: 31, high: 46 },
    chords: { presets: ['pluck', 'piano', 'synthkeys'], rhythm: 'syncopated', low: 55, high: 76, presence: 0.9 },
    melody: { presets: ['pluck', 'flute', 'lead', 'marimba'], style: 'hook', density: 0.5, triplets: 0, presence: 1 },
    counter: { presets: ['pad'], presence: 0.3 },
    sampling: 0.05,
    digStyles: ['choir'],
    structure: popSong(),
    mix: { lufs: -8, lofi: 0, reverbSize: 1.6, delaySteps: 3, sidechain: 0.2, drumDrive: 0.15, bassDrive: 0.2, glue: 0.4 },
    moods: ['romantique', 'énergique', 'joyeux', 'sombre'],
  },
  {
    id: 'house',
    name: 'House',
    description: 'Kick à chaque temps, clap sur 2 et 4, open hats sur les contretemps, accords d’orgue ou de piano.',
    bpm: [120, 126],
    swing: [50, 56],
    scales: [['minor', 3], ['dorian', 2], ['major', 1]],
    progressions: [
      min(3, c(0, { size: 4 }), c(6, { size: 4 }), c(5, { size: 4 }), c(6, { size: 4 })),
      prog(2, c(0, { size: 4 }), c(3, { size: 4 })),
      min(2, c(0, { size: 4 }), c(5, { size: 4 }), c(6, { size: 4 }), c(4, { size: 4 })),
      maj(2, c(3, { size: 4 }), c(4, { size: 4 }), c(5, { size: 4 }), c(5, { size: 4 })),
      maj(1, c(1, { size: 4 }), c(4, { size: 4 }), c(0, { size: 4 }), c(0, { size: 4 })),
    ],
    chordSize: [4, 4],
    drums: [
      { role: 'kick', type: 'kick', patterns: ['x...x...x...x...'], sound: { decay: 1.3, punch: 0.6, tone: 0.5 } },
      { role: 'clap', type: 'clap', patterns: ['....x.......x...'] },
      { role: 'hat', type: 'hat', accentByBeat: true, patterns: ['xxxxxxxxxxxxxxxx', 'x.x.x.x.x.x.x.x.'], sound: { decay: 0.9 } },
      { role: 'openhat', type: 'openhat', patterns: ['..x...x...x...x.'] },
      { role: 'perc', type: 'shaker', name: 'Shaker', presence: 0.5, patterns: ['x.xxx.xxx.xxx.xx'] },
      { role: 'cymbal', type: 'ride', name: 'Ride', presence: 0.3, patterns: ['x.x.x.x.x.x.x.x.'] },
    ],
    hatRolls: 0,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0,
    fills: 0.3,
    humanize: 0.01,
    bass: { preset: 'synthbass', style: 'offbeat', glide: 0.05, octaveJumps: 0.3, low: 33, high: 48 },
    chords: { presets: ['organ', 'piano', 'synthkeys'], rhythm: 'stabs', low: 55, high: 76, presence: 1 },
    melody: { presets: ['pluck', 'synthkeys', 'bells'], style: 'riff', density: 0.4, triplets: 0, presence: 0.6 },
    counter: { presets: ['pad'], presence: 0.5 },
    sampling: 0.15,
    digStyles: ['gospel', 'choir', 'soul'],
    structure: clubSong(),
    mix: { lufs: -8, lofi: 0, reverbSize: 2, delaySteps: 3, sidechain: 0.5, drumDrive: 0.1, bassDrive: 0.1, glue: 0.45 },
    moods: ['énergique', 'joyeux', 'planant'],
  },
  {
    id: 'ukg',
    name: 'UK Garage',
    description: '2-step sautillant et swingué, basses d’orgue, accords de neuvième, chops vocaux.',
    bpm: [130, 136],
    swing: [60, 66],
    scales: [['minor', 3], ['dorian', 2]],
    progressions: [
      prog(3, c(0, { size: 5 }), c(3, { size: 4 }), c(6, { size: 4 }), c(2, { size: 4 })),
      prog(2, c(0, { size: 4 }), c(3, { size: 4 })),
    ],
    chordSize: [4, 5],
    drums: [
      { role: 'kick', type: 'kick', patterns: ['x.........x.....', 'x......x..x.....', 'x.........x..x..'], sound: { decay: 0.9 } },
      { role: 'clap', type: 'clap', patterns: ['....x.......x...'] },
      { role: 'snare', type: 'snare', patterns: ['....x.......x...'], presence: 0.6 },
      { role: 'hat', type: 'hat', accentByBeat: true, patterns: ['..x...x...x...x.', 'x.xxx.xxx.xxx.xx', '..xx..x...xx..x.'] },
      { role: 'perc', type: 'rim', name: 'Rim', presence: 0.6, patterns: ['.......x......x.', '...x.......x....'] },
    ],
    hatRolls: 0.1,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0.2,
    fills: 0.3,
    humanize: 0.02,
    bass: { preset: 'synthbass', style: 'garage', glide: 0.15, octaveJumps: 0.3, low: 33, high: 48 },
    chords: { presets: ['organ', 'epiano', 'synthkeys'], rhythm: 'stabs', low: 55, high: 76, presence: 1 },
    melody: { presets: ['pluck', 'bells', 'choir'], style: 'riff', density: 0.35, triplets: 0, presence: 0.5 },
    counter: { presets: ['pad'], presence: 0.4 },
    sampling: 0.3,
    digStyles: ['choir', 'soul'],
    structure: clubSong(),
    mix: { lufs: -8.5, lofi: 0, reverbSize: 1.8, delaySteps: 3, sidechain: 0.35, drumDrive: 0.1, bassDrive: 0.2, glue: 0.4 },
    moods: ['énergique', 'chill', 'romantique'],
  },
  {
    id: 'dnb',
    name: 'Drum & bass',
    description: 'Breakbeat rapide à 174, basse reese profonde, nappes atmosphériques.',
    bpm: [170, 176],
    swing: [50, 52],
    scales: [['minor', 4], ['dorian', 1], ['phrygian', 1]],
    progressions: [
      prog(3, c(0), c(5), c(2), c(6)),
      prog(2, c(0), c(3), c(5), c(4)),
      prog(2, c(0), c(6), c(5), c(5)),
    ],
    chordSize: [3, 4],
    drums: [
      { role: 'kick', type: 'kick', patterns: ['x.........x.....', 'x.........xx....', 'x.........x.....x.....x...x.....'], sound: { decay: 0.8, punch: 0.75 } },
      { role: 'snare', type: 'snare', patterns: ['....x.......x...', '....x..o.o..x..o'], sound: { tone: 0.7, tune: 3, decay: 0.8 } },
      { role: 'hat', type: 'hat', accentByBeat: true, patterns: ['x.x.x.x.x.x.x.x.', 'xxxxxxxxxxxxxxxx', '..x...x...x...x.'] },
      { role: 'cymbal', type: 'ride', name: 'Ride', presence: 0.4, patterns: ['x.x.x.x.x.x.x.x.'] },
      { role: 'perc', type: 'shaker', name: 'Shaker', presence: 0.4, patterns: ['oooooooooooooooo'] },
    ],
    hatRolls: 0.05,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0.5,
    fills: 0.5,
    humanize: 0.01,
    bass: { preset: 'reese', style: 'reese', glide: 0.25, octaveJumps: 0.15, low: 28, high: 43 },
    chords: { presets: ['pad', 'strings'], rhythm: 'sustain', low: 55, high: 79, presence: 1 },
    melody: { presets: ['bells', 'pluck', 'lead'], style: 'sparse', density: 0.3, triplets: 0, presence: 0.5 },
    counter: { presets: ['choir'], presence: 0.3 },
    sampling: 0.2,
    digStyles: ['break', 'dreamy'],
    structure: clubSong(),
    mix: { lufs: -8, lofi: 0, reverbSize: 3, delaySteps: 3, sidechain: 0.35, drumDrive: 0.15, bassDrive: 0.3, glue: 0.4 },
    moods: ['énergique', 'sombre', 'planant', 'épique'],
  },
  {
    id: 'jerseyclub',
    name: 'Jersey club',
    description: 'Le kick en rafale « 1, 2, 3, 3-et, 4 », claps, chops vocaux, énergie de club.',
    bpm: [130, 145],
    swing: [50, 54],
    scales: [['minor', 3], ['major', 1]],
    progressions: [
      prog(3, c(0), c(5), c(2), c(6)),
      prog(2, c(0), c(3), c(6), c(2)),
    ],
    chordSize: [3, 4],
    drums: [
      { role: 'kick', type: 'kick', patterns: ['x...x...x.x.x...', 'x...x...x.x.x.x.', 'x...x...x.x.x...x...x...x.x.x.x.'], sound: { decay: 0.7, punch: 0.75 } },
      { role: 'clap', type: 'clap', patterns: ['....x.......x...'] },
      { role: 'hat', type: 'hat', accentByBeat: true, patterns: ['x.x.x.x.x.x.x.x.', 'xxxxxxxxxxxxxxxx'] },
      { role: 'perc', type: 'snap', name: 'Snap', presence: 0.6, patterns: ['..x...x.......x.', '......x.....x.x.'] },
    ],
    hatRolls: 0.15,
    rollKinds: [['32', 2], ['24t', 1]],
    pitchedRolls: 0,
    ghostSnares: 0,
    fills: 0.4,
    humanize: 0.01,
    bass: { preset: '808', style: '808', glide: 0.2, octaveJumps: 0.3, low: 28, high: 43 },
    chords: { presets: ['synthkeys', 'pluck', 'pad'], rhythm: 'pulse', low: 55, high: 76, presence: 0.7 },
    melody: { presets: ['pluck', 'bells', 'lead'], style: 'riff', density: 0.5, triplets: 0, presence: 1 },
    counter: { presets: ['choir'], presence: 0.4 },
    sampling: 0.35,
    digStyles: ['choir', 'soul'],
    structure: clubSong(),
    mix: { lufs: -8, lofi: 0, reverbSize: 1.6, delaySteps: 3, sidechain: 0.3, drumDrive: 0.15, bassDrive: 0.25, glue: 0.4 },
    moods: ['énergique', 'joyeux', 'agressif'],
  },
  {
    id: 'phonk',
    name: 'Phonk',
    description: 'Mélodies de cowbell, 808 saturées, ambiance Memphis et drift, beaucoup de caractère.',
    bpm: [120, 160],
    swing: [50, 54],
    scales: [['phrygian', 4], ['minor', 2], ['harmonicMinor', 1]],
    progressions: [
      prog(3, c(0), c(1), c(0), c(1)),
      prog(2, c(0), c(5), c(6), c(0)),
      prog(2, c(0), c(0), c(3), V()),
    ],
    chordSize: [3, 3],
    drums: [
      { role: 'kick', type: 'kick808', name: 'Kick 808', patterns: ['x.....x...x.....x.....x...x..x..', 'x......x..x.....x.........x.....'], sound: { decay: 0.7, drive: 0.8, punch: 0.8 } },
      { role: 'snare', type: 'snare', patterns: ['........x.......'], sound: { drive: 0.4, tone: 0.7 } },
      { role: 'clap', type: 'clap', patterns: ['........x.......'] },
      { role: 'hat', type: 'hat', accentByBeat: true, patterns: ['x.x.x.x.x.x.x.x.', 'xxxxxxxxxxxxxxxx'], sound: { drive: 0.4 } },
      { role: 'openhat', type: 'openhat', presence: 0.4, patterns: ['..x...x...x...x.'] },
    ],
    hatRolls: 0.35,
    rollKinds: [['32', 3], ['24t', 1]],
    pitchedRolls: 0.2,
    ghostSnares: 0,
    fills: 0.4,
    humanize: 0.01,
    bass: { preset: '808dist', style: '808', glide: 0.3, octaveJumps: 0.35, low: 28, high: 43 },
    chords: { presets: ['strings', 'choir'], rhythm: 'sustain', low: 55, high: 74, presence: 0.4 },
    melody: { presets: ['drum:cowbell'], style: 'riff', density: 0.65, triplets: 0.05, presence: 1 },
    counter: { presets: ['choir'], presence: 0.3 },
    sampling: 0.2,
    digStyles: ['choir', 'soul'],
    structure: hipHopSong(),
    mix: { lufs: -7.5, lofi: 0.25, reverbSize: 1.6, delaySteps: 3, sidechain: 0.2, drumDrive: 0.4, bassDrive: 0.7, glue: 0.45 },
    moods: ['agressif', 'sombre', 'énergique'],
  },
  {
    id: 'rage',
    name: 'Rage',
    description: 'Leads supersaw saturés, 808 énormes, batterie trap frénétique, énergie maximale.',
    bpm: [145, 165],
    swing: [50, 52],
    scales: [['minor', 3], ['harmonicMinor', 1], ['phrygian', 1]],
    progressions: [
      prog(3, c(0), c(5), c(2), c(6)),
      prog(2, c(0), c(0), c(5), c(6)),
      prog(2, c(0), c(6), c(5), c(4)),
    ],
    chordSize: [3, 3],
    drums: [
      { role: 'kick', type: 'kick', patterns: ['x.....x...x.....x.......x.x.....', 'x.........x..x..x.....x...x.....'], sound: { punch: 0.8, drive: 0.3 } },
      { role: 'snare', type: 'snare', patterns: ['........x...............x.......'], sound: { tone: 0.7 } },
      { role: 'clap', type: 'clap', patterns: ['........x...............x.......'] },
      { role: 'hat', type: 'hat', accentByBeat: true, patterns: ['xxxxxxxxxxxxxxxx', 'x.x.x.xxx.x.x.xx'] },
      { role: 'openhat', type: 'openhat', presence: 0.5, patterns: ['......x.......x.'] },
    ],
    hatRolls: 0.7,
    rollKinds: [['32', 3], ['48', 2], ['64', 2]],
    pitchedRolls: 0.35,
    ghostSnares: 0,
    fills: 0.6,
    humanize: 0.01,
    bass: { preset: '808dist', style: '808', glide: 0.35, octaveJumps: 0.35, low: 28, high: 43 },
    chords: { presets: ['supersaw', 'pad'], rhythm: 'pulse', low: 55, high: 76, presence: 0.5 },
    melody: { presets: ['supersaw', 'lead', 'bells'], style: 'arp', density: 0.7, triplets: 0.1, presence: 1 },
    counter: { presets: ['pad'], presence: 0.3 },
    sampling: 0.05,
    digStyles: ['orchestral'],
    structure: hipHopSong(),
    mix: { lufs: -7, lofi: 0, reverbSize: 2.2, delaySteps: 3, sidechain: 0.2, drumDrive: 0.25, bassDrive: 0.6, glue: 0.5 },
    moods: ['agressif', 'énergique', 'épique'],
  },
];

export const MOODS: Array<{ id: string; label: string }> = [
  { id: 'neutre', label: 'Neutre' },
  { id: 'sombre', label: 'Sombre' },
  { id: 'mélancolique', label: 'Mélancolique' },
  { id: 'énergique', label: 'Énergique' },
  { id: 'chill', label: 'Chill' },
  { id: 'joyeux', label: 'Joyeux' },
  { id: 'épique', label: 'Épique' },
  { id: 'planant', label: 'Planant' },
  { id: 'agressif', label: 'Agressif' },
  { id: 'romantique', label: 'Romantique' },
];

export function genreById(id: string | undefined): GenreProfile {
  return GENRES.find((g) => g.id === id) ?? GENRES[0];
}

/** Scale preference changes with the mood. */
export function moodScales(mood: string): Array<[ScaleName, number]> {
  switch (mood) {
    case 'sombre':
      return [['phrygian', 2], ['harmonicMinor', 2], ['minor', 1]];
    case 'agressif':
      return [['phrygian', 2], ['harmonicMinor', 1], ['minor', 2]];
    case 'mélancolique':
      return [['minor', 3], ['dorian', 1], ['harmonicMinor', 1]];
    case 'épique':
      return [['harmonicMinor', 3], ['minor', 2]];
    case 'joyeux':
      return [['major', 3], ['mixolydian', 1], ['majorPentatonic', 0]];
    case 'planant':
      return [['lydian', 1], ['dorian', 2], ['major', 2]];
    case 'romantique':
      return [['dorian', 2], ['major', 1], ['minor', 1]];
    case 'chill':
      return [['dorian', 2], ['major', 2], ['minor', 1]];
    case 'neutre':
      // aucune couleur forcée : dorien/mineur/majeur à chances réelles
      return [['dorian', 2], ['minor', 2], ['major', 2], ['mixolydian', 1]];
    default:
      return [['minor', 2], ['dorian', 1]];
  }
}

/** Instrument tags the mood leans towards. */
export function moodTags(mood: string): string[] {
  switch (mood) {
    case 'sombre':
    case 'agressif':
      return ['dark', 'drill', 'epic'];
    case 'épique':
      return ['epic', 'dark'];
    case 'mélancolique':
      return ['soft', 'dark'];
    case 'joyeux':
    case 'énergique':
      return ['bright', 'afro'];
    case 'planant':
      return ['ambient', 'chill', 'cute'];
    case 'romantique':
      return ['rnb', 'soul', 'soft'];
    case 'chill':
      return ['chill', 'lofi', 'soft'];
    default:
      return [];
  }
}
