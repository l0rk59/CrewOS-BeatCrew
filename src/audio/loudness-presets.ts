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

export function applyLoudnessPreset(
  audio: AudioData, presetId: LoudnessPresetId,
): { audio: AudioData; report: LoudnessApplyReport } {
  const preset = LOUDNESS_PRESETS.find((p) => p.id === presetId) ?? LOUDNESS_PRESETS[0]!;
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
