// Son v22 (inf18 lot A, 2026-12-19) : écart LUFS v21 0,9 LU hors
// jerseyclub (ukg visée fenêtres -12,2 livré -11,4 morceau,
// jerseyclub -11,8 → -11,2, dnb -12,0 → -12,3 : biais estimateur
// non constant), boue boom bap 25,0 % (visée 21, eqLowMid au
// plancher -4,8 @210, sample lowCut au plafond 200), maqâm
// 17,1 % (visée 17), reculs boue ukg 20,9 / dnb 27,5 / lofi
// 15,8 % (tous sous leurs seuils ou au plancher).
// Bandes fines WAV v21 + simulations EQ : voir commentaires
// mixing.ts (postDriveMudTargets, songTrimDb v23).
import { describe, expect, it } from 'vitest';
import { genreById } from '../genres';
import {
  postDriveGuardrail, postDriveMudTargets, songTrimDb,
} from './mixing';
import { makeDrumTrack, makeSynthTrack, newProject } from '../../core/project';
import type { BandShares } from '../../audio/dsp/analysis';
import type { Project } from '../../core/types';

const shares = (over: Partial<BandShares>): BandShares => ({
  sub: 0.25, low: 0.3, lowMid: 0.2, mid: 0.12, presence: 0.04, air: 0.008,
  sideMid: 0.06, midEnergy: 0.01, ...over,
});

const projectWith = () => {
  const p = newProject('test');
  const tracks = [
    makeDrumTrack('kick'), makeSynthTrack('bass', 'piano'),
    makeDrumTrack('hat'), makeDrumTrack('snare'),
    makeSynthTrack('chords', 'piano'), makeSynthTrack('counter', 'piano'),
    makeSynthTrack('sample', 'piano'), makeSynthTrack('chops', 'piano'),
    makeSynthTrack('melody', 'piano'),
  ];
  for (const t of tracks) {
    t.mixer.volume = -10;
    t.mixer.lowCut = 125;
    t.mixer.eqLow = 0;
    t.mixer.eqMid = 0;
    t.mixer.eqHigh = 0;
    t.mixer.drive = 0.2;
  }
  return { ...p, tracks, master: { ...p.master, eqLowMid: 0, drive: 8 } } as Project;
};
const byRole = (p: Project, r: string) => p.tracks.find((t) => t.role === r)!;

// v23 (inf19) : le trim morceau complet passe du drive au
// post-limiteur (songTrimDb) — ukg v22 livré -11,5 pour -12,2
// visés malgré le recul de drive (limitation compensatrice).
// Mêmes cas mesurés, attentes = trim linéaire exact.
describe('v22/v23 LUFS morceau complet : trim post-limiteur exact', () => {
  it('ukg v21 : morceau -11,4 pour -12,2 visés → trim -0,8 dB', () => {
    expect(songTrimDb(-11.4, -12.2, -3.6)).toBe(-0.8);
  });
  it('dnb v21 : morceau -12,3 pour -12,0 visés → trim +0,3 dB', () => {
    expect(songTrimDb(-12.3, -12.0, -2.9)).toBe(0.3);
  });
  it('v25 zone morte 0,02 LU : -12,15 pour -12,2 visés trim -0,05', () => {
    expect(songTrimDb(-12.15, -12.2, -3)).toBe(-0.05);
    expect(songTrimDb(-12.21, -12.2, -3)).toBe(0);
  });
  it('poussée plafonnée par la crête vraie estimée -1,2 dBTP', () => {
    expect(songTrimDb(-13.5, -12.0, -1.4)).toBe(0.2);
    expect(songTrimDb(-13.5, -12.0, -1.0)).toBe(0);
  });
  it('trim borné ±1,5 dB même en écart extrême', () => {
    expect(songTrimDb(-9, -12.2, -3)).toBe(-2.0); // v26 borne ±2,0
  });
});

