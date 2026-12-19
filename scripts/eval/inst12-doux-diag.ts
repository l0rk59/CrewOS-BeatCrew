// Diagnostic lot inst12 (inf16, lot C) : mbira/pizzicato/xylophone en
// dynamique douce vs fort, dans le pool réel de l'app (racines
// 48/60/72, couches 0,15/0,3/0,66/1). Corrélations entre prises
// (moyenne / pire paire / enchaînée RoundRobin pas de 3), centroïde
// d'attaque (0-60 ms) et de corps (60-400 ms), part HF >6 kHz à
// l'attaque (bruit de jeu), dynamique RMS doux→fort, crête/crest,
// décroissance -20 dB. Familles témoins non-régression incluses.
// Aucune écriture. Usage : jiti scripts/eval/inst12-doux-diag.ts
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
function poolStat(takes: Float32Array[]): { mean: number; max: number; pair: string; rr: number } {
  const pool = takes.length;
  let sum = 0, mx = -1, pair = '', n = 0, rr = -1;
  for (let i = 0; i < pool; i++) for (let j = i + 1; j < pool; j++) {
    const c = corr(takes[i], takes[j]); sum += c; n++;
    if (c > mx) { mx = c; pair = `${i}-${j}`; }
  }
  if (pool >= 4) for (let i = 0; i < pool; i++) rr = Math.max(rr, corr(takes[i], takes[(i + 3) % pool]));
  return { mean: sum / n, max: mx, pair, rr };
}
/** Centroïde + part HF d'une fenêtre, FFT radix-2 8192 max. */
function spectral(x: Float32Array, t0: number, t1: number): { cent: number; hf: number } {
  const s = Math.round(t0 * SR), e = Math.min(x.length, Math.round(t1 * SR));
  let N = 1; while (N < e - s) N *= 2; N = Math.min(N, 16384);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < Math.min(N, e - s); i++) {
    // fenêtre quasi-plate : un Hann plein efface le transitoire
    // d'attaque à t=0 (clic maillet/onglet mesuré à 0,00 % HF)
    const w = 0.3 + 0.7 * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, e - s - 1)));
    re[i] = x[s + i] * w;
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
function rms(x: Float32Array): number {
  let s = 0; for (const v of x) s += v * v;
  return Math.sqrt(s / x.length);
}
function peak(x: Float32Array): number {
  let p = 0; for (const v of x) p = Math.max(p, Math.abs(v));
  return p;
}
/** Temps (ms) pour que l'enveloppe RMS 10 ms tombe à -20 dB du max. */
function decay20(x: Float32Array): number {
  const win = Math.round(0.01 * SR);
  const env: number[] = [];
  for (let s = 0; s + win <= x.length; s += win) {
    let q = 0; for (let i = s; i < s + win; i++) q += x[i] * x[i];
    env.push(Math.sqrt(q / win));
  }
  const mx = Math.max(...env), i0 = env.indexOf(mx);
  for (let i = i0; i < env.length; i++) if (env[i] < mx * 0.1) return i * 10;
  return env.length * 10;
}
const med = (a: number[]): number => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

const ONLY = process.argv[2]?.split(',');
const TARGETS: InstrumentModel[] = (['mbira', 'pizzicato', 'xylophone'] as InstrumentModel[]).filter((m) => !ONLY || ONLY.includes(m));
const WITNESS: InstrumentModel[] = ONLY ? [] : ['marimba', 'kalimba', 'nylon', 'ngoni', 'glockenspiel', 'balafon'];
const LAYERS = [0.15, 0.3, 0.66, 1];

console.log('== CORRELATIONS POOL (pire paire 48·60·72 / RR max / moy@60) ==');
for (const m of [...TARGETS, ...WITNESS]) {
  const cells: string[] = [];
  for (const layer of LAYERS) {
    let worst = -1, rr = -1, mean60 = 0, pair = '', wroot = 0;
    for (const root of [48, 60, 72]) {
      const s = poolStat(poolTakes(m, root, layer));
      if (root === 60) mean60 = s.mean;
      if (s.max > worst) { worst = s.max; pair = s.pair; wroot = root; }
      rr = Math.max(rr, s.rr);
    }
    cells.push(`c${layer}: pire ${worst.toFixed(2)}@${wroot}(${pair}) rr ${rr.toFixed(2)} moy ${mean60.toFixed(2)}`);
  }
  console.log(`${m.padEnd(12)} ${cells.join(' | ')}`);
}

console.log('\n== DYNAMIQUE / SPECTRE @60 (médiane des prises) ==');
for (const m of [...TARGETS, ...WITNESS]) {
  const rows: Record<number, { rms: number; centA: number; centB: number; hf: number; crest: number; dec: number }> = {};
  for (const layer of LAYERS) {
    const takes = poolTakes(m, 60, layer);
    rows[layer] = {
      rms: med(takes.map(rms)),
      centA: med(takes.map((t) => spectral(t, 0, 0.06).cent)),
      centB: med(takes.map((t) => spectral(t, 0.06, 0.4).cent)),
      hf: med(takes.map((t) => spectral(t, 0, 0.06).hf)),
      crest: med(takes.map((t) => peak(t) / Math.max(1e-9, rms(t)))),
      dec: med(takes.map(decay20)),
    };
  }
  for (const layer of LAYERS) {
    const r = rows[layer];
    console.log(`${m.padEnd(12)} c${layer} rms ${r.rms.toFixed(4)} centAtt ${Math.round(r.centA)} centCorps ${Math.round(r.centB)} HFatt ${(r.hf * 100).toFixed(2)}% crest ${r.crest.toFixed(1)} dec-20 ${r.dec}ms`);
  }
  const dyn = 20 * Math.log10(rows[1].rms / rows[0.15].rms);
  console.log(`${m.padEnd(12)} >> dyn doux(0,15)->fort RMS ${dyn.toFixed(1)} dB | centroide att x${(rows[1].centA / rows[0.15].centA).toFixed(2)} | corps x${(rows[1].centB / rows[0.15].centB).toFixed(2)}`);
}
