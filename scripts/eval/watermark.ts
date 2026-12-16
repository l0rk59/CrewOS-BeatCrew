// Does the AI watermark survive what happens to a beat once it leaves the
// app? Marks a track, then: MP3 at 320, 128 and 64 kbit/s (ffmpeg / LAME),
// AAC 96 kbit/s, a cut of the first seconds, a lower level, mono; and checks
// that an unmarked track is not called marked. Needs ffmpeg.
// usage: npx jiti scripts/eval/watermark.ts <file.wav> [...]
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectWatermark, embedWatermark } from '../../src/audio/dsp/watermark';
import { encodeWav } from '../../src/audio/dsp/wav';
import type { AudioData } from '../../src/core/types';

function read(file: string, extra: string[] = []): AudioData {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, ...extra, '-ac', '2', '-ar', '44100', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  const f = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  const n = f.length / 2;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = f[2 * i];
    R[i] = f[2 * i + 1];
  }
  return { sampleRate: 44100, channels: [L, R] };
}

const dir = mkdtempSync(join(tmpdir(), 'wm-'));
for (const file of process.argv.slice(2)) {
  const original = read(file);
  const t0 = Date.now();
  const marked = embedWatermark(original);
  const ms = Date.now() - t0;
  let maxDiff = 0;
  for (let c = 0; c < 2; c++) for (let i = 0; i < marked.channels[c].length; i++) maxDiff = Math.max(maxDiff, Math.abs(marked.channels[c][i] - original.channels[c][i]));
  const wav = join(dir, 'marked.wav');
  writeFileSync(wav, encodeWav(marked, 16));
  const rows: Array<[string, number]> = [];
  rows.push(['unmarked', detectWatermark(original).score]);
  rows.push(['marked WAV', detectWatermark(marked).score]);
  for (const [label, args, ext] of [
    ['MP3 320k', ['-c:a', 'libmp3lame', '-b:a', '320k'], 'mp3'],
    ['MP3 128k', ['-c:a', 'libmp3lame', '-b:a', '128k'], 'mp3'],
    ['MP3 64k', ['-c:a', 'libmp3lame', '-b:a', '64k'], 'mp3'],
    ['AAC 96k', ['-c:a', 'aac', '-b:a', '96k'], 'm4a'],
  ] as Array<[string, string[], string]>) {
    const out = join(dir, `x.${ext}`);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', wav, ...args, out]);
    rows.push([label, detectWatermark(read(out)).score]);
  }
  rows.push(['cut 3.3 s', detectWatermark(read(wav, ['-ss', '3.3'])).score]);
  rows.push(['-12 dB', detectWatermark(read(wav, ['-af', 'volume=-12dB'])).score]);
  rows.push(['mono', detectWatermark(read(wav, ['-af', 'pan=mono|c0=0.5*c0+0.5*c1'])).score]);
  rows.push(['20 s only', detectWatermark(read(wav, ['-ss', '30', '-t', '20'])).score]);
  console.log(`${file.split('/').pop()} (mark in ${ms} ms, max change ${(20 * Math.log10(maxDiff + 1e-12)).toFixed(1)} dBFS): ${rows.map(([l, s]) => `${l} ${s}`).join(' | ')}`);
}
