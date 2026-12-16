// Turns patterns and sections into timed note events. Shared by live
// playback, offline rendering and MIDI export, so they always agree.

import type { Note, Pattern, Project, Section, Track } from './types';
import { audibleTracks, sectionSteps } from './project';

export type PlayMode = 'pattern' | 'song';

export interface ChainNote {
  step: number;
  end: number;
  pitch: number;
  vel: number;
  cents?: number;
}

export interface TimelineEvent {
  track: Track;
  /** absolute start, in steps, swing applied */
  step: number;
  /** absolute end, in steps */
  end: number;
  pitch: number;
  vel: number;
  /** microtonal detune in cents, carried to playback/render/MIDI bend */
  cents?: number;
  ornament?: string;
  /** following notes reached by sliding (bass, mono synths) */
  chain?: ChainNote[];
}

export interface SectionSpan {
  section: Section;
  index: number;
  start: number;
  end: number;
}

/**
 * MPC swing: 50 = straight, 66 = triplet feel, 75 = maximum. `unit` is the
 * swung note value in sixteenths: 1 swings sixteenths, 2 swings eighths
 * (the sixteenths in between follow proportionally).
 */
export function swingStep(step: number, swing: number, unit = 1): number {
  const s = Math.max(0, Math.min(0.5, (swing - 50) / 50));
  if (s === 0) return step;
  const u = unit === 2 ? 2 : 1;
  const span = 2 * u;
  const pair = Math.floor(step / span) * span;
  const p = (step - pair) / u;
  const warped = p < 1 ? p * (1 + s) : 1 + s + (p - 1) * (1 - s);
  return pair + warped * u;
}

export function sectionSpans(project: Project): SectionSpan[] {
  const out: SectionSpan[] = [];
  let pos = 0;
  project.sections.forEach((section, index) => {
    const len = sectionSteps(section, project.patterns.find((p) => p.id === section.patternId));
    out.push({ section, index, start: pos, end: pos + len });
    pos += len;
  });
  return out;
}

interface ChainInfo {
  /** index of notes that are continued by a slide */
  heads: Map<number, Note[]>;
  continuation: Set<number>;
  sorted: Note[];
}

const chainCache = new WeakMap<Note[], ChainInfo>();

/** A note with slide=true glides from the previous one when they touch. */
export function chainInfo(notes: Note[]): ChainInfo {
  let info = chainCache.get(notes);
  if (info) return info;
  const sorted = [...notes].sort((a, b) => a.step - b.step || b.pitch - a.pitch);
  const heads = new Map<number, Note[]>();
  const continuation = new Set<number>();
  let head = -1;
  for (let i = 0; i < sorted.length; i++) {
    const n = sorted[i];
    const prev = sorted[i - 1];
    const touches = prev && prev.step + prev.len >= n.step - 0.51 && n.step > prev.step;
    if (n.slide && prev && touches) {
      if (head < 0) head = i - 1;
      continuation.add(i);
      const list = heads.get(head) ?? [];
      list.push(n);
      heads.set(head, list);
    } else {
      head = -1;
    }
  }
  info = { heads, continuation, sorted };
  chainCache.set(notes, info);
  return info;
}

function usesChains(track: Track): boolean {
  return track.kind === 'bass' || (track.kind === 'synth' && !!track.synth?.mono);
}

export interface CollectOptions {
  mode: PlayMode;
  patternId?: string;
  from: number;
  to: number;
  /** tracks to include; defaults to the ones heard (mute / solo) */
  tracks?: Set<string>;
  /** every note as its own event, slides included (MIDI export) */
  flat?: boolean;
}

