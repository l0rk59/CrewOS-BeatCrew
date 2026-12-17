// Vidéo promo (point 6) : visuel animé déterministe issu de la pochette
// réelle + forme d'onde du morceau. Deux sorties honnêtes :
// - GIF animé encodé ici en pur TypeScript (LZW maison, testé) : lisible
//   partout, sans audio — pour les réseaux qui acceptent le GIF.
// - WebM avec audio via MediaRecorder + canvas.captureStream quand le
//   navigateur/WebView le supporte (fonction navigateur, capacité vérifiée
//   avant, échec dit franchement ; non testable hors appareil).
// Aucune image externe, aucun réseau, aucune parole.
import type { AudioData } from '../core/types';
import { renderCoverPixels, waveformPeaks, type CoverMeta } from '../audio/cover';

export interface PromoOptions {
  size?: number; // carré, 360 par défaut
  fps?: number; // 10 par défaut
  durationSec?: number; // 4 par défaut
}

/** Une frame RGB de la promo à l'instant t (0..1) : pochette + onde qui se remplit + anneau pulsé au tempo. */
export function promoFrame(
  basePixels: Uint8Array, size: number, peaks: number[], t: number, bpm = 120,
): Uint8Array {
  const frame = new Uint8Array(basePixels);
  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const o = (y * size + x) * 3;
    frame[o] = r; frame[o + 1] = g; frame[o + 2] = b;
  };
  const rect = (x0: number, y0: number, w: number, h: number, r: number, g: number, b: number) => {
    for (let y = Math.round(y0); y < Math.round(y0 + h); y++) {
      for (let x = Math.round(x0); x < Math.round(x0 + w); x++) setPx(x, y, r, g, b);
    }
  };
  // forme d'onde basse : partie « jouée » en blanc, reste assombri
  const bars = peaks.length;
  const barW = (size * 0.84) / bars;
  const waveY = size * 0.66;
  const waveH = size * 0.16;
  peaks.forEach((peak, i) => {
    const played = i / bars <= t;
    const h = Math.max(2, peak * waveH);
    if (played) rect(size * 0.08 + i * barW, waveY - h / 2, Math.max(1, barW * 0.55), h, 245, 245, 250);
  });
  // barre de progression
  rect(size * 0.08, size * 0.94, size * 0.84 * t, Math.max(2, size * 0.008), 245, 245, 250);
  // anneau pulsé au tempo autour du disque pochette
  const beatPhase = (t * 4 * bpm / 60) % 1; // 4 temps par boucle visuelle de référence
  const radius = size * (0.30 + 0.03 * (1 - beatPhase));
  const cx = size * 0.5;
  const cy = size * 0.34;
  const steps = Math.max(64, Math.round(radius * 2));
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const x = cx + Math.cos(a) * radius;
    const y = cy + Math.sin(a) * radius;
    rect(x - 1, y - 1, 3, 3, 245, 245, 250);
  }
  return frame;
}

// ------------------------------------------------------------------ GIF89a

/** Palette fixe 3-3-2 (256 couleurs) : quantification simple, déterministe. */
function palette332(): Uint8Array {
  const pal = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    pal[i * 3] = ((i >> 5) & 7) * 36;
    pal[i * 3 + 1] = ((i >> 2) & 7) * 36;
    pal[i * 3 + 2] = (i & 3) * 85;
  }
  return pal;
}

const quantize = (r: number, g: number, b: number): number =>
  ((r >> 5) << 5) | ((g >> 5) << 2) | (b >> 6);

