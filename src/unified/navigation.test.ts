import { describe, expect, it } from 'vitest';
import { DESTINATIONS, unifiedSearch } from './navigation';

describe('navigation unifiée (régression qualité)', () => {
  it('expose les sections principales sans les exclusions de Lorenzo', () => {
    const labels = DESTINATIONS.map((d) => d.label).join(' ');
    expect(labels).toMatch(/Studio/); expect(labels).toMatch(/Agents|Brain/);
    expect(labels).not.toMatch(/LyricLab|AcousticRoom|ChallengeRoom|Marketplace/i);
    expect(DESTINATIONS.length).toBeGreaterThanOrEqual(8);
    for (const d of DESTINATIONS) expect(d.surfaces.length).toBeGreaterThan(0);
  });
  it('recherche vide = aucun résultat, pas de crash', () => {
    // État minimal : la recherche doit rester sûre même sans données.
    const hits = unifiedSearch('   ', { ideas: [], samples: [] } as never, { tracks: [] } as never);
    expect(hits).toEqual([]);
  });
});

describe('recherche globale : accents, classement, focus', () => {
  const workspace = {
    samples: [{ id: 's1', name: 'Boucle été', type: 'boucle', tags: ['chaud'], musicalKey: 'Am', bpm: 92 }],
    ideas: [{ id: 'i1', title: 'Idée nocturne', description: 'arpège sombre', mood: 'sombre', chords: 'Am F', musicalKey: 'Am', status: 'brute' }],
    notes: [{ id: 'n1', title: 'Références', body: 'écouter le séquenceur', tags: [] }],
    releases: [],
  } as never;
  const project = { name: 'Projet X', tracks: [{ id: 't1', name: 'Basse ronde' }] } as never;

  it('« idee » sans accent trouve l’idée et porte son focusId', () => {
    const hits = unifiedSearch('idee', workspace, project);
    const idea = hits.find((h) => h.focusId === 'i1');
    expect(idea?.surface).toEqual({ kind: 'crewos', app: 'ideacatcher' });
  });
  it('« sequenceur » trouve l’écran Séquenceur (pas seulement les modules)', () => {
    const hits = unifiedSearch('sequenceur', workspace, project);
    expect(hits[0]?.label).toBe('Séquenceur');
    expect(hits[0]?.surface).toEqual({ kind: 'beatcrew', view: 'sequencer' });
  });
  it('multi-jetons ET logique, classement libellé avant détail', () => {
    const hits = unifiedSearch('boucle ete', workspace, project);
    expect(hits[0]?.focusId).toBe('s1');
    expect(unifiedSearch('boucle nocturne', workspace, project).find((h) => h.focusId === 's1')).toBeUndefined();
  });
  it('une piste porte son trackId, pas de doublon écran/module', () => {
    const hits = unifiedSearch('basse', workspace, project);
    expect(hits.find((h) => h.trackId === 't1')).toBeTruthy();
    const vault = unifiedSearch('samplevault', workspace, project);
    expect(vault.filter((h) => h.label === 'SampleVault')).toHaveLength(1);
  });
});
