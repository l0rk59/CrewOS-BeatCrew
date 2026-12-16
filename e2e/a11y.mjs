// Accessibility check (axe-core, WCAG 2.2 A and AA plus best practices) of every
// screen, on a computer and on a phone, and every pointer target at least
// 24 x 24 CSS pixels (WCAG 2.5.8). Fails when anything is found.
//
// Audit X1 hardening:
// - axe "incomplete" results are reported, never silently dropped, and an
//   incomplete colour-contrast result fails the run: gradients land there,
//   which is how a 3.69:1 primary button once read as "0 problème". The
//   three shipped gradients (primary, accent, pads) are the exception:
//   axe cannot measure any gradient, conforming or not, so their ratios are
//   computed and asserted in tests/accessibility.test.ts instead, and the
//   harness reports them as verified-by-calculation. Any other incomplete
//   contrast node fails. Other incomplete rules are printed to judge.
// - non-interactive elements styled as clickable (cursor: pointer on a
//   div/span/canvas outside any button/link/label) fail: that is how the
//   mixer strip, sampler library, sections, track heads and toasts hid
//   from the target-size check when they were clickable divs.
// - two open states are checked too: a toast on the agents screen and a
//   chosen note (keyboard-created) in the piano roll.
// - axe is served same-origin by this harness, so the app CSP stays on
//   (no bypassCSP): the check runs under the shipped policy.
// usage: VITE_BEATCREW_E2E=1 npm run build && node e2e/a11y.mjs [dist dir]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const axeSource = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8');
const root = process.argv[2] ?? new URL('../dist', import.meta.url).pathname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  const raw = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (raw === '/__axe.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    res.end(axeSource);
    return;
  }
  const path = raw === '/' ? '/index.html' : raw;
  try { const body = await readFile(join(root, path)); res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }); res.end(body); } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch();
const VIEWS = ['agents', 'sequencer', 'pianoroll', 'pads', 'sampler', 'mixer', 'song', 'project', 'crewos', 'settings'];
const summary = {};

async function checkScreen(page, label) {
  const r = await page.evaluate(async () => {
    const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } });
    // targets under 24 x 24 CSS px (WCAG 2.5.8), visible ones
    const small = [];
    for (const el of document.querySelectorAll('button, a, input, select, textarea, summary, [role=button], [tabindex]')) {
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) continue;
      if (b.width < 24 || b.height < 24) small.push(`${el.tagName.toLowerCase()}.${(el.className || '').toString().split(' ')[0]} ${Math.round(b.width)}x${Math.round(b.height)} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 18)}"`);
    }
    // clickable-looking but not interactive (audit X1): a pointer cursor on
    // a plain element outside any real control means a mouse-only action
    const clickables = [];
    for (const el of document.querySelectorAll('div, span, canvas, svg')) {
      if (el.closest('button, a, label, summary, [role=button]')) continue;
      if (getComputedStyle(el).cursor !== 'pointer') continue;
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) continue;
      clickables.push(`${el.tagName.toLowerCase()}.${(el.className || '').toString().split(' ')[0]} "${(el.textContent || '').trim().slice(0, 18)}"`);
    }
    const map = (x) => ({ id: x.id, impact: x.impact, n: x.nodes.length, help: x.help, sample: x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ') });
    // incomplete contrast: known gradients are verified by calculation in
    // the unit tests; anything else is an unmeasured contrast and fails
    let contrastKnown = 0;
    const contrastUnknown = [];
    for (const rule of res.incomplete.filter((x) => x.id === 'color-contrast')) {
      for (const node of rule.nodes) {
        let el = null;
        try { el = document.querySelector(node.target.join(' ')); } catch { /* sélecteur axe non rejouable */ }
        if (el && el.closest('.btn.primary, .btn.accent, .pad')) contrastKnown++;
        else contrastUnknown.push(node.target.join(' '));
      }
    }
    return {
      contrastKnown,
      contrastUnknown: contrastUnknown.slice(0, 6),
      contrastUnknownCount: contrastUnknown.length,
      violations: res.violations.map(map),
      incomplete: res.incomplete.map(map),
      small: [...new Set(small)].slice(0, 12),
      smallCount: small.length,
      clickables: [...new Set(clickables)].slice(0, 12),
      clickableCount: clickables.length,
    };
  });
  summary[label] = r;
  console.log(`\n== ${label}: ${r.violations.length} règles en échec, ${r.smallCount} cibles < 24 px, ${r.clickableCount} zone(s) cliquable(s) non interactive(s), ${r.incomplete.length} règle(s) incomplete`);
  for (const x of r.violations) console.log(`  [${x.impact}] ${x.id} ×${x.n} — ${x.help} — ${x.sample.slice(0, 140)}`);
  if (r.small.length) console.log('  petites cibles :', r.small.slice(0, 6).join(' ; '));
  if (r.clickables.length) console.log('  cliquables non interactifs :', r.clickables.slice(0, 6).join(' ; '));
  for (const x of r.incomplete) console.log(`  [incomplete] ${x.id} ×${x.n} — ${x.help} — ${x.sample.slice(0, 140)}`);
  if (r.contrastKnown) console.log(`  contraste incomplete sur dégradé connu ×${r.contrastKnown} : ratio vérifié par calcul (tests/accessibility.test.ts)`);
  if (r.contrastUnknownCount) console.log(`  [ÉCHEC] contraste incomplete non vérifié ×${r.contrastUnknownCount} : ${r.contrastUnknown.join(' | ').slice(0, 200)}`);
}

