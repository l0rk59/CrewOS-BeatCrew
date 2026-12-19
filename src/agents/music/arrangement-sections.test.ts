// Sections dupliquées (audit vécu 2026-12-18, morceau libre 88
// mesures : Intro/Drop/Outro ×2, non traité inf12). Cause :
// evolveRepeats découpait une section plus longue que son pattern
// (Intro club 16 mesures sur pattern 8) en sections jumelles de même
// nom pour y loger la reprise évoluée — le plan annoncé disait
// Intro (16), les sections livrées Intro (8) → Intro (8). La reprise
// évoluée vit maintenant dans un pattern pleine longueur ; la section
// livrée est celle de la forme, étiquette unique et séquencée
// (Refrain 2, Montée 2, Drop 2), mesures et fx inchangés.
import { describe, expect, it } from 'vitest';
import { evolveRepeats, describeSections } from './arrange';
import { formFor } from './direction';
import { GENRES, GENRE_IDS } from '../genres';
import { produceBeat } from '../producer';
import { SampleStore } from '../../audio/samples';
import { songDurationSeconds } from '../../core/project';
import type { Note, Pattern, Section } from '../../core/types';

const sec = (name: string, patternId: string, bars: number, fx: Section['fx'] = {}): Section =>
  ({ id: `s-${name}`, name, patternId, bars, muted: [], fx });

describe('evolveRepeats : section longue = une section, pattern pleine longueur', () => {
  const melody: Note[] = [
    { step: 0, len: 3, pitch: 60, vel: 0.85 },
    { step: 64, len: 3, pitch: 63, vel: 0.8 },
    { step: 120, len: 16, pitch: 65, vel: 0.7 }, // tenue qui déborde la reprise
    { step: 200, len: 2, pitch: 67, vel: 0.7 }, // hors pattern : inaudible, doit le rester
  ];
  const chords: Note[] = [{ step: 0, len: 16, pitch: 48, vel: 0.6 }, { step: 64, len: 16, pitch: 50, vel: 0.6 }];
  const intro: Pattern = {
    id: 'patIntro', name: 'Intro', length: 128, part: 'intro',
    notes: { mel: melody, cho: chords },
    automation: { mel: [{ param: 'filter', points: [{ step: 0, value: 0.2 }, { step: 127, value: 0.9 }] }] },
  };

  it('Intro 16 sur pattern 8 : une seule section, fx et mesures de la forme', () => {
    const out = evolveRepeats([intro], [
      sec('Intro', 'patIntro', 16, { filterSweep: true, dropLastBeat: true }),
      sec('Outro', 'patIntro', 16, { fadeOut: true }),
    ], { melody: 'mel', chords: 'cho' });
    expect(out.sections.map((s) => `${s.name}(${s.bars})`)).toEqual(['Intro(16)', 'Outro(16)']);
    expect(out.sections[0].fx).toEqual({ filterSweep: true, dropLastBeat: true });
    expect(out.sections[1].fx).toEqual({ fadeOut: true });
    const merged = out.patterns.find((p) => p.id === out.sections[0].patternId)!;
    expect(merged.length).toBe(256);
    expect(merged.part).toBe('intro');
    // première moitié = pattern d'origine, tenue bornée, hors-pattern écarté
    const firstHalf = merged.notes.mel.filter((n) => n.step < 128);
    expect(firstHalf.map((n) => [n.step, n.pitch])).toEqual([[0, 60], [64, 63], [120, 65]]);
    expect(firstHalf[2].len).toBe(8);
    // seconde moitié = reprise évoluée (accords différés d'une mesure)
    expect(merged.notes.cho.filter((n) => n.step >= 128).every((n) => n.step >= 144)).toBe(true);
    expect(merged.notes.mel.some((n) => n.step >= 128)).toBe(true);
    expect(merged.notes.mel.every((n) => n.step < merged.length)).toBe(true);
    // automation tuilée sur les deux moitiés
    expect(merged.automation?.mel[0].points.map((p) => p.step)).toEqual([0, 127, 128, 255]);
    // le clone intermédiaire ne fuit pas dans les patterns livrés,
    // ni l'original 8 mesures devenu orphelin (Intro 8 + Intro 16)
    expect(out.patterns.some((p) => p.id.includes('~v'))).toBe(false);
    expect(out.patterns.some((p) => p.id === 'patIntro')).toBe(false);
    const played = new Set(out.sections.map((s) => s.patternId));
    expect(out.patterns.every((p) => played.has(p.id))).toBe(true);
    expect(out.clones.get(merged.id)).toBe('patIntro');
  });

  it('section 24 mesures (forme inspirée par référence) : une section, pattern 24', () => {
    const out = evolveRepeats([intro], [sec('Drop', 'patIntro', 24, { impact: true })],
      { melody: 'mel', chords: 'cho' });
    expect(out.sections.map((s) => `${s.name}(${s.bars})`)).toEqual(['Drop(24)']);
    const merged = out.patterns.find((p) => p.id === out.sections[0].patternId)!;
    expect(merged.length).toBe(384);
    expect(merged.notes.mel.every((n) => n.step < 384)).toBe(true);
  });

  it('retours de section distincts : toujours variés, jamais fusionnés', () => {
    const hook: Pattern = { id: 'patHook', name: 'Refrain', length: 128, notes: { mel: melody.slice(0, 2) } };
    const out = evolveRepeats([hook], [
      sec('Refrain', 'patHook', 8), sec('Refrain 2', 'patHook', 8), sec('Refrain final', 'patHook', 8),
    ], { melody: 'mel' });
    expect(out.sections.map((s) => s.name)).toEqual(['Refrain', 'Refrain 2', 'Refrain final']);
    expect(new Set(out.sections.map((s) => s.patternId)).size).toBe(3);
  });
});

