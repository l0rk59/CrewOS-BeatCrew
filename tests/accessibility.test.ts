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
import { deriveCrewStatus, shortPreview } from '../src/ui/views/CrewPresence';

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

describe('inf17 a11y : run #24 (label-in-name, cibles 24px, débordements)', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

  it('segments lecteur : le nom accessible commence par le libellé visible', () => {
    // « Refr. »/« Cplt 1 » visibles, « Aller à la section Refrain… » en
    // aria-label = label-content-name-mismatch ×5 (Agents/Morceau/Mixeur)
    const player = read('../src/ui/views/PlayerB.tsx');
    expect(player).toContain('aria-label={`${shortSectionLabel(s.name)} — aller à la section ${s.name}');
    // cibles ≥ 24px à 320px : plancher + passage à la ligne, pas d'écrasement
    const pb = read('../src/ui/views/player-b.css');
    expect(pb).toMatch(/\.pb-seg\{[^}]*min-width:24px/);
    expect(pb).toMatch(/\.pb-progress\{[^}]*flex-wrap:wrap/);
  });

  it('sliders et grilles : jamais écrasés sous 24px ni débordants à 320px', () => {
    const styles = read('../src/ui/styles.css');
    expect(styles).toMatch(/input\[type='range'\] \{[^}]*min-width: 24px/);
    expect(styles).toContain('grid-template-columns: minmax(0, 92px) minmax(24px, 1fr) minmax(0, 52px)');
    expect(styles).toContain('minmax(min(260px, 100%), 1fr)');
    expect(styles).toContain('.grid2 > * { min-width: 0; }');
    expect(styles).toContain('.row > .field { flex: 1 1 160px; min-width: 0; }');
    expect(styles).toContain('.card p, .card span, .card li, .card dd { overflow-wrap: anywhere; }');
    // summary et titre-ancre « Tes goûts » : plancher 24px aussi à la souris
    expect(styles).toContain('summary { min-height: 24px; }');
    expect(styles).toMatch(/#panneau-gouts \{ min-height: 24px/);
    const agents = read('../src/ui/views/agents-crew.css');
    expect(agents).toMatch(/\.cv-advanced-genre > summary \{[^}]*min-height: 44px/);
  });

  it('exports Projet et rack Mixeur : texte/lignes qui passent à la ligne', () => {
    const studioB = read('../src/ui/views/studio-b.css');
    // .btn nowrap imposait la largeur des libellés longs (+332px phone)
    expect(studioB).toMatch(/\.sb-export-grid \.btn \{[^}]*white-space: normal/);
    expect(studioB).toMatch(/\.sb-rack \.row \{ flex-wrap: wrap; \}/);
    expect(studioB).toMatch(/\.sb-rack \.row > \.grow \{ flex: 1 1 200px; \}/);
  });

  it('boutons/seg/filtre : aucun nowrap ne force un débordement à 320px', () => {
    const styles = read('../src/ui/styles.css');
    // cause commune Projet/Réglages/Synchro/Spotify (run #24)
    expect(styles).toMatch(/\.btn \{[^}]*white-space: normal; max-width: 100%/);
    expect(styles).not.toMatch(/\.btn \{[^}]*white-space: nowrap/);
    expect(styles).toMatch(/\.seg \{[^}]*flex-wrap: wrap; max-width: 100%/);
    expect(styles).toMatch(/\.seg button \{[^}]*white-space: normal/);
    const crewos = read('../src/crewos/styles.css');
    expect(crewos).toContain('min-width:min(280px,100%)');
    // pas du séquenceur ≥ 24px même avec inspecteur à 1280px (23px mesurés)
    expect(read('../src/ui/views/SequencerView.tsx')).toContain('minmax(24px, 1fr)');
    expect(read('../src/ui/studio.css')).toContain('.seq-scroll { overflow-x: auto; }');
  });

  it('fermetures de bannières : icône SVG, pas un glyphe ✕ seul', () => {
    // axe : « Element content contains only non-text characters » =
    // contraste incomplete non vérifié, compté échec par le harnais
    for (const f of ['../src/ui/views/AutoCrewBanner.tsx', '../src/unified/AutoDownloadBanner.tsx', '../src/unified/HearingBanner.tsx']) {
      const src = read(f);
      expect(src, f).toContain('<Icon name="close"');
      expect(src, f).not.toMatch(/>\s*✕\s*</);
    }
  });
});

