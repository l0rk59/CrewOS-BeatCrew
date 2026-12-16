// Fermeture données vague 4 : projet BeatCrew atomique A/B + checksum +
// anti-downgrade, choix Android allowBackup explicite, SecureStore commit.
// La fausse IndexedDB est minimale : elle exécute les requêtes en
// microtâches et ne résout la transaction qu'après la dernière requête.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
  objectStore(name: string): FakeStore {
    return new FakeStore(this, this.database.storeData(name));
  }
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
  abort(): void {
    this.onabort?.();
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
    return this.request(() => {
      this.data.set(value.id, value);
      return value.id;
    });
  }
  get(id: string): FakeRequest {
    return this.request(() => this.data.get(id));
  }
  delete(id: string): FakeRequest {
    return this.request(() => {
      this.data.delete(id);
      return undefined;
    });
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
  private stores = new Map<string, Map<string, unknown>>();
  readonly objectStoreNames = { contains: (name: string) => this.stores.has(name) };
  createObjectStore(name: string): void {
    this.stores.set(name, new Map());
  }
  storeData(name: string): Map<string, unknown> {
    let data = this.stores.get(name);
    if (!data) {
      data = new Map();
      this.stores.set(name, data);
    }
    return data;
  }
  transaction(): FakeTx {
    return new FakeTx(this);
  }
  close(): void {
    this.onclose?.();
  }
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

describe('projet BeatCrew : enveloppe A/B, checksum, anti-downgrade', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function freshDb(fake: FakeIndexedDb) {
    vi.resetModules();
    vi.stubGlobal('indexedDB', fake);
    return (await import('../src/state/db')).db;
  }

  it('round-trip enveloppe, rotation previous, liste déballée', async () => {
    const fake = new FakeIndexedDb();
    const db = await freshDb(fake);
    await db.saveProject(project('p1', 'Un', 1));
    await db.saveProject(project('p1', 'Deux', 2));
    expect((await db.loadProject('p1'))?.name).toBe('Deux');
    expect((await db.listProjects()).map((p) => p.name)).toEqual(['Deux']);
    const all = await db.listAllProjects() as Array<{ name: string }>;
    expect(all.map((p) => p.name)).toEqual(['Deux']);
    const raw = fake.database.storeData('projects').get('p1') as {
      format: string; current: { revision: number; project: { name: string } };
      previous: { project: { name: string } } | null;
    };
    expect(raw.format).toBe('beatcrew-project');
    expect(raw.current.revision).toBe(2);
    expect(raw.previous?.project.name).toBe('Un');
  });

  it('slot courant corrompu : repli sur le slot précédent', async () => {
    const fake = new FakeIndexedDb();
    const db = await freshDb(fake);
    await db.saveProject(project('p1', 'Bon', 1));
    await db.saveProject(project('p1', 'Récent', 2));
    const raw = fake.database.storeData('projects').get('p1') as {
      current: { project: { name: string } };
    };
    raw.current.project.name = 'Altéré'; // checksum ne correspond plus
    expect((await db.loadProject('p1'))?.name).toBe('Bon');
    expect((await db.listProjects()).map((p) => p.name)).toEqual(['Bon']);
    // La sauvegarde suivante conserve le précédent valide, pas la corruption.
    await db.saveProject(project('p1', 'Reparti', 3));
    const after = fake.database.storeData('projects').get('p1') as {
      previous: { project: { name: string } } | null;
    };
    expect(after.previous?.project.name).toBe('Bon');
    expect((await db.loadProject('p1'))?.name).toBe('Reparti');
  });

  it('ancien projet nu legacy : lu tel quel, migré à la sauvegarde', async () => {
    const fake = new FakeIndexedDb();
    const db = await freshDb(fake);
    fake.database.storeData('projects').set('p1', project('p1', 'Legacy', 1));
    expect((await db.loadProject('p1'))?.name).toBe('Legacy');
    await db.saveProject(project('p1', 'Migré', 2));
    const raw = fake.database.storeData('projects').get('p1') as {
      format: string; previous: { project: { name: string } } | null;
    };
    expect(raw.format).toBe('beatcrew-project');
    expect(raw.previous?.project.name).toBe('Legacy');
  });

  it('projet d’une version future : lecture et écrasement refusés, listé, samples protégés', async () => {
    const fake = new FakeIndexedDb();
    const db = await freshDb(fake);
    fake.database.storeData('projects').set('p1', { ...(project('p1', 'Futur', 9) as object), version: 99 });
    await expect(db.loadProject('p1')).rejects.toThrow(/version 99/);
    await expect(db.saveProject(project('p1', 'Écrasement', 10))).rejects.toThrow(/version 99/);
    // Toujours là, intact, et visible dans la liste.
    expect((await db.listProjects()).map((p) => p.name)).toEqual(['Futur']);
    const stored = fake.database.storeData('projects').get('p1') as { name: string; version: number };
    expect(stored).toMatchObject({ name: 'Futur', version: 99 });
    // listAllProjects le signale illisible : la purge des samples ne touche à rien.
    const all = await db.listAllProjects() as Array<Record<string, unknown>>;
    expect(all[0]).toEqual({ __beatcrewUnreadableProject: true });
  });

  it('projet + samples écrits ensemble (une transaction)', async () => {
    const fake = new FakeIndexedDb();
    const db = await freshDb(fake);
    const meta = { id: 's1', name: 'kick', sampleRate: 44100, duration: 1, channels: 1, source: 'import', createdAt: 0 } as never;
    await db.saveProjectAndSamples(project('p1', 'Atomique', 1), [
      { meta, data: { sampleRate: 44100, channels: [new Float32Array([0.5])] } },
    ]);
    expect((await db.loadProject('p1'))?.name).toBe('Atomique');
    expect(await db.listSampleIds()).toEqual(['s1']);
  });
});

describe('Android : choix allowBackup explicite et exclusions', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

  it('IndexedDB inclus par choix documenté ; Local/Session Storage et clé API exclus partout', () => {
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    expect(manifest).toContain('android:allowBackup="true"');
    expect(manifest).toContain('@xml/data_extraction_rules');
    expect(manifest).toContain('@xml/backup_rules');
    for (const file of [
      'android/app/src/main/res/xml/backup_rules.xml',
      'android/app/src/main/res/xml/data_extraction_rules.xml',
    ]) {
      const xml = read(file);
      expect(xml).toContain('app_webview/Default/Local Storage/');
      expect(xml).toContain('app_webview/Default/Session Storage/');
      expect(xml).toContain('beatcrew.secure.xml');
      // Aucune exclusion d'IndexedDB : l'inclusion est le choix explicite.
      expect(xml).not.toMatch(/<exclude[^>]*IndexedDB/);
    }
    const rules = read('android/app/src/main/res/xml/data_extraction_rules.xml');
    expect(rules).toContain('<cloud-backup>');
    expect(rules).toContain('<device-transfer>');
    // Le choix est dit à l'utilisateur dans les réglages.
    const settings = read('src/ui/views/SettingsView.tsx');
    expect(settings).toContain('Sauvegarde Android (choix explicite)');
    expect(settings).toContain('IndexedDB');
    expect(settings).toMatch(/clé API.*réglages.*session|session.*n’y sont jamais/s);
  });

  it('SecureStore : commit() synchrone et succès honnête (pas d’apply optimiste)', () => {
    const java = read('android/app/src/main/java/app/beatcrew/studio/SecureStorePlugin.java');
    expect(java).not.toContain('.apply()');
    expect(java).toContain('.commit()');
    expect(java).toContain('ret.put("value", committed)');
  });
});
