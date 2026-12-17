// WAV files: export of beats and stems, storage of samples in project files.

import type { AudioData } from '../../core/types';

/** Text written in the file's LIST/INFO chunk (read by DAWs, players and file browsers). */
export interface WavInfo {
  /** INAM */
  title?: string;
  /** IART */
  artist?: string;
  /** IGNR */
  genre?: string;
  /** ICMT: BeatCrew states here that the content was made with AI agents */
  comment?: string;
  /** ISFT */
  software?: string;
  /** ICRD, YYYY-MM-DD */
  date?: string;
  /** ICOP */
  copyright?: string;
  /** ISRC (extension LIST/INFO lue par les outils pro) */
  isrc?: string;
}

function infoChunk(info: WavInfo): Uint8Array {
  const fields: Array<[string, string | undefined]> = [
    ['INAM', info.title], ['IART', info.artist], ['IGNR', info.genre], ['ICMT', info.comment], ['ISFT', info.software], ['ICRD', info.date], ['ICOP', info.copyright], ['ISRC', info.isrc],
  ];
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  for (const [id, text] of fields) {
    if (!text) continue;
    const body = enc.encode(text);
    const size = body.length + 1; // NUL terminated
    const sub = new Uint8Array(8 + size + (size % 2));
    for (let i = 0; i < 4; i++) sub[i] = id.charCodeAt(i);
    new DataView(sub.buffer).setUint32(4, size, true);
    sub.set(body, 8);
    parts.push(sub);
  }
  if (parts.length === 0) return new Uint8Array(0);
  const inner = parts.reduce((a, x) => a + x.length, 0);
  const out = new Uint8Array(12 + inner);
  out.set([76, 73, 83, 84], 0); // LIST
  new DataView(out.buffer).setUint32(4, 4 + inner, true);
  out.set([73, 78, 70, 79], 8); // INFO
  let o = 12;
  for (const x of parts) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}

export function encodeWav(audio: AudioData, bitDepth: 16 | 24 | 32 = 16, info?: WavInfo): Uint8Array {
  const channels = audio.channels.length;
  if (!channels || !Number.isFinite(audio.sampleRate) || audio.sampleRate < 1000 || audio.sampleRate > 384000) {
    throw new Error('Export WAV impossible : audio vide ou fréquence invalide.');
  }
  // canaux de longueurs différentes : tronqués au plus court, jamais de trou
  const length = Math.min(...audio.channels.map((ch) => ch.length));
  const bytesPerSample = bitDepth / 8;
  const blockAlign = channels * bytesPerSample;
  const dataSize = length * blockAlign;
  const list = info ? infoChunk(info) : new Uint8Array(0);
  const head = 44 + list.length;
  const buf = new ArrayBuffer(head + dataSize);
  const v = new DataView(buf);
  const writeStr = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  const isFloat = bitDepth === 32;
  writeStr(0, 'RIFF');
  v.setUint32(4, head - 8 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, isFloat ? 3 : 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, audio.sampleRate, true);
  v.setUint32(28, audio.sampleRate * blockAlign, true);
  v.setUint16(32, blockAlign, true);
  v.setUint16(34, bitDepth, true);
  new Uint8Array(buf).set(list, 36);
  writeStr(36 + list.length, 'data');
  v.setUint32(40 + list.length, dataSize, true);
  let o = head;
  // TPDF dither for integer exports (16 and 24 bit). Float32 keeps its
  // headroom: values above 0 dBFS are preserved for DAW interchange, while
  // NaN/Infinity are sanitized so a broken render cannot poison a file.
  let seed = 22222;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < channels; c++) {
      const raw = audio.channels[c][i] || 0;
      const finiteRaw = Number.isFinite(raw) ? raw : 0;
      const x = Math.max(-1, Math.min(1, finiteRaw));
      if (bitDepth === 16) {
        const d = (rnd() - rnd()) / 32768;
        const s = Math.max(-32768, Math.min(32767, Math.round((x + d) * 32767)));
        v.setInt16(o, s, true);
      } else if (bitDepth === 24) {
        const d = (rnd() - rnd()) / 8388608;
        const s = Math.max(-8388608, Math.min(8388607, Math.round((x + d) * 8388607)));
        v.setUint8(o, s & 0xff);
        v.setUint8(o + 1, (s >> 8) & 0xff);
        v.setUint8(o + 2, (s >> 16) & 0xff);
      } else {
        v.setFloat32(o, finiteRaw, true);
      }
      o += bytesPerSample;
    }
  }
  return new Uint8Array(buf);
}

