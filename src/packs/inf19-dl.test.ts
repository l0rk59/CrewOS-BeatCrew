// Lot inf19 foreground/téléchargements : failles prouvées par audit
// lecture (reprise perdue en fin d'annulation, fuites d'écouteur/
// reader, flux tronqué accepté, bail retiré en installation,
// syncLease non sérialisé, report orphelin, watchdog faux gel,
// service éternel après Pause, orphelin natif, 100 % arrondi,
// tree-cache non filtré, enregistrement après nettoyage, bannière).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { banks } from '../audio/banks';
import { planRetryAutoDownloads, shouldKeepLeaseWhileCancelling } from './auto';
import { downloadPercent, retryCountdownMessage } from './auto-state';
import type { ContentPack } from './catalog';
import { fetchDirectBank } from './download';
import {
  DownloadForegroundController, foregroundPayloadFromAutoState,
  manualPackForegroundPatch, withDownloadForeground,
  type DownloadForegroundNativePlugin, type DownloadForegroundNativeState,
  type DownloadForegroundPayload,
} from './foreground';
import { downloadGithubPack } from './github';
import { fetchWithHeaderTimeout, responseChunksWithStall } from './net';
import { MemoryPackStore } from './store';
import type { AutoDownloadState } from './auto-state';

const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('inf19 reprise / annulation', () => {
  it('Reprendre pendant la fin d’annulation : rejoué, pas perdu ni dé-annulé', () => {
    expect(planRetryAutoDownloads(true, true, true)).toBe('queue-restart');
    expect(planRetryAutoDownloads(false, true, true)).toBe('start-now');
    expect(planRetryAutoDownloads(true, false, true)).toBe('wake-only');
    expect(planRetryAutoDownloads(false, false, false)).toBe('wake-only');
    const auto = src('src/packs/auto.ts');
    // cancelled n'est plus remis à false avant le test (branche morte)
    expect(auto).toContain("planRetryAutoDownloads(running, cancelled, lastDeps !== null)");
    expect(auto).not.toContain('if (running && cancelled) restartRequested = true; // fin d’annulation');
  });

  it('annulation pendant décompression/installation : bail gardé jusqu’à la fin', () => {
    expect(shouldKeepLeaseWhileCancelling(true, 'Décompression — copie des fichiers')).toBe(true);
    expect(shouldKeepLeaseWhileCancelling(true, 'Installation — calibration des niveaux')).toBe(true);
    expect(shouldKeepLeaseWhileCancelling(true, 'Téléchargement')).toBe(false);
    expect(shouldKeepLeaseWhileCancelling(false, 'Installation')).toBe(false);
    const auto = src('src/packs/auto.ts');
    expect(auto).toContain('cancellingInstalling');
    expect(auto).toContain('Annulation demandée — fin de l’étape en cours');
  });
});

describe('inf19 pourcentage et compte à rebours', () => {
  it('jamais 100 % arrondi tant que received < total', () => {
    expect(downloadPercent(999, 1000)).toBe(99);
    expect(downloadPercent(995, 1000)).toBe(99);
    expect(downloadPercent(1000, 1000)).toBe(100);
    expect(downloadPercent(1200, 1000, { approxCap: true })).toBe(99);
    expect(downloadPercent(10, null)).toBeNull();
    const state: AutoDownloadState = {
      phase: 'running', current: 'VCSL', received: 999, total: 1000,
      queue: [], message: null, installed: [], step: 'Téléchargement',
    };
    expect(foregroundPayloadFromAutoState(state)?.detail).toContain('99 %');
    expect(manualPackForegroundPatch({
      phase: 'telechargement', received: 999, total: 1000,
    }).detail).toContain('99 %');
  });

  it('compte à rebours recalculé, pas figé dans le message', () => {
    const msg = 'Coupure : reprise automatique dans ~15 s (ou dès le retour du réseau)';
    expect(retryCountdownMessage(msg, 100_000, 90_000)).toContain('dans ~10 s');
    expect(retryCountdownMessage(msg, 100_000, 99_500)).toContain('dans ~1 s');
    expect(retryCountdownMessage(msg, 100_000, 100_000)).toContain('maintenant');
    expect(retryCountdownMessage(msg, null, 0)).toBe(msg);
  });
});

