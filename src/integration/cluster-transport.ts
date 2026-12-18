// CrewMesh — client transport WebSocket LAN appairé (vague 3).
//
// Réel : validation d'URL LAN privée, enveloppes signées HMAC-SHA256
// (secret d'appairage jamais transmis), expiration, anti-replay
// (identifiant + séquence par session), heartbeat, file bornée avec
// coalescence des checkpoints, accusés de réception, reconnexion bornée.
// Testé avec des sockets mockées (tests/cluster-transport-runtime.test.ts).
//
// Honnête : aucun serveur CrewMesh n'est livré ici, la découverte mDNS
// n'existe que via un pont natif (absent tant qu'aucun plugin n'est
// enregistré), et une socket ouverte ne vaut pas appairage — seul un
// message signé valide du pair fait passer l'état à « paired-online ».
// ws:// est signé mais en clair (pas de confidentialité) et, en version
// packagée, bloqué par la CSP (connect-src sans ws: LAN/loopback — on
// n'élargit pas la CSP au ws: global) : le transport LAN ws:// n'est pas
// branché en packagé tant qu'un pont natif ne le porte pas ; wss:// avec
// certificat valide est la voie compatible CSP. Aucun secret, aucune
// parole (lyrics/paroles) ne transite : les payloads sont expurgés.

import { sanitizeMeshPayload } from './crewmesh';
import { base64UrlToBytes, bytesToBase64Url } from '../core/base64';

export type MeshTransportMessageType =
  | 'hello' | 'heartbeat' | 'task' | 'result' | 'checkpoint' | 'ack';

export interface PairingCredentials {
  nodeId: string;
  peerNodeId: string;
  /** Code court confirmé sur les deux appareils (jamais suffisant seul). */
  pairingCode: string;
  /** Secret partagé hors bande (>= 16 caractères), jamais transmis ni persisté par ce module. */
  sharedSecret: string;
}

export interface SignedMeshEnvelope {
  kind: 'crewmesh';
  version: 2;
  id: string;
  sessionId: string;
  seq: number;
  fromNodeId: string;
  toNodeId: string;
  pairingCode: string;
  issuedAtMs: number;
  expiresAtMs: number;
  type: MeshTransportMessageType;
  payload: Record<string, unknown>;
  signature: string; // HMAC-SHA256 base64url, calculée hors champ signature
}

const NODE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PAIRING_CODE = /^(\d{6}|\d{3}-\d{3})$/;
const MESSAGE_TYPES: MeshTransportMessageType[] = ['hello', 'heartbeat', 'task', 'result', 'checkpoint', 'ack'];
const FORBIDDEN_KEY = /(api[-_]?key|secret|token(?!s)|password|credential|authorization|private[-_]?key|lyrics|paroles)/i;
export const MAX_ENVELOPE_BYTES = 64 * 1024;
export const MAX_PAYLOAD_BYTES = 32 * 1024;
export const MAX_ENVELOPE_TTL_MS = 5 * 60_000;

export function validatePairingCredentials(creds: PairingCredentials): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!NODE_ID.test(creds.nodeId)) reasons.push('Identifiant local invalide (lettres/chiffres/._-, 64 max).');
  if (!NODE_ID.test(creds.peerNodeId)) reasons.push('Identifiant du pair invalide.');
  if (creds.nodeId === creds.peerNodeId) reasons.push('Le pair doit être un autre appareil que le nœud local.');
  if (!PAIRING_CODE.test(creds.pairingCode)) reasons.push('Code d’appairage : 6 chiffres ou format 123-456.');
  if (typeof creds.sharedSecret !== 'string' || creds.sharedSecret.length < 16 || creds.sharedSecret.length > 256) {
    reasons.push('Secret d’appairage partagé requis : 16 à 256 caractères (le code court seul ne suffit pas).');
  }
  return { ok: reasons.length === 0, reasons };
}

/* ------------------------------------------------------------------ URL LAN */

export interface LanUrlVerdict {
  ok: boolean;
  url?: string;
  secure?: boolean;
  hostKind?: 'loopback' | 'private-ipv4' | 'private-ipv6' | 'mdns-local';
  reason?: string;
  warning?: string;
}

function ipv4Kind(host: string): LanUrlVerdict['hostKind'] | null {
  const parts = host.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return null;
  const [a, b] = parts.map(Number) as [number, number, number, number];
  if (a === 127) return 'loopback';
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) {
    return 'private-ipv4';
  }
  return null;
}

function ipv6Kind(hostRaw: string): LanUrlVerdict['hostKind'] | null {
  const host = hostRaw.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === '::1') return 'loopback';
  if (/^fe[89ab][0-9a-f]:/.test(host) || /^f[cd][0-9a-f]{2}:/.test(host)) return 'private-ipv6';
  return null;
}

