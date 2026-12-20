// Lot inst16 (inf20) : audit anti-clones/réalisme des 34 familles
// modélisées (base db5e4fb, pool réel app, grille large racines
// 36/48/60/72/84, couches 0,15/0,3/0,66/1, script
// scripts/eval/inst16-audit-diag.ts). Classement avant par pire
// moyRR (enchaînée RoundRobin pas de 3, moyenne par racine) :
// piano 0,67, tanpura 0,60, oud 0,58, kora 0,56, gender 0,56,
// sitar 0,55, vibraphone 0,48, guitar/nylon 0,45, handpan 0,44…
// balafon -0,04. Les pools de 8 (lames) ont des pires paires
// adjacentes jusqu'à 0,84 (glockenspiel doux) mais jamais
// enchaînées (moyRR ≤ 0,31) ; les pools de 4 longs enchaînent
// leurs pires paires. Centroïdes d'attaque @60 plats : gender
// 264→293 Hz doux→fort, epiano 265→311 (crest fort médian
// 17,2/max 20,4, pire du catalogue).
// Après (moyRR max) : piano 0,42, tanpura 0,35, oud 0,22,
// kora 0,34, gender 0,51, sitar 0,39, epiano 0,36 (inchangé) ;
// centroïde gender 293→286 (toujours plat, dit), epiano
// 266→321, crest fort epiano médian 16,5/max 21,7.
// Causes corrigées : phases des partiels supérieurs piano bornées
// ±0,85 rad + phase fondamentale ×0,75 ; rotation d'excitation
// cordes du monde ±0,09-0,19 période ; fondamental gender quasi
// seul + tube f0 qui re-verrouille ; tirages libres trop serrés.
// Reculs dits : gender reste la plus clone (0,51) et son centroïde
// doux→fort reste plat ; epiano crest max en hausse (20,4→21,7,
// moyen 18,5→19,6) ; oud crest doux max 9,5→14,7 ; piano
// centroïde d'attaque en baisse (352→321 doux, 742→689 fort) ;
// tanpura 60 doux pire paire 0,65, kora 84 doux 0,63, sitar
// 84 couche 0,3 0,60. Familles hors cibles bit-identiques
// (empreintes des 27 autres familles vérifiées avant/après).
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

describe('inst16 pool4 : enchaînées RR des plus clones contenues', () => {
  const BOUNDS: Array<[InstrumentModel, number]> = [
    ['piano', 0.50], ['oud', 0.45], ['kora', 0.52], ['sitar', 0.62],
    ['tanpura', 0.70], ['gender', 0.66], ['epiano', 0.58],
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

describe('inst16 : crest @60 contenu', () => {
  it('piano fort médian < 13,4 ; epiano fort médian < 17,6 ; oud doux médian < 10,4', () => {
    expect(crestStats('piano', 1).med, 'piano fort crest').toBeLessThan(13.4);
    expect(crestStats('epiano', 1).med, 'epiano fort crest').toBeLessThan(17.6);
    expect(crestStats('oud', 0.15).med, 'oud doux crest').toBeLessThan(10.4);
  });
});

describe('inst16 : familles témoins bit-identiques (gate famille)', () => {
  // empreintes base db5e4fb : prise pool 60/0,3 variante 2, défaut 72/1
  const WITNESS: Record<string, [string, string]> = {
    marimba: ['0b09e09d', '4782a2dc'],
    kalimba: ['0c64e425', 'b7c33536'],
    nylon: ['4763cc59', '688540ee'], // lot inst17 : cible, empreinte à jour
    ngoni: ['e066174a', '76298f04'],
    glockenspiel: ['80f7c9c3', 'f196aab3'],
    balafon: ['96ad59ed', 'd45ea27a'],
    guitar: ['e554d9ae', 'dfa4c2e4'], // lot inst17
    saron: ['3df13b65', '11fc3fda'],
    vibraphone: ['00b7b371', 'b1470199'], // lot inst17
    qanun: ['85168676', 'c820a724'],
    mbira: ['2f41d9b4', '3180e9e4'],
    xylophone: ['48dde8ca', '5a28ffa3'],
  };
  it('hash inchangés hors piano/epiano/oud/sitar/tanpura/kora/gender', () => {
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
