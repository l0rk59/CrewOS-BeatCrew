import { describe, expect, it } from 'vitest';
import { analyzePocket } from '../src/agents/music/groove';
import type { Note } from '../src/core/types';

const lane = (role: string, offsets: (step: number, i: number) => number, steps: number[]) => ({
  role,
  notes: steps.map((step, i): Note => ({ step: step + offsets(step, i), len: 1, pitch: 60, vel: 0.9 })),
});
const every = (n: number, from = 0) => Array.from({ length: n }, (_, i) => from + i * 4);

describe('pocket systématique borné (vague 3)', () => {
  it('un snare laid-back cohérent bat un jitter aléatoire de même amplitude', () => {
    const systematic = analyzePocket([
      lane('kick', () => 0, every(16, 0)),
      lane('snare', () => 0.09, every(16, 4)),
      lane('hat', (s) => (s % 4 === 2 ? -0.04 : 0.01), Array.from({ length: 64 }, (_, i) => i)),
    ], { expectedPocket: 0.7 });
    // Même % hors grille, offsets pseudo-aléatoires ±0,12 : pas un batteur.
    const jitter = analyzePocket([
      lane('kick', (_s, i) => ((i * 37) % 9 - 4) * 0.03, every(16, 0)),
      lane('snare', (_s, i) => ((i * 53) % 9 - 4) * 0.03, every(16, 4)),
      lane('hat', (_s, i) => ((i * 29) % 9 - 4) * 0.03, Array.from({ length: 64 }, (_, i) => i)),
    ], { expectedPocket: 0.7 });
    expect(systematic.systematic).toBeGreaterThan(0.8);
    expect(systematic.score).toBeGreaterThan(jitter.score + 15);
  });

  it('droit est excellent en style programmé, insuffisant en style joué', () => {
    const straight = [lane('kick', () => 0, every(16)), lane('snare', () => 0, every(16, 4))];
    const programmed = analyzePocket(straight, { expectedPocket: 0.05 });
    const played = analyzePocket(straight, { expectedPocket: 0.9 });
    expect(programmed.score).toBeGreaterThan(80);
    expect(played.score).toBeLessThan(programmed.score - 15);
  });

  it('des offsets énormes sont punis même systématiques', () => {
    const huge = analyzePocket([lane('snare', () => 0.32, every(16, 4))], { expectedPocket: 0.7 });
    const bounded = analyzePocket([lane('snare', () => 0.09, every(16, 4))], { expectedPocket: 0.7 });
    expect(huge.score).toBeLessThan(bounded.score - 10);
    expect(huge.boundedShare).toBe(0);
  });

  it('le swing MPC n’est ni compté comme pocket ni puni', () => {
    const straightNotes = [lane('hat', () => 0, Array.from({ length: 64 }, (_, i) => i))];
    const swung = analyzePocket(straightNotes, { swing: 66, expectedPocket: 0.1 });
    expect(swung.meanAbsOffset).toBeLessThan(0.01);
    expect(swung.swingLagError).toBeLessThan(0.02);
    expect(swung.score).toBeGreaterThan(75);
  });

  it('rolls et triolets exclus de la mesure, pas punis', () => {
    const withRolls = analyzePocket([
      lane('hat', (s) => (s % 16 === 14 ? 0.5 : 0.02), Array.from({ length: 64 }, (_, i) => i)),
    ], { expectedPocket: 0.3 });
    expect(withRolls.hits).toBeLessThan(64);
    expect(withRolls.score).toBeGreaterThan(60);
  });
});
