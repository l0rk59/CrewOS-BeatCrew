// Son v26 (inf22 lot SON, 2026-12-20) : résidus v25 mesurés
// morceaux complets chemin app — boom bap boue 21,5 % (visée
// 21, eqLowMid au plancher -5,4), amapiano genre libre boue
// 19,7 % sans correction famille (cible générique visée
// fenêtres 21), lofi TP -1,9 (v23 -1,7, plafond -3,2),
// dnb corps 46,7 % / boue 26,4 % (eqLowMid au plancher
// afrobeat -4,6, djembe-bass porteur de corps jamais touché).
// Simulations EQ peaking Q0,8 sur les WAV v25 : voir
// commentaires mixing.ts. Écart LUFS ≤0,20 tenu par
// construction v25, revérifié ici.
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
    makeSynthTrack('chops', 'piano'), makeSynthTrack('melody', 'piano'),
    makeDrumTrack('djembe-bass' as never, { role: 'perc' }),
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

describe('v26 écart LUFS ≤0,20 tenu (construction v25)', () => {
  it('fourchette 0,16 + zone morte 0,02×2 = 0,20 au pire cas', () => {
    const lo = deliveryLufsAim(-13.6);
    const hi = deliveryLufsAim(-9.5);
    expect(hi - lo).toBeCloseTo(0.16, 5);
    expect(songTrimDb(lo - 0.019, lo, -3)).toBe(0);
    expect(songTrimDb(hi + 0.019, hi, -3)).toBe(0);
    expect((hi + 0.019) - (lo - 0.019)).toBeLessThanOrEqual(0.2);
  });
  it('soleá v26 : trim sur TP morceau réel, pas estimation fenêtres', () => {
    // morceau mesuré -13,6 LUFS, TP réel avant trim -3,08 :
    // delta 1,57 tenu (borne v26 ±2,0, cap TP -1,2 non atteint)
    expect(songTrimDb(-13.6, -12.03, -3.08)).toBe(1.57);
    // l'ancienne estimation fenêtres -1,59 étranglait à +0,39
    expect(songTrimDb(-13.6, -12.03, -1.59)).toBe(0.39);
  });
});

describe('v26 amapiano genre libre : cible famille, pas générique', () => {
  it('visée fenêtres 17 % (fusion), blueprint pur 13,5 inchangé', () => {
    expect(postDriveMudTargets(false, 'amapiano'))
      .toMatchObject({ threshold: 0.19, aim: 0.17, freq: 290, floor: -4 });
    expect(postDriveMudTargets('amapiano'))
      .toMatchObject({ threshold: 0.15, aim: 0.135 });
    // générique des autres genres inchangée
    expect(postDriveMudTargets(false, 'trap'))
      .toMatchObject({ threshold: 0.24, aim: 0.21 });
  });
  it('variante 6 v25 fenêtres boue 21,0 : coupe + balance accords/contre', () => {
    const p = projectWith();
    p.master.eqLowMid = -1.0; // eqLowMid v25 livré
    const g = postDriveGuardrail(p, genreById('amapiano'),
      shares({ sub: 0.031, low: 0.415, lowMid: 0.21, mid: 0.173, presence: 0.09, air: 0.024 }));
    expect(g.moved).toBe(true);
    expect(g.project.master.eqLowMid).toBeLessThan(-1.0);
    expect(g.project.master.eqLowMidFreq).toBe(290);
    // balance piano amapiano étendue au genre : accords/contre
    // reculent, mélodie intacte
    expect(byRole(g.project, 'chords').mixer.volume).toBeLessThan(-10);
    expect(byRole(g.project, 'counter').mixer.volume).toBeLessThan(-10);
    expect(byRole(g.project, 'melody').mixer.volume).toBe(-10);
  });
});

