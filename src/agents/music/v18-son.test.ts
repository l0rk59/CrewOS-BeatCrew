// Son v18 (variance suite + panic, 2026-12-19) : variante 3
// jerseyclub panic moteur Node déterministe au sampling/mastering
// (non re-prouvée en v17), écart LUFS appuis 0,5 LU hors v3, sub
// dnb 8,8 / lofi 9,6 %, air reggaeton 0,9 / amapiano 0,5 %, boue
// ukg 26,1 % + présence 12,7 %, boom bap boue 33,8 % / médium
// 1,2 % / side-mid 0,009, maqâm boue 19,1 % pour 17 visés.
// Causes v18 : solos mix en lots de 6 contextes offline (panic),
// aucun retry/dégradation sur les rendus de mesure (un échec
// tuait la production), seuils air mat trop bas, seuil boue
// livraison 28 % au-dessus de la boue ukg, 2 passes post-drive
// insuffisantes en écart sévère, leviers sub/largeur trop doux.
import { describe, expect, it } from 'vitest';
import { genreById } from '../genres';
import {
  deliveryLufsAim, deliveryTrimCap, postDriveGuardrail,
  postDriveMudTargets, renderWithRetry,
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
    makeDrumTrack('hat'), makeDrumTrack('perc'), makeDrumTrack('snare'),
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
    t.mixer.highCut = 9000;
    t.mixer.drive = 0;
    t.mixer.reverb = 0.2;
    t.mixer.chorus = 0;
    t.mixer.width = 0.4;
    t.mixer.pan = 0;
  }
  return { ...p, tracks, master: { ...p.master, eqLowMid: 0, eqLow: 0, eqPresence: 0, drive: 8, width: 1.45 } };
};
const byRole = (p: Project, r: string) => p.tracks.find((t) => t.role === r)!;

describe('v18 panic moteur : retry borné, abort jamais relancé', () => {
  it('échec transitoire puis succès : une relance', async () => {
    let calls = 0;
    const out = await renderWithRetry(async () => {
      calls++;
      if (calls === 1) throw new Error('GenericFailure');
      return 42;
    });
    expect(out).toBe(42);
    expect(calls).toBe(2);
  });
  it('double échec : propagé après exactement une relance', async () => {
    let calls = 0;
    await expect(renderWithRetry(async () => {
      calls++;
      throw new Error('GenericFailure');
    })).rejects.toThrow('GenericFailure');
    expect(calls).toBe(2);
  });
  it('AbortError : jamais relancé', async () => {
    let calls = 0;
    const abort = new Error('aborted');
    abort.name = 'AbortError';
    await expect(renderWithRetry(async () => {
      calls++;
      throw abort;
    })).rejects.toThrow('aborted');
    expect(calls).toBe(1);
  });
});

describe('v18 visée loudness resserrée', () => {
  it('fourchette [-12,6 ; -11,4]', () => {
    expect(deliveryLufsAim(-8)).toBe(-11.87); // v25
    expect(deliveryLufsAim(-12)).toBe(-12);
    expect(deliveryLufsAim(-14)).toBe(-12.03); // v25 fourchette [-12,03;-11,87]
  });
  it('cap trim jamais sous drive + marge crest (reggaeton/ukg bloqués)', () => {
    // cap budget -2,4+3=0,6, drive courant 0,6, crest 10 : +1,5 possible
    expect(deliveryTrimCap(-2.4, 0.6, 10)).toBe(2.1);
    expect(deliveryTrimCap(5, 0, 12.3)).toBe(9.5);
    expect(deliveryTrimCap(5, 8, 8)).toBe(9);
  });
});

describe('v18 boue livraison : seuil sous la boue ukg, caps relevés', () => {
  it('sans blueprint : seuil 24 %, visée 21 %, plancher -3', () => {
    const t = postDriveMudTargets(false)!;
    expect(t.threshold).toBe(0.24);
    expect(t.aim).toBe(0.21);
    expect(t.floor).toBe(-4); // v19 : boom bap arrêté au plancher -3, boue 34,3 %
    expect(t.cap).toBe(2.2); // v19
  });
  it('ukg boue 26,1 % : corrigée en livraison (ancien seuil 28 %)', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('ukg'),
      shares({ lowMid: 0.261, presence: 0.05 }));
    expect(g.moved).toBe(true);
    expect(g.project.master.eqLowMid).toBeLessThan(0);
  });
  it('boue à la visée ukg 19 % : aucun mouvement boue (v22)', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('ukg'),
      shares({ lowMid: 0.19, presence: 0.05 })); // v22 visée ukg dédiée
    expect(g.project.master.eqLowMid).toBe(0);
  });
});

