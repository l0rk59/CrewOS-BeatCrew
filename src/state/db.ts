// Local storage of projects and samples (IndexedDB): works offline on the
// phone and on the PC, nothing leaves the device.
//
// Robustesse (audit R10) : un échec d'ouverture n'est pas mis en cache (le
// prochain accès réessaie), les écritures ne se résolvent que sur
// tx.oncomplete — le succès de la requête ne garantit pas que la transaction
// a été commise —, une montée de version demandée par un autre onglet ferme
// proprement cette connexion (onversionchange) au lieu de la bloquer, et un
// blocage d'ouverture (onblocked) est signalé plutôt que silencieux.

import type { AudioData, Project, SampleMeta } from '../core/types';

const DB_NAME = 'beatcrew';
// 2: SoundFont banks (their bytes apart from their description, so listing them stays light)
const VERSION = 2;

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('samples')) db.createObjectStore('samples', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('banks')) db.createObjectStore('banks', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('bankinfo')) db.createObjectStore('bankinfo', { keyPath: 'id' });
      };
      req.onblocked = () => {
        // Un autre onglet (ou une ancienne version de l'app) tient la base :
        // la demande reste en attente et aboutira dès qu'il la libérera.
        // Le dire, plutôt que de laisser l'utilisateur devant un silence.
        console.warn('IndexedDB bloqué : un autre onglet BeatCrew tient la base de données, en attente de sa libération.');
      };
      req.onsuccess = () => {
        const db = req.result;
        // Un autre onglet veut monter de version : fermer cette connexion
        // pour ne pas le bloquer, le prochain accès rouvrira la base.
        db.onversionchange = () => {
          db.close();
          if (dbPromise === promise) dbPromise = null;
        };
        db.onclose = () => {
          if (dbPromise === promise) dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error ?? new Error('Ouverture d’IndexedDB impossible'));
    });
    dbPromise = promise;
    // Un échec transitoire ne condamne pas la persistance pour toute la
    // session : on oublie la promesse rejetée, le prochain accès réessaiera.
    promise.catch(() => {
      if (dbPromise === promise) dbPromise = null;
    });
  }
  return dbPromise;
}

/**
 * Exécute `fn` dans une transaction et ne se résout que sur tx.oncomplete,
 * avec le résultat de la requête renvoyée par `fn` (undefined si `fn` lance
 * plusieurs requêtes, comme une suppression en lot). Un échec de requête,
 * de transaction ou un abandon rejette la promesse.
 */
function tx<T>(
  stores: string | string[],
  mode: IDBTransactionMode,
  fn: (t: IDBTransaction) => IDBRequest<T> | undefined,
): Promise<T> {
  return open().then(
    (database) =>
      new Promise<T>((resolve, reject) => {
        let result: T;
        let settled = false;
        const fail = (e: unknown) => {
          if (!settled) {
            settled = true;
            reject(e instanceof Error ? e : new Error(String(e)));
          }
        };
        let t: IDBTransaction;
        try {
          t = database.transaction(stores, mode);
        } catch (e) {
          fail(e);
          return;
        }
        t.oncomplete = () => {
          if (!settled) {
            settled = true;
            resolve(result);
          }
        };
        t.onerror = () => fail(t.error ?? new Error('Transaction IndexedDB en échec'));
        t.onabort = () => fail(t.error ?? new Error('Transaction IndexedDB abandonnée'));
        try {
          const req = fn(t);
          if (req) {
            req.onsuccess = () => {
              result = req.result;
            };
            req.onerror = () => fail(req.error ?? new Error('Requête IndexedDB en échec'));
          }
        } catch (e) {
          fail(e);
          try {
            t.abort();
          } catch {
            /* transaction déjà terminée */
          }
        }
      }),
  );
}

function one<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return tx<T>(store, mode, (t) => fn(t.objectStore(store)));
}

export interface ProjectInfo {
  id: string;
  name: string;
  genre?: string;
  bpm: number;
  updatedAt: number;
}

export interface StoredSample {
  id: string;
  meta: SampleMeta;
  sampleRate: number;
  channels: Float32Array[];
}

