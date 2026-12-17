// Moteurs réels des modules autrefois « aperçu » (vague 2, lot D).
//
// Inventaire : docs/MODULES-INVENTAIRE-V2D.md. Chaque fonction ici
// branche un moteur existant sur le projet BeatCrew réel (notes,
// pistes, sections, rendu audio) et retourne un résumé honnête :
// aucune fiche générique, aucune mesure inventée. Fonctions pures
// (projet/audio en entrée), l'UI applique via le store (undo inclus)
// et consigne la fiche du module.

import { GENRES, genreById, type GenreId } from '../agents/genres';
import { feelOf } from '../agents/music/direction';
import {
  analyzePocket, applyFeel, expectedPocketOf, grooveFamily, priorLikelihood,
  type PocketReport,
} from '../agents/music/groove';
import { writeHarmony } from '../agents/music/harmony';
import { parseMidi } from '../audio/midi-import';
import { GM_DRUMS } from '../audio/midi';
import { measureLoudness, spectralBalance } from '../audio/dsp/analysis';
import { makeBassTrack, makeDrumTrack, makeSynthTrack } from '../core/project';
import { SYNTH_PRESETS, synthPreset } from '../core/presets';
import { Rng } from '../core/random';
import type {
  AudioData, DrumType, Note, Pattern, Project, SynthPatch, Track, TrackRole,
} from '../core/types';
import { LISTENING_WORLDS, type ExecutorResult } from './module-executors';

export { LISTENING_WORLDS };

const clone = (p: Project): Project => JSON.parse(JSON.stringify(p)) as Project;
const pickPattern = (project: Project, patternId?: string): Pattern =>
  project.patterns.find((p) => p.id === patternId) ?? project.patterns[0]!;
const barsOf = (pattern: Pattern) => Math.max(1, Math.round(pattern.length / 16));

/* ---------------------------------------------------------- GrooveDNA */

export interface GrooveDnaReport {
  pattern: string;
  genre: string;
  family: string;
  familyBars: number;
  familyMinutes: number;
  pocket: PocketReport;
  priorMeanLogLik: number;
  priorExpectedLogLik: number;
  hits: number;
  summary: string;
}

/**
 * Analyse le pocket réel du pattern : offset systématique mesuré
 * (analyzePocket) + vraisemblance du placement sous les priors
 * Groove MIDI de la famille du genre. Aucun score de goût inventé.
 */
export function grooveDnaAnalyze(project: Project, patternId?: string): GrooveDnaReport {
  const pattern = pickPattern(project, patternId);
  const genre = genreById(project.genre);
  const feel = feelOf(genre.id);
  const fam = grooveFamily(feel.family);
  const lanes = project.tracks
    .filter((t) => t.kind === 'drum')
    .map((t) => ({ role: t.role, type: t.drum?.type, notes: pattern.notes[t.id] ?? [] }))
    .filter((l) => l.notes.length > 0);
  const pocket = analyzePocket(
    lanes.map((l) => ({ role: l.role, notes: l.notes })),
    { swing: project.swing, swingUnit: project.swingUnit ?? feel.swingUnit, expectedPocket: expectedPocketOf(feel) },
  );
  const prior = priorLikelihood(lanes, barsOf(pattern), feel.family);
  const summary = pocket.hits === 0
    ? `Aucune frappe de batterie dans « ${pattern.name} » : rien à mesurer. Génère une batterie (DrumLab ou Créer) puis reviens.`
    : `Pocket mesuré sur ${pocket.hits} frappes : score ${pocket.score}/100, offset moyen ${pocket.meanOffset} pas, dispersion ±${pocket.spread}, part systématique ${Math.round(pocket.systematic * 100)} %. Placement vs priors ${feel.family} (${fam.bars} mesures de vrais batteurs, CC BY 4.0) : log-vraisemblance ${prior.meanLogLik} (attendue ${prior.expectedLogLik} si le placement suivait exactement les batteurs).`;
  return {
    pattern: pattern.name, genre: genre.id, family: feel.family,
    familyBars: fam.bars, familyMinutes: fam.minutes, pocket,
    priorMeanLogLik: prior.meanLogLik, priorExpectedLogLik: prior.expectedLogLik,
    hits: pocket.hits, summary,
  };
}

/**
 * Applique le pocket des batteurs de la famille aux pistes batterie
 * du pattern (depuis la grille, force réglable), ou quantifie droit.
 * Les rolls/fractions volontaires gardent leur timing (applyFeel).
 */
