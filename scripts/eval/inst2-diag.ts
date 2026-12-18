// Diagnostic mesuré lot inst2 « instruments suite + coût rendu » :
// par famille, temps de rendu, RMS et centroïde spectral doux vs fort,
// attaque HF, décroissance. C'est lui qui a désigné les familles les
// plus fausses restantes (buzz mirliton constant, gong insensible,
// RMS doux > fort, souffle/archet inversés) et les rendus les plus
// chers (soutenus physiques, piano). Aucune écriture, rapport console.
// Usage : npx jiti scripts/eval/inst2-diag.ts
import { MODELS, renderModelNote } from '../../src/audio/dsp/instruments';
import { renderBowedString, renderWind } from '../../src/audio/dsp/realistic';
import { TIMBRE_NAMES, timbreHarmonics } from '../../src/audio/dsp/timbres';
import { renderDrum } from '../../src/audio/dsp/drums';

const SR = 44100;
function feats(x: Float32Array) {
  let peak = 0, rms = 0; for (const v of x) { peak = Math.max(peak, Math.abs(v)); rms += v * v; }
  rms = Math.sqrt(rms / x.length);
  // centroid via naive DFT on 4096 window at 50ms and 400ms
  const cent = (startMs: number) => {
    const N = 4096, s = Math.min(x.length - N, Math.round(startMs / 1000 * SR));
    if (s < 0) return 0;
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = x[s + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    for (let i = 1, j = 0; i < N; i++) { let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
    for (let len = 2; len <= N; len <<= 1) { const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < N; i += len) { let cwr = 1, cwi = 0;
        for (let j = 0; j < len / 2; j++) { const ur = re[i + j], ui = im[i + j];
          const vr = re[i + j + len / 2] * cwr - im[i + j + len / 2] * cwi;
          const vi = re[i + j + len / 2] * cwi + im[i + j + len / 2] * cwr;
          re[i + j] = ur + vr; im[i + j] = ui + vi; re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi;
          const nwr = cwr * wr - cwi * wi; cwi = cwr * wi + cwi * wr; cwr = nwr; } } }
    let num = 0, den = 0;
    for (let k = 1; k < N / 2; k++) { const mag = Math.hypot(re[k], im[k]); num += mag * k * SR / N; den += mag; }
    return den ? num / den : 0;
  };
  // attack noise: HF energy ratio first 15ms (diff energy / energy)
  let e = 0, d = 0; const n = Math.round(0.015 * SR);
  for (let i = 1; i < n; i++) { e += x[i] * x[i]; d += (x[i] - x[i - 1]) ** 2; }
  // decay: time to -20dB of peak RMS window
  const win = Math.round(0.05 * SR); let t20 = x.length / SR;
  const wr: number[] = [];
  for (let s = 0; s + win < x.length; s += win) { let a = 0; for (let i = s; i < s + win; i++) a += x[i] * x[i]; wr.push(Math.sqrt(a / win)); }
  const mx = Math.max(...wr);
  for (let i = 0; i < wr.length; i++) if (wr[i] < mx * 0.1 && i > 1) { t20 = i * 0.05; break; }
  return { peak, rmsDb: 20 * Math.log10(rms + 1e-9), cent50: cent(50), cent400: cent(400), hf: e ? d / e : 0, t20, dur: x.length / SR };
}
const timeit = (fn: () => Float32Array, reps = 3) => {
  let best = 1e9, out!: Float32Array;
  for (let i = 0; i < reps; i++) { const t = performance.now(); out = fn(); best = Math.min(best, performance.now() - t); }
  return { ms: best, out };
};

console.log('== MODELS midi60 layer .33 vs 1 : ms, dur, RMSdB, cent50, cent400, HFatk, t-20dB ==');
for (const m of MODELS) {
  const soft = timeit(() => renderModelNote(m, 60, 0.33, SR, { seed: 42 }));
  const hard = timeit(() => renderModelNote(m, 60, 1, SR, { seed: 42 }));
  const fs = feats(soft.out), fh = feats(hard.out);
  console.log(`${m.padEnd(12)} ${hard.ms.toFixed(1).padStart(6)}ms dur${fh.dur.toFixed(2)} rms ${fs.rmsDb.toFixed(1)}/${fh.rmsDb.toFixed(1)} cent50 ${Math.round(fs.cent50)}/${Math.round(fh.cent50)} cent400 ${Math.round(fs.cent400)}/${Math.round(fh.cent400)} hf ${fs.hf.toFixed(2)}/${fh.hf.toFixed(2)} t20 ${fs.t20.toFixed(2)}/${fh.t20.toFixed(2)}`);
}
console.log('\n== MODELS midi36 / 84 hard ms ==');
for (const m of MODELS) {
  const lo = timeit(() => renderModelNote(m, 36, 1, SR, { seed: 42 }), 2);
  const hi = timeit(() => renderModelNote(m, 84, 1, SR, { seed: 42 }), 2);
  console.log(`${m.padEnd(12)} lo ${lo.ms.toFixed(1)}ms dur${(lo.out.length / SR).toFixed(2)} hi ${hi.ms.toFixed(1)}ms dur${(hi.out.length / SR).toFixed(2)}`);
}
console.log('\n== SUSTAINED physical 4.2s midi60 vel .35/.9 ==');
for (const [name, fn] of [
  ['bowed', (v: number) => renderBowedString(60, { seconds: 4.2, velocity: v, seed: 42, vibrato: 0.75, bowPressure: 0.42 + v * 0.32, body: 0.55 })],
  ['bowed-cello48', (v: number) => renderBowedString(48, { seconds: 4.2, velocity: v, seed: 42, vibrato: 0.75, bowPressure: 0.42 + v * 0.32, body: 0.75 })],
  ['flute', (v: number) => renderWind(60, 'flute', { seconds: 4.2, velocity: v, seed: 42, vibrato: 0.65 })],
  ['sax', (v: number) => renderWind(60, 'sax', { seconds: 4.2, velocity: v, seed: 42, vibrato: 0.65 })],
  ['clarinet', (v: number) => renderWind(60, 'clarinet', { seconds: 4.2, velocity: v, seed: 42, vibrato: 0.65 })],
  ['brass', (v: number) => renderWind(60, 'brass', { seconds: 4.2, velocity: v, seed: 42, vibrato: 0.65 })],
] as const) {
  const s = timeit(() => fn(0.35), 2), h = timeit(() => fn(0.9), 2);
  const fs = feats(s.out), fh = feats(h.out);
  console.log(`${name.padEnd(14)} ${h.ms.toFixed(1)}ms rms ${fs.rmsDb.toFixed(1)}/${fh.rmsDb.toFixed(1)} cent50 ${Math.round(fs.cent50)}/${Math.round(fh.cent50)} cent400 ${Math.round(fs.cent400)}/${Math.round(fh.cent400)} hf ${fs.hf.toFixed(2)}/${fh.hf.toFixed(2)}`);
}
console.log('\n== TIMBRES wavetable-only? harmonic centroid soft/hard midi60 ==');
for (const t of TIMBRE_NAMES) {
  const c = (vel: number) => { const a = timbreHarmonics(t, 261.6, SR, { velocity: vel }); let n = 0, d = 0; for (let i = 1; i < a.length; i++) { n += a[i] * i * 261.6; d += a[i]; } return Math.round(n / d); };
  console.log(`${t.padEnd(16)} centHarm vel.3=${c(0.3)} vel.9=${c(0.9)} ratio=${(c(0.9) / c(0.3)).toFixed(2)}`);
}
console.log('\n== DRUMS ==');
for (const kind of ['kick','snare','hat','openhat','clap','tom','crash','ride','shaker','conga','djembe','tabla','808'] as const) {
  try {
    const r = timeit(() => renderDrum({ kind, seed: 7 } as never, SR), 3);
    const f = feats(r.out);
    console.log(`${kind.padEnd(10)} ${r.ms.toFixed(2)}ms dur${f.dur.toFixed(2)} rms${f.rmsDb.toFixed(1)} cent50 ${Math.round(f.cent50)}`);
  } catch (e) { console.log(kind, 'ERR', String(e).slice(0, 80)); }
}
