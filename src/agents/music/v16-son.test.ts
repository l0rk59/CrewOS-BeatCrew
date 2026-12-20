// Son v16 (reculs v15, 2026-12-18) : le garde-fou mesurait les
// patterns représentatifs AVANT le drive/limiteur (drive 0), sur les
// 64 premiers pas seulement, pondérés avec un plancher d'énergie
// pour l'intro — puis spectralClose jugeait « écarts petits » dès
// boue <= 42 %. Résultat mesuré v15 : amapiano boue morceau
// 23,2 -> 24,0 % (reps 9,9/15,8 %, drive +10,1 et saturation
// génèrent la boue 200-350 après la mesure, accords piano 53 % de
// la boue solo), boom bap régime app boue 34 % / médium 1,2 %
// inchangés (reps sous le seuil 28 %, eqLowMid signature +1,2
// conservé), maqâm boue relative 19,9 -> 22,2 % quand le corps
// baisse. v16 : reps = morceau complet (<=6 patterns distincts,
// fenêtres début+fin des patterns longs, pondération durée x
// énergie réelle), passe post-drive bornée (boue/médium/piano),
// spectralClose conscient boue+médium par famille.
import { describe, expect, it } from 'vitest';
import { genreById } from '../genres';
import {
  postDriveGuardrail, postDriveMudTargets, repWindows,
  representativePatterns, spectralClose, spectralTargetsFor,
} from './mixing';
import { makeDrumTrack, makeSynthTrack, newProject } from '../../core/project';
import type { BandShares } from '../../audio/dsp/analysis';
import type { Project } from '../../core/types';

const shares = (over: Partial<BandShares>): BandShares => ({
  sub: 0.2, low: 0.4, lowMid: 0.24, mid: 0.1, presence: 0.03, air: 0.007,
  sideMid: 0.06, midEnergy: 0.01, ...over,
});

const projectWith = () => {
  const p = newProject('test');
  const tracks = [
    makeDrumTrack('kick'), makeSynthTrack('bass', 'piano'),
    makeSynthTrack('melody', 'piano'), makeSynthTrack('chords', 'piano'),
    makeSynthTrack('counter', 'piano'), makeSynthTrack('chops', 'piano'),
    makeDrumTrack('perc'),
  ];
  for (const t of tracks) {
    t.mixer.volume = -10;
    t.mixer.lowCut = 125;
    t.mixer.eqLow = 0;
    t.mixer.eqMid = 0;
    t.mixer.eqHigh = 0;
    t.mixer.reverb = 0.2;
  }
  return { ...p, tracks, master: { ...p.master, eqLowMid: 0, drive: 10 } };
};
const byRole = (p: Project, r: string) => p.tracks.find((t) => t.role === r)!;

