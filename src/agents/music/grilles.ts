// The chord progressions producers actually play, style by style, written as
// a musician writes them: Roman numerals relative to the tonic, with their
// quality and colour (i9, bVImaj7, V7b9, iiø7, i/b7 for a bass that walks
// down under a held chord). Each one carries what it makes the listener
// feel, so the mood of the beat picks among them:
//   dark   minor triads, the flat second, the harmonic dominant
//   tense  diminished and dominant chords that pull
//   sad    minor plagal motion, descending basses, minor sevenths
//   epic   the big major chords of minor (bVI, bVII, bIII) in long values
//   warm   sevenths and ninths, ii-V motion, soul and jazz
//   dreamy major sevenths, ninths, suspended chords
//   bright major keys and major triads
// The previous version leaned on i-bVI-bIII-bVII in every style: three major
// chords out of four, the pop progression in minor clothes. It is still
// here, where it belongs (reggaeton, epic moods), among many others.

import type { ChordInfo, ScaleName } from '../../core/types';
import { NOTE_NAMES, NOTE_NAMES_FLAT, chordName, mod } from '../../core/theory';
import type { Rng } from '../../core/random';
import { isGenreId, type GenreId } from '../genres';

export type Feeling = 'dark' | 'tense' | 'sad' | 'epic' | 'warm' | 'dreamy' | 'bright';

export interface Grille {
  chords: string[];
  family: 'minor' | 'major';
  feel: Feeling[];
  weight: number;
  /** the scale the melody should sing in over it (phrygian for the flat second...) */
  mode?: ScaleName;
}

/** A progression is minor when its tonic chord is (a lowercase i), major otherwise. */
const g = (weight: number, chords: string, feel: Feeling[], mode?: ScaleName): Grille => {
  const list = chords.trim().split(/\s+/);
  return { chords: list, family: list.some((t) => /^i(?![iv])/.test(t)) ? 'minor' : 'major', feel, weight, mode };
};

/** Minor progressions shared by the dark hip-hop styles. */
const DARK_MINOR: Grille[] = [
  g(3, 'i bVI', ['dark', 'sad']),
  g(2, 'i iv', ['dark', 'sad']),
  g(2, 'i bII', ['dark', 'tense'], 'phrygian'),
  g(1.5, 'i v', ['dark', 'sad']),
  g(2, 'i bVI iv V', ['dark', 'tense'], 'harmonicMinor'),
  g(2, 'i i bVI V', ['dark', 'epic', 'tense'], 'harmonicMinor'),
  g(1.5, 'i iv bVI V', ['dark', 'sad', 'tense'], 'harmonicMinor'),
  g(1.5, 'i bII bVI V', ['dark', 'tense'], 'harmonicMinor'),
  g(1.5, 'i i/b7 bVImaj7 V', ['sad', 'dark', 'epic'], 'harmonicMinor'),
  g(1, 'i ii° bVI V', ['dark', 'tense'], 'harmonicMinor'),
  g(1.5, 'i bVII bVI V', ['dark', 'epic'], 'harmonicMinor'),
  g(1, 'iv i bVI V', ['sad', 'dark'], 'harmonicMinor'),
  g(0.6, 'i bVI bIII bVII', ['epic']),
];

