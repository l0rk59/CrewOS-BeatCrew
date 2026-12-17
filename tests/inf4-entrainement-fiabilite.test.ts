// Lot entraînement+fiabilité infinité 4 — zones faibles mesurées au
// harnais v2 (fusion 89,1, club arranger 72-75, dnb/house) puis
// fermées : profil effectif au scorer, break club en groove, fusion
// monde dosée par marge ; fiabilité des chemins récents (horloges
// futures, file relais, renumérotation album, goût non figé).
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { produceBeat } from '../src/agents/producer';
import { SampleStore } from '../src/audio/samples';
import { scoreProject } from '../src/agents/music/scoring';
import { effectiveGenreProfile } from '../src/agents/music/scoring';
import { earTarget, earTargetBlend } from '../src/agents/music/ear';
import { emptyTaste, type Taste } from '../src/agents/taste';
import { chooseAutoBrief, decideAutoCrew } from '../src/integration/auto-crew';
import { shouldAutoSync } from '../src/collab/relay-ui';
import { RelayOutbox } from '../src/collab/relay';
import { restoreDrillDue, rotationPlan, sealedInventory } from '../src/sync/sealed-extensions';
import type { Project } from '../src/core/types';
import { applyMutant } from '../scripts/eval/briefs';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const ctx = () => ({ log: () => {}, samples: new SampleStore() });
let clubDeep: Project;
let fusionTrapHouse: Project;
let fusionMonde: Project;

beforeAll(async () => {
  clubDeep = await produceBeat(
    {
      genre: 'house', mood: 'planant', structure: 'song', sampling: 'off',
      complexity: 0.6, energy: 0.6, seed: 11, subgenre: 'club-deep', subgenreIntensity: 0.7,
    },
    ctx(),
  );
  fusionTrapHouse = await produceBeat(
    {
      genre: 'trap', mood: '', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6,
      seed: 2027, fusion: { genreB: 'house', mix: 0.75 },
    },
    ctx(),
  );
  fusionMonde = await produceBeat(
    {
      genre: 'afrobeats', mood: '', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6,
      seed: 2027, fusion: { worldBlueprintId: 'latin-caraibes', mix: 0.25 },
    },
    ctx(),
  );
});

describe('entraînement : profil effectif et zones faibles', () => {
  it('fusion trap×house 75 % jugée en house dominante (basse offbeat, pas 808)', () => {
    const profile = effectiveGenreProfile(fusionTrapHouse);
    expect(profile.bass.style).toBe('offbeat');
    const card = scoreProject(fusionTrapHouse);
    const lock = card.roles.bass.metrics.find((m) => m.id === 'lock');
    expect(lock?.detail).toContain('offbeat');
    // Avant inf4 (genre pur trap) : global 88,7 sur ce brief exact.
    expect(card.global!).toBeGreaterThan(90);
  });

  it('oreille fusionnée : valence/tension/couleur interpolées, extrêmes purs', () => {
    const blend = earTargetBlend('trap', 'house', 0.75, '');
    const a = earTarget('trap', '');
    const b = earTarget('house', '');
    expect(blend.valence).toBeGreaterThan(Math.min(a.valence, b.valence));
    expect(blend.valence).toBeLessThan(Math.max(a.valence, b.valence));
    expect(earTargetBlend('trap', 'house', 0, '')).toEqual(a);
    expect(earTargetBlend('trap', 'house', 1, '')).toEqual(b);
    expect(Number.isFinite(earTargetBlend('trap', 'house', Number.NaN, '').valence)).toBe(true);
  });

  it('break club : groove présent, lift drop/break redevenu musical', () => {
    const breakPattern = clubDeep.patterns.find((p) => p.part === 'break');
    expect(breakPattern).toBeTruthy();
    const drumNotes = clubDeep.tracks
      .filter((t) => t.kind === 'drum')
      .reduce((acc, t) => acc + (breakPattern!.notes[t.id]?.length ?? 0), 0);
    const bassNotes = clubDeep.tracks
      .filter((t) => t.role === 'bass')
      .reduce((acc, t) => acc + (breakPattern!.notes[t.id]?.length ?? 0), 0);
    expect(drumNotes).toBeGreaterThan(0);
    expect(bassNotes).toBeGreaterThan(0);
    const card = scoreProject(clubDeep);
    const lift = card.roles.arranger.metrics.find((m) => m.id === 'lift');
    // Avant inf4 : lift 4,68 (score 0), arranger 72,4.
    expect(lift!.value!).toBeLessThan(1.6);
    expect(card.roles.arranger.score!).toBeGreaterThan(80);
  });

  it('fusion monde dosée par marge : plus d’empilement à 105 attaques/mesure', () => {
    const card = scoreProject(fusionMonde);
    const sommet = card.roles.arranger.metrics.find((m) => m.id === 'densite-sommet');
    // Avant inf4 : 105 attaques/mesure, global 85,4 (pire brief v2).
    expect(sommet!.value!).toBeLessThan(95);
    expect(card.global!).toBeGreaterThan(87);
  });

  it('nouveaux mutants v3 : chaque rôle visé perd des points', () => {
    const avantClub = scoreProject(clubDeep);
    const breakVide = scoreProject(applyMutant(clubDeep, 'break-vide'));
    expect(breakVide.roles.arranger.score!).toBeLessThan(avantClub.roles.arranger.score! - 2);
    const monotone = scoreProject(applyMutant(clubDeep, 'melodie-monotone'));
    expect(monotone.roles.melody.score!).toBeLessThan(avantClub.roles.melody.score! - 2);
    const avantMonde = scoreProject(fusionMonde);
    const surcharge = scoreProject(applyMutant(fusionMonde, 'surcharge-couches'));
    expect(surcharge.roles.drums.score!).toBeLessThan(avantMonde.roles.drums.score! - 2);
  });

  it('challengers A/B et historique d’axes : profil effectif, pas de double comptage', () => {
    const series = read('../src/state/blind-series.ts');
    expect(series).toContain('effectiveGenreProfile(champion)');
    expect(series).toContain('axisHistorySaved');
    expect(series).not.toContain('genreById(champion.genre)');
  });
});

