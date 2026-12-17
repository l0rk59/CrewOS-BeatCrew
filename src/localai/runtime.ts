// Façade du runtime ONNX embarqué : le seul point d'entrée des
// consommateurs (RAG hybride, tâches texte bornées, panneau).
//
// Contrat honnête :
// - État sondé réel (OPFS fichier par fichier + capacités), jamais
//   supposé : unavailable / downloading / ready / error, avec la
//   raison en français.
// - File séquentielle unique : un job à la fois, un modèle chargé
//   à la fois dans le worker. Timeout et annulation terminent le
//   worker (seul moyen d'interrompre une inférence WASM/WebGPU) ;
//   il est recréé paresseusement au job suivant.
// - Jamais bloquant pour la génération musicale : les appelants
//   vérifient l'état ou rattrapent l'erreur et retombent sur le
//   lexical / les règles / le cloud consenti.
import {
  LOCAL_MODELS,
  localModelBlockReason,
  localModelById,
  probeLocalAi,
  type LocalAiCaps,
  type LocalModel,
} from './manifest';
import {
  deleteModel,
  downloadModel,
  resyncLocalAiState,
  verifyModel,
  type DownloadProgress,
} from './store';
import type { LocalAiChatMessage, LocalAiWorkerRequest, LocalAiWorkerResponse } from './worker';

export type { LocalAiChatMessage };

/** Le runtime ONNX (Transformers.js + WASM local) est dans ce build. */
export const ONNX_RUNTIME_EMBEDDED = true;

export type LocalAiModelStatus = 'unavailable' | 'downloading' | 'ready' | 'error';

export interface LocalAiModelState {
  modelId: string;
  status: LocalAiModelStatus;
  /** Raison affichable (blocage, absence, erreur). */
  reason: string;
  /** Octets présents et exacts sur l'appareil. */
  bytesOnDevice: number;
}

export class LocalAiError extends Error {
  readonly kind: 'unavailable' | 'timeout' | 'aborted' | 'runtime';
  constructor(kind: LocalAiError['kind'], message: string) {
    super(message);
    this.name = 'LocalAiError';
    this.kind = kind;
  }
}

/* ------------------------------------------------------------ état sondé */

const downloading = new Set<string>();
const lastErrors = new Map<string, string>();
const listeners = new Set<() => void>();

export function subscribeLocalAi(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* un écouteur cassé ne bloque pas le runtime */
    }
  }
}

let capsCache: { at: number; promise: Promise<LocalAiCaps> } | null = null;
/** Capacités sondées, cache court : un OPFS/WebGPU qui apparaît
 *  (WebView mise à jour, pilote chargé) ne doit pas rester bloqué
 *  sur un ancien « indisponible ». */
export function localAiCaps(force = false): Promise<LocalAiCaps> {
  if (force || !capsCache || Date.now() - capsCache.at > 30_000) {
    capsCache = { at: Date.now(), promise: probeLocalAi() };
  }
  return capsCache.promise;
}

/** État réel d'un modèle : capacités + OPFS vérifié, pas de cache d'affichage. */
export async function probeModelState(modelId: string): Promise<LocalAiModelState> {
  const model = localModelById(modelId);
  if (!model) {
    return { modelId, status: 'error', reason: `Modèle local inconnu : ${modelId}`, bytesOnDevice: 0 };
  }
  if (downloading.has(modelId)) {
    return { modelId, status: 'downloading', reason: 'Téléchargement en cours…', bytesOnDevice: 0 };
  }
  const [caps, verification] = await Promise.all([localAiCaps(), verifyModel(model)]);
  const blocked = localModelBlockReason(model, caps);
  if (blocked) {
    return { modelId, status: 'unavailable', reason: blocked, bytesOnDevice: verification.bytes };
  }
  if (!verification.ok) {
    return {
      modelId,
      status: 'unavailable',
      reason: verification.bytes > 0
        ? `Modèle incomplet sur l’appareil (${verification.missing.length} fichier(s) absent(s) ou de mauvaise taille) : le téléchargement automatique le complétera (reprise par fichier).`
        : 'Modèle pas encore téléchargé : il arrive automatiquement en arrière-plan à l’ouverture (Wi-Fi, pause possible dans Réglages → Packs de contenu).',
      bytesOnDevice: verification.bytes,
    };
  }
  const error = lastErrors.get(modelId);
  if (error) {
    return { modelId, status: 'error', reason: error, bytesOnDevice: verification.bytes };
  }
  return {
    modelId,
    status: 'ready',
    reason: 'Modèle complet sur l’appareil, moteur ONNX embarqué : prêt hors ligne.',
    bytesOnDevice: verification.bytes,
  };
}

