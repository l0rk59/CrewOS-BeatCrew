// Reprise intra-fichier (lot inst3) : avant, un gros sample coupé à
// 90 % repartait de zéro (le .part était supprimé en cas d'erreur).
// Maintenant le partiel est gardé et la tentative suivante demande la
// suite en Range HTTP ; si le serveur ignore le Range (200), on repart
// de zéro proprement. Jamais de partiel cru sur parole : seule la
// taille exacte de l'arbre GitHub fait foi avant bascule.
import { describe, expect, it } from 'vitest';
import type { ContentPack } from './catalog';
import { downloadGithubPack } from './github';
import { MemoryPackStore } from './store';
import { guessGmProgramDetailed } from '../audio/sfz';
import { planAutoDownloads } from './auto';

const PACK: ContentPack = {
  id: 'pack-test-resume', name: 'Pack test reprise', tier: 'essentiel', url: null,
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

/** Faux GitHub : arbre + fichiers, Range honoré (206) ou ignoré (200). */
function fakeFetch(opts: { honorRange: boolean; ranges: string[]; cutWavAt?: number }): typeof fetch {
  let cutDone = false;
  return (async (url: string, init?: RequestInit) => {
    if (url.includes('api.github.com')) {
      return new Response(JSON.stringify({
        tree: [...FILES].map(([path, bytes]) => ({ path, type: 'blob', size: bytes.byteLength })),
      }));
    }
    const path = decodeURIComponent(url.split('/').pop() ?? '');
    const bytes = FILES.get(path);
    if (!bytes) return new Response(null, { status: 404 });
    const range = (init?.headers as Record<string, string> | undefined)?.Range;
    if (range) {
      opts.ranges.push(range);
      if (opts.honorRange) {
        const from = Number(range.replace('bytes=', '').replace('-', ''));
        return new Response(bytes.subarray(from) as BodyInit, { status: 206 });
      }
      return new Response(bytes as BodyInit, { status: 200 });
    }
    if (path === 'hit.wav' && opts.cutWavAt && !cutDone) {
      cutDone = true;
      // coupure réseau simulée : flux tronqué puis erreur
      const head = bytes.subarray(0, opts.cutWavAt);
      let sent = false;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (!sent) {
            sent = true;
            controller.enqueue(head);
          } else {
            controller.error(new Error('coupure réseau simulée'));
          }
        },
      });
      return new Response(stream);
    }
    return new Response(bytes as BodyInit);
  }) as typeof fetch;
}

describe('reprise intra-fichier des packs GitHub', () => {
  it('coupure à 3000/4000 o : la reprise demande bytes=3000- et installe', async () => {
    const store = new MemoryPackStore();
    const ranges: string[] = [];
    const result = await downloadGithubPack(PACK, {
      store,
      fetchFn: fakeFetch({ honorRange: true, ranges, cutWavAt: 3000 }),
      onProgress: () => undefined,
      concurrency: 1,
    });
    expect(ranges).toEqual(['bytes=3000-']);
    expect(result.playable).toBe(1);
    // cache de reprise nettoyé après installation prouvée
    expect(await store.list(`dl-${PACK.id}`)).toEqual([]);
  });

  it('Range ignoré par le serveur (200) : repart de zéro, fichier exact', async () => {
    const store = new MemoryPackStore();
    // partiel préexistant de 3000 o (session précédente coupée)
    await store.writePart(`dl-${PACK.id}/hit.wav`, (async function* () {
      yield WAV.subarray(0, 3000);
    })(), 0);
    const ranges: string[] = [];
    const result = await downloadGithubPack(PACK, {
      store,
      fetchFn: fakeFetch({ honorRange: false, ranges }),
      onProgress: () => undefined,
      concurrency: 1,
    });
    expect(ranges).toEqual(['bytes=3000-']);
    expect(result.playable).toBe(1);
  });

  it('partiel déjà complet : bascule sans retélécharger le fichier', async () => {
    const store = new MemoryPackStore();
    await store.writePart(`dl-${PACK.id}/hit.wav`, (async function* () {
      yield WAV;
    })(), 0);
    const ranges: string[] = [];
    const result = await downloadGithubPack(PACK, {
      store,
      fetchFn: fakeFetch({ honorRange: true, ranges }),
      onProgress: () => undefined,
      concurrency: 1,
    });
    expect(ranges).toEqual([]);
    expect(result.playable).toBe(1);
  });
});

describe('mapping GM des nouveaux packs (lot inst3)', () => {
  it('CP80 = electric grand 2, Pianet/Wurlitzer = 5, steel drum = 114 pas un kit', () => {
    expect(guessGmProgramDetailed('CP80/CP80.sfz').program).toBe(2);
    expect(guessGmProgramDetailed('Pianet T/Pianet.sfz').program).toBe(5);
    expect(guessGmProgramDetailed('Wurlitzer EP200.sfz').program).toBe(5);
    const steel = guessGmProgramDetailed('jSteelDrum.sfz');
    expect(steel.program).toBe(114);
    expect(steel.kit).toBe(false);
  });

  it('plan auto : petits packs enregistrés avant le piano Salamander', () => {
    const plan = planAutoDownloads({
      tier: 'essentiel', installedPackIds: new Set(), readyModelIds: new Set(),
      qwenRunnable: false, e5Runnable: false,
    });
    expect(plan.map((i) => i.id)).toEqual([
      'musescore-general-sf3', 'freepats-spanish-nylon', 'freepats-button-accordion-hn',
      'greg-sullivan-epianos', 'jlearman-steeldrum', 'vcsl-lames', 'vcsl-lames2',
      'freepats-upright-piano-kw', 'vcsl-harpe-clavecin',
    ]);
  });
});

describe('lot inst4 : mapping mbira/gamelan/monde', () => {
  it('nyunga/mbira = 108, saron/gender = 112, gong = 14, kora = 108', () => {
    expect(guessGmProgramDetailed('Nyunga Nyunga, Mozambique, Low F.sfz').program).toBe(108);
    expect(guessGmProgramDetailed('Mbira dzaVadzimu Nyamaropa.sfz').program).toBe(108);
    expect(guessGmProgramDetailed('Saron.sfz').program).toBe(112);
    expect(guessGmProgramDetailed('Gender.sfz').program).toBe(112);
    expect(guessGmProgramDetailed('Gong 1.sfz').program).toBe(14);
    expect(guessGmProgramDetailed('Kora.sfz').program).toBe(108);
    expect(guessGmProgramDetailed('SpanishClassicalGuitar-20190618.sfz').program).toBe(24);
  });
});
