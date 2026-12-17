import { describe, expect, it } from 'vitest';
import { appendLocal, MemoryVersionStore } from '../src/sync/engine';
import {
  addComment, appendCollabDoc, collabDocFromStore, emptyCollabDoc,
} from '../src/collab/collab';
import {
  generateProjectKey, openEnvelope, outboxRetryDelayMs, projectKeyFingerprint,
  RelayClientV2, RelayOutbox, relaySyncE2EE, sealVersion,
  unwrapProjectKeyFromInvite, wrapProjectKeyForInvite,
} from '../src/collab/relay';
import { RelayCore } from '../src/collab/relay-core';
import {
  appendSnapshot, backupHealth, generateRecoveryCode, looksLikeRecoveryCode,
  normalizeRecoveryCode, passphraseStrength, resealWithNewPassphrase,
  restoreDryRun, retentionPlan, sealText, unsealText, verifySnapshotChain,
} from '../src/sync/sealed-backup';
import {
  deliveryCheck, deliveryProfile, metadataPack, platformVerdicts,
  releaseTimeline, validateEan13, validateUpc,
} from '../src/release/distributor';
import {
  blendSignatures, lessonMastery, radioEnergyArc, radioSessionStats,
  SIGNATURE_PRESETS, signatureDistance, signatureDrift,
} from '../src/integration/session-data';

const NOW = 1_800_000_000_000;
const OWNER = 'jeton-proprietaire-tres-long-0123456789';
const EDITOR = 'jeton-editeur-tres-long-0123456789abcd';
const VIEWER = 'jeton-lecteur-tres-long-0123456789abcd';
const COMMENTER = 'jeton-commentateur-long-0123456789abcd';

/** Faux fetch branché sur le vrai noyau serveur : client et serveur se parlent. */
function fetchToCore(core: RelayCore): typeof fetch {
  return (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const res = core.handle({
      method: init.method ?? 'GET',
      path: `${u.pathname}${u.search}`,
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      now: NOW,
    });
    return {
      ok: res.status < 300, status: res.status,
      json: async () => res.json,
    } as Response;
  }) as typeof fetch;
}

function seededStore(deviceId: string): MemoryVersionStore {
  const store = new MemoryVersionStore();
  appendLocal(store, {
    entityId: 'p1', kind: 'project', deviceId,
    payload: JSON.stringify({ name: 'Nuit', secret: 'notes du projet' }), createdAt: NOW,
  });
  const doc = addComment(emptyCollabDoc('p1', 'Nuit', 'Lorenzo', NOW), {
    author: 'Lorenzo', role: 'owner', text: 'La basse écrase le kick', atStep: 64, now: NOW + 1,
  });
  appendCollabDoc(store, doc, deviceId, NOW + 2);
  return store;
}

describe('relais v2 : chiffrement de bout en bout', () => {
  it('enveloppe illisible sans la clé, contenu et scope vérifiés à l’ouverture', async () => {
    const store = seededStore('pc');
    const key = generateProjectKey();
    const version = store.byEntity('p1')[0]!;
    const env = await sealVersion(version, key, 'p1');
    expect(env.cipher).not.toContain('notes');
    expect(JSON.stringify(env)).not.toContain('Nuit');
    const opened = await openEnvelope(env, key, 'p1');
    expect(opened.id).toBe(version.id);
    await expect(openEnvelope(env, generateProjectKey(), 'p1')).rejects.toThrow(/mauvaise clé/);
    await expect(openEnvelope(env, key, 'autre-projet')).rejects.toThrow(/autre projet/);
    const tampered = { ...env, scope: 'collab' as const };
    await expect(openEnvelope(tampered, key, 'p1')).rejects.toThrow(/illisible|incohérente/);
  });

  it('clé emballée sous le jeton d’invitation, empreinte stable', async () => {
    const key = generateProjectKey();
    const wrapped = await wrapProjectKeyForInvite(key, EDITOR, 'p1');
    expect(await unwrapProjectKeyFromInvite(wrapped, EDITOR, 'p1')).toBe(key);
    await expect(unwrapProjectKeyFromInvite(wrapped, VIEWER, 'p1')).rejects.toThrow(/déballer/);
    expect(projectKeyFingerprint(key)).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
    expect(projectKeyFingerprint(key)).toBe(projectKeyFingerprint(key));
  });
});