export async function probeAllModelStates(): Promise<LocalAiModelState[]> {
  await resyncLocalAiState();
  return Promise.all(LOCAL_MODELS.map((m) => probeModelState(m.id)));
}

/** true seulement si le modèle est complet sur l'appareil et exécutable ici. */
export async function isLocalModelReady(modelId: string): Promise<boolean> {
  return (await probeModelState(modelId)).status === 'ready';
}

/* ------------------------------------------------- téléchargement / purge */

export async function downloadLocalModel(
  model: LocalModel,
  onProgress: (p: DownloadProgress) => void,
  signal?: AbortSignal,
): Promise<{ bytes: number }> {
  downloading.add(model.id);
  lastErrors.delete(model.id);
  notify();
  try {
    return await downloadModel(model, onProgress, signal);
  } finally {
    downloading.delete(model.id);
    notify();
  }
}

export async function deleteLocalModel(model: LocalModel): Promise<void> {
  await disposeLocalAi(model.id).catch(() => undefined);
  lastErrors.delete(model.id);
  await deleteModel(model);
  notify();
}

/* ------------------------------------------------------------ worker */

interface WorkerLike {
  postMessage(message: LocalAiWorkerRequest): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<LocalAiWorkerResponse>) => void) | null;
  onerror: ((e: { message?: string }) => void) | null;
}

type WorkerFactory = () => WorkerLike;

let workerFactory: WorkerFactory = () =>
  new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike;

/** Injection pour les tests unitaires (aucun modèle téléchargé en CI). */
export function __setLocalAiWorkerFactoryForTests(factory: WorkerFactory | null): void {
  workerFactory = factory ?? (() =>
    new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike);
  capsCache = null;
  lastErrors.clear();
  terminateWorker();
}

let worker: WorkerLike | null = null;
let nextId = 1;
const pending = new Map<number, {
  resolve: (r: LocalAiWorkerResponse) => void;
  reject: (e: Error) => void;
}>();

function terminateWorker(): void {
  if (worker) {
    try {
      worker.terminate();
    } catch {
      /* déjà mort */
    }
    worker = null;
  }
  for (const [, job] of pending) {
    job.reject(new LocalAiError('aborted', 'Worker IA locale arrêté (annulation, timeout ou purge).'));
  }
  pending.clear();
}

function ensureWorker(): WorkerLike {
  if (worker) return worker;
  const created = workerFactory();
  created.onmessage = (e) => {
    const job = pending.get(e.data.id);
    if (!job) return;
    pending.delete(e.data.id);
    job.resolve(e.data);
  };
  created.onerror = (e) => {
    const message = e.message || 'Worker IA locale en erreur (chargement du moteur impossible ici).';
    const jobs = [...pending.values()];
    pending.clear();
    worker = null;
    for (const job of jobs) job.reject(new LocalAiError('runtime', message));
  };
  worker = created;
  return created;
}

/* ------------------------------------------------------------ file de jobs */

let queue: Promise<unknown> = Promise.resolve();

interface JobOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

function enqueue<T>(run: () => Promise<T>, opts: JobOptions): Promise<T> {
  const task = queue.then(async () => {
    if (opts.signal?.aborted) throw new LocalAiError('aborted', 'Tâche IA locale annulée avant démarrage.');
    return run();
  });
  // La file survit aux échecs : un job raté ne bloque pas les suivants.
  queue = task.catch(() => undefined);
  return task;
}

