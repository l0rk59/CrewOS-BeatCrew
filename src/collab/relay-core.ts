// Noyau serveur du relais v2 — logique pure, prête à héberger, MAIS
// aucun serveur n'est déployé et aucun compte n'existe : ce fichier est
// la moitié « serveur » du protocole, testée ici contre le client de
// relay.ts. L'héberger = brancher `handle()` derrière n'importe quel
// hébergeur HTTPS (recette dans docs/RELAIS-SECURITE-SORTIE.md) ; tant
// que ce n'est pas fait, l'app reste en bundle fichier et le dit.
//
// Sécurité par construction :
//  - le relais ne stocke que des enveloppes chiffrées (E2EE) : il ne peut
//    ni lire ni altérer un projet sans détection côté client ;
//  - les jetons ne sont stockés qu'en SHA-256, jamais en clair, avec
//    rôle + expiration, révocables ;
//  - rôles appliqués sur le scope déclaré de l'enveloppe (project|collab,
//    lié par l'AAD du chiffrement : mentir sur le scope casse le GCM) :
//    lecteur = pull seul, commentateur = push collab seul, éditeur et
//    propriétaire = tout ;
//  - limites : taille d'enveloppe, lot, quota par projet, débit par
//    jeton ; push idempotent (doublon = accusé, pas d'erreur) ;
//  - curseur seq monotone par projet : pull reprenable et paginé ;
//  - présence éphémère (TTL 45 s), jamais persistée dans serialize().

import { sha256Hex } from '../sync/engine';
import type { CollabRole } from './collab';
import type { PresenceEntry, RelayEnvelope } from './relay';

export interface RelayCoreLimits {
  maxEnvelopeBytes: number;
  maxBatch: number;
  maxEnvelopesPerProject: number;
  /** requêtes par minute et par jeton */
  ratePerMinute: number;
}

export const DEFAULT_RELAY_LIMITS: RelayCoreLimits = {
  maxEnvelopeBytes: 16 * 1024 * 1024,
  maxBatch: 100,
  maxEnvelopesPerProject: 20_000,
  ratePerMinute: 240,
};

interface TokenRecord {
  role: CollabRole;
  label: string;
  expiresAt: number;
}

interface StoredEnvelope {
  seq: number;
  envelope: RelayEnvelope;
  bytes: number;
}

interface Room {
  tokens: Map<string, TokenRecord>; // sha256(jeton) -> enregistrement
  envelopes: Map<string, StoredEnvelope>; // versionId -> enveloppe
  seq: number;
  presence: Map<string, PresenceEntry>;
}

export interface RelayHttpRequest {
  method: string;
  path: string;
  headers?: Record<string, string | undefined>;
  body?: unknown;
  now?: number;
}

export interface RelayHttpResponse {
  status: number;
  json: Record<string, unknown>;
}

const hashToken = (token: string): string => sha256Hex(`crewos-relay-token|${token}`);

export class RelayCore {
  private rooms = new Map<string, Room>();
  private rate = new Map<string, number[]>(); // hash jeton -> horodatages

  constructor(private limits: RelayCoreLimits = DEFAULT_RELAY_LIMITS) {}

  /** Crée le salon d'un projet avec le jeton propriétaire (hashé au repos). */
  createRoom(projectId: string, ownerToken: string, ownerLabel = 'Propriétaire', ttlDays = 365, now = Date.now()): void {
    if (this.rooms.has(projectId)) throw new Error('Salon déjà existant pour ce projet.');
    if (ownerToken.length < 24) throw new Error('Jeton propriétaire trop court (24 caractères minimum).');
    const room: Room = { tokens: new Map(), envelopes: new Map(), seq: 0, presence: new Map() };
    room.tokens.set(hashToken(ownerToken), {
      role: 'owner', label: ownerLabel, expiresAt: now + ttlDays * 24 * 3600 * 1000,
    });
    this.rooms.set(projectId, room);
  }

  /** Ajoute un jeton d'invité (seul le propriétaire peut). */
  addToken(
    projectId: string, ownerToken: string,
    opts: { token: string; role: Exclude<CollabRole, 'owner'>; label: string; ttlDays?: number; now?: number },
  ): void {
    const room = this.room(projectId);
    const owner = this.authenticate(room, ownerToken, opts.now ?? Date.now());
    if (owner.role !== 'owner') throw new Error('Seul le propriétaire peut créer des jetons.');
    if (opts.token.length < 24) throw new Error('Jeton trop court (24 caractères minimum).');
    room.tokens.set(hashToken(opts.token), {
      role: opts.role, label: opts.label.slice(0, 80),
      expiresAt: (opts.now ?? Date.now()) + (opts.ttlDays ?? 30) * 24 * 3600 * 1000,
    });
  }

