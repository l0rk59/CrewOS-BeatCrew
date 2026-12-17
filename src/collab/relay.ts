// Relais hébergé v2 (vague infinité, lot C) — préparé au maximum SANS
// compte ni serveur réel : aucun relais n'est déployé à ce jour, rien ne
// part vers internet tant que Lorenzo n'héberge pas le noyau de
// relay-core.ts (recette : docs/RELAIS-SECURITE-SORTIE.md) et ne colle
// pas son URL https dans l'app. Le transport réel d'aujourd'hui reste le
// bundle fichier (collab.ts).
//
// Ce que v2 ajoute par rapport au client v1 (versions en clair + jeton) :
//  1. Chiffrement de bout en bout : chaque version DAG voyage dans une
//     enveloppe AES-256-GCM sous une clé de projet que le relais ne voit
//     jamais. Le relais ne connaît que projectId, versionId (hash),
//     scope (project|collab, pour appliquer les rôles), taille et ordre
//     d'arrivée. Contenu, noms, commentaires, samples : illisibles pour
//     lui. Un relais compromis peut retenir/supprimer des enveloppes,
//     pas les lire ni les altérer sans détection (GCM + SHA-256 DAG).
//  2. Clé de projet partageable : générée aléatoire (256 bits), emballée
//     (wrap) sous le jeton d'invitation pour l'invité, empreinte courte
//     vérifiable de vive voix. Variante passphrase (PBKDF2 600 000) pour
//     les appareils de Lorenzo — plus faible qu'une clé aléatoire si la
//     passphrase est faible, dit honnêtement.
//  3. File offline persistante (outbox) : envoi différé, déduplication,
//     backoff exponentiel + jitter déterministe, lettre morte après
//     échecs répétés, accusés mémorisés. Couper le réseau ne perd rien.
//  4. Protocole reprenable : capacités négociées, push idempotent,
//     pull par curseur paginé (seq serveur), présence éphémère à TTL.
//  5. Conflits automatiques : fusion DAG vérifiée ; le fil de
//     commentaires concurrent se fusionne tout seul (union, rien perdu)
//     et repart dans la file ; un conflit de projet garde les deux
//     têtes, la tête affichée est déterministe et le rapport le dit.

import {
  canonicalJson, entityState, mergeVersions, sha256Hex, verifyVersion,
  type MergeReport, type SyncVersion, type VersionStore,
} from '../sync/engine';
import {
  appendCollabDoc, collabDocFromStore, collabEntityId, type CollabRole,
} from './collab';
import { base64UrlToBytes, bytesToBase64Url } from '../core/base64';

// ------------------------------------------------------------------ base64url

export const bytesToB64url = bytesToBase64Url;

export function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('Base64url invalide.');
  return base64UrlToBytes(s);
}

const enc = new TextEncoder();
const dec = new TextDecoder();

// ------------------------------------------------------------------ clé de projet

export const PROJECT_KEY_PREFIX = 'crewos-cle-';

/** Clé de projet aléatoire 256 bits, forme partageable (à transmettre en privé). */
export function generateProjectKey(): string {
  return PROJECT_KEY_PREFIX + bytesToB64url(crypto.getRandomValues(new Uint8Array(32)));
}

export function projectKeyBytes(key: string): Uint8Array<ArrayBuffer> {
  if (!key.startsWith(PROJECT_KEY_PREFIX)) throw new Error('Clé de projet illisible (préfixe absent).');
  const bytes = b64urlToBytes(key.slice(PROJECT_KEY_PREFIX.length));
  if (bytes.length !== 32) throw new Error('Clé de projet illisible (longueur invalide).');
  return bytes;
}

/** Empreinte courte à comparer de vive voix : même clé ⇒ même empreinte. */
export function projectKeyFingerprint(key: string): string {
  const h = sha256Hex(projectKeyBytes(key)).slice(0, 16).toUpperCase();
  return `${h.slice(0, 4)}-${h.slice(4, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}`;
}

async function aesKey(raw: Uint8Array<ArrayBuffer>, usages: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, usages);
}

