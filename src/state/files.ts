// Exports (WAV, stems, MIDI, project file) and imports.

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { AudioData, Project, SampleMeta } from '../core/types';
import { normalizeProject } from '../core/project';
import { clamp, safeFileName as safeName } from '../core/util';
import type { PlayMode } from '../core/timeline';
import { decodeWav, encodeWav, type WavInfo } from '../audio/dsp/wav';
import { projectToMidi } from '../audio/midi';
import { projectToMusicXml } from '../audio/musicxml';
import { dawManifest, dawReadme } from '../audio/daw-bundle';
import { renderProject, renderStemGroups, renderStems } from '../audio/engine/render';
import { samples } from '../audio/samples';
import { decodeAudioBytes, decodeAudioFile } from '../audio/io';
import { saveFile } from '../platform';
import { detectWatermark, embedWatermark, type WatermarkResult } from '../audio/dsp/watermark';
import { encodeMp3 } from '../audio/mp3';
import { approximateTruePeakDb, gainStageToCeiling } from '../audio/dsp/excellence';
import { encodeFlac, encodeOggFlac, type FlacBitDepth } from '../audio/flac';
import { applyLoudnessPreset, type AnyLoudnessPresetId } from '../audio/loudness-presets';
import { buildOneTapBundle, type OneTapReport } from '../audio/one-tap';
import { keyLabel, keyShort } from '../core/theory';
import { formatClock, songDurationSeconds } from '../core/project';
import { GENRES } from '../agents/genres';
import { resolveArtistName } from './settings';
import { buildProBundle, type ProBundle } from '../release/pro';
import { defaultContributors } from '../integration/module-executors';
import { referencedSampleIds } from './sample-gc';

/**
 * Import quotas, checked on file.size before anything is read into memory.
 * They are sized for real use (a stereo 24-bit WAV loop is ~16 MB a minute;
 * a project with a full sample library is tens of MB) and only refuse files
 * that would exhaust a phone's memory or that no BeatCrew export produces.
 */
const MIB = 1024 * 1024;
export const MAX_SAMPLE_FILE_BYTES = 100 * MIB;
export const MAX_SAMPLE_BATCH_BYTES = 256 * MIB;
export const MAX_SAMPLE_FILES = 128;
export const MAX_SAMPLE_SECONDS = 600;
export const MAX_WATERMARK_FILE_BYTES = 200 * MIB; // same bound as a reference track
export const MAX_PROJECT_FILE_BYTES = 256 * MIB;

export interface ProjectImportLimits {
  /** compressed .beatcrew size */
  fileBytes: number;
  /** zip entries, extracted or not */
  entries: number;
  /** uncompressed project.json */
  jsonBytes: number;
  /** one uncompressed sample WAV */
  sampleBytes: number;
  /** everything extracted, uncompressed */
  totalBytes: number;
  /** uncompressed/compressed ratio, only enforced past ratioFloorBytes */
  ratio: number;
  ratioFloorBytes: number;
  samples: number;
}

export const PROJECT_IMPORT_LIMITS: ProjectImportLimits = {
  fileBytes: MAX_PROJECT_FILE_BYTES,
  entries: 1024,
  jsonBytes: 16 * MIB,
  sampleBytes: 192 * MIB,
  totalBytes: 512 * MIB,
  ratio: 100,
  ratioFloorBytes: 32 * MIB,
  samples: 512,
};

function fmtMib(bytes: number): string {
  return bytes >= MIB ? `${Math.round(bytes / MIB)} Mo` : `${Math.max(1, Math.round(bytes / 1024))} Ko`;
}

/** Refuses an oversized import before its bytes are read. */
export function assertImportSize(file: { name: string; size: number }, maxBytes: number, what: string): void {
  if (file.size > maxBytes) {
    throw new Error(`« ${file.name} » est trop lourd pour ${what} : ${fmtMib(file.size)} (maximum ${fmtMib(maxBytes)}).`);
  }
}

/** Sample ids become zip entry names on export: no path separators, ever. */
const SAFE_SAMPLE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export { safeFileName as safeName } from '../core/util';

export function baseName(p: Project): string {
  return safeName(`${p.name} - ${Math.round(p.bpm)}bpm - ${keyShort(p.key)}`);
}

