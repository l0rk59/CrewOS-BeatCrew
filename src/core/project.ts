import { uid } from './random';
import {
  DEFAULT_CHANNEL,
  DEFAULT_FX,
  DEFAULT_MASTER,
  DEFAULT_SAMPLER,
  DRUM_LABELS,
  ROLE_COLORS,
  ROLE_LABELS,
  SYNTH_PRESETS,
  BASS_PRESETS,
  bassPreset,
  drumSound,
  roleForDrum,
  synthPreset,
} from './presets';
import { SCALE_NAMES } from './theory';
import { stepToSeconds } from './tempo-map';
import { defaultAudioSettings } from './audio-track';
import type { InternalPluginInstance,
  ArtDirection,
  AutoParam,
  AutomationLane,
  BankRef,
  BassPatch,
  BassType,
  ChannelSettings,
  ChordInfo,
  CrewMeta,
  DrumModel,
  DrumSound,
  DrumType,
  FxReturns,
  InstrumentModel,
  KeySignature,
  LoudnessGoal,
  MasterSettings,
  Note,
  PartKind,
  Pattern,
  PatternCycle,
  Project,
  ReferenceTrack,
  SamplerMode,
  SamplerSettings,
  Section,
  SectionFx,
  SynthPatch,
  Timbre,
  Track,
  TrackKind,
  TrackRole,
  AudioTrackSettings,
  MixBus,
  TrackRouting,
  VoicePresetId,
  Wave,
} from './types';
import { isRecord } from './util';

export function channel(over: Partial<ChannelSettings> = {}): ChannelSettings {
  return { ...DEFAULT_CHANNEL, ...over };
}

export function makeDrumTrack(type: DrumType, opts: { name?: string; role?: TrackRole; sound?: Partial<DrumSound> } = {}): Track {
  const role = opts.role ?? roleForDrum(type);
  return {
    id: uid('trk'),
    name: opts.name ?? DRUM_LABELS[type],
    kind: 'drum',
    role,
    color: ROLE_COLORS[role],
    drum: drumSound(type, opts.sound),
    chokeGroup: type === 'hat' || type === 'openhat' ? 1 : undefined,
    mixer: channel(),
  };
}

export function makeSynthTrack(role: TrackRole, preset: string, name?: string): Track {
  return {
    id: uid('trk'),
    name: name ?? `${ROLE_LABELS[role]} (${SYNTH_PRESETS[preset]?.label ?? preset})`,
    kind: 'synth',
    role,
    color: ROLE_COLORS[role],
    synth: synthPreset(preset),
    mixer: channel(),
  };
}

export function makeBassTrack(preset: string, name?: string): Track {
  return {
    id: uid('trk'),
    name: name ?? BASS_PRESETS[preset]?.label ?? 'Basse',
    kind: 'bass',
    role: 'bass',
    color: ROLE_COLORS.bass,
    bass: bassPreset(preset),
    mixer: channel(),
  };
}

export function makeSamplerTrack(
  sampleId: string,
  opts: { name?: string; role?: TrackRole; sampler?: Partial<SamplerSettings> } = {},
): Track {
  const role = opts.role ?? 'sample';
  return {
    id: uid('trk'),
    name: opts.name ?? ROLE_LABELS[role],
    kind: 'sampler',
    role,
    color: ROLE_COLORS[role],
    sampleId,
    sampler: { ...DEFAULT_SAMPLER, ...opts.sampler },
    mixer: channel(),
  };
}

export function makeAudioTrack(opts: { name?: string; role?: TrackRole; preset?: VoicePresetId } = {}): Track {
  const role = opts.role ?? 'voice';
  return {
    id: uid('trk'),
    name: opts.name ?? ROLE_LABELS[role],
    kind: 'audio',
    role,
    color: ROLE_COLORS[role],
    mixer: channel({ reverb: 0.22, delay: 0.1, comp: 0.35, lowCut: 80 }),
    audio: defaultAudioSettings(opts.preset ?? 'naturelle'),
  };
}

export function newPattern(name: string, length = 64, trackIds: string[] = []): Pattern {
  const notes: Record<string, Note[]> = {};
  for (const id of trackIds) notes[id] = [];
  return { id: uid('pat'), name, length, notes };
}

export function newSection(name: string, patternId: string, bars: number, muted: string[] = []): Section {
  return { id: uid('sec'), name, patternId, bars, muted, fx: {} };
}

/** A starting project: a basic kit, an 808 and a piano, one empty pattern. */
export function newProject(name = 'Nouveau beat'): Project {
  const tracks: Track[] = [
    makeDrumTrack('kick'),
    makeDrumTrack('snare'),
    makeDrumTrack('clap'),
    makeDrumTrack('hat'),
    makeDrumTrack('openhat'),
    makeDrumTrack('perc', { name: 'Percu' }),
    makeBassTrack('808'),
    makeSynthTrack('chords', 'piano', 'Piano'),
    makeSynthTrack('melody', 'bells', 'Cloches'),
  ];
  const pattern = newPattern('Pattern A', 64, tracks.map((t) => t.id));
  const now = Date.now();
  return {
    version: 1,
    id: uid('prj'),
    name,
    bpm: 140,
    swing: 50,
    key: { root: 5, scale: 'minor' },
    tracks,
    patterns: [pattern],
    sections: [newSection('Boucle', pattern.id, 4)],
    master: { ...DEFAULT_MASTER },
    fx: { ...DEFAULT_FX },
    chords: {},
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Projet sans rien à écouter : aucune note, aucun clip audio, aucun
 * accord écrit. C'est l'état du premier lancement (projet de départ
 * « Nouveau beat », 4 mesures vides à 140 BPM = 0:07) que le lecteur
 * présentait comme un morceau (audit vécu) : l'UI doit montrer un
 * état vide honnête, pas un faux titre avec durée et exports.
 */
export function isEmptyProject(project: Project): boolean {
  const hasNotes = project.patterns.some((pattern) =>
    Object.values(pattern.notes).some((notes) => notes.length > 0));
  if (hasNotes) return false;
  const hasClips = project.tracks.some((track) => (track.audio?.clips.length ?? 0) > 0);
  if (hasClips) return false;
  return !Object.values(project.chords).some((chords) => chords.length > 0);
}

export function stepSeconds(bpm: number): number {
  return 60 / bpm / 4;
}

/**
 * Identité stable d'une piste pour les graines de rendu (variante par
 * note, round-robin, dérive de boucle) — v12, déterminisme mesuré :
 * ces graines hashent `track.id`, un uid aléatoire (crypto.randomUUID)
 * recréé à chaque génération. Même graine de brief, mêmes notes
 * (tournoi identique, 159-481 ms pour un budget de 3000 : pas le
 * budget), mais micro-désaccord/gain/attaque par note, prises
 * round-robin et humanisation de boucle différents à chaque tirage :
 * le mix/master mesurés variaient (drive amapiano 7,5/6,8/7,3 dB sur
 * 3 tirages mêmes graines, ~0,7 dB de loudness). La clé ne contient
 * que l'identité musicale (rôle, type, instrument) + le rang parmi
 * les pistes identiques : renommer une piste ne change pas son jeu,
 * deux pistes jumelles restent différenciées, et un projet régénéré
 * à graine égale rend à l'identique. Un projet existant voit ses
 * variantes re-tirées une fois (même distribution, qualité inchangée).
 */
export function stableTrackKey(project: Project, track: Track): string {
  const instrument = track.synth?.model ?? track.synth?.preset ?? track.synth?.timbre
    ?? track.bass?.type ?? track.drum?.type ?? track.kind;
  const base = `${track.role}|${track.kind}|${instrument}`;
  let occurrence = 0;
  for (const t of project.tracks) {
    if (t.id === track.id) break;
    const other = t.synth?.model ?? t.synth?.preset ?? t.synth?.timbre
      ?? t.bass?.type ?? t.drum?.type ?? t.kind;
    if (`${t.role}|${t.kind}|${other}` === base) occurrence++;
  }
  return `${base}#${occurrence}`;
}

/** Même principe pour un pattern (dérive de boucle seedée par id). */
export function stablePatternKey(project: Project, pattern: Pattern): string {
  const base = `${pattern.part ?? ''}|${pattern.name}|${pattern.length}`;
  let occurrence = 0;
  for (const p of project.patterns) {
    if (p.id === pattern.id) break;
    if (`${p.part ?? ''}|${p.name}|${p.length}` === base) occurrence++;
  }
  return `${base}#${occurrence}`;
}

export function sectionSteps(section: Section, pattern?: Pattern): number {
  if (section.cycles && pattern?.cycle) return section.cycles * pattern.cycle.cycleSteps;
  return section.bars * 16;
}

export function songSteps(project: Project): number {
  return project.sections.reduce((a, s) => a + sectionSteps(s, project.patterns.find((p) => p.id === s.patternId)), 0);
}

/**
 * Durée réelle du morceau en secondes : pas des sections
 * (sectionSteps : mesures × 16, ou cycles monde × cycleSteps —
 * JAMAIS mesures × longueur du pattern, le pattern boucle dans la
 * section) convertis par la carte tempo, comme la lecture et le
 * rendu. Source unique pour accueil, lecteur, arrangement, projet
 * et exports : un seul calcul, verrouillé par test contre la durée
 * rendue (bug terrain 2026-12-17 : accueil affichait 26:45 pour un
 * morceau de quelques minutes).
 */
export function songDurationSeconds(project: Project): number {
  return stepToSeconds(project, songSteps(project));
}

/** Position d'un pas en secondes sous la carte tempo du projet. */
export function stepPositionSeconds(project: Project, step: number): number {
  return stepToSeconds(project, step);
}

/** Format horloge m:ss (arrondi à la seconde, jamais négatif). */
export function formatClock(seconds: number): string {
  const s = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds)) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function findTrack(project: Project, id: string): Track | undefined {
  return project.tracks.find((t) => t.id === id);
}

export function findPattern(project: Project, id: string): Pattern | undefined {
  return project.patterns.find((p) => p.id === id);
}

export function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => a.step - b.step || a.pitch - b.pitch);
}

