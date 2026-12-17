// Voix fredonnée / rythme tapé → mélodie/beat (points 1-4, 2026-12-17).
//
// Fredonnement : réutilise la piste F0 locale + audio-to-midi existants,
// puis nettoie pour en faire une mélodie de projet (recalage gamme,
// quantification douce au pas, registre mélodique, fusion des répétitions
// trop courtes). Monophonique seulement — dit tel quel, comme l'existant.
// Tap : les frappes sur le pad deviennent un pattern de batterie orchestré
// automatiquement (temps → kick, backbeat → snare/clap, contretemps →
// hat, frappes douces → perc), tempo estimé des intervalles si demandé.
// Application au projet : notes réelles dans le pattern courant, éditables
// au piano-roll/séquenceur comme toutes les autres. Aucune parole : seule
// la hauteur fredonnée est lue, jamais de texte.

import type { AudioData, KeySignature, Note, Project, TrackRole } from '../core/types';
import { makeSynthTrack } from '../core/project';
import { snapToScale } from '../core/theory';
import { audioToMidi } from './audio-to-midi';

export interface HumResult {
  notes: Note[];
  /** 0..1, part de trames voisées relue par la piste F0 */
  voicedRatio: number;
  message: string;
}

export function humToMelody(
  audio: AudioData,
  opts: { bpm: number; key: KeySignature },
): HumResult {
  const raw = audioToMidi(audio, { bpm: opts.bpm, key: opts.key, snapToKey: true, quantize: true });
  if (!raw.notes.length) return { notes: [], voicedRatio: raw.voicedRatio, message: raw.message };
  // Registre mélodique : ramener par octaves vers 57..84 sans changer les
  // intervalles fredonnés.
  const medianPitch = [...raw.notes].sort((a, b) => a.pitch - b.pitch)[Math.floor(raw.notes.length / 2)]!.pitch;
  const octaveShift = medianPitch < 57 ? 12 : medianPitch > 84 ? -12 : 0;
  const notes: Note[] = [];
  for (const n of raw.notes) {
    const pitch = snapToScale(Math.max(36, Math.min(96, n.pitch + octaveShift)), opts.key);
    const prev = notes[notes.length - 1];
    // Répétition même hauteur collée : une seule note tenue (le
    // fredonnement respire, la mélodie du projet aussi).
    if (prev && prev.pitch === pitch && n.step - (prev.step + prev.len) <= 1) {
      prev.len = Math.max(prev.len, n.step + n.len - prev.step);
      prev.vel = Math.max(prev.vel, n.vel);
      continue;
    }
    notes.push({ step: n.step, len: Math.max(1, n.len), pitch, vel: n.vel, ornament: 'fredonné' });
  }
  return {
    notes,
    voicedRatio: raw.voicedRatio,
    message: `Mélodie fredonnée transcrite : ${notes.length} note(s) recalée(s) sur la gamme du projet et quantifiée(s) au pas (${Math.round(raw.voicedRatio * 100)} % de trames voisées). Monophonique : une seule voix à la fois, éditables au piano-roll.`,
  };
}

export interface TapHit {
  /** ms depuis la première frappe (ou horodatage absolu, normalisé ici) */
  t: number;
  /** 0..1 si la pression est connue, sinon estimé par la position */
  velocity?: number;
}

export interface TapResult {
  /** notes par rôle de batterie, prêtes pour le pattern courant */
  byRole: Partial<Record<TrackRole, Note[]>>;
  bpm: number;
  bpmEstimated: boolean;
  bars: number;
  message: string;
}

/** Tempo depuis les intervalles médians, replié dans 70..180 BPM. */
export function estimateTapBpm(taps: TapHit[]): number | null {
  if (taps.length < 3) return null;
  const sorted = [...taps].sort((a, b) => a.t - b.t);
  const iois: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const d = sorted[i]!.t - sorted[i - 1]!.t;
    if (d >= 180 && d <= 2000) iois.push(d);
  }
  if (!iois.length) return null;
  iois.sort((a, b) => a - b);
  const median = iois[Math.floor(iois.length / 2)]!;
  // L'intervalle médian est le plus souvent la croche ou le temps :
  // on choisit le repli (×0,5/×1/×2) le plus proche de 105 BPM.
  let bpm = 60000 / median;
  const candidates = [bpm / 2, bpm, bpm * 2].filter((x) => x >= 60 && x <= 200);
  bpm = candidates.reduce((best, x) =>
    Math.abs(Math.log2(x / 105)) < Math.abs(Math.log2(best / 105)) ? x : best, candidates[0] ?? bpm);
  return Math.round(Math.max(60, Math.min(200, bpm)));
}

/**
 * Taps → pattern orchestré. Quantification au pas (double-croche) sur
 * 1 ou 2 mesures selon la durée tapée ; la première frappe = pas 0.
 */
