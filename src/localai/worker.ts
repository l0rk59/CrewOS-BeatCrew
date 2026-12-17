// Worker d'inférence ONNX embarqué (Transformers.js 4.3.2 épinglé).
//
// Garanties, vérifiées dans le code source du paquet installé :
// - env.allowRemoteModels=false + env.useBrowserCache=false +
//   env.useCustomCache avec un pont OPFS : customCache.match est
//   consulté AVANT tout accès réseau (hub.js loadResourceFile),
//   et ne sert que les fichiers du manifest épinglé, lus dans
//   OPFS à taille exacte. Fichier absent = erreur locale, jamais
//   un téléchargement silencieux.
// - env.fetch est remplacé par un refus : aucun chemin de code de
//   la bibliothèque ne peut joindre le réseau depuis ce worker.
// - wasmPaths locaux (assets du bundle via ?url), asyncify seul :
//   le défaut de la bibliothèque pointe vers le CDN jsdelivr, on
//   l'écrase avant toute création de session. Le .jsep.wasm n'est
//   pas requis en v4 et n'est pas embarqué. CSP inchangée : rien
//   n'est ouvert au CDN.
// - env.useWasmCache=false : sinon la bibliothèque précharge le
//   WASM et réimporte la factory depuis une blob: URL, que notre
//   CSP script-src 'self' refuserait. ORT charge alors la factory
//   et le .wasm depuis les assets locaux.
// - numThreads=1 (pas de COOP/COEP dans Capacitor/Electron),
//   un seul modèle chargé à la fois (dispose de l'autre), file
//   séquentielle côté façade (runtime.ts).
import { env, pipeline } from '@huggingface/transformers';
// Chemins relatifs explicites : le champ exports d'onnxruntime-web
// refuse ces sous-chemins en ?url (vérifié au build). Le paquet est
// épinglé transitivement par @huggingface/transformers 4.3.2.
import ortWasmUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url';
import ortFactoryUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs?url';
import type { LocalModel } from './manifest';
import { parseCacheKey, readModelFile } from './store';

export interface LocalAiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type LocalAiWorkerRequest =
  // Le descripteur modèle voyage avec le job : le worker n'embarque
  // pas le manifest (budget bundle), la façade fait foi.
  | { id: number; type: 'embed'; model: LocalModel; texts: string[] }
  | { id: number; type: 'generate'; model: LocalModel; messages: LocalAiChatMessage[]; maxNewTokens: number; temperature: number; topP: number; repetitionPenalty: number; noRepeatNgramSize: number }
  | { id: number; type: 'dispose'; modelId?: string }
  | { id: number; type: 'ping' };

export type LocalAiWorkerResponse =
  | { id: number; ok: true; kind: 'embed'; vectors: number[][]; loadMs: number }
  | { id: number; ok: true; kind: 'generate'; text: string; loadMs: number }
  | { id: number; ok: true; kind: 'dispose' | 'ping'; loadMs: number }
  | { id: number; ok: false; error: string };

let configured = false;
function configureEnv(): void {
  if (configured) return;
  configured = true;
  Object.assign(env, {
    allowRemoteModels: false, allowLocalModels: true,
    useBrowserCache: false, useWasmCache: false, useCustomCache: true,
  });
  env.customCache = {
    match: async (request: string) => {
      const hit = currentModel ? parseCacheKey(request, [currentModel]) : undefined;
      if (!hit) return undefined;
      const file = await readModelFile(hit.model, hit.path);
      if (!file) return undefined;
      return new Response(file, {
        status: 200,
        headers: { 'content-length': String(file.size), 'content-type': 'application/octet-stream' },
      });
    },
    // Écriture refusée en silence : les téléchargements sont
    // explicites (store.downloadModel), le runtime ne stocke rien.
    put: async () => undefined,
    delete: async () => false,
  };
  env.fetch = async (input: string | URL) => {
    throw new Error(`Réseau interdit (worker IA locale, ${String(input).slice(0, 160)}).`);
  };
  const onnx = env.backends.onnx as unknown as {
    wasm?: { wasmPaths?: unknown; numThreads?: number; proxy?: boolean };
  };
  if (onnx.wasm) {
    Object.assign(onnx.wasm, {
      wasmPaths: { wasm: ortWasmUrl as string, mjs: ortFactoryUrl as string },
      numThreads: 1, proxy: false,
    });
  }
}

interface LoadedPipeline {
  modelId: string;
  // Pipeline Transformers.js : type volontairement étroit, seuls
  // l'appel et dispose() sont utilisés.
  run: (input: unknown, options?: unknown) => Promise<unknown>;
  dispose: () => Promise<void>;
}

