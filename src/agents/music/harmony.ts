// The harmonist: picks the key, writes the chord progression of the style,
// voices it smoothly and plays it with the style's rhythm.

import type { ChordInfo, KeySignature, Note, ScaleName } from '../../core/types';
import { Rng } from '../../core/random';
import { buildChord, chordName, heptatonic, mod, prefersFlats, scalePitchClasses, voiceChord, type ChordSpec } from '../../core/theory';
import { pickGrille, realise } from './grilles';
import { pickLearned } from './learned';
import type { ChordRhythm, GenreId, GenreProfile } from '../genres';
import { moodScales } from '../genres';

export function chooseKey(
  genre: GenreProfile, mood: string, rng: Rng, override?: Partial<KeySignature>,
  scaleFamily?: 'minor' | 'major' | 'balanced',
  // Goût de gamme libre (ent-fiab) : scores signés garder/jeter +
  // gammes entendues. Borné, jamais contre une tonalité imposée
  // (override) ni la famille du sous-genre réglé.
  tasteScales?: { scores?: Record<string, number>; seen?: Record<string, number> },
): KeySignature {
  const weights = new Map<ScaleName, number>();
  for (const [s, w] of genre.scales) weights.set(s, (weights.get(s) ?? 0) + w * 2);
  for (const [s, w] of moodScales(mood)) {
    // the mood only pulls towards scales close to the style, except joy: a joyful
    // beat asked for in a minor style gets a real chance of a major key
    const near = genre.scales.some(([g]) => isMinorish(g) === isMinorish(s));
    const pull = mood === 'joyeux' ? 6 : mood === 'énergique' ? (near ? 1.5 : 0.8) : near ? 1 : 0.3;
    weights.set(s, (weights.get(s) ?? 0) + w * pull);
  }
  // a dark, melancholic or epic beat is in a minor key (almost always)
  if (['sombre', 'agressif', 'mélancolique', 'épique'].includes(mood)) {
    for (const [s, w] of weights) if (!isMinorish(s)) weights.set(s, w * 0.08);
  }
  // sous-genre réglé : la famille de gamme demandée pèse vraiment
  // (festif = majeur réel, sombre/drill = mineur ; neutre = équilibré,
  // on ré-ouvre les gammes majeures que le profil trap écrase).
  if (scaleFamily === 'major') {
    for (const [s, w] of weights) weights.set(s, isMinorish(s) ? w * 0.12 : w * 3 + 2);
    if (![...weights.keys()].some((s) => !isMinorish(s))) weights.set('major', 6);
  } else if (scaleFamily === 'minor') {
    for (const [s, w] of weights) if (!isMinorish(s)) weights.set(s, w * 0.08);
  } else if (scaleFamily === 'balanced') {
    if (![...weights.keys()].some((s) => !isMinorish(s))) weights.set('major', 3);
    for (const [s, w] of weights) if (!isMinorish(s)) weights.set(s, Math.max(w, 2.5));
  }
  if (tasteScales && !override?.scale) {
    for (const [s, w] of weights) {
      const score = tasteScales.scores?.[s] ?? 0;
      const seen = tasteScales.seen?.[s] ?? 0;
      // penchant borné ±~2,5× + exploration des gammes peu entendues
      weights.set(s, w * Math.exp(Math.max(-0.9, Math.min(0.9, score * 0.22)))
        * (1 + 0.3 / Math.sqrt(1 + seen)));
    }
  }
  const scale = override?.scale ?? rng.weighted([...weights.entries()]);
  const root = override?.root ?? rng.int(0, 11);
  return { root, scale };
}

export function isMinorish(s: ScaleName): boolean {
  return ['minor', 'harmonicMinor', 'melodicMinor', 'dorian', 'phrygian', 'minorPentatonic', 'blues'].includes(s);
}

export interface HarmonyParams {
  bars: number;
  complexity: number;
  /** add sevenths / ninths (dreamy moods) */
  richness?: number;
  /** the mood of the beat: it picks among the style's progressions */
  mood?: string;
  /** progressions heard recently (or in the other candidates): the next one differs */
  avoid?: string[];
  /** share of chords beyond triads the style uses (the ear's target) */
  color?: number;
}

/** What the harmonist chose, for the melodist and the log. */
export interface Harmony {
  chords: ChordInfo[];
  /** the progression in numerals, e.g. "i bVI iv V" */
  numerals: string;
  /** the scale the melody sings in over it */
  scale: ScaleName;
  feel: string[];
}

