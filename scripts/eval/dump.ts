// Generates songs with an engine checkout and writes them as JSON, for the
// musical evaluation bench (docs/EVALUATION.md).
// Usage: npx jiti scripts/eval/dump.ts <beatcrew dir> <out.json> [seeds per genre]
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const root = resolve(process.argv[2] ?? '.');
const outFile = process.argv[3] ?? 'eval.json';
const seeds = Number(process.argv[4] ?? 6);
const { produceBeat } = await import(`${root}/src/agents/producer`);
const { GENRES } = await import(`${root}/src/agents/genres`);
const { SampleStore } = await import(`${root}/src/audio/samples`);
const out: unknown[] = [];
for (const g of GENRES) {
  for (let s = 1; s <= seeds; s++) {
    const p = await produceBeat({ genre: g.id, mood: '', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: s * 7919 }, { log: () => {}, samples: new SampleStore() });
    out.push(p);
  }
}
writeFileSync(outFile, JSON.stringify(out));
console.log(`${out.length} morceaux → ${outFile}`);