let loaded: LoadedPipeline | null = null;
let currentModel: LocalModel | null = null;

async function disposeLoaded(): Promise<void> {
  const current = loaded;
  loaded = null;
  await current?.dispose().catch(() => undefined);
}

async function ensurePipeline(model: LocalModel): Promise<{ pipe: LoadedPipeline; loadMs: number }> {
  if (loaded?.modelId === model.id) return { pipe: loaded, loadMs: 0 };
  await disposeLoaded();
  configureEnv();
  const started = Date.now();
  const created = (await pipeline(model.task, model.repoId, {
    revision: model.revision,
    dtype: model.dtype,
    device: model.device,
    local_files_only: true,
  })) as unknown as {
    (input: unknown, options?: unknown): Promise<unknown>;
    dispose: () => Promise<void>;
  };
  loaded = { modelId: model.id, run: created, dispose: () => created.dispose() };
  return { pipe: loaded, loadMs: Date.now() - started };
}

const stripThink = (t: string) => t.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
function extractGeneratedText(output: unknown): string {
  const first = Array.isArray(output) ? output[0] : output;
  const generated = (first as { generated_text?: unknown } | null)?.generated_text;
  const text = typeof generated === 'string' ? generated
    : Array.isArray(generated)
      ? [...generated].reverse()
        .find((m) => m?.role === 'assistant' && typeof m.content === 'string')?.content
      : undefined;
  const clean = typeof text === 'string' ? stripThink(text) : '';
  if (clean) return clean;
  throw new Error('Qwen : aucun texte utilisable.');
}

async function handle(request: LocalAiWorkerRequest): Promise<LocalAiWorkerResponse> {
  const fail = (message: string): never => { throw new Error(message); };
  const ok = (kind: string, loadMs: number, extra: object = {}): LocalAiWorkerResponse =>
    ({ id: request.id, ok: true, kind, loadMs, ...extra }) as LocalAiWorkerResponse;
  try {
    if (request.type === 'ping') return ok('ping', 0);
    if (request.type === 'dispose') {
      if (!request.modelId || loaded?.modelId === request.modelId) await disposeLoaded();
      return ok('dispose', 0);
    }
    const model = request.model;
    currentModel = model;
    const { pipe, loadMs } = await ensurePipeline(model);
    if (request.type === 'embed') {
      if (model.task !== 'feature-extraction') fail(`${model.name} : sans embeddings.`);
      const tensor = (await pipe.run(request.texts, { pooling: 'mean', normalize: true })) as {
        tolist: () => number[][];
      };
      const vectors = tensor.tolist();
      if (!Array.isArray(vectors) || vectors.length !== request.texts.length) {
        fail('Embeddings locaux illisibles.');
      }
      return ok('embed', loadMs, { vectors });
    }
    if (model.task !== 'text-generation') fail(`${model.name} : sans génération de texte.`);
    // Paramètres anti-boucle vérifiés dans les types/source de
    // @huggingface/transformers 4.3.2 installé : top_p,
    // repetition_penalty et no_repeat_ngram_size sont des champs
    // réels de GenerationConfig, et _get_logits_processor construit
    // RepetitionPenalty/NoRepeatNGram même en greedy. Pas de
    // stop_strings dans cette API (stopping_criteria objets
    // seulement) : les marqueurs d'arrêt texte sont coupés côté
    // tasks.ts, et la garde anti-dégénérescence tranche avant
    // affichage. Bornes appliquées côté runtime.ts.
    const output = await pipe.run(request.messages, {
      max_new_tokens: request.maxNewTokens,
      temperature: request.temperature,
      top_p: request.topP,
      repetition_penalty: request.repetitionPenalty,
      no_repeat_ngram_size: request.noRepeatNgramSize,
      do_sample: request.temperature > 0,
      return_full_text: false,
      // Qwen3.5 : thinking actif par défaut dans son template
      // (piste boucle) — désactivé pour nos tâches bornées.
      tokenizer_encode_kwargs: { enable_thinking: false },
    });
    return ok('generate', loadMs, { text: extractGeneratedText(output) });
  } catch (e) {
    return { id: request.id, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<LocalAiWorkerRequest>) => void) | null;
  postMessage(m: LocalAiWorkerResponse): void;
};

// File séquentielle dans le worker aussi : même si la façade
// envoyait deux jobs, les sessions ORT ne se chevauchent jamais.
let chain: Promise<void> = Promise.resolve();
scope.onmessage = (e) => {
  const request = e.data;
  chain = chain.then(async () => {
    scope.postMessage(await handle(request));
  });
};
