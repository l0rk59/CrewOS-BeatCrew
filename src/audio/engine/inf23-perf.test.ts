// inf23 durée création/mastering : AudioBuffers partagés entre
// rendus (plus de recopie par fenêtre), LP 20 kHz neutres et
// queues auto débranchées hors ligne, gains « out » des voix
// repliés. (Rejetés au bench, décisions sonores pas des neutres :
// pré-clip identité, son clamp ±2 pré-limiteur est actif à drive
// fort, -1,5 LUFS mesuré ; pan strip au centre, conversion
// mono→stéréo 0,707/canal, +0,41 LUFS mesuré sans lui.) Équivalence mesurée
// au bench scripts/eval/inf23-render-bench.ts (LUFS/TP/boue/hash
// avant-après, compteurs nœuds/buffers/octets).
import { beforeAll, describe, expect, it } from 'vitest';
import { newProject } from '../../core/project';
import { BufferCache, sharedAudioBuffer } from './buffers';
import { ChannelStrip, MasterBus, MixGraph } from './graph';
import { playSynth } from './voices';
import { instantiatePlugin } from '../plugins/internalSuite';
import type { DrumSound } from '../../core/types';

class FakeParam {
  value = 0;
  setValueAtTime(v: number) { this.value = v; return this; }
  linearRampToValueAtTime() { return this; }
  exponentialRampToValueAtTime() { return this; }
  setTargetAtTime(v: number) { this.value = v; return this; }
  cancelScheduledValues() { return this; }
  cancelAndHoldAtTime() { return this; }
}
class FakeNode {
  connections: unknown[] = [];
  connect(dest: unknown) {
    if (!this.connections.includes(dest)) this.connections.push(dest);
    return dest as FakeNode;
  }
  disconnect(dest?: unknown) {
    this.connections = dest === undefined
      ? [] : this.connections.filter((c) => c !== dest);
  }
}
class FakeFilter extends FakeNode {
  type = 'lowpass'; frequency = new FakeParam(); Q = new FakeParam(); gain = new FakeParam();
}
class FakeGain extends FakeNode { gain = new FakeParam(); }
class FakeCompressor extends FakeNode {
  threshold = new FakeParam(); ratio = new FakeParam(); attack = new FakeParam();
  release = new FakeParam(); knee = new FakeParam();
}
class FakeShaper extends FakeNode { curve: unknown = null; oversample = 'none'; }
class FakePanner extends FakeNode { pan = new FakeParam(); }
class FakeAnalyser extends FakeNode {
  fftSize = 512;
  getFloatTimeDomainData(buf: Float32Array) { buf.fill(0); }
}
class FakeDelay extends FakeNode { delayTime = new FakeParam(); }
class FakeOscillator extends FakeNode {
  type = 'sine'; frequency = new FakeParam(); detune = new FakeParam();
  setPeriodicWave() { /* noop */ }
  start() { /* noop */ } stop() { /* noop */ }
}
class FakeBufferSource extends FakeNode {
  buffer: unknown = null; playbackRate = new FakeParam(); loop = false;
  loopStart = 0; loopEnd = 0;
  start() { /* noop */ } stop() { /* noop */ }
  addEventListener() { /* noop */ }
}
class FakeCtx {
  sampleRate = 44100;
  currentTime = 0;
  destination = new FakeNode();
  gains: FakeGain[] = [];
  filters: FakeFilter[] = [];
  compressors: FakeCompressor[] = [];
  buffersCreated = 0;
  createGain() { const g = new FakeGain(); this.gains.push(g); return g; }
  createBiquadFilter() { const f = new FakeFilter(); this.filters.push(f); return f; }
  createWaveShaper() { return new FakeShaper(); }
  createDynamicsCompressor() { const c = new FakeCompressor(); this.compressors.push(c); return c; }
  createStereoPanner() { return new FakePanner(); }
  createAnalyser() { return new FakeAnalyser(); }
  createOscillator() { return new FakeOscillator(); }
  createBufferSource() { return new FakeBufferSource(); }
  createDelay() { return new FakeDelay(); }
  createChannelSplitter() { return new FakeNode(); }
  createChannelMerger() { return new FakeNode(); }
  createConvolver() { return Object.assign(new FakeNode(), { buffer: null }); }
  createBuffer(channels: number, length: number, sampleRate: number) {
    this.buffersCreated++;
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      numberOfChannels: channels, length, sampleRate,
      duration: length / sampleRate,
      getChannelData: (i: number) => data[i]!,
    };
  }
}
class FakeOfflineCtx extends FakeCtx {}

