// Presets loudness de destination, appliqués à l'export seulement :
// gain vers la cible LUFS, plafonné par le true-peak approximatif.
// Aucun limiteur caché : si le plafond empêche d'atteindre la cible,
// le rapport le dit et donne le niveau réellement obtenu.
import type { AudioData } from '../core/types';
import { measureLoudness, type LoudnessReport } from './dsp/analysis';

export type LoudnessPresetId = 'streaming' | 'social' | 'club' | 'podcast' | 'archive';

export interface LoudnessPreset {
  id: LoudnessPresetId;
  label: string;
  targetLufs: number;
  ceilingDbTp: number;
  note: string;
}

export const LOUDNESS_PRESETS: LoudnessPreset[] = [
  { id: 'streaming', label: 'Streaming (−14 LUFS)', targetLufs: -14, ceilingDbTp: -1, note: 'Niveau des plateformes de streaming, dynamique préservée.' },
  { id: 'social', label: 'Vidéo / social (−12 LUFS)', targetLufs: -12, ceilingDbTp: -1, note: 'Un peu plus présent pour les flux vidéo courts.' },
  { id: 'club', label: 'Club / DJ (−8 LUFS)', targetLufs: -8, ceilingDbTp: -0.3, note: 'Fort pour le club ; sans limiteur, le plafond peut empêcher d’y arriver.' },
  { id: 'podcast', label: 'Podcast / voix (−16 LUFS)', targetLufs: -16, ceilingDbTp: -1, note: 'Voix claire et régulière, proche des usages podcast.' },
  { id: 'archive', label: 'Archive / dynamique (−18 LUFS)', targetLufs: -18, ceilingDbTp: -2, note: 'Marge maximale, pour retravailler le fichier plus tard.' },
];

export interface LoudnessApplyReport {
  preset: LoudnessPreset;
  before: LoudnessReport;
  gainDb: number;
  /** LUFS estimé après gain (avant + gain, le gain est linéaire) */
  achievedLufs: number;
  limitedByCeiling: boolean;
  message: string;
}

/**
 * Cibles par plateforme (recherche 2026-12) : Spotify publie −14 LUFS /
 * −1 dBTP (−2 si master plus fort) ; Apple Music (~−16, Sound Check) et
 * YouTube (~−14, baisse seulement) ne publient pas de chiffre — valeurs
 * mesurées par les ingénieurs, étiquetées comme telles, jamais présentées
 * comme officielles. Deezer/Tidal/Amazon : valeurs rapportées.
 */
export type PlatformPresetId = 'spotify' | 'apple' | 'youtube' | 'deezer' | 'tidal' | 'amazon';
export interface PlatformPreset extends Omit<LoudnessPreset, 'id'> {
  id: PlatformPresetId;
  /** d'où vient le chiffre, en toute honnêteté */
  source: 'publié par la plateforme' | 'mesuré/rapporté, non publié';
}
export const PLATFORM_PRESETS: PlatformPreset[] = [
  { id: 'spotify', label: 'Spotify (−14 LUFS, −1 dBTP)', targetLufs: -14, ceilingDbTp: -1, source: 'publié par la plateforme', note: 'Normalisation Spotify publiée : −14 LUFS, true-peak sous −1 dBTP.' },
  { id: 'apple', label: 'Apple Music (~−16 LUFS, −1 dBTP)', targetLufs: -16, ceilingDbTp: -1, source: 'mesuré/rapporté, non publié', note: 'Sound Check mesuré autour de −16 LUFS ; Apple ne publie pas de cible.' },
  { id: 'youtube', label: 'YouTube (~−14 LUFS, −1 dBTP)', targetLufs: -14, ceilingDbTp: -1, source: 'mesuré/rapporté, non publié', note: 'Référence mesurée ~−14 LUFS, baisse seulement ; YouTube ne publie pas de cible.' },
  { id: 'deezer', label: 'Deezer (−15 LUFS rapporté, −1 dBTP)', targetLufs: -15, ceilingDbTp: -1, source: 'mesuré/rapporté, non publié', note: 'Valeur rapportée −15 LUFS.' },
  { id: 'tidal', label: 'Tidal (−14 LUFS rapporté, −1 dBTP)', targetLufs: -14, ceilingDbTp: -1, source: 'mesuré/rapporté, non publié', note: 'Valeur rapportée −14 LUFS.' },
  { id: 'amazon', label: 'Amazon Music (−14 LUFS rapporté, −2 dBTP)', targetLufs: -14, ceilingDbTp: -2, source: 'mesuré/rapporté, non publié', note: 'Valeurs rapportées −14 LUFS, plafond −2 dBTP.' },
];

export type AnyLoudnessPresetId = LoudnessPresetId | PlatformPresetId;

export function findLoudnessPreset(id: AnyLoudnessPresetId): LoudnessPreset {
  return (LOUDNESS_PRESETS.find((p) => p.id === id)
    ?? PLATFORM_PRESETS.find((p) => p.id === id)
    ?? LOUDNESS_PRESETS[0]!) as LoudnessPreset;
}

export function applyLoudnessPreset(
  audio: AudioData, presetId: AnyLoudnessPresetId,
): { audio: AudioData; report: LoudnessApplyReport } {
  const preset = findLoudnessPreset(presetId);
  const before = measureLoudness(audio);
  if (!audio.channels.length || before.lufs <= -69) {
    throw new Error('Loudness impossible : le rendu est silencieux ou vide.');
  }
  const wanted = preset.targetLufs - before.lufs;
  const maxGain = preset.ceilingDbTp - before.truePeakDb;
  const gainDb = Math.min(wanted, maxGain);
  const limitedByCeiling = gainDb < wanted - 0.05;
  const gain = 10 ** (gainDb / 20);
  const out: AudioData = {
    sampleRate: audio.sampleRate,
    channels: audio.channels.map((ch) => Float32Array.from(ch, (x) => (Number.isFinite(x) ? x * gain : 0))),
  };
  const achievedLufs = before.lufs + gainDb;
  const message = limitedByCeiling
    ? `${preset.label} : plafond ${preset.ceilingDbTp} dBTP atteint, niveau obtenu ${achievedLufs.toFixed(1)} LUFS au lieu de ${preset.targetLufs} (gain ${gainDb >= 0 ? '+' : ''}${gainDb.toFixed(1)} dB, sans limiteur).`
    : `${preset.label} : ${before.lufs.toFixed(1)} → ${achievedLufs.toFixed(1)} LUFS (gain ${gainDb >= 0 ? '+' : ''}${gainDb.toFixed(1)} dB, plafond ${preset.ceilingDbTp} dBTP respecté).`;
  return { audio: out, report: { preset, before, gainDb, achievedLufs, limitedByCeiling, message } };
}