describe('v16 reps représentatives du morceau complet', () => {
  it('fenêtres : pattern court entier, pattern long début + fin', () => {
    expect(repWindows(64)).toEqual([{ fromStep: 0, toStep: 64 }]);
    expect(repWindows(128)).toEqual([
      { fromStep: 0, toStep: 64 }, { fromStep: 64, toStep: 128 },
    ]);
    expect(repWindows(256)).toEqual([
      { fromStep: 0, toStep: 64 }, { fromStep: 192, toStep: 256 },
    ]);
  });

  it('jusqu’à 4 patterns distincts (v17), intro toujours représentée', () => {
    const p = newProject('test');
    const kickId = p.tracks[0]!.id;
    const pat = (id: string, part: string, pitch: number) => ({
      id, name: id, length: 64, part,
      notes: { [kickId]: [{ step: 0, len: 1, pitch, vel: 1 }] },
    });
    const proj = {
      ...p,
      patterns: [
        pat('hook', 'hook', 60), pat('verse', 'verse', 62),
        pat('drop', 'drop', 64), pat('bridge', 'bridge', 65),
        pat('outro', 'outro', 67), pat('intro', 'intro', 66),
        pat('verse2', 'verse', 69),
      ],
      sections: [
        { id: 's1', name: 'hook', patternId: 'hook', bars: 16, muted: [], fx: {} },
        { id: 's2', name: 'verse', patternId: 'verse', bars: 16, muted: [], fx: {} },
        { id: 's3', name: 'verse2', patternId: 'verse2', bars: 16, muted: [], fx: {} },
        { id: 's4', name: 'drop', patternId: 'drop', bars: 12, muted: [], fx: {} },
        { id: 's5', name: 'bridge', patternId: 'bridge', bars: 4, muted: [], fx: {} },
        { id: 's6', name: 'outro', patternId: 'outro', bars: 4, muted: [], fx: {} },
        { id: 's7', name: 'intro', patternId: 'intro', bars: 4, muted: [], fx: {} },
      ],
    } as unknown as Project;
    const reps = representativePatterns(proj);
    expect(reps.length).toBe(4); // v17 : ≤4 pré-drive, livraison couvre tous les arrangements
    expect(reps.some((r) => r.sparse)).toBe(true);
  });

  it('spectralClose : boue 34 % / médium 1,2 % (boom bap app) pas « petits écarts »', () => {
    const bb = shares({ sub: 0.2, low: 0.42, lowMid: 0.34, mid: 0.012, presence: 0.027, air: 0.003, sideMid: 0.01 });
    expect(spectralClose(bb, spectralTargetsFor('boombap'))).toBe(false);
    const ama = shares({ sub: 0.23, low: 0.39, lowMid: 0.24, mid: 0.11, sideMid: 0.06 });
    expect(spectralClose(ama, spectralTargetsFor('amapiano', 'amapiano'), 'amapiano')).toBe(false);
    // flamenco : corps de guitare toujours exempté
    const bul = shares({ sub: 0.001, low: 0.19, lowMid: 0.5, mid: 0.11, air: 0.02, sideMid: 0.04 });
    expect(spectralClose(bul, spectralTargetsFor('trap', 'flamenco-celtique-balkan'),
      'flamenco-celtique-balkan')).toBe(true);
  });
});

describe('v16 passe post-drive : boue mesurée après saturation/limiteur', () => {
  it('seuils par famille, flamenco exempté', () => {
    expect(postDriveMudTargets('amapiano')!.threshold).toBeLessThan(0.2);
    expect(postDriveMudTargets('maghreb-levant')!.threshold).toBeLessThanOrEqual(0.21);
    expect(postDriveMudTargets(undefined)!.threshold).toBeLessThanOrEqual(0.28); // it3 caractère sample
    expect(postDriveMudTargets('flamenco-celtique-balkan')).toBeNull();
  });

  it('amapiano boue post-drive 24 % : coupe master 290 Hz + piano reculé, mélodie intacte', () => {
    const g = postDriveGuardrail(projectWith(), genreById('amapiano'),
      shares({}), { blueprint: 'amapiano' });
    expect(g.moved).toBe(true);
    expect(g.project.master.eqLowMid ?? 0).toBeLessThan(-0.8);
    expect(g.project.master.eqLowMidFreq).toBe(290);
    expect(byRole(g.project, 'chords').mixer.volume).toBeLessThan(-10);
    expect(byRole(g.project, 'chords').mixer.lowCut).toBeGreaterThan(125);
    expect(byRole(g.project, 'melody').mixer.volume).toBe(-10);
    expect(byRole(g.project, 'bass').mixer.volume).toBe(-10); // log drum intact
  });

  it('boom bap boue 34 % médium 1,2 % : eqLowMid signature +1,2 enfin coupé, médium levé', () => {
    const p = projectWith();
    p.master.eqLowMid = 1.2;
    const g = postDriveGuardrail(p, genreById('boombap'),
      shares({ sub: 0.2, low: 0.42, lowMid: 0.34, mid: 0.012, presence: 0.027, air: 0.003 }));
    expect(g.moved).toBe(true);
    expect(g.project.master.eqLowMid ?? 0).toBeLessThan(0.2);
    expect(byRole(g.project, 'chops').mixer.eqMid ?? 0).toBeGreaterThan(0);
    expect(byRole(g.project, 'chops').mixer.lowCut).toBeGreaterThan(125);
  });

  it('maqâm boue relative 22,2 % : coupe 260 Hz bornée malgré corps corrigé (v21)', () => {
    const p = projectWith();
    p.master.eqLowMid = -3.7;
    const g = postDriveGuardrail(p, genreById('trap'),
      shares({ sub: 0.11, low: 0.45, lowMid: 0.222, mid: 0.165, presence: 0.038, air: 0.02 }),
      { blueprint: 'maghreb-levant' });
    expect(g.moved).toBe(true);
    expect(g.project.master.eqLowMid ?? 0).toBeLessThan(-3.7);
    expect(g.project.master.eqLowMidFreq).toBe(280); // v22 centre 280 centre post-drive (résidu 260-500 Hz)
  });

  it('boue sous le seuil post-drive : aucun mouvement', () => {
    // v18 : air sain explicite (0,7 % par défaut déclenche désormais
    // l'exciter air mat amapiano, voir v18-son.test.ts)
    const g = postDriveGuardrail(projectWith(), genreById('amapiano'),
      shares({ lowMid: 0.12, air: 0.01 }), { blueprint: 'amapiano' });
    expect(g.moved).toBe(false);
  });

  it('verrous Lorenzo respectés (volume/lowCut/eqMid)', () => {
    const g = postDriveGuardrail(projectWith(), genreById('amapiano'),
      shares({}), {
        blueprint: 'amapiano',
        lockedOf: () => new Set(['volume', 'lowCut', 'eqMid']),
      });
    expect(byRole(g.project, 'chords').mixer.volume).toBe(-10);
    expect(byRole(g.project, 'chords').mixer.lowCut).toBe(125);
    expect(byRole(g.project, 'chords').mixer.eqMid ?? 0).toBe(0);
  });
});

