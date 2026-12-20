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

/**
 * Progression reçue monotone (inf20) : une reprise dont le Range
 * est ignoré (200 au lieu de 206) ou une tentative qui repart de
 * zéro faisait reculer le compteur affiché (panneau manuel,
 * modèle) — la rebascule que le verdict terrain dénonçait, côté
 * manuel cette fois. Le plancher ne vaut que pour l'affichage ;
 * les octets réellement écrits restent comptés par l'appelant.
 */
export function monotoneReceived<T extends { received: number }>(
  emit: (p: T) => void,
): (p: T) => void {
  let floor = 0;
  return (p) => {
    floor = Math.max(floor, p.received);
    emit(floor === p.received ? p : { ...p, received: floor });
  };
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
    // Corps sans flux (inf20) : arrayBuffer() sans garde pendait
    // pour toujours sur une connexion demi-ouverte — la garde
    // anti-gel vaut aussi ici, pas seulement pour les flux.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const buf = await Promise.race([
      res.arrayBuffer(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(stallError(stallMs)), stallMs);
      }),
    ]).finally(() => clearTimeout(timer));
    yield new Uint8Array(buf);
    return;
  }
  const reader = res.body.getReader();
  let finished = false;
  try {
    for (;;) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const { done, value } = await Promise.race([
        reader.read(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(stallError(stallMs)), stallMs);
        }),
      ]).finally(() => clearTimeout(timer));
      if (done) {
        finished = true;
        return;
      }
      if (value?.byteLength) yield value;
    }
  } finally {
    // Sortie anticipée (inf19) : break/return/throw du consommateur
    // pendant un yield ne passait pas par le catch — le flux réseau
    // restait ouvert et continuait de télécharger dans le vide.
    // Annuler le reader ferme la connexion ; fin naturelle = rien.
    if (!finished) await reader.cancel().catch(() => undefined);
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
  let res: Response;
  try {
    res = await fetchFn(url, { ...init, signal: ctl.signal });
  } catch (e) {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onExternalAbort);
    if (timedOut && !opts.signal?.aborted) throw stallError(headerMs);
    throw e;
  }
  clearTimeout(timer);
  if (!opts.signal || opts.signal.aborted || !res.body
    || res.status === 101 || res.status === 204
    || res.status === 205 || res.status === 304) {
    // Pas de corps à protéger (ou déjà annulé) : l'écouteur n'a
    // plus d'objet, il part tout de suite.
    opts.signal?.removeEventListener('abort', onExternalAbort);
    return res;
  }
  // Le lien d'annulation externe reste actif pendant le corps :
  // annuler le téléchargement doit aussi couper le flux en cours.
  // Mais il est retiré dès la fin/annulation/erreur du corps
  // (inf19) : avant, chaque fichier d'un gros pack GitHub laissait
  // un écouteur sur le signal de l'élément, jamais retiré — fuite
  // proportionnelle au nombre de fichiers (milliers pour VCSL).
  // Le corps est donc enveloppé : même flux, nettoyage garanti.
  const detach = () => opts.signal?.removeEventListener('abort', onExternalAbort);
  const reader = res.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          detach();
          reader.releaseLock();
          controller.close();
          return;
        }
        if (value?.byteLength) controller.enqueue(value);
      } catch (e) {
        detach();
        try { reader.releaseLock(); } catch { /* déjà libéré */ }
        controller.error(e);
      }
    },
    async cancel(reason) {
      detach();
      await reader.cancel(reason).catch(() => undefined);
      try { reader.releaseLock(); } catch { /* déjà libéré */ }
    },
  });
  return new Response(body, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}
