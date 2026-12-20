// Audit vécu inf19 (cap excellent réaliste, libre par défaut,
// lecteur premier) : premier lancement frais mobile + desktop en
// Chromium (scripts/eval/inf19-audit.mjs), défauts prouvés à l'écran
// pendant la création autonome, corrigés à la cause :
// 1. Desktop Studio/Bibliothèque/Plus : chaque destination deux fois
//    (rail déplié + liste principale), onglets suivants sous le pli ;
//    rail Créer (19 entrées) poussant Studio/Bibliothèque/Plus hors
//    écran.
// 2. Mobile Créer : intro et hint du brief en deux colonnes étroites.
// 3. Jargon d'en-tête et de navigation : « Local-first », sous-titres
//    en anglais technique (slices/timestretch, splits/clearance,
//    deep links, AES-GCM, runtime/cluster…) alors que le libellé FR
//    doit suffire ; noms de code conservés (recherche, repères,
//    décision design-system), « (partiel) » conservé (honnêteté).
// 4. Pluriels « leçon(s) », « morceau(x) », « frappe(s) » et bouton
//    « Exporter (.md) » sur l'écran Créer.
// 5. Discussion : « Que penses-tu du morceau ? » avant tout morceau.
// 6. Accueil : carte « Appris de toi et raccourcis » rétrécie à son
//    résumé, vide-looking à côté de panneaux pleine largeur.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TABS, tabSurfaces } from '../src/unified/navigation';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('inf19 desktop : navigation sans doublon, 5 onglets visibles', () => {
  it('rail déplié seulement hors liste principale (la liste fait foi)', () => {
    const src = read('src/unified/UnifiedApp.tsx');
    expect(src).toContain('{active && wide && !listOpen && (');
    expect(src).toContain('aria-expanded={active && wide && !listOpen}');
    expect(src).toContain('unified-subnav-wrap');
  });
  it('sous-nav rail bornée et scrollable dans sa zone', () => {
    const css = read('src/unified/unified.css');
    expect(css).toMatch(/\.unified-subnav-wrap\{overflow-y:auto;[^}]*max-height:min\(46dvh,520px\)/);
  });
  it('zéro fonction perdue : 5 onglets, surfaces inchangées en nombre', () => {
    expect(TABS.map((t) => t.label)).toEqual(['Écouter', 'Créer', 'Studio', 'Bibliothèque', 'Plus']);
    // 4 + 19 + 28 + 14 + 31 entrées à l'audit inf19.
    expect(TABS.map((t) => tabSurfaces(t).length)).toEqual([4, 19, 28, 14, 31]);
  });
});

describe('inf19 mobile Créer : brief lisible', () => {
  it('intro et hint empilés sous 640 px, plus deux colonnes étroites', () => {
    const css = read('src/ui/views/agents-crew.css');
    expect(css).toMatch(/@media \(max-width: 640px\) \{\s*\.cv-brief-head \{ flex-direction: column;/);
  });
});

describe('inf19 jargon : français d’usage, codes conservés', () => {
  it('plus de « Local-first » à l’écran', () => {
    expect(read('src/unified/UnifiedApp.tsx')).not.toContain('>Local-first<');
    expect(read('src/unified/MobileChrome.tsx')).not.toContain('Local-first :');
    expect(read('src/unified/UnifiedApp.tsx')).toContain('Sur ton appareil');
  });
  it('sous-titres de navigation sans anglais technique inexpliqué', () => {
    const subs = TABS.flatMap((t) => tabSurfaces(t).map((s) => `${s.label} ${s.sub}`)).join(' | ');
    for (const jargon of ['slices', 'timestretch', 'splits', 'clearance', 'deep links',
      'AES-GCM', 'runtime et cluster', 'Bundle DAW', 'checklist', 'stats CSV',
      'DSP vinyle', 'patterns MIDI', 'risers', 'async', 'workspace', 'canvas',
      'voicings', 'setlist', 'quantifiée', 'métadonnées autorisées']) {
      expect(subs, jargon).not.toContain(jargon);
    }
    // Noms de code conservés en sous-titre (décision design-system :
    // recherche et repères), honnêteté « (partiel) » conservée.
    for (const code of ['SampleVault', 'AgentHub', 'ModelLab', 'RightsLedger', 'SyncBridge']) {
      expect(subs, code).toContain(code);
    }
    expect(subs).toContain('(partiel)');
  });
});

describe('inf19 Créer : pluriels et boutons en français', () => {
  it('plus de « (s) » / « (x) » ni « Exporter (.md) » sur le parcours', () => {
    for (const f of ['src/ui/views/LessonsPanel.tsx', 'src/ui/views/RadioPanel.tsx', 'src/ui/Pts2Panel.tsx']) {
      const src = read(f);
      expect(src, f).not.toMatch(/leçon\(s\)|morceau\(x\)|frappe\(s\)|album\(s\)|jouée\(s\)|tapée\(s\)|gardé\(s\)/);
    }
    expect(read('src/ui/views/LessonsPanel.tsx')).toContain('Exporter le cours');
    expect(read('src/ui/views/LessonsPanel.tsx')).not.toContain('Exporter (.md)');
  });
  it('discussion : pas d’avis sur un morceau qui n’existe pas', () => {
    const src = read('src/ui/views/CrewChat.tsx');
    expect(src).toContain("emptyProject ? 'Surprends-moi, crée en libre' : 'Que penses-tu du morceau ?'");
  });
});

describe('inf19 accueil : panneaux pleine largeur', () => {
  it('daw-home étire ses panneaux, details compris', () => {
    const css = read('src/unified/unified.css');
    expect(css).toContain('.daw-home{display:flex;flex-direction:column;max-width:880px;align-items:stretch}');
  });
});
