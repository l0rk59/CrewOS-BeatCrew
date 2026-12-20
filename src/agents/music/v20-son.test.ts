// Son v20 (inf16 constance, 2026-12-19) : écart LUFS hors
// jerseyclub 1,5 LU non réduit en v19, boue boom bap 26,4 %
// (visée 21), maqâm 18,8 (17), dnb corps 46,1/boue 28,2, air
// reggaeton 0,8 %, boue lofi/jersey en hausse.
// Diagnostic : (1) fenêtres froides vs pré-roll 32 pas identiques
// (±0,02 LU ukg) — la cause LUFS est l'ordre final : trim sur la
// visée puis plafond adaptatif qui remonte le drive (+1,3 ukg,
// +0,4 reggaeton/dnb) sans re-vérification. (2) Stems projets
// v18b : percussions/snare portent la boue (djembe-tone 97 %
// solo, darbuka/riq 91/82 %, snare boom bap 61 %) et n'étaient
// jamais touchées ; accords pluck 86 %, brass 87 % ; air
// reggaeton dans snare (50 %) et mélodie (31 %), hat 17 % déjà
// au plafond eqHigh.
import { describe, expect, it } from 'vitest';
import { genreById } from '../genres';
import {
  postDriveGuardrail, postDriveMudTargets, tpAfterCeilingDrop,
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
    makeDrumTrack('djembe-tone' as never, { role: 'perc' }),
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

describe('v20 LUFS : plafond adaptatif avant trim final', () => {
  it('TP estimé après baisse plafond : moitié de la baisse créditée', () => {
    // ukg v19 : TP fenêtres -0,53, plafond -3,0 -> -5,5 (adaptatif)
    expect(tpAfterCeilingDrop(-0.53, 2.5)).toBeCloseTo(-1.78, 2);
    // déjà sous -1,2 : la garde finale ne redescend plus le plafond
    expect(tpAfterCeilingDrop(-0.53, 2.5)).toBeLessThan(-1.2);
    expect(tpAfterCeilingDrop(-2, 0)).toBe(-2);
    expect(tpAfterCeilingDrop(-0.5, -1)).toBe(-0.5);
  });
});

describe('v20 boue : porteurs stems percussions/snare/accords', () => {
  it('dnb blueprint afrobeat boue 28,2 corps 46,1 : perc/snare/contre reculés, corps traité', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('dnb'),
      shares({ sub: 0.102, low: 0.461, lowMid: 0.282, mid: 0.092, presence: 0.044, air: 0.019 }),
      { blueprint: 'afrobeat' });
    expect(g.moved).toBe(true);
    expect(byRole(g.project, 'perc').mixer.lowCut).toBeGreaterThanOrEqual(180);
    expect(byRole(g.project, 'perc').mixer.eqLow).toBe(-1.5); // v27 afrobeat
    expect(byRole(g.project, 'perc').mixer.volume).toBe(-11); // v27
    expect(byRole(g.project, 'counter').mixer.volume).toBe(-11); // v27
    expect(byRole(g.project, 'counter').mixer.lowCut).toBeGreaterThan(125);
    expect(byRole(g.project, 'snare').mixer.lowCut).toBeGreaterThanOrEqual(120);
    expect(byRole(g.project, 'snare').mixer.eqLow).toBe(-0.4);
    // corps afro >44 % : basse/kick reculés (eqLow ou fader)
    expect(byRole(g.project, 'bass').mixer.volume).toBeLessThan(-10);
  });
  it('maqâm boue 18,8 : percussions coupe-bas bourdon 300, saturation kick reculée en boue sévère', () => {
    const p = projectWith();
    byRole(p, 'perc').mixer.lowCut = 220;
    const g = postDriveGuardrail(p, genreById('trap'),
      shares({ sub: 0.229, low: 0.328, lowMid: 0.24, mid: 0.193, presence: 0.037, air: 0.024 }),
      { blueprint: 'maghreb-levant' });
    expect(byRole(g.project, 'perc').mixer.lowCut).toBe(297); // plafond bourdon 300
    expect(byRole(g.project, 'kick').mixer.drive).toBe(0.16);
    // basse non-808 : saturation intacte (elle vit en corps)
    expect(byRole(g.project, 'bass').mixer.drive).toBe(0.2);
  });
  it('boom bap boue 26,4 : snare traitée, sample plafond 200 inchangé', () => {
    const p = projectWith();
    byRole(p, 'sample').mixer.lowCut = 200;
    const g = postDriveGuardrail(p, genreById('boombap'),
      shares({ sub: 0.358, low: 0.257, lowMid: 0.264, mid: 0.044, presence: 0.068, air: 0.009 }));
    expect(byRole(g.project, 'snare').mixer.eqLow).toBe(-0.4);
    expect(byRole(g.project, 'sample').mixer.lowCut).toBe(230); // v22 plafond boombap
    // saturation kick intacte hors bourdon (itération mesurée :
    // la couper déplace la part relative vers la boue du sample)
    expect(byRole(g.project, 'kick').mixer.drive).toBe(0.2);
  });
  it('verrous respectés sur les nouveaux leviers', () => {
    const p = projectWith();
    const lockedOf = () => new Set(['lowCut', 'eqLow', 'volume', 'drive']);
    const g = postDriveGuardrail(p, genreById('dnb'),
      shares({ sub: 0.102, low: 0.461, lowMid: 0.282, mid: 0.092, presence: 0.044 }),
      { blueprint: 'afrobeat', lockedOf });
    expect(byRole(g.project, 'perc').mixer.lowCut).toBe(125);
    expect(byRole(g.project, 'perc').mixer.volume).toBe(-10);
    expect(byRole(g.project, 'snare').mixer.eqLow).toBe(0);
  });
});

