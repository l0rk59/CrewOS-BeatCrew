// Corpus libre : quarantaine licence/provenance, YouTube protégé
// refusé, caractéristiques générales sans copie.
import { describe, expect, it } from 'vitest';
import {
  FREE_CORPUS_SOURCES, grooveFeatures, quarantineVerdict,
} from '../src/integration/free-corpus';
import { tasteRecap } from '../src/agents/taste';
import type { Taste } from '../src/agents/taste';

describe('corpus libre traçable', () => {
  it('sources utilisables = licences réellement libres seulement', () => {
    for (const s of FREE_CORPUS_SOURCES.filter((x) => x.usable)) {
      expect(['CC0', 'CC-BY-4.0', 'CC-BY-3.0', 'MIT', 'Apache-2.0']).toContain(s.licence);
      expect(s.attribution.length).toBeGreaterThan(5);
    }
    expect(FREE_CORPUS_SOURCES.find((s) => s.id === 'maestro')?.usable).toBe(false);
    expect(FREE_CORPUS_SOURCES.find((s) => s.id === 'youtube')?.usable).toBe(false);
  });

  it('quarantaine : YouTube protégé ou contourné = refusé', () => {
    const base = {
      sourceId: 'youtube', title: 'Beat', attribution: 'Auteur',
      provenanceUrl: 'https://youtube.com/watch?v=x',
      licenceVerified: true, officialAccess: true,
    };
    expect(quarantineVerdict({ ...base, licence: 'Standard YouTube License' }).accepted).toBe(false);
    expect(quarantineVerdict({ ...base, licence: 'CC-BY', officialAccess: false }).accepted).toBe(false);
    expect(quarantineVerdict({ ...base, licence: 'CC-BY', licenceVerified: false }).accepted).toBe(false);
    expect(quarantineVerdict({ ...base, licence: 'CC-BY' }).accepted).toBe(true);
  });

  it('quarantaine : NC/SA et provenance absente refusés', () => {
    const base = {
      sourceId: 'groove-midi', title: 'Groove', attribution: 'Google Magenta',
      provenanceUrl: 'https://magenta.tensorflow.org/datasets/groove',
      licenceVerified: true, officialAccess: true,
    };
    expect(quarantineVerdict({ ...base, licence: 'CC-BY-4.0' }).accepted).toBe(true);
    expect(quarantineVerdict({ ...base, licence: 'CC-BY-NC-SA-4.0' }).accepted).toBe(false);
    expect(quarantineVerdict({ ...base, licence: 'CC-BY-4.0', provenanceUrl: '' }).accepted).toBe(false);
  });

  it('caractéristiques de groove générales mesurées', () => {
    const notes = [
      { step: 0, velocity: 1, pitch: 36 }, { step: 4.1, velocity: 0.8, pitch: 38 },
      { step: 8, velocity: 0.9, pitch: 36 }, { step: 12.9, velocity: 0.7, pitch: 38 },
      { step: 2, velocity: 0.5, pitch: 42 }, { step: 6, velocity: 0.5, pitch: 42 },
      { step: 10, velocity: 0.5, pitch: 42 }, { step: 14, velocity: 0.5, pitch: 42 },
    ];
    const f = grooveFeatures(notes, 1);
    expect(f.densityPerBar).toBe(8);
    expect(f.meanTimingOffsetSteps).toBeGreaterThan(0);
    expect(f.offbeatShare).toBe(0.625); // 5 attaques sur 8 hors des temps
    expect(f.roleShares[42]).toBe(0.5);
    expect(f.velocitySpread).toBeGreaterThan(0);
  });
});

describe('récap goût appris', () => {
  it('vide dit comme tel, verdicts résumés par style', () => {
    expect(tasteRecap({ version: 1, genres: {} })[0]).toContain('Rien appris');
    const taste: Taste = {
      version: 1,
      genres: {
        trap: {
          likes: 3, dislikes: 1, lanes: { sombre: 3, festif: -1 },
          presets: { piano: 2 }, bpm: 142, leans: { energy: -1, complexity: 0 },
        },
      },
    };
    const lines = tasteRecap(taste);
    expect(lines[0]).toContain('trap');
    expect(lines[0]).toContain('3 gardés/aimés');
    expect(lines[0]).toContain('142 BPM');
    expect(lines[0]).toContain('sombre');
  });
});
