import { describe, expect, it } from 'vitest';
import { appendLocal, MemoryVersionStore } from '../sync/engine';
import {
  addComment, appendCollabDoc, collabDocFromStore, createInvite, emptyCollabDoc,
  exportCollabBundle, HttpRelayTransport, importCollabBundle, joinDoc, mergeCollabDocs,
  parseInvite, relaySyncRound, replyToComment, resolveComment,
} from './collab';

const NOW = 1_800_000_000_000;

describe('collaboration : invitations', () => {
  it('lien créé par le propriétaire, accepté, rôle et expiration vérifiés', () => {
    const { link, invite } = createInvite({
      projectId: 'p1', projectName: 'Nuit', role: 'commenter',
      inviterName: 'Lorenzo', inviterRole: 'owner', now: NOW,
    });
    const parsed = parseInvite(link, NOW + 1000);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.invite.role).toBe('commenter');
      expect(parsed.invite.token).toBe(invite.token);
    }
    expect(parseInvite(link, NOW + 15 * 24 * 3600 * 1000).ok).toBe(false); // expirée
  });

  it('invitation altérée rejetée, non-propriétaire ne peut pas inviter', () => {
    const { code } = createInvite({
      projectId: 'p1', projectName: 'Nuit', role: 'editor',
      inviterName: 'Lorenzo', inviterRole: 'owner', now: NOW,
    });
    const tampered = `${code.slice(0, -2)}xx`;
    expect(parseInvite(tampered, NOW).ok).toBe(false);
    expect(() => createInvite({
      projectId: 'p1', projectName: 'Nuit', role: 'viewer',
      inviterName: 'Invité', inviterRole: 'editor', now: NOW,
    })).toThrow(/propriétaire/);
  });
});

describe('collaboration : commentaires timeline', () => {
  it('ancrage pas, réponses, résolution, rôles appliqués', () => {
    let doc = emptyCollabDoc('p1', 'Nuit', 'Lorenzo', NOW);
    doc = joinDoc(doc, 'Amina', 'commenter', NOW);
    doc = addComment(doc, { author: 'Amina', role: 'commenter', text: 'La basse écrase le kick', atStep: 64, now: NOW + 1 });
    expect(doc.comments[0]?.atStep).toBe(64);
    doc = replyToComment(doc, doc.comments[0]!.id, { author: 'Lorenzo', role: 'owner', text: 'Corrigé', now: NOW + 2 });
    doc = resolveComment(doc, doc.comments[0]!.id, 'Lorenzo', true, NOW + 3);
    expect(doc.comments[0]?.resolved).toBe(true);
    expect(doc.comments[0]?.replies).toHaveLength(1);
    expect(() => addComment(doc, { author: 'X', role: 'viewer', text: 'salut' })).toThrow(/lecture seule/);
    expect(() => addComment(doc, { author: 'X', role: 'editor', text: '   ' })).toThrow(/vide/);
  });

  it('fusion concurrente : aucun commentaire perdu, déterministe', () => {
    const base = emptyCollabDoc('p1', 'Nuit', 'Lorenzo', NOW);
    const a = addComment(base, { author: 'A', role: 'editor', text: 'depuis PC', atStep: 16, now: NOW + 1 });
    const b = addComment(base, { author: 'B', role: 'commenter', text: 'depuis Xiaomi', atStep: 32, now: NOW + 2 });
    const merged = mergeCollabDocs(a, b);
    expect(merged.comments.map((c) => c.text)).toEqual(['depuis PC', 'depuis Xiaomi']);
    expect(mergeCollabDocs(b, a).comments.map((c) => c.id)).toEqual(merged.comments.map((c) => c.id));
  });
});

describe('collaboration : bundle ciblé sur le DAG vague 2', () => {
  it('partage un seul projet + commentaires, import fusionne sans écraser', () => {
    const owner = new MemoryVersionStore();
    appendLocal(owner, { entityId: 'p1', kind: 'project', deviceId: 'pc', payload: JSON.stringify({ id: 'p1', name: 'Nuit' }), createdAt: NOW });
    appendLocal(owner, { entityId: 'p2', kind: 'project', deviceId: 'pc', payload: JSON.stringify({ id: 'p2', name: 'Autre' }), createdAt: NOW });
    let doc = emptyCollabDoc('p1', 'Nuit', 'Lorenzo', NOW);
    doc = addComment(doc, { author: 'Lorenzo', role: 'owner', text: 'À écouter', atStep: 0, now: NOW + 1 });
    appendCollabDoc(owner, doc, 'pc', NOW + 1);

    const bundle = exportCollabBundle(owner, 'p1', 'pc', [], NOW + 2);
    const guest = new MemoryVersionStore();
    const result = importCollabBundle(guest, bundle);
    expect(result.projectIds).toEqual(['p1']);
    expect(guest.byEntity('p2')).toHaveLength(0); // l'autre projet ne fuit pas
    expect(collabDocFromStore(guest, 'p1')?.comments).toHaveLength(1);

    // L'invité commente, renvoie : fusion chez le propriétaire, rien perdu.
    const guestDoc = addComment(collabDocFromStore(guest, 'p1')!, {
      author: 'Amina', role: 'commenter', text: 'Super le drop', atStep: 128, now: NOW + 3,
    });
    appendCollabDoc(guest, guestDoc, 'xiaomi', NOW + 3);
    importCollabBundle(owner, exportCollabBundle(guest, 'p1', 'xiaomi', [], NOW + 4));
    const merged = collabDocFromStore(owner, 'p1');
    expect(merged?.comments.map((c) => c.text)).toEqual(['À écouter', 'Super le drop']);
  });
});

describe('collaboration : relais HTTP préparé (aucun serveur déployé)', () => {
  it('round pull/push contre un faux relais, versions vérifiées par le DAG', async () => {
    const server = new MemoryVersionStore();
    const seed = emptyCollabDoc('p1', 'Nuit', 'Lorenzo', NOW);
    appendCollabDoc(server, addComment(seed, { author: 'A', role: 'editor', text: 'distant', now: NOW + 1 }), 'srv', NOW + 1);

    const fakeFetch = (async (url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { knownIds?: string[]; versions?: never[] };
      if (String(url).endsWith('/versions/pull')) {
        const known = new Set(body.knownIds ?? []);
        return { ok: true, status: 200, json: async () => ({ versions: server.all().filter((v) => !known.has(v.id)) }) };
      }
      const versions = (body.versions ?? []) as Parameters<typeof server.put>[0][];
      for (const v of versions) server.put(v);
      return { ok: true, status: 200, json: async () => ({ accepted: versions.length }) };
    }) as unknown as typeof fetch;

    const local = new MemoryVersionStore();
    appendCollabDoc(local, addComment(seed, { author: 'Lorenzo', role: 'owner', text: 'local', now: NOW + 2 }), 'pc', NOW + 2);
    const transport = new HttpRelayTransport('https://relais.example.fr', fakeFetch);
    const round = await relaySyncRound(local, transport, 'p1', 'jeton-invite');
    expect(round.pulled.added).toBe(1);
    expect(round.pushed).toBeGreaterThan(0);
    expect(collabDocFromStore(local, 'p1')?.comments.map((c) => c.text).sort()).toEqual(['distant', 'local']);
  });

  it('refuse un relais http non-localhost', () => {
    expect(() => new HttpRelayTransport('http://relais.example.fr')).toThrow(/https/);
  });
});
