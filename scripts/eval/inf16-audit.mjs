// Audit vécu inf16 : premier lancement frais (aucun onboarding
// pré-posé), mobile + desktop, 5 onglets, bannières, chiffres
// affichés, erreurs console/page. Chromium local, pas un Xiaomi.
import { join } from 'node:path';
import { chromium, devices, launchOpts, serve, shots, openUnified } from '../../e2e/lib.mjs';

const { server, url } = await serve();
const browser = await chromium.launch(launchOpts({ args: ['--autoplay-policy=no-user-gesture-required'] }));

async function snapshot(page, label) {
  const data = await page.evaluate(() => {
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
    };
    const text = document.body.innerText;
    const anomalies = [];
    for (const pat of ['NaN', 'undefined', '[object', 'Infinity', 'Failed to fetch', 'TypeError', 'Cannot read', 'null %', '— %']) {
      if (text.includes(pat)) anomalies.push(pat);
    }
    const banners = [...document.querySelectorAll('[class*="banner"], [role="alert"], [role="status"]')]
      .filter(vis).map((el) => el.innerText.replace(/\s+/g, ' ').slice(0, 160));
    const tabs = [...document.querySelectorAll('.unified-bottom-nav button, .unified-nav > .unified-rail-group > button')]
      .filter(vis).map((el) => el.innerText.replace(/\s+/g, ' ').trim());
    return {
      title: document.title,
      h1: document.querySelector('h1')?.innerText ?? '',
      buttons: [...document.querySelectorAll('button')].filter(vis).length,
      tabs, banners: [...new Set(banners)], anomalies,
      textHead: text.replace(/\n{2,}/g, '\n').slice(0, 1200),
    };
  });
  console.log(`\n=== ${label} ===`);
  console.log(JSON.stringify(data, null, 1));
  return data;
}

for (const [label, opts] of [['mobile', { ...devices['Pixel 7'] }], ['desktop', { viewport: { width: 1440, height: 900 } }]]) {
  const t0 = Date.now();
  // onboarded:false = premier lancement réel de Lorenzo.
  const { context, page, errors } = await openUnified(browser, url, opts, { onboarded: false });
  console.log(`\n##### ${label} premier lancement frais, coquille en ${Date.now() - t0} ms`);
  await page.waitForTimeout(3000);
  await snapshot(page, `${label} t+3s`);
  await page.screenshot({ path: join(shots, `inf16-${label}-premier.png`) });
  // Laisser la crew autonome travailler un peu, observer l'état dit.
  await page.waitForTimeout(20000);
  await snapshot(page, `${label} t+23s`);
  await page.screenshot({ path: join(shots, `inf16-${label}-crew.png`) });
  for (const tab of ['Créer', 'Studio', 'Bibliothèque', 'Plus', 'Écouter']) {
    const btn = page.locator('.unified-bottom-nav button:visible, .unified-nav > .unified-rail-group > button:visible', { hasText: tab }).first();
    if (await btn.isVisible().catch(() => false)) {
      await btn.click().catch(() => {});
      await page.waitForTimeout(1500);
      await snapshot(page, `${label} onglet ${tab}`);
      await page.screenshot({ path: join(shots, `inf16-${label}-${tab}.png`) });
    } else {
      console.log(`onglet ${tab} introuvable (${label})`);
    }
  }
  console.log(`\n--- erreurs ${label} (${errors.length}) ---`);
  for (const e of [...new Set(errors)].slice(0, 20)) console.log(e.slice(0, 300));
  await context.close();
}
await browser.close();
server.close();
