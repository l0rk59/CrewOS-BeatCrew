// Formats d'affichage partagés (lot fiabilité vécue) : aucun chiffre
// affiché ne doit pouvoir mentir (ex. durée « 3:60 », pattern de
// 8 pas annoncé « 1 mes. »).

// Durée m:ss : implémentation unique dans core/project (lot G),
// ré-exportée ici pour les anciens imports.
export { formatClock } from '../core/project';
/** Longueur d'un pattern en mesures exactes (16 pas = 1 mesure). */
export function barsLabel(lengthSteps: number): string {
  const steps = Number.isFinite(lengthSteps) ? Math.max(0, Math.round(lengthSteps)) : 0;
  // Sous une mesure, « 0,06 mes. » pour 1 pas est un chiffre faux :
  // les pas se disent en pas, exacts.
  if (steps < 16) return `${steps} pas`;
  const bars = steps / 16;
  const text = Number.isInteger(bars)
    ? String(bars)
    : bars.toFixed(2).replace(/0$/, '').replace('.', ',');
  return `${text} mes.`;
}


/** Taille en unités décimales FR (ko/Mo/Go), virgule décimale. */
export function formatBytesFr(bytes: number, moDecimals = 0): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 ko';
  const fr = (v: number, d: number) => v.toFixed(d).replace('.', ',');
  // Promotion aux frontières : 999 999 o arrondi en ko donne « 1000 ko »,
  // 999,5 Mo arrondi donne « 1000 Mo » — l'unité suivante dit vrai.
  if (bytes >= 1e9 || Math.round(bytes / 1e6) >= 1000) return `${fr(bytes / 1e9, 2)} Go`;
  if (bytes >= 1e6 || Math.round(bytes / 1e3) >= 1000) return `${fr(bytes / 1e6, bytes < 1e6 ? 1 : moDecimals)} Mo`;
  return `${Math.max(1, Math.round(bytes / 1e3))} ko`;
}