beforeAll(() => {
  (globalThis as Record<string, unknown>).OfflineAudioContext = FakeOfflineCtx;
});
const asCtx = (ctx: FakeCtx) => ctx as unknown as BaseAudioContext;
const asNode = (node: FakeNode) => node as unknown as AudioNode;

describe('inf23 buffers partagés entre rendus', () => {
  it('drum/modèle/bruit : même AudioBuffer d’un contexte à l’autre, taux distingués', () => {
    const sound = { type: 'kick', seed: 5 } as unknown as DrumSound;
    const ctxA = new FakeOfflineCtx();
    const ctxB = new FakeOfflineCtx();
    const a = new BufferCache(asCtx(ctxA));
    const b = new BufferCache(asCtx(ctxB));
    const drumA = a.drum(sound);
    const revA = a.reversedDrum(sound);
    const noiseA = a.noise();
    const modelA = a.model('piano', 60, 0.65, 123, 0);
    expect(b.drum(sound)).toBe(drumA);
    expect(b.reversedDrum(sound)).toBe(revA);
    expect(b.noise()).toBe(noiseA);
    expect(b.model('piano', 60, 0.65, 123, 0)).toBe(modelA);
    // second contexte : aucun createBuffer pour les buffers déjà chauds
    expect(ctxB.buffersCreated).toBe(0);
    // taux différent : drum rendu au taux du contexte, buffer distinct
    const ctx22 = new FakeOfflineCtx();
    ctx22.sampleRate = 22050;
    const c = new BufferCache(asCtx(ctx22));
    expect(c.drum(sound)).not.toBe(drumA);
    expect(c.drum(sound).sampleRate).toBe(22050);
    expect(c.noise()).not.toBe(noiseA);
  });

  it('sharedAudioBuffer : identité des données, inverse distinct, nouvel objet = nouveau buffer', () => {
    const ctx = new FakeOfflineCtx();
    const data = { sampleRate: 44100, channels: [new Float32Array([0.1, -0.2, 0.3])] };
    const fwd = sharedAudioBuffer(asCtx(ctx), data);
    expect(sharedAudioBuffer(asCtx(new FakeOfflineCtx()), data)).toBe(fwd);
    const rev = sharedAudioBuffer(asCtx(ctx), data, true);
    expect(rev).not.toBe(fwd);
    expect(sharedAudioBuffer(asCtx(ctx), data, true)).toBe(rev);
    const edited = { sampleRate: 44100, channels: [new Float32Array([0.1, -0.2, 0.3])] };
    expect(sharedAudioBuffer(asCtx(ctx), edited)).not.toBe(fwd);
  });
});

describe('inf23 strip : makeup/auto neutres débranchés hors ligne', () => {
  const stripOf = (ctx: FakeCtx) => new ChannelStrip(
    asCtx(ctx), asNode(new FakeNode()), asNode(new FakeNode()), asNode(new FakeNode()),
  );
  const priv = (o: unknown, k: string) => (o as Record<string, FakeNode>)[k]!;
  it('makeup 1 + sans lane : autoPan/autoGain hors chaîne, LP gardés, lane recâble', () => {
    const project = newProject('inf23');
    const mixer = {
      ...project.tracks[0]!.mixer,
      eqLow: 0, eqMid: 0, eqHigh: 0, drive: 0, comp: 0, transient: 0,
      highCut: 20000, pan: 0, reverb: 0.2, delay: 0.1,
    };
    const off = new FakeOfflineCtx();
    const strip = stripOf(off);
    strip.setAutomationActive(false);
    strip.apply(mixer, true, true);
    // filtres strip : hp, low, mid, high, lp, autoFilter — les LP
    // 20 kHz restent câblés (true-peak, voir graph.ts)
    expect(off.filters[4]!.connections.length).toBe(1);
    expect(off.filters[5]!.connections.length).toBe(1);
    expect(priv(strip, 'autoPan').connections.length).toBe(0);
    expect(priv(strip, 'autoGain').connections.length).toBe(0);
    expect(priv(strip, 'autoRev').connections.length).toBe(0);
    expect(priv(strip, 'makeup').connections.length).toBe(0);
    // lane dessinée : la queue auto revient
    strip.setAutomationActive(true);
    expect(priv(strip, 'autoPan').connections.length).toBe(1);
    expect(priv(strip, 'autoGain').connections.length).toBe(1);
    strip.setAutomationActive(false);
    expect(priv(strip, 'autoPan').connections.length).toBe(0);
    // makeup non neutre : recâblé ; plugin comp le force aussi
    strip.apply({ ...mixer, comp: 0.3 }, true, true);
    expect(priv(strip, 'makeup').connections.length).toBe(1);
    strip.apply(mixer, true, true);
    expect(priv(strip, 'makeup').connections.length).toBe(0);
    strip.applyPlugins([instantiatePlugin('compressor')]);
    expect(priv(strip, 'makeup').connections.length).toBe(1);
    // live : chaîne complète même sans lane
    const live = new FakeCtx();
    const liveStrip = stripOf(live);
    liveStrip.setAutomationActive(false);
    liveStrip.apply(mixer, true, true);
    expect(priv(liveStrip, 'autoPan').connections.length).toBe(1);
    expect(priv(liveStrip, 'makeup').connections.length).toBe(1);
  });
});

