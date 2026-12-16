// Fermeture vague 5B : multi-onglet projet BeatCrew (P1-2), adoption et
// restauration CrewOS sous verrou (P2-1/P2-2), seed conditionnel, état
// plugin par piste + CC attachées, quota réservé dès la tentative.
// La fausse IndexedDB sérialise les transactions comme la vraie
// (readwrite sur les mêmes magasins : jamais entrelacées).
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newProject } from '../src/core/project';
import { instantiatePlugin } from '../src/audio/plugins/internalSuite';
import {
  WorkspacePersistence, createFullBackup, memoryBackend, parseStoredWorkspace,
  restoreFullBackup, type KvBackend,
} from '../src/crewos/core/persistence';
import { createInitialState, type Action } from '../src/crewos/core/workspace';
import type { WorkspaceState } from '../src/crewos/core/types';
import { tasteArtistsForPlan } from '../src/integration/studio-os';
import { reserveSharedFreeQuota, FREE_QUOTA_KEY } from '../src/integration/free-quota-ledger';
import { runFreeProviderChat } from '../src/integration/free-provider-gateway';
import { applyMidiCcToAttached, pluginStateKey } from '../src/unified/internal-plugins-state';
import {
  buildCandidates, defaultCandidateConfigs, runFreeChatFromSettings,
} from '../src/ui/views/free-provider-ui';

/* ---------------- fausse IndexedDB, transactions sérialisées ---------------- */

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
  private gate: Promise<void>;
  private release!: () => void;
  constructor(private database: FakeDatabase) {
    // Comme IndexedDB : les transactions readwrite se sérialisent.
    this.gate = database.txTail;
    database.txTail = new Promise<void>((r) => { this.release = r; });
  }
  objectStore(name: string): FakeStore {
    return new FakeStore(this, this.database.storeData(name));
  }
  enqueue(work: () => void): void {
    this.pending += 1;
    void this.gate.then(() => queueMicrotask(() => {
      work();
      this.pending -= 1;
      if (this.pending === 0) {
        queueMicrotask(() => {
          this.oncomplete?.();
          this.release();
        });
      }
    }));
  }
  abort(): void {
    this.onabort?.();
    this.release();
  }
}

