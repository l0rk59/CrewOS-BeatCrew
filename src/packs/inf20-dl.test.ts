// Lot inf20 téléchargements/foreground : audit adversaire reprise
// (concurrence auto/manuel même pack, annulation d'installation
// commise quand même, progression 100 % héritée, rebascule après
// reload WebView, double START Java, fenêtre 206 sans total,
// corps sans garde anti-gel, pause en préparation, palier inerte,
// zombie de tentative qui parle encore).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  mergeAutoProgress, shouldQueueTierRestart,
} from './auto';
import type { AutoDownloadState } from './auto-state';
import type { ContentPack } from './catalog';
import { fetchDirectBank, monotoneDownloadProgress } from './download';
import {
  DownloadForegroundController, foregroundPayloadFromAutoState,
  isUninterruptibleStep,
  type DownloadForegroundNativePlugin, type DownloadForegroundNativeState,
  type DownloadForegroundPayload,
} from './foreground';
import { downloadGithubPack } from './github';
import { isDownloadInFlight, runExclusiveDownload } from './inflight';
import { installFilesPack, listPackManifests, recalibratePack, removePack } from './install';
import { monotoneReceived, responseChunksWithStall } from './net';
import { MemoryPackStore } from './store';
import { deleteModel } from '../localai/store';
import { shouldRestartAfterNativePause } from '../localai/runtime';
import type { LocalModel } from '../localai/manifest';

const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0));

const PACK: ContentPack = {
  id: 'pack-test-inf20', name: 'Pack test inf20', tier: 'essentiel', url: null,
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
function fakeGithubFetch(counter?: { calls: number }): typeof fetch {
  return (async (url: string) => {
    if (counter) counter.calls++;
    if (url.includes('api.github.com')) {
      return new Response(JSON.stringify({
        tree: [...FILES].map(([path, bytes]) => ({ path, type: 'blob', size: bytes.byteLength })),
      }));
    }
    const path = decodeURIComponent(url.split('/').pop() ?? '');
    const bytes = FILES.get(path);
    return bytes ? new Response(bytes as BodyInit) : new Response(null, { status: 404 });
  }) as typeof fetch;
}

describe('inf20 concurrence auto/manuel même contenu', () => {
  it('runExclusiveDownload : second concurrent refusé FR, clé libérée après', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const first = runExclusiveDownload('pack:x', 'Pack X', async () => { await gate; return 1; });
    await expect(runExclusiveDownload('pack:x', 'Pack X', async () => 2))
      .rejects.toThrow(/déjà en cours/);
    expect(isDownloadInFlight('pack:x')).toBe(true);
    release();
    await expect(first).resolves.toBe(1);
    expect(isDownloadInFlight('pack:x')).toBe(false);
    await expect(runExclusiveDownload('pack:x', 'Pack X', async () => 3)).resolves.toBe(3);
  });

  it('même pack GitHub en double : un seul écrit dans le cache, puis déjà installé sans réseau', async () => {
    const store = new MemoryPackStore();
    const counter = { calls: 0 };
    const opts = {
      store, fetchFn: fakeGithubFetch(counter),
      onProgress: () => undefined, concurrency: 1,
    };
    const first = downloadGithubPack(PACK, opts);
    await expect(downloadGithubPack(PACK, opts)).rejects.toThrow(/déjà en cours/);
    const result = await first;
    expect(result.playable).toBe(1);
    // Reprise après commit (zombie de gel) : manifeste trouvé,
    // aucun appel réseau, pas de retéléchargement des Go.
    const callsAfter = counter.calls;
    const again = await downloadGithubPack(PACK, opts);
    expect(again.playable).toBe(1);
    expect(again.detected).toContain('déjà installé');
    expect(counter.calls).toBe(callsAfter);
  });

  it('retrait/suppression pendant le travail en cours : refusés dits', async () => {
    const store = new MemoryPackStore();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const installing = runExclusiveDownload('install:pack-y', 'Pack Y', async () => { await gate; });
    await expect(removePack(store, 'pack-y')).rejects.toThrow(/en cours/);
    release();
    await installing;
    const holding = runExclusiveDownload('model:m1', 'Modèle', async () => { await gate; });
    await expect(deleteModel({ id: 'm1', name: 'Modèle' } as LocalModel))
      .rejects.toThrow(/en cours de téléchargement/);
    await holding;
  });
});

