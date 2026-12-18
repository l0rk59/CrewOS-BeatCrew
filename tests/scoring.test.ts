// ScoreCard v1 + suite d'évaluation : discrimination (mutants), déterminisme,
// couverture honnête (null ≠ 0/100 inventé), monde jugé sur son blueprint.

import { beforeAll, describe, expect, it } from 'vitest';
import { produceBeat } from '../src/agents/producer';
import { SampleStore } from '../src/audio/samples';
import {
  AGENT_IDS, SCORING_VERSION, audioEvidenceFromMaster, bandScore, scoreProject,
} from '../src/agents/music/scoring';
import type { Project } from '../src/core/types';
import {
  EVAL_SUITE_VERSION, MUTANTS, applyMutant, evalBriefs,
} from '../scripts/eval/briefs';
import { baselineDeltas, percentile, stats, type EvalReport } from '../scripts/eval/harness';

const ctx = () => ({ log: () => {}, samples: new SampleStore() });

let trap: Project;
let world: Project;

beforeAll(async () => {
  trap = await produceBeat(
    { genre: 'trap', mood: 'sombre', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 11 },
    ctx(),
  );
  world = await produceBeat(
    {
      genre: 'trap', mood: '', structure: 'song', sampling: 'off',
      complexity: 0.6, energy: 0.6, seed: 44, worldBlueprintId: 'flamenco-celtique-balkan',
    },
    ctx(),
  );
});

describe('bandScore : distance à une bande cible, sans saturation', () => {
  it('centre > bord > hors bande, de façon continue', () => {
    const centre = bandScore(0.5, 0.3, 0.7, 0.3);
    const bord = bandScore(0.7, 0.3, 0.7, 0.3);
    const dehors = bandScore(0.9, 0.3, 0.7, 0.3);
    const loin = bandScore(1.4, 0.3, 0.7, 0.3);
    expect(centre).toBe(100);
    expect(bord).toBeLessThan(centre);
    expect(bord).toBeGreaterThan(70);
    expect(bord).toBeLessThan(90); // bord de bande = acceptable, pas excellent
    expect(dehors).toBeLessThan(bord);
    expect(loin).toBeLessThan(dehors);
    expect(loin).toBeGreaterThanOrEqual(0);
  });

  it('« plus » n’est pas toujours « mieux » (densité, répétition…)', () => {
    expect(bandScore(4, 2, 6, 2)).toBeGreaterThan(bandScore(14, 2, 6, 2, 4));
    expect(bandScore(4, 2, 6, 2)).toBeGreaterThan(bandScore(0, 2, 6, 1.2));
  });
});

