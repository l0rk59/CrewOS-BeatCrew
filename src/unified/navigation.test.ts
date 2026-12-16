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