/** What is shown of an imported SoundFont bank. */
export interface BankInfo {
  id: string;
  name: string;
  copyright: string;
  /** bytes of the file */
  size: number;
  compressed: boolean;
  presets: Array<{ name: string; bank: number; program: number }>;
  importedAt: number;
}

export const db = {
  available(): boolean {
    return typeof indexedDB !== 'undefined';
  },
  saveProject(p: Project): Promise<IDBValidKey> {
    return one('projects', 'readwrite', (s) => s.put(p));
  },
  loadProject(id: string): Promise<Project | undefined> {
    return one('projects', 'readonly', (s) => s.get(id) as IDBRequest<Project | undefined>);
  },
  deleteProject(id: string): Promise<undefined> {
    return one('projects', 'readwrite', (s) => s.delete(id) as IDBRequest<undefined>);
  },
  async listProjects(): Promise<ProjectInfo[]> {
    // Curseur plutôt que getAll : on ne garde que les champs affichés, pas
    // tous les projets entiers en mémoire (audit R10).
    const infos: ProjectInfo[] = [];
    await tx<undefined>('projects', 'readonly', (t) => {
      const req = t.objectStore('projects').openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const p = cursor.value as Project;
        infos.push({ id: p.id, name: p.name, genre: p.genre, bpm: p.bpm, updatedAt: p.updatedAt });
        cursor.continue();
      };
      return undefined;
    });
    return infos.sort((a, b) => b.updatedAt - a.updatedAt);
  },
  /** Tous les projets enregistrés, tels quels : la purge des samples orphelins y lit les références. */
  listAllProjects(): Promise<unknown[]> {
    return one('projects', 'readonly', (s) => s.getAll() as IDBRequest<unknown[]>);
  },
  saveSample(meta: SampleMeta, data: AudioData): Promise<IDBValidKey> {
    const rec: StoredSample = { id: meta.id, meta, sampleRate: data.sampleRate, channels: data.channels };
    return one('samples', 'readwrite', (s) => s.put(rec));
  },
  loadSample(id: string): Promise<StoredSample | undefined> {
    return one('samples', 'readonly', (s) => s.get(id) as IDBRequest<StoredSample | undefined>);
  },
  deleteSample(id: string): Promise<undefined> {
    return one('samples', 'readwrite', (s) => s.delete(id) as IDBRequest<undefined>);
  },
  /** Les ids des samples stockés, sans charger leur audio. */
  async listSampleIds(): Promise<string[]> {
    const keys = await one('samples', 'readonly', (s) => s.getAllKeys());
    return keys.filter((k): k is string => typeof k === 'string');
  },
  /** Efface plusieurs samples en une seule transaction (purge des orphelins). */
  deleteSamples(ids: readonly string[]): Promise<undefined> {
    return tx<undefined>('samples', 'readwrite', (t) => {
      const store = t.objectStore('samples');
      for (const id of ids) store.delete(id);
      return undefined;
    });
  },
  async saveBank(info: BankInfo, bytes: ArrayBuffer): Promise<void> {
    // Une seule transaction : jamais les octets sans leur description, ni l'inverse.
    await tx<undefined>(['banks', 'bankinfo'], 'readwrite', (t) => {
      t.objectStore('banks').put({ id: info.id, bytes });
      t.objectStore('bankinfo').put(info);
      return undefined;
    });
  },
  listBanks(): Promise<BankInfo[]> {
    return one('bankinfo', 'readonly', (s) => s.getAll() as IDBRequest<BankInfo[]>);
  },
  async loadBank(id: string): Promise<ArrayBuffer | undefined> {
    const rec = await one('banks', 'readonly', (s) => s.get(id) as IDBRequest<{ id: string; bytes: ArrayBuffer } | undefined>);
    return rec?.bytes;
  },
  async deleteBank(id: string): Promise<void> {
    await tx<undefined>(['banks', 'bankinfo'], 'readwrite', (t) => {
      t.objectStore('banks').delete(id);
      t.objectStore('bankinfo').delete(id);
      return undefined;
    });
  },
};
