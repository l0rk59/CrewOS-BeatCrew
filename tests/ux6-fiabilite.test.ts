// Lot fiab4 « fiabilité vécue / UX 5 onglets / libre / bundle » :
// verrous sur les défauts prouvés par audit code — erreurs navigateur
// anglaises affichées telles quelles, sliders mixer/fader sous 40 px
// au tactile (cascade), BPM borné en silence ou non borné du tout,
// humeur impossible à désélectionner, blueprint « en pause » annoncé
// actif en libre, bannière d'échec périmée après un succès, selects
// dont la valeur n'est dans aucune option (chiffre faux), états vides
// muets, et goût libre dont le proxy de densité visait à côté des
// caractéristiques réelles des morceaux gardés/jetés.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { errorFr, frNum } from '../src/core/util';
import { dbLabel, pctLabel } from '../src/ui/Chip';
import { planFree } from '../src/agents/music/free';
import { emptyTaste, freeBiasFor } from '../src/agents/taste';
import { ALL_SURFACES, TABS } from '../src/unified/navigation';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('erreurs dites en français, chiffres FR', () => {
  it('errorFr traduit les erreurs navigateur connues, garde le français', () => {
    expect(errorFr(new Error('Failed to fetch dynamically imported module: http://x/chunk.js')))
      .toContain('non chargé');
    expect(errorFr(new Error('QuotaExceededError: The quota has been exceeded.')))
      .toContain('stockage');
    expect(errorFr(new Error('NotAllowedError: Permission denied')))
      .toContain('permission');
    expect(errorFr(new Error('The operation was aborted'))).toContain('annulée');
    expect(errorFr(new Error('Projet introuvable dans le stockage local')))
      .toBe('Projet introuvable dans le stockage local');
    expect(errorFr('boom')).toContain('erreur');
    expect(errorFr(undefined)).toContain('erreur');
  });
  it('le toast central et la frontière de surface passent par errorFr', () => {
    expect(read('src/state/store.ts')).toContain('errorFr(text)');
    expect(read('src/unified/UnifiedApp.tsx')).toContain('errorFr(e)');
  });
  it('frNum : virgule décimale, jamais NaN/Infinity affiché', () => {
    expect(frNum(1.5, 1)).toBe('1,5');
    expect(frNum(-0.25, 2)).toBe('-0,25');
    expect(frNum(Number.NaN, 1)).toBe('0,0');
    expect(frNum(Number.POSITIVE_INFINITY, 2)).toBe('0,00');
    expect(dbLabel(Number.NaN)).toBe('0,0 dB');
    expect(pctLabel(Number.NaN)).toBe('0 %');
    expect(pctLabel(2)).toBe('200 %');
  });
  it('Slider partagé borné à [min, max] (valeur restaurée hors bornes)', () => {
    expect(read('src/ui/Chip.tsx')).toContain('Math.min(max, Math.max(min,');
  });
});

describe('tactile ≥ 40 px : la cascade ne doit plus écraser le coarse', () => {
  it('sliders mixer (28 px) et faders (26 px) repassent ≥ 40 au doigt', () => {
    const css = read('src/ui/studio.css');
    // Règle coarse APRÈS les règles de base .strip/.fader-wrap, à
    // spécificité au moins égale : avant, 28/26 px gagnaient toujours.
    const coarse = css.slice(css.lastIndexOf('@media (pointer: coarse)'));
    expect(coarse).toContain('.strip input[type=\'range\']');
    expect(coarse).toContain('.fader-wrap input[type=\'range\']');
    expect(coarse).toMatch(/height:\s*44px/);
    expect(coarse).toMatch(/width:\s*40px/);
  });
  it('icon-btn de la coquille ≥ 40 px de large, range ≥ 40 de haut', () => {
    const css = read('src/unified/unified.css');
    expect(css).not.toContain('.unified-shell .icon-btn{min-width:24px}');
    expect(css).not.toContain('input[type="range"]{min-height:24px');
  });
});

describe('clics honnêtes, chiffres justes (Écouter / Créer / Studio)', () => {
  it('transport mini : BPM borné dit, pas désactivés aux bornes, tap visible', () => {
    const src = read('src/unified/MobileChrome.tsx');
    expect(src).toContain('BPM borné à');
    expect(src).toContain('disabled={bpm <= 40}');
    expect(src).toContain('disabled={bpm >= 240}');
    expect(src).toContain('Tap ${tapCount}/3');
    // Date future (horloge décalée) dite, pas « aujourd’hui » trompeur.
    expect(src).toContain('date future');
    // Récents pendant le travail de la crew : pas un « Lecture… » éternel.
    expect(src).toContain('La crew travaille : tes projets récents');
  });
  it('Créer : BPM manuel borné, humeur désélectionnable, libre sans blueprint fantôme', () => {
    const src = read('src/ui/views/AgentsView.tsx');
    expect(src).toContain('Math.min(220, Math.max(50,');
    expect(src).toContain('setMood(mood === m.id ? \'\' : m.id)');
    expect(src).toContain('setWorldBlueprintId(\'\')');
    // Bannière d'échec : seulement si l'erreur suit le dernier succès.
    expect(src).toContain('lastError > lastDone');
    // Filtre du fil vide : retour en un tap.
    expect(src).toContain('Tout afficher');
    // Pipeline dans l'ordre réel : effets avant mastering.
    expect(src.indexOf('Effets auto')).toBeLessThan(src.indexOf('Mastering / QC'));
  });
  it('Morceau : valeur hors options affichée vraie, état vide dit', () => {
    const src = read('src/ui/views/SongView.tsx');
    expect(src).toContain('barsOptions');
    expect(src).toContain('cyclesOptions');
    expect(src).toContain('Aucune section');
    expect(src).toContain('frNum(total / 16, 2)');
  });
  it('Lecteur : sans section, état vide dit et exports désactivés avec raison', () => {
    const src = read('src/ui/views/PlayerB.tsx');
    expect(src).toContain('Aucune section à écouter');
    expect(src).toContain('disabled={!!busy || total === 0}');
    expect(src).toContain('Math.min(6, Math.max(-24,');
  });
});

