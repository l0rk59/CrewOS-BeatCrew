// MP3 export. The encoder is LAME (lamejs, LGPL-3.0), loaded as its own file
// only when an MP3 is asked for, unmodified, and credited in the licences
// (THIRD-PARTY-NOTICES, https://lame.sourceforge.io). Every MP3 carries ID3
// tags that say what it is: its title, BeatCrew, and that it was made with
// AI agents (machine-readable marking of generated content).

import type { AudioData } from '../core/types';

export interface Mp3Tags {
  title?: string;
  artist?: string;
  genre?: string;
  comment?: string;
  software?: string;
  /** YYYY or YYYY-MM-DD */
  date?: string;
  /** adds TXXX AI_GENERATED=yes */
  aiGenerated?: boolean;
}

// ------------------------------------------------------------------ ID3v2.3

function utf16(text: string): number[] {
  const out = [0xff, 0xfe];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out.push(c & 0xff, c >> 8);
  }
  return out;
}

function frame(id: string, body: number[]): number[] {
  const size = body.length;
  return [...[...id].map((ch) => ch.charCodeAt(0)), (size >>> 24) & 0xff, (size >>> 16) & 0xff, (size >>> 8) & 0xff, size & 0xff, 0, 0, ...body];
}

const text = (id: string, value: string) => frame(id, [1, ...utf16(value)]);

/** An ID3v2.3 tag (UTF-16 text, readable by every player). */
export function id3Tag(tags: Mp3Tags): Uint8Array {
  const frames: number[] = [];
  if (tags.title) frames.push(...text('TIT2', tags.title));
  if (tags.artist) frames.push(...text('TPE1', tags.artist));
  if (tags.genre) frames.push(...text('TCON', tags.genre));
  if (tags.software) frames.push(...text('TSSE', tags.software));
  if (tags.date) frames.push(...text('TYER', tags.date.slice(0, 4)));
  if (tags.comment) frames.push(...frame('COMM', [1, ...'fra'.split('').map((c) => c.charCodeAt(0)), ...utf16(''), 0, 0, ...utf16(tags.comment)]));
  if (tags.aiGenerated) frames.push(...frame('TXXX', [1, ...utf16('AI_GENERATED'), 0, 0, ...utf16('yes')]));
  const size = frames.length;
  // the size is written in 7-bit bytes ("syncsafe")
  const header = [0x49, 0x44, 0x33, 3, 0, 0, (size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f];
  return new Uint8Array([...header, ...frames]);
}

// ------------------------------------------------------------------ encoding

function toInt16(x: Float32Array, from: number, to: number): Int16Array {
  const out = new Int16Array(to - from);
  for (let i = from; i < to; i++) {
    const v = Math.max(-1, Math.min(1, Number.isFinite(x[i]) ? x[i] : 0));
    out[i - from] = v < 0 ? v * 32768 : v * 32767;
  }
  return out;
}

/**
 * Encodes to MP3 (constant bit rate, 320 kbit/s by default) with its ID3 tag.
 * `onProgress` gets the share done, 0..1.
 */
export async function encodeMp3(audio: AudioData, kbps = 320, tags?: Mp3Tags, onProgress?: (done: number) => void): Promise<Uint8Array> {
  if (!audio.channels.length || !audio.channels[0].length) throw new Error('Export MP3 impossible : audio vide.');
  if (![8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000].includes(audio.sampleRate)) {
    throw new Error(`Export MP3 impossible : fréquence ${audio.sampleRate} Hz non supportée par l’encodeur.`);
  }
  kbps = Math.max(32, Math.min(320, Math.round(kbps) || 320));
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const stereo = audio.channels.length > 1;
  const enc = new Mp3Encoder(stereo ? 2 : 1, audio.sampleRate, kbps);
  const L = audio.channels[0];
  const R = stereo ? audio.channels[1] : undefined;
  const parts: Uint8Array[] = [];
  if (tags) parts.push(id3Tag(tags));
  const chunk = 1152 * 32;
  for (let i = 0; i < L.length; i += chunk) {
    const end = Math.min(L.length, i + chunk);
    const out = R ? enc.encodeBuffer(toInt16(L, i, end), toInt16(R, i, end)) : enc.encodeBuffer(toInt16(L, i, end));
    if (out.length) parts.push(new Uint8Array(out));
    if (onProgress && (i / chunk) % 16 === 0) {
      onProgress(end / L.length);
      // let the interface breathe on long songs
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const tail = enc.flush();
  if (tail.length) parts.push(new Uint8Array(tail));
  const total = parts.reduce((a, p) => a + p.length, 0);
  const bytes = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    bytes.set(p, o);
    o += p.length;
  }
  onProgress?.(1);
  return bytes;
}
