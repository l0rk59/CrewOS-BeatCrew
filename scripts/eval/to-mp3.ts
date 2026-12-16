// Turns rendered demos (WAV) into what the app exports: watermarked MP3 at
// 320 kbit/s with ID3 tags stating AI generation. Needs ffmpeg to read WAV.
// usage: npx jiti scripts/eval/to-mp3.ts <out dir> <file.wav> [...]
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { embedWatermark, detectWatermark } from '../../src/audio/dsp/watermark';
import { encodeMp3 } from '../../src/audio/mp3';

const [out, ...files] = process.argv.slice(2);
for (const file of files) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '2', '-ar', '44100', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  const f = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  const n = f.length / 2;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = f[2 * i];
    R[i] = f[2 * i + 1];
  }
  const marked = embedWatermark({ sampleRate: 44100, channels: [L, R] });
  const name = basename(file).replace(/\.wav$/, '');
  const bytes = await encodeMp3(marked, 320, { title: name, software: 'BeatCrew', comment: 'Démo BeatCrew : composition générée avec l’assistance d’agents d’IA (AI-generated content).', aiGenerated: true });
  const dest = join(out, `${name}.mp3`);
  writeFileSync(dest, bytes);
  const back = execFileSync('ffmpeg', ['-v', 'error', '-i', dest, '-ac', '2', '-ar', '44100', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  const g = new Float32Array(back.buffer, back.byteOffset, back.byteLength / 4);
  const m = g.length / 2;
  const a = new Float32Array(m);
  const b = new Float32Array(m);
  for (let i = 0; i < m; i++) {
    a[i] = g[2 * i];
    b[i] = g[2 * i + 1];
  }
  console.log(`${dest} ${(bytes.length / 1e6).toFixed(1)} Mo, filigrane ${detectWatermark({ sampleRate: 44100, channels: [a, b] }).score}`);
}
