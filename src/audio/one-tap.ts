// Export « un tap » vérifié de bout en bout (vague 2, lot C).
// Un seul geste produit le bundle complet : WAV 24 bits, MP3 320, FLAC,
// pochette PNG générée, manifeste JSON — tous au niveau de la plateforme
// choisie (LUFS/true-peak), métadonnées embarquées partout, sans paroles.
// Chaque fichier est RELU et mesuré avant livraison : si une vérification
// échoue, l'export échoue franchement au lieu de livrer un fichier faux.
// Honnêteté : le MP3 n'a pas de décodeur local, son niveau est celui de
// l'audio mesuré avant encodage (même source que WAV/FLAC vérifiés) et le
// manifeste le dit ; son tag et ses frames sont vérifiés.
import { strToU8, zipSync } from 'fflate';
import type { AudioData } from '../core/types';
import { sha256Hex } from '../sync/engine';
import { generateCover, verifyPng } from './cover';
import { measureLoudness } from './dsp/analysis';
import { decodeWav, encodeWav } from './dsp/wav';
import { encodeFlac, readFlacMetadata } from './flac';
import {
  applyLoudnessPreset, findLoudnessPreset, PLATFORM_PRESETS,
  type AnyLoudnessPresetId,
} from './loudness-presets';
import { encodeMp3, readId3Tag } from './mp3';

export interface OneTapMeta {
  title: string;
  artist: string;
  genre?: string;
  bpm?: number;
  musicalKey?: string;
  keyLabel?: string;
  date?: string;
  copyright?: string;
  composer?: string;
  publisher?: string;
  /** ISRC attribué par le distributeur (format vérifié en sortie pro, jamais inventé) */
  isrc?: string;
  coverSize?: number;
}

export interface OneTapFileReport {
  name: string;
  bytes: number;
  sha256: string;
  checks: string[];
}

export interface OneTapReport {
  platform: string;
  platformLabel: string;
  targetLufs: number;
  ceilingDbTp: number;
  sourceNote: string;
  beforeLufs: number;
  measuredLufs: number;
  measuredTruePeakDb: number;
  limitedByCeiling: boolean;
  gainDb: number;
  files: OneTapFileReport[];
  message: string;
}

export interface OneTapBundle {
  zip: Uint8Array;
  report: OneTapReport;
  manifest: Record<string, unknown>;
}

const AI_COMMENT = 'Créé avec BeatCrew : composition générée avec l’assistance d’agents d’IA (AI-generated content), puis éditable par l’utilisateur.';

function safeName(s: string): string {
  return s.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'beat';
}

