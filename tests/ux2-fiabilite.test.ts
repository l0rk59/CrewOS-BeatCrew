// Lot D ux2 « fiabilité vécue + UX 5 onglets » (2026-12-17) :
// verrous sur les défauts prouvés par audit code de la refonte
// Écouter/Créer/Studio/Bibliothèque/Plus — clics morts, chiffres
// faux, débordements, bannières recouvrant, états vides, parcours
// ouvrir → écouter → garder/retoucher/jeter.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_SURFACES, TABS, unifiedSearch } from '../src/unified/navigation';
import { CREW } from '../src/agents/types';
import { SUBGENRES } from '../src/agents/subgenres';
import { formatClock } from '../src/core/project';
import { formatBytesFr } from '../src/ui/format';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const shell = read('src/unified/UnifiedApp.tsx');
const chrome = read('src/unified/MobileChrome.tsx');
const css = read('src/unified/unified.css');
const player = read('src/ui/views/PlayerB.tsx');

describe('clics morts de la refonte', () => {
  it('lecteur Écouter : « Projet / exports » change de surface, pas seulement de vue', () => {
    // BeatCrewApp n'est pas monté sur Écouter : setView seul ne montrait rien.
    expect(player).toContain("requestUnifiedNavigate({ beatView: 'project' })");
  });
  it('ancre sur panneau replié (sous-genres) : le <details> est ouvert à l’arrivée', () => {
    expect(shell).toContain('el instanceof HTMLDetailsElement');
    expect(shell).toContain('el.open = true');
  });
  it('recherche « Studio/Bibliothèque/Plus » ouvre l’onglet, pas sa première surface', () => {
    const ws = { samples: [], ideas: [], notes: [], releases: [] } as never;
    const pr = { name: 'X', tracks: [] } as never;
    for (const [q, dest] of [['studio', 'studio'], ['bibliotheque', 'bibliotheque'], ['plus', 'plus']] as const) {
      const hit = unifiedSearch(q, ws, pr).find((h) => h.destId === dest);
      expect(hit, q).toBeTruthy();
    }
    expect(shell).toContain('openHit');
    expect(shell).toContain('openTab(h.destId)');
  });
  it('filtre de liste groupée réinitialisé par onglet (pas de liste vide héritée)', () => {
    expect(shell).toContain('<TabList key={tab.id}');
  });
  it('Échap dans la recherche ferme la recherche avant la liste derrière', () => {
    const esc = shell.slice(shell.indexOf("e.key === 'Escape'"));
    expect(esc.indexOf('inSearch && query')).toBeLessThan(esc.indexOf('else if (listOpen)'));
  });
  it('capture express : le chemin annoncé existe (Créer, pas l’ancien onglet Idées)', () => {
    expect(shell).toContain('Créer → Capturer une idée');
    expect(shell).not.toContain('dans Idées →');
    expect(TABS.map((t) => t.label)).toEqual(['Écouter', 'Créer', 'Studio', 'Bibliothèque', 'Plus']);
  });
  it('boutons agents de l’accueil : destination annoncée aux lecteurs d’écran', () => {
    expect(chrome).toContain('Ouvrir Créer'); // audit inf12 : présence statique, un seul lien
  });
});

describe('chiffres affichés vrais', () => {
  it('compteur d’agents de l’accueil dérivé du roster, pas codé en dur', () => {
    expect(chrome).toContain('Object.keys(CREW).length');
    expect(Object.keys(CREW)).toHaveLength(12);
  });
  it('« 33 sous-genres » de la navigation = catalogue réel', () => {
    expect(SUBGENRES).toHaveLength(33);
    expect(ALL_SURFACES.find((e) => e.label.startsWith('Genre et sous-genre'))?.sub).toContain('33 sous-genres');
  });
  it('durée illisible jamais « NaN:NaN », restant jamais « -0:00 »', () => {
    expect(formatClock(Number.NaN)).toBe('0:00');
    expect(formatClock(Number.POSITIVE_INFINITY)).toBe('0:00');
    expect(player).toContain('total - elapsed > 0');
  });
  it('0 octet téléchargé affiché « 0 ko », pas « 1 ko »', () => {
    expect(formatBytesFr(0)).toBe('0 ko');
    expect(formatBytesFr(-5)).toBe('0 ko');
    expect(formatBytesFr(1500)).toBe('2 ko');
  });
});

describe('bannières et débordements', () => {
  it('aucune bannière sticky/fixed dans le flux Écouter (elles poussent, ne couvrent pas)', () => {
    expect(css).not.toMatch(/\.auto-crew-banner\{position:sticky/);
    expect(css).not.toMatch(/\.dl-banner\{position:(fixed|sticky)/);
    expect(css).toContain('.auto-crew-banner{margin:.6rem auto 0');
  });
  it('bannières audition/mise à jour : retour à la ligne mobile, largeur bornée', () => {
    expect(read('src/unified/HearingBanner.tsx')).toContain("flexWrap: 'wrap'");
    expect(read('src/unified/UpdateBanner.tsx')).toContain("flexWrap: 'wrap'");
    expect(css).toContain('.unified-update-banner{margin:.6rem auto 0');
  });
  it('PC : menu et notice ne partagent plus la même cellule de grille', () => {
    expect(css).toContain("'rail notice' 'rail menu' 'rail main'");
    expect(css).toContain('.unified-menu-panel{grid-area:menu}');
  });
  it('bottom nav : « Bibliothèque » sur une ligne dès 320px, cible ≥ 56px', () => {
    expect(css).toMatch(/\.unified-bottom-nav button\{[^}]*white-space:nowrap/);
    expect(css).toMatch(/\.unified-bottom-nav button\{[^}]*font-size:clamp\(\.62rem,3\.3vw,\.78rem\)/);
    expect(css).toMatch(/\.unified-bottom-nav button\{[^}]*min-height:56px/);
  });
  it('pilule « crew au travail » bornée au viewport', () => {
    expect(read('src/ui/studio.css')).toMatch(/\.busy \{[^}]*max-width: calc\(100vw - 24px\)/);
  });
  it('résultats de recherche : libellés longs contenus dans la liste', () => {
    expect(css).toMatch(/\.unified-hits li\[role="option"\]\{[^}]*overflow-wrap:anywhere/);
  });
});

describe('parcours ouvrir → écouter → garder/retoucher/jeter', () => {
  it('Écouter par défaut, lecteur avant récents, verdicts dans la bannière', () => {
    expect(shell).toContain("useState('ecouter')");
    const home = chrome.slice(chrome.indexOf('export function DawHome'));
    expect(home.indexOf('<PlayerB')).toBeLessThan(home.indexOf('Projets récents'));
    const banner = read('src/ui/views/AutoCrewBanner.tsx');
    for (const label of ['Garder', 'Retoucher', 'Jeter', 'Écouter']) expect(banner).toContain(label);
    // Retoucher arrive sur la discussion, pas en haut d'écran à chercher.
    expect(banner).toContain("anchor: 'panneau-discussion'");
  });
  it('états vides explicites : liste filtrée, recherche, récents', () => {
    expect(chrome).toContain('tab-list-empty');
    expect(chrome).toContain('Aucun morceau sauvegardé pour l’instant');
    expect(shell).toContain('Aucun résultat pour');
  });
});
