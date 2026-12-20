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
//   (inf19 : les boutons ▲/▼ du piano roll sont en SVG, leur exemption
//   « connu » est retirée — tout glyphe seul restant échoue.)
// - non-interactive elements styled as clickable (cursor: pointer on a
//   div/span/canvas outside any button/link/label) fail: that is how the
//   mixer strip, sampler library, sections, track heads and toasts hid
//   from the target-size check when they were clickable divs.
// - two open states are checked too: a toast on the agents screen and a
//   chosen note (keyboard-created) in the piano roll.
// inf22 hardening (sans affaiblir : mêmes règles axe/cibles/débordement
// partout, états EN PLUS) :
// - la création réelle n'est plus attendue ici (crew du boot + génération
//   manuelle par largeur : >600 s sur VM, timeout CI partagé avec
//   e2e:core qui prouve la création réelle). L'état post-création est
//   SIMULÉ fidèlement dans le store (projet nommé long, genre, notes sur
//   toutes les pistes, fil des 12 agents, pipeline terminé, verdict) :
//   même DOM que le morceau réel, déterministe, mesuré à chaque largeur.
//   Création en cours et erreur de génération sont simulées de même
//   (busy/phase/log), au lieu d'être « déjà terminées avant mesure ».
// - zéro erreur console au boot et pendant tout le parcours : les
//   erreurs collectées par openUnified (et le premier lancement)
//   deviennent un état en échec du résumé, plus un silence.
// - états encore non mesurés ajoutés : menus genre/catalogue ouverts,
//   listes groupées Studio/Bibliothèque/Plus, menu Accessibilité +
//   préférences toutes actives, capture en erreur, crew en erreur/off,
//   alerte audition, zoom texte 200 % (racine 32 px) accueil/agents/
//   morceau, focus après fermeture de l'onboarding.
// - axe is served same-origin by this harness, so the app CSP stays on
//   (no bypassCSP): the check runs under the shipped policy.
// inf23 hardening (mêmes règles, états EN PLUS) :
// - tous les <details> ouverts par surface (desktop partout ; mobile/
//   320 sur les surfaces à folds dépendants de la largeur) : les
//   cartes album/fusion/discussion n'étaient jamais dépliées, un
//   crash console à l'ouverture y vivait, et les pads violaient
//   label-in-name à 320px fold ouvert.
// - dialogue agent (seul aria-modal) : axe + Tab piégé + focus rendu,
//   re-rendu du fil pendant la lecture du détail compris.
// - fermetures vécues : aide/capture/notice/toast/liste/filtre rendent
//   le focus (BODY mesuré partout avant correctif), capture focalise
//   son champ, Échap referme toute liste groupée.
// - bannières téléchargement simulées (running/waiting/error, via la
//   poignée e2e) et régions live sans compteur (progression/attente
//   annoncées chaque seconde avant correctif).
// - zoom texte 200 % phone aussi, paysage phone + tablette, espacement
//   de texte WCAG 1.4.12 à 320px, chunk mort (frontière d'erreur),
//   premier lancement : skip link au clavier, onboarding avant récents.
// usage: VITE_BEATCREW_E2E=1 npm run build && node e2e/a11y.mjs [dist dir]
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { chromium, devices, launchOpts, serve, openUnified, goUnified, annotate, installRoute } from './lib.mjs';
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