export const GRILLES: Record<GenreId, Grille[]> = {
  trap: [
    ...DARK_MINOR,
    g(1, 'i iv v iv', ['sad', 'dark']),
    g(1.2, 'i bVI bII V', ['dark', 'tense'], 'harmonicMinor'),
    g(1, 'i bIII iv bVI', ['sad']),
    g(2, 'iadd9 bVImaj7 iv9 v7', ['sad', 'dreamy', 'warm']),
    g(1, 'i7 bVImaj7 bIIImaj7 bVII6', ['sad', 'dreamy']),
    g(1, 'I V vi IV', ['bright']),
    g(1, 'Imaj7 vi7 IVmaj7 V', ['bright', 'warm']),
    g(0.8, 'vi IV I V', ['bright', 'epic']),
  ],
  drill: [
    g(1.2, 'i bII bVI V', ['dark', 'tense'], 'harmonicMinor'),
    g(1, 'i v bVI V', ['dark', 'sad'], 'harmonicMinor'),
    g(1, 'iv i bII V', ['dark', 'tense'], 'harmonicMinor'),
    g(3, 'i bVI V V', ['dark', 'tense'], 'harmonicMinor'),
    g(2, 'i iv V V', ['dark', 'tense'], 'harmonicMinor'),
    g(2, 'i bII V i', ['dark', 'tense'], 'harmonicMinor'),
    g(2, 'i bVI bII V', ['dark', 'tense'], 'harmonicMinor'),
    g(1.5, 'i i ii° V', ['dark', 'tense'], 'harmonicMinor'),
    g(2, 'i bVI iv V', ['dark', 'sad', 'tense'], 'harmonicMinor'),
    g(1.5, 'i iv bII V', ['dark', 'tense'], 'harmonicMinor'),
    g(1.5, 'i bVI bVII V', ['epic', 'dark'], 'harmonicMinor'),
    g(1, 'i i/b7 bVI V', ['sad', 'dark'], 'harmonicMinor'),
    g(1, 'I iii IV V', ['bright']),
    g(0.8, 'Imaj7 IV V iii7', ['bright', 'warm']),
  ],
  phonk: [
    g(1, 'i iv bVI bII', ['dark'], 'phrygian'),
    g(3, 'i bII', ['dark', 'tense'], 'phrygian'),
    g(2, 'i i iv V', ['dark', 'tense'], 'harmonicMinor'),
    g(2, 'i bII i V', ['dark', 'tense'], 'harmonicMinor'),
    g(1.5, 'i iv bII V', ['dark'], 'harmonicMinor'),
    g(1.5, 'i bVI bII i', ['dark'], 'phrygian'),
    g(1, 'i7 iv7', ['dark', 'warm']),
    g(0.8, 'I IV bVII IV', ['bright'], 'mixolydian'),
  ],
  rage: [
    g(3, 'i bVI', ['dark', 'epic']),
    g(1.5, 'i bVI bIII bVII', ['epic']),
    g(1.5, 'i v', ['dark', 'sad']),
    g(1, 'i bII', ['dark', 'tense'], 'phrygian'),
    g(1.5, 'i iv bVI bVII', ['epic', 'sad']),
    g(1, 'i bVII bVI bVII', ['epic']),
    g(1, 'i i bVI V', ['dark', 'epic'], 'harmonicMinor'),
    g(1, 'I V vi IV', ['bright']),
    g(1, 'IV V iii vi', ['bright', 'epic']),
  ],
  boombap: [
    g(1, 'i7 iv7 bVII7 bIIImaj7', ['warm', 'sad']),
    g(0.8, 'i bII', ['dark', 'tense'], 'phrygian'),
    g(1.2, 'i7 bVImaj7', ['warm', 'sad']),
    g(3, 'i7 iv7', ['warm', 'dark']),
    g(2, 'i9 iv9', ['warm', 'sad']),
    g(2, 'i7 bVImaj7 iiø7 V7b9', ['sad', 'dark', 'tense'], 'harmonicMinor'),
    g(2, 'i7 IV9', ['warm'], 'dorian'),
    g(1.5, 'i7 bVII7 bVImaj7 V7', ['sad', 'dark']),
    g(1.5, 'iiø7 V7b9 i9 i9', ['dark', 'tense'], 'harmonicMinor'),
    g(1, 'i7 i7/b7 bVImaj7 V7', ['sad', 'dark'], 'harmonicMinor'),
    g(1, 'bVImaj7 V7 i7 i7', ['sad'], 'harmonicMinor'),
    g(1, 'i bVI', ['dark', 'sad']),
    g(1.5, 'ii7 V9 Imaj7 vi7', ['warm', 'bright']),
    g(1.5, 'IVmaj7 iii7 ii7 Imaj7', ['warm', 'sad']),
  ],
  lofi: [
    g(1.2, 'Imaj9 IVmaj9 iii7 vi9', ['warm', 'dreamy']),
    g(3, 'IVmaj7 iii7 ii7 Imaj7', ['warm', 'dreamy']),
    g(2, 'ii9 V9 Imaj9 vi9', ['warm']),
    g(1.5, 'Imaj7 vi7 ii7 V7', ['warm', 'bright']),
    g(2, 'IVmaj9 V6 iii7 vi9', ['sad', 'dreamy']),
    g(1.5, 'Imaj7 iv7 iii7 bIIImaj7', ['sad', 'dreamy']),
    g(1.5, 'IVmaj7 iv6 Imaj7 Imaj7', ['sad', 'warm']),
    g(2, 'i9 iv9 bVIImaj7 bIIImaj7', ['sad', 'warm']),
    g(1.5, 'iiø7 V7b9 i9 i9', ['sad', 'dark'], 'harmonicMinor'),
    g(1.5, 'i7 bVImaj7 bVIImaj7 i7', ['sad', 'dreamy']),
    g(1, 'i9 IV9', ['warm'], 'dorian'),
    g(1, 'bVImaj7 bVII6 i9 i9', ['sad']),
  ],
  rnb: [
    g(1, 'i9 bIIImaj7 iv9 V7b9', ['sad', 'tense'], 'harmonicMinor'),
    g(1, 'iv9 bVII13 bIIImaj9 bVImaj7', ['warm']),
    g(2, 'i9 iv9 bVIImaj7 bIIImaj7', ['warm', 'sad']),
    g(2, 'i9 bVImaj7 bVII6 i9', ['sad', 'dreamy']),
    g(1.5, 'iv9 v7 i9 i9', ['sad']),
    g(1.5, 'i7 IV9', ['warm'], 'dorian'),
    g(1, 'iiø7 V7b9 i9 bVImaj7', ['dark', 'sad'], 'harmonicMinor'),
    g(1, 'bVImaj7 V7sus4 i9 i9', ['sad', 'tense']),
    g(1, 'i bVI iv V', ['dark', 'sad'], 'harmonicMinor'),
    g(2, 'IVmaj7 iii7 vi9 vi9', ['warm', 'sad']),
    g(1.5, 'ii9 V13 Imaj9 Imaj9', ['warm']),
    g(1.5, 'Imaj9 iii7 IVmaj7 iv6', ['sad', 'warm']),
    g(1, 'vi9 IVmaj7 Imaj7 V7sus4', ['warm', 'dreamy']),
  ],
  afrobeats: [
    g(1, 'IVmaj7 iii7 vi7 V7sus4', ['warm']),
    g(1, 'ii7 iii7 IVmaj7 V', ['bright', 'warm']),
    g(1, 'Imaj7 V7sus4 vi7 IVmaj9', ['warm']),
    g(1, 'i9 bVII9 bVImaj7 bVII9', ['warm']),
    g(2, 'Imaj7 IVmaj7', ['warm', 'bright']),
    g(2, 'vi7 IVmaj7 Imaj7 V7sus4', ['warm', 'bright']),
    g(1.5, 'ii7 V7 Imaj7 Imaj7', ['warm', 'bright']),
    g(1.5, 'IVmaj7 V iii7 vi7', ['warm', 'sad']),
    g(0.8, 'I IV vi V', ['bright']),
    g(1, 'Imaj9 iii7 vi9 IVmaj9', ['warm', 'dreamy']),
    g(2, 'i7 iv7 bVII7 bIIImaj7', ['warm', 'sad']),
    g(1.5, 'i9 IV9', ['warm'], 'dorian'),
    g(1.5, 'i7 bVImaj7 bVII i7', ['sad', 'warm']),
    g(1, 'iv7 bVII7 bIIImaj7 bVImaj7', ['warm']),
  ],
  amapiano: [
    g(1.2, 'i9 bVII9 bVImaj7 V7sus4', ['sad']),
    g(1, 'iv9 i9 bVII9 bIIImaj7', ['warm']),
    g(1, 'i7 iv7 v7 iv7', ['dark']),
    g(1, 'IVmaj9 iii7 ii9 Imaj9', ['warm']),
    g(2, 'i9 iv9 bVII9 bIIImaj9', ['warm', 'dreamy']),
    g(2, 'i9 iv9', ['warm', 'dark']),
    g(1.5, 'iiø7 V7b9 i9 i9', ['sad', 'dark'], 'harmonicMinor'),
    g(1.5, 'i9 bVImaj9 iv9 v7', ['sad']),
    g(1, 'i7 bVII7 bVImaj7 bVII7', ['dreamy']),
    g(1.5, 'Imaj9 iii7 vi9 IVmaj9', ['warm', 'dreamy']),
    g(1.5, 'ii9 V9 Imaj9 vi9', ['warm']),
  ],
  afrotrap: [
    g(1.2, 'i iv bVI bVII', ['epic', 'sad']),
    g(1, 'i bVII iv i', ['dark']),
    g(1, 'i bIII bVII iv', ['sad']),
    g(2, 'i iv v i', ['dark', 'sad']),
    g(2, 'i bVI bVII i', ['epic']),
    g(1.5, 'i bVII bVI bVII', ['epic', 'sad']),
    g(1.5, 'i7 iv7', ['warm']),
    g(1.5, 'i v bVI iv', ['sad']),
    g(1, 'i bVI iv V', ['dark', 'tense'], 'harmonicMinor'),
    g(0.8, 'i bVI bIII bVII', ['epic']),
    g(1, 'I V vi IV', ['bright']),
    g(1, 'vi IV I V', ['bright']),
  ],
  reggaeton: [
    g(1.2, 'i bVI bVII V', ['dark', 'epic'], 'harmonicMinor'),
    g(1, 'i v bVI bVII', ['sad']),
    g(1, 'i iv bVI V', ['dark', 'tense'], 'harmonicMinor'),
    g(1, 'i7 bVImaj7', ['warm']),
    g(2, 'i bVI bIII bVII', ['epic', 'sad']),
    g(2, 'i iv bVII bIII', ['sad']),
    g(2, 'i bVII bVI V', ['dark', 'epic'], 'harmonicMinor'),
    g(1.5, 'i iv V i', ['dark', 'tense'], 'harmonicMinor'),
    g(1, 'i7 iv7 bVII7 bIIImaj7', ['warm']),
    g(1, 'i bVI', ['dark']),
    g(1, 'I V vi IV', ['bright']),
    g(1, 'vi IV I V', ['bright']),
  ],
  house: [
    g(1, 'i9 bIIImaj7 iv9 bVImaj7', ['warm', 'dreamy']),
    g(1, 'iv9 v7 i9 i9', ['sad']),
    g(0.6, 'i bVI bIII bVII', ['epic']),
    g(1, 'i9 iv9 bVII9 bIIImaj9', ['warm']),
    g(1, 'IVmaj9 V6 iii7 vi9', ['sad']),
    g(2.5, 'i7 iv7', ['warm', 'dark']),
    g(1.5, 'i9 bVIImaj7 bVImaj7 V7sus4', ['warm', 'sad']),
    g(1.5, 'i7 bVImaj7 bVII6 i7', ['warm']),
    g(1.5, 'i9 IV9', ['warm'], 'dorian'),
    g(1, 'i7 v7 bVImaj7 iv7', ['sad']),
    g(1.5, 'vi9 IVmaj9 Imaj9 V9', ['warm', 'bright']),
    g(1.5, 'Imaj7 IVmaj7', ['warm', 'bright']),
    g(1, 'ii9 V9 Imaj9 Imaj9', ['warm']),
    g(1, 'IV V iii vi', ['bright']),
  ],
  ukg: [
    g(1.2, 'i7 bIIImaj7 bVImaj7 bVII7', ['warm', 'dreamy']),
    g(1.2, 'iv9 bVII9 i9 i9', ['warm', 'sad']),
    g(1, 'i9 v7 bVImaj7 bVII6', ['sad']),
    g(1, 'i bVI', ['dark']),
    g(1, 'Imaj9 vi9 ii9 V7sus4', ['warm']),
    g(2.5, 'i9 iv9', ['warm', 'dark']),
    g(1.5, 'i11 bVImaj7 bVII6 iv9', ['warm', 'dreamy']),
    g(1, 'iiø7 V7b9 i9 i9', ['dark', 'tense'], 'harmonicMinor'),
    g(1.5, 'i9 bVImaj9 iv9 V7sus4', ['sad']),
    g(1, 'ii9 V9 Imaj9 vi9', ['warm']),
    g(1, 'IVmaj9 iii7 vi9 V7sus4', ['warm', 'dreamy']),
  ],
  dnb: [
    g(1, 'i9 bVII9 bVImaj9 V7', ['sad'], 'harmonicMinor'),
    g(1, 'iv9 i9 bVImaj7 bVII6', ['dreamy']),
    g(2, 'i9 bVImaj9', ['dreamy', 'sad']),
    g(1.5, 'i bVI bIII bVII', ['epic']),
    g(1.5, 'i9 iv9 bVImaj7 V7', ['sad'], 'harmonicMinor'),
    g(1, 'i bII', ['dark', 'tense'], 'phrygian'),
    g(1.5, 'i7 bVImaj7 iv7 v7', ['sad']),
    g(1, 'i i bVI bVII', ['epic', 'dark']),
    g(1, 'IVmaj7 V iii7 vi9', ['warm', 'epic']),
    g(1, 'Imaj9 V vi9 IVmaj9', ['bright']),
  ],
  jerseyclub: [
    g(1, 'i bIII bVII iv', ['sad']),
    g(1, 'i bVI iv V', ['dark'], 'harmonicMinor'),
    g(1, 'vi IV I V', ['bright']),
    g(1.5, 'i bVI bVII i', ['epic']),
    g(1.5, 'i iv', ['dark']),
    g(1.5, 'i7 bVImaj7 bVII i7', ['warm']),
    g(0.8, 'i bVI bIII bVII', ['epic']),
    g(1, 'i v bVI bVII', ['sad']),
    g(1.5, 'I V vi IV', ['bright']),
    g(1, 'IVmaj7 V iii7 vi', ['bright', 'warm']),
  ],
};

