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
import { decodeWav, encodeWav } from '../audio/dsp/wav';
import {
  appendLocal, base64ToBytes, bytesToBase64, entityState, exportSyncBundle,
  historyOf, MemoryVersionStore, mergeVersions, parseSyncBundle,
  sha256Hex, type MergeReport, type SyncVersion,
} from '../sync/engine';
import {
  appendCollabDoc, collabDocFromStore, collabEntityId, exportCollabBundle,
  type CollabDoc,
} from '../collab/collab';
import { isRecord } from '../core/util';

const DB_NAME = 'beatcrew';
// 2: SoundFont banks (their bytes apart from their description, so listing them stays light)
// 3: historique de versions synchronisable (src/sync/engine.ts), rien perdu
const VERSION = 3;

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      let settled = false;
      let blockedTimer: ReturnType<typeof setTimeout> | null = null;
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        if (blockedTimer) clearTimeout(blockedTimer);
        fn();
      };
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('samples')) db.createObjectStore('samples', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('banks')) db.createObjectStore('banks', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('bankinfo')) db.createObjectStore('bankinfo', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('versions')) db.createObjectStore('versions', { keyPath: 'id' });
      };
      req.onblocked = () => {
        // Un autre onglet (ou une ancienne version de l'app) tient la base :
        // la demande reste en attente et aboutira dès qu'il la libérera.
        // Le dire, plutôt que de laisser l'utilisateur devant un silence.
        // Échéance (lot pcfix) : passé 10 s bloqué, on rejette — avant,
        // la promesse pendait pour toujours et tous les écrans restaient
        // en « Lecture des projets locaux… » (capture PC). Le prochain
        // accès réessaiera (promesse rejetée non mise en cache).
        console.warn('IndexedDB bloqué : un autre onglet BeatCrew tient la base de données, en attente de sa libération.');
        blockedTimer = setTimeout(() => {
          settle(() => reject(new Error(
            'Base locale bloquée par une autre fenêtre de l’app : ferme l’autre onglet/fenêtre BeatCrew puis réessaie. Tes projets ne sont pas perdus.',
          )));
        }, 10_000);
      };
      req.onsuccess = () => {
        const db = req.result;
        // Succès tardif après rejet « bloqué » : fermer, ne pas fuiter
        // une connexion que personne ne tient.
        if (settled) { db.close(); return; }
        // Un autre onglet veut monter de version : fermer cette connexion
        // pour ne pas le bloquer, le prochain accès rouvrira la base.
        db.onversionchange = () => {
          db.close();
          if (dbPromise === promise) dbPromise = null;
        };
        db.onclose = () => {
          if (dbPromise === promise) dbPromise = null;
        };
        settle(() => resolve(db));
      };
      req.onerror = () => settle(() => reject(req.error ?? new Error('Ouverture d’IndexedDB impossible')));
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

/**
 * Transaction à requêtes chaînées (lecture → contrôle → écriture dans la
 * MÊME transaction, garde multi-onglet P1-2) : `fn` émet ses requêtes et
 * appelle `settle` avec le résultat — ou une erreur à rejeter APRÈS le
 * commit (conflit conservé dans son slot : l'écriture du slot doit
 * committer, puis l'appelant reçoit le refus). Ne se résout/rejette que
 * sur tx.oncomplete / onabort, comme `tx`.
 */
function txCallback<T>(
  stores: string | string[],
  mode: IDBTransactionMode,
  fn: (t: IDBTransaction, settle: (outcome: { value: T } | { error: Error }) => void) => void,
): Promise<T> {
  return open().then(
    (database) =>
      new Promise<T>((resolve, reject) => {
        let outcome: { value: T } | { error: Error } | null = null;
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
          if (settled) return;
          settled = true;
          if (outcome && 'error' in outcome) reject(outcome.error);
          else if (outcome) resolve(outcome.value);
          else reject(new Error('Transaction IndexedDB terminée sans résultat.'));
        };
        t.onerror = () => fail(t.error ?? new Error('Transaction IndexedDB en échec'));
        t.onabort = () => fail(t.error ?? new Error('Transaction IndexedDB abandonnée'));
        try {
          fn(t, (o) => { outcome = o; });
        } catch (e) {
          fail(e);
          try { t.abort(); } catch { /* transaction déjà terminée */ }
        }
      }),
  );
}

