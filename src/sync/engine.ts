// Moteur de synchronisation Xiaomi ↔ PC (vague 2, lot C).
//
// Principe « rien perdu » : chaque entité (projet, sample) a un graphe de
// versions immuables adressées par contenu (SHA-256). Synchroniser = union
// des graphes des deux appareils. Deux modifications concurrentes donnent
// deux têtes (conflit) : les deux restent dans l'historique, la tête
// affichée est choisie de façon déterministe (même résultat sur les deux
// appareils, sans serveur ni horloge fiable), et la prochaine modification
// locale crée une version de fusion dont les parents sont toutes les têtes.
//
// Ce module est pur et sans transport : il prouve localement conflits,
// reprise et intégrité. Le transport réel d'aujourd'hui est le fichier
// bundle (export/import) ; un transport LAN (mDNS + TLS) branchera les
// mêmes manifests/chunks sans changer le moteur — il n'existe pas encore
// et rien ici ne prétend le contraire.

// ------------------------------------------------------------------ SHA-256
// Implémentation synchrone (WebCrypto est asynchrone, le moteur doit
// pouvoir vérifier une version dans une transaction IndexedDB).
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(data: Uint8Array | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const bitLen = bytes.length * 8;
  const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 4, bitLen >>> 0);
  view.setUint32(padded.length - 8, Math.floor(bitLen / 2 ** 32));
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => ((x >>> n) | (x << (32 - n))) >>> 0;
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + s1 + ch + K[i]! + w[i]!) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, '0')).join('');
}

/** JSON canonique (clés triées) : même contenu ⇒ même hash, partout. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).filter((k) => rec[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`).join(',')}}`;
}

// ------------------------------------------------------------------ versions

export type SyncKind = 'project' | 'sample' | 'workspace';

export interface SyncVersion {
  /** sha256 de l'en-tête canonique (voir versionIdOf) */
  id: string;
  entityId: string;
  kind: SyncKind;
  /** versions dont celle-ci descend ; >1 = fusion de conflit */
  parents: string[];
  deviceId: string;
  /** horloge logique : max(parents)+1, départage sans horloge murale */
  lamport: number;
  createdAt: number;
  /** suppression : la version existe, le contenu est retiré (anti-résurrection) */
  deleted?: boolean;
  /** sha256 du payload ('' si deleted) */
  payloadHash: string;
  /** contenu sérialisé (JSON projet, ou base64 pour un sample) */
  payload: string | null;
  meta?: Record<string, string | number>;
}

function versionIdOf(v: Omit<SyncVersion, 'id'>): string {
  return sha256Hex(canonicalJson({
    entityId: v.entityId, kind: v.kind, parents: [...v.parents].sort(),
    deviceId: v.deviceId, lamport: v.lamport, createdAt: v.createdAt,
    deleted: !!v.deleted, payloadHash: v.payloadHash, meta: v.meta ?? {},
  }));
}

/** Intégrité complète : id recalculé + hash du payload. */
export function verifyVersion(v: SyncVersion): boolean {
  if (!v || typeof v.id !== 'string' || typeof v.entityId !== 'string') return false;
  if (!Array.isArray(v.parents) || v.parents.some((p) => typeof p !== 'string')) return false;
  if (v.deleted) {
    if (v.payload !== null || v.payloadHash !== '') return false;
  } else {
    if (typeof v.payload !== 'string') return false;
    if (sha256Hex(v.payload) !== v.payloadHash) return false;
  }
  return versionIdOf(v) === v.id;
}

export interface VersionStore {
  put(v: SyncVersion): void;
  get(id: string): SyncVersion | undefined;
  all(): SyncVersion[];
  byEntity(entityId: string): SyncVersion[];
}

export class MemoryVersionStore implements VersionStore {
  private map = new Map<string, SyncVersion>();
  put(v: SyncVersion): void { this.map.set(v.id, v); }
  get(id: string): SyncVersion | undefined { return this.map.get(id); }
  all(): SyncVersion[] { return [...this.map.values()]; }
  byEntity(entityId: string): SyncVersion[] {
    return this.all().filter((v) => v.entityId === entityId);
  }
}

/** Têtes d'une entité : versions qui ne sont parent d'aucune autre. */
export function headsOf(versions: SyncVersion[]): SyncVersion[] {
  const referenced = new Set<string>();
  for (const v of versions) for (const p of v.parents) referenced.add(p);
  return versions.filter((v) => !referenced.has(v.id));
}

