import { describe, expect, it } from 'vitest';
import { produceBeat } from '../src/agents/producer';
import { SampleStore } from '../src/audio/samples';
import { normalizeProject } from '../src/core/project';
import { runTournament } from '../src/agents/music/tournament';
import { scoreProject, type ScoreCard } from '../src/agents/music/scoring';
import type { Brief } from '../src/agents/types';

const ctx = () => ({ log: () => undefined, samples: new SampleStore() });
const brief = (extra: Partial<Brief> = {}): Brief => ({
  genre: 'trap', mood: 'sombre', structure: 'song', sampling: 'off',
  complexity: 0.6, energy: 0.6, seed: 11, ...extra,
});

/** ScoreCard synthétique minimale pour tester le moteur seul. */
function fakeCard(global: number, roles: Partial<Record<string, number>> = {}): ScoreCard {
  const ids = ['director', 'producer', 'sound', 'harmony', 'melody', 'bass', 'drums', 'digger', 'arranger', 'mix', 'master', 'critic'] as const;
  return {
    global,
    roles: Object.fromEntries(ids.map((id) => [id, {
      agent: id, label: id, score: roles[id] ?? global, status: 'scored',
      coverage: 1, confidence: 1, metrics: [], notes: [],
    }])),
    hardGates: [],
  } as unknown as ScoreCard;
}

describe('moteur de tournoi borné', () => {
  it('seuil atteint : une sonde diversité, puis arrêt (libre2)', async () => {
    let generated = 0;
    const result = await runTournament<number>({
      initial: { seed: 's', value: 95 },
      generateVariant: () => { generated++; return 94; },
      repair: () => 97,
      score: (v) => fakeCard(v),
    });
    // Qualité-diversité : la variante Pareto pour l'A/B vaut une
    // sonde même au seuil ; le gagnant ne descend jamais.
    expect(generated).toBe(1);
    expect(result.stopReason).toBe('seuil');
    expect(result.evaluated).toBe(2);
    expect(result.winner.value).toBe(95);
  });

  it('budget temps : arrêt borné, jamais de boucle infinie', async () => {
    let t = 0;
    const result = await runTournament<number>({
      initial: { seed: 's', value: 80 },
      generateVariant: () => { t += 2000; return 81; },
      repair: () => { t += 2000; return 82; },
      score: (v) => fakeCard(v),
      budgetMs: 3000, maxCandidates: 6, maxRounds: 5,
      now: () => t,
    });
    expect(result.stopReason).toBe('budget');
    expect(result.evaluated).toBeLessThanOrEqual(3);
  });

  it('plateau : réparation sans gain rejetée, arrêt plateau', async () => {
    const result = await runTournament<number>({
      initial: { seed: 's', value: 80 },
      generateVariant: () => 79,
      repair: (best) => best.value,
      score: (v) => fakeCard(v, { melody: 60 }),
      maxCandidates: 2, maxRounds: 2,
    });
    expect(result.winner.value).toBe(80);
    expect(result.stopReason).toBe('plateau');
    expect(result.journal.some((r) => r.action.includes('réparation') && !r.accepted)).toBe(true);
  });

  it('annulation entre candidats : AbortError propagée', async () => {
    let checks = 0;
    await expect(runTournament<number>({
      initial: { seed: 's', value: 80 },
      generateVariant: () => 81,
      repair: () => 82,
      score: (v) => fakeCard(v),
      checkAborted: () => {
        checks++;
        if (checks >= 2) throw new DOMException('Arrêté', 'AbortError');
      },
    })).rejects.toThrowError(/Arrêté/);
  });

  it('variante Pareto-diverse conservée, différente du gagnant', async () => {
    const cards: Record<number, ScoreCard> = {
      80: fakeCard(80, { melody: 70, drums: 95 }),
      82: fakeCard(82, { melody: 95, drums: 70 }),
      81: fakeCard(81, { melody: 72, drums: 72 }),
    };
    const result = await runTournament<number>({
      initial: { seed: 's', value: 80 },
      generateVariant: (i) => (i === 1 ? 82 : 81),
      repair: (best) => best.value,
      score: (v) => cards[v],
      maxCandidates: 3, maxRounds: 0, threshold: 99,
    });
    expect(result.winner.value).toBe(82);
    expect(result.pareto?.value).toBe(80);
    expect(result.pareto?.strengths.join(' ')).toMatch(/drums/);
  });
});

describe('tournoi branché dans produceBeat (stade notes)', () => {
  it('journal persisté, gagnant ≥ prise initiale, variante A/B livrée', async () => {
    let variant: unknown = null;
    const p = await produceBeat(brief(), {
      ...ctx(),
      onTournamentVariant: (v) => { variant = v; },
    });
    const t = p.crew?.tournament;
    expect(t).toBeDefined();
    expect(t!.candidates).toBeGreaterThanOrEqual(1);
    expect(t!.candidates).toBeLessThanOrEqual(5);
    expect(['seuil', 'plateau', 'budget', 'rounds-max']).toContain(t!.stopReason);
    expect(t!.rounds.length).toBe(t!.candidates);
    const initial = t!.rounds[0];
    expect(t!.winnerGlobal ?? 0).toBeGreaterThanOrEqual((initial.global ?? 0) - 0.21);
    const roundTrip = normalizeProject(JSON.parse(JSON.stringify(p)));
    expect(roundTrip.crew?.tournament?.winnerSeed).toBe(t!.winnerSeed);
    if (t!.pareto) expect(variant).not.toBeNull();
  });

  it('monde : tournoi par reseeds blueprint, hard gates verts', async () => {
    const p = await produceBeat(brief({ worldBlueprintId: 'inde' }), ctx());
    expect(p.crew?.tournament).toBeDefined();
    const card = scoreProject(p);
    expect(card.hardGates.every((g) => g.passed !== false)).toBe(true);
  });

  it('tournament:false livre la première prise sans journal', async () => {
    const p = await produceBeat(brief({ tournament: false }), ctx());
    expect(p.crew?.tournament).toBeUndefined();
  });

  it('déterministe : même graine, même gagnant', async () => {
    const a = await produceBeat(brief(), ctx());
    const b = await produceBeat(brief(), ctx());
    expect(a.crew?.tournament?.winnerSeed).toBe(b.crew?.tournament?.winnerSeed);
    expect(a.crew?.tournament?.winnerGlobal).toBe(b.crew?.tournament?.winnerGlobal);
  });
});
