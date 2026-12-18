// Libre2 (entraînement libre) : cohérence des fusions sans perte de
// diversité, goût garder/jeter différencié et récent, récompense sans
// score fantôme, tournoi qualité-diversité, mutants discriminants.
// Mesures avant/après mêmes graines dans le rapport de vague.
import { describe, expect, it } from 'vitest';
import { planFree } from '../src/agents/music/free';
import { genreById } from '../src/agents/genres';
import {
  emptyTaste, freeBiasFor, rewardVector, trainRewardModel, type Taste,
} from '../src/agents/taste';
import { runTournament } from '../src/agents/music/tournament';
import { scoreProject, type ScoreCard } from '../src/agents/music/scoring';
import { produceBeat } from '../src/agents/producer';
import { SampleStore } from '../src/audio/samples';
import { applyMutant } from '../scripts/eval/briefs';

const steer = { energy: 0.6, complexity: 0.55 };
const mid = (r: [number, number]) => (r[0] + r[1]) / 2;

describe('plan libre : diversité sans incohérence', () => {
  const plans = Array.from({ length: 600 }, (_, i) => planFree(1000 + i * 37, steer));

  it('fusions : écart BPM ancre/partenaire borné en probabilité', () => {
    const fusions = plans.filter((p) => p.fusion?.genreB);
    const gaps = fusions.map((p) => Math.abs(
      mid(genreById(p.anchorGenre).bpm) - mid(genreById(p.fusion!.genreB!).bpm)));
    // Avant libre2 (2000 graines) : 12,5 % > 60 BPM, moyenne 31,4.
    expect(gaps.filter((g) => g > 60).length / gaps.length).toBeLessThan(0.09);
    expect(gaps.reduce((a, b) => a + b, 0) / gaps.length).toBeLessThan(28);
    // Diversité préservée : ancres et mélanges restent variés.
    expect(new Set(plans.map((p) => p.anchorGenre)).size).toBeGreaterThanOrEqual(14);
    expect(new Set(plans.map((p) => p.sources.map((s) => s.id).sort().join('+'))).size)
      .toBeGreaterThan(280);
  });

  it('matière : la complexité des plans varie vraiment', () => {
    const xs = plans.map((p) => p.complexity);
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
    expect(sd).toBeGreaterThan(0.09); // avant : 0,076
  });
});

function tasteOf(list: Array<{ liked: boolean; fast: boolean; sources?: string[] }>): Taste {
  const t = emptyTaste();
  t.verdicts = {};
  list.forEach((v, i) => {
    t.verdicts![`p${i}@1`] = {
      genre: 'trap', presets: [], bpm: v.fast ? 150 : 80, liked: v.liked,
      freeSources: v.sources,
      features: {
        energy: v.fast ? 0.85 : 0.3, complexity: v.fast ? 0.8 : 0.35,
        bpm: v.fast ? 150 : 80, swing: 52, density: v.fast ? 48 : 18,
        globalScore: 88, structure: 'song',
      },
    };
  });
  return t;
}

