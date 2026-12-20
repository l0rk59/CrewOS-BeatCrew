// Lot inst14 (inf18, lot D) : mbira/pizzicato/xylophone doux,
// suite inst13. Diagnostic avant (base ae5a5d5, pool réel app,
// grille large racines 36/48/60/72/84, couches 0,15/0,3/0,66/1,
// script scripts/eval/inst14-doux-diag.ts) :
// - pires paires mbira 0,73/0,77/0,79/0,68, pizzicato
//   0,81/0,75/0,76/0,58 (RR aigu 84 : 0,52/0,76 en couche
//   0,3/0,66), xylophone 0,74/0,78/0,59/0,52 ;
// - crest médian @60 mbira fort 12,1, pizzicato moyen/fort
//   11,3/12,4, xylophone moyen 12,4 (max 16,6).
// Après : geste encore élargi en libre (variation, frappe, fente,
// contact, enveloppe, buzz, thump/tok, caisse), désaccord mbira en
// pas de 1, lamelles/lames voisines sympathiques en pool,
// claquement de relâcher pizzicato + geste aigu progressif,
// genoux d'attaque mbira/pizzicato et xylophone renforcé.
// Mesuré après (grille large, pire/moyenne des pires) : mbira
// 0,69/0,59/0,69/0,56 (moy 0,54/0,50/0,50/0,47), pizzicato
// 0,76/0,62/0,63/0,60 (moy 0,68/0,57/0,50/0,43), xylophone
// 0,75/0,77/0,49/0,59 (moy 0,66/0,67/0,42/0,52) ; crest médian
// mbira fort 11,0, pizzicato 10,2/11,6, xylophone moyen 12,0.
// Reculs dits : RR pizzicato aigu 84 encore 0,61/0,63/0,51 en
// couche 0,3/0,66/1 (avant 0,52/0,76/0,45) et RR doux 0,12
// (avant -0,04) ; moyenne RR mbira en hausse (0,14→0,23 en très
// doux) ; pire/RR xylophone fort 0,59/0,54 (avant 0,52/0,49),
// crest max xylophone moyen 17,2 (avant 16,6) ; centroïde doux
// mbira 369→435 Hz (HF 0,36→0,67 %), ratio doux→fort xylophone
// 1,88→1,69. Familles hors cibles bit-identiques (empreintes des
// 31 autres familles vérifiées avant/après, témoins ci-dessous).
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
function crestMed(m: InstrumentModel, layer: number): number {
  const { takes } = poolStats(m, 60, layer);
  return med(takes.map((t) => {
    let peak = 0, e = 0;
    for (const v of t) { peak = Math.max(peak, Math.abs(v)); e += v * v; }
    return peak / Math.sqrt(e / t.length);
  }));
}

describe('inst14 doux : pires paires resserrées, RR contenu', () => {
  it('mbira pire < 0,75 et RR < 0,56 (48/60/72, toutes couches)', () => {
    for (const layer of [0.15, 0.3, 0.66, 1]) {
      for (const root of [48, 60, 72]) {
        const { mx, rr } = poolStats('mbira', root, layer);
        expect(mx, `mbira@${root} couche ${layer}`).toBeLessThan(0.75);
        expect(rr, `mbira@${root} couche ${layer} RR`).toBeLessThan(0.56);
      }
    }
  });

  it('pizzicato pire < 0,80, RR < 0,36 hors aigu, < 0,68 à 84', () => {
    for (const layer of [0.15, 0.3, 0.66, 1]) {
      for (const root of [48, 60, 72, 84]) {
        const { mx, rr } = poolStats('pizzicato', root, layer);
        expect(mx, `pizzicato@${root} couche ${layer}`).toBeLessThan(0.80);
        expect(rr, `pizzicato@${root} couche ${layer} RR`)
          .toBeLessThan(root === 84 ? 0.68 : 0.36);
      }
    }
  });

  it('xylophone pire < 0,80, RR < 0,58 (48/60/72)', () => {
    for (const layer of [0.15, 0.3, 0.66, 1]) {
      for (const root of [48, 60, 72]) {
        const { mx, rr } = poolStats('xylophone', root, layer);
        expect(mx, `xylophone@${root} couche ${layer}`).toBeLessThan(0.80);
        expect(rr, `xylophone@${root} couche ${layer} RR`).toBeLessThan(0.58);
      }
    }
  });
});

describe('inst14 : crest médian @60 contenu', () => {
  it('mbira fort < 11,8 (avant 12,1), pizzicato moyen/fort < 11/12,2, xylo moyen < 12,6', () => {
    expect(crestMed('mbira', 1), 'mbira fort crest').toBeLessThan(11.8);
    expect(crestMed('pizzicato', 0.66), 'pizzicato moyen crest').toBeLessThan(11);
    expect(crestMed('pizzicato', 1), 'pizzicato fort crest').toBeLessThan(12.2);
    expect(crestMed('xylophone', 0.66), 'xylophone moyen crest').toBeLessThan(12.6);
    expect(crestMed('xylophone', 1), 'xylophone fort crest').toBeLessThan(11.8);
  });
});

describe('inst14 : familles témoins bit-identiques (gate famille)', () => {
  // empreintes base ae5a5d5 : prise pool 60/0,3 variante 2, défaut 72/1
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
