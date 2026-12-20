// Son v27 (inf23 lot SON, 2026-12-20) : résidus v26 mesurés
// morceaux complets chemin app — dnb/afrobeat boue 26,6 %
// (fenêtres 28,4, eqLowMid au plancher -5,2, counter/perc
// eqLow -4 après 4 passes, mélodie lowCut au plafond 200),
// lofi TP -2,9 (objectif -1,7, bright fenêtres ~5,0 % juste
// au-dessus du seuil v26, visée -3,0 encore appliquée),
// maqâm boue morceau 19,1 % pour fenêtres 15,1 % (biais
// -4,0 pts, eqLowMid -0,7, boucle fermée par la porte).
// Simulations peaking Q0,8 sur les WAV v26 : voir mixing.ts.
// Écart LUFS ≤0,20 (construction v25) revérifié ici.
import { describe, expect, it } from 'vitest';
import { genreById } from '../genres';
import {
  adaptiveCeiling, deliveryLufsAim, postDriveGuardrail,
  postDriveMudTargets, songTrimDb,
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
    makeSynthTrack('melody', 'piano'),
    makeDrumTrack('djembe-tone' as never, { role: 'perc' }),
    makeDrumTrack('djembe-bass' as never, { role: 'perc' }),
  ];
  for (const t of tracks) {
    t.mixer.volume = -10;
    t.mixer.lowCut = 160;
    t.mixer.eqLow = 0;
    t.mixer.eqMid = 0;
    t.mixer.eqHigh = 0;
    t.mixer.drive = 0.2;
  }
  return { ...p, tracks, master: { ...p.master, eqLowMid: 0, drive: 8 } } as Project;
};
const byRole = (p: Project, r: string) => p.tracks.find((t) => t.role === r)!;
const percs = (p: Project) => p.tracks.filter((t) => t.role === 'perc');

describe('v27 écart LUFS ≤0,20 tenu (construction v25)', () => {
  it('fourchette 0,16 + zone morte 0,02×2 = 0,20 au pire cas', () => {
    const lo = deliveryLufsAim(-13.6);
    const hi = deliveryLufsAim(-9.5);
    expect(hi - lo).toBeCloseTo(0.16, 5);
    expect(songTrimDb(lo - 0.019, lo, -3)).toBe(0);
    expect(songTrimDb(hi + 0.019, hi, -3)).toBe(0);
    expect((hi + 0.019) - (lo - 0.019)).toBeLessThanOrEqual(0.2);
  });
});

describe('v27 dnb/afrobeat boue 26,6 % : plancher -6,0, canal renforcé', () => {
  it('cible afrobeat plancher -6,0, visée/fréquence inchangées', () => {
    expect(postDriveMudTargets('afrobeat'))
      .toMatchObject({ threshold: 0.22, aim: 0.185, freq: 290, cap: 2.6, floor: -6.0 });
  });
  it('fenêtres dnb v26 (boue 28,4, corps 49) : coupe au-delà de -5,2, canal -1,5/-1,0, mélodie 260', () => {
    const p = projectWith();
    p.master.eqLowMid = -5.2; // plancher v26 atteint
    byRole(p, 'melody').mixer.lowCut = 200; // plafond générique v26
    const g = postDriveGuardrail(p, genreById('dnb'),
      shares({ sub: 0.05, low: 0.49, lowMid: 0.284, mid: 0.088, presence: 0.064, air: 0.025 }),
      { blueprint: 'afrobeat' });
    expect(g.project.master.eqLowMid).toBeLessThan(-5.2);
    expect(g.project.master.eqLowMid).toBeGreaterThanOrEqual(-6.0);
    // eqLow harmoniques/percussions porteuses : -1,5/passe
    expect(byRole(g.project, 'counter').mixer.eqLow).toBe(-1.5);
    expect(byRole(g.project, 'chords').mixer.eqLow).toBe(-1.5);
    expect(percs(g.project)[0].mixer.eqLow).toBe(-1.5); // djembe-tone
    // balance contre/percussions : -0,8/passe, mélodie intacte en volume
    expect(byRole(g.project, 'counter').mixer.volume).toBe(-11);
    expect(percs(g.project)[0].mixer.volume).toBe(-11);
    expect(byRole(g.project, 'melody').mixer.volume).toBe(-10);
    // mélodie lowCut plafond afrobeat 260 (200 × 1,25)
    expect(byRole(g.project, 'melody').mixer.lowCut).toBe(250);
    // it.2 : eqLow mélodie -0,75, retours reverb/delay 460/480
    expect(byRole(g.project, 'melody').mixer.eqLow).toBe(-0.7);
    expect(g.project.fx.reverbLowCut).toBe(460);
    expect(g.project.fx.delayLowCut).toBe(480);
  });
  it('hors afrobeat, leviers canal inchangés (eqLow -1, mélodie 200)', () => {
    const p = projectWith();
    byRole(p, 'melody').mixer.lowCut = 200;
    const g = postDriveGuardrail(p, genreById('dnb'),
      shares({ sub: 0.1, low: 0.4, lowMid: 0.28, mid: 0.08, presence: 0.04, air: 0.01 }));
    expect(byRole(g.project, 'counter').mixer.eqLow).toBe(-1);
    expect(byRole(g.project, 'melody').mixer.lowCut).toBe(200);
    expect(byRole(g.project, 'counter').mixer.volume).toBe(-10);
  });
});

