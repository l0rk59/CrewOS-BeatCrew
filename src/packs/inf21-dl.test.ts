// Lot inf21 téléchargements/foreground : audit adversaire suite
// inf20 (sur-envoi 206 qui empoisonnait le partiel jusqu'au faux
// commit 416, gros fichier unique d'installation sans progrès tué
// par la garde anti-gel, préparation de reprise réaffichant 0 %
// après reload, goutte-à-goutte qui trompait les watchdogs,
// doublons de chemins, écriture zip orpheline après échec,
// manifeste corrompu cru sur parole, START orphelin après
// balayage de l'app).
import { readFileSync } from 'node:fs';
import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { isMeaningfulAutoProgress } from './auto';
import { packProgressPercent } from './auto-state';
import type { ContentPack } from './catalog';
import { fetchDirectBank } from './download';
import {
  DownloadForegroundController,
  type DownloadForegroundNativePlugin,
  type DownloadForegroundNativeState,
  type DownloadForegroundPayload,
} from './foreground';
import { downloadGithubPack } from './github';
import {
  installFilesPack, installZipPack, listPackManifests,
} from './install';
import { MemoryPackStore } from './store';

const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

const PACK: ContentPack = {
  id: 'pack-test-inf21', name: 'Pack test inf21', tier: 'essentiel', url: null,
  fileName: 'pack.zip', format: 'sfz', sizeBytes: 6013, sizeApprox: true,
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

describe('inf21 sur-envoi 206 / flux plus long que prouvé', () => {
  it('banque directe : excédent ignoré, jamais un partiel surdimensionné commise par 416', async () => {
    const pack: ContentPack = {
      id: 'pack-test-inf21-direct', name: 'Banque test', tier: 'essentiel',
      url: 'https://example.invalid/banque.sf3', fileName: 'banque.sf3',
      format: 'sf3', sizeBytes: 9999, sizeApprox: true,
      licence: 'MIT', attribution: 'test', source: 'test', description: 'test',
      playableNow: true,
    };
    const store = new MemoryPackStore();
    await store.writePart(`dl-${pack.id}/banque.sf3`, (async function* () {
      yield new Uint8Array(40).fill(7);
    })(), 0);
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      const range = (init?.headers as Record<string, string> | undefined)?.Range;
      if (range === 'bytes=40-') {
        // Fenêtre prouvée 40-99 (60 octets) mais corps de 80 :
        // avant, les 20 excédentaires entraient dans le partiel,
        // la tentative suivante recevait 416 et commettait 120
        // octets comme fichier complet.
        const body = new Uint8Array(80).fill(7);
        body.fill(9, 60);
        return new Response(body as BodyInit, {
          status: 206,
          headers: { 'content-range': 'bytes 40-99/*', 'content-length': '80' },
        });
      }
      if (range === 'bytes=100-') return new Response(null, { status: 416 });
      return new Response(null, { status: 500 });
    }) as typeof fetch;
    const bytes = await fetchDirectBank(pack, () => undefined, undefined, {
      store, fetchFn, retryBaseMs: 1,
    });
    expect(bytes.byteLength).toBe(100);
    expect([...bytes].every((b) => b === 7)).toBe(true);
  });

  it('pack GitHub : excédent au-delà de la taille officielle tronqué, SHA fait foi', async () => {
    const files = new Map<string, Uint8Array>([['hit.sfz', SFZ], ['hit.wav', WAV]]);
    const fetchFn = (async (url: string) => {
      if (url.includes('api.github.com')) {
        return new Response(JSON.stringify({
          tree: [...files].map(([path, bytes]) => ({ path, type: 'blob', size: bytes.byteLength })),
        }));
      }
      const path = decodeURIComponent(url.split('/').pop() ?? '');
      const bytes = files.get(path)!;
      if (path === 'hit.wav') {
        const over = new Uint8Array(bytes.byteLength + 5000);
        over.set(bytes);
        return new Response(over as BodyInit);
      }
      return new Response(bytes as BodyInit);
    }) as typeof fetch;
    const result = await downloadGithubPack(PACK, {
      store: new MemoryPackStore(), fetchFn,
      onProgress: () => undefined, concurrency: 1, retryBaseMs: 1,
    });
    expect(result.playable).toBe(1);
  });
});

