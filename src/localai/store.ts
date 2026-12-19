// Stockage des modèles locaux sur l'appareil : OPFS uniquement.
// Téléchargement en flux avec progression et annulation ; un
// fichier partiel n'est jamais marqué prêt. L'état localStorage
// n'est qu'un cache d'affichage : la vérité est OPFS, revérifiée
// fichier par fichier (taille exacte du manifest épinglé) par
// verifyModel / resyncLocalAiState. Sans OPFS (Electron file://),
// on refuse proprement plutôt que de charger 135-490 Mo en RAM ou
// de simuler un stockage : limite dite dans l'UI, pas contournée.
import type { LocalModel } from './manifest';
import { asQuotaError, OPFS_UNAVAILABLE, parseContentRange, warnIfQuotaLow } from '../packs/store';
import { fetchWithHeaderTimeout, isAbortError, responseChunksWithStall, sleepAbortable } from '../packs/net';
import { withDownloadForeground } from '../packs/foreground';

const STATE_KEY = 'crewos-beatcrew:localai-state';

export interface LocalAiState {
  downloaded: Record<string, { at: number; bytes: number }>;
}

export function loadLocalAiState(): LocalAiState {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (raw) return JSON.parse(raw) as LocalAiState;
  } catch {
    /* état illisible = rien de téléchargé */
  }
  return { downloaded: {} };
}

function saveLocalAiState(state: LocalAiState): void {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    /* stockage plein : l'état sera revérifié au prochain lancement */
  }
}

async function opfsDir(modelId: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  try {
    const root = await navigator.storage.getDirectory();
    const models = await root.getDirectoryHandle('localai-models', { create });
    return await models.getDirectoryHandle(modelId, { create });
  } catch {
    return null;
  }
}