describe('relais v2 : file offline', () => {
  it('déduplication, backoff, lettre morte, reprise après sérialisation', async () => {
    const store = seededStore('pc');
    const key = generateProjectKey();
    const env = await sealVersion(store.byEntity('p1')[0]!, key, 'p1');
    const box = new RelayOutbox();
    expect(box.enqueue(env, NOW)).toBe('queued');
    expect(box.enqueue(env, NOW)).toBe('duplicate');
    expect(box.due(NOW)).toHaveLength(1);
    const failed = box.fail([env.versionId], 'réseau coupé', NOW);
    expect(failed.retried).toBe(1);
    expect(box.due(NOW)).toHaveLength(0); // backoff : pas encore dû
    expect(outboxRetryDelayMs(3, env.versionId)).toBeGreaterThan(outboxRetryDelayMs(1, env.versionId));
    const restored = RelayOutbox.restore(box.serialize());
    expect(restored.pendingCount).toBe(1);
    expect(restored.ack([env.versionId])).toBe(1);
    expect(restored.enqueue(env, NOW)).toBe('already-acked');
    expect(restored.summary(NOW)).toMatch(/vide/);
  });
});

describe('relais v2 : client ↔ noyau serveur, rôles et conflits', () => {
  it('synchro complète chiffrée entre deux appareils, curseur reprenable', async () => {
    const core = new RelayCore();
    core.createRoom('p1', OWNER, 'Lorenzo', 365, NOW);
    core.addToken('p1', OWNER, { token: EDITOR, role: 'editor', label: 'Amina', now: NOW });
    const key = generateProjectKey();

    const pc = seededStore('pc');
    const pcBox = new RelayOutbox();
    const pcClient = new RelayClientV2('https://relais.example.fr', OWNER, fetchToCore(core));
    const r1 = await relaySyncE2EE({
      store: pc, client: pcClient, outbox: pcBox, projectId: 'p1',
      projectKey: key, deviceId: 'pc', now: NOW,
    });
    expect(r1.pushed).toBe(2);
    expect(r1.message).toMatch(/aveugle/);

    const phone = new MemoryVersionStore();
    const phoneBox = new RelayOutbox();
    const phoneClient = new RelayClientV2('https://relais.example.fr', EDITOR, fetchToCore(core));
    const r2 = await relaySyncE2EE({
      store: phone, client: phoneClient, outbox: phoneBox, projectId: 'p1',
      projectKey: key, deviceId: 'xiaomi', now: NOW + 1000,
    });
    expect(r2.pulled.added).toBe(2);
    expect(collabDocFromStore(phone, 'p1')?.comments[0]?.text).toMatch(/basse/);

    // Deuxième tour : curseur avancé, rien de nouveau, rien renvoyé.
    const r3 = await relaySyncE2EE({
      store: phone, client: phoneClient, outbox: phoneBox, projectId: 'p1',
      projectKey: key, deviceId: 'xiaomi', now: NOW + 2000,
    });
    expect(r3.pulled.added).toBe(0);
    expect(r3.pushed).toBe(0);

    // Le serveur ne voit aucun contenu en clair.
    expect(core.serialize()).not.toContain('basse');
    expect(core.serialize()).not.toContain(OWNER); // jetons hashés
    const restored = RelayCore.restore(core.serialize());
    expect(restored.pull('p1', OWNER, 0, 10, NOW).envelopes).toHaveLength(2);
  });

  it('rôles appliqués : lecteur muet, commentateur limité aux commentaires', async () => {
    const core = new RelayCore();
    core.createRoom('p1', OWNER, 'Lorenzo', 365, NOW);
    core.addToken('p1', OWNER, { token: VIEWER, role: 'viewer', label: 'V', now: NOW });
    core.addToken('p1', OWNER, { token: COMMENTER, role: 'commenter', label: 'C', now: NOW });
    const key = generateProjectKey();
    const store = seededStore('pc');
    const projectEnv = await sealVersion(store.byEntity('p1')[0]!, key, 'p1');
    const collabEnv = await sealVersion(store.byEntity('collab:p1')[0]!, key, 'p1');
    expect(() => core.push('p1', VIEWER, [collabEnv], NOW)).toThrow(/lecteur/);
    expect(() => core.push('p1', COMMENTER, [projectEnv], NOW)).toThrow(/commentateur/);
    expect(core.push('p1', COMMENTER, [collabEnv], NOW).accepted).toHaveLength(1);
    // Idempotent : rejouer = doublon accusé, pas d'erreur.
    expect(core.push('p1', COMMENTER, [collabEnv], NOW).duplicates).toHaveLength(1);
    expect(() => core.pull('p1', 'jeton-inconnu-mais-assez-long-000', 0, 10, NOW)).toThrow(/refusé/);
    // Présence : rôle pris du jeton, pas de la déclaration.
    const presence = core.heartbeat('p1', COMMENTER, {
      deviceId: 'tel', name: 'C', role: 'owner', state: 'commentaire',
    }, NOW);
    expect(presence[0]?.role).toBe('commenter');
  });

  it('conflit de commentaires fusionné automatiquement, conflit projet conservé et dit', async () => {
    const core = new RelayCore();
    core.createRoom('p1', OWNER, 'Lorenzo', 365, NOW);
    core.addToken('p1', OWNER, { token: EDITOR, role: 'editor', label: 'Amina', now: NOW });
    const key = generateProjectKey();
    const pc = seededStore('pc');
    const pcBox = new RelayOutbox();
    const pcClient = new RelayClientV2('https://relais.example.fr', OWNER, fetchToCore(core));
    await relaySyncE2EE({
      store: pc, client: pcClient, outbox: pcBox, projectId: 'p1',
      projectKey: key, deviceId: 'pc', now: NOW,
    });
    const phone = new MemoryVersionStore();
    const phoneBox = new RelayOutbox();
    const phoneClient = new RelayClientV2('https://relais.example.fr', EDITOR, fetchToCore(core));
    await relaySyncE2EE({
      store: phone, client: phoneClient, outbox: phoneBox, projectId: 'p1',
      projectKey: key, deviceId: 'xiaomi', now: NOW + 1,
    });
    // Éditions concurrentes des deux côtés (projet + commentaire).
    appendLocal(pc, {
      entityId: 'p1', kind: 'project', deviceId: 'pc',
      payload: JSON.stringify({ name: 'Nuit v2 pc' }), createdAt: NOW + 10,
    });
    appendLocal(phone, {
      entityId: 'p1', kind: 'project', deviceId: 'xiaomi',
      payload: JSON.stringify({ name: 'Nuit v2 tel' }), createdAt: NOW + 11,
    });
    const docPhone = addComment(collabDocFromStore(phone, 'p1')!, {
      author: 'Amina', role: 'editor', text: 'depuis le tel', now: NOW + 12,
    });
    appendCollabDoc(phone, docPhone, 'xiaomi', NOW + 12);
    const docPc = addComment(collabDocFromStore(pc, 'p1')!, {
      author: 'Lorenzo', role: 'owner', text: 'depuis le pc', now: NOW + 13,
    });
    appendCollabDoc(pc, docPc, 'pc', NOW + 13);

    await relaySyncE2EE({
      store: phone, client: phoneClient, outbox: phoneBox, projectId: 'p1',
      projectKey: key, deviceId: 'xiaomi', now: NOW + 20,
    });
    const report = await relaySyncE2EE({
      store: pc, client: pcClient, outbox: pcBox, projectId: 'p1',
      projectKey: key, deviceId: 'pc', now: NOW + 21,
    });
    expect(report.collabAutoMerged).toBe(true);
    const texts = collabDocFromStore(pc, 'p1')!.comments.map((c) => c.text);
    expect(texts).toContain('depuis le tel');
    expect(texts).toContain('depuis le pc');
    expect(report.conflicts).toHaveLength(1);
    expect(report.message).toMatch(/Conflit de projet conservé/);
  });
});

