// How different are the drum sounds? Builds the kits Sona makes for each style
// (several beats per style), renders every drum, describes it with timbre
// descriptors and reports average distances:
//   - between two beats of the same style, per role (does each beat get its own kit?)
//   - between two styles, per role (does a trap kit differ from a house kit?)
// usage: npx jiti scripts/eval/sound-variety.ts [beats per style] [out.json]

import { writeFileSync } from 'node:fs';
import { buildKit } from '../../src/agents/music/sounds';
import { GENRES } from '../../src/agents/genres';
import { renderDrum } from '../../src/audio/dsp/drums';
import { fft } from '../../src/audio/dsp/analysis';
import { Rng } from '../../src/core/random';
import type { DrumSound, TrackRole } from '../../src/core/types';

const SR = 44100;
const BEATS = Number(process.argv[2] ?? 8);
const OUT = process.argv[3];

/** Timbre descriptors of a one-shot: mel-band shape, attack, decay, brightness, noisiness. */
export function describe(x: Float32Array, sr = SR): number[] {
  const size = 4096;
  const frame = new Float64Array(size);
  const im = new Float64Array(size);
  const n = Math.min(size, x.length);
  for (let i = 0; i < n; i++) frame[i] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  fft(frame, im);
  const power = new Float64Array(size / 2);
  for (let k = 1; k < size / 2; k++) power[k] = frame[k] * frame[k] + im[k] * im[k];
  // 24 mel bands, 30 Hz - 16 kHz
  const mel = (f: number) => 2595 * Math.log10(1 + f / 700);
  const inv = (m: number) => 700 * (Math.pow(10, m / 2595) - 1);
  const edges = Array.from({ length: 26 }, (_, i) => inv(mel(30) + ((mel(16000) - mel(30)) * i) / 25));
  const bands: number[] = [];
  for (let b = 0; b < 24; b++) {
    let s = 1e-12;
    for (let k = Math.floor(edges[b] / (sr / size)); k <= Math.ceil(edges[b + 2] / (sr / size)) && k < size / 2; k++) s += power[k];
    bands.push(10 * Math.log10(s));
  }
  const mean = bands.reduce((a, b) => a + b, 0) / bands.length;
  let num = 0;
  let den = 0;
  let geo = 0;
  let cnt = 0;
  for (let k = 1; k < size / 2; k++) {
    num += (k * sr) / size * power[k];
    den += power[k];
    if (power[k] > 0) {
      geo += Math.log(power[k]);
      cnt++;
    }
  }
  const centroid = den > 0 ? num / den : 1000;
  const flatness = cnt ? Math.exp(geo / cnt) / (den / cnt || 1) : 0;
  // envelope: attack to 90 % of the peak, decay to -30 dB after it
  let peak = 0;
  let peakAt = 0;
  const env = new Float32Array(Math.ceil(x.length / 64));
  for (let i = 0; i < x.length; i++) {
    const e = Math.abs(x[i]);
    const j = i >> 6;
    if (e > env[j]) env[j] = e;
  }
  for (let j = 0; j < env.length; j++) if (env[j] > peak) { peak = env[j]; peakAt = j; }
  let att = 0;
  while (att < env.length && env[att] < 0.9 * peak) att++;
  let dec = peakAt;
  while (dec < env.length && env[dec] > peak * 0.0316) dec++;
  const ms = (j: number) => Math.max(0.5, (j * 64 * 1000) / sr);
  return [
    ...bands.map((b) => (b - mean) / 10),
    Math.log2(ms(att)) / 2,
    Math.log2(ms(dec - peakAt)) / 2,
    Math.log2(centroid),
    flatness * 4,
  ];
}

export function distance(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
  return Math.sqrt(s);
}

const meanOf = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

if (process.argv[1]?.includes('sound-variety')) {
  const roles: TrackRole[] = ['kick', 'snare', 'clap', 'hat', 'openhat', 'perc'];
  const byGenre = new Map<string, Map<TrackRole, number[][]>>();
  const recipes = new Set<string>();
  for (const g of GENRES) {
    const per = new Map<TrackRole, number[][]>();
    for (let b = 0; b < BEATS; b++) {
      const kit = buildKit(g, g.moods[b % g.moods.length], new Rng(1000 + b * 7919));
      for (const t of kit) {
        if (!t.drum || !roles.includes(t.role)) continue;
        const s: DrumSound = t.drum;
        recipes.add(`${s.type}|${(s as DrumSound & { model?: string }).model ?? 'classic'}`);
        const list = per.get(t.role) ?? [];
        list.push(describe(renderDrum(s, SR)));
        per.set(t.role, list);
      }
    }
    byGenre.set(g.id, per);
  }
  const report: Record<string, { withinStyle: number; acrossStyles: number }> = {};
  for (const role of roles) {
    const within: number[] = [];
    const across: number[] = [];
    const genres = [...byGenre.keys()];
    for (const g of genres) {
      const xs = byGenre.get(g)!.get(role) ?? [];
      for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) within.push(distance(xs[i], xs[j]));
    }
    for (let a = 0; a < genres.length; a++) {
      for (let b = a + 1; b < genres.length; b++) {
        const xa = byGenre.get(genres[a])!.get(role) ?? [];
        const xb = byGenre.get(genres[b])!.get(role) ?? [];
        for (const u of xa) for (const v of xb) across.push(distance(u, v));
      }
    }
    report[role] = { withinStyle: Math.round(meanOf(within) * 100) / 100, acrossStyles: Math.round(meanOf(across) * 100) / 100 };
  }
  console.log(`drum recipes in use: ${recipes.size}`);
  for (const [role, r] of Object.entries(report)) console.log(`${role.padEnd(8)} between two beats of a style ${r.withinStyle.toFixed(2)} · between styles ${r.acrossStyles.toFixed(2)}`);
  if (OUT) writeFileSync(OUT, JSON.stringify({ recipes: recipes.size, report }, null, 1));
}