describe('goût garder/jeter mieux exploité', () => {
  it('gardé récemment = rotation douce, jeté = évitement fort', () => {
    const liked = freeBiasFor(tasteOf([{ liked: true, fast: true, sources: ['trap', 'house'] }]));
    expect(liked?.free?.recent).toEqual(expect.arrayContaining(['trap', 'house']));
    expect(liked?.free?.avoid).toEqual([]);
    const disliked = freeBiasFor(tasteOf([{ liked: false, fast: true, sources: ['trap', 'house'] }]));
    expect(disliked?.free?.avoid).toEqual(expect.arrayContaining(['trap', 'house']));
    expect(disliked?.free?.recent).toEqual([]);
    // L'ancre ne compte plus double dans l'exploration.
    expect(liked?.free?.seen?.trap).toBe(1);
  });

  it('dérive du goût : les verdicts récents inversent la direction', () => {
    const drift = tasteOf([
      ...Array.from({ length: 20 }, () => ({ liked: true, fast: true })),
      ...Array.from({ length: 8 }, (_, i) => (i % 2
        ? { liked: false, fast: true } : { liked: true, fast: false })),
    ]);
    const bias = freeBiasFor(drift);
    // Composante BPM du centroïde gardé < celle du jeté (avant libre2 :
    // 0,306 vs 0,333, quasi neutre malgré le renversement récent).
    expect(bias?.free?.liked?.[2]).toBeLessThan((bias?.free?.disliked?.[2] ?? 0) - 0.1);
    expect(bias?.reward?.weights[2]).toBeLessThan(0);
  });

  it('récompense : aucun poids sur le score global fantôme', () => {
    const f = {
      energy: 0.8, complexity: 0.6, bpm: 140, swing: 52, density: 40,
      globalScore: 95, structure: 'song' as const,
    };
    expect(rewardVector(f)[5]).toBe(0);
    expect(rewardVector({ ...f, globalScore: 60 })).toEqual(rewardVector(f));
    const samples = Array.from({ length: 40 }, (_, i) => ({
      x: rewardVector({ ...f, bpm: i % 2 ? 150 : 80, globalScore: i % 2 ? 92 : 70 }),
      y: (i % 2 ? 1 : 0) as 0 | 1,
    }));
    const model = trainRewardModel(samples);
    expect(Math.abs(model!.weights[5])).toBeLessThan(0.01);
  });
});

function fakeCard(global: number, roles: Partial<Record<string, number>> = {}): ScoreCard {
  const ids = ['director', 'producer', 'sound', 'harmony', 'melody', 'bass', 'drums', 'digger', 'arranger', 'mix', 'master', 'critic'] as const;
  return {
    global,
    roles: Object.fromEntries(ids.map((id) => [id, {
      agent: id, label: id, score: roles[id] ?? global, status: 'scored',
      coverage: 1, confidence: 1, metrics: [], notes: [],
    } as never])),
    hardGates: [],
  } as unknown as ScoreCard;
}

describe('tournoi qualité-diversité', () => {
  it('variante Pareto : dominée de peu mais musicalement loin = conservée', async () => {
    const result = await runTournament<number>({
      initial: { seed: 's', value: 90 },
      generateVariant: () => 89,
      repair: (best) => best.value,
      score: (v) => fakeCard(v),
      descriptor: (v) => (v === 90 ? [0.5, 0.5] : [0.1, 0.9]),
      maxCandidates: 2, maxRounds: 0,
    });
    expect(result.pareto?.value).toBe(89);
  });

  it('réparations : pas de dérive cumulée sous le meilleur vu −0,2', async () => {
    // Chaque réparation améliore le rôle visé de +2 mais coûte −0,2
    // de global : sans plancher cumulé, 2 rounds = −0,4 acceptés.
    let step = 0;
    const result = await runTournament<number>({
      initial: { seed: 's', value: 0 },
      generateVariant: () => -10,
      repair: () => ++step,
      score: (v) => (v <= 0
        ? fakeCard(80, { melody: 60 })
        : fakeCard(80 - v * 0.2, { melody: 60 + v * 2 })),
      maxCandidates: 1, maxRounds: 2,
    });
    expect(result.winner.card.global).toBeGreaterThanOrEqual(79.8);
  });
});

describe('mutants discriminants (angles morts du scorer)', () => {
  it('dynamique inversée et basse transposée coûtent des points', async () => {
    const p = await produceBeat({
      genre: 'trap', mood: 'sombre', structure: 'song', sampling: 'off',
      energy: 0.6, complexity: 0.6, seed: 11,
    }, { log: () => {}, samples: new SampleStore() });
    const before = scoreProject(p);
    const dyn = scoreProject(applyMutant(p, 'dynamique-inversee'));
    // Avant libre2 : delta médian drums 0,0 sur 8 morceaux libres.
    expect((dyn.roles.drums.score ?? 0) - (before.roles.drums.score ?? 0))
      .toBeLessThanOrEqual(-3);
    const bass = scoreProject(applyMutant(p, 'basse-transposee'));
    expect((bass.roles.harmony.score ?? 0) - (before.roles.harmony.score ?? 0))
      .toBeLessThanOrEqual(-3);
  });
});
