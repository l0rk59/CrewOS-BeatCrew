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
  for (let c = 0; c < 2; c++) {
    const ch = chans[c];
    // réflexions précoces propres à chaque canal (v6) : des temps et
    // gains différents à gauche et à droite, comme une vraie pièce —
    // avant, mêmes temps au signe près, image étroite et phaseuse.
    const early = Array.from({ length: 11 }, () => [Math.floor(sampleRate * (0.006 + rng.next() * 0.085)), (rng.next() * 2 - 1) * 0.42] as const);
    // the high frequencies die faster than the lows, but the tail
    // keeps some air (v6 : plancher relevé, la queue sourde
    // contribuait au centroïde 280-360 Hz des univers monde)
    let lp = 0;
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / sampleRate;
      const cutoff = 0.24 + 0.85 * tone * Math.exp(-t / (seconds * 0.4));
      lp += cutoff * ((rng.next() * 2 - 1) - lp);
      // montée de densité ~25 ms : la pièce se remplit, elle ne
      // détonne pas comme un burst de bruit
      const build = Math.min(1, t / 0.025);
      ch[i] = lp * Math.exp(-t / tau) * (0.35 + 0.65 * build);
    }
    for (const [at, g] of early) {
      const i = pre + at;
      if (i < len) ch[i] += g;
    }
  }
  let energy = 0;
  for (const ch of chans) for (let i = 0; i < len; i++) energy += ch[i] * ch[i];
  const g = 1 / Math.sqrt(energy / 2 || 1) * 0.6;
  for (const ch of chans) for (let i = 0; i < len; i++) ch[i] *= g;
  return { sampleRate, channels: chans };
}
