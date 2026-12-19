// Lot inst11 (inf15) : anti-clones marimba/lames. Diagnostic avant
// (pool réel app, racines 48/60/72, couche 0,66) : pire paire
// marimba 0,94, ngoni 0,92, xylophone 0,89, kalimba/steelpan/
// glockenspiel 0,88, musicbox 0,87 — presque toujours les prises
// adjacentes en grille. Cause mesurée : pas la grille du geste
// (inverser les multiplicateurs dégradait le rendu), mais le
// tube/corps jitteré en tirage libre (phase du tube Q16 qui
// recollait les paires) et les phases des modes supérieurs
// bornées ±0,85 rad, presque alignées d'une prise à l'autre.
// Après : tube/corps stratifiés, décalage de phase des modes
// supérieurs stratifié, fente polCents stratifiée, jitter des
// phases réduit, enveloppe/désaccord élargis en pool, phase
// d'excitation stratifiée (pincées/monde). Pires paires mesurées
// couche 0,66 : marimba 0,77, xylophone 0,71, kalimba 0,82,
// mbira 0,84, musicbox 0,77, ngoni 0,70, sitar 0,43 ; paires
// enchaînées RoundRobin (pas de 3) ≤ 0,24 sur les lames.
// Recul dit : en doux (0,3) xylophone reste à 0,88 de pire paire
// (fondamental quasi seul, écart de phase de grille 0,78 rad) —
// jamais enchaînée en répétition (rr -0,45 mesuré).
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
  return { mean: sum / n, mx, rr };
}

describe('inst11 anti-clones : pire paire du pool réel resserrée', () => {
  it('lames pool 8 couche 0,66 : pire paire < 0,90, enchaînée RR < 0,45', () => {
    for (const m of ['marimba', 'xylophone', 'kalimba', 'mbira', 'musicbox'] as InstrumentModel[]) {
      for (const root of [48, 60, 72]) {
        const { mean, mx, rr } = poolStats(m, root, 0.66);
        expect(mx, `${m}@${root} pire paire`).toBeLessThan(0.9);
        expect(rr, `${m}@${root} enchaînée RR`).toBeLessThan(0.45);
        expect(Math.abs(mean), `${m}@${root} moyenne`).toBeLessThan(0.3);
      }
    }
  });

  it('marimba doux/fort : pire paire < 0,90 (avant 0,94/0,90)', () => {
    for (const layer of [0.3, 1]) {
      for (const root of [48, 60, 72]) {
        const { mx, rr } = poolStats('marimba', root, layer);
        expect(mx, `marimba@${root} couche ${layer}`).toBeLessThan(0.9);
        expect(rr, `marimba@${root} couche ${layer} RR`).toBeLessThan(0.45);
      }
    }
  });

  it('ngoni/sitar/pizzicato : phase d\'excitation stratifiée, pire paire < 0,82', () => {
    for (const m of ['ngoni', 'sitar', 'pizzicato'] as InstrumentModel[]) {
      for (const root of [48, 60, 72]) {
        const { mx } = poolStats(m, root, 0.66);
        expect(mx, `${m}@${root} pire paire`).toBeLessThan(0.82);
      }
    }
  });

  it('déterministe à graine/prise égales, prises distinctes', () => {
    const a = renderModelNote('marimba', 60, 0.66, SR, { seed: 777, variant: 2, pool: 8 });
    const b = renderModelNote('marimba', 60, 0.66, SR, { seed: 777, variant: 2, pool: 8 });
    const c = renderModelNote('marimba', 60, 0.66, SR, { seed: 777, variant: 3, pool: 8 });
    expect(corr(a, b)).toBeGreaterThan(0.999);
    expect(corr(a, c)).toBeLessThan(0.95);
  });
});
