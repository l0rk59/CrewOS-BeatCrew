// Collaboration (point 5) : partage de projet, invitations, commentaires
// ancrés sur la timeline — par-dessus la synchro DAG/bundle de la vague 2
// (src/sync/engine.ts), sans la réinventer.
//
// Transport réel aujourd'hui : le bundle fichier ciblé (projet + fil de
// commentaires + samples référencés), envoyable par n'importe quel canal
// (partage Android, mail, clé USB). Le client relais HTTP ci-dessous est
// préparé et testé contre un faux serveur, mais AUCUN serveur n'est
// déployé : tant que Lorenzo n'héberge pas le relais (protocole décrit
// dans docs/COLLABORATION.md), rien ne part tout seul vers internet et
// l'UI le dit. L'invitation est un lien/code signé par checksum
// d'intégrité (pas une signature cryptographique d'identité : elle prouve
// que le code n'a pas été altéré, pas qui l'a émis — dit honnêtement).
import {
  appendLocal, canonicalJson, entityState, exportSyncBundle, headsOf,
  mergeVersions, parseSyncBundle, sha256Hex,
  type MergeReport, type SyncVersion, type VersionStore,
} from '../sync/engine';

// ------------------------------------------------------------------ rôles

export type CollabRole = 'owner' | 'editor' | 'commenter' | 'viewer';

export const COLLAB_ROLES: Record<CollabRole, { label: string; canEdit: boolean; canComment: boolean; canInvite: boolean }> = {
  owner: { label: 'Propriétaire', canEdit: true, canComment: true, canInvite: true },
  editor: { label: 'Éditeur', canEdit: true, canComment: true, canInvite: false },
  commenter: { label: 'Commentateur', canEdit: false, canComment: true, canInvite: false },
  viewer: { label: 'Lecteur', canEdit: false, canComment: false, canInvite: false },
};

export const canEditProject = (role: CollabRole): boolean => COLLAB_ROLES[role].canEdit;
export const canComment = (role: CollabRole): boolean => COLLAB_ROLES[role].canComment;
export const canInvite = (role: CollabRole): boolean => COLLAB_ROLES[role].canInvite;

// ------------------------------------------------------------------ document

export interface CollabReply {
  id: string;
  author: string;
  text: string;
  createdAt: number;
}

export interface CollabComment {
  id: string;
  author: string;
  role: CollabRole;
  text: string;
  createdAt: number;
  /** ancrage timeline : pas du morceau (préféré, suit le tempo) et/ou secondes */
  atStep?: number;
  atSec?: number;
  trackId?: string;
  resolved: boolean;
  resolvedBy?: string;
  replies: CollabReply[];
}

export interface CollabMember {
  name: string;
  role: CollabRole;
  joinedAt: number;
}

export interface CollabDoc {
  format: 'crewos-collab';
  version: 1;
  projectId: string;
  projectName: string;
  members: CollabMember[];
  comments: CollabComment[];
  updatedAt: number;
}

export const collabEntityId = (projectId: string): string => `collab:${projectId}`;

export function emptyCollabDoc(projectId: string, projectName: string, ownerName: string, now = Date.now()): CollabDoc {
  return {
    format: 'crewos-collab', version: 1, projectId, projectName,
    members: [{ name: ownerName, role: 'owner', joinedAt: now }],
    comments: [], updatedAt: now,
  };
}

const cleanText = (s: string, max: number): string => s.replace(/\s+/g, ' ').trim().slice(0, max);

let idCounter = 0;
function newCollabId(prefix: string, now: number): string {
  idCounter = (idCounter + 1) % 1_000_000;
  return `${prefix}-${now.toString(36)}-${idCounter.toString(36)}-${sha256Hex(`${prefix}|${now}|${idCounter}|${Math.random()}`).slice(0, 6)}`;
}

export function addComment(
  doc: CollabDoc,
  opts: { author: string; role: CollabRole; text: string; atStep?: number; atSec?: number; trackId?: string; now?: number },
): CollabDoc {
  if (!canComment(opts.role)) {
    throw new Error(`Rôle « ${COLLAB_ROLES[opts.role].label} » : commentaire refusé (lecture seule).`);
  }
  const text = cleanText(opts.text, 2000);
  if (!text) throw new Error('Commentaire vide refusé.');
  const now = opts.now ?? Date.now();
  const comment: CollabComment = {
    id: newCollabId('c', now), author: cleanText(opts.author, 80) || 'Anonyme',
    role: opts.role, text, createdAt: now, resolved: false, replies: [],
    ...(opts.atStep !== undefined && Number.isFinite(opts.atStep) ? { atStep: Math.max(0, Math.round(opts.atStep)) } : {}),
    ...(opts.atSec !== undefined && Number.isFinite(opts.atSec) ? { atSec: Math.max(0, Math.round(opts.atSec * 100) / 100) } : {}),
    ...(opts.trackId ? { trackId: opts.trackId } : {}),
  };
  return { ...doc, comments: [...doc.comments, comment], updatedAt: now };
}

