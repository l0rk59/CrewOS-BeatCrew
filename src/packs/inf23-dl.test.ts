// Lot inf23 téléchargements/foreground : audit adversaire suite
// inf22 (206 non sollicité ou fenêtre dépassée crus sur parole,
// cache GitHub orphelin après reload, annulation d'import multiple
// qui prétendait « rien installé », doublons SF2 au réimport,
// pause GGUF invisible sans progression, réveil auto malgré
// l'interrupteur coupé, retrait de pack en course avec une
// installation, onProgress qui lève, mesure FLAC qui chargeait
// tout avant de vérifier la taille, stopSelf Java sans startId).
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { banks } from '../audio/banks';
import { shouldWakeAutoRestart } from './auto';
import type { ContentPack } from './catalog';
import { fetchDirectBank, importAnything, importPackZip } from './download';
import { downloadGithubPack } from './github';
import { installFilesPack, listPackManifests, removePack } from './install';
import { MemoryPackStore } from './store';
import { downloadModel } from '../localai/store';
import type { LocalModel } from '../localai/manifest';
import { createNativePauseWatcher } from '../localai/runtime';

const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

const PACK: ContentPack = {
  id: 'pack-test-inf23', name: 'Pack test inf23', tier: 'essentiel', url: null,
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

/** Tiny SoundFont 2 (même fixture que tests/soundfont.test.ts). */
function tinyBank(): ArrayBuffer {
  const parts: number[] = [];
  const u8 = (x: number) => parts.push(x & 0xff);
  const u16 = (x: number) => { u8(x); u8(x >> 8); };
  const u32 = (x: number) => { u16(x & 0xffff); u16((x >>> 16) & 0xffff); };
  const str = (s: string, n: number) => { for (let i = 0; i < n; i++) u8(i < s.length ? s.charCodeAt(i) : 0); };
  const chunk = (id: string, body: () => void) => {
    str(id, 4);
    const sizeAt = parts.length;
    u32(0);
    const start = parts.length;
    body();
    const size = parts.length - start;
    if (size & 1) u8(0);
    const b = [size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, (size >>> 24) & 0xff];
    for (let i = 0; i < 4; i++) parts[sizeAt + i] = b[i];
  };
  const frames = 1000;
  chunk('RIFF', () => {
    str('sfbk', 4);
    chunk('LIST', () => {
      str('INFO', 4);
      chunk('ifil', () => { u16(2); u16(1); });
      chunk('INAM', () => str('Banque test', 12));
      chunk('ICOP', () => str('CC0', 4));
    });
    chunk('LIST', () => {
      str('sdta', 4);
      chunk('smpl', () => {
        for (let i = 0; i < frames; i++) u16(Math.round(Math.sin((2 * Math.PI * 440 * i) / 22050) * 16000) & 0xffff);
      });
    });
    chunk('LIST', () => {
      str('pdta', 4);
      chunk('phdr', () => {
        str('Piano test', 20); u16(0); u16(0); u16(0); u32(0); u32(0); u32(0);
        str('EOP', 20); u16(0); u16(0); u16(1); u32(0); u32(0); u32(0);
      });
      chunk('pbag', () => { u16(0); u16(0); u16(1); u16(0); });
      chunk('pmod', () => { for (let i = 0; i < 10; i++) u8(0); });
      chunk('pgen', () => { u16(41); u16(0); u16(0); u16(0); });
      chunk('inst', () => { str('Inst', 20); u16(0); str('EOI', 20); u16(1); });
      chunk('ibag', () => { u16(0); u16(0); u16(3); u16(0); });
      chunk('imod', () => { for (let i = 0; i < 10; i++) u8(0); });
      chunk('igen', () => {
        u16(43); u8(60); u8(80);
        u16(54); u16(1);
        u16(53); u16(0);
        u16(0); u16(0);
      });
      chunk('shdr', () => {
        str('sine', 20); u32(0); u32(frames); u32(100); u32(900); u32(22050); u8(69); u8(0); u16(0); u16(1);
        str('EOS', 20); u32(0); u32(0); u32(0); u32(0); u32(0); u8(0); u8(0); u16(0); u16(0);
      });
    });
  });
  return new Uint8Array(parts).buffer;
}

describe('inf23 reprise : 206 prouvé, fenêtre bornée', () => {
  it('banque directe : 206 non sollicité décalé refusé, rien commise', async () => {
    const pack: ContentPack = {
      ...PACK, id: 'bank-inf23-206', format: 'sf3',
      url: 'https://example.test/bank.sf3', fileName: 'bank.sf3',
      sizeBytes: WAV.byteLength, sizeApprox: false, autoGithub: undefined,
    };
    const store = new MemoryPackStore();
    const fetchFn = (async () => new Response(WAV as BodyInit, {
      status: 206,
      headers: { 'content-range': `bytes 1000-${1000 + WAV.byteLength - 1}/${1000 + WAV.byteLength}` },
    })) as typeof fetch;
    // Avant : offset=0, le 206 n'était pas validé du tout — une
    // fenêtre décalée de la bonne longueur était commise comme
    // fichier complet.
    await expect(fetchDirectBank(pack, () => undefined, undefined, {
      store, fetchFn, retryBaseMs: 1,
    })).rejects.toThrow(/reprise|206|Range/i);
    expect(await store.size(`dl-${pack.id}/bank.sf3`)).toBeNull();
  });

  it('banque directe : corps plus long que la fenêtre 206 tronqué à la fenêtre', async () => {
    const pack: ContentPack = {
      ...PACK, id: 'bank-inf23-window', format: 'sf3',
      url: 'https://example.test/bank.sf3', fileName: 'bank.sf3',
      sizeBytes: WAV.byteLength, sizeApprox: false, autoGithub: undefined,
    };
    const store = new MemoryPackStore();
    await store.writePart(`dl-${pack.id}/bank.sf3`, (async function* () {
      yield WAV.subarray(0, 3000);
    })(), 0);
    const ranges: string[] = [];
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      const range = (init?.headers as Record<string, string> | undefined)?.Range ?? '';
      ranges.push(range);
      if (range === 'bytes=3000-') {
        // Fenêtre prouvée 3000-3499, mais le corps envoie 500
        // octets de trop (garbage) : avant, le plafond était le
        // total connu, l'excédent remplissait le fichier et la
        // taille exacte faisait commettre un contenu faux.
        const body = new Uint8Array(1000).fill(0xee);
        body.set(WAV.subarray(3000, 3500), 0);
        return new Response(body as BodyInit, {
          status: 206, headers: { 'content-range': 'bytes 3000-3499/4000' },
        });
      }
      const from = Number(range.replace('bytes=', '').replace('-', ''));
      return new Response(WAV.subarray(from) as BodyInit, {
        status: 206,
        headers: { 'content-range': `bytes ${from}-${WAV.byteLength - 1}/${WAV.byteLength}` },
      });
    }) as typeof fetch;
    const bytes = await fetchDirectBank(pack, () => undefined, undefined, {
      store, fetchFn, retryBaseMs: 1,
    });
    expect(bytes).toEqual(WAV);
    expect(ranges).toEqual(['bytes=3000-', 'bytes=3500-']);
  });

  it('GitHub : 206 non sollicité borné à sa fenêtre, reprise propre', async () => {
    const files = new Map<string, Uint8Array>([['hit.sfz', SFZ], ['hit.wav', WAV]]);
    const store = new MemoryPackStore();
    let wavCalls = 0;
    const fetchFn = (async (url: string, init?: RequestInit) => {
      if (url.includes('api.github.com')) {
        return new Response(JSON.stringify({
          tree: [...files].map(([path, bytes]) => ({ path, type: 'blob', size: bytes.byteLength })),
        }));
      }
      const path = decodeURIComponent(url.split('/').pop() ?? '');
      if (path !== 'hit.wav') return new Response(files.get(path) as BodyInit);
      wavCalls++;
      const range = (init?.headers as Record<string, string> | undefined)?.Range;
      if (!range) {
        const body = new Uint8Array(WAV.byteLength).fill(0xee);
        body.set(WAV.subarray(0, 2000), 0);
        return new Response(body as BodyInit, {
          status: 206, headers: { 'content-range': 'bytes 0-1999/4000' },
        });
      }
      const from = Number(range.replace('bytes=', '').replace('-', ''));
      return new Response(WAV.subarray(from) as BodyInit, {
        status: 206,
        headers: { 'content-range': `bytes ${from}-${WAV.byteLength - 1}/${WAV.byteLength}` },
      });
    }) as typeof fetch;
    const result = await downloadGithubPack(PACK, {
      store, fetchFn, onProgress: () => undefined, concurrency: 1, retryBaseMs: 1,
    });
    expect(result.playable).toBe(1);
    expect(wavCalls).toBeGreaterThanOrEqual(2);
    const [manifest] = await listPackManifests(store);
    expect(await store.read(`${manifest.dataDir}/hit.wav`)).toEqual(WAV);
  });
});

