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

/* ------------------------------------------------------------------ */
/* Enveloppe projet A/B : checksum, slot précédent, anti-downgrade     */
/* ------------------------------------------------------------------ */

/**
 * Avant (vague 4) : le projet était un enregistrement IndexedDB nu, écrasé
 * en place à chaque autosave. Une écriture interrompue/corrompue perdait le
 * projet, et une version plus récente de l'app voyait ses champs inconnus
 * silencieusement jetés par normalizeProject à la première sauvegarde.
 *
 * Maintenant chaque projet vit dans une enveloppe (même magasin, même clé) :
 * slot courant + slot précédent, chacun avec checksum. L'écriture remplace
 * l'enveloppe entière en une seule transaction (atomique : jamais d'état
 * déchiré), le précédent est l'ancien courant valide. À la lecture, un
 * courant corrompu retombe sur le précédent ; un format/projet plus récent
 * que cette version de l'app est refusé explicitement et jamais écrasé.
 * Les anciens enregistrements nus restent lisibles et migrent à la
 * prochaine sauvegarde.
 */
export const PROJECT_ENVELOPE_FORMAT = 'beatcrew-project';
export const PROJECT_ENVELOPE_VERSION = 1;
const PROJECT_VERSION_KNOWN = 1;

interface ProjectSlot {
  revision: number;
  savedAt: number;
  checksum: string;
  project: Project;
}

interface ProjectEnvelope {
  id: string;
  format: typeof PROJECT_ENVELOPE_FORMAT;
  envelopeVersion: number;
  current: ProjectSlot;
  previous: ProjectSlot | null;
}

/** cyrb53, même discipline que CrewOS : détecte corruption/troncature, pas un MAC. */
function projectChecksum(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 16), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 16), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function slotOf(project: Project, revision: number, savedAt: number): ProjectSlot {
  return { revision, savedAt, checksum: projectChecksum(JSON.stringify(project)), project };
}

function validSlot(x: unknown): ProjectSlot | null {
  if (!isRecord(x) || !isRecord(x.project) || typeof x.checksum !== 'string') return null;
  if (typeof x.project.id !== 'string' || !x.project.id) return null;
  if (projectChecksum(JSON.stringify(x.project)) !== x.checksum) return null;
  return {
    revision: typeof x.revision === 'number' && Number.isFinite(x.revision) ? x.revision : 0,
    savedAt: typeof x.savedAt === 'number' ? x.savedAt : 0,
    checksum: x.checksum,
    project: x.project as unknown as Project,
  };
}

type StoredProject =
  | { kind: 'absent' }
  | { kind: 'ok'; project: Project; revision: number; recovered: boolean; envelope: ProjectEnvelope | null }
  | { kind: 'future'; project: Project | null; reason: string }
  | { kind: 'corrupt'; reason: string };

function futureReason(project: unknown): string | null {
  if (isRecord(project) && typeof project.version === 'number' && project.version > PROJECT_VERSION_KNOWN) {
    return `Projet en version ${project.version}, cette version de l’app ne connaît que la ${PROJECT_VERSION_KNOWN}. Mets l’app à jour : rien n’a été écrasé.`;
  }
  return null;
}

/** Lit un enregistrement quel que soit son âge : enveloppe A/B ou projet nu legacy. */
function parseStoredProject(raw: unknown): StoredProject {
  if (raw === undefined || raw === null) return { kind: 'absent' };
  if (!isRecord(raw)) return { kind: 'corrupt', reason: 'Enregistrement projet illisible.' };
  if (raw.format === PROJECT_ENVELOPE_FORMAT) {
    if (typeof raw.envelopeVersion === 'number' && raw.envelopeVersion > PROJECT_ENVELOPE_VERSION) {
      const current = isRecord(raw.current) ? (raw.current.project as Project | undefined) : undefined;
      return {
        kind: 'future',
        project: current ?? null,
        reason: `Enveloppe projet en version ${raw.envelopeVersion}, cette version de l’app ne connaît que la ${PROJECT_ENVELOPE_VERSION}. Mets l’app à jour : rien n’a été écrasé.`,
      };
    }
    const current = validSlot(raw.current);
    const previous = validSlot(raw.previous);
    const envelope = raw as unknown as ProjectEnvelope;
    if (current) {
      const future = futureReason(current.project);
      if (future) return { kind: 'future', project: current.project, reason: future };
      return { kind: 'ok', project: current.project, revision: current.revision, recovered: false, envelope };
    }
    if (previous) {
      const future = futureReason(previous.project);
      if (future) return { kind: 'future', project: previous.project, reason: future };
      return { kind: 'ok', project: previous.project, revision: previous.revision, recovered: true, envelope };
    }
    return { kind: 'corrupt', reason: 'Projet corrompu (checksum invalide sur les deux slots).' };
  }
  // Ancien format : le projet nu directement.
  const future = futureReason(raw);
  if (future) return { kind: 'future', project: raw as unknown as Project, reason: future };
  if (typeof raw.id !== 'string' || !raw.id) return { kind: 'corrupt', reason: 'Projet sans id.' };
  return { kind: 'ok', project: raw as unknown as Project, revision: 0, recovered: false, envelope: null };
}