/**
 * Preset loudness plateforme par défaut de TOUS les exports morceau
 * (audit vécu : le lecteur WAV/MP3 n'en avait aucun, seuls FLAC/Ogg/
 * un tap/pro l'avaient — même morceau, niveaux incohérents selon le
 * bouton). Même défaut que l'export un tap et la sortie pro : Spotify
 * (−14 LUFS, −1 dBTP, cible publiée). Réglable par l'appelant
 * (opts.loudness), désactivable explicitement (null) ; le WAV 32 bits
 * float (headroom DAW) et le pattern ×2 (boucle de travail) restent
 * sans preset par défaut, dits comme tels dans l'UI.
 */
export const DEFAULT_EXPORT_LOUDNESS: AnyLoudnessPresetId = 'spotify';

/** Queue d'effets (reverb/delay) ajoutée au rendu exporté, en secondes. */
export const EXPORT_TAIL_SECONDS = 2;

/**
 * Durée annoncée de l'export : le fichier fait la durée affichée du
 * morceau PLUS la queue d'effets — avant, ces +2 s n'étaient dites
 * nulle part (audit vécu). Pattern : joué 2 fois + queue.
 */
export function exportDurationNote(p: Project, mode: PlayMode, patternId?: string): string {
  if (mode === 'pattern') {
    const pattern = p.patterns.find((x) => x.id === patternId) ?? p.patterns[0];
    const steps = (pattern?.length ?? 64) * 2;
    const seconds = steps * (60 / Math.max(1, p.bpm) / 4);
    return `Durée du fichier : pattern joué 2 fois (${formatClock(seconds)}) + ${EXPORT_TAIL_SECONDS} s de queue d’effets = ${formatClock(seconds + EXPORT_TAIL_SECONDS)}.`;
  }
  const seconds = songDurationSeconds(p);
  return `Durée du fichier : ${formatClock(seconds + EXPORT_TAIL_SECONDS)} (morceau ${formatClock(seconds)} + ${EXPORT_TAIL_SECONDS} s de queue d’effets).`;
}

/**
 * Étiquette genre des tags d'export : le label libre affiché dans le
 * lecteur (« libre — sombre, lent ») quand le morceau est libre,
 * sinon le nom d'affichage du style — jamais l'id interne d'ancre
 * (`trap`, `boombap`…) qui contredisait l'étiquette libre (audit vécu).
 */
export function exportGenreLabel(p: Project): string {
  return p.crew?.free?.label
    ?? GENRES.find((g) => g.id === p.genre)?.name
    ?? (p.genre?.trim() ? p.genre : 'libre');
}

/**
 * What every exported file says about itself: its title, and that it was
 * made with AI agents (machine-readable marking of generated content).
 * Artiste = réglage Préférences (défaut neutre, migration douce des
 * installations existantes), genre = étiquette affichée (libre incluse).
 */
export function wavInfo(p: Project, part?: string): WavInfo {
  return {
    title: part ? `${p.name} — ${part}` : p.name,
    artist: resolveArtistName(),
    genre: exportGenreLabel(p),
    software: 'BeatCrew',
    comment: 'Créé avec BeatCrew : composition générée avec l’assistance d’agents d’IA (AI-generated content), puis éditable par l’utilisateur.',
    date: new Date(p.updatedAt || Date.now()).toISOString().slice(0, 10),
  };
}

/**
 * Rendered and marked: every exported audio file carries the inaudible AI watermark (see watermark.ts).
 * Puis trim true-peak approximatif au plafond demandé : le volume master
 * peut pousser le rendu au-dessus de 0 dBFS, et l'encodeur le clipperait
 * en dur sans un mot. Le trim ne baisse que ce qui dépasse, et le dit.
 */
async function renderMarked(
  p: Project, mode: PlayMode, patternId?: string, onWarning?: (message: string) => void,
  ceilingDb: number | null = null, onInfo?: (message: string) => void,
): Promise<AudioData> {
  const audio = await renderProject(p, {
    mode, patternId, loops: mode === 'pattern' ? 2 : 1, sampleRate: 44100, tail: EXPORT_TAIL_SECONDS, onWarning,
  });
  const marked = embedWatermark(audio);
  if (ceilingDb === null) return marked;
  const tp = approximateTruePeakDb(marked);
  if (!Number.isFinite(tp) || tp <= ceilingDb) return marked;
  onInfo?.(`Export ramené de ${(tp - ceilingDb).toFixed(1)} dB pour tenir le plafond ${ceilingDb} dBTP approximatif (évite le clipping inter-échantillons).`);
  return gainStageToCeiling(marked, ceilingDb);
}

