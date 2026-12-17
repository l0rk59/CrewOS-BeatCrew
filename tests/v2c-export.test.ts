// Vague 2 lot C (6) : export un tap vérifié de bout en bout — formats,
// niveaux plateformes LUFS/true-peak mesurés après relecture, pochette
// générée, métadonnées, sans paroles.
import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { generateCover, verifyPng, waveformPeaks } from '../src/audio/cover';
import { encodeFlac, encodeOggFlac, readFlacMetadata } from '../src/audio/flac';
import { PLATFORM_PRESETS, applyLoudnessPreset } from '../src/audio/loudness-presets';
import { encodeMp3, readId3Tag } from '../src/audio/mp3';
import { buildOneTapBundle } from '../src/audio/one-tap';
import { decodeWav } from '../src/audio/dsp/wav';
import { measureLoudness } from '../src/audio/dsp/analysis';
import { sha256Hex } from '../src/sync/engine';
import type { AudioData } from '../src/core/types';

/** Morceau synthétique « musical » : accords + basse + crêtes, 3 s stéréo. */
function song(sec = 3, sr = 44100): AudioData {
  const n = Math.round(sec * sr);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const roots = [110, 87.31, 130.81, 98];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const root = roots[Math.floor(t / (sec / 4)) % 4]!;
    const env = 0.75 + 0.25 * Math.sin(2 * Math.PI * 2 * t);
    const kick = (t % 0.5) < 0.03 ? 0.5 * Math.exp(-(t % 0.5) * 90) * Math.sin(2 * Math.PI * 55 * t) : 0;
    const v = env * (0.22 * Math.sin(2 * Math.PI * root * t)
      + 0.14 * Math.sin(2 * Math.PI * root * 2 * t)
      + 0.10 * Math.sin(2 * Math.PI * root * 3 * t)) + kick;
    L[i] = v;
    R[i] = v * 0.92;
  }
  return { sampleRate: sr, channels: [L, R] };
}

describe('presets plateformes sourcés', () => {
  it('Spotify publié −14/−1, Apple/YouTube étiquetés non publiés', () => {
    const byId = Object.fromEntries(PLATFORM_PRESETS.map((p) => [p.id, p]));
    expect(byId.spotify).toMatchObject({ targetLufs: -14, ceilingDbTp: -1, source: 'publié par la plateforme' });
    expect(byId.apple).toMatchObject({ targetLufs: -16, source: 'mesuré/rapporté, non publié' });
    expect(byId.youtube).toMatchObject({ targetLufs: -14, source: 'mesuré/rapporté, non publié' });
    expect(byId.amazon!.ceilingDbTp).toBe(-2);
    const { audio, report } = applyLoudnessPreset(song(), 'apple');
    expect(Math.abs(measureLoudness(audio).lufs - -16)).toBeLessThan(0.6);
    expect(report.preset.id).toBe('apple');
  });
});

describe('pochette générée', () => {
  it('PNG valide 1024×1024, déterministe, sensible au titre, onde réelle', () => {
    const audio = song();
    const meta = { title: 'Nuit Électrique', artist: 'Lorenzo', genre: 'rap', bpm: 140, keyLabel: 'Am' };
    const a = generateCover(audio, meta);
    const b = generateCover(audio, meta);
    expect(a).toEqual(b);
    expect(verifyPng(a)).toMatchObject({ ok: true, width: 1024, height: 1024 });
    const other = generateCover(audio, { ...meta, title: 'Autre Morceau' });
    expect(sha256Hex(other)).not.toBe(sha256Hex(a));
    const peaks = waveformPeaks(audio, 72);
    expect(Math.max(...peaks)).toBeCloseTo(1, 5);
    expect(peaks.some((p) => p > 0.1 && p < 0.9)).toBe(true);
    const corrupt = a.slice();
    corrupt[40] = corrupt[40]! ^ 0xff;
    expect(verifyPng(corrupt).ok).toBe(false);
  });
});

