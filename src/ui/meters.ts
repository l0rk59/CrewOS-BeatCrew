// Distribution des niveaux vers les vu-mètres du mixeur (audit P1).
// Avant : chaque strip avait sa propre boucle d'animation et relisait les
// niveaux de toutes les pistes pour n'en garder qu'un — O(N²) lectures
// d'analyseur et allocations par frame. Maintenant le parent lit chaque
// piste une fois par frame et écrit directement dans le DOM des mètres,
// sans passer par un rendu React.

/** Hauteur CSS du mètre pour un niveau de crête 0..1 (échelle racine, comme avant). */
export function meterHeight(level: number): string {
  if (!Number.isFinite(level) || level <= 0) return '0%';
  return `${Math.min(100, Math.sqrt(level) * 100)}%`;
}

export interface MeterElement {
  style: { height: string };
}

/**
 * Lit le niveau de chaque mètre enregistré exactement une fois et met à jour
 * sa hauteur. Retourne le nombre de mètres mis à jour.
 */
export function distributeLevels(meters: Map<string, MeterElement>, levelOf: (trackId: string) => number): number {
  let updated = 0;
  for (const [trackId, element] of meters) {
    element.style.height = meterHeight(levelOf(trackId));
    updated++;
  }
  return updated;
}
