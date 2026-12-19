// Lot inst12 (inf16, lot C) : mbira/pizzicato/xylophone en dynamique
// douce. Diagnostic avant (pool réel app, racines 48/60/72, couches
// 0,15/0,3/0,66/1, script scripts/eval/inst12-doux-diag.ts) :
// - mbira/xylophone doux = sinus quasi purs : centroïde d'attaque
//   267-268 Hz à MIDI 60 couche 0,15 (≈ f0), HF >6 kHz 0,00-0,01 %,
//   corps sans dynamique spectrale (×1,05-1,12 doux→fort) ;
// - pire paire douce mbira 0,86, xylophone 0,88 (couche 0,3) ;
// - pizzicato pire enchaînée RoundRobin 0,52-0,63 toutes couches,
//   moyenne de corrélation positive (+0,16..+0,30).
// Après : plancher de modes supérieurs + bruit mécanique présent en
// doux (buzz capsules/onglet mbira, tick maillet xylophone),
// polarisation secondaire plus lente en doux, phase de polarisation
// xylophone en pas de 3, relâcher pizzicato élargi et excitation/
// point/part stratifiés (pizzicato seul : appliqués à toutes les
// pincées, nylon doux passait 0,46→0,71, mesuré et corrigé).
// Mesuré après : centroïde attaque doux mbira 343 / xylophone 328 Hz,
// HF douce 0,25 % / 0,04 %, pire paire douce ≤ 0,83 / ≤ 0,81,
// pizzicato RR ≤ 0,44 et moyenne ≤ 0,08. Reculs dits : pizzicato
// pire paire couche 0,3 0,73→0,78 (RR 0,54→0,25 en échange),
// centroïde mbira non monotone entre couches 0,15 et 0,3 en médiane
// de prises (graines de couche différentes), crest xylophone fort
// 11,1→12,9. Aucun instrument déclaré au niveau sans l'oreille.
import { describe, expect, it } from 'vitest';
import { renderModelNote, type InstrumentModel } from '../src/audio/dsp/instruments';
import { modelBaseSeed, modelVariants } from '../src/audio/engine/buffers';

const SR = 44100;
function corr(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return ab / Math.max(1e-12, Math.sqrt(aa * bb));
}
function poolStats(m: InstrumentModel, root: number, layer: number) {
  const pool = modelVariants(m);
  const takes = Array.from({ length: pool }, (_, v) =>
    renderModelNote(m, root, layer, SR, { seed: modelBaseSeed(m, root, layer), variant: v, pool }));
  let sum = 0, mx = -1, n = 0, rr = -1;
  for (let i = 0; i < pool; i++) for (let j = i + 1; j < pool; j++) {
    const c = corr(takes[i], takes[j]); sum += c; n++; mx = Math.max(mx, c);
  }
  if (pool >= 4) for (let i = 0; i < pool; i++) rr = Math.max(rr, corr(takes[i], takes[(i + 3) % pool]));
  return { mean: sum / n, mx, rr, takes };
}
/** Centroïde + part HF >6 kHz, fenêtre quasi-plate (attaque à t=0). */
function spectral(x: Float32Array, t1: number): { cent: number; hf: number } {
  const e = Math.min(x.length, Math.round(t1 * SR));
  let N = 1; while (N < e) N *= 2;
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < e; i++) {
    const w = 0.3 + 0.7 * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, e - 1)));
    re[i] = x[i] * w;
  }
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= N; len *= 2) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < N; i += len) {
      let cwr = 1, cwi = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cwr - im[i + k + len / 2] * cwi;
        const vi = re[i + k + len / 2] * cwi + im[i + k + len / 2] * cwr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi; cwi = cwr * wi + cwi * wr; cwr = nwr;
      }
    }
  }
  let num = 0, den = 0, hf = 0;
  for (let k = 1; k < N / 2; k++) {
    const f = (k * SR) / N, p = re[k] * re[k] + im[k] * im[k];
    num += f * p; den += p;
    if (f > 6000) hf += p;
  }
  return { cent: den > 0 ? num / den : 0, hf: den > 0 ? hf / den : 0 };
}
const med = (a: number[]): number => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

describe('inst12 doux : mbira/xylophone ne sont plus des sinus en pianissimo', () => {
  it('centroïde d\'attaque doux > f0×1,15 et HF présente, fort plus brillant', () => {
    for (const m of ['mbira', 'xylophone'] as InstrumentModel[]) {
      const soft = poolStats(m, 60, 0.15).takes;
      const hard = poolStats(m, 60, 1).takes;
      const centSoft = med(soft.map((t) => spectral(t, 0.06).cent));
      const centHard = med(hard.map((t) => spectral(t, 0.06).cent));
      const hfSoft = med(soft.map((t) => spectral(t, 0.06).hf));
      // avant : 267-268 Hz (≈ f0 261), HF 0,00-0,01 %
      expect(centSoft, `${m} centroïde doux`).toBeGreaterThan(300);
      expect(hfSoft, `${m} HF douce`).toBeGreaterThan(0.0002);
      expect(centHard, `${m} fort > doux`).toBeGreaterThan(centSoft * 1.5);
    }
  });

  it('pire paire douce/moyenne resserrée (avant 0,86-0,88)', () => {
    for (const m of ['mbira', 'xylophone'] as InstrumentModel[]) {
      for (const layer of [0.15, 0.3]) {
        for (const root of [48, 60, 72]) {
          const { mx, rr } = poolStats(m, root, layer);
          expect(mx, `${m}@${root} couche ${layer}`).toBeLessThan(0.87);
          expect(rr, `${m}@${root} couche ${layer} RR`).toBeLessThan(0.5);
        }
      }
    }
  });
});

describe('inst12 doux : pizzicato décorrélé en répétition', () => {
  it('enchaînée RR < 0,5 toutes couches (avant 0,52-0,63), moyenne basse', () => {
    for (const layer of [0.15, 0.3, 0.66, 1]) {
      for (const root of [48, 60, 72]) {
        const { mean, mx, rr } = poolStats('pizzicato', root, layer);
        expect(rr, `pizzicato@${root} couche ${layer} RR`).toBeLessThan(0.5);
        expect(mx, `pizzicato@${root} couche ${layer} pire`).toBeLessThan(0.85);
        if (root === 60) expect(Math.abs(mean), `pizzicato couche ${layer} moyenne`).toBeLessThan(0.15);
      }
    }
  });

  it('non-régression nylon doux (gate pizzicato seul)', () => {
    for (const root of [48, 60, 72]) {
      const { mx, rr } = poolStats('nylon', root, 0.15);
      expect(mx, `nylon@${root} doux pire`).toBeLessThan(0.6);
      expect(rr, `nylon@${root} doux RR`).toBeLessThan(0.6);
    }
  });
});
