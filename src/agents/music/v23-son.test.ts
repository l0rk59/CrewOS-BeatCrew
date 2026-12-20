// Son v23 (inf19 lot SON, 2026-12-19) : écart LUFS v22 0,7 LU
// (ukg -11,5 pour -12,2 visés malgré le trim drive morceau
// complet — la limitation compense le recul de drive, pente
// LUFS/drive ≠ 1), boom bap boue 22,4 % (visée 21, eqLowMid
// -4,9 plancher -5,4 non atteint, eqLow chops -4,5 plancher -6 :
// les portes de passe +2/+3 pts fermaient la boucle sur un
// résidu connu, leviers non épuisés), variantes 1 (reggaeton)
// et 3 (jerseyclub) non re-prouvées depuis v21.
import { describe, expect, it } from 'vitest';
import { postDrivePassAllowed, songTrimDb } from './mixing';
import type { BandShares } from '../../audio/dsp/analysis';

const shares = (over: Partial<BandShares>): BandShares => ({
  sub: 0.25, low: 0.3, lowMid: 0.2, mid: 0.12, presence: 0.04, air: 0.008,
  sideMid: 0.06, midEnergy: 0.01, ...over,
});

describe('v23 trim post-limiteur : atterrissage exact sur la visée', () => {
  it('ukg v22 : -11,5 mesuré, -12,2 visés → -0,7 dB (1 dB = 1 LU)', () => {
    expect(songTrimDb(-11.5, -12.2, -3.1)).toBe(-0.7);
  });
  it('lofi v22 : -11,9 mesuré, -12,2 visés → -0,3 dB', () => {
    expect(songTrimDb(-11.9, -12.2, -1.7)).toBe(-0.3);
  });
  it('dnb v22 : -12,2 mesuré, -12,0 visés → +0,2 dB, TP sous plafond', () => {
    expect(songTrimDb(-12.2, -12.0, -2.6)).toBe(0.2);
  });
  it('écart LUFS après trim des 3 appuis v22 : 0,7 → 0,2 LU (visées)', () => {
    const landed = [
      -11.5 + songTrimDb(-11.5, -12.2, -3.1),
      -11.9 + songTrimDb(-11.9, -12.2, -1.7),
      -12.2 + songTrimDb(-12.2, -12.0, -2.6),
    ];
    expect(Math.max(...landed) - Math.min(...landed)).toBeCloseTo(0.2, 5);
  });
  it('mesure non finie : aucun trim', () => {
    expect(songTrimDb(Number.NaN, -12.2, -3)).toBe(0);
  });
});

describe('v23 portes post-drive : la boucle finit son travail', () => {
  it('boom bap v22 boue fenêtres ~22,4 % visée 21 : 3e et 4e passes ouvertes', () => {
    const s = shares({ lowMid: 0.224, presence: 0.084, sideMid: 0.046 });
    expect(postDrivePassAllowed(2, s, 0.21)).toBe(true);
    expect(postDrivePassAllowed(3, s, 0.21)).toBe(true);
  });
  it('boue à la visée : 3e/4e passes fermées (pas de coupe gratuite)', () => {
    const s = shares({ lowMid: 0.21 });
    expect(postDrivePassAllowed(2, s, 0.21)).toBe(false);
    expect(postDrivePassAllowed(3, s, 0.21)).toBe(false);
  });
  it('passes 1 et 2 toujours ouvertes', () => {
    const s = shares({ lowMid: 0.1 });
    expect(postDrivePassAllowed(0, s, 0.21)).toBe(true);
    expect(postDrivePassAllowed(1, s, 0.21)).toBe(true);
  });
  it('présence sévère / image quasi mono : 3e passe ouverte même sans boue', () => {
    expect(postDrivePassAllowed(2, shares({ lowMid: 0.15, presence: 0.1 }), 0.21)).toBe(true);
    expect(postDrivePassAllowed(2, shares({ lowMid: 0.15, sideMid: 0.01 }), 0.21)).toBe(true);
    expect(postDrivePassAllowed(3, shares({ lowMid: 0.15, presence: 0.1 }), 0.21)).toBe(false);
  });
});