function safeName(path: string): string {
  return path.replace(/\//g, '__');
}

export interface DownloadProgress {
  file: string;
  received: number;
  total: number;
}

/**
 * Télécharge tous les fichiers du modèle dans OPFS (flux, jamais
 * tout en RAM). Chaque fichier est contrôlé à l'octet près contre
 * le manifest épinglé ; le sha256 LFS du manifest sert d'audit
 * (le recalculer exigerait de charger 483 Mo en RAM via
 * crypto.subtle, ce qu'on refuse sur téléphone/PC modeste).
 */
export async function downloadModel(
  ...args: Parameters<typeof downloadModelInner>
): Promise<{ bytes: number }> {
  try {
    // Bail de service premier plan Android (lot inst10) : le
    // téléchargement MANUEL d'un modèle (panneau IA locale, jusqu'à
    // plusieurs Go) n'en avait pas — seul le pack manuel et la file
    // automatique étaient protégés, un modèle lancé à la main se
    // coupait écran éteint comme les packs avant dlfg. En file
    // automatique, le bail 'auto' prime pour l'affichage et celui-ci
    // tombe sans effet visible. No-op hors Android.
    const [model, onProgress, signal, onWarning, opts] = args;
    return await withDownloadForeground(`model:${model.id}`, model.name, async (report) =>
      downloadModelInner(model, (p) => {
        report({
          detail: p.total > 0
            ? `Téléchargement · ${Math.min(100, Math.round((p.received / p.total) * 100))} % · ${p.file}`
            : `Téléchargement · ${p.file}`,
          received: p.received,
          total: p.total > 0 ? p.total : null,
        });
        onProgress(p);
      }, signal, onWarning, opts));
  } catch (e) {
    // Vrai plein en écriture : échec FR reprenable (fichiers déjà
    // complets gardés, reprise fichier par fichier).
    throw asQuotaError(e, args[0].name) ?? e;
  }
}

export interface DownloadModelOptions {
  /** pause coopérative entre chunks (bannière téléchargement auto) */
  waitIfPaused?: () => Promise<void>;
  /** délai sans octet avant coupure dite (tests) */
  stallMs?: number;
  /** base du backoff entre tentatives (tests) */
  retryBaseMs?: number;
  /** injectable pour les tests */
  fetchFn?: typeof fetch;
}

type ModelWritable = {
  write: (c: Uint8Array) => Promise<void>;
  seek?: (position: number) => Promise<void>;
  truncate?: (size: number) => Promise<void>;
  close: () => Promise<void>;
  abort?: () => Promise<void>;
};

/**
 * Téléchargement d'un fichier de modèle avec reprise réelle
 * (lot dlfix). Avant : un seul fetch, createWritable() sans
 * keepExistingData tronquait le .part à chaque tentative, aucun
 * Range, aucun retry, pause de la bannière ignorée — une coupure
 * à 90 % d'un fichier de ~483 Mo repartait de zéro, puis
 * l'élément était sauté en silence par la file automatique.
 * Maintenant : partiel conservé et prolongé en Range prouvé par
 * Content-Range (416/206 mensonger = repart proprement), tentatives
 * bornées avec backoff, connexion figée détectée, progression qui
 * ne recule jamais. La file automatique retente encore par-dessus.
 */
async function downloadModelFile(
  model: LocalModel,
  file: LocalModel['files'][number],
  dir: FileSystemDirectoryHandle,
  baseReceived: number,
  onProgress: (p: DownloadProgress) => void,
  signal: AbortSignal | undefined,
  opts: DownloadModelOptions,
): Promise<void> {
  const fetchFn = opts.fetchFn ?? fetch;
  const name = safeName(file.path);
  const handle = await dir.getFileHandle(`${name}.part`, { create: true });
  const openWritable = (keepExistingData: boolean) => (handle as unknown as {
    createWritable: (o?: { keepExistingData?: boolean }) => Promise<ModelWritable>;
  }).createWritable({ keepExistingData });
  const partSize = async (): Promise<number> => {
    try {
      return (await handle.getFile()).size;
    } catch {
      return 0;
    }
  };
  // seek OPFS absent = prolonger le partiel écraserait sa tête :
  // on le sait AVANT de demander un Range, repli honnête à zéro.
  let canSeek = true;
  {
    const probe = await openWritable(true);
    canSeek = typeof probe.seek === 'function';
    await probe.close().catch(() => undefined);
  }
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal?.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
    await opts.waitIfPaused?.();
    try {
      let offset = canSeek ? await partSize() : 0;
      if (offset > file.sizeBytes) offset = 0;
      if (offset > 0) {
        // progression conservée affichée dès la reprise, pas de 0 %
        onProgress({ file: file.path, received: baseReceived + offset, total: model.totalBytes });
      }
      let res: Response | null = null;
      for (let restart = 0; restart < 2 && !res; restart++) {
        const r = await fetchWithHeaderTimeout(fetchFn, file.url, {
          ...(offset > 0 ? { headers: { Range: `bytes=${offset}-` } } : {}),
        }, { signal, headerMs: opts.stallMs });
        if (offset > 0 && r.status === 416) {
          await r.body?.cancel().catch(() => undefined);
          offset = 0;
          continue;
        }
        if (!r.ok) {
          await r.body?.cancel().catch(() => undefined);
          throw new Error(`${file.path} refusé (HTTP ${r.status}), rien marqué prêt, octets déjà reçus gardés.`);
        }
        if (offset > 0 && r.status === 206) {
          const range = parseContentRange(r.headers.get('content-range'));
          if (!range || range.start !== offset
            || (range.total !== null && range.total !== file.sizeBytes)
            || range.end < range.start || range.end >= file.sizeBytes) {
            await r.body?.cancel().catch(() => undefined);
            offset = 0;
            continue;
          }
        } else if (offset > 0) {
          offset = 0; // Range ignoré (200) : tout arrive, on repart proprement
        }
        res = r;
      }
      if (!res) throw new Error(`${file.path} : reprise Range refusée par le serveur, rien marqué prêt.`);
      const writable = await openWritable(offset > 0);
      let received = offset;
      try {
        if (offset > 0) {
          await writable.truncate?.(offset);
          await writable.seek!(offset);
        }
        for await (const chunk of responseChunksWithStall(res, opts.stallMs)) {
          await opts.waitIfPaused?.();
          if (signal?.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
          await writable.write(chunk);
          received += chunk.byteLength;
          onProgress({ file: file.path, received: baseReceived + received, total: model.totalBytes });
        }
      } finally {
        // close() committe le partiel reçu (abort() le jetterait) :
        // la reprise repart exactement de là.
        await writable.close().catch(() => undefined);
      }
      if (received !== file.sizeBytes) {
        throw new Error(
          `${file.path} incomplet : ${received}/${file.sizeBytes} octets, partiel gardé, reprise automatique de là, modèle non prêt.`,
        );
      }
      // Renommage .part → final quand l'API le permet (move), sinon
      // le .part complet fait foi et readModelFile le reconnaît à
      // sa taille exacte.
      try {
        const movable = handle as unknown as { move?: (name: string) => Promise<void> };
        if (movable.move) await movable.move(name);
      } catch {
        /* .part complet accepté */
      }
      return;
    } catch (e) {
      if (isAbortError(e) || signal?.aborted) {
        throw new DOMException('Téléchargement annulé', 'AbortError');
      }
      if (asQuotaError(e, model.name)) throw e;
      // HTTP 4xx (hors 408/429) : retenter tout de suite ne sert à
      // rien, la file automatique décidera de l'horizon.
      if (e instanceof Error && /HTTP 4\d\d/.test(e.message)
        && !/HTTP (408|429)/.test(e.message)) throw e;
      lastError = e;
      if (attempt < 2) {
        await sleepAbortable((opts.retryBaseMs ?? 800) * (attempt + 1), signal);
      }
    }
  }
  throw new Error(
    `${file.path} impossible à télécharger (${lastError instanceof Error ? lastError.message : String(lastError)}). `
    + 'Octets déjà reçus gardés : reprise automatique de là, sans repartir de zéro.',
  );
}

async function downloadModelInner(
  model: LocalModel,
  onProgress: (p: DownloadProgress) => void,
  signal?: AbortSignal,
  onWarning?: (message: string) => void,
  opts: DownloadModelOptions = {},
): Promise<{ bytes: number }> {
  const dir = await opfsDir(model.id, true);
  if (!dir) {
    throw new Error(OPFS_UNAVAILABLE);
  }
  // Quota accordé à l'app : persist + ré-estimation + avertissement
  // non bloquant, jamais un refus (voir packs/store.ts (quota)).
  await warnIfQuotaLow(model.name, model.totalBytes, 1.1, onWarning);
  let totalReceived = 0;
  for (const file of model.files) {
    // Reprise après coupure/fermeture : un fichier déjà présent à la
    // taille exacte du manifest épinglé n'est pas retéléchargé.
    const already = await readModelFile(model, file.path).catch(() => null);
    if (already) {
      totalReceived += file.sizeBytes;
      onProgress({ file: file.path, received: totalReceived, total: model.totalBytes });
      continue;
    }
    await downloadModelFile(model, file, dir, totalReceived, onProgress, signal, opts);
    totalReceived += file.sizeBytes;
  }
  const check = await verifyModel(model);
  if (!check.ok) {
    throw new Error(`Modèle incomplet (${check.missing.join(', ')}) : non marqué prêt.`);
  }
  const state = loadLocalAiState();
  state.downloaded[model.id] = { at: Date.now(), bytes: totalReceived };
  saveLocalAiState(state);
  return { bytes: totalReceived };
}

/**
 * Lit un fichier du modèle depuis OPFS. Renvoie null si absent ou
 * de taille différente du manifest (partiel/corrompu = absent,
 * jamais servi au runtime). Le .part complet est accepté quand
 * move() n'existe pas sur la WebView.
 */
export async function readModelFile(model: LocalModel, path: string): Promise<File | null> {
  const entry = model.files.find((f) => f.path === path);
  if (!entry) return null;
  const dir = await opfsDir(model.id, false);
  if (!dir) return null;
  for (const name of [safeName(path), `${safeName(path)}.part`]) {
    try {
      const handle = await dir.getFileHandle(name, { create: false });
      const file = await handle.getFile();
      if (file.size === entry.sizeBytes) return file;
    } catch {
      /* absent sous ce nom : essayer l'autre */
    }
  }
  return null;
}

export interface ModelVerification {
  ok: boolean;
  /** Chemins absents ou de mauvaise taille. */
  missing: string[];
  /** Octets présents et exacts. */
  bytes: number;
  /** OPFS lui-même indisponible (≠ modèle absent). */
  opfsUnavailable: boolean;
}

/** Vérification réelle contre OPFS, fichier par fichier. */
export async function verifyModel(model: LocalModel): Promise<ModelVerification> {
  const dir = await opfsDir(model.id, false);
  if (!dir) {
    // Distinguer « OPFS absent » de « dossier modèle absent » :
    // si la racine OPFS répond, c'est juste un modèle non téléchargé.
    let opfsUnavailable: boolean;
    try {
      await navigator.storage.getDirectory();
      opfsUnavailable = false;
    } catch {
      opfsUnavailable = true;
    }
    return { ok: false, missing: model.files.map((f) => f.path), bytes: 0, opfsUnavailable };
  }
  const missing: string[] = [];
  let bytes = 0;
  for (const entry of model.files) {
    const file = await readModelFile(model, entry.path);
    if (file) bytes += file.size;
    else missing.push(entry.path);
  }
  return { ok: missing.length === 0, missing, bytes, opfsUnavailable: false };
}

/**
 * Resynchronise l'état affiché avec la vérité OPFS : un modèle
 * évincé par le système ou partiellement supprimé redevient
 * « non téléchargé », un modèle complet présent sans état (ex.
 * localStorage effacé) redevient « sur l'appareil ».
 */
export async function resyncLocalAiState(
  models: LocalModel[],
): Promise<{ state: LocalAiState; verifications: Record<string, ModelVerification> }> {
  const state = loadLocalAiState();
  const verifications: Record<string, ModelVerification> = {};
  for (const model of models) {
    const verification = await verifyModel(model);
    verifications[model.id] = verification;
    if (verification.ok) {
      if (!state.downloaded[model.id]) {
        state.downloaded[model.id] = { at: Date.now(), bytes: verification.bytes };
      }
    } else {
      delete state.downloaded[model.id];
    }
  }
  saveLocalAiState(state);
  return { state, verifications };
}

/**
 * Retrouve (modèle, chemin) depuis une clé de cache Transformers.js :
 * soit le chemin local « /models/<repo>/<fichier> », soit l'URL
 * distante « https://huggingface.co/<repo>/resolve/<rév>/<fichier> ».
 * Tout le reste (fichier optionnel hors manifest, autre dépôt) =
 * undefined, donc absent — jamais cherché sur le réseau.
 */
export function parseCacheKey(key: string, models: LocalModel[]): { model: LocalModel; path: string } | undefined {
  for (const model of models) {
    const markers = [`${model.repoId}/resolve/${model.revision}/`, `${model.repoId}/`];
    for (const marker of markers) {
      const at = key.indexOf(marker);
      if (at < 0) continue;
      const path = key.slice(at + marker.length).split(/[?#]/)[0];
      if (model.files.some((f) => f.path === path)) return { model, path };
    }
  }
  return undefined;
}


export async function deleteModel(model: LocalModel): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    const models = await root.getDirectoryHandle('localai-models', { create: false });
    await models.removeEntry(model.id, { recursive: true });
  } catch {
    /* déjà absent */
  }
  const state = loadLocalAiState();
  delete state.downloaded[model.id];
  saveLocalAiState(state);
}
