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
  NATIVE_LLM_MODEL,
  localModelById,
  localModelTierBlockReason,
  orderedLocalCandidates,
  probeLocalAi,
  type LocalAiCaps,
  type LocalModel,
} from './manifest';
import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  deleteModel,
  downloadModel,
  resyncLocalAiState,
  verifyModel,
  type DownloadProgress,
} from './store';
import type { LocalAiChatMessage, LocalAiWorkerRequest, LocalAiWorkerResponse } from './worker';
import { runExclusiveDownload } from '../packs/inflight';

export type { LocalAiChatMessage };

/* Pont natif Android llama.cpp (GGUF) : préparé, actif seulement
 * si compilé dans l'APK et modèle présent — voir docs/MODELES-LOCAUX.md. */
export interface NativeLlmState {
  /** Plugin présent (Android Capacitor) — pas encore une preuve d'inférence. */
  bridgePresent: boolean;
  /** Bibliothèque llama.cpp réellement compilée dans cet APK. */
  nativeCompiled: boolean;
  /** GGUF complet (taille exacte du manifest) en stockage app-private. */
  modelReady: boolean;
  bytesOnDevice: number;
  reason: string;
}

interface NativeLlmPlugin {
  state(o: { fileName: string; sizeBytes: number }): Promise<{
    nativeCompiled: boolean; modelReady: boolean; bytesOnDevice: number; reason: string;
  }>;
  download(o: { url: string; fileName: string; sizeBytes: number; sha256: string }): Promise<{ bytes: number }>;
  cancelDownload(): Promise<void>;
  generate(o: {
    fileName: string; messages: LocalAiChatMessage[]; maxNewTokens: number; temperature: number;
  }): Promise<{ text: string; loadMs: number }>;
  addListener(event: 'downloadProgress', cb: (d: { received: number; total: number }) => void):
    Promise<{ remove(): Promise<void> }>;
}

const plugin = registerPlugin<NativeLlmPlugin>('NativeLlm');
const onAndroid = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

const PREPARED = 'Natif Q4_K_M préparé, non compilé dans cet APK : pas actif, relais ONNX.';

const nativeAbsent = (reason: string): NativeLlmState => ({
  bridgePresent: false, nativeCompiled: false, modelReady: false, bytesOnDevice: 0, reason,
});

export async function nativeLlmState(): Promise<NativeLlmState> {
  if (!onAndroid()) return nativeAbsent('Pont natif absent ici : paliers ONNX.');
  try {
    const s = await plugin.state({ fileName: NATIVE_LLM_MODEL.fileName, sizeBytes: NATIVE_LLM_MODEL.sizeBytes });
    return { bridgePresent: true, ...s, reason: s.nativeCompiled ? s.reason : PREPARED };
  } catch {
    return nativeAbsent(PREPARED);
  }
}

/** Téléchargement reprenable (Range) vers le stockage app-private,
 *  par le pont natif. Refusé proprement si le natif n'est pas compilé :
 *  pas de 3 Go téléchargés pour un moteur absent. */
/** Reprise après pause native (inf20), pur et testé. */
export function shouldRestartAfterNativePause(
  pauseCancelled: boolean, signalAborted: boolean,
): boolean {
  return pauseCancelled && !signalAborted;
}

/**
 * Surveillance pause du transfert natif (inf23) : avant, le
 * verdict pause/réseau n'était consulté qu'aux événements de
 * progression natifs (tous les ~8 Mio ou 10 s APRÈS un chunk) —
 * liaison figée ou goutte-à-goutte = Pause tapée invisible
 * pendant des minutes, transfert natif continuant sans service
 * (bail tombé en pause) possiblement en données mobiles.
 * Un intervalle borné consulte le verdict et annule une fois ;
 * le .part est gardé, la reprise repart en Range.
 */
export function createNativePauseWatcher(
  shouldPause: () => boolean,
  onPause: () => void,
  intervalMs = 2_000,
): () => void {
  let fired = false;
  const timer = setInterval(() => {
    let pause: boolean;
    try { pause = shouldPause(); } catch { pause = false; }
    if (!pause) {
      fired = false; // reprise vue : réarmé pour la prochaine pause
      return;
    }
    if (!fired) {
      fired = true;
      onPause();
    }
  }, intervalMs);
  return () => clearInterval(timer);
}

