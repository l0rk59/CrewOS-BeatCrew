// Encodeur FLAC local, original et sans dépendance : frames à prédicteur
// fixe (ordres 0..4) + codage de Rice, repli verbatim/constant par canal
// selon le coût estimé. Sans perte par rapport aux échantillons quantifiés
// 16/24 bits. Le même flux est encapsulé en Ogg FLAC (RFC 9639 §10.1) :
// conteneur Ogg, codec FLAC sans perte — ce n'est pas du Vorbis/Opus.
import type { AudioData } from '../core/types';

export type FlacBitDepth = 16 | 24;

class BitWriter {
  private bytes: number[] = [];
  private acc = 0;
  private bits = 0;
  write(value: number, count: number): void {
    for (let i = count - 1; i >= 0; i--) {
      this.acc = (this.acc << 1) | ((value >>> i) & 1);
      if (++this.bits === 8) { this.bytes.push(this.acc & 0xff); this.acc = 0; this.bits = 0; }
    }
  }
  writeSigned(value: number, count: number): void {
    this.write(value < 0 ? value + 2 ** count : value, count);
  }
  /** Rice : quotient en unaire (zéros puis un 1), reste sur `param` bits. */
  writeRice(unsigned: number, param: number): void {
    const q = Math.floor(unsigned / 2 ** param);
    for (let i = 0; i < q; i++) this.write(0, 1);
    this.write(1, 1);
    if (param > 0) this.write(unsigned % 2 ** param, param);
  }
  align(): void { if (this.bits) this.write(0, 8 - this.bits); }
  toBytes(): Uint8Array { this.align(); return new Uint8Array(this.bytes); }
  get byteLength(): number { return this.bytes.length + (this.bits ? 1 : 0); }
}

function crc8(data: Uint8Array): number {
  let crc = 0;
  for (const b of data) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
  }
  return crc;
}

function crc16(data: Uint8Array): number {
  let crc = 0;
  for (const b of data) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x8005) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

const OGG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? ((r << 1) ^ 0x04c11db7) >>> 0 : (r << 1) >>> 0;
    table[i] = r >>> 0;
  }
  return table;
})();

function oggCrc(data: Uint8Array): number {
  let crc = 0;
  for (const b of data) crc = ((crc << 8) ^ OGG_CRC_TABLE[((crc >>> 24) ^ b) & 0xff]!) >>> 0;
  return crc >>> 0;
}

/** Nombre codé en UTF-8 étendu FLAC (numéro de frame, stratégie fixe). */
function codedNumber(n: number): number[] {
  if (n < 0x80) return [n];
  if (n < 0x800) return [0xc0 | (n >> 6), 0x80 | (n & 0x3f)];
  if (n < 0x10000) return [0xe0 | (n >> 12), 0x80 | ((n >> 6) & 0x3f), 0x80 | (n & 0x3f)];
  if (n < 0x200000) return [0xf0 | (n >> 18), 0x80 | ((n >> 12) & 0x3f), 0x80 | ((n >> 6) & 0x3f), 0x80 | (n & 0x3f)];
  if (n < 0x4000000) return [0xf8 | (n >> 24), 0x80 | ((n >> 18) & 0x3f), 0x80 | ((n >> 12) & 0x3f), 0x80 | ((n >> 6) & 0x3f), 0x80 | (n & 0x3f)];
  return [0xfc | (n >>> 30), 0x80 | ((n >>> 24) & 0x3f), 0x80 | ((n >>> 18) & 0x3f), 0x80 | ((n >>> 12) & 0x3f), 0x80 | ((n >>> 6) & 0x3f), 0x80 | (n & 0x3f)];
}

const FIXED_COEFFS: number[][] = [
  [], [1], [2, -1], [3, -3, 1], [4, -6, 4, -1],
];

function residuals(samples: Int32Array, order: number): Int32Array {
  const coeffs = FIXED_COEFFS[order]!;
  const out = new Int32Array(Math.max(0, samples.length - order));
  for (let i = order; i < samples.length; i++) {
    let pred = 0;
    for (let k = 0; k < order; k++) pred += coeffs[k]! * samples[i - 1 - k]!;
    out[i - order] = samples[i]! - pred;
  }
  return out;
}

const zigzag = (v: number) => (v >= 0 ? 2 * v : -2 * v - 1);

