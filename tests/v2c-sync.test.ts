// Vague 2 lot C (5) : synchro Xiaomi ↔ PC — conflits, reprise, intégrité,
// historique, rien perdu. Prouvé localement sur le moteur pur + IndexedDB
// factice (deux « appareils » = deux bases). Transport LAN réel : absent,
// dit dans le rapport, pas simulé ici comme s'il existait.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  appendLocal, autoSyncRetryDelayMs, canonicalJson, ChunkReceiver, chunkPayload,
  entityState, exportSyncBundle, historyOf, manifestOf, MemoryVersionStore,
  mergeVersions, parseSyncBundle, planDelta, restoreVersion, sha256Hex,
  shouldAutoSync, syncStores, transferVersions, verifyVersion,
} from '../src/sync/engine';

describe('intégrité SHA-256 + JSON canonique', () => {
  it('vecteurs connus', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex(new Uint8Array(100000).fill(97))).toHaveLength(64);
  });
  it('même contenu, ordre de clés différent ⇒ même hash', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  });
});

function deviceWithBase() {
  const store = new MemoryVersionStore();
  const base = appendLocal(store, {
    entityId: 'p1', kind: 'project', deviceId: 'xiaomi', payload: '{"name":"Base"}', createdAt: 1000,
  });
  return { store, base };
}

describe('conflits : rien perdu, tête déterministe, convergence', () => {
  it('deux modifications concurrentes ⇒ 2 têtes conservées, même tête partout', () => {
    const { store: xiaomi } = deviceWithBase();
    const pc = new MemoryVersionStore();
    syncStores(xiaomi, pc, 'xiaomi', 'pc');
    appendLocal(xiaomi, { entityId: 'p1', kind: 'project', deviceId: 'xiaomi', payload: '{"name":"Version Xiaomi"}', createdAt: 2000 });
    appendLocal(pc, { entityId: 'p1', kind: 'project', deviceId: 'pc', payload: '{"name":"Version PC"}', createdAt: 1500 });
    const { aToB, bToA } = syncStores(xiaomi, pc, 'xiaomi', 'pc');
    expect(aToB.conflicts).toContain('p1');
    expect(bToA.conflicts).toContain('p1');
    const sx = entityState(xiaomi, 'p1');
    const sp = entityState(pc, 'p1');
    expect(sx.heads).toHaveLength(2);
    expect(sx.chosen?.id).toBe(sp.chosen?.id); // déterministe, horloge murale ignorée
    expect(historyOf(xiaomi, 'p1').map((v) => v.payload)).toContain('{"name":"Version Xiaomi"}');
    expect(historyOf(xiaomi, 'p1').map((v) => v.payload)).toContain('{"name":"Version PC"}');
    // convergence : mêmes ensembles de versions
    expect(manifestOf(xiaomi, 'x').versionIds).toEqual(manifestOf(pc, 'p').versionIds);
    // éditer après conflit fusionne : une seule tête, historique intact
    appendLocal(xiaomi, { entityId: 'p1', kind: 'project', deviceId: 'xiaomi', payload: '{"name":"Fusion"}', createdAt: 3000 });
    syncStores(xiaomi, pc, 'xiaomi', 'pc');
    expect(entityState(pc, 'p1').conflict).toBe(false);
    expect(entityState(pc, 'p1').chosen?.payload).toBe('{"name":"Fusion"}');
    expect(historyOf(pc, 'p1')).toHaveLength(4);
  });

  it('suppression propagée sans résurrection ; suppression vs édition = conflit conservé', () => {
    const { store: xiaomi } = deviceWithBase();
    const pc = new MemoryVersionStore();
    syncStores(xiaomi, pc, 'xiaomi', 'pc');
    appendLocal(pc, { entityId: 'p1', kind: 'project', deviceId: 'pc', payload: null, deleted: true, createdAt: 2000 });
    syncStores(xiaomi, pc, 'xiaomi', 'pc');
    expect(entityState(xiaomi, 'p1').deleted).toBe(true);
    // l'autre appareil, resté en arrière, resynchronise : pas de résurrection
    syncStores(pc, xiaomi, 'pc', 'xiaomi');
    expect(entityState(xiaomi, 'p1').deleted).toBe(true);
    // suppression concurrente d'une édition : l'édition reste affichée
    const { store: a } = deviceWithBase();
    const b = new MemoryVersionStore();
    syncStores(a, b, 'a', 'b');
    appendLocal(a, { entityId: 'p1', kind: 'project', deviceId: 'a', payload: null, deleted: true, createdAt: 2000 });
    appendLocal(b, { entityId: 'p1', kind: 'project', deviceId: 'b', payload: '{"name":"Édité"}', createdAt: 2000 });
    syncStores(a, b, 'a', 'b');
    const state = entityState(a, 'p1');
    expect(state.conflict).toBe(true);
    expect(state.deleted).toBe(false);
    expect(state.chosen?.payload).toBe('{"name":"Édité"}');
  });

  it('version altérée rejetée et dite ; parent manquant conservé puis rattaché', () => {
    const { store, base } = deviceWithBase();
    const child = appendLocal(store, {
      entityId: 'p1', kind: 'project', deviceId: 'xiaomi', payload: '{"name":"Enfant"}', createdAt: 2000,
    });
    const target = new MemoryVersionStore();
    const orphanReport = mergeVersions(target, [child]); // parent absent
    expect(orphanReport.added).toBe(1);
    mergeVersions(target, [base]);
    expect(entityState(target, 'p1').heads.map((v) => v.id)).toEqual([child.id]);
    const tampered = { ...child, payload: '{"name":"Piraté"}' };
    expect(verifyVersion(tampered)).toBe(false);
    const report = mergeVersions(new MemoryVersionStore(), [tampered]);
    expect(report.added).toBe(0);
    expect(report.rejected[0]?.reason).toContain('SHA-256');
    // idempotence
    expect(mergeVersions(target, [base, child]).duplicates).toBe(2);
  });

  it('restauration = nouvelle version, historique jamais réécrit', () => {
    const { store, base } = deviceWithBase();
    appendLocal(store, { entityId: 'p1', kind: 'project', deviceId: 'xiaomi', payload: '{"name":"V2"}', createdAt: 2000 });
    const restored = restoreVersion(store, base.id, 'pc', 3000);
    expect(restored.payload).toBe('{"name":"Base"}');
    expect(historyOf(store, 'p1')).toHaveLength(3);
    expect(entityState(store, 'p1').chosen?.id).toBe(restored.id);
  });
});