function emitPattern(
  project: Project,
  pattern: Pattern,
  offset: number,
  localFrom: number,
  localTo: number,
  limit: number,
  include: Set<string>,
  muted: Set<string>,
  dropFrom: number,
  flat: boolean,
  out: TimelineEvent[],
  fade = false,
): void {
  const L = pattern.length;
  if (L <= 0) return;
  for (const track of project.tracks) {
    if (!include.has(track.id) || muted.has(track.id)) continue;
    const notes = pattern.notes[track.id];
    if (!notes || notes.length === 0) continue;
    const chains = !flat && usesChains(track) ? chainInfo(notes) : null;
    const list = chains ? chains.sorted : notes;
    for (let k = Math.floor(localFrom / L); k * L < localTo; k++) {
      for (let i = 0; i < list.length; i++) {
        const n = list[i];
        // Une note hors de la longueur du pattern (pattern raccourci après
        // écriture, projet importé) ne sonne nulle part : avant, elle était
        // inaudible en lecture bouclée mais jouée à l'export multi-boucles
        // et en MIDI. Elle reste dans le projet — rallonger le pattern la
        // fait revenir — mais live et export disent la même chose.
        if (n.step < 0 || n.step >= L) continue;
        const local = k * L + n.step;
        if (local < localFrom || local >= localTo || local >= limit) continue;
        if (local >= dropFrom && track.role !== 'fx') continue;
        if (chains?.continuation.has(i)) continue;
        const start = offset + k * L + swingStep(n.step, project.swing, project.swingUnit);
        const endLocal = Math.min(local + n.len, limit);
        const ev: TimelineEvent = {
          track,
          step: start,
          end: offset + endLocal + (swingStep(n.step, project.swing, project.swingUnit) - n.step),
          pitch: n.pitch,
          vel: fade && Number.isFinite(limit) ? n.vel * Math.max(0, 1 - local / limit) ** 0.8 : n.vel,
          ...(n.cents ? { cents: n.cents } : {}),
          ...(n.ornament ? { ornament: n.ornament } : {}),
        };
        const follow = chains?.heads.get(i);
        if (follow) {
          ev.chain = follow
            .filter((f) => f.step >= 0 && f.step < L && k * L + f.step < limit)
            .map((f) => ({
              step: offset + k * L + swingStep(f.step, project.swing, project.swingUnit),
              end: offset + Math.min(k * L + f.step + f.len, limit),
              pitch: f.pitch,
              vel: f.vel,
              ...(f.cents ? { cents: f.cents } : {}),
            }));
          if (ev.chain.length) ev.end = ev.chain[ev.chain.length - 1].end;
        }
        out.push(ev);
      }
    }
  }
}

export function collectEvents(project: Project, opts: CollectOptions): TimelineEvent[] {
  const include = opts.tracks ?? audibleTracks(project);
  const out: TimelineEvent[] = [];
  const flat = !!opts.flat;
  if (opts.mode === 'pattern') {
    const pattern = project.patterns.find((p) => p.id === opts.patternId) ?? project.patterns[0];
    if (!pattern) return out;
    emitPattern(project, pattern, 0, opts.from, opts.to, Infinity, include, new Set(), Infinity, flat, out);
  } else {
    for (const span of sectionSpans(project)) {
      if (span.end <= opts.from || span.start >= opts.to) continue;
      const pattern = project.patterns.find((p) => p.id === span.section.patternId);
      if (!pattern) continue;
      const len = span.end - span.start;
      const localFrom = Math.max(0, opts.from - span.start);
      const localTo = Math.min(len, opts.to - span.start);
      const dropFrom = span.section.fx.dropLastBeat ? len - 4 : Infinity;
      emitPattern(project, pattern, span.start, localFrom, localTo, len, include, new Set(span.section.muted), dropFrom, flat, out, !!span.section.fx.fadeOut);
    }
  }
  out.sort((a, b) => a.step - b.step);
  return out;
}

/** Total length to play, in steps. */
export function playLength(project: Project, mode: PlayMode, patternId?: string): number {
  if (mode === 'pattern') {
    const p = project.patterns.find((x) => x.id === patternId) ?? project.patterns[0];
    return p?.length ?? 16;
  }
  return sectionSpans(project).reduce((m, s) => Math.max(m, s.end), 0) || 16;
}
