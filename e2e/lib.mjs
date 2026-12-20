// Harnais E2E partagé de l'application FUSIONNÉE (shell unifié).
// L'ancien shell BeatCrew (.app/.nav) n'existe plus en mode embarqué :
// Refonte A : 5 onglets, rail PC / bottom nav mobile + listes groupées (.tab-list).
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

/**
 * Chromium sandboxé sans accès localhost (E2E_ROUTE=1, local seulement) :
 * servir dist/ par interception de routes. Inerte en CI, où le serveur
 * HTTP local répond normalement. Exporté pour les contextes créés hors
 * openUnified (premier lancement inf19 dans a11y.mjs) : sans lui, ces
 * états n'étaient mesurables dans aucun environnement local sandboxé.
 */
export async function installRoute(context, extra = {}) {
  if (process.env.E2E_ROUTE !== '1') return;
  await context.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    // Externe ≠ fichier dist absent (audit inf20) : la vérification de
    // mise à jour au boot fetch la LISTE des releases GitHub, qui répond
    // 200 [] sans release publiée en vrai réseau. Servie comme un chemin
    // dist introuvable, elle partait en 404 console pour un état normal.
    if (u.hostname === 'api.github.com' && /^\/repos\/[^/]+\/[^/]+\/releases$/.test(u.pathname)) {
      await route.fulfill({
        status: 200, contentType: 'application/json', body: '[]',
        headers: { 'access-control-allow-origin': '*' },
      });
      return;
    }
    if (extra[u.pathname]) { await route.fulfill({ body: extra[u.pathname], contentType: 'text/javascript' }); return; }
    const path = u.pathname === '/' ? '/index.html' : u.pathname;
    try {
      const body = await readFile(join(root, path));
      await route.fulfill({ body, contentType: TYPES[extname(path)] ?? 'application/octet-stream' });
    } catch { await route.fulfill({ status: 404, body: '' }); }
  });
}