/**
 * Étiquetage honnête des exports pattern : ce n'est pas une boucle
 * seamless bouclable dans un DAW, c'est le pattern joué 2 fois suivi
 * d'une queue de réverbération/delay de 2 s (voir renderMarked).
 */
export const PATTERN_EXPORT_LABEL = 'pattern x2 + queue 2s (non bouclable tel quel)';
export const STEMS_EXPORT_NOTE =
  'Stems : une piste par fichier, mix de piste inclus (EQ/comp/envois reverb-delay), '
  + 'SANS traitement master (glue/saturation/limiteur retirés) : leur somme ne reproduit '
  + 'donc pas exactement le WAV du morceau. Mode pattern = pattern joué 2 fois + queue 2 s.';

/**
 * Preset loudness effectif d'un export : l'appelant décide
 * (undefined = défaut plateforme cohérent pour un morceau,
 * null = aucun preset, plafond master seul). Le rapport du preset
 * est remonté en info, jamais caché.
 */
function applyExportLoudness(
  audio: AudioData, preset: AnyLoudnessPresetId | null,
  onInfo?: (message: string) => void,
): AudioData {
  if (!preset) return audio;
  const applied = applyLoudnessPreset(audio, preset);
  onInfo?.(applied.report.message);
  return applied.audio;
}

export async function exportWav(
  p: Project, mode: PlayMode, patternId?: string, bits: 16 | 24 | 32 = 24,
  onWarning?: (message: string) => void, onInfo?: (message: string) => void,
  opts: { loudness?: AnyLoudnessPresetId | null } = {},
): Promise<string | null> {
  // Morceau : preset plateforme par défaut, comme un tap/pro/FLAC.
  // 32-bit float (headroom DAW) et pattern ×2 (boucle de travail) :
  // pas de preset par défaut, seulement si demandé explicitement.
  const preset = opts.loudness === undefined
    ? (mode === 'song' && bits !== 32 ? DEFAULT_EXPORT_LOUDNESS : null)
    : opts.loudness;
  // 32-bit float sans preset : headroom préservé pour le DAW, pas de trim.
  const ceiling = preset || bits === 32 ? null : clamp(p.master.ceiling ?? -1, -12, 0);
  const rendered = await renderMarked(p, mode, patternId, onWarning, ceiling, onInfo);
  const audio = applyExportLoudness(rendered, preset, onInfo);
  onInfo?.(exportDurationNote(p, mode, patternId));
  return saveFile(`${baseName(p)}${mode === 'pattern' ? ` (${PATTERN_EXPORT_LABEL})` : ''}.wav`, encodeWav(audio, bits, wavInfo(p)), 'audio/wav');
}

/** MP3 at 320 kbit/s, tagged (title, BeatCrew, AI-generated) and watermarked. */
export async function exportMp3(
  p: Project, mode: PlayMode, patternId?: string, onWarning?: (message: string) => void,
  onInfo?: (message: string) => void,
  opts: { loudness?: AnyLoudnessPresetId | null } = {},
): Promise<string | null> {
  // Morceau : preset plateforme par défaut (plafond -1 dBTP du preset,
  // l'encodage MP3 fait overshooter les crêtes). Pattern : plafond seul.
  const preset = opts.loudness === undefined
    ? (mode === 'song' ? DEFAULT_EXPORT_LOUDNESS : null)
    : opts.loudness;
  const ceiling = preset ? null : clamp(p.master.ceiling ?? -1, -12, -1);
  const rendered = await renderMarked(p, mode, patternId, onWarning, ceiling, onInfo);
  const audio = applyExportLoudness(rendered, preset, onInfo);
  onInfo?.(exportDurationNote(p, mode, patternId));
  const info = wavInfo(p);
  const bytes = await encodeMp3(audio, 320, { title: info.title, artist: info.artist, genre: info.genre, software: info.software, comment: info.comment, date: info.date, aiGenerated: true, bpm: p.bpm, musicalKey: keyShort(p.key) });
  return saveFile(`${baseName(p)}${mode === 'pattern' ? ` (${PATTERN_EXPORT_LABEL})` : ''}.mp3`, bytes, 'audio/mpeg');
}

/**
 * Is this file a BeatCrew export? Looks for the AI watermark (the file is
 * decoded, brought to 44.1 kHz, then read).
 */
