// Qualité DSP mesurée (vague 2) : chaque affirmation sonore est un
// chiffre. Baselines avant correctif mesurées le 2026-12-16 :
// true-peak cubique -1,07 dB à fs/4, alias saturation -16 dB à 16 kHz,
// mastering glue=0 : -0,85 dB + harmoniques -32 dB, delay résonance
// 2,46 pour 0,5 en entrée, modulation saut 2x l'entrée, NaN à vie.
import { describe, expect, it } from 'vitest';
import { fft, measureLoudness } from './analysis';
import { approximateTruePeakDb, gainStageToCeiling, oversampledSaturation, softClipCeiling } from './excellence';
import { Biquad, OnePole } from './filters';
import { masterOffline, Biquad as RealtimeBiquad } from '../plugins/realtime';
import { processEffect, setPluginParam, instantiatePlugin } from '../plugins/internalSuite';
import { PROCESSOR_SOURCE } from '../plugins/worklet';

const SR = 44100;
const sine = (f: number, amp: number, n: number, phase = 0) =>
  Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / SR + phase));

/** Énergie hors fondamentale / fondamentale, en dB (alias + harmoniques). */
function spuriousDb(sig: Float32Array, fundHz: number): number {
  const N = 8192;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
    re[i] = sig[i + 4096] * w;
  }
  fft(re, im);
  let fund = 0;
  let other = 0;
  for (let k = 1; k < N / 2; k++) {
    const e = re[k] ** 2 + im[k] ** 2;
    const f = (k * SR) / N;
    if (Math.abs(f - fundHz) < 60) fund += e;
    else if (f > 100) other += e;
  }
  return 10 * Math.log10(other / fund);
}

describe('true-peak polyphase FIR 4x', () => {
  it('sinus fs/4 phase 45° : échantillons à -3 dB, true-peak 0 dBTP', () => {
    const sig = sine(SR / 4, 1, 8192, Math.PI / 4);
    expect(approximateTruePeakDb({ sampleRate: SR, channels: [sig] })).toBeCloseTo(0, 1);
  });
  it('sinus 19 kHz amp 0,9 : -0,92 dBTP sans overshoot de bord', () => {
    const sig = sine(19000, 0.9, SR, 0.7);
    expect(approximateTruePeakDb({ sampleRate: SR, channels: [sig] })).toBeCloseTo(-0.915, 1);
  });
  it('silence et NaN : -Infinity / fini, jamais NaN', () => {
    expect(approximateTruePeakDb({ sampleRate: SR, channels: [new Float32Array(100)] })).toBe(-Infinity);
    const sig = sine(1000, 0.5, 4096);
    sig[100] = NaN;
    expect(Number.isFinite(approximateTruePeakDb({ sampleRate: SR, channels: [sig] }))).toBe(true);
  });
  it('gainStageToCeiling tient le plafond inter-échantillons', () => {
    const sig = sine(SR / 4, 1, 8192, Math.PI / 4);
    const out = gainStageToCeiling({ sampleRate: SR, channels: [sig] }, -1);
    expect(approximateTruePeakDb(out)).toBeLessThanOrEqual(-0.99);
  });
});

describe('saturation sur-échantillonnée 4x', () => {
  it('aliasing 16 kHz drive 0,8 sous -28 dB (avant : -16)', () => {
    expect(spuriousDb(oversampledSaturation(sine(16000, 0.9, 32768), 0.8), 16000)).toBeLessThan(-28);
  });
  it('aliasing 12 kHz drive 0,8 sous -33 dB (avant : -17)', () => {
    expect(spuriousDb(oversampledSaturation(sine(12000, 0.9, 32768), 0.8), 12000)).toBeLessThan(-33);
  });
  it('DC : la courbe tanh normalisée est respectée (pas de droop du décimateur)', () => {
    const out = oversampledSaturation(new Float32Array(8192).fill(0.3), 0.35);
    const expected = Math.tanh(0.3 * (1 + 0.35 * 7)) / Math.tanh(1 + 0.35 * 7);
    expect(out[4096]).toBeCloseTo(expected, 3);
  });
});

describe('soft-clip à genou / mastering transparent', () => {
  it('identité exacte sous 70 % du plafond, asymptote au plafond', () => {
    expect(softClipCeiling(0.5, 0.89)).toBe(0.5);
    expect(softClipCeiling(-0.5, 0.89)).toBe(-0.5);
    expect(softClipCeiling(10, 0.89)).toBeLessThanOrEqual(0.89);
    expect(softClipCeiling(NaN, 0.89)).toBe(0);
  });
  it('masterOffline glue=0, sinus -6 dB : gain inchangé, harmoniques < -60 dB', () => {
    const input = sine(1000, 0.5, 32768);
    const out = masterOffline([input, input], SR, { glue: 0, ceiling: -1, width: 1 });
    let peak = 0;
    for (let i = 4096; i < 8192; i++) peak = Math.max(peak, Math.abs(out.channels[0][i]));
    expect(peak).toBeCloseTo(0.5, 3);
    expect(spuriousDb(out.channels[0], 1000)).toBeLessThan(-60);
  });
  it('masterOffline ne laisse passer aucun NaN', () => {
    const input = sine(440, 0.5, 4096);
    input[10] = NaN;
    input[20] = Infinity;
    const out = masterOffline([input, input], SR, {});
    expect(out.channels[0].every(Number.isFinite)).toBe(true);
  });
});

