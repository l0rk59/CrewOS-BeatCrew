// Banc de mesure vitesse (vague 2, lot A) — génération, garde-fou spectral,
// analyses. Usage : npx jiti scripts/perf/bench.ts [label]
// Profils simulés : lancer sous `taskset -c 0` (1 cœur) pour un PC faible ;
// le facteur Xiaomi est estimé dans le rapport, pas mesuré ici.
import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import { bandShares, spectralBalance, measureLoudness, fft } from '../../src/audio/dsp/analysis';
import type { AudioData } from '../../src/core/types';
import { scoreProject } from '../../src/agents/music/scoring';

const label = process.argv[2] ?? 'bench';
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
async function timeit(name: string, reps: number, fn: () => unknown | Promise<unknown>) {
  const ts: number[] = [];
  for (let i = 0; i < reps; i++) {
    const t0 = performance.now();
    await fn();
    ts.push(performance.now() - t0);
  }
  console.log(`${label} ${name}: min ${Math.min(...ts).toFixed(1)} ms, médiane ${med(ts).toFixed(1)} ms  [${ts.map((t) => t.toFixed(0)).join(', ')}]`);
  return med(ts);
}

// Audio synthétique déterministe : 60 s stéréo 44,1 kHz (morceau complet).
function synth(seconds: number, sr = 44100): AudioData {
  const n = Math.floor(seconds * sr);
  const L = new Float32Array(n); const R = new Float32Array(n);
  let s = 1234567;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x40000000 - 1; };
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const v = 0.5 * Math.sin(2 * Math.PI * 55 * t) + 0.3 * Math.sin(2 * Math.PI * 220 * t)
      + 0.15 * Math.sin(2 * Math.PI * 3300 * t) + 0.08 * rnd();
    L[i] = v; R[i] = v * 0.9 + 0.05 * rnd();
  }
  return { sampleRate: sr, channels: [L, R] } as AudioData;
}
const full = synth(60);
const excerpt = synth(8);

await timeit('bandShares 60s', 7, () => bandShares(full));
await timeit('bandShares 8s', 7, () => bandShares(excerpt));
await timeit('spectralBalance 60s (200 frames)', 7, () => spectralBalance(full));
await timeit('measureLoudness 60s', 7, () => measureLoudness(full));
await timeit('fft 8192 x100', 7, () => {
  const re = new Float64Array(8192); const im = new Float64Array(8192);
  for (let i = 0; i < 100; i++) { re.fill(0.1); im.fill(0); fft(re, im); }
});

for (const genre of ['trap', 'house', 'dnb'] as const) {
  let seed = 7919;
  await timeit(`produceBeat ${genre} (song)`, 5, async () => {
    seed += 104729;
    await produceBeat(
      { genre, mood: '', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed },
      { log: () => {}, samples: new SampleStore() },
    );
  });
}

const ref = await produceBeat(
  { genre: 'trap', mood: '', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 424242 },
  { log: () => {}, samples: new SampleStore() },
);
await timeit('scoreProject trap (tournoi x5)', 15, () => scoreProject(ref));
