// The drummer: programs the drums of a style from reference grooves (or
// from real drummers' grooves for the organic styles), writes each part of
// the song differently (intro, verse, hook, bridge, build), varies every
// four bars, fills at the end of phrases, adds hi-hat rolls and ghost notes,
// plays it all with the feel learned from real drummers, and keeps the best
// of several takes (scored by the critic).

import type { DrumType, Note, TrackRole } from '../../core/types';
import { Rng } from '../../core/random';
import type { DrumSpec, GenreProfile, RollKind } from '../genres';
import { scoreDrums, syncopation, type DrumReference } from './critic';
import type { DrumMode } from './direction';
import { applyFeel, grooveCells, pickTrainedFill, pickTrainedGroove, placementPrior, priorGhostSpots, priorSelectionBonus, type Feel, type TrainedGroove } from './groove';

export interface DrumTrackRef {
  id: string;
  role: TrackRole;
  type: DrumType;
}

export interface DrumParams {
  bars: number;
  /** -1 (sparse) .. 1 (busy) */
  density: number;
  /** multiplier on the style's roll rate, 0..2 */
  rolls: number;
  /** 0..1, how much the groove moves between bars */
  complexity: number;
  /** B = verse: lighter than the hook */
  variant: 'A' | 'B';
  /** a fill at the end of the part */
  fill: boolean;
  takes?: number;
  /** what this part of the song needs from the drums */
  mode?: DrumMode;
  /** open hats, percussion and cymbals (the hook's extra layers) */
  extras?: boolean;
  /** the feel learned from real drummers */
  feel?: Feel;
  /** club intro: the kick plays (DJs mix on it) */
  club?: boolean;
  /** the hats change pattern halfway through the part */
  switchUp?: boolean;
}

export interface DrumResult {
  notes: Record<string, Note[]>;
  score: number;
  report: string;
}

const VEL: Record<string, number> = { X: 1, x: 0.88, o: 0.48 };

function expand(pattern: string, length: number): Array<number | null> {
  const out: Array<number | null> = [];
  for (let i = 0; i < length; i++) {
    const ch = pattern[i % pattern.length];
    out.push(ch in VEL ? VEL[ch] : null);
  }
  return out;
}

export function findSpec(genre: GenreProfile, ref: Pick<DrumTrackRef, 'role' | 'type'>): DrumSpec | undefined {
  return (
    genre.drums.find((d) => d.role === ref.role && d.type === ref.type) ??
    genre.drums.find((d) => d.role === ref.role) ??
    genre.drums.find((d) => d.type === ref.type)
  );
}

/** What the style's reference grooves look like, for the critic. */
export function drumReference(genre: GenreProfile): DrumReference {
  const avg = (role: TrackRole, f: (n: Note[]) => number, fallback: number) => {
    const spec = genre.drums.find((d) => d.role === role);
    if (!spec) return fallback;
    const vals = spec.patterns.map((p) => {
      const cells = expand(p, Math.max(16, p.length));
      const notes = cells.flatMap((v, i) => (v === null ? [] : [{ step: i, len: 1, pitch: 60, vel: v }]));
      return f(notes) * (role === 'kick' || role === 'hat' || role === 'snare' ? 16 / Math.max(16, p.length) : 1);
    });
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  };
  return {
    kickDensity: avg('kick', (n) => n.length, 3),
    kickSync: (() => {
      const spec = genre.drums.find((d) => d.role === 'kick');
      if (!spec) return 0.3;
      const s = spec.patterns.map((p) =>
        syncopation(expand(p, p.length).flatMap((v, i) => (v === null ? [] : [{ step: i, len: 1, pitch: 60, vel: v }]))),
      );
      return s.reduce((a, b) => a + b, 0) / s.length;
    })(),
    hatDensity: avg('hat', (n) => n.length, 8),
    snareDensity: avg('snare', (n) => n.length, 2),
  };
}

/** Hits a variation must keep: the kick on the one, the backbeat. */
function isBackbone(role: TrackRole, step: number, base: Array<number | null>): boolean {
  if (role === 'kick' && (step % 16 === 0 || (step % 16 === 8 && base[step] !== null && base[step] !== undefined))) return true;
  return (role === 'snare' || role === 'clap') && (base[step] ?? 0) > 0.6;
}

