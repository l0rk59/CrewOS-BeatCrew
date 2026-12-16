// Reverb impulse responses, generated (no files to ship).

import type { AudioData } from '../../core/types';
import { Rng } from '../../core/random';

/**
 * seconds: time to fall by 60 dB. tone: 0 dark .. 1 bright.
 */
export function makeImpulse(sampleRate: number, seconds: number, tone: number, seed = 3): AudioData {
  const rng = new Rng(seed);
  const len = Math.max(1, Math.floor(sampleRate * (seconds + 0.05)));
  const pre = Math.floor(sampleRate * 0.012);
  const chans = [new Float32Array(len), new Float32Array(len)];
  const tau = seconds / 6.91;
  const early = Array.from({ length: 9 }, () => [Math.floor(sampleRate * (0.008 + rng.next() * 0.07)), (rng.next() * 2 - 1) * 0.5] as const);
  for (let c = 0; c < 2; c++) {
    const ch = chans[c];
    // the high frequencies die faster than the lows
    let lp = 0;
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / sampleRate;
      const cutoff = 0.15 + 0.8 * tone * Math.exp(-t / (seconds * 0.35));
      lp += cutoff * ((rng.next() * 2 - 1) - lp);
      ch[i] = lp * Math.exp(-t / tau);
    }
    for (const [at, g] of early) {
      const i = pre + at + (c ? 37 : 0);
      if (i < len) ch[i] += g * (c ? -1 : 1);
    }
  }
  let energy = 0;
  for (const ch of chans) for (let i = 0; i < len; i++) energy += ch[i] * ch[i];
  const g = 1 / Math.sqrt(energy / 2 || 1) * 0.6;
  for (const ch of chans) for (let i = 0; i < len; i++) ch[i] *= g;
  return { sampleRate, channels: chans };
}