type WorkerRequestBody = LocalAiWorkerRequest extends infer T ? (T extends unknown ? Omit<T, 'id'> : never) : never;

function callWorker(
  request: WorkerRequestBody,
  opts: JobOptions & { defaultTimeoutMs: number },
): Promise<LocalAiWorkerResponse> {
  return enqueue(
    () =>
      new Promise<LocalAiWorkerResponse>((resolve, reject) => {
        const id = nextId++;
        const timeoutMs = Math.max(1_000, Math.min(600_000, opts.timeoutMs ?? opts.defaultTimeoutMs));
        let settled = false;
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          opts.signal?.removeEventListener('abort', onAbort);
          pending.delete(id);
          fn();
        };
        const timer = setTimeout(() => {
          // Une inférence WASM/WebGPU ne s'interrompt pas proprement :
          // on termine le worker, il renaîtra au prochain job. Le job
          // courant est réglé AVANT terminateWorker, sinon son rejet
          // générique 'aborted' masquerait la vraie cause.
          finish(() => reject(new LocalAiError(
            'timeout',
            `IA locale sans réponse après ${Math.round(timeoutMs / 1000)} s : worker arrêté, repli sur les moteurs intégrés.`,
          )));
          terminateWorker();
        }, timeoutMs);
        const onAbort = () => {
          finish(() => reject(new LocalAiError('aborted', 'Tâche IA locale annulée : worker arrêté.')));
          terminateWorker();
        };
        opts.signal?.addEventListener('abort', onAbort, { once: true });
        pending.set(id, {
          resolve: (r) => finish(() => resolve(r)),
          reject: (e) => finish(() => reject(e)),
        });
        try {
          ensureWorker().postMessage({ ...request, id } as LocalAiWorkerRequest);
        } catch (e) {
          finish(() => reject(new LocalAiError(
            'runtime',
            `Worker IA locale impossible à démarrer ici : ${e instanceof Error ? e.message : String(e)}`,
          )));
        }
      }),
    opts,
  );
}

async function requireReady(modelId: string): Promise<LocalModel> {
  const model = localModelById(modelId);
  if (!model) throw new LocalAiError('unavailable', `Modèle local inconnu : ${modelId}`);
  const state = await probeModelState(modelId);
  if (state.status !== 'ready') throw new LocalAiError('unavailable', state.reason);
  return model;
}

function unwrap(response: LocalAiWorkerResponse, modelId: string): LocalAiWorkerResponse & { ok: true } {
  if (!response.ok) {
    lastErrors.set(modelId, response.error);
    notify();
    throw new LocalAiError('runtime', response.error);
  }
  lastErrors.delete(modelId);
  return response;
}

/* ------------------------------------------------------------ API publique */

const MAX_EMBED_TEXTS = 64;
const MAX_EMBED_CHARS = 2_000;

/**
 * Embeddings e5 avec préfixes query:/passage: obligatoires.
 * Lève LocalAiError('unavailable') si le modèle n'est pas prêt :
 * l'appelant retombe sur le lexical, sans jamais bloquer.
 */
async function embedLocalInternal(
  texts: string[],
  kind: 'query' | 'passage',
  opts: JobOptions = {},
): Promise<{ vectors: number[][]; loadMs: number }> {
  const model = await requireReady('e5-small');
  const clean = texts.slice(0, MAX_EMBED_TEXTS).map((t) => `${kind}: ${t.slice(0, MAX_EMBED_CHARS)}`);
  if (!clean.length) return { vectors: [], loadMs: 0 };
  const response = unwrap(
    await callWorker(
      { type: 'embed', modelId: model.id, texts: clean },
      { ...opts, defaultTimeoutMs: 180_000 },
    ),
    model.id,
  );
  if (response.kind !== 'embed') throw new LocalAiError('runtime', 'Réponse embedding inattendue du worker.');
  return { vectors: response.vectors, loadMs: response.loadMs };
}

