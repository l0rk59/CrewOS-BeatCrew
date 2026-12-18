// Cerveau : mémoire épisodique décision → résultat, profil explicite
// corrigeable, réflexion, calibration, contexte borné.
import { describe, expect, it } from 'vitest';
import {
  applyMemoryCorrection, brainContextSummary, brainRecapLines, calibrationBySegment,
  calibrationStats,
  emptyBrainMemory, episodicLean, normalizeBrainMemoryState, parseMemoryCommand,
  recalibrateKeepProb, recordBlindChoiceEpisode, recordCorrectionEpisode, recordEpisode, reflectMemory,
  resolveOutcome, retrieveEpisodes, type BrainMemoryState,
} from '../src/integration/brain-memory';

const NOW = 1766000000000;

function memoryWithVerdicts(calmKept = true): BrainMemoryState {
  let memory = emptyBrainMemory();
  for (let i = 0; i < 16; i++) {
    const calm = i % 2 === 0;
    memory = recordEpisode(memory, {
      id: `decision-p${i}`, at: NOW - i * 86400000, kind: 'decision', projectId: `p${i}`,
      decision: `hypothèse ${calm ? 'calme' : 'forte'}`,
      features: { genre: 'trap', mood: 'sombre', energy: calm ? 0.35 : 0.85, complexity: calm ? 0.35 : 0.85, bpm: calm ? 92 : 148 },
      predicted: { keepProb: calm === calmKept ? 0.7 : 0.35, confidence: 0.6 },
      importance: 0.7,
    });
    memory = resolveOutcome(memory, { projectId: `p${i}`, liked: calm === calmKept, at: NOW - i * 86400000 + 1000 });
  }
  return memory;
}

describe('mémoire épisodique décision → résultat', () => {
  it('résout la décision par le verdict, leçon + habitudes, sans double comptage', () => {
    const memory = memoryWithVerdicts();
    expect(memory.episodes).toHaveLength(16);
    expect(memory.episodes.every((e) => e.outcome?.liked !== undefined && e.lesson)).toBe(true);
    expect(memory.habits.keeps).toBe(8);
    expect(memory.habits.discards).toBe(8);
    const again = resolveOutcome(memory, { projectId: 'p0', liked: true, at: NOW });
    expect(again.habits.keeps).toBe(8);
  });

  it('verdict sans décision préalable : épisode créé, prédiction jamais inventée', () => {
    const memory = resolveOutcome(emptyBrainMemory(), {
      projectId: 'x', liked: false, at: NOW, features: { mood: 'sombre' },
    });
    expect(memory.episodes[0]?.predicted).toBeUndefined();
    expect(calibrationStats(memory).n).toBe(0);
  });

  it('récupération pertinence + récence + importance, brouillons exclus', () => {
    let memory = memoryWithVerdicts();
    memory = recordEpisode(memory, {
      id: 'brouillon', at: NOW, kind: 'decision', decision: 'non jugé',
      features: { mood: 'sombre', energy: 0.35 }, importance: 1,
    });
    const near = retrieveEpisodes(memory, { mood: 'sombre', energy: 0.35, complexity: 0.35 }, NOW, 4);
    expect(near).toHaveLength(4);
    expect(near.some(({ episode }) => episode.id === 'brouillon')).toBe(false);
    expect(near[0]!.episode.outcome?.liked).toBe(true);
  });

  it('réflexion seulement avec évidence, penchant borné et discriminant', () => {
    const calm = memoryWithVerdicts(true);
    const reversed = memoryWithVerdicts(false);
    expect(reflectMemory(calm).some((i) => i.label === 'énergie calme' && i.keepRate > 0.8)).toBe(true);
    expect(episodicLean(calm).energy).toBeLessThan(0);
    expect(episodicLean(reversed).energy).toBeGreaterThan(0);
    expect(Math.abs(episodicLean(calm).energy)).toBeLessThanOrEqual(0.12);
    expect(reflectMemory(emptyBrainMemory())).toEqual([]);
    expect(episodicLean(emptyBrainMemory())).toEqual({ energy: 0, complexity: 0, n: 0, corrections: 0 });
  });

  it('calibration Brier/ECE/biais sur prédictions annoncées avant verdict', () => {
    const cal = calibrationStats(memoryWithVerdicts());
    expect(cal.n).toBe(16);
    expect(cal.brier).not.toBeNull();
    expect(cal.brier!).toBeLessThan(0.25); // mieux que la constante 0,5
    expect(cal.ece).not.toBeNull();
  });

  it('frontière de confiance : import corrompu borné, jamais de NaN', () => {
    const memory = normalizeBrainMemoryState({
      episodes: [{ id: 'a', decision: 'x', at: 'hier', importance: 99, predicted: { keepProb: 7, confidence: -2 } }, null, 42],
      preferences: [{ label: 'calme', polarity: 5, strength: 'fort' }],
      exclusions: ['cloches', 'cloches', ''],
      habits: { keeps: -3, verdictHours: [1, 2] },
    });
    expect(memory.episodes).toHaveLength(1);
    expect(memory.episodes[0]!.importance).toBe(1);
    expect(memory.episodes[0]!.predicted!.keepProb).toBeLessThanOrEqual(0.98);
    expect(memory.exclusions).toEqual(['cloches']);
    expect(memory.habits.verdictHours).toHaveLength(24);
    expect(normalizeBrainMemoryState('n’importe quoi').episodes).toEqual([]);
  });
});