/**
 * Import boundary: everything read from a .beatcrew file, from IndexedDB or
 * written by an agent goes through normalizeProject before the UI or the
 * audio graph sees it. Types are checked field by field (unknown fields are
 * dropped), counts are capped, and every audio parameter is clamped to the
 * range the UI sliders and the Claude tools already allow, so a shared
 * project cannot crash the app, poison the graph with NaN, or come out of
 * the speakers louder than the interface itself can ask for (the master
 * volume sits after the limiter). A project the app itself produced passes
 * through unchanged.
 *
 * Count caps are far above what the agents or a human produce (a song is
 * ~15 tracks, a handful of patterns, well under 200 bars): they only stop a
 * crafted file from making rendering, export or the UI explode.
 */
const MAX_TRACKS = 128;
const MAX_PATTERNS = 128;
const MAX_SECTIONS = 128;
const MAX_BARS_PER_SECTION = 64; // set_arrangement tool bound
const MAX_TOTAL_BARS = 512;
const MAX_NOTES_PER_TRACK = 8192;
const MAX_NOTES_TOTAL = 200000;
const MAX_AUTO_POINTS = 512;
const MAX_CHORDS_PER_PATTERN = 256;
const MAX_LIBRARY = 512;
const MAX_SLICES = 128;

type Raw = Record<string, unknown>;


function rec(x: unknown): Raw {
  return isRecord(x) ? x : {};
}

/** A finite-or-infinite number clamped to [lo, hi]; anything else (NaN, string, null) becomes the fallback. */
function num(x: unknown, fallback: number, lo: number, hi: number): number {
  if (typeof x !== 'number' || Number.isNaN(x)) return fallback;
  return Math.max(lo, Math.min(hi, x));
}

function int(x: unknown, fallback: number, lo: number, hi: number): number {
  return Math.round(num(x, fallback, lo, hi));
}

function str(x: unknown, fallback: string, maxLen: number): string {
  return typeof x === 'string' && x.length > 0 ? x.slice(0, maxLen) : fallback;
}

function optStr(x: unknown, maxLen: number): string | undefined {
  return typeof x === 'string' && x.length > 0 ? x.slice(0, maxLen) : undefined;
}

function bool(x: unknown, fallback: boolean): boolean {
  return typeof x === 'boolean' ? x : fallback;
}

function oneOf<T extends string>(x: unknown, list: readonly T[], fallback: T): T {
  return typeof x === 'string' && (list as readonly string[]).includes(x) ? (x as T) : fallback;
}

function strList(x: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(x)) return [];
  const out: string[] = [];
  for (const item of x) {
    if (out.length >= maxItems) break;
    if (typeof item === 'string' && item.length > 0) out.push(item.slice(0, maxLen));
  }
  return out;
}

function numList(x: unknown, maxItems: number, lo: number, hi: number): number[] {
  if (!Array.isArray(x)) return [];
  const out: number[] = [];
  for (const item of x) {
    if (out.length >= maxItems) break;
    if (typeof item === 'number' && !Number.isNaN(item)) out.push(Math.max(lo, Math.min(hi, item)));
  }
  return out;
}

/** Keeps a usable id, regenerates a missing or duplicated one. */
function uniqueId(x: unknown, prefix: string, seen: Set<string>): string {
  let id = optStr(x, 200);
  if (!id || seen.has(id)) {
    do {
      id = uid(prefix);
    } while (seen.has(id));
  }
  seen.add(id);
  return id;
}

const TRACK_KINDS: readonly TrackKind[] = ['drum', 'synth', 'bass', 'sampler', 'audio'];
const TRACK_ROLES: readonly TrackRole[] = [
  'kick', 'snare', 'clap', 'hat', 'openhat', 'perc', 'cymbal', 'fx',
  'bass', 'chords', 'melody', 'counter', 'pad', 'arp', 'sample', 'chops', 'voice', 'audio',
];
const DRUM_TYPES: readonly DrumType[] = [
  'kick', 'kick808', 'snare', 'clap', 'snap', 'rim', 'hat', 'openhat', 'ride', 'crash',
  'tom', 'conga', 'perc', 'cowbell', 'shaker', 'woodblock', 'bongo', 'tambourine', 'clave',
  'triangle', 'riser', 'impact',
  'darbuka-dum', 'darbuka-tek', 'darbuka-ka', 'tabla-dayan', 'tabla-bayan',
  'djembe-bass', 'djembe-tone', 'djembe-slap', 'cajon-bass', 'cajon-slap', 'palmas',
  'timbale', 'agogo', 'guiro', 'shekere', 'riq', 'conga-slap', 'conga-muted',
];
const DRUM_MODELS: readonly DrumModel[] = ['classic', 'analog', 'digital', 'acoustic', 'dusty', 'hard'];
const BASS_TYPES: readonly BassType[] = ['808', 'sub', 'reese', 'synth', 'log', 'upright', 'finger', 'moog', 'acid', 'pick', 'muted', 'logfm', '808par'];
const WAVES: readonly Wave[] = ['sine', 'square', 'sawtooth', 'triangle'];
const MODELS: readonly InstrumentModel[] = [
  'piano', 'epiano', 'wurli', 'bell', 'celesta', 'musicbox', 'kalimba', 'marimba', 'vibraphone',
  'steelpan', 'guitar', 'nylon', 'eguitar', 'harp', 'koto', 'harpsichord', 'clav', 'pizzicato',
  'oud', 'qanun', 'sitar', 'tanpura', 'kora', 'ngoni', 'guzheng', 'balafon', 'mbira',
  'saron', 'gender', 'gong', 'handpan', 'xylophone', 'glockenspiel', 'tubular',
];
const TIMBRES: readonly Timbre[] = [
  'organ-gospel', 'organ-jazz', 'organ-full', 'organ-house', 'strings', 'cello', 'brass', 'horn',
  'sax', 'clarinet', 'flute', 'whistle', 'choir-ah', 'choir-oo', 'accordion', 'harmonica',
  'choir-ee', 'string-machine',
];
const SAMPLER_MODES: readonly SamplerMode[] = ['oneshot', 'chromatic', 'slices'];
const PART_KINDS: readonly PartKind[] = ['loop', 'intro', 'hook', 'verse', 'bridge', 'outro', 'build', 'drop', 'break'];
const AUTO_PARAMS: readonly AutoParam[] = ['volume', 'pan', 'filter', 'reverb', 'delay'];
const LOUDNESS_GOALS: readonly LoudnessGoal[] = ['streaming', 'balanced', 'loud'];

function cleanBankRef(x: unknown): BankRef | undefined {
  if (!isRecord(x)) return undefined;
  const id = optStr(x.id, 200);
  if (!id) return undefined;
  const preset = optStr(x.preset, 500);
  return {
    id, bank: int(x.bank, 0, 0, 65535), program: int(x.program, 0, 0, 65535),
    name: str(x.name, 'Banque', 200), ...(preset ? { preset } : {}),
  };
}

