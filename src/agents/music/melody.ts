// The melodist. A melody people remember is a short motif, repeated and
// developed: the same rhythm comes back, the pitches follow the chords, the
// phrase asks a question (bars 1-4) and answers it (bars 5-8). Mélo writes a
// skeleton of chord tones on the strong beats first (a contour with one peak),
// then joins them with passing and neighbour notes taken from the scale of the
// chord sounding at that moment, so nothing rubs against the harmony. Several
// drafts are written and the critic keeps the best.

import type { ChordInfo, KeySignature, Note } from '../../core/types';
import { Rng } from '../../core/random';
import { mod, scalePitchClasses } from '../../core/theory';
import { isGenreId, type GenreId, type MelodyStyle } from '../genres';
import { chordAtStep, chordScale, fitOf, isAvoid } from './harmony';
import { metricWeight, scoreMelody, type MelodyScore } from './critic';

export interface MelodyParams {
  bars: number;
  style: MelodyStyle;
  /** 0..1 */
  density: number;
  low: number;
  high: number;
  /** chance of triplet figures */
  triplets: number;
  complexity: number;
  drafts?: number;
  /** keep the rhythm of an existing motif (bridges, second verses) */
  motif?: Motif;
  /** develop rather than state: lower, sparser, falling contour */
  variation?: boolean;
  /** how the melody should feel (mood): its notes, its rubs, its register, its shape */
  expression?: Expression;
}

/**
 * How a melody carries a mood. A dark melody leans on the flat sixth and the
 * minor third, sits low, falls, and lets notes rub before they resolve; a
 * joyful one sings major thirds and sixths, higher, rising, on the chord.
 */
export interface Expression {
  /** chance that a strong beat leans on a note that rubs, then resolves by step (appoggiatura) */
  lean: number;
  /** 0 = sings the chord's notes, 1 = sings the key's colours over every chord */
  modal: number;
  /** degrees of the key (semitones above the tonic) the mood sings, with their weight */
  degrees: Record<number, number>;
  /** semitones: the melody sits lower (dark) or higher (bright) in the instrument */
  register: number;
  contours: Array<[Contour, number]>;
  /** taste for the falling semitone or tone (the sigh) */
  sigh: number;
}

const DEGREES: Record<string, Record<number, number>> = {
  dark: { 0: 1, 3: 0.9, 7: 0.9, 8: 0.8, 10: 0.5, 2: 0.45, 5: 0.5, 1: 0.45, 11: 0.35 },
  sad: { 0: 1, 3: 1, 7: 0.8, 2: 0.7, 8: 0.65, 10: 0.6, 5: 0.6 },
  epic: { 0: 1, 7: 1, 3: 0.8, 10: 0.6, 8: 0.6, 2: 0.5, 5: 0.5 },
  dreamy: { 2: 0.9, 7: 0.9, 0: 0.7, 10: 0.7, 3: 0.6, 4: 0.6, 5: 0.6, 9: 0.5, 11: 0.5 },
  warm: { 0: 0.8, 2: 0.7, 3: 0.9, 4: 0.9, 7: 0.8, 10: 0.6, 5: 0.5, 9: 0.5 },
  bright: { 0: 0.9, 4: 1, 7: 0.9, 9: 0.8, 2: 0.7, 11: 0.3 },
};

const MOOD_EXPRESSION: Record<string, Omit<Expression, 'degrees'> & { degrees: keyof typeof DEGREES }> = {
  sombre: { lean: 0.35, modal: 0.6, degrees: 'dark', register: -4, contours: [['fall', 3], ['wave', 2], ['arch', 1]], sigh: 0.6 },
  agressif: { lean: 0.2, modal: 0.7, degrees: 'dark', register: -3, contours: [['wave', 2], ['fall', 2], ['arch', 1]], sigh: 0.3 },
  'mélancolique': { lean: 0.45, modal: 0.35, degrees: 'sad', register: -5, contours: [['fall', 3], ['arch', 2], ['wave', 1]], sigh: 0.8 },
  'épique': { lean: 0.25, modal: 0.4, degrees: 'epic', register: 1, contours: [['rise', 3], ['arch', 2], ['wave', 1]], sigh: 0.2 },
  planant: { lean: 0.35, modal: 0.3, degrees: 'dreamy', register: 2, contours: [['wave', 3], ['arch', 1], ['fall', 1]], sigh: 0.3 },
  chill: { lean: 0.3, modal: 0.25, degrees: 'warm', register: 0, contours: [['arch', 2], ['wave', 2], ['fall', 1]], sigh: 0.3 },
  romantique: { lean: 0.45, modal: 0.2, degrees: 'warm', register: 0, contours: [['arch', 3], ['fall', 1]], sigh: 0.6 },
  'énergique': { lean: 0.15, modal: 0.3, degrees: 'epic', register: 2, contours: [['rise', 2], ['arch', 2], ['wave', 1]], sigh: 0.1 },
  joyeux: { lean: 0.12, modal: 0.15, degrees: 'bright', register: 3, contours: [['arch', 2], ['rise', 2], ['wave', 1]], sigh: 0 },
};

/** What each style sings when the brief names no mood. */
const STYLE_EXPRESSION: Record<GenreId, string> = {
  trap: 'sombre', drill: 'sombre', phonk: 'agressif', rage: 'épique', boombap: 'mélancolique', lofi: 'chill', rnb: 'romantique',
  afrobeats: 'chill', amapiano: 'planant', afrotrap: 'mélancolique', reggaeton: 'mélancolique', house: 'chill', ukg: 'mélancolique', dnb: 'mélancolique', jerseyclub: 'énergique',
};

/** The expression of a melody for a mood (or the style's own when there is none). */
export function expressionFor(mood: string, genreId: string): Expression {
  const m = MOOD_EXPRESSION[mood] ?? MOOD_EXPRESSION[isGenreId(genreId) ? STYLE_EXPRESSION[genreId] : 'mélancolique'];
  return { ...m, degrees: DEGREES[m.degrees] };
}

