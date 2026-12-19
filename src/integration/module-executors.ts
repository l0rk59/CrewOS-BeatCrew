// Exécuteurs réels des modules CrewOS (vague 5).
//
// Avant : DrumLab/BassLab/MelodyLab/ChordForge ne généraient que des
// fiches (grille 16 pas générique, patch aléatoire, progression
// i–VI–III–VII figée), MixCheck n'analysait que des fichiers importés,
// ArrangementMap affichait une structure de référence inventée,
// RightsLedger un split d'exemple 70/30, HearingGuard une session
// fictive de 90 min, SampleChopLab déclarait « timestretch non
// implémenté » alors que le WSOLA existe, et les 12 modules phase 7
// créaient le même élément générique (avec une fausse latence
// `performance.now() % 20`).
//
// Ici, chaque module branche le moteur existant sur le projet BeatCrew
// réel : génération des agents (drums/bass/melody/harmony), mesures DSP
// (LUFS/spectre), arrangement du genre, splits éditables calculés,
// dose d'écoute journalisée, chop WSOLA/pitch/reverse sur l'audio
// importé. Fonctions pures : projet en entrée, projet + résumé honnête
// en sortie ; l'UI applique via le store BeatCrew (undo inclus).
// Aucune mesure inventée : sans audio rendu, MixCheck le dit.

import { genreById } from '../agents/genres';
import { generateBass } from '../agents/music/bass';
import { generateDrums, type DrumTrackRef } from '../agents/music/drums';
import { chordPart, writeHarmony } from '../agents/music/harmony';
import { expressionFor, generateCounter, generateMelody } from '../agents/music/melody';
import { buildSections, describeSections } from '../agents/music/arrange';
import { detectOnsets, measureLoudness, spectralBalance } from '../audio/dsp/analysis';
import { pitchShift, reverseAudio, sliceAudio, timeStretch } from '../audio/dsp/edit';
import { makeBassTrack, makeDrumTrack, makeSynthTrack } from '../core/project';
import { Rng } from '../core/random';
import type { AudioData, ChordInfo, Note, Pattern, Project, Track, TrackRole } from '../core/types';
import { resolveArtistName } from '../state/settings';

export interface ExecutorResult {
  project: Project;
  /** résumé lisible, affiché tel quel (faits seulement) */
  summary: string;
  /** données spécifiques consignées dans la fiche du module */
  data: Record<string, unknown>;
}

/** Helpers projet partagés avec module-engines (même sémantique). */
export const clone = (p: Project): Project => JSON.parse(JSON.stringify(p)) as Project;

export function pickPattern(project: Project, patternId?: string): Pattern {
  return project.patterns.find((p) => p.id === patternId) ?? project.patterns[0]!;
}

export const barsOf = (pattern: Pattern) => Math.max(1, Math.round(pattern.length / 16));

/** Accords du pattern, ou progression du genre écrite par Harmo si absente. */
function ensureChords(project: Project, pattern: Pattern, rng: Rng): { chords: ChordInfo[]; written: boolean } {
  const existing = project.chords[pattern.id];
  if (existing?.length) return { chords: existing, written: false };
  const genre = genreById(project.genre);
  const harmony = writeHarmony(genre, project.key, {
    bars: barsOf(pattern), complexity: project.crew?.complexity ?? 0.55, mood: project.mood,
  }, rng);
  project.chords[pattern.id] = harmony.chords;
  return { chords: harmony.chords, written: true };
}

export function ensureTrack(project: Project, role: TrackRole, make: () => Track): { track: Track; created: boolean } {
  const existing = project.tracks.find((t) => t.role === role);
  if (existing) return { track: existing, created: false };
  const track = make();
  project.tracks.push(track);
  for (const pattern of project.patterns) pattern.notes[track.id] = pattern.notes[track.id] ?? [];
  return { track, created: true };
}

const noteCount = (notes: Record<string, Note[]>) =>
  Object.values(notes).reduce((n, list) => n + list.length, 0);

/* ---------------------------------------------------------- DrumLab */

