// Libre3 (entraînement libre approfondi) : goût par caractéristiques
// non linéaire (bimodal / milieu), récompense quadratique, sources
// namespacées, variante de graine auto-crew. Verdicts SIMULÉS
// étiquetés — ils valident le mécanisme, pas le goût de Lorenzo.
// Mesures avant (mêmes graines, 600 plans) : bimodal part BPM
// 100–135 = 45,0 % (inchangée vs base 46,3 %), récompense AUC
// hold-out 0,44 ; milieu AUC 0,54. Après : 34,3 %, AUC 0,74–0,80.
import { describe, expect, it } from 'vitest';
import { planFree } from '../src/agents/music/free';
import {
  aucScore, emptyTaste, freeBiasFor, predictReward, rewardVector,
  trainRewardModel, type Taste,
} from '../src/agents/taste';
import { chooseAutoBrief } from '../src/integration/auto-crew';
import { Rng } from '../src/core/random';

const steer = { energy: 0.6, complexity: 0.55 };
const mid = (r: [number, number]) => (r[0] + r[1]) / 2;
const plans = (taste?: Taste) => Array.from({ length: 300 }, (_, i) =>
  planFree(5000 + i * 37, { ...steer, taste: taste ? freeBiasFor(taste)?.free : undefined }));
const shareMid = (ps: ReturnType<typeof plans>) =>
  ps.filter((p) => mid(p.profile.bpm) >= 100 && mid(p.profile.bpm) <= 135).length / ps.length;

function tasteOf(kind: 'bimodal' | 'mid'): Taste {
  const t = emptyTaste();
  t.verdicts = {};
  let i = 0;
  const add = (liked: boolean, f: Record<string, number>) => {
    t.verdicts![`s${i++}@1`] = {
      genre: 'trap', presets: [], bpm: f.bpm, liked,
      features: { swing: 52, structure: 'song', ...f } as never,
    };
  };
  if (kind === 'bimodal') {
    for (let k = 0; k < 8; k++) {
      add(true, { energy: 0.28, complexity: 0.3, bpm: 82, swing: 56, density: 18 });
      add(true, { energy: 0.88, complexity: 0.85, bpm: 152, swing: 50, density: 50 });
      add(false, { energy: 0.58, complexity: 0.58, bpm: 117, swing: 53, density: 34 });
    }
  } else {
    for (let k = 0; k < 8; k++) {
      add(true, { energy: 0.55, complexity: 0.55, bpm: 115, density: 32 });
      add(false, { energy: 0.15, complexity: 0.2, bpm: 70, density: 12 });
      add(false, { energy: 0.95, complexity: 0.9, bpm: 165, density: 55 });
    }
  }
  return t;
}

describe('goût non linéaire par exemplaires (libre3)', () => {
  const base = plans();

  it('bimodal : les plans quittent le milieu rejeté, sans verrouillage', () => {
    const ps = plans(tasteOf('bimodal'));
    // Avant libre3 : 45,0 % au milieu (base 46,3 %) — goût invisible.
    expect(shareMid(ps)).toBeLessThan(shareMid(base) - 0.07);
    expect(ps.filter((p) => mid(p.profile.bpm) > 140).length / ps.length)
      .toBeGreaterThan(0.28);
    expect(new Set(ps.map((p) => p.anchorGenre)).size).toBeGreaterThanOrEqual(14);
  });

  it('milieu : les plans se concentrent, les extrêmes reculent', () => {
    const ps = plans(tasteOf('mid'));
    expect(ps.filter((p) => mid(p.profile.bpm) > 140).length / ps.length)
      .toBeLessThan(0.17); // base mesurée 23,3 %
    expect(new Set(ps.map((p) => p.anchorGenre)).size).toBeGreaterThanOrEqual(14);
  });

  it('exemplaires bornés et récents', () => {
    const bias = freeBiasFor(tasteOf('bimodal'));
    expect(bias?.free?.exemplars?.liked.length).toBe(16);
    expect(bias?.free?.exemplars?.disliked.length).toBe(8);
  });

  it('parts du mélange : somme exacte 100 %, aucun doublon type:id', () => {
    for (const p of base) {
      expect(Math.round(p.sources.reduce((a, s) => a + s.share, 0) * 100)).toBe(100);
      expect(new Set(p.sources.map((s) => `${s.kind}:${s.id}`)).size).toBe(p.sources.length);
    }
  });
});