function cleanDrum(x: unknown, role: TrackRole): DrumSound {
  const r = rec(x);
  const fallbackType: DrumType = (DRUM_TYPES as readonly string[]).includes(role) ? (role as DrumType) : 'perc';
  const type = oneOf(r.type, DRUM_TYPES, fallbackType);
  const d = drumSound(type);
  const bank = cleanBankRef(r.bank);
  const model = oneOf(r.model, DRUM_MODELS, 'classic');
  return {
    type,
    seed: int(r.seed, d.seed, 0, 4294967295),
    tune: num(r.tune, d.tune, -24, 24),
    decay: num(r.decay, d.decay, 0.2, 3),
    tone: num(r.tone, d.tone, 0, 1),
    punch: num(r.punch, d.punch, 0, 1),
    drive: num(r.drive, d.drive, 0, 1),
    noise: num(r.noise, d.noise, 0, 1),
    ...(typeof r.model === 'string' && (DRUM_MODELS as readonly string[]).includes(r.model) ? { model } : {}),
    ...(bank ? { bank: { ...bank, note: int(rec(r.bank).note, 60, 0, 127) } } : {}),
  };
}

function cleanSynth(x: unknown): SynthPatch {
  const r = rec(x);
  const preset = str(r.preset, 'piano', 100);
  const d = synthPreset(preset);
  const model = typeof r.model === 'string' && (MODELS as readonly string[]).includes(r.model) ? (r.model as InstrumentModel) : undefined;
  const timbre = typeof r.timbre === 'string' && (TIMBRES as readonly string[]).includes(r.timbre) ? (r.timbre as Timbre) : undefined;
  const bank = cleanBankRef(r.bank);
  return {
    preset,
    ...(model ? { model } : {}),
    ...(timbre ? { timbre } : {}),
    ...(bank ? { bank } : {}),
    wave1: oneOf(r.wave1, WAVES, d.wave1),
    wave2: oneOf(r.wave2, WAVES, d.wave2),
    oct2: int(r.oct2, d.oct2, -2, 2),
    detune2: num(r.detune2, d.detune2, -100, 100),
    mix2: num(r.mix2, d.mix2, 0, 1),
    unison: int(r.unison, d.unison, 1, 7),
    spread: num(r.spread, d.spread, 0, 60),
    fm: num(r.fm, d.fm, 0, 8),
    fmRatio: num(r.fmRatio, d.fmRatio, 0.25, 16),
    fmDecay: num(r.fmDecay, d.fmDecay, 0, 8),
    sub: num(r.sub, d.sub, 0, 1),
    noise: num(r.noise, d.noise, 0, 1),
    filterType: oneOf(r.filterType, ['lowpass', 'highpass', 'bandpass'] as const, d.filterType),
    // the slider stops at 18 kHz, but the agents brighten presets past it
    // (varySynth multiplies by up to ~1.5); voices clamp the filter itself
    cutoff: num(r.cutoff, d.cutoff, 50, 27000),
    reso: num(r.reso, d.reso, 0.1, 15),
    envAmt: num(r.envAmt, d.envAmt, 0, 6),
    fAttack: num(r.fAttack, d.fAttack, 0, 4),
    fDecay: num(r.fDecay, d.fDecay, 0, 6),
    fSustain: num(r.fSustain, d.fSustain, 0, 1),
    fRelease: num(r.fRelease, d.fRelease, 0, 6),
    attack: num(r.attack, d.attack, 0, 4),
    decay: num(r.decay, d.decay, 0, 6),
    sustain: num(r.sustain, d.sustain, 0, 1),
    release: num(r.release, d.release, 0, 6),
    glide: num(r.glide, d.glide, 0, 1),
    mono: bool(r.mono, d.mono),
    vibRate: num(r.vibRate, d.vibRate, 0, 20),
    vibDepth: num(r.vibDepth, d.vibDepth, 0, 60),
    gain: num(r.gain, d.gain, -30, 6),
    ...(r.morph !== undefined ? { morph: num(r.morph, d.morph ?? 0, 0, 1) } : d.morph !== undefined ? { morph: d.morph } : {}),
  };
}

function cleanBass(x: unknown): BassPatch {
  const r = rec(x);
  const preset = str(r.preset, '808', 100);
  const d = bassPreset(preset);
  const bank = cleanBankRef(r.bank);
  return {
    ...(bank ? { bank } : {}),
    preset,
    type: oneOf(r.type, BASS_TYPES, d.type),
    decay: num(r.decay, d.decay, 0, 4),
    punch: num(r.punch, d.punch, 0, 1),
    drive: num(r.drive, d.drive, 0, 1),
    glide: num(r.glide, d.glide, 0, 0.5),
    tone: num(r.tone, d.tone, 0, 1),
    gain: num(r.gain, d.gain, -30, 6),
  };
}

function cleanSampler(x: unknown): SamplerSettings {
  const r = rec(x);
  const d = DEFAULT_SAMPLER;
  let start = num(r.start, d.start, 0, 1);
  let end = num(r.end, d.end, 0, 1);
  if (end <= start) {
    start = 0;
    end = 1;
  }
  const slices = [...new Set(numList(r.slices, MAX_SLICES, 0, 3600))].sort((a, b) => a - b);
  const sampleBpm = typeof r.sampleBpm === 'number' && Number.isFinite(r.sampleBpm) ? num(r.sampleBpm, 120, 20, 400) : undefined;
  return {
    mode: oneOf(r.mode, SAMPLER_MODES, d.mode),
    rootNote: int(r.rootNote, d.rootNote, 0, 127),
    start,
    end,
    slices,
    attack: num(r.attack, d.attack, 0, 2),
    release: num(r.release, d.release, 0, 4),
    loop: bool(r.loop, d.loop),
    reverse: bool(r.reverse, d.reverse),
    gain: num(r.gain, d.gain, -30, 12),
    pitch: num(r.pitch, d.pitch, -24, 24),
    choke: bool(r.choke, d.choke),
    ...(sampleBpm !== undefined ? { sampleBpm } : {}),
  };
}

function cleanChannel(x: unknown): ChannelSettings {
  const r = rec(x);
  const d = DEFAULT_CHANNEL;
  // The slider runs -40..+6 dB; -60 is the model's silence sentinel (the
  // Claude set_mixer tool and the graph both treat <= -59 as mute), so it is
  // preserved as-is rather than raised back into audibility on reload.
  const rawVolume = typeof r.volume === 'number' && !Number.isNaN(r.volume) ? r.volume : d.volume;
  const volume = rawVolume <= -59 ? -60 : num(rawVolume, d.volume, -40, 6);
  return {
    volume,
    pan: num(r.pan, d.pan, -1, 1),
    mute: bool(r.mute, d.mute),
    solo: bool(r.solo, d.solo),
    reverb: num(r.reverb, d.reverb, 0, 1),
    delay: num(r.delay, d.delay, 0, 1),
    eqLow: num(r.eqLow, d.eqLow, -12, 12),
    eqMid: num(r.eqMid, d.eqMid, -12, 12),
    eqHigh: num(r.eqHigh, d.eqHigh, -12, 12),
    lowCut: num(r.lowCut, d.lowCut, 20, 2000),
    highCut: num(r.highCut, d.highCut, 500, 20000),
    drive: num(r.drive, d.drive, 0, 1),
    comp: num(r.comp, d.comp, 0, 1),
    sidechain: num(r.sidechain, d.sidechain, 0, 1),
    chorus: num(r.chorus, d.chorus, 0, 1),
    ...(r.width !== undefined ? { width: num(r.width, 0, 0, 1) } : {}),
    ...(r.phaser !== undefined ? { phaser: num(r.phaser, 0, 0, 1) } : {}),
    ...(r.crush !== undefined ? { crush: num(r.crush, 0, 0, 1) } : {}),
    ...(r.flanger !== undefined ? { flanger: num(r.flanger, 0, 0, 1) } : {}),
    ...(r.transient !== undefined ? { transient: num(r.transient, 0, -1, 1) } : {}),
    ...(r.fxMode === 'auto' || r.fxMode === 'assisted' || r.fxMode === 'manual' ? { fxMode: r.fxMode } : {}),
    ...(Array.isArray(r.lockedFxParams)
      ? { lockedFxParams: [...new Set(r.lockedFxParams.filter((v): v is string => typeof v === 'string' && /^[a-zA-Z]{2,32}$/.test(v)).slice(0, 64))] }
      : {}),
    ...(typeof r.fxBypass === 'boolean' ? { fxBypass: r.fxBypass } : {}),
  };
}