describe('formes et templates : étiquettes uniques, Intro début, Outro fin', () => {
  it('toutes les formes genre (song) : noms uniques, totaux stables', () => {
    const totals: Record<string, number> = {};
    for (const id of GENRE_IDS) {
      const form = formFor(id, 'song');
      const names = form.sections.map((s) => s.name);
      expect(new Set(names).size, `${id}: ${names.join(' → ')}`).toBe(names.length);
      expect(names[0]).toBe('Intro');
      expect(names[names.length - 1]).toBe('Outro');
      totals[form.id] = form.sections.reduce((a, s) => a + s.bars, 0);
    }
    expect(totals).toEqual({ hiphop: 80, sample: 68, pop: 80, club: 88, clubShort: 56 });
    expect(formFor('house', 'song').sections.map((s) => `${s.name}(${s.bars})`)).toEqual([
      'Intro(16)', 'Montée(8)', 'Drop(16)', 'Break(8)', 'Montée 2(8)', 'Drop 2(16)', 'Outro(16)',
    ]);
  });

  it('templates legacy genre.structure : noms uniques (remix/module)', () => {
    for (const genre of GENRES) {
      const names = genre.structure.map((s) => s.name);
      expect(new Set(names).size, `${genre.id}: ${names.join(' → ')}`).toBe(names.length);
      expect(names[0]).toBe('Intro');
      expect(names[names.length - 1]).toBe('Outro');
    }
  });
});

describe('chemin app : sections livrées sans doublon, multi-graines', () => {
  const ctx = () => ({ log: () => {}, samples: new SampleStore() });
  const check = (label: string, p: Awaited<ReturnType<typeof produceBeat>>) => {
    const names = p.sections.map((s) => s.name);
    expect(new Set(names).size, `${label}: ${describeSections(p.sections, p.bpm)}`).toBe(names.length);
    const intros = names.filter((n) => n === 'Intro');
    const outros = names.filter((n) => n === 'Outro');
    if (intros.length) expect(names[0]).toBe('Intro');
    if (outros.length) expect(names[names.length - 1]).toBe('Outro');
    expect(intros.length).toBeLessThanOrEqual(1);
    expect(outros.length).toBeLessThanOrEqual(1);
    // durées affichées justes : le total décrit = somme des sections,
    // et la durée réelle du morceau est positive et cohérente
    const bars = p.sections.reduce((a, s) => a + s.bars, 0);
    expect(describeSections(p.sections, p.bpm)).toContain(`${bars} mesures`);
    expect(songDurationSeconds(p)).toBeGreaterThan(30);
    // chaque section pointe un pattern existant couvrant ses mesures
    // ou bouclant dedans (jamais orpheline)
    for (const s of p.sections) {
      expect(p.patterns.some((pt) => pt.id === s.patternId), `${label} ${s.name}`).toBe(true);
    }
    return bars;
  };

  it('libre par défaut : graines club/jersey/pop/monde sans doublon', async () => {
    for (const seed of [40595, 8919, 16838, 1000]) {
      const p = await produceBeat(
        { genre: '', mood: '', structure: 'song', sampling: 'off', energy: 0.6, complexity: 0.55, seed, free: true },
        ctx(),
      );
      check(`libre ${seed}`, p);
    }
  }, 120000);

  it('genres imposés club/hiphop/sample : totaux de forme inchangés', async () => {
    const expected: Record<string, number> = { house: 88, jerseyclub: 56, trap: 80, boombap: 68 };
    for (const [genre, bars] of Object.entries(expected)) {
      const p = await produceBeat(
        { genre, mood: '', structure: 'song', sampling: 'off', energy: 0.6, complexity: 0.55, seed: 4242 },
        ctx(),
      );
      expect(check(genre, p)).toBe(bars);
    }
  }, 120000);
});
