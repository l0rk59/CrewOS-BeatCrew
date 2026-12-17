// Runtime ONNX embarqué : manifest, store OPFS, façade, consommateurs.
// Aucun téléchargement de modèle en CI : OPFS et worker sont factices,
// les tailles sont celles du manifest épinglé.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_MODELS, localModelBlockReason, localModelById, probeLocalAi } from '../src/localai/manifest';
import { parseCacheKey, readModelFile, resyncLocalAiState, verifyModel } from '../src/localai/store';
import {
  __setLocalAiWorkerFactoryForTests,
  embedLocal,
  generateLocal,
  probeModelState,
  testLocalModel,
} from '../src/localai/runtime';
import { localBriefToJson, localCrewChat, localShortCritique } from '../src/localai/tasks';
import { routeAiTask } from '../src/integration/ai-gateway';
import { searchRag, searchRagHybrid, type RagDocument } from '../src/integration/local-intelligence';

/* ---------------------------------------------------------- OPFS factice */

type FakeFile = { size: number };
class FakeDir {
  dirs = new Map<string, FakeDir>();
  files = new Map<string, FakeFile>();
  async getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<FakeDir> {
    let dir = this.dirs.get(name);
    if (!dir) {
      if (!opts?.create) throw new Error('NotFoundError');
      dir = new FakeDir();
      this.dirs.set(name, dir);
    }
    return dir;
  }
  async getFileHandle(name: string, opts?: { create?: boolean }) {
    if (!this.files.has(name) && !opts?.create) throw new Error('NotFoundError');
    const files = this.files;
    return {
      getFile: async () => files.get(name) as File,
      createWritable: async () => ({
        write: async () => undefined,
        close: async () => undefined,
      }),
    };
  }
  async removeEntry(name: string): Promise<void> {
    this.dirs.delete(name);
    this.files.delete(name);
  }
}

let opfsRoot: FakeDir;
let storageMap: Map<string, string>;

function installFakeBrowser(opts: { webGpu?: boolean; shaderF16?: boolean; opfs?: boolean } = {}): void {
  opfsRoot = new FakeDir();
  storageMap = new Map();
  const gpu = opts.webGpu
    ? {
        requestAdapter: async () => ({
          features: { has: (name: string) => name === 'shader-f16' && !!opts.shaderF16 },
          requestDevice: async () => ({ destroy: () => undefined }),
        }),
      }
    : undefined;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      hardwareConcurrency: 8,
      gpu,
      storage: opts.opfs === false
        ? {}
        : {
            getDirectory: async () => opfsRoot,
            estimate: async () => ({ quota: 500_000_000_000 }),
            persist: async () => true,
          },
    },
  });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => void storageMap.set(k, v),
      removeItem: (k: string) => void storageMap.delete(k),
    },
  });
}

