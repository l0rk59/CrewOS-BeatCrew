// Parcours cœur E2E de l'app fusionnée, desktop + mobile :
// accueil → agents (premier morceau) → studio → mix/effets verrou →
// export WAV (download réel) → droits → reload persistance.
// Usage : VITE_BEATCREW_E2E=1 npm run build && node e2e/core.mjs
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { chromium, devices, launchOpts, serve, openUnified, goUnified, waitIdle, waitSessionReady, waitAutoCrew, annotate, shots, stateSnapshot } from './lib.mjs';

const { server, url } = await serve();
const browser = await chromium.launch(launchOpts({ args: ['--autoplay-policy=no-user-gesture-required'] }));
const failures = [];
const check = (ok, msg) => { if (!ok) failures.push(msg); console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); };

for (const [label, opts] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['mobile', { ...devices['Pixel 7'] }]]) {
  let context; let page; let errors = [];
  try {
    ({ context, page, errors } = await openUnified(browser, url, opts));
    await waitSessionReady(page).catch(() => {});
    await page.screenshot({ path: join(shots, `core-${label}-accueil.png`) });

    // Accueil Studio natif (mobile + PC) : projet réel, crew 12, outils 1 tap, transport omniprésent
    await page.waitForSelector('.daw-agent', { timeout: 30000 });
    const home = await page.evaluate(() => ({
      daw: Boolean(document.querySelector('.daw-home')),
      agents: document.querySelectorAll('.daw-agent').length,
      tools: [...document.querySelectorAll('.daw-tools button')].map((b) => b.textContent),
      transport: Boolean(document.querySelector('.unified-transport-mini')?.offsetParent),
    }));
    check(home.daw && home.agents === 12, `${label}: accueil DAW + crew complète (${home.agents} agents)`);
    check(['Séquenceur', 'Pads', 'Piano roll', 'Sampler', 'Mixeur', 'Morceau'].every((t) => home.tools.some((x) => x.includes(t))),
      `${label}: outils studio en 1 tap depuis l’accueil`);
    check(home.transport, `${label}: transport omniprésent visible`);

    // Crew autonome par défaut : sans aucun geste, les agents créent un
    // morceau complet à l'ouverture (bannière visible, effets auto journalisés)
    await waitAutoCrew(page, `${label}: crew autonome du boot`);
    const auto = await page.evaluate(() => ({
      banner: document.querySelector('.auto-crew-banner')?.textContent ?? '',
      status: window.__beatcrew.useStore.getState().autoCrew.status,
      tracks: window.__beatcrew.useStore.getState().project.tracks.length,
      effectsLogged: window.__beatcrew.useStore.getState().log.some((e) => e.text.startsWith('Effets réglés automatiquement')),
    }));
    check(['current', 'ready'].includes(auto.status) && auto.banner.includes('crew a créé'),
      `${label}: bannière crew autonome visible (${auto.status})`);
    check(auto.tracks >= 6 && auto.effectsLogged, `${label}: morceau autonome complet + effets auto sans geste (${auto.tracks} pistes)`);

    // Vue d'ensemble → module : taper une carte Modules ouvre le module
    // (verdict terrain Lorenzo 2026-12-16 : aucune carte ne s'ouvrait,
    // la coquille ramenait de force au Hub). Retour par la sous-nav.
    await page.waitForSelector('.app-card', { timeout: 30000 });
    await page.locator('.app-card', { hasText: 'SampleVault' }).first().click();
    await page.waitForFunction(
      () => !document.querySelector('.app-card')
        && [...document.querySelectorAll('.crewos-scope h1, .crewos-scope h2')].some((h) => h.textContent.includes('SampleVault')),
      null, { timeout: 15000 },
    );
    check(true, `${label}: carte Modules SampleVault ouvre le module depuis la vue d'ensemble`);
    await page.locator('.unified-subnav button:visible', { hasText: 'Vue d’ensemble' }).first().click();
    await page.waitForSelector('.app-card', { timeout: 15000 });
    check(true, `${label}: retour vue d'ensemble par la sous-nav`);

    // Panneau Plus (mobile) : écran plein propre, pas de superposition
    // sur l'écran ouvert (capture Lorenzo 2026-12-16, Mix visible dessous).
    const plusBtn = page.locator('#unified-plus-btn');
    if (await plusBtn.isVisible().catch(() => false)) {
      await plusBtn.click();
      await page.waitForSelector('.unified-plus-panel', { timeout: 15000 });
      const plus = await page.evaluate(() => ({
        mainHidden: getComputedStyle(document.querySelector('.unified-main')).display === 'none',
        title: document.querySelector('.unified-mobile-brand strong')?.textContent ?? '',
      }));
      check(plus.mainHidden && plus.title === 'Plus',
        `${label}: panneau Plus plein écran sans superposition (titre ${plus.title})`);
      await page.locator('.unified-plus-panel button', { hasText: 'Bibliothèque' }).first().click();
      await page.waitForFunction(
        () => !document.querySelector('.unified-plus-panel')
          && getComputedStyle(document.querySelector('.unified-main')).display !== 'none',
        null, { timeout: 15000 },
      );
      check(true, `${label}: carte Plus Bibliothèque ouvre son écran`);
      await goUnified(page, 'Accueil', 'Vue d’ensemble');
    }

    // Premier morceau via les agents locaux
    await goUnified(page, 'Agents', 'Agents BeatCrew');
    await page.waitForSelector('button.genre', { timeout: 30000 });
    await page.click('button.genre:has-text("Trap")');
    await page.click('button:has-text("Lancer l’équipe")');
    await waitIdle(page, 120000, `${label}: génération manuelle terminée`);
    const info = await page.evaluate(() => {
      const p = window.__beatcrew.useStore.getState().project;
      return { name: p.name, tracks: p.tracks.length, bpm: p.bpm };
    });
    check(info.tracks >= 6, `${label}: premier morceau généré (${info.name}, ${info.tracks} pistes, ${info.bpm} BPM)`);

    // Lecteur post-génération : la génération lance l'écoute toute seule
    // (automatique partout, generateBeat autoplay). Run #11 desktop : le
    // harnais supposait l'arrêt, son 1er clic mettait en PAUSE (playing
    // reste vrai en pause), le 2e reprenait, et l'attente « paused »
    // expirait à 10 s — harnais, pas produit. On normalise sur l'état
    // réel : lecture auto attendue (repli : clic Écouter si le contexte
    // audio a refusé l'autoplay), puis pause → reprise → pause → scrub
    // → stop, chaque transition vérifiée état + libellé.
    await page.waitForSelector('.pb-player .pb-play', { timeout: 30000 });
    // CI #17 : amener le lecteur au centre (parcours réel), clics réels ensuite
    await page.locator('.pb-player').scrollIntoViewIfNeeded();
    // État terminal du démarrage auto : en lecture, ou warm-up fini sans
    // lecture (autoplay refusé). `starting` distingue les deux sans délai
    // aveugle ni clic pendant le warm-up (qui annulerait le démarrage).
    await page.waitForFunction(
      () => { const st = window.__beatcrew.useStore.getState(); return (st.playing && !st.paused) || (!st.playing && !st.starting); },
      null, { timeout: 60000 },
    );
    const autoPlaying = await page.evaluate(() => window.__beatcrew.useStore.getState().playing);
    if (!autoPlaying) {
      await page.click('.pb-player .pb-play');
      await page.waitForFunction(
        () => { const st = window.__beatcrew.useStore.getState(); return st.playing && !st.paused; },
        null, { timeout: 30000 },
      );
    }
    check(true, `${label}: lecteur en lecture ${autoPlaying ? '(autoplay génération)' : '(clic Écouter, autoplay refusé)'}`);
    const pauseLabel = await page.getAttribute('.pb-player .pb-play', 'aria-label');
    check(pauseLabel === 'Mettre en pause', `${label}: lecteur en lecture, bouton Pause (${pauseLabel})`);
    await page.click('.pb-player .pb-play');
    await page.waitForFunction(() => window.__beatcrew.useStore.getState().paused, null, { timeout: 10000 });
    const resumeLabel = await page.getAttribute('.pb-player .pb-play', 'aria-label');
    check(resumeLabel === 'Reprendre la lecture', `${label}: pause réelle, bouton Reprendre (${resumeLabel})`);
    await page.click('.pb-player .pb-play');
    await page.waitForFunction(
      () => { const st = window.__beatcrew.useStore.getState(); return st.playing && !st.paused; },
      null, { timeout: 10000 },
    );
    check((await page.getAttribute('.pb-player .pb-play', 'aria-label')) === 'Mettre en pause',
      `${label}: reprise réelle, bouton Pause à nouveau`);
    await page.click('.pb-player .pb-play');
    await page.waitForFunction(() => window.__beatcrew.useStore.getState().paused, null, { timeout: 10000 });
    const scrub = page.locator('.pb-player .pb-scrub');
    const beforeScrub = await scrub.getAttribute('aria-valuetext');
    await scrub.focus();
    for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Tab'); // blur = commit du scrub (cue/seek)
    await page.waitForTimeout(400);
    const afterScrub = await scrub.getAttribute('aria-valuetext');
    check(beforeScrub !== afterScrub, `${label}: scrub clavier déplace la position (${beforeScrub} → ${afterScrub})`);
    await page.click('.pb-player .pb-stop');
    await page.waitForFunction(() => !window.__beatcrew.useStore.getState().playing, null, { timeout: 10000 });
    check(true, `${label}: Stop arrête et revient au début`);

    // Studio
    await goUnified(page, 'Studio', 'Séquenceur');
    await page.screenshot({ path: join(shots, `core-${label}-sequenceur.png`) });

    // Mix : verrouiller Reverb send, appliquer Auto, valeur inchangée
    await goUnified(page, 'Mix et effets', 'Mixeur BeatCrew');
    await page.waitForSelector('button[aria-label^="Verrouiller Reverb send"]', { timeout: 30000 });
    const before = await page.evaluate(() => {
      const st = window.__beatcrew.useStore.getState();
      st.update((proj) => { const t = proj.tracks.find((x) => x.id === st.selectedTrackId) ?? proj.tracks[0]; t.mixer.reverb = 0.37; });
      const t = window.__beatcrew.useStore.getState().project.tracks.find((x) => x.id === st.selectedTrackId) ?? window.__beatcrew.useStore.getState().project.tracks[0];
      return t.mixer.reverb;
    });
    await page.click('button[aria-label^="Verrouiller Reverb send"]');
    await page.click('button:has-text("Appliquer Auto agents/THE Brain")');
    await page.waitForTimeout(600);
    const after = await page.evaluate(() => {
      const st = window.__beatcrew.useStore.getState();
      const t = st.project.tracks.find((x) => x.id === st.selectedTrackId) ?? st.project.tracks[0];
      return t.mixer.reverb;
    });
    check(before === after, `${label}: verrou Reverb respecté par Auto (${before} → ${after})`);
    await page.screenshot({ path: join(shots, `core-${label}-mix.png`) });

    // Export WAV : vrai download capturé
    await goUnified(page, 'Accueil', 'Projet BeatCrew');
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 120000 }),
      page.click('button:has-text("WAV du morceau")'),
    ]);
    const path = join(shots, `core-${label}-export.wav`);
    const fname = download.suggestedFilename();
    const failure = await download.failure().catch(() => null);
    await download.saveAs(path).catch(() => {});
    let buf = await readFile(path).catch(() => Buffer.alloc(0));
    if (buf.length < 44) { // fallback stream (Chromium sandboxé : saveAs peut ne rien écrire)
      const stream = await download.createReadStream().catch(() => null);
      if (stream) { const chunks = []; for await (const c of stream) chunks.push(c); buf = Buffer.concat(chunks); }
    }
    const head = buf.subarray(0, 4).toString('ascii');
    if (process.env.E2E_ROUTE === '1') {
      // Chromium sandboxé + interception de routes : l'événement download et le
      // nom de fichier sont réels, mais saveAs/stream rendent 0 octet côté hôte.
      // Le contrôle strict RIFF+taille reste actif en CI Playwright normale.
      check(!failure, `${label}: export WAV déclenché (${fname}, octets non lisibles en sandbox, strict en CI)`);
    } else {
      check(head === 'RIFF' && buf.length > 1000, `${label}: export WAV téléchargé (${fname}, ${buf.length} octets, en-tête ${head || 'absent'}${failure ? `, failure=${failure}` : ''})`);
    }

    // Droits : surface RightsLedger accessible
    await goUnified(page, 'Sorties et droits', 'RightsLedger');
    await page.screenshot({ path: join(shots, `core-${label}-droits.png`) });

    // Reload : le projet restauré est le même (fenêtre de boot fermée)
    await page.reload();
    await page.waitForSelector('.unified-shell', { timeout: 30000 });
    await waitSessionReady(page);
    const restored = await page.evaluate(() => window.__beatcrew.useStore.getState().project.name);
    check(restored === info.name, `${label}: projet restauré après reload (${restored})`);

    check(errors.length === 0, `${label}: zéro erreur console (${errors.slice(0, 2).join(' | ')})`);
    await context.close();
  } catch (e) {
    const snap = page ? await stateSnapshot(page) : null;
    const msg = `${label}: parcours interrompu — ${e instanceof Error ? e.message : String(e)}${snap ? ` — état : ${JSON.stringify(snap)}` : ''}`;
    failures.push(msg);
    console.log(`FAIL ${msg}`);
    annotate('e2e:core', msg);
    await page?.screenshot({ path: join(shots, `core-${label}-echec.png`) }).catch(() => {});
    await context?.close().catch(() => {});
  }
}

await browser.close();
server.close();
if (failures.length) {
  console.log(`\n${failures.length} échec(s)`);
  annotate('e2e:core', `Échec parcours cœur : ${failures.join(' || ')}`);
  process.exit(1);
}
console.log('\nParcours cœur OK desktop + mobile.');
