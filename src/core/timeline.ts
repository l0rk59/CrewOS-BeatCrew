// Turns patterns and sections into timed note events. Shared by live
// playback, offline rendering and MIDI export, so they always agree.

import type { Note, Pattern, Project, Section, Track } from './types';
import { audibleTracks, sectionSteps, stablePatternKey, stableTrackKey, stepSeconds } from './project';
import { resolveClipSegments, type ClipSegment } from './audio-track';
import { hash01 } from './util';

export type PlayMode = 'pattern' | 'song';

/**
 * Variation boucle à boucle (« vécu réel », corrélée en v4) : une
 * boucle rejouée à l'identique sonne comme une machine, pas comme des
 * musiciens — mais un jitter indépendant note à note sonne comme du
 * hasard, pas comme un jeu. À partir de la 2e boucle, chaque piste
 * reçoit donc une dérive lente propre à la boucle (phase déterministe
 * par pattern/piste/boucle) : le placement glisse en sinus sur la
 * boucle, la dynamique suit le même arc et répond au placement
 * (devant = un cheveu plus porté), plus un micro-jitter résiduel.
 * Bornes inchangées : vélocité ±6 %, placement ±0,014 pas, notes
 * fantômes des couches légères parfois sautées. Déterministe (même
 * projet = même lecture, live = render = MIDI, notes en slide
 * comprises). Le premier temps kick/basse et la première boucle
 * restent intacts : c'est l'ancre.
 */
export const LOOP_VEL_MAX = 0.1;
export const LOOP_OFFSET_MAX = 0.032;

const loopHash = hash01;

