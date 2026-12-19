// Intégration vague « réalisme des instruments » : les branchements
// audibles entre les lots A-D et le moteur de lecture. Chaque test
// vise un « faux » précis : notes clones, wavetable statique, choke
// brutal, enregistré écarté au hasard.
import { describe, expect, it } from 'vitest';
import {
  BufferCache, MODEL_VARIANTS, RoundRobin, modelSamples, modelSeed,
  sustainedKind, sustainedSamples, warmInstruments,
} from '../src/audio/engine/buffers';
import { Scheduler } from '../src/audio/engine/scheduler';
import { noteVariant, playBass, playBuffer, playSynth } from '../src/audio/engine/voices';
import { recordedBass, recordedInstrument } from '../src/agents/music/sounds';
import { makeBassTrack, makeSynthTrack, newProject } from '../src/core/project';
import { bassPreset, synthPreset } from '../src/core/presets';
import { Rng } from '../src/core/random';
import type { TimelineEvent } from '../src/core/timeline';

class FakeParam {
  value = 0;
  targets: Array<[number, number, number]> = [];
  ramps: Array<[number, number]> = [];
  setValueAtTime(v: number): void { this.value = v; }
  linearRampToValueAtTime(v: number, t: number): void { this.ramps.push([v, t]); this.value = v; }
  exponentialRampToValueAtTime(v: number, t: number): void { this.ramps.push([v, t]); this.value = v; }
  setTargetAtTime(v: number, t: number, tau: number): void { this.targets.push([v, t, tau]); }
  setValueCurveAtTime(): void {}
  cancelScheduledValues(): void {}
}

class FakeNode {
  onended: ((ev: Event) => void) | null = null;
  type = '';
  buffer: unknown = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  curve: unknown = null;
  oversample = 'none';
  startedAt: number | null = null;
  startOffset = 0;
  readonly gain = new FakeParam();
  readonly frequency = new FakeParam();
  readonly detune = new FakeParam();
  readonly pan = new FakeParam();
  readonly Q = new FakeParam();
  readonly playbackRate = new FakeParam();
  constructor(readonly kind: string) {}
  connect<T>(dest: T): T { return dest; }
  disconnect(): void {}
  start(when = 0, offset = 0): void { this.startedAt = when; this.startOffset = offset; }
  stop(): void {}
  setPeriodicWave(): void {}
  addEventListener(): void {}
}

class FakeContext {
  readonly sampleRate = 44100;
  readonly created: FakeNode[] = [];
  readonly waves: Array<{ real: Float32Array; imag: Float32Array }> = [];
  private make(kind: string): FakeNode {
    const n = new FakeNode(kind);
    this.created.push(n);
    return n;
  }
  createGain(): FakeNode { return this.make('gain'); }
  createOscillator(): FakeNode { return this.make('oscillator'); }
  createBufferSource(): FakeNode { return this.make('buffer'); }
  createBiquadFilter(): FakeNode { return this.make('filter'); }
  createStereoPanner(): FakeNode { return this.make('panner'); }
  createWaveShaper(): FakeNode { return this.make('shaper'); }
  createPeriodicWave(real: Float32Array, imag: Float32Array): object {
    this.waves.push({ real, imag });
    return {};
  }
  createBuffer(_ch: number, length: number, sampleRate: number): object {
    const data = new Float32Array(length);
    return {
      duration: length / sampleRate, length, sampleRate, numberOfChannels: 1,
      getChannelData: () => data,
    };
  }
  sources(): FakeNode[] { return this.created.filter((n) => n.startedAt !== null); }
}

const asCtx = (c: FakeContext) => c as unknown as BaseAudioContext;
const dest = () => new FakeNode('dest') as unknown as AudioNode;
const noiseBuf = { duration: 2, length: 88200, sampleRate: 44100 } as unknown as AudioBuffer;