export async function downloadNativeLlm(
  onProgress: (received: number, total: number) => void,
  signal?: AbortSignal,
  opts: {
    /** pause coopérative de la file automatique (inf20) */
    waitIfPaused?: () => Promise<void>;
    /** verdict synchrone pause/réseau, consulté à chaque progression */
    shouldPause?: () => boolean;
  } = {},
): Promise<{ bytes: number }> {
  // Exclusivité (inf20) : deux appels concurrents partageaient le
  // drapeau d'annulation natif, le second le remettait à false et
  // dé-annulait le premier.
  return runExclusiveDownload(`model:${NATIVE_LLM_MODEL.id}`, NATIVE_LLM_MODEL.name, async () => {
    const state = await nativeLlmState();
    if (!state.nativeCompiled) throw new Error(state.reason);
    // Progression conservée dès le départ (inf21) : avant, une
    // reprise de 2 Go déjà sur l'appareil réaffichait 0 % jusqu'au
    // premier événement natif (+8 Mio) — rebascule à zéro vécue.
    if (state.bytesOnDevice > 0) {
      onProgress(Math.min(state.bytesOnDevice, NATIVE_LLM_MODEL.sizeBytes),
        NATIVE_LLM_MODEL.sizeBytes);
    }
    // Pause/réseau (inf20) : avant, le transfert natif de 3 Go
    // ignorait la pause de la bannière et le passage en données
    // mobiles — seul l'abort l'arrêtait. Le natif n'a pas de pause :
    // on annule à la prochaine progression (tous les ~8 Mo), le
    // .part est gardé, et la reprise repart en Range après attente.
    let pauseCancelled = false;
    const sub = await plugin.addListener('downloadProgress', (d) => {
      onProgress(d.received, d.total);
      if (!pauseCancelled && opts.shouldPause?.()) {
        pauseCancelled = true;
        void plugin.cancelDownload().catch(() => undefined);
      }
    }).catch(() => null);
    const onAbort = () => { void plugin.cancelDownload().catch(() => undefined); };
    signal?.addEventListener('abort', onAbort, { once: true });
    // Pause vue même sans progression native (inf23, voir
    // createNativePauseWatcher) : même annulation bornée que
    // l'événement de progression, reprise Range ensuite.
    const stopPauseWatcher = opts.shouldPause
      ? createNativePauseWatcher(opts.shouldPause, () => {
        if (!pauseCancelled) {
          pauseCancelled = true;
          void plugin.cancelDownload().catch(() => undefined);
        }
      })
      : () => undefined;
    try {
      for (;;) {
        if (signal?.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
        await opts.waitIfPaused?.();
        pauseCancelled = false;
        try {
          return await plugin.download({
            url: `https://huggingface.co/${NATIVE_LLM_MODEL.repoId}/resolve/${NATIVE_LLM_MODEL.revision}/${NATIVE_LLM_MODEL.fileName}`,
            fileName: NATIVE_LLM_MODEL.fileName,
            sizeBytes: NATIVE_LLM_MODEL.sizeBytes, sha256: NATIVE_LLM_MODEL.sha256,
          });
        } catch (e) {
          if (signal?.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
          if (!shouldRestartAfterNativePause(pauseCancelled, signal?.aborted === true)) throw e;
          // pause/réseau : boucle, waitIfPaused attend, reprise Range
        }
      }
    } finally {
      stopPauseWatcher();
      signal?.removeEventListener('abort', onAbort);
      await sub?.remove().catch(() => undefined);
    }
  });
}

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
  listeners.forEach((listener) => { try { listener(); } catch { /* écouteur cassé ignoré */ } });
}

let capsCache: { at: number; promise: Promise<LocalAiCaps> } | null = null;
/** Capacités sondées, cache court : un OPFS/WebGPU qui apparaît
 *  (WebView mise à jour, pilote chargé) ne doit pas rester bloqué
 *  sur un ancien « indisponible ». */
function localAiCaps(force = false): Promise<LocalAiCaps> {
  if (force || !capsCache || Date.now() - capsCache.at > 30_000) {
    capsCache = { at: Date.now(), promise: probeLocalAi() };
  }
  return capsCache.promise;
}

/** État réel d'un modèle : capacités + OPFS vérifié, pas de cache d'affichage. */
export async function probeModelState(modelId: string): Promise<LocalAiModelState> {
  const state = (
    status: LocalAiModelStatus, reason: string, bytesOnDevice = 0,
  ): LocalAiModelState => ({ modelId, status, reason, bytesOnDevice });
  const model = localModelById(modelId);
  if (!model) return state('error', `Modèle local inconnu : ${modelId}`);
  if (downloading.has(modelId)) return state('downloading', 'Téléchargement en cours…');
  const [caps, verification] = await Promise.all([localAiCaps(), verifyModel(model)]);
  const blocked = localModelTierBlockReason(model, caps);
  if (blocked) return state('unavailable', blocked, verification.bytes);
  if (!verification.ok) {
    return state('unavailable', verification.bytes > 0
      ? `Modèle incomplet (${verification.missing.length} fichier(s)) : téléchargement automatique, reprise par fichier.`
      : 'Modèle pas encore téléchargé : arrivée automatiquement à l’ouverture (Wi-Fi).',
    verification.bytes);
  }
  const error = lastErrors.get(modelId);
  if (error) return state('error', error, verification.bytes);
  return state('ready', 'Modèle complet : prêt hors ligne.', verification.bytes);
}

export async function probeAllModelStates(): Promise<LocalAiModelState[]> {
  await resyncLocalAiState(LOCAL_MODELS);
  return Promise.all(LOCAL_MODELS.map((m) => probeModelState(m.id)));
}


/* ------------------------------------------- paliers : repli honnête */

// Un palier supérieur qui échoue ou rampe sur CET appareil est mis
// en pause 7 jours (raison gardée, affichable) : les appels suivants
// partent directement du palier inférieur, et le téléchargement
// automatique vise alors ce palier-là. Le palier base n'est jamais
// mis en pause : c'est le repli. Un test manuel réussi réactive.
const DEMOTE_KEY = 'crewos:localai-demoted';
const DEMOTE_MS = 7 * 24 * 3600 * 1000;

export function localTierDemotions(now = Date.now()): Record<string, { until: number; reason: string }> {
  try {
    const raw = JSON.parse(localStorage.getItem(DEMOTE_KEY) ?? '{}') as Record<string, { until: number; reason: string }>;
    return Object.fromEntries(Object.entries(raw).filter(([, d]) => d && d.until > now));
  } catch {
    return {};
  }
}

function saveDemotions(all: Record<string, { until: number; reason: string }>): void {
  try { localStorage.setItem(DEMOTE_KEY, JSON.stringify(all)); } catch { /* pause non persistée */ }
}

function demoteTier(modelId: string, reason: string): void {
  const model = localModelById(modelId);
  if (model && model.tier === 0) return;
  const all = localTierDemotions();
  all[modelId] = { until: Date.now() + DEMOTE_MS, reason };
  saveDemotions(all);
  notify();
}

function clearDemotion(modelId: string): void {
  const all = localTierDemotions();
  if (delete all[modelId]) saveDemotions(all);
}

/** Candidats prêts et éligibles d'une tâche, palier max d'abord. */
async function candidatesFor(task: LocalModel['task']): Promise<LocalModel[]> {
  const caps = await localAiCaps();
  const ready = new Set<string>();
  await Promise.all(LOCAL_MODELS.filter((m) => m.task === task).map(async (m) => {
    if ((await verifyModel(m)).ok) ready.add(m.id);
  }));
  return orderedLocalCandidates(task, caps, ready, new Set(Object.keys(localTierDemotions())));
}

/** Discussion locale réellement utilisable (natif compilé+prêt, ou un palier ONNX prêt). */
export async function localLlmReady(): Promise<boolean> {
  if ((await candidatesFor('text-generation').catch(() => [])).length) return true;
  const native = await nativeLlmState().catch(() => null);
  return !!native?.nativeCompiled && native.modelReady && !localTierDemotions()[NATIVE_LLM_MODEL.id];
}

/* ------------------------------------------------- téléchargement / purge */

export async function downloadLocalModel(
  model: LocalModel,
  onProgress: (p: DownloadProgress) => void,
  signal?: AbortSignal,
  onWarning?: (message: string) => void,
): Promise<{ bytes: number }> {
  downloading.add(model.id);
  lastErrors.delete(model.id);
  notify();
  try {
    return await downloadModel(model, onProgress, signal, onWarning);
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

const defaultWorkerFactory: WorkerFactory = () =>
  new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike;
let workerFactory = defaultWorkerFactory;

/** Injection pour les tests unitaires (aucun modèle téléchargé en CI). */
export function __setLocalAiWorkerFactoryForTests(factory: WorkerFactory | null): void {
  workerFactory = factory ?? defaultWorkerFactory;
  capsCache = null;
  stickyEmbedId = null;
  lastErrors.clear();
  terminateWorker();
}

let worker: WorkerLike | null = null;
let nextId = 1;
const pending = new Map<number, {
  resolve: (r: LocalAiWorkerResponse) => void;
  reject: (e: Error) => void;
}>();

function rejectPending(kind: LocalAiError['kind'], message: string): void {
  for (const job of pending.values()) job.reject(new LocalAiError(kind, message));
  pending.clear();
}

function terminateWorker(): void {
  try {
    worker?.terminate();
  } catch {
    /* déjà mort */
  }
  worker = null;
  rejectPending('aborted', 'Worker IA locale arrêté.');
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
    worker = null;
    rejectPending('runtime', e.message || 'Worker IA locale en erreur.');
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

type WorkerRequestBody = LocalAiWorkerRequest extends infer T ? (T extends unknown ? Omit<T, 'id'> : never) : never;

function callWorker(
  request: WorkerRequestBody,
  opts: JobOptions & { defaultTimeoutMs: number },
): Promise<LocalAiWorkerResponse> {
  const task = queue.then(async () => {
    if (opts.signal?.aborted) throw new LocalAiError('aborted', 'Tâche IA locale annulée.');
    return new Promise<LocalAiWorkerResponse>((resolve, reject) => {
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
        // Une inférence WASM/WebGPU ne s'interrompt pas proprement :
        // on termine le worker (il renaîtra au prochain job), le job
        // courant réglé AVANT terminateWorker pour garder la cause.
        const stop = (kind: LocalAiError['kind'], message: string) => {
          finish(() => reject(new LocalAiError(kind, message)));
          terminateWorker();
        };
        const timer = setTimeout(() => stop(
          'timeout',
          `IA locale sans réponse après ${Math.round(timeoutMs / 1000)} s : worker arrêté, repli intégré.`,
        ), timeoutMs);
        const onAbort = () => stop('aborted', 'Tâche annulée : worker arrêté.');
        opts.signal?.addEventListener('abort', onAbort, { once: true });
        pending.set(id, {
          resolve: (r) => finish(() => resolve(r)),
          reject: (e) => finish(() => reject(e)),
        });
        try {
          ensureWorker().postMessage({ ...request, id } as LocalAiWorkerRequest);
        } catch (e) {
          finish(() => reject(new LocalAiError(
            'runtime', `Worker IA locale impossible à démarrer : ${e instanceof Error ? e.message : String(e)}`,
          )));
        }
    });
  });
  queue = task.catch(() => undefined);
  return task;
}

async function requireReady(modelId: string): Promise<LocalModel> {
  const model = localModelById(modelId);
  if (!model) throw new LocalAiError('unavailable', `Modèle local inconnu : ${modelId}`);
  const state = await probeModelState(modelId);
  if (state.status !== 'ready') throw new LocalAiError('unavailable', state.reason);
  return model;
}

function unwrap<K extends 'embed' | 'generate'>(
  response: LocalAiWorkerResponse, modelId: string, kind: K,
): Extract<LocalAiWorkerResponse, { ok: true; kind: K }> {
  if (!response.ok) {
    lastErrors.set(modelId, response.error);
    notify();
    throw new LocalAiError('runtime', response.error);
  }
  lastErrors.delete(modelId);
  if (response.kind !== kind) throw new LocalAiError('runtime', `Réponse ${kind} inattendue.`);
  return response as Extract<LocalAiWorkerResponse, { ok: true; kind: K }>;
}

/* ------------------------------------------------------------ API publique */

/** Essaie les paliers dans l'ordre ; échec = pause + palier suivant. */
async function tryTiers<T>(
  candidates: LocalModel[], forced: boolean, run: (model: LocalModel) => Promise<T>,
): Promise<T> {
  let lastError: Error | null = null;
  for (const model of candidates) {
    try {
      return await run(model);
    } catch (e) {
      if (forced || (e instanceof LocalAiError && e.kind === 'aborted')) throw e;
      lastError = e instanceof Error ? e : new Error(String(e));
      demoteTier(model.id, `${model.name} en échec ici : ${lastError.message}`);
      if (stickyEmbedId === model.id) stickyEmbedId = null;
    }
  }
  throw lastError ?? new LocalAiError('unavailable', 'Modèle local indisponible ici.');
}

const MAX_EMBED_TEXTS = 64;
const MAX_EMBED_CHARS = 2_000;

// Palier embeddings figé pour la session dès le premier succès :
// changer de dimension (384/768/1024) en pleine session mélangerait
// les vecteurs du cache RAG. Un palier supérieur téléchargé entre
// temps prendra le relais à la prochaine ouverture.
let stickyEmbedId: string | null = null;

async function embedWithModel(
  model: LocalModel, texts: string[], kind: 'query' | 'passage', opts: JobOptions,
): Promise<{ vectors: number[][]; loadMs: number }> {
  const clean = texts.slice(0, MAX_EMBED_TEXTS).map((t) => `${kind}: ${t.slice(0, MAX_EMBED_CHARS)}`);
  if (!clean.length) return { vectors: [], loadMs: 0 };
  const response = unwrap(
    await callWorker(
      { type: 'embed', model, texts: clean },
      { ...opts, defaultTimeoutMs: 180_000 },
    ),
    model.id, 'embed',
  );
  return { vectors: response.vectors, loadMs: response.loadMs };
}

/**
 * Embeddings e5 (palier le plus haut prêt/éligible, préfixes
 * query:/passage: obligatoires). Échec ou lenteur d'un palier
 * supérieur = pause du palier et repli immédiat sur le inférieur,
 * jusqu'à e5-small. Aucun palier prêt = LocalAiError('unavailable'),
 * l'appelant retombe sur le lexical, sans jamais bloquer.
 */
async function embedLocalInternal(
  texts: string[],
  kind: 'query' | 'passage',
  opts: JobOptions = {},
  forcedModelId?: string,
): Promise<{ vectors: number[][]; loadMs: number; modelId: string }> {
  let candidates: LocalModel[];
  if (forcedModelId) {
    candidates = [await requireReady(forcedModelId)];
  } else {
    candidates = await candidatesFor('feature-extraction');
    if (stickyEmbedId) {
      const sticky = candidates.find((m) => m.id === stickyEmbedId);
      if (sticky) candidates = [sticky, ...candidates.filter((m) => m.id !== sticky.id)];
    }
  }
  if (!candidates.length) {
    throw new LocalAiError('unavailable',
      'Aucun embeddings prêt (téléchargement auto, Wi-Fi) : repli lexical.');
  }
  return tryTiers(candidates, !!forcedModelId, async (model) => {
    const started = Date.now();
    const result = await embedWithModel(model, texts, kind, opts);
    if (!forcedModelId) {
      stickyEmbedId = model.id;
      const perText = (Date.now() - started - result.loadMs)
        / Math.max(1, Math.min(texts.length, MAX_EMBED_TEXTS));
      if (model.tier > 0 && perText > 1_500) {
        demoteTier(model.id, `${model.name} trop lent ici (${Math.round(perText)} ms/texte) : repli inférieur.`);
        stickyEmbedId = null;
      }
    }
    return { ...result, modelId: model.id };
  });
}

export async function embedLocal(
  texts: string[],
  kind: 'query' | 'passage',
  opts: JobOptions = {},
): Promise<number[][]> {
  return (await embedLocalInternal(texts, kind, opts)).vectors;
}

export interface GenerateLocalOptions extends JobOptions {
  maxNewTokens?: number;
  temperature?: number;
  topP?: number;
  repetitionPenalty?: number;
  noRepeatNgramSize?: number;
}

const clamp = (v: number | undefined, lo: number, hi: number, fallback: number): number =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

/**
 * Génération texte bornée, palier le plus haut réellement prêt :
 * natif GGUF si compilé+présent, sinon Qwen3.5-4B ONNX, Qwen2.5
 * 1.5B, puis 0.5B. Échec/timeout/lenteur d'un palier = pause et
 * repli immédiat. Bornes anti-boucle dures ici, pas chez
 * l'appelant (bug boucle 2026-12-17 : 220 tokens temp 0,5 sans
 * pénalité = dégénérescence affichée) : ≤ 160 tokens, temp ≤ 0,7,
 * top_p ≤ 0,95, pénalité de répétition et no-repeat-ngram actifs
 * par défaut sur les paliers ONNX. Jamais les notes : le
 * producteur déterministe reste maître.
 */
async function generateLocalInternal(
  messages: LocalAiChatMessage[],
  opts: GenerateLocalOptions = {},
  forcedModelId?: string,
): Promise<{ text: string; model: string; modelId: string; provenance: 'local'; loadMs: number }> {
  const clean = messages
    .filter((m) => m && typeof m.content === 'string' && m.content.trim())
    .slice(-8)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 6_000) }));
  if (!clean.length) throw new LocalAiError('unavailable', 'Rien à demander au modèle local.');
  // [valeur, min, max, défaut] : bornes anti-boucle dures pour
  // TOUS les paliers (natif GGUF, Qwen3.5-4B, 1.5B, 0.5B), top_p
  // 0,85 par défaut, les tâches texte libre n'ont pas à le répéter.
  const [maxNewTokens, temperature, topP, repetitionPenalty, noRepeatNgramSize] = ([
    [opts.maxNewTokens, 8, 160, 128], [opts.temperature, 0, 0.7, 0.3],
    [opts.topP, 0.5, 0.95, 0.85], [opts.repetitionPenalty, 1, 1.3, 1.15],
    [opts.noRepeatNgramSize, 0, 6, 4],
  ] as const).map(([v, lo, hi, d]) => clamp(v, lo, hi, d));
  // Défense thinking (Qwen3.5 thinking par défaut = piste boucle) :
  // worker enable_thinking=false + natif bloc think vide forcé, et
  // ici le raisonnement ne doit jamais atteindre l'affichage ni le
  // parse. Bloc non fermé = réflexion qui boucle : coupé net, la
  // garde anti-dégénérescence/repli tranche ensuite.
  const stripThinking = (text: string) => text
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .split('<think>')[0];
  let lastError: Error | null = null;

  const tryNative = !forcedModelId || forcedModelId === NATIVE_LLM_MODEL.id;
  if (tryNative && !localTierDemotions()[NATIVE_LLM_MODEL.id]) {
    const native = await nativeLlmState().catch(() => null);
    if (native?.nativeCompiled && native.modelReady) {
      try {
        const r = await plugin.generate({
          fileName: NATIVE_LLM_MODEL.fileName, messages: clean,
          maxNewTokens: Math.round(maxNewTokens), temperature,
        });
        const text = stripThinking(r.text ?? '');
        if (!text.trim()) throw new Error('Réponse native vide.');
        return { text, model: NATIVE_LLM_MODEL.name, modelId: NATIVE_LLM_MODEL.id, provenance: 'local', loadMs: r.loadMs };
      } catch (e) {
        lastError = e instanceof Error ? e : new Error(String(e));
        if (forcedModelId) throw lastError;
        demoteTier(NATIVE_LLM_MODEL.id,
          `Natif en échec ici : ${lastError.message}`);
      }
    } else if (forcedModelId) {
      throw new LocalAiError('unavailable', native?.reason ?? 'Pont natif indisponible ici.');
    }
  }

  const candidates = forcedModelId
    ? [await requireReady(forcedModelId)]
    : await candidatesFor('text-generation');
  if (!candidates.length && !lastError) {
    throw new LocalAiError('unavailable',
      'Aucun modèle de discussion prêt (téléchargement auto, Wi-Fi, WebGPU + shader-f16) : repli règles.');
  }
  try {
    return await tryTiers(candidates, !!forcedModelId, async (model) => {
      const started = Date.now();
      const response = unwrap(
        await callWorker(
          {
            type: 'generate', model, messages: clean,
            maxNewTokens: Math.round(maxNewTokens), temperature, topP,
            repetitionPenalty, noRepeatNgramSize: Math.round(noRepeatNgramSize),
          },
          { ...opts, defaultTimeoutMs: model.tier === 2 ? 240_000 : 180_000 },
        ),
        model.id, 'generate',
      );
      if (!forcedModelId && model.tier > 0) {
        const genMs = Date.now() - started - response.loadMs;
        const charsPerSec = response.text.length / Math.max(0.001, genMs / 1000);
        if (genMs > 20_000 && charsPerSec < 8) {
          demoteTier(model.id, `${model.name} trop lent ici (${charsPerSec.toFixed(1)} car./s) : repli inférieur.`);
        }
      }
      return { text: stripThinking(response.text), model: model.name, modelId: model.id, provenance: 'local' as const, loadMs: response.loadMs };
    });
  } catch (e) {
    throw lastError && candidates.length === 0 ? lastError : e;
  }
}