describe('inf18 a11y : ModelLab état-dépendant (chargement, glyphes, badge)', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

  it('les squelettes de chargement surface portent le h1 de la page', () => {
    // ModelLab = premier module paresseux de la séquence e2e:a11y +
    // rendu synchrone lourd : sous charge, axe mesurait le fallback
    // « Chargement du module… » sans h1 (page-has-heading-one), échec
    // selon la charge. Le fallback porte désormais le titre du module.
    const crewos = read('../src/crewos/App.tsx');
    expect(crewos).toContain('module-loading');
    expect(crewos).toContain('<h1>{APP_LABELS[route.app]}</h1>');
    // coquille : h1 seulement quand le squelette est le contenu principal
    const shell = read('../src/unified/UnifiedApp.tsx');
    expect(shell).toContain('heading ? <h1>Chargement de {label}…</h1>');
    expect(shell.match(/heading \/>/g)).toHaveLength(3);
    expect(shell).toContain('<Loading label="l’aide" />');
    // chargement du workspace CrewOS : titre présent dès l'attente
    expect(read('../src/crewos/core/store.tsx')).toContain('<h1>CrewOS BeatCrew</h1>');
    // harnais : mesure à état stable, échec rapporté si chargement infini
    const harness = read('../e2e/a11y.mjs');
    expect(harness).toContain("'.unified-loading, .module-loading'");
    expect(harness).toContain('axe mesure quand même');
  });

  it('fermetures état-dépendantes : SVG, pas un glyphe seul', () => {
    // alerte stockage (état dégradé/récupéré), notice coquille et toast :
    // même classe que les bannières inf17, visibles seulement selon
    // l'état — d'où l'échec intermittent. Glyphe seul = contraste
    // incomplete non vérifié = échec du harnais.
    const store = read('../src/crewos/core/store.tsx');
    expect(store).toContain('aria-label="Masquer l’alerte de stockage"');
    expect(store).not.toMatch(/>\s*✕\s*</);
    const shell = read('../src/unified/UnifiedApp.tsx');
    expect(shell).toContain('function CloseIcon()');
    expect(shell.match(/<CloseIcon \/>/g)).toHaveLength(2);
    expect(shell).not.toMatch(/>\s*×\s*</);
  });

  it('bouton accent ModelLab : fond teal dans le scope CrewOS aussi', () => {
    // .btn.accent (ui) fond écrasé par .crewos-scope .btn chargé après,
    // couleur sombre conservée : 1,01:1 mesuré par axe sur « Activer »
    // (état modèle non téléchargé). Ratio de la paire livrée ≥ 4,5:1.
    const crewos = read('../src/crewos/styles.css');
    expect(crewos).toContain('.btn.accent { background: #2dd4bf; border-color: #2dd4bf; color: #04261d; }');
    expect(contrastRatio('#04261d', '#2dd4bf')).toBeGreaterThanOrEqual(4.5);
  });

  it('details ModelLab ouverts : aucun débordement à 320px', () => {
    // matrice de complétude : noms en un mot à barres obliques, +924px
    // mesurés à 320px details ouverts (état que le harnais ne visite pas)
    const crewos = read('../src/crewos/styles.css');
    expect(crewos).toContain('.panel p, .panel li, .panel summary, .card p, .card li { overflow-wrap: anywhere; }');
  });

  it('badge non-lus : pas d’aria-label sur un span sans rôle', () => {
    // aria-prohibited-attr (incomplete axe) dès que l'inbox a du non-lu ;
    // le texte visible « N non lu(s) » dit déjà tout.
    const crewos = read('../src/crewos/App.tsx');
    expect(crewos).not.toContain('messages non lus');
    expect(crewos).toContain('<span className="badge">{unread} non lu');
  });
});

