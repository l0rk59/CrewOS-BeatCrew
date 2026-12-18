// End-to-end check of the built app in Chromium: generates beats in every
// style, renders audio and checks it, exercises the main views, and takes
// screenshots (docs/screenshots). Usage: VITE_BEATCREW_E2E=1 npm run build && node e2e/smoke.mjs
// (le build e2e expose window.__beatcrew ; le build de production, non — audit S2)
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', 'dist');
const shots = join(here, '..', 'test-results', 'screenshots');
const quick = process.argv.includes('--quick');

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  const raw = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const path = raw === '/' ? '/index.html' : raw;
  try {
    const body = await readFile(join(root, path));
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
await mkdir(shots, { recursive: true });

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'], ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}) });
const failures = [];
const report = {};
const check = (ok, msg) => {
  if (!ok) failures.push(msg);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
};

async function open(ctxOpts) {
  const context = await browser.newContext(ctxOpts);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await context.addInitScript(() => {
    try {
      localStorage.setItem('crewos-beatcrew-onboarding-v1', 'done');
      // Même état initial déterministe que e2e/lib.mjs (une fois par onglet)
      if (!sessionStorage.getItem('e2e-fresh-boot')) {
        sessionStorage.setItem('e2e-fresh-boot', '1');
        localStorage.removeItem('beatcrew.auto-crew.v1');
        localStorage.removeItem('beatcrew.settings');
      }
    } catch { /* ignore */ }
  });
  await page.goto(url);
  await page.waitForSelector('.unified-shell');
  return { context, page, errors };
}

// five destinations; Studio and Projet have sub-menus
const WHERE = { 'Séquenceur': ['Studio', 'Séquenceur'], 'Piano roll': ['Studio', 'Piano roll'], Pads: ['Studio', 'Pads'], Sampler: ['Studio', 'Sampler'], Mixeur: ['Studio', 'Mixeur'], Morceau: ['Studio', 'Morceau'], Projet: ['Écouter', 'Projet et exports'], 'Réglages': ['Plus', "Réglages de l’app"], Agents: ['Créer', 'Créer avec la crew'] };
async function go(page, screen) {
  const [group, sub] = WHERE[screen];
  // Rail PC ou bottom nav mobile (le rail est masqué ≤ 820 px : le parcours
  // mobile cliquait un bouton invisible).
  const railBtn = page.locator('.unified-nav > .unified-rail-group > button:visible', { hasText: group }).first();
  const bottomBtn = page.locator('.unified-bottom-nav button:visible', { hasText: group }).first();
  const tabBtn = (await railBtn.isVisible().catch(() => false)) ? railBtn : bottomBtn;
  await tabBtn.click();
  await page.waitForTimeout(250);
  if (sub) {
    const row = page.locator('.tab-list button:visible, .unified-subnav-rail button:visible', { hasText: sub }).first();
    // Même garde que e2e/lib.mjs : ne re-taper que si aucune liste ni
    // chargement de liste en cours (sinon on referme la liste qui charge).
    let retapped = false;
    const deadline = Date.now() + 15000;
    for (;;) {
      if (await row.isVisible().catch(() => false)) break;
      const state = await page.evaluate(() => ({
        list: Boolean(document.querySelector('.tab-list')),
        loading: [...document.querySelectorAll('.unified-state')].some((e) => e.textContent.includes('Chargement')),
      })).catch(() => ({ list: false, loading: false }));
      if (!state.list && !state.loading && !retapped) { retapped = true; await tabBtn.click(); }
      if (Date.now() > deadline) break;
      await page.waitForTimeout(200);
    }
    await row.click();
  }
  await page.waitForTimeout(350);
}

// Libre par défaut : button.genre vit dans l'option avancée fermée
// (details.cv-advanced-genre) — l'ouvrir comme l'utilisateur, mêmes clics ensuite.
async function openAdvancedGenre(page) {
  const summary = page.locator('details.cv-advanced-genre > summary').first();
  await summary.waitFor({ state: 'visible', timeout: 30000 });
  const open = await page.evaluate(() => document.querySelector('details.cv-advanced-genre')?.open ?? false);
  if (!open) await summary.click();
  await page.waitForSelector('button.genre', { timeout: 30000 });
}

const waitIdle = (page, timeout = 120000) =>
  page.waitForFunction(() => !window.__beatcrew.useStore.getState().busy, null, { timeout, polling: 200 });

// Crew autonome du boot : statut terminal avant tout geste manuel,
// sinon la proposition autonome démarre pendant les contrôles.
const waitAutoCrew = (page, timeout = 90000) =>
  page.waitForFunction(
    () => ['current', 'ready', 'error', 'off'].includes(window.__beatcrew?.useStore.getState().autoCrew.status),
    null, { timeout, polling: 250 },
  );

/** Renders a pattern of the open project and returns audio stats. */
const audioStats = (page, mode = 'pattern') =>
  page.evaluate(async (m) => {
    const bc = window.__beatcrew;
    const st = bc.useStore.getState();
    const a = await bc.renderProject(st.project, { mode: m, patternId: st.project.patterns[0].id, loops: 1, sampleRate: 22050, tail: 0.2, toStep: m === 'song' ? 256 : undefined });
    let peak = 0, sum = 0, n = 0, nan = 0;
    for (const ch of a.channels) for (let i = 0; i < ch.length; i++) {
      const v = ch[i];
      if (!Number.isFinite(v)) { nan++; continue; }
      peak = Math.max(peak, Math.abs(v));
      sum += v * v;
      n++;
    }
    return { peak, rms: Math.sqrt(sum / Math.max(1, n)), nan, seconds: a.channels[0].length / a.sampleRate };
  }, mode);

// ---------------------------------------------------------------- desktop
{
  const { context, page, errors } = await open({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await page.screenshot({ path: join(shots, 'desktop-0-accueil.png') });

  // a trap beat through the UI, local agents
  await go(page, 'Agents');
  await openAdvancedGenre(page);
  await page.click('button.genre:has-text("Trap")');
  await page.click('button.chip:has-text("Sombre")');
  await waitAutoCrew(page); // crew autonome du boot terminée avant le geste manuel
  await page.click('button:has-text("Lancer l’équipe")');
  await page.waitForFunction(() => window.__beatcrew.useStore.getState().busy, null, { timeout: 5000 }).catch(() => {});
  await waitIdle(page);
  const info = await page.evaluate(() => {
    const s = window.__beatcrew.useStore.getState();
    const p = s.project;
    return {
      name: p.name,
      tracks: p.tracks.length,
      notes: p.patterns.reduce((a, pt) => a + Object.values(pt.notes).reduce((b, n) => b + n.length, 0), 0),
      sections: p.sections.length,
      log: s.log.length,
      done: s.log.some((e) => e.agent === 'producer' && e.kind === 'done'),
      errors: s.log.filter((e) => e.kind === 'error').map((e) => e.text),
    };
  });
  report.trap = info;
  check(info.done && info.tracks >= 6 && info.notes > 50, `trap beat generated through the UI (${info.tracks} tracks, ${info.notes} notes, ${info.sections} sections)`);

  // a reference track: the beat just made, exported to a WAV, imported as a reference
  {
    const b64 = await page.evaluate(async () => {
      const bc = window.__beatcrew;
      const a = await bc.renderProject(bc.useStore.getState().project, { mode: 'song', sampleRate: 22050, tail: 0.5, toStep: 16 * 24 });
      const n = a.channels[0].length;
      const buf = new ArrayBuffer(44 + n * 4);
      const v = new DataView(buf);
      const w = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
      w(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
      v.setUint32(24, 22050, true); v.setUint32(28, 22050 * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 4, true);
      let o = 44;
      for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) { const x = Math.max(-1, Math.min(1, a.channels[Math.min(c, a.channels.length - 1)][i])); v.setInt16(o, x < 0 ? x * 32768 : x * 32767, true); o += 2; }
      const bytes = new Uint8Array(buf);
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return btoa(s);
    });
    const { writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const refFile = join(tmpdir(), 'reference-e2e.wav');
    await writeFile(refFile, Buffer.from(b64, 'base64'));
    const bpm = await page.evaluate(() => window.__beatcrew.useStore.getState().project.bpm);
    await page.setInputFiles('input[type=file][accept*="audio"]', refFile);
    await page.waitForSelector('.refcard', { timeout: 60000 });
    const summary = await page.locator('.refcard p.tiny').first().innerText();
    const heard = Number(/(\d+) BPM/.exec(summary)?.[1] ?? 0);
    check(Math.abs(heard - bpm) <= 2 || Math.abs(heard * 2 - bpm) <= 3 || Math.abs(heard - bpm * 2) <= 3, `reference analysed on the device (${summary}; beat at ${bpm} BPM)`);
    await page.locator('.refcard').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(shots, 'desktop-1b-reference.png') });
    await page.click('button:has-text("Lancer l’équipe")');
    await page.waitForFunction(() => window.__beatcrew.useStore.getState().busy, null, { timeout: 5000 }).catch(() => {});
    await waitIdle(page);
    const followed = await page.evaluate(() => {
      const s = window.__beatcrew.useStore.getState();
      return { log: s.log.some((e) => /Morceau de référence/.test(e.text)), ref: !!s.project.crew?.reference, bpm: s.project.bpm };
    });
    report.reference = { summary, ...followed };
    check(followed.log && followed.ref, `the crew followed the reference (beat at ${followed.bpm} BPM)`);
    await page.click('.refcard button:has-text("Retirer")');
  }
  // the export as the user gets it: MP3 (LAME), tagged and watermarked, read back by the browser's own decoder
  {
    const r = await page.evaluate(async () => {
      const bc = window.__beatcrew;
      const a = await bc.renderProject(bc.useStore.getState().project, { mode: 'song', sampleRate: 44100, tail: 0.5, toStep: 16 * 16 });
      const marked = bc.watermark.embedWatermark(a);
      const mp3 = await bc.encodeMp3(marked, 128, { title: 'e2e', aiGenerated: true });
      const off = new OfflineAudioContext(2, 44100, 44100);
      const decoded = await off.decodeAudioData(mp3.buffer.slice(mp3.byteOffset, mp3.byteOffset + mp3.byteLength));
      const audio = { sampleRate: decoded.sampleRate, channels: [decoded.getChannelData(0), decoded.getChannelData(decoded.numberOfChannels > 1 ? 1 : 0)] };
      const yes = bc.watermark.detectWatermark(audio);
      const no = bc.watermark.detectWatermark(a);
      return { bytes: mp3.length, seconds: decoded.duration, yes: yes.score, found: yes.found, no: no.score, id3: String.fromCharCode(mp3[0], mp3[1], mp3[2]) };
    });
    report.mp3 = r;
    check(r.id3 === 'ID3' && r.found && !(r.no >= 6), `MP3 export read back by the browser carries the AI watermark (score ${r.yes}, unmarked ${r.no}, ${Math.round(r.bytes / 1024)} kB, ${r.seconds.toFixed(1)} s)`);
  }
  // drawn automation, heard in a render: every track silent for the first half of the loop
  {
    const r = await page.evaluate(async () => {
      const bc = window.__beatcrew;
      const p = structuredClone(bc.useStore.getState().project);
      const pat = p.patterns[0];
      const mid = pat.length / 2;
      pat.automation = Object.fromEntries(p.tracks.map((t) => [t.id, [{ param: 'volume', points: [{ step: 0, value: 0 }, { step: mid - 0.25, value: 0 }, { step: mid, value: 0.8 }] }]]));
      const a = await bc.renderProject(p, { mode: 'pattern', patternId: pat.id, sampleRate: 44100, tail: 0 });
      const half = Math.floor(a.channels[0].length / 2);
      const rms = (from, to) => { let s = 0; for (let i = from; i < to; i++) s += a.channels[0][i] ** 2; return Math.sqrt(s / Math.max(1, to - from)); };
      return { first: rms(Math.floor(half * 0.1), Math.floor(half * 0.9)), second: rms(half + Math.floor(half * 0.1), half + Math.floor(half * 0.9)) };
    });
    report.automation = r;
    check(r.second > 0.01 && r.first < r.second * 0.05, `drawn automation is heard in the render (first half rms ${r.first.toFixed(4)}, second half ${r.second.toFixed(4)})`);
  }
  check(info.errors.length === 0, `no agent error (${info.errors.join(' | ')})`);
  await page.waitForTimeout(1500);
  const playing = await page.evaluate(() => ({ playing: window.__beatcrew.engine.playing, pos: window.__beatcrew.engine.position(), state: window.__beatcrew.engine.ctx?.state }));
  report.playback = playing;
  check(playing.playing && playing.pos > 0, `playback runs (position ${playing.pos.toFixed?.(2)}, context ${playing.state})`);
  await page.screenshot({ path: join(shots, 'desktop-1-agents.png') });

  const stats = await audioStats(page);
  report.trapAudio = stats;
  check(stats.nan === 0 && stats.peak > 0.05 && stats.peak <= 1.01, `trap audio renders (peak ${stats.peak.toFixed(3)}, rms ${stats.rms.toFixed(3)})`);

  // a revision in plain French
  await page.fill('.cv-chatbar textarea', 'refais la batterie avec plus de rolls');
  await page.click('.cv-chatbar button');
  await waitIdle(page);
  const rev = await page.evaluate(() => window.__beatcrew.useStore.getState().log.slice(-1)[0]?.text ?? '');
  check(/Fait/.test(rev), `revision applied (${rev})`);

  for (const [view, file] of [['Séquenceur', 'desktop-2-sequenceur'], ['Piano roll', 'desktop-3-pianoroll'], ['Pads', 'desktop-4-pads'], ['Sampler', 'desktop-5-sampler'], ['Mixeur', 'desktop-6-mixeur'], ['Morceau', 'desktop-7-morceau'], ['Projet', 'desktop-8-projet'], ['Réglages', 'desktop-9-reglages']]) {
    await go(page, view);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(shots, `${file}.png`) });
  }

  // the digger presses and chops a record from the sampler view
  await go(page, 'Sampler');
  await page.selectOption('select[aria-label="Style du disque"]', 'soul');
  await page.click('button:has-text("Digger")');
  await page.waitForFunction(() => window.__beatcrew.samples.list().some((s) => s.source === 'digger'), null, { timeout: 60000 });
  await page.waitForTimeout(500);
  const dug = await page.evaluate(() => window.__beatcrew.samples.list().find((s) => s.source === 'digger'));
  check(!!dug && dug.duration > 5, `digger pressed a record (${dug?.name}, ${dug?.duration?.toFixed(1)} s)`);
  await page.screenshot({ path: join(shots, 'desktop-5-sampler-disque.png') });
  await page.click('button:has-text("Créer + flipper les chops")');
  const chopsTrack = await page.evaluate(() => window.__beatcrew.useStore.getState().project.tracks.some((t) => t.role === 'chops'));
  check(chopsTrack, 'chops track created from the record');

  // sequencer step toggling
  await go(page, 'Séquenceur');
  const before = await page.evaluate(() => {
    const s = window.__beatcrew.useStore.getState();
    const t = s.project.tracks.find((x) => x.kind === 'drum');
    return s.project.patterns.find((p) => p.id === s.patternId).notes[t.id].length;
  });
  await page.locator('.seq-row').first().locator('button.step').nth(1).click();
  const after = await page.evaluate(() => {
    const s = window.__beatcrew.useStore.getState();
    const t = s.project.tracks.find((x) => x.kind === 'drum');
    return s.project.patterns.find((p) => p.id === s.patternId).notes[t.id].length;
  });
  check(after !== before, `step toggled in the sequencer (${before} → ${after})`);
  await page.keyboard.press('Control+z');
  const undone = await page.evaluate(() => {
    const s = window.__beatcrew.useStore.getState();
    const t = s.project.tracks.find((x) => x.kind === 'drum');
    return s.project.patterns.find((p) => p.id === s.patternId).notes[t.id].length;
  });
  check(undone === before, 'undo restores the step');

  // parcours clavier (audit X1) : créer/choisir/déplacer/effacer une note au
  // piano roll, jouer un pad focalisé, sélectionner une piste et basculer
  // mute à Espace dans le mixeur, sélectionner la forme d'onde en secondes
  {
    const trackId = await page.evaluate(() => {
      const st = window.__beatcrew.useStore.getState();
      const t = st.project.tracks.find((x) => x.kind === 'synth') ?? st.project.tracks.find((x) => x.kind === 'bass');
      st.selectTrack(t.id);
      st.update((p) => {
        const pt = p.patterns.find((x) => x.id === st.patternId);
        if (pt) pt.notes[t.id] = [];
      });
      return t.id;
    });
    const noteCount = () => page.evaluate((id) => {
      const st = window.__beatcrew.useStore.getState();
      return st.project.patterns.find((p) => p.id === st.patternId).notes[id].length;
    }, trackId);
    await go(page, 'Piano roll');
    await page.waitForTimeout(400);
    await page.locator('.roll-scroll').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter'); // crée la première note, sans pointeur
    check((await noteCount()) === 1, 'keyboard creates a first piano-roll note');
    await page.keyboard.press('Escape');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight'); // hors de la première note, même longue
    await page.keyboard.press('Enter');
    check((await noteCount()) === 2, 'keyboard creates a second note at the cursor');
    await page.keyboard.press('Delete');
    check((await noteCount()) === 1, 'keyboard deletes the chosen note');
    await page.keyboard.press(','); // choisit la note restante
    const toolbar = await page.locator('.note-tools').count();
    check(toolbar === 1, 'keyboard cycles to an existing note');
    const stepBefore = await page.evaluate((id) => {
      const st = window.__beatcrew.useStore.getState();
      return st.project.patterns.find((p) => p.id === st.patternId).notes[id][0].step;
    }, trackId);
    await page.keyboard.press('Alt+ArrowRight');
    const stepAfter = await page.evaluate((id) => {
      const st = window.__beatcrew.useStore.getState();
      return st.project.patterns.find((p) => p.id === st.patternId).notes[id][0].step;
    }, trackId);
    check(stepAfter > stepBefore, `Alt+arrow moves the chosen note (${stepBefore} → ${stepAfter})`);

    await go(page, 'Pads');
    await page.waitForTimeout(400);
    const pad = page.locator('button.pad:not([disabled])').first();
    await pad.focus();
    const padFocused = await page.evaluate(() => document.activeElement?.classList.contains('pad'));
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    check(padFocused, 'pads are focusable buttons, Enter/Space play them');

    await go(page, 'Mixeur');
    await page.waitForTimeout(400);
    const firstTrackId = await page.evaluate(() => {
      const st = window.__beatcrew.useStore.getState();
      st.selectTrack(st.project.tracks[1].id);
      return st.project.tracks[0].id;
    });
    await page.locator('.strip .nm').first().focus();
    await page.keyboard.press('Enter');
    const selected = await page.evaluate(() => window.__beatcrew.useStore.getState().selectedTrackId);
    check(selected === firstTrackId, 'mixer strip name selects its track from the keyboard');
    const mute = page.locator('.strip .ms button.m').first();
    await mute.focus();
    await page.keyboard.press('Space');
    const muted = await page.evaluate(() => window.__beatcrew.useStore.getState().project.tracks[0].mixer.mute);
    const pressed = await mute.getAttribute('aria-pressed');
    check(muted && pressed === 'true', 'Space toggles mute (aria-pressed follows), not playback');
    await page.keyboard.press('Space'); // remettre comme avant

    await go(page, 'Sampler');
    await page.waitForTimeout(400);
    await page.locator('input[aria-label="Début de la sélection (secondes)"]').fill('0.50');
    await page.locator('input[aria-label="Fin de la sélection (secondes)"]').fill('1.50');
    const selText = await page.locator('text=sélection 0,50–1,50 s').count();
    check(selText === 1, 'numeric fields set the waveform selection');
    await page.click('button:has-text("Effacer la sélection")');
    const cleared = await page.locator('text=sélection 0,50–1,50 s').count();
    check(cleared === 0, 'numeric selection can be cleared');
  }

  // every style, local crew, with sampling where it belongs
  const genres = await page.evaluate(() => ['trap', 'drill', 'boombap', 'lofi', 'rnb', 'afrobeats', 'amapiano', 'afrotrap', 'reggaeton', 'house', 'ukg', 'dnb', 'jerseyclub', 'phonk', 'rage']);
  for (const g of quick ? genres.slice(0, 3) : genres) {
    const t0 = Date.now();
    await page.evaluate((genre) => window.__beatcrew.generateBeat({ genre, mood: '', structure: 'song', sampling: ['boombap', 'lofi'].includes(genre) ? 'on' : 'auto', energy: 0.6, complexity: 0.6, seed: 1234 }, false), g);
    await waitIdle(page);
    const ms = Date.now() - t0;
    const s = await audioStats(page);
    const meta = await page.evaluate(() => {
      const st = window.__beatcrew.useStore.getState();
      return { tracks: st.project.tracks.length, bpm: st.project.bpm, key: st.project.key, errors: st.log.filter((e) => e.kind === 'error').length, chops: st.project.tracks.some((t) => t.role === 'chops') };
    });
    report[`genre_${g}`] = { ms, ...s, ...meta };
    check(s.nan === 0 && s.peak > 0.05 && meta.errors === 0, `${g}: ${meta.tracks} pistes, ${meta.bpm} BPM, ${meta.chops ? 'avec sample, ' : ''}crête ${s.peak.toFixed(2)}, ${ms} ms`);
  }
  const song = await audioStats(page, 'song');
  check(song.nan === 0 && song.peak > 0.02, `song mode renders (${song.seconds.toFixed(1)} s, peak ${song.peak.toFixed(2)})`);

  check(errors.length === 0, `no console errors on desktop (${errors.slice(0, 3).join(' | ')})`);
  await context.close();
}

