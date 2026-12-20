// Lot inst15 (inf19) : mbira/pizzicato/xylophone doux, suite inst14.
// Diagnostic avant (base 586f582, pool réel app, grille large
// racines 36/48/60/72/84, couches 0,15/0,3/0,66/1, script
// scripts/eval/inst15-doux-diag.ts) : pires paires mbira
// 0,69/0,59/0,69/0,56, pizzicato 0,76/0,62/0,63/0,60 (RR aigu 84 :
// 0,61/0,63/0,51 en couche 0,3/0,66/1), xylophone
// 0,75/0,77/0,49/0,59 (RR fort 0,54) ; crest @60 médian/max
// xylophone moyen 12,0/17,2, fort 11,2/13,5, mbira fort 11,0/13,8,
// pizzicato fort 11,6/14,9.
// Après : désaccord élargi (mbira ±9,5, xylo ±10, pizz ±11 cents),
// décroissance xylo/pizz 0,70-1,30, plancher d'enveloppe xylo,
// voisines sympathiques relevées (mbira 0,22, xylo 0,05→0,16),
// rebond maillet/onglet retardé stratifié, corde à vide
// sympathique pizzicato (quinte, gain/phase stratifiés dims 11/12)
// + claquement aigu renforcé, genoux d'attaque abaissés.
// Mesuré après (pire/moyPire) : mbira 0,66/0,60/0,67/0,50
// (moy 0,49/0,49/0,47/0,42), pizzicato 0,71/0,62/0,57/0,58
// (moy 0,66/0,53/0,47/0,40 ; RR 84 : 0,62/0,56/0,43), xylophone
// 0,76/0,77/0,54/0,60 (moy 0,70/0,66/0,46/0,50 ; RR
// 0,42/0,39/0,39/0,43) ; crest médian/max xylo moyen 11,8/15,4,
// fort 9,9/13,5, pizz fort 11,5/14,5.
// Reculs dits : pire/moyPire xylophone en hausse en très doux,
// moyen et fort (0,75→0,76, moy 0,66→0,70 ; 0,49→0,54 ;
// 0,59→0,60) malgré RR et crest en baisse ; RR mbira très doux
// 0,33→0,34 et moyen 0,39→0,42, crest médian mbira fort
// 11,0→11,2 ; RR pizzicato aigu couche 0,3 0,61→0,62.
// Familles hors cibles bit-identiques (empreintes des 31 autres
// familles vérifiées avant/après, témoins ci-dessous).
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

describe('inst15 doux : enchaînées RR contenues, pires bornées', () => {
  it('mbira pire < 0,70 et RR < 0,48 (48/60/72, toutes couches)', () => {
    for (const layer of [0.15, 0.3, 0.66, 1]) {
      for (const root of [48, 60, 72]) {
        const { mx, rr } = poolStats('mbira', root, layer);
        expect(mx, `mbira@${root} couche ${layer}`).toBeLessThan(0.70);
        expect(rr, `mbira@${root} couche ${layer} RR`).toBeLessThan(0.48);
      }
    }
  });

  it('pizzicato pire < 0,75, RR < 0,36 hors aigu, < 0,66 à 84', () => {
    for (const layer of [0.15, 0.3, 0.66, 1]) {
      for (const root of [48, 60, 72, 84]) {
        const { mx, rr } = poolStats('pizzicato', root, layer);
        expect(mx, `pizzicato@${root} couche ${layer}`).toBeLessThan(0.75);
        expect(rr, `pizzicato@${root} couche ${layer} RR`)
          .toBeLessThan(root === 84 ? 0.66 : 0.36);
      }
    }
  });

  it('xylophone pire < 0,80, RR < 0,48 (48/60/72)', () => {
    for (const layer of [0.15, 0.3, 0.66, 1]) {
      for (const root of [48, 60, 72]) {
        const { mx, rr } = poolStats('xylophone', root, layer);
        expect(mx, `xylophone@${root} couche ${layer}`).toBeLessThan(0.80);
        expect(rr, `xylophone@${root} couche ${layer} RR`).toBeLessThan(0.48);
      }
    }
  });
});

describe('inst15 : crest @60 contenu', () => {
  it('xylo moyen médian < 12,2 max < 16, fort médian < 10,4 ; pizz fort < 11,9 ; mbira fort < 11,6', () => {
    const xyM = crestStats('xylophone', 0.66);
    expect(xyM.med, 'xylophone moyen crest médian').toBeLessThan(12.2);
    expect(xyM.max, 'xylophone moyen crest max').toBeLessThan(16);
    expect(crestStats('xylophone', 1).med, 'xylophone fort crest').toBeLessThan(10.4);
    expect(crestStats('pizzicato', 1).med, 'pizzicato fort crest').toBeLessThan(11.9);
    expect(crestStats('mbira', 1).med, 'mbira fort crest').toBeLessThan(11.6);
  });
});

describe('inst15 : familles témoins bit-identiques (gate famille)', () => {
  // empreintes base 586f582 : prise pool 60/0,3 variante 2, défaut 72/1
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