describe('delta + chunks reprenables', () => {
  it('planDelta ne demande que le manquant', () => {
    const { store: a } = deviceWithBase();
    const b = new MemoryVersionStore();
    const plan = planDelta(manifestOf(a, 'a'), manifestOf(b, 'b'));
    expect(plan.send).toHaveLength(1);
    expect(plan.want).toHaveLength(0);
  });

  it('coupure en plein transfert : reprise sur les seuls chunks manquants', () => {
    const from = new MemoryVersionStore();
    for (let i = 0; i < 6; i++) {
      appendLocal(from, {
        entityId: `p${i}`, kind: 'project', deviceId: 'xiaomi',
        payload: JSON.stringify({ name: `Projet ${i}`, pad: 'x'.repeat(4000) }), createdAt: 1000 + i,
      });
    }
    const to = new MemoryVersionStore();
    const ids = manifestOf(from, 'x').versionIds;
    const first = transferVersions(from, to, { versionIds: ids, chunkSize: 1024, budgetChunks: 5 });
    expect(first.done).toBe(false);
    expect(first.totalChunks).toBeGreaterThan(10);
    expect(to.all()).toHaveLength(0); // rien d'appliqué à moitié
    // « redémarrage » : seul l'état sérialisé survit
    const resumed = transferVersions(from, to, {
      versionIds: ids, chunkSize: 1024, receiverState: first.receiverState,
    });
    expect(resumed.done).toBe(true);
    expect(resumed.sentChunks).toBe(first.totalChunks - 5);
    expect(to.all()).toHaveLength(6);
    expect(resumed.report?.added).toBe(6);
  });

  it('chunk corrompu rejeté, doublon idempotent, hash global vérifié', () => {
    const bytes = new TextEncoder().encode('x'.repeat(5000));
    const chunks = chunkPayload('t1', bytes, 1024);
    const receiver = new ChunkReceiver('t1', chunks.length, sha256Hex(bytes));
    const corrupt = { ...chunks[0]!, data: chunks[0]!.data.slice() };
    corrupt.data[0] = corrupt.data[0]! ^ 0xff;
    expect(receiver.accept(corrupt)).toBe('rejected');
    expect(receiver.accept(chunks[0]!)).toBe('accepted');
    expect(receiver.accept(chunks[0]!)).toBe('duplicate');
    expect(receiver.missing()).toEqual([1, 2, 3, 4]);
    const restored = ChunkReceiver.restore(receiver.serialize());
    expect(restored.missing()).toEqual([1, 2, 3, 4]);
    for (const c of chunks.slice(1)) restored.accept(c);
    expect(restored.assemble()).toEqual(bytes);
  });
});

