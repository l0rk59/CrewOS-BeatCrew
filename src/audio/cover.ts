// Pochette générée localement, déterministe : même morceau ⇒ même image,
// sur Xiaomi comme sur PC. Rendu procédural original (dégradé issu d'une
// graine titre/genre/tonalité, forme d'onde réelle du rendu, titre en
// police bitmap 5×7 maison) encodé en PNG sans dépendance (zlib via
// fflate, déjà utilisé pour les zips). Aucune image externe, aucun réseau.
import { zlibSync } from 'fflate';
import type { AudioData } from '../core/types';
import { sha256Hex } from '../sync/engine';

export interface CoverMeta {
  title: string;
  artist: string;
  genre?: string;
  bpm?: number;
  keyLabel?: string;
  /** graine explicite ; défaut : titre+artiste+genre+tonalité */
  seed?: string;
  size?: number;
}

const FONT: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  X: ['10001', '01010', '00100', '00100', '00100', '01010', '10001'],
  Y: ['10001', '01010', '00100', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '-': ['00000', '00000', '00000', '01110', '00000', '00000', '00000'],
  "'": ['00100', '00100', '01000', '00000', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '&': ['01100', '10010', '10100', '01000', '10101', '10010', '01101'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function fold(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/[^A-Z0-9\-'.& ]/g, ' ').replace(/\s+/g, ' ').trim();
}

type Rgb = [number, number, number];
const hsl = (h: number, s: number, l: number): Rgb => {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const seg: Rgb[] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]];
  const [r, g, b] = seg[Math.floor(h / 60) % 6]!;
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
};

/** Crêtes de la forme d'onde réelle, en `bars` colonnes (0..1). */
export function waveformPeaks(audio: AudioData, bars: number): number[] {
  const peaks = new Array<number>(bars).fill(0);
  const len = audio.channels[0]?.length ?? 0;
  if (!len) return peaks;
  const per = len / bars;
  for (const ch of audio.channels) {
    for (let i = 0; i < len; i++) {
      const bar = Math.min(bars - 1, Math.floor(i / per));
      const a = Math.abs(Number.isFinite(ch[i]) ? ch[i]! : 0);
      if (a > peaks[bar]!) peaks[bar] = a;
    }
  }
  const max = Math.max(...peaks, 1e-6);
  return peaks.map((p) => p / max);
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of data) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Encode un buffer RGB en PNG (filtre 0 par ligne, zlib fflate). */
export function encodePngRgb(pixels: Uint8Array, size: number): Uint8Array {
  const raw = new Uint8Array(size * (1 + size * 3));
  for (let y = 0; y < size; y++) {
    raw[y * (1 + size * 3)] = 0;
    raw.set(pixels.subarray(y * size * 3, (y + 1) * size * 3), y * (1 + size * 3) + 1);
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, size);
  view.setUint32(4, size);
  ihdr[8] = 8; // bits par canal
  ihdr[9] = 2; // RGB
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlibSync(raw, { level: 6 })),
    pngChunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/**
 * Génère la pochette carrée (1024 par défaut, format attendu des
 * plateformes ; 3000 reste possible via size). Déterministe par graine.
 */
export function generateCover(audio: AudioData, meta: CoverMeta): Uint8Array {
  const size = Math.max(64, Math.min(3000, Math.round(meta.size ?? 1024)));
  return encodePngRgb(renderCoverPixels(audio, meta, size), size);
}

/** Pixels RGB de la pochette (réutilisés par la vidéo promo, point 6). */
export function renderCoverPixels(audio: AudioData, meta: CoverMeta, size: number): Uint8Array {
  const seedText = meta.seed ?? `${meta.title}|${meta.artist}|${meta.genre ?? ''}|${meta.keyLabel ?? ''}`;
  const hash = sha256Hex(seedText);
  const hue = parseInt(hash.slice(0, 4), 16) % 360;
  const hue2 = (hue + 60 + (parseInt(hash.slice(4, 6), 16) % 120)) % 360;
  const dark = hsl(hue, 0.55, 0.10);
  const mid = hsl(hue2, 0.65, 0.32);
  const accent = hsl((hue + 180) % 360, 0.85, 0.62);
  const pixels = new Uint8Array(size * size * 3);
  const cx = size * (0.30 + (parseInt(hash.slice(6, 8), 16) % 40) / 100);
  const cy = size * 0.34;
  const radius = size * 0.30;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const t = (x + y) / (2 * size);
      let r = dark[0] + (mid[0] - dark[0]) * t;
      let g = dark[1] + (mid[1] - dark[1]) * t;
      let b = dark[2] + (mid[2] - dark[2]) * t;
      // disque « vinyle » : anneaux concentriques autour du centre graine
      const d = Math.hypot(x - cx, y - cy);
      if (d < radius) {
        const ring = 0.5 + 0.5 * Math.sin(d / (size * 0.012));
        const k = 0.25 + 0.35 * ring * (1 - d / radius);
        r += (accent[0] - r) * k; g += (accent[1] - g) * k; b += (accent[2] - b) * k;
      }
      const o = (y * size + x) * 3;
      pixels[o] = r; pixels[o + 1] = g; pixels[o + 2] = b;
    }
  }
  const setPx = (x: number, y: number, c: Rgb) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const o = (y * size + x) * 3;
    pixels[o] = c[0]; pixels[o + 1] = c[1]; pixels[o + 2] = c[2];
  };
  const rect = (x0: number, y0: number, w: number, h: number, c: Rgb) => {
    for (let y = Math.round(y0); y < Math.round(y0 + h); y++) {
      for (let x = Math.round(x0); x < Math.round(x0 + w); x++) setPx(x, y, c);
    }
  };
  // forme d'onde réelle, bande centrale basse
  const bars = 72;
  const peaks = waveformPeaks(audio, bars);
  const waveY = size * 0.66;
  const waveH = size * 0.16;
  const barW = (size * 0.84) / bars;
  peaks.forEach((peak, i) => {
    const h = Math.max(2, peak * waveH);
    rect(size * 0.08 + i * barW, waveY - h / 2, Math.max(1, barW * 0.55), h, accent);
  });
  // texte bitmap : titre (replié, tronqué proprement), artiste, infos
  const drawText = (text: string, x: number, y: number, scale: number, c: Rgb) => {
    let cursor = x;
    for (const ch of fold(text)) {
      const glyph = FONT[ch] ?? FONT[' ']!;
      glyph.forEach((row, gy) => {
        for (let gx = 0; gx < 5; gx++) {
          if (row[gx] === '1') rect(cursor + gx * scale, y + gy * scale, scale, scale, c);
        }
      });
      cursor += 6 * scale;
    }
    return cursor - x;
  };
  const fitScale = (text: string, maxWidth: number, maxScale: number) => {
    const units = Math.max(1, fold(text).length * 6 - 1);
    return Math.max(1, Math.min(maxScale, Math.floor(maxWidth / units)));
  };
  const white: Rgb = [245, 245, 250];
  const title = fold(meta.title) || 'SANS TITRE';
  const titleScale = fitScale(title, size * 0.84, Math.round(size / 64));
  drawText(title, size * 0.08, size * 0.78, titleScale, white);
  const artist = fold(meta.artist);
  if (artist) {
    const s = fitScale(artist, size * 0.84, Math.round(size / 110));
    drawText(artist, size * 0.08, size * 0.78 + 9 * titleScale, s, accent);
  }
  const infos = [meta.genre, meta.bpm ? `${Math.round(meta.bpm)} BPM` : '', meta.keyLabel]
    .filter(Boolean).join(' - ');
  if (infos) {
    const s = fitScale(infos, size * 0.84, Math.round(size / 150));
    drawText(infos, size * 0.08, size * 0.06, s, white);
  }
  return pixels;
}

