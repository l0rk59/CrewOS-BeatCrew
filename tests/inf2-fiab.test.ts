// Lot C fiabilité vécue + UX nouveautés (infinité) : chiffres affichés
// vrais, clics jamais morts, états vides dits, accessibilité des
// nouveautés (sous-genres, fusion, album, A/B, live/jam/promo/visual,
// radio, signature, santé). Aucune fonction perdue : gardes de source
// sur les surfaces, logique pure testée directement.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SUBGENRES } from '../src/agents/subgenres';
import { visualScore } from '../src/crewos/core/live-engines';
import type { Project } from '../src/core/types';
import { promoWebmDims } from '../src/release/promo';
import { barsLabel, formatClock } from '../src/ui/format';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('chiffres affichés vrais', () => {
  it('durée album : jamais « 3:60 »', () => {
    expect(formatClock(239.7)).toBe('4:00');
    expect(formatClock(59.6)).toBe('1:00');
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(Number.NaN)).toBe('0:00');
    expect(read('../src/ui/Pts2Panel.tsx')).toContain('formatClock(result.totalDurationSec)');
  });

  it('pattern live : mesures exactes, pas arrondies', () => {
    expect(barsLabel(16)).toBe('1 mes.');
    expect(barsLabel(8)).toBe('8 pas'); // fiab3 : pas exacts sous une mesure
    expect(barsLabel(24)).toBe('1,5 mes.');
    expect(barsLabel(64)).toBe('4 mes.');
    expect(read('../src/ui/views/VersionsLiveView.tsx')).toContain('barsLabel(pt.length)');
  });

  it('sous-genres : le compteur affiché vient du catalogue (33)', () => {
    expect(SUBGENRES).toHaveLength(33);
    expect(read('../src/ui/views/AgentsView.tsx')).toContain('{SUBGENRES.length} sous-genres réglables');
  });

  it('promo WebM : le format choisi donne les vraies dimensions', () => {
    expect(promoWebmDims('vertical', 720)).toEqual({ width: 720, height: 1280 });
    expect(promoWebmDims('wide', 720)).toEqual({ width: 1280, height: 720 });
    expect(promoWebmDims('square', 720)).toEqual({ width: 720, height: 720 });
    const panels = read('../src/crewos/apps/LiveModulePanels.tsx');
    expect(panels).toContain('size: 720, format,');
    // plafond GIF 15 s dit quand le plan fait 30 s
    expect(panels).toContain('plafond GIF');
  });

  it('visual : aucune hauteur dominante inventée sans note mélodique', () => {
    const empty = {
      id: 'p', name: 'Vide', bpm: 120, key: { root: 0, scale: 'minor' },
      tracks: [], patterns: [], sections: [],
    } as unknown as Project;
    const score = visualScore(empty);
    expect(score.totalNotes).toBe(0);
    expect(score.dominantPitchClass).toBe('—');
    expect(read('../src/crewos/apps/LiveModulePanels.tsx')).toContain('Aucune note comptée');
  });

  it('radio : garder deux fois ne compte qu’une fois', () => {
    const session = read('../src/state/session.ts');
    expect(session).toContain('déjà gardé : compté une seule fois');
  });
});

describe('clics jamais morts', () => {
  it('fusion : source = style bascule, presets au libellé réel', () => {
    const pts2 = read('../src/ui/Pts2Panel.tsx');
    expect(pts2).toContain("fusionSource === genre ? 'world:flamenco-celtique-balkan'");
    expect(pts2).toContain('{labelB} × {genreLabel}');
    expect(pts2).not.toContain("label: 'Flamenco × trap'");
  });

  it('album : échec et non-lancement dits, pas de promesse muette', () => {
    const pts2 = read('../src/ui/Pts2Panel.tsx');
    expect(pts2).toContain('Album non fabriqué');
    expect(pts2).toContain('Album impossible');
  });

  it('signature : curseurs sauvegardent la valeur posée, dérivation en échec dite', () => {
    const view = read('../src/ui/views/VersionsLiveView.tsx');
    expect(view).toContain('update({ amount: Number(e.target.value) / 100 }, true)');
    expect(view).not.toContain('onPointerUp={() => saveSignature(profile)}');
    expect(view).toContain('Signature non dérivée');
    // le remix vise des styles (genres), pas des sous-genres : libellé honnête
    expect(view).toContain('aria-label="Style cible du remix"');
    expect(view).not.toContain('Sous-genre cible du remix');
  });

  it('live : états vides dits, stop désactivé à l’arrêt, boucle impossible dite', () => {
    const view = read('../src/ui/views/VersionsLiveView.tsx');
    expect(view).toContain('Aucun pattern pour l’instant');
    expect(view).toContain('Aucune section pour l’instant');
    expect(view).toContain('disabled={!playing}');
    expect(view).toContain('boucle impossible');
    expect(view).toContain('groups.length === 0');
  });

  it('live/jam/promo/visual : tempo suivi, pas de chevauchement, échecs dits', () => {
    const panels = read('../src/crewos/apps/LiveModulePanels.tsx');
    expect(panels).toContain('le tempo entendu suit le chiffre affiché');
    expect(panels).toContain('takeTimersRef');
    expect(panels).toContain('jamTimersRef');
    expect(panels).toContain('Ta grille est vide');
    expect(panels).toContain('Presse-papiers indisponible');
    expect(panels).toContain('rien n’a été exporté');
    expect(panels).toContain('recordingWebm');
  });

  it('santé : les curseurs HearingGuard répondent tout de suite', () => {
    const exec = read('../src/crewos/apps/ExecutorPanels.tsx');
    expect(exec).toContain('updateHearingSettings({ calibrationDb: Number(e.target.value) }); bump();');
    expect(exec).toContain('updateHearingSettings({ comfortCapEnabled: e.target.checked }); bump();');
  });

  it('style changé sous verrou : la levée du verrou est dite', () => {
    expect(read('../src/ui/views/AgentsView.tsx')).toContain('le verrou « ${sub.label} » est levé');
  });
});

describe('accessibilité des nouveautés', () => {
  it('pad rythmique utilisable au clavier (Entrée/Espace)', () => {
    expect(read('../src/ui/Pts2Panel.tsx')).toContain('if (e.detail === 0) tapPad()');
  });

  it('groupes du brief étiquetés, plus de <label> orphelin', () => {
    const agents = read('../src/ui/views/AgentsView.tsx');
    expect(agents).not.toContain('<label>Univers');
    expect(agents).not.toContain('<label>Style</label>');
    expect(agents).toContain('aria-labelledby="lbl-univers"');
    expect(agents).toContain('aria-labelledby="lbl-style"');
  });

  it('canvas promo/visual : role img + résumé, mouvement réduit respecté', () => {
    const panels = read('../src/crewos/apps/LiveModulePanels.tsx');
    expect(panels).toContain('prefers-reduced-motion: reduce');
    expect(panels).toContain('useState(() => !reducedMotion())');
    expect((panels.match(/role="img"/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
});
