// Son v24 (inf20 lot SON, 2026-12-20) : coût génération. Les
// re-mesures fenêtres 22,05 kHz après chaque trim drive (5-8
// rendus de 128 pas, jusqu'à 6 par autoMaster, ~22 % du travail
// de rendu compté sur les journaux v23) ne relisaient que le LUFS,
// parts/TP déjà repris tels quels, pour un niveau que la
// vérification morceau complet + trim post-limiteur v23 rend exact.
// Remplacées par une estimation pente 0,85 (pente LUFS/drive
// observée v23 : 0,5-1,0). La re-mesure après plafond adaptatif
// reste mesurée (dnb v23 : +1,3 LU pour +0,8 dB, non linéaire).
import { describe, expect, it } from 'vitest';
import { deliveryLufsAim, estimateAfterDriveTrim, songTrimDb } from './mixing';

describe('v24 estimation après trim drive', () => {
  it('pente 0,85 sur le LUFS, delta entier conservateur sur le TP', () => {
    const r = estimateAfterDriveTrim({ lufs: -12.1, tp: -2.53, shares: 'x' }, 0.2);
    expect(r.lufs).toBeCloseTo(-11.93, 5);
    expect(r.tp).toBeCloseTo(-2.33, 5);
    expect(r.shares).toBe('x');
    expect(r.lufsEstimated).toBe(true);
  });

  it('cas mesurés v23 : erreur d’estimation ≤0,1 LU sur les trims finaux', () => {
    // [lufs avant, delta drive, lufs re-mesuré v23]
    const cases: Array<[number, number, number]> = [
      [-12.1, 0.2, -11.9], // ukg trim final 1
      [-11.9, 0.1, -11.8], // ukg trim final 2
      [-12.0, 0.2, -11.8], // reggaeton
      [-12.8, 0.5, -12.3], // lofi
      [-11.6, -0.1, -11.7], // jerseyclub
      [-11.4, -0.5, -11.8], // dnb (pente 0,8)
      [-11.8, -0.2, -11.9], // dnb (pente 0,5)
    ];
    for (const [before, dd, measured] of cases) {
      const est = estimateAfterDriveTrim({ lufs: before, tp: -3 }, dd).lufs;
      expect(Math.abs(est - measured)).toBeLessThanOrEqual(0.1);
    }
  });

  it('le trim morceau complet absorbe le résidu : atterrissage exact malgré l’estimation', () => {
    // dnb v23 : morceau mesuré -11,84 (journal arrondi -11,8) pour
    // -12,0 visés → trim post-limiteur -0,16, livré -12,0 :
    // l’écart entre appuis ne dépend pas de l’estimation fenêtres,
    // seulement de la mesure morceau.
    const songLufs = -11.84;
    expect(songLufs + songTrimDb(songLufs, -12.0, -2.83)).toBeCloseTo(-12.0, 5);
  });

  it('fourchette de visée v25 [-12,03 ; -11,87] : écart livré ≤0,2 LU par construction', () => {
    // v24 mesuré avant resserrement : lofi -12,2 (visée -12,2),
    // ukg/jerseyclub -11,8 (visée -11,8) → écart 0,4 LU, la
    // fourchette elle-même. Le trim exact v23 ne laisse plus
    // l'arrondi tenir l'écart à notre place.
    expect(deliveryLufsAim(-13.6)).toBe(-12.03); // lofi v25
    expect(deliveryLufsAim(-9.5)).toBe(-11.87); // club v25
    expect(deliveryLufsAim(-12)).toBe(-12); // dnb
    expect(deliveryLufsAim(-9.5) - deliveryLufsAim(-13.6)).toBeCloseTo(0.16, 5);
  });
});