/**
 * Reads PCM 8/16/24/32-bit and float WAV files. Returns null if unsupported
 * or malformed: this is an import boundary, so every header field is
 * checked before it sizes an allocation (channels, bits, sample rate, chunk
 * lengths). Bounds are generous for real recordings (8 channels covers
 * 7.1, 384 kHz covers hi-res) while keeping a crafted header from asking
 * for gigabytes of Float32Array.
 */
const MAX_WAV_CHANNELS = 8;
const MAX_WAV_SAMPLES = 128_000_000; // frames x channels, 512 MB of floats at most

export function decodeWav(bytes: Uint8Array): AudioData | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const str = (o: number, n: number) => String.fromCharCode(...bytes.subarray(o, o + n));
  if (bytes.length < 44 || str(0, 4) !== 'RIFF' || str(8, 4) !== 'WAVE') return null;
  let o = 12;
  let fmt = 0, channels = 0, sampleRate = 0, bits = 0;
  let dataOff = -1, dataLen = 0;
  while (o + 8 <= bytes.length) {
    const id = str(o, 4);
    const size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'data') {
      // 0xffffffff is the streaming/RF64 placeholder for "to the end of file";
      // any other size running past the file means a truncated chunk.
      if (size !== 0xffffffff && size > bytes.length - body) return null;
      dataOff = body;
      dataLen = Math.min(size, bytes.length - body);
      break;
    }
    if (size > bytes.length - body) return null;
    if (id === 'fmt ') {
      if (size < 16) return null;
      fmt = v.getUint16(body, true);
      channels = v.getUint16(body + 2, true);
      sampleRate = v.getUint32(body + 4, true);
      bits = v.getUint16(body + 14, true);
      if (fmt === 0xfffe) {
        // WAVE_FORMAT_EXTENSIBLE: the real format is the first word of the SubFormat GUID
        if (size < 40) return null;
        fmt = v.getUint16(body + 24, true);
      }
    }
    o = body + size + (size % 2);
  }
  if (dataOff < 0) return null;
  const pcm = fmt === 1 && (bits === 8 || bits === 16 || bits === 24 || bits === 32);
  const float = fmt === 3 && (bits === 32 || bits === 64);
  if (!pcm && !float) return null;
  if (channels < 1 || channels > MAX_WAV_CHANNELS) return null;
  if (sampleRate < 1000 || sampleRate > 384000) return null;
  const bps = bits / 8;
  const frames = Math.floor(dataLen / (bps * channels));
  if (frames * channels > MAX_WAV_SAMPLES) return null;
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  let p = dataOff;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      let x = 0;
      if (fmt === 3 && bits === 32) x = v.getFloat32(p, true);
      else if (fmt === 3 && bits === 64) x = v.getFloat64(p, true);
      else if (bits === 16) x = v.getInt16(p, true) / 32768;
      else if (bits === 24) {
        let s = bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16);
        if (s & 0x800000) s |= ~0xffffff;
        x = s / 8388608;
      } else if (bits === 32) x = v.getInt32(p, true) / 2147483648;
      else if (bits === 8) x = (bytes[p] - 128) / 128;
      // a float file can carry NaN/Infinity: never let it into the graph
      out[c][i] = Number.isFinite(x) ? x : 0;
      p += bps;
    }
  }
  return { sampleRate, channels: out };
}
