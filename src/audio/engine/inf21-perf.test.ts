// inf21 durée création/mastering : branches mortes débranchées
// (pré-clip identité sans oversampling, copie saturée blend 0,
// envois/retours FX sans signal hors ligne), digger en warm
// essential, crête TP non re-scannée. Équivalence mesurée au bench
// scripts/eval/inf21-render-bench.ts (LUFS/TP/boue avant-après).
import { beforeAll, describe, expect, it } from 'vitest';
import { audibleTracks, newProject } from '../../core/project';
import type { Project } from '../../core/types';
import { approximateTruePeakDb } from '../dsp/excellence';
import { bandShares, measureLoudness, truePeakDbOf } from '../dsp/analysis';
import { digRecord } from '../../agents/music/digger';
import { Rng } from '../../core/random';
import { SampleStore } from '../samples';
import { ChannelStrip, FxBuses, MasterBus, MixGraph } from './graph';
import { Scheduler } from './scheduler';
import { BufferCache } from './buffers';
import { instantiatePlugin } from '../plugins/internalSuite';
import { planSync } from './sync-diff';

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
  connect(dest: unknown) { this.connections.push(dest); return dest as FakeNode; }
  disconnect() { this.connections = []; }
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
  start() { /* noop */ } stop() { /* noop */ }
}
class FakeCtx {
  sampleRate = 44100;
  currentTime = 0;
  destination = new FakeNode();
  shapers: FakeShaper[] = [];
  gains: FakeGain[] = [];
  createGain() { const g = new FakeGain(); this.gains.push(g); return g; }
  createBiquadFilter() { return new FakeFilter(); }
  createWaveShaper() { const s = new FakeShaper(); this.shapers.push(s); return s; }
  createDynamicsCompressor() { return new FakeCompressor(); }
  createStereoPanner() { return new FakePanner(); }
  createAnalyser() { return new FakeAnalyser(); }
  createOscillator() { return new FakeOscillator(); }
  createBufferSource() { return Object.assign(new FakeNode(), { buffer: null, playbackRate: new FakeParam(), loop: false, start() {}, stop() {} }); }
  createDelay() { return new FakeDelay(); }
  createChannelSplitter() { return new FakeNode(); }
  createChannelMerger() { return new FakeNode(); }
  createConvolver() { return Object.assign(new FakeNode(), { buffer: null }); }
  createBuffer(channels: number, length: number, sampleRate: number) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: (i: number) => data[i]! };
  }
}
class FakeOfflineCtx extends FakeCtx {}

beforeAll(() => {
  (globalThis as Record<string, unknown>).OfflineAudioContext = FakeOfflineCtx;
});
const asCtx = (ctx: FakeCtx) => ctx as unknown as BaseAudioContext;
const asNode = (node: FakeNode) => node as unknown as AudioNode;