describe('inf21 installation : progrès réel et chemins sains', () => {
  it('gros fichier unique : progrès d’extraction intermédiaire (pas de silence de 4 min)', async () => {
    const big = wavBytes(12 * 1024 * 1024);
    const seen: Array<{ phase: string; bytes: number }> = [];
    await installFilesPack([
      { path: 'hit.sfz', open: async function* () { yield SFZ; } },
      {
        path: 'hit.wav',
        open: async function* () {
          for (let i = 0; i < big.byteLength; i += 1024 * 1024) {
            yield big.subarray(i, i + 1024 * 1024);
          }
        },
      },
    ], {
      store: new MemoryPackStore(), packId: 'pack-inf21-big', name: 'Big',
      licence: 'CC0', attribution: 'test', source: 'test',
      onProgress: (p) => seen.push({ phase: p.phase, bytes: p.bytes }),
    });
    const extraction = seen.filter((s) => s.phase === 'extraction');
    // Au moins un progrès strictement intermédiaire pendant la
    // copie du gros fichier, pas seulement le saut final.
    expect(extraction.some((s) => s.bytes > SFZ.byteLength
      && s.bytes < SFZ.byteLength + big.byteLength)).toBe(true);
  });

  it('doublon de chemin (casse comprise) : refusé, rien de commise', async () => {
    const store = new MemoryPackStore();
    await expect(installFilesPack([
      { path: 'hit.sfz', open: async function* () { yield SFZ; } },
      { path: 'hit.wav', open: async function* () { yield WAV; } },
      { path: 'Hit.WAV', open: async function* () { yield WAV; } },
    ], {
      store, packId: 'pack-inf21-dup', name: 'Dup',
      licence: 'CC0', attribution: 'test', source: 'test',
    })).rejects.toThrow(/doublon/i);
    expect(await listPackManifests(store)).toEqual([]);
  });

  it('source zip en échec : aucune écriture orpheline ne ressuscite après le ménage', async () => {
    class SlowStore extends MemoryPackStore {
      override async write(path: string, chunks: AsyncIterable<Uint8Array>) {
        await new Promise((r) => setTimeout(r, 25));
        return super.write(path, chunks);
      }
    }
    const store = new SlowStore();
    const zip = zipSync({ 'hit.sfz': SFZ, 'hit.wav': WAV }, { level: 0 });
    const source = (async function* () {
      yield zip;
      throw new Error('coupure pendant le zip');
    })();
    await expect(installZipPack(source, {
      store, packId: 'pack-inf21-zipfail', name: 'ZipFail',
      licence: 'CC0', attribution: 'test', source: 'test',
    })).rejects.toThrow(/coupure/);
    await new Promise((r) => setTimeout(r, 80));
    expect(await store.list('')).toEqual([]);
  });

  it('manifeste corrompu (packId/dataDir étrangers) : ignoré, pas cru', async () => {
    const store = new MemoryPackStore();
    const manifest = {
      version: 1, packId: 'autre-pack', name: 'X', licence: 'CC0',
      attribution: 't', source: 't', installedAt: 1, totalBytes: 10,
      dataDir: 'dl-vcsl', files: [], presets: [],
      report: { sfzFiles: 1, playable: 1, missingSamples: 0, ignoredOpcodes: {} },
    };
    await store.write('pack-a/manifest.json', (async function* () {
      yield new TextEncoder().encode(JSON.stringify(manifest));
    })());
    expect(await listPackManifests(store)).toEqual([]);
  });
});

describe('inf21 reprise après reload : jamais de retour à 0 %', () => {
  it('préparation GitHub : octets déjà en cache annoncés dès la préparation', async () => {
    const store = new MemoryPackStore();
    await store.write(`dl-${PACK.id}/hit.wav`, (async function* () {
      yield new Uint8Array(2000);
    })());
    const files = new Map<string, Uint8Array>([['hit.sfz', SFZ], ['hit.wav', WAV]]);
    const fetchFn = (async (url: string) => {
      if (url.includes('api.github.com')) {
        return new Response(JSON.stringify({
          tree: [...files].map(([path, bytes]) => ({ path, type: 'blob', size: bytes.byteLength })),
        }));
      }
      const path = decodeURIComponent(url.split('/').pop() ?? '');
      return new Response(files.get(path) as BodyInit);
    }) as typeof fetch;
    const seen: Array<{ phase: string; received: number }> = [];
    await downloadGithubPack(PACK, {
      store, fetchFn, concurrency: 1,
      onProgress: (p) => seen.push({ phase: p.phase, received: p.received }),
    });
    expect(seen[0].phase).toBe('preparation');
    expect(seen[0].received).toBeGreaterThanOrEqual(2000);
  });

  it('modèle natif GGUF : progression initiale depuis les octets sur l’appareil', () => {
    const runtime = src('src/localai/runtime.ts');
    expect(runtime).toContain('state.bytesOnDevice');
    expect(runtime).toContain('onProgress(Math.min(state.bytesOnDevice');
  });
});