describe('inf23 master : queue auto neutre débranchée hors ligne', () => {
  const priv = (o: unknown, k: string) => (o as Record<string, FakeNode>)[k]!;
  it('sans lane : gate/autoPan/autoGain hors chaîne, sweep/autoFilter gardés', () => {
    const project = newProject('inf23');
    const ctx = new FakeOfflineCtx();
    const master = new MasterBus(asCtx(ctx), asNode(new FakeNode()));
    master.setAutomationActive(false);
    master.apply({
      ...project.master, glue: 0.35, saturation: 0.18, lofi: 0, drive: 6,
    }, true);
    expect(priv(master, 'gate').connections.length).toBe(0);
    expect(priv(master, 'autoPan').connections.length).toBe(0);
    expect(priv(master, 'autoGain').connections.length).toBe(0);
    // LP 20 kHz gardés (true-peak, voir graph.ts)
    expect((master.sweep as unknown as FakeNode).connections.length).toBe(1);
    expect(priv(master, 'autoFilter').connections.length).toBe(1);
    // lane master : queue complète recâblée
    master.setAutomationActive(true);
    expect(priv(master, 'gate').connections.length).toBe(1);
    expect(priv(master, 'autoPan').connections.length).toBe(1);
    // lofi actif : wow inséré, sweep toujours câblé
    master.setAutomationActive(false);
    master.apply({ ...project.master, glue: 0.35, saturation: 0.18, lofi: 0.4, drive: 6 }, true);
    expect((master.sweep as unknown as FakeNode).connections.length).toBe(1);
    // live : queue complète même sans lane
    const live = new FakeCtx();
    const liveMaster = new MasterBus(asCtx(live), asNode(new FakeNode()));
    liveMaster.setAutomationActive(false);
    liveMaster.apply({ ...project.master, glue: 0.35, saturation: 0.18, lofi: 0 }, true);
    expect(priv(liveMaster, 'gate').connections.length).toBe(1);
    expect(priv(liveMaster, 'autoPan').connections.length).toBe(1);
  });

  it('sync hors ligne sans lane : queues auto débranchées, lane master recâble', () => {
    const project = newProject('inf23');
    const ctx = new FakeOfflineCtx();
    const graph = new MixGraph(asCtx(ctx));
    graph.sync(project, { immediate: true });
    expect(priv(graph.master, 'gate').connections.length).toBe(0);
    const withLane = {
      ...project,
      masterAutomation: [{ param: 'filter' as const, points: [{ step: 0, value: 0.5 }] }],
    };
    graph.sync(withLane, { immediate: true });
    expect(priv(graph.master, 'gate').connections.length).toBe(1);
  });
});

describe('inf23 voix : gain out replié', () => {
  it('playSynth : un gain par osc + env, plus de out', () => {
    const project = newProject('inf23');
    const synth = project.tracks.find((t) => t.synth)?.synth;
    const patch = {
      ...(synth ?? {}), unison: 2, sub: 0, noise: 0, fm: 0, mix2: 0,
      vibDepth: 0, timbre: undefined, morph: 0,
    } as never;
    const ctx = new FakeCtx();
    const noise = ctx.createBuffer(1, 4410, 44100) as unknown as AudioBuffer;
    playSynth(asCtx(ctx), asNode(new FakeNode()), patch,
      { when: 0, end: 0.5, pitch: 60, vel: 0.8 }, noise);
    // env + 2 gains d’oscillateur (avant inf23 : + out)
    expect(ctx.gains.length).toBe(3);
  });
});
