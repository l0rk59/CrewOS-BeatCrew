// Bug terrain Lorenzo 2026-12-17 (Xiaomi 15T Pro 1 To) : « l'App
// me bloque un téléchargement car il dit que j'ai que 10go
// d'espace libre sur les 11 nécessaire alors que j'ai 1to ».
// Le quota navigateur/WebView accordé à l'app était confondu avec
// l'espace disque réel. Ces tests verrouillent : jamais de blocage
// sur estimation, persist() demandé avant ré-estimation,
// avertissement honnête non bloquant, et échec propre reprenable
// seulement sur vraie QuotaExceededError en écriture.
import { describe, expect, it } from 'vitest';
import type { ContentPack } from './catalog';
import { downloadGithubPack } from './github';
import {
  asQuotaError, MemoryPackStore, quotaWarning, warnIfQuotaLow, type StorageLike,
} from './store';

const PACK: ContentPack = {
  id: 'pack-test-quota', name: 'Pack test quota', tier: 'monde', url: null,
  fileName: 'pack-test.zip', format: 'sfz', sizeBytes: 5370, sizeApprox: false,
  licence: 'CC0', attribution: 'test', source: 'test', description: 'test',
  playableNow: true, autoGithub: { repo: 'test/pack', ref: 'main' },
};

const SFZ = new TextEncoder().encode('<region> sample=hit.wav key=60 lovel=1 hivel=127\n');

/** WAV PCM valide rembourré : total pack ≈ 5 370 o, soit ×2,05 ≈ 11 000 o utiles. */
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

const FILES = new Map<string, Uint8Array>([
  ['hit.sfz', SFZ],
  ['hit.wav', wavBytes(5370 - SFZ.byteLength)],
]);

function fakeFetch(counts: Map<string, number>): typeof fetch {
  return (async (url: string) => {
    if (url.includes('api.github.com')) {
      return new Response(JSON.stringify({
        tree: [...FILES].map(([path, bytes]) => ({ path, type: 'blob', size: bytes.byteLength })),
      }));
    }
    const path = decodeURIComponent(url.split('/').pop() ?? '');
    counts.set(path, (counts.get(path) ?? 0) + 1);
    const bytes = FILES.get(path);
    return bytes ? new Response(bytes as BodyInit) : new Response(null, { status: 404 });
  }) as typeof fetch;
}

function fakeStorage(freeBytes: number, order: string[]): StorageLike {
  return {
    persist: async () => { order.push('persist'); return true; },
    estimate: async () => { order.push('estimate'); return { usage: 0, quota: freeBytes }; },
  };
}

describe('quota accordé à l’app ≠ espace réel (bug 10 Go / 11 Go / 1 To)', () => {
  it('10 Go annoncés, 11 Go utiles (×2,05) : avertissement honnête, pas un refus', () => {
    const warning = quotaWarning('VCSL', 11e9 / 2.05, 10e9, 2.05);
    expect(warning).toContain('11.0 Go utiles');
    expect(warning).toContain('10.0 Go annoncés dans ce quota');
    expect(warning).toContain('pas l’espace libre réel');
    expect(warning).toContain('continue tout seul');
    expect(quotaWarning('VCSL', 1e9, 10e9, 2.05)).toBeNull();
    expect(quotaWarning('VCSL', 11e9, null, 2.05)).toBeNull();
  });

  it('persist() demandé avant la ré-estimation, avertissement émis, rien bloqué', async () => {
    const order: string[] = [];
    const warnings: string[] = [];
    const warning = await warnIfQuotaLow(
      'VCSL', 11e9 / 2.05, 2.05, (m) => warnings.push(m), fakeStorage(10e9, order),
    );
    expect(order).toEqual(['persist', 'estimate']);
    expect(warnings).toEqual([warning]);
  });

  it('téléchargement GitHub à quota bas : continue et installe, avertissement émis', async () => {
    const order: string[] = [];
    const warnings: string[] = [];
    const counts = new Map<string, number>();
    // Échelle réduite du cas Lorenzo : ~10 000 o annoncés, ~11 000 o utiles.
    const result = await downloadGithubPack(PACK, {
      onProgress: () => undefined,
      onWarning: (m) => warnings.push(m),
      store: new MemoryPackStore(),
      fetchFn: fakeFetch(counts),
      storage: fakeStorage(10_000, order),
      concurrency: 1,
    });
    expect(order).toEqual(['persist', 'estimate']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('continue tout seul');
    expect(result.presets).toBeGreaterThan(0);
    expect(counts.get('hit.wav')).toBe(1);
  });

  it('quota élargi après persist : plus d’avertissement', async () => {
    const warnings: string[] = [];
    await downloadGithubPack(PACK, {
      onProgress: () => undefined,
      onWarning: (m) => warnings.push(m),
      store: new MemoryPackStore(),
      fetchFn: fakeFetch(new Map()),
      storage: fakeStorage(1e12, []),
      concurrency: 1,
    });
    expect(warnings).toEqual([]);
  });

  it('vraie QuotaExceededError en écriture : échec FR propre, reprise sans re-télécharger', async () => {
    const inner = new MemoryPackStore();
    let full = true;
    const store = Object.assign(Object.create(Object.getPrototypeOf(inner)), inner, {
      write: async (path: string, chunks: AsyncIterable<Uint8Array>) => {
        if (full && path.endsWith('hit.wav')) {
          throw new DOMException('quota', 'QuotaExceededError');
        }
        return inner.write(path, chunks);
      },
      read: (path: string) => inner.read(path),
      readHead: (path: string, max: number) => inner.readHead(path, max),
      size: (path: string) => inner.size(path),
      list: (prefix: string) => inner.list(prefix),
      remove: (path: string) => inner.remove(path),
    }) as MemoryPackStore;
    const counts = new Map<string, number>();
    const opts = {
      onProgress: () => undefined,
      store,
      fetchFn: fakeFetch(counts),
      storage: fakeStorage(1e12, []),
      concurrency: 1,
    };
    await expect(downloadGithubPack(PACK, opts)).rejects.toThrow(
      /Stockage accordé à l’app plein.*reprise repartira proprement/s,
    );
    // Le .sfz déjà reçu est gardé dans le cache de reprise.
    expect(await inner.size('dl-pack-test-quota/hit.sfz')).toBe(SFZ.byteLength);
    full = false;
    const result = await downloadGithubPack(PACK, opts);
    expect(result.presets).toBeGreaterThan(0);
    expect(counts.get('hit.sfz')).toBe(1); // pas re-téléchargé à la reprise
  });

  it('asQuotaError ne traduit que QuotaExceededError', () => {
    expect(asQuotaError(new DOMException('x', 'QuotaExceededError'), 'VCSL')?.message)
      .toContain('pas forcément le disque');
    expect(asQuotaError(new Error('réseau'), 'VCSL')).toBeNull();
    expect(asQuotaError(null, 'VCSL')).toBeNull();
  });
});