export function drumLabGenerate(input: Project, opts: { seed?: number; patternId?: string } = {}): ExecutorResult {
  const project = clone(input);
  const pattern = pickPattern(project, opts.patternId);
  const genre = genreById(project.genre);
  const rng = new Rng(opts.seed ?? Date.now());
  // Kit réel du genre : pistes drum existantes, sinon création depuis
  // les specs du genre (présence ≥ 0,5, kick/snare/hat toujours).
  let drumTracks = project.tracks.filter((t) => t.kind === 'drum');
  let created = 0;
  if (drumTracks.length < 3) {
    for (const spec of genre.drums) {
      if (project.tracks.some((t) => t.role === spec.role && t.drum?.type === spec.type)) continue;
      if ((spec.presence ?? 1) < 0.5 && !['kick', 'snare', 'hat'].includes(spec.role)) continue;
      const track = makeDrumTrack(spec.type, { role: spec.role, name: spec.name, sound: spec.sound });
      project.tracks.push(track);
      created++;
    }
    drumTracks = project.tracks.filter((t) => t.kind === 'drum');
  }
  const refs: DrumTrackRef[] = drumTracks.map((t) => ({ id: t.id, role: t.role, type: t.drum?.type ?? 'perc' }));
  const result = generateDrums(genre, refs, {
    bars: barsOf(pattern),
    density: (project.crew?.energy ?? 0.6) * 1.2 - 0.4,
    rolls: 1,
    complexity: project.crew?.complexity ?? 0.55,
    variant: 'A',
    fill: true,
    extras: true,
  }, rng);
  for (const [trackId, notes] of Object.entries(result.notes)) pattern.notes[trackId] = notes;
  const total = noteCount(result.notes);
  return {
    project,
    summary: `Kicko a programmé ${total} coups sur ${drumTracks.length} pistes (${genre.name}, pattern « ${pattern.name} »${created ? `, ${created} piste(s) de kit créée(s)` : ''}). ${result.report}. Écoute dans le Studio, annulable (Ctrl+Z).`,
    data: { kind: 'drumlab-generation', genre: genre.id, pattern: pattern.name, notes: total, score: Math.round(result.score * 100), report: result.report, realGroove: result.real },
  };
}

/* ---------------------------------------------------------- BassLab */

export function bassLabGenerate(input: Project, opts: { seed?: number; patternId?: string } = {}): ExecutorResult {
  const project = clone(input);
  const pattern = pickPattern(project, opts.patternId);
  const genre = genreById(project.genre);
  const rng = new Rng(opts.seed ?? Date.now());
  const { chords, written } = ensureChords(project, pattern, rng);
  const { track, created } = ensureTrack(project, 'bass', () => makeBassTrack(genre.bass.preset));
  const kickTrack = project.tracks.find((t) => t.role === 'kick');
  const kick = kickTrack ? pattern.notes[kickTrack.id] ?? [] : [];
  const result = generateBass(project.key, chords, kick, {
    bars: barsOf(pattern),
    style: genre.bass.style,
    glide: genre.bass.glide,
    octaveJumps: genre.bass.octaveJumps,
    low: genre.bass.low,
    high: genre.bass.high,
    complexity: project.crew?.complexity ?? 0.55,
    density: project.crew?.energy ?? 0.6,
    variation: true,
    turnaround: true,
  }, rng);
  pattern.notes[track.id] = result.notes;
  return {
    project,
    summary: `Subby a écrit ${result.notes.length} notes de basse (${genre.bass.style}, suit ${kick.length} coups de kick${written ? ', accords écrits par Harmo au passage' : ''}${created ? ', piste créée' : ''}) sur « ${pattern.name} ». ${result.report}.`,
    data: { kind: 'basslab-generation', style: genre.bass.style, notes: result.notes.length, chords: chords.map((c) => c.name), report: result.report },
  };
}

/* -------------------------------------------------------- MelodyLab */