describe('inf19 a11y : états ouverts/vides/erreur des écrans cœur', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

  it('recherche : l’option combobox est cliquable, aucun button imbriqué', () => {
    // Mesuré desktop+phone : nested-interactive ×12 dès que la recherche
    // globale a des résultats (<button> dans li[role=option]).
    const shell = read('../src/unified/UnifiedApp.tsx');
    expect(shell).toContain('role="option" aria-selected={i === hitCursor}');
    expect(shell).not.toMatch(/role="option"[^>]*>\s*<button/);
    const css = read('../src/unified/unified.css');
    expect(css).toContain('.unified-hits li[role="option"]{width:100%;min-height:44px');
    // harnais : états recherche/panneaux/premier lancement verrouillés
    const harness = read('../e2e/a11y.mjs');
    for (const state of ['recherche-resultats', 'recherche-vide', 'premier-lancement', 'accueil-vide', 'creation-en-cours']) {
      expect(harness, state).toContain(state);
    }
  });

  it('erreur de surface : h1 quand elle est le contenu principal', () => {
    // Mesuré chunk aborté : page-has-heading-one, l'écran d'erreur
    // remplaçait la surface avec un simple h2 (même classe que le
    // squelette de chargement inf18).
    const shell = read('../src/unified/UnifiedApp.tsx');
    expect(shell).toContain("const Title = this.props.heading ? 'h1' : 'h2';");
    expect(shell.match(/heading onRetry/g)).toHaveLength(2);
  });

  it('aucun aria-label sans rôle sur p/div (aria-prohibited-attr)', () => {
    // Mesuré sur le Mixeur (inspecteur piste) ; même classe sur les
    // panneaux cibles de lien profond et les barres d'énergie.
    expect(read('../src/ui/TrackEditor.tsx')).not.toContain('aria-label="Source du son de la piste"');
    const exec = read('../src/crewos/apps/ExecutorPanels.tsx');
    expect(exec).toContain('className="energy-row" role="img" aria-label=');
    expect(exec).toContain('id="panneau-sante" tabIndex={-1} role="group" aria-label=');
    expect(read('../src/packs/PacksPanel.tsx')).toContain('id="panneau-telechargements" tabIndex={-1} role="group" aria-label=');
    expect(read('../src/ui/views/VersionsLiveView.tsx')).toContain('id="ab-serie" tabIndex={-1} role="group" aria-label=');
  });

  it('boutons glyphe seul état-dépendants : SVG, pas de caractère', () => {
    // Point d'automation choisi, note piano roll, cadenas mixeur
    // (details effets), favori SampleVault (sample présent) : glyphe
    // seul = contraste incomplete non vérifié = échec du harnais.
    expect(read('../src/ui/AutomationEditor.tsx')).not.toMatch(/>\s*[▲▼]\s*</);
    expect(read('../src/ui/views/PianoRollView.tsx')).not.toMatch(/>\s*[▲▼]\s*</);
    expect(read('../src/ui/views/MixerView.tsx')).not.toContain('>🔒</Chip>');
    expect(read('../src/crewos/apps/SampleVault.tsx')).not.toContain("{s.favorite ? '★' : '☆'}");
    const icon = read('../src/ui/Icon.tsx');
    for (const name of ['chevronU', 'chevronD', 'lock', 'unlock']) expect(icon).toContain(`${name}:`);
    // exemption harnais des glyphes piano roll retirée avec eux
    expect(read('../e2e/a11y.mjs')).not.toContain('Plus aigu');
  });

  it('label-in-name : le texte visible commence le nom accessible', () => {
    // Pad de rythme et bibliothèque sampler : visibles seulement dans
    // leurs états (orchestration, samples présents).
    expect(read('../src/ui/Pts2Panel.tsx')).toContain('aria-label={`Tape ton rythme ici');
    expect(read('../src/ui/views/SamplerView.tsx')).not.toContain('aria-label={`Sample ${s.name}');
    const plugins = read('../src/unified/InternalPlugins.tsx');
    expect(plugins).toContain('<span aria-hidden="true">{inst.locked.includes(spec.id)');
    expect(plugins).toContain('aria-label={`CC : effacer');
  });

  it('alerte stockage : emoji masqué, fermeture ≥ 24 px', () => {
    const store = read('../src/crewos/core/store.tsx');
    expect(store).toContain('<span aria-hidden="true">{status.phase');
    expect(store).toContain('style={{ minWidth: 24, minHeight: 24 }}');
  });
});

