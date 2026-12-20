// Voice cleanup (audit R1): every node a note creates must be disconnected
// once its last source ends, or the live graph grows for the whole session.
// A fake audio context records every created node so each play* chain can be
// checked end to end without a browser.

import { describe, expect, it } from 'vitest';
import {
  disconnectNodes,
  disconnectWhenEnded,
  playBass,
  playBuffer,
  playModel,
  playSynth,
  playZone,
  type EndableSource,
} from '../src/audio/engine/voices';
import { bassPreset, synthPreset } from '../src/core/presets';
import type { SfZone } from '../src/audio/soundfont';

class FakeParam {
  value = 0;
  setValueAtTime(): void {}
  linearRampToValueAtTime(): void {}
  exponentialRampToValueAtTime(): void {}
  setTargetAtTime(): void {}
  cancelScheduledValues(): void {}
}

class FakeNode implements EndableSource {
  onended: ((ev: Event) => void) | null = null;
  disconnects = 0;
  started = false;
  type = '';
  buffer: unknown = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  curve: unknown = null;
  oversample = 'none';
  readonly gain = new FakeParam();
  readonly frequency = new FakeParam();
  readonly detune = new FakeParam();
  readonly pan = new FakeParam();
  readonly Q = new FakeParam();
  readonly playbackRate = new FakeParam();

  constructor(readonly kind: string) {}

  connect<T>(dest: T): T {
    return dest;
  }
  disconnect(): void {
    this.disconnects += 1;
  }
  start(): void {
    this.started = true;
  }
  stop(): void {}
  setPeriodicWave(): void {}
  fireEnded(): void {
    this.onended?.(new Event('ended'));
  }
}

class FakeContext {
  readonly sampleRate = 44100;
  readonly created: FakeNode[] = [];

  private make(kind: string): FakeNode {
    const n = new FakeNode(kind);
    this.created.push(n);
    return n;
  }
  createGain(): FakeNode {
    return this.make('gain');
  }
  createOscillator(): FakeNode {
    return this.make('oscillator');
  }
  createBufferSource(): FakeNode {
    return this.make('buffer');
  }
  createBiquadFilter(): FakeNode {
    return this.make('filter');
  }
  createStereoPanner(): FakeNode {
    return this.make('panner');
  }
  createWaveShaper(): FakeNode {
    return this.make('shaper');
  }
  createPeriodicWave(): object {
    return {};
  }
  /** Sources that were actually started (oscillators and buffer sources). */
  sources(): FakeNode[] {
    return this.created.filter((n) => n.started);
  }
}

const fakeBuffer = { duration: 1, length: 44100, sampleRate: 44100 } as unknown as AudioBuffer;
const note = { when: 0, end: 0.5, pitch: 60, vel: 0.8 };

function asCtx(ctx: FakeContext): BaseAudioContext {
  return ctx as unknown as BaseAudioContext;
}
function asDest(node: FakeNode): AudioNode {
  return node as unknown as AudioNode;
}

/** Ends every started source but one: nothing may disconnect yet. Then ends
 *  the last one: every created node must disconnect exactly once more. */
function expectChainDisconnectedOnLastEnd(ctx: FakeContext): void {
  const sources = ctx.sources();
  expect(sources.length).toBeGreaterThan(0);
  const before = ctx.created.map((n) => n.disconnects);
  for (const s of sources.slice(0, -1)) s.fireEnded();
  expect(ctx.created.map((n) => n.disconnects)).toEqual(before);
  sources[sources.length - 1].fireEnded();
  expect(ctx.created.map((n) => n.disconnects)).toEqual(before.map((c) => c + 1));
}

describe('disconnectWhenEnded', () => {
  it('disconnects the whole chain only after the last source ends', () => {
    const a = new FakeNode('oscillator');
    const b = new FakeNode('oscillator');
    const mid = new FakeNode('gain');
    disconnectWhenEnded([a, b], [a, b, mid]);
    a.fireEnded();
    expect(mid.disconnects).toBe(0);
    b.fireEnded();
    expect([a.disconnects, b.disconnects, mid.disconnects]).toEqual([1, 1, 1]);
  });

  it('ignores a source firing onended twice', () => {
    const a = new FakeNode('oscillator');
    const b = new FakeNode('oscillator');
    disconnectWhenEnded([a, b], [a, b]);
    a.fireEnded();
    a.fireEnded();
    expect(a.disconnects).toBe(0);
    b.fireEnded();
    expect(a.disconnects).toBe(1);
  });

  it('preserves a previously installed onended handler', () => {
    const a = new FakeNode('buffer');
    let calls = 0;
    a.onended = () => {
      calls += 1;
    };
    disconnectWhenEnded([a], [a]);
    a.fireEnded();
    expect(calls).toBe(1);
    expect(a.disconnects).toBe(1);
  });

  it('disconnects immediately when there is no source, and dedupes nodes', () => {
    const mid = new FakeNode('gain');
    disconnectWhenEnded([], [mid, mid]);
    expect(mid.disconnects).toBe(1);
  });

  it('disconnectNodes keeps going when one node throws', () => {
    const bad = new FakeNode('gain');
    bad.disconnect = () => {
      throw new Error('already disconnected');
    };
    const good = new FakeNode('gain');
    disconnectNodes([bad, good]);
    expect(good.disconnects).toBe(1);
  });
});

