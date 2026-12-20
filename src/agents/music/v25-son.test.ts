// Son v25 (inf21 lot SON, 2026-12-20) : tenir l'écart LUFS 0,2
// par construction, cause du recul TP lofi v24.
// 1. Écart v24 mesuré 0,2 LU tenait à l'arrondi : fourchette
//    [-12,1;-11,8] (0,3) + zone morte trim morceau ±0,1
//    autorisaient 0,5 LU au pire cas (lofi/reggaeton v24
//    trimDb=0). Fourchette 0,16 + zone morte 0,02 = 0,20 max.
// 2. Lofi TP -1,7 -> -2,1 (LUFS +0,1) : plafond adaptatif
//    -3,1 -> -3,5 pendant que le drive montait -6,4 -> -6,1.
//    Cause : estimateAfterDriveTrim ajoutait le delta drive
//    entier au TP estimé même quand le limiteur capait déjà la
//    crête au plafond ; le plafond adaptatif redescendait sur
//    une crête déjà tenue. TP estimé borné par le plafond.
import { describe, expect, it } from 'vitest';
import {
  deliveryLufsAim, estimateAfterDriveTrim, postDrivePassAllowed, songTrimDb,
} from './mixing';
import type { BandShares } from '../../audio/dsp/analysis';

const shares = (over: Partial<BandShares>): BandShares => ({
  sub: 0.25, low: 0.3, lowMid: 0.2, mid: 0.12, presence: 0.04, air: 0.008,
  sideMid: 0.06, midEnergy: 0.01, ...over,
});

describe('v25 écart LUFS ≤0,2 LU par construction', () => {
  it('fourchette 0,16 + zone morte 0,02×2 = 0,20 au pire cas', () => {
    const lo = deliveryLufsAim(-13.6); // lofi
    const hi = deliveryLufsAim(-9.5); // club
    expect(lo).toBe(-12.03);
    expect(hi).toBe(-11.87);
    // pire cas : lofi livré sous sa visée de la zone morte,
    // club au-dessus de la sienne, aucun trim déclenché.
    const loDelivered = lo - 0.019;
    const hiDelivered = hi + 0.019;
    expect(songTrimDb(loDelivered, lo, -3)).toBe(0);
    expect(songTrimDb(hiDelivered, hi, -3)).toBe(0);
    expect(hiDelivered - loDelivered).toBeLessThanOrEqual(0.2);
    // au-delà de la zone morte, le trim atterrit exact.
    expect(lo - 0.05 + songTrimDb(lo - 0.05, lo, -3)).toBeCloseTo(lo, 5);
    expect(hi + 0.05 + songTrimDb(hi + 0.05, hi, -3)).toBeCloseTo(hi, 5);
  });
  it('dnb/boom bap visée -12 inchangée (dans la fourchette)', () => {
    expect(deliveryLufsAim(-12)).toBe(-12);
  });
});

describe('v25 TP estimé borné par le plafond (recul lofi v24)', () => {
  it('limiteur déjà au plafond : TP estimé +0,25×delta, pas le delta entier', () => {
    // lofi v24 : plafond -3,1, TP fenêtres au-dessus du plafond
    // (inter-échantillon d'un signal plafonné), drive +0,3.
    const r = estimateAfterDriveTrim({ lufs: -12.4, tp: -2.5 }, 0.3, -3.1);
    expect(r.tp).toBeCloseTo(-2.425, 5);
    expect(r.lufs).toBeCloseTo(-12.145, 5);
  });
  it('marge sous le plafond : delta entier jusqu’au plafond puis 0,25', () => {
    const r = estimateAfterDriveTrim({ lufs: -12, tp: -4 }, 0.6, -3.5);
    expect(r.tp).toBeCloseTo(-3.475, 5); // +0,5 de marge + 0,025
  });
  it('delta négatif inchangé (dnb v24 tenu, aucun recul risqué)', () => {
    const r = estimateAfterDriveTrim({ lufs: -11.4, tp: -2.8 }, -0.5, -5.6);
    expect(r.tp).toBeCloseTo(-3.3, 5);
  });
  it('sans plafond connu : comportement v24 (delta entier)', () => {
    const r = estimateAfterDriveTrim({ lufs: -12.1, tp: -2.53 }, 0.2);
    expect(r.tp).toBeCloseTo(-2.33, 5);
  });
});

describe('v25 5e passe post-drive boue résistante', () => {
  it('boom bap v24 : boue fenêtres > visée+1 pt après 4 passes → 5e ouverte', () => {
    expect(postDrivePassAllowed(4, shares({ lowMid: 0.225 }), 0.21, true)).toBe(true);
    // dnb v25 mesuré : corps 47,1 -> 45,6 %, +12 rendus, boue stable → fermée hors boom bap
    expect(postDrivePassAllowed(4, shares({ lowMid: 0.225 }), 0.21)).toBe(false);
  });
  it('boue ≤ visée+1 pt : 5e passe fermée (pas de rendu gratuit)', () => {
    expect(postDrivePassAllowed(4, shares({ lowMid: 0.218 }), 0.21, true)).toBe(false);
    expect(postDrivePassAllowed(4, shares({ lowMid: 0.21 }), 0.21, true)).toBe(false);
  });
});
