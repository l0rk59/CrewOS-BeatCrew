// The live audio engine: one AudioContext, a look-ahead scheduler that reads
// the current project on every tick (edits are heard on the next loop),
// pads and keyboard previews, metronome and level meters.

import type { AudioData, Project, Track } from '../../core/types';
import { stepSeconds } from '../../core/project';
import { collectEvents, playLength, type PlayMode } from '../../core/timeline';
import { BufferCache, toAudioBuffer, warmInstruments } from './buffers';
import { MixGraph, peakLevel } from './graph';
import { Scheduler } from './scheduler';
import { disconnectWhenEnded, playBuffer, type Voice } from './voices';
import { GenerationGate, resyncStep } from './transport';
import { banks } from '../banks';

type Listener = () => void;

const LOOKAHEAD = 0.14;
const TICK_MS = 25;

export class AudioEngine {
  ctx: AudioContext | null = null;
  graph: MixGraph | null = null;
  private cache: BufferCache | null = null;
  private scheduler: Scheduler | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** every play()/stop() bumps this; a start whose token went stale abandons */
  private gate = new GenerationGate();
  /** the token of the start currently warming up, if any */
  private startingToken: number | null = null;
  private getProject: () => Project = () => {
    throw new Error('engine not bound');
  };
  private listeners = new Set<Listener>();

  playing = false;
  mode: PlayMode = 'pattern';
  patternId: string | undefined;
  metronome = false;

  private anchorTime = 0;
  private anchorStep = 0;
  private bpm = 120;
  private nextStep = 0;
  private loopLen = 64;
  private meterBuf = new Float32Array(512);
  private previewVoice: Voice | null = null;
  private streamDest: MediaStreamAudioDestinationNode | null = null;
  /** count-in clicks already scheduled, so stop() can silence the rest */
  private countInNodes: OscillatorNode[] = [];
  /** the next automation window is the first since playback started */
  private autoFresh = true;

  bind(getProject: () => Project): void {
    this.getProject = getProject;
  }

  /** Creates the context (must follow a user gesture on mobile). */
  async ensure(): Promise<AudioContext> {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor({ latencyHint: 'interactive' });
      this.graph = new MixGraph(this.ctx);
      this.cache = new BufferCache(this.ctx);
      this.scheduler = new Scheduler(this.ctx, this.graph, this.cache);
      this.graph.sync(this.getProject(), { immediate: true });
    }
    // inserts gate/de-esser/restauration/pitch-formant prêts avant le premier
    // son (rapide si déjà chargé ou si le projet n'en utilise pas)
    await this.graph!.preparePlugins(this.getProject());
    if (this.ctx.state !== 'running') await this.ctx.resume();
    return this.ctx;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  /** Applies mixer / FX changes of the project. */
  sync(project: Project): void {
    if (!this.graph || !this.ctx) return;
    this.graph.sync(project);
    if (this.playing && project.bpm !== this.bpm) {
      // keep the beat where it is: re-anchor at the next unscheduled step
      const oldStep = stepSeconds(this.bpm);
      this.anchorTime = this.anchorTime + (this.nextStep - this.anchorStep) * oldStep;
      this.anchorStep = this.nextStep;
      this.bpm = project.bpm;
    }
    if (this.playing) this.loopLen = playLength(project, this.mode, this.patternId);
  }

  /** True while a play() is still warming up (context, banks) and has not started yet. */
  get starting(): boolean {
    return this.startingToken !== null;
  }

