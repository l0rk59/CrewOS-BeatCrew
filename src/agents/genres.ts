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

// Fabriques positionnelles des tables de genres (lot E marge bundle) :
// mêmes clés répétées par genre/voix factorisées, valeurs inchangées
// (snapshot JSON avant/après). DK(role, type, patterns, reste?),
// SE(name, bars, pattern, mute, reste?), BS(preset, style, glide,
// octaveJumps, low, high), CH(presets, rhythm, low, high, presence),
// ML(presets, style, density, triplets, presence), CT(presets, presence),
// GM(lufs, lofi, reverbSize, delaySteps, sidechain, drumDrive, bassDrive, glue).
const DK = (role: TrackRole, type: DrumType, patterns: string[], extra?: Partial<DrumSpec>): DrumSpec =>
  ({ role, type, patterns, ...extra });
const SE = (name: string, bars: number, pattern: 'A' | 'B', mute: TrackRole[], extra?: Partial<SectionTemplate>): SectionTemplate =>
  ({ name, bars, pattern, mute, ...extra });
const BS = (preset: string, style: BassStyle, glide: number, octaveJumps: number, low: number, high: number): GenreProfile['bass'] =>
  ({ preset, style, glide, octaveJumps, low, high });
const CH = (presets: string[], rhythm: ChordRhythm, low: number, high: number, presence: number): GenreProfile['chords'] =>
  ({ presets, rhythm, low, high, presence });
const ML = (presets: string[], style: MelodyStyle, density: number, triplets: number, presence: number): GenreProfile['melody'] =>
  ({ presets, style, density, triplets, presence });
const CT = (presets: string[], presence: number): GenreProfile['counter'] =>
  ({ presets, presence });
const GM = (lufs: number, lofi: number, reverbSize: number, delaySteps: number, sidechain: number, drumDrive: number, bassDrive: number, glue: number): GenreProfile['mix'] =>
  ({ lufs, lofi, reverbSize, delaySteps, sidechain, drumDrive, bassDrive, glue });

function hipHopSong(): SectionTemplate[] {
  return [
    SE('Intro', 8, 'A', D.drumsBass, { fx: { filterSweep: true, riser: true, dropLastBeat: true } }),
    SE('Refrain', 16, 'A', [], { fx: { impact: true } }),
    SE('Couplet 1', 16, 'B', ['counter'], { fx: { dropLastBeat: true } }),
    SE('Refrain 2', 16, 'A', [], { fx: { impact: true } }),
    SE('Couplet 2', 16, 'B', ['counter'], { fx: {} }),
    SE('Pont', 8, 'B', ['kick', 'snare', 'clap', 'openhat', 'bass'], { fx: { riser: true, dropLastBeat: true } }),
    SE('Refrain final', 16, 'A', [], { fx: { impact: true } }),
    SE('Outro', 8, 'A', D.drumsBass, { fx: {} }),
  ];
}

function clubSong(): SectionTemplate[] {
  return [
    SE('Intro', 16, 'B', ['chords', 'melody', 'counter', 'pad', 'bass', 'sample', 'chops'], { fx: {} }),
    SE('Montée', 8, 'B', ['kick', 'melody'], { fx: { riser: true, filterSweep: true, dropLastBeat: true } }),
    SE('Drop', 16, 'A', [], { fx: { impact: true } }),
    SE('Break', 8, 'B', ['kick', 'snare', 'clap', 'hat', 'bass'], { fx: { riser: true, dropLastBeat: true } }),
    SE('Drop 2', 16, 'A', [], { fx: { impact: true } }),
    SE('Outro', 16, 'B', ['melody', 'counter', 'chords'], { fx: {} }),
  ];
}