export function grooveDnaApply(
  input: Project,
  opts: { patternId?: string; mode?: 'pocket' | 'quantize'; strength?: number; seed?: number } = {},
): ExecutorResult {
  const project = clone(input);
  const pattern = pickPattern(project, opts.patternId);
  const genre = genreById(project.genre);
  const feel = feelOf(genre.id);
  const mode = opts.mode ?? 'pocket';
  const strength = Math.max(0, Math.min(1, opts.strength ?? 1));
  const rng = new Rng(opts.seed ?? 1234);
  let moved = 0;
  let total = 0;
  for (const track of project.tracks.filter((t) => t.kind === 'drum')) {
    const notes = pattern.notes[track.id] ?? [];
    if (!notes.length) continue;
    total += notes.length;
    if (mode === 'quantize') {
      pattern.notes[track.id] = notes.map((n) => {
        const grid = Math.round(n.step);
        if (Math.abs(n.step - grid) > 0.34) return n;
        const step = Math.round((n.step + (grid - n.step) * strength) * 1000) / 1000;
        if (step !== n.step) moved++;
        return { ...n, step };
      });
    } else {
      // repartir de la grille pour ne pas empiler les pockets
      const snapped = notes.map((n) => {
        const grid = Math.round(n.step);
        return Math.abs(n.step - grid) <= 0.34 ? { ...n, step: grid } : n;
      });
      const scaled = {
        ...feel,
        pocket: feel.pocket * strength,
        loose: feel.loose * strength,
        dynamics: feel.dynamics * strength,
      };
      pattern.notes[track.id] = applyFeel(snapped, track.role, track.drum?.type, scaled, rng);
      moved += pattern.notes[track.id].filter((n, i) => n.step !== notes[i]!.step).length;
    }
  }
  const report = grooveDnaAnalyze(project, pattern.id);
  return {
    project,
    summary: total === 0
      ? `Aucune batterie dans « ${pattern.name} » : rien appliqué.`
      : mode === 'quantize'
        ? `Quantification ${Math.round(strength * 100)} % : ${moved}/${total} frappes ramenées vers la grille sur « ${pattern.name} ». Pocket après : ${report.pocket.score}/100. Annulable (Ctrl+Z).`
        : `Pocket ${feel.family} appliqué à ${Math.round(strength * 100)} % : ${moved}/${total} frappes déplacées comme les batteurs du corpus (${report.familyBars} mesures, CC BY 4.0). Pocket après : ${report.pocket.score}/100, offset moyen ${report.pocket.meanOffset} pas. Annulable (Ctrl+Z).`,
    data: {
      kind: 'groovedna-apply', mode, strength, moved, total,
      family: feel.family, pocketAfter: report.pocket,
      priorMeanLogLik: report.priorMeanLogLik,
    },
  };
}

/* ---------------------------------------------------------- MidiForge */

const GM_TO_TYPE: Partial<Record<number, DrumType>> = {};
for (const [type, gm] of Object.entries(GM_DRUMS)) {
  if (GM_TO_TYPE[gm] === undefined) GM_TO_TYPE[gm] = type as DrumType;
}
GM_TO_TYPE[36] = 'kick'; GM_TO_TYPE[38] = 'snare'; GM_TO_TYPE[39] = 'clap';
GM_TO_TYPE[42] = 'hat'; GM_TO_TYPE[46] = 'openhat'; GM_TO_TYPE[49] = 'crash';
GM_TO_TYPE[51] = 'ride'; GM_TO_TYPE[37] = 'rim';

function ensureTrack(project: Project, role: TrackRole, make: () => Track): { track: Track; created: boolean } {
  const existing = project.tracks.find((t) => t.role === role);
  if (existing) return { track: existing, created: false };
  const track = make();
  project.tracks.push(track);
  for (const pattern of project.patterns) pattern.notes[track.id] = pattern.notes[track.id] ?? [];
  return { track, created: true };
}

/**
 * Import .mid réel dans le pattern ouvert : batterie éclatée par type
 * GM sur les pistes du kit, lignes mélodiques assignées par registre
 * (basse/mélodie/accords). Les notes hors pattern sont bouclées par
 * modulo et comptées, jamais perdues en silence.
 */