function cleanMaster(x: unknown): MasterSettings {
  const r = rec(x);
  const d = DEFAULT_MASTER;
  const loudness = typeof r.loudness === 'string' && (LOUDNESS_GOALS as readonly string[]).includes(r.loudness)
    ? (r.loudness as LoudnessGoal)
    : undefined;
  return {
    // After the limiter: this clamp is the hearing-safety one.
    volume: num(r.volume, d.volume, -24, 6),
    drive: num(r.drive, d.drive, -20, 18),
    glue: num(r.glue, d.glue, 0, 1),
    saturation: num(r.saturation, d.saturation, 0, 1),
    lofi: num(r.lofi, d.lofi, 0, 1),
    eqLow: num(r.eqLow, d.eqLow, -12, 12),
    ...(r.eqLowMid !== undefined ? { eqLowMid: num(r.eqLowMid, 0, -8, 8) } : {}),
    ...(r.eqLowMidFreq !== undefined ? { eqLowMidFreq: num(r.eqLowMidFreq, 350, 160, 500) } : {}),
    ...(r.eqPresence !== undefined ? { eqPresence: num(r.eqPresence, 0, -8, 8) } : {}),
    eqHigh: num(r.eqHigh, d.eqHigh, -12, 12),
    ceiling: num(r.ceiling, d.ceiling, -6, 0),
    width: num(r.width, d.width, 0, 2),
    ...(r.trimDb !== undefined ? { trimDb: num(r.trimDb, 0, -3, 3) } : {}),
    ...(loudness ? { loudness } : {}),
  };
}

function cleanFx(x: unknown): FxReturns {
  const r = rec(x);
  const d = DEFAULT_FX;
  return {
    reverbSize: num(r.reverbSize, d.reverbSize, 0.3, 8),
    reverbTone: num(r.reverbTone, d.reverbTone, 0, 1),
    delaySteps: num(r.delaySteps, d.delaySteps, 0.5, 16),
    delayFeedback: num(r.delayFeedback, d.delayFeedback, 0, 0.85),
    delayTone: num(r.delayTone, d.delayTone, 0, 1),
    ...(r.reverbPredelayMs !== undefined ? { reverbPredelayMs: num(r.reverbPredelayMs, 0, 0, 250) } : {}),
    ...(typeof r.delayPingPong === 'boolean' ? { delayPingPong: r.delayPingPong } : {}),
    ...(r.delayDucking !== undefined ? { delayDucking: num(r.delayDucking, 0, 0, 1) } : {}),
    ...(r.reverbLowCut !== undefined ? { reverbLowCut: num(r.reverbLowCut, 220, 40, 1200) } : {}),
    ...(r.delayLowCut !== undefined ? { delayLowCut: num(r.delayLowCut, 280, 40, 2000) } : {}),
    ...(r.fxMode === 'auto' || r.fxMode === 'assisted' || r.fxMode === 'manual' ? { fxMode: r.fxMode } : {}),
  };
}


function cleanPlugins(x: unknown): InternalPluginInstance[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const out: InternalPluginInstance[] = [];
  for (const item of x.slice(0, 8)) {
    if (!isRecord(item) || typeof item.pluginId !== 'string' || !item.pluginId) continue;
    const params: Record<string, number> = {};
    if (isRecord(item.params)) {
      for (const [k, v] of Object.entries(item.params).slice(0, 32)) {
        if (typeof v === 'number' && Number.isFinite(v)) params[k.slice(0, 40)] = Math.max(-100000, Math.min(100000, v));
      }
    }
    const midiLearn: Record<string, number> = {};
    if (isRecord(item.midiLearn)) {
      for (const [k, v] of Object.entries(item.midiLearn).slice(0, 16)) {
        if (typeof v === 'number' && Number.isFinite(v)) midiLearn[k.slice(0, 40)] = int(v, 0, 0, 127);
      }
    }
    const automation = Array.isArray(item.automation) ? item.automation.slice(0, 8).flatMap((lane) => {
      if (!isRecord(lane) || typeof lane.param !== 'string' || !Array.isArray(lane.points)) return [];
      const points = lane.points.slice(0, 64).flatMap((pt) =>
        isRecord(pt) && typeof pt.step === 'number' && Number.isFinite(pt.step) && typeof pt.value === 'number' && Number.isFinite(pt.value)
          ? [{ step: Math.max(0, Math.min(100000, pt.step)), value: Math.max(-100000, Math.min(100000, pt.value)) }] : []);
      return points.length ? [{ param: lane.param.slice(0, 40), points }] : [];
    }) : [];
    out.push({
      pluginId: item.pluginId.slice(0, 60), params,
      bypass: item.bypass === true,
      mode: item.mode === 'auto' || item.mode === 'manuel' ? item.mode : 'assisté',
      locked: Array.isArray(item.locked) ? item.locked.filter((v): v is string => typeof v === 'string').slice(0, 32).map((v) => v.slice(0, 40)) : [],
      midiLearn, automation,
      ...(item.position === 'post' ? { position: 'post' as const } : {}),
    });
  }
  return out.length ? out : undefined;
}


const VOICE_PRESETS: readonly VoicePresetId[] = ['naturelle', 'douce', 'presence', 'choeur', 'robot-harmonique', 'brute'];

