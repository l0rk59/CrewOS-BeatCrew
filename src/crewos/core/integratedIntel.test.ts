import { describe, expect, it } from 'vitest';
import {
  PERFORMANCE_BUDGETS, TinyNaiveBayes, applyDistilledRules, buildLexicalIndex,
  deserializeIndex, distillCloudAnswer, generateMusicCandidates, hashEmbedding,
  integratedAnswer, learnPreferenceModel, measurePerformance, nextPreferenceQuestion,
  parseBrief, planIntelligentMission, precomputeIncremental, runIntegratedBenchmarks,
  runtimePlan, searchLexical, searchWorkspaceIntel, serializeIndex,
  symbolicMusicAdvice, updateIndexIncremental,
} from './integratedIntel';
import { createInitialState } from './workspace';

describe('intelligence intégrée v2', () => {
  it('comprend genre, mood, BPM, tonalité, négations, référence et objectif', () => {
    const brief = parseBrief('beat rap français mélancolique comme So La Lune, 140 BPM, La mineur, pad et 808, sans sample ni piano, pour release');
    expect(brief.genres).toContain('rap français');
    expect(brief.moods).toContain('mélancolique');
    expect(brief.bpm).toBe(140);
    expect(brief.musicalKey).toBe('La mineur');
    expect(brief.avoided).toContain('sample');
    expect(brief.avoided).toContain('piano');
    expect(brief.objectives).toContain('release');
    expect(brief.references[0]?.warning).toContain('ne pas copier');
    expect(brief.confidence).toBeGreaterThan(0.7);
  });

  it('génère des candidats musicaux scorés et déterministes', () => {
    const state = createInitialState();
    const a = generateMusicCandidates(state, 'drill sombre 142 BPM 808 glissante sans piano', { count: 16 });
    const b = generateMusicCandidates(state, 'drill sombre 142 BPM 808 glissante sans piano', { count: 16 });
    expect(a.candidates[0]?.bpm).toBe(142);
    expect(a.candidates[0]?.chords).toHaveLength(4);
    expect(a.candidates[0]?.melody.length).toBeGreaterThan(8);
    expect(a.candidates[0]?.bass.some((n) => n.glide)).toBe(true);
    expect(a.candidates[0]?.scores.total).toBe(b.candidates[0]?.scores.total);
    expect(a.candidates[0]?.arrangement.length).toBeGreaterThanOrEqual(5);
  });

  it('apprend préférences contextuelles et pose une question utile', () => {
    const state = createInitialState();
    state.learning.taste = { 'pad mélancolique': 5, '808 glissante': 4, drill: 3 };
    state.learning.feedback = [{ id: 'f1', targetKind: 'suggestion', targetId: 'x', useful: true, note: 'pad mélancolique excellent', createdAt: 1 }];
    const model = learnPreferenceModel(state);
    expect(model.evidence).toBeGreaterThan(3);
    expect(model.explain(['pad mélancolique'], parseBrief('rap mélancolique')).score).toBeGreaterThan(0);
    const question = nextPreferenceQuestion(state, 'rap mélancolique');
    expect(question.options).toHaveLength(2);
    expect(question.expectedInformation).toBeGreaterThan(0);
  });

  it('RAG synonymes, graphe, index persistant incrémental et déduplication', () => {
    const index = buildLexicalIndex([
      { id: '1', title: 'Pad nocturne', text: 'nappe triste rap français', updatedAt: 1, links: ['2'] },
      { id: '2', title: 'Idée liée', text: 'projet nuit', updatedAt: 1 },
      { id: 'dup', title: 'Pad nocturne', text: 'nappe triste rap français', updatedAt: 2 },
    ]);
    expect(index.docs.size).toBe(2);
    expect(searchLexical(index, 'pad mélancolique')[0]?.doc.id).toBe('1');
    const restored = deserializeIndex(serializeIndex(index));
    const updated = updateIndexIncremental(restored, [
      { id: '3', title: '808 drill', text: 'basse glissante', updatedAt: 3 },
    ]);
    expect(updated.changed).toBe(1);
    expect(searchWorkspaceIntel(createInitialState(), 'nappe triste 92 bpm').length).toBeGreaterThan(0);
  });

  it('planifie valeur/coût/risque avec garde-fous et itérations bornées', () => {
    const plan = planIntelligentMission(createInitialState(), 'release monétisée rap mélancolique avec sample libre');
    expect(plan.steps.length).toBeGreaterThanOrEqual(10);
    expect(plan.steps.find((s) => s.id === 'rights')?.value).toBeGreaterThan(0.9);
    expect(plan.steps.find((s) => s.id === 'sensitive')?.approvalRequired).toBe(true);
    expect(plan.iterationPolicy.maxIterations).toBeLessThanOrEqual(3);
    expect(plan.estimated.cloudCalls).toBe(0);
  });

  it('distille le cloud en règles récupérables, pas seulement en cache', () => {
    const entry = distillCloudAnswer('drill sombre', 'Si le brief est drill, accorde la 808 à la tonique. Évite les pads trop larges. Par exemple garde le grave en mono.');
    expect(entry.rules?.length).toBeGreaterThanOrEqual(2);
    expect(entry.examples?.length).toBeGreaterThanOrEqual(1);
    expect(applyDistilledRules([entry], 'drill sombre 808').length).toBeGreaterThan(0);
  });

  it('répond avec confiance, pourquoi, limites et recommandation cloud honnête', () => {
    const measured = measurePerformance(
      () => integratedAnswer(createInitialState(), 'cloud rap rêveur 128 BPM pad arpège pour sync'),
      1000,
    );
    expect(measured.result.answer).toContain('128 BPM');
    expect(measured.result.confidence).toBeGreaterThan(0.45);
    expect(measured.result.why.length).toBeGreaterThan(0);
    expect(measured.result.limits.join(' ')).toContain('pas de génération audio');
    expect(measured.result.budgets.externalModelsRequired).toBe(false);
    expect(hashEmbedding('pad mélancolique')).toHaveLength(64);
    expect(symbolicMusicAdvice(createInitialState(), 'drill').candidate.scores.total).toBeGreaterThan(0.4);
  });

  it('benchmarks réels intégrés sur tâches Lorenzo', () => {
    const bench = runIntegratedBenchmarks(createInitialState());
    expect(bench.summary.total).toBe(9);
    expect(bench.summary.passed).toBeGreaterThanOrEqual(8);
    // Latence rapportée, pas assertée : sous charge CI elle varie sans rapport
    // avec la qualité (audit intermittence round 2). Borne grossière anti-blocage.
    expect(bench.summary.maxLatencyMs).toBeLessThan(30000);
    expect(bench.cases.every((c) => c.estimatedRamMb <= PERFORMANCE_BUDGETS.ramMbTarget)).toBe(true);
  });

  it('classifieur, précalcul et runtime sans modèle externe requis', () => {
    const clf = new TinyNaiveBayes();
    clf.train('pad sombre mélancolique', 'cloud');
    clf.train('808 glissante drill', 'drill');
    expect(clf.predict('808 drill').label).toBe('drill');
    expect(precomputeIncremental(createInitialState()).totalDocs).toBeGreaterThan(0);
    const plan = runtimePlan({ webGpu: false, wasm: true, batteryLevel: 0.1, charging: false });
    expect(plan.defaultEngine).toContain('THE Brain intégré');
    expect(plan.externalModels).toContain('jamais requises');
    expect(plan.acceleration).toContain('CPU léger');
  });

  it('évidence externe réelle : feedback CrewOS + QC MixCheck + similarité idées locales', () => {
    const state = createInitialState();
    state.learning.feedback = [
      { id: 'f1', targetKind: 'idea', targetId: state.ideas[0]!.id, useful: true, createdAt: 1 },
      { id: 'f2', targetKind: 'idea', targetId: state.ideas[0]!.id, useful: true, createdAt: 2 },
      { id: 'f3', targetKind: 'idea', targetId: state.ideas[1]!.id, useful: false, createdAt: 3 },
    ];
    state.mixChecks = [{
      id: 'mc1', collection: 'mixChecks', title: 'Mix mesuré', status: 'prêt',
      notes: '', tags: [], linkedIds: [], data: { score: 84 },
      sourceApp: 'mixcheck', createdAt: 1, updatedAt: 2,
    }];
    const { candidates } = generateMusicCandidates(state, 'maqâm bayati oud darbuka', { count: 4 });
    const evidence = candidates[0]!.deep!.evidence.join(' ; ');
    expect(evidence).toMatch(/feedback utilisateur agrégé 0\.60/);
    expect(evidence).toMatch(/QC audio mesuré 0\.84/);
    expect(evidence).toMatch(/similarité référence mesurée/);
    expect(evidence).toMatch(/3 feedback\(s\) CrewOS \(2 utiles\)/);
    expect(evidence).toMatch(/1 MixCheck\(s\) mesuré\(s\)/);
    expect(evidence).toMatch(/idée\(s\)\/progression\(s\) locale\(s\)/);
    expect(candidates[0]!.deep!.scoreConfidence).toBeGreaterThan(0.8);
  });

  it('sans feedback ni MixCheck : aucune évidence feedback/QC fabriquée', () => {
    const state = createInitialState();
    state.ideas = [];
    const { candidates } = generateMusicCandidates(state, 'raga tala tabla', { count: 4 });
    const evidence = candidates[0]!.deep!.evidence.join(' ; ');
    expect(evidence).not.toMatch(/feedback utilisateur|QC audio|similarité référence/);
    expect(candidates[0]!.explanations.join(' ')).toMatch(/aucune évidence externe/);
  });
});