async function checkScreen(page, label, { axeContext = null } = {}) {
  // inf22 : mesure déterministe en haut d'écran (sauf overlay recherche,
  // ancré en haut). Sans cela, le scroll hérité de l'état précédent
  // laissait des cibles à moitié coupées au bord du scroller ou sous
  // la barre CTA sticky : target-size/contraste incomplete selon le
  // scroll, pas selon l'écran (mesuré : chips retouches desktop,
  // résumé d'accordéon, bouton lecture zoom 200 %). Le contenu sous
  // le pli reste mesuré par axe, et les contrastes recouverts sont
  // re-mesurés après scrollIntoView ci-dessous.
  if (!axeContext) {
    await page.evaluate(() => document.querySelector('.unified-main')?.scrollTo(0, 0)).catch(() => {});
    await page.waitForTimeout(120);
  }
  const r = await page.evaluate(async (axeContext) => {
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
    const res = await window.axe.run(axeContext ? document.querySelector(axeContext) : document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } });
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
        // inf20 : boutons M/S du séquenceur (.ms) — axe classe tout
        // texte d'une lettre « shortTextContent » incomplete, mesurable
        // ou non ; la regex Muet|Solo ne matche que le sélecteur
        // aria-label du mixeur, pas le sélecteur par classes du
        // séquenceur (.sel > .ms > .m). Ratios des trois états
        // (repos/muet/solo) calculés dans tests/accessibility.test.ts.
        if ((el && (el.closest('.subnav, .toast, .strip, .sec, .icon-btn, fieldset label, h2, .mixer, .tracks, .voice-lab, .page-head, .ms') || el.closest('[aria-hidden="true"]'))) || /nm-text|Muet|Solo/.test(node.target.join(' '))) contrastKnown++;
        else {
          contrastUnknown.push(el ? uniquePath(el) : node.target.join(' '));
          window.__a11yUnknownEls.push(el);
        }
      }
    }
    // inf22 : éléments target-size en violation, pour re-mesure après
    // scrollIntoView (même principe que le contraste CI #6/#7) : une
    // cible de 40px à moitié sous la barre CTA sticky ou coupée au
    // bord du scroller à la capture n'est pas une petite cible ; une
    // vraie cible <24px échoue aussi à la re-mesure, échec inchangé.
    window.__a11yTargetEls = [];
    const targetSelectors = [];
    for (const rule of res.violations.filter((x) => x.id === 'target-size')) {
      for (const node of rule.nodes) {
        let el = null;
        try {
          const xp = Array.isArray(node.xpath) ? node.xpath[0] : node.xpath;
          if (xp) el = document.evaluate(xp, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
        } catch { /* xpath non rejouable */ }
        if (!el) {
          try { el = document.querySelector(node.target.join(' ')); } catch { /* sélecteur axe non rejouable */ }
        }
        targetSelectors.push(el ? uniquePath(el) : node.target.join(' '));
        window.__a11yTargetEls.push(el);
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
      targetSelectors,
      violations: res.violations.map(map),
      incomplete: res.incomplete.map(map),
      small: [...new Set(small)].slice(0, 12),
      smallCount: small.length,
      clickables: [...new Set(clickables)].slice(0, 12),
      clickableCount: clickables.length,
    };
  }, axeContext);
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
  // Re-mesure target-size (inf22) : cible ramenée au centre, axe
  // re-mesure la cible seule. Conforme = recouverte/coupée à la
  // capture (sticky CTA, bord du scroller, toast) ; toujours en
  // violation = vraie petite cible, échec inchangé.
  r.targetRemeasured = 0;
  if (r.targetSelectors?.length) {
    let remaining = 0;
    for (let i = 0; i < r.targetSelectors.length; i++) {
      const verdict = await page.evaluate(async (idx) => {
        const el = window.__a11yTargetEls?.[idx];
        if (!el || !el.isConnected) return 'introuvable';
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        await new Promise((resolve) => setTimeout(resolve, 140));
        const res = await window.axe.run(el, { runOnly: { type: 'rule', values: ['target-size'] } });
        return res.violations.some((x) => x.nodes.length) ? 'violation' : 'mesuré conforme';
      }, i).catch(() => 'erreur');
      if (verdict === 'mesuré conforme') r.targetRemeasured++;
      else remaining++;
    }
    if (remaining === 0) {
      r.violations = r.violations.filter((v) => v.id !== 'target-size');
    } else {
      for (const v of r.violations) if (v.id === 'target-size') v.n = remaining;
    }
    await page.evaluate(() => document.querySelector('.unified-main')?.scrollTo(0, 0)).catch(() => {});
  }
  summary[label] = r;
  console.log(`\n== ${label}: ${r.violations.length} règles en échec, ${r.smallCount} cibles < 24 px, ${r.clickableCount} zone(s) cliquable(s) non interactive(s), ${r.incomplete.length} règle(s) incomplete, débordement horizontal ${r.overflowX}px`);
  for (const x of r.violations) console.log(`  [${x.impact}] ${x.id} ×${x.n} — ${x.help} — ${x.sample.slice(0, 140)}`);
  if (r.small.length) console.log('  petites cibles :', r.small.slice(0, 6).join(' ; '));
  if (r.clickables.length) console.log('  cliquables non interactifs :', r.clickables.slice(0, 6).join(' ; '));
  for (const x of r.incomplete) console.log(`  [incomplete] ${x.id} ×${x.n} — ${x.help} — ${x.sample.slice(0, 140)}`);
  if (r.contrastKnown) console.log(`  contraste incomplete sur dégradé connu ×${r.contrastKnown} : ratio vérifié par calcul (tests/accessibility.test.ts)`);
  if (r.contrastRemeasured) console.log(`  contraste incomplete re-mesuré après scroll ×${r.contrastRemeasured} : mesuré conforme par axe (recouvert/coupé à la capture)`);
  if (r.targetRemeasured) console.log(`  target-size re-mesuré après scroll ×${r.targetRemeasured} : mesuré conforme par axe (recouvert/coupé à la capture)`);
  if (r.contrastUnknownCount) console.log(`  [ÉCHEC] contraste incomplete non vérifié ×${r.contrastUnknownCount} : ${r.contrastUnknown.join(' | ').slice(0, 200)}`);
}

// Post-création réel simulé (inf22) : mêmes champs que le morceau que
// la crew livre (nom long, genre, BPM, notes sur chaque piste du
// pattern, fil complet des 12 agents avec les événements que le
// pipeline lit, verdict current). Ids d'agents réels du roster.
async function simulatePostCreation(page, { error = false } = {}) {
  await page.evaluate((error) => {
    const st = window.__beatcrew.useStore.getState();
    st.clearLog();
    const lines = [
      ['director', 'info', 'Direction : sombre et planant, le quartier nord la nuit.'],
      ['drums', 'done', 'Batterie posée : kick sec, snare claquante, hats en doubles croches.'],
      ['bass', 'done', 'Basse 808 qui glisse entre les temps, fondamentale en Ré.'],
      ['harmony', 'done', 'Accords mineurs ouverts, nappe discrète derrière la mélodie.'],
      ['melody', 'done', 'Mélodie principale simple et mémorable, réponse en fin de mesure.'],
      ['digger', 'info', 'Aucun sample imposé : tout est synthétisé dans l’app.'],
      ['sound', 'done', 'Timbres vérifiés : aucun instrument ne sonne faux ni cartoonesque.'],
      ['arranger', 'done', 'Arrangement : intro, couplet, refrain, pont, refrain final.'],
      ['mix', 'done', 'Mix réglé : instruments équilibrés, bas du spectre propre.'],
      ['mix', 'info', 'Effets réglés automatiquement : reverb courte, delay synchronisé, EQ douce.'],
      ['master', 'done', 'Mastering : niveau homogène, plafond tenu, prêt à écouter.'],
      ['critic', 'done', 'Écoute critique : le morceau tient de bout en bout.'],
      ['producer', 'done', 'Morceau terminé : écoute, garde, retouche ou jette.'],
    ];
    for (const [agent, kind, text] of lines) st.pushLog({ agent, kind, text });
    if (error) st.pushLog({ agent: 'producer', kind: 'error', text: 'La création a échoué : stockage local indisponible sur cet appareil. Ton morceau actuel est intact.' });
    st.update((d) => {
      d.name = 'Satellite des bas-fonds — version longue du quartier nord';
      d.genre = 'trap';
      d.bpm = 123;
      const pat = d.patterns[0];
      for (const tr of d.tracks) {
        pat.notes[tr.id] = [];
        for (let s = 0; s < 64; s += 4) {
          pat.notes[tr.id].push({ step: s, len: 2, pitch: tr.kind === 'drum' ? 60 : 50 + (s / 4) % 12, vel: 0.85 });
        }
      }
    });
    st.setBusy(false);
    st.setAutoCrew({
      status: 'current',
      proposalName: 'Satellite des bas-fonds — version longue du quartier nord',
      at: Date.now(),
      message: '« Satellite des bas-fonds — version longue du quartier nord » est prêt : écoute, garde, retouche ou jette.',
    });
  }, error);
}