/**
 * Variante passphrase : même passphrase + même projet ⇒ même clé sur le
 * Xiaomi et le PC, sans rien transmettre. PBKDF2-HMAC-SHA-256 600 000
 * itérations, sel dérivé du projectId. Plus faible qu'une clé aléatoire
 * si la passphrase est devinable : l'UI doit le dire.
 */
export async function deriveProjectKeyFromPassphrase(
  passphrase: string, projectId: string, iterations = 600_000,
): Promise<string> {
  if (passphrase.length < 10) throw new Error('Passphrase trop courte : 10 caractères minimum pour une clé de projet.');
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(`crewos-relay-v2|${projectId}`), iterations, hash: 'SHA-256' },
    base, 256,
  );
  return PROJECT_KEY_PREFIX + bytesToB64url(new Uint8Array(bits));
}

/** Emballe la clé de projet sous le jeton d'invitation (HKDF + AES-GCM). */
export async function wrapProjectKeyForInvite(
  projectKey: string, inviteToken: string, projectId: string,
): Promise<string> {
  const kek = await inviteKek(inviteToken, projectId, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(`wrap|${projectId}`) },
    kek, projectKeyBytes(projectKey),
  ));
  return JSON.stringify({ format: 'crewos-key-wrap', version: 2, iv: bytesToB64url(iv), cipher: bytesToB64url(cipher) });
}

export async function unwrapProjectKeyFromInvite(
  wrapped: string, inviteToken: string, projectId: string,
): Promise<string> {
  let doc: { format?: unknown; version?: unknown; iv?: unknown; cipher?: unknown };
  try { doc = JSON.parse(wrapped) as typeof doc; } catch { throw new Error('Clé emballée illisible.'); }
  if (doc.format !== 'crewos-key-wrap' || doc.version !== 2
    || typeof doc.iv !== 'string' || typeof doc.cipher !== 'string') {
    throw new Error('Clé emballée non reconnue.');
  }
  const kek = await inviteKek(inviteToken, projectId, ['decrypt']);
  try {
    const raw = new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64urlToBytes(doc.iv), additionalData: enc.encode(`wrap|${projectId}`) },
      kek, b64urlToBytes(doc.cipher),
    ));
    if (raw.length !== 32) throw new Error('longueur');
    return PROJECT_KEY_PREFIX + bytesToB64url(raw);
  } catch {
    throw new Error('Impossible de déballer la clé : jeton d’invitation incorrect ou clé altérée.');
  }
}

async function inviteKek(token: string, projectId: string, usages: KeyUsage[]): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(token), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(projectId), info: enc.encode('crewos-relay-wrap-v2') },
    base, { name: 'AES-GCM', length: 256 }, false, usages,
  );
}

// ------------------------------------------------------------------ enveloppes E2EE

export type RelayScope = 'project' | 'collab';

export interface RelayEnvelope {
  format: 'crewos-relay-envelope';
  version: 2;
  projectId: string;
  /** hash de la version DAG : déduplication côté relais, sans contenu */
  versionId: string;
  /** seul métadonnée de nature : permet au relais d'appliquer les rôles */
  scope: RelayScope;
  iv: string;
  cipher: string;
}

export const scopeOfVersion = (v: SyncVersion): RelayScope =>
  v.entityId.startsWith('collab:') ? 'collab' : 'project';

const envelopeAad = (projectId: string, versionId: string, scope: RelayScope): Uint8Array<ArrayBuffer> =>
  enc.encode(`crewos-relay-v2|${projectId}|${versionId}|${scope}`);

export async function sealVersion(
  version: SyncVersion, projectKey: string, projectId: string,
): Promise<RelayEnvelope> {
  if (!verifyVersion(version)) throw new Error('Version invalide : refus de la chiffrer pour le relais.');
  const scope = scopeOfVersion(version);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: envelopeAad(projectId, version.id, scope) },
    await aesKey(projectKeyBytes(projectKey), ['encrypt']),
    enc.encode(JSON.stringify(version)),
  ));
  return {
    format: 'crewos-relay-envelope', version: 2, projectId,
    versionId: version.id, scope, iv: bytesToB64url(iv), cipher: bytesToB64url(cipher),
  };
}

/**
 * Ouvre une enveloppe et vérifie TOUT : format, projet attendu, GCM,
 * identité versionId/scope cohérents avec le contenu, intégrité DAG.
 * Toute anomalie = rejet nommé, jamais d'application partielle.
 */
