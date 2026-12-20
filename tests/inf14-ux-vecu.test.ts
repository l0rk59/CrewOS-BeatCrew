// Audit vécu inf14 (cap excellent réaliste) : écran Créer simplifié
// sans perdre une fonction, boot/premier lancement, navigation non
// doublée, erreurs FR. Comptages mesurés en rendu froid réel
// (renderToString, état initial du store = premier lancement) :
//   Créer (AgentsView) : 163 boutons DOM / 81 visibles avant
//                      → 37 / 37 après, HTML 44 → 11,8 Ko,
//                        15 résumés repliés = tout à 1 tap.
//   Écouter (DawHome)  : 5 boutons, catalogue styles/templates absent.
//   Listes d'onglet    : Écouter 4, Créer 19, Studio 28,
//                        Bibliothèque 14, Plus 31 (inchangées : une
//                        ligne = un écran, profondeur 2).
// Limite honnête : pas de navigateur réel ici — le montage à
// l'ouverture des <details> (clic summary, ancre seek qui pose
// el.open) est éprouvé par le rendu + les ids d'ancre, pas au doigt
// sur Xiaomi/PC.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { errorFr } from '../src/core/util';

const mem = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => mem.set(k, v),
  removeItem: (k: string) => mem.delete(k),
};
(globalThis as Record<string, unknown>).window = globalThis;
(globalThis as Record<string, unknown>).matchMedia =
  () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
(globalThis as Record<string, unknown>).requestAnimationFrame =
  (fn: () => void) => setTimeout(fn, 0);

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ')
  .replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const buttonsOf = (html: string) => [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)]
  .map((m) => textOf(m[1]!).trim());
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

describe('Créer froid : ouvrir → écouter → garder/retoucher/jeter d’abord', () => {
  it('37 boutons DOM (163 avant), cœur visible, secondaire replié à 1 tap', async () => {
    const { AgentsView } = await import('../src/ui/views/AgentsView');
    const html = renderToString(React.createElement(AgentsView));
    const buttons = buttonsOf(html);
    expect(buttons.length).toBeLessThanOrEqual(40);
    const text = textOf(html);
    // Cœur premier : lancer libre, humeur 1 tap, discussion.
    // Retouches (inf18) : plus de boutons avant le premier morceau,
    // une ligne honnête les annonce ; elles reviennent dès qu'un
    // morceau réel existe.
    for (const label of ['Lancer l’équipe', 'Sombre',
      'Envoyer', 'Demander un morceau']) {
      expect(buttons.some((b) => b.includes(label)), label).toBe(true);
    }
    expect(buttons.some((b) => b.includes('Nouvelle batterie'))).toBe(false);
    expect(text).toContain('Retouches rapides : elles arrivent avec ton premier morceau');
    expect(text).toContain('Nouveau morceau — libre par défaut');
    // Secondaire hors DOM tant que replié (monté à l'ouverture) :
    // radio, album, fusion, capteurs, catalogue, genres imposés.
    for (const label of ['Lancer la radio', 'Fabriquer l’album',
      'Générer la fusion', 'Activer les capteurs', 'Fredonner au micro',
      'Annuler l’anticipation']) {
      expect(buttons.some((b) => b.includes(label)), label).toBe(false);
    }
    // …mais chaque fonction reste découvrable en 1 tap, état au résumé.
    for (const summary of ['Radio personnelle', 'Album complet automatique',
      'Fusion de genres au curseur', 'Téléphone comme instrument',
      'Fredonner / taper', 'Option avancée : genre, sous-genre et fusion',
      'Option avancée : styles du monde et templates', 'Moteur des agents',
      'L’équipe']) {
      expect(text, summary).toContain(summary);
    }
    // Ancres de navigation intactes : le seek de la coquille ouvre le
    // <details> visé, onToggle monte son contenu.
    for (const id of ['panneau-sousgenres', 'panneau-catalogue', 'panneau-radio',
      'panneau-album', 'panneau-fusion', 'panneau-discussion', 'panneau-cours']) {
      expect(html, id).toContain(`id="${id}"`);
    }
    // Humeurs non doublées : 10 dans le brief, radio repliée.
    expect(buttons.filter((b) => b === 'Sombre').length).toBe(1);
    // Agents non doublés : bandeau 12, grille repliée au repos.
    expect(buttons.filter((b) => b.includes('En attente')).length).toBe(12);
  });

  it('radio et cartes Pts2 : 0 bouton repliées, grille crew dépliée en génération', async () => {
    const { RadioPanel } = await import('../src/ui/views/RadioPanel');
    const radio = renderToString(React.createElement(RadioPanel));
    expect(buttonsOf(radio).length).toBe(0);
    expect(textOf(radio)).toContain('Radio personnelle');
    const { Pts2Panel } = await import('../src/ui/Pts2Panel');
    const pts2 = renderToString(React.createElement(Pts2Panel,
      { genre: 'trap', mood: 'sombre', energy: 0.6, complexity: 0.5 }));
    expect(buttonsOf(pts2).length).toBe(0);
    const { CrewPresence } = await import('../src/ui/views/CrewPresence');
    const idle = renderToString(React.createElement(CrewPresence, { log: [], busy: false }));
    expect(buttonsOf(idle).length).toBe(0);
    expect(textOf(idle)).toContain('12 agents prêts');
    const busy = renderToString(React.createElement(CrewPresence, { log: [], busy: true }));
    expect(buttonsOf(busy).length).toBe(12);
  });
});