export async function checkWatermark(file: File): Promise<WatermarkResult> {
  assertImportSize(file, MAX_WATERMARK_FILE_BYTES, 'la vérification du filigrane');
  let audio: AudioData;
  try {
    audio = await decodeAudioBytes(await file.arrayBuffer());
  } catch {
    throw new Error(`« ${file.name} » : format audio non reconnu (essaie un WAV, MP3, M4A, OGG ou FLAC).`);
  }
  return detectWatermark(await toRate(audio, 44100));
}

async function toRate(audio: AudioData, rate: number): Promise<AudioData> {
  if (audio.sampleRate === rate) return audio;
  const frames = Math.ceil((audio.channels[0].length * rate) / audio.sampleRate);
  const ctx = new OfflineAudioContext(audio.channels.length, frames, rate);
  const buf = ctx.createBuffer(audio.channels.length, audio.channels[0].length, audio.sampleRate);
  audio.channels.forEach((ch, i) => buf.getChannelData(i).set(ch));
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start();
  const out = await ctx.startRendering();
  return { sampleRate: rate, channels: Array.from({ length: out.numberOfChannels }, (_, i) => out.getChannelData(i).slice()) };
}

/**
 * Fichiers stems (WAV marqués, gain commun anti-clipping) : partagés par
 * l'export stems seul et le bundle DAW pro, pour qu'ils disent la même chose.
 */
async function stemsFiles(
  p: Project, mode: PlayMode, patternId: string | undefined,
  onProgress?: (done: number, total: number) => void,
  onWarning?: (message: string) => void,
): Promise<{ files: Record<string, Uint8Array>; trimDb: number; renderWarning: string | null; count: number }> {
  let renderWarning: string | null = null;
  const stems = await renderStems(p, {
    mode, patternId, loops: mode === 'pattern' ? 2 : 1, sampleRate: 44100, tail: 2,
    onWarning: (message) => { renderWarning = message; onWarning?.(message); },
  }, onProgress);
  // Gain commun à tous les stems si l'un dépasse -1 dBTP approximatif :
  // l'équilibre entre pistes est préservé, aucun stem ne clippe en dur.
  const marked = stems.map((s) => embedWatermark(s.audio));
  const worstTp = Math.max(...marked.map((a) => approximateTruePeakDb(a)), -Infinity);
  const trimDb = Number.isFinite(worstTp) && worstTp > -1 ? -1 - worstTp : 0;
  const files: Record<string, Uint8Array> = {};
  stems.forEach((s, i) => {
    const audio = trimDb < 0
      ? { sampleRate: marked[i].sampleRate, channels: marked[i].channels.map((ch) => Float32Array.from(ch, (x) => x * Math.pow(10, trimDb / 20))) }
      : marked[i];
    files[`${String(i + 1).padStart(2, '0')} ${safeName(s.track.name)}.wav`] = encodeWav(audio, 24, wavInfo(p, s.track.name));
  });
  return { files, trimDb, renderWarning, count: stems.length };
}

export async function exportStems(
  p: Project, mode: PlayMode, patternId: string | undefined,
  onProgress?: (done: number, total: number) => void,
  onWarning?: (message: string) => void,
): Promise<string | null> {
  const { files: stemWavs, trimDb, renderWarning } = await stemsFiles(p, mode, patternId, onProgress, onWarning);
  const files: Record<string, Uint8Array> = {};
  files['LISEZ-MOI stems.txt'] = strToU8(
    `${p.name} — stems BeatCrew\nMode : ${mode === 'pattern' ? PATTERN_EXPORT_LABEL : 'morceau complet + queue 2 s'}\n`
    + `${STEMS_EXPORT_NOTE}\nChaque fichier porte le filigrane IA BeatCrew.\n`
    + (trimDb < 0 ? `Gain commun appliqué à tous les stems : ${trimDb.toFixed(1)} dB (plafond -1 dBTP approximatif, équilibre préservé).\n` : '')
    + (renderWarning ? `${renderWarning}\n` : ''),
  );
  Object.assign(files, stemWavs);
  const zip = zipSync(files, { level: 0 });
  return saveFile(`${baseName(p)} (stems).zip`, zip, 'application/zip');
}

/** Partition MusicXML (MuseScore/Finale/Sibelius/Dorico), quantifiée. */
export async function exportMusicXml(p: Project, mode: PlayMode, patternId?: string): Promise<string | null> {
  return saveFile(
    `${baseName(p)} (partition).musicxml`,
    strToU8(projectToMusicXml(p, mode, patternId)),
    'application/vnd.recordare.musicxml+xml',
  );
}