export async function generateLocal(
  messages: LocalAiChatMessage[],
  opts: GenerateLocalOptions = {},
): Promise<{ text: string; model: string; modelId: string; provenance: 'local' }> {
  const { loadMs: _loadMs, ...rest } = await generateLocalInternal(messages, opts);
  return rest;
}

/** Décharge le modèle du worker (ou termine le worker si modelId absent). */
async function disposeLocalAi(modelId?: string): Promise<void> {
  if (!worker) return;
  if (!modelId) terminateWorker();
  else await callWorker({ type: 'dispose', modelId }, { defaultTimeoutMs: 30_000 }).catch(() => undefined);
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
  const done = (ok: boolean, loadMs: number, detail: string): LocalAiTestResult =>
    ({ ok, latencyMs: Date.now() - started, loadMs, detail });
  try {
    const model = modelId === NATIVE_LLM_MODEL.id ? null : await requireReady(modelId);
    if (model?.task === 'feature-extraction') {
      const { vectors, loadMs } = await embedLocalInternal(
        ['beat rap français mélancolique, piano sombre et 808'], 'query', {}, modelId);
      const dim = vectors[0]?.length ?? 0;
      if (!dim) throw new LocalAiError('runtime', 'Embedding vide renvoyé par le modèle.');
      clearDemotion(modelId);
      return done(true, loadMs, `Embedding réel sur l’appareil (${dim} dimensions).`);
    }
    const result = await generateLocalInternal(
      [{ role: 'user', content: 'Réponds en un mot : prêt ?' }],
      { maxNewTokens: 16, temperature: 0 }, modelId);
    clearDemotion(modelId);
    return done(true, result.loadMs, `Génération réelle : « ${result.text.slice(0, 120)} »`);
  } catch (e) {
    return done(false, 0, e instanceof Error ? e.message : String(e));
  }
}

/** Étiquette honnête : palier le plus haut réellement prêt par tâche. */
export async function localTierLabel(): Promise<string> {
  const states = await probeAllModelStates();
  const label = (task: LocalModel['task'], name: string) => {
    const ready = [...LOCAL_MODELS].reverse()
      .find((m) => m.task === task && states.find((x) => x.modelId === m.id)?.status === 'ready');
    return ready ? `${name} : ${ready.name.split(' — ')[0]} ✅ actif` : `${name} ⏳ téléchargement auto (Wi-Fi)`;
  };
  return `${label('feature-extraction', 'compréhension')} · ${label('text-generation', 'discussion')}`;
}