export interface ProjectInfo {
  id: string;
  name: string;
  genre?: string;
  /** étiquette descriptive libre (« libre — sombre, lent ») : prime
   *  sur le genre d'ancre interne dans toutes les listes */
  freeLabel?: string;
  bpm: number;
  updatedAt: number;
  /** Version d'un onglet périmé conservée dans le slot conflit (récupérable). */
  conflict?: { savedAt: number; writerId?: string };
  /** Le projet a été supprimé ailleurs ; seul le slot conflit subsiste. */
  conflictOnly?: boolean;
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
  presets: Array<{ name: string; bank: number; program: number; preset?: string }>;
  importedAt: number;
  /** 'sfz' = pack installé en OPFS (voir src/packs/), absent = SF2/SF3 IndexedDB */
  kind?: 'sfz';
  /** pack du catalogue dont vient cette banque, si connu */
  packId?: string;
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
  /** Onglet/processus auteur de l'écriture (diagnostic de conflit). */
  writerId?: string;
  project: Project;
}

interface ProjectEnvelope {
  id: string;
  format: typeof PROJECT_ENVELOPE_FORMAT;
  envelopeVersion: number;
  current: ProjectSlot;
  previous: ProjectSlot | null;
  /**
   * Version refusée d'un onglet périmé (garde multi-onglet) : conservée
   * telle quelle, récupérable en copie depuis Projet → Mes projets,
   * jamais appliquée par-dessus `current`.
   */
  conflict?: ProjectSlot | null;
  /** Projet supprimé dans un autre onglet : seul le slot conflit subsiste. */
  conflictOnly?: boolean;
}

/**
 * Refus multi-onglet : le slot courant (plus récent) n'a pas été écrasé.
 * `conflictSlot` dit ce qu'il advient de la version refusée : 'stored'
 * = conservée dans le slot conflit unique ; 'kept-existing' = le slot
 * contient déjà la version en conflit d'un AUTRE onglet, conservée
 * telle quelle (politique premier-arrivé, voir saveProjectAtomic) —
 * la version refusée n'y a PAS été stockée, l'appelant doit le dire.
 */
export class ProjectConflictError extends Error {
  readonly code = 'project-conflict' as const;
  constructor(
    readonly projectId: string,
    readonly baseRevision: number | null,
    readonly storedRevision: number | null,
    readonly storedWriterId: string | null,
    readonly conflictSlot: 'stored' | 'kept-existing' = 'stored',
  ) {
    super(
      conflictSlot === 'kept-existing'
        ? 'Conflit multi-onglet : ce projet a été sauvegardé plus récemment dans un autre onglet, ' +
          'sa version n’a pas été écrasée. Le slot de conflit contient déjà la version d’un autre ' +
          'onglet périmé, conservée telle quelle : ta version ici n’y a pas été stockée. Récupère ' +
          'ou efface d’abord la version en conflit depuis Projet → Mes projets, puis réessaie.'
        : 'Conflit multi-onglet : ce projet a été sauvegardé plus récemment dans un autre onglet, ' +
          'sa version n’a pas été écrasée. Ta version de cet onglet est conservée dans un slot de ' +
          'conflit récupérable depuis Projet → Mes projets.',
    );
    this.name = 'ProjectConflictError';
  }
}

/** Identité du conflit lu, pour n'effacer que celui-là (garde clearProjectConflict). */
export interface ProjectConflictRef {
  writerId?: string | null;
  savedAt?: number;
  /** Révision de base du writer en conflit (slot.revision). */
  baseRevision?: number;
}

export interface ProjectSaveOptions {
  /**
   * Révision du slot sur laquelle cet onglet est basé (lue au chargement /
   * à la dernière sauvegarde). `null` = projet censé absent. Absent =
   * révision suivie par ce module pour cet onglet ; inconnue + projet déjà
   * stocké = conflit (jamais d'écrasement à l'aveugle).
   */
  baseRevision?: number | null;
  /** Identité de l'onglet auteur (tests multi-onglet ; défaut : cet onglet). */
  writerId?: string;
  /** Écrasement explicite demandé par l'utilisateur (import, récupération). */
  force?: boolean;
  /** Force l'enregistrement d'une version d'historique (sinon throttle 30 s). */
  snapshot?: boolean;
  /** Métadonnées portées par la version d'historique (ex. restoredFrom). */
  versionMeta?: Record<string, string | number>;
  // Pas d'option d'effacement du slot conflit ici : seul
  // clearProjectConflict, gardé par l'identité du conflit lu, l'efface.
}

export interface ProjectSaveResult {
  revision: number;
  writerId: string;
  /** Contenu déjà identique au slot : aucune rotation, aucun écrasement. */
  unchanged: boolean;
}

/** Identité de cet onglet/processus, auteur des sauvegardes par défaut. */
const tabWriterId = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
/** Révision de base suivie par projet pour cet onglet (chargement/sauvegarde). */
const baseRevisions = new Map<string, number>();