/**
 * Bundle DAW pro : stems alignés + MIDI global et par piste +
 * partition MusicXML + projet .beatcrew + mode d'emploi + manifeste
 * SHA-256 vérifiable. Tout est rendu sur l'appareil, rien ne part.
 */
export async function exportDawBundle(
  p: Project, mode: PlayMode, patternId: string | undefined,
  onProgress?: (done: number, total: number) => void,
  onWarning?: (message: string) => void,
): Promise<string | null> {
  const { files: stemWavs, trimDb, renderWarning } = await stemsFiles(p, mode, patternId, onProgress, onWarning);
  const files: Record<string, Uint8Array> = {};
  for (const [name, data] of Object.entries(stemWavs)) files[`stems/${name}`] = data;
  files['midi/morceau.mid'] = projectToMidi(p, mode, patternId);
  p.tracks.forEach((track, i) => {
    const single: Project = { ...p, tracks: [track] };
    try {
      files[`midi/pistes/${String(i + 1).padStart(2, '0')} ${safeName(track.name)}.mid`] =
        projectToMidi(single, mode, patternId);
    } catch { /* piste sans notes exportables : le MIDI global reste la référence */ }
  });
  files['partition.musicxml'] = strToU8(projectToMusicXml(p, mode, patternId));
  files['projet.beatcrew'] = packProject(p);
  files['LISEZ-MOI DAW.txt'] = strToU8(
    dawReadme(p, mode, STEMS_EXPORT_NOTE)
    + (trimDb < 0 ? `Gain commun appliqué à tous les stems : ${trimDb.toFixed(1)} dB (plafond -1 dBTP approximatif, équilibre préservé).\n` : '')
    + (renderWarning ? `${renderWarning}\n` : ''),
  );
  files['manifest.json'] = strToU8(dawManifest(p, files));
  const zip = zipSync(files, { level: 0 });
  return saveFile(`${baseName(p)} (bundle DAW).zip`, zip, 'application/zip');
}

/** Stems par famille musicale (batterie/basse/musique/voix-samples/FX), ZIP WAV 24 bits. */
export async function exportStemGroups(
  p: Project, mode: PlayMode, patternId: string | undefined,
  onProgress?: (done: number, total: number) => void,
  onWarning?: (message: string) => void,
): Promise<string | null> {
  let renderWarning: string | null = null;
  const groups = await renderStemGroups(p, {
    mode, patternId, loops: mode === 'pattern' ? 2 : 1, sampleRate: 44100, tail: 2,
    onWarning: (message) => { renderWarning = message; onWarning?.(message); },
  }, onProgress);
  if (!groups.length) throw new Error('Aucune piste à séparer en stems dans ce projet.');
  const marked = groups.map((g) => embedWatermark(g.audio));
  const worstTp = Math.max(...marked.map((a) => approximateTruePeakDb(a)), -Infinity);
  const trimDb = Number.isFinite(worstTp) && worstTp > -1 ? -1 - worstTp : 0;
  const files: Record<string, Uint8Array> = {};
  files['LISEZ-MOI stems groupes.txt'] = strToU8(
    `${p.name} — stems par famille BeatCrew\nMode : ${mode === 'pattern' ? PATTERN_EXPORT_LABEL : 'morceau complet + queue 2 s'}\n`
    + 'Un fichier par famille (batterie, basse, musique, voix/samples, FX), mix de pistes inclus, '
    + 'SANS traitement master : leur somme ne reproduit donc pas exactement le WAV du morceau.\n'
    + groups.map((g) => `${g.group.label} : ${g.group.trackNames.join(', ')}`).join('\n') + '\n'
    + 'Chaque fichier porte le filigrane IA BeatCrew.\n'
    + (trimDb < 0 ? `Gain commun appliqué à tous les groupes : ${trimDb.toFixed(1)} dB (plafond -1 dBTP approximatif, équilibre préservé).\n` : '')
    + (renderWarning ? `${renderWarning}\n` : ''),
  );
  groups.forEach((g, i) => {
    const audio = trimDb < 0
      ? { sampleRate: marked[i].sampleRate, channels: marked[i].channels.map((ch) => Float32Array.from(ch, (x) => x * Math.pow(10, trimDb / 20))) }
      : marked[i];
    files[`${String(i + 1).padStart(2, '0')} ${safeName(g.group.label)}.wav`] = encodeWav(audio, 24, wavInfo(p, g.group.label));
  });
  return saveFile(`${baseName(p)} (stems groupes).zip`, zipSync(files, { level: 0 }), 'application/zip');
}