describe('inf19 réseau : écouteurs et readers', () => {
  it('fetchWithHeaderTimeout retire l’écouteur abort en fin de corps', async () => {
    const ctl = new AbortController();
    const removed: string[] = [];
    const origRemove = ctl.signal.removeEventListener.bind(ctl.signal);
    ctl.signal.removeEventListener = ((type: string, fn: never) => {
      removed.push(type);
      origRemove(type, fn);
    }) as typeof ctl.signal.removeEventListener;
    const fetchFn = (async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.close();
      },
    }))) as typeof fetch;
    const res = await fetchWithHeaderTimeout(fetchFn, 'https://example.invalid/x', {}, { signal: ctl.signal });
    const chunks: number[] = [];
    for await (const c of responseChunksWithStall(res, 1000)) chunks.push(...c);
    expect(chunks).toEqual([1, 2, 3]);
    expect(removed).toContain('abort');
  });

  it('annulation externe pendant le corps coupe toujours le flux', async () => {
    const ctl = new AbortController();
    const fetchFn = (async (_url: string, init?: RequestInit) => new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          init?.signal?.addEventListener('abort', () => {
            controller.error(new DOMException('annulé', 'AbortError'));
          }, { once: true });
        },
      }),
    )) as typeof fetch;
    const res = await fetchWithHeaderTimeout(fetchFn, 'https://example.invalid/x', {}, { signal: ctl.signal });
    const reading = (async () => {
      for await (const _c of responseChunksWithStall(res, 5000)) { /* jamais */ }
    })();
    ctl.abort();
    await expect(reading).rejects.toThrow(/annulé/);
  });

  it('sortie anticipée du consommateur : reader annulé', async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) { controller.enqueue(new Uint8Array([7])); },
      cancel() { cancelled = true; },
    });
    for await (const _c of responseChunksWithStall(new Response(stream), 1000)) break;
    expect(cancelled).toBe(true);
    // lecture OPFS : même règle (contrat source, OPFS absent en test)
    const store = src('src/packs/store.ts');
    expect(store).toContain('if (!finished) await reader.cancel()');
  });
});

describe('inf19 banque directe tronquée', () => {
  it('Content-Length connu, taille catalogue approximative : jamais basculé incomplet', async () => {
    const pack: ContentPack = {
      id: 'pack-test-inf19-direct', name: 'Banque test', tier: 'essentiel',
      url: 'https://example.invalid/banque.sf3', fileName: 'banque.sf3',
      format: 'sf3', sizeBytes: 9999, sizeApprox: true,
      licence: 'MIT', attribution: 'test', source: 'test', description: 'test',
      playableNow: true,
    };
    const store = new MemoryPackStore();
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      const range = (init?.headers as Record<string, string> | undefined)?.Range;
      if (range) {
        // reprise prouvée mais flux fermé proprement sans la suite
        return new Response(new Uint8Array(0) as BodyInit, {
          status: 206,
          headers: {
            'content-range': 'bytes 2000-3999/4000',
            'content-length': '2000',
          },
        });
      }
      return new Response(new Uint8Array(2000) as BodyInit, {
        headers: { 'content-length': '4000' },
      });
    }) as typeof fetch;
    await expect(fetchDirectBank(pack, () => undefined, undefined, {
      store, fetchFn, retryBaseMs: 1,
    })).rejects.toThrow(/impossible à télécharger|incomplet/);
    // jamais commitPart : final absent, partiel gardé pour reprise
    expect(await store.size(`dl-${pack.id}/banque.sf3`)).toBeNull();
    expect(await store.partSize(`dl-${pack.id}/banque.sf3`)).toBe(2000);
  });
});

class FakeNative implements DownloadForegroundNativePlugin {
  events: string[] = [];
  state: DownloadForegroundNativeState = {
    available: true, running: false, sdkInt: 35,
    notificationsGranted: true, notificationsEnabled: true,
    ignoringBatteryOptimizations: true,
  };
  updateGate: Promise<void> | null = null;
  private stateCb: ((d: DownloadForegroundNativeState) => void) | null = null;

  async start() {
    this.events.push('start');
    this.state = { ...this.state, running: true };
    return { ...this.state, accepted: true };
  }
  async update() {
    this.events.push('update');
    if (this.updateGate) await this.updateGate;
    return { ...this.state };
  }
  async stop() {
    this.events.push('stop');
    this.state = { ...this.state, running: false, lastStopReason: 'stopped-by-js' };
    return { ...this.state };
  }
  async getState() { return { ...this.state }; }
  async checkPermissions() { return { notifications: 'granted' }; }
  async requestPermissions() { return { notifications: 'granted' }; }
  async addListener(event: 'action' | 'state', cb: never) {
    if (event === 'state') this.stateCb = cb;
    return { remove: async () => undefined };
  }
  emitState(state: DownloadForegroundNativeState) {
    this.state = { ...this.state, ...state };
    this.stateCb?.({ ...this.state });
  }
}

