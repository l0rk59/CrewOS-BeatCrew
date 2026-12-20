// Lot inf22 téléchargements/foreground : audit adversaire suite
// inf21 (annulation pendant l'installation sans verrou CPU,
// action Pause perdue vue seulement par un update, pause ignorée
// pendant la liste GitHub, dossier staging réutilisé à la même
// milliseconde, chaîne zip qui écrit après échec, manifeste
// commise puis données supprimées par un onProgress qui lève,
// verrou manuel en course avec l'installation, annulation
// ignorée par le sniff d'import, phase retrying pendant pause,
// modèle natif GGUF : annulation en file ressuscitée + 416 bloqué).
import { readFileSync } from 'node:fs';
import { zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { phaseWhileWaitingRetry } from './auto';
import type { ContentPack } from './catalog';
import { sniffZip } from './download';
import {
  DownloadForegroundController,
  type DownloadForegroundNativePlugin,
  type DownloadForegroundNativeState,
  type DownloadForegroundPayload,
} from './foreground';
import { downloadGithubPack } from './github';
import {
  installFilesPack, installZipPack, listPackManifests, setPresetManualGain,
} from './install';
import { MemoryPackStore } from './store';

const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

const PACK: ContentPack = {
  id: 'pack-test-inf22', name: 'Pack test inf22', tier: 'essentiel', url: null,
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
const installOpts = (store: MemoryPackStore, packId: string) => ({
  store, packId, name: 'Test', licence: 'CC0',
  attribution: 'test', source: 'test',
});

class FakeNative implements DownloadForegroundNativePlugin {
  starts: DownloadForegroundPayload[] = [];
  updates: DownloadForegroundPayload[] = [];
  state: DownloadForegroundNativeState = {
    available: true, running: false, sdkInt: 35,
    notificationsGranted: true, notificationsEnabled: true,
    ignoringBatteryOptimizations: true,
  };
  actionCb: ((d: { action?: string; pauseRequestedAtMs?: number }) => void) | null = null;
  async start(p: DownloadForegroundPayload) {
    this.starts.push(p);
    this.state = { ...this.state, running: true, pauseRequested: false };
    return { ...this.state, accepted: true };
  }
  async update(p: DownloadForegroundPayload) {
    this.updates.push(p);
    return { ...this.state, accepted: true };
  }
  async stop() {
    this.state = { ...this.state, running: false };
    return { ...this.state };
  }
  async getState() { return { ...this.state }; }
  async checkPermissions() { return { notifications: 'granted' }; }
  async requestPermissions() { return { notifications: 'granted' }; }
  async addListener(event: string, cb: never) {
    if (event === 'action') this.actionCb = cb;
    return { remove: async () => undefined };
  }
}

describe('inf22 foreground : annulation/pause pendant installation', () => {
  it('Annuler notification en fin d’étape : START frais, verrou CPU repris', async () => {
    const native = new FakeNative();
    const controller = new DownloadForegroundController({
      native, isAndroid: () => true, schedule: () => 0,
      cancelSchedule: () => undefined,
    });
    const actions: string[] = [];
    controller.setActionHandler((a) => actions.push(a));
    await controller.syncLease('auto', {
      title: 'VCSL', detail: 'Décompression — copie des fichiers · fichier 3/700',
      received: 100, total: null, actions: true,
    });
    expect(native.starts).toHaveLength(1);
    // Tap Annuler : le natif relâche le verrou et ignore les updates.
    native.state = {
      ...native.state, pauseRequested: true, pauseAction: 'cancel',
      pauseRequestedAtMs: 123,
    };
    native.actionCb?.({ action: 'cancel', pauseRequestedAtMs: 123 });
    expect(actions).toEqual(['cancel']);
    // La file garde le bail jusqu'à la fin réelle de l'étape : seul
    // un START frais lève pauseRequested (avant : simple update
    // ignoré côté natif, installation sans verrou CPU écran éteint
    // et notification figée sur « Annulation demandée… »).
    await controller.syncLease('auto', {
      title: 'VCSL',
      detail: 'Annulation demandée — fin de l’étape en cours · Décompression',
      received: 100, total: null, actions: false,
    });
    expect(native.starts).toHaveLength(2);
    expect(native.starts[1].detail).toContain('Annulation demandée');
  });

  it('action Pause perdue révélée par un update : livrée à la file', async () => {
    const native = new FakeNative();
    let now = 1_000_000;
    const controller = new DownloadForegroundController({
      native, isAndroid: () => true, now: () => now,
      schedule: () => 0, cancelSchedule: () => undefined,
    });
    const actions: string[] = [];
    controller.setActionHandler((a) => actions.push(a));
    const payload = (received: number): DownloadForegroundPayload => ({
      title: 'VCSL', detail: '2 %', received, total: 60_000_000, actions: true,
    });
    await controller.syncLease('auto', payload(1_000_000));
    // Tap pendant un gel JS : l'événement est perdu, seul l'état
    // rendu par l'update suivant porte pauseRequested. Avant, il
    // était absorbé sans livraison : téléchargement continué sans
    // verrou CPU jusqu'à l'arrêt borné de 2 min côté natif.
    native.state = {
      ...native.state, pauseRequested: true, pauseAction: 'pause',
      pauseRequestedAtMs: 456,
    };
    now += 3_000;
    await controller.syncLease('auto', payload(1_200_000));
    expect(actions).toEqual(['pause']);
  });

  it('reprise sous le plancher : rawReceived dédupliqué par palier 64 Kio', async () => {
    const native = new FakeNative();
    let now = 1_000_000;
    const controller = new DownloadForegroundController({
      native, isAndroid: () => true, now: () => now,
      schedule: () => 0, cancelSchedule: () => undefined,
    });
    const payload = (raw: number): DownloadForegroundPayload => ({
      title: 'VCSL', detail: '2 %', received: 1_200_000, rawReceived: raw,
      total: 60_000_000, actions: true,
    });
    await controller.syncLease('auto', payload(1_000));
    now += 3_000;
    await controller.syncLease('auto', payload(2_000));
    now += 3_000;
    await controller.syncLease('auto', payload(3_000));
    // Avant : la clé portait rawReceived exact, un update toutes
    // les 2 s pendant toute la reprise sous le plancher affiché.
    expect(native.updates).toHaveLength(0);
    now += 3_000;
    await controller.syncLease('auto', payload(100_000));
    expect(native.updates).toHaveLength(1);
  });
});

describe('inf22 pause : préparation et backoff disent la vérité', () => {
  it('phase pendant l’attente de reprise : paused prime sur retrying', () => {
    expect(phaseWhileWaitingRetry(true)).toBe('paused');
    expect(phaseWhileWaitingRetry(false)).toBe('retrying');
  });

  it('liste GitHub : la pause est consultée avant la requête API', async () => {
    let releasePause: () => void = () => undefined;
    const pauseGate = new Promise<void>((r) => { releasePause = r; });
    let waitCalls = 0;
    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('api.github.com')) {
        return new Response(JSON.stringify({
          tree: [
            { path: 'hit.sfz', type: 'blob', size: SFZ.byteLength },
            { path: 'hit.wav', type: 'blob', size: WAV.byteLength },
          ],
        }));
      }
      const path = decodeURIComponent(url.split('/').pop() ?? '');
      return new Response((path === 'hit.sfz' ? SFZ : WAV) as BodyInit);
    });
    const job = downloadGithubPack(PACK, {
      store: new MemoryPackStore(), fetchFn: fetchFn as typeof fetch,
      onProgress: () => undefined, concurrency: 1,
      waitIfPaused: () => {
        waitCalls++;
        return waitCalls === 1 ? pauseGate : Promise.resolve();
      },
    });
    await new Promise((r) => setTimeout(r, 30));
    // Avant : la liste officielle partait malgré la pause (bail
    // foreground tombé en Préparation, requêtes réseau écran éteint
    // sans service, jusqu'à 2000 sous-arbres sur un gros dépôt).
    expect(fetchFn).not.toHaveBeenCalled();
    releasePause();
    const result = await job;
    expect(result.playable).toBe(1);
  });
});