function bestRiceParam(res: Int32Array): { param: number; bits: number } {
  let best = { param: 0, bits: Infinity };
  for (let param = 0; param <= 14; param++) {
    let bits = 0;
    const div = 2 ** param;
    for (const v of res) bits += Math.floor(zigzag(v) / div) + 1 + param;
    if (bits < best.bits) best = { param, bits };
  }
  return best;
}

function writeSubframe(w: BitWriter, samples: Int32Array, bps: number): void {
  const n = samples.length;
  if (n > 0 && samples.every((s) => s === samples[0])) {
    w.write(0, 1); w.write(0b000000, 6); w.write(0, 1); // constant
    w.writeSigned(samples[0]!, bps);
    return;
  }
  // meilleur prédicteur fixe vs verbatim, coût estimé en bits
  let chosen: { order: number; res: Int32Array; param: number; bits: number } | null = null;
  for (let order = 0; order <= 4 && order < n; order++) {
    const res = residuals(samples, order);
    const { param, bits } = bestRiceParam(res);
    const total = 8 + order * bps + 2 + 4 + 4 + bits;
    if (!chosen || total < chosen.bits) chosen = { order, res, param, bits: total };
  }
  if (!chosen || chosen.bits >= 8 + n * bps) {
    w.write(0, 1); w.write(0b000001, 6); w.write(0, 1); // verbatim
    for (const s of samples) w.writeSigned(s, bps);
    return;
  }
  w.write(0, 1); w.write(0b001000 | chosen.order, 6); w.write(0, 1);
  for (let i = 0; i < chosen.order; i++) w.writeSigned(samples[i]!, bps);
  w.write(0b00, 2); // Rice 4 bits
  w.write(0, 4); // ordre de partition 0
  w.write(chosen.param, 4);
  for (const v of chosen.res) w.writeRice(zigzag(v), chosen.param);
}

interface FlacStream { streamInfo: Uint8Array; frames: Uint8Array[]; blockSizes: number[] }

function buildFlac(audio: AudioData, bps: FlacBitDepth): FlacStream {
  const channels = audio.channels.length;
  const length = channels ? Math.min(...audio.channels.map((c) => c.length)) : 0;
  if (!channels || channels > 8 || !length || !Number.isFinite(audio.sampleRate)
    || audio.sampleRate < 1000 || audio.sampleRate > 655350) {
    throw new Error('Export FLAC impossible : audio vide, trop de canaux ou fréquence invalide.');
  }
  const scale = 2 ** (bps - 1);
  const quantized = audio.channels.map((ch) => {
    const out = new Int32Array(length);
    for (let i = 0; i < length; i++) {
      const x = Number.isFinite(ch[i]) ? ch[i]! : 0;
      out[i] = Math.max(-scale, Math.min(scale - 1, Math.round(x * scale)));
    }
    return out;
  });
  const BLOCK = 4096;
  const frames: Uint8Array[] = [];
  const blockSizes: number[] = [];
  for (let start = 0, frameNo = 0; start < length; start += BLOCK, frameNo++) {
    const size = Math.min(BLOCK, length - start);
    blockSizes.push(size);
    const head = new BitWriter();
    head.write(0x3ffe, 14); // sync
    head.write(0, 1); // réservé
    head.write(0, 1); // stratégie bloc fixe : numéro de frame
    head.write(0b0111, 4); // taille de bloc sur 16 bits en fin d'en-tête
    head.write(0, 4); // fréquence depuis STREAMINFO
    head.write(channels - 1, 4); // canaux indépendants
    head.write(bps === 16 ? 0b100 : 0b110, 3);
    head.write(0, 1);
    for (const b of codedNumber(frameNo)) head.write(b, 8);
    head.write(size - 1, 16);
    const headBytes = head.toBytes();
    const w = new BitWriter();
    for (const b of headBytes) w.write(b, 8);
    w.write(crc8(headBytes), 8);
    for (const ch of quantized) writeSubframe(w, ch.subarray(start, start + size), bps);
    w.align();
    const body = w.toBytes();
    const crc = crc16(body);
    const frame = new Uint8Array(body.length + 2);
    frame.set(body);
    frame[body.length] = (crc >> 8) & 0xff;
    frame[body.length + 1] = crc & 0xff;
    frames.push(frame);
  }
  const info = new Uint8Array(34);
  const view = new DataView(info.buffer);
  view.setUint16(0, Math.max(16, Math.min(...blockSizes)), false);
  view.setUint16(2, Math.max(16, Math.max(...blockSizes)), false);
  const frameSizes = frames.map((f) => f.length);
  const minFrame = Math.min(...frameSizes);
  const maxFrame = Math.max(...frameSizes);
  info[4] = (minFrame >> 16) & 0xff; info[5] = (minFrame >> 8) & 0xff; info[6] = minFrame & 0xff;
  info[7] = (maxFrame >> 16) & 0xff; info[8] = (maxFrame >> 8) & 0xff; info[9] = maxFrame & 0xff;
  const sr = Math.round(audio.sampleRate);
  info[10] = (sr >> 12) & 0xff;
  info[11] = (sr >> 4) & 0xff;
  info[12] = ((sr & 0xf) << 4) | ((channels - 1) << 1) | ((bps - 1) >> 4);
  info[13] = (((bps - 1) & 0xf) << 4) | Math.floor(length / 2 ** 32);
  view.setUint32(14, length >>> 0, false);
  // MD5 laissé à zéro = non renseigné (autorisé par la spécification)
  return { streamInfo: info, frames, blockSizes };
}

