// Accessibilité (audit X1) : logique pure du modèle clavier du piano roll,
// de la sélection numérique du sampler, et ratios de contraste calculés
// depuis les vraies couleurs de styles.css (le bouton primaire en dégradé
// et --faint échappaient à axe, qui les classe « incomplete »).

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Note } from '../src/core/types';
import {
  clampRollCursor,
  contrastRatio,
  cycleNote,
  moveRollCursor,
  noteAtCursor,
  noteFromCursor,
  normalizeSelection,
  relativeLuminance,
  setSelectionBound,
  type RollBounds,
} from '../src/ui/a11y';

const BOUNDS: RollBounds = { length: 64, low: 24, high: 96, snap: 1 };
const chromatic = (pitch: number, dir: 1 | -1) => Math.max(24, Math.min(96, pitch + dir));

describe('contraste WCAG (X1)', () => {
  it('calcule les ratios connus', () => {
    expect(relativeLuminance('#000000')).toBe(0);
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21);
    expect(contrastRatio('#ffffff', '#8b6cff')).toBeCloseTo(3.69, 2); // ancien dégradé, sous le seuil
    expect(contrastRatio('#828ba0', '#222839')).toBeCloseTo(4.3, 1); // ancien --faint sur --panel3
  });

  it('les couleurs livrées passent 4,5:1 pour le petit texte', () => {
    const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
    const variable = (name: string) => {
      const m = new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(css);
      expect(m, `variable ${name}`).not.toBeNull();
      return m![1];
    };
    const faint = variable('--faint');
    for (const panel of ['--bg', '--panel', '--panel2', '--panel3']) {
      expect(contrastRatio(faint, variable(panel)), `--faint sur ${panel}`).toBeGreaterThanOrEqual(4.5);
    }
    const primary = /\.btn\.primary \{[^}]*linear-gradient\(135deg, (#[0-9a-f]{6}), (#[0-9a-f]{6})\)/i.exec(css);
    expect(primary, 'dégradé du bouton primaire').not.toBeNull();
    for (const stop of [primary![1], primary![2]]) {
      expect(contrastRatio('#ffffff', stop), `blanc sur ${stop}`).toBeGreaterThanOrEqual(4.5);
      // le survol éclaircit de 3 % (brightness(1.03)) : il doit passer aussi
      const hover = '#' + [1, 3, 5].map((i) => Math.min(255, Math.round(parseInt(stop.slice(i, i + 2), 16) * 1.03)).toString(16).padStart(2, '0')).join('');
      expect(contrastRatio('#ffffff', hover), `blanc sur ${stop} au survol`).toBeGreaterThanOrEqual(4.5);
    }
    // les deux autres dégradés que le harnais axe laisse passer en
    // « incomplete » vérifié par calcul (e2e/a11y.mjs) : accent et pads
    const accent = /\.btn\.accent \{[^}]*linear-gradient\(135deg, (#[0-9a-f]{6}), (#[0-9a-f]{6})\);[^}]*color: (#[0-9a-f]{6})/i.exec(css);
    expect(accent, 'dégradé du bouton accent').not.toBeNull();
    for (const stop of [accent![1], accent![2]]) {
      expect(contrastRatio(accent![3], stop), `texte accent sur ${stop}`).toBeGreaterThanOrEqual(4.5);
    }
    for (const panel of ['--panel2', '--panel3']) {
      expect(contrastRatio(variable('--text'), variable(panel)), `texte des pads sur ${panel}`).toBeGreaterThanOrEqual(4.5);
    }
    // Voice Sample Lab et en-têtes CrewOS : axe classe leur contraste
    // « incomplete » (fond empilé), ratios vérifiés ici (e2e/a11y.mjs)
    expect(contrastRatio('#eef1f6', '#0b0d12'), 'texte Voice Lab / page-head').toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ffd166', '#10131d'), 'voice-warn sur fieldset').toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ff8fa3', '#10131d'), 'voice-error sur fieldset').toBeGreaterThanOrEqual(4.5);
  });
});

describe('curseur clavier du piano roll (X1)', () => {
  it('borne et aligne le curseur sur la grille', () => {
    expect(clampRollCursor({ step: -4, pitch: 10 }, BOUNDS)).toEqual({ step: 0, pitch: 24 });
    expect(clampRollCursor({ step: 999, pitch: 200 }, BOUNDS)).toEqual({ step: 63, pitch: 96 });
    expect(clampRollCursor({ step: 3.4, pitch: 60 }, BOUNDS)).toEqual({ step: 3, pitch: 60 });
    expect(clampRollCursor({ step: 1, pitch: 60 }, { ...BOUNDS, snap: 2 / 3 }).step).toBeCloseTo(4 / 3);
  });

  it('déplace le curseur par cases de grille et degrés de hauteur', () => {
    const c = moveRollCursor({ step: 0, pitch: 60 }, 3, 2, BOUNDS, chromatic);
    expect(c).toEqual({ step: 3, pitch: 62 });
    const back = moveRollCursor(c, -10, -50, BOUNDS, chromatic);
    expect(back).toEqual({ step: 0, pitch: 24 });
    // hauteur selon la gamme : le pas fourni par la vue est respecté
    const scaleStep = (pitch: number, dir: 1 | -1) => pitch + dir * 2;
    expect(moveRollCursor({ step: 0, pitch: 60 }, 0, 1, BOUNDS, scaleStep).pitch).toBe(62);
  });

  it('trouve la note sous le curseur, bornes comprises/exclues', () => {
    const notes: Note[] = [
      { step: 4, len: 4, pitch: 60, vel: 0.8 },
      { step: 4, len: 2, pitch: 64, vel: 0.8 },
    ];
    expect(noteAtCursor(notes, { step: 4, pitch: 60 })).toBe(notes[0]);
    expect(noteAtCursor(notes, { step: 7, pitch: 60 })).toBe(notes[0]);
    expect(noteAtCursor(notes, { step: 8, pitch: 60 })).toBeNull(); // fin exclue
    expect(noteAtCursor(notes, { step: 5, pitch: 62 })).toBeNull();
    expect(noteAtCursor([], { step: 0, pitch: 60 })).toBeNull();
  });

  it('parcourt les notes en bouclant, sans sélection préalable', () => {
    const notes: Note[] = [
      { step: 8, len: 1, pitch: 62, vel: 0.8 },
      { step: 0, len: 1, pitch: 60, vel: 0.8 },
      { step: 8, len: 1, pitch: 59, vel: 0.8 },
    ];
    expect(cycleNote(notes, null, 1)?.step).toBe(0);
    expect(cycleNote(notes, null, -1)).toMatchObject({ step: 8, pitch: 62 });
    expect(cycleNote(notes, { step: 0, pitch: 60 }, 1)).toMatchObject({ step: 8, pitch: 59 });
    expect(cycleNote(notes, { step: 8, pitch: 62 }, 1)).toMatchObject({ step: 0, pitch: 60 });
    expect(cycleNote(notes, { step: 8, pitch: 59 }, -1)).toMatchObject({ step: 0, pitch: 60 });
    expect(cycleNote([], null, 1)).toBeNull();
  });

  it('crée une note au curseur, bornée à la fin du pattern', () => {
    expect(noteFromCursor({ step: 62, pitch: 60 }, BOUNDS, { len: 4, vel: 0.85 })).toEqual({ step: 62, len: 2, pitch: 60, vel: 0.85 });
    expect(noteFromCursor({ step: 0, pitch: 36 }, BOUNDS, { len: 2, vel: 0.9, slide: true })).toEqual({ step: 0, len: 2, pitch: 36, vel: 0.9, slide: true });
  });
});

describe('sélection numérique du sampler (X1)', () => {
  it('normalise ordre, bornes et longueur minimale', () => {
    expect(normalizeSelection(1.5, 0.5, 4)).toEqual([0.5, 1.5]);
    expect(normalizeSelection(-2, 99, 4)).toEqual([0, 4]);
    expect(normalizeSelection(2, 2, 4)).toEqual([2, 2.01]);
    expect(normalizeSelection(4, 4, 4)).toEqual([3.99, 4]);
    expect(normalizeSelection(0, 1, 0)).toBeNull();
    expect(normalizeSelection(Number.NaN, 1, 4)).toBeNull();
  });

  it('construit la sélection borne par borne depuis les champs', () => {
    // sans sélection : taper un début garde la fin du sample, puis la fin se règle
    let range = setSelectionBound(null, 'start', 0.5, 4);
    expect(range).toEqual([0.5, 4]);
    range = setSelectionBound(range, 'end', 1.5, 4);
    expect(range).toEqual([0.5, 1.5]);
    // une borne qui croise l'autre est ramenée à la longueur minimale
    expect(setSelectionBound(range, 'start', 2, 4)).toEqual([1.49, 1.5]);
    expect(setSelectionBound(range, 'end', 0.1, 4)).toEqual([0.5, 0.51]);
    // valeur illisible : la sélection ne bouge pas
    expect(setSelectionBound(range, 'start', Number.NaN, 4)).toEqual([0.5, 1.5]);
  });
});
