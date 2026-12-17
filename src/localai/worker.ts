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
import { localModelById, type LocalModel } from './manifest';
import { parseCacheKey, readModelFile } from './store';

export interface LocalAiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type LocalAiWorkerRequest =
  | { id: number; type: 'embed'; modelId: string; texts: string[] }
  | { id: number; type: 'generate'; modelId: string; messages: LocalAiChatMessage[]; maxNewTokens: number; temperature: number }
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
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.useBrowserCache = false;
  env.useWasmCache = false;
  env.useCustomCache = true;
  env.customCache = {
    match: async (request: string) => {
      const hit = parseCacheKey(request);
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
    throw new Error(
      `Réseau interdit dans le worker IA locale (tentative : ${String(input).slice(0, 160)}). ` +
        'Les modèles viennent uniquement d’OPFS, après téléchargement explicite.',
    );
  };
  const onnx = env.backends.onnx as unknown as {
    wasm?: { wasmPaths?: unknown; numThreads?: number; proxy?: boolean };
  };
  if (onnx.wasm) {
    onnx.wasm.wasmPaths = { wasm: ortWasmUrl as string, mjs: ortFactoryUrl as string };
    onnx.wasm.numThreads = 1;
    onnx.wasm.proxy = false;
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

async function disposeLoaded(): Promise<void> {
  const current = loaded;
  loaded = null;
  if (current) await current.dispose().catch(() => undefined);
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
  loaded = {
    modelId: model.id,
    run: (input, options) => created(input, options),
    dispose: () => created.dispose(),
  };
  return { pipe: loaded, loadMs: Date.now() - started };
}

function extractGeneratedText(output: unknown): string {
  const first = Array.isArray(output) ? output[0] : output;
  const generated = (first as { generated_text?: unknown } | null)?.generated_text;
  if (typeof generated === 'string') return generated.trim();
  if (Array.isArray(generated)) {
    for (let i = generated.length - 1; i >= 0; i--) {
      const msg = generated[i] as { role?: string; content?: unknown };
      if (msg?.role === 'assistant' && typeof msg.content === 'string') return msg.content.trim();
    }
  }
  throw new Error('Le modèle local a répondu sans texte utilisable.');
}

async function handle(request: LocalAiWorkerRequest): Promise<LocalAiWorkerResponse> {
  try {
    if (request.type === 'ping') return { id: request.id, ok: true, kind: 'ping', loadMs: 0 };
    if (request.type === 'dispose') {
      if (!request.modelId || loaded?.modelId === request.modelId) await disposeLoaded();
      return { id: request.id, ok: true, kind: 'dispose', loadMs: 0 };
    }
    const model = localModelById(request.modelId);
    if (!model) throw new Error(`Modèle local inconnu : ${request.modelId}`);
    const { pipe, loadMs } = await ensurePipeline(model);
    if (request.type === 'embed') {
      if (model.task !== 'feature-extraction') throw new Error(`${model.name} ne fait pas d’embeddings.`);
      const tensor = (await pipe.run(request.texts, { pooling: 'mean', normalize: true })) as {
        tolist: () => number[][];
      };
      const vectors = tensor.tolist();
      if (!Array.isArray(vectors) || vectors.length !== request.texts.length) {
        throw new Error('Embeddings locaux illisibles (forme inattendue).');
      }
      return { id: request.id, ok: true, kind: 'embed', vectors, loadMs };
    }
    if (model.task !== 'text-generation') throw new Error(`${model.name} ne génère pas de texte.`);
    const output = await pipe.run(request.messages, {
      max_new_tokens: request.maxNewTokens,
      temperature: request.temperature,
      do_sample: request.temperature > 0,
      return_full_text: false,
    });
    return { id: request.id, ok: true, kind: 'generate', text: extractGeneratedText(output), loadMs };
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
