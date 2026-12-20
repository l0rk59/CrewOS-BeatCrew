// Audit lot inst19 (inf23) : suite inst18 — gender pire paire
// 0,60, wurli/bell pire paire en hausse (0,73/0,57), désaccord
// d'exécution ±10-11 cents gender/handpan/wurli/bell. Même grille
// que inst16/17/18 (comparable avant/après, base fe1b8ed) :
// anti-surajustement : racines 36/48/60/72/84, couches
// 0,15/0,3/0,66/1, pool réel de l'app (modelVariants).
// Par famille/couche : pire paire (max et moyenne des pires par
// racine), enchaînée RoundRobin pas de 3 (max et moyenne — ce que
// l'oreille entend en répétition), moyenne de corrélation, puis
// centroïde d'attaque (60 ms) et de corps (400 ms), HF>6k attaque,
// crest médian/max à MIDI 60. Classement final par RR moyen max.
// --hash fam1,fam2 : empreintes des familles HORS cibles (témoins
// bit-identiques, prise pool 60/0,3 variante 2 + défaut 72/1).
// Usage : jiti scripts/eval/inst19-audit-diag.ts [familles|--hash cibles]
import { MODELS, renderModelNote, type InstrumentModel } from '../../src/audio/dsp/instruments';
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
function hash(x: Float32Array): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < x.length; i++) {
    const q = Math.round(x[i] * 1e7) | 0;
    h ^= q & 0xffff; h = Math.imul(h, 16777619);
    h ^= (q >> 16) & 0xffff; h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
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

if (process.argv[2] === '--hash') {
  const targets = (process.argv[3] ?? '').split(',').filter(Boolean);
  for (const m of MODELS.filter((x) => !targets.includes(x))) {
    const pool = modelVariants(m);
    const a = renderModelNote(m, 60, 0.3, SR,
      { seed: modelBaseSeed(m, 60, 0.3), variant: 2, pool });
    const b = renderModelNote(m, 72, 1, SR, {});
    console.log(`${m} ${hash(a)} ${hash(b)}`);
  }
  process.exit(0);
}

const ONLY = process.argv[2]?.split(',');
const FAMS = MODELS.filter((m) => !ONLY || ONLY.includes(m));
const ROOTS = [36, 48, 60, 72, 84];
const LAYERS = [0.15, 0.3, 0.66, 1];

interface Row { m: string; worstMoyPire: number; worstRrMax: number; worstMoyRR: number; worstMoy: number; crestMax: number; centAttLo: number; centAttHi: number }
const rows: Row[] = [];

for (const m of FAMS) {
  const row: Row = { m, worstMoyPire: -1, worstRrMax: -1, worstMoyRR: -1, worstMoy: -1, crestMax: 0, centAttLo: 0, centAttHi: 0 };
  for (const layer of LAYERS) {
    const worsts: number[] = [], rrs: number[] = [], means: number[] = [];
    let worstPair = '', worstRr = '';
    const perRoot: string[] = [];
    for (const root of ROOTS) {
      const takes = poolTakes(m, root, layer);
      const pool = takes.length;
      let mx = -1, sum = 0, n = 0, rr = -1, pair = '', rrPair = '';
      for (let i = 0; i < pool; i++) for (let j = i + 1; j < pool; j++) {
        const c = corr(takes[i], takes[j]); sum += c; n++;
        if (c > mx) { mx = c; pair = `${root}:${i}-${j}`; }
      }
      if (pool >= 4) for (let i = 0; i < pool; i++) {
        const c = corr(takes[i], takes[(i + 3) % pool]);
        if (c > rr) { rr = c; rrPair = `${root}:${i}-${(i + 3) % pool}`; }
      }
      worsts.push(mx); rrs.push(rr); means.push(sum / n);
      if (mx >= Math.max(...worsts)) worstPair = pair;
      if (rr >= Math.max(...rrs)) worstRr = rrPair;
      perRoot.push(`${root}:${mx.toFixed(2)}/${rr.toFixed(2)}`);
    }
    console.log(`${m.padEnd(12)} c${layer} pire ${Math.max(...worsts).toFixed(2)} (${worstPair}) moyPire ${mean(worsts).toFixed(2)} rr ${Math.max(...rrs).toFixed(2)} (${worstRr}) moyRR ${mean(rrs).toFixed(2)} moy ${mean(means).toFixed(2)} [${perRoot.join(' ')}]`);
    row.worstMoyPire = Math.max(row.worstMoyPire, mean(worsts));
    row.worstRrMax = Math.max(row.worstRrMax, Math.max(...rrs));
    row.worstMoyRR = Math.max(row.worstMoyRR, mean(rrs));
    row.worstMoy = Math.max(row.worstMoy, mean(means));
  }
  for (const layer of LAYERS) {
    const takes = poolTakes(m, 60, layer);
    const rms = takes.map((t) => Math.sqrt(t.reduce((s, v) => s + v * v, 0) / t.length));
    const crest = takes.map((t, i) => {
      let peak = 0;
      for (const v of t) peak = Math.max(peak, Math.abs(v));
      return peak / rms[i];
    });
    const centAtt = Math.round(med(takes.map((t) => spectral(t, 0.06).cent)));
    if (layer === 0.15) row.centAttLo = centAtt;
    if (layer === 1) row.centAttHi = centAtt;
    row.crestMax = Math.max(row.crestMax, Math.max(...crest));
    console.log(`${m.padEnd(12)} c${layer} rms ${med(rms).toFixed(4)} centAtt ${centAtt} centCorps ${Math.round(med(takes.map((t) => spectral(t, 0.4).cent)))} HFatt ${(med(takes.map((t) => spectral(t, 0.06).hf)) * 100).toFixed(2)}% crest ${med(crest).toFixed(1)} crestMax ${Math.max(...crest).toFixed(1)} dur ${takes[0].length / SR}s`);
  }
  rows.push(row);
}

console.log('\n== CLASSEMENT (pire moyRR toutes couches, décroissant) ==');
for (const r of [...rows].sort((a, b) => b.worstMoyRR - a.worstMoyRR)) {
  console.log(`${r.m.padEnd(12)} moyRRmax ${r.worstMoyRR.toFixed(2)} rrMax ${r.worstRrMax.toFixed(2)} moyPireMax ${r.worstMoyPire.toFixed(2)} moyMax ${r.worstMoy.toFixed(2)} crestMax60 ${r.crestMax.toFixed(1)} centAtt ${r.centAttLo}->${r.centAttHi}`);
}