export type LosslessFormat = 'flac' | 'ogg';

/**
 * Export sans perte local : FLAC natif ou Ogg FLAC (conteneur Ogg, codec
 * FLAC — pas Vorbis). Même preset plateforme par défaut que WAV/MP3/
 * un tap/pro (undefined = défaut, null = aucun preset explicite).
 * Le rapport loudness est remonté en info, jamais caché.
 */
export async function exportLossless(
  p: Project, mode: PlayMode, format: LosslessFormat, patternId?: string,
  opts: { bits?: FlacBitDepth; loudness?: AnyLoudnessPresetId | null } = {},
  onWarning?: (message: string) => void, onInfo?: (message: string) => void,
): Promise<string | null> {
  const preset = opts.loudness === undefined
    ? (mode === 'song' ? DEFAULT_EXPORT_LOUDNESS : null)
    : opts.loudness;
  const ceiling = preset ? null : clamp(p.master.ceiling ?? -1, -12, 0);
  const rendered = await renderMarked(p, mode, patternId, onWarning, ceiling, onInfo);
  const audio = applyExportLoudness(rendered, preset, onInfo);
  onInfo?.(exportDurationNote(p, mode, patternId));
  const bits = opts.bits ?? 16;
  const info = wavInfo(p);
  const meta = {
    title: info.title, artist: info.artist, genre: info.genre, date: info.date,
    comment: info.comment, bpm: p.bpm, musicalKey: keyShort(p.key), aiGenerated: true,
  };
  const bytes = format === 'flac' ? encodeFlac(audio, bits, meta) : encodeOggFlac(audio, bits, 'BeatCrew', meta);
  const label = format === 'flac' ? 'flac' : 'ogg';
  return saveFile(
    `${baseName(p)}${mode === 'pattern' ? ` (${PATTERN_EXPORT_LABEL})` : ''}.${label}`,
    bytes, format === 'flac' ? 'audio/flac' : 'audio/ogg',
  );
}

export async function exportMidi(p: Project, mode: PlayMode, patternId?: string): Promise<string | null> {
  return saveFile(`${baseName(p)}.mid`, projectToMidi(p, mode, patternId), 'audio/midi');
}

/** A .beatcrew file: the project and every sample of its library, zipped. */
export function packProject(p: Project): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const ids = referencedSampleIds(p) ?? new Set<string>();
  const metas: SampleMeta[] = [];
  for (const id of ids) {
    if (!SAFE_SAMPLE_ID.test(id)) continue;
    const e = samples.get(id);
    if (!e) continue;
    files[`samples/${id}.wav`] = encodeWav(e.data, 24);
    metas.push(e.meta);
  }
  files['project.json'] = strToU8(JSON.stringify({ app: 'BeatCrew', format: 1, project: p, samples: metas }));
  return zipSync(files, { level: 6 });
}

export async function exportProjectFile(p: Project): Promise<string | null> {
  return saveFile(`${safeName(p.name)}.beatcrew`, packProject(p), 'application/zip');
}

export interface UnpackedProject {
  project: Project;
  samples: Array<{ meta: SampleMeta; data: AudioData }>;
}

/**
 * Opens a .beatcrew file under quotas. fflate's filter sees each entry's
 * announced uncompressed size before that entry is inflated (and inflates
 * into a buffer of exactly that size, so a lying header truncates rather
 * than expands): entry count, per-entry and total sizes, and the
 * compression ratio are all refused before the memory is spent. Only
 * project.json and samples/*.wav are extracted; anything else is counted
 * and skipped, so a future format can add entries without breaking this.
 */
