// Harnais v14 : verrouille la cause du harnais Node cassé
// (setTargetAtTime extrapolant avant startTime dans
// node-web-audio-api) et le polyfill d'ancrage qui le corrige.
// Voir scripts/eval/node-audio-polyfill.ts pour les preuves minimales.
import { describe, expect, it } from 'vitest';
import {
  installNodeAudioPolyfill, paramValueAt, type ParamEvent,
} from '../scripts/eval/node-audio-polyfill';

const ev = (type: ParamEvent['type'], time: number, value: number, extra: Partial<ParamEvent> = {}): ParamEvent =>
  ({ type, time, value, seq: 0, ...extra });

describe('paramValueAt (timeline spec)', () => {
  it('enveloppe playBuffer : valeur tenue avant le choke', () => {
    const events = [
      { ...ev('setValue', 0.1, 0), seq: 0 },
      { ...ev('linearRamp', 0.13, 0.35), seq: 1 },
      { ...ev('setValue', 1.6, 0.35), seq: 2 },
      { ...ev('linearRamp', 1.84, 0), seq: 3 },
    ];
    expect(paramValueAt(events, 1, 0.05)).toBe(1); // intrinsic avant tout événement
    expect(paramValueAt(events, 1, 0.115)).toBeCloseTo(0.175, 6);
    expect(paramValueAt(events, 1, 0.5)).toBeCloseTo(0.35, 6); // choke ici : ancre 0,35
    expect(paramValueAt(events, 1, 1.72)).toBeCloseTo(0.175, 6);
  });

  it('setTarget : décroissance depuis la valeur à startTime, jamais avant', () => {
    const events = [
      { ...ev('setValue', 0, 1), seq: 0 },
      { ...ev('setTarget', 0.5, 0, { tau: 0.005 }), seq: 1 },
    ];
    expect(paramValueAt(events, 1, 0.49)).toBeCloseTo(1, 6);
    expect(paramValueAt(events, 1, 0.5)).toBeCloseTo(1, 6);
    expect(paramValueAt(events, 1, 0.51)).toBeCloseTo(Math.exp(-2), 6);
  });

  it('duck : deux setTarget enchaînés', () => {
    const events = [
      { ...ev('setTarget', 0.5, 0.2, { tau: 0.0013 }), seq: 0 },
      { ...ev('setTarget', 0.53, 1, { tau: 0.05 }), seq: 1 },
    ];
    expect(paramValueAt(events, 1, 0.4)).toBeCloseTo(1, 6);
    expect(paramValueAt(events, 1, 0.52)).toBeCloseTo(0.2, 3);
    const v53 = paramValueAt(events, 1, 0.53);
    expect(v53).toBeCloseTo(0.2, 3);
    expect(paramValueAt(events, 1, 0.63)).toBeCloseTo(1 + (v53 - 1) * Math.exp(-2), 6);
  });

  it('setValueCurve interpolée puis tenue', () => {
    const events = [
      { ...ev('setValueCurve', 1, 0, { curve: new Float32Array([0, 1, 0]), duration: 2 }), seq: 0 },
    ];
    expect(paramValueAt(events, 0.5, 0.5)).toBe(0.5);
    expect(paramValueAt(events, 0.5, 1.5)).toBeCloseTo(0.5, 6);
    expect(paramValueAt(events, 0.5, 2)).toBeCloseTo(1, 6);
    expect(paramValueAt(events, 0.5, 4)).toBeCloseTo(0, 6);
  });
});

describe('installNodeAudioPolyfill', () => {
  it('ancre chaque setTarget par setValueAtTime(v0, t) avant l\'appel moteur', () => {
    const calls: string[] = [];
    class FakeParam {
      value = 1;
      setValueAtTime(v: number, t: number) { calls.push(`setValue ${v} @${t}`); return this; }
      linearRampToValueAtTime(v: number, t: number) { calls.push(`linear ${v} @${t}`); return this; }
      exponentialRampToValueAtTime(v: number, t: number) { calls.push(`exp ${v} @${t}`); return this; }
      setTargetAtTime(v: number, t: number, tau: number) { calls.push(`target ${v} @${t} tau=${tau}`); return this; }
      setValueCurveAtTime(_c: Float32Array, t: number, d: number) { calls.push(`curve @${t}/${d}`); return this; }
      cancelScheduledValues(t: number) { calls.push(`cancel @${t}`); return this; }
      cancelAndHoldAtTime(t: number) { calls.push(`hold @${t}`); return this; }
    }
    installNodeAudioPolyfill({ AudioParam: FakeParam });
    const p = new FakeParam();
    // enveloppe note puis choke mono (le motif qui explosait)
    p.setValueAtTime(0, 0.1);
    p.linearRampToValueAtTime(0.35, 0.13);
    p.setValueAtTime(0.35, 1.6);
    p.linearRampToValueAtTime(0, 1.84);
    p.cancelAndHoldAtTime(0.5);
    p.setTargetAtTime(0, 0.5, 0.005);
    expect(calls).toEqual([
      'setValue 0 @0.1',
      'linear 0.35 @0.13',
      'setValue 0.35 @1.6',
      'linear 0 @1.84',
      'hold @0.5',
      'setValue 0.35 @0.5', // ancre : valeur tenue au choke
      'target 0 @0.5 tau=0.005',
    ]);
  });

  it('curve=null sauté en silence, vraie courbe transmise', () => {
    const seen: unknown[] = [];
    class FakeShaper {
      private c: Float32Array | null = null;
      get curve() { return this.c; }
      set curve(v: Float32Array | null) { seen.push(v); this.c = v; }
    }
    class FakeParam {
      value = 0;
      setValueAtTime() { return this; }
      linearRampToValueAtTime() { return this; }
      exponentialRampToValueAtTime() { return this; }
      setTargetAtTime() { return this; }
      setValueCurveAtTime() { return this; }
      cancelScheduledValues() { return this; }
    }
    installNodeAudioPolyfill({ AudioParam: FakeParam, WaveShaperNode: FakeShaper });
    const s = new FakeShaper();
    s.curve = null;
    const curve = new Float32Array([-1, 1]);
    s.curve = curve;
    s.curve = null;
    expect(seen).toEqual([curve]);
  });
});