/** Identité stable de l'appareil (Xiaomi/PC) pour l'historique synchronisable. */
export function deviceId(): string {
  try {
    const key = 'crewos-device-id';
    let id = localStorage.getItem(key);
    if (!id) {
      id = `appareil-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return tabWriterId;
  }
}

/**
 * Historique automatique sans geste : une version par sauvegarde au plus
 * toutes les 30 s par projet (l'autosave part toutes les ~1,2 s, tout
 * garder gonflerait IndexedDB sans rien apprendre). Le slot précédent A/B
 * couvre l'intervalle ; snapshot explicite et conflits forcent toujours.
 */
export const VERSION_SNAPSHOT_MIN_INTERVAL_MS = 30_000;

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


function slotOf(project: Project, revision: number, savedAt: number, writerId?: string): ProjectSlot {
  return {
    revision, savedAt, checksum: projectChecksum(JSON.stringify(project)),
    ...(writerId ? { writerId } : {}), project,
  };
}

function validSlot(x: unknown): ProjectSlot | null {
  if (!isRecord(x) || !isRecord(x.project) || typeof x.checksum !== 'string') return null;
  if (typeof x.project.id !== 'string' || !x.project.id) return null;
  if (projectChecksum(JSON.stringify(x.project)) !== x.checksum) return null;
  return {
    revision: typeof x.revision === 'number' && Number.isFinite(x.revision) ? x.revision : 0,
    savedAt: typeof x.savedAt === 'number' ? x.savedAt : 0,
    checksum: x.checksum,
    ...(typeof x.writerId === 'string' && x.writerId ? { writerId: x.writerId } : {}),
    project: x.project as unknown as Project,
  };
}

type StoredProject =
  | { kind: 'absent' }
  | {
      kind: 'ok'; project: Project; revision: number; recovered: boolean;
      envelope: ProjectEnvelope | null; writerId: string | null;
      conflict: ProjectSlot | null; conflictOnly: boolean;
    }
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
    const conflict = validSlot(raw.conflict);
    const envelope = raw as unknown as ProjectEnvelope;
    if (raw.conflictOnly === true && conflict) {
      // Supprimé ailleurs : le projet « courant » n'existe plus, seule la
      // version en conflit est récupérable (en copie, jamais ressuscitée).
      return {
        kind: 'ok', project: conflict.project, revision: conflict.revision,
        recovered: false, envelope, writerId: conflict.writerId ?? null,
        conflict, conflictOnly: true,
      };
    }
    if (current) {
      const future = futureReason(current.project);
      if (future) return { kind: 'future', project: current.project, reason: future };
      return {
        kind: 'ok', project: current.project, revision: current.revision,
        recovered: false, envelope, writerId: current.writerId ?? null,
        conflict, conflictOnly: false,
      };
    }
    if (previous) {
      const future = futureReason(previous.project);
      if (future) return { kind: 'future', project: previous.project, reason: future };
      return {
        kind: 'ok', project: previous.project, revision: previous.revision,
        recovered: true, envelope, writerId: previous.writerId ?? null,
        conflict, conflictOnly: false,
      };
    }
    return { kind: 'corrupt', reason: 'Projet corrompu (checksum invalide sur les deux slots).' };
  }
  // Ancien format : le projet nu directement.
  const future = futureReason(raw);
  if (future) return { kind: 'future', project: raw as unknown as Project, reason: future };
  if (typeof raw.id !== 'string' || !raw.id) return { kind: 'corrupt', reason: 'Projet sans id.' };
  return {
    kind: 'ok', project: raw as unknown as Project, revision: 0, recovered: false,
    envelope: null, writerId: null, conflict: null, conflictOnly: false,
  };
}

function buildEnvelope(
  project: Project, existing: StoredProject, savedAt: number,
  writerId: string,
): ProjectEnvelope {
  if (existing.kind === 'future') throw new Error(existing.reason);
  const future = futureReason(project);
  if (future) throw new Error(future);
  // Le slot précédent est l'ancien courant valide ; si le courant est
  // corrompu, on conserve l'ancien précédent valide plutôt que la corruption.
  let previous: ProjectSlot | null = null;
  let baseRevision = 0;
  let conflict: ProjectSlot | null = null;
  if (existing.kind === 'ok' && !existing.conflictOnly) {
    baseRevision = existing.revision;
    conflict = existing.conflict;
    if (existing.envelope) {
      previous = existing.recovered
        ? validSlot(existing.envelope.previous)
        : validSlot(existing.envelope.current);
    }
    previous ??= slotOf(existing.project, existing.revision, savedAt, existing.writerId ?? undefined);
  } else if (existing.kind === 'ok') {
    // Résurrection explicite (force) d'un projet supprimé ailleurs.
    conflict = existing.conflict;
  }
  return {
    id: project.id,
    format: PROJECT_ENVELOPE_FORMAT,
    envelopeVersion: PROJECT_ENVELOPE_VERSION,
    current: slotOf(project, baseRevision + 1, savedAt, writerId),
    previous,
    ...(conflict ? { conflict } : {}),
  };
}

/**
 * Lecture → contrôle de révision → écriture, dans UNE transaction IDB
 * (readwrite sur projects, + samples si fournis) : aucun autre onglet ne
 * peut s'intercaler entre le contrôle et l'écriture, contrairement à
 * l'ancien enchaînement lecture séparée puis écriture. En conflit, seul
 * le slot conflit est écrit (ni current/previous rotés, ni samples de
 * l'onglet périmé) puis la promesse rejette ProjectConflictError.
 */
function saveProjectAtomic(
  project: Project,
  entries: ReadonlyArray<{ meta: SampleMeta; data: AudioData }> | null,
  opts: ProjectSaveOptions = {},
): Promise<ProjectSaveResult> {
  const writerId = opts.writerId ?? tabWriterId;
  const stores = entries ? ['projects', 'samples', 'versions'] : ['projects', 'versions'];
  return txCallback<ProjectSaveResult>(stores, 'readwrite', (t, settle) => {
    const projectsStore = t.objectStore('projects');
    const getReq = projectsStore.get(project.id) as IDBRequest<unknown>;
    getReq.onerror = () => settle({ error: getReq.error ?? new Error('Lecture du projet impossible') });
    getReq.onsuccess = () => {
     const versionsReq = t.objectStore('versions').getAll() as IDBRequest<SyncVersion[]>;
     versionsReq.onerror = () => settle({ error: versionsReq.error ?? new Error('Lecture de l’historique impossible') });
     versionsReq.onsuccess = () => {
      try {
        const versionStore = new MemoryVersionStore();
        for (const v of versionsReq.result ?? []) {
          if (v && v.entityId === project.id) versionStore.put(v);
        }
        const recordVersion = (force: boolean, parents?: string[], meta?: Record<string, string | number>) => {
          const payload = JSON.stringify(project);
          const history = historyOf(versionStore, project.id);
          const last = history[history.length - 1];
          if (last && !last.deleted && last.payloadHash === sha256Hex(payload)) return;
          const nowMs = Date.now();
          if (!force && last && nowMs - last.createdAt < VERSION_SNAPSHOT_MIN_INTERVAL_MS) return;
          const version = appendLocal(versionStore, {
            entityId: project.id, kind: 'project', deviceId: deviceId(),
            payload, createdAt: nowMs, parents,
            meta: { ...(meta ?? {}), ...(opts.versionMeta ?? {}) },
          });
          t.objectStore('versions').put(version);
        };
        const existing = parseStoredProject(getReq.result);
        if (existing.kind === 'future') {
          settle({ error: new Error(existing.reason) });
          return;
        }
        const future = futureReason(project);
        if (future) {
          settle({ error: new Error(future) });
          return;
        }
        const now = Date.now();
        const baseRevision = opts.baseRevision !== undefined
          ? opts.baseRevision
          : baseRevisions.get(project.id) ?? null;
        const writeSamples = () => {
          if (!entries) return;
          const samplesStore = t.objectStore('samples');
          for (const e of entries) {
            const rec: StoredSample = {
              id: e.meta.id, meta: e.meta, sampleRate: e.data.sampleRate, channels: e.data.channels,
            };
            samplesStore.put(rec);
          }
        };
        // Contenu déjà identique au slot courant : flush d'un état inchangé
        // (pagehide d'un onglet propre) — aucune rotation, rien à écraser.
        // Les samples modifiés, eux, partent quand même.
        if (existing.kind === 'ok' && !existing.conflictOnly && !existing.recovered
          && (baseRevision === existing.revision || !entries?.length)
          && projectChecksum(JSON.stringify(project)) === projectChecksum(JSON.stringify(existing.project))) {
          writeSamples();
          if (writerId === tabWriterId) baseRevisions.set(project.id, existing.revision);
          settle({ value: { revision: existing.revision, writerId, unchanged: true } });
          return;
        }
        const conflicted = !opts.force && (
          (existing.kind === 'ok' && (existing.conflictOnly
            || baseRevision === null
            || existing.revision !== baseRevision))
          || (existing.kind === 'absent' && baseRevision !== null && baseRevision > 0)
          // Corrompu des deux slots : on ne remplace que si notre base le
          // connaissait déjà (reprise), sinon on ne détruit pas la preuve.
          || (existing.kind === 'corrupt' && baseRevision === null)
        );
        if (conflicted) {
          // Slot conflit UNIQUE, politique premier-arrivé (résidu vague
          // 5) : un second onglet périmé (autre writerId) n'écrase pas
          // silencieusement la version en conflit déjà conservée — elle
          // reste, et le refus le signale (conflictSlot 'kept-existing',
          // toast côté session). Le même writer met à jour SON slot à
          // chaque modification. Contenu identique au slot : rien à
          // perdre, traité comme conservé. Le slot se libère par
          // récupération/effacement explicite (clearProjectConflict).
          const existingConflict = existing.kind === 'ok' ? existing.conflict : null;
          const keepExisting = !!existingConflict
            && existingConflict.writerId !== writerId
            && existingConflict.checksum !== projectChecksum(JSON.stringify(project));
          const conflictSlot = keepExisting
            ? existingConflict
            : slotOf(project, baseRevision ?? 0, now, writerId);
          let envelope: ProjectEnvelope;
          if (existing.kind === 'ok' && existing.envelope) {
            envelope = { ...existing.envelope, conflict: conflictSlot };
          } else if (existing.kind === 'ok') {
            envelope = {
              id: project.id, format: PROJECT_ENVELOPE_FORMAT,
              envelopeVersion: PROJECT_ENVELOPE_VERSION,
              current: slotOf(existing.project, existing.revision, now, existing.writerId ?? undefined),
              previous: null, conflict: conflictSlot,
            };
          } else {
            // Absent (supprimé ailleurs) ou corrompu : enveloppe conflit-seul,
            // le projet ne ressuscite pas en courant.
            envelope = {
              id: project.id, format: PROJECT_ENVELOPE_FORMAT,
              envelopeVersion: PROJECT_ENVELOPE_VERSION,
              current: conflictSlot, previous: null,
              conflict: conflictSlot, conflictOnly: true,
            };
          }
          projectsStore.put(envelope);
          // La version refusée entre aussi dans l'historique, branchée sur
          // sa base : synchronisable et récupérable, jamais perdue.
          const baseVersion = historyOf(versionStore, project.id)
            .find((v) => v.meta?.revision === (baseRevision ?? -1));
          recordVersion(true, baseVersion ? [baseVersion.id] : [], {
            revision: baseRevision ?? 0, conflict: 1,
          });
          settle({
            error: new ProjectConflictError(
              project.id, baseRevision,
              existing.kind === 'ok' ? existing.revision : null,
              existing.kind === 'ok' ? existing.writerId : null,
              keepExisting ? 'kept-existing' : 'stored',
            ),
          });
          return;
        }
        const envelope = buildEnvelope(project, existing, now, writerId);
        projectsStore.put(envelope);
        recordVersion(!!opts.snapshot, undefined, { revision: envelope.current.revision });
        writeSamples();
        if (writerId === tabWriterId) baseRevisions.set(project.id, envelope.current.revision);
        settle({ value: { revision: envelope.current.revision, writerId, unchanged: false } });
      } catch (e) {
        settle({ error: e instanceof Error ? e : new Error(String(e)) });
      }
     };
    };
  });
}

async function readStoredProject(id: string): Promise<StoredProject> {
  const raw = await one('projects', 'readonly', (s) => s.get(id) as IDBRequest<unknown>);
  return parseStoredProject(raw);
}

/**
 * Matérialise les samples stockés en versions adressées par contenu
 * (même sample sur les deux appareils = même version, dédupliqué) :
 * le destinataire d'un bundle reçoit l'audio référencé, pas une
 * référence pendante. `richMeta` ajoute bpm/tonalité (bundle synchro
 * complet) ; le bundle de partage d'un projet garde la meta minimale.
 */
async function materializeSampleVersions(store: MemoryVersionStore, richMeta: boolean): Promise<void> {
  const sampleRecs = await one('samples', 'readonly', (s) => s.getAll() as IDBRequest<StoredSample[]>);
  for (const rec of sampleRecs ?? []) {
    if (!rec?.meta?.id || !rec.channels?.[0]?.length) continue;
    const payload = bytesToBase64(encodeWav(
      { sampleRate: rec.sampleRate, channels: rec.channels }, 24,
    ));
    const existing = store.byEntity(`sample:${rec.meta.id}`);
    if (existing.some((v) => v.payloadHash === sha256Hex(payload))) continue;
    appendLocal(store, {
      entityId: `sample:${rec.meta.id}`, kind: 'sample', deviceId: deviceId(),
      payload, createdAt: rec.meta.createdAt || Date.now(),
      meta: {
        name: rec.meta.name, source: rec.meta.source,
        ...(richMeta && rec.meta.bpm !== undefined ? { bpm: rec.meta.bpm } : {}),
        ...(richMeta && rec.meta.key ? { key: rec.meta.key } : {}),
      },
    });
  }
}

export const db = {
  available(): boolean {
    return typeof indexedDB !== 'undefined';
  },
  /** Identité de cet onglet (auteur des sauvegardes par défaut). */
  get writerId(): string {
    return tabWriterId;
  },
  /** Révision de base suivie pour ce projet dans cet onglet, si connue. */
  baseRevision(id: string): number | null {
    return baseRevisions.get(id) ?? null;
  },
  /**
   * Écrit le projet dans son enveloppe A/B : lecture, contrôle de la
   * révision de base et écriture dans une seule transaction. Un onglet
   * périmé est refusé (ProjectConflictError) et sa version conservée dans
   * le slot conflit ; un projet d'une version plus récente n'est jamais
   * écrasé (anti-downgrade).
   */
  saveProject(p: Project, opts: ProjectSaveOptions = {}): Promise<ProjectSaveResult> {
    return saveProjectAtomic(p, null, opts);
  },
  /**
   * Projet + samples modifiés dans UNE transaction, garde multi-onglet
   * incluse : en conflit, ni le projet ni les samples de l'onglet périmé
   * ne sont écrits. Un crash au milieu ne laisse jamais un projet
   * sauvegardé pointant sur des samples absents.
   */
  saveProjectAndSamples(
    p: Project,
    entries: ReadonlyArray<{ meta: SampleMeta; data: AudioData }>,
    opts: ProjectSaveOptions = {},
  ): Promise<ProjectSaveResult> {
    return saveProjectAtomic(p, entries, opts);
  },
  /**
   * Charge un projet : slot courant vérifié par checksum, repli sur le slot
   * précédent si le courant est corrompu. Mémorise la révision de base de
   * cet onglet pour la garde multi-onglet. Un projet plus récent que
   * l'app rejette explicitement (jamais de downgrade silencieux) ; un
   * projet supprimé ailleurs (conflit-seul) renvoie undefined.
   */
  async loadProject(id: string): Promise<Project | undefined> {
    const stored = await readStoredProject(id);
    if (stored.kind === 'absent') return undefined;
    if (stored.kind === 'future') throw new Error(stored.reason);
    if (stored.kind === 'corrupt') throw new Error(stored.reason);
    if (stored.conflictOnly) return undefined;
    baseRevisions.set(id, stored.revision);
    if (stored.recovered) {
      console.warn(`Projet « ${stored.project.name} » restauré depuis le slot précédent (slot courant corrompu).`);
    }
    return stored.project;
  },
  /** Version d'onglet périmé conservée dans le slot conflit, s'il existe. */
  async loadProjectConflict(id: string): Promise<{
    project: Project; baseRevision: number; savedAt: number; writerId: string | null;
  } | null> {
    const stored = await readStoredProject(id);
    if (stored.kind !== 'ok' || !stored.conflict) return null;
    return {
      project: stored.conflict.project,
      baseRevision: stored.conflict.revision,
      savedAt: stored.conflict.savedAt,
      writerId: stored.conflict.writerId ?? null,
    };
  },
  /**
   * Efface le slot conflit (après récupération en copie), dans la même
   * discipline atomique : lecture-contrôle-écriture en une transaction.
   * Un enregistrement conflit-seul disparaît entièrement. Avec
   * `expected` obligatoire (identité du conflit effectivement lu :
   * writerId, savedAt, révision de base), n'efface QUE ce conflit-là :
   * si le slot a changé depuis la lecture — ou si l'identité est vide —
   * rien n'est effacé et false est renvoyé, jamais l'effacement d'une
   * version jamais vue.
   */
  clearProjectConflict(id: string, expected: ProjectConflictRef): Promise<boolean> {
    return txCallback<boolean>('projects', 'readwrite', (t, settle) => {
      const store = t.objectStore('projects');
      const getReq = store.get(id) as IDBRequest<unknown>;
      getReq.onerror = () => settle({ error: getReq.error ?? new Error('Lecture du projet impossible') });
      getReq.onsuccess = () => {
        const stored = parseStoredProject(getReq.result);
        if (stored.kind !== 'ok' || !stored.envelope || !stored.conflict) {
          settle({ value: false });
          return;
        }
        const slot = stored.conflict;
        const identified = expected.writerId !== undefined
          || expected.savedAt !== undefined || expected.baseRevision !== undefined;
        const matches = identified
          && (expected.writerId === undefined || (slot.writerId ?? null) === expected.writerId)
          && (expected.savedAt === undefined || slot.savedAt === expected.savedAt)
          && (expected.baseRevision === undefined || slot.revision === expected.baseRevision);
        if (!matches) {
          settle({ value: false });
          return;
        }
        if (stored.conflictOnly) store.delete(id);
        else store.put({ ...stored.envelope, conflict: null });
        settle({ value: true });
      };
    });
  },
  /**
   * Suppression = version tombstone dans l'historique + enveloppe retirée,
   * même transaction : la synchro propage la suppression au lieu de
   * ressusciter le projet depuis l'autre appareil, et l'historique reste
   * récupérable tant qu'on ne purge pas les versions.
   */
  deleteProject(id: string): Promise<undefined> {
    return txCallback<undefined>(['projects', 'versions'], 'readwrite', (t, settle) => {
      const versionsReq = t.objectStore('versions').getAll() as IDBRequest<SyncVersion[]>;
      versionsReq.onerror = () => settle({ error: versionsReq.error ?? new Error('Lecture de l’historique impossible') });
      versionsReq.onsuccess = () => {
        try {
          const store = new MemoryVersionStore();
          for (const v of versionsReq.result ?? []) if (v && v.entityId === id) store.put(v);
          if (store.all().length) {
            const tombstone = appendLocal(store, {
              entityId: id, kind: 'project', deviceId: deviceId(),
              payload: null, deleted: true,
            });
            t.objectStore('versions').put(tombstone);
          }
          t.objectStore('projects').delete(id);
          baseRevisions.delete(id);
          settle({ value: undefined });
        } catch (e) {
          settle({ error: e instanceof Error ? e : new Error(String(e)) });
        }
      };
    });
  },
  /** Historique complet d'un projet (plus ancien → plus récent). */
  async listProjectVersions(id: string): Promise<SyncVersion[]> {
    const all = await one('versions', 'readonly', (s) => s.getAll() as IDBRequest<SyncVersion[]>);
    const store = new MemoryVersionStore();
    for (const v of all ?? []) if (v && v.entityId === id) store.put(v);
    return historyOf(store, id);
  },
  /** Toutes les versions connues (projets + samples), pour diagnostic/UI. */
  async listAllVersions(): Promise<SyncVersion[]> {
    const all = await one('versions', 'readonly', (s) => s.getAll() as IDBRequest<SyncVersion[]>);
    return (all ?? []).filter((v) => v && typeof v.id === 'string');
  },
  /**
   * Restaure une version d'historique comme NOUVELLE version (rien n'est
   * réécrit) et l'applique comme projet courant.
   */
  async restoreProjectVersion(id: string, versionId: string): Promise<Project> {
    const versions = await db.listProjectVersions(id);
    const target = versions.find((v) => v.id === versionId);
    if (!target || target.deleted || !target.payload) {
      throw new Error('Version introuvable ou supprimée dans l’historique.');
    }
    const project = JSON.parse(target.payload) as Project;
    await saveProjectAtomic(project, null, {
      force: true, snapshot: true,
      versionMeta: { restoredFrom: target.id.slice(0, 12) },
    });
    return project;
  },
  /**
   * Bundle de synchro (transport fichier actuel) : tout l'historique des
   * projets + les samples référencés en versions adressées par contenu
   * (même sample sur les deux appareils = même version, dédupliqué).
   */
  async exportSyncBundle(): Promise<string> {
    const store = new MemoryVersionStore();
    for (const v of await db.listAllVersions()) store.put(v);
    await materializeSampleVersions(store, true);
    return exportSyncBundle(store, deviceId());
  },
  /**
   * Importe un bundle de synchro : fusion vérifiée (union, rien perdu),
   * puis application des têtes choisies. Réimporter le même bundle est
   * idempotent. Les conflits restent dans l'historique et sont rapportés.
   */
  async importSyncBundle(text: string): Promise<{
    report: MergeReport; fromDevice: string;
    appliedProjects: string[]; deletedProjects: string[]; appliedSamples: number;
  }> {
    const parsed = parseSyncBundle(text);
    if (!parsed.ok) throw new Error(parsed.error);
    const store = new MemoryVersionStore();
    for (const v of await db.listAllVersions()) store.put(v);
    const known = new Set(store.all().map((v) => v.id));
    const report = mergeVersions(store, parsed.versions);
    // Versions d'abord : un crash pendant l'application ne perd rien,
    // réimporter le bundle réapplique proprement.
    const added = store.all().filter((v) => !known.has(v.id));
    if (added.length) {
      await tx<undefined>('versions', 'readwrite', (t) => {
        for (const v of added) t.objectStore('versions').put(v);
        return undefined;
      });
    }
    const appliedProjects: string[] = [];
    const deletedProjects: string[] = [];
    let appliedSamples = 0;
    const entities = [...new Set(parsed.versions.map((v) => v.entityId))];
    for (const entityId of entities) {
      const state = entityState(store, entityId);
      const chosen = state.chosen;
      if (!chosen) continue;
      if (chosen.kind === 'sample') {
        if (chosen.deleted || !chosen.payload) continue;
        const sampleId = entityId.replace(/^sample:/, '');
        const existingRec = await db.loadSample(sampleId);
        if (existingRec) {
          const currentHash = sha256Hex(bytesToBase64(encodeWav(
            { sampleRate: existingRec.sampleRate, channels: existingRec.channels }, 24,
          )));
          if (currentHash === chosen.payloadHash) continue;
        }
        const data = decodeWav(base64ToBytes(chosen.payload));
        if (!data?.channels[0]?.length) continue;
        await db.saveSample({
          id: sampleId,
          name: typeof chosen.meta?.name === 'string' ? chosen.meta.name : 'Sample synchronisé',
          sampleRate: data.sampleRate,
          duration: data.channels[0].length / data.sampleRate,
          channels: data.channels.length,
          source: 'import',
          ...(typeof chosen.meta?.bpm === 'number' ? { bpm: chosen.meta.bpm } : {}),
          ...(typeof chosen.meta?.key === 'string' ? { key: chosen.meta.key } : {}),
          createdAt: chosen.createdAt,
        }, data);
        appliedSamples++;
        continue;
      }
      if (chosen.kind !== 'project') continue;
      if (state.deleted) {
        const current = await readStoredProject(entityId);
        if (current.kind === 'ok' && !current.conflictOnly) {
          await one('projects', 'readwrite', (s) => s.delete(entityId) as IDBRequest<undefined>);
          baseRevisions.delete(entityId);
          deletedProjects.push(entityId);
        }
        continue;
      }
      if (!chosen.payload) continue;
      let project: Project;
      try { project = JSON.parse(chosen.payload) as Project; } catch { continue; }
      if (!project || project.id !== entityId) continue;
      const current = await readStoredProject(entityId);
      if (current.kind === 'future') continue; // anti-downgrade : jamais écrasé
      if (current.kind === 'ok' && !current.conflictOnly
        && JSON.stringify(current.project) === chosen.payload) continue;
      await saveProjectAtomic(project, null, { force: true, snapshot: false });
      appliedProjects.push(entityId);
    }
    return { report, fromDevice: parsed.deviceId, appliedProjects, deletedProjects, appliedSamples };
  },
  /** Fil de collaboration d'un projet (têtes DAG fusionnées, rien perdu). */
  async loadCollabDoc(projectId: string): Promise<CollabDoc | null> {
    const store = new MemoryVersionStore();
    for (const v of await db.listAllVersions()) {
      if (v.entityId === collabEntityId(projectId)) store.put(v);
    }
    return collabDocFromStore(store, projectId);
  },
  /** Écrit le fil comme nouvelle version DAG persistée (parents = têtes). */
  async saveCollabDoc(doc: CollabDoc): Promise<void> {
    const store = new MemoryVersionStore();
    for (const v of await db.listAllVersions()) {
      if (v.entityId === collabEntityId(doc.projectId)) store.put(v);
    }
    const version = appendCollabDoc(store, doc, deviceId());
    await tx<undefined>('versions', 'readwrite', (t) => {
      t.objectStore('versions').put(version);
      return undefined;
    });
  },
  /**
   * Bundle de partage d'UN projet (versions + commentaires + samples
   * référencés). Les samples sont d'abord matérialisés en versions, comme
   * dans exportSyncBundle, pour que le destinataire reçoive l'audio.
   */
  async exportCollabBundle(projectId: string): Promise<string> {
    const store = new MemoryVersionStore();
    for (const v of await db.listAllVersions()) store.put(v);
    await materializeSampleVersions(store, false);
    const project = await db.loadProject(projectId).catch(() => undefined);
    return exportCollabBundle(store, projectId, deviceId(), project?.library ?? []);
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
          infos.push({
            id: p.id, name: p.name, genre: p.genre, bpm: p.bpm, updatedAt: p.updatedAt,
            ...(p.crew?.free?.label ? { freeLabel: p.crew.free.label } : {}),
            ...(stored.kind === 'ok' && stored.conflict
              ? { conflict: { savedAt: stored.conflict.savedAt, writerId: stored.conflict.writerId } }
              : {}),
            ...(stored.kind === 'ok' && stored.conflictOnly ? { conflictOnly: true } : {}),
          });
        }
        cursor.continue();
      };
      return undefined;
    });
    return infos.sort((a, b) => (Number.isFinite(b.updatedAt) ? b.updatedAt : 0) - (Number.isFinite(a.updatedAt) ? a.updatedAt : 0));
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
      if (stored.kind === 'ok') {
        out.push(stored.project);
        // La version en conflit référence peut-être d'autres samples :
        // les protéger aussi de la purge tant qu'elle est récupérable.
        if (stored.conflict && !stored.conflictOnly) out.push(stored.conflict.project);
      }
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
