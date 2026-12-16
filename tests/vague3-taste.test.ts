import { describe, expect, it } from 'vitest';
import {
  aucScore, biasFor, candidateFeatures, emptyTaste, normalizeTaste,
  predictReward, recordFeedback, rewardVector, trainRewardModel, ucbScore,
  type Taste,
} from '../src/agents/taste';
import { newProject } from '../src/core/project';
import type { Project } from '../src/core/types';

function fakeProject(id: string, energy: number, complexity: number, likedSeed = 0): Project {
  const p = newProject(`Beat ${id}`);
  p.id = id;
  p.genre = 'trap';
  p.mood = 'sombre';
  p.bpm = 140;
  p.swing = 54;
  p.updatedAt = 1000 + likedSeed;
  p.crew = {
    energy, complexity, seed: likedSeed, structure: 'song',
    vision: {
      lane: 'Trap mélodique', color: [], signature: '', palette: { melody: 'piano' },
      feel: { family: 'hiphop', pocket: 0.1, loose: 0.1, dynamics: 0.5, realGrooves: 0, realFills: 0 },
      harmonicRhythm: 1, plan: [], notes: [],
    },
    tournament: {
      candidates: 3, winnerSeed: 's', winnerGlobal: 88, stopReason: 'plateau',
      budgetMs: 3000, elapsedMs: 100, rounds: [],
    },
  };
  return p;
}

describe('goût vague 3 : bandit, features, récompense', () => {
  it('features du candidat dans le verdict garder/jeter, survivent au normalize', () => {
    const taste = recordFeedback(emptyTaste(), fakeProject('a', 0.8, 0.3), true);
    const verdict = Object.values(taste.verdicts ?? {})[0];
    expect(verdict.features?.energy).toBe(0.8);
    expect(verdict.features?.globalScore).toBe(88);
    expect(verdict.features?.structure).toBe('song');
    const roundTrip = normalizeTaste(JSON.parse(JSON.stringify(taste)));
    expect(Object.values(roundTrip.verdicts ?? {})[0].features?.energy).toBe(0.8);
    expect(candidateFeatures(fakeProject('b', 0.2, 0.9)).complexity).toBe(0.9);
  });

  it('bandit : bras mis à jour, décroissance, changement d’avis défait', () => {
    let taste = emptyTaste();
    taste = recordFeedback(taste, fakeProject('a', 0.85, 0.85, 1), true);
    const bandit = taste.genres.trap.bandit ?? {};
    expect(bandit['energy:high']?.pulls).toBe(1);
    expect(bandit['energy:high']?.reward).toBe(1);
    expect(bandit['lane:Trap mélodique']?.reward).toBe(1);
    // Verdict suivant : décroissance 0,98 des bras existants.
    taste = recordFeedback(taste, fakeProject('b', 0.2, 0.2, 2), false);
    expect(taste.genres.trap.bandit?.['energy:high']?.pulls).toBeCloseTo(0.98, 2);
    expect(taste.genres.trap.bandit?.['energy:low']?.reward).toBe(-1);
    // Changer d'avis sur le même beat défait l'ancien bras.
    const before = taste.genres.trap.bandit?.['energy:low']?.reward ?? 0;
    taste = recordFeedback(taste, fakeProject('b', 0.2, 0.2, 2), true);
    expect(taste.genres.trap.bandit?.['energy:low']?.reward).toBeGreaterThan(before);
    const roundTrip = normalizeTaste(JSON.parse(JSON.stringify(taste)));
    expect(roundTrip.genres.trap.bandit?.['energy:high']).toBeDefined();
  });

  it('UCB : un bras sous-exploré peut battre un bras moyen très tiré', () => {
    const exploited = { pulls: 40, reward: 8 };
    const unexplored = { pulls: 0, reward: 0 };
    expect(ucbScore(unexplored, 40)).toBeGreaterThan(ucbScore(exploited, 40));
    expect(ucbScore({ pulls: 40, reward: 36 }, 40)).toBeGreaterThan(ucbScore(unexplored, 40));
  });

  it('exploration biasFor bornée et seulement après quelques verdicts', () => {
    let taste: Taste = emptyTaste();
    for (let i = 0; i < 6; i++) {
      taste = recordFeedback(taste, fakeProject(`p${i}`, 0.85, 0.85, i), i % 2 === 0);
    }
    const bias = biasFor(taste, 'trap');
    expect(bias).toBeDefined();
    if (bias?.explore) {
      expect(Math.abs(bias.explore.energyOffset)).toBeLessThanOrEqual(0.06);
      expect(Math.abs(bias.explore.complexityOffset)).toBeLessThanOrEqual(0.06);
      expect(bias.explore.arm).toMatch(/^(energy|complexity):(low|mid|high)$/);
    }
    // Sans verdicts suffisants : pas d'exploration, pas de modèle.
    const fresh = biasFor(recordFeedback(emptyTaste(), fakeProject('x', 0.5, 0.5), true), 'trap');
    expect(fresh?.explore).toBeUndefined();
    expect(fresh?.reward).toBeUndefined();
  });

  it('modèle de récompense : AUC sur données SYNTHÉTIQUES étiquetées comme telles', () => {
    // Données synthétiques générées par des poids connus — ceci valide
    // l'implémentation, PAS le goût de Lorenzo (aucun verdict réel ici).
    let s = 42;
    const rng = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
    const trueWeights = [1.4, -1.1, 0.3, 0, 0.8, 0.5];
    const samples = Array.from({ length: 240 }, () => {
      const x = Array.from({ length: 6 }, () => rng() * 2 - 1);
      const z = x.reduce((a, v, i) => a + v * trueWeights[i], 0) + (rng() - 0.5) * 1.2;
      return { x, y: (z > 0 ? 1 : 0) as 0 | 1 };
    });
    const train = samples.slice(0, 160);
    const test = samples.slice(160);
    const model = trainRewardModel(train);
    expect(model).not.toBeNull();
    const auc = aucScore(test, (x) => {
      const z = model!.bias + x.reduce((a, v, i) => a + v * model!.weights[i], 0);
      return 1 / (1 + Math.exp(-z));
    });
    expect(auc).toBeGreaterThan(0.82);
    // predictReward cohérent avec rewardVector.
    const f = candidateFeatures(fakeProject('z', 0.9, 0.1));
    expect(rewardVector(f)).toHaveLength(6);
    expect(predictReward(model!, f)).toBeGreaterThan(0);
    expect(predictReward(model!, f)).toBeLessThan(1);
    // Trop peu de données ou une seule classe : pas de modèle inventé.
    expect(trainRewardModel(samples.slice(0, 10))).toBeNull();
    expect(trainRewardModel(samples.map((x) => ({ ...x, y: 1 as const })))).toBeNull();
  });
});