export function replyToComment(
  doc: CollabDoc, commentId: string,
  opts: { author: string; role: CollabRole; text: string; now?: number },
): CollabDoc {
  if (!canComment(opts.role)) throw new Error(`Rôle « ${COLLAB_ROLES[opts.role].label} » : réponse refusée (lecture seule).`);
  const text = cleanText(opts.text, 2000);
  if (!text) throw new Error('Réponse vide refusée.');
  const now = opts.now ?? Date.now();
  let found = false;
  const comments = doc.comments.map((c) => {
    if (c.id !== commentId) return c;
    found = true;
    return { ...c, replies: [...c.replies, { id: newCollabId('r', now), author: cleanText(opts.author, 80) || 'Anonyme', text, createdAt: now }] };
  });
  if (!found) throw new Error('Commentaire introuvable.');
  return { ...doc, comments, updatedAt: now };
}

export function resolveComment(doc: CollabDoc, commentId: string, by: string, resolved = true, now = Date.now()): CollabDoc {
  let found = false;
  const comments = doc.comments.map((c) => {
    if (c.id !== commentId) return c;
    found = true;
    return { ...c, resolved, ...(resolved ? { resolvedBy: cleanText(by, 80) } : { resolvedBy: undefined }) };
  });
  if (!found) throw new Error('Commentaire introuvable.');
  return { ...doc, comments, updatedAt: now };
}

/** Rejoint le fil (ou met à jour son rôle si déjà membre, jamais en rétrogradant un owner). */
export function joinDoc(doc: CollabDoc, name: string, role: CollabRole, now = Date.now()): CollabDoc {
  const clean = cleanText(name, 80) || 'Anonyme';
  const rank: Record<CollabRole, number> = { viewer: 0, commenter: 1, editor: 2, owner: 3 };
  const existing = doc.members.find((m) => m.name === clean);
  const members = existing
    ? doc.members.map((m) => (m.name === clean && rank[role] > rank[m.role] ? { ...m, role } : m))
    : [...doc.members, { name: clean, role, joinedAt: now }];
  return { ...doc, members, updatedAt: now };
}

/**
 * Fusion de deux fils concurrents (deux têtes DAG) : union par id,
 * réponses unionnées, résolution = OU logique. Aucun commentaire perdu,
 * résultat déterministe quel que soit l'ordre d'arrivée.
 */
export function mergeCollabDocs(a: CollabDoc, b: CollabDoc): CollabDoc {
  if (a.projectId !== b.projectId) throw new Error('Fusion refusée : fils de projets différents.');
  const byId = new Map<string, CollabComment>();
  for (const c of [...a.comments, ...b.comments]) {
    const prev = byId.get(c.id);
    if (!prev) { byId.set(c.id, { ...c, replies: [...c.replies] }); continue; }
    const replies = new Map(prev.replies.map((r) => [r.id, r]));
    for (const r of c.replies) if (!replies.has(r.id)) replies.set(r.id, r);
    byId.set(c.id, {
      ...prev,
      resolved: prev.resolved || c.resolved,
      resolvedBy: prev.resolvedBy ?? c.resolvedBy,
      replies: [...replies.values()].sort((x, y) => x.createdAt - y.createdAt || (x.id < y.id ? -1 : 1)),
    });
  }
  const rank: Record<CollabRole, number> = { viewer: 0, commenter: 1, editor: 2, owner: 3 };
  const members = new Map<string, CollabMember>();
  for (const m of [...a.members, ...b.members]) {
    const prev = members.get(m.name);
    if (!prev || rank[m.role] > rank[prev.role]) members.set(m.name, m);
  }
  return {
    format: 'crewos-collab', version: 1, projectId: a.projectId,
    projectName: a.updatedAt >= b.updatedAt ? a.projectName : b.projectName,
    members: [...members.values()].sort((x, y) => x.joinedAt - y.joinedAt || (x.name < y.name ? -1 : 1)),
    comments: [...byId.values()].sort((x, y) =>
      (x.atStep ?? Number.MAX_SAFE_INTEGER) - (y.atStep ?? Number.MAX_SAFE_INTEGER)
      || x.createdAt - y.createdAt || (x.id < y.id ? -1 : 1)),
    updatedAt: Math.max(a.updatedAt, b.updatedAt),
  };
}

export function parseCollabDoc(payload: string | null): CollabDoc | null {
  if (!payload) return null;
  try {
    const doc = JSON.parse(payload) as CollabDoc;
    if (doc?.format !== 'crewos-collab' || doc.version !== 1
      || typeof doc.projectId !== 'string' || !Array.isArray(doc.comments) || !Array.isArray(doc.members)) return null;
    return doc;
  } catch { return null; }
}

