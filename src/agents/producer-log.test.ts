// Run #23 : l'e2e cœur échouait sur « morceau autonome complet +
// effets auto sans geste » — le rack était bien appliqué dans
// produceBeat mais journalisé « Effets auto des agents », alors que la
// checklist AgentsView et l'e2e lisent le préfixe canonique « Effets
// réglés automatiquement » (celui des retouches, session.ts). Ce test
// verrouille le préfixe sur le vrai pipeline de génération.
import { describe, expect, it } from 'vitest';
import { SampleStore } from '../audio/samples';
import { produceBeat } from './producer';
import type { Brief } from './types';

describe('journal de génération : effets auto', () => {
  it('produceBeat journalise « Effets réglés automatiquement » (agent mix)', async () => {
    const lines: { agent: string; kind: string; text: string }[] = [];
    const brief: Brief = {
      genre: 'trap', mood: 'sombre', structure: 'loop', sampling: 'off',
      complexity: 0.5, energy: 0.6, seed: 777,
    };
    const project = await produceBeat(brief, {
      log: (agent, kind, text) => { lines.push({ agent, kind, text }); },
      samples: new SampleStore(),
    });
    expect(project.tracks.length).toBeGreaterThanOrEqual(6);
    const fx = lines.filter((e) => e.text.startsWith('Effets réglés automatiquement'));
    expect(fx.length).toBeGreaterThanOrEqual(1);
    expect(fx[0]?.agent).toBe('mix');
  });
});
