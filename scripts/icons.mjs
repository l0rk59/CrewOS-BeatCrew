// Renders the app icon to PNG files: build/icon.png (desktop) and, when the
// Android project exists, the launcher icons. Uses the Chromium of Playwright.
import { mkdir, writeFile, access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const BARS = `<g fill="#0b0d12"><rect x="14" y="30" width="6" height="16" rx="3"/><rect x="23" y="20" width="6" height="26" rx="3"/><rect x="32" y="14" width="6" height="32" rx="3"/><rect x="41" y="24" width="6" height="22" rx="3"/></g><circle cx="44" cy="15" r="4" fill="#0b0d12"/>`;
const GRAD = `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b6cff"/><stop offset="1" stop-color="#2ee6b6"/></linearGradient></defs>`;
const full = (r) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${GRAD}<rect x="${r ? 4 : 0}" y="${r ? 4 : 0}" width="${r ? 56 : 64}" height="${r ? 56 : 64}" rx="${r ? 16 : 0}" fill="url(#g)"/>${BARS}</svg>`;
const round = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${GRAD}<circle cx="32" cy="32" r="30" fill="url(#g)"/>${BARS}</svg>`;
// adaptive icon foreground: the bars inside the 66 % safe zone
const fg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-18 -18 100 100">${BARS}</svg>`;
const bg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${GRAD}<rect width="64" height="64" fill="url(#g)"/></svg>`;

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function png(svg, size, path) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  const buf = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, buf);
}

await png(full(true), 1024, join(root, 'build', 'icon.png'));
await png(full(true), 512, join(root, 'public', 'icon-512.png'));
console.log('build/icon.png');

const res = join(root, 'android', 'app', 'src', 'main', 'res');
let android = true;
try {
  await access(res);
} catch {
  android = false;
}
if (android) {
  const sizes = { mdpi: [48, 108], hdpi: [72, 162], xhdpi: [96, 216], xxhdpi: [144, 324], xxxhdpi: [192, 432] };
  for (const [d, [s, f]] of Object.entries(sizes)) {
    await png(full(true), s, join(res, `mipmap-${d}`, 'ic_launcher.png'));
    await png(round, s, join(res, `mipmap-${d}`, 'ic_launcher_round.png'));
    await png(fg, f, join(res, `mipmap-${d}`, 'ic_launcher_foreground.png'));
    await png(bg, f, join(res, `mipmap-${d}`, 'ic_launcher_background.png'));
  }
  await writeFile(
    join(res, 'mipmap-anydpi-v26', 'ic_launcher.xml'),
    '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@mipmap/ic_launcher_background"/>\n    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n',
  );
  await writeFile(
    join(res, 'mipmap-anydpi-v26', 'ic_launcher_round.xml'),
    '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@mipmap/ic_launcher_background"/>\n    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n',
  );
  console.log('android launcher icons');
}
await browser.close();
