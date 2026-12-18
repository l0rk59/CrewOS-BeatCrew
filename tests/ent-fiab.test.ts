// Lot ent-fiab : goût d'humeur signé + gamme apprise en libre,
// fiabilité vécue (vide ≠ erreur, étiquette libre, chiffres vrais).
// Verdicts SIMULÉS étiquetés — mécanisme, pas goût de Lorenzo.
// Mesures avant (4000 plans, mêmes graines) : goût joyeux gardé /
// sombre jeté = plans IDENTIQUES au goût inverse (humeur des
// verdicts jamais agrégée, rejet d'humeur inexistant). Après :
// joyeux 13,5 % -> 39,5 %, sombre 10,7 % -> 2,3 %, symétrique,
// entropie ancres 3,89 -> 3,77 bits (penche, ne verrouille pas).
// Gamme (4000 tirages chooseKey) : dorian gardé/minor jeté
// dorian 24,1 % -> 45,8 %, minor 41,5 % -> 19,4 %.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { planFree } from '../src/agents/music/free';
import { chooseKey } from '../src/agents/music/harmony';
import { GENRES } from '../src/agents/genres';
import {
  emptyTaste, freeBiasFor, mergeTaste, normalizeTaste, recordFeedback,
  type Taste,
} from '../src/agents/taste';
import { Rng } from '../src/core/random';
import type { Project } from '../src/core/types';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const steer = { energy: 0.6, complexity: 0.55 };

function moodTaste(likedMood: string, dislikedMood: string): Taste {
  const t = emptyTaste();
  t.verdicts = {};
  for (let i = 0; i < 16; i++) {
    t.verdicts[`a${i}@1`] = {
      genre: 'trap', mood: dislikedMood, presets: [], bpm: 85, liked: false,
      features: { energy: 0.3, complexity: 0.3, bpm: 85, swing: 55, density: 18, structure: 'song' },
    };
    t.verdicts[`b${i}@1`] = {
      genre: 'house', mood: likedMood, presets: [], bpm: 128, liked: true,
      features: { energy: 0.8, complexity: 0.6, bpm: 128, swing: 52, density: 40, structure: 'song' },
    };
  }
  return t;
}
const moodShare = (taste: Taste | undefined, mood: string) => {
  const bias = taste ? freeBiasFor(taste)?.free : undefined;
  const plans = Array.from({ length: 800 }, (_, i) =>
    planFree(1000 + i * 7919, { ...steer, taste: bias }));
  return plans.filter((p) => p.mood === mood).length / plans.length;
};

describe('goût d’humeur signé garder/jeter (libre)', () => {
  it('humeur gardée monte, humeur jetée descend, symétriquement', () => {
    const base = moodShare(undefined, 'joyeux');
    const liked = moodShare(moodTaste('joyeux', 'sombre'), 'joyeux');
    const disliked = moodShare(moodTaste('sombre', 'joyeux'), 'joyeux');
    expect(liked).toBeGreaterThan(base + 0.12);
    expect(disliked).toBeLessThan(base - 0.05);
    // penche, ne verrouille jamais
    expect(liked).toBeLessThan(0.75);
    expect(disliked).toBeGreaterThan(0);
  });
  it('freeBiasFor agrège le journal signé, sans double comptage genre', () => {
    const t = moodTaste('joyeux', 'sombre');
    t.genres = {
      trap: { likes: 0, dislikes: 16, lanes: {}, presets: {}, bpm: null, moods: { sombre: -6, chill: 3 } },
    };
    const moods = freeBiasFor(t)?.free?.moods ?? {};
    expect(moods.joyeux).toBeGreaterThan(1);
    expect(moods.sombre).toBeLessThan(-1);
    // sombre vient du journal seul : même valeur sans le score genre
    const journalOnly = freeBiasFor(moodTaste('joyeux', 'sombre'))?.free?.moods ?? {};
    expect(moods.sombre).toBe(journalOnly.sombre);
    // chill, absent du journal, survit via le score genre hérité
    expect(moods.chill).toBe(3);
  });
  it('recordFeedback : jeter apprend l’humeur et la gamme, changer d’avis défait', () => {
    const project = {
      id: 'p1', updatedAt: 1, genre: 'trap', mood: 'sombre', bpm: 140,
      swing: 52, key: { root: 0, scale: 'phrygian' }, sections: [], patterns: [],
      crew: { energy: 0.7, complexity: 0.5, vision: { lane: 'x', palette: {} } },
    } as unknown as Project;
    const thrown = recordFeedback(emptyTaste(), project, false);
    expect(thrown.genres.trap?.moods?.sombre).toBe(-1);
    expect(Object.values(thrown.verdicts ?? {})[0]?.scale).toBe('phrygian');
    const kept = recordFeedback(thrown, project, true);
    expect(kept.genres.trap?.moods?.sombre).toBe(1);
  });
  it('normalize garde les humeurs négatives et la gamme du verdict', () => {
    const t = normalizeTaste({
      version: 1,
      genres: { trap: { likes: 1, dislikes: 2, lanes: {}, presets: {}, bpm: null, moods: { sombre: -5 } } },
      verdicts: { 'p@1': { genre: 'trap', mood: 'sombre', presets: [], bpm: 90, liked: false, scale: 'dorian' } },
    });
    expect(t.genres.trap?.moods?.sombre).toBe(-5);
    expect(t.verdicts?.['p@1']?.scale).toBe('dorian');
  });
  it('mergeTaste ne perd plus humeurs ni sous-genres', () => {
    const a = emptyTaste();
    a.genres = { trap: { likes: 2, dislikes: 0, lanes: {}, presets: {}, bpm: 140, moods: { sombre: 2 }, subgenres: { 'rap-cloud': 1 } } };
    const b = emptyTaste();
    b.genres = { trap: { likes: 1, dislikes: 1, lanes: {}, presets: {}, bpm: 150, moods: { sombre: -1, chill: 2 }, subgenres: { 'rap-cloud': 2 } } };
    const merged = mergeTaste(a, b);
    expect(merged.genres.trap?.moods).toMatchObject({ sombre: 1, chill: 2 });
    expect(merged.genres.trap?.subgenres?.['rap-cloud']).toBe(3);
  });
});