/** What each mood asks of the harmony. */
const MOOD_FEEL: Record<string, Partial<Record<Feeling, number>>> = {
  sombre: { dark: 4, tense: 2, sad: 1 },
  agressif: { dark: 3, tense: 3, epic: 1 },
  'mélancolique': { sad: 4, warm: 1, dark: 1, dreamy: 1 },
  'épique': { epic: 4, dark: 1.5, tense: 1 },
  planant: { dreamy: 4, warm: 1.5, sad: 1 },
  chill: { warm: 3, dreamy: 2, sad: 0.5 },
  romantique: { warm: 3, sad: 1.5, dreamy: 1 },
  'énergique': { epic: 2, bright: 2, tense: 0.5, warm: 0.5 },
  joyeux: { bright: 4, warm: 1.5, epic: 1.5 },
};

const DARK_MOODS = new Set(['sombre', 'agressif', 'mélancolique', 'épique']);

/** The default feeling of each style, when no mood is given. */
const STYLE_FEEL: Record<GenreId, Partial<Record<Feeling, number>>> = {
  trap: { dark: 2.5, sad: 2, tense: 1, epic: 0.5 },
  drill: { dark: 3, tense: 2.5 },
  phonk: { dark: 3, tense: 2 },
  rage: { dark: 2, epic: 2.5 },
  boombap: { warm: 2, dark: 2, sad: 1.5 },
  lofi: { warm: 2.5, dreamy: 2, sad: 1.5 },
  rnb: { warm: 2.5, sad: 2, dreamy: 1 },
  afrobeats: { warm: 2.5, bright: 1.5, sad: 0.5 },
  amapiano: { warm: 2.5, dreamy: 1.5, dark: 1 },
  afrotrap: { sad: 2, epic: 1.5, dark: 1.5 },
  reggaeton: { sad: 2, epic: 1.5, dark: 1 },
  house: { warm: 2.5, sad: 1, bright: 1 },
  ukg: { warm: 2.5, dark: 1.5, dreamy: 1 },
  dnb: { sad: 2, dreamy: 1.5, epic: 1.5, dark: 1 },
  jerseyclub: { epic: 1.5, dark: 1, bright: 1, warm: 1 },
};

