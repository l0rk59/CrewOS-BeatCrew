// Diagnostic lot inst10 (inf14) : paires clones DANS le pool réel de
// l'app (graines modelSeed(model, racine, couche, prise), pool 4 ou 8
// selon modelVariants), pas des graines arbitraires : c'est la paire
// la plus corrélée du pool que l'oreille finit par entendre en
// répétition. Plus : attaque archet doux/fort, air de souffle des
// vents, membranes monde. Aucune écriture. Usage : jiti scripts/eval/inst10-diag.ts
import { MODELS, renderModelNote } from '../../src/audio/dsp/instruments';
import { modelBaseSeed, modelVariants } from '../../src/audio/engine/buffers';
import { renderBowedString, renderWind } from '../../src/audio/dsp/realistic';
import { drumVariant, renderDrum } from '../../src/audio/dsp/drums';
import { drumSound } from '../../src/core/presets';
import type { DrumType } from '../../src/core/types';

const SR = 44100;
function corr(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return ab / Math.max(1e-12, Math.sqrt(aa * bb));
}
function corrStats(takes: Float32Array[]): [number, number] {
  let sum = 0, mx = -1, n = 0;
  for (let i = 0; i < takes.length; i++) for (let j = i + 1; j < takes.length; j++) {
    const c = corr(takes[i], takes[j]); sum += c; mx = Math.max(mx, c); n++;
  }
  return [sum / n, mx];
}
function spec(x: Float32Array, startMs: number, durMs: number): { cent: number; air: number } {
  const N = 8192, re = new Float64Array(N), im = new Float64Array(N);
  const start = Math.round((startMs / 1000) * SR);
  const n = Math.min(N, Math.round((durMs / 1000) * SR), x.length - start);
  for (let i = 0; i < n; i++) re[i] = x[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < N; i += len) for (let j = 0; j < len / 2; j++) {
      const wr = Math.cos(ang * j), wi = Math.sin(ang * j);
      const ur = re[i + j], ui = im[i + j];
      const vr = re[i + j + len / 2] * wr - im[i + j + len / 2] * wi;
      const vi = re[i + j + len / 2] * wi + im[i + j + len / 2] * wr;
      re[i + j] = ur + vr; im[i + j] = ui + vi; re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi;
    }
  }
  let num = 0, den = 0, air = 0;
  for (let k = 2; k < N / 2; k++) {
    const p = re[k] * re[k] + im[k] * im[k], f = (k * SR) / N;
    num += f * p; den += p; if (f > 6000) air += p;
  }
  return { cent: num / Math.max(den, 1e-12), air: air / Math.max(den, 1e-12) };
}
function attackHf(x: Float32Array): number {
  const n = Math.round(0.012 * SR); let d = 0, s = 0;
  for (let i = 1; i < n; i++) { d += (x[i] - x[i - 1]) ** 2; s += x[i] ** 2; }
  return Math.sqrt(d / Math.max(s, 1e-12));
}

console.log('== POOL APP : corr moy/max dans le pool réel (racine 60, couche 0,66 ; pire racine 48/60/72) ==');
const worst: Array<[string, number, number]> = [];
for (const m of MODELS) {
  const pool = modelVariants(m);
  let mxAll = -1, mean60 = 0;
  for (const root of [48, 60, 72]) {
    const takes = Array.from({ length: pool }, (_, v) =>
      renderModelNote(m, root, 0.66, SR, { seed: modelBaseSeed(m, root, 0.66), variant: v, pool }));
    const [cm, cx] = corrStats(takes);
    if (root === 60) mean60 = cm;
    mxAll = Math.max(mxAll, cx);
  }
  worst.push([m, mean60, mxAll]);
  console.log(`${m.padEnd(12)} pool ${pool} corr60 moy ${mean60.toFixed(2)} pire paire 48/60/72 ${mxAll.toFixed(2)}`);
}
worst.sort((a, b) => b[2] - a[2]);
console.log('pires paires:', worst.slice(0, 8).map(([m, , x]) => `${m} ${x.toFixed(2)}`).join(' · '));

console.log('\n== SOUTENUS : HF attaque doux/fort, air sustain doux/fort ==');
for (const [name, fn] of [
  ['bowed57', (v: number, s: number) => renderBowedString(57, { seconds: 1.6, velocity: v, seed: s, vibrato: 0.75, bowPressure: 0.28 + v * 0.38, body: 0.55 })],
  ['flute72', (v: number, s: number) => renderWind(72, 'flute', { seconds: 1.4, velocity: v, seed: s })],
  ['clarinet60', (v: number, s: number) => renderWind(60, 'clarinet', { seconds: 1.4, velocity: v, seed: s })],
  ['sax60', (v: number, s: number) => renderWind(60, 'sax', { seconds: 1.4, velocity: v, seed: s })],
  ['brass60', (v: number, s: number) => renderWind(60, 'brass', { seconds: 1.4, velocity: v, seed: s })],
] as const) {
  const soft = fn(0.25, 42), hard = fn(0.95, 42);
  const ss = spec(soft, 400, 500), sh = spec(hard, 400, 500);
  console.log(`${name.padEnd(12)} hfAtk ${attackHf(soft).toFixed(2)}/${attackHf(hard).toFixed(2)} cent ${Math.round(ss.cent)}/${Math.round(sh.cent)} air ${(ss.air * 100).toFixed(2)}%/${(sh.air * 100).toFixed(2)}%`);
}

console.log('\n== DRUMS membranes : corr variantes 0..3 (vel .8) ==');
for (const kind of ['kick', 'conga', 'bongo', 'timbale', 'cajon-slap', 'cajon-bass', 'darbuka-tek', 'djembe-tone', 'tabla-bayan', 'rim', 'clave'] as DrumType[]) {
  const base = drumSound(kind);
  const takes = [0, 1, 2, 3].map((v) => renderDrum(drumVariant(base, v, 0.8), SR));
  const [cm, cx] = corrStats(takes);
  console.log(`${kind.padEnd(12)} corr ${cm.toFixed(2)}/${cx.toFixed(2)}`);
}
