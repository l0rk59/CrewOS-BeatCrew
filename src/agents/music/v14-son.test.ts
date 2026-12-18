// Son v14 (harnais réparé, mesures 2026-12-18) :
// 1. Air palmas bulerías : garde TP 16 -> 16,5 kHz, palmas
//    exemptes de l'airCut (coupe-bas 10 kHz = vrai verrou mesuré),
//    plafond adaptatif renforcé (visée patterns -2,6, cap 2,6,
//    compensation drive 50 %) car maqâm patterns -1,32 ->
//    morceau -0,78 dBTP dépassait la marge v13 et le premier
//    essai (garde 17 kHz, compensation 70 %) dégradait le TP
//    maqâm à -0,15.
// 2. Boue raga 31,7 % non atteinte en v13 : stems jhala tabla
//    48,6 % de la boue solo, tanpura 20,5 %, bansuri 17,5 %.
//    Coupe master bourdon cap 3,6/plancher -4,5, coupe-bas
//    harmoniques plancher 220, perc bourdon plancher 190 dès le
//    seuil boue, retours FX 420/440. Simulation projet raga :
//    boue 31,7 -> 26,0 %, corps tenu.
import { describe, expect, it } from 'vitest';
import { genreById } from '../genres';
import { adaptiveCeiling, spectralGuardrail } from './mixing';
import { truePeakGuardHz } from '../../audio/engine/graph';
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

describe('v14 true-peak : air palmas + marge plafond', () => {
  it('garde passe-bas 16,5 kHz à 44,1 kHz, neutre en mesure 22,05 kHz', () => {
    expect(truePeakGuardHz(44100)).toBeGreaterThanOrEqual(16300);
    expect(truePeakGuardHz(44100)).toBeLessThanOrEqual(16700);
    expect(truePeakGuardHz(48000)).toBe(17500);
    expect(truePeakGuardHz(96000)).toBe(17500);
    expect(truePeakGuardHz(22050)).toBe(20000);
  });

  it('plafond adaptatif : visée -3,0 patterns (v15 it.2, TP morceau house/dnb -0,77/-0,94), cap 3,0, drive 50 %', () => {
    // maqâm mesuré v14 avant : patterns -1,32, morceau -0,78
    const adj = adaptiveCeiling(-1.32, -1.4, 3.5);
    expect(adj.delta).toBeCloseTo(1.7, 5);
    expect(adj.ceiling).toBeCloseTo(-3.1, 5);
    expect(adj.drive).toBeCloseTo(4.4, 5);
    expect(adaptiveCeiling(0.88, -2, 0).delta).toBe(3);
    expect(adaptiveCeiling(-3, -1.4, 0.3).delta).toBe(0);
    expect(adaptiveCeiling(-3, -1.4, 0.3)).toEqual({ ceiling: -1.4, drive: 0.3, delta: 0 });
  });
});

describe('v14 boue raga : porteurs mesurés traités, afro/flamenco intacts', () => {
  it('bourdon boue reps 33 % : coupe master profonde, coupe-bas pistes, retours', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({}), { blueprint: 'inde', strength: 0.95 });
    expect(g.project.master.eqLowMid ?? 0).toBeLessThanOrEqual(-3);
    expect(g.project.master.eqLowMid ?? 0).toBeGreaterThanOrEqual(-4.5);
    expect(g.project.master.eqLowMidFreq).toBe(270); // v15 : centre inde 240 -> 270 Hz (tabla dayan ~272 Hz)
    expect(byRole(g.project, 'chords').mixer.lowCut).toBeGreaterThanOrEqual(220);
    expect(byRole(g.project, 'counter').mixer.lowCut).toBeGreaterThanOrEqual(220);
    expect(byRole(g.project, 'perc').mixer.lowCut).toBeGreaterThanOrEqual(190);
    expect(g.project.fx.reverbLowCut ?? 0).toBeGreaterThanOrEqual(420);
    expect(g.project.fx.delayLowCut ?? 0).toBeGreaterThanOrEqual(440);
  });

  it('verrous lowCut respectés sur perc et harmoniques bourdon', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({}), { blueprint: 'inde', strength: 0.95, lockedOf: () => new Set(['lowCut']) });
    expect(byRole(g.project, 'perc').mixer.lowCut).toBe(100);
    expect(byRole(g.project, 'chords').mixer.lowCut).toBe(100);
  });

  it('afrobeat et flamenco : aucun nouveau levier boue v14', () => {
    const afro = spectralGuardrail(projectWith(), genreById('afrobeats'),
      shares({ sub: 0.27, low: 0.31, lowMid: 0.3, mid: 0.07, presence: 0.04, air: 0.011 }),
      { blueprint: 'afrobeat', strength: 0.95 });
    expect(byRole(afro.project, 'chords').mixer.lowCut).toBe(100);
    expect(byRole(afro.project, 'perc').mixer.lowCut).toBe(100);
    expect(afro.project.fx.reverbLowCut ?? 220).toBeLessThan(420);
    const flamenco = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0, low: 0.37, lowMid: 0.5, mid: 0.09, presence: 0.015, air: 0.015 }),
      { blueprint: 'flamenco-celtique-balkan', strength: 0.95 });
    expect(byRole(flamenco.project, 'chords').mixer.lowCut).toBe(100);
    expect(byRole(flamenco.project, 'perc').mixer.lowCut).toBe(100);
  });

  it('palmas flamenco exemptes de l\'airCut (air bulerías préservé)', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0, low: 0.37, lowMid: 0.5, mid: 0.09, presence: 0.015, air: 0.03 }),
      { blueprint: 'flamenco-celtique-balkan', strength: 0.95 });
    expect(byRole(g.project, 'perc').mixer.highCut).toBeGreaterThan(10000);
    expect(byRole(g.project, 'perc').mixer.eqHigh).toBe(0);
  });
});