describe('inf20 progression monotone par phase', () => {
  it('préparation de reprise : total exact et reçu conservés, pas de recul', () => {
    const prev = { received: 120, total: 6000, totalApprox: false, phase: 'telechargement' };
    const merged = mergeAutoProgress(prev, {
      received: 0, total: 7000, totalApprox: true, phase: 'preparation',
    });
    expect(merged).toEqual(prev);
  });

  it('retour en téléchargement après installation échouée : pas de 100 % hérité', () => {
    const prev = { received: 6000, total: 6000, totalApprox: false, phase: 'extraction' };
    const merged = mergeAutoProgress(prev, {
      received: 5900, total: 6000, totalApprox: false, phase: 'telechargement',
    });
    expect(merged.received).toBe(5900);
    // Reprise normale en téléchargement : plancher conservé.
    const resumed = mergeAutoProgress(
      { received: 120, total: 6000, totalApprox: false, phase: 'telechargement' },
      { received: 0, total: 6000, totalApprox: false, phase: 'telechargement' },
    );
    expect(resumed.received).toBe(120);
    // Total estimé ne remplace pas un total exact connu.
    const approx = mergeAutoProgress(
      { received: 120, total: 6000, totalApprox: false, phase: 'telechargement' },
      { received: 130, total: 7000, totalApprox: true, phase: 'telechargement' },
    );
    expect(approx.total).toBe(6000);
    expect(approx.totalApprox).toBe(false);
  });

  it('manuel/modèle : Range ignoré ne fait pas reculer le compteur', () => {
    const seen: number[] = [];
    const emit = monotoneDownloadProgress((p) => seen.push(p.received));
    emit({ received: 3000, total: 4000, phase: 'telechargement' });
    emit({ received: 500, total: 4000, phase: 'telechargement' });
    emit({ received: 4000, total: 4000, phase: 'installation' });
    expect(seen).toEqual([3000, 3000, 4000]);
    const modelSeen: number[] = [];
    const emitModel = monotoneReceived((p: { received: number }) => modelSeen.push(p.received));
    emitModel({ received: 900 });
    emitModel({ received: 10 });
    expect(modelSeen).toEqual([900, 900]);
  });
});

describe('inf20 banque directe fenêtre 206 sans total', () => {
  it('jamais basculée tronquée : la reprise suivante prouve la fin par 416', async () => {
    const pack: ContentPack = {
      id: 'pack-test-inf20-direct', name: 'Banque test', tier: 'essentiel',
      url: 'https://example.invalid/banque.sf3', fileName: 'banque.sf3',
      format: 'sf3', sizeBytes: 9999, sizeApprox: true,
      licence: 'MIT', attribution: 'test', source: 'test', description: 'test',
      playableNow: true,
    };
    const store = new MemoryPackStore();
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      const range = (init?.headers as Record<string, string> | undefined)?.Range;
      if (range === 'bytes=100-') return new Response(null, { status: 416 });
      if (range === 'bytes=40-') {
        // fenêtre partielle, total non annoncé (*)
        return new Response(new Uint8Array(60) as BodyInit, {
          status: 206,
          headers: { 'content-range': 'bytes 40-99/*', 'content-length': '60' },
        });
      }
      return new Response(new Uint8Array(40) as BodyInit, {
        headers: { 'content-length': '40' },
      });
    }) as typeof fetch;
    // Premier passage : 40 octets, Content-Length connu mais
    // taille catalogue approximative — connu = 40, bascule, cache
    // lu... on pré-remplit plutôt un partiel de 40 pour la reprise.
    await store.writePart(`dl-${pack.id}/banque.sf3`, (async function* () {
      yield new Uint8Array(40);
    })(), 0);
    const bytes = await fetchDirectBank(pack, () => undefined, undefined, {
      store, fetchFn, retryBaseMs: 1,
    });
    expect(bytes.byteLength).toBe(100);
  });
});

describe('inf20 gardes anti-gel corps', () => {
  it('arrayBuffer sans flux : coupure dite, pas d’attente infinie', async () => {
    const res = {
      body: null,
      arrayBuffer: () => new Promise<ArrayBuffer>(() => undefined),
    } as unknown as Response;
    const reading = (async () => {
      for await (const _c of responseChunksWithStall(res, 30)) { /* jamais */ }
    })();
    await expect(reading).rejects.toThrow(/connexion figée/);
  });

  it('JSON d’arbre GitHub qui ne vient jamais : coupure dite et retentée', async () => {
    const fetchFn = (async () => new Response(new ReadableStream<Uint8Array>({
      pull() { /* aucun octet, jamais */ },
    }))) as typeof fetch;
    await expect(downloadGithubPack(
      { ...PACK, id: 'pack-test-inf20-tree' },
      {
        store: new MemoryPackStore(), fetchFn,
        onProgress: () => undefined, stallMs: 30, retryBaseMs: 1,
      },
    )).rejects.toThrow(/connexion figée/);
  });
});

