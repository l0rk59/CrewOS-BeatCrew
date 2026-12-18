// Passe sonore v8 (diagnostic mesuré vs v7, 2026-12-17) : bornes des
// corrections — harmoniques afro/amapiano relevées, air shekere,
// présence plancher, boue maqâm re-mesurée, largeur raga, subBoost
// interdit en excès de corps/boue, impact cinématique gaté par
// blueprint, scorer empilement/sommet. Rap/flamenco non régressés :
// les corrections sont scopées et testées comme telles.
import { describe, expect, it } from 'vitest';
import { produceBeat } from '../producer';
import { SampleStore } from '../../audio/samples';
import { scoreProject } from './scoring';
import { genreById } from '../genres';
import {
  spectralClose, spectralGuardrail, spectralTargetsFor, targetFor,
} from './mixing';
import { makeDrumTrack, makeSynthTrack, newProject } from '../../core/project';
import type { BandShares } from '../../audio/dsp/analysis';
import type { Brief } from '../types';
import type { Project } from '../../core/types';

const shares = (over: Partial<BandShares>): BandShares => ({
  sub: 0.3, low: 0.2, lowMid: 0.2, mid: 0.1, presence: 0.04, air: 0.008,
  sideMid: 0.06, midEnergy: 0.01, ...over,
});

const projectWith = () => {
  const p = newProject('test');
  const tracks = [
    makeDrumTrack('kick'), makeSynthTrack('bass', 'piano'),
    makeDrumTrack('hat'), makeDrumTrack('perc'),
    makeSynthTrack('melody', 'flute'), makeSynthTrack('chords', 'epiano'),
    makeSynthTrack('counter', 'epiano'),
  ];
  for (const t of tracks) {
    t.mixer.volume = -10;
    t.mixer.width = 0.65;
    t.mixer.lowCut = 110;
    t.mixer.eqHigh = 0.5;
    t.mixer.eqLow = 0;
  }
  return { ...p, tracks };
};
const byRole = (p: Project, r: string) => p.tracks.find((t) => t.role === r)!;

const brief = (over: Partial<Brief>): Brief => ({
  genre: 'trap', mood: '', structure: 'song', sampling: 'off',
  complexity: 0.6, energy: 0.6, ...over,
});
const produce = (over: Partial<Brief>) =>
  produceBeat(brief(over), { log: () => {}, samples: new SampleStore() });

describe('v8 afro/amapiano : haut du spectre rendu par les pistes', () => {
  it('cibles harmoniques relevées, basse/hat inchangés, trap intact', () => {
    const afro = genreById('afrobeats');
    const piano = genreById('amapiano');
    // v7 mesuré : faders accords -13,7/-20,8, contre -10,6/-24,3
    expect(targetFor('chords', afro)).toBe(-6);
    expect(targetFor('counter', piano)).toBe(-8);
    expect(targetFor('melody', afro)).toBe(-6.5);
    expect(targetFor('bass', afro)).toBe(-2);
    expect(targetFor('hat', piano)).toBe(-8.5);
    expect(targetFor('chords', genreById('trap'))).toBe(-9);
    expect(targetFor('melody', genreById('trap'))).toBe(-7.5);
  });

  it('air sous le plancher : shekere (perc) éclairci et relevé, pas que le hat', () => {
    const g = spectralGuardrail(projectWith(), genreById('afrobeats'),
      shares({ sub: 0.29, low: 0.44, air: 0.0014, presence: 0.039, sideMid: 0.022 }),
      { blueprint: 'afrobeat' });
    expect(byRole(g.project, 'perc').mixer.eqHigh).toBeGreaterThan(0.5);
    expect(byRole(g.project, 'perc').mixer.volume).toBeGreaterThan(-10);
    expect(byRole(g.project, 'hat').mixer.eqHigh).toBeGreaterThan(0.5);
  });

  it('présence effondrée amapiano : eqHigh harmoniques + eqPresence master', () => {
    const g = spectralGuardrail(projectWith(), genreById('amapiano'),
      shares({ sub: 0.18, low: 0.5, presence: 0.014, air: 0.0021, sideMid: 0.036 }),
      { blueprint: 'amapiano' });
    expect(byRole(g.project, 'chords').mixer.eqHigh).toBeGreaterThan(0.5);
    expect(g.project.master.eqPresence ?? 0).toBeGreaterThan(0);
    // trap présence 1 % (< plancher écart app/preuves 1,2 %, MP3
    // Lorenzo mat) : harmoniques ouvertes aussi hors afro/bourdon
    const rap = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0.5, low: 0.26, presence: 0.01, air: 0.01, sideMid: 0.05 }));
    expect(byRole(rap.project, 'chords').mixer.eqHigh).toBe(2);
  });

  it('subBoost interdit quand corps ou boue en excès (amapiano/raga v7)', () => {
    // amapiano reps v7 : sub 18,9 % mais corps 51,6 %
    const ama = spectralGuardrail(projectWith(), genreById('amapiano'),
      shares({ sub: 0.189, low: 0.516, lowMid: 0.19, sideMid: 0.03 }),
      { blueprint: 'amapiano' });
    expect(ama.lines.join(' ')).not.toContain('remontés doucement');
    // raga reps v7 : sub 0 % mais boue 69 %
    const raga = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0, low: 0.21, lowMid: 0.69, sideMid: 0.04 }),
      { blueprint: 'inde' });
    expect(raga.lines.join(' ')).not.toContain('remontés doucement');
  });
});

