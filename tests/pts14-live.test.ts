import { describe, expect, it } from 'vitest';
import {
  LIVE_TRANSITIONS, loopRangeForSection, nextBarStep, switchDue, transitionPlan,
} from '../src/integration/live';

describe('point 4 : live/performance (logique de quantification)', () => {
  it('prochaine mesure strictement après la position', () => {
    expect(nextBarStep(0)).toBe(16);
    expect(nextBarStep(15.9)).toBe(16);
    expect(nextBarStep(16)).toBe(32);
    expect(nextBarStep(47)).toBe(48);
    expect(nextBarStep(-3)).toBe(0);
    expect(nextBarStep(Number.NaN)).toBe(0);
  });

  it('bascule due seulement quand la fenêtre atteint la frontière', () => {
    expect(switchDue(30, 31.5, 32)).toBe(false);
    expect(switchDue(30, 32, 32)).toBe(true);
    expect(switchDue(33, 40, 32)).toBe(false);
  });

  it('plans de transition DJ réels et bornés', () => {
    expect(LIVE_TRANSITIONS.map((t) => t.kind)).toEqual(['filtre', 'montee', 'drop']);
    expect(transitionPlan('filtre').sweep).toEqual([16000, 320]);
    expect(transitionPlan('montee').riser).toBe(true);
    expect(transitionPlan('montee').impact).toBe(true);
    expect(transitionPlan('drop').dropLastBeat).toBe(true);
    for (const t of LIVE_TRANSITIONS) {
      expect(t.bars).toBeGreaterThanOrEqual(1);
      expect(t.bars).toBeLessThanOrEqual(2);
    }
  });

  it('plage de boucle de section en pas absolus', () => {
    const sections = [
      { id: 'a', bars: 4 }, { id: 'b', bars: 8 }, { id: 'c', bars: 4 },
    ];
    const stepsOf = (s: { bars: number }) => s.bars * 16;
    expect(loopRangeForSection(sections, 'a', stepsOf)).toEqual({ from: 0, to: 64 });
    expect(loopRangeForSection(sections, 'b', stepsOf)).toEqual({ from: 64, to: 192 });
    expect(loopRangeForSection(sections, 'c', stepsOf)).toEqual({ from: 192, to: 256 });
    expect(loopRangeForSection(sections, 'zzz', stepsOf)).toBeNull();
  });
});
