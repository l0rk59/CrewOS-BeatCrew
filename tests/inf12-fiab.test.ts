// Lot inf12 fiabilité/UX/bundle : verrous sur les défauts prouvés par
// audit code mobile+PC — récents « aucun projet » quand le stockage est
// indisponible, bannière audition sans fermeture, recherche qui recouvre
// l'écran suivant après navigation, cibles tactiles recherche < 40 px,
// panneau accessibilité PC dans le flux (barre du haut qui gonfle),
// lecteur : volume affiché NaN/non borné, « Prêt » pendant une boucle
// pattern, section suivante qui saute la première à l'arrêt, écran
// paresseux mort non réessayable sans recharger toute l'app, pilule
// busy qui bloque les clics dessous, téléchargement approximatif
// affiché 100 % pendant qu'il continue, toast d'erreur qui disparaît
// avant d'être lu. Bundle : clamp unique adopté dans ui/unified/state.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clamp } from '../src/core/util';
import { ALL_SURFACES, TABS } from '../src/unified/navigation';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('Écouter : jamais un faux vide ni une bannière prison', () => {
  it('stockage indisponible ≠ aucun projet récent (erreur + Réessayer)', () => {
    const src = read('src/unified/MobileChrome.tsx');
    // Avant : db.available() faux -> [] -> « Aucun projet sauvegardé ».
    expect(src).not.toContain('db.available()\n        ? withDeadline(db.listProjects()');
    expect(src).toContain("throw new Error('stockage local indisponible')");
  });
  it('bannière audition fermable sans pauser ni ouvrir la dose', () => {
    const src = read('src/unified/HearingBanner.tsx');
    expect(src).toContain('aria-label="Fermer cette alerte audition"');
  });
});

describe('coquille : les panneaux transitoires ne recouvrent pas l’écran suivant', () => {
  it('changer d’onglet ferme recherche, aide et capture express', () => {
    const src = read('src/unified/UnifiedApp.tsx');
    const openTab = src.slice(src.indexOf('const openTab'), src.indexOf('useEffect(() => { openTabRef'));
    expect(openTab).toContain("setQuery('')");
    expect(openTab).toContain('setShowHelp(false)');
    expect(openTab).toContain('setCaptureOpen(false)');
  });
  it('taper hors des résultats ferme la recherche (overlay mobile fixe)', () => {
    const src = read('src/unified/UnifiedApp.tsx');
    expect(src).toContain('unified-search-results');
    expect(src).toContain("closest('.unified-search')")
  });
  it('recherche tactile ≥ 40 px : champ et résultats', () => {
    const css = read('src/unified/unified.css');
    expect(css).toMatch(/\.unified-search input\{[^}]*min-height:44px/);
    expect(css).toMatch(/\.unified-hits li\[role="option"\]\{[^}]*min-height:44px/);
  });
  it('panneau accessibilité PC en surimpression, barre du haut stable', () => {
    const css = read('src/unified/unified.css');
    expect(css).toContain('.unified-a11y[open] .unified-a11y-panel{position:absolute');
    expect(read('src/unified/UnifiedApp.tsx')).toContain('unified-a11y-panel');
  });
});

describe('lecteur premier : chiffres et états vrais', () => {
  it('volume affiché borné et jamais NaN, comme le curseur', () => {
    const src = read('src/ui/views/PlayerB.tsx');
    expect(src).not.toContain('frNum(Math.min(6, Math.max(-24, project.master.volume))');
    expect(src).toContain('const volume = clamp(');
    expect(src).toContain('frNum(volume, 1)');
  });
  it('boucle pattern en lecture ne dit pas « Prêt »', () => {
    const src = read('src/ui/views/PlayerB.tsx');
    expect(src).toContain("playing && playMode === 'pattern' ? 'Pattern en boucle'");
  });
  it('section suivante à l’arrêt va à la première, ne la saute pas', () => {
    const src = read('src/ui/views/PlayerB.tsx');
    expect(src).toContain('const base = curIdx >= 0 ? curIdx : dir > 0 ? -1 : 0;');
  });
});

describe('Studio : écran mort réessayable, busy non bloquant', () => {
  it('vues paresseuses recréables + Réessayer cet écran sans reload', () => {
    const src = read('src/ui/App.tsx');
    expect(src).toContain('makeViews');
    expect(src).toContain('Réessayer cet écran');
    // Plus de lazy module-level figés (promesse rejetée en cache).
    expect(src).not.toMatch(/^const SequencerView = lazy/m);
  });
  it('pilule busy : les clics passent dessous, seul Arrêter capte', () => {
    const css = read('src/ui/studio.css');
    expect(css).toMatch(/\.busy \{[^}]*pointer-events: none/);
    expect(css).toMatch(/\.busy button \{ pointer-events: auto/);
  });
});

describe('chiffres et messages honnêtes', () => {
  it('téléchargement à taille approximative jamais 100 % en cours', () => {
    const src = read('src/unified/AutoDownloadBanner.tsx');
    expect(src).toContain('downloadPercent(');
    expect(src).toContain('approxCap');
    const helper = read('src/packs/auto-state.ts');
    expect(helper).toContain('opts.approxCap || received < total ? 99 : 100');
  });
  it('toast d’erreur persistant jusqu’à fermeture (lu, pas deviné)', () => {
    const src = read('src/state/store.ts');
    expect(src).not.toContain("kind === 'error' ? 7000");
    expect(src).toMatch(/if \(kind !== 'error'\) setTimeout/);
  });
});

describe('bundle : factorisations réelles, zéro fonction perdue', () => {
  it('clamp unique : sémantique identique aux copies Math.max/min', () => {
    for (const [x, lo, hi] of [[-5, 0, 1], [0.5, 0, 1], [7, 0, 1], [NaN, 0, 1], [300, 40, 240], [10, 40, 240]] as const) {
      expect(clamp(x, lo, hi)).toBe(Math.max(lo, Math.min(hi, x)));
    }
    expect(clamp(2)).toBe(1);
  });
  it('plus de copies Math.max/min simples dans ui/unified/state', () => {
    const files = [
      'src/ui/AutomationEditor.tsx', 'src/ui/Chip.tsx', 'src/ui/Transport.tsx',
      'src/ui/a11y-roll.ts', 'src/ui/views/PlayerB.tsx', 'src/ui/views/PianoRollView.tsx',
      'src/ui/views/SamplerView.tsx', 'src/unified/MobileChrome.tsx',
    ];
    for (const f of files) {
      expect(read(f), f).toContain("core/util'");
    }
  });
  it('Btn/toast/fold factorisés, copies supprimées', () => {
    expect(read('src/ui/Chip.tsx')).toContain('export function Btn');
    expect(read('src/state/store.ts')).toContain('export const toast');
    expect(read('src/ui/views/SettingsView.tsx')).not.toContain('const toast =');
    expect(read('src/unified/shortcuts.ts')).toContain('foldText as foldSearchText');
    expect(read('src/core/util.ts')).toContain("replace(/œ/g, 'oe')");
  });
  it('5 onglets, surfaces intactes', () => {
    expect(TABS.map((t) => t.id)).toEqual(['ecouter', 'creer', 'studio', 'bibliotheque', 'plus']);
    expect(ALL_SURFACES.length).toBeGreaterThanOrEqual(95);
  });
});