export function midiForgeImport(
  input: Project, bytes: Uint8Array, opts: { patternId?: string; fileName?: string } = {},
): ExecutorResult {
  const project = clone(input);
  const pattern = pickPattern(project, opts.patternId);
  const parsed = parseMidi(bytes);
  const ticksPerStep = parsed.ppq / 4;
  let placed = 0;
  let wrapped = 0;
  const assignments: string[] = [];
  const byTrack = new Map<string, Note[]>();
  const push = (trackId: string, note: Note) => {
    const list = byTrack.get(trackId) ?? [];
    list.push(note);
    byTrack.set(trackId, list);
    placed++;
  };
  for (const raw of parsed.tracks) {
    if (!raw.notes.length) continue;
    const drumNotes = raw.notes.filter((n) => n.channel === 9);
    const melodic = raw.notes.filter((n) => n.channel !== 9);
    if (drumNotes.length) {
      const types = new Set<DrumType>();
      for (const n of drumNotes) {
        const type = GM_TO_TYPE[n.pitch] ?? 'perc';
        types.add(type);
        let track = project.tracks.find((t) => t.kind === 'drum' && t.drum?.type === type);
        if (!track) {
          track = makeDrumTrack(type);
          project.tracks.push(track);
          for (const p of project.patterns) p.notes[track.id] = p.notes[track.id] ?? [];
        }
        const rawStep = n.tick / ticksPerStep;
        if (rawStep >= pattern.length) wrapped++;
        push(track.id, {
          step: Math.round((rawStep % pattern.length) * 1000) / 1000,
          len: Math.max(0.25, Math.min(16, (n.endTick - n.tick) / ticksPerStep)),
          pitch: 60, vel: Math.max(0.05, Math.min(1, n.vel)),
        });
      }
      assignments.push(`batterie GM → ${[...types].join(', ')}`);
    }
    if (melodic.length) {
      const pitches = melodic.map((n) => n.pitch).sort((a, b) => a - b);
      const median = pitches[Math.floor(pitches.length / 2)] ?? 60;
      const poly = new Map<number, number>();
      for (const n of melodic) poly.set(n.tick, (poly.get(n.tick) ?? 0) + 1);
      const maxPoly = Math.max(...poly.values(), 1);
      const role: TrackRole = median < 45 ? 'bass' : maxPoly >= 3 ? 'chords' : 'melody';
      const preset = role === 'bass' ? 'sub' : role === 'chords' ? 'epiano' : 'piano';
      const { track } = role === 'bass'
        ? ensureTrack(project, 'bass', () => makeBassTrack('sub'))
        : ensureTrack(project, role, () => makeSynthTrack(role, preset));
      for (const n of melodic) {
        const rawStep = n.tick / ticksPerStep;
        if (rawStep >= pattern.length) wrapped++;
        push(track.id, {
          step: Math.round((rawStep % pattern.length) * 1000) / 1000,
          len: Math.max(0.25, Math.min(32, (n.endTick - n.tick) / ticksPerStep)),
          pitch: Math.max(12, Math.min(115, n.pitch)),
          vel: Math.max(0.05, Math.min(1, n.vel)),
        });
      }
      assignments.push(`${raw.name || 'piste MIDI'} → ${role} (médiane ${median})`);
    }
  }
  if (!placed) throw new Error('MIDI sans notes plaçables : rien importé, projet inchangé.');
  for (const [trackId, notes] of byTrack) {
    pattern.notes[trackId] = notes.sort((a, b) => a.step - b.step);
  }
  const bpm = parsed.tempo[0]?.bpm;
  return {
    project,
    summary: `MIDI importé dans « ${pattern.name} » : ${placed} notes placées (${assignments.join(' ; ')})${wrapped ? `, ${wrapped} notes au-delà du pattern bouclées par modulo` : ''}${bpm ? `, tempo du fichier ${bpm} BPM (projet à ${project.bpm}, non imposé)` : ''}. Pistes concernées remplacées, annulable (Ctrl+Z).`,
    data: {
      kind: 'midiforge-import', fileName: opts.fileName ?? 'import.mid',
      placed, wrapped, assignments, fileBpm: bpm ?? null, pattern: pattern.name,
    },
  };
}

export type MidiForgeOp = 'quantize' | 'humanize' | 'transpose-up' | 'transpose-down' | 'velocity-curve';

/** Transformations MIDI réelles sur les notes du pattern (toutes pistes ou une). */
export function midiForgeTransform(
  input: Project,
  opts: { patternId?: string; op: MidiForgeOp; strength?: number; seed?: number },
): ExecutorResult {
  const project = clone(input);
  const pattern = pickPattern(project, opts.patternId);
  const strength = Math.max(0, Math.min(1, opts.strength ?? 0.7));
  const rng = new Rng(opts.seed ?? 99);
  let changed = 0;
  let total = 0;
  for (const track of project.tracks) {
    const notes = pattern.notes[track.id] ?? [];
    total += notes.length;
    pattern.notes[track.id] = notes.map((n) => {
      switch (opts.op) {
        case 'quantize': {
          const grid = Math.round(n.step * 2) / 2;
          const step = Math.round((n.step + (grid - n.step) * strength) * 1000) / 1000;
          if (step !== n.step) changed++;
          return { ...n, step };
        }
        case 'humanize': {
          if (Math.abs(n.step - Math.round(n.step)) > 0.34) return n;
          const step = Math.max(0, Math.round((n.step + rng.gauss() * 0.05 * strength) * 1000) / 1000);
          const vel = Math.max(0.08, Math.min(1, Math.round((n.vel + rng.gauss() * 0.06 * strength) * 100) / 100));
          if (step !== n.step || vel !== n.vel) changed++;
          return { ...n, step, vel };
        }
        case 'transpose-up':
        case 'transpose-down': {
          if (track.kind === 'drum') return n;
          const pitch = Math.max(12, Math.min(115, n.pitch + (opts.op === 'transpose-up' ? 1 : -1)));
          if (pitch !== n.pitch) changed++;
          return { ...n, pitch };
        }
        case 'velocity-curve': {
          const vel = Math.max(0.08, Math.min(1, Math.round(Math.pow(n.vel, 1 - 0.5 * strength) * 100) / 100));
          if (vel !== n.vel) changed++;
          return { ...n, vel };
        }
      }
    });
  }
  const labels: Record<MidiForgeOp, string> = {
    quantize: 'Quantification douce (demi-pas)',
    humanize: 'Humanisation mesurée (timing + vélocités)',
    'transpose-up': 'Transposition +1 demi-ton (hors batterie)',
    'transpose-down': 'Transposition −1 demi-ton (hors batterie)',
    'velocity-curve': 'Courbe de vélocité relevée',
  };
  return {
    project,
    summary: `${labels[opts.op]} sur « ${pattern.name} » : ${changed}/${total} notes modifiées. Annulable (Ctrl+Z).`,
    data: { kind: 'midiforge-transform', op: opts.op, strength, changed, total, pattern: pattern.name },
  };
}

/* ------------------------------------------------------- TransitionLab */

export type TransitionKind = 'riser-impact' | 'downlifter' | 'reverse-swell' | 'drop-silence';

/**
 * Écrit une vraie transition dans le projet : notes riser/impact sur
 * une piste FX dédiée (sons internes riser/impact), automation filtre
 * sur la piste mélodique, et flags de section correspondants quand des
 * sections existent. Rien n'est seulement « prévisualisé ».
 */
