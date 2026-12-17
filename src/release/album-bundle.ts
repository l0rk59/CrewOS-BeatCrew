// Export album complet (vague infinité, lot modules) : le ZIP d'album
// que l'export titre par titre ne donnait pas. Chaque titre rendu en
// WAV 24 bits, gain d'ALBUM commun (la dynamique entre titres — arc,
// interludes calmes — est préservée, on ne normalise pas titre par
// titre), pochette, tracklist, playlist M3U, crédits/licence et
// manifeste avec empreintes. Pur et testable : l'exporteur d'état
// (state/album-export.ts) fournit les rendus réels, ici on assemble.

import { strToU8, zipSync } from 'fflate';
import { generateCover } from '../audio/cover';
import { encodeWav } from '../audio/dsp/wav';
import type { AudioData } from '../core/types';

export interface AlbumBundleTrack {
  index: number;
  title: string;
  role: string;
  interlude?: boolean;
  bpm: number;
  keyLabel: string;
  genre?: string;
  audio: AudioData;
  /** samples référencés introuvables au rendu (dit dans le manifeste) */
  missingSamples?: string[];
}

export interface AlbumBundleInput {
  albumTitle: string;
  artist: string;
  genre?: string;
  mood?: string;
  tracks: AlbumBundleTrack[];
  /** plafond true-peak approximatif commun, dB (défaut -1) */
  ceilingDb?: number;
  dateIso?: string;
}

export interface AlbumBundle {
  zip: Uint8Array;
  fileNames: string[];
  /** gain commun appliqué à tous les titres, dB (≤ 0) */
  albumGainDb: number;
  totalDurationSec: number;
  manifest: Record<string, unknown>;
  warnings: string[];
}

/** Empreinte rapide FNV-1a 64 bits (intégrité de copie, pas de la crypto). */
export function fnv1a64Hex(bytes: Uint8Array): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= BigInt(bytes[i]!);
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, '0');
}

function peakOf(audio: AudioData): number {
  let peak = 0;
  for (const ch of audio.channels) {
    for (let i = 0; i < ch.length; i++) {
      const v = Math.abs(ch[i]!);
      if (v > peak) peak = v;
    }
  }
  return peak;
}

function rmsDbOf(audio: AudioData): number {
  let sum = 0;
  let n = 0;
  for (const ch of audio.channels) {
    for (let i = 0; i < ch.length; i += 2) { sum += ch[i]! * ch[i]!; n++; }
  }
  return n && sum > 0 ? 10 * Math.log10(sum / n) : -Infinity;
}

export function safeAlbumName(s: string): string {
  return s.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 70) || 'album';
}

