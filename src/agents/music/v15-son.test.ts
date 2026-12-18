// Son v15 (tous les types, demande Lorenzo 2026-12-18 11h29) :
// diagnostic mesuré avant sur 8 univers de preuve + échantillon
// house/lofi/rnb/jazz/gamelan/latin/dnb, mêmes graines.
// 1. Boue : raga morceau 28,1 % (200-350 Hz 17,3 %, tabla dayan
//    fondamentale ~272 Hz, tanpura/bansuri 47,3 % de la boue
//    solo) ; afro 29,5 % et amapiano 23,2 % avec eqLowMid master
//    resté 0 ; latin 55,8 % dont 49,4 % en 120-200 Hz coupé à
//    350 Hz. Centres/seuils/caps par famille + bourdon reculé.
// 2. Corps : house reps 72,2 -> 69,6 % après 2 passes, maqâm
//    morceau 51,2 % (kick 62,5 % du corps solo, eqLow shelf
//    110 Hz au-dessus de sa fondamentale) : cap bodyCut 5,
//    fader kick coupé hors amapiano.
// 3. Présence : jazz reps 0,9 %, gamelan 0,3 %, latin 1,1 %,
//    bulerías 1,4 % (palmas solo présence 29,4 % enterrées par
//    la basse synthétique, 80,7 % de l'énergie solo du hook).
// 4. Loudness genres club/soul : house -13,4 LUFS pour -9,5
//    visés, dnb -14,1, rnb -15,3 pour -10, lofi -15,4 pour -13,
//    punch 10,6-12,4 : budget limiteur par genre sans blueprint.
import { describe, expect, it } from 'vitest';
import { genreById } from '../genres';
import { limiterBudgetFor, spectralGuardrail, spectralTargetsFor } from './mixing';
import { makeDrumTrack, makeSynthTrack, newProject } from '../../core/project';
import type { BandShares } from '../../audio/dsp/analysis';
import type { Project } from '../../core/types';

const shares = (over: Partial<BandShares>): BandShares => ({
  sub: 0.09, low: 0.4, lowMid: 0.33, mid: 0.2, presence: 0.013, air: 0.02,
  sideMid: 0.07, midEnergy: 0.01, ...over,
});

const projectWith = () => {
  const p = newProject('test');
  const tracks = [
    makeDrumTrack('kick'), makeSynthTrack('bass', 'piano'),
    makeSynthTrack('melody', 'flute'), makeSynthTrack('chords', 'epiano'),
    makeSynthTrack('counter', 'flute'), makeDrumTrack('perc'),
  ];
  for (const t of tracks) {
    t.mixer.volume = -10;
    t.mixer.lowCut = 100;
    t.mixer.eqLow = 0;
    t.mixer.eqMid = 0;
    t.mixer.eqHigh = 0;
    t.mixer.reverb = 0.22;
  }
  return { ...p, tracks };
};
const byRole = (p: Project, r: string) => p.tracks.find((t) => t.role === r)!;

describe('v15 boue par famille : centres, seuils, bourdon reculé', () => {
  it('raga (inde) : coupe master profonde à 270 Hz, perc 220, harmoniques -0,7 dB', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({}), { blueprint: 'inde', strength: 0.95 });
    expect(g.project.master.eqLowMid ?? 0).toBeLessThanOrEqual(-3.6);
    expect(g.project.master.eqLowMidFreq).toBe(270);
    expect(byRole(g.project, 'perc').mixer.lowCut).toBeGreaterThanOrEqual(220);
    expect(byRole(g.project, 'chords').mixer.volume).toBeLessThan(-10);
    expect(byRole(g.project, 'melody').mixer.volume).toBe(-10);
  });

  it('maqâm (maghreb) : centre 230 Hz', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({}), { blueprint: 'maghreb-levant', strength: 0.95 });
    expect(g.project.master.eqLowMidFreq).toBe(230);
  });

  it('afrobeat boue reps 30 % : coupe master à 290 Hz, pistes intactes (v14)', () => {
    const g = spectralGuardrail(projectWith(), genreById('afrobeats'),
      shares({ sub: 0.27, low: 0.31, lowMid: 0.3, mid: 0.07, presence: 0.04, air: 0.011 }),
      { blueprint: 'afrobeat', strength: 0.95 });
    expect(g.project.master.eqLowMid ?? 0).toBeLessThan(0);
    expect(g.project.master.eqLowMidFreq).toBe(290);
    expect(byRole(g.project, 'chords').mixer.lowCut).toBe(100);
    expect(byRole(g.project, 'perc').mixer.lowCut).toBe(100);
  });

  it('amapiano boue reps 18 % : leviers canal partent (seuil 16 %), plancher air 0,6 %', () => {
    const g = spectralGuardrail(projectWith(), genreById('amapiano'),
      shares({ sub: 0.2, low: 0.4, lowMid: 0.18, mid: 0.14, presence: 0.028, air: 0.005 }),
      { blueprint: 'amapiano', strength: 0.95 });
    expect(byRole(g.project, 'chords').mixer.lowCut).toBeGreaterThan(100);
    expect(g.project.master.eqLowMidFreq).toBe(290);
    expect(spectralTargetsFor('amapiano', 'amapiano').air[0]).toBe(0.006);
  });

  it('latin boue très forte : basse reculée, centre master 210 Hz', () => {
    const g = spectralGuardrail(projectWith(), genreById('reggaeton'),
      shares({ sub: 0.09, low: 0.07, lowMid: 0.78, mid: 0.05, presence: 0.011, air: 0.001 }),
      { blueprint: 'latin-caraibes', strength: 0.95 });
    expect(byRole(g.project, 'bass').mixer.volume).toBeLessThan(-10);
    expect(g.project.master.eqLowMidFreq).toBe(210);
  });

  it('verrous volume respectés sur bourdon et basse flamenco', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0, low: 0.37, lowMid: 0.5, mid: 0.09, presence: 0.015, air: 0.015 }),
      { blueprint: 'flamenco-celtique-balkan', strength: 0.95, lockedOf: () => new Set(['volume']) });
    expect(byRole(g.project, 'bass').mixer.volume).toBe(-10);
  });
});