/**
 * Adds sevenths and ninths to plain triads, as the style does (lo-fi and R&B
 * almost always, drill and phonk rarely). The tonic minor takes an added
 * ninth (the sound of melodic trap), other minor chords a seventh, major
 * chords a major seventh or an added ninth; the harmonic dominant keeps its
 * pull with a seventh.
 */
export function colorize(chords: ChordInfo[], color: number, rng: Rng, tonic: number, flats = false): ChordInfo[] {
  const rich = chords.filter((c) => c.tones.length >= 4).length / Math.max(1, chords.length);
  const chance = Math.max(0, Math.min(0.9, (color - rich) / Math.max(0.1, 1 - rich)));
  const memo = new Map<string, ChordInfo>();
  return chords.map((c) => {
    if (c.tones.length >= 4) return c;
    const key = `${c.name}`;
    // the same chord gets the same colour every time it comes back
    if (memo.has(key)) return { ...memo.get(key)!, bar: c.bar, bars: c.bars };
    let out = c;
    if (rng.chance(chance)) {
      const r = c.tones[0];
      const iv = c.tones.map((t) => mod(t - r, 12));
      const minor = iv.includes(3) && iv.includes(7);
      const major = iv.includes(4) && iv.includes(7);
      let add: number | null = null;
      if (minor) add = r === tonic ? (rng.chance(0.6) ? 2 : 10) : rng.chance(0.75) ? 10 : 2;
      else if (major && mod(r - tonic, 12) === 7) add = 10;
      else if (major) add = rng.chance(0.55) ? 11 : 2;
      if (add !== null) {
        const tones = [...c.tones, mod(r + add, 12)];
        out = { ...c, tones, name: chordName(tones, flats) + (c.bass !== undefined ? c.name.slice(c.name.indexOf('/')) : '') };
      }
    }
    memo.set(key, out);
    return out;
  });
}

/**
 * The harmonist's progression: one of the style's progressions chosen for
 * the mood (see grilles.ts), coloured like the style. Falls back to the
 * degree templates of the genre profile when a style has none.
 */
export function writeHarmony(genre: GenreProfile, key: KeySignature, p: HarmonyParams, rng: Rng, source: 'grille' | 'learned' = 'grille'): Harmony {
  const family = isMinorish(key.scale) ? 'minor' : 'major';
  // a phrase as the style's real songs play it (counted on 666,000 songs), or one of the crew's progressions
  const learned = source === 'learned' ? pickLearned(genre.id, family, rng, p.avoid) : null;
  const grille = learned ?? pickGrille(genre.id, family, p.mood ?? '', rng, p.avoid);
  if (!grille) {
    const chords = generateProgression(genre, key, p, rng);
    return { chords, numerals: chords.map((c) => c.name).join(' '), scale: key.scale, feel: [] };
  }
  const flats = prefersFlats(key);
  const chords = colorize(realise(grille, key.root, p.bars, flats), p.color ?? 0.4, rng, key.root, flats);
  return { chords, numerals: grille.chords.join(' '), scale: melodicScale(key.scale, grille.mode), feel: grille.feel };
}

/**
 * The scale the melody sings in over a progression: the progression's own
 * (the flat second asks for phrygian, the major dominant for harmonic minor)
 * unless the key was given in another minor scale on purpose.
 */
export function melodicScale(keyScale: ScaleName, wanted?: ScaleName): ScaleName {
  if (!wanted) return keyScale;
  if (isMinorish(keyScale) !== isMinorish(wanted)) return keyScale;
  return wanted;
}

/** Styles where half-diminished sevenths belong (ii ø7 of minor ii-V-i). */
const JAZZY = new Set<GenreId>(['boombap', 'lofi', 'rnb', 'amapiano', 'ukg']);

/**
 * Scale the progression templates are written in: minor templates use
 * natural-minor degrees (the harmonic dominant is asked for explicitly).
 */
function harmonyScale(key: KeySignature): ScaleName {
  const h = heptatonic(key.scale);
  return h === 'harmonicMinor' || h === 'melodicMinor' ? 'minor' : h;
}