function sampleSong(): SectionTemplate[] {
  return [
    SE('Intro', 4, 'A', D.drumsBass, { fx: { dropLastBeat: true } }),
    SE('Couplet 1', 16, 'B', ['counter'], { fx: { impact: true } }),
    SE('Refrain', 8, 'A', [], { fx: {} }),
    SE('Couplet 2', 16, 'B', ['counter'], { fx: {} }),
    SE('Refrain 2', 8, 'A', [], { fx: {} }),
    SE('Pont', 4, 'A', ['kick', 'snare', 'clap', 'bass'], { fx: { dropLastBeat: true } }),
    SE('Refrain final', 8, 'A', [], { fx: {} }),
    SE('Outro', 4, 'A', D.drumsBass, { fx: {} }),
  ];
}

function popSong(): SectionTemplate[] {
  return [
    SE('Intro', 8, 'B', ['kick', 'snare', 'clap', 'bass', 'melody'], { fx: { filterSweep: true } }),
    SE('Couplet 1', 16, 'B', ['counter'], { fx: {} }),
    SE('Refrain', 16, 'A', [], { fx: { impact: true } }),
    SE('Couplet 2', 16, 'B', ['counter'], { fx: { dropLastBeat: true } }),
    SE('Refrain 2', 16, 'A', [], { fx: { impact: true } }),
    SE('Pont', 8, 'B', ['kick', 'snare', 'bass'], { fx: { riser: true, dropLastBeat: true } }),
    SE('Refrain final', 16, 'A', [], { fx: { impact: true } }),
    SE('Outro', 8, 'B', ['melody', 'bass'], { fx: {} }),
  ];
}