const payload = (patch: Partial<DownloadForegroundPayload> = {}): DownloadForegroundPayload => ({
  title: 'VCSL', detail: '2 %', received: 20, total: 1000, actions: true, ...patch,
});
const controllerOf = (native: FakeNative) => new DownloadForegroundController({
  native, isAndroid: () => true, now: () => 1_000_000,
  schedule: () => 0, cancelSchedule: () => undefined,
});

describe('inf19 foreground : sérialisation, orphelins, report', () => {
  it('syncLease sérialisé : état final = dernier appel, rien ne ressuscite après stop', async () => {
    const native = new FakeNative();
    const controller = controllerOf(native);
    await controller.syncLease('auto', payload());
    let release!: () => void;
    native.updateGate = new Promise<void>((r) => { release = r; });
    const updating = controller.syncLease('auto', payload({ detail: '3 %', received: 30 }), { force: true });
    // Dernier bail tombé : arrêt immédiat même update en vol.
    await controller.syncLease('auto', null);
    release();
    native.updateGate = null;
    await updating;
    await tick();
    expect(native.state.running).toBe(false);
    expect(native.events.filter((e) => e === 'start')).toHaveLength(1);
    // Un nouvel appel repart proprement après le stop.
    await controller.syncLease('auto', payload({ detail: '4 %', received: 40 }));
    expect(native.events.filter((e) => e === 'start')).toHaveLength(2);
    expect(native.state.running).toBe(true);
  });

  it('stop pendant un démarrage en vol : le démarrage renonce, aucun orphelin', async () => {
    const native = new FakeNative();
    let releaseState!: () => void;
    const gate = new Promise<void>((r) => { releaseState = r; });
    const realGetState = native.getState.bind(native);
    let first = true;
    native.getState = async () => {
      if (first) { first = false; await gate; }
      return realGetState();
    };
    const controller = controllerOf(native);
    const starting = controller.syncLease('auto', payload());
    await controller.syncLease('auto', null);
    releaseState();
    await starting;
    await tick();
    expect(native.events).not.toContain('start');
    expect(native.state.running).toBe(false);
  });

  it('report après la fin du job : aucun bail orphelin reposé', async () => {
    const native = new FakeNative();
    const controller = controllerOf(native);
    let captured: ((patch: Partial<DownloadForegroundPayload>) => void) | null = null;
    await withDownloadForeground('manual:x', 'Pack X', async (report) => {
      captured = report;
      report({ detail: '50 %', received: 500, total: 1000 });
    }, controller);
    await tick();
    const before = [...native.events];
    captured!({ detail: '60 %', received: 600, total: 1000 });
    await tick();
    expect(native.events).toEqual(before);
    expect(native.events.at(-1)).toBe('stop');
  });

  it('état natif running sans bail : arrêt orphelin demandé', async () => {
    const native = new FakeNative();
    const controller = controllerOf(native);
    await controller.syncLease('auto', null); // installe les écouteurs, arrêt confirmé
    native.events.length = 0;
    native.emitState({ running: true });
    await tick();
    await tick();
    expect(native.events).toContain('stop');
  });
});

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
const PINNED = 'a'.repeat(40);

function githubPack(id: string): ContentPack {
  return {
    id, name: 'Pack test inf19', tier: 'essentiel', url: null,
    fileName: 'pack.zip', format: 'sfz', sizeBytes: 0, sizeApprox: true,
    licence: 'CC0', attribution: 'test', source: 'test', description: 'test',
    playableNow: true,
    autoGithub: { repo: 'test/pack', ref: PINNED, pathPrefixes: ['Good'] },
  };
}

async function seedPoisonedTreeCache(store: MemoryPackStore, pack: ContentPack) {
  const cache = JSON.stringify({
    repo: 'test/pack', ref: PINNED, prefixes: ['Good'],
    files: [
      { path: 'Good/hit.sfz', size: SFZ.byteLength },
      { path: 'Good/hit.wav', size: WAV.byteLength },
      { path: 'Good/hit.wav', size: 1 }, // doublon
      { path: '../evil.wav', size: 10 },
      { path: 'Good/evil.exe', size: 10 },
      { path: 'Other/secret.wav', size: 10 },
      { path: 'Good/neg.wav', size: -5 },
    ],
  });
  const bytes = new TextEncoder().encode(cache);
  await store.write(`dl-${pack.id}/tree-cache.json`, (async function* () { yield bytes; })());
}

