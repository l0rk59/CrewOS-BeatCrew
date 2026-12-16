// Offline rendering: exports (WAV, stems), resampling, and the ears of the
// agents (the mix and mastering engineers listen to renders).

import type { AudioData, Project, Track } from '../../core/types';
import { stepSeconds } from '../../core/project';
import { collectEvents, playLength, type PlayMode } from '../../core/timeline';
import { BufferCache, fromAudioBuffer, warmInstruments } from './buffers';
import { MixGraph } from './graph';
import { Scheduler } from './scheduler';
import { banks } from '../banks';
import type { SampleStore } from '../samples';

export interface RenderOptions {
  mode: PlayMode;
  patternId?: string;
  /** pattern mode: how many times to play the pattern */
  loops?: number;
  /** only these tracks (stems); mute/solo ignored when set */
  tracks?: Set<string>;
  sampleRate?: number;
  /** seconds of reverb / delay tail */
  tail?: number;
  /** master processing off (stems) */
  neutralMaster?: boolean;
  /** schedule notes two bars at a time while rendering (default true; false = all at once) */
  progressive?: boolean;
  /** read sample audio from this library instead of the live one (a staged generation) */
  samples?: SampleStore;
  /** limit the render to [fromStep, toStep) */
  fromStep?: number;
  toStep?: number;
}

export function canRender(): boolean {
  return typeof OfflineAudioContext !== 'undefined';
}

export async function renderProject(project: Project, opts: RenderOptions): Promise<AudioData> {
  const sr = opts.sampleRate ?? 44100;
  const base = playLength(project, opts.mode, opts.patternId);
  const total = opts.mode === 'pattern' ? base * Math.max(1, opts.loops ?? 1) : base;
  const from = Math.max(0, opts.fromStep ?? 0);
  const to = Math.min(total, opts.toStep ?? total);
  const stepSec = stepSeconds(project.bpm);
  const tail = opts.tail ?? 2;
  const seconds = Math.max(0.1, (to - from) * stepSec + tail);
  const length = Math.ceil(seconds * sr);
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate: sr });
  const graph = new MixGraph(ctx);
  // inserts AudioWorklet chargés avant le rendu : l'export entend la même
  // chaîne que le live (repli sec documenté si le navigateur refuse)
  await graph.preparePlugins(project);
  graph.sync(project, { immediate: true, audible: opts.tracks, neutralMaster: opts.neutralMaster, onlyAudible: true });
  // modelled instruments: every note rendered before the clock starts; bank samples decoded
  warmInstruments(project);
  await banks.warm(project);
  const scheduler = new Scheduler(ctx, graph, new BufferCache(ctx, opts.samples));
  const start = 0.005;
  const toTime = (s: number) => start + (s - from) * stepSec;
  const events = collectEvents(project, {
    mode: opts.mode,
    patternId: opts.patternId,
    from,
    to,
    tracks: opts.tracks,
  });
  // Notes are scheduled two bars at a time while the render runs: a graph
  // holding every note of a song at once makes the render quadratic.
  const CHUNK = 32;
  const AHEAD = 8;
  let next = 0;
  const scheduleUntil = (limit: number) => {
    const batch: typeof events = [];
    while (next < events.length && events[next].step < limit) batch.push(events[next++]);
    if (batch.length) scheduler.schedule(project, batch, toTime);
  };
  const progressive = opts.progressive !== false && typeof ctx.suspend === 'function' && to - from > CHUNK * 2;
  if (progressive) {
    scheduleUntil(from + CHUNK);
    for (let b = from + CHUNK; b < to; b += CHUNK) {
      const at = toTime(b - AHEAD);
      if (at <= 0.01 || at >= seconds - 0.01) continue;
      const limit = b + CHUNK;
      void ctx.suspend(at).then(() => {
        scheduleUntil(limit);
        void ctx.resume();
      });
    }
  } else {
    scheduleUntil(Infinity);
  }
  scheduler.scheduleSections(project, opts.mode, from, to, toTime);
  scheduler.scheduleAutomation(project, opts.mode, opts.patternId, from, to, toTime, true);
  if (!opts.neutralMaster) graph.master.startVinyl(start);
  const buf = await ctx.startRendering();
  if (progressive) scheduleUntil(Infinity);
  return fromAudioBuffer(buf);
}

export interface Stem {
  track: Track;
  audio: AudioData;
}

/** One file per track that has notes, mixed but without master processing. */
export async function renderStems(
  project: Project,
  opts: Omit<RenderOptions, 'tracks' | 'neutralMaster'>,
  onProgress?: (done: number, total: number) => void,
): Promise<Stem[]> {
  // Pistes réellement entendues dans l'export demandé : avant, une piste
  // avec des notes dans un autre pattern produisait un stem silencieux.
  const relevant = opts.mode === 'pattern'
    ? project.patterns.filter((p) => p.id === (opts.patternId ?? project.patterns[0]?.id))
    : project.patterns.filter((p) => project.sections.some((sec) => sec.patternId === p.id));
  const withNotes = project.tracks.filter((t) => relevant.some((p) => (p.notes[t.id]?.length ?? 0) > 0));
  const out: Stem[] = [];
  let i = 0;
  for (const track of withNotes) {
    onProgress?.(i, withNotes.length);
    const audio = await renderProject(project, { ...opts, tracks: new Set([track.id]), neutralMaster: true });
    out.push({ track, audio });
    i++;
  }
  onProgress?.(withNotes.length, withNotes.length);
  return out;
}
