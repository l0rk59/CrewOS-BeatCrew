// Lot dlfix (verdict terrain Lorenzo 2026-12-18 11h51, Xiaomi, Wi-Fi,
// en charge : « Y a des téléchargements qui se coupe tout seul »,
// VCSL 2 % puis rebascule VCSL Lames 0 %). Verrouille les causes
// prouvées dans le code d'avant :
// - un fichier GitHub en échec avortait toute la file du pack
//   (workers arrêtés) au lieu de laisser les autres fichiers arriver ;
// - la progression repartait de 0 à l'affichage à chaque reprise,
//   alors que le cache OPFS gardait les octets (impression « repart
//   de zéro ») ;
// - aucune détection de connexion figée (Doze / bascule Wi-Fi /
//   arrière-plan WebView) : reader.read() pouvait attendre pour
//   toujours, bannière gelée ;
// - modèle local : aucun retry, aucun Range, .part tronqué à chaque
//   tentative (createWritable sans keepExistingData) : coupure à
//   90 % = repart de zéro, puis élément sauté en silence.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContentPack } from './catalog';
import { downloadGithubPack } from './github';
import { fetchDirectBank } from './download';
import { MemoryPackStore } from './store';
import { downloadModel } from '../localai/store';
import type { LocalModel } from '../localai/manifest';

const PACK: ContentPack = {
  id: 'pack-test-dlfix', name: 'Pack test dlfix', tier: 'essentiel', url: null,
  fileName: 'pack-test.zip', format: 'sfz', sizeBytes: 0, sizeApprox: true,
  licence: 'CC0', attribution: 'test', source: 'test', description: 'test',
  playableNow: true, autoGithub: { repo: 'test/pack', ref: 'abc123' },
};

const SFZ = new TextEncoder().encode('<region> sample=hit.wav key=60 lovel=1 hivel=127\n');

function wavBytes(total: number): Uint8Array {
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  const tag = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i);
  };
  tag(0, 'RIFF'); view.setUint32(4, total - 8, true); tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, 44100, true);
  view.setUint32(28, 88200, true); view.setUint16(32, 2, true);
  view.setUint16(34, 16, true); tag(36, 'data');
  view.setUint32(40, total - 44, true);
  for (let i = 44; i + 1 < total; i += 2) view.setInt16(i, 8000, true);
  return bytes;
}

const WAV = wavBytes(4000);

function treeResponse(files: Map<string, Uint8Array>): Response {
  return new Response(JSON.stringify({
    tree: [...files].map(([path, bytes]) => ({ path, type: 'blob', size: bytes.byteLength })),
  }));
}