// ---------------------------------------------------------------- mobile
{
  const { context, page, errors } = await open({ ...devices['Pixel 7'] });
  await go(page, 'Agents');
  await openAdvancedGenre(page);
  await page.click('button.genre:has-text("Drill")');
  await waitAutoCrew(page);
  await page.click('button:has-text("Lancer l’équipe")');
  await page.waitForFunction(() => window.__beatcrew.useStore.getState().busy, null, { timeout: 5000 }).catch(() => {});
  await waitIdle(page);
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(shots, 'mobile-1-agents.png') });
  await page.evaluate(() => document.querySelector('.feed')?.scrollIntoView());
  await page.screenshot({ path: join(shots, 'mobile-2-studio.png') });
  for (const [view, file] of [['Séquenceur', 'mobile-3-sequenceur'], ['Piano roll', 'mobile-4-pianoroll'], ['Pads', 'mobile-5-pads'], ['Mixeur', 'mobile-6-mixeur']]) {
    await go(page, view);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(shots, `${file}.png`) });
  }
  check(errors.length === 0, `no console errors on mobile (${errors.slice(0, 3).join(' | ')})`);
  await context.close();
}

await browser.close();
server.close();
console.log(JSON.stringify(report, null, 1));
if (failures.length) {
  console.log(`\n${failures.length} échec(s)`);
  process.exit(1);
}
console.log('\nTout est bon.');
