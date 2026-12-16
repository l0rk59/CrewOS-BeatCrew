import { beforeAll, describe, expect, it } from 'vitest';
import { newProject } from '../../core/project';
import type { InternalPluginInstance, Track } from '../../core/types';
import { instantiatePlugin } from '../plugins/internalSuite';
import { ensureInsertWorklet } from '../plugins/worklet';
import { ChannelStrip, MasterBus, MixGraph } from './graph';
import { Scheduler, pluginInstrumentFor } from './scheduler';
import { playPluginInstrument } from './voices';

/* Faux WebAudio minimal : enregistre nœuds, paramètres et rampes planifiées. */
class FakeParam {
  value = 0;
  events: Array<{ kind: string; value: number; time: number }> = [];
  setValueAtTime(value: number, time: number) { this.events.push({ kind: 'set', value, time }); this.value = value; return this; }
  linearRampToValueAtTime(value: number, time: number) { this.events.push({ kind: 'linear', value, time }); return this; }
  exponentialRampToValueAtTime(value: number, time: number) { this.events.push({ kind: 'exp', value, time }); return this; }
  setTargetAtTime(value: number, time: number) { this.events.push({ kind: 'target', value, time }); return this; }
  cancelScheduledValues() { return this; }
  cancelAndHoldAtTime() { return this; }
}
class FakeNode {
  connections: unknown[] = [];
  connect(dest: unknown) { this.connections.push(dest); return dest as FakeNode; }
  disconnect() { this.connections = []; }
}
class FakeOscillator extends FakeNode {
  type = 'sine';
  frequency = new FakeParam();
  detune = new FakeParam();
  started = false;
  wave: unknown = null;
  setPeriodicWave(wave: unknown) { this.wave = wave; }
  start() { this.started = true; }
  stop() { /* noop */ }
}
class FakeBufferSource extends FakeNode {
  buffer: unknown = null;
  playbackRate = new FakeParam();
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  onended: (() => void) | null = null;
  started = false;
  start() { this.started = true; }
  stop() { /* noop */ }
}
class FakeFilter extends FakeNode {
  type = 'lowpass';
  frequency = new FakeParam();
  Q = new FakeParam();
  gain = new FakeParam();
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
class FakeWorkletNode extends FakeNode {
  static instances: FakeWorkletNode[] = [];
  parameters = new Map<string, FakeParam>();
  constructor(_ctx: unknown, _name: string, options?: { processorOptions?: { pluginId?: string } }) {
    super();
    for (const name of ['threshold', 'range', 'hold', 'attack', 'release', 'freq', 'declick', 'denoise', 'dehum', 'humFreq', 'semitones', 'cents', 'formant', 'mix', 'output']) {
      this.parameters.set(name, new FakeParam());
    }
    this.pluginId = options?.processorOptions?.pluginId ?? '';
    FakeWorkletNode.instances.push(this);
  }
  pluginId: string;
}
class FakeCtx {
  sampleRate = 44100;
  currentTime = 0;
  destination = new FakeNode();
  oscillators: FakeOscillator[] = [];
  bufferSources: FakeBufferSource[] = [];
  audioWorklet = { addModule: async () => undefined };
  createGain() { return new FakeGain(); }
  createBiquadFilter() { return new FakeFilter(); }
  createWaveShaper() { return new FakeShaper(); }
  createDynamicsCompressor() { return new FakeCompressor(); }
  createStereoPanner() { return new FakePanner(); }
  createAnalyser() { return new FakeAnalyser(); }
  createOscillator() { const o = new FakeOscillator(); this.oscillators.push(o); return o; }
  createBufferSource() { const s = new FakeBufferSource(); this.bufferSources.push(s); return s; }
  createDelay() { return new FakeDelay(); }
  createChannelSplitter() { return new FakeNode(); }
  createChannelMerger() { return new FakeNode(); }
  createConvolver() { return Object.assign(new FakeNode(), { buffer: null }); }
  createPeriodicWave() { return {}; }
  createBuffer(channels: number, length: number, sampleRate: number) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      numberOfChannels: channels, length, sampleRate, duration: length / sampleRate,
      getChannelData: (i: number) => data[i]!,
    };
  }
}
class FakeOfflineCtx extends FakeCtx {}

beforeAll(() => {
  (globalThis as Record<string, unknown>).OfflineAudioContext = FakeOfflineCtx;
  (globalThis as Record<string, unknown>).AudioWorkletNode = FakeWorkletNode;
});

const asCtx = (ctx: FakeCtx) => ctx as unknown as BaseAudioContext;
const asNode = (node: FakeNode) => node as unknown as AudioNode;
const noiseBuffer = (ctx: FakeCtx) => ctx.createBuffer(1, 44100, 44100) as unknown as AudioBuffer;

