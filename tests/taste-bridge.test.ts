// Vague 2 — pont goût Spotify/CrewOS → génération, système effectif unique.
import { describe, expect, it } from 'vitest';
import {
  applyTasteBridge, isVirginTaste, mapLearningTaste, seedMappedTaste,
} from '../src/integration/taste-bridge';
import { emptyTaste, favouriteMood, normalizeTaste, recordFeedback } from '../src/agents/taste';
import { newProject } from '../src/core/project';

describe('pont goût : mapping learning.taste / seed', () => {
  it('seed Spotify : genres mappés bornés, artistes jamais mappés', () => {
    const seed = seedMappedTaste();
    // rap français 10 + trap 7 + cloud 6 → trap fort ; drill 5 + part rap FR.
    expect(seed.affinities.trap).toBeGreaterThan(7);
    expect(seed.affinities.drill).toBeGreaterThan(5);
    expect(seed.affinities.rnb).toBeGreaterThan(0); // rap mélodique
    expect(seed.affinities['guitare-cloud']).toBeGreaterThan(0);
    expect(seed.moodAffinities['mélancolique']).toBe(8);
    for (const v of Object.values(seed.affinities)) {
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(10);
    }
  });

  it('tags inconnus/artistes ignorés et comptés, poids négatifs refusés', () => {
    const mapped = mapLearningTaste({
      'So La Lune': 10, trap: 3, 'tag inconnu': 5, house: -2, joyeux: 4,
    });
    expect(mapped.affinities).toEqual({ trap: 3 });
    expect(mapped.moodAffinities).toEqual({ joyeux: 4 });
    expect(mapped.ignored).toBe(3);
  });

  it('applyTasteBridge : affinités remplacées, verdicts intacts, provenance', () => {
    const taste = emptyTaste();
    taste.genres.drill = { likes: 3, dislikes: 0, lanes: {}, presets: {}, bpm: 145 };
    const next = applyTasteBridge(taste, seedMappedTaste(), 'seed test');
    expect(next.genres.drill.likes).toBe(3);
    expect(next.affinities?.trap).toBeGreaterThan(0);
    expect(next.affinitySource).toBe('seed test');
    // Une affinité n'est pas un verdict : aucun like fabriqué.
    expect(next.genres.trap).toBeUndefined();
    expect(isVirginTaste(next)).toBe(false);
    expect(isVirginTaste(emptyTaste())).toBe(true);
  });

  it('normalize borne les affinités hostiles', () => {
    const taste = normalizeTaste({
      version: 1, genres: {},
      affinities: { trap: 999, drill: -5, house: 'beaucoup' },
      moodAffinities: { joyeux: 42 },
      affinitySource: 'x'.repeat(500),
    });
    expect(taste.affinities).toEqual({ trap: 10 });
    expect(taste.moodAffinities).toEqual({ joyeux: 10 });
    expect(taste.affinitySource).toBeUndefined();
  });

  it('ambiance apprise des beats aimés, défaite si avis changé', () => {
    const project = { ...newProject('Aimé'), genre: 'drill', mood: 'joyeux' };
    let taste = recordFeedback(emptyTaste(), project, true);
    expect(favouriteMood(taste, 'drill')).toBe('joyeux');
    taste = recordFeedback(taste, project, false);
    expect(favouriteMood(taste, 'drill')).toBeNull();
  });
});
