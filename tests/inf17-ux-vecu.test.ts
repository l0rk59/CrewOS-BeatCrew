// Audit vécu inf17 (cap excellent réaliste), restes inf16 rendus
// pour de vrai (Chromium, premier lancement frais desktop+mobile,
// scripts/eval/inf17-audit.mjs) :
// 1. Desktop : « Aucun morceau » côtoyait 140 BPM éditable, Pattern/
//    Morceau, Pattern A, Tap, Métronome — les contrôles d'un morceau
//    inexistant (le « projet vide » était masqué par CSS entre 821 et
//    1499 px). Le transport vide ne dit plus que l'état ; les
//    contrôles reviennent dès qu'il y a des notes.
// 2. Pendant la création, le même état était dit par la bannière,
//    l'en-tête, le lecteur vide (« ou lance-la maintenant » + bouton
//    Créer alors qu'elle crée déjà), la ligne crew et le bouton crew
//    du transport (busyLabel en double). Une seule surface porte le
//    détail : la bannière (avec Arrêter) ; les autres disent leur
//    propre information (cadre, conséquence, présence, état court).
// Rendu serveur = état froid réel du store (snapshot zustand) ;
// l'état « création en cours » est prouvé en Chromium par le script
// d'audit, et ses décisions d'affichage sont testées ici en helpers.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { homeCrewStatusLine } from '../src/integration/auto-crew-state';
import { emptyPlayerLine } from '../src/ui/views/player-b-helpers';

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
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

describe('inf17 transport : aucun morceau, aucun faux tempo (rendu froid)', () => {
  it('projet vide : ni 140 BPM, ni Pattern/Morceau, ni Tap/Métronome, lecture désactivée', async () => {
    const chrome = await import('../src/unified/MobileChrome');
    const html = renderToString(
      React.createElement(chrome.MiniTransport, { onAgents: () => {} }));
    const text = textOf(html);
    expect(text).toContain('Aucun morceau');
    expect(text).toContain('projet vide');
    expect(text).not.toContain('140');
    expect(text).not.toContain('BPM');
    expect(text).not.toContain('Pattern');
    expect(text).not.toContain('Morceau');
    expect(text).not.toContain('Tap');
    expect(text).not.toContain('Métronome');
    expect(html).not.toContain('aria-label="BPM (40 à 240)"');
    // Lecture honnêtement désactivée, raison en français.
    expect(html).toContain('disabled=""');
    expect(html).toContain('Lecture (aucun morceau pour l’instant)');
    // Historique et navigation crew restent (fonctions réelles à vide).
    expect(text).toContain('Annuler');
    expect(text).toContain('Crew au repos');
  });

  it('morceau présent : les contrôles existent toujours (branche non vide)', () => {
    const chrome = read('src/unified/MobileChrome.tsx');
    // Rien n'est supprimé : BPM éditable, mode, pattern, tap,
    // métronome, tonalité/swing sont rendus dès qu'il y a des notes.
    expect(chrome).toContain('emptyProject ? (');
    expect(chrome).toContain('aria-label="BPM (40 à 240)"');
    expect(chrome).toContain('aria-label="Mode de lecture"');
    expect(chrome).toContain('Tape le tempo (trois fois ou plus)');
    expect(chrome).toContain('Métronome');
    expect(chrome).toContain('swing ${Math.round(swing)} %');
    // L'état vide du transport est visible à toutes les largeurs.
    expect(read('src/unified/unified.css')).toContain('.unified-transport-empty{');
  });
});

describe('inf17 création en cours : un seul détail, pas de triple copie', () => {
  it('ligne crew accueil : présence pendant la création auto, libellé sinon', () => {
    // Création autonome : la bannière porte le détail, pas de copie.
    expect(homeCrewStatusLine(true, true, 'La crew crée un morceau pour toi…', 12))
      .toBe('12 agents à l’œuvre — détail en direct dans Créer.');
    // Autre travail sans bannière (retouche) : libellé dit ici, une fois.
    expect(homeCrewStatusLine(false, true, 'Retouche en cours…', 12))
      .toBe('Retouche en cours…');
    expect(homeCrewStatusLine(false, true, '', 12)).toBe('La crew travaille…');
    expect(homeCrewStatusLine(false, false, '', 12))
      .toBe('12 agents au repos — prêts à créer.');
  });

  it('lecteur vide : conséquence pendant la création, geste au repos', () => {
    const busy = emptyPlayerLine(true);
    expect(busy).toContain('apparaîtra ici dès que la crew l’aura terminé');
    expect(busy).not.toContain('lance-la');
    const idle = emptyPlayerLine(false);
    expect(idle).toContain('lance la crew, elle compose un morceau complet toute seule');
    // Plus de promesse « à l’ouverture » (fausse crew en pause/erreur).
    expect(idle).not.toContain('à l’ouverture');
    // Le bouton Créer n'existe qu'au repos.
    const player = read('src/ui/views/PlayerB.tsx');
    expect(player).toContain('{!crewBusy && (');
    expect(player).toContain('emptyPlayerLine(crewBusy)');
  });

  it('accueil froid rendu : en-tête cadre, lecteur premier, un seul Créer', async () => {
    const chrome = await import('../src/unified/MobileChrome');
    const noop = () => {};
    const text = textOf(renderToString(React.createElement(chrome.DawHome, {
      sessionReady: true, onGo: noop, onCreate: noop, onCapture: noop, onOpenRecent: noop,
    })));
    expect(text).toContain('Ton studio libre');
    expect(text).toContain('Libre par défaut, aucun style à choisir · sauvegarde locale auto');
    expect(text).not.toContain('crée toute seule à l’ouverture');
    expect(count(text, 'Aucun morceau pour l’instant')).toBe(1);
    expect(count(text, 'Créer un morceau')).toBe(1);
    expect(text).toContain('agents au repos');
    // Lecteur avant les récents (ouvrir → écouter d'abord).
    expect(text.indexOf('Aucun morceau pour l’instant'))
      .toBeLessThan(text.indexOf('Projets récents'));
  });

  it('bouton crew du transport : état court, détail en title seulement', () => {
    const chrome = read('src/unified/MobileChrome.tsx');
    expect(chrome).toContain("busy ? 'Crew au travail' : 'Crew au repos'");
    expect(chrome).toContain("title={busy ? (busyLabel || 'La crew travaille — ouvrir Créer') : 'Ouvrir Créer'}");
    // busyLabel n'est plus rendu en texte visible dans le transport.
    expect(chrome).not.toContain("{busy ? (busyLabel || 'La crew travaille') : 'Crew au repos'}");
  });
});