/**
 * The few notes of the key a hook keeps coming back to (its identity): drawn
 * from the mood's degrees, so two beats of the same style do not sing the
 * same notes.
 */
function pickCore(e: Expression, key: KeySignature, rng: Rng): number[] {
  const inKey = scalePitchClasses(key);
  const pool = Object.entries(e.degrees)
    .map(([d, w]) => [mod(key.root + Number(d), 12), w] as [number, number])
    .filter(([pc]) => inKey.includes(pc));
  const core: number[] = [];
  for (let k = 0; k < 3 && pool.length; k++) {
    const pc = rng.weighted(pool);
    core.push(pc);
    pool.splice(pool.findIndex(([x]) => x === pc), 1);
  }
  return core;
}

export interface Hit {
  step: number;
  len: number;
}

/** The rhythmic cell a melody is built on, kept so other parts can reuse it. */
export interface Motif {
  rhythm: Hit[];
  /** length of the cell in bars */
  cellBars: 1 | 2;
}

export interface MelodyResult {
  notes: Note[];
  score: number;
  report: string;
  motif: Motif;
  metrics: MelodyScore;
}

// ------------------------------------------------------------------ rhythm

/** Hook cells heard in hip-hop, trap, R&B and pop melodies (one bar). */
const HOOK_CELLS = [
  'x..x..x.x..x..x.', // 3-3-2 / 3-3-2
  'x..x..x...x.x...',
  'x.x..x..x.x..x..',
  'x...x.x.x...x.x.',
  'x..x..x.....x.x.',
  '..x..x..x..x.x..',
  'x.xx..x...x.x...',
  'x..x...x..x.x...',
  'x...x..x..x.....',
  '..x.x..x..x...x.',
  // cellules adultes éparses (3-4 notes) : le hook trap mélancolique
  // respire, il ne babille pas en croches de jeu vidéo
  'x..x......x.....',
  'x.....x...x.....',
  '..x...x.....x...',
  'x...x.....x.x...',
];

// riff afro : 4-6 notes par mesure (avant jusqu'à 9, effet comptine)
const RIFF_CELLS = [
  'x..x..x...x.x...',
  'x.xx..x...x.....',
  'x..x..x.x..x..x.',
  'x.x..x.x..x.x...',
  '..x..x.x..x..x..',
  'x..x.x..x..x.x..',
];

/** Two-bar cells of long notes. */
const SPARSE_CELLS: Array<Array<[number, number]>> = [
  [[0, 6], [6, 2], [8, 8], [24, 6]],
  [[0, 8], [8, 6], [16, 12]],
  [[0, 12], [12, 4], [16, 8], [24, 6]],
  [[2, 6], [8, 8], [18, 6], [24, 8]],
  [[0, 4], [4, 4], [8, 8], [16, 14]],
  [[0, 3], [3, 5], [8, 8], [19, 5], [24, 7]],
];

function cellFromString(s: string, legato: number, rng: Rng): Hit[] {
  const steps: number[] = [];
  for (let i = 0; i < 16; i++) if (s[i] === 'x') steps.push(i);
  return steps.map((step, i) => {
    const next = i + 1 < steps.length ? steps[i + 1] : 16 + steps[0];
    const gap = next - step;
    const len = rng.chance(legato) ? gap - 0.1 : Math.max(0.75, Math.min(gap - 0.1, gap * 0.55));
    return { step, len: Math.round(Math.min(len, 6) * 100) / 100 };
  });
}

function makeCell(style: MelodyStyle, density: number, triplets: number, rng: Rng): Motif {
  if (style === 'sparse') {
    const pool = density > 0.45 ? SPARSE_CELLS.filter((c) => c.length >= 4) : SPARSE_CELLS;
    return { rhythm: rng.pick(pool).map(([step, len]) => ({ step, len })), cellBars: 2 };
  }
  if (style === 'riff') return { rhythm: cellFromString(rng.pick(RIFF_CELLS), 0.35, rng), cellBars: 1 };
  if (style === 'arp') {
    if (rng.chance(triplets)) {
      const out: Hit[] = [];
      for (let s = 0; s < 16 - 0.01; s += 4 / 3) out.push({ step: Math.round(s * 1000) / 1000, len: 1.2 });
      return { rhythm: out, cellBars: 1 };
    }
    // arpège dosé par la densité : cloud planant = 4 notes/mesure
    // (noires), trap/rage gardent leurs grilles historiques
    const grid = density > 0.55 ? 1 : density < 0.3 ? 4 : 2;
    const out: Hit[] = [];
    for (let s = 0; s < 16; s += grid) out.push({ step: s, len: grid * 0.9 });
    return { rhythm: out, cellBars: 1 };
  }
  // hook : 3-5 notes/mesure en densité normale (trap mélancolique),
  // 4 max au calme, 5-7 seulement quand l'énergie le demande vraiment
  const pool = HOOK_CELLS.filter((c) => {
    const n = c.split('x').length - 1;
    return density < 0.35 ? n <= 4 : density > 0.65 ? n >= 5 : n >= 3 && n <= 5;
  });
  let rhythm = cellFromString(rng.pick(pool.length ? pool : HOOK_CELLS), 0.55, rng);
  if (rng.chance(triplets)) {
    // one beat becomes a triplet run (trap / drill flows)
    const beat = rng.pick([4, 8, 12]);
    rhythm = rhythm.filter((h) => h.step < beat || h.step >= beat + 4);
    rhythm.push({ step: beat, len: 1.2 }, { step: beat + 4 / 3, len: 1.2 }, { step: beat + 8 / 3, len: 1.2 });
    rhythm.sort((a, b) => a.step - b.step);
    rhythm = rhythm.map((h) => ({ step: Math.round(h.step * 1000) / 1000, len: h.len }));
  }
  return { rhythm, cellBars: 1 };
}