describe('v22 boue : cibles resserrées à la fréquence mesurée', () => {
  it('ukg dédiée, lofi resserrée, générique inchangée', () => {
    expect(postDriveMudTargets(false, 'ukg'))
      .toMatchObject({ threshold: 0.21, aim: 0.19, freq: 300, cap: 1.6, floor: -3.5 });
    expect(postDriveMudTargets(false, 'lofi'))
      .toMatchObject({ threshold: 0.17, aim: 0.15, freq: 320, cap: 1.6, floor: -3 });
    expect(postDriveMudTargets(false, 'trap'))
      .toMatchObject({ threshold: 0.24, aim: 0.21, freq: 290, cap: 2.2, floor: -4 });
  });
  it('boom bap plancher -6,0 (v26), maqâm visée 13,5 % @280 (v27), afrobeat plancher -6,0 (v27)', () => {
    expect(postDriveMudTargets(false, 'boombap'))
      .toMatchObject({ aim: 0.2, freq: 210, cap: 3.0, floor: -6.0 }); // v26
    expect(postDriveMudTargets('maghreb-levant'))
      .toMatchObject({ threshold: 0.165, aim: 0.135, freq: 280, floor: -5.4 });
    expect(postDriveMudTargets('afrobeat'))
      .toMatchObject({ aim: 0.185, cap: 2.6, floor: -6.0 }); // v27
  });
  it('ukg boue 20,9 : coupe centrée 300 Hz (ancien seuil générique muet)', () => {
    const p = projectWith();
    p.master.eqLowMid = -2.5;
    const g = postDriveGuardrail(p, genreById('ukg'),
      shares({ sub: 0.45, low: 0.14, lowMid: 0.209, mid: 0.119, presence: 0.071, air: 0.012 }));
    expect(g.moved).toBe(true);
    expect(g.project.master.eqLowMidFreq).toBe(300);
    expect(g.project.master.eqLowMid).toBeLessThan(-2.5);
  });
  it('lofi boue 15,8 : coupe centrée 320 Hz (eqLowMid resté -0,2 en v21)', () => {
    const p = projectWith();
    p.master.eqLowMid = -0.2;
    const g = postDriveGuardrail(p, genreById('lofi'),
      shares({ sub: 0.098, low: 0.489, lowMid: 0.158, mid: 0.216, presence: 0.032, air: 0.008 }));
    expect(g.project.master.eqLowMidFreq).toBe(320);
    expect(g.project.master.eqLowMid).toBeLessThan(-0.2);
  });
  it('boom bap boue 25 : coupe sous -4,8, sample lowCut >200 et eqLow -1,5', () => {
    const p = projectWith();
    p.master.eqLowMid = -4.8;
    byRole(p, 'chops').mixer.lowCut = 200;
    byRole(p, 'chops').mixer.eqLow = -4.5;
    const g = postDriveGuardrail(p, genreById('boombap'),
      shares({ sub: 0.37, low: 0.246, lowMid: 0.25, mid: 0.045, presence: 0.078, air: 0.01 }));
    expect(g.project.master.eqLowMid).toBeLessThan(-4.8);
    expect(g.project.master.eqLowMid).toBeGreaterThanOrEqual(-6.0); // v26 plancher
    expect(byRole(g.project, 'chops').mixer.lowCut).toBeGreaterThan(200);
    expect(byRole(g.project, 'chops').mixer.eqLow).toBe(-6);
  });
  it('maqâm boue 17,1 : coupe centrée 280 Hz sous -4,8', () => {
    const p = projectWith();
    p.master.eqLowMid = -4.8;
    const g = postDriveGuardrail(p, genreById('trap'),
      shares({ sub: 0.238, low: 0.327, lowMid: 0.171, mid: 0.2, presence: 0.04, air: 0.024 }),
      { blueprint: 'maghreb-levant' });
    expect(g.project.master.eqLowMidFreq).toBe(280);
    expect(g.project.master.eqLowMid).toBeLessThan(-4.8);
  });
  it('dnb afrobeat boue 27,5 : coupe sous l\'ancien plancher -4', () => {
    const p = projectWith();
    p.master.eqLowMid = -4;
    const g = postDriveGuardrail(p, genreById('dnb'),
      shares({ sub: 0.108, low: 0.452, lowMid: 0.275, mid: 0.087, presence: 0.056, air: 0.021 }),
      { blueprint: 'afrobeat' });
    expect(g.project.master.eqLowMid).toBeLessThan(-4);
    expect(g.project.master.eqLowMid).toBeGreaterThanOrEqual(-6.0); // v27 plancher
  });
});
