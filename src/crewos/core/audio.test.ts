import { describe, expect, it } from 'vitest';
import { analyzeAudioFile, computePeaks, estimateBpm, MAX_ANALYZE_AUDIO_BYTES, rmsDb, tapTempoBpm } from './audio';

describe('analyse audio pure', () => {
  it('computePeaks normalise entre 0 et 1', () => {
    const channel = new Float32Array(4800);
    for (let i = 0; i < channel.length; i++) channel[i] = Math.sin(i / 10) * 0.5;
    const peaks = computePeaks(channel, 48);
    expect(peaks).toHaveLength(48);
    expect(Math.max(...peaks)).toBeCloseTo(1, 5);
    expect(Math.min(...peaks)).toBeGreaterThanOrEqual(0);
  });

  it('rmsDb : silence à -60, signal fort proche de 0', () => {
    expect(rmsDb(new Float32Array(1000))).toBe(-60);
    const loud = new Float32Array(1000).fill(0.9);
    expect(rmsDb(loud)).toBeGreaterThan(-2);
  });

  it('estimateBpm retrouve un train d’impulsions à 120 BPM', () => {
    const sampleRate = 44100;
    const seconds = 8;
    const channel = new Float32Array(sampleRate * seconds);
    const period = Math.floor(sampleRate * 0.5); // 120 BPM
    for (let start = 0; start < channel.length; start += period) {
      for (let i = 0; i < 2000 && start + i < channel.length; i++) {
        channel[start + i] = Math.exp(-i / 400) * (i % 2 === 0 ? 1 : -1);
      }
    }
    const bpm = estimateBpm(channel, sampleRate);
    expect(bpm).toBeDefined();
    expect(Math.abs(bpm! - 120)).toBeLessThanOrEqual(3);
  });

  it('estimateBpm ne prétend rien sur du silence ou trop court', () => {
    expect(estimateBpm(new Float32Array(44100 * 8), 44100)).toBeUndefined();
    expect(estimateBpm(new Float32Array(44100), 44100)).toBeUndefined();
  });

  it('tapTempoBpm calcule depuis les taps récents', () => {
    expect(tapTempoBpm([0])).toBeUndefined();
    expect(tapTempoBpm([0, 500, 1000, 1500])).toBe(120);
    expect(tapTempoBpm([0, 600, 1200])).toBe(100);
  });

  it('analyzeAudioFile refuse > 100 Mo avant tout décodage', async () => {
    const huge = { name: 'énorme.wav', size: MAX_ANALYZE_AUDIO_BYTES + 1 } as File;
    await expect(analyzeAudioFile(huge)).rejects.toThrow(/trop lourd/);
  });
});