/**
 * Picks a progression for a style, a mode family and a mood. `avoid` lists
 * progressions already heard (the last beats), so the next one differs.
 */
export function pickGrille(genreId: string, family: 'minor' | 'major', mood: string, rng: Rng, avoid: string[] = []): Grille | null {
  const id = isGenreId(genreId) ? genreId : undefined;
  const pool = (id !== undefined ? GRILLES[id] : DARK_MINOR).filter((x) => x.family === family);
  if (!pool.length) return null;
  const wants = MOOD_FEEL[mood] ?? (id !== undefined ? STYLE_FEEL[id] : undefined) ?? { dark: 1, sad: 1, warm: 1 };
  return rng.weighted(
    pool.map((x) => {
      let w = x.weight * (0.3 + x.feel.reduce((s, f) => s + (wants[f] ?? 0), 0));
      if (DARK_MOODS.has(mood) && x.feel.includes('bright')) w *= 0.08;
      if (mood === 'joyeux' && x.feel.includes('dark')) w *= 0.15;
      if (avoid.includes(x.chords.join(' '))) w *= 0.15;
      return [x, w] as const;
    }),
  );
}

// ------------------------------------------------------------------ reading a numeral

const NUMERALS: Record<string, number> = { i: 0, ii: 2, iii: 4, iv: 5, v: 7, vi: 9, vii: 11 };
const BASS_DEGREES: Record<string, number> = { '1': 0, b2: 1, '2': 2, b3: 3, '3': 4, '4': 5, '#4': 6, b5: 6, '5': 7, b6: 8, '6': 9, b7: 10, '7': 11 };

