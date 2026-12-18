import { describe, expect, it } from 'vitest';
import { blindSideView, createBlindBattle, learnBlindChoice, revealSide } from '../src/agents/blind-ab';
import { biasFor, emptyTaste, normalizeTaste } from '../src/agents/taste';
import { newProject } from '../src/core/project';
import type { Project } from '../src/core/types';

function fake(id: string, energy: number, complexity: number, swing: number, bpm: number): Project {
  const p = newProject(`Secret ${id}`);
  p.id = id; p.genre = 'trap'; p.mood = 'sombre'; p.bpm = bpm; p.swing = swing;
  p.updatedAt = id === 'a' ? 1000 : 2000;
  p.crew = {
    energy, complexity, seed: 1, structure: 'song',
    vision: {
      lane: `Lane ${id}`, color: [], signature: '', palette: { melody: 'piano' },
      feel: { family: 'hiphop', pocket: 0.1, loose: 0.1, dynamics: 0.5, realGrooves: 0, realFills: 0 },
      harmonicRhythm: 1, plan: [], notes: [],
    },
  };
  return p;
}

describe('point 1 : A/B aveugle intégré', () => {
  it('côtés mélangés par graine, vue publique sans aucune métadonnée', () => {
    const a = fake('a', 0.8, 0.3, 58, 145);
    const b = fake('b', 0.4, 0.7, 50, 132);
    const orders = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const battle = createBlindBattle(a, b, seed);
      orders.add(battle.sides.map((s) => s.project.id).join(''));
      for (const side of battle.sides) {
        const view = blindSideView(side);
        expect(Object.keys(view)).toEqual(['label']);
        expect(JSON.stringify(view)).not.toContain('Secret');
        expect(JSON.stringify(view)).not.toContain('Lane');
      }
      // même graine = même ordre (reproductible)
      expect(createBlindBattle(a, b, seed).sides[0].project.id).toBe(battle.sides[0].project.id);
    }
    expect(orders.size).toBe(2); // les deux ordres existent selon la graine
    expect(revealSide(createBlindBattle(a, b, 1).sides[0])).toContain('BPM');
  });

  it('refuse un duel contre soi-même', () => {
    const a = fake('a', 0.5, 0.5, 54, 140);
    expect(() => createBlindBattle(a, a, 3)).toThrow(/identiques/);
  });

  it('le choix apprend en comparatif : préférences par paire, aucun verdict garder/jeter inventé', () => {
    const energetic = fake('a', 0.85, 0.3, 60, 148);
    const calm = fake('b', 0.35, 0.75, 50, 130);
    let taste = emptyTaste();
    for (let i = 0; i < 4; i++) {
      const battle = createBlindBattle(
        { ...energetic, updatedAt: 1000 + i }, { ...calm, updatedAt: 2000 + i }, i + 1,
      );
      const winner = battle.sides.findIndex((s) => s.project.id === 'a') as 0 | 1;
      taste = learnBlindChoice(taste, battle, winner).taste;
    }
    expect(taste.blind?.battles).toBe(4);
    expect(taste.blind?.energy).toBeGreaterThan(0);
    expect(taste.blind?.complexity).toBeLessThan(0);
    expect(taste.blind?.swing).toBeGreaterThan(0);
    // Comparatif pur (cerveau4) : choisir ne garde/jette rien en absolu.
    expect(taste.genres.trap?.likes ?? 0).toBe(0);
    expect(taste.genres.trap?.dislikes ?? 0).toBe(0);
    expect(Object.keys(taste.verdicts ?? {})).toHaveLength(0);
    const bias = biasFor(taste, 'trap');
    expect(bias?.energyLean).toBeGreaterThan(0);
    expect(bias?.complexityLean).toBeLessThan(0);
    expect(bias?.swingLean).toBeGreaterThan(0);
    // survit au stockage, borné même si le fichier est hostile
    const rt = normalizeTaste(JSON.parse(JSON.stringify(taste)));
    expect(rt.blind?.battles).toBe(4);
    const hostile = normalizeTaste({ version: 1, genres: {}, blind: { battles: 5, energy: 999, swing: -999 } });
    expect(hostile.blind?.energy).toBe(6);
    expect(hostile.blind?.swing).toBe(-6);
  });

  it('delta trop faible = rien appris sur cette dimension', () => {
    const a = fake('a', 0.51, 0.5, 54, 140);
    const b = fake('b', 0.5, 0.5, 54, 140);
    const { taste, learned } = learnBlindChoice(emptyTaste(), createBlindBattle(a, b, 2), 0);
    expect(taste.blind?.energy).toBe(0);
    expect(learned.length).toBe(1);
  });
});
