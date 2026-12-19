// Diagnostic mesuré lot inst9 (inf13 lot E) : ce qui reste clone/faux
// après inst3–inst8. Par famille modélisée : corrélation moyenne/max
// entre 8 prises (variant 0..7, MIDI 60, couche 0,66 ; 4 prises à
// 48/72), dynamique RMS doux→fort (couche 0→1), centroïde d'attaque
// doux/fort, bruit d'attaque HF doux/fort, part d'énergie >6 kHz
// (air) sur 0–300 ms en fort. Plus : soutenus physiques (corrélations
// de graines, centroïde/air doux vs fort), timbres wavetable (part
// d'air harmonique), drums (corrélations de variantes).
// Aucune écriture, rapport console. Usage : npx jiti scripts/eval/inst9-diag.ts
import { MODELS, renderModelNote } from '../../src/audio/dsp/instruments';
import { renderBowedString, renderWind } from '../../src/audio/dsp/realistic';
import { TIMBRE_NAMES, timbreHarmonics } from '../../src/audio/dsp/timbres';
import { drumVariant, renderDrum } from '../../src/audio/dsp/drums';
import { drumSound } from '../../src/core/presets';
import type { DrumType } from '../../src/core/types';

const SR = 44100;
const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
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
/** Spectre de puissance (FFT 8192) sur fenêtre : centroïde + part >6 kHz. */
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
/** Air d'attaque : FFT rectangulaire 0-30 ms (une fenêtre de Hann
 * écrase le transitoire, poids ~0 au début — mesuré lot inst9). */
function attackAir(x: Float32Array): number {
  const N = 4096, re = new Float64Array(N), im = new Float64Array(N);
  const n = Math.min(N, Math.round(0.03 * SR), x.length);
  for (let i = 0; i < n; i++) re[i] = x[i];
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
  let den = 0, air = 0;
  for (let k = 2; k < N / 2; k++) {
    const pw = re[k] * re[k] + im[k] * im[k];
    den += pw; if ((k * SR) / N > 6000) air += pw;
  }
  return air / Math.max(den, 1e-12);
}
function attackHf(x: Float32Array): number {
  const n = Math.round(0.012 * SR); let d = 0, s = 0;
  for (let i = 1; i < n; i++) { d += (x[i] - x[i - 1]) ** 2; s += x[i] ** 2; }
  return Math.sqrt(d / Math.max(s, 1e-12));
}

console.log('== MODELS : corr8 moy/max @60, corr4 @48/@72, dynRMS dB, centAtk doux/fort (ratio), HFatk doux/fort, airAtk% fort ==');
for (const m of MODELS) {
  const takes = [0, 1, 2, 3, 4, 5, 6, 7].map((v) => renderModelNote(m, 60, 0.66, SR, { variant: v }));
  const [cm, cx] = corrStats(takes);
  const c48 = corrStats([0, 1, 2, 3].map((v) => renderModelNote(m, 48, 0.66, SR, { variant: v })))[0];
  const c72 = corrStats([0, 1, 2, 3].map((v) => renderModelNote(m, 72, 0.66, SR, { variant: v })))[0];
  const soft = renderModelNote(m, 60, 0, SR, { seed: 42 });
  const hard = renderModelNote(m, 60, 1, SR, { seed: 42 });
  const dyn = 20 * Math.log10(rms(hard) / rms(soft));
  const cs = spec(soft, 0, 45).cent, ch = spec(hard, 0, 45).cent;
  const air = attackAir(hard) * 100;
  console.log(`${m.padEnd(12)} corr ${cm.toFixed(2)}/${cx.toFixed(2)} 48:${c48.toFixed(2)} 72:${c72.toFixed(2)} dyn ${dyn.toFixed(1)}dB cent ${Math.round(cs)}/${Math.round(ch)} (x${(ch / cs).toFixed(2)}) hf ${attackHf(soft).toFixed(2)}/${attackHf(hard).toFixed(2)} air ${air.toFixed(2)}%`);
}