/**
 * Tête affichée, déterministe sur tous les appareils : lamport le plus
 * haut, puis deviceId, puis id. Une suppression concurrente d'une
 * modification ne gagne jamais l'affichage (rien perdu) mais le conflit
 * est signalé ; une suppression seule (tête unique) supprime vraiment.
 */
export function chosenHead(versions: SyncVersion[]): SyncVersion | null {
  const heads = headsOf(versions);
  if (!heads.length) return null;
  const alive = heads.filter((v) => !v.deleted);
  const pool = alive.length ? alive : heads;
  return [...pool].sort((a, b) =>
    b.lamport - a.lamport
    || (a.deviceId < b.deviceId ? 1 : a.deviceId > b.deviceId ? -1 : 0)
    || (a.id < b.id ? 1 : -1))[0]!;
}

export interface EntityState {
  entityId: string;
  heads: SyncVersion[];
  chosen: SyncVersion | null;
  conflict: boolean;
  deleted: boolean;
  versionCount: number;
}

export function entityState(store: VersionStore, entityId: string): EntityState {
  const versions = store.byEntity(entityId);
  const heads = headsOf(versions);
  const chosen = chosenHead(versions);
  return {
    entityId, heads, chosen,
    conflict: heads.length > 1,
    deleted: !!chosen?.deleted && heads.length === 1,
    versionCount: versions.length,
  };
}

/**
 * Nouvelle version locale. Parents = toutes les têtes actuelles : éditer
 * après un conflit fusionne donc le conflit (les deux branches restent
 * dans l'historique, une seule tête subsiste).
 */
export function appendLocal(
  store: VersionStore,
  opts: {
    entityId: string; kind: SyncKind; deviceId: string;
    payload: string | null; deleted?: boolean; createdAt?: number;
    meta?: Record<string, string | number>;
    /** parents explicites (ex. version de conflit branchée sur sa base) */
    parents?: string[];
  },
): SyncVersion {
  const existing = store.byEntity(opts.entityId);
  const parents = opts.parents ?? headsOf(existing).map((v) => v.id);
  const parentLamport = parents.reduce(
    (max, id) => Math.max(max, store.get(id)?.lamport ?? 0), 0,
  );
  const draft: Omit<SyncVersion, 'id'> = {
    entityId: opts.entityId, kind: opts.kind, parents: [...parents].sort(),
    deviceId: opts.deviceId, lamport: parentLamport + 1,
    createdAt: opts.createdAt ?? Date.now(),
    ...(opts.deleted ? { deleted: true } : {}),
    payloadHash: opts.deleted || opts.payload === null ? '' : sha256Hex(opts.payload),
    payload: opts.deleted ? null : opts.payload,
    ...(opts.meta ? { meta: opts.meta } : {}),
  };
  const version: SyncVersion = { ...draft, id: versionIdOf(draft) };
  store.put(version);
  return version;
}

/** Restaurer = nouvelle version au contenu ancien, jamais une réécriture. */
export function restoreVersion(
  store: VersionStore, versionId: string, deviceId: string, createdAt?: number,
): SyncVersion {
  const target = store.get(versionId);
  if (!target) throw new Error('Version introuvable dans l’historique.');
  return appendLocal(store, {
    entityId: target.entityId, kind: target.kind, deviceId,
    payload: target.payload, deleted: !!target.deleted, createdAt,
    meta: { ...(target.meta ?? {}), restoredFrom: target.id.slice(0, 12) },
  });
}

