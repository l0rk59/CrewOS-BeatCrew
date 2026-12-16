// Harnais E2E partagé de l'application FUSIONNÉE (shell unifié).
// L'ancien shell BeatCrew (.app/.nav) n'existe plus en mode embarqué :
// toute navigation passe par le rail .unified-nav (PC) / bottom nav + .unified-subnav (mobile).
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const { chromium, devices } = require('playwright');
export const launchOpts = (extra = {}) => ({
  ...extra,
  ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}),
});
export const here = dirname(fileURLToPath(import.meta.url));
export const root = join(here, '..', 'dist');
export const shots = join(here, '..', 'test-results', 'screenshots');

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };

export async function serve(extra = {}) {
  const server = createServer(async (req, res) => {
    const raw = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (extra[raw]) { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(extra[raw]); return; }
    const path = raw === '/' ? '/index.html' : raw;
    try {
      const body = await readFile(join(root, path));
      res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  await mkdir(shots, { recursive: true });
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

export async function openUnified(browser, url, ctxOpts = {}, { onboarded = true, extra = {} } = {}) {
  const context = await browser.newContext(ctxOpts);
  if (onboarded) {
    await context.addInitScript(() => {
      try { localStorage.setItem('crewos-beatcrew-onboarding-v1', 'done'); } catch { /* ignore */ }
    });
  }
  if (process.env.E2E_ROUTE === '1') {
    // Chromium sandboxé sans accès localhost : servir dist/ par interception.
    await context.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      if (extra[u.pathname]) { await route.fulfill({ body: extra[u.pathname], contentType: 'text/javascript' }); return; }
      const path = u.pathname === '/' ? '/index.html' : u.pathname;
      try {
        const body = await readFile(join(root, path));
        await route.fulfill({ body, contentType: TYPES[extname(path)] ?? 'application/octet-stream' });
      } catch { await route.fulfill({ status: 404, body: '' }); }
    });
  }
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(url);
  await page.waitForSelector('.unified-shell', { timeout: 30000 });
  return { context, page, errors };
}

/** Libellés longs des destinations -> entrée primaire de la bottom nav mobile. */
const MOBILE_PRIMARY = {
  Accueil: 'Accueil',
  Agents: 'Agents',
  Studio: 'Studio',
  'Mix et effets': 'Mix',
};

/**
 * Navigation unifiée par libellés visibles (destination puis sous-écran),
 * desktop ET mobile : nav desktop si visible, sinon bottom nav pour les
 * destinations primaires, sinon « Plus » puis le panneau des secondaires.
 */
export async function goUnified(page, destination, sub) {
  const desktopNav = page.locator('.unified-nav button:visible', { hasText: destination }).first();
  if (await desktopNav.isVisible().catch(() => false)) {
    await desktopNav.click();
  } else if (MOBILE_PRIMARY[destination]) {
    await page.locator('.unified-bottom-nav button', { hasText: MOBILE_PRIMARY[destination] }).first().click();
  } else {
    const panelBtn = page.locator('.unified-plus-panel button', { hasText: destination }).first();
    if (!(await panelBtn.isVisible().catch(() => false))) {
      await page.locator('#unified-plus-btn').click();
    }
    await panelBtn.click();
  }
  if (sub) await page.locator('.unified-subnav button:visible', { hasText: sub }).first().click();
  await page.waitForTimeout(350);
}

export const waitIdle = (page, timeout = 120000) =>
  page.waitForFunction(() => window.__beatcrew && !window.__beatcrew.useStore.getState().busy, null, { timeout, polling: 200 });

export const waitSessionReady = (page, timeout = 30000) =>
  page.waitForFunction(() => window.__beatcrew?.useStore.getState().sessionReady, null, { timeout, polling: 100 });