describe('v16 it.2 profil livraison (audit vécu 5 appuis libre)', () => {
  it('visée loudness bornée [-13 ; -11] (v17, supersédée v18 [-12,6 ; -11,4])', async () => {
    const { deliveryLufsAim } = await import('./mixing');
    expect(deliveryLufsAim(-16)).toBe(-12.03); // v25 fourchette v25 [-12,03;-11,87]
    expect(deliveryLufsAim(-9.5)).toBe(-11.87); // v25
    expect(deliveryLufsAim(-12)).toBe(-12);
  });

  it('dnb audit v4 : air 16,8 % / présence 10,4 % / sub 9,7 % corrigés', () => {
    const g = postDriveGuardrail(projectWith(), genreById('dnb'),
      shares({ sub: 0.097, low: 0.276, lowMid: 0.226, mid: 0.132, presence: 0.104, air: 0.168, sideMid: 0.065 }),
      { blueprint: 'afrobeat' });
    expect(g.moved).toBe(true);
    expect(g.project.master.eqHigh).toBeLessThan(0);
    expect(g.project.master.eqPresence ?? 0).toBeLessThan(0);
    expect(byRole(g.project, 'bass').mixer.volume).toBeGreaterThan(-10);
  });

  it('reggaeton audit v1 : sub 48,7 % / air 0,3 % / mono corrigés', () => {
    const g = postDriveGuardrail(projectWith(), genreById('reggaeton'),
      shares({ sub: 0.487, low: 0.3, lowMid: 0.18, mid: 0.03, presence: 0.005, air: 0.003, sideMid: 0.023 }));
    expect(g.moved).toBe(true);
    expect(byRole(g.project, 'bass').mixer.volume).toBeLessThan(-10);
    expect(g.project.master.eqHigh).toBeGreaterThan(0);
    expect(g.project.master.width).toBeGreaterThan(1);
  });

  it('boom bap it.1 surcorrigé : plancher eqLowMid après 2 passes (v21 -4,8 @210 Hz)', () => {
    const p = projectWith();
    p.master.eqLowMid = -0.9;
    const sh = shares({ sub: 0.14, low: 0.47, lowMid: 0.34, mid: 0.012, presence: 0.036, air: 0.004, sideMid: 0.009 });
    const g1 = postDriveGuardrail(p, genreById('boombap'), sh);
    const g2 = postDriveGuardrail(g1.project, genreById('boombap'), sh);
    expect(g2.project.master.eqLowMid ?? 0).toBeGreaterThanOrEqual(-6.0); // v26 plancher boombap -6,0 @210 Hz (v25 boue 21,5 % au plancher -5,4)
    expect(byRole(g2.project, 'chops').mixer.lowCut).toBeLessThanOrEqual(230); // v22 plafond sample boombap 230 (boue boom bap 34,3 %)
  });

  it('profil dans les cibles : aucun mouvement', () => {
    const g = postDriveGuardrail(projectWith(), genreById('house'),
      shares({ sub: 0.3, low: 0.3, lowMid: 0.2, mid: 0.12, presence: 0.04, air: 0.01, sideMid: 0.06 }));
    expect(g.moved).toBe(false);
  });
});

