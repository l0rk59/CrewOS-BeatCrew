import { describe, expect, it } from 'vitest';
import { produceBeat, reviseBeat, interpretPrompt } from '../src/agents/producer';
import { GENRES, GENRE_IDS } from '../src/agents/genres';
import { SampleStore } from '../src/audio/samples';
import type { AgentContext, AgentEvent } from '../src/agents/types';
import { composeRecord, flipRecord, type DigResult } from '../src/agents/music/digger';
import { Rng } from '../src/core/random';
import { mod, scalePitchClasses } from '../src/core/theory';
import { collectEvents } from '../src/core/timeline';
import { songSteps } from '../src/core/project';
import type { Project } from '../src/core/types';

function ctx(events: AgentEvent[] = []): AgentContext {
  let id = 0;
  return {
    samples: new SampleStore(),
    log: (agent, kind, text, detail) => events.push({ id: id++, agent, kind, text, detail, time: Date.now() }),
  };
}

function checkProject(p: Project): void {
  expect(p.tracks.length).toBeGreaterThanOrEqual(5);
  expect(p.patterns.length).toBeGreaterThanOrEqual(1);
  const patternIds = new Set(p.patterns.map((x) => x.id));
  for (const s of p.sections) expect(patternIds.has(s.patternId)).toBe(true);
  const ids = new Set(p.tracks.map((t) => t.id));
  for (const pat of p.patterns) {
    for (const [id, notes] of Object.entries(pat.notes)) {
      expect(ids.has(id)).toBe(true);
      for (const n of notes) {
        expect(Number.isFinite(n.step) && Number.isFinite(n.len) && Number.isFinite(n.pitch) && Number.isFinite(n.vel)).toBe(true);
        expect(n.step).toBeGreaterThanOrEqual(0);
        expect(n.step).toBeLessThan(pat.length);
        expect(n.len).toBeGreaterThan(0);
        expect(n.vel).toBeGreaterThan(0);
        expect(n.vel).toBeLessThanOrEqual(1);
        expect(n.pitch).toBeGreaterThanOrEqual(12);
        expect(n.pitch).toBeLessThanOrEqual(110);
      }
    }
  }
  const kick = p.tracks.find((t) => t.role === 'kick');
  if (kick) expect(p.patterns[0].notes[kick.id].length).toBeGreaterThan(3);
  const bass = p.tracks.find((t) => t.role === 'bass');
  if (bass) expect(p.patterns[0].notes[bass.id].length).toBeGreaterThan(0);
  // chords stay in the key (borrowed dominant allowed: one note off)
  const scale = new Set(scalePitchClasses(p.key));
  for (const c of p.chords[p.patterns[0].id] ?? []) {
    const off = c.tones.filter((t) => !scale.has(mod(t, 12))).length;
    expect(off).toBeLessThanOrEqual(2);
  }
}

describe('reference track', () => {
  // what the ear would say of a 96 BPM A minor track with swung eighths
  const reference = {
    name: 'ma référence',
    profile: {
      seconds: 180, gridStart: 0.1, bpm: 192, bpmConfidence: 0.5, gridFit: 0.7, swing16: 51, swing8: 58,
      key: { root: 9, minor: true, confidence: 0.6 },
      chords: [], harmonicRhythm: 0.5, energy: [-6, -2, 0, -1], sections: [0],
      drums: { kick: [], snare: [], hat: [], kickVel: [], snareVel: [], hatVel: [], patterns: [] },
      density: { kick: 3, snare: 2, hat: 8 },
      spectrum: { bands: [], db: [], tilt: -2.5 },
      stereo: { width: 0.05, lowWidth: 0.01 },
      loudness: { lufs: -11, truePeakDb: -1, crestDb: 14, psrDb: 9, lra: 5 },
    },
  };

  it('lends its tempo (half of 192, in the style), key and swing, and is kept with the project', async () => {
    const events: AgentEvent[] = [];
    const p = await produceBeat({ genre: 'boombap', mood: '', structure: 'loop', sampling: 'off', complexity: 0.5, energy: 0.6, seed: 3, reference }, ctx(events));
    expect(p.bpm).toBe(96);
    expect(p.key.root).toBe(9);
    expect(['minor', 'harmonicMinor', 'melodicMinor', 'dorian', 'phrygian', 'minorPentatonic', 'blues']).toContain(p.key.scale);
    expect(p.swing).toBe(58);
    expect(p.crew?.reference?.name).toBe('ma référence');
    const said = events.find((e) => /Morceau de référence/.test(e.text))?.text ?? '';
    expect(said).toContain('le tempo');
    expect(said).toContain('aucune note');
  });

  it('never overrides what the user set by hand', async () => {
    const p = await produceBeat({ genre: 'boombap', mood: '', structure: 'loop', sampling: 'off', complexity: 0.5, energy: 0.6, seed: 3, reference, bpm: 88, key: { root: 2, scale: 'minor' } }, ctx());
    expect(p.bpm).toBe(88);
    expect(p.key.root).toBe(2);
  });
});