export function transitionLabApply(
  input: Project,
  opts: { patternId?: string; kind?: TransitionKind } = {},
): ExecutorResult {
  const project = clone(input);
  const pattern = pickPattern(project, opts.patternId);
  const kind = opts.kind ?? 'riser-impact';
  const length = pattern.length;
  const barStart = Math.max(0, length - 16);
  const { track: fx, created } = ensureTrack(project, 'fx', () => makeDrumTrack('riser', { role: 'fx', name: 'Transitions (FX)' }));
  const existing = (pattern.notes[fx.id] ?? []).filter((n) => n.step < barStart);
  const notes: Note[] = [...existing];
  let detail: string;
  if (kind === 'riser-impact' || kind === 'reverse-swell') {
    // montée sur la dernière mesure : frappes de plus en plus denses/fortes
    const steps = kind === 'riser-impact' ? [0, 4, 8, 10, 12, 13, 14, 15] : [0, 2, 4, 6, 8, 10, 12, 14];
    steps.forEach((s, i) => {
      notes.push({
        step: barStart + s, len: kind === 'riser-impact' ? 2 : 2,
        pitch: 55 + i * 2, vel: Math.round((0.35 + (i / steps.length) * 0.6) * 100) / 100,
      });
    });
    notes.push({ step: 0, len: 4, pitch: 48, vel: 1 }); // impact sur le 1
    detail = kind === 'riser-impact'
      ? `riser en crescendo sur la dernière mesure + impact sur le temps 1`
      : `swell inversé sur la dernière mesure + impact sur le temps 1`;
  } else if (kind === 'downlifter') {
    [0, 2, 4, 6, 8, 12].forEach((s, i) => {
      notes.push({ step: s, len: 2, pitch: 72 - i * 3, vel: Math.round((0.9 - i * 0.12) * 100) / 100 });
    });
    detail = 'downlifter descendant sur la première mesure';
  } else {
    // drop-silence : on retire les frappes du dernier temps, impact au retour
    let removed = 0;
    for (const track of project.tracks) {
      if (track.id === fx.id) continue;
      const before = pattern.notes[track.id] ?? [];
      const after = before.filter((n) => n.step < length - 4);
      removed += before.length - after.length;
      pattern.notes[track.id] = after;
    }
    notes.push({ step: 0, len: 4, pitch: 48, vel: 1 });
    detail = `silence dramatique sur le dernier temps (${removed} notes retirées) + impact au retour`;
  }
  pattern.notes[fx.id] = notes.sort((a, b) => a.step - b.step);
  // automation filtre réelle sur la première piste mélodique
  const melodic = project.tracks.find((t) => ['melody', 'chords', 'pad', 'counter'].includes(t.role));
  let automation = false;
  if (melodic && kind !== 'drop-silence') {
    pattern.automation = pattern.automation ?? {};
    const lanes = (pattern.automation[melodic.id] ?? []).filter((l) => l.param !== 'filter');
    lanes.push({
      param: 'filter',
      points: kind === 'downlifter'
        ? [{ step: 0, value: 1 }, { step: 16, value: 0.35 }, { step: Math.min(length, 32), value: 0.8 }]
        : [{ step: barStart, value: 0.25 }, { step: length - 1, value: 1 }, { step: length, value: 0.8 }],
    });
    pattern.automation[melodic.id] = lanes;
    automation = true;
  }
  // flags de section alignés (le moteur de rendu les lit)
  let sectionsFlagged = 0;
  for (const section of project.sections) {
    if (section.patternId !== pattern.id) continue;
    if (kind === 'riser-impact') { section.fx = { ...section.fx, riser: true, impact: true }; sectionsFlagged++; }
    if (kind === 'reverse-swell') { section.fx = { ...section.fx, swell: true, impact: true }; sectionsFlagged++; }
    if (kind === 'drop-silence') { section.fx = { ...section.fx, dropLastBeat: true }; sectionsFlagged++; }
  }
  return {
    project,
    summary: `Transition écrite dans « ${pattern.name} » : ${detail}${created ? ' (piste FX créée)' : ''}${automation ? `, automation filtre sur ${melodic!.name}` : ''}${sectionsFlagged ? `, ${sectionsFlagged} section(s) marquée(s)` : ''}. Écoute dans le Studio, annulable (Ctrl+Z).`,
    data: { kind: 'transitionlab', transition: kind, pattern: pattern.name, fxNotes: notes.length, automation, sectionsFlagged },
  };
}

/* ---------------------------------------------------------- PatchVault */

export interface CapturedPatch {
  trackName: string;
  role: TrackRole;
  preset: string;
  patch: SynthPatch;
}

/** Capture le patch réel d'une piste synthé (sauvegardable en fiche). */
export function patchVaultCapture(project: Project, trackId?: string): CapturedPatch | null {
  const track = project.tracks.find((t) => t.id === trackId && t.synth)
    ?? project.tracks.find((t) => t.synth);
  if (!track?.synth) return null;
  return {
    trackName: track.name, role: track.role,
    preset: track.synth.preset, patch: JSON.parse(JSON.stringify(track.synth)) as SynthPatch,
  };
}