describe('ScoreCard : structure et honnêteté', () => {
  it('12 rôles, score global, couverture, confiance, hard gates, provenance', () => {
    const card = scoreProject(trap);
    expect(card.version).toBe(SCORING_VERSION);
    expect(Object.keys(card.roles).sort()).toEqual([...AGENT_IDS].sort());
    expect(card.global).not.toBeNull();
    expect(card.global!).toBeGreaterThan(50);
    expect(card.global!).toBeLessThan(100);
    expect(card.coverage).toBeGreaterThan(0.5);
    expect(card.coverage).toBeLessThan(1);
    expect(card.confidence).toBeLessThanOrEqual(card.coverage);
    expect(card.hardGates.length).toBeGreaterThanOrEqual(5);
    expect(card.provenance.evidence).toBe('notes');
    expect(card.provenance.notesCounted).toBeGreaterThan(0);
    for (const agent of AGENT_IDS) {
      const role = card.roles[agent];
      expect(role.metrics.length).toBeGreaterThan(0);
      if (role.score !== null) {
        expect(role.score).toBeGreaterThanOrEqual(0);
        expect(role.score).toBeLessThan(100);
      }
      for (const m of role.metrics) {
        // jamais de score sans valeur mesurée, jamais de valeur sans score
        expect(m.score === null).toBe(m.value === null);
      }
    }
  });

  it('sans rapport audio, mix/master valent null (pas un 0 ni un 100 inventé)', () => {
    const card = scoreProject(trap);
    for (const agent of ['mix', 'master'] as const) {
      expect(card.roles[agent].score).toBeNull();
      expect(card.roles[agent].status).toBe('missing');
      expect(card.roles[agent].coverage).toBe(0);
      expect(card.roles[agent].metrics.every((m) => m.score === null && m.applicable)).toBe(true);
    }
    const clipping = card.hardGates.find((g) => g.id === 'clipping');
    expect(clipping?.passed).toBeNull();
  });

  it('digger sans sample : non applicable, exclu de la couverture (pas un échec)', () => {
    const card = scoreProject(trap);
    expect(card.roles.digger.status).toBe('not-applicable');
    expect(card.roles.digger.score).toBeNull();
    expect(card.roles.digger.metrics.every((m) => !m.applicable)).toBe(true);
  });

  it('avec un rapport audio mesuré, mix/master sont notés et la couverture monte', () => {
    const sansAudio = scoreProject(trap);
    const avecAudio = scoreProject(trap, {
      audio: audioEvidenceFromMaster(
        { project: trap, lines: [], lufs: -9.8, target: -9.5 },
        {
          truePeakDb: -1.2, psrDb: 8.4, lra: 4.5, width: 0.05, lowWidth: 0.01,
          tonalGapsDb: { sub: 0.8, lowMid: -0.5, presence: 1.1, high: -0.9 },
          trackLufs: { kick: -8, bass: -9.5, snare: -10.5, hat: -18, melody: -14.5 },
        },
      ),
    });
    expect(avecAudio.roles.mix.score).not.toBeNull();
    expect(avecAudio.roles.master.score).not.toBeNull();
    expect(avecAudio.coverage).toBeGreaterThan(sansAudio.coverage);
    expect(avecAudio.confidence).toBeGreaterThan(sansAudio.confidence);
    expect(avecAudio.provenance.evidence).toBe('notes+audio');
    expect(avecAudio.hardGates.find((g) => g.id === 'clipping')?.passed).toBe(true);
  });

  it('rapport audio partiel : les champs absents restent null', () => {
    const card = scoreProject(trap, {
      audio: { source: 'test partiel', lufs: -10, targetLufs: -9.5 },
    });
    expect(card.roles.master.score).not.toBeNull();
    expect(card.roles.master.coverage).toBeLessThan(1);
    expect(card.roles.mix.score).toBeNull();
  });

  it('sans grille d’accords, le fit harmonique devient null et la couverture baisse', () => {
    const sansGrille: Project = JSON.parse(JSON.stringify(trap)) as Project;
    sansGrille.chords = {};
    const avant = scoreProject(trap);
    const apres = scoreProject(sansGrille);
    const fit = apres.roles.harmony.metrics.find((m) => m.id === 'fit');
    expect(fit?.value).toBeNull();
    expect(fit?.score).toBeNull();
    expect(apres.coverage).toBeLessThan(avant.coverage);
  });

  it('déterministe : mêmes notes, même ScoreCard', () => {
    expect(scoreProject(trap)).toEqual(scoreProject(trap));
    expect(scoreProject(world)).toEqual(scoreProject(world));
  });
});

describe('mutants dégradés : le rôle visé perd des points', () => {
  it('mélodie mélangée → mélodie (et harmonie) en baisse nette', () => {
    const avant = scoreProject(trap);
    const apres = scoreProject(applyMutant(trap, 'melodie-melangee'));
    expect(apres.roles.melody.score!).toBeLessThan(avant.roles.melody.score! - 5);
    expect(apres.roles.harmony.score!).toBeLessThan(avant.roles.harmony.score!);
    expect(apres.global!).toBeLessThan(avant.global!);
  });

  it('basse retirée → basse effondrée, hard gate en échec', () => {
    const avant = scoreProject(trap);
    const apres = scoreProject(applyMutant(trap, 'basse-retiree'));
    expect(apres.roles.bass.score!).toBeLessThan(avant.roles.bass.score! - 30);
    expect(apres.hardGates.find((g) => g.id === 'basse-presente')?.passed).toBe(false);
    expect(apres.global!).toBeLessThan(avant.global! - 5);
  });

  it('densité effondrée → arrangeur et batterie en baisse', () => {
    const avant = scoreProject(trap);
    const apres = scoreProject(applyMutant(trap, 'densite-effondree'));
    expect(apres.roles.arranger.score!).toBeLessThan(avant.roles.arranger.score! - 5);
    expect(apres.roles.drums.score!).toBeLessThan(avant.roles.drums.score! - 10);
    expect(apres.confidence).toBeLessThan(avant.confidence);
  });

  it('cycle monde cassé → batterie effondrée, hard gate cycle en échec', () => {
    const avant = scoreProject(world);
    const apres = scoreProject(applyMutant(world, 'cycle-casse'));
    expect(apres.roles.drums.score!).toBeLessThan(avant.roles.drums.score! - 15);
    expect(apres.hardGates.find((g) => g.id === 'cycle-intact')?.passed).toBe(false);
  });

  it('les mutants sont déterministes et ne modifient pas l’original', () => {
    const copie = JSON.stringify(trap);
    const a = applyMutant(trap, 'melodie-melangee');
    const b = applyMutant(trap, 'melodie-melangee');
    expect(a).toEqual(b);
    expect(JSON.stringify(trap)).toBe(copie);
  });
});