describe('inf20 a11y : zones défilantes texte-seul, état post-création', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

  it('fil agents rempli : région défilante focalisable au clavier', () => {
    // Mesuré état post-création (fil de 12+ messages, desktop
    // 1240–1679 px : .cv-feed max-height 52dvh) :
    // scrollable-region-focusable ×1. Le fil vide des sondes semées
    // ne défile pas, seul le harnais CI (après création autonome +
    // génération) le remplit assez pour échouer.
    const agents = read('../src/ui/views/AgentsView.tsx');
    expect(agents).toContain('className="cv-feed" ref={feedRef} aria-live="polite" tabIndex={0} role="region"');
    expect(agents).toContain('aria-label="Fil d’activité des agents (défile avec les flèches)"');
    const css = read('../src/ui/views/agents-crew.css');
    expect(css).toContain('.cv-feed { max-height: 52dvh; overflow-y: auto;');
  });

  it('même classe : historique discussion, notices, données, listes statiques', () => {
    // Zones max-height + overflow auto sans aucun focalisable dedans :
    // même violation dès qu'elles débordent (historique long, details
    // ouvert, liste remplie). Les listes à boutons n'en ont pas besoin.
    expect(read('../src/ui/views/CrewChat.tsx')).toContain('role="log"\n          tabIndex={0}');
    expect(read('../src/ui/views/SettingsView.tsx')).toContain('<pre className="notices" tabIndex={0}>');
    // Notices licences details ouvert à 320 px : débordement mesuré
    // 205 px (scroll interne supprimé en mobile, jeton incassable).
    expect(read('../src/ui/studio.css')).toMatch(/\.notices \{[^}]*white-space: pre-wrap; overflow-wrap: anywhere;/);
    expect(read('../src/crewos/apps/PhaseModules.tsx').match(/<pre className="data-pre" tabIndex=\{0\}>/g)).toHaveLength(2);
    for (const rel of [
      '../src/crewos/apps/EarLab.tsx',
      '../src/crewos/apps/LiveModulePanels.tsx',
    ]) expect(read(rel), rel).toContain('<ul className="feed" tabIndex={0}>');
    expect(read('../src/crewos/apps/ExecutorPanels.tsx')).toContain('<ul className="feed" tabIndex={0}>{searchHits.map');
    expect(read('../src/crewos/apps/PhaseModules.tsx')).toContain('<ul className="feed" tabIndex={0}>{FREE_SOURCES.map');
    expect(read('../src/crewos/apps/SyncBridge.tsx')).toContain('<ul className="feed mono" tabIndex={0}>');
    // Hub : seule la liste activité (statique) est focalisable, la
    // boîte de réception garde ses boutons comme seuls arrêts Tab.
    const hub = read('../src/crewos/apps/Hub.tsx');
    expect(hub.match(/<ul className="feed" tabIndex=\{0\}>/g)).toHaveLength(1);
    expect(hub.match(/<ul className="feed">/g)).toHaveLength(1);
  });

  it('boutons M/S séquenceur : ratios des trois états, catégorie connue du harnais', () => {
    // Mesuré état rempli desktop : contraste incomplete non vérifié
    // ×16 (8 pistes × M/S). Axe classe tout texte d'une lettre
    // « shortTextContent » incomplete ; la regex Muet|Solo du harnais
    // ne matchait que le sélecteur aria-label du mixeur, pas le
    // sélecteur par classes du séquenceur. Catégorie structurelle
    // .ms + ratios calculés ici, comme les autres catégories connues.
    const studio = read('../src/ui/studio.css');
    const styles = read('../src/ui/styles.css');
    const variable = (name: string) => new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(styles)![1];
    expect(studio).toContain('.ms button { width: 28px; height: 28px;');
    expect(studio).toMatch(/\.ms button \{[^}]*background: var\(--bg\); color: var\(--muted\)/);
    expect(contrastRatio(variable('--muted'), variable('--bg')), 'M/S au repos').toBeGreaterThanOrEqual(4.5);
    const mute = /\.ms button\.m\.on \{ background: (#[0-9a-f]{6}); color: (#[0-9a-f]{6})/i.exec(studio);
    const solo = /\.ms button\.s\.on \{ background: (#[0-9a-f]{6}); color: (#[0-9a-f]{6})/i.exec(studio);
    expect(mute, 'état muet').not.toBeNull();
    expect(solo, 'état solo').not.toBeNull();
    expect(contrastRatio(mute![2], mute![1]), 'M actif').toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(solo![2], solo![1]), 'S actif').toBeGreaterThanOrEqual(4.5);
    expect(read('../e2e/a11y.mjs')).toContain('.voice-lab, .page-head, .ms');
  });

  it('harnais : premier lancement mesurable en Chromium sandboxé local', () => {
    // La boucle premier-lancement/accueil-vide (inf19) créait son
    // contexte hors openUnified, sans interception E2E_ROUTE : ces
    // états n'étaient mesurables dans aucun environnement local
    // sandboxé (localhost refusé), seulement en CI. Inerte en CI.
    const lib = read('../e2e/lib.mjs');
    expect(lib).toContain('export async function installRoute(context, extra = {})');
    expect(lib).toContain("if (process.env.E2E_ROUTE !== '1') return;");
    expect(lib).toContain('await installRoute(context, extra);');
    expect(read('../e2e/a11y.mjs')).toContain("await installRoute(context, { '/__axe.js': axeSource });");
  });
});

describe('inf21 a11y : verdict/lecteur mesurés, navigation unique, glyphes coquille', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

  it('navigation doublée : un seul skip link, celui de la coquille en embarqué', () => {
    // Mesuré sur écran BeatCrew embarqué (Morceau, 3 largeurs) : deux
    // « Aller au contenu » au clavier, #unified-main (coquille) puis
    // #main (app embarquée). Même règle que le landmark main.
    const app = read('../src/ui/App.tsx');
    expect(app).toContain('{!embedded && <a className="skip" href="#main">Aller au contenu</a>}');
    expect(read('../src/unified/UnifiedApp.tsx')).toContain('<a className="unified-skip" href="#unified-main">Aller au contenu</a>');
  });

  it('glyphes texte seuls de la coquille remplacés par des SVG', () => {
    // ☰ ⋯ ▶/❚❚ ↩/↪ −/+ et icônes d'onglets : axe les classait
    // contraste incomplete non vérifié + label-content-name-mismatch
    // sur chaque écran (2 règles incomplete permanentes, bruit qui
    // masque les vrais). SVG aria-hidden, nom porté par aria-label
    // ou le libellé visible.
    const unified = read('../src/unified/UnifiedApp.tsx');
    for (const glyph of ['>☰<', '>⋯<', '>🎛️<', '{t.icon}']) {
      expect(unified, glyph).not.toContain(glyph);
    }
    expect(unified).toContain('SHELL_ICONS');
    const chrome = read('../src/unified/MobileChrome.tsx');
    for (const glyph of ["'❚❚'", "'▶'", '>↩<', '>↪<', '>−<', '>+<']) {
      expect(chrome, glyph).not.toContain(glyph);
    }
    expect(chrome).toContain("<Icon name={playing && !paused ? 'pause' : 'play'} size={20} />");
    // Bannières sans geste : emoji seul = contraste incomplete
    // inconnu, échec du harnais dès qu'elles sont visibles en CI
    // (téléchargement automatique pendant la mesure).
    expect(read('../src/unified/AutoDownloadBanner.tsx')).toContain('<Icon name="download" size={18} />');
    expect(read('../src/unified/HearingBanner.tsx')).toContain('<Icon name="speaker" size={18} />');
    expect(read('../src/unified/UpdateBanner.tsx')).toContain('<Icon name="upload" size={18} />');
    expect(read('../src/ui/views/AutoCrewBanner.tsx')).toContain('<Icon name="play" size={14} /> Écouter');
  });

  it('harnais : états verdict/lecteur/toast long et navigation unique mesurés', () => {
    const harness = read('../e2e/a11y.mjs');
    for (const state of ['verdict-ready', 'verdict-preview-lecture', 'verdict-current-pause',
      'lecteur-demarrage', 'toast-erreur-longue', 'navigation-unique']) {
      expect(harness, state).toContain(state);
    }
    // Simulation fidèle au store, jamais un affaiblissement : les
    // mêmes checkScreen/règles que les autres écrans.
    expect(harness).toContain("st.setAutoCrew({");
    expect(harness).toContain('skipLinks === 1 && navAudit.navs === 1 && navAudit.mains === 1');
  });
});

describe('inf22 a11y : états non mesurés, console boot, focus', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

  it('harnais : post-création simulé fidèle, plus de génération réelle attendue', () => {
    // Crew du boot + génération manuelle par largeur : >600 s sur VM,
    // timeout CI partagé avec e2e:core (qui prouve la création réelle).
    // Le harnais a11y simule le même DOM dans le store, déterministe.
    const harness = read('../e2e/a11y.mjs');
    expect(harness).toContain('simulatePostCreation');
    expect(harness).toContain('crewDone: true');
    expect(harness).not.toContain('generateBeat');
    expect(harness).not.toContain('waitAutoCrew');
    // ids d'agents réels du roster dans la simulation (un id inventé
    // crashait CrewPresence en sonde : voir ci-dessous)
    for (const id of ['director', 'producer', 'arranger', 'mix', 'master', 'critic']) {
      expect(harness, id).toContain(`['${id}',`);
    }
    const lib = read('../e2e/lib.mjs');
    expect(lib).toContain('crewDone = false');
    expect(lib).toContain("localStorage.setItem('beatcrew.auto-crew.v1'");
  });

  it('harnais : zéro erreur console et états menus/erreurs/zoom mesurés', () => {
    const harness = read('../e2e/a11y.mjs');
    for (const state of ['accueil-post-creation', 'post-creation', 'erreur-generation',
      'menu-genre-ouvert', 'menu-catalogue-ouvert', 'capture-erreur', 'menu-a11y-ouvert',
      'prefs-a11y-toutes', 'liste-${tab}', 'crew-erreur', 'crew-off+audition',
      'zoom-texte-200-accueil', 'zoom-texte-200-agents', 'zoom-texte-200-morceau',
      'console-zero-erreur', 'premier-lancement-console', 'onboarding-focus']) {
      expect(harness, state).toContain(state);
    }
    expect(harness).toContain('function consoleState(label, errors)');
  });

  it('agent inconnu dans le fil : affichage neutre, jamais un crash', () => {
    // Mesuré en sonde inf22 : « Cannot set properties of undefined
    // (setting 'last') » — tout l'écran Créer tombait sur un id hérité.
    const presence = read('../src/ui/views/CrewPresence.tsx');
    expect(presence).toContain('const slot = out[e.agent];');
    expect(presence).toContain("CREW[id] ?? { name: 'Agent'");
    expect(presence).toContain('aria-valuetext="En cours"');
    const agents = read('../src/ui/views/AgentsView.tsx');
    expect(agents).toContain("CREW[e.agent] ?? { name: 'Agent'");
    expect(agents).toContain('CREW[e.agent]?.name ?? e.agent');
    // comportement réel : l'orphelin est ignoré, les vrais agents comptent
    const status = deriveCrewStatus([
      { id: 1, time: 1, agent: 'inconnu' as never, kind: 'done', text: 'hérité' },
      { id: 2, time: 2, agent: 'drums', kind: 'done', text: 'batterie posée' },
    ], false);
    expect(status.drums).toMatchObject({ state: 'done', count: 1 });
    expect(status.bass).toMatchObject({ state: 'idle', count: 0 });
  });

  it('focus clavier des champs : contour visible, contraste forcé suivi', () => {
    // outline:none écrasait le :focus-visible global (même spécificité,
    // plus tardif) : seul le bord changeait de couleur au clavier.
    const styles = read('../src/ui/styles.css');
    expect(styles).not.toMatch(/\.input, select, textarea \{[^}]*outline: none/);
    expect(styles).toContain('.input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 3px solid #8ee6b0;');
    expect(styles).toContain('@media (forced-colors: active)');
  });

  it('onboarding fermé : le focus revient au contenu, pas à BODY', () => {
    const shell = read('../src/unified/UnifiedApp.tsx');
    expect(shell).toContain("document.getElementById('unified-main')?.focus({ preventScroll: true });");
    expect(shell).toContain("if (!document.querySelector('.unified-onboarding'))");
  });

  it('zoom texte 200 % à 320px et cible sous sticky : causes corrigées', () => {
    // Mesuré harnais inf22 : débordement 154px sur l'accueil (bouton
    // « Créer un morceau » 418px en min-content) et target-size desktop
    // (résumé d'accordéon recouvert par la barre CTA sticky).
    const unified = read('../src/unified/unified.css');
    expect(unified).toContain('.daw-project-actions button,.daw-link{max-width:100%;white-space:normal;overflow-wrap:anywhere}');
    expect(unified).toMatch(/\.daw-panel-head\{[^}]*flex-wrap:wrap/);
    expect(unified).toContain('scroll-padding-bottom:110px');
    expect(read('../src/ui/views/player-b.css')).toMatch(/\.pb-vol\{[^}]*flex-wrap:wrap/);
    // zoom 200 % desktop : libellé du rail coupé (contraste incomplete
    // non vérifié), recherche écrasée, transport tronqué à droite.
    expect(unified).toContain('.unified-sub-label{font-size:.88rem;font-weight:620;line-height:1.2;max-width:100%;overflow-wrap:anywhere}');
    expect(unified).toMatch(/\.unified-top\{[^}]*flex-wrap:wrap/);
    expect(unified).toContain('.unified-search{position:relative;flex:1 1 220px;min-width:min(220px,100%);max-width:560px}');
    expect(unified.match(/\.unified-transport-mini\{[^}]*flex-wrap:wrap/g)).toHaveLength(2);
    // bouton lecture : le libellé rem ne déborde plus du cercle fixe
    const pb = read('../src/ui/views/player-b.css');
    expect(pb).toContain('.pb-play{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-width:88px;min-height:88px;');
    expect(pb).not.toMatch(/\.pb-play\{[^}]*width:88px;height:88px/);
    // brief : dégagement sous la barre CTA sticky + re-mesure
    // target-size du harnais (vraie petite cible = échec inchangé)
    expect(read('../src/ui/views/agents-crew.css')).toContain('.cv-brief { padding-bottom: 110px; }');
    const harness = read('../e2e/a11y.mjs');
    expect(harness).toContain('__a11yTargetEls');
    expect(harness).toContain("values: ['target-size']");
    expect(read('../e2e/a11y.mjs')).toContain("document.querySelector('.unified-main')?.scrollTo(0, 0);");
  });

  it('capture globale : nom de landmark unique, même sur Capturer une idée', () => {
    // Deux form landmarks « Capture express d’idée » quand le raccourci
    // global s'ouvre par-dessus l'écran IdeaCatcher (landmark-unique).
    expect(read('../src/unified/MobileChrome.tsx'))
      .toContain('aria-label="Capture express d’idée — raccourci global"');
    expect(read('../src/crewos/apps/IdeaCatcher.tsx'))
      .toContain('aria-label="Capture express d’idée"');
  });
});