/** Vérification structurelle d'un PNG produit ici (signature, IHDR, CRC). */
export function verifyPng(bytes: Uint8Array): { ok: boolean; width: number; height: number; reason?: string } {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || sig.some((b, i) => bytes[i] !== b)) {
    return { ok: false, width: 0, height: 0, reason: 'signature PNG absente' };
  }
  let pos = 8;
  let width = 0; let height = 0; let sawIdat = false; let sawIend = false;
  while (pos + 12 <= bytes.length) {
    const len = new DataView(bytes.buffer, bytes.byteOffset + pos).getUint32(0);
    const type = new TextDecoder().decode(bytes.slice(pos + 4, pos + 8));
    if (pos + 12 + len > bytes.length) return { ok: false, width, height, reason: `chunk ${type} tronqué` };
    const stored = new DataView(bytes.buffer, bytes.byteOffset + pos + 8 + len).getUint32(0);
    if (crc32(bytes.subarray(pos + 4, pos + 8 + len)) !== stored) {
      return { ok: false, width, height, reason: `CRC du chunk ${type} invalide` };
    }
    if (type === 'IHDR') {
      const view = new DataView(bytes.buffer, bytes.byteOffset + pos + 8);
      width = view.getUint32(0); height = view.getUint32(4);
    }
    if (type === 'IDAT') sawIdat = true;
    if (type === 'IEND') { sawIend = true; break; }
    pos += 12 + len;
  }
  if (!width || !sawIdat || !sawIend) return { ok: false, width, height, reason: 'PNG incomplet' };
  return { ok: true, width, height };
}