describe('dlfix : un fichier en échec ne coupe plus tout le pack', () => {
  it('fichier 404 permanent : les autres fichiers arrivent quand même, échec dit avec le compte gardé', async () => {
    const files = new Map<string, Uint8Array>([
      ['hit.sfz', SFZ], ['a-bad.wav', WAV], ['z-good.wav', WAV],
    ]);
    const fetchFn = (async (url: string) => {
      if (url.includes('api.github.com')) return treeResponse(files);
      const path = decodeURIComponent(url.split('/').pop() ?? '');
      if (path === 'a-bad.wav') return new Response(null, { status: 404 });
      const bytes = files.get(path);
      return bytes ? new Response(bytes as BodyInit) : new Response(null, { status: 404 });
    }) as typeof fetch;
    const store = new MemoryPackStore();
    await expect(downloadGithubPack(PACK, {
      store, fetchFn, onProgress: () => undefined, concurrency: 1, retryBaseMs: 1,
    } as Parameters<typeof downloadGithubPack>[1])).rejects.toThrow(/a-bad\.wav/);
    // le fichier après l'échec a été téléchargé et gardé pour la reprise
    expect(await store.size(`dl-${PACK.id}/z-good.wav`)).toBe(WAV.byteLength);
    expect(await store.size(`dl-${PACK.id}/hit.sfz`)).toBe(SFZ.byteLength);
  });

  it('reprise : la première progression affichée compte déjà les octets en cache (pas de retour à 0)', async () => {
    const files = new Map<string, Uint8Array>([['hit.sfz', SFZ], ['hit.wav', WAV]]);
    const store = new MemoryPackStore();
    await store.write(`dl-${PACK.id}/hit.wav`, (async function* () { yield WAV; })());
    const progresses: Array<{ received: number; total: number | null; phase: string }> = [];
    const fetchFn = (async (url: string) => {
      if (url.includes('api.github.com')) return treeResponse(files);
      const path = decodeURIComponent(url.split('/').pop() ?? '');
      const bytes = files.get(path);
      return bytes ? new Response(bytes as BodyInit) : new Response(null, { status: 404 });
    }) as typeof fetch;
    const result = await downloadGithubPack(PACK, {
      store, fetchFn, concurrency: 1,
      onProgress: (p) => progresses.push({ received: p.received, total: p.total, phase: p.phase }),
    });
    expect(result.playable).toBe(1);
    const firstDl = progresses.find((p) => p.phase === 'telechargement');
    expect(firstDl?.received).toBeGreaterThanOrEqual(WAV.byteLength);
    // progression monotone : jamais de recul affiché
    const seq = progresses.filter((p) => p.phase === 'telechargement').map((p) => p.received);
    expect(seq).toEqual([...seq].sort((a, b) => a - b));
  });

  it('connexion figée (aucun octet) : coupure détectée, partiel gardé, erreur dite', async () => {
    const files = new Map<string, Uint8Array>([['hit.sfz', SFZ], ['hit.wav', WAV]]);
    let wavCalls = 0;
    const fetchFn = (async (url: string) => {
      if (url.includes('api.github.com')) return treeResponse(files);
      const path = decodeURIComponent(url.split('/').pop() ?? '');
      if (path === 'hit.wav') {
        wavCalls++;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) { controller.enqueue(WAV.subarray(0, 1000)); },
          // puis plus rien : connexion figée (Doze / Wi-Fi basculé)
        });
        return new Response(stream);
      }
      return new Response(files.get(path) as BodyInit);
    }) as typeof fetch;
    const store = new MemoryPackStore();
    const attempt = downloadGithubPack(PACK, {
      store, fetchFn, onProgress: () => undefined, concurrency: 1,
      stallMs: 60, retryBaseMs: 1,
    } as Parameters<typeof downloadGithubPack>[1]);
    const verdict = await Promise.race([
      attempt.then(() => 'ok', (e: Error) => `erreur:${e.message}`),
      new Promise<string>((resolve) => setTimeout(() => resolve('gelé'), 8000)),
    ]);
    expect(verdict).toMatch(/^erreur:/);
    expect(verdict).toMatch(/figée|sans données|coupure/i);
    expect(wavCalls).toBeGreaterThanOrEqual(2); // retenté, pas abandonné au premier gel
    expect(await store.partSize(`dl-${PACK.id}/hit.wav`)).toBe(1000);
  }, 15000);
});

describe('dlfix : banque directe (SF3) reprise affichée dès le départ', () => {
  it('partiel en cache : première progression = octets déjà reçus, reprise Range', async () => {
    const pack: ContentPack = {
      ...PACK, id: 'bank-dlfix', format: 'sf3', url: 'https://example.test/bank.sf3',
      fileName: 'bank.sf3', sizeBytes: WAV.byteLength, sizeApprox: false, autoGithub: undefined,
    };
    const store = new MemoryPackStore();
    await store.writePart(`dl-${pack.id}/bank.sf3`, (async function* () {
      yield WAV.subarray(0, 3000);
    })(), 0);
    const ranges: string[] = [];
    const progresses: number[] = [];
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      const range = (init?.headers as Record<string, string> | undefined)?.Range;
      if (range) ranges.push(range);
      return new Response(WAV.subarray(3000) as BodyInit, {
        status: 206,
        headers: { 'content-range': `bytes 3000-${WAV.byteLength - 1}/${WAV.byteLength}` },
      });
    }) as typeof fetch;
    const bytes = await fetchDirectBank(pack, (p) => progresses.push(p.received), undefined, {
      store, fetchFn, retryBaseMs: 1,
    } as Parameters<typeof fetchDirectBank>[3]);
    expect(bytes.byteLength).toBe(WAV.byteLength);
    expect(ranges).toEqual(['bytes=3000-']);
    expect(progresses[0]).toBe(3000);
  });
});

/* ------------------------------------------------------------------ */
/* Modèle local : faux OPFS + faux fetch                               */
/* ------------------------------------------------------------------ */

