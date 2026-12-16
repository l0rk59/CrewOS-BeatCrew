import { describe, expect, it } from 'vitest';
import { aliasingScore, audioSelfTest, dcBlock, ditherQuantize, gainStage, renderOscillator, softClip, truePeakApprox } from './dsp';
describe('Audio Excellence DSP',()=>{
 it('rendu déterministe et headroom',()=>{expect(renderOscillator('saw',110,.1)).toEqual(renderOscillator('saw',110,.1));
  const g=gainStage(new Float32Array([2,-2]));expect(truePeakApprox(g.output)).toBeLessThanOrEqual(.91);});
 it('DC, saturation, dither',()=>{const dc=dcBlock(new Float32Array(1000).fill(.5));expect(Math.abs(dc[999]!)).toBeLessThan(.05);
  expect(Math.max(...softClip(new Float32Array([2]),2,2))).toBeLessThanOrEqual(1);
  expect(ditherQuantize(new Float32Array([0]),16)).toHaveLength(1);});
 it('anti-aliasing mesurable et self-test',()=>{const a=aliasingScore();expect(a.antiAliased).toBeLessThan(a.naive);
  const s=audioSelfTest();expect(s.truePeak).toBeLessThanOrEqual(.91);expect(s.dc).toBeLessThan(.05);});
});