/** LZW GIF (code minimal 8 bits) : dictionnaire Map, sortie en sous-blocs ≤255. */
function gifLzw(indices: Uint8Array): Uint8Array {
  const minCodeSize = 8;
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoi + 1;
  let dict = new Map<string, number>();
  const out: number[] = [];
  let bitBuffer = 0;
  let bitCount = 0;
  const emit = (code: number) => {
    bitBuffer |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      out.push(bitBuffer & 0xff);
      bitBuffer >>= 8;
      bitCount -= 8;
    }
  };
  emit(clear);
  let prefix = String.fromCharCode(indices[0] ?? 0);
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i]!;
    const joined = prefix + String.fromCharCode(k);
    if (dict.has(joined)) { prefix = joined; continue; }
    emit(prefix.length === 1 ? prefix.charCodeAt(0) : dict.get(prefix)!);
    if (nextCode < 4096) {
      dict.set(joined, nextCode++);
      if (nextCode - 1 === (1 << codeSize) && codeSize < 12) codeSize++;
    } else {
      emit(clear);
      dict = new Map();
      nextCode = eoi + 1;
      codeSize = minCodeSize + 1;
    }
    prefix = String.fromCharCode(k);
  }
  emit(prefix.length === 1 ? prefix.charCodeAt(0) : dict.get(prefix)!);
  emit(eoi);
  if (bitCount > 0) out.push(bitBuffer & 0xff);
  // sous-blocs
  const blocks: number[] = [];
  for (let i = 0; i < out.length; i += 255) {
    const chunk = out.slice(i, i + 255);
    blocks.push(chunk.length, ...chunk);
  }
  blocks.push(0);
  return new Uint8Array(blocks);
}

/** GIF animé en boucle (NETSCAPE2.0) depuis des frames RGB carrées. */
export function encodeGif(frames: Uint8Array[], width: number, height: number, fps: number): Uint8Array {
  if (!frames.length) throw new Error('GIF promo impossible : aucune frame.');
  const delayCs = Math.max(2, Math.round(100 / fps));
  const parts: Uint8Array[] = [];
  const header = new Uint8Array(6 + 7 + 256 * 3);
  header.set(new TextEncoder().encode('GIF89a'), 0);
  const hv = new DataView(header.buffer);
  hv.setUint16(6, width, true);
  hv.setUint16(8, height, true);
  header[10] = 0xf7; // table globale 256 couleurs
  header[11] = 0;
  header[12] = 0;
  header.set(palette332(), 13);
  parts.push(header);
  // boucle infinie
  parts.push(new Uint8Array([
    0x21, 0xff, 11, ...new TextEncoder().encode('NETSCAPE2.0'), 3, 1, 0, 0, 0,
  ]));
  for (const frame of frames) {
    const gce = new Uint8Array([0x21, 0xf9, 4, 0, delayCs & 0xff, (delayCs >> 8) & 0xff, 0, 0]);
    parts.push(gce);
    const desc = new Uint8Array(10);
    desc[0] = 0x2c;
    const dv = new DataView(desc.buffer);
    dv.setUint16(5, width, true);
    dv.setUint16(7, height, true);
    parts.push(desc);
    const indices = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
      indices[i] = quantize(frame[i * 3]!, frame[i * 3 + 1]!, frame[i * 3 + 2]!);
    }
    parts.push(new Uint8Array([8]), gifLzw(indices));
  }
  parts.push(new Uint8Array([0x3b]));
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Vérification structurelle du GIF produit ici (signature, frames, trailer). */
export function verifyGif(bytes: Uint8Array): { ok: boolean; frames: number; width: number; height: number; reason?: string } {
  const sig = new TextDecoder().decode(bytes.slice(0, 6));
  if (sig !== 'GIF89a' || bytes.length < 20) return { ok: false, frames: 0, width: 0, height: 0, reason: 'signature GIF absente' };
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  // Parcours réel des blocs (les données LZW contiennent de faux marqueurs)
  let frames = 0;
  let pos = 13 + 256 * 3;
  const skipSubBlocks = (): boolean => {
    while (pos < bytes.length) {
      const len = bytes[pos]!;
      pos += 1 + len;
      if (len === 0) return true;
    }
    return false;
  };
  let trailer = false;
  while (pos < bytes.length) {
    const marker = bytes[pos]!;
    if (marker === 0x3b) { trailer = true; break; }
    if (marker === 0x21) { // extension
      const label = bytes[pos + 1];
      pos += 2;
      if (label === 0xff) { // application : bloc de 11 octets puis sous-blocs
        pos += 1 + (bytes[pos] ?? 0);
        if (!skipSubBlocks()) break;
      } else if (!skipSubBlocks()) break;
      continue;
    }
    if (marker === 0x2c) { // image
      frames++;
      const packed = bytes[pos + 9] ?? 0;
      pos += 10;
      if (packed & 0x80) pos += 3 * (1 << ((packed & 7) + 1));
      pos += 1; // code LZW minimal
      if (!skipSubBlocks()) break;
      continue;
    }
    return { ok: false, frames, width, height, reason: `bloc GIF inconnu (0x${marker.toString(16)})` };
  }
  if (!trailer) return { ok: false, frames, width, height, reason: 'trailer GIF absent' };
  if (!frames) return { ok: false, frames, width, height, reason: 'aucune frame' };
  return { ok: true, frames, width, height };
}