export async function openEnvelope(
  envelope: RelayEnvelope, projectKey: string, expectedProjectId: string,
): Promise<SyncVersion> {
  if (!envelope || envelope.format !== 'crewos-relay-envelope' || envelope.version !== 2) {
    throw new Error('Enveloppe relais non reconnue.');
  }
  if (envelope.projectId !== expectedProjectId) {
    throw new Error('Enveloppe d’un autre projet : rejetée.');
  }
  let plain: string;
  try {
    plain = dec.decode(await crypto.subtle.decrypt(
      {
        name: 'AES-GCM', iv: b64urlToBytes(envelope.iv),
        additionalData: envelopeAad(envelope.projectId, envelope.versionId, envelope.scope),
      },
      await aesKey(projectKeyBytes(projectKey), ['decrypt']),
      b64urlToBytes(envelope.cipher),
    ));
  } catch {
    throw new Error('Enveloppe illisible : mauvaise clé ou contenu altéré, rien n’est appliqué.');
  }
  let version: SyncVersion;
  try { version = JSON.parse(plain) as SyncVersion; } catch {
    throw new Error('Enveloppe déchiffrée mais contenu illisible.');
  }
  if (version.id !== envelope.versionId || scopeOfVersion(version) !== envelope.scope) {
    throw new Error('Enveloppe incohérente avec son contenu : rejetée.');
  }
  if (!verifyVersion(version)) throw new Error('Version du relais invalide (SHA-256) : rejetée.');
  return version;
}

// ------------------------------------------------------------------ file offline

export interface OutboxEntry {
  versionId: string;
  projectId: string;
  envelope: RelayEnvelope;
  attempts: number;
  enqueuedAt: number;
  nextRetryAt: number;
  state: 'pending' | 'dead';
  lastError?: string;
}

export const OUTBOX_MAX_ATTEMPTS = 12;
export const OUTBOX_MAX_ENTRIES = 5000;

/** Backoff exponentiel plafonné + jitter déterministe (stable par version). */
export function outboxRetryDelayMs(attempts: number, versionId: string): number {
  const base = Math.min(30 * 60_000, 5_000 * 2 ** Math.max(0, attempts - 1));
  const jitter = parseInt(sha256Hex(versionId).slice(0, 4), 16) % 5_000;
  return base + jitter;
}

/**
 * File d'envoi persistante : sérialisable telle quelle (IndexedDB /
 * localStorage), relue avec validation hostile. Les accusés du relais
 * sont mémorisés pour ne jamais renvoyer ce qui est déjà là-haut.
 */
export class RelayOutbox {
  /** entrées illisibles écartées au restore (dites par l'appelant) */
  droppedOnRestore = 0;
  private entries = new Map<string, OutboxEntry>();
  private acked = new Set<string>();
  cursor = 0;

  enqueue(envelope: RelayEnvelope, now = Date.now()): 'queued' | 'duplicate' | 'already-acked' {
    if (this.acked.has(envelope.versionId)) return 'already-acked';
    if (this.entries.has(envelope.versionId)) return 'duplicate';
    if (this.entries.size >= OUTBOX_MAX_ENTRIES) {
      throw new Error(`File d’envoi pleine (${OUTBOX_MAX_ENTRIES}) : synchronise ou exporte un bundle avant d’ajouter.`);
    }
    this.entries.set(envelope.versionId, {
      versionId: envelope.versionId, projectId: envelope.projectId, envelope,
      attempts: 0, enqueuedAt: now, nextRetryAt: now, state: 'pending',
    });
    return 'queued';
  }

  /** Entrées prêtes à partir (échéance passée), plus anciennes d'abord. */
  due(now = Date.now(), limit = 100): OutboxEntry[] {
    return [...this.entries.values()]
      .filter((e) => e.state === 'pending' && e.nextRetryAt <= now)
      .sort((a, b) => a.enqueuedAt - b.enqueuedAt || (a.versionId < b.versionId ? -1 : 1))
      .slice(0, limit);
  }