describe('profil explicite corrigeable en phrase', () => {
  it('parse les commandes mémoire, laisse le reste au routage normal', () => {
    expect(parseMemoryCommand('je préfère les morceaux calmes')).toEqual(
      { op: 'prefer', label: 'morceaux calmes', polarity: 1 });
    expect(parseMemoryCommand('plus jamais de cloches')).toEqual(
      { op: 'exclude', label: 'cloches' });
    expect(parseMemoryCommand('oublie le dernier')).toEqual({ op: 'forget-last' });
    expect(parseMemoryCommand('oublie tout')).toEqual({ op: 'forget-all' });
    expect(parseMemoryCommand('plus sombre')).toBeNull();
    expect(parseMemoryCommand('crée un morceau')).toBeNull();
  });

  it('corrections appliquées et dites, récap + contexte bornés', () => {
    let memory = memoryWithVerdicts();
    memory = applyMemoryCorrection(memory, { op: 'prefer', label: 'calme', polarity: 1 }, NOW).state;
    memory = applyMemoryCorrection(memory, { op: 'exclude', label: 'cloches' }, NOW).state;
    const recap = brainRecapLines(memory).join('\n');
    expect(recap).toContain('Exclusions : cloches');
    expect(recap).toContain('Calibration');
    const context = brainContextSummary(memory, { mood: 'sombre', energy: 0.4 }, NOW, 300);
    expect(context.length).toBeLessThanOrEqual(300);
    expect(context).toContain('cloches');
    const forgotten = applyMemoryCorrection(memory, { op: 'forget-all' }, NOW);
    expect(forgotten.state.episodes).toEqual([]);
    expect(forgotten.line).toContain('goût appris');
  });
});