/** Promo GIF complète depuis l'audio réel (déterministe). */
export function buildPromoGif(audio: AudioData, meta: CoverMeta, opts: PromoOptions = {}): Uint8Array {
  const size = Math.max(64, Math.min(720, Math.round(opts.size ?? 360)));
  const fps = Math.max(2, Math.min(24, Math.round(opts.fps ?? 10)));
  const durationSec = Math.max(1, Math.min(15, opts.durationSec ?? 4));
  const frameCount = Math.round(fps * durationSec);
  const base = renderCoverPixels(audio, meta, size);
  const peaks = waveformPeaks(audio, 72);
  const frames: Uint8Array[] = [];
  for (let i = 0; i < frameCount; i++) {
    frames.push(promoFrame(base, size, peaks, frameCount === 1 ? 0 : i / (frameCount - 1), meta.bpm ?? 120));
  }
  const gif = encodeGif(frames, size, size, fps);
  const check = verifyGif(gif);
  if (!check.ok || check.frames !== frameCount) {
    throw new Error(`Vidéo promo interrompue : GIF invalide (${check.reason ?? 'frames incohérentes'}).`);
  }
  return gif;
}

// ------------------------------------------------------------------ WebM (navigateur)

export function promoWebmSupported(): boolean {
  return typeof document !== 'undefined'
    && typeof MediaRecorder !== 'undefined'
    && typeof HTMLCanvasElement !== 'undefined'
    && 'captureStream' in HTMLCanvasElement.prototype;
}

/**
 * Enregistre la promo en WebM avec l'audio fourni en flux (ex.
 * engine.masterStream() pendant la lecture). Capacité vérifiée avant ;
 * sur un appareil sans captureStream/MediaRecorder, erreur franche et le
 * GIF reste la sortie promo.
 */
export type PromoWebmFormat = 'square' | 'vertical' | 'wide';

/** Dimensions réelles du WebM selon le format choisi (côté court = size). */
export function promoWebmDims(format: PromoWebmFormat, size = 720): { width: number; height: number } {
  const short = Math.max(64, Math.round(size));
  const long = Math.round(short * 16 / 9);
  return format === 'vertical' ? { width: short, height: long }
    : format === 'wide' ? { width: long, height: short }
    : { width: short, height: short };
}

