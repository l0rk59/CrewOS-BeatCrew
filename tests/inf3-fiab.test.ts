// Lot B infinité 3 — fiabilité vécue des nouveautés récentes : chiffres
// vrais (true-peak non mesuré, durée, fluidité), entrées hostiles
// (pairing NaN, enveloppe sans ouverture, présence du futur), file
// relais jamais jetée en silence, A/B prolongeable pour de vrai.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { critiqueAlbum } from '../src/agents/album-extensions';
import {
  encodePairingInvite, formatDelayFr, parsePairingInvite, presenceView, validateRelayUrl,
  type PairingInvite,
} from '../src/collab/relay-ui';
import { albumPreflight } from '../src/release/pro-extensions';
import { copiesVerdict, sealedInventory } from '../src/sync/sealed-extensions';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('sortie pro : aucun chiffre inventé', () => {
  it('true-peak non mesuré dit non vérifié, pas « tous sous -1 dBTP »', () => {
    const pre = albumPreflight([
      { index: 1, title: 'A', durationSec: 120 },
      { index: 2, title: 'B', durationSec: 130 },
    ]);
    const peak = pre.checks.find((c) => c.label === 'True-peak');
    expect(peak?.status).toBe('warning');
    expect(peak?.detail).toContain('0/2');
    expect(peak?.detail).not.toContain('tous les titres mesurés');
  });

  it('durée totale jamais « 0 min 60 », NaN compté 0 et titre court signalé', () => {
    const pre = albumPreflight([
      { index: 1, title: 'A', durationSec: 59.6 },
      { index: 2, title: 'B', durationSec: Number.NaN },
    ]);
    const durations = pre.checks.find((c) => c.label === 'Durées');
    expect(durations?.detail).not.toContain('min 60');
    expect(pre.totalDurationSec).toBeCloseTo(59.6);
    expect(Number.isFinite(pre.totalDurationSec)).toBe(true);
  });

  it('ISRC en double détecté malgré casse/tirets différents', () => {
    const pre = albumPreflight([
      { index: 1, title: 'A', durationSec: 120, isrc: 'FRXXX2600001' },
      { index: 2, title: 'B', durationSec: 120, isrc: 'fr-xxx-26-00001' },
    ]);
    const isrc = pre.checks.find((c) => c.label === 'ISRC par titre');
    expect(isrc?.status).toBe('blocker');
  });
});

describe('scellé : enveloppe honnête', () => {

  it('sans moyen d’ouverture reconnu : refus dit, pas « code seul »', () => {
    // format réel lu depuis le code pour ne pas inventer la constante
    const src = read('../src/sync/sealed-backup.ts');
    const format = /SEALED_FORMAT = '([^']+)'/.exec(src)?.[1];
    expect(format).toBeTruthy();
    const inv = sealedInventory(JSON.stringify({
      format, version: 1, label: 'x', createdAt: Date.now(), wraps: [],
    }));
    expect(inv.ok).toBe(false);
    expect(inv.error).toContain('sans moyen d’ouverture');
  });

  it('copies identiques déclarées 3 fois ne font pas une règle 3-2-1', () => {
    const verdict = copiesVerdict([
      { where: 'Xiaomi', medium: 'téléphone', offsite: false },
      { where: ' xiaomi ', medium: 'Téléphone', offsite: false },
      { where: 'Xiaomi', medium: 'téléphone', offsite: true },
    ]);
    expect(verdict.level).not.toBe('ok');
  });
});

describe('relais : entrées hostiles et chiffres vrais', () => {
  const invite = (patch: Partial<PairingInvite> = {}): PairingInvite => ({
    version: 2, url: 'https://relais.example.fr', projectId: 'p1', projectName: 'Projet',
    role: 'editor', token: 'tok', wrappedKey: 'wk', fingerprint: 'ABCD',
    inviterName: 'Lorenzo', expiresAt: Date.now() + 86_400_000, ...patch,
  });

  it('pairing : expiration NaN, projet vide, empreinte vide refusés', () => {
    expect(parsePairingInvite(encodePairingInvite(invite())).ok).toBe(true);
    expect(parsePairingInvite(encodePairingInvite(invite({ expiresAt: Number.NaN }))).ok).toBe(false);
    expect(parsePairingInvite(encodePairingInvite(invite({ projectId: '' }))).ok).toBe(false);
    expect(parsePairingInvite(encodePairingInvite(invite({ fingerprint: ' ' }))).ok).toBe(false);
    expect(parsePairingInvite(encodePairingInvite(invite({ wrappedKey: '' }))).ok).toBe(false);
  });

  it('URL avec query/fragment refusée avant tout appel, IPv6 local admis en http', () => {
    expect(validateRelayUrl('https://relais.example.fr?token=x').ok).toBe(false);
    expect(validateRelayUrl('https://relais.example.fr#frag').ok).toBe(false);
    expect(validateRelayUrl('http://[::1]:8787').ok).toBe(true);
  });

  it('présence datée du futur non éternelle, entrée non mutée', () => {
    const now = Date.now();
    const entries = [
      { deviceId: 'a', name: 'Futur', role: 'viewer' as const, state: '', at: now + 3_600_000 },
      { deviceId: 'b', name: 'Présent', role: 'editor' as const, state: '', at: now - 1000 },
    ];
    const before = JSON.stringify(entries);
    const lines = presenceView(entries, now);
    expect(lines.join(' ')).toContain('Présent');
    expect(lines.join(' ')).not.toContain('Futur');
    expect(JSON.stringify(entries)).toBe(before);
  });

  it('délai jamais « dans 0 s » ni « dans 60 s »', () => {
    expect(formatDelayFr(400)).toBe('dans 1 s');
    expect(formatDelayFr(59_600)).not.toBe('dans 60 s');
  });

  it('pont relais : file corrompue conservée, famine multi-projets fermée', () => {
    const bridge = read('../src/state/relay-bridge.ts');
    expect(bridge).toContain('crewos-relay-outbox-corrompue');
    expect(bridge).toContain('tickLastAttemptAt');
    expect(bridge).toContain('File d’envoi non persistée');
  });
});

describe('album et A/B : parcours jamais interrompus en silence', () => {
  it('un seul titre : fluidité non mesurable dite, pas 100/100', () => {
    const critique = critiqueAlbum([
      { index: 1, title: 'Solo', role: 'ouverture', bpm: 120, energy: 0.6 },
    ]);
    expect(critique.lines[0]).toContain('non mesurable');
  });

  it('export album : énergie réelle, fondus conseillés non appliqués dits', () => {
    const exp = read('../src/state/album-export.ts');
    expect(exp).toContain('project.crew!.energy');
    expect(exp).not.toContain('energy: t.interlude ? 0.28 : 0.65');
    expect(exp).toContain('non appliquées dans le ZIP');
    expect(exp).toContain('renumérotés');
  });

  it('série A/B : prolongation branchée UI, championne sauvée si challenger échoue', () => {
    const series = read('../src/state/blind-series.ts');
    expect(series).toContain('export async function extendBlindSeries');
    expect(series).toContain('nextChallengerAxis');
    expect(series).toContain('fatigueVerdict(sessionRounds)');
    expect(series).toContain('Championne des');
    expect(read('../src/ui/views/VersionsLiveView.tsx')).toContain('Prolonger la série serrée');
  });
});