/** Fil courant depuis le DAG : toutes les têtes fusionnées (conflit = rien perdu). */
export function collabDocFromStore(store: VersionStore, projectId: string): CollabDoc | null {
  const versions = store.byEntity(collabEntityId(projectId));
  const heads = headsOf(versions);
  let merged: CollabDoc | null = null;
  for (const head of heads) {
    const doc = parseCollabDoc(head.payload);
    if (!doc || doc.projectId !== projectId) continue;
    merged = merged ? mergeCollabDocs(merged, doc) : doc;
  }
  return merged;
}

/** Écrit le fil comme nouvelle version DAG (parents = toutes les têtes : fusionne le conflit). */
export function appendCollabDoc(store: VersionStore, doc: CollabDoc, deviceId: string, now = Date.now()): SyncVersion {
  return appendLocal(store, {
    entityId: collabEntityId(doc.projectId), kind: 'workspace', deviceId,
    payload: JSON.stringify(doc), createdAt: now,
    meta: { collab: 1, comments: doc.comments.length, projectName: doc.projectName.slice(0, 80) },
  });
}

// ------------------------------------------------------------------ invitation

export interface CollabInvite {
  format: 'crewos-invite';
  version: 1;
  projectId: string;
  projectName: string;
  role: Exclude<CollabRole, 'owner'>;
  inviterName: string;
  /** jeton aléatoire : l'invitation est un secret à transmettre en privé */
  token: string;
  createdAt: number;
  expiresAt: number;
}

const b64url = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64url = (s: string): string => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
};