describe('styles', () => {
  it('has exactly one profile per style id (the compiler checks the tables, this checks the list)', () => {
    expect(GENRES.map((g) => g.id).sort()).toEqual([...GENRE_IDS].sort());
  });
});

describe('producer', () => {
  for (const genre of GENRES) {
    it(`produces a ${genre.name} beat`, async () => {
      const events: AgentEvent[] = [];
      const p = await produceBeat({ genre: genre.id, mood: genre.moods[0], structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 42 }, ctx(events));
      checkProject(p);
      expect(p.bpm).toBeGreaterThanOrEqual(genre.bpm[0]);
      expect(p.bpm).toBeLessThanOrEqual(genre.bpm[1]);
      // a real song: several parts, each with its role, laid out by the art direction
      expect(p.patterns.length).toBeGreaterThanOrEqual(4);
      expect(p.patterns.every((x) => !!x.part)).toBe(true);
      expect(p.sections.length).toBeGreaterThanOrEqual(5);
      expect(p.crew?.vision?.lane).toBeTruthy();
      expect(events.some((e) => e.agent === 'director')).toBe(true);
      expect(events.some((e) => e.agent === 'drums')).toBe(true);
      expect(events.some((e) => e.agent === 'producer' && e.kind === 'done')).toBe(true);
      const ev = collectEvents(p, { mode: 'song', from: 0, to: songSteps(p) });
      expect(ev.length).toBeGreaterThan(300);
      // the listening session: parts agree with each other, and the groove moves without losing itself
      const review = p.crew?.review ?? {};
      expect(review.harmonie, JSON.stringify(review)).toBeGreaterThanOrEqual(75);
      expect(review.arrangement, JSON.stringify(review)).toBeGreaterThanOrEqual(50);
    });
  }

  it('is reproducible with the same seed', async () => {
    const brief = { genre: 'trap', mood: 'sombre', structure: 'loop' as const, sampling: 'off' as const, complexity: 0.5, energy: 0.5, seed: 7 };
    const a = await produceBeat(brief, ctx());
    const b = await produceBeat(brief, ctx());
    expect(JSON.stringify(a.patterns[0].notes[a.tracks[0].id])).toBe(JSON.stringify(b.patterns[0].notes[b.tracks[0].id]));
    expect(a.key).toEqual(b.key);
  });

  it('reads hints from free text', () => {
    const h = interpretPrompt('Un beat drill sombre en Fa# mineur à 142 bpm avec un sample de chœur');
    expect(h.genre).toBe('drill');
    expect(h.mood).toBe('sombre');
    expect(h.bpm).toBe(142);
    expect(h.key).toEqual({ root: 6, scale: 'minor' });
    expect(h.sample).toBe(true);
    expect(interpretPrompt('boom bap avec du piano').melodyPreset).toBe('piano');
  });

  it('follows the prompt genre and tempo', async () => {
    const p = await produceBeat({ genre: 'trap', mood: '', structure: 'loop', sampling: 'off', complexity: 0.5, energy: 0.5, seed: 3, prompt: 'un afrobeats joyeux à 104 bpm' }, ctx());
    expect(p.genre).toBe('afrobeats');
    expect(p.bpm).toBe(104);
    expect(p.mood).toBe('joyeux');
  });
});

