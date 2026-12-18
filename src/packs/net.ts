// Réseau des téléchargements automatiques (lot dlfix) : détection
// des connexions figées et attentes annulables, partagées par les
// packs GitHub, la banque directe et les modèles locaux.
//
// Cause terrain (Lorenzo, Xiaomi, 2026-12-18) : en arrière-plan ou
// à la bascule Wi-Fi/Doze, une connexion peut devenir « demi-ouverte »
// — aucun octet, aucune erreur. Sans garde, reader.read() attend
// pour toujours : bannière gelée, téléchargement « coupé tout seul »
// sans raison ni reprise. Ici, aucun octet pendant stallMs = coupure
// dite et retentée, octets déjà reçus gardés par l'appelant.

/** Délai sans aucun octet avant de déclarer la connexion figée. */
export const DOWNLOAD_STALL_MS = 60_000;

export function stallError(stallMs: number): Error {
  return new Error(
    `connexion figée : aucun octet reçu depuis ${Math.round(stallMs / 1000)} s `
    + '(coupure, arrière-plan ou bascule réseau probable). '
    + 'Reprise automatique, octets déjà reçus gardés.',
  );
}

export function isAbortError(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError';
}

/** Attente entre tentatives qui respecte l'annulation. */
export function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Téléchargement annulé', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Téléchargement annulé', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Flux de réponse avec garde anti-gel : chaque lecture a stallMs
 * pour produire un octet. La pause coopérative de l'appelant se
 * fait entre les chunks (après lecture), donc jamais comptée comme
 * un gel. En cas de gel, le flux est annulé et l'erreur est dite.
 */
export async function* responseChunksWithStall(
  res: Response,
  stallMs: number = DOWNLOAD_STALL_MS,
): AsyncGenerator<Uint8Array> {
  if (!res.body) {
    yield new Uint8Array(await res.arrayBuffer());
    return;
  }
  const reader = res.body.getReader();
  try {
    for (;;) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const { done, value } = await Promise.race([
        reader.read(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(stallError(stallMs)), stallMs);
        }),
      ]).finally(() => clearTimeout(timer));
      if (done) return;
      if (value?.byteLength) yield value;
    }
  } catch (e) {
    await reader.cancel().catch(() => undefined);
    throw e;
  } finally {
    reader.releaseLock();
  }
}

/**
 * fetch avec délai maximal pour les en-têtes : une connexion qui
 * n'aboutit jamais (arrière-plan, DNS figé) devient une coupure
 * dite et retentée au lieu d'une attente infinie. Le corps reste
 * gardé par responseChunksWithStall ; l'annulation externe reste
 * une vraie annulation (AbortError), jamais déguisée en coupure.
 */
export async function fetchWithHeaderTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  opts: { signal?: AbortSignal; headerMs?: number } = {},
): Promise<Response> {
  const headerMs = opts.headerMs ?? DOWNLOAD_STALL_MS;
  const ctl = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => ctl.abort();
  if (opts.signal?.aborted) ctl.abort();
  else opts.signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, headerMs);
  try {
    return await fetchFn(url, { ...init, signal: ctl.signal });
  } catch (e) {
    if (timedOut && !opts.signal?.aborted) throw stallError(headerMs);
    throw e;
  } finally {
    clearTimeout(timer);
    // Le lien d'annulation externe reste actif pendant le corps :
    // annuler le téléchargement doit aussi couper le flux en cours.
    // (Retiré quand le signal externe avorte ou à la fin de vie du
    // contrôleur, bornée à cette requête.)
    if (opts.signal?.aborted) opts.signal.removeEventListener('abort', onExternalAbort);
  }
}