function makeStrip(ctx: FakeCtx) {
  const project = newProject('test moteur plugins');
  const strip = new ChannelStrip(asCtx(ctx), asNode(new FakeNode()), asNode(new FakeNode()), asNode(new FakeNode()));
  strip.apply(project.tracks[0]!.mixer, true, true);
  return { project, strip };
}

describe('moteur : inserts worklet + automation en rampes', () => {
  it('gate branché en insert, automation threshold en rampes exactes, verrou gelé', async () => {
    const ctx = new FakeCtx();
    expect(await ensureInsertWorklet(asCtx(ctx))).toBe(true);
    const { strip } = makeStrip(ctx);
    const gate: InternalPluginInstance = {
      ...instantiatePlugin('gate'),
      automation: [{ param: 'threshold', points: [{ step: 0, value: -50 }, { step: 16, value: -10 }] }],
    };
    FakeWorkletNode.instances = [];
    strip.schedulePluginAutomation([gate], 0, 16, (step) => step * 0.125);
    expect(FakeWorkletNode.instances).toHaveLength(1);
    expect(FakeWorkletNode.instances[0]!.pluginId).toBe('gate');
    const threshold = FakeWorkletNode.instances[0]!.parameters.get('threshold')!;
    expect(threshold.events).toContainEqual({ kind: 'set', value: -50, time: 0 });
    expect(threshold.events).toContainEqual({ kind: 'linear', value: -10, time: 2 });

    const locked: InternalPluginInstance = {
      ...gate, params: { ...gate.params, threshold: -18 }, locked: ['threshold'],
    };
    threshold.events = [];
    strip.schedulePluginAutomation([locked], 0, 16, (step) => step * 0.125);
    expect(threshold.events.filter((e) => e.kind === 'linear')).toHaveLength(0);
    expect(threshold.events).toContainEqual({ kind: 'target', value: -18, time: 0 });
  });

  it('automation offline fidèle : points intérieurs planifiés, pas un échantillon par fenêtre', () => {
    const ctx = new FakeOfflineCtx();
    const { strip } = makeStrip(ctx);
    const comp: InternalPluginInstance = {
      ...instantiatePlugin('compressor'),
      automation: [{
        param: 'threshold',
        points: [{ step: 0, value: -30 }, { step: 16, value: -10 }, { step: 32, value: -20 }],
      }],
    };
    // accès au compresseur du strip via les événements : on espionne les params créés
    strip.schedulePluginAutomation([comp], 0, 32, (step) => step * 0.1);
    const compNode = (strip as unknown as { comp: FakeCompressor }).comp;
    expect(compNode.threshold.events).toEqual([
      { kind: 'set', value: -30, time: 0 },
      { kind: 'linear', value: -10, time: 1.6 },
      { kind: 'linear', value: -20, time: 3.2 },
    ]);
  });

  it('master : mastering automatisé (ceiling/width) + insert de-esser avant limiteur', async () => {
    const ctx = new FakeCtx();
    await ensureInsertWorklet(asCtx(ctx));
    const project = newProject('test master plugins');
    const master = new MasterBus(asCtx(ctx), asNode(new FakeNode()));
    master.apply(project.master, true);
    const mastering: InternalPluginInstance = {
      ...instantiatePlugin('mastering'),
      automation: [{ param: 'ceiling', points: [{ step: 0, value: -3 }, { step: 16, value: -1 }] }],
    };
    FakeWorkletNode.instances = [];
    master.schedulePluginAutomation([mastering, instantiatePlugin('deesser')], 0, 16, (step) => step * 0.125);
    const limiter = (master as unknown as { limiter: FakeCompressor }).limiter;
    expect(limiter.threshold.events).toContainEqual({ kind: 'set', value: -5, time: 0 });
    expect(limiter.threshold.events).toContainEqual({ kind: 'linear', value: -3, time: 2 });
    expect(FakeWorkletNode.instances.map((n) => n.pluginId)).toContain('deesser');
  });
});

