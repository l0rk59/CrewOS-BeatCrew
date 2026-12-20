// Audit vécu inf18 (cap excellent réaliste, libre par défaut,
// lecteur premier) : premier lancement frais mobile + desktop en
// Chromium (scripts/eval/inf18-audit.mjs), défauts prouvés à l'écran
// pendant la création autonome, corrigés à la cause :
// 1. Onboarding : « Créer mon premier morceau » + « Capturer une
//    idée » alors que la crew crée déjà et que « + Idée express » est
//    sur le même écran ; étape 2 « écoute depuis la bannière » alors
//    que l'écoute vit dans le lecteur.
// 2. Desktop : « + Idée express » deux fois (en-tête PC + lecteur).
// 3. Alerte stockage en jargon brut dès le premier écran desktop
//    (« mode dégradé (localStorage, quota limité) : IndexedDB
//    indisponible ») au lieu de la conséquence et du geste.
// 4. Projets récents : faux vide « aucun morceau sauvegardé… dès
//    que la crew crée » pendant qu'elle crée.
// 5. Créer : bannière doublant l'écran (2e Arrêter), hint « lance
//    ou pilote » pendant la création, retouches rapides avant tout
//    morceau, cours « du journal réel de ce morceau » avant le
//    morceau.
// 6. Bannière de création figée sans repère sur machine lente :
//    temps d'attente réel affiché, aucun pourcentage inventé.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { creationElapsedLabel } from '../src/integration/auto-crew-state';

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

describe('inf18 bannière création : temps d’attente honnête', () => {
  it('rien sous 5 s, secondes puis minutes, jamais de faux pourcentage', () => {
    expect(creationElapsedLabel(0, 4000)).toBe('');
    expect(creationElapsedLabel(0, 12000)).toBe(' · depuis 12 s');
    expect(creationElapsedLabel(0, 65000)).toBe(' · depuis 1 min 05 s');
    expect(creationElapsedLabel(0, 180000)).toBe(' · depuis 3 min');
    expect(creationElapsedLabel(5000, 1000)).toBe('');
  });
  it('le compteur survit au remontage (module, pas état local)', () => {
    const banner = read('src/ui/views/AutoCrewBanner.tsx');
    expect(banner).toContain('let workingSince');
    // inf20 : la ligne d'attente porte phase réelle + temps écoulé
    // (creationWaitLine), le compteur module survit au remontage.
    expect(banner).toContain('creationWaitLine({');
    expect(banner).toContain('startedAt: workingSince.at');
  });
});

describe('inf18 onboarding conscient de la création', () => {
  it('étape écoute dans le lecteur, actions doublées retirées en création', async () => {
    const chrome = await import('../src/unified/MobileChrome');
    const html = renderToString(React.createElement(chrome.OnboardingPanel, {
      onCreate: () => {}, onCapture: () => {}, onStudio: () => {}, onDismiss: () => {},
    }));
    const text = textOf(html);
    expect(text).toContain('dans le lecteur en haut de cet écran');
    expect(text).not.toContain('depuis la bannière');
    // État froid (crew pas en création) : créer/capturer restent.
    expect(text).toContain('Créer mon premier morceau');
    expect(text).toContain('Capturer une idée');
    // Pendant la création, la source ne garde que studio + compris.
    const src = read('src/unified/MobileChrome.tsx');
    expect(src).toContain("s.autoCrew.status === 'working'");
    expect(src).toMatch(/autoWorking\s*\?\s*\[\s*\['Ouvrir le studio'/);
  });
});

describe('inf18 accueil : doublons et faux vide', () => {
  it('idée express du lecteur masquée desktop (en-tête fait foi)', () => {
    const css = read('src/unified/unified.css');
    expect(css).toContain('@media (min-width:821px){.daw-project-actions .daw-action-capture{display:none}}');
    expect(read('src/unified/MobileChrome.tsx')).toContain("'daw-action-capture'");
  });
  it('récents vides disent la création en cours, pas un faux vide', () => {
    const src = read('src/unified/MobileChrome.tsx');
    expect(src).toContain('La crew crée ton morceau : il s’enregistrera ici tout seul');
    expect(src).toMatch(/autoWorking \|\| busy\s*\?\s*'La crew crée ton morceau/);
  });
});

describe('inf18 erreurs en français, pas de jargon brut', () => {
  it('sauvegarde limitée : conséquence et geste, ni IndexedDB ni quota', () => {
    const src = read('src/crewos/core/persistence.ts');
    expect(src).not.toContain('mode dégradé (localStorage');
    expect(src).not.toContain('IndexedDB indisponible');
    expect(src).not.toContain('Workspace sauvegardé (IndexedDB)');
    expect(src).toContain('avec une place limitée');
    expect(src).toContain('Plus → Sauvegardes');
  });
});

describe('inf18 Créer : pas de boutons avant le résultat', () => {
  it('bannière absente pendant la création (fil + CTA font foi)', () => {
    const src = read('src/ui/views/AgentsView.tsx');
    expect(src).toContain('{!busy && <AutoCrewBanner />}');
    expect(src).toContain('La crew crée déjà ce morceau');
  });
  it('retouches gated sur un morceau réel, ligne honnête sinon', () => {
    const src = read('src/ui/views/AgentsView.tsx');
    expect(src).toContain('isEmptyProject(project) ? (');
    expect(src).toContain('Retouches rapides : elles arrivent avec ton premier morceau');
  });
  it('cours : journal en direct tant que le morceau n’existe pas', () => {
    const src = read('src/ui/views/LessonsPanel.tsx');
    expect(src).toContain('journal en direct de la crew');
    expect(src).toContain('busy || isEmptyProject(project)');
  });
});
