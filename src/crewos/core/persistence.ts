/**
 * CrewOS — persistance du workspace : IndexedDB d'abord, jamais de perte
 * silencieuse.
 *
 * Avant : tout le workspace tenait dans une clé localStorage écrite en
 * try/catch avec un commentaire « quota plein : l'app continue en mémoire » —
 * au-delà de ~5 Mo (snapshots BackupMesh inclus dans l'état !), chaque
 * modification était perdue au redémarrage sans le moindre signal, et un
 * JSON corrompu au chargement repartait sur la démo en écrasant l'original
 * à la première sauvegarde.
 *
 * Maintenant :
 * - le workspace vit dans IndexedDB (quota en Go, surtout sur le Xiaomi
 *   1 To), en enveloppe versionnée avec checksum ;
 * - deux slots, `current` et `previous`, rotés dans une seule transaction :
 *   si `current` est corrompu (crash, écriture interrompue, bit rot), il
 *   part en quarantaine et `previous` est restauré, avec signal explicite ;
 * - toute donnée illisible est mise en quarantaine (bornée, exportable,
 *   purgeable) au lieu d'être jetée ;
 * - l'ancien format localStorage brut et les anciens bundles sont migrés
 *   sans perte ; un format plus récent que cette version de l'app n'est
 *   JAMAIS écrasé (protection anti-downgrade) ;
 * - quota plein = statut explicite + alerte + purge de quarantaine +
 *   nouvel essai, l'état reste en mémoire et « dirty » jusqu'à réussite ;
 * - si IndexedDB est indisponible/bloqué, repli localStorage explicite
 *   (statut « dégradé »), pas un silence ;
 * - backup complet bout-en-bout : état + blobs audio (base64), checksum,
 *   validation totale avant la moindre écriture, snapshot pré-restauration.
 *
 * Le backend est injectable pour tester en Node sans IndexedDB.
 */
import {
  idbAvailable, kvDelete, kvGet, kvPutMany, putBlobsAndKv,
  quarantineDelete, quarantineGetAll, quarantinePut,
} from './idb';
import type { WorkspaceState } from './types';
import { validateInternalWorkspaceState, WORKSPACE_INTERNAL_MAX_CHARS } from './workspace';
import { decryptText, encryptText } from './phase';

/* ------------------------------------------------------------------ */
/* Checksum (cyrb53) : détecte corruption/troncature, pas un MAC       */
/* ------------------------------------------------------------------ */

export function checksum(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

/* ------------------------------------------------------------------ */
/* Enveloppe de stockage + migrations                                  */
/* ------------------------------------------------------------------ */

export const ENVELOPE_FORMAT = 'crewos-workspace';
export const ENVELOPE_VERSION = 2;
/** Ancienne clé localStorage (état brut v1) : lue pour migration, jamais réécrite. */
export const LEGACY_STORAGE_KEY = 'crewos-workspace-v1';

export interface Envelope {
  format: typeof ENVELOPE_FORMAT;
  envelopeVersion: typeof ENVELOPE_VERSION;
  savedAt: number;
  checksum: string;
  /**
   * Révision monotone de l'écriture (garde multi-onglet) : un onglet dont la
   * base est plus ancienne que le slot `current` ne l'écrase jamais.
   * Absente des anciennes enveloppes (= révision 0, rétrocompatible).
   */
  revision?: number;
  /** Onglet/processus auteur de l'écriture (diagnostic de conflit). */
  writerId?: string;
  state: WorkspaceState;
}

export function encodeEnvelope(
  state: WorkspaceState,
  savedAt = Date.now(),
  revision?: number,
  writerId?: string,
): string {
  const stateJson = JSON.stringify(state);
  const meta: Omit<Envelope, 'state'> = {
    format: ENVELOPE_FORMAT,
    envelopeVersion: ENVELOPE_VERSION,
    savedAt,
    checksum: checksum(stateJson),
    ...(revision !== undefined ? { revision } : {}),
    ...(writerId ? { writerId } : {}),
  };
  // Réutilise stateJson : ne pas re-sérialiser un workspace de dizaines de Mo.
  return `${JSON.stringify(meta).slice(0, -1)},"state":${stateJson}}`;
}

export type StoredParse =
  | {
      ok: true;
      state: WorkspaceState;
      /** D'où vient l'état : enveloppe actuelle, ancien brut, ancien bundle. */
      source: 'envelope' | 'legacy-raw' | 'legacy-bundle';
      savedAt: number | null;
      /** Révision d'écriture (0 pour les formats antérieurs à la garde). */
      revision: number;
      writerId: string | null;
    }
  | { ok: false; reason: string; /** Format plus récent : ne jamais écraser. */ futureVersion: boolean };

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Valide un état candidat via le schéma unique, profil INTERNE (plafond large). */
function validateState(
  state: unknown,
  options: { secretScan?: boolean; knownChars?: number } = {},
): { ok: true; state: WorkspaceState } | { ok: false; reason: string; futureVersion: boolean } {
  if (!isObj(state)) return { ok: false, reason: 'État non-objet.', futureVersion: false };
  if (typeof state.version === 'number' && state.version > 1) {
    return {
      ok: false,
      reason: `Workspace en version ${state.version}, cette version de l’app ne connaît que la 1.`,
      futureVersion: true,
    };
  }
  const result = validateInternalWorkspaceState(state, options);
  if (!result.ok) return { ok: false, reason: result.error, futureVersion: false };
  return { ok: true, state: result.state };
}

/**
 * Lit un contenu stocké quel que soit son âge : enveloppe v2, état brut v1
 * (ancien localStorage), ou bundle SyncBridge v1. Tout le reste est refusé
 * avec une raison — à l'appelant de mettre en quarantaine, pas de jeter.
 */
export function parseStoredWorkspace(raw: string): StoredParse {
  // Plafond interne large, vérifié avant le parse : nos propres données ne
  // sont jamais refusées au plafond d'import externe (5 Mo), mais un slot
  // démesuré reste refusé explicitement plutôt que parsé sans borne.
  if (raw.length > WORKSPACE_INTERNAL_MAX_CHARS + 1024 * 1024) {
    return {
      ok: false,
      reason: `Workspace stocké trop gros (${(raw.length / 1024 / 1024).toFixed(0)} Mo, max ${Math.round(WORKSPACE_INTERNAL_MAX_CHARS / 1024 / 1024)} Mo).`,
      futureVersion: false,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'JSON illisible (tronqué ou corrompu).', futureVersion: false };
  }
  if (!isObj(parsed)) return { ok: false, reason: 'Racine non-objet.', futureVersion: false };

  if (parsed.format === ENVELOPE_FORMAT) {
    if (typeof parsed.envelopeVersion === 'number' && parsed.envelopeVersion > ENVELOPE_VERSION) {
      return {
        ok: false,
        reason: `Enveloppe en version ${parsed.envelopeVersion}, cette version de l’app ne connaît que la ${ENVELOPE_VERSION}.`,
        futureVersion: true,
      };
    }
    if (parsed.envelopeVersion !== ENVELOPE_VERSION) {
      return { ok: false, reason: `Version d’enveloppe inconnue : ${String(parsed.envelopeVersion)}.`, futureVersion: false };
    }
    if (typeof parsed.checksum !== 'string' || !isObj(parsed.state)) {
      return { ok: false, reason: 'Enveloppe incomplète (checksum ou état manquant).', futureVersion: false };
    }
    if (checksum(JSON.stringify(parsed.state)) !== parsed.checksum) {
      return { ok: false, reason: 'Checksum invalide : contenu altéré ou écriture interrompue.', futureVersion: false };
    }
    const checked = validateState(parsed.state, { knownChars: raw.length });
    if (!checked.ok) return checked;
    return {
      ok: true,
      state: checked.state,
      source: 'envelope',
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : null,
      revision: typeof parsed.revision === 'number' && Number.isFinite(parsed.revision) && parsed.revision > 0
        ? Math.floor(parsed.revision)
        : 0,
      writerId: typeof parsed.writerId === 'string' ? parsed.writerId : null,
    };
  }

  if (parsed.format === 'crewos-bundle') {
    if (typeof parsed.bundleVersion === 'number' && parsed.bundleVersion > 1) {
      return { ok: false, reason: `Bundle en version ${parsed.bundleVersion} non supportée.`, futureVersion: true };
    }
    // Bundle retrouvé dans NOTRE stockage : profil interne, pas le plafond
    // d'import externe — sinon un workspace > 5 Mo migré serait refusé.
    const result = validateInternalWorkspaceState(parsed.state, { knownChars: raw.length });
    if (!result.ok) return { ok: false, reason: result.error, futureVersion: false };
    return { ok: true, state: result.state, source: 'legacy-bundle', savedAt: null, revision: 0, writerId: null };
  }

  // Ancien format : l'état brut directement (clé localStorage v1).
  if (parsed.version === 1 || (typeof parsed.version === 'number' && parsed.version > 1)) {
    const checked = validateState(parsed, { knownChars: raw.length });
    if (!checked.ok) return checked;
    return { ok: true, state: checked.state, source: 'legacy-raw', savedAt: null, revision: 0, writerId: null };
  }

  return { ok: false, reason: 'Format de stockage inconnu.', futureVersion: false };
}

/* ------------------------------------------------------------------ */
/* Backends                                                            */
/* ------------------------------------------------------------------ */

export interface KvBackend {
  name: 'indexeddb' | 'localstorage' | 'memory';
  get(key: string): Promise<string | null>;
  /** Écritures groupées ; atomiques sur IndexedDB, séquentielles sinon. */
  putMany(entries: ReadonlyArray<readonly [string, string]>): Promise<void>;
  delete(key: string): Promise<void>;
  quarantinePut(key: string, value: string): Promise<void>;
  quarantineList(): Promise<Array<{ key: string; value: string }>>;
  quarantineDelete(key: string): Promise<void>;
}

export function indexedDbBackend(): KvBackend {
  return {
    name: 'indexeddb',
    get: kvGet,
    putMany: kvPutMany,
    delete: kvDelete,
    quarantinePut,
    quarantineList: quarantineGetAll,
    quarantineDelete,
  };
}

const LS_KV_PREFIX = 'crewos-kv:';
const LS_QUARANTINE_PREFIX = 'crewos-quarantine:';

export function localStorageBackend(storage: Storage): KvBackend {
  const listPrefixed = (prefix: string) => {
    const out: Array<{ key: string; value: string }> = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k?.startsWith(prefix)) {
        const v = storage.getItem(k);
        if (v !== null) out.push({ key: k.slice(prefix.length), value: v });
      }
    }
    return out;
  };
  return {
    name: 'localstorage',
    get: async (key) => storage.getItem(LS_KV_PREFIX + key),
    putMany: async (entries) => {
      // Pas d'atomicité possible : l'appelant ordonne previous avant
      // current, donc un échec au milieu laisse un slot valide.
      for (const [key, value] of entries) storage.setItem(LS_KV_PREFIX + key, value);
    },
    delete: async (key) => storage.removeItem(LS_KV_PREFIX + key),
    quarantinePut: async (key, value) => storage.setItem(LS_QUARANTINE_PREFIX + key, value),
    quarantineList: async () => listPrefixed(LS_QUARANTINE_PREFIX),
    quarantineDelete: async (key) => storage.removeItem(LS_QUARANTINE_PREFIX + key),
  };
}