/** One change in one bar: a kick moved or added, a hat added or removed. */
function varyBar(role: TrackRole, cells: Array<number | null>, base: Array<number | null>, bar: number, rng: Rng, protect: Set<number>, feel?: Feel): void {
  // Priors Groove MIDI (styles joués) : les syncopes ajoutées tombent là
  // où les batteurs de la famille frappent vraiment. Sans priors, tirage
  // uniforme historique, strictement inchangé.
  const pickCell = (candidates: number[]): number => {
    if (!feel?.priors || candidates.length < 2) return rng.pick(candidates);
    return rng.weighted(candidates.map((x) => [x, 0.12 + placementPrior(feel.family, role, undefined, x % 16) * feel.priors!] as const));
  };
  const o = bar * 16;
  const hits: number[] = [];
  for (let i = 0; i < 16; i++) if (cells[o + i] !== null && cells[o + i] !== undefined) hits.push(o + i);
  const op = rng.next();
  if (role === 'kick') {
    if (op < 0.4 && hits.length > 1) {
      const h = rng.pick(hits.filter((x) => x % 16 !== 0));
      if (h !== undefined) {
        const to = h + rng.pick([-2, -1, 1, 2]);
        if (to > o && to < o + 16 && cells[to] === null && !protect.has(to)) {
          cells[to] = cells[h];
          cells[h] = null;
        }
      }
    } else if (op < 0.8) {
      const candidates = [3, 6, 7, 11, 13, 14, 15].map((x) => o + x).filter((x) => cells[x] === null && !protect.has(x));
      if (candidates.length) cells[pickCell(candidates)] = rng.chance(0.5) ? 0.88 : 0.7;
    } else if (hits.length > 2) {
      const removable = hits.filter((x) => !isBackbone(role, x, base));
      if (removable.length) cells[rng.pick(removable)] = null;
    }
  } else if (role === 'hat' || role === 'perc' || role === 'openhat') {
    if (op < 0.6) {
      const odd = [1, 3, 5, 7, 9, 11, 13, 15].map((x) => o + x).filter((x) => cells[x] === null);
      if (odd.length) cells[pickCell(odd)] = 0.6;
    } else if (hits.length > 3) {
      cells[rng.pick(hits)] = null;
    }
  }
}

/**
 * How a producer lays a groove over a part: the core bar (or two) repeats;
 * the second bar of each pair may answer with one small change (decided once,
 * so it comes back every time); the bar before each phrase end moves a
 * little more. The groove keeps its identity and still breathes.
 */
function arrangeGroove(role: TrackRole, core: Array<number | null>, unit: number, length: number, p: DrumParams, rng: Rng, protect: Set<number>): Array<number | null> {
  const cells: Array<number | null> = [];
  for (let i = 0; i < length; i++) cells.push(core[i % unit]);
  if (role !== 'kick' && role !== 'hat' && role !== 'perc' && role !== 'openhat') return cells;
  const bars = Math.floor(length / 16);
  // the answer bar, made once
  const answer = core.slice(0, 16);
  if (unit === 16 && rng.chance(0.25 + p.complexity * 0.45)) {
    varyBar(role, answer, core, 0, rng, new Set([...protect].map((x) => x % 16)), p.feel);
    for (let b = 1; b < bars; b += 2) {
      if ((b + 1) % 4 === 0) continue; // phrase ends get their own change
      for (let i = 0; i < 16; i++) cells[b * 16 + i] = answer[i];
    }
  }
  // the bar that closes each 4-bar phrase moves
  for (let b = 3; b < bars; b += 4) {
    if (rng.chance(0.45 + p.complexity * 0.4)) varyBar(role, cells, core, b, rng, protect, p.feel);
  }
  return cells;
}

