// Son v13 (base ba1139c, mesures 2026-12-18) :
// 1. True-peak bulerías : le -0,62 dBTP du rapport v12 était une
//    mesure mono ; par canal, le WAV v12 mesure +0,88 dBTP
//    (polyphase 4x et FFT 4x d'accord, plafond échantillon -2,0
//    tenu). Afro -0,84, libre -0,42, soleá -0,78 aussi > -1.
//    Fix : passe-bas garde ~16 kHz avant le clip final (simulation
//    sur WAV v12 : bulerías TP -0,98, RMS -0,01 dB) + plafond
//    adaptatif mesuré sur le hook à 44,1 kHz dans autoMaster.
// 2. Boue relative en hausse v12 (maqâm 25,5 / raga 33,3 /
//    amapiano 21,4 %) : les seuils d'action canal (32/40 % reps)
//    ne se déclenchaient jamais. Seuils bourdon 26 %, amapiano
//    20 %, visées master resserrées, afro/flamenco inchangés.
// 3. Corps maqâm encore première bande (49,8 % morceau) :
//    plafond corps bourdon 44 -> 40 %.
import { describe, expect, it } from 'vitest';
import { genreById } from '../genres';
import { adaptiveCeiling, spectralGuardrail, spectralTargetsFor } from './mixing';
import { truePeakGuardHz } from '../../audio/engine/graph';
import { makeDrumTrack, makeSynthTrack, newProject } from '../../core/project';
import type { BandShares } from '../../audio/dsp/analysis';
import type { Project } from '../../core/types';

const shares = (over: Partial<BandShares>): BandShares => ({
  sub: 0.1, low: 0.3, lowMid: 0.28, mid: 0.07, presence: 0.015, air: 0.01,
  sideMid: 0.05, midEnergy: 0.01, ...over,
});

const projectWith = () => {
  const p = newProject('test');
  const tracks = [
    makeDrumTrack('kick'), makeSynthTrack('bass', 'piano'),
    makeSynthTrack('melody', 'flute'), makeSynthTrack('chords', 'epiano'),
    makeSynthTrack('counter', 'flute'), makeSynthTrack('pad', 'pad'),
  ];
  for (const t of tracks) {
    t.mixer.volume = -10;
    t.mixer.lowCut = 110;
    t.mixer.eqLow = 0;
    t.mixer.eqMid = 0;
    t.mixer.eqHigh = 0;
    t.mixer.reverb = 0.25;
  }
  return { ...p, tracks };
};
const byRole = (p: Project, r: string) => p.tracks.find((t) => t.role === r)!;

describe('v13 true-peak : garde HF + plafond adaptatif mesuré', () => {
  it('garde passe-bas ~16 kHz à 44,1 kHz, neutre en mesure 22,05 kHz', () => {
    // v14 : garde remontée à 16,5 kHz (air palmas), voir v14-son.test.ts
    expect(truePeakGuardHz(44100)).toBeGreaterThanOrEqual(16300);
    expect(truePeakGuardHz(44100)).toBeLessThanOrEqual(16700);
    expect(truePeakGuardHz(48000)).toBeGreaterThanOrEqual(truePeakGuardHz(44100));
    expect(truePeakGuardHz(48000)).toBeLessThanOrEqual(17500);
    expect(truePeakGuardHz(96000)).toBe(17500);
    expect(truePeakGuardHz(22050)).toBe(20000);
  });

  it('plafond adaptatif : excès mesuré descend le plafond, drive compense 70 %', () => {
    // v14 : visée -2,6 patterns, cap 2,6, compensation 50 %
    // (maqâm patterns -1,32 -> morceau -0,78 mesuré harnais
    // réparé), voir v14-son.test.ts
    const adj = adaptiveCeiling(-1, -2, 0.4);
    expect(adj.delta).toBeCloseTo(2, 5); // v15 it.2 visée -3,0
    expect(adj.ceiling).toBeCloseTo(-4, 5);
    expect(adj.drive).toBeCloseTo(1.4, 5);
    expect(adaptiveCeiling(0.88, -2, 0).delta).toBe(3);
    expect(adaptiveCeiling(-1.41, -2, 0.6).delta).toBeCloseTo(1.6, 5); // bulerías patterns mesurés
    expect(adaptiveCeiling(-3, -1.4, 0.3).delta).toBe(0);
    expect(adaptiveCeiling(-3, -1.4, 0.3)).toEqual({ ceiling: -1.4, drive: 0.3, delta: 0 });
  });
});