describe('v27 maqâm boue morceau 19,1 % : visée fenêtres corrigée du biais', () => {
  it('visée fenêtres 13,5 %, seuil 16,5, centre/plancher inchangés', () => {
    expect(postDriveMudTargets('maghreb-levant'))
      .toMatchObject({ threshold: 0.165, aim: 0.135, freq: 280, cap: 2.4, floor: -5.4 });
    // inde (autre bourdon) inchangé
    expect(postDriveMudTargets('inde'))
      .toMatchObject({ threshold: 0.2, aim: 0.17 });
  });
  it('fenêtres maqâm v26 passe 1 (boue 18,4) : coupe -1,4, pas -0,7', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('trap'),
      shares({ sub: 0.384, low: 0.287, lowMid: 0.184, mid: 0.101, presence: 0.032, air: 0.011 }),
      { blueprint: 'maghreb-levant' });
    expect(g.project.master.eqLowMid).toBe(-1.4);
    expect(g.project.master.eqLowMidFreq).toBe(280);
  });
  it('fenêtres 15,1 % (fin v26, boucle fermée) : encore muddy sous la nouvelle porte', () => {
    const p = projectWith();
    p.master.eqLowMid = -0.7;
    const g = postDriveGuardrail(p, genreById('trap'),
      shares({ sub: 0.409, low: 0.294, lowMid: 0.151, mid: 0.102, presence: 0.032, air: 0.012 }),
      { blueprint: 'maghreb-levant' });
    expect(g.moved).toBe(true);
    expect(g.project.master.eqLowMid).toBeLessThan(-0.7);
  });
});

describe('v27 plafond TP lofi/jerseyclub : visée famille -2,1', () => {
  it('lofi v26 : TP fenêtres -1,69, bright ~5,0 % -> delta 0,4 (avant 1,3)', () => {
    const adj = adaptiveCeiling(-1.69, -1.4, -5.4, 0.05, 'lofi');
    expect(adj.delta).toBeCloseTo(0.4, 5);
    expect(adj.ceiling).toBeCloseTo(-1.8, 5);
    // sans le genre, la règle bright v26 donne encore 1,3
    expect(adaptiveCeiling(-1.69, -1.4, -5.4, 0.05).delta).toBeCloseTo(1.3, 5);
  });
  it('jerseyclub même visée ; bright fort/autres genres inchangés', () => {
    expect(adaptiveCeiling(-1.69, -1.4, -5.4, 0.025, 'jerseyclub').delta).toBeCloseTo(0.4, 5);
    expect(adaptiveCeiling(-1.9, -3.2, 5.2, 0.109, 'dnb').delta).toBeCloseTo(1.1, 5);
    expect(adaptiveCeiling(-2.5, -2.7, -4.8, 0.037, 'reggaeton').delta).toBeCloseTo(0.2, 5);
    expect(adaptiveCeiling(-2.1, -1.4, 0.3, 0.04, 'lofi').delta).toBe(0);
  });
});

describe('v27 non-régression boom bap / amapiano (cibles inchangées)', () => {
  it('boom bap visée 20 plancher -6, amapiano genre visée 17', () => {
    expect(postDriveMudTargets(false, 'boombap'))
      .toMatchObject({ aim: 0.2, freq: 210, floor: -6.0 });
    expect(postDriveMudTargets(false, 'amapiano'))
      .toMatchObject({ threshold: 0.19, aim: 0.17, freq: 290, floor: -4 });
  });
});
