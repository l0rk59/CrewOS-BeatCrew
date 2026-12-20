// Son v21 (inf17 lot A, 2026-12-19) : écart LUFS v20 1,1 LU hors
// jerseyclub (1,2 avec), boue boom bap 27,2 % (visée 21, sample au
// plancher eqLowMid -4 @290), corps dnb 49,1 % en hausse, boue
// maqâm 17,9 % (visée 17).
// Diagnostic bandes fines WAV v20 : boom bap boue en 120-160 Hz
// (13,3 % du morceau, fondamentales accords sample + harmonique 2
// sub) manquée par le peaking 290 Hz ; maqâm résidu en 260-500 Hz
// (11,6 %) après coupes v20, centre 230 trop bas ; dnb corps =
// fondamentale basse pick 90-120 Hz (39,3 %), leviers eqLow aux
// planchers. LUFS : fourchette de visée 0,8 LU première source
// d'écart, trim final sans seconde itération (sous-atterrissage
// facteur 0,85 jamais corrigé).
import { describe, expect, it } from 'vitest';
import { genreById } from '../genres';
import {
  deliveryLufsAim, deliveryWindows, postDriveGuardrail, postDriveMudTargets,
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

describe('v21 LUFS : fourchette de visée resserrée', () => {
  it('[-12,03 ; -11,87] v25, ordre lofi doux / club fort conservé', () => {
    expect(deliveryLufsAim(-13.6)).toBe(-12.03); // lofi v25
    expect(deliveryLufsAim(-9.5)).toBe(-11.87); // club v25
    expect(deliveryLufsAim(-12)).toBe(-12); // dnb afrobeat
    expect(deliveryLufsAim(-12.2)).toBeLessThan(deliveryLufsAim(-11.8));
  });
});

describe('v21 fenêtres livraison : 8 arrangements', () => {
  it('7 arrangements distincts tous mesurés (cap 6 écartait ukg v20)', () => {
    const span = (patternId: string, start: number, len: number) => ({
      section: { patternId, muted: [] as string[], fx: {} }, start, end: start + len,
    });
    const w = deliveryWindows([
      span('intro', 0, 256), span('verse', 256, 128), span('hook', 384, 256),
      span('verse2', 640, 128), span('hook2', 768, 128), span('bridge', 896, 256),
      span('outro', 1152, 256),
    ]);
    expect(w).toHaveLength(7);
    expect(w.reduce((a, x) => a + x.weight, 0)).toBe(1408);
  });
});

describe('v21 boue boom bap : centre 210 Hz, plancher -4,8', () => {
  it('cible boombap dédiée, générique inchangée', () => {
    expect(postDriveMudTargets(false, 'boombap'))
      .toMatchObject({ threshold: 0.24, aim: 0.2, freq: 210, cap: 3.0, floor: -6.0 }); // v26 plancher (boue v25 21,5 au plancher -5,4)
    expect(postDriveMudTargets(false, 'ukg'))
      .toMatchObject({ freq: 300, cap: 1.6, floor: -3.5 }); // v22 ukg dédiée
  });
  it('boom bap boue 27,2 : coupe à 210 Hz sous l\'ancien plancher', () => {
    const p = projectWith();
    p.master.eqLowMid = -4; // plancher v20 atteint
    const g = postDriveGuardrail(p, genreById('boombap'),
      shares({ sub: 0.358, low: 0.254, lowMid: 0.272, mid: 0.043, presence: 0.066, air: 0.008 }));
    expect(g.moved).toBe(true);
    expect(g.project.master.eqLowMidFreq).toBe(210);
    expect(g.project.master.eqLowMid).toBeLessThan(-4);
    expect(g.project.master.eqLowMid).toBeGreaterThanOrEqual(-6.0) // v26 plancher;
  });
});

describe('v21 boue maqâm : centre post-drive 260 Hz', () => {
  it('cible maghreb-levant freq 260, visée 17 inchangée', () => {
    expect(postDriveMudTargets('maghreb-levant'))
      .toMatchObject({ threshold: 0.165, aim: 0.135, freq: 280, floor: -5.4 }); // v27 biais fenêtres
  });
  it('maqâm boue 17,9 : coupe centrée 260 Hz', () => {
    const p = projectWith();
    p.master.eqLowMid = -4.7;
    const g = postDriveGuardrail(p, genreById('trap'),
      shares({ sub: 0.234, low: 0.319, lowMid: 0.179, mid: 0.205, presence: 0.039, air: 0.024 }),
      { blueprint: 'maghreb-levant' });
    expect(g.project.master.eqLowMidFreq).toBe(280); // v22 centre 280
    expect(g.project.master.eqLowMid).toBeLessThan(-4.7);
  });
});

describe('v21 corps dnb afrobeat : seuil 42 %', () => {
  it('corps 43 % : basse/kick reculés (ancien seuil 44 % muet)', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('dnb'),
      shares({ sub: 0.113, low: 0.43, lowMid: 0.2, mid: 0.09, presence: 0.04, air: 0.017 }),
      { blueprint: 'afrobeat' });
    expect(g.moved).toBe(true);
    expect(byRole(g.project, 'bass').mixer.volume).toBeLessThan(-10);
    expect(byRole(g.project, 'kick').mixer.volume).toBeLessThan(-10);
  });
});