describe('v26 boom bap / afrobeat : planchers eqLowMid reculés', () => {
  it('boom bap plancher -6,0 (v25 boue 21,5 au plancher -5,4)', () => {
    expect(postDriveMudTargets(false, 'boombap'))
      .toMatchObject({ aim: 0.2, freq: 210, cap: 3.0, floor: -6.0 });
    const p = projectWith();
    p.master.eqLowMid = -5.4; // plancher v25 atteint
    const g = postDriveGuardrail(p, genreById('boombap'),
      shares({ sub: 0.416, low: 0.241, lowMid: 0.215, mid: 0.047, presence: 0.07, air: 0.01 }));
    expect(g.project.master.eqLowMid).toBeLessThan(-5.4);
    expect(g.project.master.eqLowMid).toBeGreaterThanOrEqual(-6.0);
  });
  it('afrobeat plancher -6,0 v27 (dnb v25 boue 26,4 au plancher -4,6)', () => {
    expect(postDriveMudTargets('afrobeat'))
      .toMatchObject({ aim: 0.185, cap: 2.6, floor: -6.0 });
    const p = projectWith();
    p.master.eqLowMid = -4.6;
    const g = postDriveGuardrail(p, genreById('dnb'),
      shares({ sub: 0.048, low: 0.51, lowMid: 0.283, mid: 0.08, presence: 0.056, air: 0.023 }),
      { blueprint: 'afrobeat' });
    expect(g.project.master.eqLowMid).toBeLessThan(-4.6);
    expect(g.project.master.eqLowMid).toBeGreaterThanOrEqual(-6.0);
  });
});

describe('v26 corps dnb : djembe-bass et eqLow basse sévère', () => {
  it('corps fenêtres 51 % afrobeat : djembe-bass recule, basse eqLow coupée malgré couche sub', () => {
    const p = projectWith();
    const bass = byRole(p, 'bass');
    bass.bass = { preset: 'pickbass', type: 'pick', decay: 0.55, punch: 0.75, drive: 0.3, glide: 0.02, tone: 0.8, gain: -5, subLayer: 0.75 } as never;
    bass.mixer.eqLow = -5; // eqLow basse v25 livré
    const g = postDriveGuardrail(p, genreById('dnb'),
      shares({ sub: 0.048, low: 0.51, lowMid: 0.283, mid: 0.08, presence: 0.056, air: 0.023 }),
      { blueprint: 'afrobeat' });
    const perc = byRole(g.project, 'perc');
    expect(perc.mixer.volume).toBeLessThan(-10);
    expect(perc.mixer.eqLow).toBeLessThan(0);
    expect(byRole(g.project, 'bass').mixer.eqLow).toBe(-6);
  });
  it('hors afrobeat, djembe-bass intact (pas de recul générique)', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('dnb'),
      shares({ sub: 0.1, low: 0.55, lowMid: 0.2, mid: 0.08, presence: 0.04, air: 0.01 }));
    expect(byRole(g.project, 'perc').mixer.volume).toBe(-10);
  });
});

describe('v26 plafond adaptatif selon matière brillante (TP lofi)', () => {
  it('bright faible (lofi ~3,7 %) : visée fenêtres -2,7, delta réduit de 0,3', () => {
    // lofi v25 passe finale : TP fenêtres -2,50, plafond -2,7
    // → -3,2 en v25 ; bright faible : -2,7 → -2,9 seulement.
    const adj = adaptiveCeiling(-2.5, -2.7, -4.8, 0.037);
    expect(adj.delta).toBeCloseTo(0.2, 5);
    expect(adj.ceiling).toBeCloseTo(-2.9, 5);
    expect(adaptiveCeiling(-2.5, -2.7, -4.8).delta).toBeCloseTo(0.5, 5);
  });
  it('bright fort (ukg/dnb) ou inconnu : visée -3,0 inchangée', () => {
    expect(adaptiveCeiling(-1.9, -3.2, 5.2, 0.109).delta).toBeCloseTo(1.1, 5);
    expect(adaptiveCeiling(-1.9, -3.2, 5.2).delta).toBeCloseTo(1.1, 5);
    expect(adaptiveCeiling(-3.0, -1.4, 0.3, 0.1).delta).toBe(0);
    expect(adaptiveCeiling(-2.7, -1.4, 0.3, 0.03).delta).toBe(0);
  });
});
