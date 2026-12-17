// Passe sonore v6 (verdict Lorenzo 2026-12-17 : sons, mélodies, groove
// et espace « tout » à relever) : bornes des nouvelles variations.
import { describe, expect, it } from 'vitest';
import { noteVariant } from '../../audio/engine/voices';
import { loopVariation, LOOP_OFFSET_MAX, LOOP_VEL_MAX } from '../../core/timeline';
import { evolveRepeats } from './arrange';
import { phraseArcFactor } from './performance';
import type { Note, Pattern, Section, Track } from '../../core/types';

describe('v6 timbres : variante par note', () => {
  it('déterministe et bornée, différente selon le pas', () => {
    const a = noteVariant('trk1', 16, 60);
    expect(noteVariant('trk1', 16, 60)).toEqual(a);
    expect(Math.abs(a.cents)).toBeLessThanOrEqual(4.5);
    expect(a.bright).toBeGreaterThanOrEqual(0.9);
    expect(a.bright).toBeLessThanOrEqual(1.12);
    expect(a.gain).toBeGreaterThanOrEqual(0.96);
    expect(a.gain).toBeLessThanOrEqual(1.04);
    const others = [0, 4, 8, 12, 20, 24].map((s) => noteVariant('trk1', s, 60).cents);
    expect(new Set(others.map((c) => c.toFixed(2))).size).toBeGreaterThan(3);
  });
});

describe('v6 groove : variation de boucle à échelle humaine', () => {
  it('bornes tenues, première boucle intacte', () => {
    const pattern = { id: 'p1', name: 'A', length: 128, notes: {} } as Pattern;
    const track = { id: 't1', role: 'melody' } as Track;
    const note: Note = { step: 37, len: 2, pitch: 64, vel: 0.7 };
    expect(loopVariation(pattern, track, 0, 3, note)).toEqual({ vel: 0.7, offset: 0, drop: false });
    for (let loop = 1; loop <= 4; loop++) {
      const v = loopVariation(pattern, track, loop, 3, note);
      expect(Math.abs(v.offset)).toBeLessThanOrEqual(LOOP_OFFSET_MAX);
      expect(v.vel).toBeGreaterThanOrEqual(0.7 * (1 - LOOP_VEL_MAX) - 0.001);
      expect(v.vel).toBeLessThanOrEqual(0.7 * (1 + LOOP_VEL_MAX) + 0.001);
    }
    // arc de phrase : respiration réelle (±6 %), pas un filet
    expect(phraseArcFactor(0)).toBeCloseTo(0.94, 2);
    expect(phraseArcFactor(0.5)).toBeCloseTo(1.06, 2);
  });
});

describe('v6 mélodies : les retours varient sans inventer de hauteur', () => {
  it('occurrence 2 respire, occurrence 3 répond en écho', () => {
    const melody: Note[] = [
      { step: 0, len: 3, pitch: 60, vel: 0.85 },
      { step: 8, len: 2, pitch: 63, vel: 0.8 },
      { step: 65, len: 1, pitch: 65, vel: 0.5 },
      { step: 67, len: 1, pitch: 63, vel: 0.5 },
      { step: 72, len: 3, pitch: 67, vel: 0.9 },
      { step: 96, len: 4, pitch: 60, vel: 0.85 },
    ];
    const pattern: Pattern = { id: 'patA', name: 'Refrain', length: 128, notes: { mel: melody } };
    const sections: Section[] = [1, 2, 3].map((i) => ({
      id: `sec${i}`, name: 'Refrain', patternId: 'patA', bars: 8, muted: [], fx: {},
    }));
    const out = evolveRepeats([pattern], sections, { melody: 'mel' });
    const clones = out.patterns.filter((p) => p.id.includes('~v'));
    expect(clones).toHaveLength(2);
    const pitches = new Set(melody.map((n) => n.pitch));
    for (const clone of clones) {
      for (const n of clone.notes.mel) expect(pitches.has(n.pitch)).toBe(true);
    }
    // le retour n'est pas la copie conforme
    const sig = (ns: Note[]) => ns.map((n) => `${n.step}:${n.pitch}:${n.len}`).join('|');
    expect(sig(clones[0].notes.mel)).not.toBe(sig(melody));
    expect(sig(clones[1].notes.mel)).not.toBe(sig(melody));
  });
});
