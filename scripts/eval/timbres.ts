// How different are the melodic instruments and basses? Plays one note of
// every preset through the real audio engine (Chromium, built app), describes
// each sound with the same timbre descriptors as the drums, and reports the
// average distance between two instruments of the catalogue and the closest
// neighbour of each (two presets that sound alike have a small distance).
// usage: npm run build && npx jiti scripts/eval/timbres.ts dist [out.json]

import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { describe, distance } from './sound-variety';

const require = createRequire(import.meta.url);
interface Page {
  goto(url: string): Promise<unknown>;
  waitForSelector(selector: string): Promise<unknown>;
  evaluate<T>(fn: () => T | Promise<T>): Promise<T>;
}
// Playwright is installed with the browser (not a dependency of the app)
const { chromium } = require('playwright') as { chromium: { launch(): Promise<{ newPage(): Promise<Page>; close(): Promise<void> }> } };
const [root = 'dist', out] = process.argv.slice(2);
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

const server = createServer(async (req, res) => {
  const raw = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  const path = raw === '/' ? '/index.html' : raw;
  try {
    const body = await readFile(join(root, path));
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const port = (server.address() as { port: number }).port;
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${port}/`);
await page.waitForSelector('.app');

const rendered = (await page.evaluate(async () => {
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const bc = (window as Any).__beatcrew;
  if (!bc.sounds) return null;
  const result: Array<{ kind: string; name: string; data: number[] }> = [];
  const base = bc.sounds.newProject('timbres');
  const jobs: Array<{ kind: string; name: string; track: Any; pitch: number }> = [];
  for (const [name, info] of Object.entries(bc.sounds.SYNTH_PRESETS) as Array<[string, Any]>) {
    const pitch = Math.max(info.range[0], Math.min(info.range[1], 60));
    jobs.push({ kind: 'synth', name, track: bc.sounds.makeSynthTrack('melody', name), pitch });
  }
  for (const name of Object.keys(bc.sounds.BASS_PRESETS)) jobs.push({ kind: 'bass', name, track: bc.sounds.makeBassTrack(name), pitch: 36 });
  for (const j of jobs) {
    const pattern = { ...base.patterns[0], length: 32, notes: { [j.track.id]: [{ step: 0, len: 8, pitch: j.pitch, vel: 0.85 }] } };
    const p = { ...base, bpm: 120, tracks: [j.track], patterns: [pattern], sections: [], master: { ...base.master, drive: 0 } };
    const a = await bc.renderProject(p, { mode: 'pattern', patternId: pattern.id, loops: 1, sampleRate: 44100, tail: 1.5, neutralMaster: true, toStep: 16 });
    const L = a.channels[0];
    const R = a.channels[1] ?? L;
    const mono = new Array(L.length);
    for (let i = 0; i < L.length; i++) mono[i] = 0.5 * (L[i] + R[i]);
    result.push({ kind: j.kind, name: j.name, data: mono });
  }
  return result;
})) as Array<{ kind: string; name: string; data: number[] }> | null;

await browser.close();
server.close();
if (!rendered) {
  console.log('this build does not expose its sound catalogue');
  process.exit(1);
}

const prints = rendered.map((r) => ({ ...r, print: describe(Float32Array.from(r.data)) }));
for (const kind of ['synth', 'bass']) {
  const xs = prints.filter((p) => p.kind === kind);
  const all: number[] = [];
  const nearest: Array<[string, string, number]> = [];
  for (const a of xs) {
    let best: [string, number] = ['', Infinity];
    for (const b of xs) {
      if (a === b) continue;
      const d = distance(a.print, b.print);
      if (a.name < b.name) all.push(d);
      if (d < best[1]) best = [b.name, d];
    }
    nearest.push([a.name, best[0], best[1]]);
  }
  const mean = all.reduce((s, d) => s + d, 0) / Math.max(1, all.length);
  const close = nearest.filter(([, , d]) => d < 2);
  console.log(`${kind}: ${xs.length} sounds · average distance ${mean.toFixed(2)} · closest neighbour under 2: ${close.length}`);
  for (const [a, b, d] of nearest.sort((x, y) => x[2] - y[2]).slice(0, 6)) console.log(`   ${a} ~ ${b} ${d.toFixed(2)}`);
}
if (out) await writeFile(out, JSON.stringify(prints.map(({ kind, name, print }) => ({ kind, name, print }))));