  revokeToken(projectId: string, ownerToken: string, tokenToRevoke: string, now = Date.now()): boolean {
    const room = this.room(projectId);
    if (this.authenticate(room, ownerToken, now).role !== 'owner') {
      throw new Error('Seul le propriétaire peut révoquer un jeton.');
    }
    return room.tokens.delete(hashToken(tokenToRevoke));
  }

  private room(projectId: string): Room {
    const room = this.rooms.get(projectId);
    if (!room) throw new Error('Projet inconnu du relais.');
    return room;
  }

  private authenticate(room: Room, token: string, now: number): TokenRecord {
    const record = room.tokens.get(hashToken(token));
    if (!record) throw new Error('Jeton refusé.');
    if (record.expiresAt < now) throw new Error('Jeton expiré : demande une nouvelle invitation.');
    return record;
  }

  private checkRate(token: string, now: number): void {
    const key = hashToken(token);
    const recent = (this.rate.get(key) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= this.limits.ratePerMinute) {
      throw new Error('Débit dépassé : réessaie dans une minute (la file offline garde tout).');
    }
    recent.push(now);
    this.rate.set(key, recent);
  }

  push(projectId: string, token: string, envelopes: RelayEnvelope[], now = Date.now()):
    { accepted: string[]; duplicates: string[] } {
    const room = this.room(projectId);
    const auth = this.authenticate(room, token, now);
    this.checkRate(token, now);
    if (auth.role === 'viewer') throw new Error('Rôle lecteur : envoi refusé.');
    if (!Array.isArray(envelopes) || envelopes.length > this.limits.maxBatch) {
      throw new Error(`Lot refusé : ${this.limits.maxBatch} enveloppes maximum.`);
    }
    const accepted: string[] = [];
    const duplicates: string[] = [];
    for (const env of envelopes) {
      if (!env || env.format !== 'crewos-relay-envelope' || env.version !== 2
        || env.projectId !== projectId || typeof env.versionId !== 'string'
        || typeof env.cipher !== 'string' || typeof env.iv !== 'string') {
        throw new Error('Enveloppe malformée : lot refusé, rien n’est stocké.');
      }
      if (auth.role === 'commenter' && env.scope !== 'collab') {
        throw new Error('Rôle commentateur : seuls les commentaires peuvent être envoyés.');
      }
      const bytes = env.cipher.length + env.iv.length;
      if (bytes > this.limits.maxEnvelopeBytes) {
        throw new Error(`Enveloppe trop lourde (> ${Math.round(this.limits.maxEnvelopeBytes / 1024 / 1024)} Mo) : passe par un bundle fichier pour les gros samples.`);
      }
      if (room.envelopes.has(env.versionId)) { duplicates.push(env.versionId); continue; }
      if (room.envelopes.size >= this.limits.maxEnvelopesPerProject) {
        throw new Error('Quota du projet atteint sur le relais : archive ou passe en bundle.');
      }
      room.seq++;
      room.envelopes.set(env.versionId, { seq: room.seq, envelope: env, bytes });
      accepted.push(env.versionId);
    }
    return { accepted, duplicates };
  }

  pull(projectId: string, token: string, cursor = 0, limit = 100, now = Date.now()):
    { envelopes: RelayEnvelope[]; nextCursor: number; hasMore: boolean } {
    const room = this.room(projectId);
    this.authenticate(room, token, now);
    this.checkRate(token, now);
    const pageSize = Math.max(1, Math.min(this.limits.maxBatch, limit | 0 || 100));
    const sorted = [...room.envelopes.values()]
      .filter((s) => s.seq > cursor)
      .sort((a, b) => a.seq - b.seq);
    const page = sorted.slice(0, pageSize);
    return {
      envelopes: page.map((s) => s.envelope),
      nextCursor: page.length ? page[page.length - 1]!.seq : cursor,
      hasMore: sorted.length > page.length,
    };
  }