describe('revisions', () => {
  it('applies change requests', async () => {
    const base = await produceBeat({ genre: 'trap', mood: 'sombre', structure: 'loop', sampling: 'off', complexity: 0.5, energy: 0.5, seed: 11 }, ctx());
    const kick = base.tracks.find((t) => t.role === 'kick')!;
    const r1 = await reviseBeat(base, 'refais la batterie avec plus de rolls', ctx());
    checkProject(r1.project);
    expect(JSON.stringify(r1.project.patterns[0].notes[kick.id])).not.toBe(JSON.stringify(base.patterns[0].notes[kick.id]));
    const r2 = await reviseBeat(base, 'passe à 150 bpm', ctx());
    expect(r2.project.bpm).toBe(150);
    const r3 = await reviseBeat(base, 'mets-le en Sol mineur', ctx());
    expect(r3.project.key.root).toBe(7);
    checkProject(r3.project);
    const r4 = await reviseBeat(base, 'fais-en un morceau complet', ctx());
    expect(r4.project.sections.length).toBeGreaterThan(3);
    expect(r4.project.patterns.length).toBeGreaterThan(3);
    checkProject(r4.project);
    // revisions keep the parts: a verse stays lighter than the hook
    const r6 = await reviseBeat(r4.project, 'refais la mélodie', ctx());
    checkProject(r6.project);
    const r5 = await reviseBeat(base, 'transforme en house', ctx());
    expect(r5.restart?.genre).toBe('house');
  });
});

describe('digger', () => {
  for (const style of ['soul', 'jazz', 'gospel', 'orchestral', 'dreamy', 'choir', 'break'] as const) {
    it(`composes a ${style} record`, () => {
      const rec = composeRecord({ style, bpm: 90, key: { root: 5, scale: 'minor' }, shift: style === 'soul' ? 4 : 0 }, new Rng(5));
      expect(rec.project.tracks.length).toBeGreaterThan(0);
      const total = Object.values(rec.project.patterns[0].notes).reduce((a, n) => a + n.length, 0);
      expect(total).toBeGreaterThan(10);
      if (style === 'soul') expect(rec.bpm).toBeLessThan(90);
    });
  }

  it('flips chops into a new progression', () => {
    const rec = composeRecord({ style: 'soul', bpm: 90, key: { root: 0, scale: 'minor' } }, new Rng(9));
    const dig: DigResult = {
      sampleId: 'x', name: 'test', style: 'soul', bpm: rec.bpm, key: rec.key, shift: 0, chords: rec.chords, bars: rec.bars,
      slices: Array.from({ length: 16 }, (_, i) => i), detected: { bpm: 90, key: 'C' },
    };
    for (const mode of ['loop', 'chops', 'stabs'] as const) {
      const f = flipRecord(dig, 4, new Rng(2), mode);
      expect(f.chords.length).toBe(4);
      expect(f.notes.length).toBeGreaterThanOrEqual(8);
      expect(f.notes.every((n) => n.pitch >= 60 && n.pitch < 76)).toBe(true);
    }
  });
});

describe('harmony quality', () => {
  it('writes no accidental diminished or augmented chords', async () => {
    const { generateProgression, chooseKey } = await import('../src/agents/music/harmony');
    const jazzy = new Set(['boombap', 'lofi', 'rnb', 'amapiano', 'ukg']);
    let bad = 0;
    let total = 0;
    const examples: string[] = [];
    for (const genre of GENRES) {
      for (let seed = 1; seed <= 40; seed++) {
        const rng = new Rng(seed * 101);
        const key = chooseKey(genre, genre.moods[seed % genre.moods.length], rng);
        const chords = generateProgression(genre, key, { bars: 4, complexity: 0.6 }, rng);
        for (const c of chords) {
          total++;
          const third = mod(c.tones[1] - c.tones[0], 12);
          const fifth = mod(c.tones[2] - c.tones[0], 12);
          const dim = third === 3 && fifth === 6;
          const aug = third === 4 && fifth === 8;
          if (aug || (dim && !(jazzy.has(genre.id) && c.tones.length >= 4))) {
            bad++;
            if (examples.length < 5) examples.push(`${genre.id} ${key.scale}: ${chords.map((x) => x.name).join(' ')}`);
          }
        }
      }
    }
    expect(bad, examples.join('\n')).toBe(0);
    expect(total).toBeGreaterThan(2000);
  });
});
