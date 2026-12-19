// Audit vécu inf13 (cap excellent réaliste) : surfaces rendues pour
// de vrai dans l'état froid (projet de départ vide, crew idle —
// l'état initial du store, donc le premier lancement de Lorenzo),
// pas seulement des assertions de source.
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
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

describe('premier lancement froid rendu (état initial réel)', () => {
  it('accueil vide : aucun doublon de titre ni de bouton, rien à retoucher', async () => {
    const chrome = await import('../src/unified/MobileChrome');
    const noop = () => {};
    const html = renderToString(React.createElement(chrome.DawHome, {
      sessionReady: true, onGo: noop, onCreate: noop, onCapture: noop, onOpenRecent: noop,
    }));
    const text = textOf(html);
    // Avant inf13 : « Aucun morceau pour l’instant » ×2 (h1 + lecteur)
    // et « Créer un morceau » ×2 de suite (lecteur + actions).
    expect(count(text, 'Aucun morceau pour l’instant')).toBe(1);
    expect(count(text, 'Créer un morceau')).toBe(1);
    expect(text).not.toContain('Retoucher avec la crew');
    expect(text).toContain('Ton studio libre');
    // Catalogue styles/templates hors accueil Écouter (libre par défaut).
    expect(text).not.toContain('Styles du monde');
    expect(text).not.toContain('templates');
  });

  it('pendant la restauration, pas de fausse « Lecture… »', async () => {
    const chrome = await import('../src/unified/MobileChrome');
    const noop = () => {};
    const html = renderToString(React.createElement(chrome.DawHome, {
      sessionReady: false, onGo: noop, onCreate: noop, onCapture: noop, onOpenRecent: noop,
    }));
    const text = textOf(html);
    expect(text).toContain('Restauration de ton dernier projet…');
    expect(text).not.toContain('Lecture des projets locaux…');
    expect(text).not.toContain('Lecture de tes verdicts…');
  });

  it('transport : pas de faux morceau « Nouveau beat · Fa mineur »', async () => {
    const chrome = await import('../src/unified/MobileChrome');
    const text = textOf(renderToString(
      React.createElement(chrome.MiniTransport, { onAgents: () => {} })));
    expect(text).toContain('Aucun morceau');
    expect(text).toContain('projet vide');
    expect(text).not.toContain('Nouveau beat');
    expect(text).not.toContain('swing 50 %');
  });

  it('bannière crew idle : titre dit une seule fois, fermable', async () => {
    const chrome = await import('../src/unified/MobileChrome');
    const text = textOf(renderToString(React.createElement(chrome.AutoCrewBanner)));
    expect(count(text, 'Crew autonome active')).toBe(1);
    expect(text).toContain('Demander un morceau');
    expect(text).toContain('Pause auto');
  });

  it('5 onglets, listes groupées sans doublon de libellé', async () => {
    const chrome = await import('../src/unified/MobileChrome');
    const nav = await import('../src/unified/navigation');
    expect(nav.TABS.map((t) => t.label))
      .toEqual(['Écouter', 'Créer', 'Studio', 'Bibliothèque', 'Plus']);
    // Chiffres affichés vs réels : 96 surfaces, 33 sous-genres.
    const surfaces = nav.TABS.reduce(
      (a, t) => a + t.groups.reduce((b, g) => b + g.surfaces.length, 0), 0);
    expect(surfaces).toBe(96);
    const { SUBGENRE_IDS } = await import('../src/agents/subgenre-ids');
    expect(SUBGENRE_IDS.length).toBe(33);
    for (const tab of nav.TABS) {
      const labels = tab.groups.flatMap((g) => g.surfaces.map((s) => s.label));
      expect(new Set(labels).size).toBe(labels.length);
      const html = renderToString(React.createElement(chrome.TabList, {
        tab, current: { kind: 'unified', id: 'ecoute' } as never,
        sessionReady: true, onGo: () => {},
      }));
      expect(html).toContain(tab.label);
    }
  });
});

describe('erreurs en français, jamais d’exception brute', () => {
  it('errorFr traduit les erreurs micro du navigateur', () => {
    expect(errorFr(new Error('Requested device not found'))).toContain('micro introuvable');
    expect(errorFr(new Error('Could not start audio source'))).toContain('micro introuvable');
    expect(errorFr(new Error('Permission denied'))).toContain('permission refusée');
    expect(errorFr(new Error('Le micro est déjà utilisé par une autre app')))
      .toBe('Le micro est déjà utilisé par une autre app');
  });

  it('plus aucun (e as Error).message affiché dans les surfaces', () => {
    for (const f of ['src/ui/Pts2Panel.tsx', 'src/ui/Vague6Panel.tsx',
      'src/ui/views/SamplerView.tsx']) {
      expect(read(f)).not.toContain('(e as Error).message');
      expect(read(f)).toContain('errorFr(e)');
    }
  });
});

describe('fiabilité du premier lancement', () => {
  it('échec boot session : déblocage + message FR, pas de restauration éternelle', () => {
    const main = read('src/main.tsx');
    expect(main).toContain('setSessionReady(true)');
    expect(main).toContain('La restauration de ta session a échoué');
  });

  it('useBanks rendable hors navigateur (snapshot serveur)', () => {
    expect(read('src/ui/hooks.ts'))
      .toContain('() => banks.list(), () => banks.list()');
  });
});