/**
 * N'accepte que des destinations LAN : loopback, IP privées/link-local,
 * nom mDNS *.local. Refuse IP publiques, noms publics, identifiants dans
 * l'URL, query/fragment (vecteurs de secret) et ports privilégiés/absents.
 */
export function validateLanWebSocketUrl(input: string): LanUrlVerdict {
  let url: URL;
  try {
    url = new URL(String(input).trim());
  } catch {
    return { ok: false, reason: 'URL WebSocket illisible.' };
  }
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') return { ok: false, reason: 'Protocole ws:// ou wss:// requis.' };
  if (url.username || url.password) return { ok: false, reason: 'Identifiants dans l’URL refusés.' };
  if (url.search || url.hash) return { ok: false, reason: 'Query/fragment refusés (aucun secret dans l’URL).' };
  if (url.pathname.length > 64 || url.pathname.includes('..')) return { ok: false, reason: 'Chemin trop long ou suspect.' };
  const port = Number(url.port);
  if (!url.port || !Number.isInteger(port) || port < 1024 || port > 65535) {
    return { ok: false, reason: 'Port explicite requis entre 1024 et 65535.' };
  }
  const host = url.hostname.toLowerCase();
  let hostKind: LanUrlVerdict['hostKind'] | null;
  if (host === 'localhost') hostKind = 'loopback';
  else if (/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.local$/.test(host)) hostKind = 'mdns-local';
  else if (host.includes(':')) hostKind = ipv6Kind(host);
  else hostKind = ipv4Kind(host);
  if (!hostKind) {
    return { ok: false, reason: 'Destination non LAN refusée : IP privée/loopback ou nom *.local uniquement.' };
  }
  const secure = url.protocol === 'wss:';
  return {
    ok: true,
    url: url.toString(),
    secure,
    hostKind,
    warning: secure
      ? undefined
      : 'ws:// signé mais en clair : intégrité/authenticité par HMAC, aucune confidentialité ; en version packagée la CSP bloque ws:// (LAN comme loopback) — transport non branché sans pont natif, utiliser wss:// avec certificat valide.',
  };
}

/**
 * Étiquetage honnête du transport en version packagée : la CSP
 * (index.html connect-src) autorise wss: mais pas ws: — un client prêt
 * et signé ne vaut pas transport LAN branché.
 */
export function lanTransportPackagedNote(url?: string): string {
  const verdict = url ? validateLanWebSocketUrl(url) : null;
  if (verdict?.ok && verdict.secure) {
    return 'wss:// compatible avec la CSP packagée si le certificat du pair est valide ; appairage seulement après enveloppe signée du pair.';
  }
  if (verdict?.ok) {
    return 'ws:// bloqué par la CSP en version packagée (LAN comme loopback) : client prêt/signé, transport LAN non branché tant que le pont natif est absent. Utilise wss:// avec certificat valide.';
  }
  return 'Client prêt/signé, transport LAN non branché en version packagée tant que le pont natif est absent : la CSP bloque ws://, seule la voie wss:// avec certificat valide passe.';
}

/* ------------------------------------------------------------- signature */

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
}

const toBase64Url = bytesToBase64Url;

function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try {
    return base64UrlToBytes(text.padEnd(Math.ceil(text.length / 4) * 4, '='));
  } catch {
    return null;
  }
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret) as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'],
  );
}

function unsignedPart(env: Omit<SignedMeshEnvelope, 'signature'>): string {
  return canonical(env);
}