describe('v20 boue lofi/jersey : cibles douces par genre', () => {
  it('cibles lofi/jerseyclub sous le seuil générique', () => {
    expect(postDriveMudTargets(false, 'lofi')).toMatchObject({ threshold: 0.17, aim: 0.15 }); // v22;
    expect(postDriveMudTargets(false, 'jerseyclub')).toMatchObject({ threshold: 0.16, aim: 0.14 });
    expect(postDriveMudTargets(false, 'ukg')).toMatchObject({ threshold: 0.21, aim: 0.19 }) // v22 ukg dédiée;
    expect(postDriveMudTargets('afrobeat', 'lofi')).toMatchObject({ aim: 0.185 }) // v22;
  });
  it('lofi boue 18,9 : coupe douce, plancher -2,5', () => {
    const p = projectWith();
    p.master.eqLowMid = 1.2; // signature matchTone v19
    const g = postDriveGuardrail(p, genreById('lofi'),
      shares({ sub: 0.087, low: 0.47, lowMid: 0.189, mid: 0.217, presence: 0.03, air: 0.007 }));
    expect(g.moved).toBe(true);
    expect(g.project.master.eqLowMid).toBeLessThan(1.2);
    expect(g.project.master.eqLowMid).toBeGreaterThanOrEqual(-2.5);
  });
});

describe('v20 air reggaeton : porteurs snare/mélodie', () => {
  it('air 0,57 % présence 3,6 % : snare levée, mélodie éclaircie', () => {
    const p = projectWith();
    byRole(p, 'melody').mixer.highCut = 12000;
    const g = postDriveGuardrail(p, genreById('reggaeton'),
      shares({ sub: 0.454, low: 0.189, lowMid: 0.255, mid: 0.06, presence: 0.036, air: 0.0057 }));
    expect(g.moved).toBe(true);
    expect(byRole(g.project, 'snare').mixer.volume).toBe(-9.3);
    expect(byRole(g.project, 'melody').mixer.eqHigh).toBe(1.5);
    expect(byRole(g.project, 'melody').mixer.highCut).toBe(16000);
    expect(byRole(g.project, 'hat').mixer.eqHigh).toBeGreaterThan(0);
  });
});