describe('boot / premier lancement', () => {
  it('accueil froid : catalogue hors Écouter, restauration dite une fois', async () => {
    const chrome = await import('../src/unified/MobileChrome');
    const noop = () => {};
    const html = renderToString(React.createElement(chrome.DawHome, {
      sessionReady: false, onGo: noop, onCreate: noop, onCapture: noop, onOpenRecent: noop,
    }));
    const text = textOf(html);
    expect(buttonsOf(html).length).toBeLessThanOrEqual(5);
    expect(count(text, 'Restauration de ton dernier projet…')).toBe(1);
    expect(text).not.toContain('Styles du monde');
    expect(text).not.toContain('templates');
    expect(text).toContain('Ton studio libre');
  });

  it('squelette statique index.html + squelette Loading, aucun faux bouton', () => {
    const html = read('index.html');
    expect(html).toContain('chargement de ton studio');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('<noscript>');
    expect(html.slice(html.indexOf('<div id="root">'), html.indexOf('<noscript>')))
      .not.toContain('<button');
    const app = read('src/unified/UnifiedApp.tsx');
    expect(app).toContain('unified-skeleton');
    expect(app).toContain('<Loading label="ton studio" heading />');
    expect(app).toContain('<Loading label="ton lecteur" />');
    // Bandeau restauration seulement hors accueil Écouter (dite une fois).
    expect(app).toContain("surface.id !== 'ecoute'");
    // Bannières téléchargement/mise à jour/onboarding après le lecteur.
    expect(app.indexOf('<ShellBanners')).toBeGreaterThan(app.indexOf('<DawHome'));
    expect(app.indexOf('<OnboardingPanel')).toBeGreaterThan(app.indexOf('<DawHome'));
  });

  it('navigation principale non doublée dans le DOM', () => {
    const app = read('src/unified/UnifiedApp.tsx');
    // Une seule nav rendue selon la largeur (rail PC xor bottom mobile),
    // sous-nav rail seulement en large, menu ⋯ seulement mobile.
    expect(app).toContain("useMediaQuery('(max-width: 820px)')");
    expect(app).toContain("useMediaQuery('(min-width: 1024px)')");
    expect(app).toContain('{!mobile && (');
    expect(app).toContain('{mobile && (');
    expect(app).toContain('active && wide && !listOpen');
    expect(count(app, 'aria-label="Navigation principale"')).toBe(2);
  });
});

describe('erreurs en français', () => {
  it('erreur du pont natif de mise à jour jamais brute', () => {
    expect(errorFr('Download failed: connection reset'))
      .not.toContain('Download failed');
    expect(read('src/unified/UpdateBanner.tsx'))
      .toContain('errorFr(result.error');
  });
});