const PATCH_NUMERIC: Array<keyof SynthPatch> = [
  'oct2', 'detune2', 'mix2', 'unison', 'spread', 'fm', 'fmRatio', 'fmDecay',
  'sub', 'noise', 'cutoff', 'reso', 'envAmt', 'fAttack', 'fDecay', 'fSustain',
  'fRelease', 'attack', 'decay', 'sustain', 'release', 'glide', 'vibRate',
  'vibDepth', 'gain',
];

/**
 * Applique un preset interne ou un patch capturé à une piste synthé.
 * Les valeurs sont bornées : une fiche corrompue ne casse pas le son.
 */
export function patchVaultApply(
  input: Project,
  opts: { trackId?: string; preset?: string; captured?: CapturedPatch },
): ExecutorResult {
  const project = clone(input);
  const track = project.tracks.find((t) => t.id === opts.trackId && t.synth)
    ?? project.tracks.find((t) => t.synth);
  if (!track?.synth) {
    return {
      project: input,
      summary: 'Aucune piste synthé dans le projet : rien à patcher. Génère une mélodie ou des accords d’abord.',
      data: { kind: 'patchvault', applied: false },
    };
  }
  const before = track.synth.preset;
  if (opts.captured) {
    const base = synthPreset(opts.captured.preset);
    const patch: SynthPatch = { ...base };
    for (const key of PATCH_NUMERIC) {
      const v = opts.captured.patch[key];
      if (typeof v === 'number' && Number.isFinite(v)) {
        (patch as unknown as Record<string, unknown>)[key] = v;
      }
    }
    patch.cutoff = Math.max(40, Math.min(18000, patch.cutoff));
    patch.gain = Math.max(-24, Math.min(12, patch.gain));
    patch.unison = Math.max(1, Math.min(7, Math.round(patch.unison)));
    if (opts.captured.patch.model) patch.model = opts.captured.patch.model;
    if (opts.captured.patch.timbre) patch.timbre = opts.captured.patch.timbre;
    track.synth = patch;
  } else {
    const preset = opts.preset && SYNTH_PRESETS[opts.preset] ? opts.preset : 'piano';
    track.synth = synthPreset(preset);
  }
  return {
    project,
    summary: `Patch appliqué à ${track.name} : ${before} → ${track.synth.preset}${opts.captured ? ` (capturé depuis ${opts.captured.trackName})` : ''}. Écoute dans le Studio, annulable (Ctrl+Z).`,
    data: { kind: 'patchvault', applied: true, track: track.name, from: before, to: track.synth.preset },
  };
}

/** Presets internes applicables (registre réel, pas une liste inventée). */
export function patchVaultPresets(): Array<{ id: string; label: string }> {
  return Object.entries(SYNTH_PRESETS).map(([id, info]) => ({ id, label: info.label }));
}

/* --------------------------------------------------------- TextureLab */

export type TextureKind = 'pad' | 'drone' | 'grain';

/**
 * Génère une vraie texture dans le pattern : pad tenu sur les accords,
 * drone grave continu, ou grains courts semés sur les notes d'accord.
 * Patch de piste ajusté (attaque lente, filtre doux), notes réelles.
 */
export function textureLabGenerate(
  input: Project,
  opts: { patternId?: string; kind?: TextureKind; seed?: number } = {},
): ExecutorResult {
  const project = clone(input);
  const pattern = pickPattern(project, opts.patternId);
  const kind = opts.kind ?? 'pad';
  const rng = new Rng(opts.seed ?? 4242);
  const genre = genreById(project.genre);
  let chords = project.chords[pattern.id];
  let written = false;
  if (!chords?.length) {
    const harmony = writeHarmony(genre, project.key, {
      bars: barsOf(pattern), complexity: project.crew?.complexity ?? 0.55, mood: project.mood,
    }, rng);
    chords = harmony.chords;
    project.chords[pattern.id] = chords;
    written = true;
  }
  const preset = kind === 'drone' ? 'darkpad' : kind === 'grain' ? 'glasspad' : 'pad';
  const { track, created } = ensureTrack(project, 'pad', () => makeSynthTrack('pad', SYNTH_PRESETS[preset] ? preset : 'pad'));
  if (track.synth) {
    track.synth = {
      ...track.synth,
      attack: kind === 'grain' ? 0.01 : 0.8,
      release: kind === 'grain' ? 0.4 : 2.2,
      cutoff: Math.min(track.synth.cutoff, kind === 'drone' ? 900 : 3200),
    };
  }
  const notes: Note[] = [];
  const bars = barsOf(pattern);
  if (kind === 'drone') {
    const rootPc = chords[0]?.tones[0] ?? 0;
    const root = 36 + ((rootPc - 36) % 12 + 12) % 12;
    notes.push({ step: 0, len: pattern.length, pitch: root, vel: 0.55 });
    notes.push({ step: 0, len: pattern.length, pitch: root + 7, vel: 0.32 });
  } else if (kind === 'pad') {
    for (const chord of chords) {
      const start = chord.bar * 16;
      const len = Math.min(pattern.length - start, chord.bars * 16);
      if (len <= 0) continue;
      for (const pc of chord.tones.slice(0, 4)) {
        const pitch = 60 + ((pc - 60) % 12 + 12) % 12;
        notes.push({ step: start, len, pitch, vel: 0.42 });
      }
    }
  } else {
    for (let bar = 0; bar < bars; bar++) {
      const chord = chords.find((c) => bar >= c.bar && bar < c.bar + c.bars) ?? chords[0]!;
      const grains = 6 + rng.int(0, 6);
      for (let i = 0; i < grains; i++) {
        const pc = rng.pick(chord.tones);
        const pitch = 72 + ((pc - 72) % 12 + 12) % 12 + (rng.chance(0.3) ? 12 : 0);
        notes.push({
          step: bar * 16 + Math.round(rng.next() * 15 * 2) / 2,
          len: 0.5, pitch: Math.min(108, pitch),
          vel: Math.round((0.18 + rng.next() * 0.3) * 100) / 100,
        });
      }
    }
    notes.sort((a, b) => a.step - b.step);
  }
  pattern.notes[track.id] = notes;
  return {
    project,
    summary: `Texture ${kind} écrite sur ${track.name} : ${notes.length} notes sur « ${pattern.name} » (accords ${chords.map((c) => c.name).join(' – ')}${written ? ', écrits par Harmo au passage' : ''}${created ? ', piste créée' : ''}). Annulable (Ctrl+Z).`,
    data: { kind: 'texturelab', texture: kind, notes: notes.length, chords: chords.map((c) => c.name), pattern: pattern.name },
  };
}