/** The same cell, a little changed: one note moved, dropped or added. */
function varyCell(rhythm: Hit[], rng: Rng): Hit[] {
  const r = rhythm.map((h) => ({ ...h }));
  const op = rng.next();
  if (op < 0.35 && r.length > 3) {
    r.splice(rng.int(1, r.length - 1), 1);
  } else if (op < 0.7) {
    const free = [2, 3, 6, 7, 10, 11, 14, 15].filter((s) => !r.some((h) => Math.abs(h.step - s) < 1));
    if (free.length) r.push({ step: rng.pick(free), len: 1 });
  } else {
    const i = rng.int(1, Math.max(1, r.length - 1));
    if (r[i]) r[i] = { ...r[i], step: Math.max(0, Math.min(15, r[i].step + rng.pick([-1, 1]))) };
  }
  r.sort((a, b) => a.step - b.step);
  // lengths follow the new gaps
  return r
    .filter((h, i) => i === 0 || h.step - r[i - 1].step >= 0.3)
    .map((h, i, arr) => ({ step: h.step, len: Math.max(0.5, Math.min(h.len, (i + 1 < arr.length ? arr[i + 1].step : 16) - h.step - 0.1)) }));
}

/** The last bar of a phrase: the start of the cell, then a long held note. */
function cadenceCell(rhythm: Hit[], cellBars: number): Hit[] {
  const span = cellBars * 16;
  const half = rhythm.filter((h) => h.step < span / 2 - 0.01);
  const lastStart = half.length ? Math.min(span / 2, Math.ceil(half[half.length - 1].step + 1)) : 0;
  const head = half.map((h, i) => ({ step: h.step, len: Math.min(h.len, (i + 1 < half.length ? half[i + 1].step : lastStart) - h.step - 0.05) }));
  const holdAt = Math.max(lastStart, span / 2);
  return [...head.filter((h) => h.len > 0.2), { step: holdAt, len: span - holdAt - 0.5 }];
}

// ------------------------------------------------------------------ pitch

function pitchesOf(pcs: number[], low: number, high: number): number[] {
  const out: number[] = [];
  for (let p = low; p <= high; p++) if (pcs.includes(mod(p, 12))) out.push(p);
  return out;
}

type Contour = 'arch' | 'fall' | 'rise' | 'wave';

/** Register target (0 = bottom of the range, 1 = top) along a phrase, t in 0..1. */
function contourAt(c: Contour, t: number): number {
  switch (c) {
    case 'arch':
      return 0.35 + 0.5 * Math.sin(Math.PI * Math.min(1, t * 1.15));
    case 'fall':
      return 0.8 - 0.5 * t;
    case 'rise':
      return t < 0.8 ? 0.3 + 0.55 * (t / 0.8) : 0.85 - (t - 0.8) * 1.5;
    default:
      return 0.5 + 0.25 * Math.sin(t * Math.PI * 3);
  }
}

/** How the notes between the strong beats move: the melody's personality. */
type FillMode = 'step' | 'repeat' | 'arp' | 'neighbor';

interface Ctx {
  key: KeySignature;
  chords: ChordInfo[];
  low: number;
  high: number;
  rng: Rng;
  /** weights of the ways weak notes move */
  fill?: Record<FillMode, number>;
  expr?: Expression;
  /** the hook's own notes (pitch classes) */
  core?: number[];
}

function isStrong(h: Hit, local: number): boolean {
  return metricWeight(local) >= 3 || h.len >= 3;
}

/** A note that is still sounding on the next beat is heard against the chord there. */
function crossesBeat(step: number, len: number): boolean {
  return len >= 1 && Math.floor((step + len - 0.05) / 4) > Math.floor(step / 4);
}

/** Picks the strong-beat chord tone: near the contour, near the previous note. */
function strongPitch(c: Ctx, step: number, target: number, prev: number | null, avoidRepeat: number | null): number {
  const chord = chordAtStep(c.chords, step);
  const e = c.expr;
  // with an expression, the colours of the key and the rubs are candidates too
  const pool = e ? [...new Set([...chord.tones, ...chordScale(c.key, chord)])] : chord.tones;
  const cands = pitchesOf(pool, c.low, c.high);
  if (cands.length === 0) return Math.round(target);
  const lean = !!e && c.rng.chance(e.lean);
  let best = cands[0];
  let bestCost = Infinity;
  for (const p of cands) {
    const pc = mod(p, 12);
    let cost = Math.abs(p - target) * 0.55 + (prev === null ? 0 : Math.abs(p - prev) * 0.45);
    if (prev !== null && Math.abs(p - prev) > 9) cost += 4;
    if (avoidRepeat !== null && p === avoidRepeat) cost += 1.5;
    // the root of every chord is the plainest choice: a little less often
    if (pc === chord.tones[0]) cost += 0.6;
    if (e) {
      if (!chord.tones.includes(pc)) {
        // a rub is chosen on purpose (it will resolve by step); a colour costs less the more modal the mood
        if (isAvoid(pc, chord)) cost += lean ? 0.3 : 40;
        else cost += 1.6 - e.modal * 1.1 - (lean ? 0.4 : 0);
      }
      cost -= (e.degrees[mod(pc - c.key.root, 12)] ?? 0) * (0.6 + e.modal * 1.2);
      if (c.core?.includes(pc)) cost -= 0.9;
    }
    cost += c.rng.next() * 1.2;
    if (cost < bestCost) {
      bestCost = cost;
      best = p;
    }
  }
  return best;
}

/**
 * Joins two skeleton notes. A melody that only walks up and down the scale
 * sounds like an exercise: weak notes also repeat (rhythmic hooks), jump
 * between chord tones (arpeggios) or step out and back (neighbour notes).
 */