describe('goût de gamme libre (chooseKey)', () => {
  const share = (taste?: { scores?: Record<string, number>; seen?: Record<string, number> }) => {
    const counts = new Map<string, number>();
    for (let i = 0; i < 1200; i++) {
      const k = chooseKey(GENRES[i % GENRES.length]!, 'neutre',
        new Rng(1000 + i * 7919), undefined, undefined, taste);
      counts.set(k.scale, (counts.get(k.scale) ?? 0) + 1);
    }
    return (s: string) => (counts.get(s) ?? 0) / 1200;
  };
  it('gamme gardée monte, gamme jetée descend, sans verrouiller', () => {
    const base = share();
    const tasted = share({ scores: { dorian: 4, minor: -3 }, seen: { dorian: 8, minor: 8 } });
    expect(tasted('dorian')).toBeGreaterThan(base('dorian') + 0.08);
    expect(tasted('minor')).toBeLessThan(base('minor') - 0.08);
    expect(tasted('minor')).toBeGreaterThan(0.05);
  });
  it('tonalité imposée prime toujours sur le goût de gamme', () => {
    const k = chooseKey(GENRES[0]!, 'neutre', new Rng(42),
      { scale: 'major' }, undefined, { scores: { major: -4 } });
    expect(k.scale).toBe('major');
  });
});

describe('fiabilité vécue : vide ≠ erreur, étiquette libre', () => {
  it('Écouter : erreur de lecture dite, réessai, vide honnête', () => {
    const chrome = read('src/unified/MobileChrome.tsx');
    expect(chrome).toContain('Lecture des projets locaux impossible');
    expect(chrome).toContain('Rien appris pour l’instant');
    expect(chrome).not.toContain(".catch(() => { if (alive) setRecents([]); })");
    expect(chrome).toContain('r.freeLabel');
  });
  it('Projet : chargement/erreur/vide distincts, libre avant ancre, BPM arrondi', () => {
    const view = read('src/ui/views/ProjectView.tsx');
    expect(view).toContain('Lecture des projets enregistrés…');
    expect(view).toContain('Lecture des projets impossible');
    expect(view).toContain('project.crew?.free?.label ?? genre?.name');
    expect(view).toContain('p.freeLabel ?? GENRES.find');
    expect(view).not.toContain('{project.bpm} BPM');
  });
  it('Créer : badge en étiquette libre, pas le genre d’ancre', () => {
    expect(read('src/ui/views/AgentsView.tsx'))
      .toContain('project.crew?.free?.label ?? GENRES.find');
  });
  it('lecteur : section de longueur nulle et zéro section sans NaN', () => {
    const player = read('src/ui/views/PlayerB.tsx');
    expect(player).toContain('/ Math.max(1, len)');
    expect(player).toContain('if (!project.sections.length) return;');
  });
});