/* --------------------------------------------------------- GenreAtlas */

export interface GenreAtlasEntry {
  id: GenreId;
  name: string;
  description: string;
  bpm: [number, number];
  swing: [number, number];
  kit: string[];
  bassStyle: string;
  chordRhythm: string | null;
  melodyStyle: string | null;
  feelFamily: string;
  priors: number;
  corpusBars: number;
  moods: string[];
}

/** Atlas calculé depuis les définitions réelles des genres + corpus. */
export function genreAtlas(): GenreAtlasEntry[] {
  return GENRES.map((g) => {
    const feel = feelOf(g.id);
    return {
      id: g.id, name: g.name, description: g.description,
      bpm: g.bpm, swing: g.swing,
      kit: g.drums.map((d) => d.role),
      bassStyle: g.bass.style,
      chordRhythm: g.chords?.rhythm ?? null,
      melodyStyle: g.melody?.style ?? null,
      feelFamily: feel.family,
      priors: feel.priors ?? 0,
      corpusBars: grooveFamily(feel.family).bars,
      moods: g.moods,
    };
  });
}

/**
 * Applique une direction de genre au projet : genre déclaré, BPM/swing
 * ramenés dans la plage du genre si hors plage. Les notes existantes
 * ne sont pas détruites ; les agents suivront cette direction.
 */
export function genreAtlasApply(input: Project, genreId: GenreId): ExecutorResult {
  const project = clone(input);
  const genre = genreById(genreId);
  const before = { genre: project.genre ?? 'non déclaré', bpm: project.bpm, swing: project.swing };
  project.genre = genre.id;
  if (project.bpm < genre.bpm[0] || project.bpm > genre.bpm[1]) {
    project.bpm = Math.round((genre.bpm[0] + genre.bpm[1]) / 2);
  }
  if (project.swing < genre.swing[0] || project.swing > genre.swing[1]) {
    project.swing = Math.round((genre.swing[0] + genre.swing[1]) / 2);
  }
  const feel = feelOf(genre.id);
  return {
    project,
    summary: `Direction ${genre.name} appliquée : genre ${before.genre} → ${genre.id}, BPM ${before.bpm} → ${project.bpm} (plage ${genre.bpm[0]}–${genre.bpm[1]}), swing ${before.swing} → ${project.swing}. Feel ${feel.family}${feel.priors ? `, priors Groove MIDI ${Math.round(feel.priors * 100)} %` : ', grille programmée (priors 0)'}. Notes existantes conservées ; régénère dans Créer pour que la crew joue dans cette direction. Annulable (Ctrl+Z).`,
    data: { kind: 'genreatlas-apply', genre: genre.id, bpm: project.bpm, swing: project.swing, feelFamily: feel.family, priors: feel.priors ?? 0 },
  };
}

/* --------------------------------------------------------- CoverForge */

export interface CoverSpec {
  title: string;
  subtitle: string;
  palette: { bg: string; bg2: string; accent: string; text: string };
  /** barres de densité réelle par section (0..1) */
  bars: number[];
  seed: number;
  summary: string;
}

const COVER_PALETTES: Array<CoverSpec['palette']> = [
  { bg: '#17102b', bg2: '#2a1e4d', accent: '#ffb454', text: '#ffffff' },
  { bg: '#0c1a1a', bg2: '#123332', accent: '#5ee0c0', text: '#ffffff' },
  { bg: '#1d0f14', bg2: '#3a1622', accent: '#ff7a90', text: '#ffffff' },
  { bg: '#101820', bg2: '#1d2f45', accent: '#7ab8ff', text: '#ffffff' },
  { bg: '#1a1408', bg2: '#33270f', accent: '#ffd75e', text: '#ffffff' },
];

/**
 * Spécification de pochette déterministe dérivée du projet réel :
 * palette selon genre/titre, barres = densité de notes mesurée par
 * section (ou par pattern sans sections). Le canvas de l'UI la rend
 * en PNG carré exportable.
 */