describe('inf21 watchdogs : le goutte-à-goutte ne trompe plus', () => {
  it('progrès significatif : 100 octets même étape = non, 64 Kio ou étape = oui', () => {
    const base = { received: 1_000_000, stepKey: 'Téléchargement|' };
    expect(isMeaningfulAutoProgress(base, { received: 1_000_100, stepKey: base.stepKey }))
      .toBe(false);
    expect(isMeaningfulAutoProgress(base, { received: 1_000_000 + 65_536, stepKey: base.stepKey }))
      .toBe(true);
    expect(isMeaningfulAutoProgress(base, {
      received: 1_000_000, stepKey: 'Décompression — copie des fichiers|fichier 3/700',
    })).toBe(true);
    // Reprise qui repart plus bas (Range ignoré) : activité réelle.
    expect(isMeaningfulAutoProgress(base, { received: 0, stepKey: base.stepKey })).toBe(true);
  });

  it('notification : progression lente sous 1 % quand même envoyée au natif', async () => {
    class FakeNative implements DownloadForegroundNativePlugin {
      updates: DownloadForegroundPayload[] = [];
      state: DownloadForegroundNativeState = {
        available: true, running: false, sdkInt: 35,
        notificationsGranted: true, notificationsEnabled: true,
        ignoringBatteryOptimizations: true,
      };
      async start(p: DownloadForegroundPayload) {
        void p;
        this.state = { ...this.state, running: true };
        return { ...this.state, accepted: true };
      }
      async update(p: DownloadForegroundPayload) {
        this.updates.push(p);
        return { ...this.state, accepted: true };
      }
      async stop() { return { ...this.state }; }
      async getState() { return { ...this.state }; }
      async checkPermissions() { return { notifications: 'granted' }; }
      async requestPermissions() { return { notifications: 'granted' }; }
      async addListener() { return { remove: async () => undefined }; }
    }
    const native = new FakeNative();
    let now = 1_000_000;
    const controller = new DownloadForegroundController({
      native, isAndroid: () => true, now: () => now,
      schedule: () => 0, cancelSchedule: () => undefined,
    });
    const payload = (received: number): DownloadForegroundPayload => ({
      title: 'VCSL', detail: '0 %', received, total: 60_000_000, actions: true,
    });
    await controller.syncLease('auto', payload(1_000));
    now += 3_000;
    // +100 Kio mais toujours « 0 % » : avant, dédupliqué, le
    // watchdog natif finissait par déclarer un faux gel.
    await controller.syncLease('auto', payload(101_000));
    expect(native.updates.at(-1)?.received).toBe(101_000);
  });

  it('pourcentage panneau : seulement téléchargement/préparation/extraction', () => {
    expect(packProgressPercent({ phase: 'telechargement', received: 50, total: 100 })).toBe(50);
    expect(packProgressPercent({ phase: 'extraction', received: 50, total: 100 })).toBe(50);
    expect(packProgressPercent({ phase: 'calibration', received: 100, total: 100 })).toBeNull();
    expect(packProgressPercent({ phase: 'indexation', received: 100, total: 100 })).toBeNull();
    expect(packProgressPercent({ phase: 'verification', received: 100, total: 100 })).toBeNull();
  });
});

describe('inf21 store : partiel tronqué jamais prolongé sur des zéros', () => {
  it('writePart au-delà du partiel réel : refusé dit', async () => {
    const store = new MemoryPackStore();
    await store.writePart('dl-x/f.bin', (async function* () {
      yield new Uint8Array(40);
    })(), 0);
    await expect(store.writePart('dl-x/f.bin', (async function* () {
      yield new Uint8Array(10);
    })(), 100)).rejects.toThrow(/partiel/);
    expect(await store.partSize('dl-x/f.bin')).toBe(40);
  });

  it('contrat OPFS + vérification SHA pause/annulation', () => {
    const store = src('src/packs/store.ts');
    expect(store).toContain('partiel tronqué');
    const github = src('src/packs/github.ts');
    expect(github).toContain('waitIfPaused');
    const verify = github.slice(github.indexOf('async function verifyCachedSha'));
    expect(verify.slice(0, 1600)).toContain('waitIfPaused');
  });
});

describe('inf21 Java : orphelins, fenêtre 206, fsync', () => {
  it('balayage/timeout annulent les START en file, stopSelf borné au startId', () => {
    const service = src('android/app/src/main/java/app/beatcrew/studio/DownloadForegroundService.java');
    const taskRemoved = service.slice(service.indexOf('public void onTaskRemoved'));
    expect(taskRemoved.slice(0, 700)).toContain('cancelledStartEpoch = startEpoch');
    expect(service).toContain('stopSelf(startId)');
    const logic = src('android/app/src/main/java/app/beatcrew/studio/DownloadProgressLogic.java');
    expect(logic).toContain('isMeaningfulProgress');
    expect(logic).toContain('end >= total');
  });

  it('modèle natif : fenêtre 206 poursuivie, excédent tronqué, fsync avant renommage', () => {
    const plugin = src('android/app/src/main/java/app/beatcrew/studio/NativeLlmPlugin.java');
    expect(plugin).toContain('getFD().sync()');
    expect(plugin).toContain('have = received');
    // Plafond renforcé inf23 : fin de fenêtre 206 prouvée
    // (windowLimit), plus seulement la taille épinglée.
    expect(plugin).toContain('windowLimit - received');
  });
});