describe('v18 air mat : seuil relevé hors trap', () => {
  it('reggaeton air 0,7 % présence 4,9 % : exciter déclenché', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('reggaeton'),
      shares({ sub: 0.35, air: 0.007, presence: 0.049 }));
    expect(byRole(g.project, 'hat').mixer.drive).toBe(0.12);
    expect(byRole(g.project, 'hat').mixer.highCut).toBe(14000);
  });
  it('amapiano air 0,5 % : exciter déclenché aussi', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('amapiano'),
      shares({ sub: 0.3, air: 0.005, presence: 0.033, lowMid: 0.145 }),
      { blueprint: 'amapiano' });
    expect(byRole(g.project, 'hat').mixer.drive).toBe(0.12);
  });
  it('trap air 0,7 % : ancien seuil, pas d’exciter (plafond cible 1,2 %)', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('trap'),
      shares({ sub: 0.5, air: 0.007, presence: 0.03 }));
    expect(byRole(g.project, 'hat').mixer.drive).toBe(0);
  });
  it('lofi air mat : caractère doux préservé, pas d’exciter', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('lofi'),
      shares({ sub: 0.2, air: 0.003, presence: 0.02 }));
    expect(byRole(g.project, 'hat').mixer.drive).toBe(0);
  });
});

describe('v18 sub effondré : levier renforcé', () => {
  it('dnb sub 8,8 % : basse +2,5 dB, eqLow +1, shelf master +1,5', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('dnb'),
      shares({ sub: 0.088, low: 0.377, lowMid: 0.2 }));
    expect(byRole(g.project, 'bass').mixer.volume).toBe(-7.5);
    expect(byRole(g.project, 'bass').mixer.eqLow).toBe(1);
    expect(g.project.master.eqLow).toBe(1.5);
  });
  it('sub 14 % : levier doux inchangé', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('dnb'),
      shares({ sub: 0.14, low: 0.35, lowMid: 0.2 }));
    expect(byRole(g.project, 'bass').mixer.volume).toBe(-8.5);
  });
});

describe('v18 présence sévère et image quasi mono (ukg / boom bap)', () => {
  it('présence 12,7 % : eqPresence -1,5, mélodie reculée, rim adouci', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('ukg'),
      shares({ lowMid: 0.261, presence: 0.127, air: 0.018 }));
    expect(g.project.master.eqPresence).toBe(-1.5);
    expect(byRole(g.project, 'melody').mixer.volume).toBe(-10.7);
    expect(byRole(g.project, 'melody').mixer.eqHigh).toBe(-1.5);
    expect(byRole(g.project, 'snare').mixer.eqHigh).toBe(-1);
  });
  it('side/mid 0,009 : chorus sample + width renforcée', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('boombap'),
      shares({ sub: 0.14, low: 0.47, lowMid: 0.338, mid: 0.012, sideMid: 0.009, air: 0.004, presence: 0.035 }));
    expect(byRole(g.project, 'chops').mixer.chorus).toBe(0.18);
    expect(byRole(g.project, 'chops').mixer.width).toBe(0.7);
    // médium quasi absent : eqMid +2 sur le sample
    expect(byRole(g.project, 'chops').mixer.eqMid).toBe(2);
  });
  it('verrous Lorenzo : chorus/width/volume verrouillés intacts', () => {
    const p = projectWith();
    const lockedOf = () => new Set(['chorus', 'width', 'volume']);
    const g = postDriveGuardrail(p, genreById('boombap'),
      shares({ sub: 0.14, low: 0.47, lowMid: 0.338, mid: 0.012, sideMid: 0.009, air: 0.004, presence: 0.035 }),
      { lockedOf });
    expect(byRole(g.project, 'chops').mixer.chorus).toBe(0);
    expect(byRole(g.project, 'chops').mixer.width).toBe(0.4);
    expect(byRole(g.project, 'chops').mixer.volume).toBe(-10);
  });
});