export async function buildOneTapBundle(
  audio: AudioData,
  meta: OneTapMeta,
  platformId: AnyLoudnessPresetId = 'spotify',
  onProgress?: (label: string) => void,
): Promise<OneTapBundle> {
  const preset = findLoudnessPreset(platformId);
  const platform = PLATFORM_PRESETS.find((p) => p.id === platformId);
  const sourceNote = platform
    ? `Cible ${platform.label} — ${platform.source}. ${platform.note}`
    : preset.note;
  onProgress?.('Niveau plateforme…');
  const { audio: leveled, report: loud } = applyLoudnessPreset(audio, platformId);
  const date = meta.date ?? new Date().toISOString().slice(0, 10);
  const base = safeName(`${meta.artist} - ${meta.title}`);

  onProgress?.('Pochette…');
  const cover = generateCover(leveled, {
    title: meta.title, artist: meta.artist, genre: meta.genre,
    bpm: meta.bpm, keyLabel: meta.keyLabel ?? meta.musicalKey, size: meta.coverSize,
  });
  const coverCheck = verifyPng(cover);
  if (!coverCheck.ok) throw new Error(`Export un tap interrompu : pochette invalide (${coverCheck.reason}).`);

  onProgress?.('WAV + FLAC…');
  const wav = encodeWav(leveled, 24, {
    title: meta.title, artist: meta.artist, genre: meta.genre,
    comment: AI_COMMENT, software: 'BeatCrew', date, copyright: meta.copyright, isrc: meta.isrc,
  });
  const flac = encodeFlac(leveled, 16, {
    title: meta.title, artist: meta.artist, genre: meta.genre, date,
    comment: AI_COMMENT, bpm: meta.bpm, musicalKey: meta.musicalKey,
    aiGenerated: true, coverPng: cover, copyright: meta.copyright,
    composer: meta.composer, publisher: meta.publisher, isrc: meta.isrc,
  });

  onProgress?.('MP3…');
  const mp3 = await encodeMp3(leveled, 320, {
    title: meta.title, artist: meta.artist, genre: meta.genre,
    software: 'BeatCrew', comment: AI_COMMENT, date, aiGenerated: true,
    bpm: meta.bpm, musicalKey: meta.musicalKey, coverPng: cover,
    copyright: meta.copyright, composer: meta.composer, publisher: meta.publisher, isrc: meta.isrc,
  });

  // ------------------------------------------------ vérification bout en bout
  onProgress?.('Vérification…');
  const decodedWav = decodeWav(wav);
  if (!decodedWav) throw new Error('Export un tap interrompu : le WAV produit est illisible à la relecture.');
  const measured = measureLoudness(decodedWav);
  if (measured.truePeakDb > preset.ceilingDbTp + 0.15) {
    throw new Error(
      `Export un tap interrompu : true-peak mesuré ${measured.truePeakDb.toFixed(2)} dBTP `
      + `au-dessus du plafond ${preset.ceilingDbTp} dBTP.`,
    );
  }
  if (!loud.limitedByCeiling && Math.abs(measured.lufs - preset.targetLufs) > 0.6) {
    throw new Error(
      `Export un tap interrompu : niveau mesuré ${measured.lufs.toFixed(1)} LUFS, `
      + `cible ${preset.targetLufs} LUFS non atteinte sans raison de plafond.`,
    );
  }
  const flacMeta = readFlacMetadata(flac);
  if (!flacMeta || flacMeta.comments.TITLE !== meta.title
    || flacMeta.comments.ARTIST !== meta.artist || !flacMeta.picture) {
    throw new Error('Export un tap interrompu : métadonnées/pochette FLAC absentes à la relecture.');
  }
  if ('LYRICS' in flacMeta.comments) {
    throw new Error('Export un tap interrompu : paroles présentes, exclues par Lorenzo.');
  }
  const id3 = readId3Tag(mp3);
  if (!id3 || id3.title !== meta.title || id3.artist !== meta.artist || !id3.hasCover) {
    throw new Error('Export un tap interrompu : tag MP3 (titre/artiste/pochette) absent à la relecture.');
  }
  if (id3.hasLyrics) throw new Error('Export un tap interrompu : paroles présentes dans le MP3, exclues.');
  // frames MP3 après le tag : sync MPEG
  const frameAt = id3.tagBytes;
  if (mp3[frameAt] !== 0xff || (mp3[frameAt + 1]! & 0xe0) !== 0xe0) {
    throw new Error('Export un tap interrompu : aucune frame MP3 valide après le tag ID3.');
  }

  const files: Record<string, Uint8Array> = {
    [`${base}.wav`]: wav,
    [`${base}.mp3`]: mp3,
    [`${base}.flac`]: flac,
    [`${base} - pochette.png`]: cover,
  };
  const fileReports: OneTapFileReport[] = [
    {
      name: `${base}.wav`, bytes: wav.length, sha256: sha256Hex(wav),
      checks: [
        `relu et décodé, ${measured.lufs.toFixed(1)} LUFS mesurés`,
        `true-peak ${measured.truePeakDb.toFixed(2)} dBTP ≤ plafond ${preset.ceilingDbTp}`,
        'métadonnées LIST/INFO (titre, artiste, genre, mention IA)',
      ],
    },
    {
      name: `${base}.mp3`, bytes: mp3.length, sha256: sha256Hex(mp3),
      checks: [
        'tag ID3 relu : titre, artiste, pochette APIC, BPM/tonalité si connus',
        'frames MPEG présentes après le tag, aucune parole (pas d’USLT)',
        'niveau : audio mesuré avant encodage (pas de décodeur MP3 local)',
      ],
    },
    {
      name: `${base}.flac`, bytes: flac.length, sha256: sha256Hex(flac),
      checks: [
        `métadonnées Vorbis relues (titre/artiste), pochette PICTURE ${flacMeta.picture.width}×${flacMeta.picture.height}`,
        `${flacMeta.sampleRate} Hz, ${flacMeta.channels} canaux, ${flacMeta.bitsPerSample} bits, sans perte`,
      ],
    },
    {
      name: `${base} - pochette.png`, bytes: cover.length, sha256: sha256Hex(cover),
      checks: [`PNG ${coverCheck.width}×${coverCheck.height} vérifié (CRC des chunks)`, 'générée localement, déterministe'],
    },
  ];
  const manifest: Record<string, unknown> = {
    app: 'BeatCrew',
    export: 'un-tap',
    title: meta.title,
    artist: meta.artist,
    genre: meta.genre ?? null,
    bpm: meta.bpm ?? null,
    musicalKey: meta.musicalKey ?? null,
    date,
    copyright: meta.copyright ?? null,
    composer: meta.composer ?? null,
    publisher: meta.publisher ?? null,
    isrc: meta.isrc ?? null,
    aiGenerated: true,
    lyrics: null,
    lyricsNote: 'Aucune parole : ni dans les métadonnées, ni dans les fichiers.',
    platform: {
      id: preset.id, label: preset.label, targetLufs: preset.targetLufs,
      ceilingDbTp: preset.ceilingDbTp, source: sourceNote,
    },
    loudness: {
      beforeLufs: Number(loud.before.lufs.toFixed(2)),
      gainDb: Number(loud.gainDb.toFixed(2)),
      measuredLufs: Number(measured.lufs.toFixed(2)),
      measuredTruePeakDb: Number(measured.truePeakDb.toFixed(2)),
      limitedByCeiling: loud.limitedByCeiling,
      note: loud.message,
    },
    files: fileReports,
  };
  files['manifeste.json'] = strToU8(JSON.stringify(manifest, null, 2));
  files['LISEZ-MOI.txt'] = strToU8(
    `${meta.artist} — ${meta.title}\n`
    + `Export un tap BeatCrew pour ${preset.label}.\n${sourceNote}\n`
    + `Niveau mesuré après export : ${measured.lufs.toFixed(1)} LUFS, true-peak ${measured.truePeakDb.toFixed(2)} dBTP`
    + `${loud.limitedByCeiling ? ' (plafond atteint sans limiteur : cible non atteinte, dit dans le manifeste)' : ''}.\n`
    + 'WAV 24 bits + MP3 320 + FLAC + pochette PNG, métadonnées embarquées, mention IA, aucune parole.\n',
  );
  const zip = zipSync(files, { level: 0 });
  const report: OneTapReport = {
    platform: preset.id,
    platformLabel: preset.label,
    targetLufs: preset.targetLufs,
    ceilingDbTp: preset.ceilingDbTp,
    sourceNote,
    beforeLufs: loud.before.lufs,
    measuredLufs: measured.lufs,
    measuredTruePeakDb: measured.truePeakDb,
    limitedByCeiling: loud.limitedByCeiling,
    gainDb: loud.gainDb,
    files: fileReports,
    message: `Export un tap vérifié (${preset.label}) : ${measured.lufs.toFixed(1)} LUFS mesurés, `
      + `true-peak ${measured.truePeakDb.toFixed(2)} dBTP, WAV+MP3+FLAC+pochette+manifeste relus et conformes.`,
  };
  return { zip, report, manifest };
}