function quality(tones: number[]): 'dim' | 'aug' | 'ok' {
  const r = tones[0];
  const third = (tones[1] - r + 12) % 12;
  const fifth = tones.length > 2 ? (tones[2] - r + 12) % 12 : 7;
  if (third === 3 && fifth === 6) return 'dim';
  if (third === 4 && fifth === 8) return 'aug';
  return 'ok';
}

/** Builds a template chord; an accidental diminished / augmented chord gives way to a neighbour of the scale. */
function buildTemplateChord(key: KeySignature, spec: ChordSpec, genreId: GenreId) {
  if (spec.scale) return buildChord(key, spec);
  const scale = harmonyScale(key);
  const first = buildChord(key, { ...spec, scale });
  const q = quality(first.tones);
  if (q === 'ok' || (q === 'dim' && JAZZY.has(genreId) && first.tones.length >= 4)) return first;
  for (const shift of [2, 5, 4]) {
    const alt = buildChord(key, { ...spec, degree: (spec.degree + shift) % 7, scale });
    if (quality(alt.tones) === 'ok') return alt;
  }
  return first;
}

/** Writes a progression that fills `bars` bars. */
export function generateProgression(genre: GenreProfile, key: KeySignature, p: HarmonyParams, rng: Rng): ChordInfo[] {
  const family = isMinorish(key.scale) ? 'minor' : 'major';
  const pool = genre.progressions.filter((x) => !x.family || x.family === family);
  const prog = rng.weighted((pool.length ? pool : genre.progressions).map((x) => [x, x.weight] as const));
  let specs: ChordSpec[] = prog.chords.map((c) => ({ ...c }));
  const [minSize, maxSize] = genre.chordSize;
  const extra = p.richness ?? 0;
  specs = specs.map((s) => {
    const size = s.size ?? Math.min(5, rng.int(minSize, maxSize) + (rng.chance(extra) ? 1 : 0));
    return { ...s, size };
  });
  // substitutions keep the loop from being predictable
  if (p.complexity > 0.3 && specs.length >= 4 && rng.chance(p.complexity * 0.5)) {
    const i = rng.int(1, specs.length - 1);
    const s = specs[i];
    const choice = rng.next();
    // the relative chord, in the key's own scale
    if (choice < 0.4) specs[i] = { ...s, degree: (s.degree + 2) % 7, scale: undefined };
    else if (choice < 0.7) specs[i] = { ...s, sus: rng.pick([2, 4] as const), size: 3 };
    else specs[i] = { ...s, size: Math.min(5, (s.size ?? 3) + 1) };
    // a substitution that lands on its neighbour's root adds nothing: keep the original
    const root = (sp: ChordSpec) => buildTemplateChord(key, sp, genre.id).tones[0];
    const r = root(specs[i]);
    if (r === root(specs[i - 1]) || (i + 1 < specs.length && r === root(specs[i + 1]))) specs[i] = s;
  }
  const n = specs.length;
  const barsPer = Math.max(1, Math.floor(p.bars / n));
  const out: ChordInfo[] = [];
  let bar = 0;
  let i = 0;
  while (bar < p.bars) {
    const spec = specs[i % n];
    const built = buildTemplateChord(key, spec, genre.id);
    const len = Math.min(barsPer, p.bars - bar);
    out.push({ tones: built.tones, name: built.name, bar, bars: len });
    bar += len;
    i++;
  }
  return out;
}

/** Repeats a progression to fill `bars` bars. */
export function tileProgression(chords: ChordInfo[], bars: number): ChordInfo[] {
  if (chords.length === 0) return [];
  const span = Math.max(...chords.map((c) => c.bar + c.bars));
  const out: ChordInfo[] = [];
  for (let o = 0; o < bars; o += span) {
    for (const c of chords) {
      if (o + c.bar >= bars) break;
      out.push({ ...c, bar: o + c.bar, bars: Math.min(c.bars, bars - o - c.bar) });
    }
  }
  return out;
}