describe('play* voice cleanup', () => {
  it('playBuffer disconnects source and gain, and reports onEnded', () => {
    const ctx = new FakeContext();
    let ended = 0;
    playBuffer(asCtx(ctx), asDest(new FakeNode('dest')), fakeBuffer, {
      when: 0,
      rate: 1,
      gain: 0.5,
      onEnded: () => {
        ended += 1;
      },
    });
    expect(ctx.created).toHaveLength(2);
    expectChainDisconnectedOnLastEnd(ctx);
    expect(ended).toBe(1);
  });

  it('playZone disconnects filter, panner, envelope and source', () => {
    const ctx = new FakeContext();
    const zone: SfZone = {
      lo: 0, hi: 127, velLo: 0, velHi: 127, sample: 0, root: 60, tune: 0,
      loop: false, start: 0, end: -1, loopStart: 0, loopEnd: 0,
      attack: 0.01, hold: 0.1, decay: 0.2, sustain: 0.5, release: 0.3,
      attenuation: 0, pan: 0.5,
    };
    playZone(asCtx(ctx), asDest(new FakeNode('dest')), synthPreset('piano', { cutoff: 8000 }), note, fakeBuffer, zone);
    expect(ctx.created.map((n) => n.kind)).toEqual(['filter', 'panner', 'buffer', 'gain']);
    expectChainDisconnectedOnLastEnd(ctx);
  });

  it('playModel disconnects its filter and output with the inner buffer voice', () => {
    const ctx = new FakeContext();
    playModel(asCtx(ctx), asDest(new FakeNode('dest')), synthPreset('piano', { cutoff: 8000 }), note, fakeBuffer, 60);
    // inf23 perf : gain out replie dans l'enveloppe, plus de gain intermediaire
    expect(ctx.created.map((n) => n.kind)).toEqual(['filter', 'buffer', 'gain']);
    expectChainDisconnectedOnLastEnd(ctx);
  });

  it('playSynth disconnects unison, FM, sub, noise and vibrato chains', () => {
    const ctx = new FakeContext();
    const patch = synthPreset('piano', {
      unison: 3, spread: 10, fm: 0.5, sub: 0.5, noise: 0.3, vibDepth: 5, vibRate: 5,
    });
    playSynth(asCtx(ctx), asDest(new FakeNode('dest')), patch, note, fakeBuffer);
    // 3 unison oscs + FM osc + sub osc + noise source + vibrato LFO
    expect(ctx.sources()).toHaveLength(7);
    expectChainDisconnectedOnLastEnd(ctx);
  });

  it('playBass disconnects every bass type, drive and slap included', () => {
    for (const type of ['808', 'log', 'sub', 'reese', 'synth', 'finger', 'moog', 'acid', 'upright'] as const) {
      const ctx = new FakeContext();
      const patch = { ...bassPreset('808'), type, drive: 0.5, punch: 0.9 };
      playBass(asCtx(ctx), asDest(new FakeNode('dest')), patch, note, fakeBuffer);
      expectChainDisconnectedOnLastEnd(ctx);
    }
  });

  it('808/808par : aucun shaper série (pas de curve=null pour neutraliser, v14)', () => {
    for (const type of ['808', '808par'] as const) {
      const ctx = new FakeContext();
      const patch = { ...bassPreset('808'), type, drive: 0.5, punch: 0.9 };
      playBass(asCtx(ctx), asDest(new FakeNode('dest')), patch, note, fakeBuffer);
      // seul le shaper du grit parallèle subsiste, jamais en série sur le sub
      expect(ctx.created.filter((n) => n.kind === 'shaper')).toHaveLength(1);
    }
    const ctx = new FakeContext();
    const patch = { ...bassPreset('808'), type: 'reese' as const, drive: 0.5, punch: 0.9 };
    playBass(asCtx(ctx), asDest(new FakeNode('dest')), patch, note, fakeBuffer);
    expect(ctx.created.filter((n) => n.kind === 'shaper').length).toBeGreaterThanOrEqual(1);
  });
});