export function melodyLabGenerate(input: Project, opts: { seed?: number; patternId?: string } = {}): ExecutorResult {
  const project = clone(input);
  const pattern = pickPattern(project, opts.patternId);
  const genre = genreById(project.genre);
  const rng = new Rng(opts.seed ?? Date.now());
  const { chords, written } = ensureChords(project, pattern, rng);
  const preset = genre.melody?.presets[0] ?? 'piano';
  const { track, created } = ensureTrack(project, 'melody', () => makeSynthTrack('melody', preset));
  const result = generateMelody(project.key, chords, {
    bars: barsOf(pattern),
    style: genre.melody?.style ?? 'hook',
    density: genre.melody?.density ?? 0.55,
    low: 60,
    high: 84,
    triplets: genre.melody?.triplets ?? 0.1,
    complexity: project.crew?.complexity ?? 0.55,
    expression: expressionFor(project.mood ?? '', genre.id),
  }, rng);
  pattern.notes[track.id] = result.notes;
  return {
    project,
    summary: `Mélo a composé ${result.notes.length} notes (motif ${result.motif.cellBars} mesure(s), note critique ${Math.round(result.score * 100)}/100${written ? ', accords écrits par Harmo au passage' : ''}${created ? ', piste créée' : ''}) sur « ${pattern.name} ». ${result.report}.`,
    data: { kind: 'melodylab-generation', notes: result.notes.length, score: Math.round(result.score * 100), motifBars: result.motif.cellBars, chords: chords.map((c) => c.name), report: result.report },
  };
}

/* ------------------------------------------------------- ChordForge */

export function chordForgeGenerate(input: Project, opts: { seed?: number; patternId?: string } = {}): ExecutorResult {
  const project = clone(input);
  const pattern = pickPattern(project, opts.patternId);
  const genre = genreById(project.genre);
  const rng = new Rng(opts.seed ?? Date.now());
  const bars = barsOf(pattern);
  const harmony = writeHarmony(genre, project.key, {
    bars, complexity: project.crew?.complexity ?? 0.55, mood: project.mood,
  }, rng);
  project.chords[pattern.id] = harmony.chords;
  const preset = genre.chords?.presets[0] ?? 'piano';
  const { track, created } = ensureTrack(project, 'chords', () => makeSynthTrack('chords', preset));
  const melodyTrack = project.tracks.find((t) => t.role === 'melody');
  const notes = chordPart(harmony.chords, {
    rhythm: genre.chords?.rhythm ?? 'sustain',
    low: genre.chords?.low ?? 48,
    high: genre.chords?.high ?? 72,
    bars,
    avoid: melodyTrack ? pattern.notes[melodyTrack.id] : undefined,
  }, rng);
  pattern.notes[track.id] = notes;
  return {
    project,
    summary: `Harmo a écrit ${harmony.chords.map((c) => c.name).join(' – ')} (${harmony.numerals}) et ${notes.length} notes d'accords voicées sur « ${pattern.name} »${created ? ' (piste créée)' : ''}. Basse et mélodie suivront cette grille.`,
    data: { kind: 'chordforge-generation', chords: harmony.chords.map((c) => c.name), numerals: harmony.numerals, scale: harmony.scale, notes: notes.length },
  };
}

/* ---------------------------------------------------- ArrangementMap */

export interface ArrangementSectionInfo {
  name: string;
  bars: number;
  pattern: string;
  mutedRoles: string[];
  /** densité de notes réelle du pattern dans cette section, 0..1 */
  density: number;
  energy: number;
}