describe('fiabilité : horloges futures et goût non figé', () => {
  const now = Date.UTC(2026, 11, 17, 12);
  const base = {
    enabled: true, autonomyLevel: 2, demo: false, hasPendingProposal: false,
    lastRunAt: 0, now, untouchedDefault: false,
  };

  it('auto-crew : lastRunAt dans le futur ne tue plus la crew en silence', () => {
    expect(decideAutoCrew({ ...base, lastRunAt: now + 365 * 86_400_000 }).action)
      .toBe('create-proposal');
    expect(decideAutoCrew({ ...base, lastRunAt: now - 3_600_000 }).action).toBe('skip');
  });

  it('relais : dernier essai dans le futur ne bloque plus la synchro auto', () => {
    const decision = shouldAutoSync({
      config: { url: 'https://relais.example.fr', autoSync: true },
      hasTokenAndKey: true, online: true, visible: true, syncing: false,
      lastAttemptAt: now + 365 * 86_400_000, nextRetryAt: null, now,
    });
    expect(decision.run).toBe(true);
  });

  it('scellé : vérification datée du futur = exercice dû, pas « il y a -5 jours »', () => {
    const drill = restoreDrillDue(
      [{ createdAt: now + 30 * 86_400_000, verified: true } as never], now,
    );
    expect(drill.due).toBe(true);
    expect(drill.message).not.toMatch(/-\d+ jour/);
    const plan = rotationPlan({
      inventory: sealedInventory(JSON.stringify({
        format: 'crewos-sealed', version: 1, label: 'x', createdAt: now,
        wraps: [{ kind: 'passphrase' }, { kind: 'recovery' }],
      }), now),
      passphraseChangedSince: false, recoveryCodeKept: true,
      lastVerifiedAt: now + 365 * 86_400_000, now,
    });
    expect(plan.due).toBe(true);
  });

  it('goût : biais libre exploité sans figer les plans (libre par défaut)', () => {
    const taste: Taste = {
      ...emptyTaste(),
      genres: {
        trap: {
          likes: 3, dislikes: 0, lanes: {}, presets: {}, bpm: null,
          moods: { sombre: 3 },
        },
      },
    };
    // Fusion inf4 libre+ent : plus de rotation de genres imposée,
    // le goût appris biaise les caractéristiques du plan libre.
    // L'intention ent demeure : exploité, jamais figé — les plans
    // quotidiens varient malgré un goût marqué, et restent libres.
    const labels = new Set<string>();
    for (let day = 0; day < 32; day++) {
      const { brief, label } = chooseAutoBrief(taste, now + day * 86_400_000);
      expect(brief.free).toBe(true);
      expect(brief.genre).toBe('');
      expect(brief.taste).toBeDefined();
      labels.add(label);
    }
    expect(labels.size).toBeGreaterThan(1);
  });

  it('jour blueprint : le sous-genre favori ne se greffe pas au monde', () => {
    const taste: Taste = {
      ...emptyTaste(),
      genres: {
        house: {
          likes: 4, dislikes: 0, lanes: {}, presets: {}, bpm: null,
          subgenres: { 'club-deep': 4 },
        },
      },
    };
    for (let day = 0; day < 40; day++) {
      const { brief, label } = chooseAutoBrief(taste, now + day * 86_400_000);
      if (brief.worldBlueprintId) {
        expect(brief.subgenre).toBeUndefined();
        expect(label).not.toContain('sous-genre préféré');
      }
    }
  });
});

describe('fiabilité : file relais et album', () => {
  it('outbox restore : dates NaN réparées, entrées illisibles comptées, acquittés bornés', () => {
    const doc = {
      format: 'crewos-relay-outbox', version: 2, cursor: 3,
      entries: [
        {
          versionId: 'v1', projectId: 'p1', attempts: 1, state: 'pending',
          enqueuedAt: 'hier', nextRetryAt: null,
          envelope: { format: 'crewos-relay-envelope', versionId: 'v1' },
        },
        { versionId: 'v2', projectId: 'p1', envelope: { format: 'autre', versionId: 'v2' } },
      ],
      acked: Array.from({ length: 5000 }, (_, i) => `a${i}`),
    };
    const box = RelayOutbox.restore(JSON.stringify(doc));
    expect(box.droppedOnRestore).toBe(1);
    expect(box.due(Date.now() + 1000)).toHaveLength(1);
    expect(box.serialize().length).toBeLessThan(60_000);
  });

  it('pont relais : file corrompue traitée une fois, synchros sérialisées', () => {
    const bridge = read('../src/state/relay-bridge.ts');
    expect(bridge).toContain('syncChain');
    expect(bridge).toContain('droppedOnRestore');
    expect(bridge).toContain('copie impossible');
  });

  it('album : renumérotation complète dès doublon ou trou', () => {
    const exp = read('../src/state/album-export.ts');
    expect(exp).toContain('rendered.every((t, i) => t.index === i + 1)');
    expect(exp).not.toContain('let renumbered = false');
  });
});
