// Lot B relais UI + extensions modules (vague infinité) : états honnêtes,
// appairage, file, erreurs FR, auto-sync, album/A-B/scellé/sortie pro.
import { describe, expect, it } from 'vitest';
import { planAlbum } from '../src/agents/album';
import {
  critiqueAlbum, deluxeExtension, factsFromPlan, repriseBrief, transitionPlan,
} from '../src/agents/album-extensions';
import {
  adaptiveExtension, axisLearning, extendSeries, extensionLines,
  fatigueVerdict, nextChallengerAxis,
} from '../src/agents/blind-ab-extensions';
import { createSeries, recordRound } from '../src/agents/blind-ab-series';
import {
  RelayOutbox, generateProjectKey, projectKeyFingerprint,
  unwrapProjectKeyFromInvite, wrapProjectKeyForInvite,
} from '../src/collab/relay';
import {
  PAIRING_TTL_MS, encodePairingInvite, fingerprintMatches, outboxView,
  pairingInviteSummary, parsePairingInvite, presenceView, relayErrorFr,
  relayStatus, shouldAutoSync, validateRelayUrl,
} from '../src/collab/relay-ui';
import {
  albumMetadataPack, albumPreflight, pitchSheet, releaseDateAdvice,
} from '../src/release/pro-extensions';
import { sealText } from '../src/sync/sealed-backup';
import {
  copiesVerdict, restoreDrillDue, rotationPlan, sealedInventory,
} from '../src/sync/sealed-extensions';

describe('relais UI — URL et états honnêtes', () => {
  it('sans URL : aucun serveur déployé, dit franchement', () => {
    const s = relayStatus({
      config: { url: '', autoSync: true }, capabilities: null,
      lastError: null, lastSyncAt: null, pending: 0, dead: 0, online: true,
    });
    expect(s.kind).toBe('non-configure');
    expect(s.titre).toContain('aucun serveur déployé');
    expect(validateRelayUrl('').ok).toBe(false);
  });

  it('http hors localhost refusé, https et localhost acceptés', () => {
    expect(validateRelayUrl('http://relais.example.fr').ok).toBe(false);
    expect(validateRelayUrl('https://relais.example.fr/')).toEqual(
      { ok: true, normalized: 'https://relais.example.fr', local: false });
    expect(validateRelayUrl('http://localhost:8787').ok).toBe(true);
    expect(validateRelayUrl('pas une url').ok).toBe(false);
    expect(validateRelayUrl('https://user:pass@relais.example.fr').ok).toBe(false);
  });

  it('URL renseignée sans test ≠ en ligne', () => {
    const s = relayStatus({
      config: { url: 'https://relais.example.fr', autoSync: true },
      capabilities: null, lastError: null, lastSyncAt: null,
      pending: 0, dead: 0, online: true,
    });
    expect(s.kind).toBe('a-tester');
  });

  it('lettres mortes et injoignable priment, file dite', () => {
    const caps = { protocol: 2, e2ee: true, presence: true, maxEnvelopeBytes: 16 * 1024 * 1024, maxBatch: 100 };
    expect(relayStatus({
      config: { url: 'https://r.fr', autoSync: true }, capabilities: caps,
      lastError: null, lastSyncAt: 1, pending: 2, dead: 1, online: true,
    }).kind).toBe('lettres-mortes');
    expect(relayStatus({
      config: { url: 'https://r.fr', autoSync: true }, capabilities: caps,
      lastError: 'injoignable', lastSyncAt: null, pending: 3, dead: 0, online: false,
    }).titre).toContain('Hors ligne');
    expect(relayStatus({
      config: { url: 'https://r.fr', autoSync: true }, capabilities: caps,
      lastError: null, lastSyncAt: Date.now(), pending: 0, dead: 0, online: true,
    }).kind).toBe('en-ligne');
  });
});

describe('relais UI — appairage/invitation', () => {
  it('aller-retour complet : code, déballage, empreinte', async () => {
    const key = generateProjectKey();
    const wrappedKey = await wrapProjectKeyForInvite(key, 'jeton-invite', 'proj-1');
    const code = encodePairingInvite({
      version: 2, url: 'https://relais.example.fr', projectId: 'proj-1',
      projectName: 'Album sombre', role: 'editor', token: 'jeton-invite',
      wrappedKey, fingerprint: projectKeyFingerprint(key),
      inviterName: 'Lorenzo', expiresAt: Date.now() + PAIRING_TTL_MS,
    });
    const parsed = parsePairingInvite(code);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(pairingInviteSummary(parsed.invite)).toContain('chiffré de bout en bout');
    const unwrapped = await unwrapProjectKeyFromInvite(
      parsed.invite.wrappedKey, parsed.invite.token, parsed.invite.projectId);
    expect(unwrapped).toBe(key);
    expect(fingerprintMatches(unwrapped, parsed.invite.fingerprint)).toBe(true);
    expect(fingerprintMatches(generateProjectKey(), parsed.invite.fingerprint)).toBe(false);
  });

  it('code expiré, corrompu ou étranger refusé en français', () => {
    const expired = encodePairingInvite({
      version: 2, url: 'https://r.fr', projectId: 'p', projectName: 'X',
      role: 'viewer', token: 't', wrappedKey: '{}', fingerprint: 'AAAA',
      inviterName: 'L', expiresAt: Date.now() - 1000,
    });
    const r = parsePairingInvite(expired);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('expirée');
    expect(parsePairingInvite('beatcrew://invite/xyz').ok).toBe(false);
    expect(parsePairingInvite('crewos-relais-%%%').ok).toBe(false);
  });
});

