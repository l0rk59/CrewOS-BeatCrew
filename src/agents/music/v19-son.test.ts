// Son v19 (inf15 constance, 2026-12-19) : écart LUFS entre appuis
// 2,3 LU non réduit en v18 (hors jerseyclub 1,4), boue dnb 30,6 /
// boom bap 34,3 / amapiano 15,1 / maqâm 19,1 %, sub lofi 5,7 %.
// Diagnostic mesuré sur les 6 WAV v18 découpés aux fenêtres de
// livraison : la fenêtre frontière 32/32 sur-lisait le LUFS
// ukg +1,07 / dnb +0,94 et sous-lisait la boue partout (biais
// -4,4 pts, dnb 21,3 % fenêtres contre 30,3 % morceau : aucune
// coupe post-drive). Milieu-128 : MAE LUFS 0,24, boue MAE 0,9 pt.
// Lofi : fondamentales basse MIDI 39/44 (78/104 Hz, dans le corps
// 60-120, corps morceau 60,7 %) — remonter la basse nourrissait
// le corps ; couche sub sinus à l'octave à la place.
import { describe, expect, it } from 'vitest';
import { genreById } from '../genres';
import {
  boundaryTpWindow, deliveryLufsAim, deliveryWindows,
  postDriveGuardrail, postDriveMudTargets, spectralGuardrail,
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
  }
  const bass = tracks.find((t) => t.role === 'bass')!;
  bass.bass = {
    preset: 'finger', type: 'finger', decay: 0.8, punch: 0.33,
    drive: 0.25, glide: 0.04, tone: 0.48, gain: -4,
  };
  return { ...p, tracks, master: { ...p.master, eqLowMid: 0, drive: 8 } } as Project;
};
const byRole = (p: Project, r: string) => p.tracks.find((t) => t.role === r)!;
const span = (patternId: string, start: number, len: number, muted: string[] = []) => ({
  section: { patternId, muted, fx: {} }, start, end: start + len,
});

describe('v19 fenêtres livraison milieu-128', () => {
  it('fenêtre centrée dans la plus longue occurrence, 128 pas', () => {
    const w = deliveryWindows([
      span('intro', 0, 256), span('drop', 256, 256), span('drop', 512, 256),
    ]);
    expect(w).toHaveLength(2);
    const drop = w.find((x) => x.weight === 512)!;
    // milieu de [256,512) : 256 + (256-128)/2 = 320, pas la frontière 224
    expect(drop.fromStep).toBe(320);
    expect(drop.toStep).toBe(448);
  });
  it('section courte : fenêtre 128 centrée, jamais négative', () => {
    const w = deliveryWindows([span('intro', 0, 64), span('drop', 64, 128)]);
    for (const x of w) {
      expect(x.fromStep).toBeGreaterThanOrEqual(0);
      expect(x.toStep - x.fromStep).toBe(128);
    }
  });
  it('sonde TP : frontière de l\'arrangement le plus lourd', () => {
    const probe = boundaryTpWindow([
      span('intro', 0, 256), span('drop', 256, 256), span('drop', 512, 256),
    ]);
    expect(probe).toEqual({ fromStep: 224, toStep: 288 });
    expect(boundaryTpWindow([span('intro', 0, 256)])).toBeNull();
  });
});

describe('v19 visée loudness resserrée', () => {
  it('fourchette [-12,03 ; -11,87] (v25)', () => {
    expect(deliveryLufsAim(-8)).toBe(-11.87); // v25
    expect(deliveryLufsAim(-12)).toBe(-12);
    expect(deliveryLufsAim(-14)).toBe(-12.03); // v25 fourchette [-12,03;-11,87]
  });
});