describe('moteur : insert ajouté en cours de lecture', () => {
  it('worklet chargé après coup : re-sync immédiate, insert audible sans relancer Play', async () => {
    const ctx = new FakeCtx();
    let releaseModule!: () => void;
    ctx.audioWorklet = {
      addModule: () => new Promise<undefined>((resolve) => { releaseModule = () => resolve(undefined); }),
    };
    // URL.createObjectURL absent en node : le chargeur l'utilise avant addModule.
    const url = URL as unknown as Record<string, unknown>;
    const hadCreate = 'createObjectURL' in url;
    if (!hadCreate) { url.createObjectURL = () => 'blob:fake'; url.revokeObjectURL = () => undefined; }
    try {
      const graph = new MixGraph(asCtx(ctx));
      const project = newProject('lecture en cours');
      graph.sync(project, { immediate: true }); // lecture démarrée, aucun insert
      FakeWorkletNode.instances = [];
      // L'utilisateur attache un gate pendant la lecture (nouveau tableau plugins).
      const track = project.tracks[0]!;
      const withGate = {
        ...project,
        tracks: project.tracks.map((t) => (t.id === track.id
          ? { ...t, plugins: [instantiatePlugin('gate')] } : t)),
      };
      graph.sync(withGate);
      expect(FakeWorkletNode.instances).toHaveLength(0); // sec, en attente du module
      expect(graph.pluginWorkletStatus).toBe('pending');
      releaseModule();
      // Laisse preparePlugins terminer + re-synchroniser.
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));
      expect(graph.pluginWorkletStatus).toBe('ready');
      expect(FakeWorkletNode.instances.map((n) => n.pluginId)).toEqual(['gate']);
      // Le nœud est bien chaîné (entrée -> gate -> sortie), pas orphelin.
      expect(FakeWorkletNode.instances[0]!.connections.length).toBeGreaterThan(0);
    } finally {
      if (!hadCreate) { delete url.createObjectURL; delete url.revokeObjectURL; }
    }
  });
});

describe('moteur : instruments internes jouables', () => {
  it('chaque famille d’instrument produit une voix démarrée (sampler = repli piste)', () => {
    const ids = ['sub-synth', 'fm-synth', 'wavetable', 'additive', 'granular', 'physical',
      'drums', 'bass', 'keys-strings', 'guitar', 'winds', 'world-perc', 'voice'];
    for (const id of ids) {
      const ctx = new FakeCtx();
      const voice = playPluginInstrument(
        asCtx(ctx), asNode(new FakeNode()), instantiatePlugin(id),
        { when: 0, end: 0.5, pitch: 60.35, vel: 0.8 }, noiseBuffer(ctx),
        { step: 0, endStep: 8, stepToTime: (s) => s * 0.125 },
      );
      expect(voice, id).not.toBeNull();
      expect(voice!.end).toBeGreaterThan(0.5);
      const started = ctx.oscillators.some((o) => o.started) || ctx.bufferSources.some((s) => s.started);
      expect(started, id).toBe(true);
      voice!.release(0.5);
      voice!.choke(0.6);
    }
    const ctx = new FakeCtx();
    expect(playPluginInstrument(
      asCtx(ctx), asNode(new FakeNode()), instantiatePlugin('sampler'),
      { when: 0, end: 0.5, pitch: 60, vel: 0.8 }, noiseBuffer(ctx),
    )).toBeNull();
  });

  it('scheduler : instrument attaché devient la voix, sampler plugin pilote le taux', () => {
    const ctx = new FakeCtx();
    const project = newProject('test routage');
    const dest = new FakeNode();
    const sampleBuf = ctx.createBuffer(1, 44100, 44100);
    const cache = {
      noise: () => noiseBuffer(ctx),
      sample: () => sampleBuf,
      drum: () => sampleBuf,
      model: () => sampleBuf,
      bank: () => null,
      reversedDrum: () => sampleBuf,
    };
    const graph = {
      strip: () => ({ input: dest }),
      master: {},
      duckAll: () => undefined,
    };
    const scheduler = new Scheduler(
      asCtx(ctx),
      graph as unknown as ConstructorParameters<typeof Scheduler>[1],
      cache as unknown as ConstructorParameters<typeof Scheduler>[2],
    );
    const synthTrack = project.tracks.find((t) => t.kind === 'synth') ?? project.tracks[0]!;
    synthTrack.kind = 'synth';
    synthTrack.plugins = [instantiatePlugin('fm-synth')];
    expect(pluginInstrumentFor(synthTrack)?.pluginId).toBe('fm-synth');
    const voice = scheduler.playNote(project, synthTrack, 69, 0.9, 0, 0.5);
    expect(voice).not.toBeNull();
    expect(ctx.oscillators.some((o) => o.started && Math.abs(o.frequency.value - 440) < 1)).toBe(true);

    const samplerTrack: Track = {
      ...synthTrack, id: 'sampler-track', kind: 'sampler', sampleId: 's1',
      sampler: {
        mode: 'chromatic', rootNote: 60, start: 0, end: 1, loop: false, reverse: false,
        pitch: 0, gain: 0, attack: 0.001, release: 0.05, choke: false, slices: [],
      } as Track['sampler'],
      plugins: [{ ...instantiatePlugin('sampler'), params: { ...instantiatePlugin('sampler').params, pitch: 12, stretch: 2 } }],
    };
    ctx.bufferSources = [];
    const samplerVoice = scheduler.playNote(project, samplerTrack, 60, 0.9, 0, 0.5);
    expect(samplerVoice).not.toBeNull();
    // +12 demi-tons / stretch 2 = taux 1, à la variante round-robin près
    // (rr=4 par défaut : micro-désaccord déterministe de quelques cents)
    expect(ctx.bufferSources[0]!.playbackRate.value).toBeCloseTo(1, 2);
  });
});