export function coverForgeSpec(project: Project): CoverSpec {
  let hash = 2166136261;
  const key = `${project.name}|${project.genre ?? ''}|${project.bpm}`;
  for (let i = 0; i < key.length; i++) { hash ^= key.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  const palette = COVER_PALETTES[Math.abs(hash) % COVER_PALETTES.length]!;
  const density = (pattern: Pattern, muted: string[]) => {
    const audible = project.tracks.filter((t) => !muted.includes(t.id));
    const notes = audible.reduce((n, t) => n + (pattern.notes[t.id]?.length ?? 0), 0);
    return Math.min(1, notes / Math.max(1, audible.length * pattern.length));
  };
  const bars = project.sections.length
    ? project.sections.map((s) => {
      const pattern = project.patterns.find((p) => p.id === s.patternId) ?? project.patterns[0]!;
      return Math.round(density(pattern, s.muted) * 100) / 100;
    })
    : project.patterns.map((p) => Math.round(density(p, []) * 100) / 100);
  return {
    title: project.name,
    subtitle: `${genreById(project.genre).name} · ${project.bpm} BPM`,
    palette,
    bars: bars.length ? bars : [0.3],
    seed: hash >>> 0,
    summary: `Pochette dérivée de « ${project.name} » : ${bars.length} barre(s) de densité réelle (${bars.map((b) => Math.round(b * 100)).join('/')} %), palette déterministe. Export PNG carré depuis le module.`,
  };
}

/* -------------------------------------------------------- SmartSearch */

export interface SearchEntry {
  id: string;
  kind: string;
  label: string;
  text: string;
}

export interface RankedHit extends SearchEntry {
  score: number;
  snippet: string;
}

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Recherche locale classée : insensible aux accents, tous les mots
 * doivent matcher (préfixe accepté), score par position/fréquence.
 * Sert au workspace comme au projet (pistes/patterns/sections).
 */
export function smartSearch(entries: SearchEntry[], query: string, limit = 30): RankedHit[] {
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const hits: RankedHit[] = [];
  for (const entry of entries) {
    const label = fold(entry.label);
    const text = fold(entry.text);
    let score = 0;
    let ok = true;
    for (const token of tokens) {
      const inLabel = label.indexOf(token);
      const inText = text.indexOf(token);
      if (inLabel < 0 && inText < 0) { ok = false; break; }
      if (inLabel === 0) score += 10;
      else if (inLabel > 0) score += 6;
      if (inText >= 0) score += Math.max(1, 4 - Math.floor(inText / 60));
    }
    if (!ok) continue;
    const first = Math.max(0, text.indexOf(tokens[0]!) - 24);
    hits.push({
      ...entry, score,
      snippet: entry.text.slice(first, first + 110) || entry.label,
    });
  }
  return hits.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label)).slice(0, limit);
}

/** Entrées cherchables du projet BeatCrew ouvert. */
export function projectSearchEntries(project: Project): SearchEntry[] {
  const entries: SearchEntry[] = [{
    id: project.id, kind: 'projet', label: project.name,
    text: `${project.name} ${project.genre ?? ''} ${project.mood ?? ''} ${project.bpm} BPM swing ${project.swing}`,
  }];
  for (const track of project.tracks) {
    const notes = project.patterns.reduce((n, p) => n + (p.notes[track.id]?.length ?? 0), 0);
    entries.push({
      id: track.id, kind: 'piste', label: track.name,
      text: `${track.name} rôle ${track.role} type ${track.kind} ${track.drum?.type ?? track.synth?.preset ?? track.bass?.preset ?? ''} ${notes} notes`,
    });
  }
  for (const pattern of project.patterns) {
    const notes = Object.values(pattern.notes).reduce((n, l) => n + l.length, 0);
    const chords = (project.chords[pattern.id] ?? []).map((c) => c.name).join(' ');
    entries.push({
      id: pattern.id, kind: 'pattern', label: pattern.name,
      text: `${pattern.name} ${pattern.part ?? ''} ${Math.round(pattern.length / 16)} mesures ${notes} notes accords ${chords}`,
    });
  }
  for (const section of project.sections) {
    entries.push({
      id: section.id, kind: 'section', label: section.name,
      text: `${section.name} ${section.bars} mesures pattern ${project.patterns.find((p) => p.id === section.patternId)?.name ?? ''}`,
    });
  }
  return entries;
}

/* ------------------------------------------- VinylLab / ListeningWorlds */

function onePoleLowpass(data: Float32Array, hz: number, sampleRate: number): Float32Array {
  const a = 1 - Math.exp((-2 * Math.PI * hz) / sampleRate);
  const out = new Float32Array(data.length);
  let y = 0;
  for (let i = 0; i < data.length; i++) { y += a * (data[i]! - y); out[i] = y; }
  return out;
}

function onePoleHighpass(data: Float32Array, hz: number, sampleRate: number): Float32Array {
  const lp = onePoleLowpass(data, hz, sampleRate);
  const out = new Float32Array(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i]! - lp[i]!;
  return out;
}

export interface ProcessedAudio {
  audio: AudioData;
  summary: string;
  data: Record<string, unknown>;
}

function measure(audio: AudioData) {
  const l = measureLoudness(audio);
  const b = spectralBalance(audio);
  return {
    lufs: Math.round(l.lufs * 10) / 10,
    truePeakDb: Math.round(l.truePeakDb * 10) / 10,
    sub: Math.round(b.sub * 100), air: Math.round(b.air * 100),
    centroid: Math.round(b.centroid),
  };
}