function applyDensity(role: TrackRole, cells: Array<number | null>, base: Array<number | null>, density: number, rng: Rng): void {
  if (Math.abs(density) < 0.05) return;
  if (role === 'snare' || role === 'clap') return;
  // a four-on-the-floor kick (house, reggaeton, amapiano) never loses a beat
  if (role === 'kick' && [0, 4, 8, 12].every((i) => base[i] !== null && base[i] !== undefined)) {
    for (let i = 0; i < cells.length; i++) if (i % 4 !== 0 && cells[i] !== null && density < 0 && rng.chance(-density * 0.3)) cells[i] = null;
    return;
  }
  for (let i = 0; i < cells.length; i++) {
    if (density > 0 && cells[i] === null && (role === 'hat' || role === 'perc') && rng.chance(density * 0.18)) {
      cells[i] = 0.55;
    } else if (density < 0 && cells[i] !== null && !isBackbone(role, i, base) && rng.chance(-density * 0.3)) {
      cells[i] = null;
    }
  }
}

function accent(step: number): number {
  const s = step % 16;
  if (s % 4 === 0) return 1;
  if (s % 2 === 0) return 0.8;
  return 0.62;
}

function toNotes(cells: Array<number | null>, spec: DrumSpec | undefined, humanize: number, rng: Rng): Note[] {
  const out: Note[] = [];
  for (let i = 0; i < cells.length; i++) {
    const v = cells[i];
    if (v === null) continue;
    let vel = v;
    if (spec?.accentByBeat && v > 0.6) vel = v * accent(i);
    vel = Math.max(0.15, Math.min(1, vel + rng.gauss() * 0.04));
    // Pas de jitter ici : il déplaçait les frappes hors grille AVANT
    // applyFeel, qui ne reconnaissait plus la position et sautait le
    // pocket appris (32-82 % des frappes selon le genre). Le timing
    // humain vient du pocket corrélé, pas d'un bruit iid.
    void humanize;
    out.push({ step: i, len: 1, pitch: 60, vel: Math.round(vel * 100) / 100 });
  }
  return out;
}

const ROLL_SHAPES: Record<RollKind, { offsets: number[]; span: number }> = {
  '32': { offsets: [0, 0.5], span: 1 },
  '24t': { offsets: [0, 2 / 3, 4 / 3], span: 2 },
  '48': { offsets: [0, 1 / 3, 2 / 3], span: 1 },
  '64': { offsets: [0, 0.25, 0.5, 0.75], span: 1 },
};

/** Hi-hat rolls: replaces some hats by fast repeats, sometimes pitched. */
function addRolls(notes: Note[], bars: number, genre: GenreProfile, amount: number, rng: Rng): number {
  let count = 0;
  for (let b = 0; b < bars; b++) {
    // rolls answer at the end of two-bar units, as producers place them
    const chance = genre.hatRolls * amount * (b === bars - 1 ? 1.5 : b % 2 === 1 ? 1.3 : 0.3);
    if (!rng.chance(chance)) continue;
    const kind = rng.weighted(genre.rollKinds);
    const shape = ROLL_SHAPES[kind];
    const before = rng.chance(0.6);
    const pos = b * 16 + (before ? rng.pick([6, 7, 14, 15].filter((s) => s + shape.span <= 16)) : rng.pick([2, 3, 10, 11, 12, 13]));
    const long = rng.chance(0.35) && pos % 16 + shape.span * 2 <= 16;
    const repeats = long ? 2 : 1;
    const end = pos + shape.span * repeats;
    for (let i = notes.length - 1; i >= 0; i--) if (notes[i].step >= pos - 0.01 && notes[i].step < end - 0.01) notes.splice(i, 1);
    const pitched = rng.chance(genre.pitchedRolls);
    const dir = rng.chance(0.6) ? 1 : -1;
    const up = rng.chance(0.65);
    let k = 0;
    const total = shape.offsets.length * repeats;
    for (let r = 0; r < repeats; r++) {
      for (const off of shape.offsets) {
        const t = k / Math.max(1, total - 1);
        // rolls adoucis (audit v3 : aigus trap en excès) : un roll
        // répond, il ne crie pas au-dessus du hat principal
        const vel = up ? 0.42 + t * 0.32 : 0.74 - t * 0.3;
        notes.push({ step: pos + r * shape.span + off, len: 0.25, pitch: pitched ? 60 + dir * k * (kind === '64' ? 1 : 2) : 60, vel: Math.round(vel * 100) / 100 });
        k++;
      }
    }
    count++;
  }
  notes.sort((a, b) => a.step - b.step);
  return count;
}