function fillPitch(c: Ctx, step: number, from: number, to: number | null, k: number, n: number, strongish: boolean, last: number): number {
  const chord = chordAtStep(c.chords, step);
  const scale = pitchesOf(chordScale(c.key, chord), c.low - 2, c.high + 2);
  const tones = pitchesOf(chord.tones, c.low, c.high);
  const near = (list: number[], p: number) => list.reduce((b, x) => (Math.abs(x - p) < Math.abs(b - p) ? x : b), list[0]);
  const at = (i: number) => scale[Math.max(0, Math.min(scale.length - 1, i))];
  const i0 = scale.indexOf(near(scale, last));
  const weights = c.fill ?? { step: 0.45, repeat: 0.2, arp: 0.2, neighbor: 0.15 };
  let mode = c.rng.weighted(Object.entries(weights) as Array<[FillMode, number]>);
  if (mode === 'arp' && tones.length < 2) mode = 'step';
  let pitch: number;
  if (mode === 'repeat') {
    pitch = last;
  } else if (mode === 'neighbor') {
    // out and back: the note after a neighbour returns
    pitch = k % 2 === 0 ? at(i0 + (c.rng.chance(0.6) ? 1 : -1)) : from;
  } else if (mode === 'arp') {
    // the next chord tone towards the target (or away and back)
    const dir = to === null ? (c.rng.chance(0.5) ? 1 : -1) : Math.sign(to - last) || (c.rng.chance(0.5) ? 1 : -1);
    const next = tones.filter((x) => (dir > 0 ? x > last : x < last));
    pitch = next.length ? (dir > 0 ? next[0] : next[next.length - 1]) : near(tones, last);
    if (Math.abs(pitch - last) > 7) pitch = near(tones, last);
  } else if (to === null || to === from) {
    // the sigh: a mood that grieves lets the line fall
    const dir = c.rng.chance(0.55 - 0.35 * (c.expr?.sigh ?? 0)) ? 1 : -1;
    pitch = k % 2 === 0 ? at(i0 + dir) : from;
  } else {
    // a short run towards the target, never past it
    const i1 = scale.indexOf(near(scale, to));
    const dir = Math.sign(i1 - i0);
    pitch = Math.abs(i1 - i0) <= 1 ? (c.rng.chance(0.5) ? last : at(i0 - dir)) : at(i0 + dir);
  }
  void n;
  // on an eighth-note position, a note a semitone above a chord tone rubs: move it
  if (strongish && isAvoid(mod(pitch, 12), chord) && tones.length) pitch = near(tones, pitch);
  return Math.max(c.low, Math.min(c.high, pitch));
}

/** Pitches for a list of hits (absolute steps), skeleton first then the in-between notes. */
function pitchHits(c: Ctx, hits: Hit[], contour: Contour, phraseStart: number, phraseLen: number, start: number | null, endTarget: 'open' | 'close' | null): Note[] {
  const range = c.high - c.low;
  const strongIdx: number[] = [];
  hits.forEach((h, i) => {
    if (i === 0 || isStrong(h, h.step) || i === hits.length - 1) strongIdx.push(i);
  });
  const pitches = new Array<number>(hits.length).fill(NaN);
  let prev = start;
  let lastStrong: number | null = null;
  for (const i of strongIdx) {
    const h = hits[i];
    const t = (h.step - phraseStart) / phraseLen;
    const target = c.low + range * contourAt(contour, Math.max(0, Math.min(1, t)));
    let p = strongPitch(c, h.step, target, prev, lastStrong);
    if (i === hits.length - 1 && endTarget) {
      // the phrase ends: a question (fifth, second) or an answer (tonic, third)
      const chord = chordAtStep(c.chords, h.step);
      const keyPcs = endTarget === 'close' ? [c.key.root, mod(c.key.root + (isMinorKey(c.key) ? 3 : 4), 12)] : [mod(c.key.root + 7, 12), mod(c.key.root + 2, 12)];
      const wanted = pitchesOf(chord.tones.filter((t) => keyPcs.includes(t)), c.low, c.high);
      const pool = wanted.length ? wanted : pitchesOf(chord.tones, c.low, c.high);
      if (pool.length) p = pool.reduce((b, x) => (Math.abs(x - (prev ?? p)) < Math.abs(b - (prev ?? p)) ? x : b), pool[0]);
    }
    pitches[i] = p;
    prev = p;
    lastStrong = p;
  }
  // weak notes between skeleton notes
  for (let s = 0; s < strongIdx.length; s++) {
    const a = strongIdx[s];
    const b = s + 1 < strongIdx.length ? strongIdx[s + 1] : -1;
    const from = pitches[a];
    const to = b >= 0 ? pitches[b] : null;
    const between = b >= 0 ? b - a - 1 : hits.length - a - 1;
    for (let k = 0; k < between; k++) {
      const i = a + 1 + k;
      pitches[i] = fillPitch(c, hits[i].step, from, to, k, between, metricWeight(hits[i].step) >= 2 || crossesBeat(hits[i].step, hits[i].len), k === 0 ? from : pitches[i - 1]);
    }
  }
  // every rub resolves: the next note falls (or rises) by step onto the chord
  for (const i of strongIdx) {
    const chord = chordAtStep(c.chords, hits[i].step);
    if (!isAvoid(mod(pitches[i], 12), chord)) continue;
    const j = i + 1;
    const nextChord = j < hits.length ? chordAtStep(c.chords, hits[j].step) : chord;
    const res = j < hits.length && hits[j].step - hits[i].step <= 8.01 ? [pitches[i] - 1, pitches[i] - 2, pitches[i] + 1, pitches[i] + 2].find((q) => nextChord.tones.includes(mod(q, 12))) : undefined;
    if (res === undefined) {
      const tones = pitchesOf(chord.tones, c.low, c.high);
      if (tones.length) pitches[i] = tones.reduce((b, x) => (Math.abs(x - pitches[i]) < Math.abs(b - pitches[i]) ? x : b), tones[0]);
    } else pitches[j] = res;
  }
  return hits.map((h, i) => ({
    step: Math.round(h.step * 1000) / 1000,
    len: Math.round(h.len * 100) / 100,
    pitch: pitches[i],
    // vélocités dynamiques : accents francs, notes faibles vraiment faibles
    vel: Math.round(Math.max(0.35, Math.min(1, (isStrong(h, h.step) ? 0.88 : 0.62) + c.rng.gauss() * 0.07)) * 100) / 100,
  }));
}