function fakeGithubFetch(fetched: string[]): typeof fetch {
  return (async (url: string) => {
    if (url.includes('api.github.com')) throw new Error('arbre relisté malgré le cache');
    const path = decodeURIComponent(url.split(`/${PINNED}/`)[1] ?? '');
    fetched.push(path);
    if (path === 'Good/hit.sfz') return new Response(SFZ as BodyInit);
    if (path === 'Good/hit.wav') return new Response(WAV as BodyInit);
    return new Response(null, { status: 404 });
  }) as typeof fetch;
}

describe('inf19 GitHub : tree-cache filtré, enregistrement dès manifeste', () => {
  it('cache empoisonné repassé dans filterGithubTree, pack enregistré avant nettoyage', async () => {
    const pack = githubPack('pack-test-inf19-gh');
    let releaseCleanup!: () => void;
    class SlowCleanupStore extends MemoryPackStore {
      override async remove(path: string): Promise<void> {
        if (path === `dl-${pack.id}`) {
          await new Promise<void>((r) => { releaseCleanup = r; });
        }
        return super.remove(path);
      }
    }
    const store = new SlowCleanupStore();
    await seedPoisonedTreeCache(store, pack);
    const fetched: string[] = [];
    const result = await Promise.race([
      downloadGithubPack(pack, {
        store, fetchFn: fakeGithubFetch(fetched),
        onProgress: () => undefined, concurrency: 1,
      }),
      new Promise<never>((_r, reject) => setTimeout(
        () => reject(new Error('bloqué par le nettoyage du cache')), 5000,
      )),
    ]);
    expect(result.playable).toBe(1);
    expect(fetched.sort()).toEqual(['Good/hit.sfz', 'Good/hit.wav']);
    // enregistré pour les agents alors que le nettoyage pend encore
    expect(banks.list().some((b) => b.packId === pack.id)).toBe(true);
    releaseCleanup();
    await tick();
  });

  it('nettoyage en échec : signalé, installation conservée', async () => {
    const pack = githubPack('pack-test-inf19-gh2');
    class FailingCleanupStore extends MemoryPackStore {
      override async remove(path: string): Promise<void> {
        if (path === `dl-${pack.id}`) throw new Error('suppression refusée');
        return super.remove(path);
      }
    }
    const store = new FailingCleanupStore();
    await seedPoisonedTreeCache(store, pack);
    const warnings: string[] = [];
    const result = await downloadGithubPack(pack, {
      store, fetchFn: fakeGithubFetch([]),
      onProgress: () => undefined, concurrency: 1,
      onWarning: (m) => warnings.push(m),
    });
    expect(result.playable).toBe(1);
    await tick();
    expect(warnings.join(' ')).toMatch(/nettoyage du cache.*échoué/);
    expect(banks.list().some((b) => b.packId === pack.id)).toBe(true);
  });
});

describe('inf19 bannière et natif (contrats source)', () => {
  it('Pause pendant retrying, barre indéterminée en installation, tick 1 s', () => {
    const banner = src('src/unified/AutoDownloadBanner.tsx');
    expect(banner).toContain("state.phase === 'retrying') && (\n        <Btn cls=\"small ghost\" onClick={() => act((m) => m.pauseAutoDownloads())}>Pause</Btn>");
    expect(banner).toContain('dl-progress-indeterminate');
    expect(banner).toContain('retryCountdownMessage(state.message, state.retryAt, now)');
    expect(banner).toContain('setInterval(() => setNow(Date.now()), 1000)');
    const css = src('src/unified/unified.css');
    expect(css).toContain('@keyframes dl-indeterminate');
  });

  it('Java : pause non appliquée bornée, base watchdog après attente Wi-Fi', () => {
    const service = src('android/app/src/main/java/app/beatcrew/studio/DownloadForegroundService.java');
    expect(service).toContain('pauseUnappliedStop');
    expect(service).toContain('progressBaselineAfterWait');
    const logic = src('android/app/src/main/java/app/beatcrew/studio/DownloadProgressLogic.java');
    expect(logic).toContain('PAUSE_UNAPPLIED_STOP_MS');
    expect(logic).toContain('clean < total ? 99L : 100L');
  });
});