function addGhosts(notes: Note[], bars: number, chance: number, rng: Rng, feel?: Feel): void {
  const taken = new Set(notes.map((n) => Math.round(n.step)));
  // the ghost notes are part of the groove: chosen once, played (almost) every bar
  const spots = (feel ? priorGhostSpots(feel, chance, rng) : null) ?? [3, 7, 9, 11, 15].filter(() => rng.chance(chance * 0.45));
  for (let b = 0; b < bars; b++) {
    for (const s of spots) {
      const step = b * 16 + s;
      if (!taken.has(step) && rng.chance(0.85)) {
        notes.push({ step, len: 1, pitch: 60, vel: Math.round((0.28 + rng.next() * 0.14) * 100) / 100 });
        taken.add(step);
      }
    }
  }
  notes.sort((a, b) => a.step - b.step);
}

/** A programmed fill in bar `bar`: a snare run (longer at the end of 8 bars), percussion. */
function addFill(role: TrackRole, notes: Note[], bar: number, big: boolean, genre: GenreProfile, rng: Rng): boolean {
  const o = bar * 16;
  const trapLike = genre.hatRolls >= 0.3;
  if (role === 'snare' || role === 'clap') {
    if (role === 'clap' && rng.chance(0.6)) return false;
    const start = big ? (trapLike ? rng.pick([12, 14]) : rng.pick([8, 10, 12])) : rng.pick([13, 14]);
    const step = trapLike && rng.chance(0.5) ? 0.5 : 1;
    for (let i = notes.length - 1; i >= 0; i--) if (notes[i].step >= o + start && notes[i].step < o + 16) notes.splice(i, 1);
    let k = 0;
    const count = Math.round((16 - start) / step);
    for (let s = o + start; s < o + 16; s += step) {
      notes.push({ step: s, len: step, pitch: 60, vel: Math.round((0.45 + (k / Math.max(1, count - 1)) * 0.5) * 100) / 100 });
      k++;
    }
    notes.sort((a, b) => a.step - b.step);
    return true;
  }
  if (role === 'perc' && big && rng.chance(0.5)) {
    for (const s of [12, 13, 14, 15]) if (!notes.some((n) => Math.round(n.step) === o + s)) notes.push({ step: o + s, len: 1, pitch: 60 + rng.pick([0, 0, 2, -2]), vel: 0.7 });
    notes.sort((a, b) => a.step - b.step);
    return true;
  }
  return false;
}

const EXTRA: TrackRole[] = ['openhat', 'perc', 'cymbal'];

function isToms(t: DrumTrackRef): boolean {
  return t.type === 'tom';
}

/** The build-up of club music: a snare roll that speeds up, the kick dropping out at the end. */
function buildCells(role: TrackRole, length: number): Note[] {
  const out: Note[] = [];
  if (role === 'snare' || role === 'clap') {
    const quarter = length / 4;
    for (let s = 0; s < length; ) {
      const rate = s < length / 2 ? 4 : s < length / 2 + quarter ? 2 : s < length - 16 ? 1 : 0.5;
      out.push({ step: s, len: rate, pitch: 60, vel: Math.round((0.4 + 0.6 * (s / length)) * 100) / 100 });
      s += rate;
    }
  } else if (role === 'kick') {
    for (let s = 0; s < length - 16; s += 4) out.push({ step: s, len: 1, pitch: 60, vel: 0.95 });
  }
  return out;
}

interface Take {
  notes: Record<string, Note[]>;
  rolls: number;
  fills: number;
  realFills: number;
}

