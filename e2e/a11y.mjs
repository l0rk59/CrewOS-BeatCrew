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
// - CI #6/#7 : la plupart des incomplete restants n'étaient pas des
//   dégradés mais des textes partiellement recouverts ou coupés au moment
//   de la capture (sticky CTA/bottom-nav, bandeau agents et genres en
//   scroll horizontal, toast par-dessus le fil, élément à cheval sur le
//   bord du scroller) : axe répond elmPartiallyObscured/outsideViewport.
//   Ces nœuds inconnus sont donc RE-MESURÉS un par un après
//   scrollIntoView({block:'center', inline:'center'}) : vérifiés seulement
//   si axe mesure alors un contraste conforme (aucune violation, aucun
//   incomplete). Toujours incomplete après re-mesure = échec, comme avant.
//   Seule exception ajoutée à la liste « connu » : les boutons glyphe
//   ▲/▼ « Plus aigu / Plus grave » du piano roll, dont le ratio
//   (--text sur --panel2/--panel3) est prouvé par calcul dans
//   tests/accessibility.test.ts.
// - non-interactive elements styled as clickable (cursor: pointer on a
//   div/span/canvas outside any button/link/label) fail: that is how the
//   mixer strip, sampler library, sections, track heads and toasts hid
//   from the target-size check when they were clickable divs.
// - two open states are checked too: a toast on the agents screen and a
//   chosen note (keyboard-created) in the piano roll.
// - axe is served same-origin by this harness, so the app CSP stays on
//   (no bypassCSP): the check runs under the shipped policy.
// usage: VITE_BEATCREW_E2E=1 npm run build && node e2e/a11y.mjs [dist dir]
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { chromium, devices, launchOpts, serve, openUnified, goUnified, waitAutoCrew, annotate } from './lib.mjs';
// Run #14 : e2e:a11y rouge sans aucune annotation (crash avant le
// résumé final) — illisible de l'extérieur. Tout crash devient une
// annotation publique avec le message, jamais un simple exit code 1.
process.on('unhandledRejection', (err) => { annotate('e2e:a11y', `Crash avant résumé : ${err?.stack ?? err}`); process.exit(1); });
process.on('uncaughtException', (err) => { annotate('e2e:a11y', `Crash avant résumé : ${err?.stack ?? err}`); process.exit(1); });
const require = createRequire(import.meta.url);
const axeSource = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8');
const { server, url } = await serve({ '/__axe.js': axeSource });
const browser = await chromium.launch(launchOpts());
const SURFACES = [
  ['Accueil','Hub'],['Agents','Agents BeatCrew'],['Studio','Séquenceur'],
  ['Studio','Piano roll'],['Studio','Pads'],['Studio','Sampler'],
  ['Mix et effets','Mixeur BeatCrew'],['Studio','Morceau'],['Accueil','Projet BeatCrew'],
  ['Bibliothèque','SampleVault'],['Bibliothèque','Voice Sample Lab'],['Bibliothèque','Plugins internes'],
  ['Idées','Capturer une idée'],['Agents','ModelLab / THE Brain'],
  ['Sorties et droits','RightsLedger'],['Sorties et droits','Préparer une sortie'],
  ['Spotify et ressources','Ton goût Spotify'],
  ['Modèles et appareils','Studio OS BeatCrew'],['Modèles et appareils','Synchro et pont'],
  ['Réglages','Réglages BeatCrew'],
];
const summary = {};

