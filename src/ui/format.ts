// Formats d'affichage partagés (lot fiabilité vécue) : aucun chiffre
// affiché ne doit pouvoir mentir (ex. durée « 3:60 », pattern de
// 8 pas annoncé « 1 mes. »).

/** Durée en m:ss, secondes arrondies avec report (239,7 s → « 4:00 »). */
export function formatClock(totalSec: number): string {
  const safe = Number.isFinite(totalSec) ? Math.max(0, totalSec) : 0;
  const rounded = Math.round(safe);
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`;
}

/** Longueur d'un pattern en mesures exactes (16 pas = 1 mesure). */
export function barsLabel(lengthSteps: number): string {
  const bars = (Number.isFinite(lengthSteps) ? Math.max(0, lengthSteps) : 0) / 16;
  const text = Number.isInteger(bars)
    ? String(bars)
    : bars.toFixed(2).replace(/0$/, '').replace('.', ',');
  return `${text} mes.`;
}

/** Taille en unités décimales FR (ko/Mo/Go), virgule décimale. */
export function formatBytesFr(bytes: number, moDecimals = 0): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2).replace('.', ',')} Go`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(moDecimals).replace('.', ',')} Mo`;
  return `${Math.max(1, Math.round(bytes / 1e3))} ko`;
}