function oneTake(genre: GenreProfile, tracks: DrumTrackRef[], p: DrumParams, real: TrainedGroove | null, rng: Rng): Take {
  const mode = p.mode ?? 'full';
  const length = p.bars * 16;
  const extras = p.extras ?? true;
  const notes: Record<string, Note[]> = {};
  const kickSteps = new Set<number>();
  const snareSteps = new Set<number>();
  let rolls = 0;
  let fills = 0;
  for (const t of tracks) notes[t.id] = [];
  if (mode === 'none') return { notes, rolls, fills, realFills: 0 };
  const realCells = real ? grooveCells(real, p.bars) : null;

  // kick first, then the rest avoids clashing with it
  const order = [...tracks].sort((a, b) => (a.role === 'kick' ? -1 : b.role === 'kick' ? 1 : 0));
  for (const t of order) {
    const spec = findSpec(genre, t);
    const lane = t.role === 'kick' ? 'kick' : t.role === 'snare' ? 'snare' : t.role === 'hat' && t.type === 'hat' ? 'hat' : null;
    if (!spec && !(realCells && lane)) continue;
    const extra = EXTRA.includes(t.role) && !isToms(t);
    if (extra && (!extras || mode === 'light' || mode === 'sparse' || mode === 'build')) continue;
    if (isToms(t) && !(spec?.patterns.some((x) => x.includes('x') || x.includes('X')))) continue; // toms only play fills
    if (mode === 'build') {
      notes[t.id] = buildCells(t.role, length);
      continue;
    }
    if (mode === 'intro') {
      // club intros keep kick and hats; song intros only bring the hats in halfway
      const keep = p.club ? ['kick', 'hat', 'perc'].includes(t.role) : t.role === 'hat' || t.role === 'perc';
      if (!keep) continue;
    }
    if (p.variant === 'B' && (t.role === 'openhat' || t.role === 'cymbal') && rng.chance(0.5)) continue;

    // the core of the groove: one bar (or the style's two-bar pattern)
    let core: Array<number | null>;
    let unit = 16;
    if (realCells && lane) core = realCells[lane].slice(0, 16);
    else if (realCells && t.role === 'clap') core = realCells.snare.slice(0, 16).map((v) => (v !== null && v > 0.6 ? v : null));
    else {
      const pat = rng.pick(spec!.patterns);
      unit = pat.length > 16 && length % pat.length === 0 ? pat.length : 16;
      core = expand(pat, unit);
    }
    const density = (p.variant === 'B' ? p.density - 0.2 : p.density) - (mode === 'light' ? 0.25 : 0);
    // density is decided once for the core, so the added or removed hits come back every time
    applyDensity(t.role, core, [...core], density, rng);
    const protect0 = t.role === 'kick' ? snareSteps : kickSteps;
    const base = arrangeGroove(t.role, core, unit, length, p, rng, protect0);
    const cells = [...base];

    // halfway switch-up: the hats change pattern (and stay coherent with the kick)
    if (t.role === 'hat' && spec && spec.patterns.length > 1 && (p.switchUp || (mode === 'full' && p.bars >= 8 && rng.chance(0.35)))) {
      const other = expand(rng.pick(spec.patterns.filter((x) => x !== spec.patterns[0]).concat(spec.patterns.slice(1))), length);
      for (let i = (p.bars / 2) * 16; i < length; i++) cells[i] = other[i];
    }

    if (mode === 'sparse') {
      // the bridge breathes: half-time backbeat, kick on the one, soft hats
      for (let i = 0; i < length; i++) {
        if (cells[i] === null) continue;
        const pos = i % 16;
        if (t.role === 'kick' && !(pos === 0 && (i / 16) % 2 === 0)) cells[i] = null;
        if ((t.role === 'snare' || t.role === 'clap') && pos !== 8) cells[i] = null;
        if (t.role === 'hat' && i % 2 === 1) cells[i] = null;
        if (t.role === 'hat' && cells[i] !== null) cells[i] = Math.min(cells[i]!, 0.62);
      }
    }
    if (mode === 'intro' && !p.club) {
      for (let i = 0; i < (p.bars / 2) * 16; i++) cells[i] = null;
    }
    if (t.role === 'kick' && mode !== 'intro' && mode !== 'sparse') cells[0] = cells[0] ?? 1;

    let n = toNotes(cells, spec, genre.humanize, rng);
    if (t.role === 'hat' && t.type === 'hat' && genre.hatRolls > 0 && (mode === 'full' || mode === 'light')) {
      rolls += addRolls(n, p.bars, genre, p.rolls * (p.variant === 'B' ? 0.5 : 1) * (mode === 'light' ? 0.5 : 1), rng);
    }
    if (t.role === 'snare' && genre.ghostSnares > 0 && (mode === 'full' || mode === 'light')) addGhosts(n, p.bars, genre.ghostSnares, rng, p.feel);
    n = n.filter((x) => x.step < length);
    notes[t.id] = n;
    for (const x of n) {
      if (t.role === 'kick') kickSteps.add(Math.round(x.step));
      if (t.role === 'snare' || t.role === 'clap') snareSteps.add(Math.round(x.step));
    }
  }

  // fills at the end of phrases: a small one every 4 bars, a real one every 8 and at the end
  let realFills = 0;
  if (mode === 'full' || mode === 'light' || mode === 'sparse') {
    for (let b = 3; b < p.bars; b += 4) {
      const last = b === p.bars - 1;
      const big = (b + 1) % 8 === 0 || last;
      if (last && !p.fill) continue;
      if (!big && !rng.chance(0.25 + p.complexity * 0.3)) continue;
      if (!big && mode === 'sparse') continue;
      if (p.feel && p.feel.realFills > 0 && rng.chance(p.feel.realFills) && applyRealFill(notes, tracks, b, big, p.feel, rng)) {
        realFills++;
        fills++;
        continue;
      }
      const before = fills;
      for (const t of tracks) {
        if (notes[t.id].length === 0 && t.role !== 'perc') continue;
        if (big && !rng.chance(genre.fills + 0.25)) continue;
        if (addFill(t.role, notes[t.id], b, big, genre, rng)) fills++;
      }
      // the end of a part is always marked on the backbone: if kick and snare play
      // exactly what they played two bars before, the snare (or clap) fills
      if (last) {
        const backbone = tracks.filter((x) => x.role === 'kick' || x.role === 'snare' || x.role === 'clap');
        const sig = (bar: number) => backbone.map((x) => notes[x.id].filter((n) => Math.floor(Math.round(n.step) / 16) === bar).map((n) => Math.round(n.step) - bar * 16).join(',')).join('|');
        if (b >= 2 && sig(b) === sig(b - 2)) {
          const t = tracks.find((x) => x.role === 'snare' && notes[x.id].length) ?? tracks.find((x) => x.role === 'clap' && notes[x.id].length);
          if (t && addFill('snare', notes[t.id], b, fills === before, genre, rng)) fills++;
        }
      }
    }
  }

  // the drummers' feel: pocket, spread and dynamics learned from real players
  if (p.feel) {
    for (const t of tracks) {
      if (notes[t.id].length) notes[t.id] = applyFeel(notes[t.id], t.role, t.type, p.feel, rng);
    }
  }
  for (const t of tracks) notes[t.id] = notes[t.id].filter((x) => x.step < length).sort((a, b) => a.step - b.step);
  return { notes, rolls, fills, realFills };
}