export function arrangementMapApply(input: Project): ExecutorResult & { sections: ArrangementSectionInfo[] } {
  const project = clone(input);
  const genre = genreById(project.genre);
  const patternA = project.patterns[0]!;
  const patternB = project.patterns[1] ?? patternA;
  project.sections = buildSections(project.tracks, genre, patternA.id, patternB.id, true);
  const densityOf = (pattern: Pattern, muted: string[]) => {
    const audible = project.tracks.filter((t) => !muted.includes(t.id));
    const notes = audible.reduce((n, t) => n + (pattern.notes[t.id]?.length ?? 0), 0);
    const capacity = Math.max(1, audible.length * pattern.length);
    return Math.min(1, notes / capacity);
  };
  const sections: ArrangementSectionInfo[] = project.sections.map((s) => {
    const pattern = project.patterns.find((p) => p.id === s.patternId) ?? patternA;
    const density = densityOf(pattern, s.muted);
    return {
      name: s.name,
      bars: s.bars,
      pattern: pattern.name,
      mutedRoles: project.tracks.filter((t) => s.muted.includes(t.id)).map((t) => t.role),
      density: Math.round(density * 100) / 100,
      energy: Math.round(density * 100) / 10,
    };
  });
  return {
    project,
    sections,
    summary: `Archi a structuré « ${project.name} » : ${describeSections(project.sections, project.bpm)}. Énergies mesurées sur la densité réelle des notes, pas inventées.`,
    data: { kind: 'arrangementmap', genre: genre.id, sections },
  };
}

/* --------------------------------------------------------- MixCheck */

export interface MixCheckTrack {
  name: string;
  role: TrackRole;
  notes: number;
  volumeDb: number;
  pan: number;
  reverb: number;
  delay: number;
  muted: boolean;
}

export interface MixCheckReport {
  project: string;
  bpm: number;
  tracks: MixCheckTrack[];
  /** mesures du rendu, seulement si un audio a été fourni */
  loudness: { lufs: number; truePeakDb: number; peakDb: number; lra: number } | null;
  balance: { sub: number; low: number; mid: number; high: number; air: number; centroid: number } | null;
  /** constats dérivés des données réelles, jamais de score inventé */
  findings: string[];
}

export function mixCheckProject(project: Project, audio?: AudioData): MixCheckReport {
  const pattern = project.patterns[0]!;
  const tracks: MixCheckTrack[] = project.tracks.map((t) => ({
    name: t.name,
    role: t.role,
    notes: project.patterns.reduce((n, p) => n + (p.notes[t.id]?.length ?? 0), 0),
    volumeDb: t.mixer.volume,
    pan: t.mixer.pan,
    reverb: t.mixer.reverb,
    delay: t.mixer.delay,
    muted: t.mixer.mute,
  }));
  const findings: string[] = [];
  const empty = tracks.filter((t) => t.notes === 0 && !t.muted);
  if (empty.length) findings.push(`${empty.length} piste(s) sans aucune note : ${empty.map((t) => t.name).join(', ')}.`);
  const kick = project.tracks.find((t) => t.role === 'kick');
  const bass = project.tracks.find((t) => t.role === 'bass');
  if (kick && bass) {
    const kickSteps = new Set((pattern.notes[kick.id] ?? []).map((n) => Math.round(n.step)));
    const bassNotes = pattern.notes[bass.id] ?? [];
    const overlap = bassNotes.filter((n) => kickSteps.has(Math.round(n.step))).length;
    if (bassNotes.length) {
      findings.push(`Basse/kick : ${overlap}/${bassNotes.length} notes de basse tombent sur un kick (sidechain basse : ${Math.round((bass.mixer.sidechain ?? 0) * 100)} %).`);
    }
    if ((bass.mixer.pan ?? 0) !== 0) findings.push(`Basse panoramiquée à ${bass.mixer.pan} : les graves gagnent à rester au centre (mono).`);
  }
  const wet = tracks.filter((t) => t.reverb > 0.6);
  if (wet.length) findings.push(`Reverb très ouverte (> 60 %) sur : ${wet.map((t) => t.name).join(', ')} — risque de flou, compare en A/B.`);
  if (!project.sections.length) findings.push('Aucune section d’arrangement : le morceau est une boucle, passe par ArrangementMap.');
  if (project.master.ceiling > -0.3) findings.push(`Plafond master à ${project.master.ceiling} dBFS : vise ≤ −1 dBTP pour le streaming.`);
  let loudness: MixCheckReport['loudness'] = null;
  let balance: MixCheckReport['balance'] = null;
  if (audio && (audio.channels[0]?.length ?? 0) > 0) {
    const l = measureLoudness(audio);
    loudness = {
      lufs: Math.round(l.lufs * 10) / 10,
      truePeakDb: Math.round(l.truePeakDb * 10) / 10,
      peakDb: Math.round(l.peakDb * 10) / 10,
      lra: Math.round(l.lra * 10) / 10,
    };
    const b = spectralBalance(audio);
    balance = {
      sub: Math.round(b.sub * 100), low: Math.round(b.low * 100), mid: Math.round(b.mid * 100),
      high: Math.round(b.high * 100), air: Math.round(b.air * 100), centroid: Math.round(b.centroid),
    };
    if (loudness.truePeakDb > -1) findings.push(`True-peak mesuré ${loudness.truePeakDb} dBTP : au-dessus de −1, les plateformes vont limiter.`);
    if (balance.sub > 45) findings.push(`Sub (20–60 Hz) = ${balance.sub} % de l'énergie : vérifie sur petit haut-parleur, le reste risque de disparaître.`);
    if (balance.air < 2) findings.push(`Air (6–20 kHz) = ${balance.air} % : mix peut-être voilé, compare à une référence.`);
  } else {
    findings.push('Pas de rendu audio fourni : constats structurels seulement, aucun LUFS inventé. Lance « Analyser le projet (rendu) » pour les mesures.');
  }
  return { project: project.name, bpm: project.bpm, tracks, loudness, balance, findings };
}

