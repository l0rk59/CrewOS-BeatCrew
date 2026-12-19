// Logique d'accessibilité extractible et testable (audit X1), découpée
// en feuilles mono-vue (lot G marge bundle) : chaque vue charge sa
// logique dans son propre chunk, aucun micro-chunk partagé. Aucune
// dépendance au DOM. Barrel : ./a11y (tests).

import type { Note } from '../core/types';
import { clamp } from '../core/util'; // clamp unique (lot inf12, factorisation bundle)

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
  const step = clamp(Math.round(cursor.step / bounds.snap) * bounds.snap, 0, maxStep);
  const pitch = clamp(Math.round(cursor.pitch), bounds.low, bounds.high);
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
  const len = clamp(bounds.length - cursor.step, bounds.snap, opts.len);
  return { step: cursor.step, len, pitch: cursor.pitch, vel: opts.vel, ...(opts.slide ? { slide: true } : {}) };
}