export function unpackProject(bytes: Uint8Array, limits: ProjectImportLimits = PROJECT_IMPORT_LIMITS): UnpackedProject {
  if (bytes.length > limits.fileBytes) {
    throw new Error(`Ce projet est trop lourd : ${fmtMib(bytes.length)} (maximum ${fmtMib(limits.fileBytes)}).`);
  }
  let entries = 0;
  let total = 0;
  let quotaError: Error | null = null;
  const fail = (message: string): never => {
    quotaError = new Error(message);
    throw quotaError;
  };
  const seen = new Set<string>();
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        entries++;
        if (entries > limits.entries) fail(`Ce fichier contient trop d’éléments (maximum ${limits.entries}).`);
        const wanted = f.name === 'project.json' || /^samples\/[^/]+\.wav$/.test(f.name);
        if (!wanted) return false;
        if (seen.has(f.name)) fail('Ce fichier de projet est corrompu (élément en double).');
        seen.add(f.name);
        const cap = f.name === 'project.json' ? limits.jsonBytes : limits.sampleBytes;
        if (f.originalSize > cap) {
          fail(
            f.name === 'project.json'
              ? `Le projet décrit dans ce fichier est trop gros (maximum ${fmtMib(cap)}).`
              : `Un sample de ce projet est trop gros (maximum ${fmtMib(cap)} par sample).`,
          );
        }
        total += f.originalSize;
        if (total > limits.totalBytes) {
          fail(`Ce projet se décompresse en plus de ${fmtMib(limits.totalBytes)} : refusé.`);
        }
        if (total > limits.ratioFloorBytes && total > bytes.length * limits.ratio) {
          fail('Ce fichier se décompresse de façon suspecte (ratio de compression anormal) : refusé.');
        }
        return true;
      },
    });
  } catch (e) {
    if (quotaError) throw quotaError;
    throw new Error('Ce fichier n’est pas un projet BeatCrew lisible (archive corrompue).', { cause: e });
  }
  const json = files['project.json'];
  if (!json) throw new Error('Ce fichier n’est pas un projet BeatCrew.');
  let doc: unknown;
  try {
    doc = JSON.parse(strFromU8(json));
  } catch {
    throw new Error('Ce fichier de projet est corrompu (description illisible).');
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) {
    throw new Error('Ce fichier n’est pas un projet BeatCrew.');
  }
  const head = doc as { app?: unknown; format?: unknown; project?: unknown; samples?: unknown };
  if (head.app !== 'BeatCrew' || head.format !== 1) {
    throw new Error('Ce fichier n’est pas un projet BeatCrew (format non reconnu ou version non prise en charge).');
  }
  if (typeof head.project !== 'object' || head.project === null || Array.isArray(head.project)) {
    throw new Error('Ce fichier de projet est corrompu (projet absent).');
  }
  const project = normalizeProject(head.project);
  const out: UnpackedProject['samples'] = [];
  const metas = Array.isArray(head.samples) ? head.samples.slice(0, limits.samples) : [];
  const seenSamples = new Set<string>();
  for (const raw of metas) {
    const meta = cleanSampleMeta(raw);
    if (!meta || seenSamples.has(meta.id)) continue;
    seenSamples.add(meta.id);
    const wav = files[`samples/${meta.id}.wav`];
    const data = wav ? decodeWav(wav) : null;
    // a missing or unreadable sample is skipped: the project still opens,
    // its track simply stays silent until the sample is re-imported
    if (data && data.channels[0]?.length) out.push({ meta, data });
  }
  return { project, samples: out };
}

/** Sample metadata from a project file: checked, and rebuilt from the audio where it matters. */
function cleanSampleMeta(raw: unknown): SampleMeta | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.id !== 'string' || !SAFE_SAMPLE_ID.test(m.id)) return null;
  const sources: SampleMeta['source'][] = ['import', 'mic', 'digger', 'resample', 'render'];
  const bpm = typeof m.bpm === 'number' && Number.isFinite(m.bpm) ? clamp(m.bpm, 20, 400) : undefined;
  return {
    id: m.id,
    name: typeof m.name === 'string' && m.name.length > 0 ? m.name.slice(0, 200) : 'Sample',
    // sampleRate/duration/channels are recomputed from the decoded audio on
    // import (SampleStore.add); these placeholders only satisfy the type
    sampleRate: 44100,
    duration: 0,
    channels: 1,
    source: sources.includes(m.source as SampleMeta['source']) ? (m.source as SampleMeta['source']) : 'import',
    ...(bpm !== undefined ? { bpm } : {}),
    ...(typeof m.key === 'string' && m.key.length > 0 ? { key: m.key.slice(0, 20) } : {}),
    createdAt: typeof m.createdAt === 'number' && Number.isFinite(m.createdAt) ? clamp(m.createdAt, 0, 4102444800000) : Date.now(),
  };
}