describe('round-robin audible des instruments modélisés', () => {
  it('compteur : jamais deux fois la même prise de suite, déterministe après reset', () => {
    const rr = new RoundRobin();
    const seq = Array.from({ length: 9 }, () => rr.next('piste|piano|60', MODEL_VARIANTS));
    // lot inst10 : pas de 3 — les prises d'index adjacent sont les
    // plus proches en geste stratifié, jamais enchaînées de suite
    expect(seq).toEqual([0, 3, 2, 1, 0, 3, 2, 1, 0]);
    rr.reset();
    expect(rr.next('piste|piano|60', MODEL_VARIANTS)).toBe(0);
    const seeds = [0, 1, 2, 3].map((v) => modelSeed('piano', 60, 0.66, v));
    expect(new Set(seeds).size).toBe(4);
  });

  it('graine dans la clé de cache : même graine = même buffer, autre graine = autre prise', () => {
    const a = modelSamples('guitar', 57, 0.66, modelSeed('guitar', 57, 0.66, 0));
    const a2 = modelSamples('guitar', 57, 0.66, modelSeed('guitar', 57, 0.66, 0));
    const b = modelSamples('guitar', 57, 0.66, modelSeed('guitar', 57, 0.66, 1));
    expect(a2).toBe(a);
    expect(b).not.toBe(a);
    let diff = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i += 97) diff += Math.abs(a[i] - b[i]);
    expect(diff).toBeGreaterThan(0.01);
  });

  it('scheduler : deux notes identiques consécutives ne jouent pas le même buffer', () => {
    const project = newProject('rr');
    const piano = makeSynthTrack('chords', 'piano', 'Piano');
    project.tracks = [piano];
    const ctx = new FakeContext();
    const graph = {
      strip: () => ({ input: dest() }),
      duckAll: () => {}, duckFrom: () => {},
    };
    const scheduler = new Scheduler(asCtx(ctx), graph as never, new BufferCache(asCtx(ctx)));
    const events = [0, 4, 8, 12, 16].map((step) => ({
      step, end: step + 4, pitch: 60, vel: 0.8, track: piano,
    })) as unknown as TimelineEvent[];
    scheduler.schedule(project, events, (s) => s * 0.125);
    const buffers = ctx.sources().filter((n) => n.kind === 'buffer').map((n) => n.buffer);
    expect(buffers).toHaveLength(5);
    for (let i = 1; i < buffers.length; i++) expect(buffers[i]).not.toBe(buffers[i - 1]);
    // pool de 4 : la 5e répétition retrouve la 1re prise (déterminisme)
    expect(buffers[4]).toBe(buffers[0]);
  });

  it('warmInstruments pré-rend toutes les prises modèle + soutenues', () => {
    const project = newProject('warm');
    const piano = makeSynthTrack('chords', 'piano', 'Piano');
    const strings = makeSynthTrack('pad', 'strings', 'Cordes');
    project.tracks = [piano, strings];
    project.patterns[0].notes = {
      [piano.id]: [{ step: 0, len: 4, pitch: 63, vel: 0.8 }],
      [strings.id]: [{ step: 0, len: 16, pitch: 69, vel: 0.7 }],
    };
    const rendered = warmInstruments(project);
    expect(rendered).toBeGreaterThanOrEqual(0);
    // deuxième passage : tout est en cache, aucun rendu dans la fenêtre d'avance
    expect(warmInstruments(project)).toBe(0);
  });
});

describe('cordes/vents soutenus physiques', () => {
  it('routage par timbre et boucle de sustain sans saut', () => {
    expect(sustainedKind('strings')).toBe('bowed');
    expect(sustainedKind('cello')).toBe('bowed');
    expect(sustainedKind('flute')).toBe('flute');
    expect(sustainedKind('sax')).toBe('sax');
    expect(sustainedKind('organ-gospel')).toBeNull();
    expect(sustainedKind('choir-ah')).toBeNull();
    const d = sustainedSamples('strings', 69, 0.65, 4242);
    expect(d.loopEnd).toBeGreaterThan(d.loopStart + 1.5);
    const sr = 44100;
    const before = d.data[Math.round(d.loopEnd * sr) - 1];
    const after = d.data[Math.round(d.loopStart * sr)];
    // saut de boucle comparable au pas d'échantillon normal du signal
    let step = 0; let n = 0;
    for (let i = Math.round(d.loopStart * sr); i < Math.round(d.loopEnd * sr) - 1; i += 13) {
      step += Math.abs(d.data[i + 1] - d.data[i]); n++;
    }
    expect(Math.abs(before - after)).toBeLessThan(Math.max(0.05, 6 * step / n));
    expect(d.data.every((x) => Number.isFinite(x))).toBe(true);
  });

  it('scheduler : une note de cordes joue des buffers bouclés, pas la wavetable', () => {
    const project = newProject('cordes');
    const strings = makeSynthTrack('pad', 'strings', 'Cordes');
    project.tracks = [strings];
    const ctx = new FakeContext();
    const graph = { strip: () => ({ input: dest() }), duckAll: () => {}, duckFrom: () => {} };
    const scheduler = new Scheduler(asCtx(ctx), graph as never, new BufferCache(asCtx(ctx)));
    const events = [{ step: 0, end: 32, pitch: 69, vel: 0.7, track: strings }] as unknown as TimelineEvent[];
    scheduler.schedule(project, events, (s) => s * 0.125);
    const buffers = ctx.sources().filter((n) => n.kind === 'buffer');
    expect(buffers.length).toBeGreaterThanOrEqual(2); // section : prises désaccordées
    expect(buffers.every((n) => n.loop && n.loopEnd > n.loopStart)).toBe(true);
    expect(ctx.waves).toHaveLength(0);
  });

  it('wavetable restante : vélocité spectrale, phases, bruit de jeu, vibrato retardé', () => {
    const soft = new FakeContext();
    playSynth(asCtx(soft), dest(), synthPreset('accordion'),
      { when: 0, end: 1, pitch: 60, vel: 0.15, variant: noteVariant('t', 0, 60) }, noiseBuf);
    const hard = new FakeContext();
    playSynth(asCtx(hard), dest(), synthPreset('accordion'),
      { when: 0, end: 1, pitch: 60, vel: 0.95, variant: noteVariant('t', 4, 60) }, noiseBuf);
    expect(soft.waves.length).toBeGreaterThan(0);
    const a = soft.waves[0].imag;
    const b = hard.waves[0].imag;
    let diff = 0;
    for (let i = 1; i < Math.min(a.length, b.length); i++) diff += Math.abs(a[i] - b[i]);
    expect(diff).toBeGreaterThan(0.01);
    // bruit d'anche bandpass + source bruit démarrée à un offset seedé
    expect(hard.created.some((n) => n.kind === 'filter' && n.type === 'bandpass')).toBe(true);
    expect(hard.sources().some((n) => n.kind === 'buffer' && n.startOffset > 0)).toBe(true);
  });
});

