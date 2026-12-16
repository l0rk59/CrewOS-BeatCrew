/**
 * CrewOS — stockage local IndexedDB : blobs audio, workspace, quarantaine.
 *
 * Historique : v1 ne contenait que les blobs audio, les métadonnées du
 * workspace vivaient en localStorage (quota ~5 Mo, échec silencieux).
 * v2 ajoute les magasins `kv` (slots du workspace, voir persistence.ts) et
 * `quarantine` (données corrompues mises de côté, jamais jetées en silence).
 * La montée v1 → v2 conserve les blobs existants.
 *
 * Robustesse (même discipline que src/state/db.ts côté BeatCrew) :
 * connexion mise en cache, un échec d'ouverture n'est pas mis en cache
 * (le prochain accès réessaie), écritures résolues sur tx.oncomplete
 * uniquement, onversionchange ferme proprement cette connexion pour ne
 * pas bloquer un autre onglet, onblocked est signalé.
 */

const DB_NAME = 'crewos-blobs';
const DB_VERSION = 2;
const BLOBS = 'blobs';
const KV = 'kv';
const QUARANTINE = 'quarantine';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB indisponible sur cet appareil/navigateur.'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        // v1 → v2 : on ajoute, on ne touche jamais au magasin existant.
        if (!db.objectStoreNames.contains(BLOBS)) db.createObjectStore(BLOBS);
        if (!db.objectStoreNames.contains(KV)) db.createObjectStore(KV);
        if (!db.objectStoreNames.contains(QUARANTINE)) db.createObjectStore(QUARANTINE);
      };
      req.onblocked = () => {
        console.warn(
          'IndexedDB CrewOS bloqué : un autre onglet tient la base, en attente de sa libération.',
        );
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          if (dbPromise === promise) dbPromise = null;
        };
        db.onclose = () => {
          if (dbPromise === promise) dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error ?? new Error('Ouverture d’IndexedDB CrewOS impossible'));
    });
    dbPromise = promise;
    promise.catch(() => {
      if (dbPromise === promise) dbPromise = null;
    });
  }
  return dbPromise;
}

export function idbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

/** Transaction résolue sur oncomplete, rejetée sur erreur/abandon. */
function tx<T>(
  stores: string | string[],
  mode: IDBTransactionMode,
  fn: (t: IDBTransaction) => IDBRequest<T> | undefined,
): Promise<T> {
  return openDb().then(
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
        t.onerror = () => fail(t.error ?? new Error('Transaction IndexedDB CrewOS en échec'));
        t.onabort = () => fail(t.error ?? new Error('Transaction IndexedDB CrewOS abandonnée'));
        try {
          const req = fn(t);
          if (req) {
            req.onsuccess = () => {
              result = req.result;
            };
            req.onerror = () => fail(req.error ?? new Error('Requête IndexedDB CrewOS en échec'));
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

/* ------------------------------------------------------------------ */
/* Blobs audio                                                         */
/* ------------------------------------------------------------------ */

export async function putBlob(key: string, blob: Blob): Promise<void> {
  await tx(BLOBS, 'readwrite', (t) => t.objectStore(BLOBS).put(blob, key));
}

export async function getBlob(key: string): Promise<Blob | null> {
  const result = await tx<Blob | undefined>(BLOBS, 'readonly', (t) =>
    t.objectStore(BLOBS).get(key) as IDBRequest<Blob | undefined>,
  );
  return result ?? null;
}

export async function deleteBlob(key: string): Promise<void> {
  await tx(BLOBS, 'readwrite', (t) => t.objectStore(BLOBS).delete(key));
}

export async function listBlobKeys(): Promise<string[]> {
  const keys = await tx<IDBValidKey[]>(BLOBS, 'readonly', (t) => t.objectStore(BLOBS).getAllKeys());
  return keys.filter((k): k is string => typeof k === 'string');
}

/* ------------------------------------------------------------------ */
/* Clé/valeur (slots du workspace) et quarantaine                      */
/* ------------------------------------------------------------------ */

export async function kvGet(key: string): Promise<string | null> {
  const result = await tx<string | undefined>(KV, 'readonly', (t) =>
    t.objectStore(KV).get(key) as IDBRequest<string | undefined>,
  );
  return typeof result === 'string' ? result : null;
}

/**
 * Écrit plusieurs clés dans UNE transaction : la rotation des slots
 * current/previous du workspace est atomique — un crash au milieu ne
 * laisse jamais un current à moitié écrit sans previous intact.
 */
export async function kvPutMany(entries: ReadonlyArray<readonly [string, string]>): Promise<void> {
  await tx(KV, 'readwrite', (t) => {
    const store = t.objectStore(KV);
    for (const [key, value] of entries) store.put(value, key);
    return undefined;
  });
}

/**
 * Blobs + clés kv dans UNE transaction (restauration de backup) : un crash
 * au milieu ne laisse jamais un workspace restauré pointant sur des blobs
 * à moitié écrits, ni l'inverse.
 */
export async function putBlobsAndKv(
  blobs: ReadonlyArray<{ key: string; blob: Blob }>,
  entries: ReadonlyArray<readonly [string, string]>,
): Promise<void> {
  await tx([BLOBS, KV], 'readwrite', (t) => {
    const blobStore = t.objectStore(BLOBS);
    for (const { key, blob } of blobs) blobStore.put(blob, key);
    const kvStore = t.objectStore(KV);
    for (const [key, value] of entries) kvStore.put(value, key);
    return undefined;
  });
}

export async function kvDelete(key: string): Promise<void> {
  await tx(KV, 'readwrite', (t) => t.objectStore(KV).delete(key));
}

export async function quarantinePut(key: string, value: string): Promise<void> {
  await tx(QUARANTINE, 'readwrite', (t) => t.objectStore(QUARANTINE).put(value, key));
}

export async function quarantineGetAll(): Promise<Array<{ key: string; value: string }>> {
  const database = await openDb();
  return new Promise((resolve, reject) => {
    const t = database.transaction(QUARANTINE, 'readonly');
    const store = t.objectStore(QUARANTINE);
    const keysReq = store.getAllKeys();
    const valuesReq = store.getAll();
    t.oncomplete = () => {
      const keys = keysReq.result;
      const values = valuesReq.result as unknown[];
      const out: Array<{ key: string; value: string }> = [];
      keys.forEach((key, i) => {
        if (typeof key === 'string' && typeof values[i] === 'string') {
          out.push({ key, value: values[i] as string });
        }
      });
      resolve(out);
    };
    t.onerror = () => reject(t.error ?? new Error('Lecture de la quarantaine impossible'));
    t.onabort = () => reject(t.error ?? new Error('Lecture de la quarantaine abandonnée'));
  });
}

export async function quarantineDelete(key: string): Promise<void> {
  await tx(QUARANTINE, 'readwrite', (t) => t.objectStore(QUARANTINE).delete(key));
}
