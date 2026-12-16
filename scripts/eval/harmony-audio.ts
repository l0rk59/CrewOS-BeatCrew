// The harmony of rendered demos as the audio ear hears it (the same ear that
// measured the real productions of the corpus): chord kinds by bar, mode of
// the key, against the reference of each style. Needs ffmpeg.
// usage: npx jiti scripts/eval/harmony-audio.ts src/agents/trained/references.json <demos dir> <tag>
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { listen } from '../../src/audio/dsp/listen';

const refs = JSON.parse(readFileSync(process.argv[2], 'utf8')) as { styles: Record<string, { chordKinds: Record<string, number>; minor: number }> };
const dir = process.argv[3];
const tag = process.argv[4];
const REF: Record<string, string> = {
  trap: 'trap', drill: 'hiphop', phonk: 'hiphop', rage: 'hiphop', boombap: 'hiphop', afrotrap: 'hiphop', jerseyclub: 'hiphop',
  lofi: 'lofi', rnb: 'rnb', afrobeats: 'afro', amapiano: 'afro', reggaeton: 'reggaeton', house: 'house', ukg: 'ukg', dnb: 'dnb',
};
const KINDS = ['maj', 'm', '7', 'maj7', 'm7'];
const pct = (x: number) => `${Math.round(x * 100)}`.padStart(3);
const sum: Record<string, number> = {};
let total = 0;
const refSum: Record<string, number> = {};
let refN = 0;
for (const file of readdirSync(dir).filter((f) => f.startsWith(`${tag}-`) && (f.endsWith('.wav') || f.endsWith('.mp3'))).sort()) {
  const genre = file.slice(tag.length + 1).split(/[-.]/)[0];
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', join(dir, file), '-ac', '2', '-ar', '22050', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  const f = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  const n = f.length / 2;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = f[2 * i];
    R[i] = f[2 * i + 1];
  }
  const p = listen({ sampleRate: 22050, channels: [L, R] });
  const kinds: Record<string, number> = {};
  let k = 0;
  for (const c of p.chords) {
    if (c === 'N') continue;
    const kind = c.replace(/^[A-G]#?/, '') || 'maj';
    kinds[kind] = (kinds[kind] ?? 0) + 1;
    sum[kind] = (sum[kind] ?? 0) + 1;
    k++;
    total++;
  }
  const ref = refs.styles[REF[genre] ?? 'hiphop'];
  for (const x of KINDS) refSum[x] = (refSum[x] ?? 0) + (ref.chordKinds[x] ?? 0);
  refN++;
  console.log(
    `${file.padEnd(34)} key ${p.key.minor ? 'mineur' : 'majeur'} (conf ${p.key.confidence}) | ` +
      KINDS.map((x) => `${x} ${pct((kinds[x] ?? 0) / Math.max(1, k))}/${pct(ref.chordKinds[x] ?? 0)}`).join('  ') +
      ` | harmonic rhythm ${p.harmonicRhythm}`,
  );
}
console.log(`\nall demos vs references (ours/ref, % of bars): ${KINDS.map((x) => `${x} ${pct((sum[x] ?? 0) / Math.max(1, total))}/${pct((refSum[x] ?? 0) / Math.max(1, refN))}`).join('  ')}`);