  /**
   * Starts playback; `countIn` bars of metronome clicks first (live recording).
   * Concurrent starts cannot pile up: each play() takes a generation token,
   * a newer play() or a stop() invalidates it, and a stale start abandons
   * after its current await instead of posing a second timer. The previous
   * playback keeps running during warm-up and is only torn down once the
   * new one is ready, so a failed start leaves it untouched.
   */
  async play(mode: PlayMode, patternId: string | undefined, fromStep = 0, countIn = 0): Promise<void> {
    const token = this.gate.begin();
    this.startingToken = token;
    try {
      const ctx = await this.ensure();
      if (!this.gate.isCurrent(token)) return;
      const project = this.getProject();
      this.graph!.sync(project, { immediate: true });
      // the notes of the modelled instruments are rendered before the first beat (once, then cached),
      // the samples of the SoundFont banks decoded
      warmInstruments(project);
      await banks.warm(project);
      await this.graph!.preparePlugins(project);
      if (!this.gate.isCurrent(token)) return;
      this.graph!.sync(project, { immediate: true });
      // no await past this point: the swap below cannot be interleaved
      this.teardown();
      this.mode = mode;
      this.patternId = patternId;
      this.bpm = project.bpm;
      this.loopLen = playLength(project, mode, patternId);
      const lead = countIn > 0 ? countIn * 16 * stepSeconds(project.bpm) : 0;
      if (lead > 0) this.countInClicks(ctx.currentTime + 0.06, countIn * 4, 4 * stepSeconds(project.bpm));
      this.anchorTime = ctx.currentTime + 0.06 + lead;
      this.anchorStep = fromStep;
      this.nextStep = fromStep;
      this.autoFresh = true;
      this.playing = true;
      this.graph!.master.startVinyl(this.anchorTime);
      this.tick();
      if (this.timer) clearInterval(this.timer);
      this.timer = setInterval(() => this.tick(), TICK_MS);
      this.emit();
    } finally {
      if (this.startingToken === token) this.startingToken = null;
    }
  }

  stop(): void {
    // invalidate any start still warming up: it must not begin after this
    this.gate.invalidate();
    this.startingToken = null;
    this.teardown();
    this.emit();
  }