describe('métadonnées FLAC / MP3', () => {
  it('FLAC : Vorbis + PICTURE relus, Ogg FLAC commenté', () => {
    const audio = song(1);
    const cover = generateCover(audio, { title: 'Test', artist: 'Lorenzo', size: 256 });
    const meta = {
      title: 'Test', artist: 'Lorenzo', genre: 'rap', date: '2026-12-17',
      bpm: 140, musicalKey: 'Am', aiGenerated: true, coverPng: cover,
    };
    const read = readFlacMetadata(encodeFlac(audio, 16, meta));
    expect(read).toMatchObject({ sampleRate: 44100, channels: 2, bitsPerSample: 16 });
    expect(read!.comments).toMatchObject({
      TITLE: 'Test', ARTIST: 'Lorenzo', BPM: '140', KEY: 'Am', AI_GENERATED: 'yes',
    });
    expect(read!.comments.LYRICS).toBeUndefined();
    expect(read!.picture).toMatchObject({ mime: 'image/png', width: 256, height: 256 });
    const ogg = encodeOggFlac(audio, 16, 'BeatCrew', meta);
    expect(new TextDecoder().decode(ogg.slice(0, 4))).toBe('OggS');
    expect(new TextDecoder().decode(ogg)).toContain('TITLE=Test');
    expect(new TextDecoder().decode(ogg)).toContain('METADATA_BLOCK_PICTURE=');
  });

  it('MP3 : APIC + TBPM/TKEY relus, pas de paroles', async () => {
    const audio = song(1);
    const cover = generateCover(audio, { title: 'Test', artist: 'Lorenzo', size: 256 });
    const mp3 = await encodeMp3(audio, 320, {
      title: 'Test', artist: 'Lorenzo', bpm: 140, musicalKey: 'Am',
      aiGenerated: true, coverPng: cover,
    });
    const tag = readId3Tag(mp3);
    expect(tag).toMatchObject({ title: 'Test', artist: 'Lorenzo', hasCover: true, hasLyrics: false });
    expect(tag!.frames).toContain('APIC');
    expect(tag!.frames).toContain('TBPM');
    expect(mp3[tag!.tagBytes]).toBe(0xff);
  });
});

describe('export un tap bout en bout', () => {
  it('bundle Spotify : 4 fichiers + manifeste, niveaux mesurés, hash conformes', async () => {
    const { zip, report, manifest } = await buildOneTapBundle(song(), {
      title: 'Nuit Électrique', artist: 'Lorenzo', genre: 'rap', bpm: 140, musicalKey: 'Am',
    }, 'spotify');
    expect(report.measuredLufs).toBeGreaterThan(-14.6);
    expect(report.measuredLufs).toBeLessThan(-13.4);
    expect(report.measuredTruePeakDb).toBeLessThanOrEqual(-0.85);
    expect(report.limitedByCeiling).toBe(false);
    const files = unzipSync(zip);
    const names = Object.keys(files).sort();
    expect(names).toHaveLength(6);
    expect(names.some((n) => n.endsWith('.wav'))).toBe(true);
    expect(names.some((n) => n.endsWith('.mp3'))).toBe(true);
    expect(names.some((n) => n.endsWith('.flac'))).toBe(true);
    expect(names.some((n) => n.endsWith('pochette.png'))).toBe(true);
    expect(names).toContain('manifeste.json');
    // manifeste cohérent avec les octets réels
    const parsed = JSON.parse(strFromU8(files['manifeste.json']!)) as typeof manifest & {
      files: Array<{ name: string; sha256: string; bytes: number }>;
      lyrics: unknown; platform: { source: string };
    };
    expect(parsed.lyrics).toBeNull();
    expect(manifest.export).toBe('un-tap');
    expect(parsed.platform.source).toContain('publié par la plateforme');
    for (const f of parsed.files) {
      expect(files[f.name]).toBeDefined();
      expect(files[f.name]!.length).toBe(f.bytes);
      expect(sha256Hex(files[f.name]!)).toBe(f.sha256);
    }
    // WAV du bundle remesuré indépendamment
    const wavName = names.find((n) => n.endsWith('.wav'))!;
    const decoded = decodeWav(files[wavName]!)!;
    const measured = measureLoudness(decoded);
    expect(Math.abs(measured.lufs - -14)).toBeLessThan(0.6);
    expect(measured.truePeakDb).toBeLessThanOrEqual(-0.85);
    // FLAC du bundle : métadonnées + pochette
    const flacName = names.find((n) => n.endsWith('.flac'))!;
    expect(readFlacMetadata(files[flacName]!)!.picture?.width).toBe(1024);
  });

  it('cible Apple −16 atteinte ; plafond honnête sur crêtes extrêmes', async () => {
    const apple = await buildOneTapBundle(song(), {
      title: 'Calme', artist: 'Lorenzo',
    }, 'apple');
    expect(Math.abs(apple.report.measuredLufs - -16)).toBeLessThan(0.6);
    expect(apple.report.sourceNote).toContain('non publié');
    // crêtes hautes, niveau moyen bas : plafond club inatteignable sans limiteur
    const sr = 44100;
    const ch = new Float32Array(sr * 2);
    for (let i = 0; i < ch.length; i++) ch[i] = (i % 4410 < 44 ? 0.95 : 0.02) * Math.sin((2 * Math.PI * 200 * i) / sr);
    const club = await buildOneTapBundle({ sampleRate: sr, channels: [ch, ch.slice()] }, {
      title: 'Crêtes', artist: 'Lorenzo',
    }, 'club');
    expect(club.report.limitedByCeiling).toBe(true);
    expect(club.report.measuredLufs).toBeLessThan(-8);
    expect(club.report.measuredTruePeakDb).toBeLessThanOrEqual(-0.15);
  });

  it('audio silencieux : refus franc, aucun bundle', async () => {
    await expect(buildOneTapBundle(
      { sampleRate: 44100, channels: [new Float32Array(44100)] },
      { title: 'Vide', artist: 'Lorenzo' }, 'spotify',
    )).rejects.toThrow(/silencieux|vide/);
  });
});
