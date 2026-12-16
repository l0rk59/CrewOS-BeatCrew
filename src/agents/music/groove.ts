// The feel of real drummers. The models in trained/grooves.json were learned
// from the Groove MIDI Dataset (Magenta, Google LLC, CC BY 4.0): for each
// family of styles, each drum and each sixteenth of the bar, how often it is
// played, how early or late, and how hard. Kicko uses them three ways:
//   - micro-timing: the pocket of the style (laid-back snare, rushing hats),
//   - dynamics: accents and ghost notes shaped like a drummer's hands,
//   - vocabulary: real one-bar grooves and real fills.

import type { DrumType, Note, TrackRole } from '../../core/types';
import type { Rng } from '../../core/random';
import { trainedData } from '../trained-data';

export type GrooveFamily = 'hiphop' | 'funk' | 'soul' | 'afro' | 'latin' | 'reggae' | 'dance' | 'pop';

interface RoleModel {
  /** chance of a hit per bar at each sixteenth */
  p: number[];
  /** mean timing offset in sixteenths (swing removed) */
  dt: number[];
  /** timing spread in sixteenths */
  sd: number[];
  /** mean velocity 0..1 */
  v: number[];
  vsd: number[];
}

export interface TrainedGroove {
  k: string;
  s: string;
  h: string;
  n: number;
}

export type TrainedFillNote = [string, number, number];

interface FamilyModel {
  bars: number;
  minutes: number;
  bpm: [number, number];
  swing: number;
  pocket: number;
  roles: Record<string, RoleModel>;
  patterns: TrainedGroove[];
  fills: TrainedFillNote[][];
}

interface GrooveData {
  source: string;
  url: string;
  credit: string;
  families: Record<GrooveFamily, FamilyModel>;
}

/** Les modèles entraînés, une fois chargés (voir trained-data.ts). */
export function grooveData(): GrooveData {
  return trainedData().grooves as GrooveData;
}

export function grooveFamily(id: GrooveFamily): FamilyModel {
  const data = grooveData();
  return data.families[id] ?? data.families.hiphop;
}

/** How a style uses the trained feel. */
export interface Feel {
  family: GrooveFamily;
  /** 0..1 how much of the drummers' mean timing (the pocket) */
  pocket: number;
  /** 0..1 how much of their natural spread */
  loose: number;
  /** 0..1 how much the velocities follow their dynamics */
  dynamics: number;
  /** chance a part starts from a real drummer's groove instead of the style's programmed ones */
  realGrooves: number;
  /** real fills (toms, snare runs) rather than programmed rolls */
  realFills: number;
  /** 1 = swing on sixteenths (MPC), 2 = swing on eighths */
  swingUnit: 1 | 2;
}

/** Which trained lane a track of the kit reads. */
export function modelRole(role: TrackRole, type?: DrumType): string {
  if (role === 'kick') return 'kick';
  if (role === 'snare' || role === 'clap') return 'snare';
  if (role === 'openhat') return 'openhat';
  if (role === 'cymbal') return type === 'crash' ? 'crash' : 'ride';
  if (role === 'hat') return 'hat';
  return 'hat';
}

function strongest(m: RoleModel): number {
  let best = 0;
  m.v.forEach((v, i) => {
    if (m.p[i] > 0.08) best = Math.max(best, v);
  });
  return best || 1;
}

/**
 * Plays the notes the way the style's drummers would: shifts each hit by the
 * pocket of its position (plus a little natural spread) and reshapes the
 * velocities. Rolls and fractional positions keep their timing.
 */
export function applyFeel(notes: Note[], role: TrackRole, type: DrumType | undefined, feel: Feel, rng: Rng, opts: { timing?: boolean } = {}): Note[] {
  const fam = grooveFamily(feel.family);
  const m = fam.roles[modelRole(role, type)] ?? fam.roles.hat;
  if (!m) return notes;
  const top = strongest(m);
  const timing = opts.timing !== false;
  return notes.map((n) => {
    const onGrid = Math.abs(n.step - Math.round(n.step)) < 0.02;
    const pos = ((Math.round(n.step) % 16) + 16) % 16;
    let step = n.step;
    if (timing && onGrid && !(role === 'kick' && pos === 0)) {
      const dt = m.dt[pos] * feel.pocket + rng.gauss() * m.sd[pos] * feel.loose * 0.55;
      step = Math.max(0, n.step + Math.max(-0.3, Math.min(0.3, dt)));
    }
    let vel = n.vel;
    if (feel.dynamics > 0 && m.p[pos] > 0.01 && m.v[pos] > 0) {
      const ghost = n.vel < 0.5;
      const target = ghost ? Math.max(0.18, Math.min(0.46, (m.v[pos] / top) * 0.55)) : Math.max(0.5, Math.min(1, m.v[pos] / top));
      vel = n.vel * (1 - feel.dynamics) + target * feel.dynamics + rng.gauss() * m.vsd[pos] * feel.dynamics * 0.35;
      // keep the programmed accent hierarchy: an accent stays above a plain hit
      if (n.vel >= 0.95) vel = Math.max(vel, 0.85);
    }
    vel = Math.max(0.12, Math.min(1, vel));
    return { ...n, step: Math.round(step * 1000) / 1000, vel: Math.round(vel * 100) / 100 };
  });
}

const VEL: Record<string, number> = { X: 1, x: 0.8, o: 0.38 };

function lane(pattern: string, bars: number): Array<number | null> {
  const out: Array<number | null> = [];
  for (let b = 0; b < bars; b++) for (let i = 0; i < 16; i++) out.push(pattern[i] in VEL ? VEL[pattern[i]] : null);
  return out;
}

/** A real drummer's one-bar groove of the family, as cells for kick / snare / hat. */
export function pickTrainedGroove(feel: Feel, rng: Rng, filter?: (g: TrainedGroove) => boolean): TrainedGroove | null {
  const fam = grooveFamily(feel.family);
  const pool = fam.patterns.filter((g) => {
    const kicks = (g.k.match(/[xX]/g) ?? []).length;
    const backbeat = /[xX]/.test(g.s[4]) || /[xX]/.test(g.s[12]) || /[xX]/.test(g.s[8]);
    const hats = (g.h.match(/[xXo]/g) ?? []).length;
    return kicks >= 1 && backbeat && hats >= 4 && (!filter || filter(g));
  });
  if (pool.length === 0) return null;
  return rng.weighted(pool.map((g) => [g, Math.sqrt(g.n)] as const));
}

export function grooveCells(g: TrainedGroove, bars: number): { kick: Array<number | null>; snare: Array<number | null>; hat: Array<number | null> } {
  return { kick: lane(g.k, bars), snare: lane(g.s, bars), hat: lane(g.h, bars) };
}

/** A real fill that starts at or after `from` (sixteenths in the bar). */
export function pickTrainedFill(feel: Feel, from: number, rng: Rng): TrainedFillNote[] | null {
  const fam = grooveFamily(feel.family);
  const pool = fam.fills.filter((f) => f.length > 0 && f[0][1] >= from && f[0][1] <= from + 4);
  if (pool.length === 0) return null;
  return rng.pick(pool);
}

export function grooveCredit(): string {
  const data = grooveData();
  return `${data.source} — ${data.url}`;
}

/** Statistics shown in the credits and the docs. */
export function grooveSummary(): Array<{ family: GrooveFamily; bars: number; minutes: number }> {
  const data = grooveData();
  return (Object.keys(data.families) as GrooveFamily[]).map((family) => ({
    family,
    bars: data.families[family].bars,
    minutes: data.families[family].minutes,
  }));
}
