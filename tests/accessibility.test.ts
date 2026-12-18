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
import { shortPreview } from '../src/ui/views/CrewPresence';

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
    // Vague UX premium : fonds pleins partout, plus aucun dégradé sous
    // du texte (axe mesure tout, plus d'exception « vérifié par calcul »
    // pour primary/accent/pads). Ratios calculés sur les fonds réels.
    const primary = /\.btn\.primary \{ background: (#[0-9a-f]{6});/i.exec(css);
    expect(primary, 'fond plein du bouton primaire').not.toBeNull();
    expect(contrastRatio('#ffffff', primary![1]), `blanc sur ${primary![1]}`).toBeGreaterThanOrEqual(4.5);
    const primaryHover = /\.btn\.primary:hover \{ background: (#[0-9a-f]{6});/i.exec(css);
    expect(primaryHover, 'survol primaire').not.toBeNull();
    expect(contrastRatio('#ffffff', primaryHover![1]), 'blanc sur survol primaire').toBeGreaterThanOrEqual(4.5);
    const accent = /\.btn\.accent \{ background: (#[0-9a-f]{6});[^}]*color: (#[0-9a-f]{6})/i.exec(css);
    expect(accent, 'fond plein du bouton accent').not.toBeNull();
    expect(contrastRatio(accent![2], accent![1]), 'texte accent sur fond accent').toBeGreaterThanOrEqual(4.5);
    const studioCss = readFileSync(new URL('../src/ui/studio.css', import.meta.url), 'utf8');
    expect(studioCss).toMatch(/\.pad \{/);
    expect(studioCss).not.toMatch(/\.pad \{[^}]*gradient/);
    for (const panel of ['--panel2', '--panel3']) {
      expect(contrastRatio(variable('--text'), variable(panel)), `texte des pads sur ${panel}`).toBeGreaterThanOrEqual(4.5);
    }
    // Voice Sample Lab et en-têtes CrewOS : axe classe leur contraste
    // « incomplete » (fond empilé), ratios vérifiés ici (e2e/a11y.mjs)
    expect(contrastRatio('#eef1f6', '#0a0c11'), 'texte Voice Lab / page-head').toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ffd166', '#10131d'), 'voice-warn sur fieldset').toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ff8fa3', '#10131d'), 'voice-error sur fieldset').toBeGreaterThanOrEqual(4.5);
    // Bannière crew autonome (accueil + Agents, automatique partout) :
    // fond plein #171b2e, texte #eef1f6 — mesurable par axe, ratio prouvé.
    const unified = readFileSync(new URL('../src/unified/unified.css', import.meta.url), 'utf8');
    expect(unified).toMatch(/\.auto-crew-banner\{[^}]*background:#171b2e[^}]*color:#eef1f6/);
    expect(unified).not.toMatch(/\.auto-crew-banner\{[^}]*gradient/);
    expect(contrastRatio('#eef1f6', '#171b2e'), 'texte bannière crew autonome').toBeGreaterThanOrEqual(4.5);
  });

  it('CI #6/#7 : fonds pleins mesurables et ratios des catégories incomplete', () => {
    const styles = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
    const studioB = readFileSync(new URL('../src/ui/views/studio-b.css', import.meta.url), 'utf8');
    const agentsCrew = readFileSync(new URL('../src/ui/views/agents-crew.css', import.meta.url), 'utf8');
    const variable = (name: string) => {
      const m = new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(styles);
      expect(m, `variable ${name}`).not.toBeNull();
      return m![1];
    };
    const [bg, panel, panel2, panel3] = ['--bg', '--panel', '--panel2', '--panel3'].map(variable);
    const [text, muted, accentText, accent2, ok, warn] =
      ['--text', '--muted', '--accent-text', '--accent-2', '--ok', '--warn'].map(variable);
    const rule = (css: string, selector: string) => {
      // toutes les occurrences (media queries comprises) : le fond plein
      // doit être déclaré et aucun dégradé ne doit réapparaître
      const all = [...css.matchAll(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`, 'g'))];
      expect(all.length, `règle ${selector}`).toBeGreaterThan(0);
      return all.map((m) => m[1]).join('\n');
    };
    const pairs = (label: string, fgs: string[], bgs: string[]) => {
      for (const fg of fgs) for (const bgc of bgs) {
        expect(contrastRatio(fg, bgc), `${label} : ${fg} sur ${bgc}`).toBeGreaterThanOrEqual(4.5);
      }
    };

    // Héros Studio B (sb-eyebrow/guide/stats/crew-who, CI #7) : fond plein
    // --panel2, plus de dégradé panel2→panel illisible pour axe.
    expect(rule(studioB, '.sb-hero')).toContain('background: var(--panel2)');
    expect(rule(studioB, '.sb-hero')).not.toContain('gradient');
    pairs('héros sb (eyebrow/guide/stats/crew)', [accentText, muted, text], [panel2]);

    // Carte agent en cours + post-génération : fonds pleins, plus de dégradé.
    expect(rule(agentsCrew, '.cp-card.is-working')).toContain('background: var(--panel3)');
    expect(rule(agentsCrew, '.cp-card.is-working')).not.toContain('gradient');
    pairs('cp-card working (nom/rôle/dernier)', [text, muted], [panel3]);
    pairs('post-génération (titre/sous-titre)', [text, muted], ['#241e44']);

    // Bandeau agents (cp-strip-name/state idle/done/working/warn/error,
    // sélectionné) : fond plein --panel, états sur panel/panel2/#241e44.
    expect(rule(agentsCrew, '.cp-strip-item')).toContain('background: var(--panel)');
    pairs('cp-strip-name', [text], [panel, panel2, '#241e44']);
    pairs('cp-strip-state (idle/working/done/warn/error)',
      [muted, accent2, ok, warn, '#ff9aab'], [panel, panel2, '#241e44']);

    // Chips et genres (chip, chip.on, genre.on, CI #6/#7).
    pairs('chip', [muted, text], [panel2]);
    pairs('chip.on', [text], ['#251f45']);
    pairs('genre (nom/description)', [text, muted], [panel2, '#241e44']);

    // Boutons seg (Réglages « Mode par défaut », moteur des agents, CI #6/#7) :
    // fond plein --bg hors sélection, --panel3 en .on ; libellés sur carte.
    expect(rule(styles, '.seg button')).toContain('background: var(--bg)');
    pairs('seg non sélectionné', [muted], [bg]);
    pairs('seg.on', [text], [panel3]);
    pairs('label moteur sur carte', [muted], [panel]);

    // Fil d'activité (.msg .done.bubble p, bulles tool/warn/error).
    // Règles déplacées dans studio.css (lot fiab5, graphe initial).
    const studio = readFileSync(new URL('../src/ui/studio.css', import.meta.url), 'utf8');
    expect(rule(studio, '.bubble.tool')).toContain('background: var(--panel)');
    pairs('bubble done (texte/qui)', [text, muted], [panel2]);
    pairs('bubble tool', [muted], [panel]);
    pairs('bubble error', [text, muted], ['#2a141a']);

    // Texte muted isolé (.muted.grow.small séquenceur, inspecteur --panel).
    pairs('muted sur panneaux', [muted], [bg, panel, panel2, panel3]);

    // Boutons glyphe ▲/▼ « Plus aigu / Plus grave » (seule exception ajoutée
    // à la liste « connu » du harnais) + Effacer/Fermer de la barre de note.
    pairs('note-tools (aigu/grave, survol)', [text], [panel2, panel3]);
    pairs('note-tools danger', ['#ff9aab'], [panel2, panel3]);

    // Initiales d'avatar agents (#0b0d12 sur les 12 couleurs CREW réelles).
    const types = readFileSync(new URL('../src/crew-roster.ts', import.meta.url), 'utf8');
    const crewColors = [...types.matchAll(/color: '(#[0-9a-f]{6})'/gi)].map((m) => m[1]);
    expect(crewColors).toHaveLength(12);
    pairs('initiale avatar agent', ['#0b0d12'], crewColors);
  });
});

describe('CI #16 : button-name, label-in-name, landmarks, contraste mesurable', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

  it('transport desktop : Annuler/Rétablir ont un nom même libellé masqué (821–1349 px)', () => {
    const chrome = read('../src/unified/MobileChrome.tsx');
    expect(chrome).toContain('aria-label="Annuler"');
    expect(chrome).toContain('aria-label="Rétablir"');
    // le masquage CSS qui rendait le nom vide existe toujours (densité PC)
    expect(read('../src/unified/unified.css')).toContain('.unified-transport-btn-label{display:none}');
  });

  it('séquenceur : le texte visible « ×N » du roll (et ↗) est dans le nom accessible', () => {
    const seq = read('../src/ui/views/SequencerView.tsx');
    expect(seq).toContain('roll ×${list.length}');
    expect(seq).toContain('glissé ↗');
  });

  it('un seul landmark main : la coquille unifiée, surfaces embarquées en div/section', () => {
    expect(read('../src/unified/UnifiedApp.tsx')).toContain('<main id="unified-main"');
    expect(read('../src/unified/VoiceSampleLab.tsx')).not.toContain('<main');
    expect(read('../src/ui/App.tsx')).toContain("const MainTag = embedded ? 'div' : 'main'");
    expect(read('../src/crewos/App.tsx')).toContain('hideSidebar ? (');
    expect(read('../src/crewos/App.tsx')).toContain('<div className="main">{crewMain}</div>');
  });

  it('Plugins internes : group de boutons, pas list sans listitem', () => {
    const plugins = read('../src/unified/InternalPlugins.tsx');
    expect(plugins).toContain('role="group" aria-label="Plugins"');
    expect(plugins).not.toContain('role="list"');
  });

  it('agents+toast : rien qui rende le contraste non mesurable', () => {
    const noComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
    const agentsCrew = noComments(read('../src/ui/views/agents-crew.css'));
    // texte clippé (line-clamp), scroll asynchrone (smooth CSS) et snap
    // horizontal rendaient la re-mesure axe « incomplete » (x63)
    expect(agentsCrew).not.toContain('line-clamp');
    expect(agentsCrew).not.toContain('scroll-behavior: smooth');
    expect(agentsCrew).not.toContain('scroll-snap');
    // colonne crew sticky bornée et scrollable : bas des cartes atteignable
    expect(agentsCrew).toMatch(/\.cv-crew \{[^}]*max-height: calc\(100dvh - 170px\); overflow-y: auto/);
    const styles = noComments(read('../src/ui/styles.css'));
    expect(styles).not.toContain('scroll-snap');
    // fonds pleins : ghost et toast (texte + fermeture), jamais transparent
    expect(styles).toMatch(/\.btn\.ghost \{ background: var\(--panel2\)/);
    expect(styles).toMatch(/\.toast \{ background: var\(--panel3\); color: var\(--text\)/);
    expect(styles).toContain('.toast.error .toast-close { background: #2c151c; }');
    // accueil : même borne sur la colonne crew sticky
    expect(read('../src/unified/unified.css')).toMatch(/\.daw-crew\{[^}]*max-height:calc\(100dvh - 170px\);overflow-y:auto/);
    // aperçu carte tronqué dans le DOM, pas clippé en CSS
    expect(shortPreview('court')).toBe('court');
    expect(shortPreview('x'.repeat(300))).toHaveLength(140);
    expect(shortPreview('x'.repeat(300)).endsWith('…')).toBe(true);
  });

  it('ratios agents+toast ≥ 4,5:1 sur les fonds réels', () => {
    const pairs: Array<[string, string, string]> = [
      // toast info (panel3) et erreur (#2c151c) : texte et fermeture
      ['toast texte', '#eef1f6', '#222839'], ['toast fermeture', '#aeb8cc', '#222839'],
      ['toast erreur texte', '#eef1f6', '#2c151c'], ['toast erreur fermeture', '#aeb8cc', '#2c151c'],
      // lecteur compact Agents : segments sur fond et sur remplissage
      ['pb-seg', '#aeb8cc', '#0a0c11'], ['pb-seg rempli', '#aeb8cc', '#3a3170'],
      ['pb-seg actif rempli', '#eef1f6', '#3a3170'], ['pb-eyebrow', '#2dd4bf', '#171233'],
      // pipeline automatique
      ['pipeline', '#c6cbe0', '#171b2e'], ['pipeline fait', '#b8f2a6', '#123324'],
      ['pipeline en cours', '#ffd166', '#171b2e'],
    ];
    for (const [label, fg, bg] of pairs) {
      expect(contrastRatio(fg, bg), `${label} : ${fg} sur ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
    // noms d'agents colorés + badges d'état du fil, sur les 3 fonds de bulle
    const roster = read('../src/crew-roster.ts');
    const crewColors = [...roster.matchAll(/color: '(#[0-9a-f]{6})'/gi)].map((m) => m[1]);
    expect(crewColors).toHaveLength(12);
    for (const bg of ['#12151f', '#1a1f2d', '#2a141a']) {
      for (const fg of [...crewColors, '#aeb8cc', '#8ee6b0', '#ffb347', '#ff9aab', '#2dd4bf']) {
        expect(contrastRatio(fg, bg), `fil : ${fg} sur ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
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
