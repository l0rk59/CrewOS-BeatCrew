// Audit vécu inf18 : premier lancement frais (aucun onboarding
// pré-posé), mobile + desktop, pendant la création autonome.
// Vérifie les défauts prouvés à l'audit inf18 et corrigés à la cause :
// onboarding qui propose de créer/capturer alors que la crew crée
// déjà et dit d'écouter « depuis la bannière », « + Idée express » en
// double desktop, alerte stockage en jargon brut, récents en faux
// vide pendant la création, Créer avec double Arrêter + retouches
// avant tout morceau + cours « de ce morceau » avant le morceau,
// bannière de création sans repère de temps.
// Chromium local, pas un Xiaomi. Sort en échec si un défaut revient.
// Usage : vite build, puis
//   E2E_ROUTE=1 PLAYWRIGHT_CHROMIUM_PATH=<chromium> node scripts/eval/inf18-audit.mjs
import { join } from 'node:path';
import { chromium, devices, launchOpts, serve, shots, openUnified } from '../../e2e/lib.mjs';

const { server, url } = await serve();
const browser = await chromium.launch(launchOpts({ args: ['--autoplay-policy=no-user-gesture-required'] }));
let failures = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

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

for (const [label, opts] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['mobile', { ...devices['Pixel 7'] }]]) {
  const { context, page, errors } = await openUnified(browser, url, opts, { onboarded: false });
  await page.waitForTimeout(6500); // laisser le compteur d'attente apparaître
  const home = await visible(page);
  await page.screenshot({ path: join(shots, `inf18-${label}-accueil.png`) });
  const working = home.text.includes('La crew crée un morceau toute seule');
  console.log(`\n=== ${label} accueil (création en cours : ${working}) ===`);
  check(`${label} aucun jargon stockage à l'écran`,
    !/IndexedDB|localStorage|mode dégradé|quota limité/.test(home.text));
  check(`${label} « + Idée express » une seule fois`,
    home.btns.filter((b) => b === '+ Idée express').length === 1,
    JSON.stringify(home.btns.filter((b) => b.includes('Idée'))));
  check(`${label} onboarding écoute dans le lecteur, pas la bannière`,
    !home.text.includes('depuis la bannière'));
  if (working) {
    check(`${label} onboarding sans « Créer mon premier morceau » pendant la création`,
      !home.btns.includes('Créer mon premier morceau'));
    check(`${label} onboarding sans « Capturer une idée » doublon`,
      !home.btns.includes('Capturer une idée'));
    check(`${label} onboarding garde « J'ai compris »`,
      home.btns.includes('J’ai compris'));
    check(`${label} récents pas en faux vide pendant la création`,
      !home.text.includes('Aucun morceau sauvegardé pour l’instant'));
    check(`${label} bannière dit le temps d'attente réel`,
      /depuis \d+ s|depuis \d+ min/.test(home.text));
  }
  // Onglet Créer pendant la création.
  const tab = page.locator('.unified-bottom-nav button:visible, .unified-nav > .unified-rail-group > button:visible', { hasText: 'Créer' }).first();
  await tab.click();
  await page.waitForTimeout(1500);
  const creer = await visible(page);
  await page.screenshot({ path: join(shots, `inf18-${label}-creer.png`) });
  console.log(`=== ${label} Créer ===`);
  if (creer.text.includes('Arrêter l’équipe')) {
    check(`${label} Créer un seul bouton Arrêter`,
      creer.btns.filter((b) => b.startsWith('Arrêter')).length === 1,
      JSON.stringify(creer.btns.filter((b) => b.startsWith('Arrêter'))));
    check(`${label} Créer hint conscient de la création`,
      !creer.text.includes('lance ou pilote'));
  }
  check(`${label} pas de retouches avant le premier morceau`,
    !creer.btns.includes('Nouvelle batterie') || !creer.text.includes('Aucun morceau'),
    JSON.stringify(creer.btns.filter((b) => b.includes('Nouvelle'))));
  check(`${label} cours pas « de ce morceau » avant le morceau`,
    !creer.text.includes('journal réel de ce morceau') || !creer.text.includes('Aucun morceau'));
  console.log(`${label} erreurs console/page :`, [...new Set(errors)].slice(0, 5));
  await context.close();
}
await browser.close();
server.close();
if (failures) { console.error(`\n${failures} échec(s) audit inf18`); process.exit(1); }
console.log('\nAudit inf18 : aucun défaut corrigé revenu à l’écran.');