/** Writes a real drummer's fill at the end of bar `bar` across the kit (snare, toms, kick, crash). */
function applyRealFill(notes: Record<string, Note[]>, tracks: DrumTrackRef[], bar: number, big: boolean, feel: Feel, rng: Rng): boolean {
  const fill = pickTrainedFill(feel, big ? rng.pick([8, 12]) : 12, rng);
  if (!fill) return false;
  const snare = tracks.find((t) => t.role === 'snare') ?? tracks.find((t) => t.role === 'clap');
  const kick = tracks.find((t) => t.role === 'kick');
  const toms = tracks.find((t) => isToms(t));
  const hat = tracks.find((t) => t.role === 'hat');
  const crash = tracks.find((t) => t.role === 'cymbal');
  if (!snare) return false;
  const from = bar * 16 + fill[0][1];
  const to = bar * 16 + 16;
  // the hands leave the hats for the fill
  for (const t of [snare, toms, hat, kick]) {
    if (!t) continue;
    notes[t.id] = notes[t.id].filter((n) => n.step < from - 0.01 || n.step >= to);
  }
  const TOM_PITCH: Record<string, number> = { tomHigh: 64, tomMid: 60, tomLow: 55 };
  for (const [role, pos, vel] of fill) {
    const step = bar * 16 + pos;
    if (role.startsWith('tom')) {
      if (toms) notes[toms.id].push({ step, len: 1, pitch: TOM_PITCH[role] ?? 60, vel });
      else notes[snare.id].push({ step, len: 1, pitch: 60 + (role === 'tomHigh' ? 2 : role === 'tomMid' ? -1 : -4), vel: vel * 0.9 });
    } else if (role === 'snare' || role === 'rim') notes[snare.id].push({ step, len: 1, pitch: 60, vel });
    else if (role === 'kick' && kick) notes[kick.id].push({ step, len: 1, pitch: 60, vel });
    else if (role === 'crash' && crash) notes[crash.id].push({ step, len: 1, pitch: 60, vel });
    else if ((role === 'hat' || role === 'ride') && hat) notes[hat.id].push({ step, len: 1, pitch: 60, vel: vel * 0.9 });
  }
  return true;
}

