// Lot inst13 (inf17, lot C) : mbira/pizzicato/xylophone doux,
// suite inst12. Diagnostic avant (base 1295814, pool réel app,
// racines 48/60/72, couches 0,15/0,3/0,66/1, scripts
// scripts/eval/inst12-doux-diag.ts + grille large inst13 36-84) :
// - pires paires douces mbira 0,83/0,78, pizzicato 0,81/0,78
//   (recul couche 0,3 du lot inst12), xylophone 0,81/0,77 ;
// - crest xylophone moyen/fort 12,9/12,9 (recul inst12 : 11,1 fort
//   avant inst12) ; RR pizzicato 0,09-0,44.
// Après : plancher de modes supérieurs mbira/xylo encore relevé,
// geste élargi (frappe/fente/contact/enveloppe/polMix), tirages
// secondaires élargis en libre (stratifiés, mesuré grille large,
// ils recollaient l'enchaînée RR), relâcher pizzicato 0,36 (au-delà
// la période s'enroule et RR redevient clone), transitoires xylo
// redescendus en fort + genou d'attaque. Mesuré après (48/60/72) :
// pires douces mbira 0,73/0,71, pizzicato 0,81/0,72, xylophone
// 0,74/0,78 ; RR pizzicato -0,04..0,32 ; crest xylo 12,4/11,1.
// Reculs dits : RR mbira couche 0,3 0,38→0,49, RR xylo doux en
// hausse (0,20→0,34, -0,12→0,11), pire xylo couche 0,66
// 0,55→0,59, centroïde xylo fort 684→615 Hz (ratio doux→fort
// x1,88 conservé). Familles hors cibles bit-identiques (hash des
// 31 autres familles vérifié avant/après, témoins ci-dessous).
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
  let sum = 0, mx = -1, n = 0, rr = -1;
  for (let i = 0; i < pool; i++) for (let j = i + 1; j < pool; j++) {
    const c = corr(takes[i], takes[j]); sum += c; n++; mx = Math.max(mx, c);
  }
  if (pool >= 4) for (let i = 0; i < pool; i++) rr = Math.max(rr, corr(takes[i], takes[(i + 3) % pool]));
  return { mean: sum / n, mx, rr, takes };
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

describe('inst13 doux : pires paires douces resserrées', () => {
  it('mbira doux pire < 0,78 (avant 0,83), RR < 0,55', () => {
    for (const layer of [0.15, 0.3]) {
      for (const root of [48, 60, 72]) {
        const { mx, rr } = poolStats('mbira', root, layer);
        expect(mx, `mbira@${root} couche ${layer}`).toBeLessThan(0.78);
        expect(rr, `mbira@${root} couche ${layer} RR`).toBeLessThan(0.55);
      }
    }
  });

  it('xylophone doux pire < 0,84, RR < 0,5', () => {
    for (const layer of [0.15, 0.3]) {
      for (const root of [48, 60, 72]) {
        const { mx, rr } = poolStats('xylophone', root, layer);
        expect(mx, `xylophone@${root} couche ${layer}`).toBeLessThan(0.84);
        expect(rr, `xylophone@${root} couche ${layer} RR`).toBeLessThan(0.5);
      }
    }
  });

  it('pizzicato : recul couche 0,3 corrigé (pire < 0,78), RR < 0,4 toutes couches', () => {
    for (const layer of [0.15, 0.3, 0.66, 1]) {
      for (const root of [48, 60, 72]) {
        const { mean, mx, rr } = poolStats('pizzicato', root, layer);
        expect(rr, `pizzicato@${root} couche ${layer} RR`).toBeLessThan(0.4);
        expect(mx, `pizzicato@${root} couche ${layer} pire`)
          .toBeLessThan(layer === 0.3 ? 0.78 : 0.86);
        if (root === 60) expect(Math.abs(mean), `pizzicato couche ${layer} moyenne`).toBeLessThan(0.15);
      }
    }
  });
});

describe('inst13 : crest xylophone moyen/fort redescendu', () => {
  it('crest médian @60 couche 1 < 12 (avant 12,9), couche 0,66 < 13,2', () => {
    for (const [layer, max] of [[0.66, 13.2], [1, 12]] as const) {
      const { takes } = poolStats('xylophone', 60, layer);
      const crest = med(takes.map((t) => {
        let peak = 0, e = 0;
        for (const v of t) { peak = Math.max(peak, Math.abs(v)); e += v * v; }
        return peak / Math.sqrt(e / t.length);
      }));
      expect(crest, `xylophone couche ${layer} crest`).toBeLessThan(max);
    }
  });
});

describe('inst13 : familles témoins bit-identiques (gate famille)', () => {
  // empreintes base 1295814 : prise pool 60/0,3 variante 2, défaut 72/1
  const WITNESS: Record<string, [string, string]> = {
    marimba: ['0b09e09d', '4782a2dc'],
    kalimba: ['0c64e425', 'b7c33536'],
    nylon: ['4763cc59', '688540ee'], // inf21 inst17 : nylon devenu cible, empreinte a jour,
    ngoni: ['e066174a', '76298f04'],
    glockenspiel: ['80f7c9c3', 'f196aab3'],
    balafon: ['96ad59ed', 'd45ea27a'],
    piano: ['016c2a68', 'a8529db3'], // lot inst16 : piano ciblé
    epiano: ['2035370d', '880e0b7b'], // inf21 inst17 : epiano cible, empreinte a jour
    guitar: ['e554d9ae', 'dfa4c2e4'], // inf21 inst17 : guitar cible
    saron: ['3df13b65', '11fc3fda'],
  };
  it('hash inchangés hors mbira/pizzicato/xylophone', () => {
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