function metadataHeader(last: boolean, type: number, length: number): Uint8Array {
  return new Uint8Array([(last ? 0x80 : 0) | type, (length >> 16) & 0xff, (length >> 8) & 0xff, length & 0xff]);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** FLAC natif (.flac), sans perte, encodé localement. */
export function encodeFlac(audio: AudioData, bitDepth: FlacBitDepth = 16): Uint8Array {
  const { streamInfo, frames } = buildFlac(audio, bitDepth);
  return concat([
    new TextEncoder().encode('fLaC'),
    metadataHeader(true, 0, streamInfo.length),
    streamInfo,
    ...frames,
  ]);
}

function oggPage(packet: Uint8Array, opts: {
  serial: number; sequence: number; granule: number; bos?: boolean; eos?: boolean;
}): Uint8Array {
  const segments: number[] = [];
  let rest = packet.length;
  while (rest >= 255) { segments.push(255); rest -= 255; }
  segments.push(rest);
  const page = new Uint8Array(27 + segments.length + packet.length);
  page.set(new TextEncoder().encode('OggS'), 0);
  page[4] = 0;
  page[5] = (opts.bos ? 0x02 : 0) | (opts.eos ? 0x04 : 0);
  const view = new DataView(page.buffer);
  view.setUint32(6, opts.granule >>> 0, true);
  view.setUint32(10, Math.floor(opts.granule / 2 ** 32), true);
  view.setUint32(14, opts.serial >>> 0, true);
  view.setUint32(18, opts.sequence >>> 0, true);
  page[26] = segments.length;
  page.set(segments, 27);
  page.set(packet, 27 + segments.length);
  view.setUint32(22, oggCrc(page), true);
  return page;
}

/**
 * Ogg FLAC (.ogg) : conteneur Ogg, codec FLAC sans perte (RFC 9639 §10.1).
 * Lisible par VLC/foobar/navigateurs récents ; ce n'est pas du Vorbis.
 */
export function encodeOggFlac(audio: AudioData, bitDepth: FlacBitDepth = 16, vendor = 'BeatCrew'): Uint8Array {
  const { streamInfo, frames, blockSizes } = buildFlac(audio, bitDepth);
  const serial = 0x42435531;
  const firstPacket = concat([
    new Uint8Array([0x7f]), new TextEncoder().encode('FLAC'),
    new Uint8Array([1, 0, 0, 1]), // mapping 1.0, 1 paquet d'en-tête ensuite
    new TextEncoder().encode('fLaC'),
    metadataHeader(false, 0, streamInfo.length),
    streamInfo,
  ]);
  const vendorBytes = new TextEncoder().encode(vendor);
  const commentBody = new Uint8Array(4 + vendorBytes.length + 4);
  new DataView(commentBody.buffer).setUint32(0, vendorBytes.length, true);
  commentBody.set(vendorBytes, 4);
  new DataView(commentBody.buffer).setUint32(4 + vendorBytes.length, 0, true);
  const commentPacket = concat([metadataHeader(true, 4, commentBody.length), commentBody]);
  const pages: Uint8Array[] = [
    oggPage(firstPacket, { serial, sequence: 0, granule: 0, bos: true }),
    oggPage(commentPacket, { serial, sequence: 1, granule: 0 }),
  ];
  let granule = 0;
  frames.forEach((frame, i) => {
    granule += blockSizes[i]!;
    pages.push(oggPage(frame, { serial, sequence: 2 + i, granule, eos: i === frames.length - 1 }));
  });
  return concat(pages);
}