function cleanRouting(x: unknown): TrackRouting | undefined {
  if (!isRecord(x)) return undefined;
  const sends = Array.isArray(x.sends) ? x.sends.slice(0, 8).flatMap((s) => {
    if (!isRecord(s) || !optStr(s.busId, 200)) return [];
    return [{ busId: optStr(s.busId, 200) as string, level: num(s.level, 0, 0, 1.5), preFader: s.preFader === true }];
  }) : undefined;
  const out: TrackRouting = {
    ...(optStr(x.outputId, 200) ? { outputId: optStr(x.outputId, 200) } : {}),
    ...(sends?.length ? { sends } : {}),
    ...(optStr(x.sidechainSourceId, 200) ? { sidechainSourceId: optStr(x.sidechainSourceId, 200) } : {}),
    ...(x.sidechainAmount !== undefined ? { sidechainAmount: num(x.sidechainAmount, 0.5, 0, 1) } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

function cleanAudio(x: unknown): AudioTrackSettings {
  const r = rec(x);
  const preset = oneOf(r.preset, VOICE_PRESETS, 'naturelle');
  const d = defaultAudioSettings(preset);
  const clips = Array.isArray(r.clips) ? r.clips.slice(0, 512).flatMap((c) => {
    if (!isRecord(c) || !optStr(c.sampleId, 200)) return [];
    return [{
      id: optStr(c.id, 200) ?? uid('clip'), sampleId: optStr(c.sampleId, 200) as string,
      startStep: num(c.startStep, 0, 0, 100000), lenSteps: num(c.lenSteps, 16, 0.05, 100000),
      offsetSec: num(c.offsetSec, 0, 0, 3600), gainDb: num(c.gainDb, 0, -36, 18),
      fadeInSteps: num(c.fadeInSteps, 0.25, 0, 256), fadeOutSteps: num(c.fadeOutSteps, 0.25, 0, 256),
      ...(c.crossfadeSteps !== undefined ? { crossfadeSteps: num(c.crossfadeSteps, 0, 0, 256) } : {}),
      ...(c.rate !== undefined ? { rate: num(c.rate, 1, 0.25, 4) } : {}),
      ...(c.muted === true ? { muted: true } : {}),
      ...(optStr(c.takeId, 200) ? { takeId: optStr(c.takeId, 200) } : {}),
      ...(optStr(c.name, 200) ? { name: optStr(c.name, 200) } : {}),
    }];
  }) : [];
  const takes = Array.isArray(r.takes) ? r.takes.slice(0, 256).flatMap((t) => {
    if (!isRecord(t) || !optStr(t.sampleId, 200)) return [];
    return [{
      id: optStr(t.id, 200) ?? uid('take'), name: str(t.name, 'Prise', 200),
      sampleId: optStr(t.sampleId, 200) as string,
      startStep: num(t.startStep, 0, 0, 100000), lenSteps: num(t.lenSteps, 16, 0.05, 100000),
      offsetSec: num(t.offsetSec, 0, 0, 3600),
      ...(t.rating !== undefined ? { rating: num(t.rating, 0, 0, 1) } : {}),
      createdAt: num(t.createdAt, Date.now(), 0, 4102444800000),
    }];
  }) : [];
  const takeIds = new Set(takes.map((t) => t.id));
  const comp = Array.isArray(r.comp) ? r.comp.slice(0, 256).flatMap((c) => {
    if (!isRecord(c) || !optStr(c.takeId, 200) || !takeIds.has(optStr(c.takeId, 200) as string)) return [];
    const startStep = num(c.startStep, 0, 0, 100000);
    const endStep = num(c.endStep, startStep, 0, 100000);
    if (endStep <= startStep) return [];
    return [{ id: optStr(c.id, 200) ?? uid('comp'), startStep, endStep, takeId: optStr(c.takeId, 200) as string }];
  }) : [];
  const pc = rec(r.pitchCorrect);
  const harm = rec(r.harmonies);
  const voc = rec(r.vocoder);
  const punch = rec(r.punch);
  const align = isRecord(r.align) ? {
    tempoRate: num(r.align.tempoRate, 1, 0.5, 2),
    transposeSemis: int(r.align.transposeSemis, 0, -12, 12),
    confidence: num(r.align.confidence, 0, 0, 1),
    reason: str(r.align.reason, '', 500),
  } : undefined;
  return {
    clips, takes, comp,
    armed: bool(r.armed, d.armed), monitor: bool(r.monitor, false),
    inputGainDb: num(r.inputGainDb, 0, -24, 24),
    autoLevel: bool(r.autoLevel, true),
    denoise: num(r.denoise, d.denoise, 0, 1), deesser: num(r.deesser, d.deesser, 0, 1),
    pitchCorrect: {
      enabled: bool(pc.enabled, d.pitchCorrect.enabled),
      strength: num(pc.strength, d.pitchCorrect.strength, 0, 1),
      retuneMs: num(pc.retuneMs, 90, 5, 1000),
    },
    harmonies: {
      third: num(harm.third, d.harmonies.third, 0, 1),
      fifth: num(harm.fifth, d.harmonies.fifth, 0, 1),
      octave: num(harm.octave, d.harmonies.octave, 0, 1),
    },
    vocoder: { enabled: bool(voc.enabled, d.vocoder.enabled), mix: num(voc.mix, d.vocoder.mix, 0, 1), bands: int(voc.bands, 16, 4, 32) },
    preset,
    punch: {
      enabled: bool(punch.enabled, false),
      startStep: num(punch.startStep, 0, 0, 100000),
      endStep: num(punch.endStep, 64, 0, 100000),
    },
    countInBars: int(r.countInBars, 1, 0, 4),
    ...(align ? { align } : {}),
  };
}

function cleanBuses(x: unknown): MixBus[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const seen = new Set<string>();
  const out: MixBus[] = [];
  for (const item of x.slice(0, 32)) {
    if (!isRecord(item)) continue;
    const id = uniqueId(item.id, 'bus', seen);
    out.push({
      id, name: str(item.name, 'Bus', 200),
      kind: item.kind === 'aux' ? 'aux' : 'group',
      color: typeof item.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(item.color) ? item.color : '#8c9eff',
      mixer: cleanChannel(item.mixer),
      ...(cleanPlugins(item.plugins) ? { plugins: cleanPlugins(item.plugins) } : {}),
      ...(cleanRouting(item.routing) ? { routing: cleanRouting(item.routing) } : {}),
    });
  }
  return out.length ? out : undefined;
}

function cleanTrack(x: unknown, seen: Set<string>): Track | null {
  if (!isRecord(x)) return null;
  const kind: TrackKind = (TRACK_KINDS as readonly string[]).includes(x.kind as string)
    ? (x.kind as TrackKind)
    : isRecord(x.synth)
      ? 'synth'
      : isRecord(x.bass)
        ? 'bass'
        : isRecord(x.sampler)
          ? 'sampler'
          : isRecord(x.audio)
            ? 'audio'
            : 'drum';
  const roleFallback: TrackRole = kind === 'bass' ? 'bass' : kind === 'sampler' ? 'sample' : kind === 'synth' ? 'melody' : kind === 'audio' ? 'voice' : 'perc';
  const role = oneOf(x.role, TRACK_ROLES, roleFallback);
  const color = typeof x.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(x.color) ? x.color : ROLE_COLORS[role];
  const sampleId = optStr(x.sampleId, 200);
  const chokeGroup = typeof x.chokeGroup === 'number' && Number.isFinite(x.chokeGroup) && x.chokeGroup >= 1
    ? int(x.chokeGroup, 1, 1, 64)
    : undefined;
  return {
    id: uniqueId(x.id, 'trk', seen),
    name: str(x.name, 'Piste', 200),
    kind,
    role,
    color,
    ...(kind === 'drum' ? { drum: cleanDrum(x.drum, role) } : {}),
    ...(kind === 'synth' ? { synth: cleanSynth(x.synth) } : {}),
    ...(kind === 'bass' ? { bass: cleanBass(x.bass) } : {}),
    ...(kind === 'sampler' ? { sampler: cleanSampler(x.sampler) } : {}),
    ...(kind === 'audio' ? { audio: cleanAudio(x.audio) } : {}),
    ...(sampleId ? { sampleId } : {}),
    ...(chokeGroup !== undefined ? { chokeGroup } : {}),
    mixer: cleanChannel(x.mixer),
    ...(cleanPlugins(x.plugins) ? { plugins: cleanPlugins(x.plugins) } : {}),
    ...(isRecord(x.macros) ? {
      macros: {
        brightness: num(x.macros.brightness, 0.55, 0, 1),
        body: num(x.macros.body, 0.55, 0, 1),
        attack: num(x.macros.attack, 0.6, 0, 1),
        buzz: num(x.macros.buzz, 0.3, 0, 1),
      },
    } : {}),
    ...(Array.isArray(x.macroLocks)
      ? { macroLocks: [...new Set(x.macroLocks.filter((v): v is string =>
          typeof v === 'string' && ['brightness', 'body', 'attack', 'buzz'].includes(v)))] }
      : {}),
    ...(cleanRouting(x.routing) ? { routing: cleanRouting(x.routing) } : {}),
    ...(isRecord(x.frozen) && optStr(x.frozen.sampleId, 200) ? {
      frozen: {
        sampleId: optStr(x.frozen.sampleId, 200) as string,
        startStep: num(x.frozen.startStep, 0, 0, 100000),
        lenSteps: num(x.frozen.lenSteps, 64, 0.05, 100000),
        at: num(x.frozen.at, Date.now(), 0, 4102444800000),
      },
    } : {}),
  };
}

function cleanNotes(x: unknown, length: number, budget: { left: number }): Note[] {
  if (!Array.isArray(x)) return [];
  const out: Note[] = [];
  let scanned = 0;
  for (const item of x) {
    if (out.length >= MAX_NOTES_PER_TRACK || budget.left <= 0 || scanned >= MAX_NOTES_PER_TRACK * 8) break;
    scanned++;
    if (!isRecord(item)) continue;
    // A note without a usable position or pitch is dropped; the rest is clamped.
    if (typeof item.step !== 'number' || !Number.isFinite(item.step)) continue;
    if (typeof item.pitch !== 'number' || !Number.isFinite(item.pitch)) continue;
    const step = Math.max(0, Math.min(length - 1e-9, item.step));
    if (item.step < 0 || item.step >= length) continue;
    out.push({
      step,
      len: num(item.len, 1, 0.01, 256),
      pitch: int(item.pitch, 60, 0, 127),
      vel: num(item.vel, 0.85, 0, 1),
      ...(item.slide === true ? { slide: true } : {}),
      ...(typeof item.cents === 'number' && Number.isFinite(item.cents) && Math.abs(item.cents) >= 1
        ? { cents: Math.round(num(item.cents, 0, -100, 100)) }
        : {}),
      ...(optStr(item.ornament, 80) ? { ornament: optStr(item.ornament, 80) } : {}),
    });
    budget.left--;
  }
  return out;
}

/** Curves of known tracks and parameters, with valid points in order. */
function cleanAutomation(x: unknown, trackIds: Set<string>, length: number): Record<string, AutomationLane[]> {
  const out: Record<string, AutomationLane[]> = {};
  if (!isRecord(x)) return out;
  for (const [id, lanes] of Object.entries(x)) {
    if (!trackIds.has(id) || !Array.isArray(lanes)) continue;
    const byParam = new Map<AutoParam, AutomationLane>();
    for (const lane of lanes.slice(0, 64)) {
      if (!isRecord(lane) || !Array.isArray(lane.points)) continue;
      if (!(AUTO_PARAMS as readonly string[]).includes(lane.param as string)) continue;
      const param = lane.param as AutoParam;
      const points = lane.points
        .slice(0, MAX_AUTO_POINTS * 4)
        .filter(isRecord)
        .filter((pt) => typeof pt.step === 'number' && Number.isFinite(pt.step) && typeof pt.value === 'number' && !Number.isNaN(pt.value))
        .map((pt) => ({
          step: Math.max(0, Math.min(length, pt.step as number)),
          value: Math.max(0, Math.min(1, pt.value as number)),
        }))
        .sort((a, b) => a.step - b.step)
        .slice(0, MAX_AUTO_POINTS);
      if (points.length) byParam.set(param, { param, points });
    }
    if (byParam.size) out[id] = [...byParam.values()];
  }
  return out;
}

function cleanChords(x: unknown, patternIds: Set<string>): Record<string, ChordInfo[]> {
  const out: Record<string, ChordInfo[]> = {};
  if (!isRecord(x)) return out;
  for (const [patternId, list] of Object.entries(x)) {
    if (!patternIds.has(patternId) || !Array.isArray(list)) continue;
    const chords: ChordInfo[] = [];
    for (const item of list.slice(0, MAX_CHORDS_PER_PATTERN * 2)) {
      if (chords.length >= MAX_CHORDS_PER_PATTERN) break;
      if (!isRecord(item) || !Array.isArray(item.tones)) continue;
      const tones = [...new Set(numList(item.tones, 12, -120, 240).map((t) => ((Math.round(t) % 12) + 12) % 12))];
      if (!tones.length) continue;
      const bass = typeof item.bass === 'number' && Number.isFinite(item.bass)
        ? ((Math.round(item.bass) % 12) + 12) % 12
        : undefined;
      chords.push({
        tones,
        name: str(item.name, '?', 100),
        bar: int(item.bar, 0, 0, 256),
        bars: int(item.bars, 1, 1, 64),
        ...(bass !== undefined ? { bass } : {}),
      });
    }
    if (chords.length || list.length === 0) out[patternId] = chords;
  }
  return out;
}

function cleanVision(x: unknown): ArtDirection | undefined {
  if (!isRecord(x)) return undefined;
  const feel = rec(x.feel);
  const palette: Partial<Record<TrackRole, string>> = {};
  if (isRecord(x.palette)) {
    for (const role of TRACK_ROLES) {
      const v = optStr(x.palette[role], 100);
      if (v) palette[role] = v;
    }
  }
  return {
    lane: str(x.lane, '', 200),
    color: strList(x.color, 16, 100),
    signature: str(x.signature, '', 500),
    palette,
    feel: {
      family: str(feel.family, '', 100),
      pocket: num(feel.pocket, 0, 0, 1),
      loose: num(feel.loose, 0, 0, 1),
      dynamics: num(feel.dynamics, 0, 0, 1),
      realGrooves: int(feel.realGrooves, 0, 0, 100000),
      realFills: int(feel.realFills, 0, 0, 100000),
    },
    harmonicRhythm: num(x.harmonicRhythm, 1, 0, 16),
    plan: strList(x.plan, 64, 200),
    notes: strList(x.notes, 64, 500),
  };
}

function cleanReference(x: unknown): ReferenceTrack | undefined {
  if (!isRecord(x) || !isRecord(x.profile)) return undefined;
  const p = x.profile;
  const key = rec(p.key);
  const drums = rec(p.drums);
  const density = rec(p.density);
  const spectrum = rec(p.spectrum);
  const stereo = rec(p.stereo);
  const loudness = rec(p.loudness);
  const grid = (v: unknown) => numList(v, 16, 0, 1);
  const patterns: Array<{ k: string; s: string; h: string; n: number }> = [];
  if (Array.isArray(drums.patterns)) {
    for (const item of drums.patterns.slice(0, 64)) {
      if (!isRecord(item)) continue;
      patterns.push({
        k: str(item.k, '', 64),
        s: str(item.s, '', 64),
        h: str(item.h, '', 64),
        n: int(item.n, 0, 0, 100000),
      });
    }
  }
  return {
    name: str(x.name, 'Référence', 200),
    profile: {
      seconds: num(p.seconds, 0, 0, 86400),
      gridStart: num(p.gridStart, 0, 0, 86400),
      bpm: num(p.bpm, 120, 20, 400),
      bpmConfidence: num(p.bpmConfidence, 0, 0, 1),
      gridFit: num(p.gridFit, 0, 0, 1),
      swing16: num(p.swing16, 50, 0, 100),
      swing8: num(p.swing8, 50, 0, 100),
      key: {
        root: ((int(key.root, 0, -120, 240) % 12) + 12) % 12,
        minor: bool(key.minor, true),
        confidence: num(key.confidence, 0, 0, 1),
      },
      chords: strList(p.chords, 1024, 20),
      harmonicRhythm: num(p.harmonicRhythm, 0, 0, 16),
      energy: numList(p.energy, 1024, -120, 24),
      sections: numList(p.sections, 1024, 0, 100000).map((v) => Math.round(v)),
      drums: {
        kick: grid(drums.kick),
        snare: grid(drums.snare),
        hat: grid(drums.hat),
        kickVel: grid(drums.kickVel),
        snareVel: grid(drums.snareVel),
        hatVel: grid(drums.hatVel),
        patterns,
      },
      density: {
        kick: num(density.kick, 0, 0, 64),
        snare: num(density.snare, 0, 0, 64),
        hat: num(density.hat, 0, 0, 64),
      },
      spectrum: {
        bands: numList(spectrum.bands, 64, 0, 24000),
        db: numList(spectrum.db, 64, -200, 50),
        tilt: num(spectrum.tilt, 0, -100, 100),
      },
      stereo: { width: num(stereo.width, 0, 0, 2), lowWidth: num(stereo.lowWidth, 0, 0, 2) },
      loudness: {
        lufs: num(loudness.lufs, -70, -100, 10),
        truePeakDb: num(loudness.truePeakDb, -70, -100, 10),
        crestDb: num(loudness.crestDb, 0, 0, 60),
        psrDb: num(loudness.psrDb, 0, 0, 60),
        lra: num(loudness.lra, 0, 0, 60),
      },
    },
  };
}

function cleanCycle(x: unknown): PatternCycle | undefined {
  if (!isRecord(x)) return undefined;
  const cycleSteps = int(x.cycleSteps, 0, 1, 256);
  if (!cycleSteps) return undefined;
  const layers: PatternCycle['layers'] = [];
  if (Array.isArray(x.layers)) {
    for (const item of x.layers.slice(0, 32)) {
      if (!isRecord(item)) continue;
      layers.push({
        role: str(item.role, 'perc', 40),
        steps: numList(item.steps, 256, 0, cycleSteps - 1).map((v) => Math.round(v)),
        articulation: str(item.articulation, '', 160),
      });
    }
  }
  return {
    blueprintId: str(x.blueprintId, '', 80),
    name: str(x.name, '', 200),
    cycleSteps,
    stepsPerBar: int(x.stepsPerBar, 16, 1, 64),
    accents: numList(x.accents, 256, 0, cycleSteps - 1).map((v) => Math.round(v)),
    layers,
  };
}

function cleanWorldDeep(x: unknown): CrewMeta['worldDeep'] {
  if (!isRecord(x) || !optStr(x.blueprintId, 80)) return undefined;
  const scores: Record<string, number> = {};
  if (isRecord(x.scores)) {
    for (const [k, v] of Object.entries(x.scores).slice(0, 16)) {
      if (typeof v === 'number' && Number.isFinite(v)) scores[k.slice(0, 40)] = num(v, 0, 0, 1);
    }
  }
  return {
    blueprintId: optStr(x.blueprintId, 80) as string,
    name: str(x.name, '', 200),
    culture: str(x.culture, '', 300),
    scaleName: str(x.scaleName, '', 200),
    scaleCents: numList(x.scaleCents, 64, -2400, 4800).map((v) => Math.round(v)),
    rhythmName: str(x.rhythmName, '', 200),
    cycleSteps: int(x.cycleSteps, 16, 1, 256),
    stepsPerBar: int(x.stepsPerBar, 16, 1, 64),
    accents: numList(x.accents, 256, 0, 255).map((v) => Math.round(v)),
    microtonalNotes: int(x.microtonalNotes, 0, 0, 100000),
    scores,
    explanations: strList(x.explanations, 16, 500),
    risks: strList(x.risks, 16, 500),
    ...(strList(x.sources, 16, 500).length ? { sources: strList(x.sources, 16, 500) } : {}),
    ...(strList(x.avoid, 16, 500).length ? { avoid: strList(x.avoid, 16, 500) } : {}),
    ...(strList(x.evidence, 24, 500).length ? { evidence: strList(x.evidence, 24, 500) } : {}),
    ...(typeof x.scoreConfidence === 'number' && Number.isFinite(x.scoreConfidence)
      ? { scoreConfidence: num(x.scoreConfidence, 0, 0, 1) } : {}),
    ...(cleanExternalEvidence(x.externalEvidence)
      ? { externalEvidence: cleanExternalEvidence(x.externalEvidence) } : {}),
    ...(cleanWorldInstruments(x.instruments).length
      ? { instruments: cleanWorldInstruments(x.instruments) } : {}),
    ...(cleanWorldSections(x.sections).length
      ? { sections: cleanWorldSections(x.sections) } : {}),
  };
}

function cleanWorldInstruments(x: unknown): NonNullable<NonNullable<CrewMeta['worldDeep']>['instruments']> {
  if (!Array.isArray(x)) return [];
  const out: NonNullable<NonNullable<CrewMeta['worldDeep']>['instruments']> = [];
  for (const item of x.slice(0, 8)) {
    if (!isRecord(item)) continue;
    const role = oneOf(item.role, ['melody', 'counter', 'chords', 'bass'] as const, 'melody');
    const register = Array.isArray(item.register) ? item.register : [];
    out.push({
      role,
      instrument: str(item.instrument, '', 120),
      preset: str(item.preset, '', 60),
      pan: num(item.pan, 0, -1, 1),
      register: [int(register[0], 0, 0, 127), int(register[1], 0, 0, 127)],
    });
  }
  return out;
}

function cleanWorldSections(x: unknown): NonNullable<NonNullable<CrewMeta['worldDeep']>['sections']> {
  if (!Array.isArray(x)) return [];
  const out: NonNullable<NonNullable<CrewMeta['worldDeep']>['sections']> = [];
  for (const item of x.slice(0, 24)) {
    if (!isRecord(item)) continue;
    out.push({
      name: str(item.name, '', 120),
      part: str(item.part, '', 40),
      density: num(item.density, 0, 0, 1),
      tension: num(item.tension, 0, 0, 1),
      transitionIn: str(item.transitionIn, '', 200),
    });
  }
  return out;
}

function cleanExternalEvidence(
  x: unknown,
): NonNullable<CrewMeta['worldDeep']>['externalEvidence'] {
  if (!isRecord(x)) return undefined;
  const out: NonNullable<NonNullable<CrewMeta['worldDeep']>['externalEvidence']> = {};
  for (const key of ['referenceSimilarity', 'feedbackScore', 'measuredQc'] as const) {
    if (typeof x[key] === 'number' && Number.isFinite(x[key])) out[key] = num(x[key], 0, 0, 1);
  }
  const sources = strList(x.sources, 16, 500);
  if (sources.length) out.sources = sources;
  return Object.keys(out).length ? out : undefined;
}

/** Verdict veto relu du stockage/import : formes connues seulement, borné. */
function cleanVeto(x: unknown): CrewMeta['veto'] {
  if (!isRecord(x) || typeof x.active !== 'boolean') return undefined;
  const scores: Record<string, number> = {};
  if (isRecord(x.scores)) {
    for (const [k, v] of Object.entries(x.scores).slice(0, 16)) {
      if (typeof v === 'number' && Number.isFinite(v)) scores[k.slice(0, 50)] = num(v, 0, 0, 100);
    }
  }
  const initialReasons = strList(x.initialReasons, 16, 500);
  return {
    active: x.active,
    reasons: strList(x.reasons, 16, 500),
    maxIterations: 1,
    overridableBy: 'user',
    outcome: oneOf(x.outcome, ['none', 'retry-kept', 'retry-discarded', 'retry-failed', 'residual'] as const,
      x.active ? 'residual' : 'none'),
    ...(initialReasons.length ? { initialReasons } : {}),
    scores,
    at: int(x.at, 0, 0, 4102444800000),
  };
}

function cleanCrew(x: unknown): CrewMeta | undefined {
  if (!isRecord(x)) return undefined;
  const dig = isRecord(x.dig) && optStr(x.dig.sampleId, 200)
    ? {
        sampleId: optStr(x.dig.sampleId, 200) as string,
        style: str(x.dig.style, '', 100),
        bpm: num(x.dig.bpm, 120, 20, 400),
        shift: int(x.dig.shift, 0, -24, 24),
      }
    : undefined;
  const vision = cleanVision(x.vision);
  let review: Record<string, number> | undefined;
  if (isRecord(x.review)) {
    review = {};
    let n = 0;
    for (const [k, v] of Object.entries(x.review)) {
      if (n >= 32) break;
      if (typeof v === 'number' && !Number.isNaN(v)) {
        review[k.slice(0, 50)] = num(v, 0, 0, 100);
        n++;
      }
    }
    if (!n) review = undefined;
  }
  const reference = cleanReference(x.reference);
  const progression = optStr(x.progression, 500);
  const veto = cleanVeto(x.veto);
  const worldDeep = cleanWorldDeep(x.worldDeep);
  const tournament = cleanTournament(x.tournament);
  const sub = isRecord(x.subgenre) ? x.subgenre : null;
  const free = isRecord(x.free) && Array.isArray(x.free.sources) ? x.free : null;
  const fusion = isRecord(x.fusion) ? x.fusion : null;
  const album = isRecord(x.album) ? x.album : null;
  const ear = isRecord(x.ear)
    ? {
        valence: num(x.ear.valence, 0, -1, 1),
        target: num(x.ear.target, 0, -1, 1),
        tension: num(x.ear.tension, 0, 0, 1),
        color: num(x.ear.color, 0, 0, 1),
      }
    : undefined;
  const subgenre = sub && optStr(sub.id, 60) ? {
    id: optStr(sub.id, 60) as string,
    family: str(sub.family, '', 40), label: str(sub.label, '', 120),
    intensity: num(sub.intensity, 0.7, 0, 1), locked: sub.locked === true,
    source: oneOf(sub.source, ['utilisateur', 'prompt', 'automatique', 'goût'] as const, 'automatique'),
    grammar: strList(sub.grammar, 16, 120),
  } : undefined;
  const freeMeta = free ? {
    sources: (free.sources as unknown[]).slice(0, 4).flatMap((v) => {
      const id = isRecord(v) ? optStr(v.id, 80) : undefined;
      return id ? [{
        kind: oneOf((v as Record<string, unknown>).kind,
          ['genre', 'subgenre', 'world'] as const, 'genre'),
        id, share: num((v as Record<string, unknown>).share, 0, 0, 1),
      }] : [];
    }),
    label: str(free.label, '', 160), mood: str(free.mood, '', 40),
  } : undefined;
  const fusionMeta = fusion && optStr(fusion.genreA, 60) ? {
    genreA: optStr(fusion.genreA, 60) as string,
    genreB: optStr(fusion.genreB, 60),
    worldBlueprintId: optStr(fusion.worldBlueprintId, 80),
    worldName: optStr(fusion.worldName, 120),
    mix: num(fusion.mix, 0.5, 0, 1),
    injectedNotes: typeof fusion.injectedNotes === 'number'
      ? int(fusion.injectedNotes, 0, 0, 100000) : undefined,
  } : undefined;
  const albumMeta = album && optStr(album.title, 160) ? {
    title: optStr(album.title, 160) as string,
    index: int(album.index, 1, 1, 99), total: int(album.total, 1, 1, 99),
    role: str(album.role, '', 80),
    interlude: album.interlude === true ? true : undefined,
  } : undefined;
  const out: CrewMeta = {
    energy: num(x.energy, 0.5, 0, 1),
    complexity: num(x.complexity, 0.5, 0, 1),
    seed: int(x.seed, 1, 0, 4294967295),
    structure: x.structure === 'song' ? 'song' : 'loop',
  };
  for (const [k, v] of Object.entries({
    dig, vision, review, veto, reference, progression, subgenre,
    free: freeMeta, fusion: fusionMeta, album: albumMeta, ear, worldDeep, tournament,
  })) {
    if (v !== undefined) (out as unknown as Record<string, unknown>)[k] = v;
  }
  return out;
}

/** Journal de tournoi relu du stockage/import : borné, formes connues. */
function cleanTournament(x: unknown): CrewMeta['tournament'] {
  if (!isRecord(x) || !optStr(x.winnerSeed, 200)) return undefined;
  const rounds: NonNullable<CrewMeta['tournament']>['rounds'] = [];
  if (Array.isArray(x.rounds)) {
    for (const item of x.rounds.slice(0, 24)) {
      if (!isRecord(item)) continue;
      rounds.push({
        round: int(item.round, 0, 0, 20),
        seed: str(item.seed, '', 200),
        global: typeof item.global === 'number' && Number.isFinite(item.global)
          ? num(item.global, 0, 0, 100) : null,
        ...(optStr(item.weakestRole, 40) ? { weakestRole: optStr(item.weakestRole, 40) } : {}),
        action: str(item.action, '', 300),
        accepted: item.accepted === true,
        ...(optStr(item.stopReason, 60) ? { stopReason: optStr(item.stopReason, 60) } : {}),
      });
    }
  }
  let pareto: NonNullable<CrewMeta['tournament']>['pareto'];
  if (isRecord(x.pareto) && optStr(x.pareto.seed, 200)) {
    const roleScores: Record<string, number | null> = {};
    if (isRecord(x.pareto.roleScores)) {
      for (const [k, v] of Object.entries(x.pareto.roleScores).slice(0, 16)) {
        roleScores[k.slice(0, 40)] = typeof v === 'number' && Number.isFinite(v)
          ? num(v, 0, 0, 100) : null;
      }
    }
    pareto = {
      seed: optStr(x.pareto.seed, 200) as string,
      global: typeof x.pareto.global === 'number' && Number.isFinite(x.pareto.global)
        ? num(x.pareto.global, 0, 0, 100) : null,
      strengths: strList(x.pareto.strengths, 12, 200),
      roleScores,
    };
  }
  return {
    candidates: int(x.candidates, rounds.length, 0, 64),
    winnerSeed: optStr(x.winnerSeed, 200) as string,
    winnerGlobal: typeof x.winnerGlobal === 'number' && Number.isFinite(x.winnerGlobal)
      ? num(x.winnerGlobal, 0, 0, 100) : null,
    stopReason: str(x.stopReason, '', 60),
    budgetMs: int(x.budgetMs, 0, 0, 120000),
    elapsedMs: int(x.elapsedMs, 0, 0, 120000),
    rounds,
    ...(pareto ? { pareto } : {}),
  };
}

function cleanKey(x: unknown): KeySignature {
  const r = rec(x);
  return {
    root: ((int(r.root, 5, -120, 240) % 12) + 12) % 12,
    scale: oneOf(r.scale, SCALE_NAMES, 'minor'),
  };
}

function cleanSectionFx(x: unknown): SectionFx {
  const r = rec(x);
  const fx: SectionFx = {};
  for (const k of ['filterSweep', 'riser', 'impact', 'dropLastBeat', 'swell', 'fadeOut'] as const) {
    if (typeof r[k] === 'boolean') fx[k] = r[k];
  }
  return fx;
}

/** Makes sure a project read from a file or written by an agent is usable. */
export function normalizeProject(raw: unknown): Project {
  const base = newProject();
  const p = rec(raw);

  const trackSeen = new Set<string>();
  let tracks: Track[] = [];
  if (Array.isArray(p.tracks)) {
    for (const item of p.tracks.slice(0, MAX_TRACKS)) {
      const t = cleanTrack(item, trackSeen);
      if (t) tracks.push(t);
    }
  }
  if (!tracks.length) tracks = base.tracks;
  const trackIds = new Set(tracks.map((t) => t.id));

  const patternSeen = new Set<string>();
  const budget = { left: MAX_NOTES_TOTAL };
  let patterns: Pattern[] = [];
  if (Array.isArray(p.patterns)) {
    for (const item of p.patterns.slice(0, MAX_PATTERNS)) {
      if (!isRecord(item)) continue;
      const length = int(item.length, 64, 1, 256);
      const notes: Record<string, Note[]> = {};
      if (isRecord(item.notes)) {
        for (const [trackId, list] of Object.entries(item.notes)) {
          if (trackIds.has(trackId)) notes[trackId] = cleanNotes(list, length, budget);
        }
      }
      const part = typeof item.part === 'string' && (PART_KINDS as readonly string[]).includes(item.part)
        ? (item.part as PartKind)
        : undefined;
      const energy = typeof item.energy === 'number' && !Number.isNaN(item.energy) ? num(item.energy, 0.5, 0, 1) : undefined;
      const automation = item.automation !== undefined ? cleanAutomation(item.automation, trackIds, length) : undefined;
      patterns.push({
        id: uniqueId(item.id, 'pat', patternSeen),
        name: str(item.name, 'Pattern', 200),
        length,
        notes,
        ...(part ? { part } : {}),
        ...(energy !== undefined ? { energy } : {}),
        ...(automation && (Object.keys(automation).length || (isRecord(item.automation) && Object.keys(item.automation).length === 0)) ? { automation } : {}),
        ...(cleanCycle(item.cycle) ? { cycle: cleanCycle(item.cycle) } : {}),
      });
    }
  }
  if (!patterns.length) patterns = [newPattern('Pattern A', 64, tracks.map((t) => t.id))];
  const patternIds = new Set(patterns.map((x) => x.id));

  const sectionSeen = new Set<string>();
  const sections: Section[] = [];
  let totalBars = 0;
  if (Array.isArray(p.sections)) {
    for (const item of p.sections.slice(0, MAX_SECTIONS)) {
      if (!isRecord(item)) continue;
      const patternId = optStr(item.patternId, 200);
      if (!patternId || !patternIds.has(patternId)) continue;
      if (totalBars >= MAX_TOTAL_BARS) break;
      const bars = Math.min(int(item.bars, 4, 1, MAX_BARS_PER_SECTION), MAX_TOTAL_BARS - totalBars);
      totalBars += bars;
      const muted = [...new Set(strList(item.muted, MAX_TRACKS, 200).filter((id) => trackIds.has(id)))];
      sections.push({
        id: uniqueId(item.id, 'sec', sectionSeen),
        name: str(item.name, 'Section', 200),
        patternId,
        bars,
        ...(typeof item.cycles === 'number' && Number.isFinite(item.cycles) && item.cycles >= 1 ? { cycles: int(item.cycles, 1, 1, 512) } : {}),
        muted,
        fx: cleanSectionFx(item.fx),
      });
    }
  }
  if (!sections.length) sections.push(newSection('Boucle', patterns[0].id, Math.max(1, Math.round(patterns[0].length / 16))));

  const genre = optStr(p.genre, 100);
  const mood = optStr(p.mood, 100);
  const crew = cleanCrew(p.crew);
  const library = Array.isArray(p.library) ? [...new Set(strList(p.library, MAX_LIBRARY, 200))] : undefined;
  const now = Date.now();
  const stamp = (v: unknown) => num(v, now, 0, 4102444800000);
  return {
    version: 1,
    id: str(p.id, base.id, 200),
    name: str(p.name, base.name, 500),
    bpm: num(p.bpm, 140, 40, 240),
    swing: num(p.swing, 50, 50, 75),
    ...(p.swingUnit === 2 ? { swingUnit: 2 as const } : {}),
    key: cleanKey(p.key),
    ...(genre ? { genre } : {}),
    ...(mood ? { mood } : {}),
    tracks,
    patterns,
    sections,
    master: cleanMaster(p.master),
    ...(cleanPlugins(p.masterPlugins) ? { masterPlugins: cleanPlugins(p.masterPlugins) } : {}),
    ...(cleanBuses(p.buses) ? { buses: cleanBuses(p.buses) } : {}),
    ...(Array.isArray(p.tempoMap) && p.tempoMap.length ? {
      tempoMap: p.tempoMap.slice(0, 256).flatMap((t) => isRecord(t) && typeof t.step === 'number' && Number.isFinite(t.step)
        ? [{ step: Math.max(0, Math.min(100000, t.step)), bpm: num(t.bpm, 120, 40, 240) }] : [])
        .sort((a, b) => a.step - b.step),
    } : {}),
    ...(Array.isArray(p.timeSigMap) && p.timeSigMap.length ? {
      timeSigMap: p.timeSigMap.slice(0, 256).flatMap((t) => isRecord(t) && typeof t.step === 'number' && Number.isFinite(t.step)
        ? [{ step: Math.max(0, Math.min(100000, t.step)), stepsPerBar: int(t.stepsPerBar, 16, 1, 64) }] : [])
        .sort((a, b) => a.step - b.step),
    } : {}),
    ...(Array.isArray(p.masterAutomation) && p.masterAutomation.length ? {
      masterAutomation: p.masterAutomation.slice(0, 8).flatMap((lane) => {
        if (!isRecord(lane) || !(AUTO_PARAMS as readonly string[]).includes(lane.param as string) || !Array.isArray(lane.points)) return [];
        const points = lane.points.slice(0, MAX_AUTO_POINTS).flatMap((pt) =>
          isRecord(pt) && typeof pt.step === 'number' && Number.isFinite(pt.step) && typeof pt.value === 'number' && Number.isFinite(pt.value)
            ? [{ step: Math.max(0, Math.min(100000, pt.step)), value: Math.max(0, Math.min(1, pt.value)) }] : [])
          .sort((a, b) => a.step - b.step);
        return points.length ? [{ param: lane.param as AutoParam, points }] : [];
      }),
    } : {}),
    fx: cleanFx(p.fx),
    chords: cleanChords(p.chords, patternIds),
    ...(crew ? { crew } : {}),
    ...(library ? { library } : {}),
    createdAt: stamp(p.createdAt),
    updatedAt: stamp(p.updatedAt),
  };
}

/** Mixer state actually heard: solo on any track mutes the others. */
export function audibleTracks(project: Project): Set<string> {
  const anySolo = project.tracks.some((t) => t.mixer.solo);
  const out = new Set<string>();
  for (const t of project.tracks) {
    if (t.mixer.mute) continue;
    if (anySolo && !t.mixer.solo) continue;
    out.add(t.id);
  }
  return out;
}
