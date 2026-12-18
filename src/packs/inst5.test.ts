// Lot inst5 : bugs d'audit des packs/instruments, un test par bug.
// (1) workers GitHub arrêtés après échec ; (2) Range 206 validé
// Content-Range + 416 ; (3) OPFS writePart committe le partiel
// (testé via le store mémoire, même sémantique promise ; OPFS réel
// = validation Xiaomi) ; (4) bascule sans suppression préalable
// (movePart, non testable hors OPFS — relu) ; (5) README/licence
// .md conservés ; (6) cache audio décodé purgé à la réinstallation ;
// (7) presets keyswitch/switched pénalisés. Secondaires : arbre
// tronqué par sous-arbres, cache d'arbre épinglé, SHA blob Git,
// tailles de paliers sans double comptage.
import { describe, expect, it } from 'vitest';
import type { ContentPack } from './catalog';
import { tierBytes } from './catalog';
import { downloadGithubPack, filterGithubTree, parseContentRange } from './github';
import { installFilesPack } from './install';
import { gitBlobSha1, Sha1 } from './sha1';
import { MemoryPackStore, type PackManifest } from './store';
import { articulationScore } from '../audio/sfz';
import { banks } from '../audio/banks';

const PACK: ContentPack = {
  id: 'pack-test-inst5', name: 'Pack test inst5', tier: 'essentiel', url: null,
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
const FILES = new Map<string, Uint8Array>([['hit.sfz', SFZ], ['hit.wav', WAV]]);

function treeResponse(files: Map<string, Uint8Array>, shas?: Map<string, string>): Response {
  return new Response(JSON.stringify({
    tree: [...files].map(([path, bytes]) => ({
      path, type: 'blob', size: bytes.byteLength,
      ...(shas?.get(path) ? { sha: shas.get(path) } : {}),
    })),
  }));
}

describe('inst5 (5) README/licence conservés par filterGithubTree', () => {
  it('README.md, LICENSE-MIT.md gardés même avec pathPrefixes ; .png jeté', () => {
    const files = filterGithubTree([
      { path: 'README.md', type: 'blob', size: 100 },
      { path: 'docs/LICENSE-MIT.md', type: 'blob', size: 50 },
      { path: 'Chords/Marimba.sfz', type: 'blob', size: 10 },
      { path: 'Chords/Marimba/a.wav', type: 'blob', size: 10 },
      { path: 'Chords/Balafon/b.wav', type: 'blob', size: 10 },
      { path: 'gui.png', type: 'blob', size: 10 },
    ], ['Chords/Marimba']);
    expect(files.map((f) => f.path)).toEqual([
      'Chords/Marimba.sfz', 'Chords/Marimba/a.wav', 'docs/LICENSE-MIT.md', 'README.md',
    ]);
  });
});

describe('inst5 (2) Content-Range', () => {
  it('parse strict', () => {
    expect(parseContentRange('bytes 3000-3999/4000')).toEqual({ start: 3000, end: 3999, total: 4000 });
    expect(parseContentRange('bytes 3000-3999/*')).toEqual({ start: 3000, end: 3999, total: null });
    expect(parseContentRange(null)).toBeNull();
    expect(parseContentRange('bytes */4000')).toBeNull();
    expect(parseContentRange('garbage')).toBeNull();
  });

  it('206 avec Content-Range faux : repart de zéro, fichier exact', async () => {
    const store = new MemoryPackStore();
    await store.writePart(`dl-${PACK.id}/hit.wav`, (async function* () {
      yield WAV.subarray(0, 3000);
    })(), 0);
    const seen: string[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      if (url.includes('api.github.com')) return treeResponse(FILES);
      const path = decodeURIComponent(url.split('/').pop() ?? '');
      const bytes = FILES.get(path)!;
      const range = (init?.headers as Record<string, string> | undefined)?.Range;
      seen.push(`${path}:${range ?? 'full'}`);
      if (range) {
        // serveur menteur : annonce un autre début que demandé
        return new Response(bytes.subarray(1000) as BodyInit, {
          status: 206, headers: { 'Content-Range': 'bytes 1000-3999/4000' },
        });
      }
      return new Response(bytes as BodyInit);
    }) as typeof fetch;
    const result = await downloadGithubPack(PACK, {
      store, fetchFn, onProgress: () => undefined, concurrency: 1,
    });
    expect(result.playable).toBe(1);
    expect(seen).toContain('hit.wav:bytes=3000-');
    expect(seen).toContain('hit.wav:full');
  });

  it('416 sur partiel périmé : partiel jeté, repart de zéro', async () => {
    const store = new MemoryPackStore();
    await store.writePart(`dl-${PACK.id}/hit.wav`, (async function* () {
      yield WAV.subarray(0, 3000);
    })(), 0);
    const fetchFn = (async (url: string, init?: RequestInit) => {
      if (url.includes('api.github.com')) return treeResponse(FILES);
      const path = decodeURIComponent(url.split('/').pop() ?? '');
      const bytes = FILES.get(path)!;
      const range = (init?.headers as Record<string, string> | undefined)?.Range;
      if (range) return new Response(null, { status: 416 });
      return new Response(bytes as BodyInit);
    }) as typeof fetch;
    const result = await downloadGithubPack(PACK, {
      store, fetchFn, onProgress: () => undefined, concurrency: 1,
    });
    expect(result.playable).toBe(1);
  });

  it('206 prouvé : reprise acceptée sans retélécharger la tête', async () => {
    const store = new MemoryPackStore();
    await store.writePart(`dl-${PACK.id}/hit.wav`, (async function* () {
      yield WAV.subarray(0, 3000);
    })(), 0);
    let fullWav = 0;
    const fetchFn = (async (url: string, init?: RequestInit) => {
      if (url.includes('api.github.com')) return treeResponse(FILES);
      const path = decodeURIComponent(url.split('/').pop() ?? '');
      const bytes = FILES.get(path)!;
      const range = (init?.headers as Record<string, string> | undefined)?.Range;
      if (range) {
        return new Response(bytes.subarray(3000) as BodyInit, {
          status: 206, headers: { 'Content-Range': 'bytes 3000-3999/4000' },
        });
      }
      if (path === 'hit.wav') fullWav++;
      return new Response(bytes as BodyInit);
    }) as typeof fetch;
    const result = await downloadGithubPack(PACK, {
      store, fetchFn, onProgress: () => undefined, concurrency: 1,
    });
    expect(result.playable).toBe(1);
    expect(fullWav).toBe(0);
  });
});

