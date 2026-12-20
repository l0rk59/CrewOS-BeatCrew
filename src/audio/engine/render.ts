// Offline rendering: exports (WAV, stems), resampling, and the ears of the
// agents (the mix and mastering engineers listen to renders).

import type { AudioData, Project, Track } from '../../core/types';
import { audibleTracks } from '../../core/project';
import { collectAudioSegments, collectEvents, playLength, type PlayMode } from '../../core/timeline';
import { stepToSeconds } from '../../core/tempo-map';
import { BufferCache, fromAudioBuffer, warmEvents, warmInstruments } from './buffers';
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
  /**
   * schedule notes two bars at a time while rendering (suspend/resume).
   * Default: only in a browser-like environment (window present —
   * Chromium/WebView/Electron renderer, where offline suspend is
   * reliable). Outside a browser (Node harness), suspend/resume of
   * node-web-audio-api panics intermittently in native code
   * (GenericFailure, uncatchable, reproduced minimal 2026-12-19:
   * 3 suspends on a 14 s render kill the process within a few
   * tries, worse under CPU contention) — notes are scheduled all
   * at once instead. Same notes at same times: identical audio,
   * only node-creation timing differs.
   */
  progressive?: boolean;
  /** read sample audio from this library instead of the live one (a staged generation) */
  samples?: SampleStore;
  /** limit the render to [fromStep, toStep) */
  fromStep?: number;
  toStep?: number;
  /**
   * Pré-rendu des instruments modélisés (inf14) : 'full' (défaut,
   * export/lecture) rend tout le pool round-robin avant le rendu ;
   * 'essential' (rendus de mesure de la génération) ne rend avant
   * le rendu que les prises que les événements de la fenêtre
   * demanderont réellement (warmEvents) : les variantes jamais
   * atteintes ne sont pas payées pendant la génération, aucun
   * buffer ne se crée pendant le rendu progressif, mêmes graines,
   * audio identique (le moteur live complète le pool en tranches
   * budgétées à la lecture).
   */
  warm?: 'full' | 'essential';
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

/**
 * Ensemble audible d'un rendu hors ligne (inf22) : les pistes
 * entendues (mute/solo ou stems) QUI SONNENT dans la fenêtre
 * (événement ou clip collecté), plus les bus qu'elles alimentent
 * (sortie routée ou envoi > 0, en chaîne bus→bus). Avant, chaque
 * fenêtre de mesure créait le strip complet (~25 nœuds, plugins,
 * envois branchés sur les retours partagés) de chaque piste
 * audible du projet, même muette dans la fenêtre — intro/outro
 * trap : 4-5 strips sur 7 traitaient du silence, et leurs envois
 * maintenaient convolver/delay en vie. Une piste sans événement ni
 * clip dans la fenêtre reçoit un signal exactement nul pendant
 * tout le rendu (les queues d'avant fenêtre ne sont déjà pas
 * rendues : collectEvents/collectAudioSegments bornent la
 * fenêtre) : ne pas créer son strip ne change aucun échantillon.
 * L'automation dessinée/plugin d'une piste absente est déjà sautée
 * par le scheduler (inf21), le duck sidechain ne vise que les
 * strips présents (signal nul de toute façon). Exporté (tests).
 */
export function renderAudibleSet(
  project: Project,
  activeIds: Set<string>,
  heard: Set<string>,
): Set<string> {
  const out = new Set<string>();
  for (const t of project.tracks) {
    if (heard.has(t.id) && activeIds.has(t.id)) out.add(t.id);
  }
  const buses = project.buses ?? [];
  if (buses.length) {
    const busIds = new Set(buses.map((b) => b.id));
    const feeds = (item: { routing?: Track['routing'] }) => {
      const targets: string[] = [];
      const output = item.routing?.outputId;
      if (output && busIds.has(output)) targets.push(output);
      for (const send of item.routing?.sends ?? []) {
        if (send.level > 0.001 && busIds.has(send.busId)) targets.push(send.busId);
      }
      return targets;
    };
    // point fixe : un bus alimenté peut lui-même alimenter un bus
    let grew = true;
    while (grew) {
      grew = false;
      for (const item of [...project.tracks, ...buses]) {
        if (!out.has(item.id)) continue;
        for (const target of feeds(item)) {
          if (target !== item.id && !out.has(target)) {
            out.add(target);
            grew = true;
          }
        }
      }
    }
  }
  return out;
}

/** Le suspend offline est-il fiable dans cet environnement ? Exporté (tests). */
export function progressiveByDefault(): boolean {
  return typeof window !== 'undefined';
}