// progressions use scale degrees 0..6 of the key (minor: 0=i 2=III 3=iv 4=v 5=VI 6=VII)
const c = (degree: number, extra: Partial<ChordSpec> = {}): ChordSpec => ({ degree, ...extra });
const V = (extra: Partial<ChordSpec> = {}): ChordSpec => ({ degree: 4, scale: 'harmonicMinor', ...extra });
const c4 = (degree: number): ChordSpec => ({ degree, size: 4 });
const V4 = (): ChordSpec => ({ degree: 4, scale: 'harmonicMinor', size: 4 });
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
      DK('kick', 'kick', ['x.........x.....x.....x...x.....', 'x......x..x.....x.........x..x..', 'x.....x.......x.x.....x...x.....', 'x..........x....x......x..x.....'], { sound: { decay: 0.65 } }),
      DK('snare', 'snare', ['........x...............x.......', '........x...............x.....x.'], { sound: { tone: 0.65, decay: 0.9 } }),
      DK('clap', 'clap', ['........x...............x.......']),
      DK('hat', 'hat', ['x.x.x.x.x.x.x.x.', 'xxxxxxxxxxxxxxxx', 'x.xxx.x.x.xxx.x.', 'x.x.x.xxx.x.x.xx'], { accentByBeat: true }),
      DK('openhat', 'openhat', ['......x.......x.', '..............x.', '......x.........'], { presence: 0.55 }),
      DK('perc', 'rim', ['...x......x.....', '.......x.....x..', '...x.......x..x.'], { name: 'Rim', presence: 0.6 }),
    ],
    hatRolls: 0.6,
    rollKinds: [['32', 4], ['24t', 3], ['48', 2], ['64', 1]],
    pitchedRolls: 0.3,
    ghostSnares: 0.1,
    fills: 0.6,
    humanize: 0.02,
    bass: BS('808', '808', 0.4, 0.3, 28, 43),
    chords: CH(['piano', 'strings', 'pad', 'choir'], 'sustain', 55, 76, 0.8),
    melody: ML(['bells', 'piano', 'flute', 'musicbox', 'pluck'], 'hook', 0.5, 0.25, 1),
    counter: CT(['choir', 'strings', 'pad'], 0.5),
    sampling: 0.2,
    digStyles: ['orchestral', 'soul', 'choir'],
    structure: hipHopSong(),
    mix: GM(-8, 0, 2.2, 3, 0.15, 0.15, 0.3, 0.35),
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
      DK('kick', 'kick', ['x.........x.............x.......', 'x......x........x..........x....', 'x.........x..x..x.......x.......'], { sound: { decay: 0.8, punch: 0.7 } }),
      DK('snare', 'snare', ['........x...............x.....x.', '........x..............x.....x..', '........x...............x..x....'], { sound: { tone: 0.75, tune: 2, decay: 0.8 } }),
      DK('hat', 'hat', ['x..x..x.x..x..x.', 'x.x..x.x.x..x.x.', 'xx.x.x.xx.x.x.x.', 'x..x..x...x..x..'], { accentByBeat: true, sound: { decay: 0.8 } }),
      DK('perc', 'rim', ['...x.....x...x..', '......x.......x.', '...x..x....x....'], { name: 'Rim', presence: 0.7 }),
      DK('openhat', 'openhat', ['..............x.'], { presence: 0.3 }),
    ],
    hatRolls: 0.5,
    rollKinds: [['24t', 5], ['32', 2], ['48', 2]],
    pitchedRolls: 0.15,
    ghostSnares: 0.25,
    fills: 0.5,
    humanize: 0.015,
    bass: BS('808', 'drill808', 0.7, 0.25, 28, 43),
    chords: CH(['strings', 'choir', 'piano'], 'sustain', 55, 74, 0.7),
    melody: ML(['piano', 'strings', 'bells', 'brass'], 'sparse', 0.35, 0.3, 1),
    counter: CT(['choir', 'strings'], 0.6),
    sampling: 0.25,
    digStyles: ['orchestral', 'choir'],
    structure: hipHopSong(),
    mix: GM(-8, 0, 2.6, 3, 0.1, 0.2, 0.35, 0.35),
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
      prog(3, c4(0), c4(3)),
      min(2, c(0), c(5), c(3), c(4)),
      min(2, c(0), c(6), c(5), c(4)),
      prog(1, c(3), c(4), c(0), c(0)),
      maj(1, c4(1), c4(4), c4(0), c4(0)),
      min(1, c4(1), V4(), c4(0), c4(0)),
    ],
    chordSize: [4, 4],
    drums: [
      DK('kick', 'kick', ['x.........x.x...x......x..x.....', 'x......x..x.....x.......x.x.....', 'x.......x.x.....x.........x..x..', 'x.........xx....x.....x...x.....'], { sound: { decay: 1.2, punch: 0.7, drive: 0.35, tone: 0.6 } }),
      DK('snare', 'snare', ['....x.......x...', '....x.......x..o', '....x..o....x...'], { sound: { decay: 1.1, drive: 0.35, tone: 0.5, noise: 0.55 } }),
      DK('hat', 'hat', ['x.x.x.x.x.x.x.x.', 'x.x.x.x.x.x.x.xx', 'xxxxxxxxxxxxxxxx'], { accentByBeat: true, sound: { tone: 0.5, decay: 1.3 } }),
      DK('openhat', 'openhat', ['..............x.', '......x.........'], { presence: 0.4 }),
      DK('perc', 'tom', ['..............xo'], { name: 'Tom', presence: 0.25 }),
    ],
    hatRolls: 0,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0.5,
    fills: 0.5,
    humanize: 0.06,
    bass: BS('upright', 'walking', 0.05, 0.15, 33, 50),
    chords: CH(['epiano', 'piano', 'organ'], 'comp', 53, 74, 0.6),
    melody: ML(['epiano', 'flute', 'piano', 'brass'], 'hook', 0.35, 0.1, 0.6),
    counter: CT(['strings', 'pad'], 0.3),
    sampling: 0.8,
    digStyles: ['soul', 'jazz', 'gospel', 'break'],
    structure: sampleSong(),
    mix: GM(-9.5, 0.2, 1.4, 3, 0, 0.35, 0.1, 0.45),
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
      maj(3, c4(1), c4(4), c4(0), c4(0)),
      maj(2, c4(3), c4(2), c4(1), c4(0)),
      maj(2, c4(0), c4(5), c4(1), c4(4)),
      maj(2, c4(3), c4(4), c4(2), c4(5)),
      min(3, c4(0), c4(3), c4(6), c4(2)),
      min(2, c4(0), c4(3)),
      min(2, c4(5), c4(6), c4(0), c4(0)),
    ],
    chordSize: [4, 5],
    drums: [
      DK('kick', 'kick', ['x......x..x.....x.........x.....', 'x.......x.x.....x.......x.......', 'x...x.....x.....x.........x..x..'], { sound: { decay: 1.1, punch: 0.35, tone: 0.35, drive: 0.25 } }),
      DK('snare', 'rim', ['....x.......x...', '....x.......x..o'], { name: 'Rim', sound: { tone: 0.45, decay: 1.1 } }),
      DK('hat', 'hat', ['x.x.x.x.x.x.x.x.', 'x.xxx.x.x.xxx.x.'], { accentByBeat: true, sound: { tone: 0.35, decay: 1.4, noise: 0.8 } }),
      DK('perc', 'shaker', ['oooooooooooooooo', '..o...o...o...o.'], { name: 'Shaker', presence: 0.5 }),
    ],
    hatRolls: 0,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0.3,
    fills: 0.2,
    humanize: 0.09,
    bass: BS('upright', 'walking', 0.05, 0.1, 33, 50),
    chords: CH(['epiano', 'piano'], 'comp', 52, 74, 1),
    melody: ML(['flute', 'kalimba', 'musicbox', 'epiano'], 'sparse', 0.3, 0.15, 0.7),
    counter: CT(['pad'], 0.4),
    sampling: 0.35,
    digStyles: ['jazz', 'soul', 'dreamy'],
    structure: sampleSong(),
    mix: GM(-13, 0.55, 1.8, 6, 0.1, 0.2, 0, 0.4),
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
      maj(3, c4(3), c4(4), c4(2), c4(5)),
      prog(2, c4(0), c4(3)),
      maj(2, c4(5), c4(3), c4(0), c4(4)),
      maj(1, c4(1), c4(4), c4(0), c4(5)),
      min(3, c4(0), c4(3), c4(6), c4(2)),
      min(2, c4(5), c4(6), c4(0), c4(0)),
    ],
    chordSize: [4, 5],
    drums: [
      DK('kick', 'kick', ['x.........x.............x.......', 'x......x..........x.....x.......', 'x.........x..x..........x..x....'], { sound: { decay: 0.9, tone: 0.4 } }),
      DK('clap', 'snap', ['........x...............x.......'], { name: 'Snap' }),
      DK('hat', 'hat', ['x.x.x.x.x.x.x.x.', 'x...x.x.x...x.x.', 'x.x.x.x.xxx.x.x.'], { accentByBeat: true, sound: { tone: 0.55 } }),
      DK('openhat', 'openhat', ['..............x.'], { presence: 0.35 }),
      DK('perc', 'rim', ['.......x......x.'], { name: 'Rim', presence: 0.4 }),
    ],
    hatRolls: 0.35,
    rollKinds: [['32', 3], ['24t', 3]],
    pitchedRolls: 0.1,
    ghostSnares: 0.1,
    fills: 0.3,
    humanize: 0.025,
    bass: BS('808', '808', 0.35, 0.2, 28, 43),
    chords: CH(['epiano', 'pad', 'synthkeys'], 'sustain', 52, 76, 1),
    melody: ML(['epiano', 'flute', 'bells', 'pluck'], 'sparse', 0.35, 0.2, 0.7),
    counter: CT(['pad', 'strings'], 0.4),
    sampling: 0.25,
    digStyles: ['soul', 'dreamy', 'choir'],
    structure: popSong(),
    mix: GM(-10, 0.05, 2.8, 3, 0.15, 0.1, 0.15, 0.3),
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
      maj(2, c4(1), c(4), c(0), c(0)),
      maj(1, c(3), c(4), c(5), c(5)),
      min(3, c(0), c(5), c(6), c(6)),
      min(2, c(0), c(3), c(6), c(2)),
      min(2, c(5), c(6), c(0), c(0)),
    ],
    chordSize: [3, 4],
    drums: [
      DK('kick', 'kick', ['x..x...x..x.....', 'x......x..x..x..', 'x..x..x...x.....', 'x..x...x..x...x.'], { sound: { decay: 0.55, punch: 0.6 } }),
      DK('clap', 'clap', ['....x.......x...', '....x.......x..x']),
      DK('snare', 'rim', ['..x..x....x..x..', '...x..x....x..x.', '..x...x...x..x..'], { name: 'Rim' }),
      DK('hat', 'shaker', ['x.xxx.xxx.xxx.xx', 'xxxxxxxxxxxxxxxx'], { name: 'Shaker', accentByBeat: true }),
      DK('perc', 'conga', ['...x..x....x.x..', '..x.x...x..x...x', '...x..x...xx..x.'], { name: 'Conga' }),
      DK('openhat', 'hat', ['x.x.x.x.x.x.x.x.', '..x...x...x...x.'], { name: 'Hi-hat', presence: 0.5 }),
    ],
    hatRolls: 0.05,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0.2,
    fills: 0.35,
    humanize: 0.03,
    bass: BS('synthbass', 'afro', 0.1, 0.2, 33, 50),
    chords: CH(['guitar', 'pluck', 'epiano'], 'strum', 55, 76, 1),
    melody: ML(['marimba', 'kalimba', 'pluck', 'flute'], 'riff', 0.55, 0.05, 1),
    counter: CT(['pad', 'strings'], 0.35),
    sampling: 0.1,
    digStyles: ['choir', 'soul'],
    structure: popSong(),
    mix: GM(-9, 0, 1.8, 3, 0.25, 0.1, 0.15, 0.35),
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
      min(3, c4(0), c4(3), c4(6), c4(2)),
      maj(2, c4(1), c4(4), c4(0), c4(5)),
      prog(2, c4(0), c4(5)),
      min(1, c4(5), c4(6), c4(0), c4(0)),
    ],
    chordSize: [4, 5],
    drums: [
      DK('kick', 'kick', ['x...x...x.....x.', 'x.....x...x...x.', 'x...x.....x...x.'], { sound: { decay: 0.5, punch: 0.5, tone: 0.4 } }),
      DK('clap', 'clap', ['....x.......x...']),
      DK('snare', 'woodblock', ['...x..x....x..x.', '..x...x...x..x..', '...x...x..x...x.'], { name: 'Woodblock' }),
      DK('hat', 'shaker', ['xxxxxxxxxxxxxxxx', 'x.xxx.xxx.xxx.xx'], { name: 'Shaker', accentByBeat: true }),
      DK('openhat', 'openhat', ['..x...x...x...x.'], { presence: 0.5 }),
      DK('perc', 'perc', ['.x.....x.x......', '......x.......x.'], { name: 'Percu', presence: 0.6 }),
    ],
    hatRolls: 0,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0.1,
    fills: 0.3,
    humanize: 0.025,
    // suite v11 : registre log 33-48 (55 = 392 Hz, une basse ténor
    // dans la boue ; fondamentale documentée 40-120 Hz, le sub
    // vient de la couche sub-octave de la voix log)
    bass: BS('logdrum', 'log', 0.4, 0.35, 33, 48),
    chords: CH(['piano', 'epiano', 'pad'], 'comp', 55, 77, 1),
    melody: ML(['piano', 'marimba', 'flute'], 'riff', 0.4, 0, 0.7),
    counter: CT(['pad'], 0.5),
    sampling: 0.1,
    digStyles: ['choir', 'jazz'],
    structure: clubSong(),
    mix: GM(-9, 0, 2, 3, 0.3, 0.1, 0.2, 0.35),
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
      DK('kick', 'kick', ['x..x..x...x.....', 'x..x...x..x..x..', 'x.....x...x..x..'], { sound: { punch: 0.7 } }),
      DK('clap', 'clap', ['....x.......x...']),
      DK('hat', 'hat', ['xxxxxxxxxxxxxxxx', 'x.xxx.xxx.xxx.xx'], { accentByBeat: true }),
      DK('perc', 'conga', ['..x..x....x..x..', '...x..x....x.x..'], { name: 'Conga' }),
      DK('snare', 'rim', ['......x.......x.', '...x.......x....'], { name: 'Rim', presence: 0.6 }),
    ],
    hatRolls: 0.35,
    rollKinds: [['32', 3], ['24t', 2]],
    pitchedRolls: 0.15,
    ghostSnares: 0.1,
    fills: 0.4,
    humanize: 0.02,
    bass: BS('808', '808', 0.3, 0.3, 28, 43),
    chords: CH(['pluck', 'guitar', 'synthkeys'], 'strum', 55, 76, 0.8),
    melody: ML(['marimba', 'pluck', 'flute', 'kalimba'], 'riff', 0.55, 0.05, 1),
    counter: CT(['pad'], 0.3),
    sampling: 0.1,
    digStyles: ['choir'],
    structure: hipHopSong(),
    mix: GM(-8.5, 0, 1.8, 3, 0.2, 0.15, 0.25, 0.35),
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
      DK('kick', 'kick', ['x...x...x...x...'], { sound: { decay: 0.9, punch: 0.65 } }),
      DK('snare', 'snare', ['...x..x....x..x.', '...x..x....x..xx'], { sound: { tone: 0.6, decay: 0.7 } }),
      DK('hat', 'hat', ['x.x.x.x.x.x.x.x.', 'xxxxxxxxxxxxxxxx'], { accentByBeat: true }),
      DK('perc', 'perc', ['......x.......x.', '..x...x...x...xx'], { name: 'Timbal', presence: 0.6 }),
      DK('clap', 'clap', ['...x..x....x..x.'], { presence: 0.4 }),
    ],
    hatRolls: 0.1,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0.05,
    fills: 0.4,
    humanize: 0.015,
    bass: BS('808', 'dembow', 0.15, 0.2, 31, 46),
    chords: CH(['pluck', 'piano', 'synthkeys'], 'syncopated', 55, 76, 0.9),
    melody: ML(['pluck', 'flute', 'lead', 'marimba'], 'hook', 0.5, 0, 1),
    counter: CT(['pad'], 0.3),
    sampling: 0.05,
    digStyles: ['choir'],
    structure: popSong(),
    mix: GM(-8, 0, 1.6, 3, 0.2, 0.15, 0.2, 0.4),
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
      min(3, c4(0), c4(6), c4(5), c4(6)),
      prog(2, c4(0), c4(3)),
      min(2, c4(0), c4(5), c4(6), c4(4)),
      maj(2, c4(3), c4(4), c4(5), c4(5)),
      maj(1, c4(1), c4(4), c4(0), c4(0)),
    ],
    chordSize: [4, 4],
    drums: [
      DK('kick', 'kick', ['x...x...x...x...'], { sound: { decay: 1.3, punch: 0.6, tone: 0.5 } }),
      DK('clap', 'clap', ['....x.......x...']),
      DK('hat', 'hat', ['xxxxxxxxxxxxxxxx', 'x.x.x.x.x.x.x.x.'], { accentByBeat: true, sound: { decay: 0.9 } }),
      DK('openhat', 'openhat', ['..x...x...x...x.']),
      DK('perc', 'shaker', ['x.xxx.xxx.xxx.xx'], { name: 'Shaker', presence: 0.5 }),
      DK('cymbal', 'ride', ['x.x.x.x.x.x.x.x.'], { name: 'Ride', presence: 0.3 }),
    ],
    hatRolls: 0,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0,
    fills: 0.3,
    humanize: 0.01,
    bass: BS('synthbass', 'offbeat', 0.05, 0.3, 33, 48),
    chords: CH(['organ', 'piano', 'synthkeys'], 'stabs', 55, 76, 1),
    melody: ML(['pluck', 'synthkeys', 'bells'], 'riff', 0.4, 0, 0.6),
    counter: CT(['pad'], 0.5),
    sampling: 0.15,
    digStyles: ['gospel', 'choir', 'soul'],
    structure: clubSong(),
    mix: GM(-8, 0, 2, 3, 0.5, 0.1, 0.1, 0.45),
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
      prog(3, c(0, { size: 5 }), c4(3), c4(6), c4(2)),
      prog(2, c4(0), c4(3)),
    ],
    chordSize: [4, 5],
    drums: [
      DK('kick', 'kick', ['x.........x.....', 'x......x..x.....', 'x.........x..x..'], { sound: { decay: 0.9 } }),
      DK('clap', 'clap', ['....x.......x...']),
      DK('snare', 'snare', ['....x.......x...'], { presence: 0.6 }),
      DK('hat', 'hat', ['..x...x...x...x.', 'x.xxx.xxx.xxx.xx', '..xx..x...xx..x.'], { accentByBeat: true }),
      DK('perc', 'rim', ['.......x......x.', '...x.......x....'], { name: 'Rim', presence: 0.6 }),
    ],
    hatRolls: 0.1,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0.2,
    fills: 0.3,
    humanize: 0.02,
    bass: BS('synthbass', 'garage', 0.15, 0.3, 33, 48),
    chords: CH(['organ', 'epiano', 'synthkeys'], 'stabs', 55, 76, 1),
    melody: ML(['pluck', 'bells', 'choir'], 'riff', 0.35, 0, 0.5),
    counter: CT(['pad'], 0.4),
    sampling: 0.3,
    digStyles: ['choir', 'soul'],
    structure: clubSong(),
    mix: GM(-8.5, 0, 1.8, 3, 0.35, 0.1, 0.2, 0.4),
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
      DK('kick', 'kick', ['x.........x.....', 'x.........xx....', 'x.........x.....x.....x...x.....'], { sound: { decay: 0.8, punch: 0.75 } }),
      DK('snare', 'snare', ['....x.......x...', '....x..o.o..x..o'], { sound: { tone: 0.7, tune: 3, decay: 0.8 } }),
      DK('hat', 'hat', ['x.x.x.x.x.x.x.x.', 'xxxxxxxxxxxxxxxx', '..x...x...x...x.'], { accentByBeat: true }),
      DK('cymbal', 'ride', ['x.x.x.x.x.x.x.x.'], { name: 'Ride', presence: 0.4 }),
      DK('perc', 'shaker', ['oooooooooooooooo'], { name: 'Shaker', presence: 0.4 }),
    ],
    hatRolls: 0.05,
    rollKinds: [['32', 1]],
    pitchedRolls: 0,
    ghostSnares: 0.5,
    fills: 0.5,
    humanize: 0.01,
    bass: BS('reese', 'reese', 0.25, 0.15, 28, 43),
    chords: CH(['pad', 'strings'], 'sustain', 55, 79, 1),
    melody: ML(['bells', 'pluck', 'lead'], 'sparse', 0.3, 0, 0.5),
    counter: CT(['choir'], 0.3),
    sampling: 0.2,
    digStyles: ['break', 'dreamy'],
    structure: clubSong(),
    mix: GM(-8, 0, 3, 3, 0.35, 0.15, 0.3, 0.4),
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
      DK('kick', 'kick', ['x...x...x.x.x...', 'x...x...x.x.x.x.', 'x...x...x.x.x...x...x...x.x.x.x.'], { sound: { decay: 0.7, punch: 0.75 } }),
      DK('clap', 'clap', ['....x.......x...']),
      DK('hat', 'hat', ['x.x.x.x.x.x.x.x.', 'xxxxxxxxxxxxxxxx'], { accentByBeat: true }),
      DK('perc', 'snap', ['..x...x.......x.', '......x.....x.x.'], { name: 'Snap', presence: 0.6 }),
    ],
    hatRolls: 0.15,
    rollKinds: [['32', 2], ['24t', 1]],
    pitchedRolls: 0,
    ghostSnares: 0,
    fills: 0.4,
    humanize: 0.01,
    bass: BS('808', '808', 0.2, 0.3, 28, 43),
    chords: CH(['synthkeys', 'pluck', 'pad'], 'pulse', 55, 76, 0.7),
    melody: ML(['pluck', 'bells', 'lead'], 'riff', 0.5, 0, 1),
    counter: CT(['choir'], 0.4),
    sampling: 0.35,
    digStyles: ['choir', 'soul'],
    structure: clubSong(),
    mix: GM(-8, 0, 1.6, 3, 0.3, 0.15, 0.25, 0.4),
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
      DK('kick', 'kick808', ['x.....x...x.....x.....x...x..x..', 'x......x..x.....x.........x.....'], { name: 'Kick 808', sound: { decay: 0.7, drive: 0.8, punch: 0.8 } }),
      DK('snare', 'snare', ['........x.......'], { sound: { drive: 0.4, tone: 0.7 } }),
      DK('clap', 'clap', ['........x.......']),
      DK('hat', 'hat', ['x.x.x.x.x.x.x.x.', 'xxxxxxxxxxxxxxxx'], { accentByBeat: true, sound: { drive: 0.4 } }),
      DK('openhat', 'openhat', ['..x...x...x...x.'], { presence: 0.4 }),
    ],
    hatRolls: 0.35,
    rollKinds: [['32', 3], ['24t', 1]],
    pitchedRolls: 0.2,
    ghostSnares: 0,
    fills: 0.4,
    humanize: 0.01,
    bass: BS('808dist', '808', 0.3, 0.35, 28, 43),
    chords: CH(['strings', 'choir'], 'sustain', 55, 74, 0.4),
    melody: ML(['drum:cowbell'], 'riff', 0.65, 0.05, 1),
    counter: CT(['choir'], 0.3),
    sampling: 0.2,
    digStyles: ['choir', 'soul'],
    structure: hipHopSong(),
    mix: GM(-7.5, 0.25, 1.6, 3, 0.2, 0.4, 0.7, 0.45),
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
      DK('kick', 'kick', ['x.....x...x.....x.......x.x.....', 'x.........x..x..x.....x...x.....'], { sound: { punch: 0.8, drive: 0.3 } }),
      DK('snare', 'snare', ['........x...............x.......'], { sound: { tone: 0.7 } }),
      DK('clap', 'clap', ['........x...............x.......']),
      DK('hat', 'hat', ['xxxxxxxxxxxxxxxx', 'x.x.x.xxx.x.x.xx'], { accentByBeat: true }),
      DK('openhat', 'openhat', ['......x.......x.'], { presence: 0.5 }),
    ],
    hatRolls: 0.7,
    rollKinds: [['32', 3], ['48', 2], ['64', 2]],
    pitchedRolls: 0.35,
    ghostSnares: 0,
    fills: 0.6,
    humanize: 0.01,
    bass: BS('808dist', '808', 0.35, 0.35, 28, 43),
    chords: CH(['supersaw', 'pad'], 'pulse', 55, 76, 0.5),
    melody: ML(['supersaw', 'lead', 'bells'], 'arp', 0.7, 0.1, 1),
    counter: CT(['pad'], 0.3),
    sampling: 0.05,
    digStyles: ['orchestral'],
    structure: hipHopSong(),
    mix: GM(-7, 0, 2.2, 3, 0.2, 0.25, 0.6, 0.5),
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
