// Renders full songs in Chromium with a built BeatCrew and writes WAV files,
// with what the mix and mastering engineers decided.
// usage: node scripts/eval/demos.mjs <dist dir> <out dir> <tag> <genre:seed[:sampling[:mood]]> ...
// e.g.   npm run build && node scripts/eval/demos.mjs dist /tmp/demos v3 trap:11 boombap:7:on drill:3 rnb:9 afrobeats:5 house:4
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [root, outDir, tag, ...jobs] = process.argv.slice(2);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  const raw = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const path = raw === '/' ? '/index.html' : raw;
  try { const body = await readFile(join(root, path)); res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({
  args: ['--autoplay-policy=no-user-gesture-required'],
  // Chromium système quand le navigateur Playwright n'est pas installé
  ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}),
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForSelector('.app');
for (const job of jobs) {
  const [genre, seed, sampling = 'off', mood = '', subgenre = '', intensity = ''] = job.split(':');
  const t0 = Date.now();
  await page.evaluate(([g, s, smp, m, sub, inten]) => window.__beatcrew.generateBeat({ genre: g, mood: m, structure: 'song', sampling: smp, complexity: 0.55, energy: 0.6, seed: Number(s), ...(sub ? { subgenre: sub, subgenreIntensity: inten ? Number(inten) : 0.85 } : {}) }, false), [genre, seed, sampling, mood, subgenre, intensity]);
  await page.waitForFunction(() => !window.__beatcrew.useStore.getState().busy, null, { timeout: 180000, polling: 250 });
  const bars = Number(process.env.DEMO_BARS || 0);
  const info = await page.evaluate(async (bars) => {
    const bc = window.__beatcrew;
    const p = bc.useStore.getState().project;
    const a = await bc.renderProject(p, { mode: 'song', sampleRate: 44100, tail: 1.5, ...(bars ? { toStep: bars * 16 } : {}) });
    // 16-bit PCM WAV, base64 in chunks
    const n = a.channels[0].length;
    const buf = new ArrayBuffer(44 + n * 4);
    const v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
    v.setUint32(24, 44100, true); v.setUint32(28, 44100 * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 4, true);
    let o = 44; let peak = 0;
    for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) { const x = Math.max(-1, Math.min(1, a.channels[Math.min(c, a.channels.length - 1)][i])); peak = Math.max(peak, Math.abs(x)); v.setInt16(o, x < 0 ? x * 32768 : x * 32767, true); o += 2; }
    const bytes = new Uint8Array(buf);
    let b64 = '';
    for (let i = 0; i < bytes.length; i += 0x8000) b64 += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return { b64: btoa(b64), name: p.name, bpm: p.bpm, key: p.key, progression: p.crew?.progression ?? '', ear: p.crew?.ear ?? null, chords: (p.chords[p.patterns.find((x) => x.part === 'hook' || x.part === 'drop')?.id ?? p.patterns[0].id] ?? []).map((c) => c.name).join(' '), lane: p.crew?.vision?.lane ?? '', seconds: n / 44100, peak, sections: p.sections.map((s) => `${s.name} (${s.bars})`).join(' → '), review: p.crew?.review ?? null, master: p.master, log: bc.useStore.getState().log.filter((e) => e.agent === 'master' || e.agent === 'mix').map((e) => e.text + (e.detail ? ' || ' + e.detail.split('\n').filter((l) => /Compar|Après|arrête|grave|médium|présence|aigu/.test(l)).join(' | ') : '')).slice(-3) };
  }, bars);
  const file = join(outDir, `${tag}-${subgenre || genre}${!subgenre && mood ? `-${mood.normalize('NFD').replace(/[\u0300-\u036f]/g, '')}` : ''}.wav`);
  await writeFile(file, Buffer.from(info.b64, 'base64'));
  console.log(JSON.stringify({ tag, genre, mood, subgenre, name: info.name, bpm: info.bpm, key: info.key, progression: info.progression, chords: info.chords, ear: info.ear, lane: info.lane, seconds: Math.round(info.seconds), peak: info.peak.toFixed(2), review: info.review, sections: info.sections, ms: Date.now() - t0, file, master: info.master, log: info.log }));
}
console.log('errors', JSON.stringify(errors));
await browser.close();
server.close();
