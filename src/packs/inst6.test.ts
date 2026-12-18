// Lot inst6 : reprise du téléchargement direct (SF3), SHA du cache
// GitHub déjà complet, tailles mesurées Swirly/Frankensnare/nylon,
// geste ombak (gender/saron) et pool ngoni.
import { describe, expect, it } from 'vitest';
import type { ContentPack } from './catalog';
import { CONTENT_PACKS, tierBytes } from './catalog';
import { KARORYFER_AUTO_KITS } from './auto';
import { fetchDirectBank } from './download';
import { downloadGithubPack } from './github';
import { gitBlobSha1 } from './sha1';
import { MemoryPackStore } from './store';
import { renderModelNote } from '../audio/dsp/instruments';
import { modelVariants } from '../audio/engine/buffers';

const BANK = new Uint8Array(4000).map((_, i) => i % 251);
const DIRECT: ContentPack = {
  id: 'pack-test-inst6-direct', name: 'Banque test', tier: 'essentiel',
  url: 'https://example.invalid/banque.sf3', fileName: 'banque.sf3',
  format: 'sf3', sizeBytes: BANK.byteLength, sizeApprox: false,
  licence: 'MIT', attribution: 'test', source: 'test', description: 'test',
  playableNow: true,
};

function streamOf(bytes: Uint8Array, failAfter?: number): ReadableStream<Uint8Array> {
  let step = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      step++;
      if (failAfter !== undefined) {
        // morceau livré, PUIS coupure (comme un vrai réseau)
        if (step === 1) controller.enqueue(bytes.subarray(0, failAfter));
        else controller.error(new Error('coupure réseau'));
      } else if (step === 1) {
        controller.enqueue(bytes);
      } else {
        controller.close();
      }
    },
  });
}

describe('inst6 téléchargement direct reprenable', () => {
  it('coupure à 75 % puis reprise Range prouvée, octets exacts', async () => {
    const store = new MemoryPackStore();
    const ranges: Array<string | null> = [];
    let call = 0;
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      call++;
      const range = (init?.headers as Record<string, string> | undefined)?.Range ?? null;
      ranges.push(range);
      if (call === 1) {
        return new Response(streamOf(BANK, 3000), {
          headers: { 'content-length': String(BANK.byteLength) },
        });
      }
      expect(range).toBe('bytes=3000-');
      return new Response(streamOf(BANK.subarray(3000)), {
        status: 206,
        headers: { 'content-range': `bytes 3000-3999/${BANK.byteLength}` },
      });
    }) as typeof fetch;
    const bytes = await fetchDirectBank(DIRECT, () => undefined, undefined, { store, fetchFn });
    expect(bytes).toEqual(BANK);
    expect(ranges).toEqual([null, 'bytes=3000-']);
    // cache de reprise nettoyé après succès
    expect(await store.list('')).toEqual([]);
  });

  it('206 mensonger : repart de zéro dans la même tentative', async () => {
    const store = new MemoryPackStore();
    await store.writePart(`dl-${DIRECT.id}/banque.sf3`, (async function* () {
      yield BANK.subarray(0, 3000);
    })(), 0);
    const seen: Array<string | null> = [];
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      const range = (init?.headers as Record<string, string> | undefined)?.Range ?? null;
      seen.push(range);
      if (range) {
        return new Response(streamOf(BANK.subarray(1000)), {
          status: 206,
          headers: { 'content-range': `bytes 1000-3999/${BANK.byteLength}` },
        });
      }
      return new Response(streamOf(BANK), {
        headers: { 'content-length': String(BANK.byteLength) },
      });
    }) as typeof fetch;
    const bytes = await fetchDirectBank(DIRECT, () => undefined, undefined, { store, fetchFn });
    expect(bytes).toEqual(BANK);
    expect(seen).toEqual(['bytes=3000-', null]);
  });

  it('flux tronqué proprement : taille vérifiée, jamais rendu comme complet', async () => {
    const store = new MemoryPackStore();
    // le serveur ferme à 2000 octets sans erreur, à chaque tentative ;
    // la reprise Range est ignorée (200) donc ça ne converge jamais
    const fetchFn = (async () => new Response(streamOf(BANK.subarray(0, 2000)), {
      headers: { 'content-length': '2000' },
    })) as typeof fetch;
    await expect(fetchDirectBank(DIRECT, () => undefined, undefined, { store, fetchFn }))
      .rejects.toThrow(/impossible à télécharger|incomplet/);
  }, 15_000);
});