describe('libre : goût par caractéristiques calibré, diversité gardée', () => {
  it('steer non fini : plan fini, jamais NaN propagé au brief', () => {
    const p = planFree(42, { energy: Number.NaN, complexity: Number.POSITIVE_INFINITY });
    expect(Number.isFinite(p.energy)).toBe(true);
    expect(Number.isFinite(p.complexity)).toBe(true);
    expect(p.energy).toBeGreaterThanOrEqual(0.22);
    expect(p.complexity).toBeLessThanOrEqual(0.92);
  });
  it('humeur du plan dosée par le mélange (pas dédupliquée en uniforme)', () => {
    const src = read('src/agents/music/free.ts');
    expect(src).not.toContain('new Set([...(sub ? [sub.mood] : []), ...profile.moods])');
    // Distribution mesurée sur 4000 graines : aucune humeur écrasante,
    // au moins 8 humeurs présentes (diversité réelle, pas d'étiquette).
    const counts = new Map<string, number>();
    for (let i = 0; i < 4000; i++) {
      const p = planFree(1000 + i * 7919, { energy: 0.6, complexity: 0.55 });
      counts.set(p.mood, (counts.get(p.mood) ?? 0) + 1);
    }
    expect(counts.size).toBeGreaterThanOrEqual(8);
    expect(Math.max(...counts.values()) / 4000).toBeLessThan(0.3);
  });
  it('goût dense/sparse simulé : les plans suivent la densité réelle', () => {
    // Verdicts SIMULÉS étiquetés : gardés très denses vs jetés aérés
    // (et l'inverse). Avant calibration, le proxy de densité des
    // sources (18 + 2·voix + rolls) classait afrobeats/jersey/house
    // — les plus denses en réel — sous trap : le goût visait à côté.
    const tasteWith = (likedDensity: number) => {
      const t = emptyTaste();
      t.verdicts = {};
      for (let i = 0; i < 12; i++) {
        const dense = i % 2 === 0;
        t.verdicts[`sim${i}@1`] = {
          genre: 'trap', presets: [], bpm: 120, liked: dense === (likedDensity > 40),
          features: {
            energy: 0.6, complexity: 0.55, bpm: 120, swing: 53,
            density: dense ? 62 : 26, structure: 'song',
          },
        };
      }
      return freeBiasFor(t)?.free;
    };
    const anchorShare = (taste: ReturnType<typeof tasteWith>, ids: string[]) => {
      let n = 0;
      for (let i = 0; i < 2000; i++) {
        const p = planFree(5000 + i * 37, { energy: 0.6, complexity: 0.55, taste });
        if (ids.includes(p.anchorGenre)) n++;
      }
      return n / 2000;
    };
    // Ancres réellement denses (mesurées : afrobeats 71,8, rage 63,5,
    // jersey 61,6, afrotrap 54,9 attaques/mesure) vs aérées (rnb 28,9,
    // dnb 29,3, drill 31,1).
    const dense = ['afrobeats', 'rage', 'jerseyclub', 'afrotrap'];
    const sparse = ['rnb', 'dnb', 'drill'];
    expect(anchorShare(tasteWith(62), dense)).toBeGreaterThan(anchorShare(tasteWith(26), dense));
    expect(anchorShare(tasteWith(26), sparse)).toBeGreaterThan(anchorShare(tasteWith(62), sparse));
  });
});

describe('bundle : splits réels, zéro fonction perdue', () => {
  it('CSS CrewOS chargé avec la surface CrewOS, pas dans l’entrée', () => {
    expect(read('src/unified/UnifiedApp.tsx')).not.toContain("import '../crewos/styles.css'");
    expect(read('src/crewos/App.tsx')).toContain("import './styles.css'");
  });
  it('5 onglets, 95 surfaces intactes après factorisation navigation', () => {
    expect(TABS.map((t) => t.label)).toEqual(['Écouter', 'Créer', 'Studio', 'Bibliothèque', 'Plus']);
    expect(ALL_SURFACES).toHaveLength(95);
    expect(new Set(ALL_SURFACES.map((s) => s.label)).size).toBe(95);
  });
});
