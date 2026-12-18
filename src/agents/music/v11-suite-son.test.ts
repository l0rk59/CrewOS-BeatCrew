// Suite son v11 (base 078c164, stems/diag mesurés 2026-12-18) :
// amapiano sub/loudness non réglés (morceau sub 8,3 %, corps
// 62,0 %, arrêté -16,5/-15,0 LUFS pour -12, punch 15,1/13,6 ;
// log FM solo 0,1 % sub / 96 % corps, crest 9,2 ; kick corps
// 63 %, woodblock crest 25,3, shekere 23,4) et boue maqâm encore
// première bande (41,9 % en 120-500 dont 34,3 % en 120-200,
// basse mutée 58 % de la boue solo, reps garde-fou 35,5 % sous
// le seuil d'action 40 %, peaking master 350 Hz à côté de
// l'étage dominant, présence 1,4 %).
// Corrections : registre basse 31-43 (bourdon + amapiano), couche
// sub-octave log, bodyCut amapiano sans eqLow basse, plancher
// eqLow master -1, budget limiteur 10,5, comp transitoires +0,26,
// seuil boue bourdon 32 %, peaking bas-médium 240 Hz en bourdon,
// présence bourdon, boost largeur plafonné sur porteurs de boue.
import { describe, expect, it } from 'vitest';
import { genreById } from '../genres';
import { limiterBudgetFor, ruleMix, spectralGuardrail, spectralTargetsFor } from './mixing';
import { applyEffectSuggestions, defaultEffectsRackState, suggestEffects } from '../../integration/effects-rack';
import { logSubGain } from '../../audio/engine/voices';
import { makeDrumTrack, makeSynthTrack, newProject, normalizeProject } from '../../core/project';
import type { BandShares } from '../../audio/dsp/analysis';
import type { Project } from '../../core/types';

const shares = (over: Partial<BandShares>): BandShares => ({
  sub: 0.08, low: 0.62, lowMid: 0.16, mid: 0.09, presence: 0.013, air: 0.002,
  sideMid: 0.06, midEnergy: 0.01, ...over,
});

const projectWith = () => {
  const p = newProject('test');
  const tracks = [
    makeDrumTrack('kick'), makeSynthTrack('bass', 'piano'),
    makeSynthTrack('melody', 'flute'), makeSynthTrack('chords', 'epiano'),
    makeSynthTrack('counter', 'flute'),
  ];
  for (const t of tracks) {
    t.mixer.volume = -10;
    t.mixer.lowCut = 110;
    t.mixer.eqLow = 0;
    t.mixer.eqHigh = 0;
    t.mixer.reverb = 0.25;
  }
  return { ...p, tracks };
};
const byRole = (p: Project, r: string) => p.tracks.find((t) => t.role === r)!;

describe('suite v11 amapiano : sub du log, kick recule', () => {
  it('couche sub-octave : pleine en 45-60 Hz de queue, éteinte en infra', () => {
    expect(logSubGain(98)).toBe(0.55); // queue 49 Hz
    expect(logSubGain(90)).toBe(0.55); // queue 45 Hz
    expect(logSubGain(65)).toBeCloseTo(0.157, 2); // queue 32,5 Hz, en retrait
    expect(logSubGain(55)).toBe(0); // queue 27,5 Hz : infra, rien
    expect(logSubGain(49)).toBe(0);
  });

  it('bodyCut amapiano : eqLow basse intact, volume kick coupé', () => {
    const g = spectralGuardrail(projectWith(), genreById('amapiano'), shares({}),
      { blueprint: 'amapiano', strength: 0.95 });
    expect(byRole(g.project, 'bass').mixer.eqLow).toBe(0);
    expect(byRole(g.project, 'bass').mixer.volume).toBe(-10);
    expect(byRole(g.project, 'kick').mixer.volume).toBeLessThan(-10);
    // verrou eqLow ne bloque plus la coupe volume kick
    const locked = spectralGuardrail(projectWith(), genreById('amapiano'), shares({}),
      { blueprint: 'amapiano', strength: 0.95, lockedOf: () => new Set(['eqLow']) });
    expect(byRole(locked.project, 'kick').mixer.volume).toBeLessThan(-10);
    // afrobeat inchangé : eqLow basse recule
    const afro = spectralGuardrail(projectWith(), genreById('afrobeats'), shares({}),
      { blueprint: 'afrobeat', strength: 0.95 });
    expect(byRole(afro.project, 'bass').mixer.eqLow).toBeLessThan(0);
  });

  it('budget limiteur amapiano (10,5 suite v11, 14,5 en v12), afro/rap/streaming inchangés', () => {
    expect(limiterBudgetFor('balanced', 'amapiano')).toBe(14.5);
    expect(limiterBudgetFor('balanced', 'afrobeat')).toBe(9);
    expect(limiterBudgetFor('balanced', 'maghreb-levant')).toBe(4.5);
    expect(limiterBudgetFor('streaming', 'amapiano')).toBe(2);
    expect(limiterBudgetFor('loud', 'amapiano')).toBe(7);
  });

  it('rack amapiano : woodblock comp 0,61 / transient -0,4, verrou respecté', () => {
    const p = projectWith();
    p.crew = { worldDeep: { blueprintId: 'amapiano' } } as Project['crew'];
    p.tracks.push(makeDrumTrack('snare'));
    const applied = applyEffectSuggestions(p, defaultEffectsRackState(), suggestEffects(p, defaultEffectsRackState())).project;
    expect(byRole(applied, 'snare').mixer.comp).toBe(0.61);
    expect(byRole(applied, 'snare').mixer.transient).toBe(-0.4);
    const afro = projectWith();
    afro.crew = { worldDeep: { blueprintId: 'afrobeat' } } as Project['crew'];
    afro.tracks.push(makeDrumTrack('snare'));
    const afroApplied = applyEffectSuggestions(afro, defaultEffectsRackState(), suggestEffects(afro, defaultEffectsRackState())).project;
    expect(byRole(afroApplied, 'snare').mixer.transient).toBe(0.5);
  });

  it('registre genre amapiano 33-48, comp transitoires renforcée', () => {
    const genre = genreById('amapiano');
    expect(genre.bass.low).toBe(33);
    expect(genre.bass.high).toBe(48);
    const p = projectWith();
    p.tracks.push(makeDrumTrack('snare'), makeDrumTrack('perc'));
    const mixed = ruleMix(p, genre);
    expect(byRole(mixed, 'kick').mixer.comp).toBeGreaterThan(0.55);
    expect(byRole(mixed, 'snare').mixer.comp).toBeGreaterThan(0.55);
    const afro = ruleMix(projectWith(), genreById('afrobeats'));
    expect(byRole(afro, 'kick').mixer.comp).toBe(0.35);
  });
});