export function hasForbiddenPayloadKey(value: unknown, depth = 0): boolean {
  if (depth > 6 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((v) => hasForbiddenPayloadKey(v, depth + 1));
  return Object.entries(value as Record<string, unknown>).some(
    ([k, v]) => FORBIDDEN_KEY.test(k) || hasForbiddenPayloadKey(v, depth + 1),
  );
}

export async function signMeshEnvelope(input: {
  credentials: PairingCredentials;
  sessionId: string;
  seq: number;
  type: MeshTransportMessageType;
  payload: Record<string, unknown>;
  nowMs?: number;
  ttlMs?: number;
  id?: string;
}): Promise<SignedMeshEnvelope> {
  const check = validatePairingCredentials(input.credentials);
  if (!check.ok) throw new Error(check.reasons.join(' '));
  if (!MESSAGE_TYPES.includes(input.type)) throw new Error('Type de message CrewMesh inconnu.');
  const payload = sanitizeMeshPayload(input.payload) as Record<string, unknown>;
  if (new TextEncoder().encode(JSON.stringify(payload)).length > MAX_PAYLOAD_BYTES) {
    throw new Error(`Payload CrewMesh trop grand (> ${MAX_PAYLOAD_BYTES} octets).`);
  }
  const nowMs = input.nowMs ?? Date.now();
  const ttlMs = Math.max(5_000, Math.min(MAX_ENVELOPE_TTL_MS, input.ttlMs ?? 60_000));
  const unsigned: Omit<SignedMeshEnvelope, 'signature'> = {
    kind: 'crewmesh',
    version: 2,
    id: (input.id ?? randomId()).slice(0, 80),
    sessionId: input.sessionId.slice(0, 80),
    seq: Math.max(0, Math.floor(input.seq)),
    fromNodeId: input.credentials.nodeId,
    toNodeId: input.credentials.peerNodeId,
    pairingCode: input.credentials.pairingCode,
    issuedAtMs: nowMs,
    expiresAtMs: nowMs + ttlMs,
    type: input.type,
    payload,
  };
  const key = await hmacKey(input.credentials.sharedSecret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(unsignedPart(unsigned)) as BufferSource);
  return { ...unsigned, signature: toBase64Url(new Uint8Array(sig)) };
}

export function randomId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  const bytes = new Uint8Array(16);
  c?.getRandomValues?.(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Anti-replay borné : identifiants vus (jusqu'à expiration) + séquence monotone par session du pair. */
export class ReplayGuard {
  private seen = new Map<string, number>(); // id -> expiresAtMs
  private lastSeq = new Map<string, number>(); // fromNodeId:sessionId -> seq

  constructor(private maxEntries = 512) {}

  checkAndRecord(env: SignedMeshEnvelope, nowMs: number): { ok: boolean; reason?: string } {
    for (const [id, exp] of this.seen) if (exp <= nowMs) this.seen.delete(id);
    if (this.seen.has(env.id)) return { ok: false, reason: 'replay : identifiant déjà vu' };
    const sessionKey = `${env.fromNodeId}:${env.sessionId}`;
    const last = this.lastSeq.get(sessionKey);
    if (last !== undefined && env.seq <= last) return { ok: false, reason: 'replay : séquence non monotone' };
    if (this.seen.size >= this.maxEntries) {
      const oldest = this.seen.keys().next().value as string | undefined;
      if (oldest) this.seen.delete(oldest);
    }
    this.seen.set(env.id, env.expiresAtMs);
    this.lastSeq.set(sessionKey, env.seq);
    if (this.lastSeq.size > 64) {
      const oldest = this.lastSeq.keys().next().value as string | undefined;
      if (oldest && oldest !== sessionKey) this.lastSeq.delete(oldest);
    }
    return { ok: true };
  }

  get size(): number { return this.seen.size; }
}

export type VerifyVerdict =
  | { ok: true; envelope: SignedMeshEnvelope }
  | { ok: false; reason: string };

/**
 * Vérifie structure, destinataire, code, fenêtre temporelle, payload
 * expurgé, signature HMAC puis anti-replay. Ne fait confiance à aucun
 * champ avant la signature.
 */
export async function verifySignedMeshEnvelope(
  raw: unknown,
  credentials: PairingCredentials,
  guard: ReplayGuard,
  nowMs = Date.now(),
  maxClockSkewMs = 30_000,
): Promise<VerifyVerdict> {
  const credCheck = validatePairingCredentials(credentials);
  if (!credCheck.ok) return { ok: false, reason: credCheck.reasons.join(' ') };
  let value: unknown = raw;
  if (typeof raw === 'string') {
    if (new TextEncoder().encode(raw).length > MAX_ENVELOPE_BYTES) return { ok: false, reason: 'enveloppe trop grande' };
    try { value = JSON.parse(raw); } catch { return { ok: false, reason: 'JSON illisible' }; }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false, reason: 'enveloppe non objet' };
  const r = value as Record<string, unknown>;
  const str = (k: string, max: number) => (typeof r[k] === 'string' && (r[k] as string).length <= max ? (r[k] as string) : null);
  const id = str('id', 80);
  const sessionId = str('sessionId', 80);
  const fromNodeId = str('fromNodeId', 64);
  const toNodeId = str('toNodeId', 64);
  const pairingCode = str('pairingCode', 16);
  const signature = str('signature', 128);
  if (r.kind !== 'crewmesh' || r.version !== 2 || !id || !sessionId || !fromNodeId || !toNodeId || !pairingCode || !signature) {
    return { ok: false, reason: 'structure crewmesh v2 invalide' };
  }
  if (!MESSAGE_TYPES.includes(r.type as MeshTransportMessageType)) return { ok: false, reason: 'type inconnu' };
  if (fromNodeId !== credentials.peerNodeId) return { ok: false, reason: 'expéditeur non appairé' };
  if (toNodeId !== credentials.nodeId) return { ok: false, reason: 'destinataire différent' };
  if (pairingCode !== credentials.pairingCode) return { ok: false, reason: 'code d’appairage différent' };
  const seq = r.seq;
  const issuedAtMs = r.issuedAtMs;
  const expiresAtMs = r.expiresAtMs;
  if (!Number.isInteger(seq) || (seq as number) < 0
    || typeof issuedAtMs !== 'number' || !Number.isFinite(issuedAtMs)
    || typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs)) {
    return { ok: false, reason: 'séquence/horodatage invalides' };
  }
  if (expiresAtMs <= nowMs) return { ok: false, reason: 'enveloppe expirée' };
  if (issuedAtMs > nowMs + maxClockSkewMs) return { ok: false, reason: 'horloge du pair trop en avance' };
  if (expiresAtMs - issuedAtMs > MAX_ENVELOPE_TTL_MS || expiresAtMs <= issuedAtMs) {
    return { ok: false, reason: 'durée de validité hors bornes' };
  }
  if (typeof r.payload !== 'object' || r.payload === null || Array.isArray(r.payload)) {
    return { ok: false, reason: 'payload non objet' };
  }
  const payload = r.payload as Record<string, unknown>;
  if (hasForbiddenPayloadKey(payload)) return { ok: false, reason: 'payload contenant secret/paroles refusé' };
  if (canonical(payload) !== canonical(sanitizeMeshPayload(payload))) {
    return { ok: false, reason: 'payload non expurgé/conforme' };
  }
  const envelope: SignedMeshEnvelope = {
    kind: 'crewmesh', version: 2, id, sessionId, seq: seq as number,
    fromNodeId, toNodeId, pairingCode,
    issuedAtMs, expiresAtMs,
    type: r.type as MeshTransportMessageType, payload, signature,
  };
  const sigBytes = fromBase64Url(signature);
  if (!sigBytes || sigBytes.length !== 32) return { ok: false, reason: 'signature illisible' };
  const { signature: _ignored, ...unsigned } = envelope;
  const key = await hmacKey(credentials.sharedSecret);
  const valid = await crypto.subtle.verify(
    'HMAC', key, sigBytes as BufferSource,
    new TextEncoder().encode(unsignedPart(unsigned)) as BufferSource,
  );
  if (!valid) return { ok: false, reason: 'signature invalide' };
  const replay = guard.checkAndRecord(envelope, nowMs);
  if (!replay.ok) return { ok: false, reason: replay.reason ?? 'replay' };
  return { ok: true, envelope };
}

/* ------------------------------------------------- file + checkpoints */

export interface QueuedMeshMessage {
  id: string;
  type: Exclude<MeshTransportMessageType, 'hello' | 'heartbeat' | 'ack'>;
  payload: Record<string, unknown>;
  createdAtMs: number;
  attempts: number;
  /** Pour coalescer : un checkpoint plus récent remplace l'ancien de la même tâche. */
  checkpointTaskId?: string;
}

/** File d'envoi bornée, dédupliquée par id, checkpoints coalescés par tâche. */
export class BoundedMeshOutbox {
  private items: QueuedMeshMessage[] = [];

  constructor(private maxItems = 64) {}

  get size(): number { return this.items.length; }
  peekAll(): QueuedMeshMessage[] { return [...this.items]; }

  enqueue(item: QueuedMeshMessage): { accepted: boolean; coalesced: boolean; reason?: string } {
    if (this.items.some((i) => i.id === item.id)) return { accepted: false, coalesced: false, reason: 'doublon (même id)' };
    if (item.type === 'checkpoint' && item.checkpointTaskId) {
      const idx = this.items.findIndex((i) => i.type === 'checkpoint' && i.checkpointTaskId === item.checkpointTaskId);
      if (idx >= 0) {
        this.items[idx] = item;
        return { accepted: true, coalesced: true };
      }
    }
    if (this.items.length >= this.maxItems) return { accepted: false, coalesced: false, reason: `file pleine (${this.maxItems})` };
    this.items.push(item);
    return { accepted: true, coalesced: false };
  }

  shift(): QueuedMeshMessage | undefined { return this.items.shift(); }

  /** Remet en tête (déconnexion avant ack), en respectant la borne. */
  requeueFront(items: QueuedMeshMessage[]): { requeued: number; dropped: number } {
    let dropped = 0;
    const fresh = items.filter((i) => !this.items.some((q) => q.id === i.id));
    while (fresh.length && this.items.length + fresh.length > this.maxItems) { fresh.pop(); dropped++; }
    this.items = [...fresh, ...this.items];
    return { requeued: fresh.length, dropped };
  }

  clear(): void { this.items = []; }
}

export interface MeshCheckpoint {
  taskId: string;
  stage: string;
  progress: number; // 0..1
  dataHash: string;
  updatedAtMs: number;
}

/** Checkpoints reçus/envoyés : bornés, progression monotone à étape égale. */
export class MeshCheckpointStore {
  private byTask = new Map<string, MeshCheckpoint>();

  constructor(private maxTasks = 64) {}

  record(cp: MeshCheckpoint): { accepted: boolean; reason?: string } {
    if (!cp.taskId || cp.taskId.length > 80 || !cp.stage || cp.stage.length > 80
      || !Number.isFinite(cp.progress) || cp.progress < 0 || cp.progress > 1
      || !cp.dataHash || cp.dataHash.length > 128) {
      return { accepted: false, reason: 'checkpoint invalide' };
    }
    const prev = this.byTask.get(cp.taskId);
    if (prev && prev.stage === cp.stage && cp.progress < prev.progress) {
      return { accepted: false, reason: 'progression en recul refusée' };
    }
    if (!prev && this.byTask.size >= this.maxTasks) {
      const oldest = [...this.byTask.entries()].sort((a, b) => a[1].updatedAtMs - b[1].updatedAtMs)[0]?.[0];
      if (oldest) this.byTask.delete(oldest);
    }
    this.byTask.set(cp.taskId, { ...cp });
    return { accepted: true };
  }

  get(taskId: string): MeshCheckpoint | undefined { return this.byTask.get(taskId); }
  list(): MeshCheckpoint[] { return [...this.byTask.values()].sort((a, b) => b.updatedAtMs - a.updatedAtMs); }
  get size(): number { return this.byTask.size; }
}

export function checkpointFromPayload(payload: Record<string, unknown>, nowMs: number): MeshCheckpoint | null {
  const taskId = typeof payload.taskId === 'string' ? payload.taskId : '';
  const stage = typeof payload.stage === 'string' ? payload.stage : '';
  const progress = typeof payload.progress === 'number' ? payload.progress : NaN;
  const dataHash = typeof payload.dataHash === 'string' ? payload.dataHash : '';
  if (!taskId || !stage || !dataHash || !Number.isFinite(progress)) return null;
  return { taskId, stage, progress, dataHash, updatedAtMs: nowMs };
}

/* ------------------------------------------------------------ client WS */

export interface MeshSocket {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export type MeshSocketFactory = (url: string) => MeshSocket;

export const WS_OPEN = 1;

export function browserMeshSocketFactory(url: string): MeshSocket {
  if (typeof WebSocket === 'undefined') throw new Error('WebSocket indisponible dans cet environnement.');
  return new WebSocket(url) as unknown as MeshSocket;
}

export interface MeshScheduler {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const defaultScheduler: MeshScheduler = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};

export type MeshClientState =
  | 'idle' | 'connecting' | 'awaiting-peer' | 'paired-online'
  | 'reconnecting' | 'closed' | 'failed';

export interface MeshClientSnapshot {
  state: MeshClientState;
  simulated: false;
  transport: 'websocket-lan';
  url: string;
  secure: boolean;
  confidentiality: 'tls' | 'signed-cleartext';
  peerNodeId: string;
  queueSize: number;
  unackedSize: number;
  checkpointCount: number;
  reconnectAttempts: number;
  maxReconnectAttempts: number;
  lastPeerSeenAtMs: number | null;
  lastError: string | null;
  rejectedCount: number;
}

export interface CrewMeshLanClientOptions {
  url: string;
  credentials: PairingCredentials;
  socketFactory?: MeshSocketFactory;
  scheduler?: MeshScheduler;
  now?: () => number;
  random?: () => number;
  heartbeatMs?: number;
  peerTimeoutMs?: number;
  maxReconnectAttempts?: number;
  reconnectBaseMs?: number;
  reconnectCapMs?: number;
  maxQueue?: number;
  onState?: (snapshot: MeshClientSnapshot) => void;
  onMessage?: (envelope: SignedMeshEnvelope) => void;
  onRejected?: (reason: string) => void;
}

export class CrewMeshLanClient {
  private socket: MeshSocket | null = null;
  private state: MeshClientState = 'idle';
  private seq = 0;
  private sessionId = randomId();
  private guard = new ReplayGuard();
  private outbox: BoundedMeshOutbox;
  private unacked = new Map<string, QueuedMeshMessage>();
  private checkpoints = new MeshCheckpointStore();
  private heartbeatTimer: unknown = null;
  // Chaînes de sérialisation : la signature/vérification WebCrypto est
  // asynchrone et son ordre d'achèvement n'est pas garanti. Sans file,
  // deux enveloppes concurrentes peuvent partir (ou être vérifiées)
  // dans l'ordre inverse de leur seq — et le ReplayGuard du pair
  // rejette alors un message légitime comme un rejeu. L'ordre
  // d'émission/réception devient l'ordre de traitement, point.
  private sendChain: Promise<unknown> = Promise.resolve();
  private receiveChain: Promise<unknown> = Promise.resolve();
  private reconnectTimer: unknown = null;
  private manualClose = false;
  private flushing = false;
  private reconnectAttempts = 0;
  private lastPeerSeenAtMs: number | null = null;
  private openedAtMs: number | null = null;
  private lastError: string | null = null;
  private rejectedCount = 0;
  private readonly urlVerdict: LanUrlVerdict;
  private readonly heartbeatMs: number;
  private readonly peerTimeoutMs: number;
  private readonly maxReconnectAttempts: number;

  constructor(private options: CrewMeshLanClientOptions) {
    this.urlVerdict = validateLanWebSocketUrl(options.url);
    if (!this.urlVerdict.ok) throw new Error(this.urlVerdict.reason ?? 'URL LAN invalide.');
    const credCheck = validatePairingCredentials(options.credentials);
    if (!credCheck.ok) throw new Error(credCheck.reasons.join(' '));
    this.outbox = new BoundedMeshOutbox(Math.max(1, Math.min(256, options.maxQueue ?? 64)));
    this.heartbeatMs = Math.max(1_000, Math.min(60_000, options.heartbeatMs ?? 10_000));
    this.peerTimeoutMs = Math.max(this.heartbeatMs * 2, Math.min(180_000, options.peerTimeoutMs ?? 30_000));
    this.maxReconnectAttempts = Math.max(0, Math.min(8, options.maxReconnectAttempts ?? 5));
  }

  private now(): number { return this.options.now?.() ?? Date.now(); }
  private scheduler(): MeshScheduler { return this.options.scheduler ?? defaultScheduler; }

  snapshot(): MeshClientSnapshot {
    return {
      state: this.state,
      simulated: false,
      transport: 'websocket-lan',
      url: this.urlVerdict.url ?? this.options.url,
      secure: Boolean(this.urlVerdict.secure),
      confidentiality: this.urlVerdict.secure ? 'tls' : 'signed-cleartext',
      peerNodeId: this.options.credentials.peerNodeId,
      queueSize: this.outbox.size,
      unackedSize: this.unacked.size,
      checkpointCount: this.checkpoints.size,
      reconnectAttempts: this.reconnectAttempts,
      maxReconnectAttempts: this.maxReconnectAttempts,
      lastPeerSeenAtMs: this.lastPeerSeenAtMs,
      lastError: this.lastError,
      rejectedCount: this.rejectedCount,
    };
  }

  private emit(): void { this.options.onState?.(this.snapshot()); }
  private setState(state: MeshClientState): void { this.state = state; this.emit(); }

  listCheckpoints(): MeshCheckpoint[] { return this.checkpoints.list(); }

  connect(): void {
    if (this.state === 'connecting' || this.state === 'awaiting-peer' || this.state === 'paired-online') return;
    this.manualClose = false;
    this.openSocket();
  }

  private openSocket(): void {
    this.setState(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');
    let socket: MeshSocket;
    try {
      socket = (this.options.socketFactory ?? browserMeshSocketFactory)(this.urlVerdict.url ?? this.options.url);
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      this.scheduleReconnectOrFail();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.openedAtMs = this.now();
      // Socket ouverte != appairé : on attend une enveloppe signée du pair.
      this.setState('awaiting-peer');
      void this.sendSigned('hello', {
        capabilities: ['signed-envelope-v2', 'heartbeat', 'checkpoint', 'ack'],
        queueSize: this.outbox.size,
      });
      this.startHeartbeat();
    };
    socket.onmessage = (event) => {
      const run = this.receiveChain.then(() => this.handleMessage(event.data));
      this.receiveChain = run.catch(() => { /* handleMessage compte ses rejets */ });
    };
    socket.onerror = () => {
      if (this.socket !== socket) return;
      this.lastError = 'Erreur WebSocket (pair injoignable, cleartext bloqué ou certificat refusé).';
      this.emit();
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.stopHeartbeat();
      this.requeueUnacked();
      if (this.manualClose) { this.setState('closed'); return; }
      this.scheduleReconnectOrFail();
    };
  }

  private scheduleReconnectOrFail(): void {
    if (this.manualClose) { this.setState('closed'); return; }
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.lastError = this.lastError ?? 'Reconnexions épuisées : pair injoignable, file conservée localement.';
      this.setState('failed');
      return;
    }
    this.reconnectAttempts += 1;
    const base = Math.max(100, this.options.reconnectBaseMs ?? 500);
    const cap = Math.max(base, this.options.reconnectCapMs ?? 15_000);
    const backoff = Math.min(cap, base * 2 ** (this.reconnectAttempts - 1));
    const jitter = Math.floor((this.options.random?.() ?? Math.random()) * Math.min(250, backoff / 4));
    this.setState('reconnecting');
    this.reconnectTimer = this.scheduler().setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualClose) this.openSocket();
    }, backoff + jitter);
  }

  private requeueUnacked(): void {
    if (!this.unacked.size) return;
    const items = [...this.unacked.values()]
      .map((i) => ({ ...i, attempts: i.attempts + 1 }))
      .filter((i) => i.attempts <= 3);
    this.unacked.clear();
    this.outbox.requeueFront(items);
  }

  disconnect(): void {
    this.manualClose = true;
    if (this.reconnectTimer !== null) { this.scheduler().clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    this.stopHeartbeat();
    this.requeueUnacked();
    const socket = this.socket;
    this.socket = null;
    try { socket?.close(1000, 'déconnexion manuelle'); } catch { /* déjà fermée */ }
    this.setState('closed');
  }

  /** Met en file (signé seulement à l'envoi, pour ne pas expirer en file). */
  enqueue(
    type: QueuedMeshMessage['type'],
    payload: Record<string, unknown>,
    opts: { id?: string; checkpointTaskId?: string } = {},
  ): { accepted: boolean; coalesced: boolean; id: string; reason?: string } {
    const clean = sanitizeMeshPayload(payload) as Record<string, unknown>;
    if (new TextEncoder().encode(JSON.stringify(clean)).length > MAX_PAYLOAD_BYTES) {
      return { accepted: false, coalesced: false, id: opts.id ?? '', reason: 'payload trop grand' };
    }
    const item: QueuedMeshMessage = {
      id: (opts.id ?? randomId()).slice(0, 80),
      type,
      payload: clean,
      createdAtMs: this.now(),
      attempts: 0,
      checkpointTaskId: opts.checkpointTaskId
        ?? (type === 'checkpoint' && typeof clean.taskId === 'string' ? clean.taskId : undefined),
    };
    if (type === 'checkpoint') {
      const cp = checkpointFromPayload(clean, this.now());
      if (cp) this.checkpoints.record(cp);
    }
    const result = this.outbox.enqueue(item);
    this.emit();
    if (result.accepted) void this.flush();
    return { ...result, id: item.id };
  }

  private sendSigned(
    type: MeshTransportMessageType,
    payload: Record<string, unknown>,
    id?: string,
  ): Promise<boolean> {
    const run = this.sendChain.then(() => this.sendSignedNow(type, payload, id));
    this.sendChain = run.catch(() => false);
    return run;
  }

  private async sendSignedNow(
    type: MeshTransportMessageType,
    payload: Record<string, unknown>,
    id?: string,
  ): Promise<boolean> {
    const socket = this.socket;
    if (!socket || socket.readyState !== WS_OPEN) return false;
    try {
      const envelope = await signMeshEnvelope({
        credentials: this.options.credentials,
        sessionId: this.sessionId,
        seq: this.seq++,
        type,
        payload,
        nowMs: this.now(),
        ttlMs: type === 'heartbeat' || type === 'hello' ? 30_000 : 120_000,
        id,
      });
      if (this.socket !== socket || socket.readyState !== WS_OPEN) return false;
      socket.send(JSON.stringify(envelope));
      return true;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      this.emit();
      return false;
    }
  }

  private async flush(): Promise<void> {
    if (this.flushing || this.state !== 'paired-online') return;
    this.flushing = true;
    try {
      while (this.state === 'paired-online' && this.outbox.size > 0) {
        const item = this.outbox.shift();
        if (!item) break;
        const sent = await this.sendSigned(item.type, item.payload, item.id);
        if (!sent) {
          this.outbox.requeueFront([item]);
          break;
        }
        if (item.type === 'task' || item.type === 'result') this.unacked.set(item.id, item);
        this.emit();
      }
    } finally {
      this.flushing = false;
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = this.scheduler().setInterval(() => {
      const now = this.now();
      const reference = this.lastPeerSeenAtMs ?? this.openedAtMs;
      if (reference !== null && now - reference > this.peerTimeoutMs) {
        this.lastError = 'Pair silencieux au-delà du timeout heartbeat : reconnexion bornée.';
        const socket = this.socket;
        try { socket?.close(4000, 'heartbeat timeout'); } catch { /* ignore */ }
        // Si la socket mockée/réelle ne déclenche pas onclose, on force le cycle.
        if (this.socket === socket && socket) {
          this.socket = null;
          this.stopHeartbeat();
          this.requeueUnacked();
          this.scheduleReconnectOrFail();
        }
        return;
      }
      void this.sendSigned('heartbeat', {
        queueSize: this.outbox.size,
        unackedSize: this.unacked.size,
        checkpoints: this.checkpoints.list().slice(0, 8).map((c) => ({
          taskId: c.taskId, stage: c.stage, progress: c.progress, dataHash: c.dataHash,
        })),
      });
    }, this.heartbeatMs);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      this.scheduler().clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private async handleMessage(data: unknown): Promise<void> {
    if (typeof data !== 'string') {
      this.rejectedCount += 1;
      this.options.onRejected?.('message non texte refusé');
      this.emit();
      return;
    }
    const verdict = await verifySignedMeshEnvelope(data, this.options.credentials, this.guard, this.now());
    if (!verdict.ok) {
      this.rejectedCount += 1;
      this.options.onRejected?.(verdict.reason);
      this.emit();
      return;
    }
    const envelope = verdict.envelope;
    this.lastPeerSeenAtMs = this.now();
    const wasPaired = this.state === 'paired-online';
    if (!wasPaired) {
      this.reconnectAttempts = 0;
      this.lastError = null;
      this.setState('paired-online');
    }
    if (envelope.type === 'ack') {
      const ackId = typeof envelope.payload.ackId === 'string' ? envelope.payload.ackId : '';
      if (ackId) this.unacked.delete(ackId);
    }
    if (envelope.type === 'checkpoint') {
      const cp = checkpointFromPayload(envelope.payload, this.now());
      if (cp) this.checkpoints.record(cp);
    }
    if (envelope.type === 'task' || envelope.type === 'result' || envelope.type === 'checkpoint') {
      void this.sendSigned('ack', { ackId: envelope.id, ackType: envelope.type });
    }
    this.options.onMessage?.(envelope);
    this.emit();
    if (!wasPaired) void this.flush();
  }
}

/* ------------------------------------------------------- découverte mDNS */

/**
 * Contrat du pont natif de découverte (Android NsdManager / Electron).
 * Sans pont enregistré, le statut est « absent » et aucun pair n'est
 * inventé : l'utilisateur saisit l'URL LAN manuellement.
 */
export interface CrewMeshDiscoveryBridge {
  available(): Promise<{ available: boolean; serviceType?: string; reason?: string }>;
  discover(options: { serviceType: string; timeoutMs: number }): Promise<{
    peers: Array<{ nodeId?: string; label?: string; url: string; serviceType?: string }>;
  }>;
}

export interface MdnsDiscoveryResult {
  status: 'absent' | 'ready' | 'error';
  simulated: false;
  serviceType: '_crewmesh._tcp';
  peers: Array<{ nodeId: string | null; label: string; url: string; secure: boolean }>;
  reason: string;
}

export async function probeMdnsDiscovery(
  bridge: CrewMeshDiscoveryBridge | null | undefined,
  timeoutMs = 4_000,
): Promise<MdnsDiscoveryResult> {
  const base = { simulated: false as const, serviceType: '_crewmesh._tcp' as const, peers: [] };
  if (!bridge) {
    return {
      ...base, status: 'absent',
      reason: 'Pont natif mDNS absent (aucun plugin CrewMeshDiscovery enregistré) : aucune découverte, saisie manuelle de l’URL LAN.',
    };
  }
  try {
    const availability = await bridge.available();
    if (!availability?.available) {
      return { ...base, status: 'absent', reason: availability?.reason ?? 'Pont natif mDNS déclaré indisponible.' };
    }
    const found = await bridge.discover({
      serviceType: '_crewmesh._tcp',
      timeoutMs: Math.max(500, Math.min(15_000, timeoutMs)),
    });
    const peers: MdnsDiscoveryResult['peers'] = [];
    for (const peer of (found?.peers ?? []).slice(0, 16)) {
      const verdict = validateLanWebSocketUrl(String(peer?.url ?? ''));
      if (!verdict.ok || !verdict.url) continue; // jamais de destination publique via mDNS
      peers.push({
        nodeId: typeof peer.nodeId === 'string' && NODE_ID.test(peer.nodeId) ? peer.nodeId : null,
        label: typeof peer.label === 'string' ? peer.label.slice(0, 80) : 'Pair CrewMesh (mDNS)',
        url: verdict.url,
        secure: Boolean(verdict.secure),
      });
      if (peers.length >= 8) break;
    }
    return {
      ...base, status: 'ready', peers,
      reason: peers.length
        ? `${peers.length} pair(s) annoncé(s) par le pont natif mDNS ; appairage signé toujours requis.`
        : 'Pont mDNS actif, aucun pair _crewmesh._tcp entendu sur ce réseau.',
    };
  } catch (error) {
    return {
      ...base, status: 'error',
      reason: `Pont mDNS en erreur : ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