  ack(versionIds: string[]): number {
    let n = 0;
    for (const id of versionIds) {
      if (this.entries.delete(id)) n++;
      this.acked.add(id);
    }
    return n;
  }

  isAcked(versionId: string): boolean { return this.acked.has(versionId); }

  fail(versionIds: string[], error: string, now = Date.now()): { retried: number; dead: number } {
    let retried = 0; let dead = 0;
    for (const id of versionIds) {
      const e = this.entries.get(id);
      if (!e) continue;
      e.attempts++;
      e.lastError = error.slice(0, 300);
      if (e.attempts >= OUTBOX_MAX_ATTEMPTS) { e.state = 'dead'; dead++; }
      else { e.nextRetryAt = now + outboxRetryDelayMs(e.attempts, id); retried++; }
    }
    return { retried, dead };
  }

  /** Relance manuelle des lettres mortes (après réparation du relais). */
  reviveDead(now = Date.now()): number {
    let n = 0;
    for (const e of this.entries.values()) {
      if (e.state === 'dead') { e.state = 'pending'; e.attempts = 0; e.nextRetryAt = now; n++; }
    }
    return n;
  }

  /** Copie des entrées, pour l'affichage de la file (UI relais). */
  list(): OutboxEntry[] {
    return [...this.entries.values()].sort((a, b) => a.enqueuedAt - b.enqueuedAt);
  }

  get pendingCount(): number {
    return [...this.entries.values()].filter((e) => e.state === 'pending').length;
  }

  get deadCount(): number {
    return [...this.entries.values()].filter((e) => e.state === 'dead').length;
  }

  summary(now = Date.now()): string {
    const due = this.due(now, OUTBOX_MAX_ENTRIES).length;
    if (!this.entries.size) return 'File d’envoi vide : tout est parti (ou rien à envoyer).';
    return `${this.pendingCount} en attente (${due} prête(s) maintenant)`
      + (this.deadCount ? `, ${this.deadCount} en lettre morte après ${OUTBOX_MAX_ATTEMPTS} échecs — relançable` : '')
      + '. Rien n’est perdu hors ligne.';
  }

  serialize(): string {
    return JSON.stringify({
      format: 'crewos-relay-outbox', version: 2, cursor: this.cursor,
      entries: [...this.entries.values()], acked: [...this.acked],
    });
  }

  static restore(json: string): RelayOutbox {
    let doc: { format?: unknown; version?: unknown; cursor?: unknown; entries?: unknown; acked?: unknown };
    try { doc = JSON.parse(json) as typeof doc; } catch { throw new Error('File d’envoi illisible.'); }
    if (doc.format !== 'crewos-relay-outbox' || doc.version !== 2 || !Array.isArray(doc.entries)) {
      throw new Error('File d’envoi non reconnue.');
    }
    const box = new RelayOutbox();
    box.cursor = typeof doc.cursor === 'number' && Number.isInteger(doc.cursor) && doc.cursor >= 0 ? doc.cursor : 0;
    const now = Date.now();
    for (const raw of doc.entries.slice(0, OUTBOX_MAX_ENTRIES)) {
      const e = raw as OutboxEntry;
      if (!e || typeof e.versionId !== 'string' || typeof e.projectId !== 'string'
        || e.envelope?.format !== 'crewos-relay-envelope'
        || e.envelope.versionId !== e.versionId) { box.droppedOnRestore++; continue; }
      box.entries.set(e.versionId, {
        ...e,
        attempts: Math.max(0, Math.min(OUTBOX_MAX_ATTEMPTS, e.attempts | 0)),
        state: e.state === 'dead' ? 'dead' : 'pending',
        // Dates hostiles : nextRetryAt NaN = enveloppe jamais due,
        // jamais morte, famine silencieuse. On repart à échéance now.
        enqueuedAt: Number.isFinite(e.enqueuedAt) ? e.enqueuedAt : now,
        nextRetryAt: Number.isFinite(e.nextRetryAt) ? e.nextRetryAt : now,
      });
    }
    box.droppedOnRestore += Math.max(0, doc.entries.length - OUTBOX_MAX_ENTRIES);
    if (Array.isArray(doc.acked)) {
      // Borné : l'ensemble des acquittés grossissait sans fin dans
      // localStorage jusqu'à le remplir. Les plus récents suffisent
      // (les vieilles versions ne sont plus ré-enfilées).
      doc.acked.slice(-2000).forEach((id) => { if (typeof id === 'string') box.acked.add(id); });
    }
    return box;
  }
}

