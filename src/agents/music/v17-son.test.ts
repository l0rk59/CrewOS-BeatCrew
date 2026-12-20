// Son v17 (variance app suite, 2026-12-18) : écart LUFS entre
// appuis libre encore 4,5 LU (parité 5 graines : ukg -13,4,
// reggaeton -12,2, lofi -12,3, jerseyclub -8,9, dnb -11,6), sub
// 9,5-38,3 %, reggaeton air mat source sans HF, TP dnb -0,1,
// boom bap app loudness reculée, amapiano/maqâm boue suite,
// génération plus lente (rendus mesure empilés).
// Causes v17 : fenêtres livraison = 8 premières sections doublons
// compris (hooks de fin jamais mesurés, rendus répétés), LUFS
// fenêtres = moyenne de LUFS gatés par fenêtre, dernier trim
// loudness non revérifié après correction spectrale, plancher sub
// trop étroit (dnb corps >35 % bloquait, lofi hors club), airLow
// eqHigh seul sur source sans HF, boue arrêtée au seuil d'entrée
// au-dessus de la visée (maqâm 19,0 pour 17 visés), mesures hook
// intermédiaires jamais lues.
import { describe, expect, it } from 'vitest';
import { genreById } from '../genres';
import { gatedLufsFromBlocks } from '../../audio/dsp/analysis';
import {
  deliveryDriveCap, deliveryLufsAim, deliveryWindows,
  postDriveGuardrail,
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
    makeSynthTrack('sample', 'piano'), makeSynthTrack('melody', 'piano'),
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
  }
  return { ...p, tracks, master: { ...p.master, eqLowMid: 0, drive: 8 } };
};
const byRole = (p: Project, r: string) => p.tracks.find((t) => t.role === r)!;

describe('v17 fenêtres livraison par arrangement distinct', () => {
  it('doublons fusionnés pondérés, hook de fin mesuré, moins de rendus', () => {
    const span = (patternId: string, start: number, len: number, muted: string[] = []) => ({
      section: { patternId, muted, fx: {} }, start, end: start + len,
    });
    // 12 sections : intro, couplet x3, hook x3 (dont fin), pont...
    const spans = [
      span('intro', 0, 64, ['bass']), span('verse', 64, 128),
      span('hook', 192, 128), span('verse', 320, 128),
      span('hook', 448, 128), span('bridge', 576, 64, ['hat']),
      span('verse', 640, 128), span('hook', 768, 128),
      span('outro', 896, 64, ['bass', 'hat']),
    ];
    const w = deliveryWindows(spans);
    // 5 arrangements distincts au lieu de 8 premières sections
    expect(w).toHaveLength(5);
    // poids = durée totale de l'arrangement (hook 384, verse 384)
    expect(w.map((x) => x.weight).sort((a, b) => b - a)).toEqual([384, 384, 64, 64, 64]);
    // toutes les fenêtres dans le morceau, 64 pas max
    for (const x of w) expect(x.toStep - x.fromStep).toBeLessThanOrEqual(128); // v19 milieu-128
  });

  it('mutes différents = arrangements différents', () => {
    const span = (muted: string[], start: number) => ({
      section: { patternId: 'hook', muted, fx: {} }, start, end: start + 128,
    });
    expect(deliveryWindows([span([], 0), span(['bass'], 128)])).toHaveLength(2);
  });
});

describe('v17 LUFS blocs poolés (gating global)', () => {
  const z = (lufs: number) => Math.pow(10, (lufs + 0.691) / 10);
  it('une fenêtre dense + une éparse : gating global, pas moyenne de LUFS gatés', () => {
    // fenêtre A dense -10 LUFS partout, fenêtre B moitié -10 moitié silence
    const dense = { blocks: Array(20).fill(z(-10)), weight: 128 };
    const sparse = {
      blocks: [...Array(10).fill(z(-10)), ...Array(10).fill(z(-60))],
      weight: 128,
    };
    const pooled = gatedLufsFromBlocks([dense, sparse]);
    // morceau complet équivalent : 3/4 des blocs à -10, gating
    // relatif exclut le silence -> ~-10, pas -11,25 (moyenne
    // puissance des LUFS gatés -10 et -13)
    expect(pooled).toBeGreaterThan(-10.6);
    expect(pooled).toBeLessThan(-9.8);
  });
  it('pondération durée : la section longue domine', () => {
    const loud = { blocks: Array(10).fill(z(-8)), weight: 64 };
    const quiet = { blocks: Array(10).fill(z(-20)), weight: 448 };
    const pooled = gatedLufsFromBlocks([loud, quiet]);
    // gating relatif -10 sous la moyenne : les blocs -20 exclus
    // si la moyenne pondérée reste haute ; dans tous les cas le
    // résultat est entre les deux, tiré vers le long
    expect(pooled).toBeLessThan(-10);
    expect(pooled).toBeGreaterThan(-20);
  });
  it('silence total : -70', () => {
    expect(gatedLufsFromBlocks([{ blocks: [0, 0], weight: 64 }])).toBe(-70);
    expect(gatedLufsFromBlocks([])).toBe(-70);
  });
});

