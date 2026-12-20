// Audit vécu inf17 : premier lancement frais (aucun onboarding
// pré-posé), mobile + desktop, pendant la création autonome.
// Vérifie les deux restes inf16 : transport desktop sans faux
// « 140 BPM » à côté de « Aucun morceau », et état de création dit
// une seule fois en détail (bannière) au lieu de la triple copie.
// Chromium local, pas un Xiaomi. Sort en échec si un reste revient.
// Usage : vite build, puis
//   E2E_ROUTE=1 PLAYWRIGHT_CHROMIUM_PATH=<chromium> node scripts/eval/inf17-audit.mjs
import { join } from 'node:path';
import { chromium, devices, launchOpts, serve, shots, openUnified } from '../../e2e/lib.mjs';

const { server, url } = await serve();
const browser = await chromium.launch(launchOpts({ args: ['--autoplay-policy=no-user-gesture-required'] }));
let failures = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

async function snapshot(page, label) {
  const data = await page.evaluate(() => {
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
    };
    const q = (sel) => [...document.querySelectorAll(sel)].filter(vis)
      .map((el) => el.innerText.replace(/\s+/g, ' ').trim());
    return {
      banner: q('.auto-crew-banner'),
      header: q('.daw-project-head'),
      player: q('.pb-player'),
      crewStatus: q('.daw-crew-status'),
      transport: q('.unified-transport-mini'),
      bpmInputs: [...document.querySelectorAll('.unified-transport-bpm input')]
        .filter(vis).map((i) => i.value),
      tabs: q('.unified-bottom-nav button, .unified-nav > .unified-rail-group > button'),
      buttons: [...document.querySelectorAll('button')].filter(vis).length,
    };
  });
  console.log(`\n=== ${label} ===\n${JSON.stringify(data, null, 1)}`);
  return data;
}

for (const [label, opts] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['mobile', { ...devices['Pixel 7'] }]]) {
  const { context, page, errors } = await openUnified(browser, url, opts, { onboarded: false });
  await page.waitForTimeout(2500);
  const d = await snapshot(page, `${label} création en cours`);
  await page.screenshot({ path: join(shots, `inf17-${label}-creation.png`) });
  const ecran = [...d.banner, ...d.header, ...d.player, ...d.crewStatus, ...d.transport].join(' ');
  const count = (needle) => ecran.split(needle).length - 1;
  // Reste 1 : pas de tempo d'un morceau inexistant.
  check(`${label} aucun BPM affiché à vide`, d.bpmInputs.length === 0, JSON.stringify(d.bpmInputs));
  check(`${label} transport sans 140/Pattern/Tap/Métronome à vide`,
    !/140|Pattern|Tap|Métronome/.test(d.transport.join(' ')), d.transport.join(' '));
  // Reste 2 : détail de création une seule fois (bannière), pas de
  // bouton Créer pendant que la crew crée déjà.
  check(`${label} détail création ×1`, count('La crew crée un morceau toute seule') === 1);
  check(`${label} busyLabel non recopié`, count('La crew crée un morceau pour toi') === 0);
  check(`${label} pas de « lance-la maintenant »`, !ecran.includes('lance-la maintenant'));
  check(`${label} pas de bouton Créer pendant la création`,
    !d.player.join(' ').includes('Créer un morceau'), d.player.join(' '));
  check(`${label} lecteur dit la conséquence`,
    d.player.join(' ').includes('apparaîtra ici dès que la crew'));
  check(`${label} 5 onglets`, d.tabs.length === 5, d.tabs.join(' | '));
  console.log(`${label} erreurs console/page :`, [...new Set(errors)].slice(0, 5));
  await context.close();
}
await browser.close();
server.close();
if (failures) { console.error(`\n${failures} échec(s) audit inf17`); process.exit(1); }
console.log('\nAudit inf17 : aucun reste inf16 à l’écran.');