describe('relais UI — erreurs FR, file, auto-sync, présence', () => {
  it('traduit HTTP et réseau en actions, rien parti', () => {
    expect(relayErrorFr(new Error('Relais : HTTP 401 sur /v2/x'))).toContain('jeton refusé');
    expect(relayErrorFr(new Error('Relais : HTTP 429 sur /v2/x'))).toContain('débit limité');
    expect(relayErrorFr(new Error('Relais : HTTP 503 sur /v2/x'))).toContain('erreur serveur');
    expect(relayErrorFr(new TypeError('Failed to fetch'))).toContain('injoignable');
    expect(relayErrorFr(new Error('Relais incompatible : protocole v2'))).toContain('refusé par sécurité');
  });

  it('vue de file : en attente, réessai, lettre morte', () => {
    const box = new RelayOutbox();
    const env = {
      format: 'crewos-relay-envelope' as const, version: 2 as const,
      projectId: 'p', versionId: 'v1', scope: 'project' as const, iv: 'a', cipher: 'b',
    };
    box.enqueue(env, 1000);
    box.fail(['v1'], 'Relais : HTTP 503', 1000);
    const view = outboxView(box.list(), 1000);
    expect(view.pending).toBe(1);
    expect(view.nextRetryAt).toBeGreaterThan(1000);
    expect(view.lines.join(' ')).toContain('prochain réessai');
    expect(outboxView([], 0).lines[0]).toContain('vide');
  });

  it('auto-sync : aucun appel sans serveur, tour dû quand tout est prêt', () => {
    const base = {
      hasTokenAndKey: true, online: true, visible: true, syncing: false,
      lastAttemptAt: null, nextRetryAt: null, now: 1_000_000,
    };
    expect(shouldAutoSync({ ...base, config: { url: '', autoSync: true } }).run).toBe(false);
    expect(shouldAutoSync({ ...base, config: { url: 'https://r.fr', autoSync: false } }).run).toBe(false);
    expect(shouldAutoSync({ ...base, config: { url: 'https://r.fr', autoSync: true }, online: false }).run).toBe(false);
    expect(shouldAutoSync({ ...base, config: { url: 'https://r.fr', autoSync: true } }).run).toBe(true);
    expect(shouldAutoSync({
      ...base, config: { url: 'https://r.fr', autoSync: true },
      lastAttemptAt: base.now - 1000,
    }).run).toBe(false);
  });

  it('présence éphémère filtrée par TTL, rôles en français', () => {
    const now = Date.now();
    const lines = presenceView([
      { deviceId: 'a', name: 'Lorenzo', role: 'owner', state: 'écoute', at: now },
      { deviceId: 'b', name: 'Vieux', role: 'viewer', state: '', at: now - 120_000 },
    ], now);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Propriétaire');
  });
});

describe('extensions album', () => {
  it('critique, transitions, reprise et édition prolongée depuis un plan réel', () => {
    const plan = planAlbum({ genre: 'rap', mood: 'sombre', seed: 42, trackCount: 10 });
    const facts = factsFromPlan(plan);
    const critique = critiqueAlbum(facts);
    expect(critique.fluidity).toBeGreaterThanOrEqual(0);
    expect(critique.transitions).toHaveLength(9);
    expect(transitionPlan(facts)).toHaveLength(9);
    const reprise = repriseBrief(plan);
    expect(reprise.title).toContain('reprise');
    expect(reprise.brief.key?.root).toBe(plan.tracks[0]!.brief.key?.root);
    const deluxe = deluxeExtension(plan);
    expect(deluxe).toHaveLength(2);
    expect(deluxe[0]!.index).toBe(11);
  });

  it('rupture détectée et échange conseillé hors ouverture/clôture', () => {
    const tracks = [
      { index: 1, title: 'Ouv', role: 'ouverture', bpm: 90, root: 0, energy: 0.4 },
      { index: 2, title: 'Lent', role: 'cœur', bpm: 70, root: 6, energy: 0.2 },
      { index: 3, title: 'Vite', role: 'cœur', bpm: 140, root: 0, energy: 0.95 },
      { index: 4, title: 'Moyen', role: 'cœur', bpm: 92, root: 0, energy: 0.5 },
      { index: 5, title: 'Fin', role: 'clôture', bpm: 88, root: 0, energy: 0.35 },
    ];
    const critique = critiqueAlbum(tracks);
    expect(critique.transitions.some((t) => t.cost >= 0.4)).toBe(true);
    if (critique.suggestedSwap) {
      expect([2, 3, 4]).toContain(critique.suggestedSwap.a);
      expect([2, 3, 4]).toContain(critique.suggestedSwap.b);
    }
  });
});