describe('inst5 (1) workers arrêtés après échec', () => {
  it('un échec quota avorte les autres workers, aucun fichier en plus démarré', async () => {
    const many = new Map<string, Uint8Array>([['hit.sfz', SFZ]]);
    for (let i = 0; i < 8; i++) many.set(`s${i}.wav`, WAV);
    const started: string[] = [];
    let aborted = 0;
    const fetchFn = (async (url: string, init?: RequestInit) => {
      if (url.includes('api.github.com')) return treeResponse(many);
      const path = decodeURIComponent(url.split('/').pop() ?? '');
      started.push(path);
      if (path === 's0.wav') {
        throw new DOMException('plein', 'QuotaExceededError');
      }
      // les autres pendent jusqu'à l'avortement coordonné
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted++;
          reject(new DOMException('annulé', 'AbortError'));
        });
      });
    }) as typeof fetch;
    await expect(downloadGithubPack(PACK, {
      store: new MemoryPackStore(), fetchFn, onProgress: () => undefined, concurrency: 3,
    })).rejects.toThrow(/plein|quota/i);
    expect(aborted).toBeGreaterThan(0);
    // hit.sfz + s0 + 2 pendus au plus : la file n'a pas continué
    expect(started.length).toBeLessThanOrEqual(4);
  });
});

