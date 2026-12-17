// "Pressing" audio to vinyl: crackle, hiss, wow and flutter, worn highs,
// warm saturation. The digger agent uses it to age the records it samples.

import type { AudioData } from '../../core/types';
import { Rng } from '../../core/random';
import { Biquad, OnePole, saturate } from './filters';

export interface VinylOptions {
  /** 0..1 overall age */
  amount: number;
  seed?: number;
  /** keep stereo width (0 = mono like an old record) */
  width?: number;
}

export function vinylize(a: AudioData, opts: VinylOptions): AudioData {
  const amount = Math.max(0, Math.min(1, opts.amount));
  const rng = new Rng(opts.seed ?? 1);
  const sr = a.sampleRate;
  const n = a.channels[0].length;
  const width = opts.width ?? 1 - amount * 0.5;
  const L = a.channels[0];
  const R = a.channels[1] ?? a.channels[0];
  const outL = new Float32Array(n);
  const outR = new Float32Array(n);

  // wow (slow) and flutter (fast) as a modulated delay
  const wowDepth = 0.0018 * amount * sr;
  const flutterDepth = 0.00018 * amount * sr;
  const wowRate = 0.45 + rng.next() * 0.3;
  const flutterRate = 5.5 + rng.next() * 2;
  const base = wowDepth + flutterDepth + 2;

  const lpL = new Biquad('lowpass', 13500 - amount * 8000, 0.6, sr);
  const lpR = new Biquad('lowpass', 13500 - amount * 8000, 0.6, sr);
  const hpL = new Biquad('highpass', 35 + amount * 70, 0.7, sr);
  const hpR = new Biquad('highpass', 35 + amount * 70, 0.7, sr);
  const mid = new Biquad('peaking', 1200, 0.8, sr, amount * 2.5);
  const midR = new Biquad('peaking', 1200, 0.8, sr, amount * 2.5);
  // Souffle d'air stéréo décorrélé (v4) : avant, le même hiss mono sur
  // les deux canaux (corrélation L/R mesurée 1,000) collait le bruit
  // au centre comme un défaut, pas comme une pièce. Niveaux inchangés
  // (RMS mesuré -47 dB à amount 1, crête < 0,05 : bruit borné).
  const hissL = new OnePole(6000, sr);
  const hissR = new OnePole(6000, sr);
  const crackleTone = new Biquad('bandpass', 3000, 0.9, sr);

  const crackleRate = 2 + amount * 22; // per second
  let crackleEnv = 0;
  let crackleAmp = 0;

  const read = (c: Float32Array, pos: number) => {
    const i = Math.floor(pos);
    const f = pos - i;
    return (c[i] ?? 0) * (1 - f) + (c[i + 1] ?? 0) * f;
  };

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const d = base + wowDepth * Math.sin(2 * Math.PI * wowRate * t) + flutterDepth * Math.sin(2 * Math.PI * flutterRate * t);
    const pos = i - d;
    let l = read(L, pos);
    let r = read(R, pos);
    const m = (l + r) * 0.5;
    const s = (l - r) * 0.5 * width;
    l = m + s;
    r = m - s;
    l = saturate(mid.process(hpL.process(lpL.process(l))), 0.15 + amount * 0.35);
    r = saturate(midR.process(hpR.process(lpR.process(r))), 0.15 + amount * 0.35);

    if (rng.next() < crackleRate / sr) {
      crackleEnv = 1;
      crackleAmp = (0.02 + rng.next() * 0.12) * amount * (rng.next() < 0.1 ? 3 : 1);
    }
    crackleEnv *= 0.82;
    const crackle = crackleTone.process((rng.next() * 2 - 1) * crackleEnv) * crackleAmp;
    const hL = hissL.process(rng.next() * 2 - 1) * 0.012 * amount;
    const hR = hissR.process(rng.next() * 2 - 1) * 0.012 * amount;
    outL[i] = l + crackle + hL;
    outR[i] = r + crackle * 0.82 + hR;
  }
  return { sampleRate: sr, channels: [outL, outR] };
}
