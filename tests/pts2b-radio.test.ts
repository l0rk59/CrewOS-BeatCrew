// Point 5 : radio personnelle — choix de brief par humeur/goût, historique.
import { describe, expect, it } from 'vitest';
import { emptyTaste, type Taste } from '../src/agents/taste';
import { GENRES } from '../src/agents/genres';
import {
  nextRadioBrief, normalizeRadioHistory, pushRadioHistory, RADIO_MOODS,
} from '../src/integration/radio';
import { planFree } from '../src/agents/music/free';

describe('radio personnelle (point 5)', () => {
  it('chaque humeur a un profil énergie/complexité borné', () => {
    expect(RADIO_MOODS.length).toBeGreaterThanOrEqual(9);
    for (const m of RADIO_MOODS) {
      expect(m.energy).toBeGreaterThan(0); expect(m.energy).toBeLessThanOrEqual(1);
      expect(m.complexity).toBeGreaterThan(0); expect(m.complexity).toBeLessThanOrEqual(1);
    }
    const chill = RADIO_MOODS.find((m) => m.mood === 'chill')!;
    const agressif = RADIO_MOODS.find((m) => m.mood === 'agressif')!;
    expect(agressif.energy).toBeGreaterThan(chill.energy);
  });

  it('brief libre piloté par humeur, graine distincte par morceau', () => {
    const a = nextRadioBrief({ mood: 'chill', taste: emptyTaste(), index: 0, seedBase: 42 });
    const b = nextRadioBrief({ mood: 'chill', taste: emptyTaste(), index: 1, seedBase: 42 });
    expect(a.brief.mood).toBe('chill');
    expect(a.brief.structure).toBe('song');
    expect(a.brief.free).toBe(true);
    expect(a.brief.genre).toBe('');
    expect(a.brief.seed).not.toBe(b.brief.seed);
    expect(a.reason).toContain('chill');
    for (const g of GENRES) expect(a.reason).not.toContain(g.name);
  });

  it('rotation bornée : les sources récentes reviennent beaucoup moins', () => {
    const played: string[] = [];
    const recent: string[] = [];
    for (let i = 0; i < 12; i++) {
      const c = nextRadioBrief({ mood: 'énergique', taste: emptyTaste(), recentGenres: recent, index: i, seedBase: 7 });
      const plan = planFree(c.brief.seed!, {
        mood: 'énergique', energy: c.brief.energy,
        complexity: c.brief.complexity, taste: c.brief.taste?.free,
      });
      played.push(plan.sources.map((x) => x.id).join('+'));
      recent.unshift(...plan.sources.map((x) => x.id));
    }
    expect(new Set(played).size).toBeGreaterThanOrEqual(9); // variété réelle
  });

  it('le goût réel pèse par caractéristiques et étiquettes apprises', () => {
    const taste: Taste = {
      version: 1,
      genres: {
        lofi: { likes: 6, dislikes: 0, lanes: {}, presets: {}, bpm: null, moods: { chill: 4 } },
        trap: { likes: 0, dislikes: 5, lanes: {}, presets: {}, bpm: null },
      },
    };
    const anchorCount = (t: Taste, id: string) => Array.from({ length: 60 }, (_, i) => {
      const c = nextRadioBrief({ mood: 'chill', taste: t, index: i, seedBase: 1 });
      return planFree(c.brief.seed!, {
        mood: 'chill', energy: c.brief.energy,
        complexity: c.brief.complexity, taste: c.brief.taste?.free,
      }).anchorGenre;
    }).filter((x) => x === id).length;
    expect(anchorCount(taste, 'lofi')).toBeGreaterThan(anchorCount(emptyTaste(), 'lofi'));
    expect(anchorCount(taste, 'trap')).toBeLessThan(anchorCount(emptyTaste(), 'trap'));
  });

  it('historique borné, normalisé, dédupliqué par projet', () => {
    expect(normalizeRadioHistory('pas un tableau')).toEqual([]);
    expect(normalizeRadioHistory([{ projectId: 3 }, null, { projectId: 'p1', name: 'A', mood: 'chill', at: 1 }]))
      .toHaveLength(1);
    let h = pushRadioHistory([], { projectId: 'p1', name: 'A', mood: 'chill', at: 1 });
    h = pushRadioHistory(h, { projectId: 'p1', name: 'A', mood: 'chill', at: 2, kept: true });
    expect(h).toHaveLength(1);
    expect(h[0]!.kept).toBe(true);
    for (let i = 0; i < 150; i++) h = pushRadioHistory(h, { projectId: `x${i}`, name: 'X', mood: 'chill', at: i });
    expect(h.length).toBeLessThanOrEqual(100);
  });
});