describe('inf23 reload : cache GitHub orphelin nettoyé', () => {
  it('pack déjà installé + cache de reprise restant : cache supprimé', async () => {
    const store = new MemoryPackStore();
    await installFilesPack([
      { path: 'hit.sfz', open: async function* () { yield SFZ; } },
      { path: 'hit.wav', open: async function* () { yield WAV; } },
    ], installOpts(store, PACK.id));
    // Reload pendant le nettoyage post-installation : le manifeste
    // est commise, le cache dl- (des Go) reste. Avant, le retour
    // « déjà installé » ne nettoyait jamais : espace perdu à vie.
    await store.write(`dl-${PACK.id}/hit.wav`, (async function* () { yield WAV; })());
    const fetchFn = (async () => { throw new Error('réseau interdit dans ce test'); }) as typeof fetch;
    const result = await downloadGithubPack(PACK, {
      store, fetchFn, onProgress: () => undefined,
    });
    expect(result.playable).toBe(1);
    await vi.waitFor(async () => {
      expect(await store.size(`dl-${PACK.id}/hit.wav`)).toBeNull();
    });
  });
});

describe('inf23 SF2 : réimport et annulation multiple honnêtes', () => {
  it('réimporter le même pack SF2 remplace la banque, pas de doublon', async () => {
    const pack: ContentPack = {
      ...PACK, id: 'sf2-inf23-dup', format: 'sf2', fileName: 'dup.sf2',
      autoGithub: undefined,
    };
    const file = () => new File([tinyBank()], 'dup.sf2');
    await importPackZip(pack, file(), () => undefined);
    await importPackZip(pack, file(), () => undefined);
    // Avant : id aléatoire à chaque import, deux banques même
    // packId en IndexedDB (des dizaines de Mo en double), retrait
    // d'une seule laissant l'autre « installée ».
    expect(banks.list().filter((b) => b.packId === pack.id)).toHaveLength(1);
  });

  it('annulation après un premier import réussi : résultat partiel dit, pas « rien installé »', async () => {
    const ctrl = new AbortController();
    const files = [
      new File([tinyBank()], 'a-inf23.sf2'),
      new File([tinyBank()], 'b-inf23.sf2'),
    ];
    const result = await importAnything(files, (p) => {
      if (p.phase === 'termine') ctrl.abort();
    }, ctrl.signal);
    expect(result.installed).toHaveLength(1);
    expect(result.errors.join(' ')).toMatch(/annul/i);
  });
});

