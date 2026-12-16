import { describe, expect, it } from 'vitest';
import {
  brainMemories, brainStateSummary, brainThink, crossoverCandidates,
  exportBrainMemory, mutateCandidate, perceive, worldModel,
} from './theBrain';
import { generateMusicCandidates } from './integratedIntel';
import { createInitialState } from './workspace';

describe('THE Brain CrewOS', () => {
  it('perçoit texte, audio, MIDI, projets, goût, ressources et appareil', () => {
    const state = createInitialState();
    const perception = perceive(state, 'drill sombre 142 BPM', {
      batteryLevel: 0.15, charging: false, thermal: 'chaud', midiNotes: [57, 60],
      audioFeatures: { bpm: 142, peakDb: -1, correlation: 0.7 },
    });
    expect(perception.text.brief.genres).toContain('drill');
    expect(perception.midi.notes).toEqual([57, 60]);
    expect(perception.device.energyMode).toBe('éco strict');
    expect(perception.spotifyTaste.policy).toContain('aucun audio Spotify');
  });

  it('mémoires séparées, provenance, consolidation et oubli contrôlé', () => {
    const state = createInitialState();
    state.learning.feedback = [{ id: 'f', targetKind: 'suggestion', targetId: 'x', useful: true, note: 'pad', createdAt: 1 }];
    const memories = brainMemories(state);
    expect(memories.semanticGraph.documents).toBeGreaterThan(10);
    expect(memories.tasteSignature.evidence).toBeGreaterThan(0);
    expect(memories.forgetting.policy).toContain('aucune suppression autonome');
    expect(exportBrainMemory(state).format).toBe('crewos-the-brain-memory');
  });

  it('modèle du monde studio avec objectifs, contraintes et risques', () => {
    const world = worldModel(createInitialState());
    expect(world.projects.length).toBeGreaterThan(0);
    expect(world.objectives.length).toBeGreaterThan(0);
    expect(world.constraints.join(' ')).toContain('PC faible');
    expect(world.moduleState.storageTiers).toHaveLength(3);
  });

  it('mutations et croisements créatifs contrôlés', () => {
    const generated = generateMusicCandidates(createInitialState(), 'cloud rap mélancolique pad', { count: 8 });
    const mutated = mutateCandidate(generated.candidates[0]!, 'rythme');
    const crossed = crossoverCandidates(generated.candidates[0]!, generated.candidates[1]!);
    expect(mutated.features).toContain('mutation rythme');
    expect(crossed.features).toContain('croisement contrôlé');
    expect(crossed.scores.total).toBeGreaterThan(0.4);
  });

  it('cycle complet perception → raisonnement → créativité → critique → action → méta', () => {
    const thought = brainThink(
      createInitialState(),
      'beat rap français mélancolique 140 BPM pad 808 sans sample pour release',
      { autonomy: 'autonome studio', online: true, cloudBudget: 2, batteryLevel: 0.8 },
    );
    expect(thought.trace).toHaveLength(8);
    expect(thought.creativity.candidates.length).toBe(4);
    expect(thought.critique.checks.length).toBeGreaterThanOrEqual(7);
    expect(thought.action.guardedSteps.length).toBeGreaterThan(0);
    expect(thought.language.dialogue).toContain('Je comprends');
    expect(thought.language.confidence).toBeGreaterThan(0.45);
    expect(thought.metacognition.benchmarks.total).toBe(9);
    expect(thought.honesty).toContain('pas conscience');
  });

  it('résumé UI : mémoire, objectifs, apprentissages, confiance, contrôles', () => {
    const summary = brainStateSummary(createInitialState());
    expect(summary.name).toContain('THE Brain');
    expect(summary.memories.semanticDocuments).toBeGreaterThan(10);
    expect(summary.controls.join(' ')).toContain('oubli contrôlé');
    expect(summary.benchmarks.passed).toBeGreaterThanOrEqual(8);
  });
});