/**
 * Monde d'écoute appliqué au rendu réel du projet (filtres + mono +
 * renfort grave), mesures avant/après. Approximation d'appareil
 * étiquetée, jamais une mesure de l'appareil.
 */
export function listeningWorldProcess(audio: AudioData, worldId: string): ProcessedAudio {
  const world = LISTENING_WORLDS[worldId] ?? LISTENING_WORLDS.casque!;
  const before = measure(audio);
  let channels = audio.channels.map((ch) => {
    let out = onePoleHighpass(ch, world.highpassHz, audio.sampleRate);
    out = onePoleLowpass(out, world.lowpassHz, audio.sampleRate);
    out = onePoleLowpass(out, world.lowpassHz, audio.sampleRate);
    if (world.bassBoostDb > 0) {
      const low = onePoleLowpass(ch, 150, audio.sampleRate);
      const gain = Math.pow(10, world.bassBoostDb / 20) - 1;
      for (let i = 0; i < out.length; i++) out[i] = out[i]! + low[i]! * gain;
    }
    return out;
  });
  if (world.mono && channels.length > 1) {
    const len = channels[0]!.length;
    const mono = new Float32Array(len);
    for (let i = 0; i < len; i++) mono[i] = (channels[0]![i]! + channels[1]![i]!) / 2;
    channels = [mono, mono.slice()];
  }
  const out: AudioData = { sampleRate: audio.sampleRate, channels };
  const after = measure(out);
  return {
    audio: out,
    summary: `Rendu filtré « ${world.label} » (${world.note}) : LUFS ${before.lufs} → ${after.lufs}, sub ${before.sub} % → ${after.sub} %, air ${before.air} % → ${after.air} %, centroïde ${before.centroid} → ${after.centroid} Hz. Approximation étiquetée, pas une mesure d’appareil. Export WAV disponible.`,
    data: { kind: 'listening-world-render', world: worldId, before, after, note: world.note },
  };
}

/**
 * Caractère vinyle hors-ligne réel sur un rendu : bande passante
 * réduite, saturation douce, wow (délai modulé), crackle/hiss semés,
 * grave mono. Approximation artistique étiquetée, mesures avant/après.
 */
export function vinylProcess(
  audio: AudioData,
  opts: { amount?: number; seed?: number } = {},
): ProcessedAudio {
  const amount = Math.max(0, Math.min(1, opts.amount ?? 0.6));
  const rng = new Rng(opts.seed ?? 1977);
  const before = measure(audio);
  const sr = audio.sampleRate;
  // grave mono : composante basse commune aux deux canaux
  const lows = audio.channels.map((ch) => onePoleLowpass(ch, 180, sr));
  const channels = audio.channels.map((ch, ci) => {
    let out = onePoleHighpass(ch, 35, sr);
    out = onePoleLowpass(out, 14000 - amount * 6000, sr);
    out = onePoleLowpass(out, 14000 - amount * 6000, sr);
    if (audio.channels.length > 1) {
      const other = lows[1 - ci]!;
      const mine = lows[ci]!;
      for (let i = 0; i < out.length; i++) out[i] = out[i]! - mine[i]! * 0.7 + ((mine[i]! + other[i]!) / 2) * 0.7;
    }
    // saturation douce + wow (délai variable interpolé)
    const wowDepth = amount * 0.0018 * sr; // échantillons
    const wowRate = 0.55; // Hz, rotation 33 tours ≈ 0,55 Hz
    const src = out;
    out = new Float32Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const delay = wowDepth * (1 + Math.sin((2 * Math.PI * wowRate * i) / sr));
      const pos = Math.max(0, i - delay);
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      const x = (src[i0] ?? 0) * (1 - frac) + (src[Math.min(src.length - 1, i0 + 1)] ?? 0) * frac;
      out[i] = Math.tanh(x * (1 + amount * 0.7)) / Math.tanh(1 + amount * 0.7);
    }
    // crackle + hiss semés, niveau borné
    const crackleRate = amount * 0.00035;
    for (let i = 0; i < out.length; i++) {
      out[i] = out[i]! + (rng.next() * 2 - 1) * 0.004 * amount;
      if (rng.next() < crackleRate) {
        const amp = (rng.next() * 2 - 1) * 0.16 * amount;
        for (let k = 0; k < 24 && i + k < out.length; k++) {
          out[i + k] = out[i + k]! + amp * Math.exp(-k / 6);
        }
      }
    }
    return out;
  });
  // normalisation crête douce
  let peak = 0;
  for (const ch of channels) for (const v of ch) peak = Math.max(peak, Math.abs(v));
  if (peak > 0.92) {
    const g = 0.92 / peak;
    for (const ch of channels) for (let i = 0; i < ch.length; i++) ch[i] = ch[i]! * g;
  }
  const out: AudioData = { sampleRate: sr, channels };
  const after = measure(out);
  return {
    audio: out,
    summary: `Vinyle appliqué au rendu (intensité ${Math.round(amount * 100)} % : bande réduite, saturation douce, wow 0,55 Hz, crackle semé, grave mono) : LUFS ${before.lufs} → ${after.lufs}, air ${before.air} % → ${after.air} %, centroïde ${before.centroid} → ${after.centroid} Hz. Caractère approché, étiqueté. Export WAV disponible.`,
    data: { kind: 'vinyllab-render', amount, before, after },
  };
}
