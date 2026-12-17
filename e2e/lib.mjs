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
      try {
        localStorage.setItem('crewos-beatcrew-onboarding-v1', 'done');
        // État initial déterministe, une seule fois par onglet : la crew
        // autonome doit créer à cette ouverture (pas de record « déjà
        // aujourd'hui » hérité), avec les réglages par défaut. Le garde
        // sessionStorage évite de re-déclencher une création au reload
        // du parcours (même onglet), qui fausserait la persistance.
        if (!sessionStorage.getItem('e2e-fresh-boot')) {
          sessionStorage.setItem('e2e-fresh-boot', '1');
          localStorage.removeItem('beatcrew.auto-crew.v1');
          localStorage.removeItem('beatcrew.settings');
        }
      } catch { /* ignore */ }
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
 * Sous-écrans demandés par leur nom technique (rail PC : libellé +
 * sous-titre, ex. « Créer avec la crew / Agents BeatCrew · les 12
 * agents ») -> libellé visible des chips mobile, qui n'affichent que
 * le libellé d'usage. Run #11 : le clic mobile « Agents BeatCrew »
 * cherchait un texte absent des chips et expirait à 30 s — harnais,
 * pas produit. L'alias vise le même écran, et l'arrivée est vérifiée
 * (aria-current) : aucun affaiblissement.
 */
const SUB_ALIASES = {
  'Agents BeatCrew': 'Créer avec la crew',
  'Mixeur BeatCrew': 'Mixeur',
  'Projet BeatCrew': 'Projet et exports',
  'Réglages BeatCrew': "Réglages de l’app",
  RightsLedger: 'Droits et licences',
  // Run #15 : « Hub » n'existe que dans le sous-titre du rail PC
  // (« Vue d'ensemble / Hub CrewOS · … ») ; la chip mobile n'affiche
  // que « Vue d'ensemble » -> timeout 30 s dès le premier écran phone.
  // Même classe pour les noms techniques ci-dessous (sous-titre PC
  // seulement) : tous aliasés vers le libellé visible des chips.
  Hub: 'Vue d’ensemble',
  SampleVault: 'Samples',
  'Voice Sample Lab': 'Voix et tags',
  'Plugins internes': 'Effets internes',
  'ModelLab / THE Brain': 'Cerveau et modèles',
  'Studio OS BeatCrew': 'Studio autonome',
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
  if (sub) {
    const label = SUB_ALIASES[sub] ?? sub;
    const btn = page.locator('.unified-subnav button:visible', { hasText: label }).first();
    await btn.click();
    // Arrivée réelle sur le sous-écran demandé (pas un clic dans le vide) :
    // le bouton visible portant ce libellé devient la page courante.
    await page.waitForFunction(
      (text) => [...document.querySelectorAll('.unified-subnav button')]
        .some((b) => b.offsetParent !== null && b.textContent.includes(text)
          && (b.getAttribute('aria-current') === 'page' || b.classList.contains('on'))),
      label,
      { timeout: 10000 },
    );
  }
  await page.waitForTimeout(350);
}

export const waitIdle = (page, timeout = 120000, label = 'équipe au repos') =>
  waitForState(page, () => window.__beatcrew && !window.__beatcrew.useStore.getState().busy, { timeout, label });

export const waitSessionReady = (page, timeout = 30000) =>
  page.waitForFunction(() => window.__beatcrew?.useStore.getState().sessionReady, null, { timeout, polling: 100 });

/**
 * Annotation GitHub Actions : visible sur la page du run sans connexion,
 * contrairement aux logs (run #10 illisible de l'extérieur). Hors CI,
 * simple ligne de log.
 */
export function annotate(scope, msg) {
  const clean = String(msg).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A').slice(0, 4000);
  if (process.env.GITHUB_ACTIONS) console.log(`::error title=${scope}::${clean}`);
  else console.log(`[${scope}] ${msg}`);
}

/** Instantané d'état pour diagnostiquer un timeout sans les logs CI. */
export async function stateSnapshot(page) {
  return page.evaluate(() => {
    const st = window.__beatcrew?.useStore.getState();
    if (!st) return { beatcrew: false };
    return {
      sessionReady: st.sessionReady,
      busy: st.busy,
      busyLabel: st.busyLabel ?? null,
      autoCrew: st.autoCrew,
      project: st.project?.name,
      tracks: st.project?.tracks?.length,
      logTail: st.log.slice(-5).map((e) => `${e.agent}/${e.kind}: ${e.text.slice(0, 120)}`),
    };
  }).catch((e) => ({ snapshotError: String(e).slice(0, 200) }));
}

/**
 * Attente bornée sur un état réel, avec diagnostic : en cas de timeout,
 * l'erreur porte l'instantané (statut crew, busy, fin du fil) au lieu
 * d'un « Timeout 120000ms exceeded » muet.
 */
export async function waitForState(page, predicate, { timeout = 90000, label = 'état attendu' } = {}) {
  const started = Date.now();
  try {
    await page.waitForFunction(predicate, null, { timeout, polling: 250 });
    console.log(`     (${label} : ${((Date.now() - started) / 1000).toFixed(1)} s)`);
  } catch {
    const snap = await stateSnapshot(page);
    throw new Error(`${label} non atteint en ${timeout / 1000} s — état : ${JSON.stringify(snap)}`);
  }
}

/**
 * Crew autonome du boot : attendre son statut TERMINAL (current/ready =
 * morceau créé, error/off = échec explicite), jamais un délai aveugle.
 * Sans cela, une génération manuelle lancée trop tôt se marche dessus
 * avec la proposition autonome (busy, toasts, DOM qui bouge pendant axe).
 */
export const waitAutoCrew = (page, label = 'crew autonome du boot', timeout = 90000) =>
  waitForState(
    page,
    () => ['current', 'ready', 'error', 'off'].includes(window.__beatcrew?.useStore.getState().autoCrew.status),
    { timeout, label },
  );