describe('sauvegarde scellée double ouverture', () => {
  it('passphrase OU code de secours ouvrent, mauvais secret refusé', async () => {
    const { sealed, recoveryCode } = await sealText('contenu secret', 'phrase de passe longue', {
      iterations: 100_000, now: NOW,
    });
    expect(recoveryCode).toMatch(/^CREW-/);
    expect(looksLikeRecoveryCode(recoveryCode!)).toBe(true);
    expect(await unsealText(sealed, 'phrase de passe longue')).toBe('contenu secret');
    expect(await unsealText(sealed, recoveryCode!)).toBe('contenu secret');
    await expect(unsealText(sealed, 'mauvaise phrase longue')).rejects.toThrow(/incorrecte/);
    const other = generateRecoveryCode();
    expect(normalizeRecoveryCode(other)).not.toBeNull();
    await expect(unsealText(sealed, other)).rejects.toThrow(/secours incorrect/);
    // Code altéré : checksum rejeté avant même le déchiffrement.
    const broken = `${recoveryCode!.slice(0, -1)}${recoveryCode!.endsWith('2') ? '3' : '2'}`;
    expect(normalizeRecoveryCode(broken)).toBeNull();
  });

  it('changement de passphrase, force estimée', async () => {
    const { sealed } = await sealText('x', 'ancienne phrase longue', { iterations: 100_000, now: NOW });
    const resealed = await resealWithNewPassphrase(sealed, 'ancienne phrase longue', 'nouvelle phrase longue', 100_000);
    expect(await unsealText(resealed, 'nouvelle phrase longue')).toBe('x');
    await expect(unsealText(resealed, 'ancienne phrase longue')).rejects.toThrow(/incorrecte/);
    expect(passphraseStrength('beatcrew2026').verdict).toBe('faible');
    expect(passphraseStrength('quatre mots au hasard dans la nuit').bits)
      .toBeGreaterThan(passphraseStrength('beatcrew2026').bits);
  });
});