// ------------------------------------------------------------------ client v2

export interface RelayCapabilities {
  protocol: number;
  e2ee: boolean;
  presence: boolean;
  maxEnvelopeBytes: number;
  maxBatch: number;
}

export interface PresenceEntry {
  deviceId: string;
  name: string;
  role: CollabRole;
  /** 'ecoute' | 'edition' | 'commentaire' — texte libre borné, éphémère */
  state: string;
  at: number;
}

export class RelayClientV2 {
  constructor(
    private baseUrl: string,
    private token: string,
    private fetchFn: typeof fetch = (...args) => fetch(...args),
  ) {
    if (!/^https:\/\//.test(baseUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(baseUrl)) {
      throw new Error('Relais refusé : URL https requise (http toléré en localhost pour tester).');
    }
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private async call(path: string, init: RequestInit): Promise<unknown> {
    const res = await this.fetchFn(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.token}`,
        ...(init.headers ?? {}),
      },
    });
    if (!res.ok) {
      throw new Error(`Relais : HTTP ${res.status} sur ${path}. Rien n’est marqué comme partagé.`);
    }
    return res.json() as Promise<unknown>;
  }

  async capabilities(): Promise<RelayCapabilities> {
    const data = await this.call('/v2/capabilities', { method: 'GET' }) as Partial<RelayCapabilities>;
    if (data.protocol !== 2 || data.e2ee !== true) {
      throw new Error('Relais incompatible : protocole v2 chiffré de bout en bout requis, envoi refusé.');
    }
    return {
      protocol: 2, e2ee: true, presence: data.presence === true,
      maxEnvelopeBytes: typeof data.maxEnvelopeBytes === 'number' ? data.maxEnvelopeBytes : 16 * 1024 * 1024,
      maxBatch: typeof data.maxBatch === 'number' ? data.maxBatch : 100,
    };
  }

  /** Push idempotent : rejouer le même lot ne crée aucun doublon là-haut. */
  async pushEnvelopes(projectId: string, envelopes: RelayEnvelope[]): Promise<{ accepted: string[]; duplicates: string[] }> {
    const data = await this.call(`/v2/projects/${encodeURIComponent(projectId)}/envelopes`, {
      method: 'POST',
      headers: { 'idempotency-key': sha256Hex(canonicalJson(envelopes.map((e) => e.versionId).sort())) },
      body: JSON.stringify({ envelopes }),
    }) as { accepted?: string[]; duplicates?: string[] };
    return {
      accepted: Array.isArray(data.accepted) ? data.accepted : [],
      duplicates: Array.isArray(data.duplicates) ? data.duplicates : [],
    };
  }

  async pullEnvelopes(
    projectId: string, cursor: number, limit = 100,
  ): Promise<{ envelopes: RelayEnvelope[]; nextCursor: number; hasMore: boolean }> {
    const data = await this.call(
      `/v2/projects/${encodeURIComponent(projectId)}/envelopes?cursor=${cursor}&limit=${limit}`,
      { method: 'GET' },
    ) as { envelopes?: RelayEnvelope[]; nextCursor?: number; hasMore?: boolean };
    return {
      envelopes: Array.isArray(data.envelopes) ? data.envelopes : [],
      nextCursor: typeof data.nextCursor === 'number' ? data.nextCursor : cursor,
      hasMore: data.hasMore === true,
    };
  }

  async heartbeat(projectId: string, entry: Omit<PresenceEntry, 'at'>): Promise<PresenceEntry[]> {
    const data = await this.call(`/v2/projects/${encodeURIComponent(projectId)}/presence`, {
      method: 'POST', body: JSON.stringify(entry),
    }) as { presence?: PresenceEntry[] };
    return Array.isArray(data.presence) ? data.presence : [];
  }
}

// ------------------------------------------------------------------ tour de synchro

export interface RelaySyncReport {
  pulled: MergeReport;
  rejectedEnvelopes: string[];
  pushed: number;
  queued: number;
  /** fil de commentaires fusionné automatiquement (conflit résolu sans geste) */
  collabAutoMerged: boolean;
  /** conflits restants (projet) : deux têtes conservées, tête affichée nommée */
  conflicts: Array<{ entityId: string; heads: number; chosenDeviceId: string | null }>;
  message: string;
}

/**
 * Un tour complet, automatique : pull paginé déchiffré+vérifié+fusionné,
 * fusion auto du fil de commentaires si concurrent, mise en file des
 * versions locales du projet non accusées, envoi de ce qui est dû.
 * Réseau coupé : tout reste en file avec backoff, rapport honnête.
 */
export async function relaySyncE2EE(opts: {
  store: VersionStore;
  client: RelayClientV2;
  outbox: RelayOutbox;
  projectId: string;
  projectKey: string;
  deviceId: string;
  now?: number;
}): Promise<RelaySyncReport> {
  const now = opts.now ?? Date.now();
  const { store, client, outbox, projectId, projectKey } = opts;
  const rejected: string[] = [];
  const incoming: SyncVersion[] = [];

  await client.capabilities();
  let cursor = outbox.cursor;
  for (let page = 0; page < 100; page++) {
    const res = await client.pullEnvelopes(projectId, cursor, 100);
    for (const env of res.envelopes) {
      if (store.get(env.versionId)) continue;
      try { incoming.push(await openEnvelope(env, projectKey, projectId)); }
      catch (e) { rejected.push(e instanceof Error ? e.message : 'enveloppe rejetée'); }
    }
    cursor = res.nextCursor;
    if (!res.hasMore) break;
  }
  outbox.cursor = cursor;
  const pulled = mergeVersions(store, incoming);
  for (const v of incoming) outbox.ack([v.id]);

  // Conflit de fil de commentaires : union automatique, nouvelle version
  // de fusion (parents = toutes les têtes), remise en file pour les pairs.
  let collabAutoMerged = false;
  const collabState = entityState(store, collabEntityId(projectId));
  if (collabState.conflict) {
    const merged = collabDocFromStore(store, projectId);
    if (merged) {
      appendCollabDoc(store, merged, opts.deviceId, now);
      collabAutoMerged = true;
    }
  }

  const wanted = new Set([projectId, collabEntityId(projectId)]);
  for (const v of store.all()) {
    if (!wanted.has(v.entityId) || outbox.isAcked(v.id)) continue;
    outbox.enqueue(await sealVersion(v, projectKey, projectId), now);
  }

  let pushed = 0;
  const due = outbox.due(now, 100).filter((e) => e.projectId === projectId);
  if (due.length) {
    try {
      const res = await client.pushEnvelopes(projectId, due.map((e) => e.envelope));
      pushed = outbox.ack([...res.accepted, ...res.duplicates]);
    } catch (e) {
      outbox.fail(due.map((d) => d.versionId), e instanceof Error ? e.message : 'échec réseau', now);
    }
  }

  const conflicts: RelaySyncReport['conflicts'] = [];
  for (const entityId of wanted) {
    const state = entityState(store, entityId);
    if (state.conflict && entityId === projectId) {
      conflicts.push({
        entityId, heads: state.heads.length,
        chosenDeviceId: state.chosen?.deviceId ?? null,
      });
    }
  }

  const parts = [
    `${pulled.added} version(s) reçue(s), ${pushed} envoyée(s), ${outbox.pendingCount} en file.`,
  ];
  if (collabAutoMerged) parts.push('Fils de commentaires concurrents fusionnés automatiquement, rien perdu.');
  if (conflicts.length) {
    parts.push(`Conflit de projet conservé (${conflicts[0]!.heads} têtes, affichée : appareil ${conflicts[0]!.chosenDeviceId ?? '?'}) : la prochaine retouche fusionnera, rien n’est écrasé.`);
  }
  if (rejected.length) parts.push(`${rejected.length} enveloppe(s) rejetée(s) à la vérification.`);
  parts.push('Relais aveugle : contenu chiffré de bout en bout.');

  return {
    pulled, rejectedEnvelopes: rejected, pushed,
    queued: outbox.pendingCount, collabAutoMerged, conflicts,
    message: parts.join(' '),
  };
}