/** Backend mémoire : tests et dernier recours explicite. */
export function memoryBackend(): KvBackend & { dump: () => Map<string, string> } {
  const kv = new Map<string, string>();
  const quarantine = new Map<string, string>();
  return {
    name: 'memory',
    get: async (key) => kv.get(key) ?? null,
    putMany: async (entries) => {
      for (const [key, value] of entries) kv.set(key, value);
    },
    delete: async (key) => void kv.delete(key),
    quarantinePut: async (key, value) => void quarantine.set(key, value),
    quarantineList: async () => [...quarantine].map(([key, value]) => ({ key, value })),
    quarantineDelete: async (key) => void quarantine.delete(key),
    dump: () => new Map(kv),
  };
}

export function isQuotaError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const code = (e as { code?: number }).code;
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014
  );
}

/* ------------------------------------------------------------------ */
/* Statut                                                              */
/* ------------------------------------------------------------------ */

export type PersistencePhase =
  | 'loading'
  | 'ready'
  | 'saving'
  | 'saved'
  | 'recovered'
  | 'quota'
  | 'error'
  | 'degraded'
  | 'conflict'
  | 'readonly-future';

export interface PersistenceStatus {
  phase: PersistencePhase;
  backend: KvBackend['name'];
  message: string;
  lastSavedAt: number | null;
  /** Des modifications en mémoire ne sont pas encore sur le disque. */
  dirty: boolean;
  quarantineCount: number;
}

/* ------------------------------------------------------------------ */
/* WorkspacePersistence : slots A/B, quarantaine, file d'écriture      */
/* ------------------------------------------------------------------ */

const SLOT_CURRENT = 'workspace:current';
const SLOT_PREVIOUS = 'workspace:previous';
const SLOT_PRE_RESTORE = 'workspace:pre-restore';
/** État local refusé par la garde multi-onglet : conservé, jamais jeté. */
const SLOT_CONFLICT = 'workspace:conflict';
const BROADCAST_CHANNEL = 'crewos-workspace';
const STORAGE_PING_KEY = 'crewos-workspace-ping';
export const QUARANTINE_MAX_ENTRIES = 5;
/** Au-delà, on garde tête+queue : assez pour diagnostiquer, borné en quota. */
export const QUARANTINE_MAX_CHARS = 2 * 1024 * 1024;

export interface LoadOutcome {
  state: WorkspaceState | null;
  source: 'current' | 'previous' | 'legacy' | 'none';
  recovered: boolean;
  migrated: boolean;
  readOnlyFuture: boolean;
  message: string;
}

export interface PersistenceOptions {
  /** Ancienne clé localStorage à migrer (lue, puis effacée après écriture vérifiée). */
  legacy?: { read: () => string | null; clear: () => void };
  now?: () => number;
  /** Identité de cet onglet/processus (tests multi-onglet). */
  writerId?: string;
  /** Verrou d'écriture inter-onglet injectable (défaut : Web Locks si dispo). */
  lock?: <T>(fn: () => Promise<T>) => Promise<T>;
  /** BroadcastChannel + ping storage (défaut : navigateur uniquement). */
  broadcast?: boolean;
}

export class WorkspacePersistence {
  private status: PersistenceStatus;
  private listeners = new Set<(s: PersistenceStatus) => void>();
  private lastRaw: string | null = null;
  private readOnlyFuture = false;
  private queue: Promise<void> = Promise.resolve();
  private pendingState: WorkspaceState | null = null;
  private pendingWaiters: Array<(ok: boolean) => void> = [];
  private saving = false;
  private readonly now: () => number;
  readonly writerId: string;
  /** Révision du slot current sur laquelle cet onglet est basé. */
  private baseRevision = 0;
  private lastStateJson: string | null = null;
  private overwriteAuthorized = false;
  private externalChangeHandler: (() => void) | null = null;
  private channel: BroadcastChannel | null = null;

