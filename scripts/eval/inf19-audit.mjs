// Audit vécu inf19 : premier lancement frais (aucun onboarding
// pré-posé), mobile + desktop, pendant la création autonome.
// Vérifie les défauts prouvés à l'audit inf19 et corrigés à la cause :
// desktop Studio/Bibliothèque/Plus en double (rail + liste) et
// onglets sous le pli, rail Créer masquant les autres onglets,
// brief mobile en deux colonnes étroites, jargon d'en-tête et de
// navigation, pluriels « (s) », suggestion d'avis avant le morceau,
// carte accueil rétrécie. Chromium local, pas un Xiaomi : la
// création n'y finit pas en temps raisonnable sous CPU partagé,
// garder/retoucher/jeter n'est donc pas éprouvé ici (dit au rapport).
// Sort en échec si un défaut revient.
// Usage : vite build, puis
//   E2E_ROUTE=1 PLAYWRIGHT_CHROMIUM_PATH=<chromium> node scripts/eval/inf19-audit.mjs
import { join } from 'node:path';
import { chromium, devices, launchOpts, serve, shots, openUnified } from '../../e2e/lib.mjs';

const { server, url } = await serve();
const browser = await chromium.launch(launchOpts({ args: ['--autoplay-policy=no-user-gesture-required'] }));
let failures = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};
const JARGON = /Local-first|slices|timestretch|splits et clearance|deep links|AES-GCM|runtime et cluster|Bundle DAW|checklist|stats CSV|DSP vinyle|patterns MIDI|leçon\(s\)|morceau\(x\)|Exporter \(\.md\)/;

async function visible(page) {
  return page.evaluate(() => {
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
    };
    const btns = [...document.querySelectorAll('button')].filter(vis)
      .map((b) => (b.innerText || b.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' '));
    return { text: document.body.innerText, btns };
  });
}
const tabBtn = (page, name) => page
  .locator('.unified-bottom-nav button:visible, .unified-nav > .unified-rail-group > button:visible', { hasText: name }).first();

// --- Desktop ---
{
  const { context, page, errors } = await openUnified(browser, url,
    { viewport: { width: 1440, height: 900 } }, { onboarded: false });
  await page.waitForTimeout(2500);
  const home = await visible(page);
  await page.screenshot({ path: join(shots, 'inf19-desktop-accueil.png') });
  check('desktop accueil sans jargon d’en-tête', !JARGON.test(home.text));
  check('desktop accueil dit « Sur ton appareil »', home.text.includes('Sur ton appareil'));
  const fold = await page.evaluate(() => {
    const d = document.querySelector('.daw-home > details');
    const s = document.querySelector('.daw-home > section');
    return d && s ? { details: d.getBoundingClientRect().width, section: s.getBoundingClientRect().width } : null;
  });
  check('desktop carte « Appris de toi » pleine largeur',
    !!fold && Math.abs(fold.details - fold.section) < 2, JSON.stringify(fold));

  for (const tab of ['Studio', 'Bibliothèque', 'Plus']) {
    await tabBtn(page, tab).click();
    await page.waitForTimeout(1000);
    const d = await visible(page);
    await page.screenshot({ path: join(shots, `inf19-desktop-${tab}.png`) });
    // Chaque destination une seule fois : les libellés de liste ne
    // doivent pas réapparaître dans le rail.
    const rows = await page.evaluate(() => [...document.querySelectorAll('.tab-list .tab-row-label')]
      .map((e) => e.textContent.trim()));
    const rail = await page.evaluate(() => [...document.querySelectorAll('.unified-subnav-rail .unified-sub-label')]
      .map((e) => e.textContent.trim()));
    check(`desktop ${tab} destinations une seule fois`, rail.length === 0 && rows.length > 0,
      `liste=${rows.length} rail=${rail.length}`);
    check(`desktop ${tab} sans jargon de navigation`, !JARGON.test(d.text));
    const tabsVisible = await page.evaluate(() => [...document.querySelectorAll('.unified-nav > .unified-rail-group > button')]
      .every((b) => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));
    check(`desktop ${tab} 5 onglets visibles sans scroller le rail`, tabsVisible);
  }

  await tabBtn(page, 'Créer').click();
  await page.waitForTimeout(1500);
  const creer = await visible(page);
  await page.screenshot({ path: join(shots, 'inf19-desktop-creer.png') });
  const tabsVisible = await page.evaluate(() => [...document.querySelectorAll('.unified-nav > .unified-rail-group > button')]
    .every((b) => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));
  check('desktop Créer 5 onglets visibles (sous-nav bornée)', tabsVisible);
  check('desktop Créer sans pluriels « (s) » ni export jargon', !JARGON.test(creer.text));
  console.log('desktop erreurs console/page :', [...new Set(errors)].slice(0, 5));
  await context.close();
}

// --- Mobile ---
{
  const { context, page, errors } = await openUnified(browser, url,
    { ...devices['Pixel 7'] }, { onboarded: false });
  await page.waitForTimeout(2500);
  const home = await visible(page);
  check('mobile accueil sans jargon', !JARGON.test(home.text));
  await tabBtn(page, 'Créer').click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(shots, 'inf19-mobile-creer.png') });
  const head = await page.evaluate(() => {
    const ps = [...document.querySelectorAll('.cv-brief-head p')];
    if (ps.length < 2) return null;
    const [a, b] = ps.map((p) => p.getBoundingClientRect());
    return { stacked: b.top >= a.bottom - 1, widths: [Math.round(a.width), Math.round(b.width)] };
  });
  check('mobile brief intro/hint empilés, pleine largeur',
    !!head && head.stacked && head.widths.every((w) => w > 300), JSON.stringify(head));
  const creer = await visible(page);
  check('mobile Créer sans pluriels « (s) » ni export jargon', !JARGON.test(creer.text));
  check('mobile discussion sans avis avant le morceau',
    !creer.btns.includes('Que penses-tu du morceau ?')
      || !creer.text.includes('Aucun morceau'),
    JSON.stringify(creer.btns.filter((b) => b.includes('penses') || b.includes('Surprends'))));
  for (const tab of ['Studio', 'Bibliothèque', 'Plus']) {
    await tabBtn(page, tab).click();
    await page.waitForTimeout(800);
    const d = await visible(page);
    check(`mobile ${tab} sans jargon de navigation`, !JARGON.test(d.text));
  }
  console.log('mobile erreurs console/page :', [...new Set(errors)].slice(0, 5));
  await context.close();
}
await browser.close();
server.close();
if (failures) { console.error(`\n${failures} échec(s) audit inf19`); process.exit(1); }
console.log('\nAudit inf19 : aucun défaut corrigé revenu à l’écran.');