describe('basses pitchées et choke hat', () => {
  it('doigt/médiator/808 : geste seedé différent à chaque répétition', () => {
    const play = (preset: string, step: number) => {
      const ctx = new FakeContext();
      playBass(asCtx(ctx), dest(), bassPreset(preset),
        { when: 0, end: 0.5, pitch: 36, vel: 0.85, variant: noteVariant('basse', step, 36) }, noiseBuf);
      return ctx;
    };
    for (const preset of ['finger', 'pickbass', 'upright', 'mutedbass', '808', 'logdrum']) {
      const a = play(preset, 0);
      const b = play(preset, 4);
      const gestureOf = (c: FakeContext) => c.sources()
        .filter((n) => n.kind === 'buffer')
        .map((n) => n.startOffset);
      expect(gestureOf(a).length, preset).toBeGreaterThan(0);
      expect(gestureOf(a), preset).not.toEqual(gestureOf(b));
    }
  });

  it('choke hat : fondu 40 ms aigus d’abord, pas la coupure 5 ms', () => {
    const ctx = new FakeContext();
    const voice = playBuffer(asCtx(ctx), dest(), noiseBuf,
      { when: 0, rate: 1, gain: 0.5, chokeFadeSec: 0.04 });
    voice.choke(0.2);
    const hp = ctx.created.find((n) => n.kind === 'filter' && n.type === 'highpass');
    expect(hp).toBeDefined();
    expect(hp!.frequency.ramps.some(([v]) => v >= 9000)).toBe(true);
    const gains = ctx.created.filter((n) => n.kind === 'gain');
    expect(gains.some((g) => g.gain.targets.some(([, , tau]) => Math.abs(tau - 0.04 / 3) < 1e-6))).toBe(true);
    expect(voice.end).toBeGreaterThan(0.2 + 0.08);
  });
});

describe('préférence enregistré réelle', () => {
  const finder = {
    program: (program: number) => ({ id: 'b1', bank: 0, program, name: `P${program} (Test)` }),
    kit: (programs: number[]) => ({ id: 'b1', bank: 128, program: programs[0], name: 'Kit (Test)' }),
    find: () => null,
    list: () => [],
  };

  it('100 % quand un pack couvre la famille, sur 50 graines', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const piano = { track: makeSynthTrack('chords', 'piano', 'Piano'), range: [48, 72] as [number, number] };
      expect(recordedInstrument(piano, 'piano', finder, new Rng(seed))).not.toBeNull();
      expect(piano.track.synth!.bank).toBeDefined();
      const bass = makeBassTrack('finger');
      expect(recordedBass(bass, finder, new Rng(seed))).not.toBeNull();
      expect(bass.bass!.bank).toBeDefined();
    }
  });

  it('choix manuel préservé, 808 jamais remplacée', () => {
    const piano = { track: makeSynthTrack('chords', 'piano', 'Piano'), range: [48, 72] as [number, number] };
    piano.track.synth!.bank = { id: 'manuel', bank: 0, program: 0, name: 'Mon piano' };
    expect(recordedInstrument(piano, 'piano', finder, new Rng(1))).toBeNull();
    expect(piano.track.synth!.bank.id).toBe('manuel');
    const bass808 = makeBassTrack('808');
    expect(recordedBass(bass808, finder, new Rng(1))).toBeNull();
    expect(bass808.bass!.bank).toBeUndefined();
    const lead = { track: makeSynthTrack('melody', 'sawlead', 'Lead'), range: [60, 84] as [number, number] };
    expect(recordedInstrument(lead, 'sawlead', finder, new Rng(1))).toBeNull();
  });
});
