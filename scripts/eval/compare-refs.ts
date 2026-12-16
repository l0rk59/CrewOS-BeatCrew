// Our demos (several versions) against the references of their style, all
// measured by the same ear. Needs ffmpeg.
// usage: npx jiti scripts/eval/compare-refs.ts src/agents/trained/references.json <demos dir> <tag> [<tag>...]
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listen } from '../../src/audio/dsp/listen';
const refs = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const demos = process.argv[3];
const tags = process.argv.slice(4);
const CORPUS: Record<string, string> = { trap: 'trap', drill: 'trap', boombap: 'hiphop', rnb: 'rnb', afrobeats: 'afro', house: 'house' };
const RANGES: Record<string, [number, number]> = { trap: [120, 170], drill: [120, 170], boombap: [70, 160], rnb: [60, 140], afrobeats: [90, 125], house: [115, 130] };
const f1 = (x: number) => x.toFixed(1);
for (const g of Object.keys(CORPUS)) {
  const r = refs.styles[CORPUS[g]];
  console.log(`\n${g} (ref ${CORPUS[g]}, ${r?.tracks} tracks): LUFS ${r?.lufs.median} | PSR ${r?.psrDb.median} [${r?.psrDb.p25}-${r?.psrDb.p75}] | LRA ${r?.lra.median} | width ${(r?.width.median * 100).toFixed(1)}% | tilt ${r?.tilt.median} | eRange ${r?.energyRangeDb.median}`);
  for (const tag of tags) {
    const file = join(demos, `${tag}-${g}.wav`);
    if (!existsSync(file)) continue;
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '2', '-ar', '22050', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
    const f = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
    const n = f.length / 2; const L = new Float32Array(n), R = new Float32Array(n);
    for (let i = 0; i < n; i++) { L[i] = f[2 * i]; R[i] = f[2 * i + 1]; }
    const p = listen({ sampleRate: 22050, channels: [L, R] }, { range: RANGES[g] });
    const e = p.energy.filter((x) => x > -40).sort((a, b) => a - b);
    const eRange = e[Math.floor(e.length * 0.9)] - e[Math.floor(e.length * 0.1)];
    // spectrum distance to the reference after removing the mean offset
    const d = p.spectrum.db.map((x: number, i: number) => x - r.spectrum.db[i]);
    const mean = d.reduce((a: number, b: number) => a + b, 0) / d.length;
    const rms = Math.sqrt(d.reduce((a: number, b: number) => a + (b - mean) ** 2, 0) / d.length);
    const regions = [[31.5, 100], [125, 400], [500, 1600], [2000, 5000], [6300, 10000]].map(([lo, hi]) => { const xs = d.filter((_: number, i: number) => p.spectrum.bands[i] >= lo && p.spectrum.bands[i] <= hi); return f1(xs.reduce((a: number, b: number) => a + b, 0) / xs.length - mean); });
    console.log(`  ${tag.padEnd(6)} LUFS ${f1(p.loudness.lufs)} | PSR ${f1(p.loudness.psrDb)} | LRA ${f1(p.loudness.lra)} | width ${(p.stereo.width * 100).toFixed(1)}% low ${(p.stereo.lowWidth * 100).toFixed(1)}% | tilt ${p.spectrum.tilt} | eRange ${f1(eRange)} | spectrum Δrms ${f1(rms)} dB [sub/low ${regions[0]}, lowmid ${regions[1]}, mid ${regions[2]}, pres ${regions[3]}, high ${regions[4]}] | bpm ${p.bpm} key ${p.key.root}${p.key.minor ? 'm' : ''} sections ${p.sections.join(',')}`);
  }
}
