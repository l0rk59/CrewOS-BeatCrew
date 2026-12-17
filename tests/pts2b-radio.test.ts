// Point 5 : radio personnelle — choix de brief par humeur/goût, historique.
import { describe, expect, it } from 'vitest';
import { emptyTaste, type Taste } from '../src/agents/taste';
import { GENRES } from '../src/agents/genres';
import {
  nextRadioBrief, normalizeRadioHistory, pushRadioHistory, radioGenreScore, RADIO_MOODS,
} from '../src/integration/radio';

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

  it('brief complet, humeur respectée, graine distincte par morceau', () => {
    const a = nextRadioBrief({ mood: 'chill', taste: emptyTaste(), index: 0, seedBase: 42 });
    const b = nextRadioBrief({ mood: 'chill', taste: emptyTaste(), index: 1, seedBase: 42 });
    expect(a.brief.mood).toBe('chill');
    expect(a.brief.structure).toBe('song');
    expect(GENRES.some((g) => g.id === a.brief.genre)).toBe(true);
    expect(a.brief.seed).not.toBe(b.brief.seed);
    expect(a.reason).toContain('chill');
  });

  it('ne répète pas les genres récents quand une alternative existe', () => {
    const taste = emptyTaste();
    const recent: string[] = [];
    const played: string[] = [];
    for (let i = 0; i < 8; i++) {
      const c = nextRadioBrief({ mood: 'énergique', taste, recentGenres: recent, index: i, seedBase: 7 });
      expect(recent.slice(0, 3)).not.toContain(c.brief.genre);
      played.push(c.brief.genre);
      recent.unshift(c.brief.genre);
    }
    expect(new Set(played).size).toBeGreaterThanOrEqual(4); // variété réelle
  });

  it('le goût réel pèse : genre aimé devant, genre rejeté derrière', () => {
    const taste: Taste = {
      version: 1,
      genres: {
        lofi: { likes: 6, dislikes: 0, lanes: {}, presets: {}, bpm: null, moods: { chill: 4 } },
        trap: { likes: 0, dislikes: 5, lanes: {}, presets: {}, bpm: null },
      },
    };
    expect(radioGenreScore('lofi', 'chill', taste)).toBeGreaterThan(radioGenreScore('trap', 'chill', taste));
    const c = nextRadioBrief({ mood: 'chill', taste, index: 0, seedBase: 1 });
    expect(c.brief.genre).toBe('lofi');
    expect(c.reason).toContain('aimé');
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