// bridges: another colour of the key, ending on the chord that leads home
const CONTRAST_MINOR: ChordSpec[][] = [
  [{ degree: 3 }, { degree: 5 }, { degree: 3 }, { degree: 4, scale: 'harmonicMinor' }],
  [{ degree: 5 }, { degree: 6 }, { degree: 3 }, { degree: 4, scale: 'harmonicMinor' }],
  [{ degree: 3 }, { degree: 0 }, { degree: 5 }, { degree: 4, scale: 'harmonicMinor' }],
  [{ degree: 5 }, { degree: 3 }, { degree: 6 }, { degree: 6 }],
];
const CONTRAST_MAJOR: ChordSpec[][] = [
  [{ degree: 3 }, { degree: 4 }, { degree: 2 }, { degree: 5 }],
  [{ degree: 5 }, { degree: 3 }, { degree: 1 }, { degree: 4 }],
  [{ degree: 3 }, { degree: 3 }, { degree: 0 }, { degree: 4 }],
  [{ degree: 1 }, { degree: 4 }, { degree: 5 }, { degree: 4 }],
];

/** Styles that think in loops (modal): no dominant pulled from harmonic minor at the end of parts. */
const MODAL = new Set<GenreId>(['trap', 'drill', 'phonk', 'rage', 'afrotrap', 'jerseyclub', 'dnb']);

/**
 * The bridge with the style's progressions: another one of the same mood
 * (never the hook's), so the song breathes without leaving its world.
 */
export function contrastHarmony(genre: GenreProfile, key: KeySignature, main: Harmony, p: HarmonyParams, rng: Rng): ChordInfo[] {
  const family = isMinorish(key.scale) ? 'minor' : 'major';
  for (let i = 0; i < 6; i++) {
    const grille = pickGrille(genre.id, family, p.mood ?? '', rng, [main.numerals, ...(p.avoid ?? [])]);
    if (!grille || grille.chords.join(' ') === main.numerals) continue;
    const flats = prefersFlats(key);
    const chords = colorize(realise(grille, key.root, 4, flats), p.color ?? 0.4, rng, key.root, flats);
    // a bridge that starts where the hook starts is no contrast
    if (chords[0].tones[0] === main.chords[0]?.tones[0] && chords.length > 1) {
      const rotated = [...chords.slice(1), chords[0]].map((c, k) => ({ ...c, bar: k * (c.bars || 1) }));
      return rotated;
    }
    return chords;
  }
  return contrastProgression(genre, key, main.chords, rng);
}

/** The bridge: a different colour of the same key, ending on a chord that leads back to the hook. */
export function contrastProgression(genre: GenreProfile, key: KeySignature, main: ChordInfo[], rng: Rng): ChordInfo[] {
  const minor = isMinorish(key.scale);
  const pool = (minor ? CONTRAST_MINOR : CONTRAST_MAJOR).filter((t) => {
    const first = buildTemplateChord(key, { ...t[0], size: 3 }, genre.id);
    return main.length === 0 || first.tones[0] !== main[0].tones[0];
  });
  let tpl = rng.pick(pool.length ? pool : minor ? CONTRAST_MINOR : CONTRAST_MAJOR);
  // modal styles end on the seventh degree rather than a harmonic dominant
  if (MODAL.has(genre.id) && minor && rng.chance(0.5)) tpl = [...tpl.slice(0, 3), { degree: 6 }];
  const [minSize, maxSize] = genre.chordSize;
  const out: ChordInfo[] = [];
  tpl.forEach((spec, i) => {
    const built = buildTemplateChord(key, { ...spec, size: spec.size ?? rng.int(minSize, maxSize) }, genre.id);
    out.push({ tones: built.tones, name: built.name, bar: i, bars: 1 });
  });
  return out;
}

/**
 * The end of a part becomes a two-bar cadence that pulls back to the start
 * of the loop: a pre-dominant bar (iiø7, a borrowed iv / ♭VI / ♭II, or the
 * secondary dominant V/V where the style speaks that language) then the
 * dominant bar. Modal styles (trap, drill…) keep their VII, approached by
 * a borrowed colour instead of a classical dominant. The choice is a hash
 * of key/genre/length: deterministic for a given brief, no rng consumed.
 * Short parts (< 4 bars) keep the single dominant bar.
 */