/* ------------------------------------------------------ RightsLedger */

export interface SplitContributor {
  name: string;
  role: string;
  percent: number;
}

export interface SplitResult {
  ok: boolean;
  total: number;
  error?: string;
  contributors: Array<SplitContributor & { amount?: number }>;
}

/** Splits réels : validation, normalisation optionnelle, montants exacts. */
export function computeSplits(
  contributors: SplitContributor[],
  opts: { amountEur?: number; normalize?: boolean } = {},
): SplitResult {
  const clean = contributors
    .map((c) => ({ name: c.name.trim(), role: c.role.trim() || 'contributeur', percent: Number(c.percent) }))
    .filter((c) => c.name.length > 0);
  if (!clean.length) return { ok: false, total: 0, error: 'Aucun contributeur : ajoute au moins un nom.', contributors: [] };
  if (clean.some((c) => !Number.isFinite(c.percent) || c.percent < 0 || c.percent > 100)) {
    return { ok: false, total: 0, error: 'Chaque pourcentage doit être entre 0 et 100.', contributors: clean };
  }
  let list = clean;
  let total = clean.reduce((n, c) => n + c.percent, 0);
  if (opts.normalize && total > 0 && Math.abs(total - 100) >= 0.01) {
    // Normalisation à somme exacte 100,00 : le reste d'arrondi va au
    // plus gros contributeur, jamais perdu ni inventé.
    list = clean.map((c) => ({ ...c, percent: Math.round((c.percent / total) * 10000) / 100 }));
    const drift = Math.round((100 - list.reduce((n, c) => n + c.percent, 0)) * 100) / 100;
    const biggest = list.reduce((a, b) => (b.percent > a.percent ? b : a));
    biggest.percent = Math.round((biggest.percent + drift) * 100) / 100;
    total = 100;
  }
  const ok = Math.abs(total - 100) < 0.01;
  return {
    ok,
    total: Math.round(total * 100) / 100,
    ...(ok ? {} : { error: `Total ${Math.round(total * 100) / 100} % ≠ 100 % : ajuste ou normalise.` }),
    contributors: list.map((c) => ({
      ...c,
      ...(opts.amountEur !== undefined && Number.isFinite(opts.amountEur)
        ? { amount: Math.round(opts.amountEur * c.percent) / 100 }
        : {}),
    })),
  };
}