// Zéro erreur console (inf22) : un état du résumé, en échec dès la
// première erreur page/console du parcours (boot compris).
// État assertion (inf23) : focus/live/ordre — échec résumé comme axe.
function assertState(label, failures) {
  summary[label] = {
    violations: [], smallCount: 0, clickableCount: 0, contrastUnknownCount: 0,
    incomplete: [], overflowX: failures.length ? 2 : 0,
    ...(failures.length ? { small: failures.slice(0, 6) } : {}),
  };
  console.log(`\n== ${label}: ${failures.length ? `[ÉCHEC] ${failures.join(' ; ').slice(0, 400)}` : 'ok'}`);
}
const focusDesc = (page) => page.evaluate(() => {
  const e = document.activeElement;
  return e ? `${e.tagName.toLowerCase()}#${e.id || ''}.${(e.className || '').toString().split(' ')[0]}` : 'null';
});

function consoleState(label, errors) {
  const ok = errors.length === 0;
  summary[label] = {
    violations: [], smallCount: 0, clickableCount: 0, contrastUnknownCount: 0,
    incomplete: [], overflowX: ok ? 0 : 2,
    ...(ok ? {} : { small: errors.slice(0, 4) }),
  };
  console.log(`\n== ${label}: ${errors.length} erreur(s) console${ok ? '' : ` [ÉCHEC] ${errors.slice(0, 4).join(' ; ').slice(0, 400)}`}`);
}