describe('chaîne de snapshots, rétention, dry-run, santé', () => {
  it('chaîne vérifiée, trou détecté, rétention protège récente et vérifiée', () => {
    let chain: ReturnType<typeof appendSnapshot>[] = [];
    for (let i = 0; i < 40; i++) {
      const rec = appendSnapshot(chain, {
        createdAt: NOW - (39 - i) * 86_400_000, deviceId: 'pc',
        fileHash: `hash${i}`.padEnd(64, '0'), bytes: 1000 + i, verified: i === 38,
      });
      chain = [...chain, rec];
    }
    expect(verifySnapshotChain(chain).ok).toBe(true);
    const holed = chain.filter((_, i) => i !== 10);
    expect(verifySnapshotChain(holed).ok).toBe(false);
    const plan = retentionPlan(chain, NOW);
    const kept = plan.filter((p) => p.keep);
    expect(kept.length).toBeLessThan(chain.length);
    expect(plan.find((p) => p.record === chain[chain.length - 1])?.keep).toBe(true);
    expect(plan.find((p) => p.record.verified)?.keep).toBe(true);
    expect(backupHealth(chain, NOW).level).toBe('ok');
    expect(backupHealth([], NOW).level).toBe('jamais');
    expect(backupHealth(chain, NOW + 30 * 86_400_000).autoDue).toBe(true);
  });

  it('dry-run sans écriture : nouveautés, doublons, conflits annoncés', () => {
    const local = seededStore('pc');
    const remote = seededStore('xiaomi');
    appendLocal(remote, {
      entityId: 'p2', kind: 'project', deviceId: 'xiaomi',
      payload: '{"name":"Autre"}', createdAt: NOW + 5,
    });
    const before = local.all().length;
    const dry = restoreDryRun(local, remote.all());
    expect(local.all()).toHaveLength(before);
    expect(dry.newVersions).toBeGreaterThan(0);
    expect(dry.message).toMatch(/Rien n’a encore été écrit/);
  });
});