const fmtDur = (sec: number): string =>
  `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

/**
 * Assemble le ZIP complet. Refuse un album vide ou un titre sans audio
 * (jamais de fichier silencieux glissé dans le lot). Le gain commun ne
 * fait que baisser si le titre le plus fort dépasse le plafond.
 */
export function buildAlbumBundle(input: AlbumBundleInput): AlbumBundle {
  if (!input.tracks.length) throw new Error('Export album impossible : aucun titre rendu.');
  const ceilingDb = Math.max(-12, Math.min(0, input.ceilingDb ?? -1));
  const ceilingLin = Math.pow(10, ceilingDb / 20);
  const tracks = [...input.tracks].sort((a, b) => a.index - b.index);
  for (const t of tracks) {
    if (!t.audio.channels.length || !t.audio.channels[0]?.length) {
      throw new Error(`Export album interrompu : le titre ${t.index} « ${t.title} » n’a pas d’audio rendu.`);
    }
  }
  const albumPeak = Math.max(...tracks.map((t) => peakOf(t.audio)));
  const gain = albumPeak > ceilingLin ? ceilingLin / albumPeak : 1;
  const albumGainDb = Math.round(20 * Math.log10(gain) * 10) / 10;
  const date = (input.dateIso ?? new Date().toISOString()).slice(0, 10);
  const warnings: string[] = [];
  if (gain < 1) {
    warnings.push(`Gain d’album commun ${albumGainDb} dB appliqué à tous les titres (plafond ${ceilingDb} dB, dynamique entre titres préservée).`);
  }

  const files: Record<string, Uint8Array> = {};
  const trackEntries: Array<Record<string, unknown>> = [];
  let totalDurationSec = 0;
  for (const t of tracks) {
    const scaled: AudioData = gain === 1 ? t.audio : {
      sampleRate: t.audio.sampleRate,
      channels: t.audio.channels.map((ch) => Float32Array.from(ch, (x) => x * gain)),
    };
    const wav = encodeWav(scaled, 24, {
      title: t.title, artist: input.artist, genre: t.genre ?? input.genre,
      software: 'BeatCrew',
      comment: `Album « ${input.albumTitle} », piste ${t.index}/${tracks.length} (${t.role}). `
        + 'Créé avec BeatCrew : composition générée avec l’assistance d’agents d’IA (AI-generated content), puis éditable par l’utilisateur.',
      date,
    });
    const fileName = `${String(t.index).padStart(2, '0')} - ${safeAlbumName(t.title)}.wav`;
    files[fileName] = wav;
    const durationSec = (t.audio.channels[0]?.length ?? 0) / t.audio.sampleRate;
    totalDurationSec += durationSec;
    if (t.missingSamples?.length) {
      warnings.push(`Titre ${t.index} « ${t.title} » : ${t.missingSamples.length} sample(s) introuvable(s) au rendu (${t.missingSamples.join(', ')}) — pistes concernées silencieuses dans ce fichier.`);
    }
    trackEntries.push({
      index: t.index, title: t.title, role: t.role, interlude: !!t.interlude,
      file: fileName, bpm: Math.round(t.bpm), key: t.keyLabel,
      durationSec: Math.round(durationSec * 10) / 10,
      rmsDbApprox: Math.round((rmsDbOf(scaled)) * 10) / 10,
      peakDbApprox: Math.round(20 * Math.log10(Math.max(1e-9, peakOf(scaled))) * 10) / 10,
      bytes: wav.length, fnv1a64: fnv1a64Hex(wav),
      ...(t.missingSamples?.length ? { missingSamples: t.missingSamples } : {}),
    });
  }

  // Pochette depuis le rendu du titre le plus dense en énergie (RMS max),
  // pas systématiquement l'ouverture calme.
  const coverTrack = tracks.reduce((best, t) => (rmsDbOf(t.audio) > rmsDbOf(best.audio) ? t : best), tracks[0]!);
  files['pochette.png'] = generateCover(coverTrack.audio, {
    title: input.albumTitle, artist: input.artist, genre: input.genre,
    bpm: Math.round(coverTrack.bpm), keyLabel: coverTrack.keyLabel, size: 1400,
  });

  const tracklist = [
    `${input.albumTitle} — ${input.artist}`,
    `${tracks.length} titres · ${fmtDur(totalDurationSec)} · ${input.genre ?? 'instrumental'}${input.mood ? ` · ${input.mood}` : ''} · ${date}`,
    '',
    ...trackEntries.map((e) => `${String(e.index).padStart(2, '0')}. ${e.title} (${e.role}${e.interlude ? ', interlude' : ''}) — ${fmtDur(e.durationSec as number)} · ${e.bpm} BPM · ${e.key}`),
    '',
    'Instrumental, sans paroles. Composition générée avec l’assistance d’agents d’IA (CrewOS + BeatCrew),',
    'sélectionnée et éditée par Lorenzo. Filigrane IA inaudible dans chaque WAV.',
    ...(warnings.length ? ['', 'Notes d’export :', ...warnings.map((w) => `- ${w}`)] : []),
  ].join('\n');
  files['tracklist.txt'] = strToU8(tracklist);

  files['album.m3u'] = strToU8([
    '#EXTM3U',
    `#PLAYLIST:${input.albumTitle} — ${input.artist}`,
    ...trackEntries.flatMap((e) => [
      `#EXTINF:${Math.round(e.durationSec as number)},${input.artist} - ${e.title}`,
      String(e.file),
    ]),
  ].join('\n'));

  files['credits-licence.txt'] = strToU8([
    `Crédits — « ${input.albumTitle} »`,
    `Artiste / producteur : ${input.artist}`,
    'Composition : agents IA CrewOS + BeatCrew, direction et sélection : Lorenzo.',
    'Contenu généré avec l’assistance d’une IA (AI-generated content), filigrane inaudible embarqué.',
    'Aucun sample tiers non licencié n’est inclus par défaut ; les samples importés par',
    'l’utilisateur restent sous sa responsabilité de clearance (listés au manifeste si absents).',
    'ISRC / codes-barres : non fournis par l’app (à obtenir auprès d’un distributeur).',
  ].join('\n'));

  const manifest: Record<string, unknown> = {
    format: 'crewos-album-export-v1',
    albumTitle: input.albumTitle, artist: input.artist,
    genre: input.genre ?? null, mood: input.mood ?? null, date,
    trackCount: tracks.length,
    totalDurationSec: Math.round(totalDurationSec * 10) / 10,
    ceilingDb, albumGainDb,
    cover: 'pochette.png', coverFromTrack: coverTrack.index,
    aiGenerated: true, watermark: 'filigrane IA inaudible dans chaque WAV',
    warnings, tracks: trackEntries,
  };
  files['album-manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));

  const zip = zipSync(files, { level: 0 }); // WAV/PNG déjà denses : pas de recompression lente sur mobile
  return {
    zip, fileNames: Object.keys(files), albumGainDb,
    totalDurationSec: Math.round(totalDurationSec * 10) / 10, manifest, warnings,
  };
}