/** Historique trié (lamport croissant, puis date, puis id) : stable partout. */
export function historyOf(store: VersionStore, entityId: string): SyncVersion[] {
  return store.byEntity(entityId).sort((a, b) =>
    a.lamport - b.lamport || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

// ------------------------------------------------------------------ fusion

export interface MergeReport {
  added: number;
  duplicates: number;
  rejected: Array<{ id: string; reason: string }>;
  /** entités en conflit après fusion (plusieurs têtes) */
  conflicts: string[];
  /** entités dont la tête choisie a changé */
  changedHeads: string[];
}

/**
 * Fusion = union vérifiée. Une version corrompue/altérée est rejetée et
 * dite, jamais appliquée ; une version dont un parent manque encore est
 * conservée (elle se rattachera quand le parent arrivera) plutôt que perdue.
 */
export function mergeVersions(store: VersionStore, incoming: SyncVersion[]): MergeReport {
  const before = new Map<string, string | null>();
  for (const v of store.all()) {
    if (!before.has(v.entityId)) before.set(v.entityId, chosenHead(store.byEntity(v.entityId))?.id ?? null);
  }
  const report: MergeReport = { added: 0, duplicates: 0, rejected: [], conflicts: [], changedHeads: [] };
  const touched = new Set<string>();
  for (const v of incoming) {
    touched.add(v?.entityId);
    if (!verifyVersion(v)) {
      report.rejected.push({ id: typeof v?.id === 'string' ? v.id.slice(0, 12) : '?', reason: 'intégrité SHA-256 invalide' });
      continue;
    }
    if (store.get(v.id)) { report.duplicates++; continue; }
    store.put(v);
    report.added++;
  }
  for (const entityId of touched) {
    if (typeof entityId !== 'string') continue;
    const state = entityState(store, entityId);
    if (state.conflict) report.conflicts.push(entityId);
    if ((before.get(entityId) ?? null) !== (state.chosen?.id ?? null)) {
      report.changedHeads.push(entityId);
    }
  }
  return report;
}

// ------------------------------------------------------------------ delta + chunks reprenables

export interface SyncManifest {
  deviceId: string;
  versionIds: string[];
  heads: Record<string, string[]>;
}

export function manifestOf(store: VersionStore, deviceId: string): SyncManifest {
  const heads: Record<string, string[]> = {};
  const entities = new Set(store.all().map((v) => v.entityId));
  for (const e of entities) heads[e] = headsOf(store.byEntity(e)).map((v) => v.id).sort();
  return { deviceId, versionIds: store.all().map((v) => v.id).sort(), heads };
}

/** Ce que je dois envoyer / demander, d'après les deux manifests. */
export function planDelta(
  local: SyncManifest, remote: SyncManifest,
): { send: string[]; want: string[] } {
  const localIds = new Set(local.versionIds);
  const remoteIds = new Set(remote.versionIds);
  return {
    send: local.versionIds.filter((id) => !remoteIds.has(id)),
    want: remote.versionIds.filter((id) => !localIds.has(id)),
  };
}

export interface SyncChunk {
  transferId: string;
  index: number;
  total: number;
  /** sha256 des octets du chunk */
  hash: string;
  data: Uint8Array;
}

export function chunkPayload(transferId: string, bytes: Uint8Array, chunkSize = 64 * 1024): SyncChunk[] {
  const total = Math.max(1, Math.ceil(bytes.length / chunkSize));
  const chunks: SyncChunk[] = [];
  for (let i = 0; i < total; i++) {
    const data = bytes.slice(i * chunkSize, (i + 1) * chunkSize);
    chunks.push({ transferId, index: i, total, hash: sha256Hex(data), data });
  }
  return chunks;
}

/**
 * Récepteur reprenable : son état se sérialise (bitmap + chunks reçus),
 * donc une coupure (Wi-Fi, app tuée) reprend en ne redemandant que les
 * chunks manquants. Chunk corrompu rejeté, doublon idempotent.
 */
export class ChunkReceiver {
  private received = new Map<number, Uint8Array>();
  constructor(
    readonly transferId: string,
    readonly total: number,
    readonly wholeHash: string,
  ) {}

  accept(chunk: SyncChunk): 'accepted' | 'duplicate' | 'rejected' {
    if (chunk.transferId !== this.transferId || chunk.total !== this.total
      || chunk.index < 0 || chunk.index >= this.total) return 'rejected';
    if (sha256Hex(chunk.data) !== chunk.hash) return 'rejected';
    if (this.received.has(chunk.index)) return 'duplicate';
    this.received.set(chunk.index, chunk.data.slice());
    return 'accepted';
  }

  missing(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.total; i++) if (!this.received.has(i)) out.push(i);
    return out;
  }

  get complete(): boolean { return this.received.size === this.total; }

  assemble(): Uint8Array {
    if (!this.complete) throw new Error(`Transfert incomplet : ${this.missing().length} chunk(s) manquant(s).`);
    const size = [...this.received.values()].reduce((a, c) => a + c.length, 0);
    const out = new Uint8Array(size);
    let o = 0;
    for (let i = 0; i < this.total; i++) { out.set(this.received.get(i)!, o); o += this.received.get(i)!.length; }
    if (sha256Hex(out) !== this.wholeHash) {
      throw new Error('Intégrité du transfert invalide (hash global) : rien n’est appliqué.');
    }
    return out;
  }

  /** État persistant (base64) pour reprendre après coupure/redémarrage. */
  serialize(): string {
    const chunks: Record<string, string> = {};
    for (const [i, data] of this.received) chunks[i] = bytesToBase64(data);
    return JSON.stringify({
      transferId: this.transferId, total: this.total, wholeHash: this.wholeHash, chunks,
    });
  }

  static restore(json: string): ChunkReceiver {
    const doc = JSON.parse(json) as {
      transferId: string; total: number; wholeHash: string; chunks: Record<string, string>;
    };
    const receiver = new ChunkReceiver(doc.transferId, doc.total, doc.wholeHash);
    for (const [i, b64] of Object.entries(doc.chunks)) {
      receiver.received.set(Number(i), base64ToBytes(b64));
    }
    return receiver;
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Transfert de versions d'un store à l'autre par chunks, avec coupure
 * simulable : `budgetChunks` borne un tour (coupure), l'état du récepteur
 * est rendu pour reprendre exactement où ça s'est arrêté. Ne renvoie
 * « done » qu'après vérification du hash global + fusion vérifiée.
 */
export function transferVersions(
  from: VersionStore, to: VersionStore,
  opts: {
    versionIds: string[]; chunkSize?: number; budgetChunks?: number;
    receiverState?: string | null;
  },
): { done: boolean; sentChunks: number; totalChunks: number; receiverState: string; report: MergeReport | null } {
  const versions = opts.versionIds
    .map((id) => from.get(id))
    .filter((v): v is SyncVersion => !!v);
  const bytes = new TextEncoder().encode(JSON.stringify(versions));
  const wholeHash = sha256Hex(bytes);
  const transferId = wholeHash.slice(0, 16);
  const chunks = chunkPayload(transferId, bytes, opts.chunkSize ?? 64 * 1024);
  const receiver = opts.receiverState
    ? ChunkReceiver.restore(opts.receiverState)
    : new ChunkReceiver(transferId, chunks.length, wholeHash);
  if (receiver.transferId !== transferId || receiver.wholeHash !== wholeHash) {
    throw new Error('État de reprise incompatible avec ce transfert : recommencer le transfert.');
  }
  const missing = new Set(receiver.missing());
  let sent = 0;
  for (const chunk of chunks) {
    if (!missing.has(chunk.index)) continue;
    if (opts.budgetChunks !== undefined && sent >= opts.budgetChunks) break;
    const verdict = receiver.accept(chunk);
    if (verdict === 'rejected') throw new Error('Chunk rejeté à l’intégrité pendant le transfert.');
    sent++;
  }
  if (!receiver.complete) {
    return { done: false, sentChunks: sent, totalChunks: chunks.length, receiverState: receiver.serialize(), report: null };
  }
  const parsed = JSON.parse(new TextDecoder().decode(receiver.assemble())) as SyncVersion[];
  const report = mergeVersions(to, parsed);
  return { done: true, sentChunks: sent, totalChunks: chunks.length, receiverState: receiver.serialize(), report };
}

/** Synchro complète bidirectionnelle entre deux stores (delta des deux côtés). */
export function syncStores(
  a: VersionStore, b: VersionStore, deviceA: string, deviceB: string,
): { aToB: MergeReport; bToA: MergeReport } {
  const planAB = planDelta(manifestOf(a, deviceA), manifestOf(b, deviceB));
  const aToB = transferVersions(a, b, { versionIds: planAB.send }).report!;
  const planBA = planDelta(manifestOf(b, deviceB), manifestOf(a, deviceA));
  const bToA = transferVersions(b, a, { versionIds: planBA.send }).report!;
  return { aToB, bToA };
}

// ------------------------------------------------------------------ bundle fichier (transport actuel)

export const SYNC_BUNDLE_FORMAT = 'crewos-sync';
export const SYNC_BUNDLE_MAX_CHARS = 256 * 1024 * 1024;
export const SYNC_BUNDLE_MAX_VERSIONS = 20000;

export function exportSyncBundle(store: VersionStore, deviceId: string, now = Date.now()): string {
  const versions = store.all().sort((x, y) => (x.id < y.id ? -1 : 1));
  const body = { format: SYNC_BUNDLE_FORMAT, version: 1, deviceId, exportedAt: now, versions };
  return JSON.stringify({ ...body, checksum: sha256Hex(canonicalJson(body)) });
}

export function parseSyncBundle(
  text: string,
): { ok: true; versions: SyncVersion[]; deviceId: string } | { ok: false; error: string } {
  if (text.length > SYNC_BUNDLE_MAX_CHARS) {
    return { ok: false, error: 'Bundle de synchro trop lourd (maximum 256 Mo) : rien n’a été lu ni modifié.' };
  }
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return { ok: false, error: 'Bundle de synchro illisible (JSON corrompu).' }; }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) {
    return { ok: false, error: 'Ce fichier n’est pas un bundle de synchro.' };
  }
  const d = doc as Record<string, unknown>;
  if (d.format !== SYNC_BUNDLE_FORMAT || d.version !== 1 || !Array.isArray(d.versions)) {
    return { ok: false, error: 'Format de bundle de synchro non reconnu ou version non prise en charge.' };
  }
  if (d.versions.length > SYNC_BUNDLE_MAX_VERSIONS) {
    return { ok: false, error: `Bundle refusé : ${d.versions.length} versions (maximum ${SYNC_BUNDLE_MAX_VERSIONS}).` };
  }
  const { checksum, ...body } = d;
  if (typeof checksum !== 'string' || sha256Hex(canonicalJson(body)) !== checksum) {
    return { ok: false, error: 'Checksum du bundle invalide : fichier altéré ou tronqué, rien n’a été appliqué.' };
  }
  const versions: SyncVersion[] = [];
  for (const raw of d.versions) {
    if (typeof raw !== 'object' || raw === null) {
      return { ok: false, error: 'Bundle corrompu : une version est illisible, rien n’a été appliqué.' };
    }
    versions.push(raw as SyncVersion);
  }
  return { ok: true, versions, deviceId: typeof d.deviceId === 'string' ? d.deviceId : 'inconnu' };
}

// ------------------------------------------------------------------ automatique sans geste

export interface AutoSyncContext {
  online: boolean;
  /** un pair appairé est joignable (LAN) ; faux tant que le transport LAN n'existe pas */
  peerReachable: boolean;
  /** modifications locales depuis la dernière synchro réussie */
  dirty: boolean;
  lastSyncAt: number | null;
  now: number;
  batteryLow?: boolean;
  /** échecs consécutifs (backoff) */
  failures?: number;
}

/**
 * Politique zéro geste : dès qu'un pair est joignable et qu'il y a du
 * nouveau (ou que la dernière synchro date), ça part tout seul — jamais
 * de confirmation, les conflits sont conservés par construction.
 * Batterie faible : on attend, sauf si ça n'a jamais synchronisé.
 */
export function shouldAutoSync(ctx: AutoSyncContext): { sync: boolean; reason: string } {
  if (!ctx.online) return { sync: false, reason: 'hors ligne : synchro différée, rien n’est perdu (historique local).' };
  if (!ctx.peerReachable) return { sync: false, reason: 'aucun pair joignable : en attente du PC/Xiaomi sur le même réseau (transport LAN pas encore actif, bundle fichier disponible).' };
  if (ctx.batteryLow && ctx.lastSyncAt !== null) return { sync: false, reason: 'batterie faible : synchro différée jusqu’à la charge.' };
  if (ctx.dirty) return { sync: true, reason: 'modifications locales à envoyer.' };
  if (ctx.lastSyncAt === null) return { sync: true, reason: 'première synchro.' };
  if (ctx.now - ctx.lastSyncAt > 15 * 60 * 1000) return { sync: true, reason: 'vérification périodique (15 min).' };
  return { sync: false, reason: 'à jour.' };
}

/** Backoff exponentiel plafonné après échec : 5 s → 5 min max, sans geste. */
export function autoSyncRetryDelayMs(failures: number): number {
  return Math.min(5 * 60 * 1000, 5000 * 2 ** Math.max(0, failures - 1));
}