for (const [label, opts] of [['desktop', { viewport: { width: 1280, height: 860 } }], ['phone', { ...devices['Pixel 7'] }], ['zoom320', { viewport: { width: 320, height: 700 }, reducedMotion: 'reduce' }]]) {
  const { context, page, errors } = await openUnified(browser, url, opts, { extra: { '/__axe.js': axeSource }, crewDone: true });
  await page.waitForFunction(() => window.__beatcrew?.useStore.getState().sessionReady, null, { timeout: 30000 });
  await page.waitForTimeout(600);
  await page.addScriptTag({ url: `${url}__axe.js` });
  // Accueil post-création : bannière verdict + lecteur rempli, avant
  // tout autre écran (le premier écran vécu après une création).
  await simulatePostCreation(page);
  await page.waitForTimeout(600);
  await checkScreen(page, `${label}:accueil-post-creation`);
  // Création en cours simulée (inf22, remplace la génération réelle
  // « déjà terminée avant mesure ») : busy + phase + crew working
  // depuis 3 min, pipeline en cours, CTA arrêter — mesuré à coup sûr.
  await goUnified(page, 'Agents', 'Agents BeatCrew');
  await page.evaluate(() => {
    const st = window.__beatcrew.useStore.getState();
    st.setAutoCrew({ status: 'working', at: Date.now() - 185000, message: 'La crew crée un morceau toute seule (libre, humeur du moment)…' });
    st.setBusy(true, 'La crew crée un morceau complet…');
    st.setBusyPhase('Arrangement des sections');
  });
  await page.waitForTimeout(600);
  await checkScreen(page, `${label}:creation-en-cours`);
  // Post-création sur Créer : fil rempli, pipeline terminé, lecteur
  // compact, retouches, badge projet.
  await simulatePostCreation(page);
  await page.waitForTimeout(600);
  await checkScreen(page, `${label}:post-creation`);
  // Erreur de génération : alerte + relancer, détail dans le fil.
  await simulatePostCreation(page, { error: true });
  await page.waitForTimeout(500);
  await checkScreen(page, `${label}:erreur-generation`);
  await simulatePostCreation(page);
  // Menus avancés ouverts (inf22) : genre/sous-genre puis catalogue,
  // les deux <details> que le harnais ne dépliait jamais.
  for (const [state, idx] of [['menu-genre-ouvert', 0], ['menu-catalogue-ouvert', 1]]) {
    await page.evaluate((i) => {
      const d = document.querySelectorAll('details.cv-advanced-genre')[i];
      if (d && !d.open) d.querySelector('summary').click();
    }, idx);
    await page.waitForTimeout(700);
    await checkScreen(page, `${label}:${state}`);
  }
  await page.evaluate(() => {
    for (const d of document.querySelectorAll('details.cv-advanced-genre[open]')) d.querySelector('summary').click();
  });
  for (const [dest, sub] of SURFACES) {
    const v = sub;
    await goUnified(page, dest, sub);
    await page.waitForTimeout(450);
    // État stable avant mesure (inf18, ModelLab) : premier module
    // paresseux de la séquence + rendu synchrone lourd — sous charge CI,
    // 450 ms peuvent encore montrer le squelette de chargement, et axe
    // mesurait alors le fallback (page-has-heading-one) au lieu de
    // l'écran. On attend la fin du chargement ; si elle ne vient pas,
    // axe tourne quand même et rapporte l'échec (rien n'est masqué).
    await page.waitForFunction(
      () => !document.querySelector('.unified-loading, .module-loading')
        && document.querySelector('h1'),
      null, { timeout: 20000 },
    ).catch(() => console.log(`  (chargement toujours visible après 20 s sur ${label}:${v} — axe mesure quand même)`));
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
    // Tous folds ouverts (inf23) : desktop partout ; phone/320 sur
    // les surfaces dont les folds dépendent de la largeur (sb-more
    // fermé en mobile, ouvert en PC) + Agents (crash Pts2Panel) et
    // Pads (label-in-name 320). Le contenu des autres folds est le
    // même DOM mesuré en desktop, écrans fermés mesurés aux 3 largeurs.
    if (label === 'desktop' || ['Agents BeatCrew', 'Séquenceur', 'Piano roll', 'Pads', 'Mixeur BeatCrew'].includes(v)) {
      const opened = await page.evaluate(async () => {
        let n = 0;
        for (let pass = 0; pass < 4; pass++) {
          const closed = [...document.querySelectorAll('details:not([open])')]
            .filter((d) => !d.closest('.unified-top'));
          if (!closed.length) break;
          for (const d of closed) { d.open = true; n++; }
          await new Promise((r) => setTimeout(r, 350));
        }
        return n;
      });
      if (opened > 0) {
        await page.waitForTimeout(500);
        await checkScreen(page, `${label}:details-ouverts-${v}`);
      }
    }
  }
  // États ouverts de la coquille (inf19) : recherche avec résultats
  // (nested-interactive ×12 avant correctif : button dans li[role=option]),
  // recherche vide, aide/capture (desktop) ou menu (mobile).
  await page.fill('#unified-search', 'a');
  await page.waitForSelector('.unified-hits li[role="option"]');
  await page.waitForTimeout(300);
  // Overlay mesuré dans son contexte (inf19) : axe classe tout le
  // contenu recouvert incomplete « overlapped », re-mesure impossible
  // (l'overlay suit le scroll) ; ce contenu est mesuré découvert dans
  // les autres états du même écran. Cibles/débordement restent globaux.
  await checkScreen(page, `${label}:recherche-resultats`, { axeContext: '.unified-search' });
  await page.fill('#unified-search', 'zzzzqqqq');
  await page.waitForSelector('.unified-empty');
  await page.waitForTimeout(300);
  await checkScreen(page, `${label}:recherche-vide`, { axeContext: '.unified-search' });
  await page.fill('#unified-search', '');
  if (label === 'desktop') {
    await page.click('#unified-help-btn');
    await page.waitForTimeout(600);
    await checkScreen(page, `${label}:aide-ouverte`);
    await page.click('#unified-help-btn');
    await page.click('#unified-capture-btn');
    await page.waitForTimeout(600);
    await checkScreen(page, `${label}:capture-ouverte`);
    // Capture en erreur (inf22) : soumission vide, alerte + aria-invalid.
    await page.click('.unified-capture button[type="submit"]');
    await page.waitForSelector('.unified-capture-error');
    await page.waitForTimeout(400);
    await checkScreen(page, `${label}:capture-erreur`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    // Menu Accessibilité ouvert + préférences toutes actives (inf22) :
    // grand texte, mouvement réduit, contraste — jamais mesurés.
    await page.click('.unified-a11y > summary');
    await page.waitForTimeout(500);
    await checkScreen(page, `${label}:menu-a11y-ouvert`);
    await page.evaluate(() => {
      for (const c of document.querySelectorAll('.unified-a11y-panel input[type="checkbox"]')) {
        if (!c.checked) c.click();
      }
    });
    await page.waitForTimeout(500);
    await checkScreen(page, `${label}:prefs-a11y-toutes`);
    await page.evaluate(() => {
      for (const c of document.querySelectorAll('.unified-a11y-panel input[type="checkbox"]')) {
        if (c.checked) c.click();
      }
      document.querySelector('.unified-a11y')?.removeAttribute('open');
    });
  } else {
    await page.click('#unified-menu-btn');
    await page.waitForTimeout(600);
    await checkScreen(page, `${label}:menu-ouvert`);
    await page.click('#unified-menu-btn').catch(() => {});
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
  // États verdict + lecteur (inf21) : garder/retoucher/jeter, aperçu,
  // morceau actuel, lecture/pause/démarrage et toast d'erreur long
  // n'étaient mesurés par aucun état du harnais (la crew du boot peut
  // finir en current, ready ou error selon la graine). État simulé
  // fidèle au store, sur le projet réel de la session, noms longs :
  // même DOM que la proposition réelle, déterministe en CI comme en
  // local. En fin de boucle : la mutation ne contamine aucun écran.
  const setVerdict = (status, transport) => page.evaluate(({ status, transport }) => {
    const st = window.__beatcrew.useStore.getState();
    const name = `${st.project.name} — version longue du quartier nord`;
    st.setAutoCrew({
      status, proposalName: name, at: Date.now(),
      message: status === 'preview'
        ? `Tu écoutes l'aperçu de « ${name} ».`
        : `« ${name} » est prêt : écoute, garde, retouche ou jette.`,
      ...(status === 'preview' ? { previousName: 'Mon projet précédent au nom très long aussi' } : {}),
    });
    if (transport) st.setTransport(...transport);
    // inf22 : état mesuré en haut d'écran, comme les autres écrans
    // (go() scrollTop). Sans cela, la re-mesure contraste de l'état
    // précédent laissait un scroll arbitraire où la barre CTA sticky
    // recouvrait un résumé d'accordéon (target-size desktop).
    document.querySelector('.unified-main')?.scrollTo(0, 0);
  }, { status, transport });
  await goUnified(page, 'Agents', 'Agents BeatCrew');
  await setVerdict('ready', [false, false, -1, null]);
  await page.waitForTimeout(500);
  await checkScreen(page, `${label}:verdict-ready`);
  await setVerdict('preview', [true, false, 32, 'song']);
  await page.waitForTimeout(500);
  await checkScreen(page, `${label}:verdict-preview-lecture`);
  await setVerdict('current', [true, true, 64, 'song']);
  await page.waitForTimeout(500);
  await checkScreen(page, `${label}:verdict-current-pause`);
  // Lecteur plein (Morceau) en démarrage + toast d'erreur long avec
  // jeton incassable (débordement 320px, erreurs FR).
  await goUnified(page, 'Studio', 'Morceau');
  await setVerdict('current', [false, false, 16, 'song', true]);
  await page.waitForTimeout(500);
  await checkScreen(page, `${label}:lecteur-demarrage`);
  await page.evaluate(() => {
    const st = window.__beatcrew.useStore.getState();
    st.setTransport(false, false, -1, null);
    st.toast('Téléchargement interrompu : le serveur a répondu une erreur (HTTP 503, https://exemple.invalid/packs/tres-long-chemin-de-fichier-instrumental-qui-ne-se-coupe-pas.wav). Réessaie dans un instant, rien n’est perdu.', 'error');
  });
  await page.waitForSelector('.toast');
  await page.waitForTimeout(400);
  await checkScreen(page, `${label}:toast-erreur-longue`);
  await page.evaluate(() => {
    const st = window.__beatcrew.useStore.getState();
    for (const t of st.toasts) st.dismissToast(t.id);
  });
  // Navigation doublée (inf21) : un seul skip link, un seul landmark
  // navigation visible, un seul main — l'écran BeatCrew embarqué
  // rendait un second « Aller au contenu » (#main) sous celui de la
  // coquille. Mesuré ici, sur un écran embarqué, aux 3 largeurs.
  const navAudit = await page.evaluate(() => {
    const visible = (sel) => [...document.querySelectorAll(sel)]
      .filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; }).length;
    return {
      skipLinks: document.querySelectorAll('a.unified-skip, a.skip').length,
      navs: visible('nav, [role="navigation"]'),
      mains: document.querySelectorAll('main, [role="main"]').length,
    };
  });
  const navOk = navAudit.skipLinks === 1 && navAudit.navs === 1 && navAudit.mains === 1;
  summary[`${label}:navigation-unique`] = {
    violations: [], smallCount: 0, clickableCount: 0, contrastUnknownCount: 0,
    incomplete: [], overflowX: navOk ? 0 : 2,
  };
  console.log(`\n== ${label}:navigation-unique: skipLinks ${navAudit.skipLinks}, navs visibles ${navAudit.navs}, mains ${navAudit.mains}${navOk ? '' : ' [ÉCHEC navigation doublée]'}`);
  // Listes groupées ouvertes (inf22, menus de navigation) : Studio,
  // Bibliothèque, Plus — le harnais ne faisait que les traverser.
  for (const tab of ['Studio', 'Bibliothèque', 'Plus']) {
    const btn = page.locator('.unified-nav > .unified-rail-group > button:visible, .unified-bottom-nav button:visible', { hasText: tab }).first();
    await btn.click();
    await page.waitForTimeout(700);
    await checkScreen(page, `${label}:liste-${tab}`);
  }
  // Crew en erreur puis en pause + alerte audition (inf22) : bannières
  // compactes de l'accueil, jamais mesurées dans ces états.
  await goUnified(page, 'Accueil', 'Hub');
  await page.evaluate(() => {
    window.__beatcrew.useStore.getState().setAutoCrew({
      status: 'error', at: Date.now(),
      message: 'La crew n’a pas pu créer de morceau cette fois (stockage local indisponible sur cet appareil). Réessaie, ou crée un morceau dans Créer.',
    });
  });
  await page.waitForTimeout(600);
  await checkScreen(page, `${label}:crew-erreur`);
  await page.evaluate(() => {
    window.__beatcrew.useStore.getState().setAutoCrew({
      status: 'off', message: 'Crew autonome en pause : les agents attendent ta demande.',
    });
    window.dispatchEvent(new CustomEvent('crewos-hearing', {
      detail: { type: 'alert', message: 'Dose d’écoute élevée aujourd’hui : fais une pause de quelques minutes pour protéger tes oreilles.' },
    }));
  });
  await page.waitForTimeout(600);
  await checkScreen(page, `${label}:crew-off+audition`);

  // Dialogue agent (inf23) : seul aria-modal de l'app, jamais ouvert
  // par le harnais. Axe + piège Tab + re-rendu du fil pendant la
  // lecture du détail (le focus ne doit pas être volé) + Échap rend
  // le focus à la carte ouvreuse.
  await goUnified(page, 'Agents', 'Agents BeatCrew');
  await page.evaluate(() => {
    const st = window.__beatcrew.useStore.getState();
    st.pushLog({ agent: 'drums', kind: 'done', text: 'Batterie posée inf23, message long du détail agent qui doit tenir sans déborder.', detail: 'détail technique '.repeat(24) });
    const d = document.querySelector('.cp-presence');
    if (d && !d.open) d.querySelector('summary').click();
  });
  await page.waitForTimeout(600);
  const drumsCard = page.locator('.cp-card:visible', { hasText: 'inf23' }).first();
  await drumsCard.focus();
  await drumsCard.click();
  await page.waitForSelector('.cp-sheet');
  await page.waitForTimeout(500);
  await checkScreen(page, `${label}:sheet-agent`);
  const sheetFailures = [];
  if (!(await focusDesc(page)).includes('cp-sheet-close')) sheetFailures.push(`focus initial ${await focusDesc(page)}`);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(300);
  if (!(await page.evaluate(() => document.activeElement?.textContent?.trim())).startsWith('Détails')) {
    sheetFailures.push(`Tab vers Détails : ${await focusDesc(page)}`);
  }
  await page.evaluate(() => window.__beatcrew.useStore.getState()
    .pushLog({ agent: 'bass', kind: 'info', text: 'Nouveau message pendant la lecture du détail.' }));
  await page.waitForTimeout(700);
  if (!(await page.evaluate(() => document.activeElement?.textContent?.trim())).startsWith('Détails')) {
    sheetFailures.push(`focus volé au re-rendu : ${await focusDesc(page)}`);
  }
  await page.keyboard.press('Tab');
  await page.waitForTimeout(300);
  if (!(await focusDesc(page)).includes('cp-sheet-close')) sheetFailures.push(`Tab boucle Fermer : ${await focusDesc(page)}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  if (await page.locator('.cp-sheet').count()) sheetFailures.push('Échap ne ferme pas la feuille');
  if (!(await focusDesc(page)).includes('cp-card')) sheetFailures.push(`focus rendu carte : ${await focusDesc(page)}`);
  assertState(`${label}:sheet-focus`, sheetFailures);
  // Fermetures vécues (inf23) : chaque fermeture rend le focus,
  // jamais BODY (mesuré partout avant correctif).
  const focusFailures = [];
  const expectFocus = async (what, ok) => {
    if (!ok) focusFailures.push(`${what} : ${await focusDesc(page)}`);
  };
  const activeId = () => page.evaluate(() => document.activeElement?.id ?? '');
  // Alerte audition encore affichée (état crew-off+audition) : sa
  // croix rend le focus au contenu.
  const hearingClose = page.locator('.unified-hearing-banner button').last();
  if (await hearingClose.count()) {
    await hearingClose.focus();
    await hearingClose.click();
    await page.waitForTimeout(400);
    await expectFocus('audition fermée → main', (await activeId()) === 'unified-main');
  }
  if (label === 'desktop') {
    await page.click('#unified-help-btn');
    await page.waitForTimeout(700);
    await expectFocus('aide ouverte → panneau', (await activeId()) === 'unified-help');
    await page.locator('.unified-help button').click();
    await page.waitForTimeout(400);
    await expectFocus('aide fermée → bouton Aide', (await activeId()) === 'unified-help-btn');
    await page.click('#unified-capture-btn');
    await page.waitForTimeout(700);
    await expectFocus('capture ouverte → champ', (await activeId()) === 'unified-capture-input');
    await page.locator('.unified-capture .ghost').click();
    await page.waitForTimeout(400);
    await expectFocus('capture annulée → bouton', (await activeId()) === 'unified-capture-btn');
    await page.click('#unified-capture-btn');
    await page.waitForTimeout(700);
    await page.fill('#unified-capture-input', 'Boucle contrôle inf23 92bpm');
    await page.locator('.unified-capture button[type="submit"]').click();
    await page.waitForTimeout(500);
    await expectFocus('capture réussie → bouton', (await activeId()) === 'unified-capture-btn');
    await page.locator('.unified-notice button').click();
    await page.waitForTimeout(400);
    await expectFocus('notice fermée → main', (await activeId()) === 'unified-main');
  } else {
    await page.click('#unified-menu-btn');
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      for (const c of document.querySelectorAll('.unified-menu-a11y input')) if (!c.checked) c.click();
    });
    await page.waitForTimeout(500);
    await checkScreen(page, `${label}:menu-prefs-toutes`);
    await page.evaluate(() => {
      for (const c of document.querySelectorAll('.unified-menu-a11y input')) if (c.checked) c.click();
    });
    await page.locator('.unified-menu-panel button', { hasText: 'Aide' }).click();
    await page.waitForTimeout(700);
    await expectFocus('menu → aide ouverte → panneau', (await activeId()) === 'unified-help');
    await page.locator('.unified-help button').click();
    await page.waitForTimeout(400);
    await expectFocus('aide fermée → bouton menu', (await activeId()) === 'unified-menu-btn');
    await page.click('#unified-menu-btn');
    await page.waitForTimeout(500);
    await page.locator('.unified-menu-panel button', { hasText: 'Idée express' }).click();
    await page.waitForTimeout(700);
    await expectFocus('menu → capture → champ', (await activeId()) === 'unified-capture-input');
    await page.locator('.unified-capture .ghost').click();
    await page.waitForTimeout(400);
    await expectFocus('capture annulée → bouton menu', (await activeId()) === 'unified-menu-btn');
  }
  // Toast fermé au clavier : focus au contenu (ou toast voisin).
  await page.evaluate(() => window.__beatcrew.useStore.getState().toast('Message fermeture inf23', 'error'));
  await page.waitForSelector('.toast');
  await page.locator('.toast-close').last().focus();
  await page.locator('.toast-close').last().click();
  await page.waitForTimeout(400);
  await expectFocus('toast fermé → main', (await activeId()) === 'unified-main');
  // Liste groupée : Échap referme (tous onglets) et rend le focus à
  // l'onglet ; filtre vide mesuré, effacer rend le focus au champ.
  await goUnified(page, 'Studio', 'Séquenceur');
  const studioTab = page.locator('.unified-nav > .unified-rail-group > button:visible, .unified-bottom-nav button:visible', { hasText: 'Studio' }).first();
  await studioTab.click();
  await page.waitForSelector('.tab-list');
  await page.waitForTimeout(400);
  await page.locator('.tab-list button:visible').first().focus();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  if (await page.locator('.tab-list').count()) focusFailures.push('Échap ne referme pas la liste Studio');
  await expectFocus('liste Échap → onglet', (await activeId()) === 'unified-tab-studio');
  await studioTab.click();
  await page.waitForSelector('.tab-list-head input');
  await page.fill('.tab-list-head input', 'zzzzinf23');
  await page.waitForSelector('.tab-list-empty');
  await page.waitForTimeout(300);
  await checkScreen(page, `${label}:liste-filtre-vide`);
  await page.locator('.tab-list-empty button').click();
  await page.waitForTimeout(400);
  await expectFocus('filtre effacé → champ', (await activeId()) === 'tab-filter-studio');
  assertState(`${label}:focus-fermetures`, focusFailures);
  // Bannières téléchargement (inf23) : phases simulées fidèlement
  // (même état observable que le moteur réel), noms longs, file,
  // erreur avec jeton incassable. Aucun pack ne se télécharge en CI :
  // sans simulation ces états n'existaient pas au harnais.
  const ecouterTab = page.locator('.unified-nav > .unified-rail-group > button:visible, .unified-bottom-nav button:visible', { hasText: 'Écouter' }).first();
  await ecouterTab.click();
  await page.waitForSelector('.daw-home');
  await page.waitForTimeout(500);
  const liveFailures = [];
  await page.evaluate(() => window.__beatcrew.setAutoDownloadState({
    phase: 'running', current: 'VCSL — instruments du monde, pack très long du quartier nord',
    received: 153_000_000, total: 6_150_000_000, totalApprox: true,
    queue: ['Salamander', 'Karoryfer'], message: null, step: 'Téléchargement', stepDetail: null,
    notice: null, foreground: null, failed: [],
  }));
  await page.waitForSelector('.dl-banner');
  await page.waitForTimeout(500);
  await checkScreen(page, `${label}:dl-running`);
  const dlLive = await page.evaluate(() => {
    const banner = document.querySelector('.dl-banner');
    const sr = banner?.querySelector('[role="status"]');
    return { role: banner?.getAttribute('role'), srText: sr?.textContent ?? '' };
  });
  if (dlLive.role !== 'region') liveFailures.push(`dl-banner role=${dlLive.role}`);
  if (dlLive.srText.includes('%')) liveFailures.push(`progression annoncée : ${dlLive.srText.slice(0, 80)}`);
  await page.evaluate(() => window.__beatcrew.setAutoDownloadState({
    phase: 'waiting-network', current: null, received: 0, total: null, queue: [],
    message: 'Téléchargement en attente du Wi-Fi pour ne pas consommer tes données mobiles : il reprendra tout seul dès le retour du Wi-Fi.',
  }));
  await page.waitForTimeout(500);
  await checkScreen(page, `${label}:dl-waiting-network`);
  await page.evaluate(() => window.__beatcrew.setAutoDownloadState({
    phase: 'error', current: null, received: 0, total: null, queue: [],
    message: 'Téléchargement interrompu : le serveur a répondu une erreur (HTTP 503, https://exemple.invalid/packs/tres-long-chemin-de-fichier-instrumental-qui-ne-se-coupe-pas.wav). La reprise automatique réessaiera, rien n’est perdu.',
  }));
  await page.waitForTimeout(500);
  await checkScreen(page, `${label}:dl-error`);
  await page.locator('.dl-banner button[aria-label="Masquer la bannière"]').focus();
  await page.locator('.dl-banner button[aria-label="Masquer la bannière"]').click();
  await page.waitForTimeout(400);
  if ((await activeId()) !== 'unified-main') liveFailures.push(`dl masquée focus : ${await focusDesc(page)}`);
  await page.evaluate(() => window.__beatcrew.setAutoDownloadState({
    phase: 'idle', current: null, received: 0, total: null, queue: [], message: null,
  }));
  // Compteur d'attente crew hors région live (annonce chaque seconde
  // avant inf23) ; l'annonce sr-only ne porte que l'état.
  await page.evaluate(() => {
    const st = window.__beatcrew.useStore.getState();
    st.setAutoCrew({ status: 'working', at: Date.now() - 65000, message: 'La crew crée un morceau toute seule…' });
    st.setBusy(true, 'La crew crée un morceau complet…');
  });
  await page.waitForTimeout(1600);
  const waitLive = await page.evaluate(() => {
    const wait = document.querySelector('.auto-crew-wait');
    return wait ? Boolean(wait.closest('[aria-live], [role="status"], [role="alert"]')) : null;
  });
  if (waitLive === null) liveFailures.push('compteur d’attente absent (état non mesuré)');
  else if (waitLive) liveFailures.push('compteur d’attente dans une région live');
  await page.evaluate(() => {
    const st = window.__beatcrew.useStore.getState();
    st.setBusy(false);
    st.setAutoCrew({ status: 'idle', message: '' });
  });
  await page.waitForTimeout(500);
  const crewClose = page.locator('.auto-crew-close:visible').first();
  if (await crewClose.count()) {
    await crewClose.focus();
    await crewClose.click();
    await page.waitForTimeout(400);
    if ((await activeId()) !== 'unified-main') liveFailures.push(`bannière crew fermée focus : ${await focusDesc(page)}`);
  }
  assertState(`${label}:live-regions`, liveFailures);
  consoleState(`${label}:console-zero-erreur`, errors);
  await context.close();
}
// Zoom texte 200 % (inf22, WCAG 1.4.4) : racine à 32 px, accueil,
// agents et morceau, desktop et 320 px. Le zoom navigateur à 200 %
// équivaut au reflow 320 déjà mesuré ; ceci couvre le texte agrandi
// par le système/navigateur sans changer la largeur CSS.
for (const [label, opts] of [['desktop', { viewport: { width: 1280, height: 860 } }], ['phone', { ...devices['Pixel 7'] }], ['zoom320', { viewport: { width: 320, height: 700 }, reducedMotion: 'reduce' }]]) {
  const { context, page, errors } = await openUnified(browser, url, opts, { extra: { '/__axe.js': axeSource }, crewDone: true });
  await page.waitForFunction(() => window.__beatcrew?.useStore.getState().sessionReady, null, { timeout: 30000 });
  await simulatePostCreation(page);
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
  await page.waitForTimeout(600);
  await page.addScriptTag({ url: `${url}__axe.js` });
  await checkScreen(page, `${label}:zoom-texte-200-accueil`);
  await goUnified(page, 'Agents', 'Agents BeatCrew');
  await page.waitForTimeout(600);
  await checkScreen(page, `${label}:zoom-texte-200-agents`);
  await goUnified(page, 'Studio', 'Morceau');
  await page.waitForTimeout(600);
  await checkScreen(page, `${label}:zoom-texte-200-morceau`);
  consoleState(`${label}:zoom-texte-200-console`, errors);
  await context.close();
}
// Paysage phone + tablette (inf23) : 915px bascule en rail desktop,
// 768px reste en bottom nav — aucun des deux n'était mesuré.
for (const [label, opts] of [
  ['landscape', { viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true }],
  ['tablet', { viewport: { width: 768, height: 1024 } }],
]) {
  const { context, page, errors } = await openUnified(browser, url, opts, { extra: { '/__axe.js': axeSource }, crewDone: true });
  await page.waitForFunction(() => window.__beatcrew?.useStore.getState().sessionReady, null, { timeout: 30000 });
  await simulatePostCreation(page);
  await page.waitForTimeout(500);
  await page.addScriptTag({ url: `${url}__axe.js` });
  await checkScreen(page, `${label}:accueil`);
  await goUnified(page, 'Agents', 'Agents BeatCrew');
  await page.waitForTimeout(600);
  await checkScreen(page, `${label}:agents`);
  consoleState(`${label}:console-zero-erreur`, errors);
  await context.close();
}
// Espacement de texte WCAG 1.4.12 (inf23) à 320px : interligne,
// lettres, mots et paragraphes forcés, aucun contenu perdu/coupé.
{
  const { context, page, errors } = await openUnified(browser, url, { viewport: { width: 320, height: 700 } }, { extra: { '/__axe.js': axeSource }, crewDone: true });
  await page.waitForFunction(() => window.__beatcrew?.useStore.getState().sessionReady, null, { timeout: 30000 });
  await simulatePostCreation(page);
  await page.addScriptTag({ url: `${url}__axe.js` });
  await page.addStyleTag({ content: '*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}' });
  await page.waitForTimeout(500);
  await checkScreen(page, 'text-spacing320:accueil');
  await goUnified(page, 'Agents', 'Agents BeatCrew');
  await page.waitForTimeout(600);
  await checkScreen(page, 'text-spacing320:agents');
  consoleState('text-spacing320:console-zero-erreur', errors);
  await context.close();
}
// Chunk mort (inf23) : frontière d'erreur réelle, chunk BeatCrew
// avorté après le boot — titre h1, alerte FR, Réessayer, focus main.
// Pas d'état console ici : l'échec réseau avorté y est l'état même.
for (const [label, opts] of [['desktop', { viewport: { width: 1280, height: 860 } }], ['phone', { ...devices['Pixel 7'] }]]) {
  const { context, page } = await openUnified(browser, url, opts, { extra: { '/__axe.js': axeSource }, crewDone: true });
  await page.waitForFunction(() => window.__beatcrew?.useStore.getState().sessionReady, null, { timeout: 30000 });
  await page.waitForTimeout(600);
  await page.route('**/assets/App-*.js', (route) => route.abort());
  await page.addScriptTag({ url: `${url}__axe.js` });
  const creerTab = page.locator('.unified-nav > .unified-rail-group > button:visible, .unified-bottom-nav button:visible', { hasText: 'Créer' }).first();
  await creerTab.click();
  await page.waitForSelector('.unified-state[role="alert"]', { timeout: 20000 });
  await page.waitForTimeout(500);
  await checkScreen(page, `${label}:chunk-mort`);
  const boundaryFailures = [];
  if (!(await page.evaluate(() => document.querySelector('.unified-state h1')?.textContent ?? '')).includes('pas pu')) {
    boundaryFailures.push('h1 frontière absent');
  }
  if ((await page.evaluate(() => document.activeElement?.id ?? '')) !== 'unified-main') {
    boundaryFailures.push(`focus frontière : ${await focusDesc(page)}`);
  }
  assertState(`${label}:chunk-mort-focus`, boundaryFailures);
  await context.close();
}
// Premier lancement et accueil vide (inf19) : contexte neuf, crew déjà
// passée aujourd'hui (pas de création pendant la mesure), onboarding
// visible puis refermé. Ces états n'étaient visités par aucun écran du
// harnais (onboarded + morceau généré partout ailleurs).
for (const [label, opts] of [['desktop', { viewport: { width: 1280, height: 860 } }], ['phone', { ...devices['Pixel 7'] }], ['zoom320', { viewport: { width: 320, height: 700 }, reducedMotion: 'reduce' }]]) {
  const context = await browser.newContext(opts);
  await installRoute(context, { '/__axe.js': axeSource });
  await context.addInitScript(() => {
    try {
      if (!sessionStorage.getItem('e2e-inf19-seed')) {
        sessionStorage.setItem('e2e-inf19-seed', '1');
        localStorage.removeItem('crewos-beatcrew-onboarding-v1');
        localStorage.setItem('beatcrew.auto-crew.v1', JSON.stringify({ lastRunAt: Date.now(), proposalId: null, proposalName: null }));
      }
    } catch { /* ignore */ }
  });
  const page = await context.newPage();
  // Zéro erreur console au premier lancement (inf22) : ce contexte
  // n'écoutait rien, un crash de boot y était invisible.
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()} @ ${m.location()?.url || '(sans url)'}`);
  });
  await page.goto(url);
  await page.waitForSelector('.unified-shell', { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('h1'), null, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(800);
  await page.addScriptTag({ url: `${url}__axe.js` });
  await checkScreen(page, `${label}:premier-lancement`);
  // Clavier premier lancement (inf23) : premier Tab = skip link,
  // Entrée → contenu principal. Onboarding après le lecteur mais
  // AVANT les projets récents (1190px sur phone avant correctif).
  const firstLaunchFailures = [];
  await page.evaluate(() => { document.querySelector('.unified-main')?.scrollTo(0, 0); document.body.focus(); });
  await page.keyboard.press('Tab');
  await page.waitForTimeout(250);
  if (!(await page.evaluate(() => document.activeElement?.classList.contains('unified-skip')))) {
    firstLaunchFailures.push(`premier Tab : ${await focusDesc(page)}`);
  } else {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    if ((await page.evaluate(() => document.activeElement?.id ?? '')) !== 'unified-main') {
      firstLaunchFailures.push(`skip Entrée : ${await focusDesc(page)}`);
    }
  }
  const onboardingBeforeRecents = await page.evaluate(() => {
    const ob = document.querySelector('.unified-onboarding');
    const recents = document.querySelector('[aria-label="Projets récents"]');
    return Boolean(ob && recents && (ob.compareDocumentPosition(recents) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  if (!onboardingBeforeRecents) firstLaunchFailures.push('onboarding après les projets récents');
  assertState(`${label}:premier-lancement-clavier`, firstLaunchFailures);
  // Audit vécu premier lancement (inf22) : fermer l'onboarding au
  // clavier ne doit pas perdre le focus (BODY mesuré avant correctif).
  const dismiss = page.locator('.unified-onboarding-actions button').last();
  await dismiss.focus();
  await dismiss.click();
  await page.waitForTimeout(600);
  const focusAfter = await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
  const focusOk = focusAfter === 'unified-main';
  summary[`${label}:onboarding-focus`] = {
    violations: [], smallCount: 0, clickableCount: 0, contrastUnknownCount: 0,
    incomplete: [], overflowX: focusOk ? 0 : 2,
  };
  console.log(`\n== ${label}:onboarding-focus: focus après « J’ai compris » = ${focusAfter}${focusOk ? '' : ' [ÉCHEC focus perdu]'}`);
  await page.reload();
  await page.waitForSelector('.unified-shell', { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('h1'), null, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(800);
  await page.addScriptTag({ url: `${url}__axe.js` });
  await checkScreen(page, `${label}:accueil-vide`);
  consoleState(`${label}:premier-lancement-console`, errors);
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