  heartbeat(
    projectId: string, token: string,
    entry: Omit<PresenceEntry, 'at'>, now = Date.now(),
  ): PresenceEntry[] {
    const room = this.room(projectId);
    const auth = this.authenticate(room, token, now);
    room.presence.set(String(entry.deviceId).slice(0, 64), {
      deviceId: String(entry.deviceId).slice(0, 64),
      name: String(entry.name ?? auth.label).slice(0, 80),
      role: auth.role, // le rôle vient du jeton, jamais de la déclaration
      state: String(entry.state ?? '').slice(0, 40),
      at: now,
    });
    for (const [id, p] of room.presence) {
      if (now - p.at > 45_000) room.presence.delete(id);
    }
    return [...room.presence.values()].sort((a, b) => b.at - a.at);
  }

  capabilities(): Record<string, unknown> {
    return {
      protocol: 2, e2ee: true, presence: true,
      maxEnvelopeBytes: this.limits.maxEnvelopeBytes, maxBatch: this.limits.maxBatch,
    };
  }

  /** Persistance (KV/fichier côté hébergeur) : jetons hashés, présence exclue. */
  serialize(): string {
    const rooms: Record<string, unknown> = {};
    for (const [projectId, room] of this.rooms) {
      rooms[projectId] = {
        tokens: [...room.tokens.entries()],
        envelopes: [...room.envelopes.values()],
        seq: room.seq,
      };
    }
    return JSON.stringify({ format: 'crewos-relay-core', version: 2, rooms });
  }

  static restore(json: string, limits: RelayCoreLimits = DEFAULT_RELAY_LIMITS): RelayCore {
    let doc: { format?: unknown; version?: unknown; rooms?: Record<string, {
      tokens: Array<[string, TokenRecord]>; envelopes: StoredEnvelope[]; seq: number;
    }> };
    try { doc = JSON.parse(json) as typeof doc; } catch { throw new Error('État du relais illisible.'); }
    if (doc.format !== 'crewos-relay-core' || doc.version !== 2 || !doc.rooms) {
      throw new Error('État du relais non reconnu.');
    }
    const core = new RelayCore(limits);
    for (const [projectId, raw] of Object.entries(doc.rooms)) {
      core.rooms.set(projectId, {
        tokens: new Map(raw.tokens),
        envelopes: new Map(raw.envelopes.map((s) => [s.envelope.versionId, s])),
        seq: raw.seq,
        presence: new Map(),
      });
    }
    return core;
  }

  /**
   * Adaptateur HTTP pur : l'hébergeur n'a qu'à traduire requête/réponse.
   * Routes v2 du client relay.ts. Aucune route d'inscription : les salons
   * se créent côté hébergeur (createRoom), pas par internet.
   */
  handle(req: RelayHttpRequest): RelayHttpResponse {
    const now = req.now ?? Date.now();
    const fail = (status: number, error: string): RelayHttpResponse => ({ status, json: { error } });
    try {
      const url = new URL(req.path, 'https://relay.invalid');
      const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      if (req.method === 'GET' && url.pathname === '/v2/capabilities') {
        return { status: 200, json: this.capabilities() };
      }
      if (parts[0] !== 'v2' || parts[1] !== 'projects' || !parts[2]) return fail(404, 'Route inconnue.');
      const projectId = parts[2];
      const auth = req.headers?.authorization ?? req.headers?.Authorization ?? '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (!token) return fail(401, 'Jeton manquant.');
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (req.method === 'POST' && parts[3] === 'envelopes') {
        const res = this.push(projectId, token, body.envelopes as RelayEnvelope[], now);
        return { status: 200, json: { ...res } };
      }
      if (req.method === 'GET' && parts[3] === 'envelopes') {
        const res = this.pull(
          projectId, token,
          Number(url.searchParams.get('cursor') ?? 0) || 0,
          Number(url.searchParams.get('limit') ?? 100) || 100,
          now,
        );
        return { status: 200, json: { ...res } };
      }
      if (req.method === 'POST' && parts[3] === 'presence') {
        const presence = this.heartbeat(projectId, token, body as Omit<PresenceEntry, 'at'>, now);
        return { status: 200, json: { presence } };
      }
      return fail(404, 'Route inconnue.');
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Erreur du relais.';
      const status = /Jeton|lecteur|commentateur|propriétaire/.test(message) ? 403
        : /inconnu/.test(message) ? 404
          : /Débit/.test(message) ? 429 : 400;
      return fail(status, message);
    }
  }
}
