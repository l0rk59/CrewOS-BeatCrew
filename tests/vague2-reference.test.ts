// Vague 2 lot B (3) : référence audio — structure/énergie branchées.
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureTrainedData } from '../src/agents/trained-data';

beforeAll(async () => { await ensureTrainedData(); });
import { genreById } from '../src/agents/genres';
import { planDirection } from '../src/agents/music/direction';
import { inspirationEnergyAt, referenceInspiration } from '../src/agents/music/reference-inspiration';
import { describeReference } from '../src/audio/reference';
import { Rng } from '../src/core/random';
import type { ProductionProfile } from '../src/core/types';

function profile(over: Partial<ProductionProfile> = {}): ProductionProfile {
  // 64 mesures : intro calme, montée, pic au 3/4, outro calme.
  const energy = Array.from({ length: 64 }, (_, i) =>
    i < 8 ? -16 : i < 24 ? -9 : i < 48 ? -2 : i < 56 ? 0 : -14);
  return {
    seconds: 192, gridStart: 0, bpm: 92, bpmConfidence: 0.9, gridFit: 0.9,
    swing16: 54, swing8: 52, key: { root: 5, minor: true, confidence: 0.8 },
    chords: ['Fm', 'Db'], harmonicRhythm: 0.5, energy, sections: [0, 8, 24, 48, 56],
    drums: { kick: [], snare: [], hat: [], patterns: [] } as unknown as ProductionProfile['drums'],
    density: { kick: 2, snare: 1, hat: 8 },
    spectrum: { bands: [100, 1000], db: [0, 0], tilt: 0 },
    stereo: { width: 0.4, lowWidth: 0.1 },
    loudness: { lufs: -9, truePeakDb: -1, crestDb: 8, psrDb: 7, lra: 5 },
    ...over,
  };
}

describe('referenceInspiration', () => {
  it('mesure sections, courbe, dynamique et pic en positions relatives', () => {
    const insp = referenceInspiration(profile());
    expect(insp.usable).toBe(true);
    expect(insp.sections).toHaveLength(5);
    expect(insp.sections[0]!.energy01).toBeLessThan(insp.sections[3]!.energy01);
    expect(insp.dynamicRangeDb).toBeGreaterThan(8);
    expect(insp.peakAt).toBeGreaterThan(0.7);
    expect(insp.harmonicRhythm).toBe(0.5);
    expect(inspirationEnergyAt(insp, 0.05)).toBeLessThan(inspirationEnergyAt(insp, 0.8));
    expect(insp.summary).toContain('sections mesurées');
  });

  it('profil hostile ou grille faible : borné, non utilisable, dit honnêtement', () => {
    const bad = referenceInspiration(profile({
      gridFit: 0.1, energy: [Number.NaN, 999, -999], sections: [-5, 1e9],
      harmonicRhythm: Number.POSITIVE_INFINITY,
    }));
    expect(bad.usable).toBe(false);
    expect(bad.energyCurve.every((v) => v >= 0 && v <= 1)).toBe(true);
    expect(bad.harmonicRhythm).toBeNull();
    expect(bad.summary).toContain('peu fiables');
  });

  it('describeReference montre structure/énergie/durée', () => {
    const text = describeReference({ name: 'Titre donné', profile: profile() });
    expect(text).toContain('92 BPM');
    expect(text).toContain('Fa mineur');
    expect(text).toContain('3:12');
    expect(text).toContain('sections mesurées');
  });
});

describe('planDirection inspirée par la référence', () => {
  it('énergies et longueurs suivent la respiration, ordre du genre conservé', () => {
    const genre = genreById('trap');
    const base = planDirection(genre, 'sombre', new Rng(7), { energy: 0.6, complexity: 0.5, structure: 'song' });
    const inspired = planDirection(genre, 'sombre', new Rng(7), {
      energy: 0.6, complexity: 0.5, structure: 'song', referenceProfile: profile(),
    });
    // même ordre/noms de sections (inspiration, pas copie de forme)
    expect(inspired.form.sections.map((s) => s.name)).toEqual(base.form.sections.map((s) => s.name));
    // longueurs arrondies à 4 mesures, bornées
    for (const s of inspired.form.sections) {
      expect(s.bars % 4).toBe(0);
      expect(s.bars).toBeGreaterThanOrEqual(4);
      expect(s.bars).toBeLessThanOrEqual(24);
    }
    // intro (début calme) moins énergique que le refrain final (pic au 3/4)
    const intro = inspired.form.parts.find((p) => p.id === 'intro')!;
    const hook = inspired.form.parts.find((p) => p.id === 'hook')!;
    expect(intro.energy).toBeLessThan(hook.energy);
    expect(inspired.art.notes.join(' ')).toContain('inspirées de cette respiration');
    // rythme harmonique mesuré 0,5 tire la lane vers 0,5-1
    expect(inspired.harmonicRhythm).toBeLessThanOrEqual(1);
  });

  it('sans référence, direction inchangée (même graine)', () => {
    const genre = genreById('trap');
    const a = planDirection(genre, 'sombre', new Rng(3), { energy: 0.6, complexity: 0.5, structure: 'song' });
    const b = planDirection(genre, 'sombre', new Rng(3), { energy: 0.6, complexity: 0.5, structure: 'song' });
    expect(a.form).toEqual(b.form);
  });
});