describe('musique du monde : jugée sur son blueprint, jamais en hip-hop', () => {
  it('harmonie en cents, pas de valence de genre, fidélité au cycle mesurée', () => {
    const card = scoreProject(world);
    expect(card.provenance.worldBlueprintId).toBe('flamenco-celtique-balkan');
    const cents = card.roles.harmony.metrics.find((m) => m.id === 'cents');
    expect(cents?.score).not.toBeNull();
    expect(cents?.source).toContain('blueprint');
    const valence = card.roles.director.metrics.find((m) => m.id === 'valence');
    expect(valence?.applicable).toBe(false);
    const cycle = card.roles.drums.metrics.find((m) => m.id === 'cycle');
    expect(cycle?.value).toBeGreaterThan(0.8);
    expect(card.hardGates.find((g) => g.id === 'cycle-intact')?.passed).toBe(true);
    // la basse monde suit le cycle, aucun lock kick exigé
    expect(card.roles.bass.metrics.some((m) => m.id === 'lock')).toBe(false);
    expect(card.roles.bass.metrics.some((m) => m.id === 'cycle')).toBe(true);
  });
});

describe('suite d’évaluation versionnée', () => {
  it('genres, blueprints, 33 sous-genres, fusions, goût simulé, cas limites, ids uniques', () => {
    const briefs = evalBriefs();
    expect(EVAL_SUITE_VERSION).toBe('eval-notes-v5');
    expect(briefs.filter((b) => b.group === 'genre')).toHaveLength(60);
    expect(briefs.filter((b) => b.group === 'world')).toHaveLength(48);
    expect(briefs.filter((b) => b.group === 'subgenre')).toHaveLength(66);
    expect(new Set(briefs.filter((b) => b.group === 'subgenre').map((b) => b.brief.subgenre)).size).toBe(33);
    expect(briefs.filter((b) => b.group === 'fusion')).toHaveLength(28);
    expect(briefs.filter((b) => b.group === 'taste')).toHaveLength(8);
    expect(briefs.filter((b) => b.group === 'taste').every((b) => b.brief.taste)).toBe(true);
    expect(briefs.filter((b) => b.group === 'libre')).toHaveLength(12);
    expect(briefs.filter((b) => b.group === 'libre').every((b) => b.brief.free && b.brief.genre === '')).toBe(true);
    expect(briefs.filter((b) => b.group === 'edge').length).toBeGreaterThanOrEqual(10);
    expect(new Set(briefs.map((b) => b.id)).size).toBe(briefs.length);
    expect(new Set(briefs.filter((b) => b.group === 'genre').map((b) => b.brief.genre)).size).toBe(15);
    expect(new Set(briefs.filter((b) => b.group === 'world').map((b) => b.brief.worldBlueprintId)).size).toBe(16);
    for (const b of briefs) expect(b.brief.seed).toBeDefined();
    expect(MUTANTS.map((m) => m.id)).toEqual([
      'melodie-melangee', 'basse-retiree', 'cycle-casse', 'densite-effondree',
      'accords-retires', 'melodie-quantifiee', 'harmonie-transposee',
      'velocites-aplaties', 'sections-aplaties', 'bpm-decoupe',
      'break-vide', 'surcharge-couches', 'melodie-monotone',
      'mitraillette-melodie', 'polyphonie-impossible', 'registre-injouable',
      'sans-respiration', 'basse-transposee', 'contre-transposee',
      'dynamique-inversee',
    ]);
  });

  it('statistiques : médiane, p10, nulls comptés à part', () => {
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2.5);
    const s = stats([10, 20, null, 30, 40]);
    expect(s.n).toBe(4);
    expect(s.nulls).toBe(1);
    expect(s.median).toBe(25);
    expect(s.p10).toBe(13);
    expect(stats([null]).median).toBeNull();
  });

  it('deltas appariés vs baseline, brief par brief', () => {
    const row = (id: string, global: number) => ({
      id, group: 'genre' as const, label: id, genre: 'trap', worldBlueprintId: null,
      seed: 11, global, coverage: 0.8, confidence: 0.7,
      roles: Object.fromEntries(AGENT_IDS.map((a) => [a, global])) as Record<(typeof AGENT_IDS)[number], number>,
      hardGateFailures: [],
    });
    const base = { rows: [row('a', 80), row('b', 90)] } as unknown as EvalReport;
    const next = { rows: [row('a', 85), row('b', 88), row('c', 70)] } as unknown as EvalReport;
    const deltas = baselineDeltas(next, base);
    expect(deltas.comparedBriefs).toBe(2);
    expect(deltas.global.median).toBe(1.5);
    expect(deltas.byRole.melody.median).toBe(1.5);
  });
});
