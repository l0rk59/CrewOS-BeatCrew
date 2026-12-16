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
    // Frappes de grille (même déjà légèrement déplacées) : le pocket
    // s'applique depuis la position de grille. Rolls/fractions
    // volontaires (écart > 0,35) gardent leur timing écrit.
    const gridStep = Math.round(n.step);
    const onGrid = Math.abs(n.step - gridStep) < 0.35;
    const pos = ((gridStep % 16) + 16) % 16;
    let step = n.step;
    if (timing && onGrid && !(role === 'kick' && pos === 0)) {
      const dt = m.dt[pos] * feel.pocket + rng.gauss() * m.sd[pos] * feel.loose * 0.55;
      step = Math.max(0, gridStep + Math.max(-0.3, Math.min(0.3, dt)));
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

// ------------------------------------------------------------------ pocket mesuré
//
// Vague 3 : on ne récompense plus le simple « % de coups hors grille »
// (un jitter aléatoire marquait autant qu'un vrai batteur). Ce qui est
// mesuré, c'est un OFFSET SYSTÉMATIQUE BORNÉ : par rôle et par position
// dans la mesure/cycle, les frappes tombent-elles de façon cohérente
// (snare laid-back, hats qui poussent), avec une dispersion faible autour
// de cet offset, sans dépasser une borne musicale ? Le swing du projet
// est retiré avant mesure (résidu après swingStep) : le swing n'est ni
// compté comme du pocket ni puni, et sa cohérence (retard des
// subdivisions impaires vs courbe MPC) est vérifiée à part.

import { swingStep } from '../../core/timeline';

export interface PocketReport {
  /** frappes analysées (sur la grille entière ±0,34 pas ; rolls/triolets exclus) */
  hits: number;
  /** offset signé moyen après swing, en pas (positif = laid-back) */
  meanOffset: number;
  /** |offset| moyen après swing, en pas */
  meanAbsOffset: number;
  /** dispersion autour de l'offset systématique du groupe (rôle×position), en pas */
  spread: number;
  /** part de variance expliquée par l'offset systématique par groupe, 0..1 */
  systematic: number;
  /** part des frappes dont |offset| reste ≤ 0,3 pas, 0..1 */
  boundedShare: number;
  /** écart entre retard mesuré des subdivisions impaires et courbe de swing, en pas */
  swingLagError: number;
  /** note 0..100 : cohérence + bornes + magnitude vs pocket attendu + swing */
  score: number;
}

export interface PocketOptions {
  swing?: number;
  swingUnit?: 1 | 2;
  /**
   * Pocket attendu du style, 0..1 (0 = programmé droit, trap/rage ;
   * 1 = joué très laid-back, lo-fi/boom bap). Droit est excellent quand
   * le style est programmé, insuffisant quand le style est joué.
   */
  expectedPocket?: number;
  /** longueur du cycle pour regrouper les positions (défaut 16) */
  cycleSteps?: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Mesure le pocket d'un ensemble de frappes (par rôle). Déterministe.
 * Un jitter aléatoire de même amplitude qu'un pocket systématique perd :
 * sa dispersion intra-groupe est élevée et sa part systématique faible.
 */
export function analyzePocket(
  lanes: Array<{ role: string; notes: Note[] }>,
  opts: PocketOptions = {},
): PocketReport {
  const swing = opts.swing ?? 50;
  const unit = opts.swingUnit ?? 1;
  const cycle = Math.max(4, opts.cycleSteps ?? 16);
  const expected = clamp01(opts.expectedPocket ?? 0.4);
  interface Hit { role: string; pos: number; resid: number; playedOffset: number; odd: boolean }
  const hits: Hit[] = [];
  for (const lane of lanes) {
    for (const n of lane.notes) {
      const grid = Math.round(n.step);
      // Rolls, triolets, subdivisions volontaires : pas du pocket, exclus.
      if (Math.abs(n.step - grid) > 0.34) continue;
      const played = swingStep(n.step, swing, unit);
      const expectedPlayed = swingStep(grid, swing, unit);
      hits.push({
        role: lane.role,
        pos: ((grid % cycle) + cycle) % cycle,
        resid: played - expectedPlayed,
        playedOffset: played - grid,
        odd: unit === 2 ? grid % 4 === 2 : grid % 2 === 1,
      });
    }
  }
  if (!hits.length) {
    return { hits: 0, meanOffset: 0, meanAbsOffset: 0, spread: 0, systematic: 0, boundedShare: 1, swingLagError: 0, score: 0 };
  }
  const mean = hits.reduce((a, h) => a + h.resid, 0) / hits.length;
  const meanAbs = hits.reduce((a, h) => a + Math.abs(h.resid), 0) / hits.length;
  const boundedShare = hits.filter((h) => Math.abs(h.resid) <= 0.3).length / hits.length;
  // Offset systématique par groupe rôle×position.
  const groups = new Map<string, number[]>();
  for (const h of hits) {
    const key = `${h.role}|${h.pos}`;
    const g = groups.get(key);
    if (g) g.push(h.resid); else groups.set(key, [h.resid]);
  }
  let withinSq = 0;
  for (const g of groups.values()) {
    const gm = g.reduce((a, v) => a + v, 0) / g.length;
    for (const v of g) withinSq += (v - gm) ** 2;
  }
  const spread = Math.sqrt(withinSq / hits.length);
  const totalVar = hits.reduce((a, h) => a + (h.resid - mean) ** 2, 0) / hits.length;
  const systematic = totalVar < 1e-6 ? 0 : clamp01(1 - (withinSq / hits.length) / totalVar);
  // Cohérence swing : le retard joué des subdivisions impaires doit suivre
  // la courbe MPC (à pocket égal). Mesuré par rôle pour ne pas confondre
  // un snare laid-back (position paire) avec du swing.
  const expectedLag = swingStep(unit, swing, unit) - unit;
  let lagErrSum = 0;
  let lagRoles = 0;
  const roles = new Set(hits.map((h) => h.role));
  for (const role of roles) {
    const odd = hits.filter((h) => h.role === role && h.odd);
    const even = hits.filter((h) => h.role === role && !h.odd);
    if (odd.length >= 2 && even.length >= 2) {
      const lag = odd.reduce((a, h) => a + h.playedOffset, 0) / odd.length
        - even.reduce((a, h) => a + h.playedOffset, 0) / even.length;
      lagErrSum += Math.abs(lag - expectedLag);
      lagRoles++;
    }
  }
  const swingLagError = lagRoles ? lagErrSum / lagRoles : 0;
  // Notation : quatre composantes bornées, aucune ne récompense « plus
  // hors grille » en soi.
  const consistency = clamp01(1 - spread / 0.16);
  const bounded = clamp01(1 - Math.max(0, meanAbs - 0.18) / 0.22) * (0.55 + 0.45 * boundedShare);
  const targetAbs = 0.015 + 0.1 * expected;
  const magnitude = Math.exp(-(((meanAbs - targetAbs) / 0.075) ** 2));
  // Quand le pocket attendu est réel, il doit être systématique (pas du
  // bruit) ; quand le style est programmé, droit et régulier suffit.
  const systematicScore = expected < 0.18 ? consistency : clamp01(0.35 + 0.65 * systematic) * consistency;
  const swingScore = Math.exp(-((swingLagError / 0.14) ** 2));
  const score = Math.round(100 * clamp01(
    systematicScore * 0.38 + bounded * 0.22 + magnitude * 0.25 + swingScore * 0.15,
  ));
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  return {
    hits: hits.length, meanOffset: r3(mean), meanAbsOffset: r3(meanAbs),
    spread: r3(spread), systematic: r3(systematic), boundedShare: r3(boundedShare),
    swingLagError: r3(swingLagError), score,
  };
}

/** Pocket attendu (0..1) déduit du feel d'un style. */
export function expectedPocketOf(feel: Feel): number {
  return clamp01(feel.pocket * 0.75 + feel.loose * 0.35);
}