export function withTurnaround(chords: ChordInfo[], key: KeySignature, genre: GenreProfile, bars: number): ChordInfo[] {
  if (chords.length === 0 || bars < 2) return chords;
  const minor = isMinorish(key.scale);
  const modal = MODAL.has(genre.id) && minor;
  const spec: ChordSpec = modal ? { degree: 6, size: 3 } : minor ? { degree: 4, scale: 'harmonicMinor', size: genre.chordSize[1] >= 4 ? 4 : 3 } : { degree: 4, size: genre.chordSize[1] >= 4 ? 4 : 3 };
  const built = buildTemplateChord(key, spec, genre.id);
  const last = chords[chords.length - 1];
  const cutAt = bars >= 4 ? bars - 2 : bars - 1;
  // pre-dominant colours, intervals above the tonic
  const jazzy = JAZZY.has(genre.id) || genre.id === 'house' || genre.id === 'afrobeats' || genre.id === 'reggaeton';
  const preOptions: number[][] = modal
    ? [[1, 5, 8], [8, 0, 3]] // borrowed ♭II (phrygian) or ♭VI into VII
    : minor
      ? jazzy ? [[2, 5, 8, 0], [2, 6, 9, 0], [8, 0, 3, 7]] : [[2, 5, 8, 0], [8, 0, 3]] // iiø7, V/V, ♭VImaj7
      : jazzy ? [[2, 5, 9, 0], [2, 6, 9, 0], [5, 8, 0]] : [[2, 5, 9, 0], [5, 8, 0]]; // ii7, V/V, borrowed iv
  const hash = Math.abs(key.root * 7 + bars * 3 + genre.id.length * 5 + chords.length);
  const preIv = preOptions[hash % preOptions.length];
  const flats = prefersFlats(key);
  const preTones = preIv.map((iv) => mod(key.root + iv, 12));
  const pre: ChordInfo = { tones: preTones, name: chordName(preTones, flats), bar: cutAt, bars: 1 };
  if (bars >= 4) {
    const penult = chords.find((c) => c.bar <= cutAt && c.bar + c.bars > cutAt);
    if (last.tones[0] === built.tones[0] && penult && penult.tones[0] === preTones[0]) return chords;
  } else if (last.tones[0] === built.tones[0]) return chords;
  const out: ChordInfo[] = [];
  for (const c of chords) {
    if (c.bar + c.bars <= cutAt) out.push(c);
    else if (c.bar < cutAt) out.push({ ...c, bars: cutAt - c.bar });
  }
  if (bars >= 4) out.push(pre);
  out.push({ tones: built.tones, name: built.name, bar: bars - 1, bars: 1 });
  return out;
}

/** The chord sounding at a step (chords can last half a bar). */
export function chordAtStep(chords: ChordInfo[], step: number): ChordInfo {
  const bar = step / 16 + 1e-6;
  return chords.find((c) => bar >= c.bar && bar < c.bar + c.bars) ?? (bar < (chords[0]?.bar ?? 0) ? chords[0] : chords[chords.length - 1]);
}

/**
 * The notes that sound right over a chord: the key's scale, where a chord
 * tone foreign to the key (the raised seventh of a dominant, a borrowed
 * chord) replaces the scale note a semitone away.
 */
const chordScaleCache = new Map<string, number[]>();
/** Tableau en cache partagé (clé + tons) : lecture seule pour les appelants. */
export function chordScale(key: KeySignature, chord: ChordInfo): number[] {
  const id = `${key.root}|${key.scale}|${chord.tones.join(',')}`;
  let cached = chordScaleCache.get(id);
  if (cached) return cached;
  const scale = scalePitchClasses(key);
  const tones = chord.tones.map((t) => mod(t, 12));
  const out = new Set<number>(tones);
  for (const pc of scale) {
    const clash = tones.some((t) => !scale.includes(t) && (mod(t - pc, 12) === 1 || mod(pc - t, 12) === 1));
    if (!clash) out.add(pc);
  }
  cached = [...out].sort((a, b) => a - b);
  if (chordScaleCache.size > 256) chordScaleCache.clear();
  chordScaleCache.set(id, cached);
  return cached;
}

/** A semitone above a chord tone (and not one itself): rubs when held on a strong beat. */
export function isAvoid(pc: number, chord: ChordInfo): boolean {
  return !chord.tones.includes(pc) && chord.tones.some((t) => mod(pc - t, 12) === 1);
}

export type Fit = 'chord' | 'colour' | 'lean' | 'clash';

/**
 * How a note sits on its chord, as a musician hears it:
 *   chord  one of the chord's notes (or its bass);
 *   colour a ninth, eleventh, thirteenth of the key that does not rub;
 *   lean   a note that rubs (an appoggiatura, a suspension) and then
 *          resolves by step onto the chord: the expressive notes of a melody;
 *   clash  a note that rubs and stays.
 * `notes` must be sorted by step; `i` is the note's index.
 */
