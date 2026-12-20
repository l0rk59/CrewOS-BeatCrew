// Lot uxcap — captures Xiaomi de Lorenzo (2026-12-18 11h51) :
// 1) étiquettes de sections du lecteur cassées en plein mot
//    (« Intr o », « Refr ain », « Pon t », « Out ro ») ;
// 2) pochette noire vide au-dessus du lecteur.
// Verrous : nowrap + ellipsis + abréviation (jamais overflow-wrap:
// anywhere), tactile 44px conservé, pochette à hauteur définie +
// dégradé + colonnes toujours colorées (repli sans section).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COVER_PALETTE, coverBars, shortSectionLabel } from '../src/ui/views/player-b-helpers';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const css = read('src/ui/views/player-b.css').replace(/\/\*[\s\S]*?\*\//g, '');
const player = read('src/ui/views/PlayerB.tsx');

describe('étiquettes de sections jamais cassées en plein mot', () => {
  it('abréviations DAW lisibles pour les sections générées', () => {
    expect(shortSectionLabel('Intro')).toBe('Intro');
    expect(shortSectionLabel('Refrain')).toBe('Refr.');
    expect(shortSectionLabel('Couplet 1')).toBe('Cplt 1');
    expect(shortSectionLabel('Couplet 2')).toBe('Cplt 2');
    expect(shortSectionLabel('Pont')).toBe('Pont');
    expect(shortSectionLabel('Outro')).toBe('Outro');
    expect(shortSectionLabel('Refrain final')).toBe('Refr. ★');
    expect(shortSectionLabel('Montée')).toBe('Mont.');
    expect(shortSectionLabel('Introduction')).toBe('Intro');
    expect(shortSectionLabel('Drop 2')).toBe('Drop 2');
  });
  it('nom personnalisé long : premier mot borné, jamais de casse sauvage', () => {
    expect(shortSectionLabel('Explosion finale du morceau')).toBe('Explosi…');
    expect(shortSectionLabel('  Refrain   3 ')).toBe('Refr. 3');
    expect(shortSectionLabel('')).toBe('Section');
    for (const n of ['Intro', 'Refrain', 'Couplet 12', 'Pré-refrain', 'Thème principal']) {
      expect(shortSectionLabel(n).length, n).toBeLessThanOrEqual(10);
    }
  });
  it('CSS : nowrap + ellipsis, aucun overflow-wrap:anywhere dans le lecteur', () => {
    // (overflow-wrap:anywhere reste sur .pb-title, titre long multiligne —
    // interdit sur les segments et la ligne des temps.)
    expect(css).not.toMatch(/\.pb-(seg|times)[^{]*\{[^}]*overflow-wrap:anywhere/);
    expect(css).toMatch(/\.pb-seg span\{[^}]*white-space:nowrap;overflow:hidden;text-overflow:ellipsis/);
    // La largeur du libellé est réservée (basis auto), le reste au prorata.
    // inf17 a11y : plancher 24px (WCAG 2.5.8), wrap de la rangée à 320px
    expect(css).toMatch(/\.pb-seg\{[^}]*flex-basis:auto;min-width:24px;min-height:44px/);
    // Un seul libellé rendu par segment (audit vécu « BoucleBoucle » :
    // nom complet + abréviation coexistaient dans le DOM).
    expect(css).not.toContain('pb-seg-full');
  });
  it('PlayerB : nom complet en aria-label/title, étiquette unique affichée', () => {
    // inf17 a11y (2.5.3) : nom accessible = libellé visible + nom complet
    expect(player).toContain('aria-label={`${shortSectionLabel(s.name)} — aller à la section ${s.name}');
    expect(player).toContain('title={s.name}');
    expect(player).not.toContain('pb-seg-full');
    expect(player).not.toContain('pb-seg-short');
    expect(player).toContain('{shortSectionLabel(s.name)}');
    // Les sections longues absorbent le shrink, les courtes gardent leur nom.
    expect(player).toContain('flexShrink: len');
  });
});

describe('pochette jamais noire vide', () => {
  it('hauteur définie (les colonnes en % ne s’écrasent plus) + fond violet plein', () => {
    expect(css).toMatch(/\.pb-cover\{[^}]*height:150px/);
    // hauteurs artwork pcfix (initiales+titre+barres) : compact 104, mobile 118
    expect(css).toMatch(/\.pb-compact \.pb-cover\{[^}]*height:104px/);
    expect(css).toMatch(/\.pb-cover\{flex:none;width:100%;height:118px\}/);
    expect(css).not.toMatch(/\.pb-cover\{[^}]*min-height/);
    // Fond plein coloré (design system : aucun dégradé), jamais le noir #0a0c11.
    expect(css).toMatch(/\.pb-cover\{[^}]*background:#2a1e63;/);
    expect(css).not.toMatch(/\.pb-cover\{[^}]*background:#0a0c11[;}]/);
  });
  it('avec sections : une colonne par section, couleurs de pistes jouées', () => {
    const bars = coverBars('Titre', [
      { id: 'a', muted: [] },
      { id: 'b', muted: ['t1', 't2'] },
    ], [{ id: 't1', color: '#ff5d73' }, { id: 't2', color: '#2dd4bf' }]);
    expect(bars).toHaveLength(2);
    expect(bars[0]).toEqual({ id: 'a', h: 100, color: '#ff5d73' });
    expect(bars[1].h).toBe(25);
    expect(COVER_PALETTE).toContain(bars[1].color); // tout muté : repli coloré
  });
  it('sans section ni piste : repli déterministe coloré, jamais vide/noir', () => {
    const bars = coverBars('Mon morceau', [], []);
    expect(bars.length).toBeGreaterThanOrEqual(8);
    for (const b of bars) {
      expect(b.h).toBeGreaterThanOrEqual(18);
      expect(b.h).toBeLessThanOrEqual(100);
      expect(COVER_PALETTE).toContain(b.color);
    }
    expect(coverBars('Mon morceau', [], [])).toEqual(bars); // déterministe
    expect(coverBars('', [], []).length).toBeGreaterThanOrEqual(8);
  });
  it('couleur de piste noire ou invalide : remplacée par la palette', () => {
    const bars = coverBars('X', [{ id: 'a', muted: [] }, { id: 'b', muted: [] }],
      [{ id: 't1', color: '#000000' }, { id: 't2', color: 'rouge' }]);
    for (const b of bars) expect(COVER_PALETTE).toContain(b.color);
  });
  it('PlayerB branche la pochette sur coverBars', () => {
    expect(player).toContain('coverBars(project.name, project.sections, project.tracks)');
  });
});
