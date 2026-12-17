// Point 6 : cours intégrés depuis le journal réel — rien de fabriqué.
import { describe, expect, it } from 'vitest';
import { newProject } from '../src/core/project';
import type { AgentEvent } from '../src/agents/types';
import { buildLessons, lessonsEmptyMessage, lessonsToMarkdown } from '../src/integration/lessons';

const ev = (agent: AgentEvent['agent'], text: string, detail?: string): AgentEvent =>
  ({ id: Math.random(), agent, kind: 'done', text, detail, time: 1 });

describe('cours intégrés (point 6)', () => {
  it('sans journal ni métadonnées : aucune leçon fabriquée, message honnête', () => {
    const p = newProject('Vide');
    expect(buildLessons(p, [])).toEqual([]);
    expect(lessonsEmptyMessage(p, [])).toContain('ni journal');
  });

  it('leçon par agent depuis le journal, citation exacte de la source', () => {
    const p = newProject('Test');
    const log = [
      ev('harmony', 'Grille posée : i – VI – III – VII en Fa mineur.', 'voicings ouverts, rythme harmonique 1 accord/mesure'),
      ev('drums', 'Groove trap : kick syncopé, rolls de hats en 32es.'),
      ev('drums', 'court'),
    ];
    const lessons = buildLessons(p, log);
    const harmony = lessons.find((l) => l.agent === 'harmony')!;
    expect(harmony.source).toBe('journal');
    expect(harmony.what).toContain('i – VI');
    expect(harmony.evidence).toContain('voicings ouverts');
    expect(harmony.why.length).toBeGreaterThan(40);
    expect(harmony.tryIt?.action).toBe('harmony');
    // l'événement le plus informatif gagne pour drums
    const drums = lessons.find((l) => l.agent === 'drums')!;
    expect(drums.what).toContain('rolls de hats');
  });

  it('métadonnées réelles : vision, progression, scores, tournoi, monde', () => {
    const p = newProject('Riche');
    p.crew = {
      energy: 0.6, complexity: 0.5, seed: 1, structure: 'song', progression: 'i bVI iv V',
      vision: {
        lane: 'Trap mélodique', color: ['sombre', 'aérien'], signature: 'cloche lointaine',
        palette: {}, feel: { family: 'laid-back', pocket: 0.5, loose: 0.3, dynamics: 0.5, realGrooves: 3, realFills: 1 },
        harmonicRhythm: 1, plan: ['Intro', 'Refrain'], notes: ['Garder l’espace.'],
      },
      review: { groove: 82, espace: 54 },
      tournament: {
        candidates: 3, winnerSeed: 'abc', winnerGlobal: 78, stopReason: 'seuil atteint',
        budgetMs: 3000, elapsedMs: 900,
        rounds: [{ round: 1, seed: 'abc', global: 78, weakestRole: 'bass', action: 'réparer basse', accepted: true }],
      },
      worldDeep: {
        blueprintId: 'x', name: 'Soleá', culture: 'flamenco', scaleName: 'phrygien',
        scaleCents: [0, 100], rhythmName: 'compás 12', cycleSteps: 48, stepsPerBar: 12,
        accents: [3, 6], microtonalNotes: 0, scores: {}, explanations: ['Accents sur 3-6-8-10-12.'],
        risks: [], avoid: ['cliché carte postale'],
      },
    };
    p.sections = [
      { id: 's1', name: 'Intro', patternId: p.patterns[0]!.id, bars: 4 },
      { id: 's2', name: 'Refrain', patternId: p.patterns[0]!.id, bars: 8 },
    ] as typeof p.sections;
    const lessons = buildLessons(p, []);
    const ids = lessons.map((l) => l.id);
    expect(ids).toContain('projet-vision');
    expect(ids).toContain('projet-harmonie');
    expect(ids).toContain('projet-ecoute');
    expect(ids).toContain('projet-tournoi');
    expect(ids).toContain('projet-monde');
    expect(ids).toContain('projet-structure');
    const ecoute = lessons.find((l) => l.id === 'projet-ecoute')!;
    expect(ecoute.what).toContain('groove (82/100)');
    expect(ecoute.what).toContain('espace (54/100)');
    const monde = lessons.find((l) => l.id === 'projet-monde')!;
    expect(monde.evidence).toContain('cliché carte postale');
    const md = lessonsToMarkdown(p, lessons);
    expect(md).toContain('# Cours BeatCrew');
    expect(md).toContain('Source (projet)');
  });
});