describe('v13 boue : seuils d’action atteignables, afro/flamenco intacts', () => {
  it('bourdon boue reps 28 % : actions canal + master partent (avant seuil 32 %)', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ lowMid: 0.28 }), { blueprint: 'maghreb-levant', strength: 0.95 });
    expect(byRole(g.project, 'chords').mixer.lowCut).toBeGreaterThan(110);
    expect(byRole(g.project, 'melody').mixer.lowCut).toBeGreaterThan(110);
    expect(byRole(g.project, 'chords').mixer.reverb).toBeLessThan(0.25);
    expect(g.project.master.eqLowMid ?? 0).toBeLessThan(0);
    expect(g.project.master.eqLowMidFreq).toBe(230); // v15 : centre maghreb 240 -> 230 Hz (boue 120-200 mesurée)
    expect(g.project.fx.reverbLowCut ?? 0).toBeGreaterThanOrEqual(320);
  });

  it('amapiano boue reps 22 % : coupe master + canal, loudness compensé après', () => {
    const g = spectralGuardrail(projectWith(), genreById('amapiano'),
      shares({ sub: 0.21, low: 0.43, lowMid: 0.22, presence: 0.03, air: 0.007 }),
      { blueprint: 'amapiano', strength: 0.95 });
    expect(g.project.master.eqLowMid ?? 0).toBeLessThan(0);
    expect(byRole(g.project, 'chords').mixer.lowCut).toBeGreaterThan(110);
  });

  it('afrobeat boue reps 30 % et flamenco 50 % : aucun nouveau levier boue', () => {
    const afro = spectralGuardrail(projectWith(), genreById('afrobeats'),
      shares({ sub: 0.27, low: 0.31, lowMid: 0.3, presence: 0.04, air: 0.011 }),
      { blueprint: 'afrobeat', strength: 0.95 });
    expect(byRole(afro.project, 'chords').mixer.lowCut).toBe(110);
    // v15 : afrobeat boue morceau 29,5 % eqLowMid resté 0 — la
    // coupe master part dès 24 % reps (canal inchangé ci-dessus)
    expect(afro.project.master.eqLowMid ?? 0).toBeLessThan(0);
    const flamenco = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0, low: 0.37, lowMid: 0.5, presence: 0.015, air: 0.015 }),
      { blueprint: 'flamenco-celtique-balkan', strength: 0.95 });
    expect(byRole(flamenco.project, 'chords').mixer.lowCut).toBe(110);
  });

  it('verrous respectés sur les nouvelles actions boue', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ lowMid: 0.28 }),
      { blueprint: 'inde', strength: 0.95, lockedOf: () => new Set(['lowCut', 'reverb', 'eqLow']) });
    expect(byRole(g.project, 'chords').mixer.lowCut).toBe(110);
    expect(byRole(g.project, 'chords').mixer.reverb).toBe(0.25);
    expect(byRole(g.project, 'chords').mixer.eqLow).toBe(0);
  });
});

describe('v13 corps maqâm : plafond bourdon 40 %', () => {
  it('cibles corps bourdon 40 %, autres univers inchangés', () => {
    expect(spectralTargetsFor('trap', 'maghreb-levant').body).toEqual([0.03, 0.36]);
    expect(spectralTargetsFor('trap', 'inde').body).toEqual([0.03, 0.36]);
    expect(spectralTargetsFor('amapiano', 'amapiano').body).toEqual([0.14, 0.45]);
    expect(spectralTargetsFor('afrobeats', 'afrobeat').body).toEqual([0.14, 0.32]);
    expect(spectralTargetsFor('trap', 'flamenco-celtique-balkan').body).toEqual([0.05, 0.65]);
  });

  it('corps reps 43 % (sous l’ancien plafond 44) déclenche bodyCut + eqMid', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ low: 0.43 }), { blueprint: 'maghreb-levant', strength: 0.95 });
    expect(byRole(g.project, 'bass').mixer.eqLow).toBeLessThan(0);
    expect(byRole(g.project, 'melody').mixer.eqMid).toBeGreaterThan(0);
  });
});
