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
  bpm?: number;
  musicalKey?: string;
  /** pochette PNG embarquée (APIC, type 3 = avant) */
  coverPng?: Uint8Array;
  /** TCOP */
  copyright?: string;
  /** TCOM */
  composer?: string;
  /** TPUB */
  publisher?: string;
  /** TSRC (ISRC) */
  isrc?: string;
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
  if (tags.bpm) frames.push(...text('TBPM', String(Math.round(tags.bpm))));
  if (tags.copyright) frames.push(...text('TCOP', tags.copyright));
  if (tags.composer) frames.push(...text('TCOM', tags.composer));
  if (tags.publisher) frames.push(...text('TPUB', tags.publisher));
  if (tags.isrc) frames.push(...text('TSRC', tags.isrc));
  if (tags.musicalKey) frames.push(...text('TKEY', tags.musicalKey));
  const head = new Uint8Array(frames);
  let apic = new Uint8Array(0);
  if (tags.coverPng?.length) {
    // APIC construit en octets : une pochette 1024 ne passe pas en spread
    const mime = new TextEncoder().encode('image/png');
    const body = new Uint8Array(1 + mime.length + 1 + 1 + 1 + tags.coverPng.length);
    body[0] = 0; // encodage latin1
    body.set(mime, 1);
    body[1 + mime.length] = 0;
    body[2 + mime.length] = 3; // pochette avant
    body[3 + mime.length] = 0; // description vide
    body.set(tags.coverPng, 4 + mime.length);
    apic = new Uint8Array(10 + body.length);
    apic.set(new TextEncoder().encode('APIC'), 0);
    new DataView(apic.buffer).setUint32(4, body.length);
    apic.set(body, 10);
  }
  const size = head.length + apic.length;
  // the size is written in 7-bit bytes ("syncsafe")
  const header = [0x49, 0x44, 0x33, 3, 0, 0, (size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f];
  const out = new Uint8Array(10 + size);
  out.set(header, 0);
  out.set(head, 10);
  out.set(apic, 10 + head.length);
  return out;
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

/** Relit un tag ID3v2.3 produit ici (vérification d'export, sans paroles). */
export function readId3Tag(bytes: Uint8Array): {
  frames: string[]; title: string | null; artist: string | null;
  hasCover: boolean; coverBytes: number; tagBytes: number; hasLyrics: boolean;
} | null {
  if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return null;
  const size = ((bytes[6]! & 0x7f) << 21) | ((bytes[7]! & 0x7f) << 14)
    | ((bytes[8]! & 0x7f) << 7) | (bytes[9]! & 0x7f);
  const frames: string[] = [];
  let title: string | null = null;
  let artist: string | null = null;
  let hasCover = false;
  let coverBytes = 0;
  let pos = 10;
  const end = Math.min(bytes.length, 10 + size);
  const decodeUtf16 = (body: Uint8Array): string => {
    let out = '';
    for (let i = 3; i + 1 < body.length; i += 2) {
      out += String.fromCharCode(body[i]! | (body[i + 1]! << 8));
    }
    return out;
  };
  while (pos + 10 <= end) {
    const id = String.fromCharCode(...bytes.subarray(pos, pos + 4));
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const frameSize = new DataView(bytes.buffer, bytes.byteOffset + pos + 4).getUint32(0);
    const body = bytes.slice(pos + 10, pos + 10 + frameSize);
    if (body.length < frameSize) break;
    frames.push(id);
    if (id === 'TIT2') title = decodeUtf16(body);
    if (id === 'TPE1') artist = decodeUtf16(body);
    if (id === 'APIC') { hasCover = true; coverBytes = frameSize; }
    pos += 10 + frameSize;
  }
  return {
    frames, title, artist, hasCover, coverBytes,
    tagBytes: 10 + size, hasLyrics: frames.includes('USLT') || frames.includes('SYLT'),
  };
}
