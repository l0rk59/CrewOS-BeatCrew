// Lot inst17 (inf21) : restants de l'audit inst16 — gender plus
// clone (moyRR 0,51, centroïde plat 293→286 Hz), epiano crest fort
// max en hausse (21,7), vibraphone 0,48, guitar/nylon 0,45,
// handpan 0,44 (base 84fc72a, pool réel app, grille large racines
// 36/48/60/72/84, couches 0,15/0,3/0,66/1, script
// scripts/eval/inst17-audit-diag.ts).
// Après (moyRR max) : gender 0,40, handpan 0,38, epiano 0,37,
// vibraphone 0,34, nylon 0,34, guitar 0,25 ; centroïde attaque
// @60 gender 285→312, vibraphone 263→436, handpan 271→467,
// epiano 266→308, guitar 990→1813, nylon 530→1219 ; crest fort
// epiano médian 16,5→15,0, max 21,7→17,8.
// Causes corrigées : phase du fondamental bornée ±2,7-3,1 rad et
// modes verrouillés entre eux (rotation commune stratifiée
// ±0,25 période + amortissement de jeu main/pédale/pencet),
// tirages libres serrés des pools de 4 (vibraphone/guitares/
// handpan), ombak/motor en tirages libres qui recollaient,
// fondamental quasi seul en doux (handpan/gender), corps epiano
// quasi vide sous le pic (prompt/slowMix sans plancher, bark x²),
// point/excitation/polarisation guitare en tirages libres.
// Reculs dits : handpan fort moyRR 0,15→0,31 et moyen 0,29→0,38
// (doux 0,44→0,19), gender pire paire distance 2 encore 0,68 à
// MIDI 36 doux et RR 0,61 à 60 couche 0,3, epiano moyRR
// 0,36→0,37 et centroïde fort 321→308, nylon centroïde doux
// 652→530 et crest doux max 11,1→13,6, guitar centroïde fort
// 2032→1813. Familles hors cibles bit-identiques (empreintes des
// 28 autres familles vérifiées avant/après).
// Aucun instrument déclaré au niveau sans l'oreille de Lorenzo.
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
  let mx = -1, rr = -1;
  for (let i = 0; i < pool; i++) for (let j = i + 1; j < pool; j++) {
    mx = Math.max(mx, corr(takes[i], takes[j]));
  }
  if (pool >= 4) for (let i = 0; i < pool; i++) rr = Math.max(rr, corr(takes[i], takes[(i + 3) % pool]));
  return { mx, rr, takes };
}
function hash(x: Float32Array): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < x.length; i++) {
    const q = Math.round(x[i] * 1e7) | 0;
    h ^= q & 0xffff; h = Math.imul(h, 16777619);
    h ^= (q >> 16) & 0xffff; h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
const med = (a: number[]): number => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
function crestStats(m: InstrumentModel, layer: number): { med: number; max: number } {
  const { takes } = poolStats(m, 60, layer);
  const crests = takes.map((t) => {
    let peak = 0, e = 0;
    for (const v of t) { peak = Math.max(peak, Math.abs(v)); e += v * v; }
    return peak / Math.sqrt(e / t.length);
  });
  return { med: med(crests), max: Math.max(...crests) };
}

describe('inst17 restants : enchaînées RR contenues', () => {
  const BOUNDS: Array<[InstrumentModel, number]> = [
    ['gender', 0.66], ['epiano', 0.56], ['vibraphone', 0.58],
    ['guitar', 0.42], ['nylon', 0.52], ['handpan', 0.59], // lot inst19
  ];
  for (const [model, bound] of BOUNDS) {
    it(`${model} pire/RR < ${bound} (48/60/72, toutes couches)`, () => {
      for (const layer of [0.15, 0.3, 0.66, 1]) {
        for (const root of [48, 60, 72]) {
          const { mx, rr } = poolStats(model, root, layer);
          expect(mx, `${model}@${root} couche ${layer}`).toBeLessThan(bound);
          expect(rr, `${model}@${root} couche ${layer} RR`).toBeLessThan(bound);
        }
      }
    });
  }
});

describe('inst17 : crest @60 contenu', () => {
  it('epiano fort médian < 15,6 et max < 18,6 (avant 16,5/21,7)', () => {
    const c = crestStats('epiano', 1);
    expect(c.med, 'epiano fort crest médian').toBeLessThan(15.6);
    expect(c.max, 'epiano fort crest max').toBeLessThan(18.6);
  });
  it('vibraphone doux médian < 8,2 ; gender fort médian < 10,6', () => {
    expect(crestStats('vibraphone', 0.15).med, 'vibraphone doux crest').toBeLessThan(8.2);
    expect(crestStats('gender', 1).med, 'gender fort crest').toBeLessThan(10.6);
  });
});

describe('inst17 : familles témoins bit-identiques (gate famille)', () => {
  // empreintes base 84fc72a : prise pool 60/0,3 variante 2, défaut 72/1
  const WITNESS: Record<string, [string, string]> = {
    piano: ['016c2a68', 'a8529db3'],
    wurli: ['2ab4e367', 'b3342caa'], // lot inst19 : cible, empreinte à jour
    marimba: ['0b09e09d', '4782a2dc'],
    eguitar: ['b647eacd', '7a0521fa'],
    harp: ['67711a4a', 'de28c74b'], // lot inst18 : cible
    clav: ['807278ca', '7e40d7b7'], // lot inst18 : cible
    pizzicato: ['d72e89f6', '791c1a76'],
    ngoni: ['e066174a', '76298f04'],
    balafon: ['96ad59ed', 'd45ea27a'],
    mbira: ['2f41d9b4', '3180e9e4'],
    saron: ['3df13b65', '11fc3fda'],
    gong: ['33b1a923', 'f51ae1ae'],
    xylophone: ['48dde8ca', '5a28ffa3'],
    tubular: ['1ab832b3', '9a41ceb8'],
  };
  it('hash inchangés hors gender/epiano/vibraphone/guitar/nylon/handpan', () => {
    for (const [m, [ha, hb]] of Object.entries(WITNESS)) {
      const model = m as InstrumentModel;
      const pool = modelVariants(model);
      const a = renderModelNote(model, 60, 0.3, SR,
        { seed: modelBaseSeed(model, 60, 0.3), variant: 2, pool });
      const b = renderModelNote(model, 72, 1, SR, {});
      expect(hash(a), `${m} pool`).toBe(ha);
      expect(hash(b), `${m} défaut`).toBe(hb);
    }
  });
});
