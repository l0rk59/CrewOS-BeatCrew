// Vague 6 : FLAC/Ogg FLAC locaux, presets loudness, audio-to-MIDI.
import { describe, expect, it } from 'vitest';
import { encodeFlac, encodeOggFlac } from '../src/audio/flac';
import { applyLoudnessPreset, LOUDNESS_PRESETS } from '../src/audio/loudness-presets';
import { audioToMidi } from '../src/audio/audio-to-midi';
import { measureLoudness } from '../src/audio/dsp/analysis';
import type { AudioData } from '../src/core/types';

function sine(freq: number, sec: number, amp = 0.5, sr = 44100): AudioData {
  const n = Math.round(sec * sr);
  const ch = new Float32Array(n);
  for (let i = 0; i < n; i++) ch[i] = amp * Math.sin((2 * Math.PI * freq * i) / sr);
  return { sampleRate: sr, channels: [ch, ch.slice()] };
}

/** Décodeur FLAC minimal (constant/verbatim/fixe+Rice) pour prouver l'aller-retour. */
function decodeFlac(bytes: Uint8Array): { channels: Int32Array[]; bps: number; sr: number } {
  expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('fLaC');
  const infoLen = (bytes[5]! << 16) | (bytes[6]! << 8) | bytes[7]!;
  expect(infoLen).toBe(34);
  const info = bytes.slice(8, 42);
  const sr = (info[10]! << 12) | (info[11]! << 4) | (info[12]! >> 4);
  const channels = ((info[12]! >> 1) & 7) + 1;
  const bps = (((info[12]! & 1) << 4) | (info[13]! >> 4)) + 1;
  let pos = 42;
  const out: number[][] = Array.from({ length: channels }, () => []);
  while (pos < bytes.length) {
    const frameStart = pos;
    expect(bytes[pos]).toBe(0xff);
    expect(bytes[pos + 1]! & 0xfc).toBe(0xf8);
    // numéro codé UTF-8
    let p = pos + 4;
    const first = bytes[p]!;
    let extra = 0;
    if (first >= 0xfc) extra = 5; else if (first >= 0xf8) extra = 4;
    else if (first >= 0xf0) extra = 3; else if (first >= 0xe0) extra = 2;
    else if (first >= 0xc0) extra = 1;
    p += 1 + extra;
    const blockSize = ((bytes[p]! << 8) | bytes[p + 1]!) + 1;
    p += 2;
    // CRC8 d'en-tête
    let crc = 0;
    for (let i = frameStart; i < p; i++) {
      crc ^= bytes[i]!;
      for (let k = 0; k < 8; k++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
    }
    expect(bytes[p]).toBe(crc);
    p++;
    let bitPos = p * 8;
    const read = (count: number): number => {
      let v = 0;
      for (let i = 0; i < count; i++) {
        v = v * 2 + ((bytes[Math.floor(bitPos / 8)]! >> (7 - (bitPos % 8))) & 1);
        bitPos++;
      }
      return v;
    };
    const readSigned = (count: number): number => {
      const v = read(count);
      return v >= 2 ** (count - 1) ? v - 2 ** count : v;
    };
    for (let c = 0; c < channels; c++) {
      expect(read(1)).toBe(0);
      const type = read(6);
      expect(read(1)).toBe(0);
      const samples = new Array<number>(blockSize).fill(0);
      if (type === 0) {
        samples.fill(readSigned(bps));
      } else if (type === 1) {
        for (let i = 0; i < blockSize; i++) samples[i] = readSigned(bps);
      } else {
        expect(type >> 3).toBe(1);
        const order = type & 7;
        for (let i = 0; i < order; i++) samples[i] = readSigned(bps);
        expect(read(2)).toBe(0);
        expect(read(4)).toBe(0);
        const param = read(4);
        const coeffs = [[], [1], [2, -1], [3, -3, 1], [4, -6, 4, -1]][order]!;
        for (let i = order; i < blockSize; i++) {
          let q = 0;
          while (read(1) === 0) q++;
          const u = q * 2 ** param + (param ? read(param) : 0);
          const res = u % 2 === 0 ? u / 2 : -(u + 1) / 2;
          let pred = 0;
          for (let k = 0; k < order; k++) pred += coeffs[k]! * samples[i - 1 - k]!;
          samples[i] = pred + res;
        }
      }
      out[c]!.push(...samples);
    }
    const bodyEnd = Math.ceil(bitPos / 8);
    // CRC16 de frame
    let crc16 = 0;
    for (let i = frameStart; i < bodyEnd; i++) {
      crc16 ^= bytes[i]! << 8;
      for (let k = 0; k < 8; k++) crc16 = crc16 & 0x8000 ? ((crc16 << 1) ^ 0x8005) & 0xffff : (crc16 << 1) & 0xffff;
    }
    expect(((bytes[bodyEnd]! << 8) | bytes[bodyEnd + 1]!)).toBe(crc16);
    pos = bodyEnd + 2;
  }
  return { channels: out.map((c) => Int32Array.from(c)), bps, sr };
}

describe('FLAC local', () => {
  it('aller-retour sans perte 16 bits, compression réelle sur un sinus', () => {
    const audio = sine(440, 0.5, 0.5);
    const bytes = encodeFlac(audio, 16);
    const decoded = decodeFlac(bytes);
    expect(decoded.sr).toBe(44100);
    expect(decoded.bps).toBe(16);
    expect(decoded.channels[0]).toHaveLength(audio.channels[0]!.length);
    for (let i = 0; i < audio.channels[0]!.length; i += 97) {
      expect(decoded.channels[0]![i]).toBe(Math.round(audio.channels[0]![i]! * 32768));
    }
    // plus petit que le PCM 16 bits stéréo brut
    expect(bytes.length).toBeLessThan(audio.channels[0]!.length * 4);
  });

  it('24 bits mono, silence constant, rejet du vide', () => {
    const silence: AudioData = { sampleRate: 48000, channels: [new Float32Array(10000)] };
    const decoded = decodeFlac(encodeFlac(silence, 24));
    expect(decoded.bps).toBe(24);
    expect(decoded.channels[0]!.every((s) => s === 0)).toBe(true);
    expect(() => encodeFlac({ sampleRate: 44100, channels: [new Float32Array(0)] })).toThrow(/FLAC impossible/);
  });

  it('Ogg FLAC : pages OggS, premier paquet 51 octets, CRC valides, EOS', () => {
    const bytes = encodeOggFlac(sine(330, 0.25, 0.4), 16);
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let r = i << 24;
      for (let j = 0; j < 8; j++) r = r & 0x80000000 ? ((r << 1) ^ 0x04c11db7) >>> 0 : (r << 1) >>> 0;
      table[i] = r >>> 0;
    }
    let pos = 0;
    let pages = 0;
    let lastFlags = 0;
    while (pos < bytes.length) {
      expect(new TextDecoder().decode(bytes.slice(pos, pos + 4))).toBe('OggS');
      const segCount = bytes[pos + 26]!;
      const dataLen = bytes.slice(pos + 27, pos + 27 + segCount).reduce((a, b) => a + b, 0);
      const page = bytes.slice(pos, pos + 27 + segCount + dataLen);
      const stored = new DataView(page.buffer, page.byteOffset).getUint32(22, true);
      const zeroed = page.slice();
      zeroed.fill(0, 22, 26);
      let crc = 0;
      for (const b of zeroed) crc = ((crc << 8) ^ table[((crc >>> 24) ^ b) & 0xff]!) >>> 0;
      expect(crc).toBe(stored);
      if (pages === 0) {
        expect(page.length).toBe(79);
        expect(bytes[pos + 28]).toBe(0x7f);
        expect(new TextDecoder().decode(bytes.slice(pos + 29, pos + 33))).toBe('FLAC');
        expect(bytes[pos + 5]! & 0x02).toBe(0x02); // BOS
      }
      lastFlags = bytes[pos + 5]!;
      pos += page.length;
      pages++;
    }
    expect(pages).toBeGreaterThanOrEqual(3);
    expect(lastFlags & 0x04).toBe(0x04); // EOS
  });
});

