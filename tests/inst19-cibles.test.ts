// Lot inst19 (inf23) : suite inst18 — gender pire paire 0,60,
// wurli/bell pire paire en hausse (0,73/0,57), désaccord
// d'exécution ±10-11 cents gender/handpan/wurli/bell (justesse
// perçue en répétition) — base fe1b8ed, pool réel app, grille
// racines 36/48/60/72/84, couches 0,15/0,3/0,66/1, script
// scripts/eval/inst19-audit-diag.ts.
// Désaccord ramené à gender/bell ±6, wurli/handpan ±7 cents,
// compensé par des composantes physiques orthogonales : fente de
// polarisation élargie (gender 1,2-18, autres 1,2-16 cents),
// enveloppe prompt/part lente et tirages libres (decay, bruit,
// corps, point de frappe) élargis, rotation des modes 0,5→0,6
// période, phases des modes supérieurs ×2,1 gender/handpan/bell,
// plancher de modes supérieurs en doux, ombak gender élargi,
// voisines sympathiques et rebond renforcés, corps jitteré large,
// fundPhase gender 2,7→3,1 rad.
// Après (moyRR max) : gender 0,34→0,29, wurli 0,35→0,33,
// bell 0,24→0,19, handpan 0,30→0,33 ; pire paire gender
// 0,60→0,59, wurli 0,73→0,70, bell 0,57→0,64, handpan
// 0,52→0,55 ; RR max gender 0,48→0,50, wurli 0,73→0,67,
// bell 0,57→0,63, handpan 0,52→0,43 ; centroïdes attaque @60
// gender 286→307 devenu 294→309, wurli 275→514 devenu 274→482,
// bell 265→427 devenu 265→387, handpan 271→482 devenu 274→468.
// Reculs dits : handpan moyRR +0,03, bell pire/RR en hausse
// (distance 2 à 48, moyenne en baisse), centroïde fort wurli/bell
// en baisse, crest @60 en légère hausse (gender max 13,0).
// Pistes rejetées au mesuré : rotation 0,7-0,9 (paires distance 2
// recollées, anticorrélations), pool 5 et pool 8 (grille cassée,
// pire 0,89-0,94), polPhase pas de 3, secondaire longue,
// amortissement tôt, decay/enveloppe libres, bruit renforcé,
// dispersion modes 2,2/^3 (centroïde fort effondré).
// Familles hors cibles bit-identiques (30 empreintes vérifiées).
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
/** Hauteur dominante mesurée (Goertzel 50-450 ms, balayage ±40 cents). */
function pitchCents(x: Float32Array, midi: number): number {
  const f0 = 440 * Math.pow(2, (midi - 69) / 12);
  const s = Math.round(0.05 * SR), e = Math.min(x.length, Math.round(0.45 * SR));
  let best = -Infinity, bestC = 0;
  for (let c = -40; c <= 40; c += 1) {
    const f = f0 * Math.pow(2, c / 1200);
    const w = (2 * Math.PI * f) / SR, cw = Math.cos(w);
    let re = 0, im = 0;
    for (let i = s; i < e; i++) {
      const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - s)) / (e - s - 1));
      re += x[i] * win * Math.cos(w * (i - s));
      im -= x[i] * win * Math.sin(w * (i - s));
    }
    void cw;
    const p = re * re + im * im;
    if (p > best) { best = p; bestC = c; }
  }
  return bestC;
}

describe('inst19 cibles : enchaînées RR contenues, désaccord réduit', () => {
  const BOUNDS: Array<[InstrumentModel, number, number]> = [
    ['gender', 0.63, 0.54], ['wurli', 0.74, 0.56],
    ['bell', 0.67, 0.67], ['handpan', 0.59, 0.47],
  ];
  for (const [model, boundMx, boundRr] of BOUNDS) {
    it(`${model} pire < ${boundMx} et RR < ${boundRr} (48/60/72, toutes couches)`, () => {
      for (const layer of [0.15, 0.3, 0.66, 1]) {
        for (const root of [48, 60, 72]) {
          const { mx, rr } = poolStats(model, root, layer);
          expect(mx, `${model}@${root} couche ${layer}`).toBeLessThan(boundMx);
          expect(rr, `${model}@${root} couche ${layer} RR`).toBeLessThan(boundRr);
        }
      }
    });
  }
  it('hauteur mesurée des prises @60/0,3 dans ±10 cents (avant ±10-11 de désaccord seul)', () => {
    for (const model of ['gender', 'wurli', 'bell', 'handpan'] as InstrumentModel[]) {
      const { takes } = poolStats(model, 60, 0.3);
      for (const [i, t] of takes.entries()) {
        expect(Math.abs(pitchCents(t, 60)), `${model} prise ${i}`).toBeLessThanOrEqual(10);
      }
    }
  });
});

describe('inst19 : familles témoins bit-identiques (gate famille)', () => {
  // empreintes base fe1b8ed : prise pool 60/0,3 variante 2, défaut 72/1
  const WITNESS: Record<string, [string, string]> = {
    piano: ['016c2a68', 'a8529db3'],
    epiano: ['2035370d', '880e0b7b'],
    celesta: ['628de1b3', '644e3c74'],
    marimba: ['0b09e09d', '4782a2dc'],
    vibraphone: ['00b7b371', 'b1470199'],
    guitar: ['e554d9ae', 'dfa4c2e4'],
    nylon: ['4763cc59', '688540ee'],
    harp: ['67711a4a', 'de28c74b'],
    koto: ['200ffacd', 'f8aea2f9'],
    harpsichord: ['91c8fd02', 'ab7ad022'],
    clav: ['807278ca', '7e40d7b7'],
    pizzicato: ['d72e89f6', '791c1a76'],
    mbira: ['2f41d9b4', '3180e9e4'],
    saron: ['3df13b65', '11fc3fda'],
    gong: ['33b1a923', 'f51ae1ae'],
    xylophone: ['48dde8ca', '5a28ffa3'],
    tubular: ['1ab832b3', '9a41ceb8'],
  };
  it('hash inchangés hors gender/wurli/bell/handpan', () => {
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