describe('calibration sur verdicts réels : bornée, anti double comptage', () => {
  it('changement d’avis : ancien verdict décompté, un seul épisode', () => {
    let memory = memoryWithVerdicts(); // p0 gardé
    expect(memory.habits.keeps).toBe(8);
    memory = resolveOutcome(memory, { projectId: 'p0', liked: false, at: NOW });
    expect(memory.habits.keeps).toBe(7);
    expect(memory.habits.discards).toBe(9);
    expect(memory.episodes.filter((e) => e.projectId === 'p0')).toHaveLength(1);
    // Re-répéter le même verdict ne recompte rien.
    const again = resolveOutcome(memory, { projectId: 'p0', liked: false, at: NOW + 1000 });
    expect(again.habits).toEqual(memory.habits);
    expect(calibrationStats(again).n).toBe(16);
  });

  it('verdict sans décision puis inversion : pas de doublon', () => {
    let memory = resolveOutcome(emptyBrainMemory(), { projectId: 'x', liked: true, at: NOW });
    memory = resolveOutcome(memory, { projectId: 'x', liked: false, at: NOW + 1000 });
    expect(memory.episodes).toHaveLength(1);
    expect(memory.habits.keeps).toBe(0);
    expect(memory.habits.discards).toBe(1);
  });

  it('retouche = signal directionnel borné, dédoublonné par projet', () => {
    let memory = emptyBrainMemory();
    memory = recordCorrectionEpisode(memory, { projectId: 'a', instruction: 'plus simple et plus calme', at: NOW });
    const once = episodicLean(memory, NOW);
    expect(once.complexity).toBeLessThan(0);
    expect(once.energy).toBeLessThan(0);
    expect(Math.abs(once.complexity)).toBeLessThanOrEqual(0.04);
    memory = recordCorrectionEpisode(memory, { projectId: 'a', instruction: 'plus simple et plus calme', at: NOW + 1000 });
    expect(memory.episodes.filter((e) => e.kind === 'correction')).toHaveLength(1);
    expect(memory.habits.corrections['plus simple']).toBe(1);
    // Aucun verdict inventé par une retouche.
    expect(calibrationStats(memory).n).toBe(0);
    expect(brainRecapLines(memory).join('\n')).toContain('retouche');
    // Instruction sans direction : rien appris, rien inventé.
    expect(recordCorrectionEpisode(memory, { projectId: 'b', instruction: 'refais le mix', at: NOW }))
      .toEqual(memory);
  });

  it('dérive du goût : les verdicts récents inverses finissent par gagner', () => {
    // Ancien goût (il y a ~6 mois, synthétique étiqueté) : calme gardé.
    // Goût récent : fort gardé, calme jeté. Le penchant doit suivre le récent.
    let memory = emptyBrainMemory();
    const add = (i: number, at: number, energy: number, liked: boolean) => {
      memory = recordEpisode(memory, {
        id: `decision-d${i}`, at, kind: 'decision', projectId: `d${i}`, decision: 'synthétique',
        features: { energy, complexity: energy }, importance: 0.7,
      });
      memory = resolveOutcome(memory, { projectId: `d${i}`, liked, at: at + 1000 });
    };
    for (let i = 0; i < 8; i++) add(i, NOW - 180 * 86400000 + i * 86400000, i % 2 ? 0.85 : 0.35, i % 2 === 0);
    for (let i = 8; i < 20; i++) add(i, NOW - (20 - i) * 86400000, i % 2 ? 0.85 : 0.35, i % 2 === 1);
    expect(episodicLean(memory, NOW).energy).toBeGreaterThan(0);
  });

  it('recalibration bornée : sous-confiance corrigée, surconfiance freinée, petit n = identité', () => {
    const under = memoryWithVerdicts(); // prédit 0,7 gardé / 0,35 jeté, déterministe
    expect(recalibrateKeepProb(under, 0.7)).toBeGreaterThan(0.7);
    expect(recalibrateKeepProb(under, 0.35)).toBeLessThan(0.35);
    expect(recalibrateKeepProb(under, 0.7)).toBeLessThanOrEqual(0.95);
    expect(recalibrateKeepProb(emptyBrainMemory(), 0.7)).toBe(0.7);
    // Surconfiant synthétique : prédit 0,9, gardé une fois sur deux.
    let over = emptyBrainMemory();
    for (let i = 0; i < 16; i++) {
      over = recordEpisode(over, {
        id: `decision-o${i}`, at: NOW - i * 86400000, kind: 'decision', projectId: `o${i}`,
        decision: 'synthétique', features: { energy: 0.5, complexity: 0.5 },
        predicted: { keepProb: 0.9, confidence: 0.9 }, importance: 0.7,
      });
      over = resolveOutcome(over, { projectId: `o${i}`, liked: i % 2 === 0, at: NOW - i * 86400000 + 1 });
    }
    expect(recalibrateKeepProb(over, 0.9)).toBeLessThan(0.75);
    expect(calibrationStats(under).logLoss).not.toBeNull();
  });

  it('contexte Qwen ancré sur le morceau ouvert (prédiction + verdict)', () => {
    const memory = memoryWithVerdicts();
    const ctx = brainContextSummary(memory, { mood: 'sombre' }, NOW, 900, 'p0');
    expect(ctx).toContain('Ce morceau');
    expect(ctx).toContain('garde prédite avant écoute 70 %');
    expect(ctx).toContain('verdict de Lorenzo : gardé');
    expect(ctx.length).toBeLessThanOrEqual(900);
  });
});