describe('v17 visée loudness et cap drive', () => {
  it('fourchette resserrée [-13 ; -11], supersédée v18 [-12,6 ; -11,4]', () => {
    expect(deliveryLufsAim(-8)).toBe(-11.87); // v25
    expect(deliveryLufsAim(-9.5)).toBe(-11.87); // v25
    expect(deliveryLufsAim(-12)).toBe(-12);
    expect(deliveryLufsAim(-14)).toBe(-12.03); // v25 fourchette [-12,03;-11,87]
  });
  it('crest >12 : +3,5 (boom bap app), crest écrasé protégé', () => {
    expect(deliveryDriveCap(5, 12.3)).toBe(9.5); // v18 +1 par palier
    expect(deliveryDriveCap(5, 11.5)).toBe(9);
    expect(deliveryDriveCap(5, 10)).toBe(8);
    expect(deliveryDriveCap(5, 8)).toBe(7);
  });
});

describe('v17 profil livraison : sub bas, air mat, sub dominant', () => {
  it('dnb sub 9,5 % corps 40 % : basse relevée (ancien subLow bloqué)', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('dnb'),
      shares({ sub: 0.095, low: 0.4, lowMid: 0.2 }));
    expect(g.moved).toBe(true);
    expect(byRole(g.project, 'bass').mixer.volume).toBe(-7.5); // v18 levier sub effondré renforcé
    expect(byRole(g.project, 'bass').mixer.eqLow).toBe(1);
  });
  it('lofi sub 10,9 % : relevé aussi (hors liste club avant)', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('lofi'),
      shares({ sub: 0.109, low: 0.3, lowMid: 0.2, air: 0.01 }));
    expect(byRole(g.project, 'bass').mixer.volume).toBe(-7.5); // v18 renforcé
  });
  it('reggaeton air 0,3 % : hats niveau + saturation + highCut ouvert', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('reggaeton'),
      shares({ sub: 0.35, air: 0.003, presence: 0.02 }));
    const hat = byRole(g.project, 'hat');
    expect(hat.mixer.volume).toBe(-8.5);
    expect(hat.mixer.eqHigh).toBe(2.5);
    expect(hat.mixer.highCut).toBe(14000);
    expect(hat.mixer.drive).toBe(0.12);
    expect(g.project.master.eqHigh).toBeGreaterThan(p.master.eqHigh);
  });
  it('sub dominant 49 % : sample eqLow recule aussi (seuil v18 48 %)', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('reggaeton'),
      shares({ sub: 0.49, low: 0.3, air: 0.008 }));
    expect(byRole(g.project, 'sample').mixer.eqLow).toBe(-1.5);
    expect(byRole(g.project, 'bass').mixer.volume).toBe(-11);
    expect(g.project.master.eqLow).toBe(p.master.eqLow - 2);
  });
  it('verrous Lorenzo : drive/volume hat verrouillés intacts', () => {
    const p = projectWith();
    const lockedOf = (t: Project['tracks'][number]) =>
      new Set(t.role === 'hat' ? ['drive', 'volume'] : []);
    const g = postDriveGuardrail(p, genreById('reggaeton'),
      shares({ sub: 0.35, air: 0.003, presence: 0.02 }), { lockedOf });
    expect(byRole(g.project, 'hat').mixer.volume).toBe(-10);
    expect(byRole(g.project, 'hat').mixer.drive).toBe(0);
  });
});

describe('v17 boue : la passe continue au-dessus de la visée', () => {
  it('maqâm boue 19 % (visée 17, seuil entrée 20) : encore corrigée', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('trap'),
      shares({ lowMid: 0.19, sub: 0.15, low: 0.4 }),
      { blueprint: 'maghreb-levant' });
    expect(g.moved).toBe(true);
    expect(g.project.master.eqLowMid).toBeLessThan(0);
    expect(g.project.master.eqLowMidFreq).toBe(280); // v22
  });
  it('amapiano boue 15,5 % (visée 14) : corrigée, piano reculé', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('amapiano'),
      shares({ lowMid: 0.155, sub: 0.3, low: 0.4 }),
      { blueprint: 'amapiano' });
    expect(g.moved).toBe(true);
    expect(byRole(g.project, 'chords').mixer.volume).toBe(-10.8);
    expect(byRole(g.project, 'melody').mixer.volume).toBe(-10);
  });
  it('boue à la visée : aucun mouvement boue', () => {
    const p = projectWith();
    const g = postDriveGuardrail(p, genreById('trap'),
      shares({ lowMid: 0.135, sub: 0.15, low: 0.4 }), // v27 visée fenêtres maqâm 13,5 %
      { blueprint: 'maghreb-levant' });
    expect(g.project.master.eqLowMid).toBe(0);
  });
});

describe('v17 mapLimit concurrence bornée', () => {
  it('ordre préservé, jamais plus de 3 en vol', async () => {
    const { mapLimit } = await import('./mixing');
    let inFlight = 0;
    let maxInFlight = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (x) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return x * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
    expect(maxInFlight).toBeLessThanOrEqual(3);
  });
});