export async function embedLocal(
  texts: string[],
  kind: 'query' | 'passage',
  opts: JobOptions = {},
): Promise<number[][]> {
  return (await embedLocalInternal(texts, kind, opts)).vectors;
}

const MAX_GENERATE_TOKENS = 256;

/**
 * Génération texte bornée Qwen (brief→JSON, critique courte).
 * Jamais les notes : le producteur déterministe reste maître.
 */
async function generateLocalInternal(
  messages: LocalAiChatMessage[],
  opts: JobOptions & { maxNewTokens?: number; temperature?: number } = {},
): Promise<{ text: string; model: string; provenance: 'local'; loadMs: number }> {
  const model = await requireReady('qwen25-05b');
  const clean = messages
    .filter((m) => m && typeof m.content === 'string' && m.content.trim())
    .slice(-8)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 6_000) }));
  if (!clean.length) throw new LocalAiError('unavailable', 'Rien à demander au modèle local.');
  const response = unwrap(
    await callWorker(
      {
        type: 'generate',
        modelId: model.id,
        messages: clean,
        maxNewTokens: Math.max(8, Math.min(MAX_GENERATE_TOKENS, Math.round(opts.maxNewTokens ?? 160))),
        temperature: Math.max(0, Math.min(1, opts.temperature ?? 0.3)),
      },
      { ...opts, defaultTimeoutMs: 300_000 },
    ),
    model.id,
  );
  if (response.kind !== 'generate') throw new LocalAiError('runtime', 'Réponse génération inattendue du worker.');
  return { text: response.text, model: model.name, provenance: 'local', loadMs: response.loadMs };
}

export async function generateLocal(
  messages: LocalAiChatMessage[],
  opts: JobOptions & { maxNewTokens?: number; temperature?: number } = {},
): Promise<{ text: string; model: string; provenance: 'local' }> {
  const { loadMs: _loadMs, ...rest } = await generateLocalInternal(messages, opts);
  return rest;
}

/** Décharge le modèle du worker (ou termine le worker si modelId absent). */
export async function disposeLocalAi(modelId?: string): Promise<void> {
  if (!worker) return;
  if (!modelId) {
    terminateWorker();
    return;
  }
  await callWorker({ type: 'dispose', modelId }, { defaultTimeoutMs: 30_000 }).catch(() => undefined);
}

export interface LocalAiTestResult {
  ok: boolean;
  latencyMs: number;
  /** Chargement du modèle inclus dans latencyMs si > 0. */
  loadMs: number;
  detail: string;
}

/** Bouton Tester du panneau : inférence réelle minuscule, latence et erreur dites. */
export async function testLocalModel(modelId: string): Promise<LocalAiTestResult> {
  const started = Date.now();
  try {
    const model = await requireReady(modelId);
    if (model.task === 'feature-extraction') {
      const { vectors, loadMs } = await embedLocalInternal(['beat rap français mélancolique, piano sombre et 808'], 'query');
      const dim = vectors[0]?.length ?? 0;
      if (!dim) throw new LocalAiError('runtime', 'Embedding vide renvoyé par le modèle.');
      return {
        ok: true,
        latencyMs: Date.now() - started,
        loadMs,
        detail: `Embedding réel calculé sur l’appareil (${dim} dimensions, vecteur normalisé).`,
      };
    }
    const result = await generateLocalInternal(
      [{ role: 'user', content: 'Réponds en un mot : prêt ?' }],
      { maxNewTokens: 16, temperature: 0 },
    );
    return {
      ok: true,
      latencyMs: Date.now() - started,
      loadMs: result.loadMs,
      detail: `Génération réelle sur l’appareil : « ${result.text.slice(0, 120)} »`,
    };
  } catch (e) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      loadMs: 0,
      detail: e instanceof Error ? e.message : String(e),
    };
  }
}