describe('calibration suite : anti-fuite, segments, consolidation', () => {
  it('prédiction datée après le verdict = fuite exclue de la calibration', () => {
    let memory = memoryWithVerdicts();
    const before = calibrationStats(memory).n;
    memory = recordEpisode(memory, {
      id: 'decision-fuite', at: NOW, kind: 'decision', projectId: 'fuite',
      decision: 'import suspect', features: { mood: 'sombre' }, importance: 0.7,
      predicted: { keepProb: 0.99, confidence: 0.9, at: NOW + 100000 },
    });
    memory = resolveOutcome(memory, { projectId: 'fuite', liked: true, at: NOW + 1000 });
    expect(calibrationStats(memory).n).toBe(before);
  });

  it('biais de segment opposé au global : recalibration segmentée sépare', () => {
    // Synthétique étiqueté : sombre prédit 0,5 mais toujours gardé,
    // joyeux prédit 0,5 mais toujours jeté. Global ~parfait, segments faux.
    let memory = emptyBrainMemory();
    for (let i = 0; i < 24; i++) {
      const sombre = i % 2 === 0;
      memory = recordEpisode(memory, {
        id: `decision-seg${i}`, at: NOW - i * 86400000, kind: 'decision', projectId: `seg${i}`,
        decision: 'synthétique segment', importance: 0.7,
        features: { mood: sombre ? 'sombre' : 'joyeux', energy: 0.5, complexity: 0.5 },
        predicted: { keepProb: 0.5, confidence: 0.5 },
      });
      memory = resolveOutcome(memory, {
        projectId: `seg${i}`, liked: sombre, at: NOW - i * 86400000 + 1,
      });
    }
    expect(Math.abs(calibrationStats(memory).bias!)).toBeLessThan(0.05);
    const segs = calibrationBySegment(memory);
    expect(segs).toHaveLength(2);
    expect(Math.abs(segs[0]!.bias)).toBeGreaterThan(0.4);
    expect(recalibrateKeepProb(memory, 0.5, { mood: 'sombre' })).toBeGreaterThan(0.58);
    expect(recalibrateKeepProb(memory, 0.5, { mood: 'joyeux' })).toBeLessThan(0.42);
    expect(brainRecapLines(memory).join('\n')).toContain('par segment');
  });

  it('consolidation au plafond : calibration préservée en archive', () => {
    let memory = emptyBrainMemory();
    for (let i = 0; i < 430; i++) {
      memory = recordEpisode(memory, {
        id: `decision-cap${i}`, at: NOW + i * 1000, kind: 'decision', projectId: `cap${i}`,
        decision: 'synthétique plafond', importance: 0.5,
        features: { energy: 0.5, complexity: 0.5 },
        predicted: { keepProb: 0.7, confidence: 0.5 },
      });
      memory = resolveOutcome(memory, { projectId: `cap${i}`, liked: i % 2 === 0, at: NOW + i * 1000 + 1 });
    }
    expect(memory.episodes.length).toBeLessThanOrEqual(400);
    const cal = calibrationStats(memory);
    expect(cal.n).toBe(430);
    expect(cal.archived).toBeGreaterThan(0);
    expect(cal.brier).not.toBeNull();
  });

  it('oublie le dernier : habitudes décomptées, pas de fantôme', () => {
    let memory = resolveOutcome(emptyBrainMemory(), { projectId: 'x', liked: true, at: NOW });
    expect(memory.habits.keeps).toBe(1);
    memory = applyMemoryCorrection(memory, { op: 'forget-last' }, NOW).state;
    expect(memory.episodes).toEqual([]);
    expect(memory.habits.keeps).toBe(0);
    expect(memory.habits.verdictHours.reduce((a, v) => a + v, 0)).toBe(0);
  });

  it('import : ids dupliqués dédoublonnés, snapshot borné', () => {
    const memory = normalizeBrainMemoryState({
      episodes: [
        { id: 'a', decision: 'vieux', at: 1, importance: 0.5 },
        { id: 'a', decision: 'récent', at: 2, importance: 0.5,
          deliberation: { chosen: 'gout', votes: [{ agent: 'critic', hypothesisId: 'gout', score: 5 }] } },
      ],
    });
    expect(memory.episodes).toHaveLength(1);
    expect(memory.episodes[0]!.decision).toBe('récent');
    expect(memory.episodes[0]!.deliberation!.votes[0]!.score).toBe(1);
  });
});

