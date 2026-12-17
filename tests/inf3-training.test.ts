// Lot B infinité 3 — entraînement : angles morts du scorer mesurés par
// sonde puis fermés (accords retirés, mélodie quantifiée, fusion jugée
// sur sa plage dosée), goût appris exploité dans les deux sens par
// l'auto-crew (favori du genre du jour, rejetés évités, verrou maître).
import { beforeAll, describe, expect, it } from 'vitest';
import { produceBeat } from '../src/agents/producer';
import { SampleStore } from '../src/audio/samples';
import { scoreProject } from '../src/agents/music/scoring';
import { emptyTaste, type Taste } from '../src/agents/taste';
import { chooseAutoBrief } from '../src/integration/auto-crew';
import { planFree } from '../src/agents/music/free';
import type { Project } from '../src/core/types';
import { applyMutant } from '../scripts/eval/briefs';

const ctx = () => ({ log: () => {}, samples: new SampleStore() });
let trap: Project;
let fusion: Project;

beforeAll(async () => {
  trap = await produceBeat(
    { genre: 'trap', mood: '', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 11 },
    ctx(),
  );
  fusion = await produceBeat(
    {
      genre: 'dnb', mood: '', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6,
      seed: 2027, fusion: { genreB: 'lofi', mix: 0.75 },
    },
    ctx(),
  );
});

describe('scorer : angles morts fermés (mesurés avant/après)', () => {
  it('accords retirés → harmony chute (avant : elle montait, grille seule lue)', () => {
    const avant = scoreProject(trap);
    const apres = scoreProject(applyMutant(trap, 'accords-retires'));
    expect(apres.roles.harmony.score!).toBeLessThan(avant.roles.harmony.score! - 8);
    const presence = apres.roles.harmony.metrics.find((m) => m.id === 'presence-accords');
    expect(presence?.value).toBe(0);
    expect(presence?.detail).toContain('absence mesurée');
  });

  it('mélodie quantifiée au temps → melody chute (avant : aucun coût)', () => {
    const avant = scoreProject(trap);
    const apres = scoreProject(applyMutant(trap, 'melodie-quantifiee'));
    expect(apres.roles.melody.score!).toBeLessThan(avant.roles.melody.score! - 2);
    const horsTemps = apres.roles.melody.metrics.find((m) => m.id === 'hors-temps');
    expect(horsTemps?.value).toBe(0);
  });

  it('nouveaux mutants : chaque rôle visé perd des points', () => {
    const avant = scoreProject(trap);
    const cases = [
      ['harmonie-transposee', 'harmony'],
      ['velocites-aplaties', 'drums'],
      ['sections-aplaties', 'arranger'],
      ['bpm-decoupe', 'director'],
    ] as const;
    for (const [mutant, role] of cases) {
      const apres = scoreProject(applyMutant(trap, mutant));
      expect(apres.roles[role].score!, mutant).toBeLessThan(avant.roles[role].score! - 2);
    }
  });

  it('fusion dosée jugée sur sa plage interpolée, pas sur le seul genre A', () => {
    expect(fusion.crew?.fusion).toMatchObject({ genreA: 'dnb', genreB: 'lofi', mix: 0.75 });
    const card = scoreProject(fusion);
    const bpm = card.roles.director.metrics.find((m) => m.id === 'bpm-genre');
    expect(bpm?.label).toContain('fusionnée');
    // Avant inf3 : director 48,6 sur ce brief exact (harnais v2).
    expect(card.roles.director.score!).toBeGreaterThan(70);
  });
});

describe('auto-crew libre : goût exploité dans les deux sens', () => {
  const tasteWith = (patch: Partial<Taste['genres'][string]>, genre = 'trap'): Taste => ({
    version: 1,
    genres: {
      [genre]: { likes: 0, dislikes: 0, lanes: {}, presets: {}, bpm: null, ...patch },
    },
  });
  const plansOf = (taste: Taste, days = 160) => Array.from({ length: days }, (_, day) => {
    const { brief, label } = chooseAutoBrief(taste, day * 86_400_000);
    expect(brief.free).toBe(true);
    expect(brief.genre).toBe('');
    return { brief, label, plan: planFree(brief.seed!, {
      energy: brief.energy, complexity: brief.complexity, taste: brief.taste?.free,
    }) };
  });

  it('sous-genre favori : il revient plus souvent dans les mélanges libres', () => {
    const loved = plansOf(tasteWith({ likes: 3, subgenres: { 'rap-cloud': 3 } }));
    const neutral = plansOf(emptyTaste());
    const count = (xs: typeof loved) =>
      xs.filter((x) => x.plan.sources.some((y) => y.id === 'rap-cloud')).length;
    expect(count(loved)).toBeGreaterThan(count(neutral));
    expect(count(loved)).toBeGreaterThan(2);
  });

  it('sous-genres rejetés : beaucoup moins proposés (exploration bornée, pas interdite)', () => {
    const rejected = ['rap-melancolique', 'rap-sombre', 'rap-drill',
      'rap-cloud', 'rap-boombap', 'rap-festif', 'rap-epique'];
    const taste = tasteWith({
      dislikes: 6,
      subgenres: Object.fromEntries(rejected.map((id) => [id, -3])),
    });
    const count = (xs: ReturnType<typeof plansOf>) => xs
      .filter((x) => x.plan.sources.some((y) => rejected.includes(y.id))).length;
    expect(count(plansOf(taste))).toBeLessThan(count(plansOf(emptyTaste())) / 2);
  });

  it('ambiance rejetée : le mélange libre l’évite largement', () => {
    const taste = tasteWith({ dislikes: 4, moods: { sombre: -3, mélancolique: -3 } });
    const bad = (xs: ReturnType<typeof plansOf>) =>
      xs.filter((x) => ['sombre', 'mélancolique'].includes(x.plan.mood)).length;
    expect(bad(plansOf(taste))).toBeLessThan(bad(plansOf(emptyTaste())));
  });

  it('verrou de Lorenzo : le goût et le libre ne passent jamais devant', () => {
    const taste = tasteWith({ likes: 5, subgenres: { 'rap-cloud': 5 } });
    const { brief } = chooseAutoBrief(taste, 0, { subgenre: 'rap-sombre', intensity: 0.8 });
    expect(brief.subgenre).toBe('rap-sombre');
    expect(brief.styleLocked).toBe(true);
    expect(brief.free).toBeUndefined();
    expect(chooseAutoBrief(emptyTaste(), 0).brief.free).toBe(true);
  });
});
