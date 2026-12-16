// Logique d'accessibilité extractible et testable (audit X1) : ratios de
// contraste WCAG, modèle clavier du piano roll (curseur de grille) et
// sélection numérique de la forme d'onde du sampler. Aucune dépendance au
// DOM : les vues branchent ces fonctions sur leurs événements.

import type { Note } from '../core/types';

// ---------------------------------------------------------------- contraste

/** Luminance relative WCAG 2.x d'une couleur `#rrggbb` (0 = noir, 1 = blanc). */
export function relativeLuminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** Ratio de contraste WCAG entre deux couleurs `#rrggbb` (1 à 21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

// ------------------------------------------------------------- piano roll
//
// Modèle clavier (à valider par Lorenzo) : un curseur de grille visible
// quand la grille a le focus. Les flèches déplacent le curseur (pas = la
// grille choisie, hauteur = degré de gamme si « Gamme » est actif), Entrée
// crée une note au curseur ou choisit celle qui s'y trouve, Alt+flèches
// déplace la note choisie, Maj+←/→ change sa longueur, Suppr l'efface,
// « , » et « . » passent à la note précédente/suivante, Échap désélectionne,
// Début/Fin vont aux extrémités, Page haut/bas monte/descend d'une octave.
// Espace reste lecture/stop, comme partout dans l'app.

export interface RollCursor {
  step: number;
  pitch: number;
}

export interface RollBounds {
  /** longueur du pattern en pas */
  length: number;
  low: number;
  high: number;
  /** pas de grille (1 = double-croche) */
  snap: number;
}

/** Ramène le curseur dans la grille, aligné sur le pas de grille. */
export function clampRollCursor(cursor: RollCursor, bounds: RollBounds): RollCursor {
  const maxStep = Math.max(0, bounds.length - bounds.snap);
  const step = Math.min(maxStep, Math.max(0, Math.round(cursor.step / bounds.snap) * bounds.snap));
  const pitch = Math.min(bounds.high, Math.max(bounds.low, Math.round(cursor.pitch)));
  // éviter les -0 et les flottants de grille ternaire dans les comparaisons
  return { step: Math.round(step * 1000) / 1000, pitch };
}

/**
 * Déplace le curseur de `dSteps` cases de grille et `dPitches` degrés.
 * `pitchStep` applique la règle de hauteur de la vue (gamme, bornes).
 */
export function moveRollCursor(
  cursor: RollCursor,
  dSteps: number,
  dPitches: number,
  bounds: RollBounds,
  pitchStep: (pitch: number, dir: 1 | -1) => number,
): RollCursor {
  let pitch = cursor.pitch;
  const dir: 1 | -1 = dPitches >= 0 ? 1 : -1;
  for (let i = 0; i < Math.abs(dPitches); i++) pitch = pitchStep(pitch, dir);
  return clampRollCursor({ step: cursor.step + dSteps * bounds.snap, pitch }, bounds);
}

/** La note qui couvre le curseur (même hauteur, pas dans [step, step+len)), ou null. */
export function noteAtCursor(notes: Note[], cursor: RollCursor): Note | null {
  for (let i = notes.length - 1; i >= 0; i--) {
    const n = notes[i];
    if (n.pitch === cursor.pitch && cursor.step >= n.step && cursor.step < n.step + n.len) return n;
  }
  return null;
}

/**
 * Note précédente/suivante dans l'ordre (pas, puis hauteur), en bouclant.
 * Sans sélection, `dir` 1 donne la première note, -1 la dernière.
 */
export function cycleNote(notes: Note[], sel: RollCursor | null, dir: 1 | -1): Note | null {
  if (!notes.length) return null;
  const sorted = [...notes].sort((a, b) => a.step - b.step || a.pitch - b.pitch);
  if (!sel) return dir === 1 ? sorted[0] : sorted[sorted.length - 1];
  const i = sorted.findIndex((n) => n.step === sel.step && n.pitch === sel.pitch);
  if (i < 0) return dir === 1 ? sorted[0] : sorted[sorted.length - 1];
  return sorted[(i + dir + sorted.length) % sorted.length];
}

/** Note créée au curseur : longueur bornée à la fin du pattern. */
export function noteFromCursor(
  cursor: RollCursor,
  bounds: RollBounds,
  opts: { len: number; vel: number; slide?: boolean },
): Note {
  const len = Math.max(bounds.snap, Math.min(opts.len, bounds.length - cursor.step));
  return { step: cursor.step, len, pitch: cursor.pitch, vel: opts.vel, ...(opts.slide ? { slide: true } : {}) };
}

// ------------------------------------------------- sélection du sampler

/** Longueur minimale d'une sélection, en secondes. */
export const MIN_SELECTION = 0.01;

/**
 * Normalise une sélection [début, fin] en secondes dans [0, duration] :
 * ordre rétabli, bornes respectées, longueur minimale garantie.
 * Retourne null si la durée est inutilisable.
 */
export function normalizeSelection(start: number, end: number, duration: number): [number, number] | null {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(start) || !Number.isFinite(end)) return null;
  let a = Math.min(Math.max(0, start), duration);
  let b = Math.min(Math.max(0, end), duration);
  if (a > b) [a, b] = [b, a];
  if (b - a < MIN_SELECTION) {
    b = Math.min(duration, a + MIN_SELECTION);
    a = Math.max(0, b - MIN_SELECTION);
  }
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return [round(a), round(b)];
}

/**
 * Alternative numérique à la sélection au pointeur : fixe une borne depuis
 * un champ début/fin. Sans sélection préalable, l'autre borne est l'extrémité
 * du sample, donc taper un début puis une fin construit la sélection.
 */
export function setSelectionBound(
  range: [number, number] | null,
  bound: 'start' | 'end',
  value: number,
  duration: number,
): [number, number] | null {
  if (!Number.isFinite(value)) return range;
  const [a, b] = range ?? [0, duration];
  // une borne ne croise pas l'autre : elle s'arrête à la longueur minimale
  if (bound === 'start') return normalizeSelection(Math.min(value, b - MIN_SELECTION), b, duration);
  return normalizeSelection(a, Math.max(value, a + MIN_SELECTION), duration);
}