describe('inst5 secondaire : arbre tronqué + cache épinglé + SHA', () => {
  it('arbre récursif tronqué : descente par sous-arbres', async () => {
    const sfz = new TextEncoder().encode('<region> sample=samples/hit.wav key=60\n');
    const fetchFn = (async (url: string) => {
      if (url.includes('api.github.com')) {
        if (url.includes('/trees/abc123?recursive=1')) {
          return new Response(JSON.stringify({ truncated: true, tree: [] }));
        }
        if (url.endsWith('/trees/abc123')) {
          return new Response(JSON.stringify({
            tree: [
              { path: 'hit.sfz', type: 'blob', size: sfz.byteLength },
              { path: 'samples', type: 'tree', sha: 'treesha1' },
            ],
          }));
        }
        if (url.includes('/trees/treesha1?recursive=1')) {
          return new Response(JSON.stringify({
            tree: [{ path: 'hit.wav', type: 'blob', size: WAV.byteLength }],
          }));
        }
        return new Response(null, { status: 404 });
      }
      const path = decodeURIComponent(url.split('/').pop() ?? '');
      return new Response((path === 'hit.sfz' ? sfz : WAV) as BodyInit);
    }) as typeof fetch;
    const result = await downloadGithubPack(PACK, {
      store: new MemoryPackStore(), fetchFn, onProgress: () => undefined, concurrency: 1,
    });
    expect(result.playable).toBe(1);
  });

  it('SHA blob Git : vecteurs et rejet d’un contenu corrompu à taille égale', async () => {
    const sha = new Sha1();
    sha.update(new TextEncoder().encode('abc'));
    expect(sha.hex()).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
    const empty = gitBlobSha1(0);
    expect(empty.hex()).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');

    const good = gitBlobSha1(WAV.byteLength);
    good.update(WAV);
    const shas = new Map([['hit.wav', good.hex()]]);
    const corrupt = new Uint8Array(WAV);
    corrupt[100] ^= 0xff;
    let wavFetches = 0;
    const fetchFn = (async (url: string) => {
      if (url.includes('api.github.com')) return treeResponse(FILES, shas);
      const path = decodeURIComponent(url.split('/').pop() ?? '');
      if (path === 'hit.wav') {
        wavFetches++;
        return new Response(corrupt as BodyInit);
      }
      return new Response(FILES.get(path) as BodyInit);
    }) as typeof fetch;
    await expect(downloadGithubPack(PACK, {
      store: new MemoryPackStore(), fetchFn, onProgress: () => undefined, concurrency: 1,
    })).rejects.toThrow(/SHA|impossible/);
    expect(wavFetches).toBe(3); // retenté, jamais installé corrompu
  }, 15_000);

  it('cache d’arbre épinglé : la reprise ne reliste pas (quota API)', async () => {
    const pinned: ContentPack = {
      ...PACK, id: 'pack-test-pinned',
      autoGithub: { repo: 'test/pack', ref: 'a'.repeat(40) },
    };
    const store = new MemoryPackStore();
    let apiCalls = 0;
    let failWav = true;
    const fetchFn = (async (url: string) => {
      if (url.includes('api.github.com')) {
        apiCalls++;
        return treeResponse(FILES);
      }
      const path = decodeURIComponent(url.split('/').pop() ?? '');
      if (path === 'hit.wav' && failWav) {
        throw new DOMException('plein', 'QuotaExceededError');
      }
      return new Response(FILES.get(path) as BodyInit);
    }) as typeof fetch;
    await expect(downloadGithubPack(pinned, {
      store, fetchFn, onProgress: () => undefined, concurrency: 1,
    })).rejects.toThrow(/plein|quota/i);
    failWav = false;
    const result = await downloadGithubPack(pinned, {
      store, fetchFn, onProgress: () => undefined, concurrency: 1,
    });
    expect(result.playable).toBe(1);
    expect(apiCalls).toBe(1);
  });
});