async function seedModel(modelId: string, omitPath?: string): Promise<void> {
  const model = localModelById(modelId)!;
  const models = await opfsRoot.getDirectoryHandle('localai-models', { create: true });
  const dir = await models.getDirectoryHandle(modelId, { create: true });
  for (const file of model.files) {
    if (file.path === omitPath) continue;
    dir.files.set(file.path.replace(/\//g, '__'), { size: file.sizeBytes });
  }
}

/* ---------------------------------------------------------- worker factice */

interface FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: ((e: { message?: string }) => void) | null;
  terminated: boolean;
  received: Array<Record<string, unknown>>;
  postMessage(message: Record<string, unknown>): void;
  terminate(): void;
}

function installFakeWorker(
  respond: (req: Record<string, unknown>) => Record<string, unknown> | null,
): FakeWorker[] {
  const workers: FakeWorker[] = [];
  __setLocalAiWorkerFactoryForTests(() => {
    const worker: FakeWorker = {
      onmessage: null,
      onerror: null,
      terminated: false,
      received: [],
      postMessage(message) {
        worker.received.push(message);
        const response = respond(message);
        if (response) {
          queueMicrotask(() => worker.onmessage?.({ data: { id: message.id, ...response } }));
        }
      },
      terminate() {
        worker.terminated = true;
      },
    };
    workers.push(worker);
    return worker as never;
  });
  return workers;
}

beforeEach(() => {
  installFakeBrowser({ webGpu: true, shaderF16: true });
});

afterEach(() => {
  __setLocalAiWorkerFactoryForTests(null);
  vi.useRealTimers();
});

/* ---------------------------------------------------------- manifest */

describe('manifest modèles locaux', () => {
  it('fichiers complets, totaux exacts, dtype/device par modèle', () => {
    const e5 = localModelById('e5-small')!;
    expect(e5.dtype).toBe('q8');
    expect(e5.device).toBe('wasm');
    expect(e5.files.map((f) => f.path)).toEqual([
      'config.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json', 'onnx/model_quantized.onnx',
    ]);
    const qwen = localModelById('qwen25-05b')!;
    expect(qwen.dtype).toBe('q4f16');
    expect(qwen.device).toBe('webgpu');
    expect(qwen.requiresShaderF16).toBe(true);
    expect(qwen.files.map((f) => f.path)).toContain('generation_config.json');
    expect(qwen.files.map((f) => f.path)).toContain('added_tokens.json');
    for (const model of LOCAL_MODELS) {
      expect(model.files.reduce((acc, f) => acc + f.sizeBytes, 0)).toBe(model.totalBytes);
      for (const file of model.files) {
        expect(file.url).toContain(`/resolve/${model.revision}/${file.path}`);
        if (file.sha256) expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
    }
  });

  it('sonde WebGPU renforcée : requestDevice + shader-f16', async () => {
    const caps = await probeLocalAi();
    expect(caps.webGpu).toBe(true);
    expect(caps.shaderF16).toBe(true);
    installFakeBrowser({ webGpu: true, shaderF16: false });
    const caps2 = await probeLocalAi();
    expect(caps2.webGpu).toBe(true);
    expect(caps2.shaderF16).toBe(false);
    expect(localModelBlockReason(localModelById('qwen25-05b')!, caps2)).toMatch(/shader-f16/);
    expect(localModelBlockReason(localModelById('e5-small')!, caps2)).toBeNull();
  });

  it('OPFS absent (Electron file://) : blocage dit, pas de faux prêt', async () => {
    installFakeBrowser({ opfs: false });
    const caps = await probeLocalAi();
    expect(caps.opfs).toBe(false);
    expect(localModelBlockReason(localModelById('e5-small')!, caps)).toMatch(/OPFS/);
    const state = await probeModelState('e5-small');
    expect(state.status).toBe('unavailable');
  });
});

/* ---------------------------------------------------------- store */

describe('store OPFS', () => {
  it('verifyModel / readModelFile : taille exacte exigée', async () => {
    const e5 = localModelById('e5-small')!;
    await seedModel('e5-small', 'config.json');
    const partial = await verifyModel(e5);
    expect(partial.ok).toBe(false);
    expect(partial.missing).toEqual(['config.json']);
    expect(await readModelFile(e5, 'config.json')).toBeNull();
    expect(await readModelFile(e5, 'tokenizer.json')).not.toBeNull();
    expect(await readModelFile(e5, 'hors-manifest.json')).toBeNull();
    await seedModel('e5-small');
    expect((await verifyModel(e5)).ok).toBe(true);
  });

  it('resync : état affiché réconcilié avec OPFS (éviction, état perdu)', async () => {
    await seedModel('e5-small');
    storageMap.set('crewos-beatcrew:localai-state', JSON.stringify({
      downloaded: { 'qwen25-05b': { at: 1, bytes: 123 } },
    }));
    const { state, verifications } = await resyncLocalAiState(LOCAL_MODELS);
    expect(verifications['e5-small'].ok).toBe(true);
    expect(state.downloaded['e5-small']).toBeDefined();
    expect(state.downloaded['qwen25-05b']).toBeUndefined();
  });

  it('parseCacheKey : clés Transformers.js locales et distantes, rien d’autre', () => {
    const e5 = localModelById('e5-small')!;
    expect(parseCacheKey(`/models/${e5.repoId}/config.json`, LOCAL_MODELS)?.path).toBe('config.json');
    expect(parseCacheKey(`https://huggingface.co/${e5.repoId}/resolve/${e5.revision}/onnx/model_quantized.onnx`, LOCAL_MODELS)?.path)
      .toBe('onnx/model_quantized.onnx');
    expect(parseCacheKey(`/models/${e5.repoId}/preprocessor_config.json`, LOCAL_MODELS)).toBeUndefined();
    expect(parseCacheKey('https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/ort.wasm', LOCAL_MODELS)).toBeUndefined();
  });
});

/* ---------------------------------------------------------- façade runtime */

describe('façade runtime', () => {
  it('embed : préfixes query:/passage:, file séquentielle', async () => {
    await seedModel('e5-small');
    const workers = installFakeWorker((req) => ({
      ok: true,
      kind: 'embed',
      vectors: (req.texts as string[]).map(() => [0.1, 0.2]),
      loadMs: 5,
    }));
    const vectors = await embedLocal(['piano sombre'], 'query');
    expect(vectors).toEqual([[0.1, 0.2]]);
    expect(workers[0].received[0].texts).toEqual(['query: piano sombre']);
    await embedLocal(['doc'], 'passage');
    expect(workers[0].received[1].texts).toEqual(['passage: doc']);
  });

  it('modèle absent : unavailable dit, aucun worker démarré', async () => {
    const workers = installFakeWorker(() => null);
    await expect(embedLocal(['x'], 'query')).rejects.toMatchObject({ kind: 'unavailable' });
    expect(workers).toHaveLength(0);
    const state = await probeModelState('e5-small');
    expect(state.status).toBe('unavailable');
    expect(state.reason).toMatch(/pas encore téléchargé.*automatiquement/);
  });

  it('timeout : worker terminé, erreur dite', async () => {
    await seedModel('e5-small');
    const workers = installFakeWorker(() => null);
    vi.useFakeTimers();
    const promise = embedLocal(['x'], 'query', { timeoutMs: 1_000 });
    const assertion = expect(promise).rejects.toMatchObject({ kind: 'timeout' });
    await vi.advanceTimersByTimeAsync(1_100);
    await assertion;
    expect(workers[0].terminated).toBe(true);
  });

  it('annulation pendant le job : worker terminé', async () => {
    await seedModel('e5-small');
    const workers = installFakeWorker(() => null);
    const ctrl = new AbortController();
    const promise = embedLocal(['x'], 'query', { signal: ctrl.signal });
    const assertion = expect(promise).rejects.toMatchObject({ kind: 'aborted' });
    await vi.waitFor(() => expect(workers[0]?.received.length).toBe(1));
    ctrl.abort();
    await assertion;
    expect(workers[0].terminated).toBe(true);
  });

  it('generate borné + provenance locale ; test panneau avec latence', async () => {
    await seedModel('qwen25-05b');
    const workers = installFakeWorker((req) => ({
      ok: true,
      kind: 'generate',
      text: req.maxNewTokens === 16 ? 'prêt' : 'critique courte',
      loadMs: 42,
    }));
    const result = await generateLocal([{ role: 'user', content: 'salut' }], {
      maxNewTokens: 9999, temperature: 5, topP: 2, repetitionPenalty: 9, noRepeatNgramSize: 99,
    });
    expect(result.provenance).toBe('local');
    // Bornes dures anti-boucle, quoi que demande l’appelant.
    expect(workers[0].received[0]).toMatchObject({
      maxNewTokens: 160, temperature: 0.7, topP: 0.95,
      repetitionPenalty: 1.3, noRepeatNgramSize: 6,
    });
    const test = await testLocalModel('qwen25-05b');
    expect(test.ok).toBe(true);
    expect(test.loadMs).toBe(42);
    expect(test.detail).toMatch(/prêt/);
  });

  it('repli palier : 1.5B en échec → 0.5B sert, palier mis en pause', async () => {
    await seedModel('qwen25-15b');
    await seedModel('qwen25-05b');
    const seen: string[] = [];
    installFakeWorker((req) => {
      const id = (req.model as { id: string }).id;
      seen.push(id);
      return id === 'qwen25-15b'
        ? { ok: false, error: 'WebGPU OOM (test)' }
        : { ok: true, kind: 'generate', text: 'repli ok', loadMs: 0 };
    });
    const result = await generateLocal([{ role: 'user', content: 'salut' }]);
    expect(seen).toEqual(['qwen25-15b', 'qwen25-05b']);
    expect(result.modelId).toBe('qwen25-05b');
    expect(result.text).toBe('repli ok');
    // Appel suivant : palier en pause, direct sur le 0.5B.
    seen.length = 0;
    await generateLocal([{ role: 'user', content: 'encore' }]);
    expect(seen).toEqual(['qwen25-05b']);
  });

  it('erreur worker : état error sondé avec la raison', async () => {
    await seedModel('e5-small');
    installFakeWorker(() => ({ ok: false, error: 'session ORT refusée (test)' }));
    await expect(embedLocal(['x'], 'query')).rejects.toMatchObject({ kind: 'runtime' });
    const state = await probeModelState('e5-small');
    expect(state.status).toBe('error');
    expect(state.reason).toMatch(/session ORT/);
  });
});

/* ---------------------------------------------------------- consommateurs */

describe('consommateurs avec fallback', () => {
  const docs: RagDocument[] = [
    { id: 'a', kind: 'taste', title: 'Piano mélancolique', text: 'piano sombre 808', tags: ['rap-fr'], updatedAt: new Date().toISOString() },
    { id: 'b', kind: 'sample', title: 'Pluie sur la ville', text: 'ambiance nocturne tristesse', tags: ['mood'], updatedAt: new Date().toISOString() },
  ];

  it('searchRagHybrid : cosinus fait remonter le sens, lexical gardé', async () => {
    const embedder = async (texts: string[], kind: 'query' | 'passage') =>
      texts.map((t) => (kind === 'query' || t.includes('Pluie') ? [1, 0] : [0, 1]));
    const results = await searchRagHybrid(docs, 'piano mélancolique', 8, embedder);
    expect(results.map((r) => r.doc.id)).toContain('b');
    expect(results.find((r) => r.doc.id === 'b')?.why).toMatch(/sens:1\.00/);
  });

  it('searchRagHybrid : embedder en échec = lexical actuel inchangé', async () => {
    const failing = async (): Promise<number[][]> => { throw new Error('modèle absent'); };
    const hybrid = await searchRagHybrid(docs, 'piano mélancolique', 8, failing);
    expect(hybrid).toEqual(searchRag(docs, 'piano mélancolique', 8));
  });

  it('routeAiTask : Qwen embarqué prêt compte comme local', () => {
    const route = routeAiTask({
      policy: 'hybrid', sensitivity: 'personal', localAvailable: false,
      embeddedLocalAvailable: true, cloudAvailable: true,
    });
    expect(route.target).toBe('local');
    expect(route.reason).toMatch(/embarqué/);
    const sensitive = routeAiTask({
      policy: 'cloud', sensitivity: 'private-notes', localAvailable: false,
      embeddedLocalAvailable: true, cloudAvailable: true, userApprovedCloud: true,
    });
    expect(sensitive.target).toBe('local');
    const none = routeAiTask({
      policy: 'hybrid', sensitivity: 'personal', localAvailable: false, cloudAvailable: true,
    });
    expect(none.target).toBe('rules');
  });

  it('brief→JSON validé : clés filtrées, JSON invalide = erreur dite', async () => {
    await seedModel('qwen25-05b');
    installFakeWorker(() => ({
      ok: true,
      kind: 'generate',
      text: 'Voici : {"genre":"rap FR","tempo":142,"notes":"interdit","ambiance":"mélancolique"}',
      loadMs: 0,
    }));
    const result = await localBriefToJson('beat rap mélancolique 142 BPM');
    expect(result.brief).toEqual({ genre: 'rap FR', tempo: '142', ambiance: 'mélancolique' });
    expect(result.provenance).toBe('local');
    installFakeWorker(() => ({ ok: true, kind: 'generate', text: 'pas de json', loadMs: 0 }));
    await expect(localBriefToJson('x')).rejects.toMatchObject({ kind: 'runtime' });
  });
});

/* ------------------------------------------- garde anti-boucle Qwen */

describe('garde anti-boucle Qwen (bug terrain 2026-12-17)', () => {
  const LOOP = 'Le morceau est sombre et la batterie est lourde. '.repeat(8);
  const HEALTHY = 'Ton morceau tient bien : le piano sombre colle au BPM et les sections '
    + 'respirent avant le refrain. Le point faible, c’est la basse qui écrase un peu les hats. '
    + 'Je baisserais légèrement la 808 et je laisserais le swing faire le reste.';
  const FACTS = '« Orage » · genre rap · sous-genre Drill sombre (rap, intensité 80 %) · 134 BPM '
    + '· tonalité Ré mineur · scores agents sur 100 : groove 82, harmonie 74';

  it('discussion bouclée type capture : écartée, jamais affichée', async () => {
    await seedModel('qwen25-05b');
    const workers = installFakeWorker(() => ({ ok: true, kind: 'generate', text: LOOP, loadMs: 0 }));
    await expect(localCrewChat(
      [
        { role: 'crew', text: LOOP },
        { role: 'user', text: 'que penses-tu du morceau ?' },
      ],
      FACTS,
    )).rejects.toMatchObject({ kind: 'runtime', message: expect.stringMatching(/boucl/) });
    const req = workers[0].received[0];
    expect(req).toMatchObject({
      maxNewTokens: 160, temperature: 0.4, topP: 0.85,
      repetitionPenalty: 1.15, noRepeatNgramSize: 4,
    });
    const messages = req.messages as Array<{ role: string; content: string }>;
    expect(messages[0].content).toContain('UNIQUEMENT les faits');
    expect(messages[0].content).toContain('Drill sombre');
    expect(messages[0].content).toContain('groove 82');
    // L’ancienne boucle n’est pas réinjectée dans le contexte.
    expect(messages.some((m) => m.content.includes('la batterie est lourde. Le morceau'))).toBe(false);
    expect(messages).toHaveLength(2);
  });

  it('discussion saine : conservée telle quelle, stop texte coupé', async () => {
    await seedModel('qwen25-05b');
    installFakeWorker(() => ({
      ok: true, kind: 'generate', loadMs: 0,
      text: `${HEALTHY}\nLorenzo : et ensuite ?`,
    }));
    const reply = await localCrewChat([{ role: 'user', text: 'ton avis ?' }], FACTS);
    expect(reply.text).toBe(HEALTHY);
    expect(reply.provenance).toBe('local');
  });

  it('critique courte : même garde, mêmes bornes', async () => {
    await seedModel('qwen25-05b');
    const workers = installFakeWorker(() => ({ ok: true, kind: 'generate', text: LOOP, loadMs: 0 }));
    await expect(localShortCritique(FACTS)).rejects.toMatchObject({
      kind: 'runtime', message: expect.stringMatching(/boucl/),
    });
    expect(workers[0].received[0]).toMatchObject({
      maxNewTokens: 128, temperature: 0.4, topP: 0.85,
      repetitionPenalty: 1.15, noRepeatNgramSize: 4,
    });
    installFakeWorker(() => ({ ok: true, kind: 'generate', text: HEALTHY, loadMs: 0 }));
    expect((await localShortCritique(FACTS)).text).toBe(HEALTHY);
  });

  it('brief JSON : no-repeat coupé pour la syntaxe, bornes gardées', async () => {
    await seedModel('qwen25-05b');
    const workers = installFakeWorker(() => ({
      ok: true, kind: 'generate', loadMs: 0,
      text: '{"genre":"rap","ambiance":"sombre"}',
    }));
    await localBriefToJson('beat rap sombre');
    expect(workers[0].received[0]).toMatchObject({
      maxNewTokens: 160, temperature: 0.1, topP: 0.85,
      repetitionPenalty: 1.05, noRepeatNgramSize: 0,
    });
  });
});

describe('défense thinking (recherche 2026-12-17)', () => {
  it('bloc <think> fermé retiré, réflexion non fermée = repli', async () => {
    await seedModel('qwen25-05b');
    installFakeWorker(() => ({
      ok: true, kind: 'generate', loadMs: 0,
      text: '<think>je réfléchis en boucle sur le morceau, encore et encore</think>'
        + 'Ton morceau tient bien, le piano sombre colle au BPM et les sections respirent.',
    }));
    const reply = await localCrewChat(
      [{ role: 'user', text: 'ton avis ?' }],
      '« Orage » · genre rap · 134 BPM',
    );
    expect(reply.text).not.toContain('think');
    expect(reply.text).toContain('piano sombre');
    installFakeWorker(() => ({
      ok: true, kind: 'generate', loadMs: 0,
      text: '<think>réflexion qui ne se termine jamais, je tourne en rond',
    }));
    await expect(localCrewChat(
      [{ role: 'user', text: 'ton avis ?' }],
      '« Orage » · genre rap · 134 BPM',
    )).rejects.toMatchObject({ kind: 'runtime' });
  });
});