for (const [label, opts] of [['desktop', { viewport: { width: 1280, height: 860 } }], ['phone', { ...devices['Pixel 7'] }]]) {
  const page = await browser.newPage(opts);
  await page.goto(url);
  await page.waitForSelector('.app');
  await page.evaluate(() => window.__beatcrew.generateBeat({ genre: 'trap', mood: '', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 3 }, false));
  await page.waitForFunction(() => !window.__beatcrew.useStore.getState().busy, null, { timeout: 120000 });
  await page.addScriptTag({ url: `${url}__axe.js` });
  for (const v of VIEWS) {
    await page.evaluate((view) => window.__beatcrew.useStore.getState().setView(view), v);
    await page.waitForTimeout(400);
    await checkScreen(page, `${label}:${v}`);
    if (v === 'agents') {
      // état ouvert : un toast affiché (bouton de fermeture compris)
      // toast d'erreur : 7 s avant disparition, le temps du contrôle axe
      await page.evaluate(() => window.__beatcrew.useStore.getState().toast('Message de contrôle accessibilité', 'error'));
      await page.waitForSelector('.toast');
      await checkScreen(page, `${label}:agents+toast`);
      await page.evaluate(() => {
        const st = window.__beatcrew.useStore.getState();
        for (const t of st.toasts) st.dismissToast(t.id);
      });
    }
    if (v === 'pianoroll') {
      // état ouvert : note créée/choisie au clavier, barre d'outils visible
      await page.locator('.roll-scroll').focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('.note-tools');
      await checkScreen(page, `${label}:pianoroll+note`);
    }
  }
  await page.close();
}
await browser.close();
server.close();
const bad = Object.entries(summary).filter(([, r]) =>
  r.violations.length || r.smallCount || r.clickableCount || r.contrastUnknownCount);
const incompleteTotal = Object.values(summary).reduce((a, r) => a + r.incomplete.length, 0);
if (bad.length) {
  console.log(`\nÉchec : ${bad.map(([k]) => k).join(', ')}`);
  process.exit(1);
}
console.log(`\nAccessibilité : aucun échec axe, aucune petite cible, aucun cliquable non interactif, aucun contraste non vérifié sur les ${Object.keys(summary).length} écrans/états. ${incompleteTotal} résultat(s) incomplete rapporté(s) ci-dessus : à juger à l'œil, axe ne couvre qu'une partie des critères.`);