describe('inst5 (6) cache audio décodé purgé à la réinstallation', () => {
  it('registerSfzPack jette les samples décodés de l’ancienne version', () => {
    const manifest = (installedAt: number): PackManifest => ({
      version: 1, packId: 'pack-inst5-cache', name: 'Cache', licence: 'CC0',
      attribution: 'test', source: 'test', installedAt, totalBytes: 1,
      dataDir: 'pack-inst5-cache~x', files: [], presets: [],
      report: { sfzFiles: 0, playable: 0, missingSamples: 0, ignoredOpcodes: {} },
    });
    const info = banks.registerSfzPack(manifest(1));
    const audio = (banks as unknown as { audio: Map<string, unknown> }).audio;
    // LruCache n'est pas une Map : on passe par son API réelle si dispo
    const cache = audio as unknown as {
      set(k: string, v: unknown): void; has(k: string): boolean;
    };
    cache.set(`${info.id}|0`, { channels: [new Float32Array(4)], sampleRate: 44100 });
    expect(banks.sample(info.id, 0)).toBeDefined();
    banks.registerSfzPack(manifest(2));
    expect(banks.sample(info.id, 0)).toBeUndefined();
  });
});

describe('inst5 (7) presets keyswitch/switched pénalisés', () => {
  it('nom : derrière le dédié, jamais exclu', () => {
    expect(articulationScore('d_smolken_rubner_bass_keyswitch.sfz')).toBe(45);
    expect(articulationScore('Rubner Bass Switched.sfz')).toBe(45);
    expect(articulationScore('Rubner Bass Sustain Keyswitch.sfz')).toBe(45);
    expect(articulationScore('d_smolken_rubner_bass_pizz.sfz')).toBe(90);
    expect(articulationScore('Violin Sustain.sfz')).toBe(0);
  });

  it('contenu : keyswitches multiples pénalisés même au nom muet', async () => {
    const store = new MemoryPackStore();
    const switched = new TextEncoder().encode(
      '<group> sw_last=24\n<region> sample=hit.wav key=60\n'
      + '<group> sw_last=25\n<region> sample=hit.wav key=60\n',
    );
    const plain = new TextEncoder().encode('<region> sample=hit.wav key=60\n');
    const manifest = await installFilesPack([
      { path: 'aaa-switched.sfz', open: async function* () { yield switched; } },
      { path: 'zzz-plain.sfz', open: async function* () { yield plain; } },
      { path: 'hit.wav', open: async function* () { yield WAV; } },
    ], {
      store, packId: 'pack-inst5-ks', name: 'KS', licence: 'CC0',
      attribution: 'test', source: 'test', calibrate: false,
    });
    const byPath = new Map(manifest.presets.map((p) => [p.path, p.articulation]));
    expect(byPath.get('aaa-switched.sfz')).toBe(45);
    expect(byPath.get('zzz-plain.sfz')).toBe(10);
    // tri sustain d'abord : le dédié passe devant malgré l'alphabet
    expect(manifest.presets[0].path).toBe('zzz-plain.sfz');
  });
});

describe('inst5 secondaire : tailles de paliers honnêtes', () => {
  it('complet ne recompte pas les lames VCSL de l’essentiel', () => {
    // avant : ~14,9 Go avec double comptage ~386 Mo ; bornes larges
    // mais le double comptage ferait repasser au-dessus de 14,7 Go
    // borne relevée lot inst7 : Black and Blue mesuré (+124 Mo vs forfait)
    // et 2 packs Essentiel ajoutés — complet mesuré ~14,74 Go
    expect(tierBytes('complet')).toBeLessThan(14.85e9);
    expect(tierBytes('complet')).toBeGreaterThan(13.5e9);
    expect(tierBytes('essentiel')).toBeLessThan(560e6); // +piano droit/accordéon lot inst7
  });
});