describe('inf23 pause GGUF et réveil auto', () => {
  afterEach(() => vi.useRealTimers());

  it('pause native détectée sans événement de progression', () => {
    vi.useFakeTimers();
    let paused = false;
    const onPause = vi.fn();
    const stop = createNativePauseWatcher(() => paused, onPause, 2_000);
    vi.advanceTimersByTime(4_000);
    expect(onPause).not.toHaveBeenCalled();
    paused = true;
    vi.advanceTimersByTime(2_000);
    expect(onPause).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    expect(onPause).toHaveBeenCalledTimes(1);
    // Reprise puis nouvelle pause : le watcher se réarme.
    paused = false;
    vi.advanceTimersByTime(2_000);
    paused = true;
    vi.advanceTimersByTime(2_000);
    expect(onPause).toHaveBeenCalledTimes(2);
    stop();
  });

  it('réveil auto : interrupteur coupé = pas de redémarrage', () => {
    expect(shouldWakeAutoRestart(true, false, true)).toBe(true);
    expect(shouldWakeAutoRestart(true, false, false)).toBe(false);
    expect(shouldWakeAutoRestart(true, true, true)).toBe(false);
    expect(shouldWakeAutoRestart(false, false, true)).toBe(false);
    const auto = src('src/packs/auto.ts');
    expect(auto).toContain('shouldWakeAutoRestart(pendingFailures, cancelled, autoEnabled)');
  });
});