function isMinorKey(key: KeySignature): boolean {
  return ['minor', 'harmonicMinor', 'melodicMinor', 'dorian', 'phrygian', 'minorPentatonic', 'blues'].includes(key.scale);
}

/**
 * Repeats a bar of melody over another chord: keeps every note that still
 * fits (that is what makes a hook catchy) and only moves the strong notes
 * that would clash to the nearest chord tone.
 */
function repeatBar(c: Ctx, bar: Note[], fromBar: number, toBar: number): Note[] {
  const shift = (toBar - fromBar) * 16;
  const out = bar.map((n) => ({ ...n, step: n.step + shift })).sort((a, b) => a.step - b.step);
  for (let i = 0; i < out.length; i++) {
    const n = out[i];
    const chord = chordAtStep(c.chords, n.step);
    const pc = mod(n.pitch, 12);
    const strong = metricWeight(n.step) >= 3 || n.len >= 3;
    const held = metricWeight(n.step) >= 2 || crossesBeat(n.step, n.len);
    // what fits: the chord's notes, its colours, and rubs that still resolve over the new chord
    const fit = fitOf(c.key, c.chords, out, i);
    const fits = strong ? fit !== 'clash' : chordScale(c.key, chord).includes(pc) && !(held && isAvoid(pc, chord) && fit !== 'lean');
    if (!fits) {
      const pool = pitchesOf(strong ? chord.tones : chordScale(c.key, chord), c.low, c.high);
      if (pool.length) n.pitch = pool.reduce((b, x) => (Math.abs(x - n.pitch) < Math.abs(b - n.pitch) ? x : b), pool[0]);
    }
  }
  return out;
}

/**
 * A sequence: the bar's shape moved by as many scale steps as the chord root
 * moved, then fitted (strong notes on chord tones). Hooks are built this way.
 */
function sequenceBar(c: Ctx, bar: Note[], fromBar: number, toBar: number): Note[] {
  const scale = pitchesOf(scaleOfKey(c.key), c.low - 12, c.high + 12);
  const from = chordAtStep(c.chords, fromBar * 16);
  const to = chordAtStep(c.chords, toBar * 16);
  const ri = (pc: number) => scale.findIndex((x) => mod(x, 12) === pc);
  let shift = ri(to.tones[0]) >= 0 && ri(from.tones[0]) >= 0 ? ri(to.tones[0]) - ri(from.tones[0]) : 0;
  const perOct = new Set(scale.map((x) => mod(x, 12))).size || 7;
  shift = ((shift % perOct) + perOct) % perOct;
  if (shift > perOct / 2) shift -= perOct;
  const moved = bar.map((n) => {
    const idx = scale.reduce((bi, x, i) => (Math.abs(x - n.pitch) < Math.abs(scale[bi] - n.pitch) ? i : bi), 0);
    let pitch = scale[Math.max(0, Math.min(scale.length - 1, idx + shift))];
    while (pitch > c.high) pitch -= 12;
    while (pitch < c.low) pitch += 12;
    return { ...n, pitch };
  });
  return repeatBar(c, moved, fromBar, toBar);
}

function scaleOfKey(key: KeySignature): number[] {
  return scalePitchClasses(key);
}

function shiftHits(hits: Hit[], offset: number): Hit[] {
  return hits.map((h) => ({ step: h.step + offset, len: h.len }));
}

/** One four-bar phrase: cell, repeat, variation, cadence. */
function phrase(c: Ctx, motif: Motif, start: number, startPitch: number | null, contour: Contour, end: 'open' | 'close', rng: Rng): Note[] {
  const cb = motif.cellBars;
  const span = cb * 16;
  const out: Note[] = [];
  if (cb === 2) {
    const first = pitchHits(c, shiftHits(motif.rhythm, start), contour, start, 64, startPitch, null);
    const cad = cadenceCell(motif.rhythm, 2);
    const second = pitchHits(c, shiftHits(rng.chance(0.5) ? cad : varyCell(motif.rhythm, rng), start + span), contour, start, 64, first[first.length - 1]?.pitch ?? startPitch, end);
    return [...first, ...second];
  }
  // bar 1: the motif
  const bar1 = pitchHits(c, shiftHits(motif.rhythm, start), contour, start, 64, startPitch, null);
  out.push(...bar1);
  const b0 = start / 16;
  // bar 2: the motif moved with the chord (sequence), or the same rhythm with new pitches
  const bar2 = rng.chance(0.55)
    ? sequenceBar(c, bar1, b0, b0 + 1)
    : pitchHits(c, shiftHits(rng.chance(0.35) ? motif.rhythm : varyCell(motif.rhythm, rng), start + 16), contour, start, 64, bar1[bar1.length - 1]?.pitch ?? startPitch, null);
  out.push(...bar2);
  // bar 3: the motif comes back — repetition with one bounded surprise:
  // half the time it returns as-is (identity), a quarter sequenced with
  // the chord, a quarter with its rhythm varied by one note. A hook that
  // repeats at 0.89 is a loop; around 0.7 it stays in the head.
  const roll = rng.next();
  const bar3 = roll < 0.35
    ? repeatBar(c, bar1, b0, b0 + 2)
    : roll < 0.6
      ? sequenceBar(c, bar1, b0, b0 + 2)
      : pitchHits(c, shiftHits(varyCell(motif.rhythm, rng), start + 32), contour, start, 64, bar2[bar2.length - 1]?.pitch ?? null, null);
  out.push(...bar3);
  // bar 4: cadence, often anticipated: the cadence note is heard a
  // sixteenth early, softly, then lands on the downbeat (pickup).
  const last = out[out.length - 1]?.pitch ?? startPitch;
  const cadence = pitchHits(c, shiftHits(cadenceCell(motif.rhythm, 1), start + 48), contour, start, 64, last, end);
  const pickupChord = chordAtStep(c.chords, start + 47);
  const pickupFits = cadence.length
    && chordScale(c.key, pickupChord).includes(mod(cadence[0].pitch, 12))
    && !isAvoid(mod(cadence[0].pitch, 12), pickupChord);
  if (pickupFits && rng.chance(0.5) && !bar3.some((n) => n.step >= start + 46)) {
    out.push({ step: start + 47, len: 0.9, pitch: cadence[0].pitch, vel: Math.round(Math.max(0.35, cadence[0].vel * 0.68) * 100) / 100 });
  }
  out.push(...cadence);
  return out;
}