export function fitOf(key: KeySignature, chords: ChordInfo[], notes: Note[], i: number): Fit {
  const n = notes[i];
  const chord = chordAtStep(chords, n.step);
  const pc = mod(n.pitch, 12);
  if (chord.tones.includes(pc) || chord.bass === pc) return 'chord';
  if (chordScale(key, chord).includes(pc) && !isAvoid(pc, chord)) return 'colour';
  const next = notes[i + 1];
  if (next && next.step - n.step <= 8.01 && Math.abs(next.pitch - n.pitch) <= 2 && next.pitch !== n.pitch) {
    const nc = chordAtStep(chords, next.step);
    if (nc.tones.includes(mod(next.pitch, 12))) return 'lean';
  }
  return 'clash';
}

// strum adulte : 5-6 frappes/mesure (avant 7-8, effet ukulélé comptine)
const STRUM_PATTERNS = ['x..x..x.x..x..x.', 'x..x...x..x.x...', 'x.x..x..x.x.....', 'x..x.x..x..x....'];
const SYNC_PATTERNS = ['x..x..x...x..x..', 'x..x..x.x..x..x.', '..x..x....x..x..', 'x.....x...x..x..'];
const STAB_PATTERNS = ['..x...x...x...x.', '..x..x....x..x..', 'x..x..x...x...x.', '..x...x..x....x.'];
const COMP_PATTERNS: Array<Array<[number, number, number]>> = [
  [[0, 6, 0.75], [6, 2, 0.5], [10, 6, 0.7]],
  [[0, 3, 0.75], [3, 1, 0.4], [8, 8, 0.7]],
  [[0, 10, 0.75], [10, 2, 0.5], [14, 2, 0.45]],
  [[0, 16, 0.72]],
];

/** Instruments that hold notes: they play sustained chords, never strums or stabs. */
const SUSTAINED = new Set(['pad', 'strings', 'choir']);

/** The chord rhythm an instrument can actually play (a pad is not strummed). */
export function chordRhythmFor(preset: string | undefined, rhythm: ChordRhythm): ChordRhythm {
  return preset && SUSTAINED.has(preset) && rhythm !== 'sustain' ? 'sustain' : rhythm;
}

export interface ChordPartParams {
  rhythm: ChordRhythm;
  low: number;
  high: number;
  bars: number;
  /** melody notes: the comping leaves them room and stays under them */
  avoid?: Note[];
  /** part energy 0..1: at hook/drop level the comping moves, never holds */
  energy?: number;
}

function overlap(pattern: string, avoid: Note[], bars: number): number {
  const on = new Set(avoid.map((n) => Math.round(n.step)));
  let n = 0;
  for (let b = 0; b < bars; b++) for (let i = 0; i < 16; i++) if (pattern[i] === 'x' && on.has(b * 16 + i)) n++;
  return n;
}

/** Of a family of rhythms, the one that gets least in the melody's way. */
function leastInTheWay(patterns: string[], avoid: Note[] | undefined, bars: number, rng: Rng): string {
  if (!avoid || avoid.length === 0) return rng.pick(patterns);
  const scored = patterns.map((p) => ({ p, c: overlap(p, avoid, bars) + rng.next() * 0.9 }));
  scored.sort((a, b) => a.c - b.c);
  return scored[0].p;
}