describe('v15 corps : kick porteur mesuré, cap relevé', () => {
  it('house corps reps 72 % : faders kick et basse reculent fort', () => {
    const g = spectralGuardrail(projectWith(), genreById('house'),
      shares({ sub: 0.15, low: 0.72, lowMid: 0.08, mid: 0.03, presence: 0.012, air: 0.013, sideMid: 0.015 }),
      { strength: 0.95 });
    expect(byRole(g.project, 'kick').mixer.volume).toBeLessThanOrEqual(-12);
    expect(byRole(g.project, 'bass').mixer.volume).toBeLessThanOrEqual(-12.5);
  });

  it('amapiano corps en excès : kick recule, basse (log) intacte en volume', () => {
    const g = spectralGuardrail(projectWith(), genreById('amapiano'),
      shares({ sub: 0.13, low: 0.52, lowMid: 0.24, mid: 0.13, presence: 0.03, air: 0.004 }),
      { blueprint: 'amapiano', strength: 0.95 });
    expect(byRole(g.project, 'kick').mixer.volume).toBeLessThan(-10);
    expect(byRole(g.project, 'bass').mixer.volume).toBe(-10);
    expect(byRole(g.project, 'bass').mixer.eqLow).toBe(0);
  });
});

describe('v15 présence et caractère flamenco', () => {
  it('bulerías présence 1,6 % air 1,3 % : palmas ouvertes, basse synthé reculée', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0, low: 0.2, lowMid: 0.64, mid: 0.1, presence: 0.016, air: 0.013, sideMid: 0.032 }),
      { blueprint: 'flamenco-celtique-balkan', strength: 0.95 });
    expect(byRole(g.project, 'perc').mixer.eqHigh).toBeGreaterThan(0);
    expect(byRole(g.project, 'bass').mixer.volume).toBeLessThan(-10);
    expect(byRole(g.project, 'chords').mixer.lowCut).toBe(100);
  });

  it('jazz/gamelan présence effondrée : harmoniques ouvertes', () => {
    for (const bp of ['jazz-classique', 'gamelan']) {
      const g = spectralGuardrail(projectWith(), genreById('trap'),
        shares({ sub: 0.1, low: 0.4, lowMid: 0.36, mid: 0.1, presence: 0.009, air: 0.01 }),
        { blueprint: bp, strength: 0.95 });
      expect(byRole(g.project, 'melody').mixer.eqHigh).toBeGreaterThan(0);
    }
  });
});

describe('v15 budget limiteur genres club/soul sans blueprint', () => {
  it('itération 2 : house/dnb 7 (TP morceau -0,77/-0,94), trap 5,5, afro 9, flamenco 8,6, latin 7', () => {
    expect(limiterBudgetFor('balanced', undefined, 'house')).toBe(7);
    expect(limiterBudgetFor('balanced', undefined, 'dnb')).toBe(7);
    expect(limiterBudgetFor('balanced', undefined, 'rnb')).toBe(6.5);
    expect(limiterBudgetFor('balanced', undefined, 'lofi')).toBe(5.5);
    expect(limiterBudgetFor('balanced', undefined, 'trap')).toBe(5.5);
    expect(limiterBudgetFor('balanced', 'amapiano', 'amapiano')).toBe(14.5);
    expect(limiterBudgetFor('balanced', 'afrobeat', 'afrobeats')).toBe(9);
    expect(limiterBudgetFor('balanced', 'flamenco-celtique-balkan')).toBe(8.6);
    expect(limiterBudgetFor('balanced', 'latin-caraibes')).toBe(7);
    expect(limiterBudgetFor('streaming', undefined, 'house')).toBe(2);
    expect(limiterBudgetFor('loud', undefined, 'dnb')).toBe(7);
  });
});
