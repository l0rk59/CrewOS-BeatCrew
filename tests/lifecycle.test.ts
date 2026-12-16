// Playback / generation / autosave lifecycle (audit R2-R5): the pure logic
// behind the generation token, the background resync, the staged sample
// library and the serialized autosave, exercised with fake promises.

import { describe, expect, it } from 'vitest';
import { GenerationGate, resyncStep } from '../src/audio/engine/transport';
import { BufferCache } from '../src/audio/engine/buffers';
import { SampleStore } from '../src/audio/samples';
import { FailureGate, SerialQueue } from '../src/state/autosave';
import type { AudioData } from '../src/core/types';

function deferred(): { promise: Promise<void>; resolve: () => void; reject: (e: Error) => void } {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** lets queued microtasks run */
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe('generation token (R2)', () => {
  it('a newer start invalidates the one still warming up', async () => {
    const gate = new GenerationGate();
    const started: string[] = [];
    const warm = deferred();
    // the shape of engine.play(): token, await, check, start
    const play = async (name: string) => {
      const token = gate.begin();
      await warm.promise;
      if (!gate.isCurrent(token)) return;
      started.push(name);
    };
    const first = play('first');
    const second = play('second');
    warm.resolve();
    await Promise.all([first, second]);
    expect(started).toEqual(['second']);
  });

  it('stop during warm-up prevents the start', async () => {
    const gate = new GenerationGate();
    const warm = deferred();
    let started = false;
    const play = (async () => {
      const token = gate.begin();
      await warm.promise;
      if (gate.isCurrent(token)) started = true;
    })();
    gate.invalidate(); // stop()
    warm.resolve();
    await play;
    expect(started).toBe(false);
  });

  it('a start after a stop is current again', () => {
    const gate = new GenerationGate();
    const stale = gate.begin();
    gate.invalidate();
    const fresh = gate.begin();
    expect(gate.isCurrent(stale)).toBe(false);
    expect(gate.isCurrent(fresh)).toBe(true);
  });
});

describe('background resync (R3)', () => {
  // 120 BPM: a step is 0.125 s; lookahead 0.14 s like the engine
  const base = { anchorTime: 10, anchorStep: 0, stepSec: 0.125, lookahead: 0.14 };

  it('normal ticking (next step inside the lookahead) does not resync', () => {
    // next step scheduled at t=10.125, now is just before it
    expect(resyncStep({ ...base, now: 10.1, nextStep: 1 })).toBeNull();
    // a little jitter: the next step is 0.2 s late, under twice the lookahead
    expect(resyncStep({ ...base, now: 10.325, nextStep: 1 })).toBeNull();
    // exactly twice the lookahead is still caught up normally
    expect(resyncStep({ ...base, now: 10.405, nextStep: 1 })).toBeNull();
  });

  it('a long background stay skips the backlog and keeps the grid phase', () => {
    // timers throttled for a minute: next unscheduled step is at t=10.125
    const resumed = resyncStep({ ...base, now: 70, nextStep: 1 });
    expect(resumed).not.toBeNull();
    // resumes 0.06 s from now, on the original grid: step 480.48
    expect(resumed!).toBeCloseTo((70.06 - 10) / 0.125, 6);
    // and that step's grid time is indeed just ahead of now, not in the past
    expect(10 + resumed! * 0.125).toBeCloseTo(70.06, 6);
  });

  it('respects a non-zero anchor step (count-in, restart mid-song)', () => {
    const resumed = resyncStep({ now: 100, anchorTime: 90, anchorStep: 64, nextStep: 65, stepSec: 0.125, lookahead: 0.14 });
    expect(resumed!).toBeCloseTo(64 + (100.06 - 90) / 0.125, 6);
  });

  it('refuses nonsense inputs instead of jumping somewhere wild', () => {
    expect(resyncStep({ ...base, now: Number.NaN, nextStep: 1 })).toBeNull();
    expect(resyncStep({ ...base, now: 70, nextStep: 1, stepSec: 0 })).toBeNull();
    expect(resyncStep({ ...base, now: 70, nextStep: Number.POSITIVE_INFINITY })).toBeNull();
  });
});

describe('staged sample library (R4)', () => {
  const audio = (v: number): AudioData => ({ sampleRate: 44100, channels: [new Float32Array([v, v, v])] });

  it('a failed generation leaves the live library untouched', () => {
    const live = new SampleStore();
    const kept = live.add(audio(0.5), { name: 'ancien', source: 'import' });
    let swaps = 0;
    live.subscribe(() => swaps++);

    const staged = new SampleStore();
    staged.add(audio(0.9), { name: 'nouveau', source: 'digger' });
    // generation fails here: the staged library is simply dropped
    expect(live.list().map((m) => m.id)).toEqual([kept.id]);
    expect(live.get(kept.id)?.data.channels[0][0]).toBeCloseTo(0.5);
    expect(swaps).toBe(0);
  });

  it('committing swaps the whole library in one change', () => {
    const live = new SampleStore();
    live.add(audio(0.5), { name: 'ancien', source: 'import' });
    const staged = new SampleStore();
    const a = staged.add(audio(0.1), { name: 'a', source: 'digger' });
    const b = staged.add(audio(0.2), { name: 'b', source: 'render' });
    let changes = 0;
    live.subscribe(() => changes++);
    live.replaceAll(staged.entries());
    expect(changes).toBe(1);
    expect(live.list().map((m) => m.id).sort()).toEqual([a.id, b.id].sort());
    expect(live.get(a.id)?.version).toBe(1);
  });

  it('entries() is a snapshot: later edits do not leak into it', () => {
    const live = new SampleStore();
    const meta = live.add(audio(0.5), { name: 'x', source: 'mic' });
    const snapshot = live.entries();
    live.update(meta.id, audio(0.9));
    live.remove(meta.id);
    expect(snapshot).toHaveLength(1);
    expect(snapshot[0].version).toBe(1);
    expect(snapshot[0].data.channels[0][0]).toBeCloseTo(0.5);
    expect(live.list()).toEqual([]);
  });

  it('the render cache reads the staged library, not the live one', () => {
    const live = new SampleStore();
    const staged = new SampleStore();
    const meta = staged.add(audio(0.25), { name: 'pressé', source: 'digger' });
    // a minimal fake context: createBuffer is all sample() needs
    const fakeCtx = {
      sampleRate: 44100,
      createBuffer: (channels: number, length: number, sampleRate: number) => {
        const data = Array.from({ length: channels }, () => new Float32Array(length));
        return { duration: length / sampleRate, getChannelData: (i: number) => data[i] };
      },
    } as unknown as BaseAudioContext;
    expect(new BufferCache(fakeCtx, staged).sample(meta.id)).not.toBeNull();
    expect(new BufferCache(fakeCtx, live).sample(meta.id)).toBeNull();
  });
});

describe('serialized autosave (R5)', () => {
  it('tasks run one at a time, in order, even when the first is slow', async () => {
    const queue = new SerialQueue();
    const order: string[] = [];
    const slow = deferred();
    const first = queue.run(async () => {
      order.push('first:start');
      await slow.promise;
      order.push('first:end');
    });
    const second = queue.run(async () => {
      order.push('second');
    });
    await flush();
    expect(order).toEqual(['first:start']);
    slow.resolve();
    await Promise.all([first, second]);
    expect(order).toEqual(['first:start', 'first:end', 'second']);
  });

  it('a failure is delivered to its caller and does not block the queue', async () => {
    const queue = new SerialQueue();
    const order: string[] = [];
    const failing = queue.run(async () => {
      order.push('failing');
      throw new Error('quota');
    });
    const after = queue.run(async () => {
      order.push('after');
    });
    await expect(failing).rejects.toThrow('quota');
    await after;
    expect(order).toEqual(['failing', 'after']);
  });

  it('coalesced calls share the waiting task; a call during the run queues a fresh one', async () => {
    const queue = new SerialQueue();
    const gate = deferred();
    let runs = 0;
    const blocker = queue.run(() => gate.promise);
    // these two pile up behind the blocker and must share one save
    const a = queue.runCoalesced(async () => {
      runs++;
    });
    const b = queue.runCoalesced(async () => {
      runs += 10;
    });
    expect(b).toBe(a);
    gate.resolve();
    await Promise.all([blocker, a]);
    expect(runs).toBe(1);

    // while a coalesced save is running, a new call queues another one
    const slow = deferred();
    const running = queue.runCoalesced(async () => {
      runs++;
      await slow.promise;
    });
    await flush();
    const queued = queue.runCoalesced(async () => {
      runs++;
    });
    expect(queued).not.toBe(running);
    slow.resolve();
    await Promise.all([running, queued]);
    expect(runs).toBe(3);
  });

  it('the failure gate warns once per streak and again after a success', () => {
    const gate = new FailureGate();
    expect(gate.shouldReport()).toBe(true);
    expect(gate.shouldReport()).toBe(false);
    expect(gate.shouldReport()).toBe(false);
    gate.reset(); // a save succeeded
    expect(gate.shouldReport()).toBe(true);
    expect(gate.shouldReport()).toBe(false);
  });
});