describe('cerveau suite 3 : bimodal, négations, choix aveugle', () => {
  const bimodalMemory = () => {
    let memory = emptyBrainMemory();
    const points: Array<[number, boolean]> = [];
    for (let i = 0; i < 6; i++) points.push([0.3, true], [0.85, true], [0.58, false]);
    points.forEach(([energy, liked], i) => {
      memory = recordEpisode(memory, {
        id: `decision-b${i}`, at: NOW - i * 86400000, kind: 'decision', projectId: `b${i}`,
        decision: 'synthétique bimodal', importance: 0.7,
        features: { mood: 'sombre', energy, complexity: energy },
      });
      memory = resolveOutcome(memory, { projectId: `b${i}`, liked, at: NOW - i * 86400000 + 1 });
    });
    return memory;
  };

  it('goût bimodal synthétique : deux modes gardés, pas le milieu rejeté', () => {
    const lean = episodicLean(bimodalMemory(), NOW);
    expect(lean.modes).toHaveLength(2);
    expect(lean.modes![0]!.energy).toBeCloseTo(0.3, 1);
    expect(lean.modes![1]!.energy).toBeCloseTo(0.85, 1);
    // Le centroïde tombe au milieu jeté : il ne doit pas être la cible.
    expect(lean.target!.energy).toBeGreaterThan(0.45);
    expect(brainRecapLines(bimodalMemory()).join('\n')).toContain('Deux zones gardées');
    // Goût linéaire : aucun mode inventé.
    expect(episodicLean(memoryWithVerdicts(true), NOW).modes).toBeUndefined();
  });

  it('retouche niée/antonyme : jamais apprise à l’envers', () => {
    const refused = recordCorrectionEpisode(emptyBrainMemory(),
      { projectId: 'a', instruction: 'pas plus simple, garde la densité', at: NOW });
    expect(refused.episodes).toEqual([]);
    const lessEnergy = recordCorrectionEpisode(emptyBrainMemory(),
      { projectId: 'a', instruction: 'moins énergique', at: NOW });
    expect(lessEnergy.episodes[0]!.correction!.energy).toBeLessThan(0);
    const tooLoaded = recordCorrectionEpisode(emptyBrainMemory(),
      { projectId: 'a', instruction: 'trop chargé', at: NOW });
    expect(tooLoaded.episodes[0]!.correction!.complexity).toBeLessThan(0);
  });

  it('choix aveugle : signal comparatif borné, dédoublonné, sans verdict inventé', () => {
    const input = {
      id: 'p@2-1', at: NOW,
      winner: { energy: 0.35, complexity: 0.4 },
      loser: { energy: 0.8, complexity: 0.75 },
    };
    let memory = recordBlindChoiceEpisode(emptyBrainMemory(), input);
    expect(memory.episodes).toHaveLength(1);
    expect(memory.episodes[0]!.correction!.energy).toBeLessThan(0);
    expect(memory.episodes[0]!.outcome).toBeUndefined();
    memory = recordBlindChoiceEpisode(memory, input);
    expect(memory.episodes).toHaveLength(1);
    expect(memory.habits.corrections['choix aveugle']).toBe(1);
    // Versions quasi identiques : rien appris, rien inventé.
    expect(recordBlindChoiceEpisode(emptyBrainMemory(), {
      ...input, winner: { energy: 0.5, complexity: 0.5 }, loser: { energy: 0.51, complexity: 0.5 },
    }).episodes).toEqual([]);
  });
});