describe('inf22 installation : staging, chaîne zip, commit', () => {
  it('réinstallation à la même milliseconde en échec : ancien pack intact', async () => {
    const store = new MemoryPackStore();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    try {
      await installFilesPack([
        { path: 'hit.sfz', open: async function* () { yield SFZ; } },
        { path: 'hit.wav', open: async function* () { yield WAV; } },
      ], installOpts(store, 'pack-inf22-same-ms'));
      const [before] = await listPackManifests(store);
      expect(before).toBeTruthy();
      await expect(installFilesPack([
        { path: 'hit.sfz', open: async function* () { yield SFZ; } },
        { path: 'hit.wav', open: async function* () { yield WAV; } },
        { path: 'Hit.WAV', open: async function* () { yield WAV; } },
      ], installOpts(store, 'pack-inf22-same-ms'))).rejects.toThrow(/doublon/i);
      // Avant : dataDir = packId~timestamp, même dossier que
      // l'installation commise ; le ménage d'échec supprimait les
      // données du pack installé, manifeste pendant dans le vide.
      const [after] = await listPackManifests(store);
      expect(after.dataDir).toBe(before.dataDir);
      expect(await store.read(`${after.dataDir}/hit.wav`)).not.toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('zip : après un échec d’écriture, les entrées suivantes ne sont plus écrites', async () => {
    class RecordingStore extends MemoryPackStore {
      written: string[] = [];
      override async write(path: string, chunks: AsyncIterable<Uint8Array>) {
        this.written.push(path);
        return super.write(path, chunks);
      }
    }
    const store = new RecordingStore();
    const zip = zipSync({
      'hit.sfz': SFZ, 'hit.wav': WAV, 'Hit.WAV': WAV, 'extra.wav': WAV,
    }, { level: 0 });
    await expect(installZipPack((async function* () { yield zip; })(),
      installOpts(store, 'pack-inf22-zipchain'))).rejects.toThrow(/doublon/i);
    // Avant : la chaîne continuait d'écrire extra.wav après le
    // refus du doublon (disque/CPU pour un import déjà condamné,
    // progression émise après l'échec).
    expect(store.written.some((p) => p.endsWith('/extra.wav'))).toBe(false);
  });

  it('manifeste commise puis onProgress qui lève : pack installé, données gardées', async () => {
    const store = new MemoryPackStore();
    const manifest = await installFilesPack([
      { path: 'hit.sfz', open: async function* () { yield SFZ; } },
      { path: 'hit.wav', open: async function* () { yield WAV; } },
    ], {
      ...installOpts(store, 'pack-inf22-commit'),
      onProgress: (p) => {
        if (p.phase === 'termine') throw new Error('écouteur UI cassé');
      },
    });
    // Avant : l'exception remontait, le catch supprimait le
    // dataDir commise — manifeste présent, samples partis.
    expect(manifest.packId).toBe('pack-inf22-commit');
    expect(await store.read(`${manifest.dataDir}/hit.wav`)).not.toBeNull();
    expect(await listPackManifests(store)).toHaveLength(1);
  });

  it('verrou manuel pendant une réinstallation : refusé dit, pas écrasé en silence', async () => {
    const store = new MemoryPackStore();
    await installFilesPack([
      { path: 'hit.sfz', open: async function* () { yield SFZ; } },
      { path: 'hit.wav', open: async function* () { yield WAV; } },
    ], installOpts(store, 'pack-inf22-lock'));
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const reinstall = installFilesPack([
      {
        path: 'hit.sfz',
        open: async function* () { await gate; yield SFZ; },
      },
      { path: 'hit.wav', open: async function* () { yield WAV; } },
    ], installOpts(store, 'pack-inf22-lock'));
    await new Promise((r) => setTimeout(r, 10));
    // Avant : setPresetManualGain écrivait le manifeste en course
    // avec le commit de l'installeur ; le dernier écrivain gagnait
    // et le verrou de Lorenzo disparaissait sans un mot.
    await expect(setPresetManualGain(store, 'pack-inf22-lock', 'hit.sfz', -3))
      .rejects.toThrow(/cours/i);
    release();
    await reinstall;
  });
});

describe('inf22 annulation d’import', () => {
  it('sniffZip respecte un signal déjà annulé', async () => {
    const zip = zipSync({ 'hit.sfz': SFZ, 'hit.wav': WAV }, { level: 0 });
    const file = new File([zip as BlobPart], 'pack.zip');
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(sniffZip(file, ctrl.signal)).rejects.toThrow(/annul/i);
  });

  it('contrat : annulation vérifiée avant/après banks.import', () => {
    const download = src('src/packs/download.ts');
    expect(download).toContain('importBankHonoringCancel');
  });
});

describe('inf22 Java : modèle natif GGUF', () => {
  it('annulation en file par époque + 416 partiel invalide borné', () => {
    const plugin = src('android/app/src/main/java/app/beatcrew/studio/NativeLlmPlugin.java');
    // Avant : downloadCancelled remis à false par le download()
    // suivant dé-annulait la tâche encore en file sur l'exécuteur
    // (derrière une inférence) : 3 Go téléchargés malgré Annuler.
    expect(plugin).toContain('cancelledDownloadEpoch');
    expect(plugin).toContain('isDownloadEpochCancelled');
    // Avant : 416 avec partiel < taille épinglée = HTTP 416 levé à
    // chaque tentative, partiel gardé pour toujours, jamais reparti.
    expect(plugin).toContain('HTTP_RANGE_NOT_SATISFIABLE');
    const logic = src('android/app/src/main/java/app/beatcrew/studio/DownloadProgressLogic.java');
    expect(logic).toContain('isDownloadEpochCancelled');
  });
});