describe('récompense quadratique (libre3)', () => {
  it('bimodal simulé : p(gardé) haute aux pôles, basse au milieu', () => {
    const bias = freeBiasFor(tasteOf('bimodal'));
    const probe = (bpm: number, energy: number, density: number) =>
      predictReward(bias!.reward!, { energy, complexity: 0.55, bpm, swing: 53, density, structure: 'song' });
    // Avant libre3 (linéaire) : ≈ 0,5 partout, AUC 0,44 en hold-out.
    expect(probe(82, 0.28, 18)).toBeGreaterThan(0.62);
    expect(probe(152, 0.88, 50)).toBeGreaterThan(0.62);
    expect(probe(117, 0.58, 34)).toBeLessThan(0.38);
    expect(Math.abs(bias!.reward!.weights[5])).toBeLessThan(0.01); // fantôme toujours 0
  });

  it('hold-out simulé étiqueté : AUC milieu >> linéaire historique', () => {
    const rng = new Rng(4242);
    const draw = (n: number) => Array.from({ length: n }, () => {
      const f = {
        energy: rng.float(0.15, 0.95), complexity: rng.float(0.2, 0.9),
        bpm: Math.round(rng.float(70, 170)), swing: 53,
        density: Math.round(rng.float(10, 58)), structure: 'song' as const,
      };
      const score = -(((f.energy - 0.55) / 0.22) ** 2 + ((f.bpm - 115) / 34) ** 2
        + ((f.density - 32) / 17) ** 2) + rng.float(-0.55, 0.55);
      return { x: rewardVector(f), y: (score > -0.85 ? 1 : 0) as 0 | 1, f };
    });
    const train = draw(160);
    const test = draw(240);
    const model = trainRewardModel(train);
    expect(model).not.toBeNull();
    const auc = aucScore(test, (x) => {
      const f = test.find((t) => t.x === x)!.f;
      return predictReward(model!, f);
    });
    expect(auc).toBeGreaterThan(0.68); // linéaire mesuré ≈ 0,54
  });
});

describe('sources namespacées et variante auto-crew (libre3)', () => {
  it('jeter le blueprint monde amapiano n’évite pas le genre amapiano', () => {
    const t = emptyTaste();
    t.verdicts = {
      'a@1': {
        genre: 'amapiano', presets: [], bpm: 112, liked: false,
        freeSources: ['world:amapiano'],
        features: { energy: 0.6, complexity: 0.55, bpm: 112, swing: 53, density: 30, structure: 'song' },
      },
    };
    const bias = freeBiasFor(t);
    expect(bias?.free?.avoid).toEqual(['world:amapiano']);
    expect(bias?.free?.seen?.['world:amapiano']).toBe(1);
    expect(bias?.free?.seen?.['genre:amapiano']).toBe(1);
    const ps = Array.from({ length: 1200 }, (_, i) =>
      planFree(1000 + i * 37, { ...steer, taste: bias?.free }));
    const worldHits = ps.filter((p) => p.worldBlueprintId === 'amapiano').length;
    const genreAnchors = ps.filter((p) => p.anchorGenre === 'amapiano').length;
    expect(worldHits).toBeLessThanOrEqual(6); // base ≈ 19/1200
    expect(genreAnchors).toBeGreaterThan(40); // base ≈ 84/1200, non puni
  });

  it('variante : même jour + tentative suivante = autre graine, même tentative = même brief', () => {
    const now = 1_800_000_000_000;
    const a = chooseAutoBrief(emptyTaste(), now, undefined, 0);
    const b = chooseAutoBrief(emptyTaste(), now, undefined, 1);
    expect(chooseAutoBrief(emptyTaste(), now, undefined, 0)).toEqual(a);
    expect(b.brief.seed).not.toBe(a.brief.seed);
    expect(b.brief.free).toBe(true);
    expect(b.label.startsWith('libre — ')).toBe(true);
  });
});