/** Notes of the chord track. */
export function chordPart(chords: ChordInfo[], p: ChordPartParams, rng: Rng): Note[] {
  const notes: Note[] = [];
  let prev: number[] | null = null;
  // the chords stay under the melody (its held notes; quick passing notes may dip)
  let high = p.high;
  if (p.avoid && p.avoid.length >= 4) {
    const held = p.avoid.filter((n) => n.len >= 1.5);
    const sorted = (held.length >= 3 ? held : p.avoid).map((n) => n.pitch).sort((a, b) => a - b);
    const floor = sorted[Math.floor(sorted.length * 0.05)];
    high = Math.max(p.low + 9, Math.min(high, floor - 1));
  }
  // a colour of the chord (seventh, ninth) a semitone from a melody note held over it
  // grinds: the pianist leaves it out of that chord
  const melodyAt = (from: number, to: number) => (p.avoid ?? []).filter((n) => n.len >= 1 && n.step < to && n.step + n.len > from).map((n) => n.pitch);
  const spare = (voicing: number[], tones: number[], from: number, to: number) => {
    const mel = melodyAt(from, to);
    if (!mel.length || voicing.length <= 3) return voicing;
    const core = new Set(tones.slice(0, 3).map((t) => mod(t, 12)));
    return voicing.filter((v) => core.has(mod(v, 12)) || !mel.some((m) => [1, 13].includes(Math.abs(m - v))));
  };
  const strum = leastInTheWay(STRUM_PATTERNS, p.avoid, p.bars, rng);
  const sync = leastInTheWay(SYNC_PATTERNS, p.avoid, p.bars, rng);
  const stab = leastInTheWay(STAB_PATTERNS, p.avoid, p.bars, rng);
  const compPool = (p.energy ?? 0) >= 0.85 ? COMP_PATTERNS.filter((c) => c.length >= 2) : COMP_PATTERNS;
  const comp = rng.pick(compPool);
  for (const ch of chords) {
    const voicing = voiceChord(ch.tones, prev, p.low, high);
    prev = voicing;
    const start = ch.bar * 16;
    const len = ch.bars * 16;
    const end = start + len;
    const add = (step: number, l: number, vel: number, spread = 0, upStroke = false) => {
      if (step >= end - 0.01) return;
      const spared = spare(voicing, ch.tones, step, step + l);
      const order = upStroke ? [...spared].reverse() : spared;
      order.forEach((pitch, i) => {
        notes.push({
          step: Math.round((step + i * spread) * 1000) / 1000,
          len: Math.round(Math.max(0.25, Math.min(l - i * spread, end - step - i * spread - 0.05)) * 100) / 100,
          pitch,
          vel: Math.round(Math.max(0.2, Math.min(1, vel + rng.gauss() * 0.03)) * 100) / 100,
        });
      });
    };
    switch (p.rhythm) {
      case 'sustain':
        // v7 : accord tenu respiré — ré-attaque douce à mi-durée
        // (avant : un bloc de 16-32 pas à vélocité constante, nappe
        // statique mesurée len moyenne 15,7 pas en rap mélancolique).
        if (len >= 16) {
          add(start, len / 2 - 0.1, 0.68, 0.02);
          add(start + len / 2, len / 2 - 0.15, 0.54, 0.03);
        } else {
          add(start, len - 0.15, 0.68);
        }
        break;
      case 'pulse':
        for (let s = 0; s < len; s += 2) add(start + s, 1.6, s % 4 === 0 ? 0.75 : 0.6);
        break;
      case 'stabs':
      case 'strum':
      case 'syncopated': {
        const pat = p.rhythm === 'stabs' ? stab : p.rhythm === 'strum' ? strum : sync;
        for (let s = Math.ceil(start); s < end; s++) {
          const i = ((s % 16) + 16) % 16;
          if (pat[i] !== 'x') continue;
          if (p.rhythm === 'strum') add(s, 0.9, i % 4 === 0 ? 0.78 : 0.58, 0.04, i % 2 === 1);
          else add(s, p.rhythm === 'stabs' ? 1.2 : 1.8, i % 4 === 0 ? 0.75 : 0.62);
        }
        break;
      }
      case 'comp':
        for (let b = Math.floor(start / 16) * 16; b < end; b += 16) {
          for (const [at, l, v] of comp) if (b + at >= start) add(b + at, l - 0.1, v, 0.03);
        }
        break;
      case 'arp': {
        const tones = [...voicing, voicing[0] + 12];
        let k = 0;
        for (let s = start; s < end; s += 1) {
          const idx = k % (tones.length * 2 - 2);
          const pitch = idx < tones.length ? tones[idx] : tones[tones.length * 2 - 2 - idx];
          notes.push({ step: s, len: 0.9, pitch, vel: s % 4 === 0 ? 0.78 : 0.6 });
          k++;
        }
        break;
      }
    }
  }
  return notes;
}

/** A pad holding the chord tones high up (counter / pad tracks). */
export function padPart(chords: ChordInfo[], low: number, high: number): Note[] {
  const notes: Note[] = [];
  let prev: number[] | null = null;
  for (const ch of chords) {
    const tones = ch.tones.slice(0, 3);
    const v = voiceChord(tones, prev, low, high);
    prev = v;
    for (const pitch of v) notes.push({ step: ch.bar * 16, len: ch.bars * 16 - 0.1, pitch, vel: 0.55 });
  }
  return notes;
}