function arpDraft(c: Ctx, motif: Motif, bars: number, rng: Rng): Note[] {
  const shape = rng.pick([[0, 1, 2, 1], [0, 2, 1, 2, 3, 2], [0, 1, 2, 3], [2, 1, 0, 1], [0, 2, 3, 1], [0, 1, 2, 3, 2, 1]]);
  const out: Note[] = [];
  let anchor = Math.round(c.low + (c.high - c.low) * 0.35);
  for (let b = 0; b < bars; b++) {
    const chord = chordAtStep(c.chords, b * 16);
    const all = pitchesOf(chord.tones, c.low, c.high);
    // start the arpeggio on the chord tone nearest the previous one: smooth voice leading
    const startIdx = all.reduce((bi, p, i) => (Math.abs(p - anchor) < Math.abs(all[bi] - anchor) ? i : bi), 0);
    const tones = all.slice(startIdx, startIdx + 4);
    if (tones.length === 0) continue;
    anchor = tones[0];
    motif.rhythm.forEach((h, i) => {
      const idx = shape[i % shape.length] % tones.length;
      const step = b * 16 + h.step;
      if (step >= (b + chord.bars) * 16 + 16) return;
      out.push({ step: Math.round(step * 1000) / 1000, len: Math.round(h.len * 100) / 100, pitch: tones[idx], vel: Math.round(Math.max(0.35, Math.min(1, (i % 4 === 0 ? 0.85 : 0.58) + rng.gauss() * 0.04)) * 100) / 100 });
    });
  }
  return out;
}

function draft(key: KeySignature, chords: ChordInfo[], p: MelodyParams, rng: Rng): { notes: Note[]; motif: Motif } {
  const motif = p.motif ?? makeCell(p.style, p.density, p.triplets, rng);
  const c: Ctx = { key, chords, low: p.low, high: p.high, rng };
  const e = p.expression;
  if (e) {
    c.expr = e;
    c.core = pickCore(e, key, rng);
    // a dark melody sits in the low part of the instrument, a bright one higher
    if (e.register < 0) c.high = Math.max(c.low + 12, c.high + e.register);
    else if (e.register > 0) c.low = Math.min(c.high - 12, c.low + e.register);
  }
  if (p.style === 'arp' && motif.cellBars === 1 && !p.variation) {
    return { notes: arpDraft(c, motif, p.bars, rng), motif };
  }
  const contour: Contour = p.variation ? rng.pick(['fall', 'wave']) : e ? rng.weighted(e.contours) : rng.pick(['arch', 'arch', 'arch', 'wave', 'fall', 'rise']);
  c.fill = rng.pick<Record<FillMode, number>>([
    { step: 0.45, repeat: 0.2, arp: 0.2, neighbor: 0.15 },
    { step: 0.25, repeat: 0.45, arp: 0.15, neighbor: 0.15 },
    { step: 0.3, repeat: 0.15, arp: 0.4, neighbor: 0.15 },
    { step: 0.35, repeat: 0.25, arp: 0.1, neighbor: 0.3 },
  ]);
  const out: Note[] = [];
  // the answer phrase reuses the question's first bars: write the question first
  // The tunes people cannot get out of their heads often rise in their first
  // phrase and fall in the second (Jakubowski, Finkel, Stewart & Müllensiefen,
  // 2017): half of the hooks take that shape, the others keep one contour.
  const earworm = !p.variation && rng.chance(0.5);
  const questionContour: Contour = earworm ? 'rise' : contour;
  const answerContour: Contour = earworm ? 'fall' : contour;
  const question = phrase(c, motif, 0, null, questionContour, 'open', rng);
  out.push(...question);
  if (p.bars >= 8) {
    // bars 5-6: the start of the question again; bars 7-8: a new ending that resolves
    const bars56 = repeatBar(c, question.filter((n) => n.step < 32), 0, 4).filter((n) => n.step < 96);
    out.push(...bars56);
    const tail = phrase(c, motif, 64, bars56[bars56.length - 1]?.pitch ?? null, answerContour, 'close', rng).filter((n) => n.step >= 96);
    out.push(...tail);
  }
  for (let b = 8; b < p.bars; b += 8) {
    // longer parts repeat the 8-bar melody over their own chords
    const src = out.filter((n) => n.step < 128);
    for (let k = 0; k < 8 && b + k < p.bars; k++) {
      const bar = src.filter((n) => Math.floor(n.step / 16) === k);
      out.push(...repeatBar(c, bar, k, b + k));
    }
  }
  // respiration adulte : dans la réponse (mesures 5-6), une note faible
  // disparaît — le hook laisse un trou que l'oreille remplit, au lieu de
  // boucler note pour note
  if (p.bars >= 8 && p.style !== 'arp' && rng.chance(0.75)) {
    const cand = out.filter((n) => n.step >= 80 && n.step < 96 && n.len < 2.5 && n.vel < 0.78)
      .sort((a, b) => a.vel - b.vel)[0];
    if (cand) out.splice(out.indexOf(cand), 1);
  }
  const total = p.bars * 16;
  const notes = out
    .filter((n) => n.step < total && Number.isFinite(n.pitch))
    .map((n) => ({ ...n, len: Math.max(0.25, Math.min(n.len, total - n.step)) }))
    .map((n) => (p.variation ? { ...n, vel: Math.round(n.vel * 0.9 * 100) / 100 } : n));
  return { notes: releaseAtChordChanges(dedupe(notes), chords, key), motif };
}

