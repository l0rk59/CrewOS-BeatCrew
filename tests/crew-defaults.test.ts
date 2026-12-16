// Inversion de la charge : chaque module propose, Lorenzo valide.
import { describe, expect, it } from 'vitest';
import { crewIdeaProposal, crewProposalForModule } from '../src/crewos/core/crewDefaults';
import { PHASE_MODULES } from '../src/crewos/core/modules';
import type { WorkspaceState } from '../src/crewos/core/types';

const emptyState = {
  ideas: [], notes: [], samples: [], releases: [], tasks: [],
  learning: { taste: { sombre: 3 }, feedback: [], corrections: [] },
} as unknown as WorkspaceState;

describe('propositions crew module par module', () => {
  it('les 59 modules phase ont une proposition déjà paramétrée, sans formulaire', () => {
    expect(PHASE_MODULES.length).toBeGreaterThanOrEqual(50);
    for (const def of PHASE_MODULES) {
      const p = crewProposalForModule(def, emptyState, 0, 1_800_000_000_000);
      expect(p.title.length, def.id).toBeGreaterThan(5);
      expect(p.notes.length, def.id).toBeGreaterThan(30);
      expect(p.rationale.length, def.id).toBeGreaterThan(20);
      expect(p.agentLabel, def.id).toBeTruthy();
      expect(p.tags.length, def.id).toBeGreaterThan(0);
      // garde-fous : jamais publication/vente/dépense en automatique
      expect(JSON.stringify(p.data), def.id).toMatch(/aucune publication/);
    }
  });

  it('déterministe par seed, autre proposition = autre direction', () => {
    const def = PHASE_MODULES.find((m) => m.id === 'drumlab')!;
    const a = crewProposalForModule(def, emptyState, 0, 1_800_000_000_000);
    const b = crewProposalForModule(def, emptyState, 0, 1_800_000_000_000);
    const c = crewProposalForModule(def, emptyState, 1, 1_800_000_000_000);
    expect(a.title).toBe(b.title);
    expect(c.title).not.toBe(a.title);
  });

  it('ancré sur l’idée en cours de Lorenzo quand elle existe', () => {
    const state = {
      ...emptyState,
      ideas: [{ id: 'i1', title: 'Néon des tranchées', status: 'en cours', bpm: 96, updatedAt: 10 }],
    } as unknown as WorkspaceState;
    const def = PHASE_MODULES.find((m) => m.id === 'mixcheck')!;
    const p = crewProposalForModule(def, state, 0, 1_800_000_000_000);
    expect(p.notes + p.rationale).toContain('Néon des tranchées');
    expect(p.data.bpm).toBe(96);
  });

  it('idée crew complète : titre, BPM, tonalité, ambiance déjà décidés', () => {
    const idea = crewIdeaProposal(emptyState, 0, 1_800_000_000_000);
    expect(idea.title).toContain('Idée crew');
    expect(idea.bpm).toBeGreaterThan(60);
    expect(idea.musicalKey).toBeTruthy();
    expect(idea.mood).toBeTruthy();
  });
});