describe('v19 boue : caps/plancher renforcés', () => {
  it('cibles afrobeat/amapiano resserrées, sans blueprint cap 2,2 plancher -4', () => {
    expect(postDriveMudTargets('afrobeat')).toMatchObject({ threshold: 0.22, aim: 0.185, cap: 2.6 }); // v22;
    expect(postDriveMudTargets('amapiano')).toMatchObject({ threshold: 0.15, aim: 0.135 });
    expect(postDriveMudTargets(false)).toMatchObject({ cap: 2.2, floor: -4 });
  });
  it('boom bap boue 34,3 % : eqLowMid coupe franche, sample lowCut plafond 200', () => {
    const p = projectWith();
    byRole(p, 'sample').mixer.lowCut = 160;
    const g = postDriveGuardrail(p, genreById('boombap'),
      shares({ sub: 0.27, low: 0.26, lowMid: 0.343, mid: 0.042, presence: 0.079 }));
    expect(g.moved).toBe(true);
    expect(g.project.master.eqLowMid).toBeLessThanOrEqual(-2);
    expect(byRole(g.project, 'sample').mixer.lowCut).toBe(216); // v22 plafond boombap 230
    expect(byRole(g.project, 'sample').mixer.eqLow).toBe(-1.5); // v22 boombap
  });
  it('dnb (blueprint afrobeat) boue 30,6 % lue au milieu : corrigée', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('dnb'),
      shares({ sub: 0.115, low: 0.352, lowMid: 0.306, mid: 0.132, presence: 0.072, air: 0.023 }),
      { blueprint: 'afrobeat' });
    expect(g.moved).toBe(true);
    expect(g.project.master.eqLowMid).toBeLessThan(-1.5);
  });
  it('maqâm boue sévère : harmoniques bourdon -1,2 dB', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('trap'),
      shares({ sub: 0.23, low: 0.33, lowMid: 0.24, mid: 0.19, presence: 0.037 }),
      { blueprint: 'maghreb-levant' });
    expect(byRole(g.project, 'chords').mixer.volume).toBe(-11.2);
  });
});

describe('v19 sub lofi : couche sub à l\'octave', () => {
  it('post-drive sub 5,7 % corps 60,7 % : subLayer posée, fader/shelf intacts', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('lofi'),
      shares({ sub: 0.057, low: 0.607, lowMid: 0.168, mid: 0.145, presence: 0.018, air: 0.004 }));
    expect(g.moved).toBe(true);
    expect(byRole(g.project, 'bass').bass?.subLayer).toBe(0.3);
    expect(byRole(g.project, 'bass').mixer.volume).toBe(-10.7); // bodyHigh recule le corps, la couche porte le sub
    expect(g.project.master.eqLow).toBe(p.master.eqLow);
  });
  it('post-drive sub effondré corps sain : levier fader classique, pas de couche', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('dnb'),
      shares({ sub: 0.1, low: 0.35, lowMid: 0.2, presence: 0.05 }),
      { blueprint: 'afrobeat' });
    expect(byRole(g.project, 'bass').bass?.subLayer).toBeUndefined();
    expect(byRole(g.project, 'bass').mixer.volume).toBeGreaterThan(-10);
  });
  it('pré-drive spectral : sub effondré corps dominant -> couche 0,45', () => {
    const p = projectWith();
    const g = spectralGuardrail(p, genreById('lofi'),
      shares({ sub: 0.06, low: 0.6, lowMid: 0.17, mid: 0.14, presence: 0.02, air: 0.004, sideMid: 0.05 }));
    expect(byRole(g.project, 'bass').bass?.subLayer).toBe(0.45);
  });
  it('couche bornée 0,75 et types à sub propre intacts', () => {
    const p = projectWith();
    byRole(p, 'bass').bass!.subLayer = 0.6;
    const g = postDriveGuardrail(p, genreById('lofi'),
      shares({ sub: 0.057, low: 0.607, lowMid: 0.168, mid: 0.145, presence: 0.018, air: 0.004 }));
    expect(byRole(g.project, 'bass').bass?.subLayer).toBe(0.75);
    const p2 = projectWith();
    byRole(p2, 'bass').bass!.type = 'reese';
    const g2 = postDriveGuardrail(p2, genreById('lofi'),
      shares({ sub: 0.057, low: 0.607, lowMid: 0.168, mid: 0.145, presence: 0.018, air: 0.004 }));
    expect(byRole(g2.project, 'bass').bass?.subLayer).toBeUndefined();
  });
});