/**
 * A note held over a chord change must belong to the new chord; otherwise it
 * is released just before the change, as a player would.
 */
export function releaseAtChordChanges(notes: Note[], chords: ChordInfo[], key?: KeySignature): Note[] {
  const changes = chords.map((c) => c.bar * 16).filter((x) => x > 0);
  return notes.map((n) => {
    const end = n.step + n.len;
    for (const b of changes) {
      if (b <= n.step + 0.25 || b >= end - 0.25) continue;
      const next = chordAtStep(chords, b + 0.01);
      const pc = mod(n.pitch, 12);
      // a note held over the change that becomes the new chord's ninth or eleventh is a
      // suspension, the sound of the held note; one that grinds is released
      const keeps = next.tones.includes(pc) || (!!key && chordScale(key, next).includes(pc) && !isAvoid(pc, next));
      if (!keeps) return { ...n, len: Math.max(0.25, Math.round((b - n.step - 0.05) * 100) / 100) };
    }
    return n;
  });
}

function dedupe(notes: Note[]): Note[] {
  const seen = new Set<string>();
  return notes
    .sort((a, b) => a.step - b.step)
    .filter((n) => {
      const k = `${Math.round(n.step * 100)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((n, i, arr) => (i + 1 < arr.length && n.step + n.len > arr[i + 1].step ? { ...n, len: Math.max(0.25, arr[i + 1].step - n.step - 0.05) } : n));
}

function targetPerBar(style: MelodyStyle, density: number): number {
  if (style === 'arp') return density < 0.3 ? 4 : 8;
  if (style === 'sparse') return 1.5 + density * 2;
  if (style === 'riff') return 3.5 + density * 2.5;
  return 2.5 + density * 3;
}

export function generateMelody(key: KeySignature, chords: ChordInfo[], p: MelodyParams, rng: Rng): MelodyResult {
  const drafts = Math.max(1, p.drafts ?? 16);
  const target = targetPerBar(p.style, p.variation ? p.density * 0.7 : p.density);
  let best: { notes: Note[]; motif: Motif } | null = null;
  let bestScore = -1;
  let bestMetrics: MelodyScore | null = null;
  for (let i = 0; i < drafts; i++) {
    const d = draft(key, chords, p, rng.fork());
    if (d.notes.length < 2) continue;
    const s = scoreMelody(d.notes, chords, key, p.bars * 16, target);
    const score = s.score + rng.next() * 0.02;
    if (score > bestScore) {
      bestScore = score;
      best = d;
      bestMetrics = s;
    }
  }
  if (!best || !bestMetrics) {
    const d = draft(key, chords, { ...p, style: 'sparse' }, rng.fork());
    best = d;
    bestMetrics = scoreMelody(d.notes, chords, key, p.bars * 16, target);
    bestScore = bestMetrics.score;
  }
  const m = bestMetrics;
  const report = `${drafts} brouillons, meilleur ${Math.round(Math.min(1, bestScore) * 100)}/100 · notes fortes justes (accord, couleur ou appui résolu) ${Math.round(m.chordTones * 100)} %, frottements ${m.clashes}, motif repris ${Math.round(m.repetition * 100)} %, mouvement conjoint ${Math.round(m.stepwise * 100)} %, ambitus ${m.span} demi-tons`;
  return { notes: best.notes, score: bestScore, report, motif: best.motif, metrics: m };
}

/**
 * Keeps the bones of a melody for a verse: the notes on the beats, held
 * longer, a little softer. The hook stays recognisable without crowding a voice.
 */
export function thinMelody(notes: Note[], bars: number, chords?: ChordInfo[]): Note[] {
  const thin = thinNotes(notes, bars);
  return chords ? releaseAtChordChanges(thin, chords) : thin;
}

function thinNotes(notes: Note[], bars: number): Note[] {
  const total = bars * 16;
  const strong = notes.filter((n) => metricWeight(n.step) >= 3 || n.len >= 2);
  const kept = strong.length >= 2 ? strong : notes;
  return kept
    .map((n, i, arr) => {
      const next = i + 1 < arr.length ? arr[i + 1].step : total;
      return { ...n, len: Math.max(n.len, Math.min(next - n.step - 0.1, 6)), vel: Math.round(Math.max(0.35, n.vel - 0.1) * 100) / 100 };
    })
    .filter((n) => n.step < total);
}

/** Repeats a melody written for `fromBars` bars over a part of `bars` bars, fitting it to that part's chords. */
export function fitMelody(key: KeySignature, chords: ChordInfo[], notes: Note[], fromBars: number, bars: number, low: number, high: number): Note[] {
  const c: Ctx = { key, chords, low, high, rng: new Rng(1) };
  const out: Note[] = [];
  for (let b = 0; b < bars; b++) {
    const src = b % fromBars;
    out.push(...repeatBar(c, notes.filter((n) => Math.floor(n.step / 16) === src), src, b));
  }
  return releaseAtChordChanges(out.filter((n) => n.step < bars * 16), chords, key);
}

// ------------------------------------------------------------------ counter-melody

/**
 * Where the counter-melody lives: under the melody when the instrument can go
 * there (a fifth to an octave and a half below its middle), otherwise above it.
 * Two lines in the same register blur into one.
 */
export function counterRange(main: Note[], inst: [number, number]): [number, number] {
  if (main.length === 0) return [Math.max(inst[0], 55), Math.min(inst[1], 79)];
  const sorted = main.map((n) => n.pitch).sort((a, b) => a - b);
  const mid = sorted[Math.floor(sorted.length / 2)];
  const below: [number, number] = [Math.max(inst[0], mid - 19, 50), Math.min(inst[1], mid - 5)];
  if (below[1] - below[0] >= 7) return below;
  const above: [number, number] = [Math.max(inst[0], mid + 5), Math.min(inst[1], mid + 19, 91)];
  if (above[1] - above[0] >= 7) return above;
  return [Math.max(inst[0], 55), Math.min(inst[1], 79)];
}

export interface CounterParams {
  bars: number;
  low: number;
  high: number;
  /** onsets of bass/kick/snare: the counter enters between them, not on them */
  avoidOnsets?: number[];
}

/**
 * A counter-melody in dialogue with the main one (call and response):
 * on even bars it holds a guide tone (third/seventh) entering where the
 * melody rests; on odd bars it echoes the tail of the melody's previous
 * bar — same contour, fitted to this chord's guide tones, softer, placed
 * in the gaps. It never attacks on a melody onset, and avoids the
 * bass/kick onsets it is told about: three voices taking turns, not
 * three voices shouting together.
 */
export function generateCounter(_key: KeySignature, chords: ChordInfo[], main: Note[], p: CounterParams, rng: Rng): Note[] {
  const total = p.bars * 16;
  const out: Note[] = [];
  let prev: number | null = null;
  const mainOnsets = new Set(main.map((n) => Math.round(n.step)));
  const avoid = new Set((p.avoidOnsets ?? []).map((s) => Math.round(s)));
  const sounding = (step: number) => main.filter((n) => n.step <= step + 0.01 && n.step + n.len > step + 0.01).map((n) => n.pitch);
  for (let b = 0; b < p.bars; b++) {
    const barStart = b * 16;
    const chord = chordAtStep(chords, barStart);
    // where the melody is quiet in this bar
    const busy = new Array(16).fill(false);
    for (const n of main) {
      if (n.step >= barStart + 16 || n.step + n.len <= barStart) continue;
      const a = Math.max(0, Math.floor(n.step - barStart));
      const e = Math.min(16, Math.ceil(n.step + Math.min(n.len, 2) - barStart));
      for (let i = a; i < e; i++) busy[i] = true;
    }
    const free = (i: number) => !busy[i] && !mainOnsets.has(barStart + i) && !avoid.has(barStart + i);
    let entry = busy.findIndex((_, i) => i % 2 === 0 && i >= 2 && free(i));
    if (entry < 0) entry = busy.findIndex((_, i) => i >= 2 && !mainOnsets.has(barStart + i));
    if (entry < 0) entry = rng.pick([8, 10, 12]);
    const guide = [chord.tones[1], chord.tones[3] ?? chord.tones[2]].filter((x) => x !== undefined).map((x) => mod(x, 12));
    const cands = pitchesOf(guide.length ? guide : chord.tones, p.low, p.high);
    if (cands.length === 0) continue;
    const pickGuide = (target: number, step: number, pool: number[] = cands): number => {
      const against = sounding(step);
      let best = pool[0];
      let bestCost = Infinity;
      for (const c of pool) {
        let cost = Math.abs(c - target);
        for (const m of against) {
          const iv = mod(Math.abs(m - c), 12);
          if (iv === 1 || iv === 2 || iv === 6 || iv === 10 || iv === 11) cost += 5;
          if (iv === 0) cost += 1.5;
        }
        cost += rng.next() * 0.8;
        if (cost < bestCost) {
          bestCost = cost;
          best = c;
        }
      }
      return best;
    };
    // odd bar: echo the tail of the melody's previous bar (the response)
    const tail = b % 2 === 1 ? main.filter((n) => n.step >= barStart - 16 && n.step < barStart).slice(-3) : [];
    if (tail.length >= 2) {
      let at = entry;
      for (const src of tail) {
        while (at < 14 && mainOnsets.has(barStart + at)) at++;
        if (at >= 15) break;
        // l'accord peut changer en cours de mesure : guide tones de
        // l'accord qui sonne à cette attaque, pas celui du début
        const atChord = chordAtStep(chords, barStart + at);
        const atGuide = [atChord.tones[1], atChord.tones[3] ?? atChord.tones[2]].filter((x) => x !== undefined).map((x) => mod(x, 12));
        const atCands = pitchesOf(atGuide.length ? atGuide : atChord.tones, p.low, p.high);
        const pitch = pickGuide(Math.max(p.low, Math.min(p.high, src.pitch - 12)), barStart + at, atCands.length ? atCands : cands);
        out.push({ step: barStart + at, len: 1.8, pitch, vel: Math.round((0.5 + rng.next() * 0.08) * 100) / 100 });
        prev = pitch;
        at += 3;
      }
      continue;
    }
    const step = barStart + entry;
    const target = prev === null ? (p.low + p.high) / 2 : prev;
    const best = pickGuide(target, step);
    // the held answer gives the floor back before the melody's next phrase
    const nextMain = main.filter((n) => n.step > step + 2).sort((x, y) => x.step - y.step)[0];
    let len = Math.max(2, Math.min(16 - entry, 8 + rng.int(0, 4)) - 0.2);
    if (nextMain) len = Math.max(2, Math.min(len, nextMain.step - step + 1.8));
    out.push({ step, len: Math.round(len * 100) / 100, pitch: best, vel: Math.round((0.6 + rng.next() * 0.08) * 100) / 100 });
    prev = best;
  }
  return out.filter((n) => n.step < total);
}