/** Imports audio files into the sample library, sizes checked before any decoding. */
export async function importAudio(files: File[]): Promise<SampleMeta[]> {
  if (files.length > MAX_SAMPLE_FILES) {
    throw new Error(`Trop de fichiers à la fois : ${files.length} (maximum ${MAX_SAMPLE_FILES}).`);
  }
  let batch = 0;
  for (const f of files) {
    assertImportSize(f, MAX_SAMPLE_FILE_BYTES, 'un sample');
    batch += f.size;
    if (batch > MAX_SAMPLE_BATCH_BYTES) {
      throw new Error(`Ces fichiers pèsent plus de ${fmtMib(MAX_SAMPLE_BATCH_BYTES)} au total : importe-les en plusieurs fois.`);
    }
  }
  const out: SampleMeta[] = [];
  for (const f of files) {
    let data: AudioData;
    try {
      data = await decodeAudioFile(f);
    } catch {
      throw new Error(`« ${f.name} » : format audio non reconnu (essaie un WAV, MP3, M4A, OGG ou FLAC).`);
    }
    const frames = data.channels[0]?.length ?? 0;
    if (!frames || !data.channels.length) throw new Error(`« ${f.name} » : aucun son dans ce fichier.`);
    if (frames / data.sampleRate > MAX_SAMPLE_SECONDS) {
      throw new Error(`« ${f.name} » dure plus de ${MAX_SAMPLE_SECONDS / 60} minutes : trop long pour un sample, découpe-le d’abord.`);
    }
    if (frames * data.channels.length > 64000000) {
      throw new Error(`« ${f.name} » est trop gros une fois décodé pour la bibliothèque de samples.`);
    }
    out.push(samples.add(data, { name: f.name.replace(/\.[^.]+$/, '').slice(0, 200) || 'Sample', source: 'import' }));
  }
  return out;
}

/**
 * Export un tap : un geste, le bundle complet vérifié (WAV 24 + MP3 320 +
 * FLAC + pochette générée + manifeste) au niveau de la plateforme choisie.
 * Rendu + filigrane IA comme les autres exports, puis buildOneTapBundle
 * relit et mesure chaque fichier avant livraison.
 */
export async function exportOneTap(
  p: Project,
  platform: AnyLoudnessPresetId = 'spotify',
  onWarning?: (message: string) => void,
  onInfo?: (message: string) => void,
): Promise<{ where: string | null; report: OneTapReport }> {
  const audio = await renderMarked(p, 'song', undefined, onWarning, null, onInfo);
  const info = wavInfo(p);
  const bundle = await buildOneTapBundle(audio, {
    title: p.name, artist: info.artist ?? resolveArtistName(), genre: exportGenreLabel(p),
    bpm: p.bpm, musicalKey: keyShort(p.key), date: info.date,
  }, platform, (label) => onInfo?.(label));
  onInfo?.(bundle.report.message);
  onInfo?.(exportDurationNote(p, 'song'));
  const where = await saveFile(
    `${baseName(p)} (export un tap ${bundle.report.platform}).zip`,
    bundle.zip, 'application/zip',
  );
  return { where, report: bundle.report };
}

/**
 * Sortie pro (point 6) en un geste : bundle prêt à publier automatique
 * (un tap vérifié + pochette 3000 + promo GIF + droits/splits + checklist).
 * Métadonnées remplies depuis le projet ; ISRC absent dit honnêtement.
 */
export async function exportProRelease(
  p: Project,
  platform: AnyLoudnessPresetId = 'spotify',
  onWarning?: (message: string) => void,
  onInfo?: (message: string) => void,
): Promise<{ where: string | null; bundle: ProBundle }> {
  const audio = await renderMarked(p, 'song', undefined, onWarning, null, onInfo);
  const artist = resolveArtistName();
  const bundle = await buildProBundle(audio, {
    title: p.name, artist, genre: exportGenreLabel(p), bpm: p.bpm,
    musicalKey: keyShort(p.key), keyLabel: keyLabel(p.key),
    composer: artist, producer: artist,
    samplesToClear: (p.library ?? []).map((id) => `sample ${id}`),
  }, defaultContributors(p), platform, (label) => onInfo?.(label));
  onInfo?.(bundle.message);
  onInfo?.(exportDurationNote(p, 'song'));
  const where = await saveFile(
    `${baseName(p)} (sortie pro).zip`, bundle.zip, 'application/zip',
  );
  return { where, bundle };
}