export async function renderProject(project: Project, opts: RenderOptions): Promise<AudioData> {
  try {
    return await renderAttempt(project, opts, opts.progressive ?? progressiveByDefault());
  } catch (e) {
    // Un échec du rendu progressif (suspend/resume) ne doit pas
    // tuer la production : une relance en scheduling complet.
    // Le panic natif Node n'est pas rattrapable (processus tué),
    // d'où le défaut non-progressif hors navigateur ci-dessus ;
    // ce retry couvre les rejets propres (Chromium).
    if ((opts.progressive ?? progressiveByDefault()) === false) throw e;
    return renderAttempt(project, opts, false);
  }
}

/**
 * Plan de rendu segmenté (v18) : sans suspend fiable (Node), un
 * morceau complet schedulé d'un coup rend en temps quadratique
 * (variante jerseyclub : >25 min en Node contre ~5 min progressif
 * contendu) et ~1 Go de RSS. On rend par segments de 128 pas avec
 * 64 pas de pré-roll jetés : le graphe de chaque segment reste
 * borné, l'état compresseur/limiteur/reverb est stabilisé par le
 * pré-roll avant la jonction, automation/sections/clips sont déjà
 * fenêtrés par le scheduler. Résidus assumés aux jonctions :
 * queues de reverb antérieures au pré-roll (décroissantes),
 * phase des LFO chorus/side, bruit vinyle — niveau faible,
 * seulement hors navigateur ou en relance après échec progressif.
 * Exporté (tests).
 */
export function segmentPlan(
  from: number, to: number,
): Array<{ fromStep: number; toStep: number; keepFromStep: number }> {
  const CHUNK = 128;
  const PREROLL = 64;
  const out: Array<{ fromStep: number; toStep: number; keepFromStep: number }> = [];
  for (let c = from; c < to; c += CHUNK) {
    out.push({
      fromStep: Math.max(from, c - PREROLL),
      toStep: Math.min(to, c + CHUNK),
      keepFromStep: c,
    });
  }
  return out;
}

async function renderAttempt(
  project: Project, opts: RenderOptions, progressiveWanted: boolean,
): Promise<AudioData> {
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
  if (!progressiveWanted && to - from > 256) {
    const plan = segmentPlan(from, to);
    const parts: AudioData[] = [];
    for (let i = 0; i < plan.length; i++) {
      const seg = plan[i];
      const audio = await renderAttempt(project, {
        ...opts,
        fromStep: seg.fromStep,
        toStep: seg.toStep,
        tail: i === plan.length - 1 ? tail : 0,
        progressive: false,
      }, false);
      if (i === 0) {
        parts.push(audio);
      } else {
        // garder à partir du pas keepFromStep : son instant dans
        // le segment = 0,005 + absSec(keep) - absSec(fromStep)
        const trim = Math.round((0.005 + absSec(seg.keepFromStep) - absSec(seg.fromStep)) * sr);
        parts.push({
          sampleRate: audio.sampleRate,
          channels: audio.channels.map((ch) => ch.slice(trim)),
        });
      }
    }
    const totalLen = parts.reduce((a, p) => a + p.channels[0].length, 0);
    const channels = [new Float32Array(totalLen), new Float32Array(totalLen)];
    let offset = 0;
    for (const part of parts) {
      channels[0].set(part.channels[0], offset);
      channels[1].set(part.channels[1] ?? part.channels[0], offset);
      offset += part.channels[0].length;
    }
    return { sampleRate: sr, channels };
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
  const events = collectEvents(project, {
    mode: opts.mode,
    patternId: opts.patternId,
    from,
    to,
    tracks: opts.tracks,
  });
  // clips audio/voix/gel : planifiés en une fois (sources longues, peu
  // nombreuses), chevauchement du début de plage inclus (offset avancé)
  const clipSegs = collectAudioSegments(project, {
    mode: opts.mode, patternId: opts.patternId, from, to, tracks: opts.tracks,
  });
  // inf22 : seuls les strips des pistes qui sonnent dans la fenêtre
  // (et les bus qu'elles alimentent) sont créés — voir renderAudibleSet.
  const activeIds = new Set<string>();
  for (const e of events) activeIds.add(e.track.id);
  for (const seg of clipSegs) activeIds.add(seg.trackId);
  graph.sync(project, {
    immediate: true,
    audible: renderAudibleSet(project, activeIds, opts.tracks ?? audibleTracks(project)),
    neutralMaster: opts.neutralMaster,
    onlyAudible: true,
  });
  // modelled instruments: every note rendered before the clock starts
  // (essential = prises réellement demandées par la fenêtre) ;
  // bank samples decoded
  if (opts.warm === 'essential') warmEvents(project, events);
  else warmInstruments(project);
  await banks.warm(project);
  const scheduler = new Scheduler(ctx, graph, new BufferCache(ctx, opts.samples));
  const start = 0.005;
  const toTime = (s: number) => start + (absSec(s) - absSec(from));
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
  const progressive = progressiveWanted && typeof ctx.suspend === 'function' && to - from > CHUNK * 2;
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