describe('inf20 annulation installation', () => {
  const sources = () => [
    { path: 'hit.sfz', open: async function* () { yield SFZ; } },
    { path: 'hit.wav', open: async function* () { yield WAV; } },
  ];
  const opts = (store: MemoryPackStore, signal: AbortSignal, onProgress?: never) => ({
    store, packId: 'pack-inf20-cancel', name: 'Cancel', licence: 'CC0',
    attribution: 'test', source: 'test', signal, onProgress,
  });

  it('annuler pendant indexation/calibration : rien de commise', async () => {
    const store = new MemoryPackStore();
    const ctl = new AbortController();
    await expect(installFilesPack(sources(), {
      ...opts(store, ctl.signal),
      onProgress: (p) => { if (p.phase === 'verification') ctl.abort(); },
    })).rejects.toThrow(/annulée/);
    expect(await listPackManifests(store)).toEqual([]);
  });

  it('annuler une recalibration : manifeste inchangé', async () => {
    const store = new MemoryPackStore();
    const manifest = await installFilesPack(sources(), opts(store, new AbortController().signal));
    const ctl = new AbortController();
    await expect(recalibratePack(store, manifest.packId, () => ctl.abort(), ctl.signal))
      .rejects.toThrow(/annulée/);
    const after = (await listPackManifests(store))[0];
    expect(after.installedAt).toBe(manifest.installedAt);
    expect(after.report).toEqual(manifest.report);
  });
});

class FakeNative implements DownloadForegroundNativePlugin {
  events: string[] = [];
  starts: DownloadForegroundPayload[] = [];
  updates: DownloadForegroundPayload[] = [];
  state: DownloadForegroundNativeState = {
    available: true, running: false, sdkInt: 35,
    notificationsGranted: true, notificationsEnabled: true,
    ignoringBatteryOptimizations: true,
  };
  getStateGate: Promise<void> | null = null;
  updateAccepted: boolean | undefined = undefined;
  async start(p: DownloadForegroundPayload) {
    this.events.push('start');
    this.starts.push(p);
    this.state = { ...this.state, running: true };
    return { ...this.state, accepted: true };
  }
  async update(p: DownloadForegroundPayload) {
    this.events.push('update');
    this.updates.push(p);
    return { ...this.state, accepted: this.updateAccepted };
  }
  async stop() {
    this.events.push('stop');
    return { ...this.state, lastStopReason: 'stopped-by-js' };
  }
  async getState() {
    if (this.getStateGate) await this.getStateGate;
    return { ...this.state };
  }
  async checkPermissions() { return { notifications: 'granted' }; }
  async requestPermissions() { return { notifications: 'granted' }; }
  async addListener() { return { remove: async () => undefined }; }
}

const payload = (patch: Partial<DownloadForegroundPayload> = {}): DownloadForegroundPayload => ({
  title: 'VCSL', detail: '0 %', received: 0, total: 7000, actions: true, ...patch,
});
const controllerOf = (native: FakeNative, labels: Array<string | null> = []) => {
  const controller = new DownloadForegroundController({
    native, isAndroid: () => true, now: () => 1_000_000,
    schedule: () => 0, cancelSchedule: () => undefined,
  });
  controller.setLabelHandler((label) => labels.push(label));
  return controller;
};