class FakeStore {
  constructor(private tx: FakeTx, private data: Map<string, unknown>) {}
  private request(result: () => unknown): FakeRequest {
    const req = new FakeRequest();
    this.tx.enqueue(() => {
      req.result = result();
      req.onsuccess?.();
    });
    return req;
  }
  put(value: { id: string }): FakeRequest {
    return this.request(() => { this.data.set(value.id, value); return value.id; });
  }
  get(id: string): FakeRequest {
    return this.request(() => this.data.get(id));
  }
  delete(id: string): FakeRequest {
    return this.request(() => { this.data.delete(id); return undefined; });
  }
  getAll(): FakeRequest {
    return this.request(() => [...this.data.values()]);
  }
  getAllKeys(): FakeRequest {
    return this.request(() => [...this.data.keys()]);
  }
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
  txTail: Promise<void> = Promise.resolve();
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

const proj = (id: string, name: string, updatedAt = 1) =>
  ({ version: 1, id, name, bpm: 120, updatedAt, tracks: [], patterns: [], library: [] }) as never;

describe('P1-2 projet BeatCrew multi-onglet', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  async function freshDb(fake: FakeIndexedDb) {
    vi.resetModules();
    vi.stubGlobal('indexedDB', fake);
    return import('../src/state/db');
  }

  it('onglet périmé refusé : current/previous intacts, version conservée en slot conflit récupérable', async () => {
    const fake = new FakeIndexedDb();
    const { db, ProjectConflictError } = await freshDb(fake);
    // Onglet A crée (rév. 1), onglet B charge sur cette base, A avance (rév. 2).
    await db.saveProject(proj('p1', 'Base', 1), { baseRevision: null, writerId: 'tab-a' });
    await db.saveProject(proj('p1', 'A plus récent', 2), { baseRevision: 1, writerId: 'tab-a' });
    // B, basé sur la rév. 1, tente d'écraser (flush pagehide compris).
    await expect(db.saveProject(proj('p1', 'B périmé', 3), { baseRevision: 1, writerId: 'tab-b' }))
      .rejects.toBeInstanceOf(ProjectConflictError);
    expect((await db.loadProject('p1'))?.name).toBe('A plus récent');
    const raw = fake.database.storeData('projects').get('p1') as {
      current: { revision: number; writerId?: string; project: { name: string } };
      previous: { project: { name: string } } | null;
      conflict: { writerId?: string; project: { name: string } } | null;
    };
    expect(raw.current).toMatchObject({ revision: 2, writerId: 'tab-a' });
    expect(raw.previous?.project.name).toBe('Base'); // pas roté par B
    expect(raw.conflict?.project.name).toBe('B périmé');
    expect(raw.conflict?.writerId).toBe('tab-b');
    // Récupérable + signalé dans la liste, effaçable après récupération.
    const readConflict = await db.loadProjectConflict('p1');
    expect(readConflict?.project.name).toBe('B périmé');
    const infos = await db.listProjects();
    expect(infos[0]?.conflict?.writerId).toBe('tab-b');
    expect(await db.clearProjectConflict('p1', {
      writerId: readConflict!.writerId, savedAt: readConflict!.savedAt,
      baseRevision: readConflict!.baseRevision,
    })).toBe(true);
    expect(await db.loadProjectConflict('p1')).toBeNull();
    expect((await db.loadProject('p1'))?.name).toBe('A plus récent');
  });

  it('deux writers concurrents sur la même base : un seul commit, l’autre en conflit (transaction atomique)', async () => {
    const fake = new FakeIndexedDb();
    const { db } = await freshDb(fake);
    await db.saveProject(proj('p1', 'Base', 1), { baseRevision: null, writerId: 'tab-a' });
    const results = await Promise.allSettled([
      db.saveProject(proj('p1', 'A concurrent', 2), { baseRevision: 1, writerId: 'tab-a' }),
      db.saveProject(proj('p1', 'B concurrent', 2), { baseRevision: 1, writerId: 'tab-b' }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    const current = (await db.loadProject('p1'))?.name;
    const conflict = (await db.loadProjectConflict('p1'))?.project.name;
    expect([current, conflict].sort()).toEqual(['A concurrent', 'B concurrent']);
  });

  it('flush inchangé : aucune rotation ; samples d’un onglet périmé jamais écrits', async () => {
    const fake = new FakeIndexedDb();
    const { db } = await freshDb(fake);
    await db.saveProject(proj('p1', 'Base', 1), { baseRevision: null, writerId: 'tab-a' });
    await db.saveProject(proj('p1', 'Récent', 2), { baseRevision: 1, writerId: 'tab-a' });
    // Onglet propre mais périmé qui flush son état inchangé par rapport à
    // SA base… ici contenu identique au slot : no-op, previous intact.
    const again = await db.saveProject(proj('p1', 'Récent', 2), { baseRevision: 1, writerId: 'tab-b' });
    expect(again).toMatchObject({ revision: 2, unchanged: true });
    const raw = fake.database.storeData('projects').get('p1') as {
      previous: { project: { name: string } } | null;
    };
    expect(raw.previous?.project.name).toBe('Base');
    // Conflit avec samples : ni projet ni sample de l'onglet périmé.
    const meta = { id: 's-b', name: 'kick-b', sampleRate: 44100, duration: 1, channels: 1, source: 'import', createdAt: 0 } as never;
    await expect(db.saveProjectAndSamples(proj('p1', 'B périmé', 3), [
      { meta, data: { sampleRate: 44100, channels: [new Float32Array([0.5])] } },
    ], { baseRevision: 1, writerId: 'tab-b' })).rejects.toThrow(/multi-onglet/);
    expect(await db.listSampleIds()).toEqual([]);
    expect((await db.loadProject('p1'))?.name).toBe('Récent');
  });

  it('projet supprimé dans un autre onglet : pas de résurrection, conflit-seul récupérable', async () => {
    const fake = new FakeIndexedDb();
    const { db } = await freshDb(fake);
    await db.saveProject(proj('p1', 'Base', 1), { baseRevision: null, writerId: 'tab-a' });
    await db.deleteProject('p1');
    await expect(db.saveProject(proj('p1', 'B orphelin', 2), { baseRevision: 1, writerId: 'tab-b' }))
      .rejects.toThrow(/multi-onglet/);
    expect(await db.loadProject('p1')).toBeUndefined();
    const infos = await db.listProjects();
    expect(infos[0]).toMatchObject({ name: 'B orphelin', conflictOnly: true });
    const orphan = await db.loadProjectConflict('p1');
    expect(orphan?.project.name).toBe('B orphelin');
    expect(await db.clearProjectConflict('p1', {
      writerId: orphan!.writerId, savedAt: orphan!.savedAt, baseRevision: orphan!.baseRevision,
    })).toBe(true);
    expect(await db.listProjects()).toEqual([]);
  });
});

/* ---------------- CrewOS : adoption + restauration sous verrou ---------------- */

function stateWithNote(title: string): WorkspaceState {
  const state = createInitialState();
  state.notes = [{
    id: 'note-1', title, body: 'corps', tags: [], sourceApp: 'mindcrew',
    createdAt: 1, updatedAt: 1,
  }];
  return state;
}

function sharedMutex() {
  let tail: Promise<void> = Promise.resolve();
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    let release!: () => void;
    const prev = tail;
    tail = new Promise<void>((r) => { release = r; });
    await prev;
    try { return await fn(); } finally { release(); }
  };
}

describe('P2-1 adoption multi-onglet CrewOS', () => {
  it('propre : adoption, base avancée, sauvegarde ensuite possible', async () => {
    const backend = memoryBackend();
    const tabA = new WorkspacePersistence(backend, { writerId: 'tab-a', broadcast: false });
    const tabB = new WorkspacePersistence(backend, { writerId: 'tab-b', broadcast: false });
    await tabA.load();
    await tabA.save(stateWithNote('Base'));
    await tabB.load();
    await tabA.save(stateWithNote('A plus récent'));
    const adopted = await tabB.adoptExternalIfClean(() => true);
    expect(adopted?.notes[0]?.title).toBe('A plus récent');
    expect(tabB.revision).toBe(tabA.revision);
    expect(await tabB.save(stateWithNote('B reparti de A'))).toBe(true);
  });

  it('modification pendant le chargement async : adoption refusée, base NON avancée, local en conflit pas en écrasement', async () => {
    const backend = memoryBackend();
    const tabA = new WorkspacePersistence(backend, { writerId: 'tab-a', broadcast: false });
    const tabB = new WorkspacePersistence(backend, { writerId: 'tab-b', broadcast: false });
    await tabA.load();
    await tabA.save(stateWithNote('Base'));
    await tabB.load();
    const baseBefore = tabB.revision;
    await tabA.save(stateWithNote('A plus récent'));
    // Propre au signal, modifié pendant la lecture (2e contrôle).
    let checks = 0;
    const adopted = await tabB.adoptExternalIfClean(() => ++checks === 1);
    expect(adopted).toBeNull();
    expect(tabB.revision).toBe(baseBefore);
    expect(tabB.getStatus().phase).toBe('conflict');
    // La sauvegarde locale suivante ne passe pas la garde : conflit conservé.
    expect(await tabB.save(stateWithNote('B modifié pendant adoption'))).toBe(false);
    const current = parseStoredWorkspace(backend.dump().get('workspace:current') ?? '');
    expect(current.ok && current.state.notes[0]?.title).toBe('A plus récent');
    expect((await tabB.loadConflict())?.notes[0]?.title).toBe('B modifié pendant adoption');
  });

  it('store.tsx : revérification avant dispatch sync + undo purgé à l’adoption', () => {
    const src = readFileSync(new URL('../src/crewos/core/store.tsx', import.meta.url), 'utf8');
    expect(src).toContain('adoptExternalIfClean');
    expect(src).toContain('editSeqRef.current === seqAtStart');
    // Purge undo dans le handler d'adoption et pour workspace/sync manuel.
    expect(src.match(/setPast\(\[\]\)/g)?.length).toBeGreaterThanOrEqual(2);
    const action: Action = { type: 'workspace/sync', state: stateWithNote('x') };
    expect(action.type).toBe('workspace/sync');
  });
});

describe('P2-2 restauration/snapshot CrewOS sous verrou', () => {
  function slowBackend(inner: KvBackend, marker: string, delayMs = 40): KvBackend {
    return {
      ...inner,
      putMany: async (entries) => {
        if (entries.some(([, v]) => v.includes(marker))) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
        return inner.putMany(entries);
      },
    };
  }

  it('restoreFullBackup attend le verrou, revérifie, refuse par-dessus l’écriture en cours d’un autre onglet', async () => {
    const inner = memoryBackend();
    const lock = sharedMutex();
    const backend = slowBackend(inner, 'A plus récent');
    const tabA = new WorkspacePersistence(backend, { writerId: 'tab-a', broadcast: false, lock });
    const tabB = new WorkspacePersistence(backend, { writerId: 'tab-b', broadcast: false, lock });
    await tabA.load();
    await tabA.save(stateWithNote('Base'));
    await tabB.load();
    const backup = await createFullBackup(stateWithNote('Backup'), async () => null);
    // A sauvegarde (lent, verrou tenu) pendant que B lance sa restauration.
    const savingA = tabA.save(stateWithNote('A plus récent'));
    const restoringB = restoreFullBackup(backup.json, {
      currentState: stateWithNote('Base'),
      persistence: tabB,
      putBlobFn: async () => undefined,
    });
    expect(await savingA).toBe(true);
    const result = await restoringB;
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/autre onglet/);
    const current = parseStoredWorkspace(inner.dump().get('workspace:current') ?? '');
    expect(current.ok && current.state.notes[0]?.title).toBe('A plus récent');
    expect(await tabB.loadPreRestore()).toBeNull(); // aucun snapshot écrasé
  });

  it('snapshotPreRestore sous verrou : refusé après l’écriture d’un autre onglet, previous intact', async () => {
    const inner = memoryBackend();
    const lock = sharedMutex();
    const backend = slowBackend(inner, 'A plus récent');
    const tabA = new WorkspacePersistence(backend, { writerId: 'tab-a', broadcast: false, lock });
    const tabB = new WorkspacePersistence(backend, { writerId: 'tab-b', broadcast: false, lock });
    await tabA.load();
    await tabA.save(stateWithNote('Base'));
    await tabB.load();
    const savingA = tabA.save(stateWithNote('A plus récent'));
    const snapshotB = tabB.snapshotPreRestore(stateWithNote('Base'));
    expect(await savingA).toBe(true);
    await expect(snapshotB).rejects.toThrow(/autre onglet/);
    expect(await tabB.loadPreRestore()).toBeNull();
    const previous = parseStoredWorkspace(inner.dump().get('workspace:previous') ?? '');
    expect(previous.ok && previous.state.notes[0]?.title).toBe('Base');
  });
});

/* ---------------- cœur (a)(c)(d) ---------------- */

describe('P2 cœur : seed, plugins, quota', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('(a) seed seulement si profil réel ; boucle autonome alignée sur le plan', () => {
    expect(tasteArtistsForPlan(null)).toEqual([]);
    expect(tasteArtistsForPlan(undefined)).toEqual([]);
    expect(tasteArtistsForPlan({ artists: [{ name: 'Artiste Réel', count: 3 }] })).toEqual(['Artiste Réel']);
    const src = readFileSync(new URL('../src/ui/views/StudioOSView.tsx', import.meta.url), 'utf8');
    expect(src).not.toContain('tasteArtists: SPOTIFY_TASTE_SEED');
    expect(src.match(/tasteArtists: tasteArtistsForPlan\(spotifyProfile\)/g)).toHaveLength(2);
  });

  it('(c) état plugin clé par piste ; CC pilote toutes les instances attachées', () => {
    expect(pluginStateKey('track-a', 'reverb')).not.toBe(pluginStateKey('track-b', 'reverb'));
    expect(pluginStateKey(null, 'reverb')).toBe('master:reverb');
    const project = newProject('cc');
    const gateA = { ...instantiatePlugin('gate'), midiLearn: { threshold: 74 } };
    const gateB = { ...instantiatePlugin('gate'), midiLearn: { threshold: 74 } };
    const master = { ...instantiatePlugin('deesser'), midiLearn: { freq: 74 } };
    const untouched = instantiatePlugin('reverb');
    project.tracks[0]!.plugins = [gateA, untouched];
    project.tracks[1]!.plugins = [gateB];
    project.masterPlugins = [master];
    const result = applyMidiCcToAttached(project, 74, 127);
    expect(result?.driven).toHaveLength(3);
    expect(result?.project.tracks[0]?.plugins?.[0]?.params.threshold)
      .toBeGreaterThan(gateA.params.threshold!);
    expect(result?.project.tracks[1]?.plugins?.[0]?.params.threshold)
      .toBeGreaterThan(gateB.params.threshold!);
    expect(result?.project.masterPlugins?.[0]?.params.freq).toBeGreaterThan(master.params.freq!);
    expect(result?.project.tracks[0]?.plugins?.[1]).toBe(untouched);
    expect(applyMidiCcToAttached(project, 99, 64)).toBeNull();
  });

  function stubLocalStorage() {
    const map = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      key: (i: number) => [...map.keys()][i] ?? null,
      get length() { return map.size; },
    });
    return map;
  }

  it('(d) réservations parallèles quotaLeft=1 : une seule passe, persistée dès la tentative', async () => {
    const map = stubLocalStorage();
    const future = new Date(Date.now() + 86_400_000).toISOString();
    map.set(FREE_QUOTA_KEY, JSON.stringify([{ providerId: 'groq', left: 1, resetAt: future }]));
    const [r1, r2] = await Promise.all([
      reserveSharedFreeQuota('groq'),
      reserveSharedFreeQuota('groq'),
    ]);
    expect([r1.allowed, r2.allowed].sort()).toEqual([false, true]);
    const stored = JSON.parse(map.get(FREE_QUOTA_KEY) ?? '[]') as Array<{ left: number }>;
    expect(stored[0]?.left).toBe(0);
  });

  it('(d) gateway : réservation refusée = aucun fetch ; tentative envoyée échouée = sent + quota consommé', async () => {
    let fetches = 0;
    const refused = await runFreeProviderChat({
      candidates: [{ providerId: 'groq', model: 'm', keyRef: 'keyref://groq', quotaLeft: 1 }],
      messages: [{ role: 'user', content: 'x' }],
      sensitivity: 'public', consentCloud: true, budgetEur: 0, purpose: 'prototype',
      resolveKeyRef: () => 'k',
      reserveQuota: async () => false,
      localFallback: () => 'local',
      fetchFn: async () => { fetches++; throw new Error('ne doit pas partir'); },
    });
    expect(fetches).toBe(0);
    expect(refused.provenance).toBe('local');
    expect(refused.attempts[0]?.detail).toMatch(/réservation refusée/);

    const failed = await runFreeProviderChat({
      candidates: [{ providerId: 'groq', model: 'm', keyRef: 'keyref://groq', quotaLeft: 1 }],
      messages: [{ role: 'user', content: 'x' }],
      sensitivity: 'public', consentCloud: true, budgetEur: 0, purpose: 'prototype',
      resolveKeyRef: () => 'k',
      reserveQuota: async () => true,
      localFallback: () => 'local',
      fetchFn: async () => new Response('quota', { status: 429 }),
    });
    expect(failed.attempts[0]?.sent).toBe(true);
  });

  it('(d) réglages : deux envois parallèles quotaLeft=1, un seul fetch, registre à 0 même après échec', async () => {
    stubLocalStorage();
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const configs = defaultCandidateConfigs().map((c) => (
      c.providerId === 'groq' ? { ...c, enabled: true, model: 'llama-3.3-70b-versatile' } : c
    ));
    expect(buildCandidates(configs, [{ providerId: 'groq', left: 1, resetAt: future }]).candidates)
      .toHaveLength(1);
    const ledger = [{ providerId: 'groq', left: 1, resetAt: future }];
    let fetches = 0;
    const fetchFn = async () => {
      fetches++;
      await new Promise((r) => setTimeout(r, 20));
      return new Response(JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        choices: [{ message: { content: 'ok' } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const send = () => runFreeChatFromSettings({
      configs, ledger, prompt: 'idée non sensible', sensitivity: 'public',
      consentCloud: true, purpose: 'prototype',
      existingAiKey: { provider: 'groq', key: 'cle-test' }, fetchFn,
    });
    const results = await Promise.allSettled([send(), send()]);
    expect(fetches).toBe(1);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(ledger[0]?.left).toBe(0);
  });
});
