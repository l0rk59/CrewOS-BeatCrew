import { describe, expect, it } from 'vitest';
import { detectWatermark, embedWatermark, WATERMARK_THRESHOLD } from '../src/audio/dsp/watermark';
import { encodeMp3, id3Tag } from '../src/audio/mp3';
import type { AudioData } from '../src/core/types';

/** Twenty seconds of something music-like: held chords with harmonics, a pulse, a little noise. */
function music(seconds = 20, seed = 1): AudioData {
  const sr = 44100;
  const n = Math.round(seconds * sr);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  const chords = [[220, 261.6, 329.6], [174.6, 220, 261.6], [196, 246.9, 293.7], [164.8, 207.7, 246.9]];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const ch = chords[Math.floor(t / 2) % chords.length];
    let v = 0;
    for (const f of ch) for (let h = 1; h <= 6; h++) v += (Math.sin(2 * Math.PI * f * h * t) / h) * 0.05;
    const beat = t % 0.5;
    v += Math.exp(-beat * 30) * Math.sin(2 * Math.PI * 55 * t) * 0.4;
    v += rnd() * 0.02 * Math.exp(-((t % 0.25) * 40));
    L[i] = v;
    R[i] = v * 0.9 + rnd() * 0.005;
  }
  return { sampleRate: sr, channels: [L, R] };
}

describe('the AI watermark', () => {
  const original = music();
  const marked = embedWatermark(original);

  it('is found in a marked track and not in an unmarked one', () => {
    const yes = detectWatermark(marked);
    const no = detectWatermark(original);
    expect(yes.found).toBe(true);
    expect(yes.score).toBeGreaterThan(WATERMARK_THRESHOLD + 2);
    expect(no.found).toBe(false);
    expect(Math.abs(no.score)).toBeLessThan(4);
  }, 30000);

  it('changes the sound by a fraction of a decibel', () => {
    let num = 0;
    let den = 0;
    for (let i = 0; i < original.channels[0].length; i++) {
      const d = marked.channels[0][i] - original.channels[0][i];
      num += d * d;
      den += original.channels[0][i] ** 2;
    }
    // the difference is about 30 dB below the music, spread over a fine ripple of the spectrum
    expect(10 * Math.log10(num / den)).toBeLessThan(-26);
  });

  it('survives a cut, a lower level, mono and a low-pass with noise (what lossy codecs do)', () => {
    const len = marked.channels[0].length;
    const cut = Math.round(3.3 * 44100);
    const quiet = marked.channels.map((c) => c.slice(cut).map((x) => x * 0.25));
    const mono = new Float32Array(len - cut);
    for (let i = 0; i < mono.length; i++) mono[i] = (quiet[0][i] + quiet[1][i]) / 2;
    // one-pole low-pass at about 11 kHz plus noise at -60 dB
    let y = 0;
    let s = 7;
    const degraded = mono.map((x) => {
      y += 0.8 * (x - y);
      s = (s * 1664525 + 1013904223) >>> 0;
      return y + ((s / 4294967296) * 2 - 1) * 0.001;
    });
    const r = detectWatermark({ sampleRate: 44100, channels: [degraded] });
    expect(r.found).toBe(true);
  }, 30000);

  it('another key does not read it', () => {
    expect(detectWatermark(marked, 'someone else').found).toBe(false);
  }, 30000);
});

describe('MP3 export', () => {
  it('writes an ID3 tag that says the track was made with AI agents', () => {
    const tag = id3Tag({ title: 'Orage de minuit', software: 'BeatCrew', comment: 'AI-generated content', aiGenerated: true });
    expect(String.fromCharCode(...tag.slice(0, 3))).toBe('ID3');
    expect(tag[3]).toBe(3);
    const size = (tag[6] << 21) | (tag[7] << 14) | (tag[8] << 7) | tag[9];
    expect(size).toBe(tag.length - 10);
    const ascii = String.fromCharCode(...tag);
    for (const id of ['TIT2', 'TSSE', 'COMM', 'TXXX']) expect(ascii).toContain(id);
    // UTF-16 text: the accents survive
    const t = 'Orage de minuit';
    const utf16 = String.fromCharCode(...tag).replace(/\0/g, '');
    expect(utf16).toContain(t);
  });

  it('encodes MP3 frames after the tag', async () => {
    const audio = music(2);
    const bytes = await encodeMp3(audio, 128, { title: 'Test', aiGenerated: true });
    const tagSize = ((bytes[6] << 21) | (bytes[7] << 14) | (bytes[8] << 7) | bytes[9]) + 10;
    // an MPEG audio frame starts with 11 set bits
    expect(bytes[tagSize]).toBe(0xff);
    expect(bytes[tagSize + 1] & 0xe0).toBe(0xe0);
    // 2 s at 128 kbit/s is about 32 kB
    expect(bytes.length - tagSize).toBeGreaterThan(25000);
    expect(bytes.length - tagSize).toBeLessThan(40000);
  }, 30000);
});