describe('bundle fichier + politique automatique', () => {
  it('aller-retour bundle, altération détectée, plafond versions', () => {
    const { store } = deviceWithBase();
    const bundle = exportSyncBundle(store, 'xiaomi', 5000);
    const parsed = parseSyncBundle(bundle);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.versions).toHaveLength(1);
    const tampered = bundle.replace('Base', 'Hack');
    expect(parseSyncBundle(tampered).ok).toBe(false);
    expect(parseSyncBundle('{"format":"autre"}').ok).toBe(false);
    expect(parseSyncBundle('pas du json').ok).toBe(false);
  });

  it('zéro geste quand un pair est joignable ; honnête sinon', () => {
    const base = { online: true, peerReachable: true, dirty: true, lastSyncAt: 0, now: 1000 };
    expect(shouldAutoSync(base).sync).toBe(true);
    expect(shouldAutoSync({ ...base, peerReachable: false }).reason).toContain('transport LAN pas encore actif');
    expect(shouldAutoSync({ ...base, online: false }).sync).toBe(false);
    expect(shouldAutoSync({ ...base, dirty: false, lastSyncAt: 1000 }).sync).toBe(false);
    expect(shouldAutoSync({ ...base, dirty: false, lastSyncAt: null }).sync).toBe(true);
    expect(autoSyncRetryDelayMs(1)).toBe(5000);
    expect(autoSyncRetryDelayMs(20)).toBe(300000);
  });
});