const GH_PACK: ContentPack = {
  id: 'pack-test-inst6-gh', name: 'Pack test', tier: 'essentiel', url: null,
  fileName: 'pack.zip', format: 'sfz', sizeBytes: 0, sizeApprox: true,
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

function ghFetch(counts: Map<string, number>): typeof fetch {
  return (async (url: string) => {
    if (url.includes('api.github.com')) {
      const sha = gitBlobSha1(WAV.byteLength);
      sha.update(WAV);
      return new Response(JSON.stringify({
        tree: [...FILES].map(([path, bytes]) => ({
          path, type: 'blob', size: bytes.byteLength,
          ...(path === 'hit.wav' ? { sha: sha.hex() } : {}),
        })),
      }));
    }
    const path = decodeURIComponent(url.split('/').pop() ?? '');
    counts.set(path, (counts.get(path) ?? 0) + 1);
    return new Response(FILES.get(path) as BodyInit);
  }) as typeof fetch;
}

describe('inst6 SHA du cache GitHub déjà complet', () => {
  it('fichier en cache corrompu à taille égale : jeté et retéléchargé', async () => {
    const store = new MemoryPackStore();
    const corrupt = new Uint8Array(WAV);
    corrupt[100] ^= 0xff;
    await store.write(`dl-${GH_PACK.id}/hit.wav`, (async function* () { yield corrupt; })());
    const counts = new Map<string, number>();
    const result = await downloadGithubPack(GH_PACK, {
      store, fetchFn: ghFetch(counts), onProgress: () => undefined, concurrency: 1,
    });
    expect(result.playable).toBe(1);
    expect(counts.get('hit.wav')).toBe(1); // retéléchargé, pas cru sur parole
  });

  it('.part complet mais corrompu : jamais basculé, repart de zéro', async () => {
    const store = new MemoryPackStore();
    const corrupt = new Uint8Array(WAV);
    corrupt[200] ^= 0xff;
    await store.writePart(`dl-${GH_PACK.id}/hit.wav`, (async function* () { yield corrupt; })(), 0);
    const counts = new Map<string, number>();
    const result = await downloadGithubPack(GH_PACK, {
      store, fetchFn: ghFetch(counts), onProgress: () => undefined, concurrency: 1,
    });
    expect(result.playable).toBe(1);
    expect(counts.get('hit.wav')).toBe(1);
  });

  it('cache sain prouvé par SHA : aucun retéléchargement', async () => {
    const store = new MemoryPackStore();
    await store.write(`dl-${GH_PACK.id}/hit.wav`, (async function* () { yield WAV; })());
    const counts = new Map<string, number>();
    const result = await downloadGithubPack(GH_PACK, {
      store, fetchFn: ghFetch(counts), onProgress: () => undefined, concurrency: 1,
    });
    expect(result.playable).toBe(1);
    expect(counts.get('hit.wav') ?? 0).toBe(0);
  });
});

describe('inst6 tailles mesurées à la source (2026-12-18)', () => {
  it('Swirly/Frankensnare exacts, nylon exact, palier complet borné', () => {
    const kit = (id: string) => KARORYFER_AUTO_KITS.find((k) => k.id === id)!;
    expect(kit('karoryfer-swirly-drums').sizeBytes).toBe(1_821_419_720);
    expect(kit('karoryfer-swirly-drums').sizeApprox).toBe(false);
    expect(kit('karoryfer-frankensnare').sizeBytes).toBe(359_077_429);
    expect(kit('karoryfer-frankensnare').sizeApprox).toBe(false);
    const nylon = CONTENT_PACKS.find((p) => p.id === 'freepats-spanish-nylon')!;
    expect(nylon.sizeBytes).toBe(5_373_338);
    expect(nylon.sizeApprox).toBe(false);
    // borne relevée lot inst7 : Black and Blue mesuré (+124 Mo vs forfait)
    // et 2 packs Essentiel ajoutés — complet mesuré ~14,74 Go
    expect(tierBytes('complet')).toBeLessThan(14.85e9);
    expect(tierBytes('complet')).toBeGreaterThan(13.5e9);
  });
});

function corr(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let sa = 0; let sb = 0; let sab = 0;
  for (let i = 0; i < n; i++) { sa += a[i] * a[i]; sb += b[i] * b[i]; sab += a[i] * b[i]; }
  return sab / Math.sqrt(sa * sb || 1);
}

describe('inst6 geste ombak et pool', () => {
  it('gender/saron : corrélations entre prises sous les seuils mesurés', () => {
    for (const [fam, max] of [['gender', 0.45], ['saron', 0.35]] as const) {
      const takes = [0, 1, 2, 3, 4, 5, 6, 7]
        .map((v) => renderModelNote(fam, 60, 0.66, 44100, { variant: v }));
      const cs: number[] = [];
      for (let i = 0; i < 8; i++) {
        for (let j = i + 1; j < 8; j++) cs.push(corr(takes[i], takes[j]));
      }
      expect(cs.reduce((a, b) => a + b, 0) / cs.length).toBeLessThan(max);
    }
  }, 30_000);

  it('ngoni : pool round-robin 8 prises', () => {
    expect(modelVariants('ngoni')).toBe(8);
  });
});