describe('suite v11 maqâm : boue 120-200 traitée dès 32 % reps', () => {
  const maqamShares = shares({
    sub: 0.15, low: 0.45, lowMid: 0.355, mid: 0.031, presence: 0.007, air: 0.007, sideMid: 0.019,
  });

  it('lowCut harmoniques relevés, envois/retours reverb reculés, peaking 240 Hz', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'), maqamShares,
      { blueprint: 'maghreb-levant', strength: 0.95 });
    expect(byRole(g.project, 'chords').mixer.lowCut).toBeGreaterThan(110);
    expect(byRole(g.project, 'melody').mixer.lowCut).toBeGreaterThan(110);
    expect(byRole(g.project, 'chords').mixer.reverb).toBeLessThan(0.25);
    expect(g.project.fx.reverbLowCut).toBeGreaterThanOrEqual(320);
    expect(g.project.fx.delayLowCut).toBeGreaterThanOrEqual(340);
    expect(g.project.master.eqLowMid).toBeLessThan(0);
    expect(g.project.master.eqLowMidFreq).toBe(230); // v15 centre maghreb 230 Hz
  });

  it('présence bourdon ouverte, boost largeur plafonné sur accords/contre', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'), maqamShares,
      { blueprint: 'maghreb-levant', strength: 0.95 });
    expect(byRole(g.project, 'melody').mixer.eqHigh).toBeGreaterThan(0);
    expect(g.project.master.eqPresence).toBeGreaterThan(0);
    // accords/contre : +1,2 dB max malgré side/mid 0,019 ; mélodie libre
    expect(byRole(g.project, 'chords').mixer.volume).toBeLessThanOrEqual(-8.8);
    expect(byRole(g.project, 'counter').mixer.volume).toBeLessThanOrEqual(-8.8);
    expect(byRole(g.project, 'melody').mixer.volume).toBeGreaterThan(-8.8);
  });

  it('hors bourdon : seuil 40 % et 350 Hz inchangés', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'), maqamShares,
      { blueprint: 'afrobeat', strength: 0.95 });
    expect(byRole(g.project, 'chords').mixer.lowCut).toBe(110);
    expect(g.project.master.eqLowMidFreq).toBe(290); // v15 : afro coupe master dès 24 % reps, centre 290 Hz (canal inchangé)
    const flamenco = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ lowMid: 0.5, presence: 0.01, sideMid: 0.03 }),
      { blueprint: 'flamenco-celtique-balkan', strength: 0.95 });
    expect(byRole(flamenco.project, 'chords').mixer.lowCut).toBe(110);
    expect(flamenco.project.master.eqLowMidFreq).toBeUndefined();
  });

  it('verrous respectés : lowCut/reverb/volume jamais écrasés', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'), maqamShares,
      { blueprint: 'maghreb-levant', strength: 0.95, lockedOf: () => new Set(['lowCut', 'reverb', 'volume']) });
    expect(byRole(g.project, 'chords').mixer.lowCut).toBe(110);
    expect(byRole(g.project, 'chords').mixer.reverb).toBe(0.25);
    expect(byRole(g.project, 'chords').mixer.volume).toBe(-10);
  });

  it('plafond sub bourdon 55 % : le libre 808 ne se fait plus écraser', () => {
    expect(spectralTargetsFor('trap', 'maghreb-levant').sub).toEqual([0, 0.55]);
    expect(spectralTargetsFor('trap', 'inde').sub).toEqual([0, 0.55]);
    expect(spectralTargetsFor('amapiano', 'amapiano').sub).toEqual([0.25, 0.4]);
    expect(spectralTargetsFor('afrobeats', 'afrobeat').sub).toEqual([0.25, 0.4]);
  });

  it('eqLowMidFreq sanitizé 160-500, absent reste absent', () => {
    const base = newProject('test');
    const withFreq = normalizeProject({ ...base, master: { ...base.master, eqLowMidFreq: 9999 } });
    expect(withFreq.master.eqLowMidFreq).toBe(500);
    const without = normalizeProject(base);
    expect(without.master.eqLowMidFreq).toBeUndefined();
  });
});