// ---------------------------------------------------------- IndexedDB factice
class FakeRequest {
  result: unknown = undefined;
  error: Error | null = null;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onupgradeneeded: (() => void) | null = null;
  onblocked: (() => void) | null = null;
}
class FakeTx {
  oncomplete: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  error: Error | null = null;
  private pending = 0;
  private finished = false;
  constructor(private database: FakeDatabase) {}
  objectStore(name: string): FakeStore { return new FakeStore(this, this.database.storeData(name)); }
  enqueue(work: () => void): void {
    this.pending += 1;
    queueMicrotask(() => {
      work();
      this.pending -= 1;
      if (this.pending === 0 && !this.finished) {
        this.finished = true;
        queueMicrotask(() => this.oncomplete?.());
      }
    });
  }
  abort(): void { this.onabort?.(); }
}
class FakeStore {
  constructor(private tx: FakeTx, private data: Map<string, unknown>) {}
  private request(result: () => unknown): FakeRequest {
    const req = new FakeRequest();
    this.tx.enqueue(() => { req.result = result(); req.onsuccess?.(); });
    return req;
  }
  put(value: { id: string }): FakeRequest { return this.request(() => { this.data.set(value.id, value); return value.id; }); }
  get(id: string): FakeRequest { return this.request(() => this.data.get(id)); }
  delete(id: string): FakeRequest { return this.request(() => { this.data.delete(id); return undefined; }); }
  getAll(): FakeRequest { return this.request(() => [...this.data.values()]); }
  getAllKeys(): FakeRequest { return this.request(() => [...this.data.keys()]); }
  openCursor(): FakeRequest {
    const req = new FakeRequest();
    const values = [...this.data.values()];
    let index = 0;
    const step = () => {
      this.tx.enqueue(() => {
        req.result = index < values.length
          ? { value: values[index], continue: () => { index += 1; step(); } }
          : null;
        req.onsuccess?.();
      });
    };
    step();
    return req;
  }
}
class FakeDatabase {
  onversionchange: (() => void) | null = null;
  onclose: (() => void) | null = null;
  private stores = new Map<string, Map<string, unknown>>();
  readonly objectStoreNames = { contains: (name: string) => this.stores.has(name) };
  createObjectStore(name: string): void { this.stores.set(name, new Map()); }
  storeData(name: string): Map<string, unknown> {
    let data = this.stores.get(name);
    if (!data) { data = new Map(); this.stores.set(name, data); }
    return data;
  }
  transaction(): FakeTx { return new FakeTx(this); }
  close(): void { this.onclose?.(); }
}
class FakeIndexedDb {
  database = new FakeDatabase();
  open(): FakeRequest {
    const req = new FakeRequest();
    queueMicrotask(() => {
      req.result = this.database;
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  }
}

const project = (id: string, name: string, updatedAt = 1) =>
  ({ version: 1, id, name, bpm: 120, updatedAt, tracks: [], patterns: [], library: [] }) as never;

describe('IndexedDB : historique automatique, bundle Xiaomi ↔ PC, restauration', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  async function freshDb(fake: FakeIndexedDb) {
    vi.resetModules();
    vi.stubGlobal('indexedDB', fake);
    return (await import('../src/state/db')).db;
  }

  it('chaque snapshot entre dans l’historique ; throttle entre snapshots', async () => {
    const db = await freshDb(new FakeIndexedDb());
    await db.saveProject(project('p1', 'Un', 1), { snapshot: true });
    await db.saveProject(project('p1', 'Deux', 2)); // throttle 30 s : pas de version
    await db.saveProject(project('p1', 'Trois', 3), { snapshot: true });
    const versions = await db.listProjectVersions('p1');
    expect(versions.map((v) => JSON.parse(v.payload!).name)).toEqual(['Un', 'Trois']);
    expect(versions[1]!.parents).toEqual([versions[0]!.id]);
    expect(versions.every(verifyVersion)).toBe(true);
    // restauration : nouvelle version, projet courant restauré
    const restored = await db.restoreProjectVersion('p1', versions[0]!.id);
    expect(restored.name).toBe('Un');
    expect((await db.loadProject('p1'))?.name).toBe('Un');
    expect(await db.listProjectVersions('p1')).toHaveLength(3);
  });

  it('bundle exporté sur « Xiaomi », fusionné sur « PC » : projet + sample, idempotent, conflit conservé', async () => {
    const xiaomiFake = new FakeIndexedDb();
    const xiaomi = await freshDb(xiaomiFake);
    await xiaomi.saveProject(project('p1', 'Morceau Xiaomi', 1), { snapshot: true });
    const sr = 44100;
    const ch = new Float32Array(sr / 10).map((_, i) => 0.3 * Math.sin(i / 10));
    await xiaomi.saveSample(
      { id: 's1', name: 'Kick', sampleRate: sr, duration: 0.1, channels: 1, source: 'import', createdAt: 10 } as never,
      { sampleRate: sr, channels: [ch] },
    );
    const bundle = await xiaomi.exportSyncBundle();

    const pc = await freshDb(new FakeIndexedDb());
    const first = await pc.importSyncBundle(bundle);
    expect(first.appliedProjects).toEqual(['p1']);
    expect(first.appliedSamples).toBe(1);
    expect((await pc.loadProject('p1'))?.name).toBe('Morceau Xiaomi');
    expect((await pc.loadSample('s1'))?.meta.name).toBe('Kick');
    const again = await pc.importSyncBundle(bundle);
    expect(again.report.added).toBe(0);
    expect(again.appliedProjects).toEqual([]);

    // édition concurrente des deux côtés depuis la même base
    await pc.saveProject(project('p1', 'Édité PC', 2), { snapshot: true });
    const xiaomi2 = await freshDb(xiaomiFake);
    await xiaomi2.loadProject('p1'); // base de révision, comme à l'ouverture dans l'app
    await xiaomi2.saveProject(project('p1', 'Édité Xiaomi', 3), { snapshot: true });
    const bundle2 = await xiaomi2.exportSyncBundle();
    const merged = await pc.importSyncBundle(bundle2);
    expect(merged.report.conflicts).toContain('p1');
    const names = (await pc.listProjectVersions('p1'))
      .filter((v) => v.payload).map((v) => JSON.parse(v.payload!).name);
    expect(names).toContain('Édité PC');
    expect(names).toContain('Édité Xiaomi'); // rien perdu
  });

  it('suppression = tombstone propagée par bundle, historique conservé', async () => {
    const fakeA = new FakeIndexedDb();
    const a = await freshDb(fakeA);
    await a.saveProject(project('p1', 'À supprimer', 1), { snapshot: true });
    const bundleBefore = await a.exportSyncBundle();
    const b = await freshDb(new FakeIndexedDb());
    await b.importSyncBundle(bundleBefore);
    expect((await b.loadProject('p1'))?.name).toBe('À supprimer');

    const a2 = await freshDb(fakeA);
    await a2.deleteProject('p1');
    expect(await a2.loadProject('p1')).toBeUndefined();
    const bundleAfter = await a2.exportSyncBundle();
    const result = await b.importSyncBundle(bundleAfter);
    expect(result.deletedProjects).toEqual(['p1']);
    expect(await b.loadProject('p1')).toBeUndefined();
    // réimporter l'ancien bundle ne ressuscite pas
    await b.importSyncBundle(bundleBefore);
    expect(await b.loadProject('p1')).toBeUndefined();
    expect((await b.listProjectVersions('p1')).some((v) => v.deleted)).toBe(true);
  });
});
