// Lot inst18 (inf22) : gender pire paire 0,68 (distance 2, MIDI 36
// doux), epiano crest le plus haut (fort médian 15,0/max 17,8),
// handpan fort/moyen en recul inst17 (moyRR 0,31/0,38),
// wurli/harp/clav/bell non traités (moyRR 0,43/0,43/0,42/0,42,
// pire clav 0,79) — base 075699a, pool réel app, grille large
// racines 36/48/60/72/84, couches 0,15/0,3/0,66/1, script
// scripts/eval/inst18-audit-diag.ts.
// Après (moyRR max) : gender 0,34, epiano 0,37, handpan 0,30
// (fort 0,28, moyen 0,30), wurli 0,35, harp 0,23, clav 0,20,
// bell 0,24 ; pire paire gender 0,68→0,60, RR 0,61→0,48 ; crest
// fort epiano médian 15,0→11,9, max 17,8→15,1 ; centroïdes
// attaque @60 : gender 286→307, epiano 266→300, handpan 271→482,
// wurli 275→514, harp 618→1991, clav 1820→2663, bell 265→427.
// Causes corrigées : tirages libres serrés des pools de 4
// (wurli/harp/clav/bell), phases des modes supérieurs bornées
// (wurli), fondamental quasi seul dans le grave (voisines/rebond
// renforcés, désaccord d'exécution élargi ±10-11 cents
// gender/handpan/wurli/bell), pincées harp/clav en tirages libres
// (traitement guitare inst17), corps epiano encore vide sous le
// pic en fort (planchers, bark, rampe de contact, genou).
// Reculs dits : wurli pire paire grave doux 0,68→0,73 et bell RR
// max 0,49→0,57 (moyennes en baisse), gender pire paire encore
// 0,60 à 36, handpan fort 0,28 toujours au-dessus du 0,15
// d'avant inst17, harpe douce plus brillante (centroïde
// 429→618 Hz), clav fort moins aigu (3535→2663 Hz), crest clav
// moyen max 17,8→17,6 seulement. Familles hors cibles
// bit-identiques (empreintes des 27 autres familles vérifiées).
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

describe('inst18 cibles : enchaînées RR contenues', () => {
  const BOUNDS: Array<[InstrumentModel, number]> = [
    ['gender', 0.63], ['epiano', 0.58], ['handpan', 0.59], // lot inst19 : désaccord réduit, bornes à jour
    ['wurli', 0.74], ['harp', 0.48], ['clav', 0.44], ['bell', 0.67],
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

describe('inst18 : crest @60 contenu', () => {
  it('epiano fort médian < 13 et max < 16,5 (avant 15,0/17,8)', () => {
    const c = crestStats('epiano', 1);
    expect(c.med, 'epiano fort crest médian').toBeLessThan(13);
    expect(c.max, 'epiano fort crest max').toBeLessThan(16.5);
  });
  it('clav moyen médian < 16 ; harp fort max < 15,5', () => {
    expect(crestStats('clav', 0.66).med, 'clav moyen crest').toBeLessThan(16);
    expect(crestStats('harp', 1).max, 'harp fort crest max').toBeLessThan(15.5);
  });
});

describe('inst18 : familles témoins bit-identiques (gate famille)', () => {
  // empreintes base 075699a : prise pool 60/0,3 variante 2, défaut 72/1
  const WITNESS: Record<string, [string, string]> = {
    piano: ['016c2a68', 'a8529db3'],
    celesta: ['628de1b3', '644e3c74'],
    marimba: ['0b09e09d', '4782a2dc'],
    vibraphone: ['00b7b371', 'b1470199'],
    guitar: ['e554d9ae', 'dfa4c2e4'],
    nylon: ['4763cc59', '688540ee'],
    eguitar: ['b647eacd', '7a0521fa'],
    koto: ['200ffacd', 'f8aea2f9'],
    harpsichord: ['91c8fd02', 'ab7ad022'],
    pizzicato: ['d72e89f6', '791c1a76'],
    oud: ['71cde7a2', '7f859bf9'],
    mbira: ['2f41d9b4', '3180e9e4'],
    saron: ['3df13b65', '11fc3fda'],
    gong: ['33b1a923', 'f51ae1ae'],
    xylophone: ['48dde8ca', '5a28ffa3'],
    tubular: ['1ab832b3', '9a41ceb8'],
  };
  it('hash inchangés hors gender/epiano/handpan/wurli/harp/clav/bell', () => {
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