describe('extensions A/B multi-rounds', () => {
  const play = (wins: boolean[], total = 5) => {
    let s = createSeries(total);
    for (const w of wins) {
      if (s.finished) break;
      s = recordRound(s, { championWon: w, challengerReveal: 'C', championReveal: 'H' });
    }
    return s;
  };

  it('série serrée : prolongation proposée et bornée', () => {
    const close = play([true, false, true, false, true]);
    expect(close.finished).toBe(true);
    const decision = adaptiveExtension(close);
    expect(decision.addRounds).toBe(2);
    const extended = extendSeries(close, decision.addRounds);
    expect(extended.totalRounds).toBe(7);
    expect(extended.finished).toBe(false);
    expect(extendSeries(extended, 99).totalRounds).toBe(9);
  });

  it('série nette : pas de rounds imposés', () => {
    const clear = play([true, true, true, true, true]);
    expect(adaptiveExtension(clear).addRounds).toBe(0);
    expect(extensionLines(clear).join(' ')).toContain('Confiance');
  });

  it('apprentissage par axe et prochain axe jamais répété', () => {
    const s = play([false, true, false, true, false]);
    const learning = axisLearning([s]);
    expect(learning.reduce((n, l) => n + l.rounds, 0)).toBe(s.played);
    const next = nextChallengerAxis([s], 'batterie');
    expect(next.axis).not.toBe('batterie');
    expect(fatigueVerdict(12).ok).toBe(false);
    expect(fatigueVerdict(3).ok).toBe(true);
  });
});

describe('extensions sauvegarde scellée', () => {
  it('inventaire sans secret, rotation, copies 3-2-1, exercice', async () => {
    const { sealed } = await sealText('contenu', 'phrase de passe longue', { iterations: 100_000 });
    const inv = sealedInventory(sealed);
    expect(inv.ok).toBe(true);
    expect(inv.hasPassphrase).toBe(true);
    expect(inv.hasRecoveryCode).toBe(true);
    expect(inv.lines.join(' ')).toContain('Double ouverture');
    expect(sealedInventory('{"format":"autre"}').ok).toBe(false);
    expect(rotationPlan({
      inventory: inv, passphraseChangedSince: true,
      recoveryCodeKept: false, lastVerifiedAt: null,
    }).due).toBe(true);
    expect(copiesVerdict([]).level).toBe('critique');
    expect(copiesVerdict([
      { where: 'Xiaomi', medium: 'xiaomi', offsite: false },
      { where: 'PC', medium: 'pc', offsite: false },
      { where: 'cloud chiffré', medium: 'cloud', offsite: true },
    ]).level).toBe('ok');
    expect(restoreDrillDue([]).due).toBe(true);
  });
});

describe('extensions sortie pro', () => {
  const tracks = [
    { index: 1, title: 'Un', durationSec: 180, isrc: 'FR-XXX-26-00001', measuredLufs: -14, truePeakDb: -1.2 },
    { index: 2, title: 'Deux', durationSec: 200, isrc: 'FR-XXX-26-00002', measuredLufs: -13.5, truePeakDb: -1.1 },
    { index: 3, title: 'Interlude', durationSec: 40, interlude: true },
  ];

  it('préflight album : prêt, écart loudness, doublon ISRC bloquant', () => {
    const ok = albumPreflight(tracks);
    expect(ok.loudnessSpreadDb).toBe(0.5);
    const dup = albumPreflight(tracks.map((t) => ({ ...t, isrc: 'FR-XXX-26-00001' })));
    expect(dup.ready).toBe(false);
    expect(dup.lines.join(' ')).toContain('ISRC');
    const pack = albumMetadataPack({ title: 'Album', artist: 'Lorenzo' }, tracks) as {
      tracks: Array<{ language: string; lyrics: unknown }>;
    };
    expect(pack.tracks.every((t) => t.language === 'zxx' && t.lyrics === null)).toBe(true);
  });

  it('pitch sans paroles et date de sortie raisonnée', () => {
    const pitch = pitchSheet({ title: 'Nuit', artist: 'Lorenzo', genre: 'rap', bpm: 92 });
    expect(pitch.text).toContain('zxx');
    expect(pitch.text).not.toMatch(/paroles\s*:/i);
    // 2027-01-01 est un vendredi ; délai standard 28 jours, tenable fin 2026.
    const advice = releaseDateAdvice('2027-01-01', 'streaming-standard', Date.parse('2026-12-17T12:00:00Z'));
    expect(advice.weekdayFr).toBe('vendredi');
    const tooSoon = releaseDateAdvice('2026-12-20', 'streaming-standard', Date.parse('2026-12-17T12:00:00Z'));
    expect(tooSoon.date > '2026-12-20').toBe(true);
    expect(tooSoon.verdict).toContain('trop juste');
  });
});