export function loopVariation(
  pattern: Pattern, track: Track, loop: number, index: number, note: Note,
  // v12 : clés stables (stableTrackKey/stablePatternKey) — les ids sont
  // des uids aléatoires recréés à chaque génération, les hasher rendait
  // l'humanisation différente à graine égale. Défaut : identité musicale
  // sans rang (appelants hors projet, tests).
  keys?: { track: string; pattern: string },
): { vel: number; offset: number; drop: boolean } {
  if (loop < 1) return { vel: note.vel, offset: 0, drop: false };
  const trackKey = keys?.track ?? `${track.role}|${track.kind}`;
  const patternKey = keys?.pattern ?? `${pattern.part ?? ''}|${pattern.name}|${pattern.length}`;
  const r1 = loopHash(`${patternKey}|${trackKey}|${loop}|${index}|${note.pitch}|${note.step}`);
  const r2 = loopHash(`${trackKey}|${loop}|${index}|${note.step}|vel`);
  const anchor = Math.round(note.step) % 16 === 0 && (track.role === 'kick' || track.role === 'bass');
  const ghost = ['hat', 'openhat', 'perc', 'counter', 'arp'].includes(track.role) && note.vel < 0.45;
  // Dérive corrélée de la boucle : une phase par piste et par boucle,
  // un arc complet sur la longueur du pattern.
  const phase = loopHash(`${patternKey}|${trackKey}|${loop}|drift`) * Math.PI * 2;
  const arc = Math.sin(phase + (note.step / Math.max(16, pattern.length)) * Math.PI * 2);
  // Arc positif = segment porté : un cheveu devant ET plus dynamique
  // (signe opposé placement/dynamique, corrélation négative mesurée).
  const offset = anchor
    ? 0
    : Math.max(-LOOP_OFFSET_MAX, Math.min(LOOP_OFFSET_MAX, -arc * 0.02 + (r1 - 0.5) * 0.016));
  // Dynamique : même arc (la boucle respire d'un bloc), réponse au
  // placement, résidu indépendant réduit de moitié.
  const velFactor = Math.max(
    1 - LOOP_VEL_MAX,
    Math.min(1 + LOOP_VEL_MAX, 1 + arc * 0.05 - offset * 1.6 + (r2 - 0.5) * 0.05),
  );
  return {
    vel: Math.max(0.03, Math.min(1, note.vel * velFactor)),
    offset,
    drop: loop >= 2 && ghost && r1 < 0.12,
  };
}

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
    if (!include.has(track.id) || muted.has(track.id) || track.frozen || track.kind === 'audio') continue;
    const notes = pattern.notes[track.id];
    if (!notes || notes.length === 0) continue;
    const chains = !flat && usesChains(track) ? chainInfo(notes) : null;
    const keys = { track: stableTrackKey(project, track), pattern: stablePatternKey(project, pattern) };
    const list = chains ? chains.sorted : notes;
    // Index stable de chaque note pour la variation de boucle des
    // notes en slide (même variation qu'en export plat/MIDI).
    const indexOf = chains ? new Map(list.map((n, i) => [n, i] as const)) : null;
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
        const variation = loopVariation(pattern, track, k, i, n, keys);
        if (variation.drop) continue;
        const start = offset + k * L + swingStep(n.step, project.swing, project.swingUnit) + variation.offset;
        const endLocal = Math.min(local + n.len, limit);
        const ev: TimelineEvent = {
          track,
          step: start,
          end: offset + endLocal + (swingStep(n.step, project.swing, project.swingUnit) - n.step) + variation.offset,
          pitch: n.pitch,
          vel: fade && Number.isFinite(limit) ? variation.vel * Math.max(0, 1 - local / limit) ** 0.8 : variation.vel,
          ...(n.cents ? { cents: n.cents } : {}),
          ...(n.ornament ? { ornament: n.ornament } : {}),
        };
        const follow = chains?.heads.get(i);
        if (follow) {
          ev.chain = follow
            .filter((f) => f.step >= 0 && f.step < L && k * L + f.step < limit)
            .flatMap((f) => {
              // Même variation de boucle qu'en plat : avant, la note en
              // slide gardait vélocité/placement bruts en lecture alors
              // que le MIDI exporté la variait (live ≠ MIDI).
              const v = loopVariation(pattern, track, k, indexOf?.get(f) ?? i, f, keys);
              if (v.drop) return [];
              return [{
                step: offset + k * L + swingStep(f.step, project.swing, project.swingUnit) + v.offset,
                end: offset + Math.min(k * L + f.step + f.len, limit) + v.offset,
                pitch: f.pitch,
                vel: v.vel,
                ...(f.cents ? { cents: f.cents } : {}),
              }];
            });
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

export interface AudioCollectOptions {
  mode: PlayMode;
  patternId?: string;
  from: number;
  to: number;
  tracks?: Set<string>;
}

/**
 * Segments audio/voix (+ gel) qui chevauchent [from, to), en coordonnées
 * absolues de la fenêtre demandée. Morceau : clips absolus, coupés aux
 * frontières de sections où la piste est mutée. Pattern : les clips du
 * pattern (début < longueur) se répètent à chaque boucle.
 */
export function collectAudioSegments(project: Project, opts: AudioCollectOptions): ClipSegment[] {
  const include = opts.tracks ?? audibleTracks(project);
  const stepSec = stepSeconds(project.bpm);
  const out: ClipSegment[] = [];
  const overlaps = (seg: ClipSegment) => seg.startStep < opts.to && seg.startStep + seg.lenSteps > opts.from;
  for (const track of project.tracks) {
    if (!include.has(track.id)) continue;
    if (track.kind !== 'audio' && !track.frozen) continue;
    const segments = resolveClipSegments(track, stepSec);
    if (opts.mode === 'pattern') {
      const pattern = project.patterns.find((p) => p.id === opts.patternId) ?? project.patterns[0];
      const L = Math.max(1, pattern?.length ?? 16);
      for (const seg of segments) {
        if (seg.startStep >= L) continue;
        const firstLoop = Math.floor((opts.from - (seg.startStep + seg.lenSteps)) / L);
        for (let k = Math.max(0, firstLoop); k * L + seg.startStep < opts.to; k++) {
          const shifted = { ...seg, startStep: seg.startStep + k * L };
          if (overlaps(shifted)) out.push(shifted);
        }
      }
    } else {
      const spans = sectionSpans(project);
      for (const seg of segments) {
        if (!overlaps(seg)) continue;
        // couper aux sections mutées pour cette piste
        let pieces: Array<[number, number]> = [[seg.startStep, seg.startStep + seg.lenSteps]];
        for (const span of spans) {
          if (!span.section.muted.includes(track.id)) continue;
          const next: Array<[number, number]> = [];
          for (const [a, b] of pieces) {
            if (span.end <= a || span.start >= b) { next.push([a, b]); continue; }
            if (span.start > a) next.push([a, span.start]);
            if (span.end < b) next.push([span.end, b]);
          }
          pieces = next;
        }
        for (const [a, b] of pieces) {
          if (b <= a) continue;
          out.push({
            ...seg, startStep: a, lenSteps: b - a,
            offsetSec: seg.offsetSec + (a - seg.startStep) * stepSec * seg.rate,
            fadeInSteps: a === seg.startStep ? seg.fadeInSteps : 0.5,
            fadeOutSteps: b === seg.startStep + seg.lenSteps ? seg.fadeOutSteps : 0.5,
          });
        }
      }
    }
  }
  return out.sort((a, b) => a.startStep - b.startStep);
}
