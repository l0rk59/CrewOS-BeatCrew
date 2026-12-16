import { beforeAll, describe, expect, it } from 'vitest';
import { expectation, learnedMinorShare, pickLearned, simpleNumeral } from '../src/agents/music/learned';
import { readNumeral } from '../src/agents/music/grilles';
import { Rng } from '../src/core/random';
import { ensureTrainedData } from '../src/agents/trained-data';

// les statistiques entraînées sont un chunk paresseux (voir trained-data.ts)
beforeAll(async () => {
  await ensureTrainedData();
});

describe('what real songs play (Chordonomicon statistics)', () => {
  it('draws phrases the crew can read, for every style', () => {
    for (const g of ['trap', 'drill', 'phonk', 'rage', 'boombap', 'lofi', 'rnb', 'afrobeats', 'amapiano', 'afrotrap', 'reggaeton', 'house', 'ukg', 'dnb', 'jerseyclub']) {
      for (const family of ['minor', 'major'] as const) {
        const rng = new Rng(7);
        for (let i = 0; i < 10; i++) {
          const gr = pickLearned(g, family, rng);
          expect(gr).not.toBeNull();
          for (const c of gr!.chords) expect(() => readNumeral(c, 0)).not.toThrow();
        }
      }
    }
  });

  it('knows that trap and French rap are mostly minor', () => {
    expect(learnedMinorShare('trap')).toBeGreaterThan(0.5);
    expect(learnedMinorShare('afrotrap')).toBeGreaterThan(0.7);
  });

  it('hears common loops as familiar and nonsense as strange', () => {
    const common = expectation('trap', 'minor', ['i', 'bVI', 'bIII', 'bVII']);
    const odd = expectation('trap', 'minor', ['i', '#iv°', 'bVII', 'ii']);
    expect(common.familiarity).toBeGreaterThan(0.8);
    expect(odd.familiarity).toBeLessThan(0.2);
    expect(odd.surprise).toBeGreaterThan(common.surprise + 3);
    // sevenths colour a chord, they do not change where it goes
    expect(simpleNumeral('i9')).toBe('i');
    expect(simpleNumeral('V7b9')).toBe('V');
    expect(simpleNumeral('iiø7')).toBe('ii°');
    expect(expectation('rnb', 'minor', ['i9', 'iv9', 'bVIImaj7', 'bIIImaj7']).familiarity).toBeGreaterThan(0.6);
  });

  it('avoids the progressions heard in the last beats', () => {
    const rng = new Rng(3);
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const gr = pickLearned('trap', 'minor', rng, ['i bVI bIII bVII', 'i bVI']);
      seen.add(gr!.chords.join(' '));
    }
    expect(seen.has('i bVI bIII bVII')).toBe(false);
    expect(seen.size).toBeGreaterThan(8);
  });
});
