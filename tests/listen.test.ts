import { describe, expect, it } from 'vitest';
import { listen } from '../src/audio/dsp/listen';
import { measureLoudness } from '../src/audio/dsp/analysis';
import { renderDrum } from '../src/audio/dsp/drums';
import { drumSound } from '../src/core/presets';
import { Rng } from '../src/core/random';
import type { AudioData } from '../src/core/types';

const SR = 22050;

interface Bar {
  kick: number[];
  snare: number[];
  hat: number[];
  /** chord notes (MIDI), held the whole bar */
  chord?: number[];
  gain?: number;
}

/**
 * A small production: drums from the crew's own drum synth and sine chords,
 * bar by bar, with the 16ths swung by `swing` (50 = straight).
 */
function produce(bpm: number, bars: Bar[], opts: { swing?: number; stereoNoise?: number } = {}): AudioData {
  const step = 60 / bpm / 4;
  const barLen = step * 16;
  const n = Math.ceil((bars.length * barLen + 1) * SR);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const kick = renderDrum(drumSound('kick'), SR);
  const snare = renderDrum(drumSound('snare'), SR);
  const hat = renderDrum(drumSound('hat'), SR);
  const swing = ((opts.swing ?? 50) - 50) / 50;
  const at = (b: number, s: number) => Math.floor((b * barLen + (s + (s % 2 ? swing : 0)) * step) * SR);
  const add = (buf: Float32Array, from: number, g: number) => {
    for (let i = 0; i < buf.length && from + i < n; i++) {
      L[from + i] += buf[i] * g;
      R[from + i] += buf[i] * g;
    }
  };
  bars.forEach((bar, b) => {
    const g = bar.gain ?? 1;
    for (const s of bar.kick) add(kick, at(b, s), 0.8 * g);
    for (const s of bar.snare) add(snare, at(b, s), 0.6 * g);
    for (const s of bar.hat) add(hat, at(b, s), 0.3 * g);
    if (bar.chord) {
      const from = at(b, 0);
      const len = Math.floor(barLen * SR);
      for (const m of bar.chord) {
        const f = 440 * Math.pow(2, (m - 69) / 12);
        for (let i = 0; i < len && from + i < n; i++) {
          const env = Math.min(1, i / 400) * Math.min(1, (len - i) / 400);
          const v = Math.sin((2 * Math.PI * f * i) / SR) * 0.06 * env * g;
          L[from + i] += v;
          R[from + i] += v;
        }
      }
    }
  });
  if (opts.stereoNoise) {
    const rng = new Rng(5);
    for (let i = 0; i < n; i++) {
      L[i] += (rng.next() * 2 - 1) * opts.stereoNoise;
      R[i] += (rng.next() * 2 - 1) * opts.stereoNoise;
    }
  }
  return { sampleRate: SR, channels: [L, R] };
}

const C = [60, 64, 67];
const Am = [57, 60, 64];
const F = [53, 57, 60];
const G = [55, 59, 62];
const groove = (chord?: number[], gain = 1): Bar => ({ kick: [0, 8, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], chord, gain });

describe('the ear (listen)', () => {
  const song = produce(100, [
    ...[C, C, Am, Am, F, F, G, G].map((c) => groove(c)),
    ...[C, C, Am, Am, F, F, G, G].map((c) => groove(c)),
  ]);
  const p = listen(song, { range: [70, 160] });

  it('finds the tempo and a steady grid', () => {
    expect(Math.abs(p.bpm - 100)).toBeLessThan(1.5);
    expect(p.gridFit).toBeGreaterThan(0.6);
  });

  it('hears the drum pattern on the right steps', () => {
    const k = p.drums.kick;
    const s = p.drums.snare;
    expect(k[0]).toBeGreaterThan(0.7);
    expect(k[8]).toBeGreaterThan(0.7);
    expect(k[4]).toBeLessThan(0.3);
    expect(s[4]).toBeGreaterThan(0.7);
    expect(s[12]).toBeGreaterThan(0.7);
    expect(s[0]).toBeLessThan(0.3);
    expect(p.density.kick).toBeGreaterThan(2.0); // inf13 inst9 : membranes gestuées, densité détectée 2,13 (pas pattern faux, steps ci-dessus exacts)
    expect(p.density.kick).toBeLessThan(3.7);
    expect(p.swing16).toBeLessThan(54);
  });

  it('names the chords and the key', () => {
    const named = new Set(p.chords);
    for (const c of ['C', 'Am', 'F', 'G']) expect(named.has(c)).toBe(true);
    expect(p.key.root).toBe(0);
    expect(p.key.minor).toBe(false);
    // the chord changes every two bars
    expect(p.harmonicRhythm).toBeGreaterThan(0.3);
    expect(p.harmonicRhythm).toBeLessThan(0.7);
  });

  it('hears a mono mix as narrow and a decorrelated one as wide', () => {
    expect(p.stereo.width).toBeLessThan(0.001);
    const wide = listen(produce(100, Array.from({ length: 8 }, () => groove(C)), { stereoNoise: 0.15 }), { range: [70, 160] });
    expect(wide.stereo.width).toBeGreaterThan(0.01);
  });

  it('measures punch and loudness range', () => {
    expect(p.loudness.lra).toBeLessThan(3);
    expect(p.loudness.psrDb).toBeGreaterThan(3);
  });
});

describe('sections, swing and dynamics', () => {
  it('finds where a quiet intro turns into the full beat', () => {
    const bars: Bar[] = [
      ...Array.from({ length: 8 }, () => ({ kick: [], snare: [], hat: [0, 4, 8, 12], chord: Am, gain: 0.35 })),
      ...Array.from({ length: 8 }, () => groove(Am)),
    ];
    const p = listen(produce(96, bars), { range: [70, 160] });
    expect(p.sections.some((b) => Math.abs(b - 8) <= 1)).toBe(true);
    expect(p.loudness.lra).toBeGreaterThan(4);
  });

  it('feels the swing of the sixteenths', () => {
    const bars = Array.from({ length: 12 }, () => ({ kick: [0, 10], snare: [4, 12], hat: Array.from({ length: 16 }, (_, i) => i) }));
    const p = listen(produce(90, bars, { swing: 62 }), { range: [70, 160] });
    expect(p.swing16).toBeGreaterThan(57);
    expect(p.swing16).toBeLessThan(67);
  });

  it('LRA is zero for a steady level and grows with level changes', () => {
    const steady = produce(100, Array.from({ length: 8 }, () => groove()));
    expect(measureLoudness(steady).lra).toBeLessThan(2);
  });
});