export async function openUnified(browser, url, ctxOpts = {}, { onboarded = true, extra = {}, crewDone = false } = {}) {
  const context = await browser.newContext(ctxOpts);
  if (onboarded) {
    await context.addInitScript((crewDone) => {
      try {
        localStorage.setItem('crewos-beatcrew-onboarding-v1', 'done');
        // État initial déterministe, une seule fois par onglet : la crew
        // autonome doit créer à cette ouverture (pas de record « déjà
        // aujourd'hui » hérité), avec les réglages par défaut. Le garde
        // sessionStorage évite de re-déclencher une création au reload
        // du parcours (même onglet), qui fausserait la persistance.
        // crewDone (inf22, harnais a11y seulement) : record « déjà créé
        // aujourd'hui » — la création réelle reste prouvée par e2e:core,
        // le harnais a11y simule l'état post-création dans le store au
        // lieu d'attendre 2 générations réelles par largeur (>600 s VM,
        // timeout CI partagé core+a11y).
        if (!sessionStorage.getItem('e2e-fresh-boot')) {
          sessionStorage.setItem('e2e-fresh-boot', '1');
          if (crewDone) {
            localStorage.setItem('beatcrew.auto-crew.v1',
              JSON.stringify({ lastRunAt: Date.now(), proposalId: null, proposalName: null }));
          } else {
            localStorage.removeItem('beatcrew.auto-crew.v1');
          }
          localStorage.removeItem('beatcrew.settings');
        }
      } catch { /* ignore */ }
    }, crewDone);
  }
  await installRoute(context, extra);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  // URL source incluse : un « Failed to load resource: 404 » muet a coûté
  // un diagnostic entier (run #23, releases/latest au boot).
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()} @ ${m.location()?.url || '(sans url)'}`);
  });
  await page.goto(url);
  await page.waitForSelector('.unified-shell', { timeout: 30000 });
  return { context, page, errors };
}

/** Anciennes destinations -> onglets refonte A. */
const TAB_OF = {
  Accueil: 'Écouter', Agents: 'Créer', Idées: 'Créer', Studio: 'Studio',
  'Mix et effets': 'Studio', Bibliothèque: 'Bibliothèque',
  'Spotify et ressources': 'Bibliothèque', 'Sorties et droits': 'Plus',
  'Modèles et appareils': 'Plus', Réglages: 'Plus',
  Écouter: 'Écouter', Créer: 'Créer', Plus: 'Plus',
};
const SUB_ALIASES = {
  'Agents BeatCrew': 'Créer avec la crew',
  'Mixeur BeatCrew': 'Mixeur',
  'Projet BeatCrew': 'Projet et exports',
  'Réglages BeatCrew': "Réglages de l’app",
  RightsLedger: 'Droits et licences',
  Hub: 'Vue d’ensemble',
  SampleVault: 'Samples',
  'Voice Sample Lab': 'Voix et tags',
  'Plugins internes': 'Effets internes',
  'ModelLab / THE Brain': 'Cerveau et modèles',
  'Studio OS BeatCrew': 'Studio autonome',
};

/**
 * Navigation refonte A par libellés visibles : onglet (rail PC ou
 * bottom nav mobile), puis ligne de la liste groupée / du rail déplié.
 * Arrivée vérifiée par le titre d'en-tête.
 */
export async function goUnified(page, destination, sub) {
  const tab = TAB_OF[destination] ?? destination;
  const railBtn = page.locator('.unified-nav > .unified-rail-group > button:visible', { hasText: tab }).first();
  const bottomBtn = page.locator('.unified-bottom-nav button:visible', { hasText: tab }).first();
  const tabBtn = (await railBtn.isVisible().catch(() => false)) ? railBtn : bottomBtn;
  await tabBtn.click();
  await page.waitForTimeout(250);
  if (sub) {
    const label = SUB_ALIASES[sub] ?? sub;
    const row = page.locator('.tab-list button:visible, .unified-subnav-rail button:visible', { hasText: label }).first();
    // Attendre la ligne sans re-taper à l'aveugle : la liste groupée est un
    // chunk paresseux, son absence à 250 ms peut être un simple chargement
    // (fallback « Chargement de la liste… ») — re-taper alors refermait la
    // liste et la ligne n'apparaissait jamais (timeout 30 s mobile, run
    // #21 « Vue d'ensemble »). Re-tap seulement si aucune liste ni
    // chargement en cours : onglet à écran d'accueil (Écouter/Créer).
    let retapped = false;
    const deadline = Date.now() + 15000;
    for (;;) {
      if (await row.isVisible().catch(() => false)) break;
      const state = await page.evaluate(() => ({
        list: Boolean(document.querySelector('.tab-list')),
        loading: [...document.querySelectorAll('.unified-state')].some((e) => e.textContent.includes('Chargement')),
      })).catch(() => ({ list: false, loading: false }));
      if (!state.list && !state.loading && !retapped) {
        retapped = true;
        await tabBtn.click();
      }
      if (Date.now() > deadline) break; // row.click() produira l'erreur nommée
      await page.waitForTimeout(200);
    }
    await row.click();
    await page.waitForFunction(
      (text) => document.querySelector('.unified-brand-text strong')?.textContent?.includes(text)
        || [...document.querySelectorAll('.tab-list button, .unified-subnav-rail button')]
          .some((b) => b.textContent.includes(text) && b.getAttribute('aria-current') === 'page'),
      label,
      { timeout: 10000 },
    );
  }
  await page.waitForTimeout(350);
}

/**
 * Genre imposé = option avancée depuis « libre par défaut » : les boutons
 * button.genre vivent dans un <details> fermé (AgentsView
 * .cv-advanced-genre), waitForSelector visible expirait à 30 s (run #21
 * desktop). Parcours réel : ouvrir le summary, puis les mêmes clics.
 */
export async function openAdvancedGenre(page) {
  const summary = page.locator('details.cv-advanced-genre > summary').first();
  await summary.waitFor({ state: 'visible', timeout: 30000 });
  const open = await page.evaluate(() => document.querySelector('details.cv-advanced-genre')?.open ?? false);
  if (!open) await summary.click();
  await page.waitForSelector('button.genre', { timeout: 30000 });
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
