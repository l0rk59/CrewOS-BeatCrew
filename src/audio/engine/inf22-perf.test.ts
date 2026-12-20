// inf22 durée création/mastering : strips des pistes muettes dans
// la fenêtre non créés (bus alimentés seuls), bandes EQ identité
// 0 dB et glue 0 débranchées hors ligne, gains identité des voix
// retirés. Équivalence mesurée au bench
// scripts/eval/inf22-render-bench.ts (LUFS/TP/boue/hash avant-après).
import { beforeAll, describe, expect, it } from 'vitest';
import { audibleTracks, newProject } from '../../core/project';
import type { Project } from '../../core/types';
import { ChannelStrip, MasterBus, MixGraph } from './graph';
import { renderAudibleSet } from './render';
import { planSync } from './sync-diff';
import { playBass, playSynth } from './voices';
import { instantiatePlugin } from '../plugins/internalSuite';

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
  oscillators: FakeOscillator[] = [];
  createGain() { const g = new FakeGain(); this.gains.push(g); return g; }
  createBiquadFilter() { const f = new FakeFilter(); this.filters.push(f); return f; }
  createWaveShaper() { return new FakeShaper(); }
  createDynamicsCompressor() { const c = new FakeCompressor(); this.compressors.push(c); return c; }
  createStereoPanner() { return new FakePanner(); }
  createAnalyser() { return new FakeAnalyser(); }
  createOscillator() { const o = new FakeOscillator(); this.oscillators.push(o); return o; }
  createBufferSource() { return new FakeBufferSource(); }
  createDelay() { return new FakeDelay(); }
  createChannelSplitter() { return new FakeNode(); }
  createChannelMerger() { return new FakeNode(); }
  createConvolver() { return Object.assign(new FakeNode(), { buffer: null }); }
  createBuffer(channels: number, length: number, sampleRate: number) {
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

describe('inf22 renderAudibleSet : fenêtre active seule', () => {
  it('pistes muettes dans la fenêtre exclues, bus alimentés en chaîne inclus', () => {
    const base = newProject('inf22');
    const [a, b, c] = base.tracks;
    const project: Project = {
      ...base,
      tracks: base.tracks.map((t, i) => (i === 0
        ? { ...t, routing: { outputId: 'bus1', sends: [{ busId: 'bus2', level: 0, preFader: false }] } }
        : t)),
      buses: [
        {
          id: 'bus1', name: 'Groupe', kind: 'group', color: '#fff',
          mixer: base.tracks[0]!.mixer,
          routing: { outputId: 'bus3', sends: [] },
        },
        {
          id: 'bus2', name: 'Aux sec', kind: 'aux', color: '#fff',
          mixer: base.tracks[0]!.mixer,
        },
        {
          id: 'bus3', name: 'Master bus', kind: 'group', color: '#fff',
          mixer: base.tracks[0]!.mixer,
        },
      ],
    };
    const heard = audibleTracks(project);
    // seule la piste a sonne dans la fenêtre
    const set = renderAudibleSet(project, new Set([a!.id]), heard);
    expect(set.has(a!.id)).toBe(true);
    expect(set.has(b!.id)).toBe(false);
    expect(set.has(c!.id)).toBe(false);
    expect(set.has('bus1')).toBe(true); // sortie routée
    expect(set.has('bus3')).toBe(true); // chaîne bus→bus
    expect(set.has('bus2')).toBe(false); // envoi niveau 0
    // aucune piste active : aucun strip, aucun bus
    expect(renderAudibleSet(project, new Set(), heard).size).toBe(0);
    // piste active mais non entendue (mute/solo) : exclue
    const solo = new Set([b!.id]);
    expect(renderAudibleSet(project, new Set([a!.id]), solo).has(a!.id)).toBe(false);
  });

  it('sync hors ligne : strips des seules pistes actives, bus non alimentés absents', () => {
    const base = newProject('inf22');
    const project: Project = {
      ...base,
      buses: [{
        id: 'bus1', name: 'Aux', kind: 'aux', color: '#fff',
        mixer: { ...base.tracks[0]!.mixer, reverb: 0.4 },
      }],
    };
    const ctx = new FakeOfflineCtx();
    const graph = new MixGraph(asCtx(ctx));
    const active = new Set([project.tracks[0]!.id]);
    graph.sync(project, {
      immediate: true,
      audible: renderAudibleSet(project, active, audibleTracks(project)),
      onlyAudible: true,
    });
    expect(graph.strips.size).toBe(1);
    expect(graph.busStrips.size).toBe(0);
    // en live, tous les strips vivent (queues, édition en lecture)
    const live = new MixGraph(asCtx(new FakeCtx()));
    live.sync(project, { immediate: true });
    expect(live.strips.size).toBe(project.tracks.length);
    expect(live.busStrips.size).toBe(1);
  });

  it('planSync : bus non alimenté ne maintient pas les retours hors ligne', () => {
    const base = newProject('inf22');
    const dry: Project = {
      ...base,
      tracks: base.tracks.map((t) => ({ ...t, mixer: { ...t.mixer, reverb: 0, delay: 0 } })),
      buses: [{
        id: 'bus1', name: 'Aux', kind: 'aux', color: '#fff',
        mixer: { ...base.tracks[0]!.mixer, reverb: 0.4, delay: 0.3 },
      }],
    };
    const heard = new Set([dry.tracks[0]!.id]);
    const offline = planSync(null, dry, heard, { immediate: true, onlyAudible: true });
    expect(offline.reverbUsed).toBe(false);
    expect(offline.delayUsed).toBe(false);
    const fed = planSync(null, dry, new Set([...heard, 'bus1']), { immediate: true, onlyAudible: true });
    expect(fed.reverbUsed).toBe(true);
    expect(fed.delayUsed).toBe(true);
    // live : le bus compte toujours
    expect(planSync(null, dry, audibleTracks(dry), { immediate: true }).reverbUsed).toBe(true);
  });
});

describe('inf22 strip : EQ identité débranchées hors ligne', () => {
  const stripOf = (ctx: FakeCtx) => new ChannelStrip(
    asCtx(ctx), asNode(new FakeNode()), asNode(new FakeNode()), asNode(new FakeNode()),
  );
  it('bandes à 0 dB hors chaîne, bandes actives et exciter câblés', () => {
    const project = newProject('inf22');
    const mixer = { ...project.tracks[0]!.mixer, eqLow: 0, eqMid: 0, eqHigh: 0, drive: 0, comp: 0 };
    const off = new FakeOfflineCtx();
    const strip = stripOf(off);
    strip.apply(mixer, true, true);
    // filtres strip : hp, low, mid, high, lp, autoFilter
    const [hp, low, mid, high] = off.filters;
    expect(hp!.connections).not.toContain(low);
    expect(low!.connections.length).toBe(0);
    expect(mid!.connections.length).toBe(0);
    expect(high!.connections.length).toBe(0);
    // eqMid actif : la bande revient dans la chaîne
    strip.apply({ ...mixer, eqMid: -2 }, true, true);
    expect(mid!.connections.length).toBe(1);
    expect(low!.connections.length).toBe(0);
    // exciter : high câblé même eqHigh 0
    strip.apply(mixer, true, true);
    strip.applyPlugins([instantiatePlugin('exciter')]);
    expect(high!.connections.length).toBe(1);
    // live : chaîne complète même à 0
    const live = new FakeCtx();
    const liveStrip = stripOf(live);
    liveStrip.apply(mixer, true, true);
    const [, liveLow, liveMid, liveHigh] = live.filters;
    expect(liveLow!.connections.length).toBe(1);
    expect(liveMid!.connections.length).toBe(1);
    expect(liveHigh!.connections.length).toBe(1);
  });
});

describe('inf22 master : façade identité débranchée hors ligne', () => {
  it('glue 0 + EQ 0 : entrée directe vers le sec, plugins forcent le câblage', () => {
    const project = newProject('inf22');
    const ctx = new FakeOfflineCtx();
    const master = new MasterBus(asCtx(ctx), asNode(new FakeNode()));
    const glue = ctx.compressors[0]!;
    master.apply({
      ...project.master, glue: 0, saturation: 0,
      eqLow: 0, eqLowMid: 0, eqPresence: 0, eqHigh: 0,
    }, true);
    expect((master.input as unknown as FakeNode).connections).not.toContain(glue);
    expect(glue.connections.length).toBe(0);
    // glue active : compresseur recâblé
    master.apply({ ...project.master, glue: 0.35, saturation: 0.18 }, true);
    expect((master.input as unknown as FakeNode).connections).toContain(glue);
    // retour à glue 0 mais plugin mastering : la glue reste câblée
    master.apply({ ...project.master, glue: 0, saturation: 0 }, true);
    expect((master.input as unknown as FakeNode).connections).not.toContain(glue);
    master.applyPlugins([instantiatePlugin('mastering')]);
    expect((master.input as unknown as FakeNode).connections).toContain(glue);
  });
});

describe('inf22 voix : gains identité retirés', () => {
  it('playSynth sans tremolo : un gain par osc + env + out, pas de mixer/trem', () => {
    const project = newProject('inf22');
    const synth = project.tracks.find((t) => t.synth)?.synth;
    const patch = {
      ...(synth ?? {}), unison: 2, sub: 0, noise: 0, fm: 0, mix2: 0,
      vibDepth: 0, timbre: undefined, morph: 0,
    } as never;
    const ctx = new FakeCtx();
    const noise = ctx.createBuffer(1, 4410, 44100) as unknown as AudioBuffer;
    playSynth(asCtx(ctx), asNode(new FakeNode()), patch,
      { when: 0, end: 0.5, pitch: 60, vel: 0.8 }, noise);
    // env + 2 gains d'oscillateur (avant inf22 : + mixer + trem ;
    // inf23 : out replié dans l'enveloppe)
    expect(ctx.gains.length).toBe(3);
    const ctxTrem = new FakeCtx();
    playSynth(asCtx(ctxTrem), asNode(new FakeNode()), patch,
      { when: 0, end: 0.5, pitch: 60, vel: 0.8, tremolo: { hz: 5, depth: 0.4 } }, noise);
    // + trem + profondeur LFO
    expect(ctxTrem.gains.length).toBe(5);
  });

  it('playBass : pas de gain de sommation identité', () => {
    const project = newProject('inf22');
    const bass = project.tracks.find((t) => t.bass)?.bass;
    const patch = { ...(bass ?? {}), type: 'sub', drive: 0, subLayer: 0 } as never;
    const ctx = new FakeCtx();
    const noise = ctx.createBuffer(1, 4410, 44100) as unknown as AudioBuffer;
    playBass(asCtx(ctx), asNode(new FakeNode()), patch,
      { when: 0, end: 0.5, pitch: 36, vel: 0.8 }, noise);
    // out + env + gain d'oscillateur (avant inf22 : + mix)
    expect(ctx.gains.length).toBe(3);
  });
});