  constructor(
    private backend: KvBackend,
    private options: PersistenceOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.writerId = options.writerId
      ?? `tab-${this.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    this.setupExternalSignals();
    this.status = {
      phase: 'loading',
      backend: backend.name,
      message: 'Chargement du workspace…',
      lastSavedAt: null,
      dirty: false,
      quarantineCount: 0,
    };
  }

  getStatus(): PersistenceStatus {
    return this.status;
  }

  subscribe(listener: (s: PersistenceStatus) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /**
   * Signaux inter-onglet : BroadcastChannel, doublé d'un ping localStorage
   * (événement `storage`) pour les navigateurs sans BroadcastChannel.
   * Le signal ne transporte aucune donnée, juste « révision N écrite ».
   */
  private setupExternalSignals(): void {
    if (this.options.broadcast === false || typeof window === 'undefined') return;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        this.channel = new BroadcastChannel(BROADCAST_CHANNEL);
        this.channel.onmessage = (event: MessageEvent) => {
          const data = event.data as { type?: string; revision?: number; writerId?: string } | null;
          if (data?.type === 'crewos-workspace-saved' && typeof data.revision === 'number') {
            this.handleExternalSave(data.revision, data.writerId ?? '');
          }
        };
      }
    } catch {
      this.channel = null;
    }
    try {
      window.addEventListener('storage', (event) => {
        if (event.key !== STORAGE_PING_KEY || !event.newValue) return;
        try {
          const data = JSON.parse(event.newValue) as { revision?: number; writerId?: string };
          if (typeof data.revision === 'number') this.handleExternalSave(data.revision, data.writerId ?? '');
        } catch {
          /* ping illisible : la garde de révision à l'écriture reste le filet */
        }
      });
    } catch {
      /* pas d'écoute storage : idem */
    }
  }

  private broadcastSaved(revision: number): void {
    const payload = { type: 'crewos-workspace-saved', revision, writerId: this.writerId };
    try {
      this.channel?.postMessage(payload);
    } catch {
      /* canal fermé */
    }
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(STORAGE_PING_KEY, JSON.stringify(payload));
      }
    } catch {
      /* quota/navigation privée : BroadcastChannel suffit en général */
    }
  }

  /** L'UI s'abonne ici pour adopter l'état d'un autre onglet quand c'est sûr. */
  setExternalChangeHandler(handler: (() => void) | null): void {
    this.externalChangeHandler = handler;
  }

  /**
   * Un autre onglet a écrit une révision plus récente. Si cet onglet n'a
   * rien de non sauvegardé, l'UI peut adopter le nouvel état ; sinon on ne
   * touche à rien et on le dit — la garde de révision refusera l'écrasement
   * et conservera l'état local dans le slot conflit.
   */
  handleExternalSave(revision: number, writerId: string): void {
    if (writerId === this.writerId || revision <= this.baseRevision) return;
    if (this.status.dirty || this.pendingState !== null || this.saving) {
      this.setStatus({
        phase: 'conflict',
        dirty: true,
        message:
          'Un autre onglet a sauvegardé une version plus récente du workspace. ' +
          'Tes modifications ici ne l’écraseront pas : elles seront conservées dans un slot de conflit. ' +
          'Recharge le workspace depuis SyncBridge pour repartir de la version la plus récente.',
      });
      return;
    }
    this.externalChangeHandler?.();
  }

  get revision(): number {
    return this.baseRevision;
  }

  /** Rien de local non sauvegardé : adoption externe envisageable. */
  isCleanForAdoption(): boolean {
    return !this.status.dirty && this.pendingState === null && !this.saving;
  }

  /**
   * Adoption multi-onglet sans course (P2-1) : lit le slot current SANS
   * muter la base (l'ancien load() avançait baseRevision même si l'UI
   * refusait ensuite l'adoption à cause d'une modification pendant le
   * chargement async — la sauvegarde locale suivante passait alors la
   * garde et écrasait l'autre onglet). La propreté est revérifiée après
   * la lecture, juste avant de committer la nouvelle base : si une
   * modification locale est arrivée entre-temps, on refuse, la base
   * reste l'ancienne, et la garde de révision conservera l'état local
   * dans le slot conflit au lieu d'écraser. Renvoie l'état à adopter
   * (l'appelant dispatche et purge son undo), ou null.
   */
  async adoptExternalIfClean(stillClean: () => boolean): Promise<WorkspaceState | null> {
    if (!this.isCleanForAdoption() || !stillClean()) return null;
    const currentRaw = await this.backend.get(SLOT_CURRENT).catch(() => null);
    if (currentRaw === null || currentRaw === this.lastRaw) return null;
    const parsed = parseStoredWorkspace(currentRaw);
    if (!parsed.ok) {
      if (parsed.futureVersion) {
        this.readOnlyFuture = true;
        this.setStatus({
          phase: 'readonly-future', dirty: false,
          message: `${parsed.reason} Tes données sont intactes mais cette version de l’app ne peut pas les ouvrir ni les écraser. Mets l’app à jour.`,
        });
      }
      return null;
    }
    if (parsed.revision <= this.baseRevision) return null;
    // Revérification après l'await : modification locale pendant la
    // lecture = adoption refusée, base inchangée, conflit signalé.
    if (!this.isCleanForAdoption() || !stillClean()) {
      this.setStatus({
        phase: 'conflict',
        dirty: true,
        message:
          'Un autre onglet a sauvegardé une version plus récente du workspace pendant que tu modifiais celui-ci. ' +
          'Tes modifications ici ne l’écraseront pas : elles seront conservées dans un slot de conflit. ' +
          'Recharge le workspace depuis SyncBridge pour repartir de la version la plus récente.',
      });
      return null;
    }
    this.lastRaw = currentRaw;
    this.baseRevision = parsed.revision;
    this.lastStateJson = JSON.stringify(parsed.state);
    this.setStatus({
      phase: this.backend.name === 'indexeddb' ? 'saved' : 'degraded',
      message: 'Workspace adopté depuis un autre onglet (version la plus récente).',
      lastSavedAt: parsed.savedAt,
      dirty: false,
    });
    return parsed.state;
  }

  private setStatus(patch: Partial<PersistenceStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const listener of this.listeners) {
      try {
        listener(this.status);
      } catch {
        /* un écouteur cassé ne doit pas casser la sauvegarde */
      }
    }
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('crewos:persistence', { detail: this.status }));
    }
  }

  /* ---------------- quarantaine ---------------- */

  /**
   * Met un contenu illisible de côté au lieu de le jeter. Bornée en nombre
   * et en taille ; si la quarantaine elle-même échoue (quota), on le dit
   * dans le statut plutôt que de prétendre que tout va bien.
   */
  async quarantine(raw: string, reason: string, origin: string): Promise<boolean> {
    const at = this.now();
    const truncated = raw.length > QUARANTINE_MAX_CHARS;
    const kept = truncated
      ? `${raw.slice(0, QUARANTINE_MAX_CHARS / 2)}\n…[tronqué, ${raw.length} caractères au total]…\n${raw.slice(-QUARANTINE_MAX_CHARS / 2)}`
      : raw;
    const entry = JSON.stringify({ at, origin, reason, truncated, raw: kept });
    const key = `${at}-${checksum(raw).slice(0, 8)}`;
    try {
      await this.backend.quarantinePut(key, entry);
      await this.pruneQuarantine(QUARANTINE_MAX_ENTRIES);
      const list = await this.backend.quarantineList().catch(() => []);
      this.setStatus({ quarantineCount: list.length });
      return true;
    } catch {
      return false;
    }
  }

  async listQuarantine(): Promise<Array<{ key: string; at: number; origin: string; reason: string; chars: number }>> {
    const list = await this.backend.quarantineList();
    return list
      .map(({ key, value }) => {
        try {
          const parsed = JSON.parse(value) as { at?: number; origin?: string; reason?: string; raw?: string };
          return {
            key,
            at: typeof parsed.at === 'number' ? parsed.at : 0,
            origin: parsed.origin ?? '?',
            reason: parsed.reason ?? '?',
            chars: typeof parsed.raw === 'string' ? parsed.raw.length : value.length,
          };
        } catch {
          return { key, at: 0, origin: '?', reason: 'Entrée de quarantaine illisible', chars: value.length };
        }
      })
      .sort((a, b) => b.at - a.at);
  }

  /** Export JSON de la quarantaine (diagnostic/récupération manuelle). */
  async exportQuarantine(): Promise<string> {
    const list = await this.backend.quarantineList();
    return JSON.stringify(
      { format: 'crewos-quarantine', exportedAt: new Date(this.now()).toISOString(), entries: list },
      null,
      2,
    );
  }

  async pruneQuarantine(keepNewest: number): Promise<number> {
    const entries = await this.listQuarantine();
    let removed = 0;
    for (const entry of entries.slice(Math.max(0, keepNewest))) {
      await this.backend.quarantineDelete(entry.key);
      removed++;
    }
    if (removed) {
      this.setStatus({ quarantineCount: Math.max(0, entries.length - removed) });
    }
    return removed;
  }

  /* ---------------- chargement / reprise après crash ---------------- */

  async load(): Promise<LoadOutcome> {
    const notes: string[] = [];
    let currentRaw: string | null = null;
    try {
      currentRaw = await this.backend.get(SLOT_CURRENT);
    } catch (e) {
      notes.push(`Lecture du slot principal impossible (${e instanceof Error ? e.message : String(e)}).`);
    }

    if (currentRaw !== null) {
      const parsed = parseStoredWorkspace(currentRaw);
      if (parsed.ok) {
        this.lastRaw = currentRaw;
        this.baseRevision = parsed.revision;
        this.lastStateJson = JSON.stringify(parsed.state);
        const migrated = parsed.source !== 'envelope';
        if (migrated) notes.push('Ancien format de workspace migré vers IndexedDB.');
        this.setStatus({
          phase: this.backend.name === 'indexeddb' ? 'ready' : 'degraded',
          message: notes.join(' ') || 'Workspace chargé.',
          lastSavedAt: parsed.savedAt,
          dirty: false,
        });
        void this.refreshQuarantineCount();
        return { state: parsed.state, source: 'current', recovered: false, migrated, readOnlyFuture: false, message: this.status.message };
      }
      if (parsed.futureVersion) {
        // Données d'une version plus récente : on ne touche à rien.
        this.readOnlyFuture = true;
        this.lastRaw = currentRaw;
        const message =
          `${parsed.reason} Tes données sont intactes mais cette version de l’app ne peut pas les ouvrir ni les écraser. ` +
          'Mets l’app à jour, ou force une réinitialisation depuis SyncBridge (export de quarantaine d’abord).';
        this.setStatus({ phase: 'readonly-future', message, dirty: false });
        return { state: null, source: 'none', recovered: false, migrated: false, readOnlyFuture: true, message };
      }
      const kept = await this.quarantine(currentRaw, parsed.reason, SLOT_CURRENT);
      notes.push(
        `Workspace principal corrompu (${parsed.reason})` +
          (kept ? ' — copie mise en quarantaine.' : ' — quarantaine impossible (quota ?).'),
      );
    }

    // Slot previous : reprise après crash/corruption.
    let previousRaw: string | null = null;
    try {
      previousRaw = await this.backend.get(SLOT_PREVIOUS);
    } catch {
      /* signalé via l'absence de reprise ci-dessous */
    }
    if (previousRaw !== null) {
      const parsed = parseStoredWorkspace(previousRaw);
      if (parsed.ok) {
        this.lastRaw = previousRaw;
        this.baseRevision = parsed.revision;
        this.lastStateJson = JSON.stringify(parsed.state);
        // Réparer current à partir de previous, sans toucher à previous.
        try {
          await this.backend.putMany([[SLOT_CURRENT, previousRaw]]);
        } catch {
          notes.push('Réparation du slot principal impossible pour l’instant.');
        }
        const message = `${notes.join(' ')} État restauré depuis la sauvegarde précédente.`.trim();
        this.setStatus({ phase: 'recovered', message, lastSavedAt: parsed.savedAt, dirty: false });
        void this.refreshQuarantineCount();
        return { state: parsed.state, source: 'previous', recovered: true, migrated: parsed.source !== 'envelope', readOnlyFuture: false, message };
      }
      if (!parsed.futureVersion) {
        await this.quarantine(previousRaw, parsed.reason, SLOT_PREVIOUS);
        notes.push('La sauvegarde précédente est aussi illisible (quarantaine).');
      }
    }

    // Ancienne clé localStorage : migration sans perte.
    const legacyRaw = this.options.legacy?.read() ?? null;
    if (legacyRaw !== null) {
      const parsed = parseStoredWorkspace(legacyRaw);
      if (parsed.ok) {
        const message = `${notes.join(' ')} Workspace migré depuis l’ancien stockage localStorage.`.trim();
        this.setStatus({
          phase: notes.length ? 'recovered' : this.backend.name === 'indexeddb' ? 'ready' : 'degraded',
          message,
          dirty: true, // pas encore écrit dans le nouveau backend
        });
        void this.refreshQuarantineCount();
        return { state: parsed.state, source: 'legacy', recovered: notes.length > 0, migrated: true, readOnlyFuture: false, message };
      }
      if (parsed.futureVersion) {
        this.readOnlyFuture = true;
        const message = `${parsed.reason} Ancien stockage laissé intact, rien n’a été écrasé.`;
        this.setStatus({ phase: 'readonly-future', message, dirty: false });
        return { state: null, source: 'none', recovered: false, migrated: false, readOnlyFuture: true, message };
      }
      const kept = await this.quarantine(legacyRaw, parsed.reason, LEGACY_STORAGE_KEY);
      notes.push(
        `Ancien workspace localStorage illisible (${parsed.reason})` +
          (kept ? ' — copie mise en quarantaine, clé d’origine conservée.' : '.'),
      );
      // On ne clear() pas la clé legacy : c'est peut-être la seule copie.
    }

    const message = notes.length
      ? `${notes.join(' ')} Démarrage sur un workspace neuf — rien n’a été jeté, voir la quarantaine dans SyncBridge.`
      : 'Nouveau workspace.';
    this.setStatus({
      phase: notes.length ? 'recovered' : this.backend.name === 'indexeddb' ? 'ready' : 'degraded',
      message,
      dirty: false,
    });
    void this.refreshQuarantineCount();
    return { state: null, source: 'none', recovered: notes.length > 0, migrated: false, readOnlyFuture: false, message };
  }

  private async refreshQuarantineCount(): Promise<void> {
    try {
      const list = await this.backend.quarantineList();
      this.setStatus({ quarantineCount: list.length });
    } catch {
      /* compteur seulement */
    }
  }

  /* ---------------- sauvegarde ---------------- */

  /**
   * Sauvegarde coalescée et sérialisée : les appels pendant une écriture
   * partagent l'écriture suivante, qui lit l'état le plus récent. Résout
   * true seulement quand l'état est réellement sur le disque.
   */
  save(state: WorkspaceState): Promise<boolean> {
    if (this.readOnlyFuture) {
      this.setStatus({
        phase: 'readonly-future',
        dirty: true,
        message: 'Sauvegarde refusée : les données stockées viennent d’une version plus récente de l’app.',
      });
      return Promise.resolve(false);
    }
    this.pendingState = state;
    this.setStatus({ dirty: true });
    const result = new Promise<boolean>((resolve) => this.pendingWaiters.push(resolve));
    if (!this.saving) {
      this.saving = true;
      this.queue = this.queue.then(() => this.drain());
    }
    return result;
  }

  /** Attend la fin des écritures en cours (pagehide, avant restauration…). */
  async flush(): Promise<void> {
    await this.queue;
  }

  private async drain(): Promise<void> {
    try {
      while (this.pendingState) {
        const state = this.pendingState;
        this.pendingState = null;
        const waiters = this.pendingWaiters;
        this.pendingWaiters = [];
        const ok = await this.writeOnce(state);
        for (const resolve of waiters) resolve(ok);
        // Un état arrivé pendant l'écriture repart pour un tour.
      }
    } finally {
      this.saving = false;
    }
  }

  /** Verrou inter-onglet : Web Locks si disponible, sinon exécution directe (la garde de révision reste). */
  private async withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
    if (this.options.lock) return this.options.lock(fn);
    const locks = typeof navigator !== 'undefined'
      ? (navigator as { locks?: { request: (name: string, cb: () => Promise<T>) => Promise<T> } }).locks
      : undefined;
    if (locks?.request) return locks.request('crewos-workspace-save', fn);
    return fn();
  }

  /**
   * Le slot `current` a-t-il été écrit par un autre onglet depuis notre
   * base ? Lit et parse le slot ; un contenu futur compte comme changement
   * bloquant (anti-downgrade), un contenu corrompu non (on le remplacera,
   * il a été ou sera mis en quarantaine au chargement).
   */
  async hasExternalChange(): Promise<boolean> {
    if (this.overwriteAuthorized) return false;
    const currentRaw = await this.backend.get(SLOT_CURRENT).catch(() => null);
    if (currentRaw === null || currentRaw === this.lastRaw) return false;
    const parsed = parseStoredWorkspace(currentRaw);
    if (!parsed.ok) return parsed.futureVersion;
    return parsed.revision > this.baseRevision
      || (parsed.revision === this.baseRevision && this.lastRaw !== null && parsed.writerId !== this.writerId);
  }

  private async writeOnce(state: WorkspaceState): Promise<boolean> {
    const stateJson = JSON.stringify(state);
    if (stateJson === this.lastStateJson && !this.overwriteAuthorized) {
      // État identique à celui du slot (adoption multi-onglet, undo vers
      // l'état sauvegardé…) : ne pas réécrire ni rebroadcaster en boucle.
      this.setStatus({ dirty: this.pendingState !== null });
      return true;
    }
    return this.withWriteLock(() => this.writeOnceLocked(state, stateJson));
  }

  private async writeOnceLocked(state: WorkspaceState, stateJson: string): Promise<boolean> {
    if (stateJson === this.lastStateJson && !this.overwriteAuthorized) {
      this.setStatus({ dirty: this.pendingState !== null });
      return true;
    }
    // Garde multi-onglet, relue sous verrou : si un autre onglet a écrit
    // depuis notre base, on n'écrase pas. L'état local est conservé tel quel
    // dans le slot conflit (récupérable), le statut le dit, rien n'est perdu
    // d'aucun côté.
    const currentRaw = await this.backend.get(SLOT_CURRENT).catch(() => null);
    // Validité du slot remplacé, établie sans re-parser un workspace de
    // plusieurs dizaines de Mo à chaque sauvegarde.
    let currentValid = currentRaw !== null && currentRaw === this.lastRaw && this.lastStateJson !== null;
    if (currentRaw !== null && currentRaw !== this.lastRaw && !this.overwriteAuthorized) {
      const parsed = parseStoredWorkspace(currentRaw);
      currentValid = parsed.ok;
      if (!parsed.ok && parsed.futureVersion) {
        this.readOnlyFuture = true;
        this.setStatus({
          phase: 'readonly-future',
          dirty: true,
          message: `${parsed.reason} Sauvegarde refusée pour ne pas écraser des données plus récentes.`,
        });
        return false;
      }
      if (parsed.ok && (parsed.revision > this.baseRevision
        || (parsed.revision === this.baseRevision && this.lastRaw !== null && parsed.writerId !== this.writerId))) {
        let preserved = true;
        try {
          await this.backend.putMany([
            [SLOT_CONFLICT, encodeEnvelope(state, this.now(), this.baseRevision, this.writerId)],
          ]);
        } catch {
          preserved = false;
        }
        this.setStatus({
          phase: 'conflict',
          dirty: true,
          message:
            'Conflit multi-onglet : un autre onglet a sauvegardé une version plus récente, ' +
            'elle n’a pas été écrasée. ' +
            (preserved
              ? 'Tes modifications de cet onglet sont conservées dans un slot de conflit récupérable depuis SyncBridge. '
              : '⚠️ La conservation de tes modifications dans le slot de conflit a échoué (quota ?) : exporte un backup complet avant de recharger. ') +
            'Recharge le workspace depuis SyncBridge pour repartir de la version la plus récente.',
        });
        return false;
      }
    }

    const revision = this.baseRevision + 1;
    const raw = encodeEnvelope(state, this.now(), revision, this.writerId);
    this.setStatus({ phase: 'saving', message: 'Sauvegarde du workspace…' });
    const attempt = async (): Promise<void> => {
      // Rotation : previous reçoit l'état remplacé seulement s'il est
      // valide — jamais écraser une bonne sauvegarde par de la corruption.
      const entries: Array<readonly [string, string]> = [];
      const previousCandidate = currentValid
        ? currentRaw
        : this.lastStateJson !== null
          ? this.lastRaw
          : null;
      if (previousCandidate !== null) {
        entries.push([SLOT_PREVIOUS, previousCandidate]);
      }
      entries.push([SLOT_CURRENT, raw]);
      await this.backend.putMany(entries);
    };
    const commitLocal = () => {
      this.lastRaw = raw;
      this.lastStateJson = stateJson;
      this.baseRevision = revision;
      this.overwriteAuthorized = false;
      this.broadcastSaved(revision);
    };
    try {
      await attempt();
    } catch (e) {
      if (isQuotaError(e)) {
        // Libérer la quarantaine (données déjà illisibles) puis réessayer
        // une fois. On ne touche ni à previous ni aux blobs.
        const freed = await this.pruneQuarantine(1).catch(() => 0);
        try {
          await attempt();
          commitLocal();
          this.afterSuccessfulSave(
            `Quota de stockage atteint : quarantaine purgée (${freed} entrée(s)) et sauvegarde réussie. Pense à exporter un backup complet.`,
          );
          return true;
        } catch (retryError) {
          this.setStatus({
            phase: 'quota',
            dirty: true,
            message:
              `Stockage plein (${(raw.length / 1024 / 1024).toFixed(1)} Mo à écrire) : tes dernières modifications ` +
              'ne sont PAS sauvegardées. Exporte un backup complet depuis SyncBridge, libère de la place, ' +
              `puis modifie n’importe quoi pour relancer la sauvegarde. (${retryError instanceof Error ? retryError.message : String(retryError)})`,
          });
          return false;
        }
      }
      this.setStatus({
        phase: 'error',
        dirty: true,
        message:
          'Sauvegarde impossible : tes dernières modifications ne sont pas encore sur le disque. ' +
          `Elles seront réessayées à la prochaine modification. (${e instanceof Error ? e.message : String(e)})`,
      });
      return false;
    }
    commitLocal();
    this.afterSuccessfulSave(null);
    return true;
  }

  private afterSuccessfulSave(note: string | null): void {
    // Migration terminée seulement après écriture réussie : l'ancienne clé
    // peut partir, le nouvel emplacement fait foi.
    try {
      this.options.legacy?.clear();
    } catch {
      /* une clé legacy résiduelle sera ignorée tant que current est valide */
    }
    this.setStatus({
      phase: note ? 'quota' : this.backend.name === 'indexeddb' ? 'saved' : 'degraded',
      message:
        note ??
        (this.backend.name === 'indexeddb'
          ? 'Workspace sauvegardé (IndexedDB).'
          : 'Workspace sauvegardé en mode dégradé (localStorage, quota limité) : IndexedDB indisponible.'),
      lastSavedAt: this.now(),
      dirty: this.pendingState !== null,
    });
  }

  /**
   * Snapshot explicite avant restauration/import : jamais d'écrasement sec.
   * Slot dédié, hors rotation A/B : il survit au `workspace/replace` qui suit
   * et aux sauvegardes ultérieures (qui ne touchent que current/previous).
   * Écriture groupée avec previous : atomique sur IndexedDB.
   */
  async snapshotPreRestore(state: WorkspaceState): Promise<void> {
    await this.flush();
    // Même verrou que writeOnce (P2-2) : avant, snapshot/restauration
    // écrivaient hors verrou et pouvaient croiser la sauvegarde d'un
    // autre onglet (previous roté par-dessus la sienne, restauration
    // par-dessus son écriture plus récente).
    await this.withWriteLock(() => this.snapshotPreRestoreLocked(state));
  }

  /**
   * Snapshot sous verrou d'écriture déjà tenu, avec re-contrôle externe :
   * si un autre onglet a écrit depuis notre base, refuser plutôt que
   * snapshoter un état périmé par-dessus ses slots previous/pré-restauration.
   */
  private async snapshotPreRestoreLocked(state: WorkspaceState): Promise<void> {
    if (await this.hasExternalChange()) {
      this.setStatus({
        phase: 'conflict',
        dirty: true,
        message:
          'Snapshot refusé : un autre onglet a sauvegardé une version plus récente du workspace. ' +
          'Recharge le workspace depuis SyncBridge, puis relance l’opération si elle est toujours voulue.',
      });
      throw new Error(
        'Un autre onglet a sauvegardé une version plus récente du workspace : snapshot pré-restauration refusé, rien n’a été écrasé. Recharge le workspace depuis SyncBridge.',
      );
    }
    const raw = encodeEnvelope(state, this.now(), this.baseRevision, this.writerId);
    const entries: Array<readonly [string, string]> = [[SLOT_PRE_RESTORE, raw]];
    if (this.lastRaw !== null && this.lastStateJson !== null) {
      entries.push([SLOT_PREVIOUS, this.lastRaw]);
    }
    await this.backend.putMany(entries);
  }

  /**
   * Restauration complète sous le verrou d'écriture (P2-2), pour
   * restoreFullBackup : flush des écritures locales, puis, verrou tenu,
   * re-contrôle d'un changement externe, snapshot pré-restauration et
   * écriture blobs+slot — aucun autre onglet ne peut s'intercaler entre
   * le contrôle et l'écriture. `write` reçoit l'enveloppe à committer
   * (révision suivante) ; noteSlotWritten resynchronise la base.
   */
  async runRestoreExclusive(
    currentState: WorkspaceState,
    restoredState: WorkspaceState,
    write: (rawEnvelope: string) => Promise<void>,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    await this.flush();
    return this.withWriteLock(async () => {
      if (await this.hasExternalChange()) {
        return {
          ok: false as const,
          error:
            'Restauration refusée : un autre onglet a sauvegardé une version plus récente du workspace. ' +
            'Recharge le workspace depuis SyncBridge, puis relance la restauration si elle est toujours voulue.',
        };
      }
      await this.snapshotPreRestoreLocked(currentState);
      const rawEnvelope = this.encodeForRestore(restoredState);
      await write(rawEnvelope);
      this.noteSlotWritten(rawEnvelope);
      return { ok: true as const };
    });
  }

  async loadPreRestore(): Promise<WorkspaceState | null> {
    const raw = await this.backend.get(SLOT_PRE_RESTORE).catch(() => null);
    if (!raw) return null;
    const parsed = parseStoredWorkspace(raw);
    return parsed.ok ? parsed.state : null;
  }

  /**
   * Restaure le snapshot pré-restauration en échangeant les rôles : l'état
   * actuel devient le nouveau snapshot (un second appel annule donc le
   * premier). Renvoie l'état à adopter, ou null s'il n'y a pas de snapshot.
   */
  async restorePreRestore(currentState: WorkspaceState): Promise<WorkspaceState | null> {
    await this.flush();
    // Échange sous verrou + re-contrôle externe (P2-2) : le snapshot lu et
    // celui écrit ne peuvent pas croiser la sauvegarde d'un autre onglet.
    return this.withWriteLock(async () => {
      const snapshot = await this.loadPreRestore();
      if (!snapshot) return null;
      await this.snapshotPreRestoreLocked(currentState);
      return snapshot;
    });
  }

  /** État local conservé lors d'un conflit multi-onglet, s'il existe. */
  async loadConflict(): Promise<WorkspaceState | null> {
    const raw = await this.backend.get(SLOT_CONFLICT).catch(() => null);
    if (!raw) return null;
    const parsed = parseStoredWorkspace(raw);
    return parsed.ok ? parsed.state : null;
  }

  async clearConflict(): Promise<void> {
    await this.backend.delete(SLOT_CONFLICT).catch(() => undefined);
  }

  /** Enveloppe de restauration (révision suivante) pour l'écriture atomique blobs+slot. */
  encodeForRestore(state: WorkspaceState): string {
    return encodeEnvelope(state, this.now(), this.baseRevision + 1, this.writerId);
  }

  /**
   * Écrit l'état restauré dans le slot current. Chemin historique : la
   * restauration passe désormais par runRestoreExclusive (verrou +
   * re-contrôle) ; ne pas appeler hors de ce verrou.
   */
  async commitRestoredState(state: WorkspaceState): Promise<void> {
    const raw = this.encodeForRestore(state);
    await this.backend.putMany([[SLOT_CURRENT, raw]]);
    this.noteSlotWritten(raw);
  }

  /** Écrit l'enveloppe de restauration fournie (sous verrou, voir runRestoreExclusive). */
  async writeRestoredEnvelope(rawEnvelope: string): Promise<void> {
    await this.backend.putMany([[SLOT_CURRENT, rawEnvelope]]);
  }

  /**
   * Échappatoire explicite (après export de quarantaine) : autorise
   * l'écrasement de données d'une version future. Jamais automatique.
   */
  async forceOverwriteFuture(): Promise<void> {
    const raw = await this.backend.get(SLOT_CURRENT).catch(() => null);
    if (raw !== null) await this.quarantine(raw, 'Écrasement forcé de données d’une version future, demandé par l’utilisateur.', SLOT_CURRENT);
    this.readOnlyFuture = false;
    this.lastRaw = null;
    this.lastStateJson = null;
    this.overwriteAuthorized = true;
    this.setStatus({ phase: 'ready', message: 'Écrasement autorisé : la prochaine sauvegarde remplacera les anciennes données (copie en quarantaine).' });
  }

  /** Le slot current a été écrit hors save() (restauration atomique) : resynchroniser la rotation A/B. */
  noteSlotWritten(raw: string): void {
    this.lastRaw = raw;
    const parsed = parseStoredWorkspace(raw);
    if (parsed.ok) {
      this.baseRevision = parsed.revision;
      this.lastStateJson = JSON.stringify(parsed.state);
      this.broadcastSaved(parsed.revision);
    }
    this.setStatus({ phase: 'saved', message: 'Workspace restauré et sauvegardé.', lastSavedAt: this.now(), dirty: false });
  }

  get isReadOnlyFuture(): boolean {
    return this.readOnlyFuture;
  }

  get backendName(): KvBackend['name'] {
    return this.backend.name;
  }
}

/**
 * Fabrique réelle : IndexedDB si elle répond (timeout anti-blocage par un
 * autre onglet), sinon repli localStorage explicite.
 */
export async function createWorkspacePersistence(timeoutMs = 3000): Promise<WorkspacePersistence> {
  const legacy = {
    read: () => {
      try {
        return localStorage.getItem(LEGACY_STORAGE_KEY);
      } catch {
        return null;
      }
    },
    clear: () => localStorage.removeItem(LEGACY_STORAGE_KEY),
  };
  if (idbAvailable()) {
    try {
      await Promise.race([
        kvGet(SLOT_CURRENT),
        new Promise((_, reject) => setTimeout(() => reject(new Error('IndexedDB ne répond pas (autre onglet ?).')), timeoutMs)),
      ]);
      return new WorkspacePersistence(indexedDbBackend(), { legacy });
    } catch {
      /* repli explicite ci-dessous */
    }
  }
  try {
    const probe = `${LS_KV_PREFIX}probe`;
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return new WorkspacePersistence(localStorageBackend(localStorage), { legacy });
  } catch {
    // Dernier recours : mémoire seule, statut dégradé visible. Mieux vaut
    // le dire que prétendre sauvegarder.
    return new WorkspacePersistence(memoryBackend(), { legacy });
  }
}

/** Quota réel de l'origine (navigator.storage), pour alerter avant le mur. */
export async function storageEstimate(): Promise<{
  usageBytes: number;
  quotaBytes: number;
  ratio: number;
  persisted: boolean | null;
} | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : null;
    return { usageBytes: usage, quotaBytes: quota, ratio: quota > 0 ? usage / quota : 0, persisted };
  } catch {
    return null;
  }
}

/** Demande le stockage persistant (anti-éviction navigateur), best effort. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Backup complet : état + blobs audio                                 */
/* ------------------------------------------------------------------ */

export const BACKUP_FORMAT = 'crewos-backup';
export const BACKUP_VERSION = 2;
/** Plafond du fichier de backup (JSON+base64) : explicite, jamais tronqué. */
export const BACKUP_MAX_CHARS = 256 * 1024 * 1024;
export const BACKUP_MAX_BLOBS = 10000;

export interface BackupBlob {
  mime: string;
  size: number;
  base64: string;
}

export interface FullBackup {
  format: typeof BACKUP_FORMAT;
  backupVersion: typeof BACKUP_VERSION;
  exportedAt: string;
  checksum: string;
  state: WorkspaceState;
  blobs: Record<string, BackupBlob>;
  /** Clés référencées par l'état mais absentes du stockage au moment de l'export. */
  missingBlobKeys: string[];
}

/** Toutes les clés de blobs référencées (samples, idées vocales, modules, snapshots imbriqués). */
export function collectReferencedBlobKeys(state: WorkspaceState): string[] {
  const keys = new Set<string>();
  let visited = 0;
  const walk = (value: unknown, depth: number): void => {
    if (depth > 12 || visited > 200000 || value === null || typeof value !== 'object') return;
    visited++;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if ((k === 'blobKey' || k === 'audioBlobKey') && typeof v === 'string' && v) keys.add(v);
      else walk(v, depth + 1);
    }
  };
  walk(state, 0);
  return [...keys];
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function base64DecodedSize(base64: string): number | null {
  if (base64.length % 4 !== 0 || !BASE64_RE.test(base64)) return null;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return (base64.length / 4) * 3 - padding;
}

export interface CreateBackupResult {
  json: string;
  includedBlobKeys: string[];
  missingBlobKeys: string[];
  chars: number;
}

/**
 * Construit le backup complet. Les blobs manquants sont listés, pas passés
 * sous silence ; au-delà du plafond, erreur explicite plutôt qu'un fichier
 * tronqué inutilisable.
 */
export async function createFullBackup(
  state: WorkspaceState,
  getBlobFn: (key: string) => Promise<Blob | null>,
  now = Date.now(),
): Promise<CreateBackupResult> {
  // Ne jamais produire un backup que notre propre restauration refuserait
  // (secret embarqué, état hors bornes internes) : échouer à l'export, pas
  // le jour où l'utilisateur en a besoin.
  const checked = validateInternalWorkspaceState(state, { secretScan: true });
  if (!checked.ok) throw new Error(`Backup refusé avant export : ${checked.error}`);
  const referenced = collectReferencedBlobKeys(state);
  if (referenced.length > BACKUP_MAX_BLOBS) {
    throw new Error(`Trop de blobs référencés (${referenced.length}, max ${BACKUP_MAX_BLOBS}) pour un seul fichier de backup.`);
  }
  const blobs: Record<string, BackupBlob> = {};
  const missing: string[] = [];
  let chars = JSON.stringify(state).length;
  for (const key of referenced) {
    const blob = await getBlobFn(key);
    if (!blob) {
      missing.push(key);
      continue;
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const base64 = bytesToBase64(bytes);
    chars += base64.length + key.length + 64;
    if (chars > BACKUP_MAX_CHARS) {
      throw new Error(
        `Backup trop gros (>${Math.round(BACKUP_MAX_CHARS / 1024 / 1024)} Mo) : exporte le bundle métadonnées ` +
          'et sauvegarde les fichiers audio séparément, ou réduis la bibliothèque.',
      );
    }
    blobs[key] = { mime: blob.type || 'application/octet-stream', size: bytes.length, base64 };
  }
  const payload = { state, blobs, missingBlobKeys: missing };
  const backup: FullBackup = {
    format: BACKUP_FORMAT,
    backupVersion: BACKUP_VERSION,
    exportedAt: new Date(now).toISOString(),
    checksum: checksum(JSON.stringify(payload)),
    state,
    blobs,
    missingBlobKeys: missing,
  };
  const json = JSON.stringify(backup);
  return { json, includedBlobKeys: Object.keys(blobs), missingBlobKeys: missing, chars: json.length };
}

export type BackupParse =
  | {
      ok: true;
      state: WorkspaceState;
      blobs: Record<string, BackupBlob>;
      missingBlobKeys: string[];
      /** Ancien bundle sans audio : restaurable, mais dit explicitement. */
      legacyWithoutAudio: boolean;
      summary: string;
    }
  | { ok: false; error: string };

/**
 * Valide un backup AVANT toute écriture : format, version, checksum, schéma
 * de l'état (secrets refusés), chaque blob (base64 strict, taille cohérente).
 * Accepte aussi l'ancien bundle SyncBridge et l'ancien état brut.
 */
export function parseFullBackup(raw: string): BackupParse {
  if (raw.length > BACKUP_MAX_CHARS) {
    return { ok: false, error: `Fichier trop gros (${(raw.length / 1024 / 1024).toFixed(0)} Mo, max ${Math.round(BACKUP_MAX_CHARS / 1024 / 1024)} Mo).` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Fichier illisible : ce n’est pas du JSON valide.' };
  }
  if (!isObj(parsed) || parsed.format !== BACKUP_FORMAT) {
    // Compat anciens formats : bundle v1 / état brut / enveloppe.
    const stored = parseStoredWorkspace(raw);
    if (!stored.ok) return { ok: false, error: stored.reason };
    const referenced = collectReferencedBlobKeys(stored.state);
    return {
      ok: true,
      state: stored.state,
      blobs: {},
      missingBlobKeys: referenced,
      legacyWithoutAudio: true,
      summary:
        `Ancien format sans audio embarqué (${stored.source}) : ${stored.state.samples.length} samples, ` +
        `${stored.state.notes.length} notes. Les ${referenced.length} fichier(s) audio référencé(s) ne sont pas dans ce fichier.`,
    };
  }
  if (typeof parsed.backupVersion === 'number' && parsed.backupVersion > BACKUP_VERSION) {
    return { ok: false, error: `Backup en version ${parsed.backupVersion}, cette version de l’app ne connaît que la ${BACKUP_VERSION}. Mets l’app à jour.` };
  }
  if (parsed.backupVersion !== BACKUP_VERSION) {
    return { ok: false, error: `Version de backup inconnue : ${String(parsed.backupVersion)}.` };
  }
  if (!isObj(parsed.blobs) || !Array.isArray(parsed.missingBlobKeys) || typeof parsed.checksum !== 'string') {
    return { ok: false, error: 'Backup incomplet (blobs, missingBlobKeys ou checksum manquant).' };
  }
  const payload = { state: parsed.state, blobs: parsed.blobs, missingBlobKeys: parsed.missingBlobKeys };
  if (checksum(JSON.stringify(payload)) !== parsed.checksum) {
    return { ok: false, error: 'Checksum invalide : fichier altéré ou tronqué, restauration refusée.' };
  }
  const checked = validateState(parsed.state, { secretScan: true, knownChars: raw.length });
  if (!checked.ok) return { ok: false, error: checked.reason };
  const blobEntries = Object.entries(parsed.blobs);
  if (blobEntries.length > BACKUP_MAX_BLOBS) {
    return { ok: false, error: `Trop de blobs dans le backup (${blobEntries.length}, max ${BACKUP_MAX_BLOBS}).` };
  }
  for (const [key, blob] of blobEntries) {
    if (!key || key.length > 512) return { ok: false, error: 'Clé de blob invalide dans le backup.' };
    if (!isObj(blob) || typeof blob.mime !== 'string' || typeof blob.size !== 'number' || typeof blob.base64 !== 'string') {
      return { ok: false, error: `Blob « ${key} » mal formé dans le backup.` };
    }
    const decoded = base64DecodedSize(blob.base64);
    if (decoded === null || decoded !== blob.size) {
      return { ok: false, error: `Blob « ${key} » corrompu (base64 ou taille incohérente).` };
    }
  }
  const missing = parsed.missingBlobKeys.filter((k): k is string => typeof k === 'string');
  return {
    ok: true,
    state: checked.state,
    blobs: parsed.blobs as Record<string, BackupBlob>,
    missingBlobKeys: missing,
    legacyWithoutAudio: false,
    summary:
      `${checked.state.samples.length} samples, ${checked.state.ideas.length} idées, ${checked.state.notes.length} notes, ` +
      `${blobEntries.length} fichier(s) audio embarqué(s)` +
      (missing.length ? `, ${missing.length} manquant(s) dès l’export` : '') +
      '.',
  };
}

export interface RestoreDeps {
  /** État actuel, snapshoté avant la moindre écriture. */
  currentState: WorkspaceState;
  persistence: WorkspacePersistence;
  putBlobFn: (key: string, blob: Blob) => Promise<void>;
}

export type RestoreResult =
  | { ok: true; state: WorkspaceState; restoredBlobKeys: string[]; missingBlobKeys: string[]; legacyWithoutAudio: boolean; summary: string }
  | { ok: false; error: string };

/**
 * Restauration bout-en-bout : validation totale d'abord (aucune écriture si
 * le fichier est invalide), snapshot pré-restauration, puis écriture des
 * blobs. L'état n'est rendu à l'appelant (qui le dispatche) qu'après le
 * succès des blobs : un échec en cours laisse l'ancien état en place, le
 * snapshot permet de revenir, et les blobs déjà écrits sont soit identiques
 * (mêmes clés) soit orphelins inoffensifs. Sur IndexedDB, blobs + slot
 * workspace partent dans une seule transaction.
 */
export async function restoreFullBackup(raw: string, deps: RestoreDeps): Promise<RestoreResult> {
  const parsed = parseFullBackup(raw);
  if (!parsed.ok) return { ok: false, error: parsed.error };

  // Décoder tout avant d'écrire quoi que ce soit.
  const decoded: Array<{ key: string; blob: Blob }> = [];
  try {
    for (const [key, blob] of Object.entries(parsed.blobs)) {
      decoded.push({ key, blob: new Blob([base64ToBytes(blob.base64).slice()], { type: blob.mime }) });
    }
  } catch {
    return { ok: false, error: 'Décodage audio impossible : backup corrompu, rien n’a été écrit.' };
  }

  // Garde multi-onglet sous verrou (P2-2) : re-contrôle d'un changement
  // externe, snapshot pré-restauration et écriture blobs+slot se font
  // verrou d'écriture tenu — restaurer par-dessus l'écriture plus récente
  // d'un autre onglet, ou croiser sa sauvegarde en cours, est impossible.
  // Refus explicite, rien n'est écrit.
  try {
    const outcome = await deps.persistence.runRestoreExclusive(
      deps.currentState,
      parsed.state,
      async (rawEnvelope) => {
        if (deps.persistence.backendName === 'indexeddb' && decoded.length) {
          await putBlobsAndKv(decoded, [[SLOT_CURRENT, rawEnvelope]]);
        } else {
          for (const { key, blob } of decoded) await deps.putBlobFn(key, blob);
          // Le slot current suit les blobs (et pas l'inverse) : un crash
          // entre les deux laisse l'ancien état en place, blobs orphelins
          // inoffensifs, snapshot pré-restauration intact dans son slot.
          await deps.persistence.writeRestoredEnvelope(rawEnvelope);
        }
      },
    );
    if (!outcome.ok) return { ok: false, error: outcome.error };
  } catch (e) {
    return {
      ok: false,
      error:
        'Écriture des fichiers audio interrompue : l’ancien workspace reste en place et un snapshot ' +
        `pré-restauration est conservé. (${e instanceof Error ? e.message : String(e)})`,
    };
  }
  return {
    ok: true,
    state: parsed.state,
    restoredBlobKeys: decoded.map((d) => d.key),
    missingBlobKeys: parsed.missingBlobKeys,
    legacyWithoutAudio: parsed.legacyWithoutAudio,
    summary: parsed.summary,
  };
}

/* ------------------------------------------------------------------ */
/* BackupMesh chiffré = backup COMPLET (état + audio), pas métadonnées */
/* ------------------------------------------------------------------ */

/**
 * Export chiffré BackupMesh : chiffre le backup complet (workspace + blobs
 * audio référencés), aligné sur SyncBridge. Avant, BackupMesh chiffrait le
 * seul bundle métadonnées : une restauration « réussie » perdait l'audio.
 * Les blobs manquants restent listés dans le résultat, jamais silencieux.
 */
export async function createEncryptedFullBackup(
  state: WorkspaceState,
  getBlobFn: (key: string) => Promise<Blob | null>,
  passphrase: string,
  now = Date.now(),
): Promise<CreateBackupResult & { encryptedJson: string }> {
  const backup = await createFullBackup(state, getBlobFn, now);
  const encryptedJson = await encryptText(backup.json, passphrase);
  return { ...backup, json: encryptedJson, encryptedJson, chars: encryptedJson.length };
}

/**
 * Déchiffre puis valide SANS rien écrire. Les anciens exports chiffrés
 * métadonnées-seules restent lisibles mais reviennent avec
 * `legacyWithoutAudio: true` et un résumé qui le dit explicitement.
 */
export async function decryptBackupForRestore(
  encryptedJson: string,
  passphrase: string,
): Promise<BackupParse & { plainJson?: string }> {
  let plainJson: string;
  try {
    plainJson = await decryptText(encryptedJson, passphrase);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Déchiffrement impossible.' };
  }
  const parsed = parseFullBackup(plainJson);
  return parsed.ok ? { ...parsed, plainJson } : parsed;
}