describe('presets loudness', () => {
  it('atteint la cible streaming et respecte le plafond', () => {
    const audio = sine(1000, 2, 0.1);
    const { audio: out, report } = applyLoudnessPreset(audio, 'streaming');
    expect(report.limitedByCeiling).toBe(false);
    const after = measureLoudness(out);
    expect(after.lufs).toBeCloseTo(-14, 0);
    expect(after.truePeakDb).toBeLessThanOrEqual(-0.9);
    expect(LOUDNESS_PRESETS).toHaveLength(5);
  });

  it('dit honnêtement quand le plafond empêche la cible club', () => {
    // crêtes hautes, niveau moyen bas : impossible sans limiteur
    const sr = 44100;
    const ch = new Float32Array(sr * 2);
    for (let i = 0; i < ch.length; i++) ch[i] = (i % 4410 < 44 ? 0.95 : 0.02) * Math.sin((2 * Math.PI * 200 * i) / sr);
    const { report } = applyLoudnessPreset({ sampleRate: sr, channels: [ch, ch.slice()] }, 'club');
    expect(report.limitedByCeiling).toBe(true);
    expect(report.message).toContain('sans limiteur');
    expect(report.achievedLufs).toBeLessThan(-8);
  });
});

describe('audio-to-MIDI monophonique', () => {
  it('extrait trois notes quantifiées, recalées gamme', () => {
    const sr = 44100;
    const notesHz = [261.63, 329.63, 392]; // do mi sol
    const ch = new Float32Array(sr * 2);
    notesHz.forEach((f, idx) => {
      const start = Math.round(idx * 0.5 * sr);
      for (let i = 0; i < sr * 0.45; i++) {
        const env = Math.min(1, i / 500, (sr * 0.45 - i) / 2000);
        ch[start + i] = 0.45 * env * (Math.sin((2 * Math.PI * f * i) / sr) + 0.3 * Math.sin((4 * Math.PI * f * i) / sr));
      }
    });
    const { notes, message } = audioToMidi(
      { sampleRate: sr, channels: [ch] },
      { bpm: 120, key: { root: 0, scale: 'major' } },
    );
    expect(notes.map((n) => n.pitch)).toEqual([60, 64, 67]);
    expect(notes[0]!.step).toBe(0);
    expect(notes[1]!.step).toBe(4);
    expect(notes[2]!.step).toBe(8);
    expect(message).toContain('monophonique');
  });

  it('silence : aucune note, message clair', () => {
    const { notes, message } = audioToMidi(
      { sampleRate: 44100, channels: [new Float32Array(44100)] }, { bpm: 120 },
    );
    expect(notes).toEqual([]);
    expect(message).toContain('Aucune hauteur');
  });
});