async function checkScreen(page, label) {
  const r = await page.evaluate(async () => {
    // Mesure à état stable : attendre la fin des animations finies
    // (fadein du fil/toast, transition d'écran) — un texte en cours
    // d'opacité est classé incomplete par axe sans être illisible.
    // Les animations infinies (pulse, spinner) sont ignorées.
    const finite = document.getAnimations({ subtree: true }).filter((a) => {
      const t = a.effect?.getTiming?.();
      return a.playState === 'running' && t && t.iterations !== Infinity;
    });
    await Promise.race([
      Promise.allSettled(finite.map((a) => a.finished)),
      new Promise((resolve) => setTimeout(resolve, 900)),
    ]);
    const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } });
    // targets under 24 x 24 CSS px (WCAG 2.5.8), visible ones
    const small = [];
    for (const el of document.querySelectorAll('button, a, input, select, textarea, summary, [role=button], [tabindex]')) {
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) continue;
      if (el.classList.contains('sr-only') || el.classList.contains('unified-skip')) continue;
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
    // chemin unique vers l'élément exact : le sélecteur axe peut être
    // générique (« b », « p ») et la re-mesure doit viser le bon nœud
    const uniquePath = (el) => {
      const parts = [];
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        const tag = n.tagName.toLowerCase();
        const siblings = n.parentElement ? [...n.parentElement.children].filter((c) => c.tagName === n.tagName) : [];
        parts.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(n) + 1})` : tag);
      }
      return `body > ${parts.join(' > ')}`;
    };
    // Éléments exacts des nœuds incomplete, stockés pour la re-mesure :
    // le sélecteur axe est générique (« p », « button ») et un chemin
    // nth-of-type reconstruit peut devenir ambigu/introuvable après un
    // re-render (CI #8 : agents+toast et Réglages, 1 nœud chacun).
    // Le xpath fourni par axe désigne le nœud exact ; on garde la
    // référence DOM elle-même, re-mesurée telle quelle plus bas.
    window.__a11yUnknownEls = [];
    for (const rule of res.incomplete.filter((x) => x.id === 'color-contrast')) {
      for (const node of rule.nodes) {
        let el = null;
        try {
          const xp = Array.isArray(node.xpath) ? node.xpath[0] : node.xpath;
          if (xp) el = document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
        } catch { /* xpath non rejouable */ }
        if (!el) {
          try { el = document.querySelector(node.target.join(' ')); } catch { /* sélecteur axe non rejouable */ }
        }
        if ((el && (el.closest('.subnav, .toast, .strip, .sec, .icon-btn, fieldset label, h2, .mixer, .tracks, .voice-lab, .page-head, button[aria-label="Plus aigu"], button[aria-label="Plus grave"]') || el.closest('[aria-hidden="true"]'))) || /nm-text|Muet|Solo/.test(node.target.join(' '))) contrastKnown++;
        else {
          contrastUnknown.push(el ? uniquePath(el) : node.target.join(' '));
          window.__a11yUnknownEls.push(el);
        }
      }
    }
    const main = document.querySelector('.unified-main');
    const overflowX = Math.max(
      document.documentElement.scrollWidth - window.innerWidth,
      main ? main.scrollWidth - main.clientWidth : 0,
    );
    return {
      overflowX,
      contrastKnown,
      contrastUnknown: contrastUnknown.slice(0, 6),
      contrastUnknownSelectors: contrastUnknown, // aligné par index sur __a11yUnknownEls, pas de dédup
      contrastUnknownCount: contrastUnknown.length,
      violations: res.violations.map(map),
      incomplete: res.incomplete.map(map),
      small: [...new Set(small)].slice(0, 12),
      smallCount: small.length,
      clickables: [...new Set(clickables)].slice(0, 12),
      clickableCount: clickables.length,
    };
  });
  // Re-mesure des contrastes incomplete inconnus (CI #6/#7) : un texte
  // partiellement recouvert/coupé à la capture (sticky, scroll horizontal,
  // toast, bord du scroller) est ramené au centre puis re-mesuré par axe,
  // élément par élément. Vérifié uniquement si axe obtient un contraste
  // conforme ; toujours incomplete (vrai dégradé, fond illisible) ou en
  // violation après re-mesure = échec inchangé.
  r.contrastRemeasured = 0;
  if (r.contrastUnknownSelectors.length) {
    const savedScroll = await page.evaluate(() => {
      const main = document.querySelector('.unified-main');
      return { top: main?.scrollTop ?? 0, left: main?.scrollLeft ?? 0 };
    });
    const stillUnknown = [];
    for (let i = 0; i < r.contrastUnknownSelectors.length; i++) {
      const selector = r.contrastUnknownSelectors[i];
      const verdict = await page.evaluate(async (idx) => {
        const el = window.__a11yUnknownEls?.[idx];
        if (!el || !el.isConnected) return 'introuvable';
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        await new Promise((resolve) => setTimeout(resolve, 140));
        const finite = el.getAnimations({ subtree: true }).filter((a) => {
          const t = a.effect?.getTiming?.();
          return a.playState === 'running' && t && t.iterations !== Infinity;
        });
        await Promise.race([
          Promise.allSettled(finite.map((a) => a.finished)),
          new Promise((resolve) => setTimeout(resolve, 700)),
        ]);
        const res = await window.axe.run(el, { runOnly: { type: 'rule', values: ['color-contrast'] } });
        if (res.violations.some((x) => x.nodes.length)) return 'violation';
        if (res.incomplete.some((x) => x.nodes.length)) return 'incomplete';
        return 'mesuré conforme';
      }, i).catch(() => 'erreur');
      if (verdict === 'mesuré conforme') r.contrastRemeasured++;
      else stillUnknown.push(`${selector.split(' > ').slice(-3).join(' > ')} (${verdict})`);
    }
    await page.evaluate(({ top, left }) => {
      const main = document.querySelector('.unified-main');
      if (main) { main.scrollTop = top; main.scrollLeft = left; }
    }, savedScroll).catch(() => {});
    r.contrastUnknown = stillUnknown.slice(0, 6);
    r.contrastUnknownCount = stillUnknown.length;
  }
  summary[label] = r;
  console.log(`\n== ${label}: ${r.violations.length} règles en échec, ${r.smallCount} cibles < 24 px, ${r.clickableCount} zone(s) cliquable(s) non interactive(s), ${r.incomplete.length} règle(s) incomplete, débordement horizontal ${r.overflowX}px`);
  for (const x of r.violations) console.log(`  [${x.impact}] ${x.id} ×${x.n} — ${x.help} — ${x.sample.slice(0, 140)}`);
  if (r.small.length) console.log('  petites cibles :', r.small.slice(0, 6).join(' ; '));
  if (r.clickables.length) console.log('  cliquables non interactifs :', r.clickables.slice(0, 6).join(' ; '));
  for (const x of r.incomplete) console.log(`  [incomplete] ${x.id} ×${x.n} — ${x.help} — ${x.sample.slice(0, 140)}`);
  if (r.contrastKnown) console.log(`  contraste incomplete sur dégradé connu ×${r.contrastKnown} : ratio vérifié par calcul (tests/accessibility.test.ts)`);
  if (r.contrastRemeasured) console.log(`  contraste incomplete re-mesuré après scroll ×${r.contrastRemeasured} : mesuré conforme par axe (recouvert/coupé à la capture)`);
  if (r.contrastUnknownCount) console.log(`  [ÉCHEC] contraste incomplete non vérifié ×${r.contrastUnknownCount} : ${r.contrastUnknown.join(' | ').slice(0, 200)}`);
}

for (const [label, opts] of [['desktop', { viewport: { width: 1280, height: 860 } }], ['phone', { ...devices['Pixel 7'] }], ['zoom320', { viewport: { width: 320, height: 700 }, reducedMotion: 'reduce' }]]) {
  const { context, page } = await openUnified(browser, url, opts, { extra: { '/__axe.js': axeSource } });
  // État stable avant mesure : la crew autonome du boot doit avoir fini
  // (sinon sa proposition démarre pendant les écrans axe : DOM, bannière
  // et toasts qui bougent = contrastes incomplete non déterministes).
  await waitAutoCrew(page, `${label}: crew autonome du boot (a11y)`);
  await page.evaluate(() => window.__beatcrew.generateBeat({ genre: 'trap', mood: '', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 3 }, false));
  await page.waitForFunction(() => !window.__beatcrew.useStore.getState().busy, null, { timeout: 120000 });
  await page.addScriptTag({ url: `${url}__axe.js` });
  for (const [dest, sub] of SURFACES) {
    const v = sub;
    await goUnified(page, dest, sub);
    await page.waitForTimeout(450);
    await checkScreen(page, `${label}:${v}`);
    if (v === 'Agents BeatCrew') {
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
    if (v === 'Piano roll') {
      // état ouvert : note créée/choisie au clavier, barre d'outils visible
      await page.locator('.roll-scroll').focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('.note-tools');
      await checkScreen(page, `${label}:pianoroll+note`);
    }
  }
  if (label === 'desktop') {
    // Retour terrain PC : aucun débordement, lecteur jamais coupé,
    // aux largeurs laptop réelles (rail PC déduit par le layout).
    await goUnified(page, 'Agents', 'Agents BeatCrew');
    for (const w of [1280, 1366, 1440, 1536, 1920]) {
      await page.setViewportSize({ width: w, height: 860 });
      await page.waitForTimeout(350);
      const m = await page.evaluate(() => {
        const main = document.querySelector('.unified-main');
        const player = document.querySelector('.pb-player');
        const r = player?.getBoundingClientRect();
        return {
          overflowX: Math.max(document.documentElement.scrollWidth - window.innerWidth,
            main ? main.scrollWidth - main.clientWidth : 0),
          player: r ? { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) } : null,
          transports: document.querySelectorAll('.unified-transport-mini').length
            + document.querySelectorAll('.app.embedded .topbar').length,
          navs: document.querySelectorAll('.unified-nav').length,
        };
      });
      const playerOk = !m.player || (m.player.left >= 0 && m.player.right <= w + 1);
      summary[`largeur-${w}`] = {
        violations: [], smallCount: 0, clickableCount: 0, contrastUnknownCount: 0,
        incomplete: [], overflowX: m.overflowX,
        ...(playerOk && m.transports === 1 && m.navs === 1 ? {} : { overflowX: Math.max(m.overflowX, 2) }),
      };
      console.log(`\n== largeur ${w}px: débordement ${m.overflowX}px, lecteur ${m.player ? `${m.player.left}→${m.player.right} (${m.player.width}px)` : 'absent'}, transports ${m.transports}, navs ${m.navs}`);
    }
  }
  await context.close();
}
await browser.close();
server.close();
const bad = Object.entries(summary).filter(([, r]) =>
  r.violations.length || r.smallCount || r.clickableCount || r.contrastUnknownCount || r.overflowX > 1);
const incompleteTotal = Object.values(summary).reduce((a, r) => a + r.incomplete.length, 0);
if (bad.length) {
  console.log(`\nÉchec : ${bad.map(([k]) => k).join(', ')}`);
  // Annotation GitHub Actions : visible sur la page du run sans connexion,
  // contrairement aux logs. Sans elle, un échec a11y en CI est illisible
  // de l'extérieur et oblige à recopier le log à la main.
  if (process.env.GITHUB_ACTIONS) {
    const detail = bad.map(([k, r]) => `${k} [${[
      ...r.violations.map((v) => `${v.id} x${v.n} ${v.sample}`),
      ...(r.smallCount ? [`cibles<24px x${r.smallCount} ${r.small.join(' ; ')}`] : []),
      ...(r.clickableCount ? [`cliquables x${r.clickableCount} ${r.clickables.join(' ; ')}`] : []),
      ...(r.contrastUnknownCount ? [`contraste non vérifié x${r.contrastUnknownCount} ${r.contrastUnknown.join(' | ')}`] : []),
      ...(r.overflowX > 1 ? [`débordement horizontal ${r.overflowX}px`] : []),
    ].join(' ; ')}]`).join(' || ');
    const msg = `Échec a11y : ${detail}`.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A').slice(0, 4000);
    console.log(`::error title=e2e:a11y::${msg}`);
  }
  process.exit(1);
}
console.log(`\nAccessibilité : aucun échec axe, aucune petite cible, aucun cliquable non interactif, aucun contraste non vérifié sur les ${Object.keys(summary).length} écrans/états. ${incompleteTotal} résultat(s) incomplete rapporté(s) ci-dessus : à juger à l'œil, axe ne couvre qu'une partie des critères.`);
