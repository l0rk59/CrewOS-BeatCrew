// Verrou anti-concurrence des téléchargements/installations
// (lot inf20, audit adversaire). Avant : la file automatique et un
// tap manuel sur le MÊME pack (bouton « Télécharger maintenant »
// resté actif pendant que la file automatique le téléchargeait)
// écrivaient en concurrence dans le même cache OPFS dl-<pack>/
// (mêmes .part, bascules move() en course) ; idem modèle manuel
// pendant que la file automatique le téléchargeait, et import
// manuel pendant l'installation automatique du même pack
// (manifeste en course). Le second appelant est refusé proprement
// en français : la file automatique retentera avec backoff (et
// trouvera le pack installé, court-circuit), le manuel dit à
// Lorenzo que c'est déjà en cours au lieu de corrompre le cache.

const inFlight = new Set<string>();

/** Message unique, classé reprenable par la file automatique. */
export function alreadyInFlightError(label: string): Error {
  return new Error(
    `« ${label} » est déjà en cours de téléchargement ou d’installation `
    + '(file automatique ou action manuelle) : progression conservée, '
    + 'reprise automatique dès que le travail en cours se termine.',
  );
}

export function isDownloadInFlight(key: string): boolean {
  return inFlight.has(key);
}

/**
 * Exécute `job` en exclusivité pour `key`. Un second appel
 * concurrent sur la même clé rejette immédiatement (jamais de file
 * d'attente silencieuse qui retéléchargerait tout après coup).
 * La clé est libérée en succès comme en échec/annulation.
 */
export async function runExclusiveDownload<T>(
  key: string,
  label: string,
  job: () => Promise<T>,
): Promise<T> {
  if (inFlight.has(key)) throw alreadyInFlightError(label);
  inFlight.add(key);
  try {
    return await job();
  } finally {
    inFlight.delete(key);
  }
}
