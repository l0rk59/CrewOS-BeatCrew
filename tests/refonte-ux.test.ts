// Refonte A (2026-12-17) : garde-fous structurels contre la rechute
// « menus n'importe quoi » — zéro chip de navigation, chrome réduit,
// listes groupées, lecteur premier, tactile ≥ 40, anti-débordement.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sanitizeCrewReply } from '../src/integration/crew-chat';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const shell = read('src/unified/UnifiedApp.tsx');
const chrome = read('src/unified/MobileChrome.tsx');
const css = read('src/unified/unified.css');

describe('coquille refonte A', () => {
  it('zéro chip de navigation, zéro panneau Plus doublon', () => {
    expect(shell).not.toContain('subnav-chips');
    expect(shell).not.toContain('PlusPanel');
    expect(shell).not.toContain('PRIMARY_MOBILE');
    expect(chrome).not.toContain('DAW_NOUVEAUTES');
    expect(shell).toContain('TabList');
    expect(shell).toContain('TABS.map');
  });
  it('un seul scroller de contenu, bannières dans le flux', () => {
    expect(css).toContain('.unified-main{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden');
    const main = shell.slice(shell.indexOf('<main id="unified-main"'), shell.indexOf('</main>'));
    // inf5 : les 3 bannières vivent dans ShellBanners (chunk MobileChrome),
    // rendu DANS le main — même flux, même position.
    expect(main).toContain('<ShellBanners />');
    const banners = chrome.slice(chrome.indexOf('export function ShellBanners'));
    for (const b of ['AutoDownloadBanner', 'HearingBanner', 'UpdateBanner']) {
      expect(banners, b).toContain(b);
    }
    expect(css).toContain('.dl-banner{position:static');
    expect(css).not.toMatch(/\.dl-banner\{position:fixed/);
  });
  it('transport mobile conditionnel, PC toujours présent', () => {
    expect(shell).toContain('showTransport');
    expect(css).toContain('.unified-shell:not(.transport-on) .unified-transport-mini{display:none}');
  });
  it('listes groupées : lignes ≥ 56px, filtre, aucun débordement', () => {
    expect(css).toMatch(/\.tab-group button\{[^}]*min-height:56px/);
    expect(chrome).toContain('Filtrer dans');
    expect(css).toContain('.tab-list{max-width:860px');
    expect(css).not.toMatch(/\.tab-(list|group)[^{]*\{[^}]*overflow-x:auto/);
  });
  it('tactile ≥ 40px dans la coquille', () => {
    expect(css).toContain(':where(.unified-shell button,'); // lot fiab3 : spécificité nulle, les cibles 44/48px gagnent
    expect(css).toMatch(/\.unified-bottom-nav button\{[^}]*min-height:56px/);
    expect(read('src/ui/styles.css')).toContain('.btn.small { min-height: 40px');
    expect(read('src/crewos/styles.css')).toContain('min-height: 40px');
  });
  it('Écouter : lecteur premier, garder/retoucher/jeter, Hub non doublé', () => {
    const home = chrome.slice(chrome.indexOf('export function DawHome'));
    expect(home.indexOf('<PlayerB')).toBeGreaterThan(-1);
    expect(home.indexOf('<PlayerB')).toBeLessThan(home.indexOf('Projets récents'));
    expect(home).toContain('Retoucher avec la crew');
    expect(shell).not.toContain("surface.app === 'hub'");
    const banner = read('src/ui/views/AutoCrewBanner.tsx');
    for (const label of ['Garder', 'Retoucher', 'Jeter']) expect(banner).toContain(label);
  });
  it('safe areas conservées (haut, bas, côtés)', () => {
    expect(css).toContain('env(safe-area-inset-top)');
    expect(css).toContain('env(safe-area-inset-bottom)');
    expect(css).toContain('env(safe-area-inset-left)');
  });
});

describe('libre par défaut, genres en option (2026-12-17 18h25)', () => {
  it('catalogue genre replié en option avancée, humeur 1 tap devant', () => {
    const agents = read('src/ui/views/AgentsView.tsx');
    expect(agents).toContain('libre par défaut');
    expect(agents).toContain('Option avancée : genre, sous-genre et fusion (facultatif)');
    expect(agents.indexOf('cv-advanced-genre')).toBeLessThan(agents.indexOf('lbl-style'));
    expect(agents).toContain('Humeur — pilotage en 1 tap (optionnel)');
    expect(agents).not.toContain('Choisi par la crew pour aujourd’hui');
  });
  it('Écouter sans étiquette genre obligatoire', () => {
    // Eyebrow sans « Écouter » doublé (audit vécu : navigation
    // Écouter ×3 — onglet, marque, eyebrow) ; musique libre reste.
    expect(chrome).toContain('Musique libre');
    expect(chrome).not.toContain('Écouter · musique libre');
    expect(chrome).not.toContain('project.genre ?');
  });
});

describe('discussion crew : garde-fou anti-répétition', () => {
  it('boucle dégénérée remplacée par un repli lisible', () => {
    const loop = 'de entrée '.repeat(30);
    expect(sanitizeCrewReply(loop)).toMatch(/illisible/);
    expect(sanitizeCrewReply('')).toMatch(/vide/);
  });
  it('réponse normale intacte, mur de texte tronqué', () => {
    const ok = 'Ton morceau est sombre et cohérent, la basse tient bien.';
    expect(sanitizeCrewReply(ok)).toBe(ok);
    const long = Array.from({ length: 400 }, (_, i) => `mot${i}`).join(' ');
    expect(sanitizeCrewReply(long)).toMatch(/tronquée/);
  });
  it('état modèles replié, historique relégué', () => {
    const chat = read('src/ui/views/CrewChat.tsx');
    // inf14 : details contrôlé, contenu monté seulement ouvert
    expect(chat).toContain('<details className="cv-model-state" open={modelOpen}');
    expect(chat).toContain('sanitizeCrewReply');
  });
});
