// Moteur libre par défaut (décision Lorenzo 2026-12-17) : sans
// demande, les agents mélangent leurs grammaires internes sans
// étiquette de genre imposée ; pilotage 1 tap/phrase et verrou
// explicites toujours respectés ; goût appris par caractéristiques.
import { describe, expect, it } from 'vitest';
import { planFree } from '../src/agents/music/free';
import { produceBeat } from '../src/agents/producer';
import { GENRES } from '../src/agents/genres';
import { emptyTaste, freeBiasFor, normalizeTaste, recordFeedback, type Taste } from '../src/agents/taste';
import { normalizeProject } from '../src/core/project';
import { SampleStore } from '../src/audio/samples';
import type { Brief } from '../src/agents/types';

const steer = { energy: 0.6, complexity: 0.55 };
const brief = (over: Partial<Brief> = {}): Brief => ({
  genre: '', mood: '', structure: 'loop', sampling: 'off',
  complexity: 0.55, energy: 0.6, seed: 42, free: true, ...over,
});
const ctx = (logs: string[] = []) => ({
  samples: new SampleStore(),
  log: (_a: string, _k: string, text: string) => logs.push(text),
});

describe('plan libre : diversité réelle par graine', () => {
  const plans = Array.from({ length: 80 }, (_, i) => planFree(1000 + i * 37, steer));

  it('pas toujours le même genre déguisé : ancres, mélanges et humeurs variés', () => {
    expect(new Set(plans.map((p) => p.anchorGenre)).size).toBeGreaterThanOrEqual(10);
    expect(new Set(plans.map((p) => p.sources.map((s) => s.id).sort().join('+'))).size)
      .toBeGreaterThanOrEqual(45);
    expect(new Set(plans.map((p) => p.mood)).size).toBeGreaterThanOrEqual(5);
    // Les quatre modes de mélange passent (fusion, monde, sous-genre, pur).
    expect(plans.some((p) => p.fusion?.genreB)).toBe(true);
    expect(plans.some((p) => p.worldBlueprintId)).toBe(true);
    expect(plans.some((p) => p.subgenre && !p.fusion)).toBe(true);
    expect(plans.some((p) => p.sources.length === 1)).toBe(true);
    // Majorité de vrais mélanges (≥ 2 sources), pas un genre renommé.
    expect(plans.filter((p) => p.sources.length >= 2).length).toBeGreaterThan(55);
    for (const p of plans) {
      const sum = p.sources.reduce((a, s) => a + s.share, 0);
      expect(sum).toBeGreaterThan(0.95);
      expect(sum).toBeLessThan(1.05);
    }
  });

  it('étiquette descriptive sans nom de genre, détail interne honnête', () => {
    for (const p of plans) {
      expect(p.label.startsWith('libre — ')).toBe(true);
      for (const g of GENRES) expect(p.label).not.toContain(g.name);
      expect(p.detail).toContain('Mélange interne');
    }
  });

  it('déterministe par graine et pilotage humeur/tempo respecté', () => {
    expect(planFree(42, steer).sources).toEqual(planFree(42, steer).sources);
    for (let i = 0; i < 20; i++) {
      const sombre = planFree(500 + i, { ...steer, mood: 'sombre', tempo: 'lent' });
      expect(sombre.mood).toBe('sombre');
      expect(sombre.tempoBias).toBeLessThan(-0.5);
      const festif = planFree(500 + i, { ...steer, mood: 'énergique', tempo: 'rapide' });
      expect(festif.mood).toBe('énergique');
      expect(festif.tempoBias).toBeGreaterThan(0.5);
      expect(festif.energy).toBeGreaterThan(sombre.energy);
    }
  });

  it('goût par caractéristiques : gardés rapides/denses vs jetés lents', () => {
    const tasteWith = (likedFast: boolean): Taste => {
      const t = emptyTaste();
      t.verdicts = {};
      for (let i = 0; i < 8; i++) {
        const fast = i % 2 === 0;
        t.verdicts[`p${i}@1`] = {
          genre: 'trap', presets: [], bpm: fast ? 150 : 80,
          liked: fast === likedFast,
          features: {
            energy: fast ? 0.85 : 0.3, complexity: fast ? 0.8 : 0.35,
            bpm: fast ? 150 : 80, swing: 52, density: fast ? 48 : 18,
            structure: 'song',
          },
        };
      }
      return t;
    };
    const meanBpm = (taste: Taste) => {
      const bias = freeBiasFor(taste);
      const ps = Array.from({ length: 60 }, (_, i) =>
        planFree(2000 + i * 13, { ...steer, taste: bias?.free }));
      return ps.reduce((a, p) => a + (p.profile.bpm[0] + p.profile.bpm[1]) / 2, 0) / ps.length;
    };
    expect(meanBpm(tasteWith(true))).toBeGreaterThan(meanBpm(tasteWith(false)) + 4);
  });

  it('rotation bornée : les sources récentes reviennent beaucoup moins', () => {
    const avoid = ['trap', 'drill', 'house', 'afrobeats'];
    const count = (taste?: { avoid: string[] }) => Array.from({ length: 80 }, (_, i) =>
      planFree(3000 + i * 7, { ...steer, taste }))
      .filter((p) => avoid.includes(p.anchorGenre)).length;
    expect(count({ avoid })).toBeLessThan(count(undefined) / 2);
  });
});