/**
 * Contributeurs par défaut honnêtes : l'artiste réglé (Préférences,
 * défaut neutre) seul à 100 % tant qu'aucun collaborateur réel n'est
 * déclaré (pas de « Collaborateur 30 % » fictif). Les samples du
 * projet sont listés en clearance à vérifier, pas en parts inventées.
 */
export function defaultContributors(project: Project, artistName?: string): SplitContributor[] {
  const name = artistName?.trim() || resolveArtistName();
  return [{ name, role: `auteur-compositeur / producteur de « ${project.name} »`, percent: 100 }];
}

/* ----------------------------------------------------- HearingGuard */

export interface HearingSession {
  minutes: number;
  /** niveau estimé déclaré par Lorenzo, non calibré */
  levelDbApprox: number;
  at: string;
}

export function hearingDose(sessions: HearingSession[]): {
  totalMinutes: number;
  dose: number;
  advice: string;
  warning: string;
} {
  const totalMinutes = sessions.reduce((n, s) => n + Math.max(0, s.minutes), 0);
  const dose = sessions.reduce(
    (n, s) => n + Math.max(0, s.minutes) * Math.pow(2, (s.levelDbApprox - 85) / 3),
    0,
  );
  return {
    totalMinutes: Math.round(totalMinutes * 10) / 10,
    dose: Math.round(dose),
    advice: dose > 240
      ? 'Dose élevée : pause longue recommandée avant de réécouter fort.'
      : dose > 120
        ? 'Pause recommandée : sors du casque quelques minutes.'
        : 'Dose modérée : continue avec des pauses régulières.',
    warning: 'Estimation à partir du niveau déclaré, non calibrée : pas un avis médical, pas une mesure SPL.',
  };
}

/* ---------------------------------------------------- SampleChopLab */

export interface ChopResult {
  audio: AudioData;
  slices: Array<{ index: number; startSec: number; endSec: number }>;
  summary: string;
}

/**
 * Chop réel : détection d'onsets (ou grille), timestretch WSOLA vers le
 * BPM cible, pitch shift et reverse optionnels — sur l'audio importé,
 * pas sur une démo. Le facteur est borné (0,5–2) pour rester musical.
 */
export function chopAudio(
  audio: AudioData,
  opts: { slices?: number; sourceBpm?: number; targetBpm?: number; pitchSemitones?: number; reverse?: boolean } = {},
): ChopResult {
  const duration = (audio.channels[0]?.length ?? 0) / audio.sampleRate;
  const count = Math.max(2, Math.min(64, opts.slices ?? 16));
  const onsets = detectOnsets(audio).filter((t) => t > 0.02 && t < duration - 0.02);
  const starts = onsets.length >= count - 1
    ? [0, ...onsets.slice(0, count - 1)]
    : Array.from({ length: count }, (_, i) => (duration * i) / count);
  const slices = starts.map((startSec, i) => ({
    index: i,
    startSec: Math.round(startSec * 1000) / 1000,
    endSec: Math.round((starts[i + 1] ?? duration) * 1000) / 1000,
  }));
  let out = audio;
  const notes: string[] = [
    onsets.length >= count - 1
      ? `${count} slices sur onsets détectés`
      : `${count} slices en grille régulière (onsets insuffisants : ${onsets.length})`,
  ];
  if (opts.sourceBpm && opts.targetBpm && opts.sourceBpm > 0 && opts.targetBpm > 0) {
    const factor = Math.max(0.5, Math.min(2, opts.sourceBpm / opts.targetBpm));
    if (Math.abs(factor - 1) > 0.01) {
      out = timeStretch(out, factor);
      notes.push(`timestretch WSOLA ×${factor.toFixed(2)} (${opts.sourceBpm} → ${opts.targetBpm} BPM, hauteur préservée)`);
    }
  }
  if (opts.pitchSemitones) {
    out = pitchShift(out, Math.max(-12, Math.min(12, opts.pitchSemitones)));
    notes.push(`pitch ${opts.pitchSemitones > 0 ? '+' : ''}${opts.pitchSemitones} demi-tons (durée préservée)`);
  }
  if (opts.reverse) {
    out = reverseAudio(out);
    notes.push('reverse');
  }
  return { audio: out, slices, summary: notes.join(' · ') };
}

