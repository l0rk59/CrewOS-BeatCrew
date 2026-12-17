// Offline rendering: exports (WAV, stems), resampling, and the ears of the
// agents (the mix and mastering engineers listen to renders).

import type { AudioData, Project, Track } from '../../core/types';
import { collectAudioSegments, collectEvents, playLength, type PlayMode } from '../../core/timeline';
import { stepToSeconds } from '../../core/tempo-map';
import { BufferCache, fromAudioBuffer, warmInstruments } from './buffers';
import { MixGraph } from './graph';
import { Scheduler } from './scheduler';
import { banks } from '../banks';
import { stemGroupsOf, type StemGroup } from '../stem-groups';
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
  /**
   * Avertissement de rendu à montrer à l'utilisateur (export sans inserts
   * worklet…). Sans callback, l'avertissement part en console.warn :
   * jamais un export dégradé en silence.
   */
  onWarning?: (message: string) => void;
}

/** Export rendu sans les inserts AudioWorklet : dit explicitement, jamais sec en silence. */
export const EXPORT_WITHOUT_WORKLET_INSERTS_WARNING =
  '⚠️ Export sans inserts worklet : le navigateur n’a pas pu charger le worklet d’inserts, '
  + 'gate/de-esser/restauration/pitch-formant sonnent secs dans ce fichier (le reste de la chaîne est exporté normalement).';

export function canRender(): boolean {
  return typeof OfflineAudioContext !== 'undefined';
}

export async function renderProject(project: Project, opts: RenderOptions): Promise<AudioData> {
  const sr = opts.sampleRate ?? 44100;
  if (!Number.isFinite(sr) || sr < 8000 || sr > 192000) throw new Error(`Rendu impossible : fréquence ${sr} Hz invalide.`);
  if (!Number.isFinite(project.bpm) || project.bpm < 20 || project.bpm > 400) throw new Error('Rendu impossible : tempo du projet invalide.');
  const base = playLength(project, opts.mode, opts.patternId);
  const total = opts.mode === 'pattern' ? base * Math.max(1, opts.loops ?? 1) : base;
  const from = Math.max(0, opts.fromStep ?? 0);
  const to = Math.min(total, opts.toStep ?? total);
  const tail = opts.tail ?? 2;
  // carte tempo intégrée (pattern bouclé : la carte se répète par boucle)
  const absSec = (step: number) => {
    if (opts.mode === 'song') return stepToSeconds(project, step);
    const loops = Math.floor(step / Math.max(1, base));
    return loops * stepToSeconds(project, base) + stepToSeconds(project, step - loops * base);
  };
  const seconds = Math.max(0.1, absSec(to) - absSec(from) + tail);
  if (!Number.isFinite(seconds) || seconds > 1800) {
    throw new Error(`Rendu trop long (${Math.round(seconds / 60)} min, maximum 30 min) : raccourcis le morceau ou exporte par sections.`);
  }
  const length = Math.ceil(seconds * sr);
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate: sr });
  const graph = new MixGraph(ctx);
  // inserts AudioWorklet chargés avant le rendu : l'export entend la même
  // chaîne que le live. Si le navigateur refuse (preparePlugins=false),
  // le rendu continue en sec MAIS l'avertissement remonte à l'UI.
  const pluginsReady = await graph.preparePlugins(project);
  if (!pluginsReady) {
    if (opts.onWarning) opts.onWarning(EXPORT_WITHOUT_WORKLET_INSERTS_WARNING);
    else console.warn(EXPORT_WITHOUT_WORKLET_INSERTS_WARNING);
  }
  graph.sync(project, { immediate: true, audible: opts.tracks, neutralMaster: opts.neutralMaster, onlyAudible: true });
  // modelled instruments: every note rendered before the clock starts; bank samples decoded
  warmInstruments(project);
  await banks.warm(project);
  const scheduler = new Scheduler(ctx, graph, new BufferCache(ctx, opts.samples));
  const start = 0.005;
  const toTime = (s: number) => start + (absSec(s) - absSec(from));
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
  // clips audio/voix/gel : planifiés en une fois (sources longues, peu
  // nombreuses), chevauchement du début de plage inclus (offset avancé)
  const clipSegs = collectAudioSegments(project, {
    mode: opts.mode, patternId: opts.patternId, from, to, tracks: opts.tracks,
  });
  if (clipSegs.length) scheduler.scheduleClips(project, clipSegs, from, toTime);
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
  const withNotes = project.tracks.filter((t) => relevant.some((p) => (p.notes[t.id]?.length ?? 0) > 0)
    || (t.kind === 'audio' && (t.audio?.clips.length ?? 0) > 0) || !!t.frozen);
  const out: Stem[] = [];
  let i = 0;
  let warned = false;
  for (const track of withNotes) {
    onProgress?.(i, withNotes.length);
    const audio = await renderProject(project, {
      ...opts, tracks: new Set([track.id]), neutralMaster: true,
      // Un seul avertissement pour tout le lot de stems, pas un par piste.
      onWarning: (message) => {
        if (warned) return;
        warned = true;
        if (opts.onWarning) opts.onWarning(message);
        else console.warn(message);
      },
    });
    out.push({ track, audio });
    i++;
  }
  onProgress?.(withNotes.length, withNotes.length);
  return out;
}

export interface StemGroupRender {
  group: StemGroup;
  audio: AudioData;
}

/**
 * Stems par famille (batterie, basse, musique, voix/samples, FX) :
 * un rendu réel par groupe, mix de pistes inclus, master neutre —
 * même honnêteté que les stems piste par piste.
 */
export async function renderStemGroups(
  project: Project,
  opts: Omit<RenderOptions, 'tracks' | 'neutralMaster'>,
  onProgress?: (done: number, total: number) => void,
): Promise<StemGroupRender[]> {
  const groups = stemGroupsOf(project);
  const out: StemGroupRender[] = [];
  let warned = false;
  for (let i = 0; i < groups.length; i++) {
    onProgress?.(i, groups.length);
    const audio = await renderProject(project, {
      ...opts, tracks: new Set(groups[i].trackIds), neutralMaster: true,
      onWarning: (message) => {
        if (warned) return;
        warned = true;
        if (opts.onWarning) opts.onWarning(message);
        else console.warn(message);
      },
    });
    out.push({ group: groups[i], audio });
  }
  onProgress?.(groups.length, groups.length);
  return out;
}