class FakeFileHandle {
  constructor(private dir: FakeDir, private name: string) {}
  async getFile(): Promise<File> {
    const bytes = this.dir.files.get(this.name) ?? new Uint8Array(0);
    return new File([bytes as BlobPart], this.name);
  }
  async createWritable(opts?: { keepExistingData?: boolean }) {
    const dir = this.dir;
    const name = this.name;
    let buf = opts?.keepExistingData
      ? new Uint8Array(dir.files.get(name) ?? new Uint8Array(0))
      : new Uint8Array(0);
    let cursor = 0;
    const commit = () => dir.files.set(name, buf);
    commit(); // sémantique OPFS : sans keepExistingData, le fichier est tronqué d'emblée
    return {
      async write(chunk: Uint8Array) {
        const need = cursor + chunk.byteLength;
        if (need > buf.byteLength) {
          const grown = new Uint8Array(need);
          grown.set(buf);
          buf = grown;
        }
        buf.set(chunk, cursor);
        cursor = need;
        commit();
      },
      async seek(position: number) { cursor = position; },
      async truncate(size: number) {
        buf = buf.subarray(0, size).slice();
        if (cursor > size) cursor = size;
        commit();
      },
      async close() { commit(); },
      async abort() { /* les écritures déjà commitées restent dans ce faux */ },
    };
  }
  async move(name: string) {
    const bytes = this.dir.files.get(this.name);
    if (bytes) this.dir.files.set(name, bytes);
    this.dir.files.delete(this.name);
    this.name = name;
  }
}

class FakeDir {
  files = new Map<string, Uint8Array>();
  dirs = new Map<string, FakeDir>();
  async getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<FakeDir> {
    let dir = this.dirs.get(name);
    if (!dir) {
      if (!opts?.create) throw new Error('absent');
      dir = new FakeDir();
      this.dirs.set(name, dir);
    }
    return dir;
  }
  async getFileHandle(name: string, opts?: { create?: boolean }): Promise<FakeFileHandle> {
    if (!this.files.has(name)) {
      if (!opts?.create) throw new Error('absent');
      this.files.set(name, new Uint8Array(0));
    }
    return new FakeFileHandle(this, name);
  }
  async removeEntry(name: string) {
    this.files.delete(name);
    this.dirs.delete(name);
  }
}

const MODEL = {
  id: 'modele-dlfix', name: 'Modèle dlfix', totalBytes: WAV.byteLength,
  files: [{ path: 'model.onnx', sizeBytes: WAV.byteLength, url: 'https://example.test/model.onnx' }],
} as unknown as LocalModel;

describe('dlfix : modèle local, coupure puis reprise Range sans repartir de zéro', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('flux coupé à 3000/4000 : retente tout seul en Range bytes=3000-, partiel non tronqué', async () => {
    const root = new FakeDir();
    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: async () => root,
        persist: async () => true,
        estimate: async () => ({ usage: 0, quota: 10_000_000_000 }),
      },
    });
    const mem = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => mem.set(k, v),
      removeItem: (k: string) => mem.delete(k),
    });
    const ranges: Array<string | null> = [];
    let calls = 0;
    vi.stubGlobal('fetch', (async (_url: string, init?: RequestInit) => {
      calls++;
      const range = (init?.headers as Record<string, string> | undefined)?.Range ?? null;
      ranges.push(range);
      if (calls === 1) {
        let sent = false;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (!sent) {
              sent = true;
              controller.enqueue(WAV.subarray(0, 3000));
            } else {
              controller.error(new Error('coupure réseau simulée'));
            }
          },
        });
        return new Response(stream);
      }
      const from = Number((range ?? 'bytes=0-').replace('bytes=', '').replace('-', ''));
      return new Response(WAV.subarray(from) as BodyInit, {
        status: 206,
        headers: { 'content-range': `bytes ${from}-${WAV.byteLength - 1}/${WAV.byteLength}` },
      });
    }) as typeof fetch);

    const progresses: number[] = [];
    const result = await downloadModel(
      MODEL,
      (p) => progresses.push(p.received),
      undefined,
      undefined,
      { retryBaseMs: 1 } as Parameters<typeof downloadModel>[4],
    );
    expect(result.bytes).toBe(WAV.byteLength);
    expect(calls).toBe(2);
    expect(ranges[1]).toBe('bytes=3000-');
    // progression jamais remise à zéro pendant la reprise
    expect(Math.max(...progresses)).toBe(WAV.byteLength);
    expect(progresses.filter((r) => r > 0 && r < 3000)).toEqual([]);
    const dir = root.dirs.get('localai-models')?.dirs.get(MODEL.id);
    const final = dir?.files.get('model.onnx') ?? dir?.files.get('model.onnx.part');
    expect(final?.byteLength).toBe(WAV.byteLength);
    expect(final).toEqual(WAV);
  });
});