describe('inf21 graphe : branches mortes', () => {
  it('pré-clip identité sans oversampling hors glue forte, 2x en glue forte', () => {
    const ctx = new FakeOfflineCtx();
    const project = newProject('inf21');
    const master = new MasterBus(asCtx(ctx), asNode(new FakeNode()));
    // shapers créés : sat, preClip, clip, clip2
    const preClip = ctx.shapers[1]!;
    master.apply({ ...project.master, glue: 0.35, saturation: 0.18 }, true);
    expect(preClip.oversample).toBe('none');
    master.apply({ ...project.master, glue: 0.7, saturation: 0.18 }, true);
    expect(preClip.oversample).toBe('2x');
    master.apply({ ...project.master, glue: 0.35, saturation: 0.18 }, true);
    expect(preClip.oversample).toBe('none');
  });

  it('copie saturée débranchée à saturation 0, rebranchée ensuite', () => {
    const ctx = new FakeOfflineCtx();
    const project = newProject('inf21');
    const master = new MasterBus(asCtx(ctx), asNode(new FakeNode()));
    const sat = ctx.shapers[0]!;
    master.apply({ ...project.master, saturation: 0 }, true);
    // satIn (gain avant sat) déconnecté : plus aucun gain ne pointe vers sat
    expect(ctx.gains.some((g) => g.connections.includes(sat))).toBe(false);
    master.apply({ ...project.master, saturation: 0.3 }, true);
    expect(ctx.gains.some((g) => g.connections.includes(sat))).toBe(true);
    master.apply({ ...project.master, saturation: 0 }, true);
    expect(ctx.gains.some((g) => g.connections.includes(sat))).toBe(false);
  });

  it('envois strip à 0 débranchés hors ligne, jamais en live', () => {
    const project = newProject('inf21');
    const mixer = { ...project.tracks[0]!.mixer, reverb: 0, delay: 0 };
    const off = new FakeOfflineCtx();
    const revDest = new FakeNode(); const delDest = new FakeNode();
    const strip = new ChannelStrip(asCtx(off), asNode(new FakeNode()), asNode(revDest), asNode(delDest));
    strip.apply(mixer, true, true);
    // aucun nœud du strip ne pointe vers les retours
    const all = [...off.gains];
    expect(all.some((g) => g.connections.includes(revDest))).toBe(false);
    expect(all.some((g) => g.connections.includes(delDest))).toBe(false);
    strip.apply({ ...mixer, reverb: 0.3, delay: 0.2 }, true, true);
    expect(off.gains.some((g) => g.connections.includes(delDest))).toBe(true);
    // live : câblage intact même à 0 (queue en vol préservée)
    const live = new FakeCtx();
    const revLive = new FakeNode(); const delLive = new FakeNode();
    const liveStrip = new ChannelStrip(asCtx(live), asNode(new FakeNode()), asNode(revLive), asNode(delLive));
    liveStrip.apply(mixer, true, true);
    expect(live.gains.some((g) => g.connections.includes(delLive))).toBe(true);
  });

  it('retours FX débranchés hors ligne quand aucun envoi', () => {
    const project = newProject('inf21');
    const off = new FakeOfflineCtx();
    const dest = new FakeNode();
    const fx = new FxBuses(asCtx(off), asNode(dest));
    fx.apply(project.fx, project.bpm, true, false, undefined, false);
    expect(off.gains.some((g) => g.connections.includes(dest))).toBe(false);
    fx.apply(project.fx, project.bpm, true, true, undefined, true);
    expect(off.gains.filter((g) => g.connections.includes(dest)).length).toBe(2);
  });
});

describe('inf21 scheduler : solo sans strips muets', () => {
  it('scheduleAutomation ne crée pas les strips des pistes hors rendu', () => {
    const ctx = new FakeOfflineCtx();
    const base = newProject('inf21');
    const project: Project = {
      ...base,
      tracks: base.tracks.map((t) => ({ ...t, plugins: [instantiatePlugin('compressor')] })),
    };
    const graph = new MixGraph(asCtx(ctx));
    const heard = new Set([project.tracks[0]!.id]);
    graph.sync(project, { immediate: true, audible: heard, neutralMaster: true, onlyAudible: true });
    expect(graph.strips.size).toBe(1);
    const scheduler = new Scheduler(asCtx(ctx), graph, new BufferCache(asCtx(ctx)));
    scheduler.scheduleAutomation(project, 'pattern', project.patterns[0]!.id, 0, 64, (step) => step * 0.1, true);
    // avant inf21 : 1 strip par piste (plugins), muets mais branchés
    expect(graph.strips.size).toBe(1);
  });
});