export function tapsToBeat(
  taps: TapHit[],
  opts: { bpm?: number; bars?: 1 | 2 } = {},
): TapResult {
  const sorted = [...taps].sort((a, b) => a.t - b.t);
  if (sorted.length < 2) {
    return {
      byRole: {}, bpm: opts.bpm ?? 120, bpmEstimated: false, bars: 1,
      message: 'Tape au moins quelques frappes sur le pad : le rythme devient un pattern de batterie.',
    };
  }
  const estimated = opts.bpm === undefined ? estimateTapBpm(sorted) : null;
  const bpm = opts.bpm ?? estimated ?? 120;
  const stepMs = 60000 / bpm / 4;
  const t0 = sorted[0]!.t;
  const spanSteps = (sorted[sorted.length - 1]!.t - t0) / stepMs;
  const bars = opts.bars ?? (spanSteps > 18 ? 2 : 1);
  const length = bars * 16;
  const byRole: Partial<Record<TrackRole, Note[]>> = {};
  const seen = new Set<string>();
  for (const tap of sorted) {
    const step = Math.round((tap.t - t0) / stepMs) % length;
    const inBar = step % 16;
    const vel = tap.velocity !== undefined
      ? Math.max(0.15, Math.min(1, tap.velocity))
      : inBar % 4 === 0 ? 0.95 : inBar % 2 === 0 ? 0.75 : 0.55;
    // Orchestration automatique : la position dans la mesure choisit la
    // voix, comme un batteur qui répartit ce que tu tapes.
    const role: TrackRole = vel < 0.42 ? 'perc'
      : inBar === 4 || inBar === 12 ? 'snare'
      : inBar % 4 === 0 ? 'kick'
      : inBar % 2 === 0 ? 'hat'
      : 'perc';
    const key = `${role}|${step}`;
    if (seen.has(key)) continue;
    seen.add(key);
    (byRole[role] ??= []).push({
      step, len: role === 'kick' || role === 'snare' ? 2 : 1, pitch: 60, vel,
      ornament: 'tapé',
    });
  }
  for (const notes of Object.values(byRole)) notes?.sort((a, b) => a.step - b.step);
  const total = Object.values(byRole).reduce((a, n) => a + (n?.length ?? 0), 0);
  return {
    byRole, bpm, bpmEstimated: estimated !== null, bars,
    message: `Rythme tapé orchestré : ${total} frappe(s) sur ${bars} mesure(s) à ${bpm} BPM${estimated !== null ? ' (tempo estimé de tes frappes)' : ''} — temps en kick, backbeat en snare, contretemps en hat, douces en perc. Éditables au séquenceur.`,
  };
}

/**
 * Pose la mélodie fredonnée dans le pattern courant (piste melody,
 * créée si absente), tuilée sur la longueur du pattern. Remplace les
 * notes de la piste dans ce pattern seulement ; annulable (undo).
 */
export function applyHumToProject(
  project: Project,
  patternId: string,
  notes: Note[],
): { project: Project; trackName: string } {
  let track = project.tracks.find((t) => t.role === 'melody');
  const tracks = [...project.tracks];
  if (!track) {
    track = makeSynthTrack('melody', 'pluck', 'Mélodie (fredonnée)');
    tracks.push(track);
  }
  const patterns = project.patterns.map((p) => {
    if (p.id !== patternId) return { ...p, notes: { ...p.notes, [track!.id]: p.notes[track!.id] ?? [] } };
    const span = Math.max(16, Math.ceil(Math.max(...notes.map((n) => n.step + n.len), 16) / 16) * 16);
    const tiled: Note[] = [];
    for (let tile = 0; tile * span < p.length; tile++) {
      for (const n of notes) {
        const step = tile * span + n.step;
        if (step < p.length) tiled.push({ ...n, step, len: Math.min(n.len, p.length - step) });
      }
    }
    return { ...p, notes: { ...p.notes, [track!.id]: tiled } };
  });
  return { project: { ...project, tracks, patterns }, trackName: track.name };
}

/** Pose le beat tapé dans le pattern courant, rôle par rôle. */
export function applyTapToProject(
  project: Project,
  patternId: string,
  result: TapResult,
): { project: Project; placed: number; missingRoles: TrackRole[] } {
  const missingRoles: TrackRole[] = [];
  let placed = 0;
  const patterns = project.patterns.map((p) => {
    if (p.id !== patternId) return p;
    const notes = { ...p.notes };
    for (const [role, roleNotes] of Object.entries(result.byRole) as Array<[TrackRole, Note[]]>) {
      const track = project.tracks.find((t) => t.role === role)
        ?? (role === 'snare' ? project.tracks.find((t) => t.role === 'clap') : undefined)
        ?? (role === 'perc' ? project.tracks.find((t) => t.role === 'hat') : undefined);
      if (!track) {
        if (!missingRoles.includes(role)) missingRoles.push(role);
        continue;
      }
      const tiled: Note[] = [];
      const span = result.bars * 16;
      for (let tile = 0; tile * span < p.length; tile++) {
        for (const n of roleNotes) {
          const step = tile * span + n.step;
          if (step < p.length) tiled.push({ ...n, step });
        }
      }
      notes[track.id] = tiled;
      placed += tiled.length;
    }
    return { ...p, notes };
  });
  return { project: { ...project, patterns }, placed, missingRoles };
}