export interface DrumResult {
  notes: Record<string, Note[]>;
  score: number;
  report: string;
  /** a real drummer's groove was the starting point */
  real: boolean;
}

export function generateDrums(genre: GenreProfile, tracks: DrumTrackRef[], p: DrumParams, rng: Rng): DrumResult {
  const ref = drumReference(genre);
  const takes = Math.max(1, p.takes ?? 8);
  const mode = p.mode ?? 'full';
  // organic styles sometimes start from a real drummer's groove (decided once, then takes vary it)
  const real = p.feel && (mode === 'full' || mode === 'light') && p.feel.realGrooves > 0 && rng.chance(p.feel.realGrooves) ? pickTrainedGroove(p.feel, rng) : null;
  let best: Take | null = null;
  let bestScore = -1;
  let bestNotes: string[] = [];
  for (let i = 0; i < takes; i++) {
    const take = oneTake(genre, tracks, p, real, rng.fork());
    const byRole = (role: TrackRole) => {
      const t = tracks.find((x) => x.role === role);
      return t ? take.notes[t.id] : undefined;
    };
    const s = mode === 'full' || mode === 'light'
      ? scoreDrums({ kick: byRole('kick'), snare: byRole('snare') ?? byRole('clap'), hat: byRole('hat') }, p.bars * 16, real ? { ...ref, kickDensity: (real.k.match(/[xX]/g) ?? []).length, kickSync: syncopation(grooveKickNotes(real)), hatDensity: (real.h.match(/[xXo]/g) ?? []).length, snareDensity: (real.s.match(/[xXo]/g) ?? []).length } : ref)
      : { score: 0.8, notes: [] as string[] };
    // Priors de placement (styles joués) : départage borné entre prises,
    // le critique garde le dernier mot. 0 pour les styles programmés.
    const priorBonus = p.feel && (mode === 'full' || mode === 'light')
      ? priorSelectionBonus(
        tracks.filter((t) => ['kick', 'snare', 'clap', 'hat', 'openhat', 'cymbal'].includes(t.role))
          .map((t) => ({ role: t.role, type: t.type, notes: take.notes[t.id] ?? [] })),
        p.bars, p.feel)
      : 0;
    // small random preference keeps results from being always the same
    const score = s.score + priorBonus + rng.next() * 0.04;
    if (score > bestScore) {
      bestScore = score;
      best = take;
      bestNotes = s.notes;
    }
  }
  const result = best!;
  const parts = [
    `${takes} prises, meilleure note ${Math.round(Math.min(1, bestScore) * 100)}/100`,
    real ? 'groove de départ joué par un vrai batteur' : '',
    p.feel?.priors ? `placement guidé par les priors Groove MIDI (${p.feel.family}, ${Math.round(p.feel.priors * 100)} %)` : '',
    ...bestNotes,
    result.rolls ? `${result.rolls} roll${result.rolls > 1 ? 's' : ''} de hi-hat` : '',
    result.fills ? `${result.fills} fill${result.fills > 1 ? 's' : ''}${result.realFills ? ` (dont ${result.realFills} de vrais batteurs)` : ''}` : '',
  ].filter(Boolean);
  return { notes: result.notes, score: bestScore, report: parts.join(' · '), real: !!real };
}

function grooveKickNotes(g: TrainedGroove): Note[] {
  const out: Note[] = [];
  for (let i = 0; i < 16; i++) if (g.k[i] === 'x' || g.k[i] === 'X') out.push({ step: i, len: 1, pitch: 60, vel: 1 });
  return out;
}
