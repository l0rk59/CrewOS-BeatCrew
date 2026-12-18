// Logique d'accessibilité extractible et testable (audit X1), découpée
// en feuilles mono-vue (lot G marge bundle) : chaque vue charge sa
// logique dans son propre chunk, aucun micro-chunk partagé. Aucune
// dépendance au DOM. Barrel : ./a11y (tests).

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