describe('inf21 planSync : envois utilisés', () => {
  const dryProject = (): Project => {
    const project = newProject('inf21');
    return {
      ...project,
      tracks: project.tracks.map((t) => ({ ...t, mixer: { ...t.mixer, reverb: 0, delay: 0 } })),
    };
  };
  it('delayUsed/reverbUsed faux à sec, vrais sur envoi, plugin ou bus', () => {
    const dry = dryProject();
    const first = planSync(null, dry, audibleTracks(dry), { immediate: true });
    expect(first.reverbUsed).toBe(false);
    expect(first.delayUsed).toBe(false);
    const wet: Project = {
      ...dry,
      tracks: dry.tracks.map((t, i) => (i === 0 ? { ...t, mixer: { ...t.mixer, delay: 0.3 } } : t)),
    };
    const plan = planSync(first.snapshot, wet, audibleTracks(wet), {});
    expect(plan.delayUsed).toBe(true);
    expect(plan.applyFx).toBe(true);
    // plugin delay non bypassé : l'envoi vit même mixer à 0
    const plugged: Project = {
      ...dry,
      tracks: dry.tracks.map((t, i) => (i === 0
        ? { ...t, plugins: [{ pluginId: 'delay', bypass: false } as never] } : t)),
    };
    expect(planSync(null, plugged, audibleTracks(plugged), {}).delayUsed).toBe(true);
    // bus seul : retour conservé (audibilité bus décidée dans le graphe)
    const bused: Project = {
      ...dry,
      buses: [{
        id: 'bus1', name: 'Bus', kind: 'aux', color: '#fff',
        mixer: { ...dry.tracks[0]!.mixer, reverb: 0.4, delay: 0 },
      }],
    };
    expect(planSync(null, bused, audibleTracks(bused), {}).reverbUsed).toBe(true);
    // fxBypass : aucun envoi ne part
    const bypassed: Project = {
      ...dry,
      tracks: dry.tracks.map((t) => ({ ...t, mixer: { ...t.mixer, reverb: 0.5, delay: 0.5, fxBypass: true } })),
    };
    const bp = planSync(null, bypassed, audibleTracks(bypassed), {});
    expect(bp.reverbUsed).toBe(false);
    expect(bp.delayUsed).toBe(false);
  });
});

describe('inf21 analyses : mêmes valeurs', () => {
  const audio = () => {
    const n = 44100;
    const mk = (seed: number) => {
      const a = new Float32Array(n);
      let x = seed;
      for (let i = 0; i < n; i++) {
        x = (x * 1103515245 + 12345) % 2147483648;
        a[i] = (x / 2147483648 - 0.5) * 0.8 * Math.sin(i / 53);
      }
      return a;
    };
    return { sampleRate: 44100, channels: [mk(7), mk(99)] };
  };
  it('TP avec crête connue = TP re-scanné, au bit près', () => {
    const a = audio();
    let peak = 0;
    for (const ch of a.channels) for (const v of ch) peak = Math.max(peak, Math.abs(v));
    expect(approximateTruePeakDb(a, { peak, allFinite: true })).toBe(approximateTruePeakDb(a));
    expect(truePeakDbOf(a)).toBeCloseTo(approximateTruePeakDb(a), 12);
    const loud = measureLoudness(a, { shortTerm: false });
    expect(loud.truePeakDb).toBeCloseTo(truePeakDbOf(a), 12);
  });
  it('bandShares inchangé (parts somment à 1, valeurs stables)', () => {
    const s = bandShares(audio());
    const total = s.sub + s.low + s.lowMid + s.mid + s.presence + s.air;
    expect(total).toBeCloseTo(1, 12);
    expect(s.lowMid).toBeGreaterThan(0);
  });
});

describe('inf21 digger : warm essential', () => {
  it('le rendu du disque ne pré-rend que les prises jouées', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const sr = 44100;
    const ctx = {
      log: () => undefined,
      samples: new SampleStore(),
      render: async (_p: Project, opts: Record<string, unknown>) => {
        seen.push(opts);
        const n = sr * 4;
        const ch = new Float32Array(n);
        for (let i = 0; i < n; i++) ch[i] = Math.sin(i / 40) * 0.3 * Math.exp(-i / (sr * 2));
        return { sampleRate: sr, channels: [ch, ch.slice()] };
      },
    };
    await digRecord(
      { style: 'soul', key: { root: 0, scale: 'minor' }, bpm: 90 } as never,
      new Rng(42), ctx as never,
    );
    expect(seen.length).toBe(1);
    expect(seen[0]!.warm).toBe('essential');
  });
});