function randomToken(): string {
  const bytes = new Uint8Array(18);
  const cryptoObj = (globalThis as { crypto?: Crypto }).crypto;
  if (cryptoObj?.getRandomValues) cryptoObj.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function createInvite(opts: {
  projectId: string; projectName: string; role: Exclude<CollabRole, 'owner'>;
  inviterName: string; inviterRole: CollabRole; ttlDays?: number; now?: number;
}): { invite: CollabInvite; link: string; code: string } {
  if (!canInvite(opts.inviterRole)) {
    throw new Error(`Rôle « ${COLLAB_ROLES[opts.inviterRole].label} » : seul le propriétaire peut inviter.`);
  }
  const now = opts.now ?? Date.now();
  const invite: CollabInvite = {
    format: 'crewos-invite', version: 1,
    projectId: opts.projectId, projectName: cleanText(opts.projectName, 120),
    role: opts.role, inviterName: cleanText(opts.inviterName, 80) || 'Lorenzo',
    token: randomToken(), createdAt: now,
    expiresAt: now + Math.max(1, Math.min(90, opts.ttlDays ?? 14)) * 24 * 3600 * 1000,
  };
  const body = b64url(canonicalJson(invite));
  const code = `${body}.${sha256Hex(body).slice(0, 16)}`;
  return { invite, code, link: `beatcrew://invite/${code}` };
}

export function parseInvite(
  input: string, now = Date.now(),
): { ok: true; invite: CollabInvite } | { ok: false; error: string } {
  const raw = input.trim().replace(/^beatcrew:\/\/invite\//, '');
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return { ok: false, error: 'Invitation illisible : code incomplet.' };
  const body = raw.slice(0, dot);
  const checksum = raw.slice(dot + 1);
  if (sha256Hex(body).slice(0, 16) !== checksum) {
    return { ok: false, error: 'Invitation altérée ou tronquée (checksum invalide) : rien n’a été accepté.' };
  }
  let invite: CollabInvite;
  try { invite = JSON.parse(unb64url(body)) as CollabInvite; } catch {
    return { ok: false, error: 'Invitation illisible.' };
  }
  if (invite?.format !== 'crewos-invite' || invite.version !== 1
    || typeof invite.projectId !== 'string' || !invite.projectId
    || !['editor', 'commenter', 'viewer'].includes(invite.role)) {
    return { ok: false, error: 'Invitation non reconnue.' };
  }
  if (invite.expiresAt < now) {
    return { ok: false, error: `Invitation expirée le ${new Date(invite.expiresAt).toLocaleDateString('fr-FR')} : demande un nouveau lien.` };
  }
  return { ok: true, invite };
}

// ------------------------------------------------------------------ bundle ciblé

/**
 * Bundle de partage d'UN projet : ses versions + le fil de commentaires +
 * les samples référencés (entityId `sample:<id>`). Même format/checksum
 * que la synchro vague 2, importable par le même chemin vérifié.
 */
export function exportCollabBundle(
  store: VersionStore, projectId: string, deviceId: string, sampleIds: string[] = [], now = Date.now(),
): string {
  const wanted = new Set([projectId, collabEntityId(projectId), ...sampleIds.map((id) => `sample:${id}`)]);
  const filtered: VersionStore = {
    put: () => undefined,
    get: (id) => store.get(id),
    all: () => store.all().filter((v) => wanted.has(v.entityId)),
    byEntity: (entityId) => store.byEntity(entityId),
  };
  if (!filtered.all().length) throw new Error('Rien à partager : ce projet n’a encore aucune version synchronisée.');
  return exportSyncBundle(filtered, deviceId, now);
}

export function importCollabBundle(
  store: VersionStore, text: string,
): { report: MergeReport; fromDevice: string; projectIds: string[] } {
  const parsed = parseSyncBundle(text);
  if (!parsed.ok) throw new Error(parsed.error);
  const report = mergeVersions(store, parsed.versions);
  const projectIds = [...new Set(parsed.versions
    .filter((v) => v.kind === 'project')
    .map((v) => v.entityId))];
  return { report, fromDevice: parsed.deviceId, projectIds };
}

/** Résumé honnête de l'état de collaboration d'un projet (UI + rapports). */
export function collabSummary(store: VersionStore, projectId: string): {
  doc: CollabDoc | null; openComments: number; conflict: boolean; message: string;
} {
  const doc = collabDocFromStore(store, projectId);
  const state = entityState(store, collabEntityId(projectId));
  const openComments = doc?.comments.filter((c) => !c.resolved).length ?? 0;
  return {
    doc, openComments, conflict: state.conflict,
    message: doc
      ? `${doc.members.length} membre(s), ${doc.comments.length} commentaire(s) (${openComments} ouvert(s))`
        + (state.conflict ? ' — fils concurrents fusionnés sans perte.' : '.')
        + ' Transport actuel : bundle fichier ; aucun serveur de collaboration déployé.'
      : 'Aucun fil de collaboration pour ce projet. Transport actuel : bundle fichier ; aucun serveur déployé.',
  };
}

// ------------------------------------------------------------------ relais HTTP (préparé, non déployé)

export interface RelayTransport {
  /** Pousse des versions DAG vers le relais. */
  push(projectId: string, token: string, versions: SyncVersion[]): Promise<{ accepted: number }>;
  /** Récupère les versions inconnues localement. */
  pull(projectId: string, token: string, knownIds: string[]): Promise<SyncVersion[]>;
}

/**
 * Client du relais de collaboration (protocole : docs/COLLABORATION.md).
 * Préparé et testé, mais aucun relais n'est hébergé à ce jour : sans URL
 * configurée par Lorenzo, l'app reste en bundle fichier et le dit.
 */
export class HttpRelayTransport implements RelayTransport {
  constructor(
    private baseUrl: string,
    private fetchFn: typeof fetch = (...args) => fetch(...args),
  ) {
    if (!/^https:\/\//.test(baseUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(baseUrl)) {
      throw new Error('Relais refusé : URL https requise (http toléré en localhost pour tester).');
    }
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async push(projectId: string, token: string, versions: SyncVersion[]): Promise<{ accepted: number }> {
    const res = await this.fetchFn(`${this.baseUrl}/v1/projects/${encodeURIComponent(projectId)}/versions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ versions }),
    });
    if (!res.ok) throw new Error(`Relais : envoi refusé (HTTP ${res.status}). Rien n’est marqué comme partagé.`);
    const data = (await res.json()) as { accepted?: number };
    return { accepted: typeof data.accepted === 'number' ? data.accepted : 0 };
  }

  async pull(projectId: string, token: string, knownIds: string[]): Promise<SyncVersion[]> {
    const res = await this.fetchFn(`${this.baseUrl}/v1/projects/${encodeURIComponent(projectId)}/versions/pull`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ knownIds }),
    });
    if (!res.ok) throw new Error(`Relais : récupération refusée (HTTP ${res.status}).`);
    const data = (await res.json()) as { versions?: SyncVersion[] };
    return Array.isArray(data.versions) ? data.versions : [];
  }
}

/** Un tour de synchro relais : pull vérifié (fusion DAG) puis push du delta. */
export async function relaySyncRound(
  store: VersionStore, transport: RelayTransport, projectId: string, token: string,
): Promise<{ pulled: MergeReport; pushed: number }> {
  const knownIds = store.all().map((v) => v.id);
  const incoming = await transport.pull(projectId, token, knownIds);
  const pulled = mergeVersions(store, incoming);
  const wanted = new Set([projectId, collabEntityId(projectId)]);
  const local = store.all().filter((v) => wanted.has(v.entityId));
  const { accepted } = local.length
    ? await transport.push(projectId, token, local)
    : { accepted: 0 };
  return { pulled, pushed: accepted };
}