describe('produceBeat libre', () => {
  it('sans demande : mélange journalisé, aucun genre imposé en titre', async () => {
    const logs: string[] = [];
    const p = await produceBeat(brief(), ctx(logs));
    expect(p.crew?.free?.sources.length).toBeGreaterThanOrEqual(1);
    expect(p.crew?.free?.label.startsWith('libre — ')).toBe(true);
    expect(p.crew?.free?.sources).toEqual(planFree(42, steer).sources);
    expect(logs[0]).toContain('Musique libre');
    for (const g of GENRES) expect(logs[0]).not.toContain(g.name);
    expect(p.tracks.length).toBeGreaterThanOrEqual(5);
    expect(p.patterns.length).toBeGreaterThanOrEqual(1);
  });

  it('phrase « sombre et lent » : humeur pilotée, toujours libre', async () => {
    const p = await produceBeat(brief({ prompt: 'quelque chose de sombre et lent' }), ctx());
    expect(p.crew?.free).toBeTruthy();
    expect(p.mood).toBe('sombre');
  });

  it('genre nommé dans la phrase : pilotage explicite, pas de libre', async () => {
    const p = await produceBeat(brief({ prompt: 'un drill sombre' }), ctx());
    expect(p.crew?.free).toBeUndefined();
    expect(p.genre).toBe('drill');
  });

  it('verrou de style : toujours respecté, jamais libre', async () => {
    const p = await produceBeat(brief({
      subgenre: 'rap-cloud', subgenreIntensity: 0.8, styleLocked: true, mood: 'planant',
    }), ctx());
    expect(p.crew?.free).toBeUndefined();
    expect(p.crew?.subgenre).toMatchObject({ id: 'rap-cloud', locked: true });
  });

  it('genre explicite inchangé : aucun mélange libre', async () => {
    const p = await produceBeat(brief({ genre: 'house', free: false, mood: 'énergique' }), ctx());
    expect(p.crew?.free).toBeUndefined();
    expect(p.genre).toBe('house');
  });

  it('verdict garder/jeté : sources libres apprises et relues', async () => {
    const p = await produceBeat(brief({ seed: 7 }), ctx());
    const taste = recordFeedback(emptyTaste(), p, true);
    const verdict = Object.values(taste.verdicts ?? {})[0];
    // Sources namespacées par type (libre3 : amapiano genre ≠ monde).
    expect(verdict.freeSources).toEqual(p.crew?.free?.sources.map((s) => `${s.kind}:${s.id}`));
    const reread = normalizeTaste(JSON.parse(JSON.stringify(taste)));
    expect(Object.values(reread.verdicts ?? {})[0].freeSources).toEqual(verdict.freeSources);
    const bias = freeBiasFor(reread);
    expect(bias?.free?.recent).toEqual(expect.arrayContaining(verdict.freeSources ?? []));
    expect(bias?.free?.avoid ?? []).toEqual([]);
    // Le mélange et le sous-genre survivent à la relecture du projet.
    const restored = normalizeProject(JSON.parse(JSON.stringify(p)));
    expect(restored.crew?.free?.sources).toEqual(p.crew?.free?.sources);
    if (p.crew?.subgenre) expect(restored.crew?.subgenre?.id).toBe(p.crew.subgenre.id);
  });
});