describe('stabilité numérique', () => {
  it('biquad : un NaN ne le tue pas, la réponse repart propre', () => {
    const bq = new Biquad('lowpass', 1000, 0.707, SR);
    bq.process(1);
    bq.process(NaN);
    const y = [bq.process(0), bq.process(0), bq.process(0.5)];
    expect(y.every(Number.isFinite)).toBe(true);
    const bq2 = new Biquad('peaking', NaN, NaN, NaN, NaN);
    expect(Number.isFinite(bq2.process(0.5))).toBe(true);
  });
  it('biquad temps réel : même garde', () => {
    const bq = new RealtimeBiquad(SR).set('lowpass', NaN, NaN, NaN);
    bq.process(NaN);
    expect(Number.isFinite(bq.process(0.5))).toBe(true);
  });
  it('one-pole : fréquence négative/NaN bornée, jamais instable', () => {
    const op = new OnePole(-500, SR);
    let y = 0;
    for (let i = 0; i < 1000; i++) y = op.process(1);
    expect(y).toBeLessThanOrEqual(1.0001);
    op.setFreq(NaN, SR);
    expect(Number.isFinite(op.process(0.5))).toBe(true);
  });
  it('processEffect : entrée/params NaN assainis sur toutes les familles', () => {
    const input = sine(440, 0.5, 4096);
    input[5] = NaN;
    for (const id of ['saturation', 'delay', 'modulation', 'compressor', 'dynamic-eq', 'transient', 'mastering', 'exciter']) {
      const out = processEffect(id, input, { mix: NaN, drive: NaN, feedback: NaN, threshold: NaN, ratio: NaN });
      expect(out.every(Number.isFinite), id).toBe(true);
    }
  });
  it('setPluginParam refuse NaN (agent et manuel)', () => {
    const inst = instantiatePlugin('reverb');
    expect(setPluginParam(inst, 'mix', NaN, 'agent')).toBe(inst);
    expect(setPluginParam(inst, 'mix', NaN, 'manuel')).toBe(inst);
  });
});

describe('delay / modulation offline', () => {
  it('delay feedback max : plus d’accumulation grave (avant pic 2,46)', () => {
    const delaySamples = Math.round(0.75 * SR * 0.5);
    const input = sine(SR / delaySamples, 0.5, SR * 2);
    const out = processEffect('delay', input, { mix: 1, feedback: 0.92, division: 0.75 });
    let peak = 0;
    for (let i = SR; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
    expect(peak).toBeLessThan(0.75);
  });
  it('modulation interpolée : saut max ≈ celui de l’entrée (avant 2x)', () => {
    const input = sine(1000, 0.8, SR);
    const out = processEffect('modulation', input, { mix: 1, rate: 0.3, depth: 0.4 });
    let jump = 0;
    let jumpIn = 0;
    for (let i = 1; i < out.length; i++) {
      jump = Math.max(jump, Math.abs(out[i] - out[i - 1]));
      jumpIn = Math.max(jumpIn, Math.abs(input[i] - input[i - 1]));
    }
    expect(jump).toBeLessThan(jumpIn * 1.3);
  });
});

describe('LUFS calibré BS.1770', () => {
  it('stéréo 1 kHz -18 dBFS = -18 LUFS ; mono = -21 LUFS', () => {
    const cal = sine(1000, Math.pow(10, -18 / 20), SR * 3);
    expect(measureLoudness({ sampleRate: SR, channels: [cal, cal] }).lufs).toBeCloseTo(-18, 0);
    expect(measureLoudness({ sampleRate: SR, channels: [cal] }).lufs).toBeCloseTo(-21, 0);
  });
  it('un NaN ne fait pas s’effondrer la mesure', () => {
    const cal = sine(1000, Math.pow(10, -18 / 20), SR * 3);
    cal[1000] = NaN;
    const loud = measureLoudness({ sampleRate: SR, channels: [cal, cal] });
    expect(loud.lufs).toBeCloseTo(-18, 0);
    expect(Number.isFinite(loud.truePeakDb)).toBe(true);
  });
});

describe('worklet inserts (source évaluée)', () => {
  it('process fini, NaN assaini, gate laisse passer le signal fort', () => {
    let Processor: (new (opts: unknown) => {
      process: (i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>) => boolean;
    }) | null = null;
    const g = globalThis as Record<string, unknown>;
    const prevSr = g.sampleRate;
    const prevBase = g.AudioWorkletProcessor;
    const prevReg = g.registerProcessor;
    g.sampleRate = SR;
    g.AudioWorkletProcessor = class {};
    g.registerProcessor = (_name: string, ctor: never) => { Processor = ctor; };
    eval(PROCESSOR_SOURCE);
    expect(Processor).not.toBeNull();
    const proc = new Processor!({ processorOptions: { pluginId: 'gate' } });
    const input = sine(440, 0.8, 128 * 40);
    input[10] = NaN;
    const params: Record<string, Float32Array> = {};
    for (const name of ['threshold', 'range', 'hold', 'attack', 'release', 'freq', 'declick', 'denoise', 'dehum', 'humFreq', 'semitones', 'cents', 'formant', 'mix', 'output']) {
      params[name] = new Float32Array([name === 'threshold' ? -42 : name === 'range' ? 24 : name === 'hold' ? 40 : name === 'attack' ? 1 : name === 'release' ? 120 : 0]);
    }
    let peak = 0;
    for (let b = 0; b < 40; b++) {
      const block = input.subarray(b * 128, (b + 1) * 128);
      const out = [new Float32Array(128), new Float32Array(128)];
      expect(proc.process([[block, block]], [out], params)).toBe(true);
      for (const v of out[0]) {
        expect(Number.isFinite(v)).toBe(true);
        peak = Math.max(peak, Math.abs(v));
      }
    }
    expect(peak).toBeGreaterThan(0.5); // gate ouvert sur signal fort
    g.sampleRate = prevSr;
    g.AudioWorkletProcessor = prevBase;
    g.registerProcessor = prevReg;
  });
});
