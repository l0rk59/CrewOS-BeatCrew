// The desktop app itself (Electron, its security policy on): it starts, makes
// and renders a beat, analyses a reference track imported through the
// interface (decoding, worker), shows the licences. Any console error or
// blocked resource fails the check.
// usage (Linux needs a display): VITE_BEATCREW_E2E=1 npm run build && xvfb-run -a node e2e/desktop.mjs
import { createRequire } from 'node:module';
import { cp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = join(root, 'electron', 'app');
await rm(join(appDir, 'dist'), { recursive: true, force: true });
await cp(join(root, 'dist'), join(appDir, 'dist'), { recursive: true });

const failures = [];
const check = (ok, msg) => {
  if (!ok) failures.push(msg);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
};

const app = await _electron.launch({
  executablePath: require('electron'),
  args: ['--no-sandbox', '--password-store=basic', join(appDir, 'main.cjs')],
  env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
});
const win = await app.firstWindow();
const errors = [];
win.on('console', (m) => {
  if (m.type() === 'error' || /Content Security Policy|Refused/.test(m.text())) errors.push(m.text().slice(0, 200));
});
win.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await win.waitForSelector('.app', { timeout: 60000 });
check(true, 'the desktop app starts');

await win.evaluate(() => window.__beatcrew.generateBeat({ genre: 'house', mood: '', structure: 'loop', sampling: 'off', complexity: 0.5, energy: 0.6, seed: 9 }, false));
await win.waitForFunction(() => !window.__beatcrew.useStore.getState().busy, null, { timeout: 180000, polling: 250 });
const made = await win.evaluate(async () => {
  const bc = window.__beatcrew;
  const p = bc.useStore.getState().project;
  const a = await bc.renderProject(p, { mode: 'pattern', patternId: p.patterns[0].id, loops: 4, sampleRate: 22050, tail: 0.3 });
  let peak = 0;
  for (const x of a.channels[0]) peak = Math.max(peak, Math.abs(x));
  const n = a.channels[0].length;
  const buf = new ArrayBuffer(44 + n * 4);
  const v = new DataView(buf);
  const w = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, 22050, true); v.setUint32(28, 22050 * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 4, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) { const x = Math.max(-1, Math.min(1, a.channels[Math.min(c, a.channels.length - 1)][i])); v.setInt16(o, x < 0 ? x * 32768 : x * 32767, true); o += 2; }
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return { tracks: p.tracks.length, bpm: p.bpm, peak, wav: btoa(s) };
});
check(made.tracks >= 5 && made.peak > 0.1, `a beat is made and rendered (${made.tracks} tracks, peak ${made.peak.toFixed(2)})`);

const file = join(tmpdir(), 'beatcrew-desktop-reference.wav');
await writeFile(file, Buffer.from(made.wav, 'base64'));
await win.setInputFiles('input[type=file][accept*="audio"]', file);
await win.waitForSelector('.refcard', { timeout: 60000 });
const summary = await win.locator('.refcard p.tiny').first().innerText();
const heard = Number(/(\d+) BPM/.exec(summary)?.[1] ?? 0);
check(Math.abs(heard - made.bpm) <= 2, `reference analysed in the worker (${summary}; beat at ${made.bpm} BPM)`);

const notices = await win.evaluate(() => new Promise((res) => {
  const t = document.createElement('script');
  t.src = './third-party-notices.js';
  t.onload = () => res((window.__beatcrewNotices || '').length);
  t.onerror = () => res(-1);
  document.head.appendChild(t);
}));
check(notices > 1000, `third-party licences load (${notices} characters)`);
check(errors.length === 0, `no console error, nothing blocked by the security policy (${errors.slice(0, 3).join(' | ')})`);
await app.close();
if (failures.length) {
  console.log(`\n${failures.length} échec(s)`);
  process.exit(1);
}
console.log('\nApp de bureau : tout est bon.');