  /** Clears the timer and silences the voices, without touching the gate. */
  private teardown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.ctx && this.scheduler) {
      const t = this.ctx.currentTime;
      this.scheduler.stopAll(t);
      // l'écoute d'un sample dans l'éditeur se coupe aussi (audit R9)
      this.stopPreview();
      this.graph?.master.stopVinyl(t);
      for (const o of this.countInNodes) {
        try {
          o.stop(t);
        } catch {
          /* already ended */
        }
      }
      this.countInNodes = [];
    }
    this.playing = false;
  }

  /** Current step inside the loop, or -1 when stopped. */
  position(): number {
    if (!this.playing || !this.ctx) return -1;
    const latency = (this.ctx.baseLatency ?? 0) + ((this.ctx as AudioContext & { outputLatency?: number }).outputLatency ?? 0);
    const step = this.anchorStep + (this.ctx.currentTime - latency - this.anchorTime) / stepSeconds(this.bpm);
    if (step < 0) return 0;
    return step % this.loopLen;
  }

  /** Absolute step (not wrapped), for live recording. */
  absolutePosition(): number {
    if (!this.playing || !this.ctx) return -1;
    return this.anchorStep + (this.ctx.currentTime - this.anchorTime) / stepSeconds(this.bpm);
  }

  get loopLength(): number {
    return this.loopLen;
  }

  private stepTime(step: number): number {
    return this.anchorTime + (step - this.anchorStep) * stepSeconds(this.bpm);
  }

  private tick(): void {
    const ctx = this.ctx;
    if (!ctx || !this.scheduler || !this.playing) return;
    const project = this.getProject();
    if (project.bpm !== this.bpm) this.sync(project);
    const stepSec = stepSeconds(this.bpm);
    // back from the background, the timer may have been throttled for far
    // longer than the lookahead: skip the missed steps and resume on the
    // grid instead of clamping hundreds of past notes to "now"
    const resumed = resyncStep({
      now: ctx.currentTime,
      anchorTime: this.anchorTime,
      anchorStep: this.anchorStep,
      nextStep: this.nextStep,
      stepSec,
      lookahead: LOOKAHEAD,
    });
    if (resumed !== null) {
      this.nextStep = resumed;
      // the automation windows in between were never scheduled: start fresh
      this.autoFresh = true;
    }
    const untilStep = this.anchorStep + (ctx.currentTime + LOOKAHEAD - this.anchorTime) / stepSec;
    if (untilStep <= this.nextStep) return;
    const L = Math.max(1, this.loopLen);
    let a = this.nextStep;
    while (a < untilStep) {
      const iter = Math.floor(a / L);
      const loopStart = iter * L;
      const b = Math.min(untilStep, loopStart + L);
      const localFrom = a - loopStart;
      const localTo = b - loopStart;
      const events = collectEvents(project, { mode: this.mode, patternId: this.patternId, from: localFrom, to: localTo });
      const toTime = (s: number) => this.stepTime(loopStart + s);
      this.scheduler.schedule(project, events, toTime);
      this.scheduler.scheduleSections(project, this.mode, localFrom, localTo, toTime);
      this.scheduler.scheduleAutomation(project, this.mode, this.patternId, localFrom, localTo, toTime, this.autoFresh);
      this.autoFresh = false;
      if (this.metronome) this.clicks(localFrom, localTo, toTime);
      a = b;
    }
    this.nextStep = untilStep;
  }

  /** The count-in: one click per beat, the first of each bar higher. */
  private countInClicks(t0: number, beats: number, beatSec: number): void {
    const ctx = this.ctx!;
    for (let b = 0; b < beats; b++) {
      const t = t0 + b * beatSec;
      const o = ctx.createOscillator();
      o.frequency.value = b % 4 === 0 ? 1600 : 1100;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.3, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.06);
      disconnectWhenEnded([o], [o, g]);
      this.countInNodes.push(o);
    }
  }

  /** True while the count-in plays (nothing is recorded yet). */
  countingIn(): boolean {
    return this.playing && !!this.ctx && this.ctx.currentTime < this.anchorTime;
  }

  private clicks(from: number, to: number, toTime: (s: number) => number): void {
    const ctx = this.ctx!;
    for (let s = Math.ceil(from / 4) * 4; s < to; s += 4) {
      const t = Math.max(ctx.currentTime, toTime(s));
      const o = ctx.createOscillator();
      o.frequency.value = s % 16 === 0 ? 1600 : 1100;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.25, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.06);
      disconnectWhenEnded([o], [o, g]);
    }
  }

  /** Plays one note of a track now (pads, piano roll, step entry). */
  async preview(track: Track, pitch: number, vel = 0.9, seconds = 0.4): Promise<Voice | null> {
    const ctx = await this.ensure();
    const project = this.getProject();
    this.graph!.sync(project);
    if ((track.kind === 'synth' && track.synth?.bank) || (track.kind === 'drum' && track.drum?.bank)) await banks.warm(project, { trackId: track.id, pitch, vel });
    const when = ctx.currentTime + 0.005;
    return this.scheduler!.playNote(project, track, pitch, vel, when, when + seconds);
  }

  /** Auditions raw audio (sample editor), from offset for duration seconds. */
  async previewAudio(data: AudioData, offset = 0, duration?: number): Promise<void> {
    const ctx = await this.ensure();
    this.stopPreview();
    const buf = toAudioBuffer(ctx, data);
    const when = ctx.currentTime + 0.01;
    this.previewVoice = playBuffer(ctx, this.graph!.master.input, buf, {
      when,
      rate: 1,
      gain: 0.9,
      offset,
      endAt: duration !== undefined ? when + duration : undefined,
      release: 0.01,
    });
  }

  stopPreview(): void {
    if (this.previewVoice && this.ctx) this.previewVoice.choke(this.ctx.currentTime);
    this.previewVoice = null;
  }

  /**
   * Peak level of one track (0..1) for its meter. Unitaire à dessein
   * (audit P1) : l'ancien levels() relisait l'analyseur de toutes les
   * pistes et construisait une Map à chaque appel, et chaque strip
   * l'appelait à chaque frame — O(N²) pour N mètres.
   */
  level(trackId: string): number {
    const strip = this.graph?.strips.get(trackId);
    return strip ? strip.level(this.meterBuf) : 0;
  }

  masterLevel(): number {
    if (!this.graph) return 0;
    this.graph.master.analyser.getFloatTimeDomainData(this.meterBuf);
    return peakLevel(this.meterBuf);
  }

  /**
   * A stream of the master output (resampling to the microphone recorder).
   * One destination is created and reused: connecting a fresh one on every
   * call would leave them all wired to the master for the whole session.
   * If a consumer ended the tracks, the next call rewires a fresh one.
   */
  masterStream(): MediaStream | null {
    if (!this.ctx || !this.graph) return null;
    if (this.streamDest && this.streamDest.stream.getAudioTracks().some((t) => t.readyState === 'ended')) {
      this.graph.master.output.disconnect(this.streamDest);
      this.streamDest = null;
    }
    if (!this.streamDest) {
      this.streamDest = this.ctx.createMediaStreamDestination();
      this.graph.master.output.connect(this.streamDest);
    }
    return this.streamDest.stream;
  }
}

export const engine = new AudioEngine();