/** Extrait une slice en audio autonome (export SampleVault). */
export function sliceToAudio(audio: AudioData, startSec: number, endSec: number): AudioData {
  return sliceAudio(audio, startSec, endSec);
}

/* ------------------------------------------------- phase 7 spécifique */

/** Signature sonore dérivée du projet réel (pas d'un seed générique). */
export function signatureFromProject(project: Project, tasteTags: string[] = []): Record<string, unknown> {
  const notes = project.patterns.flatMap((p) => Object.values(p.notes).flat());
  return {
    kind: 'signature',
    project: project.name,
    genre: project.genre ?? 'non déclaré',
    mood: project.mood ?? 'non déclaré',
    bpm: project.bpm,
    swing: project.swing,
    key: project.key,
    tracks: project.tracks.map((t) => `${t.role}:${t.name}`),
    microtonalNotes: notes.filter((n) => n.cents).length,
    ornaments: [...new Set(notes.map((n) => n.ornament).filter(Boolean))],
    vision: project.crew?.vision?.signature ?? null,
    tasteTags,
    note: 'Signature calculée depuis le projet ouvert ; elle évolue avec lui, aucun profil figé.',
  };
}

/** Intervalles mélodiques (empreinte locale d'originalité). */
export function melodyIntervals(project: Project): number[] {
  const melody = project.tracks.find((t) => t.role === 'melody');
  if (!melody) return [];
  const notes = project.patterns
    .flatMap((p) => p.notes[melody.id] ?? [])
    .sort((a, b) => a.step - b.step);
  return notes.slice(1).map((n, i) => n.pitch - notes[i]!.pitch);
}

/**
 * Similarité locale contre TON catalogue (fiches OriginalityGuard
 * précédentes) : Jaccard sur les bigrammes d'intervalles. Pas un
 * jugement juridique, pas une comparaison au catalogue mondial.
 */
export function originalityLocal(
  project: Project,
  catalogue: Array<{ title: string; intervals: number[] }>,
): { intervals: number; closest: { title: string; similarity: number } | null; note: string } {
  const mine = melodyIntervals(project);
  const bigrams = (xs: number[]) => new Set(xs.slice(1).map((x, i) => `${xs[i]},${x}`));
  const mySet = bigrams(mine);
  let closest: { title: string; similarity: number } | null = null;
  for (const entry of catalogue) {
    const other = bigrams(entry.intervals);
    if (!mySet.size || !other.size) continue;
    const inter = [...mySet].filter((x) => other.has(x)).length;
    const union = new Set([...mySet, ...other]).size;
    const similarity = Math.round((inter / union) * 1000) / 1000;
    if (!closest || similarity > closest.similarity) closest = { title: entry.title, similarity };
  }
  return {
    intervals: mine.length,
    closest,
    note: catalogue.length
      ? 'Comparaison locale à tes propres fiches seulement : ni avis juridique, ni recherche mondiale.'
      : 'Catalogue local vide : cette fiche devient la première référence. Aucune comparaison externe prétendue.',
  };
}

/** Contre-chant réel des bandmates (moteur generateCounter). */
export function bandmatesCounter(input: Project, opts: { seed?: number; patternId?: string } = {}): ExecutorResult {
  const project = clone(input);
  const pattern = pickPattern(project, opts.patternId);
  const rng = new Rng(opts.seed ?? Date.now());
  const { chords } = ensureChords(project, pattern, rng);
  const melodyTrack = project.tracks.find((t) => t.role === 'melody');
  const main = melodyTrack ? pattern.notes[melodyTrack.id] ?? [] : [];
  if (!main.length) {
    return {
      project: input,
      summary: 'Aucune mélodie dans le pattern : les bandmates n’ont rien à répondre. Génère d’abord une mélodie (MelodyLab ou Créer).',
      data: { kind: 'bandmates', notes: 0, blocked: 'mélodie absente' },
    };
  }
  const genre = genreById(project.genre);
  const preset = genre.counter?.presets[0] ?? genre.melody?.presets[0] ?? 'piano';
  const { track, created } = ensureTrack(project, 'counter', () => makeSynthTrack('counter', preset));
  const notes = generateCounter(project.key, chords, main, {
    bars: barsOf(pattern), low: 55, high: 79,
  }, rng);
  pattern.notes[track.id] = notes;
  return {
    project,
    summary: `Mélo (bandmates) répond à ta mélodie : ${notes.length} notes de contre-chant sur « ${pattern.name} »${created ? ' (piste créée)' : ''}, dans les silences de la ligne principale.`,
    data: { kind: 'bandmates', notes: notes.length, mainNotes: main.length },
  };
}