/**
 * Builds a chord from a numeral in a key: pitch classes (root, third, fifth,
 * then the colours), the bass when it is not the root, and its name.
 */
export function readNumeral(symbol: string, tonic: number, flats = false): { tones: number[]; bass?: number; name: string } {
  const [head, slash] = symbol.split('/');
  const m = /^(b|#)?(vii|vi|v|iv|iii|ii|i|VII|VI|V|IV|III|II|I)(.*)$/.exec(head);
  if (!m) throw new Error(`unknown chord numeral ${symbol}`);
  const shift = m[1] === 'b' ? -1 : m[1] === '#' ? 1 : 0;
  const root = mod(tonic + NUMERALS[m[2].toLowerCase()] + shift, 12);
  const minor = m[2] === m[2].toLowerCase();
  const suffix = m[3];
  let third = minor ? 3 : 4;
  let fifth = 7;
  const colours: number[] = [];
  let rest = suffix;
  if (rest.startsWith('°')) {
    third = 3;
    fifth = 6;
    rest = rest.slice(1);
    if (rest.startsWith('7')) {
      colours.push(9);
      rest = rest.slice(1);
    }
  } else if (rest.startsWith('ø')) {
    third = 3;
    fifth = 6;
    colours.push(10);
    rest = rest.replace(/^ø7?/, '');
  } else if (rest.startsWith('+')) {
    fifth = 8;
    rest = rest.slice(1);
  }
  const take = (token: string) => {
    if (rest.startsWith(token)) {
      rest = rest.slice(token.length);
      return true;
    }
    return false;
  };
  if (take('maj9')) colours.push(11, 14);
  else if (take('maj7')) colours.push(11);
  else if (take('add9')) colours.push(14);
  else if (take('13')) colours.push(10, 14, 21);
  else if (take('11')) colours.push(10, 14, 17);
  else if (take('9')) colours.push(10, 14);
  else if (take('7')) colours.push(10);
  else if (take('6')) colours.push(9);
  if (take('b9')) colours.push(13);
  if (take('sus4')) third = 5;
  else if (take('sus2')) third = 2;
  const intervals = [0, third, fifth, ...colours];
  const tones: number[] = [];
  for (const iv of intervals) {
    const pc = mod(root + iv, 12);
    if (!tones.includes(pc)) tones.push(pc);
  }
  const bass = slash !== undefined && BASS_DEGREES[slash] !== undefined ? mod(tonic + BASS_DEGREES[slash], 12) : undefined;
  const name = chordName(tones, flats) + (bass !== undefined && bass !== root ? `/${(flats ? NOTE_NAMES_FLAT : NOTE_NAMES)[bass]}` : '');
  return { tones, ...(bass !== undefined && bass !== root ? { bass } : {}), name };
}

/** A progression as chords filling `bars` bars, each chord the same length. */
export function realise(grille: Grille, tonic: number, bars: number, flats = false): ChordInfo[] {
  const n = grille.chords.length;
  const per = Math.max(1, Math.floor(bars / n));
  const out: ChordInfo[] = [];
  let bar = 0;
  let i = 0;
  while (bar < bars) {
    const c = readNumeral(grille.chords[i % n], tonic, flats);
    const len = Math.min(per, bars - bar);
    out.push({ tones: c.tones, name: c.name, bar, bars: len, ...(c.bass !== undefined ? { bass: c.bass } : {}) });
    bar += len;
    i++;
  }
  return out;
}
