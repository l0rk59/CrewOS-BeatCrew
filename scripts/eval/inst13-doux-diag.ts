// Diagnostic lot inst13 (inf17, lot C) : mbira/pizzicato/xylophone
// doux, suite inst12. Grille large anti-surajustement : racines
// 36/48/60/72/84, couches 0,15/0,3/0,66/1, pool réel de l'app.
// Par famille/couche : pire paire (max et moyenne des pires par
// racine), enchaînée RoundRobin pas de 3 (max et moyenne), moyenne
// de corrélation, puis spectre/crest médians à MIDI 60.
// Usage : jiti scripts/eval/inst13-doux-diag.ts [familles]
import { renderModelNote, type InstrumentModel } from '../../src/audio/dsp/instruments';
import { modelBaseSeed, modelVariants } from '../../src/audio/engine/buffers';

const SR = 44100;
function corr(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return ab / Math.max(1e-12, Math.sqrt(aa * bb));
}
function poolTakes(m: InstrumentModel, root: number, layer: number): Float32Array[] {
  const pool = modelVariants(m);
  return Array.from({ length: pool }, (_, v) =>
    renderModelNote(m, root, layer, SR, { seed: modelBaseSeed(m, root, layer), variant: v, pool }));
}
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
const mean = (a: number[]): number => a.reduce((s, v) => s + v, 0) / a.length;

const ONLY = process.argv[2]?.split(',');
const TARGETS = (['mbira', 'pizzicato', 'xylophone'] as InstrumentModel[])
  .filter((m) => !ONLY || ONLY.includes(m));
const WITNESS: InstrumentModel[] = ONLY ? [] : ['marimba', 'kalimba', 'nylon', 'ngoni', 'glockenspiel', 'balafon'];
const ROOTS = [36, 48, 60, 72, 84];
const LAYERS = [0.15, 0.3, 0.66, 1];

console.log('== CORRELATIONS POOL grille large (pire max/moy-racines, RR max/moy, moy) ==');
for (const m of [...TARGETS, ...WITNESS]) {
  for (const layer of LAYERS) {
    const worsts: number[] = [], rrs: number[] = [], means: number[] = [];
    let worstPair = '';
    for (const root of ROOTS) {
      const takes = poolTakes(m, root, layer);
      const pool = takes.length;
      let mx = -1, sum = 0, n = 0, rr = -1, pair = '';
      for (let i = 0; i < pool; i++) for (let j = i + 1; j < pool; j++) {
        const c = corr(takes[i], takes[j]); sum += c; n++;
        if (c > mx) { mx = c; pair = `${root}:${i}-${j}`; }
      }
      if (pool >= 4) for (let i = 0; i < pool; i++) rr = Math.max(rr, corr(takes[i], takes[(i + 3) % pool]));
      worsts.push(mx); rrs.push(rr); means.push(sum / n);
      if (mx >= Math.max(...worsts)) worstPair = pair;
    }
    console.log(`${m.padEnd(12)} c${layer} pire ${Math.max(...worsts).toFixed(2)} (${worstPair}) moyPire ${mean(worsts).toFixed(2)} rr ${Math.max(...rrs).toFixed(2)} moyRR ${mean(rrs).toFixed(2)} moy ${mean(means).toFixed(2)}`);
  }
}

console.log('\n== SPECTRE/CREST @60 (médiane des prises) ==');
for (const m of [...TARGETS, ...WITNESS]) {
  for (const layer of LAYERS) {
    const takes = poolTakes(m, 60, layer);
    const rms = takes.map((t) => Math.sqrt(t.reduce((s, v) => s + v * v, 0) / t.length));
    const crest = takes.map((t, i) => Math.max(...Array.from(t, Math.abs)) / rms[i]);
    console.log(`${m.padEnd(12)} c${layer} rms ${med(rms).toFixed(4)} centAtt ${Math.round(med(takes.map((t) => spectral(t, 0.06).cent)))} HFatt ${(med(takes.map((t) => spectral(t, 0.06).hf)) * 100).toFixed(2)}% crest ${med(crest).toFixed(1)} crestMax ${Math.max(...crest).toFixed(1)}`);
  }
}