console.log('\n== SOUTENUS physiques : corr graines, cent/air doux vs fort (fenêtre 400-900ms) ==');
for (const [name, fn] of [
  ['bowed57', (v: number, s: number) => renderBowedString(57, { seconds: 1.6, velocity: v, seed: s, vibrato: 0.75, bowPressure: 0.28 + v * 0.38, body: 0.55 })],
  ['bowed48', (v: number, s: number) => renderBowedString(48, { seconds: 1.6, velocity: v, seed: s, vibrato: 0.75, bowPressure: 0.28 + v * 0.38, body: 0.75 })],
  ['flute72', (v: number, s: number) => renderWind(72, 'flute', { seconds: 1.4, velocity: v, seed: s })],
  ['sax60', (v: number, s: number) => renderWind(60, 'sax', { seconds: 1.4, velocity: v, seed: s })],
  ['clarinet60', (v: number, s: number) => renderWind(60, 'clarinet', { seconds: 1.4, velocity: v, seed: s })],
  ['brass60', (v: number, s: number) => renderWind(60, 'brass', { seconds: 1.4, velocity: v, seed: s })],
] as const) {
  const takes = [1, 2, 3, 4].map((s) => fn(0.7, s));
  const [cm, cx] = corrStats(takes);
  const soft = fn(0.25, 42), hard = fn(0.95, 42);
  const ss = spec(soft, 400, 500), sh = spec(hard, 400, 500);
  console.log(`${name.padEnd(12)} corr ${cm.toFixed(2)}/${cx.toFixed(2)} rms ${rms(soft).toFixed(3)}/${rms(hard).toFixed(3)} cent ${Math.round(ss.cent)}/${Math.round(sh.cent)} air ${(ss.air * 100).toFixed(2)}%/${(sh.air * 100).toFixed(2)}% hfAtk ${attackHf(soft).toFixed(2)}/${attackHf(hard).toFixed(2)}`);
}

console.log('\n== TIMBRES wavetable @523Hz vel .65 : centroïde harmonique, part air >6k ==');
for (const t of TIMBRE_NAMES) {
  const a = timbreHarmonics(t, 523.25, SR, { velocity: 0.65 });
  let num = 0, den = 0, air = 0;
  for (let n = 1; n < a.length; n++) { const p = a[n] ** 2; num += n * 523.25 * p; den += p; if (n * 523.25 > 6000) air += p; }
  console.log(`${t.padEnd(16)} cent ${Math.round(num / den)} air ${(100 * air / den).toFixed(2)}% nharm ${a.length - 1}`);
}

console.log('\n== DRUMS : corr variantes (drumVariant vel .8), cent, air ==');
const kinds: DrumType[] = ['kick', 'kick808', 'snare', 'hat', 'openhat', 'clap', 'tom', 'crash', 'ride', 'shaker', 'conga', 'djembe-tone', 'djembe-slap', 'tabla-dayan', 'tabla-bayan', 'darbuka-tek', 'cajon-slap', 'bongo', 'timbale', 'agogo', 'woodblock', 'triangle', 'rim', 'cowbell', 'clave', 'guiro', 'tambourine'];
for (const kind of kinds) {
  try {
    const base = drumSound(kind);
    const takes = [0, 1, 2, 3].map((v) => renderDrum(drumVariant(base, v, 0.8), SR));
    const [cm, cx] = corrStats(takes);
    const sp = spec(takes[0], 0, 200);
    console.log(`${kind.padEnd(12)} corr ${cm.toFixed(2)}/${cx.toFixed(2)} cent ${Math.round(sp.cent)} air ${(sp.air * 100).toFixed(1)}% dur ${(takes[0].length / SR).toFixed(2)}`);
  } catch (e) { console.log(kind, 'ERR', String(e).slice(0, 90)); }
}