describe('sortie pro : codes, plateformes, planning, livraison', () => {
  it('UPC/EAN validés par clé de contrôle', () => {
    expect(validateUpc('036000291452').ok).toBe(true);
    expect(validateUpc('036000291453').ok).toBe(false);
    expect(validateEan13('4006381333931').ok).toBe(true);
    expect(validateEan13('4006381333932').ok).toBe(false);
  });

  it('verdicts plateforme depuis la mesure', () => {
    const loud = platformVerdicts(-8, -0.3);
    expect(loud.find((v) => v.platformId === 'spotify')?.verdict).toBe('true-peak-risque');
    const quiet = platformVerdicts(-20, -6);
    expect(quiet.find((v) => v.platformId === 'spotify')?.verdict).toBe('hausse-plafonnee');
    const onTarget = platformVerdicts(-14, -1.5);
    expect(onTarget.find((v) => v.platformId === 'spotify')?.verdict).toBe('conforme');
  });

  it('rétroplanning faisable ou dit trop juste', () => {
    const profile = deliveryProfile('streaming-standard');
    const ok = releaseTimeline('2027-03-01', profile, NOW);
    expect(ok.feasible).toBe(true);
    expect(ok.milestones.some((m) => m.label.includes('Pitch'))).toBe(true);
    const late = releaseTimeline('2027-01-20', profile, NOW);
    expect(late.feasible).toBe(false);
    expect(late.message).toMatch(/Trop juste/);
  });

  it('contrôle de livraison et paquet métadonnées sans paroles', () => {
    const meta = {
      title: 'Nuit', artist: 'Lorenzo', upc: '036000291452',
      isrc: 'FR-XXX-26-00001', label: 'Crew', releaseDate: '2027-03-01',
    };
    const check = deliveryCheck(meta, {
      format: 'wav', sampleRate: 44100, bitDepth: 24, coverSize: 3000,
      durationSec: 180, measuredLufs: -14, truePeakDb: -1.5,
    }, deliveryProfile('streaming-standard'), NOW);
    expect(check.ready).toBe(true);
    const pack = metadataPack(meta) as { track: Record<string, unknown> };
    expect(pack.track.language).toBe('zxx');
    expect(pack.track.lyrics).toBeNull();
    expect(pack.track.aiGenerated).toBe(true);
  });
});

describe('radio / cours / signature : données', () => {
  it('bilan radio depuis l’historique réel, vide dit honnêtement', () => {
    expect(radioSessionStats([]).message).toMatch(/Aucune session/);
    const stats = radioSessionStats([
      { projectId: 'a', name: 'A', genre: 'rap', mood: 'sombre', at: 1, kept: true },
      { projectId: 'b', name: 'B', genre: 'jazz', mood: 'chill', at: 2, kept: true },
      { projectId: 'c', name: 'C', genre: 'rap', mood: 'sombre', at: 3 },
    ]);
    expect(stats.keepRate).toBe(0.67);
    expect(stats.bestKeepStreak).toBe(2);
    expect(stats.topGenres[0]?.genre).toBe('rap');
    const arc = radioEnergyArc('énergique', 8);
    expect(arc).toHaveLength(8);
    expect(arc[0]?.phase).toBe('ouverture');
    expect(Math.max(...arc.map((s) => s.energy))).toBeGreaterThan(arc[0]!.energy);
  });

  it('maîtrise des leçons et répétition espacée', () => {
    const agents = ['drums', 'bass', 'mix'];
    const empty = lessonMastery([], agents, NOW);
    expect(empty.nextFocus).toBe('drums');
    const mastery = lessonMastery([
      { lessonId: 'l1', agent: 'drums', kind: 'vue', at: NOW - 10 * 86_400_000 },
      { lessonId: 'l1', agent: 'drums', kind: 'reussie', at: NOW - 9 * 86_400_000 },
      { lessonId: 'l1', agent: 'drums', kind: 'reussie', at: NOW - 8 * 86_400_000 },
    ], agents, NOW);
    expect(mastery.perAgent.find((a) => a.agent === 'drums')?.level).toBe(3);
    expect(mastery.nextFocus).toBe('bass');
  });

  it('presets signature, mélange, dérive', () => {
    expect(SIGNATURE_PRESETS.length).toBeGreaterThanOrEqual(6);
    const a = SIGNATURE_PRESETS[0]!.profile;
    const b = SIGNATURE_PRESETS[1]!.profile;
    expect(signatureDistance(a, a)).toBe(0);
    expect(signatureDistance(a, blendSignatures(a, b, 0.5)))
      .toBeLessThan(signatureDistance(a, b));
    expect(blendSignatures({ ...a, locked: true }, b, 0.5).locked).toBe(false);
    expect(signatureDrift(a, []).message).toMatch(/Pas encore/);
    expect(signatureDrift(a, [b, b, b]).drifting).toBe(true);
    expect(signatureDrift(a, [a, a]).drifting).toBe(false);
  });
});