function buildEnvelope(project: Project, existing: StoredProject, savedAt: number): ProjectEnvelope {
  if (existing.kind === 'future') throw new Error(existing.reason);
  const future = futureReason(project);
  if (future) throw new Error(future);
  // Le slot précédent est l'ancien courant valide ; si le courant est
  // corrompu, on conserve l'ancien précédent valide plutôt que la corruption.
  let previous: ProjectSlot | null = null;
  let baseRevision = 0;
  if (existing.kind === 'ok') {
    baseRevision = existing.revision;
    previous = slotOf(existing.project, existing.revision, savedAt);
    if (existing.recovered && existing.envelope) {
      previous = validSlot(existing.envelope.previous) ?? previous;
    }
  }
  return {
    id: project.id,
    format: PROJECT_ENVELOPE_FORMAT,
    envelopeVersion: PROJECT_ENVELOPE_VERSION,
    current: slotOf(project, baseRevision + 1, savedAt),
    previous,
  };
}

async function readStoredProject(id: string): Promise<StoredProject> {
  const raw = await one('projects', 'readonly', (s) => s.get(id) as IDBRequest<unknown>);
  return parseStoredProject(raw);
}

export const db = {
  available(): boolean {
    return typeof indexedDB !== 'undefined';
  },
  /**
   * Écrit le projet dans son enveloppe A/B (une transaction, atomique).
   * Refuse d'écraser un projet d'une version plus récente (anti-downgrade).
   */
  async saveProject(p: Project): Promise<IDBValidKey> {
    const existing = await readStoredProject(p.id);
    const envelope = buildEnvelope(p, existing, Date.now());
    return one('projects', 'readwrite', (s) => s.put(envelope) as IDBRequest<IDBValidKey>);
  },
  /**
   * Projet + samples modifiés dans UNE transaction : un crash au milieu ne
   * laisse jamais un projet sauvegardé pointant sur des samples absents,
   * ni des samples orphelins d'un projet non sauvegardé.
   */
  async saveProjectAndSamples(
    p: Project,
    entries: ReadonlyArray<{ meta: SampleMeta; data: AudioData }>,
  ): Promise<void> {
    const existing = await readStoredProject(p.id);
    const envelope = buildEnvelope(p, existing, Date.now());
    await tx<undefined>(['projects', 'samples'], 'readwrite', (t) => {
      t.objectStore('projects').put(envelope);
      const samplesStore = t.objectStore('samples');
      for (const e of entries) {
        const rec: StoredSample = {
          id: e.meta.id, meta: e.meta, sampleRate: e.data.sampleRate, channels: e.data.channels,
        };
        samplesStore.put(rec);
      }
      return undefined;
    });
  },
  /**
   * Charge un projet : slot courant vérifié par checksum, repli sur le slot
   * précédent si le courant est corrompu. Un projet plus récent que l'app
   * rejette explicitement (jamais de downgrade silencieux).
   */
  async loadProject(id: string): Promise<Project | undefined> {
    const stored = await readStoredProject(id);
    if (stored.kind === 'absent') return undefined;
    if (stored.kind === 'future') throw new Error(stored.reason);
    if (stored.kind === 'corrupt') throw new Error(stored.reason);
    if (stored.recovered) {
      console.warn(`Projet « ${stored.project.name} » restauré depuis le slot précédent (slot courant corrompu).`);
    }
    return stored.project;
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
        const stored = parseStoredProject(cursor.value);
        // Un projet futur reste listé (il existe, l'utilisateur doit le voir) ;
        // son ouverture dira pourquoi elle refuse. Un corrompu des deux slots
        // n'a plus de métadonnées fiables : il n'est pas listé.
        const p = stored.kind === 'ok' ? stored.project : stored.kind === 'future' ? stored.project : null;
        if (p && typeof p.id === 'string') {
          infos.push({ id: p.id, name: p.name, genre: p.genre, bpm: p.bpm, updatedAt: p.updatedAt });
        }
        cursor.continue();
      };
      return undefined;
    });
    return infos.sort((a, b) => b.updatedAt - a.updatedAt);
  },
  /**
   * Tous les projets enregistrés, déballés de leur enveloppe : la purge des
   * samples orphelins y lit les références. Un projet futur/corrompu y
   * figure comme sentinelle illisible, pour que ses samples ne soient
   * jamais purgés.
   */
  async listAllProjects(): Promise<unknown[]> {
    const raws = await one('projects', 'readonly', (s) => s.getAll() as IDBRequest<unknown[]>);
    const out: unknown[] = [];
    for (const raw of raws) {
      const stored = parseStoredProject(raw);
      if (stored.kind === 'ok') out.push(stored.project);
      else if (stored.kind === 'future' || stored.kind === 'corrupt') {
        // Références non énumérables de façon sûre (format inconnu ou
        // corruption) : sentinelle sans `tracks`, que referencedSampleIds
        // lit comme « inconnu » — la purge conserve alors tout, prudemment.
        out.push({ __beatcrewUnreadableProject: true });
      }
    }
    return out;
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
