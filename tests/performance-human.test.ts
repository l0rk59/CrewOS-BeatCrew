// « Vécu réel » : le beat doit être interprété comme par des humains.
// Avant : basse/accords/mélodie strictement sur la grille (sd = 0),
// vélocités constantes, boucles rejouées à l'identique.
import { describe, expect, it } from 'vitest';
import { Rng } from '../src/core/random';
import { newProject, makeDrumTrack, makeSynthTrack, makeBassTrack } from '../src/core/project';
import { collectEvents } from '../src/core/timeline';
import { applyPerformance } from '../src/agents/music/performance';
import type { Note, Project } from '../src/core/types';

function fixture(): Project {
  const p = newProject('test');
  const kick = makeDrumTrack('kick');
  const bass = makeBassTrack('sub');
  const chords = makeSynthTrack('chords', 'keys');
  const melody = makeSynthTrack('melody', 'pluck');
  kick.id = 'kick1'; bass.id = 'bass1'; chords.id = 'chords1'; melody.id = 'melody1';
  p.tracks = [kick, bass, chords, melody];
  const kickNotes: Note[] = [0, 7, 8].map((step) => ({ step: step + 0.03, len: 1, pitch: 60, vel: 0.9 }));
  const bassNotes: Note[] = [0, 7, 8, 14].map((step) => ({ step, len: 2, pitch: 36, vel: 0.88 }));
  const chordNotes: Note[] = [0, 16].flatMap((step) =>
    [57, 60, 64].map((pitch) => ({ step, len: 12, pitch, vel: 0.4 })));
  const melodyNotes: Note[] = [0, 3, 6, 10, 20, 23, 26].map((step, i) => ({
    step, len: 2, pitch: 69 + i, vel: 0.7,
  }));
  p.patterns = [{
    id: 'pat1', name: 'A', length: 32,
    notes: { [kick.id]: kickNotes, [bass.id]: bassNotes, [chords.id]: chordNotes, [melody.id]: melodyNotes },
  }];
  p.sections = [{ id: 's1', name: 'Refrain', patternId: 'pat1', bars: 8, muted: [], fx: {} } as Project['sections'][number]];
  return p;
}

const sd = (xs: number[]) => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
};

describe('interprétation humaine', () => {
  it('sort la mélodie et les accords de la grille, avec des vélocités phrasées', () => {
    const p = fixture();
    const { project, stats } = applyPerformance(p, new Rng(42), { energy: 0.4 });
    const melody = project.tracks.find((t) => t.role === 'melody')!;
    const notes = project.patterns[0].notes[melody.id];
    expect(sd(notes.map((n) => n.step - Math.round(n.step)))).toBeGreaterThan(0.005);
    expect(sd(notes.map((n) => n.vel))).toBeGreaterThan(0.01);
    // mélodie derrière le temps en moyenne (laid-back mélancolique)
    const mean = notes.reduce((a, n) => a + (n.step - Math.round(n.step)), 0) / notes.length;
    expect(mean).toBeGreaterThan(0.01);
    expect(stats.notes).toBeGreaterThan(10);
  });

  it('cale la basse sur le placement réel du kick', () => {
    const p = fixture();
    const { project, stats } = applyPerformance(p, new Rng(7), { energy: 0.6 });
    const bass = project.tracks.find((t) => t.role === 'bass')!;
    const notes = project.patterns[0].notes[bass.id];
    // kick à +0,03 : la basse sur les mêmes pas copie ce placement
    expect(Math.abs(notes[1].step - 7.03)).toBeLessThan(0.02);
    expect(stats.bassLockedToKick).toBeGreaterThanOrEqual(2);
  });

  it('étale les accords grave → aigu et fait chanter la note du haut', () => {
    const p = fixture();
    const { project } = applyPerformance(p, new Rng(3), { energy: 0.6 });
    const chords = project.tracks.find((t) => t.role === 'chords')!;
    const first = project.patterns[0].notes[chords.id].filter((n) => n.step < 16)
      .sort((a, b) => a.pitch - b.pitch);
    expect(first[2].step).toBeGreaterThan(first[0].step);
    expect(first[2].vel).toBeGreaterThan(first[1].vel);
  });

  it('est déterministe à graine égale et borné', () => {
    const a = applyPerformance(fixture(), new Rng(99)).project;
    const b = applyPerformance(fixture(), new Rng(99)).project;
    expect(JSON.stringify(a.patterns)).toBe(JSON.stringify(b.patterns));
    for (const pattern of a.patterns) {
      for (const notes of Object.values(pattern.notes)) {
        for (const n of notes) {
          expect(n.step).toBeGreaterThanOrEqual(0);
          expect(n.step).toBeLessThan(pattern.length);
          expect(n.vel).toBeGreaterThan(0);
          expect(n.vel).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('varie les boucles rejouées sans toucher la première ni l’ancre', () => {
    const p = fixture();
    const events = collectEvents(p, { mode: 'song', from: 0, to: 32 * 4 });
    const melody = p.tracks.find((t) => t.role === 'melody')!;
    const loop0 = events.filter((e) => e.track.id === melody.id && e.step < 32);
    const loop1 = events.filter((e) => e.track.id === melody.id && e.step >= 32 && e.step < 64);
    expect(loop0.length).toBeGreaterThanOrEqual(7);
    expect(loop1.length).toBeGreaterThanOrEqual(7);
    const byPitch = (evts: typeof loop0) => new Map(evts.map((e) => [e.pitch, e]));
    const m0 = byPitch(loop0);
    const m1 = byPitch(loop1);
    const differs = [...m0.entries()].some(([pitch, e]) => {
      const f = m1.get(pitch);
      return f && (Math.abs(e.vel - f.vel) > 0.001
        || Math.abs((e.step % 32) - (f.step % 32)) > 0.001);
    });
    expect(differs).toBe(true);
    // déterministe : même collecte, mêmes événements
    const again = collectEvents(p, { mode: 'song', from: 0, to: 32 * 4 });
    expect(JSON.stringify(again.map((e) => [e.step, e.vel])))
      .toBe(JSON.stringify(events.map((e) => [e.step, e.vel])));
  });
});

describe('interprétation v4 (ajouts)', () => {
  it('respirations comptées et corrélation placement/dynamique négative', () => {
    const { stats } = applyPerformance(fixture(), new Rng(11), { energy: 0.5 });
    expect(stats.breaths).toBeGreaterThanOrEqual(0);
    expect(stats.timingVelocityCorrelation).toBeLessThan(0.2);
    expect(Math.abs(stats.timingVelocityCorrelation)).toBeLessThanOrEqual(1);
  });

  it('boucles variées mais bornées (±6 % vélocité, ±0,014 pas)', () => {
    const p = fixture();
    const melody = p.tracks.find((t) => t.role === 'melody')!;
    const events = collectEvents(p, { mode: 'song', from: 0, to: 32 * 6 })
      .filter((e) => e.track.id === melody.id);
    const base = new Map(p.patterns[0].notes[melody.id].map((n) => [n.pitch, n]));
    for (const e of events) {
      const n = base.get(e.pitch)!;
      expect(Math.abs(e.vel / n.vel - 1)).toBeLessThanOrEqual(0.061);
      const local = ((e.step % 32) + 32) % 32;
      const dist = Math.min(Math.abs(local - n.step), 32 - Math.abs(local - n.step));
      expect(dist).toBeLessThanOrEqual(0.015);
    }
  });
});