describe('inf23 installation : retrait en course, écouteur cassé, mesure bornée', () => {
  it('retrait pendant qu’une installation démarre : exclusivité réelle', async () => {
    class GatedStore extends MemoryPackStore {
      gateArmed = false;
      private gateUsed = false;
      releaseGate: () => void = () => undefined;
      override async list(prefix: string): Promise<string[]> {
        if (this.gateArmed && !this.gateUsed && prefix === '') {
          this.gateUsed = true;
          await new Promise<void>((r) => { this.releaseGate = r; });
        }
        return super.list(prefix);
      }
    }
    const store = new GatedStore();
    await installFilesPack([
      { path: 'hit.sfz', open: async function* () { yield SFZ; } },
      { path: 'hit.wav', open: async function* () { yield WAV; } },
    ], installOpts(store, 'pack-inf23-remove-race'));
    store.gateArmed = true;
    const removal = removePack(store, 'pack-inf23-remove-race');
    await new Promise((r) => setTimeout(r, 10));
    // Avant : removePack vérifiait isDownloadInFlight puis
    // attendait list() sans tenir de verrou — l'installation
    // démarrée entre-temps commettait, puis le retrait supprimait
    // ses données/manifeste : pack « installé » puis disparu.
    const reinstall = installFilesPack([
      { path: 'hit.sfz', open: async function* () { yield SFZ; } },
      { path: 'hit.wav', open: async function* () { yield WAV; } },
    ], installOpts(store, 'pack-inf23-remove-race'));
    await expect(reinstall).rejects.toThrow(/déjà en cours/i);
    store.releaseGate();
    await removal;
    expect(await listPackManifests(store)).toHaveLength(0);
  });

  it('onProgress qui lève pendant l’extraction ne tue pas l’installation', async () => {
    const store = new MemoryPackStore();
    const manifest = await installFilesPack([
      { path: 'hit.sfz', open: async function* () { yield SFZ; } },
      { path: 'hit.wav', open: async function* () { yield WAV; } },
    ], {
      ...installOpts(store, 'pack-inf23-progress-throw'),
      onProgress: () => { throw new Error('écouteur UI cassé'); },
    });
    expect(await store.read(`${manifest.dataDir}/hit.wav`)).not.toBeNull();
  });

  it('mesure FLAC : taille vérifiée avant lecture, pas 33 Mo chargés pour rien', async () => {
    class RecordingStore extends MemoryPackStore {
      reads: string[] = [];
      override async read(path: string) {
        this.reads.push(path);
        return super.read(path);
      }
    }
    const store = new RecordingStore();
    vi.stubGlobal('OfflineAudioContext', class {
      async decodeAudioData(): Promise<never> { throw new Error('pas de décodeur test'); }
    });
    try {
      const big = new Uint8Array(33 * 1024 * 1024);
      await installFilesPack([
        {
          path: 'hit.sfz',
          open: async function* () {
            yield new TextEncoder().encode('<region> sample=big.flac key=60 lovel=1 hivel=127\n');
          },
        },
        { path: 'big.flac', open: async function* () { yield big; } },
      ], installOpts(store, 'pack-inf23-flac-measure'));
      expect(store.reads.some((p) => p.endsWith('/big.flac'))).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('inf23 Java : stop borné au startId, fenêtre GGUF', () => {
  it('contrat : stopCleanly borné, plafond de fenêtre 206 natif', () => {
    const service = src('android/app/src/main/java/app/beatcrew/studio/DownloadForegroundService.java');
    // Avant : stopSelf() sans startId dans le chemin START annulé
    // tuait aussi un START plus récent déjà en file (reprise
    // rapide après stop) — obligation startForeground perdue.
    expect(service).toContain('stopCleanly("stopped-by-js", startId)');
    const plugin = src('android/app/src/main/java/app/beatcrew/studio/NativeLlmPlugin.java');
    // Avant : le plafond d'écriture GGUF était la taille épinglée,
    // pas la fin de la fenêtre 206 prouvée — l'excédent au-delà de
    // la fenêtre remplissait le .part puis le sha256 jetait 3 Go.
    expect(plugin).toContain('windowLimit');
  });
});

/* Modèle ONNX : faux OPFS minimal (même harnais que dlfix). */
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
    commit();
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
      async abort() { /* écritures commitées restent dans ce faux */ },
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

describe('inf23 modèle ONNX : 206 non sollicité refusé', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('fenêtre décalée de la bonne longueur : pas marquée prête', async () => {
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
    const model = {
      id: 'modele-inf23', name: 'Modèle inf23', totalBytes: WAV.byteLength,
      files: [{ path: 'model.onnx', sizeBytes: WAV.byteLength, url: 'https://example.test/model.onnx' }],
    } as unknown as LocalModel;
    const fetchFn = (async () => new Response(WAV as BodyInit, {
      status: 206,
      headers: { 'content-range': `bytes 1000-${1000 + WAV.byteLength - 1}/${1000 + WAV.byteLength}` },
    })) as typeof fetch;
    await expect(downloadModel(
      model, () => undefined, undefined, undefined,
      { retryBaseMs: 1, fetchFn } as Parameters<typeof downloadModel>[4],
    )).rejects.toThrow(/reprise|206|Range|incomplet/i);
    const dir = root.dirs.get('localai-models')?.dirs.get(model.id);
    expect(dir?.files.get('model.onnx')).toBeUndefined();
  });
});