describe('inf20 foreground reload et courses', () => {
  it('reload WebView : plancher semé depuis le natif, pas de rebascule 2 % -> 0 %', async () => {
    const native = new FakeNative();
    // Service survivant : 120/6000 = 2 % exact ; JS neuf repart à
    // 0 avec un total estimé de 7000.
    native.state = {
      ...native.state, running: true, title: 'VCSL', received: 120, total: 6000,
    };
    const controller = controllerOf(native);
    await controller.syncLease('auto', payload());
    const sent = [...native.starts, ...native.updates].at(-1)!;
    expect(sent.received).toBeGreaterThanOrEqual(140); // 2 % de 7000
    expect(sent.detail).toContain('2 %');
  });

  it('stop intervenu pendant getState : START frais, pas adoption d’un service mourant', async () => {
    const native = new FakeNative();
    native.state = { ...native.state, running: true, title: 'VCSL', received: 120, total: 6000 };
    let release!: () => void;
    native.getStateGate = new Promise<void>((r) => { release = r; });
    const controller = controllerOf(native);
    const first = controller.syncLease('auto', payload({ received: 120, total: 6000, detail: '2 %' }));
    await tick();
    await controller.syncLease('auto', null); // pause : stop émis
    const second = controller.syncLease('auto', payload({ received: 130, total: 6000, detail: '2 %' }));
    release();
    native.getStateGate = null;
    await Promise.all([first, second]);
    // Le stop précède un vrai start ; aucun update d'adoption seul.
    expect(native.events).toContain('start');
    expect(native.events.indexOf('stop')).toBeLessThan(native.events.indexOf('start'));
  });

  it('update refusé par Android : étiquette dégradée dite, pas faux actif', async () => {
    const native = new FakeNative();
    const labels: Array<string | null> = [];
    const controller = controllerOf(native, labels);
    await controller.syncLease('auto', payload({ received: 10 }));
    native.updateAccepted = false;
    native.state = { ...native.state, lastError: 'IllegalStateException: background' };
    await controller.syncLease('auto', payload({ received: 20, detail: '1 %' }), { force: true });
    expect(labels.at(-1)).toContain('indisponible');
  });

  it('pause en préparation : bail tombé ; pause en décompression : bail gardé', () => {
    expect(isUninterruptibleStep('Préparation')).toBe(false);
    expect(isUninterruptibleStep('Décompression — copie des fichiers')).toBe(true);
    const base: AutoDownloadState = {
      phase: 'paused', current: 'VCSL', received: 120, total: 6000,
      queue: [], message: null, installed: [], step: 'Préparation', stepDetail: null,
    };
    expect(foregroundPayloadFromAutoState(base)).toBeNull();
    expect(foregroundPayloadFromAutoState({
      ...base, step: 'Décompression — copie des fichiers',
    })?.detail).toContain('Pause demandée');
  });
});

describe('inf20 file automatique : palier, annulation, zombie', () => {
  it('changement de palier en pleine file : enchaîné, pas à la prochaine ouverture', () => {
    expect(shouldQueueTierRestart(true, 'essentiel', 'complet', true)).toBe(true);
    expect(shouldQueueTierRestart(true, 'complet', 'complet', true)).toBe(false);
    expect(shouldQueueTierRestart(false, 'essentiel', 'complet', true)).toBe(false);
    expect(shouldQueueTierRestart(true, 'essentiel', 'complet', false)).toBe(false);
    const panel = src('src/packs/PacksPanel.tsx');
    expect(panel).toContain('startAutoDownloads({');
    expect(panel).toContain('Effet immédiat (inf20)');
  });

  it('annulation explicite efface une reprise en file ; tentative zombie muette', () => {
    const auto = src('src/packs/auto.ts');
    const cancel = auto.slice(auto.indexOf('export function cancelAutoDownloads'));
    expect(cancel.slice(0, 400)).toContain('restartRequested = false;');
    expect(auto).toContain('let attemptAlive = true;');
    expect(auto).toContain('if (!attemptAlive) return;');
  });

  it('modèle natif GGUF : pause/réseau reprennent, annulation non', () => {
    expect(shouldRestartAfterNativePause(true, false)).toBe(true);
    expect(shouldRestartAfterNativePause(true, true)).toBe(false);
    expect(shouldRestartAfterNativePause(false, false)).toBe(false);
    const auto = src('src/packs/auto.ts');
    expect(auto).toContain('shouldPause: () => paused || !networkReady()');
    const plugin = src('android/app/src/main/java/app/beatcrew/studio/NativeLlmPlugin.java');
    expect(plugin).toContain('parseContentRange');
  });

  it('contrat Java : époques de START annulées par le stop', () => {
    const logic = src('android/app/src/main/java/app/beatcrew/studio/DownloadProgressLogic.java');
    const service = src('android/app/src/main/java/app/beatcrew/studio/DownloadForegroundService.java');
    const plugin = src('android/app/src/main/java/app/beatcrew/studio/DownloadForegroundPlugin.java');
    expect(logic).toContain('startDecision');
    expect(service).toContain('cancelledStartEpoch');
    expect(service).toContain('decision == 1');
    expect(plugin).toContain('cancelledStartEpoch =');
    expect(plugin).toContain('EXTRA_EPOCH');
  });
});
