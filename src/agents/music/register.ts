// Borne de registre mélodique anti-cartoon, appliquée EN AVAL de tous
// les traitements (audit v3 : le cap de composeSong était dépassé par
// le tournoi — redoMelody relisait le registre brut du preset, flûte
// 72-89, kalimba 67-92 — par la doublure octave +12, arpège cloches
// amapiano 86-93, et par l'arpège monde +12 plafonné à 108).
//
// Règle : trap sombre/mélancolique (et famille trap sombre) ≤ 79,
// afro/amapiano ≤ 81, comme une voix adulte. Exception documentée :
// les blueprints monde gardent le registre de leurs instruments
// (oud/qanun/sitar…), seul l'arpège de doublure y est plafonné à 84.
// Le repli se fait par octave : la classe de hauteur, donc l'harmonie,
// ne change jamais.

import type { Project } from '../../core/types';

/** [plancher, plafond] MIDI du registre mélodique, ou null si libre. */
export function melodicCapFor(genreId: string, mood: string): [number, number] | null {
  if (genreId === 'afrobeats' || genreId === 'amapiano') return [62, 81];
  if (
    ['trap', 'drill', 'phonk', 'rage', 'afrotrap'].includes(genreId)
    && ['sombre', 'mélancolique', 'agressif'].includes(mood)
  ) return [60, 79];
  if (['trap', 'drill', 'phonk', 'rage', 'afrotrap'].includes(genreId)) return [60, 81];
  return null;
}

/** Replie une hauteur par octaves sous le plafond (classe inchangée). */
export function foldToCeiling(pitch: number, ceiling: number): number {
  let p = pitch;
  while (p > ceiling) p -= 12;
  return p;
}

const CAPPED_ROLES = new Set(['melody', 'counter', 'arp']);

/**
 * Dernier filet avant le mix : replie toute note mélodie/contre/arpège
 * au-dessus du plafond du genre. À appeler après tournoi, performance
 * et relance veto — aucun traitement en aval ne doit repasser dessus.
 */
export function applyRegisterCap(
  project: Project,
  genreId: string,
  mood: string,
): { project: Project; folded: number } {
  const blueprint = !!project.crew?.worldDeep?.blueprintId;
  const cap = blueprint ? null : melodicCapFor(genreId, mood);
  const ceilingOf = (role: string): number | null =>
    blueprint ? (role === 'arp' ? 84 : null) : cap ? cap[1] : null;
  let folded = 0;
  const patterns = project.patterns.map((pt) => {
    let notes = pt.notes;
    for (const t of project.tracks) {
      if (!CAPPED_ROLES.has(t.role)) continue;
      const ceiling = ceilingOf(t.role);
      if (ceiling === null) continue;
      const src = pt.notes[t.id];
      if (!src?.some((n) => n.pitch > ceiling)) continue;
      if (notes === pt.notes) notes = { ...pt.notes };
      notes[t.id] = src.map((n) => {
        if (n.pitch <= ceiling) return n;
        folded++;
        return { ...n, pitch: foldToCeiling(n.pitch, ceiling) };
      });
    }
    return notes === pt.notes ? pt : { ...pt, notes };
  });
  return { project: folded ? { ...project, patterns } : project, folded };
}