describe('v16 it.3 loudness livraison selon crest', () => {
  it('cap drive : crest écrasé +2, marge punch +4,5 (v18)', async () => {
    const { deliveryDriveCap } = await import('./mixing');
    expect(deliveryDriveCap(5, 8)).toBe(7);
    expect(deliveryDriveCap(5, 10)).toBe(8);
    expect(deliveryDriveCap(5, 12.3)).toBe(9.5); // v18 crest >12
  });
  it('plancher eqLowMid boombap -4,8 v21 @210 Hz (boue 120-160 Hz mesurée, au-dessus du -5 it.1)', () => {
    const p = projectWith();
    p.master.eqLowMid = -0.9;
    const sh = shares({ sub: 0.14, low: 0.47, lowMid: 0.34, mid: 0.012, presence: 0.036, air: 0.004, sideMid: 0.009 });
    const g1 = postDriveGuardrail(p, genreById('boombap'), sh);
    const g2 = postDriveGuardrail(g1.project, genreById('boombap'), sh);
    expect(g2.project.master.eqLowMid ?? 0).toBeGreaterThanOrEqual(-6.0); // v26 plancher boombap -6,0 @210 Hz (v25 boue 21,5 % au plancher -5,4)
    expect(byRole(g2.project, 'chops').mixer.lowCut).toBeLessThanOrEqual(230); // v22 plafond sample boombap 230 (boue boom bap 34,3 %)
  });
});
describe('v16 it.3 re-trim jamais à contre-sens', () => {
  it('cap sous drive courant + delta positif : drive inchangé', async () => {
    const { nextDeliveryDrive } = await import('./mixing');
    expect(nextDeliveryDrive(10.6, 1.7, 9.6)).toBe(10.6);
    expect(nextDeliveryDrive(5, 2, 8)).toBe(6.7);
    expect(nextDeliveryDrive(5, -2, 8)).toBe(3.3);
  });
});
describe('v16 it.3 fenêtres morceau livraison', () => {
  it('4 fenêtres 64 pas réparties, morceau court entier', async () => {
    const { songWindows } = await import('./mixing');
    expect(songWindows(40)).toEqual([{ fromStep: 0, toStep: 40 }]);
    const w = songWindows(1088);
    expect(w).toHaveLength(4);
    expect(w[0].fromStep).toBe(0);
    expect(w[3].toStep).toBe(1088);
    for (const x of w) expect(x.toStep - x.fromStep).toBe(64);
  });
});
describe('v16 it.3 fenêtres par section', () => {
  it('milieu de chaque section, pondéré durée, borné 8', async () => {
    const { sectionWindows } = await import('./mixing');
    const w = sectionWindows([{ start: 0, end: 256 }, { start: 256, end: 384 }, { start: 384, end: 448 }]);
    expect(w).toHaveLength(3);
    expect(w[0]).toEqual({ fromStep: 96, toStep: 160, weight: 256 });
    expect(w[2]).toEqual({ fromStep: 384, toStep: 448, weight: 64 });
  });
});
describe('v16 it.3 marge plafond matière brillante', () => {
  it('présence+air >8 % : plafond -4,5, sinon aucun cap', async () => {
    const { brightCeilingCap } = await import('./mixing');
    expect(brightCeilingCap({ presence: 0.084, air: 0.006 })).toBe(-4.5);
    expect(brightCeilingCap({ presence: 0.03, air: 0.01 })).toBe(0);
  });
});
