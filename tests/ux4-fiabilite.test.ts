// Lot fiab2 « fiabilité vécue / UX 5 onglets » : verrous sur les
// défauts prouvés par audit code — retry lazy mort (promesse rejetée
// en cache React.lazy), chunk chrome sans frontière locale, raison
// des lignes désactivées invisible au tactile (title seul), erreurs
// récents/appris confondues, date sans année, règles CSS mortes
// écrasées par la cascade (tactile 24/28px fantômes).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_SURFACES, TABS } from '../src/unified/navigation';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const shell = read('src/unified/UnifiedApp.tsx');
const chrome = read('src/unified/MobileChrome.tsx');
const css = read('src/unified/unified.css');

describe('clics jamais morts : lazy recréables et frontières locales', () => {
  it('aucun onRetry noop ; AiProvider et chrome recréés au retry', () => {
    expect(shell).not.toContain('onRetry={() => {}}');
    expect(shell).toContain('onRetry={() => setAiProvider(makeAiProvider())}');
    expect(shell).toContain('const regenChrome = () => setChrome(makeChrome())');
    // Chaque zone lazy de la coquille a sa frontière : un chunk mort
    // ne remplace plus toute l'app, navigation comprise.
    expect(shell.match(/onRetry=\{regenChrome\}/g)?.length).toBeGreaterThanOrEqual(5);
  });
  it('aide/onboarding hors chunk d’entrée, contenu conservé dans le chrome', () => {
    expect(shell).not.toContain('Bienvenue dans ton studio fusionné');
    expect(chrome).toContain('Bienvenue dans ton studio fusionné');
    expect(chrome).toContain('Aide rapide');
    expect(chrome).toContain('Où trouver quoi');
  });
  it('navigation différée (restauration) : menu refermé, notice visible', () => {
    const deferred = shell.slice(shell.indexOf('pendingGoRef.current ='));
    expect(deferred.indexOf('setMenuOpen(false)')).toBeLessThan(deferred.indexOf('setNotice('));
  });
});

describe('raisons visibles, chiffres vrais', () => {
  it('lignes désactivées pendant restauration : raison dans le texte, pas que title', () => {
    for (const src of [shell, chrome]) {
      expect(src).toContain("? 'Restauration du dernier projet en cours…' :");
    }
  });
  it('erreurs récents et appris séparées (pas de drapeau partagé)', () => {
    expect(chrome).not.toContain('loadError');
    expect(chrome).toContain('recentsError');
    expect(chrome).toContain('learnedError');
  });
  it('date récente : année affichée hors année courante', () => {
    expect(chrome).toContain("d.getFullYear() !== now.getFullYear() ? { year: 'numeric' }");
  });
  it('BPM transport : bornes 40-240 annoncées, pas de clamp muet', () => {
    expect(chrome).toContain('aria-label="BPM (40 à 240)"');
    expect(chrome).toContain('min={40} max={240}');
  });
});

describe('tactile ≥ 40px, bannières, zéro fonction perdue', () => {
  it('plus de règles mortes 24/28px écrasées par la cascade', () => {
    expect(css).not.toContain('.unified-shell button{min-height:24px}');
    expect(css).not.toContain('.unified-shell summary{min-height:24px}');
    expect(css).not.toContain('select{min-height:28px}');
    expect(css).toContain(':where(.unified-shell button,'); // lot fiab3 : spécificité nulle, les cibles 44/48px gagnent
    expect(css).toContain('.unified-shell summary,');
  });
  it('aucune bannière fixed/sticky recouvrant transport ou nav', () => {
    expect(css).not.toMatch(/\.(dl-banner|auto-crew-banner|unified-hearing-banner|unified-update-banner)\{[^}]*position:(fixed|sticky)/);
    expect(css).toContain('.dl-banner{position:static');
  });
  it('5 onglets, 95 surfaces, aucune fonction perdue', () => {
    expect(TABS.map((t) => t.label)).toEqual(['Écouter', 'Créer', 'Studio', 'Bibliothèque', 'Plus']);
    expect(ALL_SURFACES).toHaveLength(95);
    expect(new Set(ALL_SURFACES.map((e) => e.label)).size).toBe(95);
  });
});