export async function recordPromoWebm(opts: {
  audio: AudioData; meta: CoverMeta; audioStream: MediaStream; durationSec?: number; size?: number;
  format?: PromoWebmFormat;
}): Promise<Blob> {
  if (!promoWebmSupported()) {
    throw new Error('WebM promo non supporté sur cet appareil (captureStream/MediaRecorder absent) : utilise le GIF promo du bundle.');
  }
  const size = opts.size ?? 720;
  const { width, height } = promoWebmDims(opts.format ?? 'square', size);
  const durationSec = Math.max(1, Math.min(60, opts.durationSec ?? 15));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx2d = canvas.getContext('2d');
  if (!ctx2d) throw new Error('WebM promo impossible : canvas 2D indisponible.');
  const base = renderCoverPixels(opts.audio, opts.meta, size);
  const peaks = waveformPeaks(opts.audio, 72);
  const stream = new MediaStream([
    ...canvas.captureStream(30).getVideoTracks(),
    ...opts.audioStream.getAudioTracks(),
  ]);
  const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    .find((m) => MediaRecorder.isTypeSupported(m));
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || 'video/webm' }));
    recorder.onerror = () => reject(new Error('Enregistrement WebM promo interrompu par le navigateur.'));
  });
  const off = document.createElement('canvas');
  off.width = size; off.height = size;
  const offCtx = off.getContext('2d');
  const started = performance.now();
  const draw = () => {
    const t = Math.min(1, (performance.now() - started) / (durationSec * 1000));
    const frame = promoFrame(base, size, peaks, t, opts.meta.bpm ?? 120);
    const image = ctx2d.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      image.data[i * 4] = frame[i * 3]!;
      image.data[i * 4 + 1] = frame[i * 3 + 1]!;
      image.data[i * 4 + 2] = frame[i * 3 + 2]!;
      image.data[i * 4 + 3] = 255;
    }
    // pochette carrée centrée dans le format choisi, fond sombre autour
    ctx2d.fillStyle = '#14101f';
    ctx2d.fillRect(0, 0, width, height);
    offCtx?.putImageData(image, 0, 0);
    ctx2d.drawImage(off, Math.round((width - size) / 2), Math.round((height - size) / 2));
    if (t < 1 && recorder.state === 'recording') requestAnimationFrame(draw);
  };
  recorder.start(250);
  draw();
  window.setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, durationSec * 1000 + 100);
  return done;
}

export type PromoFormat = 'square' | 'vertical' | 'wide';

/**
 * Promo aux formats réseaux : carré 1:1, vertical 9:16 (stories/reels),
 * horizontal 16:9. La pochette carrée est centrée, les bords sont étirés
 * depuis ses pixels de bord (pas de bandes noires, aucune image externe).
 */
export function buildPromoGifFormat(
  audio: AudioData, meta: CoverMeta, format: PromoFormat, opts: PromoOptions = {},
): Uint8Array {
  if (format === 'square') return buildPromoGif(audio, meta, opts);
  const fps = Math.max(2, Math.min(24, Math.round(opts.fps ?? 10)));
  const durationSec = Math.max(1, Math.min(15, opts.durationSec ?? 4));
  const frameCount = Math.round(fps * durationSec);
  const square = Math.max(64, Math.min(540, Math.round(opts.size ?? 360)));
  const width = format === 'vertical' ? square : Math.round(square * 16 / 9);
  const height = format === 'vertical' ? Math.round(square * 16 / 9) : square;
  const base = renderCoverPixels(audio, meta, square);
  const peaks = waveformPeaks(audio, 72);
  const frames: Uint8Array[] = [];
  for (let f = 0; f < frameCount; f++) {
    const t = frameCount === 1 ? 0 : f / (frameCount - 1);
    const sq = promoFrame(base, square, peaks, t, meta.bpm ?? 120);
    const frame = new Uint8Array(width * height * 3);
    const ox = Math.round((width - square) / 2);
    const oy = Math.round((height - square) / 2);
    for (let y = 0; y < height; y++) {
      const sy = Math.max(0, Math.min(square - 1, y - oy));
      for (let x = 0; x < width; x++) {
        const sx = Math.max(0, Math.min(square - 1, x - ox));
        const so = (sy * square + sx) * 3;
        const o = (y * width + x) * 3;
        frame[o] = sq[so]!; frame[o + 1] = sq[so + 1]!; frame[o + 2] = sq[so + 2]!;
      }
    }
    frames.push(frame);
  }
  const gif = encodeGif(frames, width, height, fps);
  const check = verifyGif(gif);
  if (!check.ok || check.frames !== frameCount || check.width !== width || check.height !== height) {
    throw new Error(`Vidéo promo ${format} interrompue : GIF invalide (${check.reason ?? 'dimensions incohérentes'}).`);
  }
  return gif;
}