describe('inf23 a11y : folds ouverts, dialogue, fermetures, live regions', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

  it('harnais : états inf23 mesurés, mêmes règles axe partout', () => {
    const harness = read('../e2e/a11y.mjs');
    for (const state of ['details-ouverts-${v}', 'sheet-agent', 'sheet-focus',
      'focus-fermetures', 'menu-prefs-toutes', 'liste-filtre-vide',
      'dl-running', 'dl-waiting-network', 'dl-error', 'live-regions',
      'landscape', 'tablet', 'text-spacing320:accueil',
      'chunk-mort', 'premier-lancement-clavier']) {
      expect(harness, state).toContain(state);
    }
    expect(harness).toContain('setAutoDownloadState');
    // zoom texte 200 % phone aussi (desktop + 320 seulement avant)
    expect(harness).toContain("['phone', { ...devices['Pixel 7'] }], ['zoom320'");
  });

  it('carte Pts2Panel ouverte : currentTarget lu avant setState, pas de crash', () => {
    // Mesuré harnais inf23 aux 3 largeurs : « Cannot read properties
    // of null (reading 'open') » — l'updater tournait après le
    // dispatch, currentTarget null. Album/fusion jamais dépliés avant.
    const pts2 = read('../src/ui/Pts2Panel.tsx');
    expect(pts2).toContain('const open = e.currentTarget.open;');
    expect(pts2).not.toContain('o[id] === e.currentTarget.open');
  });

  it('pads : nom depuis le contenu visible, pas d’aria-label collé', () => {
    // label-content-name-mismatch axe ×2 à 320px folds ouverts
    // (« Open hatA, pad 5 » contre texte visible « Open hat » + « A »).
    const pads = read('../src/ui/views/PadsView.tsx');
    expect(pads).not.toContain('aria-label={p ? `${p.label}${KEY_LABELS[i]}');
    expect(pads).toContain('<span className="sr-only">{p ? `, pad ${i + 1}`');
  });

  it('dialogue agent : effet monté une fois, piège Tab réel, carte inconnue neutre', () => {
    const presence = read('../src/ui/views/CrewPresence.tsx');
    // onClose recréé à chaque rendu du parent rejouait l'effet et
    // volait le focus pendant la lecture du détail.
    expect(presence).toContain('const onCloseRef = useRef(onClose);');
    expect(presence).toContain('onCloseRef.current();');
    expect(presence).not.toContain('}, [onClose]);');
    // offsetParent null sous ancêtre fixed vidait le piège.
    expect(presence).toContain('el.getClientRects().length > 0');
    expect(presence).toContain("CREW[id] ?? { name: 'Agent', role: ''");
  });

  it('fermetures vécues : focus rendu partout, jamais BODY', () => {
    const shell = read('../src/unified/UnifiedApp.tsx');
    for (const frag of ['const closeCapture = () => {', 'const closeHelp = () => {',
      "focusSoon('unified-capture-input')", "focusSoon('unified-help')",
      'focusId(`unified-tab-${tabId}`)', 'id={`unified-tab-${t.id}`}',
      'focusMainSoon(); }}><CloseIcon />']) {
      expect(shell, frag).toContain(frag);
    }
    // Échap referme toute liste, pas seulement les onglets à accueil
    expect(shell).not.toContain('listOpen && tab.home');
    const chrome = read('../src/unified/MobileChrome.tsx');
    expect(chrome).toContain('id="unified-help" tabIndex={-1}');
    expect(chrome).toContain('autoFocus');
    expect(chrome).toContain('document.getElementById(`tab-filter-${tab.id}`)?.focus()');
  });

  it('régions live sans compteur : état annoncé, progression non', () => {
    // Bannière crew working : section aria-live + compteur role=status
    // annonçaient le temps écoulé chaque seconde pendant des minutes.
    const banner = read('../src/ui/views/AutoCrewBanner.tsx');
    expect(banner).not.toContain('aria-label="Crew autonome" aria-live="polite"');
    expect(banner).not.toContain('auto-crew-wait" role="status"');
    expect(banner).toContain('<div className="auto-crew-text" aria-live="polite">');
    // Téléchargement : progression 250 ms et compte à rebours 1 s
    // annoncés par le role=status global avant inf23.
    const dl = read('../src/unified/AutoDownloadBanner.tsx');
    expect(dl).toContain('role="region"');
    expect(dl).not.toMatch(/className="dl-banner"\s+role="status"/);
    // Toasts : conteneur aria-live + alert imbriqué = double annonce.
    const shell = read('../src/unified/UnifiedApp.tsx');
    expect(shell).not.toContain('aria-label="Messages" aria-live="polite"');
    expect(shell).toContain("role={t.kind === 'error' ? 'alert' : 'status'}");
  });

  it('premier lancement : onboarding après le lecteur, avant les récents', () => {
    // Mesuré inf23 : onboarding à 1190px sur phone (viewport 839),
    // après tout DawHome récents compris. Slot afterPlayer.
    const chrome = read('../src/unified/MobileChrome.tsx');
    expect(chrome).toContain('afterPlayer?: ReactNode');
    expect(chrome.indexOf('{afterPlayer}')).toBeLessThan(chrome.indexOf('aria-label="Projets récents"'));
    expect(chrome.indexOf('{afterPlayer}')).toBeGreaterThan(chrome.indexOf('aria-label="Écouter ton morceau"'));
    const shell = read('../src/unified/UnifiedApp.tsx');
    expect(shell).toContain('afterPlayer={<>');
  });

  it('barres sticky compactes : note-tools 320px, CTA/transport paysage', () => {
    // Mesuré inf23 : note-tools sticky 299px de haut à 320px par-dessus
    // le fold piano ; paysage 915x412, CTA sticky sur l'en-tête du
    // brief et transport wrappé sur 113px (main 238px).
    const studio = read('../src/ui/views/studio-b.css');
    expect(studio).toContain('.sb-note-tools > * { flex: none; }');
    expect(studio).toContain('.row.wrap.sb-note-tools { flex-wrap: nowrap; overflow-x: auto; }');
    expect(studio).toContain('.sb-piano .sb-panel { position: relative; z-index: 1; }');
    expect(read('../src/ui/views/agents-crew.css')).toContain('@media (max-height: 500px)');
    expect(read('../src/unified/unified.css')).toContain('@media (max-height:500px)');
  });

  it('bannière téléchargement simulable au harnais, poignée e2e seulement', () => {
    const main = read('../src/main.tsx');
    expect(main).toContain('setAutoDownloadState: autoState.setAutoDownloadState');
    expect(main).toContain("import.meta.env.VITE_BEATCREW_E2E === '1'");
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