/** Presets d'écoute : filtres réels sur le rendu (module-engines), approximations étiquetées. */
export const LISTENING_WORLDS: Record<string, {
  label: string; lowpassHz: number; highpassHz: number; mono: boolean; bassBoostDb: number; note: string;
}> = {
  voiture: { label: 'Voiture', lowpassHz: 9000, highpassHz: 60, mono: false, bassBoostDb: 4, note: 'approximation : graves gonflés, aigus voilés' },
  telephone: { label: 'Téléphone', lowpassHz: 6500, highpassHz: 400, mono: true, bassBoostDb: 0, note: 'approximation : mono, pas de sub, médiums en avant' },
  club: { label: 'Club', lowpassHz: 16000, highpassHz: 30, mono: false, bassBoostDb: 3, note: 'approximation : sub présent, aigus ouverts' },
  casque: { label: 'Casque', lowpassHz: 20000, highpassHz: 20, mono: false, bassBoostDb: 0, note: 'référence quasi neutre' },
};

/** Parse un CSV de stats audience importé (colonnes libres, totaux réels). */
export function parseAudienceCsv(text: string): {
  rows: number;
  columns: string[];
  totals: Record<string, number>;
  error?: string;
} {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0).slice(0, 5000);
  if (lines.length < 2) return { rows: 0, columns: [], totals: {}, error: 'CSV vide ou sans lignes de données.' };
  const sep = lines[0]!.includes(';') ? ';' : ',';
  const columns = lines[0]!.split(sep).map((c) => c.trim()).slice(0, 24);
  const totals: Record<string, number> = {};
  let rows = 0;
  for (const line of lines.slice(1)) {
    const cells = line.split(sep);
    rows++;
    columns.forEach((col, i) => {
      const value = Number((cells[i] ?? '').replace(/\s/g, '').replace(',', '.'));
      if (Number.isFinite(value) && (cells[i] ?? '').trim() !== '') {
        totals[col] = Math.round(((totals[col] ?? 0) + value) * 100) / 100;
      }
    });
  }
  return { rows, columns, totals };
}

/** Carrière : compteurs réels du workspace, aucun chiffre d'audience inventé. */
export function careerSummary(input: {
  releases: Array<{ status: string }>;
  listings: number;
  rights: number;
}): Record<string, unknown> {
  const byStatus: Record<string, number> = {};
  for (const r of input.releases) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  return {
    kind: 'career',
    releases: input.releases.length,
    releasesByStatus: byStatus,
    listings: input.listings,
    rightsSheets: input.rights,
    note: 'Compteurs du workspace local seulement : aucun revenu ni audience inventés, aucun paiement réel dans l’app.',
  };
}

/** Plan de rendu distribué honnête : stems réels, cluster seulement si appairé. */
export function distributedRenderPlan(project: Project, pairedNodes: number): Record<string, unknown> {
  return {
    kind: 'distributed-render',
    stems: project.tracks.map((t) => t.name),
    sections: project.sections.length,
    pairedNodes,
    mode: pairedNodes > 0 ? 'cluster appairé (transport LAN Studio OS)' : 'local uniquement (aucun nœud appairé détecté)',
    note: 'Sans appairage réel, le rendu reste local : aucune distribution simulée.',
  };
}