describe('v8 maqâm/raga : boue re-mesurée, largeur, air riq', () => {
  it('spectralClose compte boue et excès de corps, flamenco exempté', () => {
    const maqam = shares({ sub: 0.13, low: 0.24, lowMid: 0.548, air: 0.0154, sideMid: 0.022 });
    expect(spectralClose(maqam, spectralTargetsFor('trap', 'maghreb-levant'), 'maghreb-levant')).toBe(false);
    const bulerias = shares({ sub: 0.001, low: 0.19, lowMid: 0.631, air: 0.0027, sideMid: 0.031 });
    expect(spectralClose(bulerias, spectralTargetsFor('trap', 'flamenco-celtique-balkan'), 'flamenco-celtique-balkan')).toBe(true);
    const afro = shares({ sub: 0.29, low: 0.438, lowMid: 0.17, air: 0.0014, sideMid: 0.022 });
    expect(spectralClose(afro, spectralTargetsFor('afrobeats', 'afrobeat'), 'afrobeat')).toBe(false);
    const rap = shares({ sub: 0.495, low: 0.266, lowMid: 0.129, air: 0.0388, sideMid: 0.03 });
    // rap v7 passe 1 : air 3,88 % → pas « proche », 2e passe comme avant
    expect(spectralClose(rap, spectralTargetsFor('trap'))).toBe(false);
  });

  it('boue forte : coupe-bas harmoniques remonté, flamenco intact', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0.13, low: 0.24, lowMid: 0.548, air: 0.0154, sideMid: 0.022 }),
      { blueprint: 'maghreb-levant' });
    expect(byRole(g.project, 'chords').mixer.lowCut).toBeGreaterThan(110);
    expect(g.project.master.eqLowMid ?? 0).toBeLessThan(0);
    const flam = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0.001, low: 0.19, lowMid: 0.631, air: 0.0027, sideMid: 0.031 }),
      { blueprint: 'flamenco-celtique-balkan' });
    expect(byRole(flam.project, 'chords').mixer.lowCut).toBe(110);
  });

  it('cibles blueprint : air riq préservé, plancher largeur raga', () => {
    const bp = spectralTargetsFor('trap', 'inde');
    expect(bp.air[1]).toBe(0.016); // v7 : 0,012, maqâm reps 1,54 % coupé
    expect(bp.width[0]).toBe(0.04); // v7 : 0,025, raga morceau 0,014
    expect(spectralTargetsFor('trap', 'flamenco-celtique-balkan').width[0]).toBe(0.01);
  });

  it('verrous manuels jamais écrasés par les nouvelles corrections', () => {
    const lockedOf = () => new Set(['volume', 'eqHigh', 'lowCut', 'eqLow', 'pan', 'width']);
    const g = spectralGuardrail(projectWith(), genreById('amapiano'),
      shares({ sub: 0.18, low: 0.5, lowMid: 0.45, presence: 0.01, air: 0.001, sideMid: 0.02 }),
      { blueprint: 'amapiano', lockedOf });
    for (const t of g.project.tracks) {
      expect(t.mixer.volume).toBe(-10);
      expect(t.mixer.eqHigh).toBe(0.5);
      expect(t.mixer.lowCut).toBe(110);
    }
  });
});

describe('v8 impact cinématique gaté par blueprint', () => {
  it('afro/amapiano/raga/maqâm/flamenco : aucun impact de section', async () => {
    for (const over of [
      { genre: 'afrobeats' as const, seed: 5, bpm: 108, worldBlueprintId: 'afrobeat' },
      { genre: 'amapiano' as const, seed: 7, bpm: 114, worldBlueprintId: 'amapiano' },
      { seed: 17, bpm: 100, worldBlueprintId: 'inde' },
      { mood: 'sombre', seed: 13, bpm: 100, worldBlueprintId: 'maghreb-levant' },
      { mood: 'sombre', seed: 19, bpm: 52, worldBlueprintId: 'flamenco-celtique-balkan' },
    ]) {
      const p = await produce(over);
      expect(p.sections.some((s) => s.fx.impact), JSON.stringify(over)).toBe(false);
    }
  });

  it('rap sans blueprint : impact refrain conservé (non-régression)', async () => {
    const p = await produce({ mood: 'mélancolique', seed: 11, bpm: 143 });
    expect(p.sections.some((s) => s.fx.impact)).toBe(true);
  });
});

describe('v8 entraînement : scorer empilement/sommet', () => {
  it('métriques présentes en blueprint, absentes rap et flamenco', async () => {
    const maqam = await produce({
      mood: 'sombre', seed: 13, bpm: 100, worldBlueprintId: 'maghreb-levant',
    });
    const sound = scoreProject(maqam).roles.sound.metrics;
    const mud = sound.find((m) => m.id === 'empilement-bas-medium');
    const top = sound.find((m) => m.id === 'sommet-actif');
    expect(mud?.value).toBeGreaterThan(0.5); // v8 mesuré 0,86 ; v9 écriture ouverte : 0,61
    expect(top?.value).toBeGreaterThan(0.05);
    const rap = await produce({ mood: 'mélancolique', seed: 11, bpm: 143 });
    expect(scoreProject(rap).roles.sound.metrics
      .some((m) => m.id === 'empilement-bas-medium')).toBe(false);
    const flam = await produce({
      mood: 'sombre', seed: 19, bpm: 52, worldBlueprintId: 'flamenco-celtique-balkan',
    });
    expect(scoreProject(flam).roles.sound.metrics
      .some((m) => m.id === 'empilement-bas-medium')).toBe(false);
  });
});
