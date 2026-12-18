import { beforeAll, describe, expect, it } from 'vitest';
import { GENRES, genreById } from '../src/agents/genres';
import { produceBeat } from '../src/agents/producer';
import { SampleStore } from '../src/audio/samples';
import { Rng } from '../src/core/random';
import { SYNTH_PRESETS } from '../src/core/presets';
import { swingStep, collectEvents } from '../src/core/timeline';
import { drumVariant, drumKey, hitVariant } from '../src/audio/dsp/drums';
import { drumSound } from '../src/core/presets';
import { applyFeel, grooveData, grooveFamily, type GrooveFamily } from '../src/agents/music/groove';
import { ensureTrainedData } from '../src/agents/trained-data';
import { feelOf, formFor, lanesOf, planDirection } from '../src/agents/music/direction';
import { chooseKey, generateProgression, tileProgression, withTurnaround, chordScale } from '../src/agents/music/harmony';
import { generateMelody, generateCounter, counterRange } from '../src/agents/music/melody';
import { metricWeight } from '../src/agents/music/critic';
import { mod } from '../src/core/theory';
import type { AgentContext } from '../src/agents/types';
import type { Note } from '../src/core/types';

const ctx = (): AgentContext => ({ samples: new SampleStore(), log: () => {} });

// les modèles entraînés sont un chunk paresseux : les tests synchrones qui
// les lisent directement attendent leur chargement une fois pour toutes
beforeAll(async () => {
  await ensureTrainedData();
});

describe('trained groove (Groove MIDI Dataset)', () => {
  it('has a model for every family the styles use', () => {
    for (const g of GENRES) {
      const fam = grooveFamily(feelOf(g.id).family);
      expect(fam.bars).toBeGreaterThan(200);
      for (const role of ['kick', 'snare', 'hat']) {
        const m = fam.roles[role];
        expect(m, `${g.id} ${role}`).toBeTruthy();
        for (const key of ['p', 'dt', 'sd', 'v', 'vsd'] as const) expect(m[key].length).toBe(16);
      }
      expect(fam.patterns.length).toBeGreaterThan(10);
      expect(fam.fills.length).toBeGreaterThan(10);
    }
    expect(grooveData().source).toContain('CC BY 4.0');
  });

  it('learned what drummers do: backbeat accents and ghost notes', () => {
    for (const id of ['hiphop', 'funk', 'soul'] as GrooveFamily[]) {
      const snare = grooveFamily(id).roles.snare;
      // the backbeat (beats 2 and 4) is the loudest and most played snare
      expect(snare.v[4]).toBeGreaterThan(0.8);
      expect(snare.v[12]).toBeGreaterThan(0.8);
      expect(snare.p[4]).toBeGreaterThan(0.6);
      // and the sixteenths in between are ghost notes
      expect(snare.v[7]).toBeLessThan(0.55);
    }
  });

  it('plays notes with the feel, within bounds and reproducibly', () => {
    const notes: Note[] = Array.from({ length: 32 }, (_, i) => ({ step: i, len: 1, pitch: 60, vel: i % 4 === 0 ? 1 : 0.8 }));
    const feel = feelOf('boombap');
    const a = applyFeel(notes, 'hat', 'hat', feel, new Rng(3));
    const b = applyFeel(notes, 'hat', 'hat', feel, new Rng(3));
    expect(a).toEqual(b);
    let moved = 0;
    a.forEach((n, i) => {
      expect(Math.abs(n.step - notes[i].step)).toBeLessThanOrEqual(0.3001);
      if (Math.abs(n.step - notes[i].step) > 0.006) moved++;
      expect(n.vel).toBeGreaterThan(0.1);
      expect(n.vel).toBeLessThanOrEqual(1);
    });
    expect(moved).toBeGreaterThan(20);
    // a quantized style keeps (almost) the grid
    const t = applyFeel(notes, 'hat', 'hat', feelOf('rage'), new Rng(3));
    t.forEach((n, i) => expect(Math.abs(n.step - notes[i].step)).toBeLessThan(0.08));
  });
});

describe('art direction', () => {
  it('every lane uses instruments that exist', () => {
    for (const g of GENRES) {
      const lanes = lanesOf(g.id);
      expect(lanes.length, g.id).toBeGreaterThan(0);
      for (const l of lanes) {
        for (const list of [l.palette.chords, l.palette.melody, l.palette.counter]) {
          for (const preset of list ?? []) expect(preset.startsWith('drum:') || !!SYNTH_PRESETS[preset], `${g.id} ${l.name} ${preset}`).toBe(true);
        }
      }
    }
  });

  it('every song form is consistent', () => {
    for (const g of GENRES) {
      for (const structure of ['song', 'loop'] as const) {
        const form = formFor(g.id, structure);
        const parts = new Map(form.parts.map((x) => [x.id, x]));
        for (const s of form.sections) {
          const part = parts.get(s.part);
          expect(part, `${g.id} ${s.part}`).toBeTruthy();
          // a section plays its pattern a whole number of times
          expect(s.bars % part!.bars).toBe(0);
        }
        for (const part of form.parts) expect([4, 8, 16]).toContain(part.bars);
      }
    }
  });

  it('writes a direction that the whole crew can follow', () => {
    const d = planDirection(genreById('trap'), 'sombre', new Rng(4), { energy: 0.6, complexity: 0.5, structure: 'song' });
    expect(d.art.notes.length).toBeGreaterThanOrEqual(3);
    expect(d.art.plan.length).toBe(d.form.sections.length);
    expect(d.palette.melody).toBeTruthy();
  });
});

describe('coherence', () => {
  it('melodies sit on the chords: strong beats on chord tones, almost no rub', () => {
    let strong = 0;
    let fits = 0;
    let rubs = 0;
    let notes = 0;
    for (const g of GENRES) {
      if (!g.melody) continue;
      for (let seed = 1; seed <= 6; seed++) {
        const rng = new Rng(seed * 37 + g.id.length);
        const key = chooseKey(g, g.moods[0], rng);
        const chords = tileProgression(generateProgression(g, key, { bars: 4, complexity: 0.6 }, rng), 8);
        const m = generateMelody(key, chords, { bars: 8, style: g.melody.style, density: g.melody.density, low: 60, high: 84, triplets: g.melody.triplets, complexity: 0.6 }, rng);
        for (const n of m.notes) {
          notes++;
          const c = chords.find((x) => n.step / 16 + 1e-6 >= x.bar && n.step / 16 < x.bar + x.bars) ?? chords[chords.length - 1];
          if (metricWeight(n.step) >= 3 || n.len >= 3) {
            strong++;
            if (c.tones.includes(mod(n.pitch, 12))) fits++;
          }
          if (!chordScale(key, c).includes(mod(n.pitch, 12))) rubs++;
        }
      }
    }
    expect(fits / strong).toBeGreaterThan(0.9);
    expect(rubs / notes).toBeLessThan(0.02);
  });

  it('the counter-melody lives in another register than the melody', () => {
    const g = genreById('rnb');
    const rng = new Rng(8);
    const key = { root: 9, scale: 'minor' as const };
    const chords = tileProgression(generateProgression(g, key, { bars: 4, complexity: 0.5 }, rng), 8);
    const m = generateMelody(key, chords, { bars: 8, style: 'hook', density: 0.5, low: 64, high: 86, triplets: 0, complexity: 0.5 }, rng);
    const [lo, hi] = counterRange(m.notes, [48, 84]);
    const c = generateCounter(key, chords, m.notes, { bars: 8, low: lo, high: hi }, rng);
    expect(c.length).toBeGreaterThan(4);
    const mid = (ns: Note[]) => ns.map((n) => n.pitch).sort((a, b) => a - b)[Math.floor(ns.length / 2)];
    expect(Math.abs(mid(m.notes) - mid(c))).toBeGreaterThanOrEqual(5);
  });

  it('a turnaround leads back to the hook', () => {
    const g = genreById('rnb');
    const key = { root: 0, scale: 'major' as const };
    const ch = withTurnaround(tileProgression([{ tones: [0, 4, 7], name: 'C', bar: 0, bars: 4 }], 8), key, g, 8);
    const last = ch[ch.length - 1];
    expect(last.bar).toBe(7);
    expect(last.tones[0]).toBe(7); // G: the dominant
  });

  it('verses are lighter than hooks and grooves keep an identity', async () => {
    for (const id of ['trap', 'boombap', 'afrobeats', 'house']) {
      const p = await produceBeat({ genre: id, mood: '', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 99 }, ctx());
      const hook = p.patterns.find((x) => x.part === 'hook' || x.part === 'drop')!;
      // attacks per bar: a chord is one event, however many notes it holds
      const notesPerBar = (pt: typeof hook) => Object.values(pt.notes).reduce((a, n) => a + new Set(n.map((x) => Math.round(x.step * 8))).size, 0) / (pt.length / 16);
      const verse = p.patterns.find((x) => x.part === 'verse');
      if (verse) expect(notesPerBar(hook)).toBeGreaterThan(notesPerBar(verse) * 0.95);
      const outro = p.patterns.find((x) => x.part === 'outro');
      if (outro) expect(notesPerBar(outro)).toBeLessThan(notesPerBar(hook));
    }
  });
});

describe('engine details', () => {
  it('every drum hit has round-robin variants and strength layers', () => {
    const s = drumSound('snare', { seed: 12 });
    expect(drumKey(drumVariant(s, 0, 1))).toBe(drumKey(s));
    const keys = new Set([0, 1, 2, 3].map((v) => drumKey(drumVariant(s, v, 0.9))));
    expect(keys.size).toBe(4);
    expect(drumVariant(s, 0, 0.3).tone).toBeLessThan(s.tone);
    expect(hitVariant('trk', 4)).toBe(hitVariant('trk', 4));
    expect(drumKey(drumVariant(drumSound('riser'), 2, 0.2))).toBe(drumKey(drumSound('riser')));
  });

  it('swings eighths or sixteenths', () => {
    expect(swingStep(1, 66)).toBeCloseTo(1.32, 2);
    expect(swingStep(2, 66, 2)).toBeCloseTo(2.64, 2);
    expect(swingStep(4, 66, 2)).toBe(4);
    expect(swingStep(2, 66)).toBe(2);
  });

  it('fades the outro out', async () => {
    const p = await produceBeat({ genre: 'trap', mood: 'sombre', structure: 'song', sampling: 'off', complexity: 0.5, energy: 0.5, seed: 5 }, ctx());
    const outro = p.sections[p.sections.length - 1];
    expect(outro.fx.fadeOut).toBe(true);
    let start = 0;
    for (const s of p.sections.slice(0, -1)) start += s.bars * 16;
    const ev = collectEvents(p, { mode: 'song', from: start, to: start + outro.bars * 16 });
    const firstHalf = ev.filter((e) => e.step < start + outro.bars * 8);
    const secondHalf = ev.filter((e) => e.step >= start + outro.bars * 8);
    const avg = (l: typeof ev) => l.reduce((a, e) => a + e.vel, 0) / Math.max(1, l.length);
    expect(avg(secondHalf)).toBeLessThan(avg(firstHalf));
  });
});

describe('modelled instruments', () => {
  it('render in tune, without glitches', async () => {
    const { renderModelNote, MODELS, MODEL_SR } = await import('../src/audio/dsp/instruments');
    // the strongest component near the note (Goertzel scan in half-cent steps), after the attack
    const pitchOf = (d: Float32Array, f0: number) => {
      const a = Math.round(0.05 * MODEL_SR);
      const n = Math.min(d.length - a, Math.round(0.35 * MODEL_SR));
      let bestCents = 0;
      let bestP = -1;
      const scan = (from: number, to: number, step: number) => {
        for (let c = from; c <= to; c += step) {
          const f = f0 * Math.pow(2, c / 1200);
          const w = (2 * Math.PI * f) / MODEL_SR;
          const k = 2 * Math.cos(w);
          let s1 = 0, s2 = 0;
          for (let i = a; i < a + n; i++) {
            const s0 = d[i] + k * s1 - s2;
            s2 = s1;
            s1 = s0;
          }
          const power = s1 * s1 + s2 * s2 - k * s1 * s2;
          if (power > bestP) { bestP = power; bestCents = c; }
        }
      };
      // Coarse-to-fine keeps the same half-cent resolution without making
      // this DSP test flaky when the full suite saturates every worker.
      scan(-80, 80, 4);
      scan(bestCents - 4, bestCents + 4, 0.5);
      return f0 * Math.pow(2, bestCents / 1200);
    };
    for (const model of MODELS) {
      for (const midi of [48, 60, 72]) {
        const d = renderModelNote(model, midi, 1);
        expect(d.every((x) => Number.isFinite(x) && Math.abs(x) <= 1)).toBe(true);
        const f0 = 440 * Math.pow(2, (midi - 69) / 12);
        const cents = 1200 * Math.log2(pitchOf(d, f0) / f0);
        expect(Math.abs(cents), `${model} ${midi}: ${cents.toFixed(1)} cents`).toBeLessThan(6);
      }
    }
  });
});

describe('learning the user taste', () => {
  it('likes pull the art direction, dislikes push it away', async () => {
    const { emptyTaste, recordFeedback, biasFor } = await import('../src/agents/taste');
    const base = await produceBeat({ genre: 'trap', mood: 'sombre', structure: 'loop', sampling: 'off', complexity: 0.5, energy: 0.5, seed: 21 }, ctx());
    const lane = base.crew!.vision!.lane;
    let taste = emptyTaste();
    // 6 beats distincts aimés (le même beat revoté ne compte qu'une fois)
    for (let i = 0; i < 6; i++) taste = recordFeedback(taste, { ...base, id: `${base.id}-${i}` }, true);
    const bias = biasFor(taste, 'trap')!;
    expect(bias.lanes[lane]).toBeGreaterThan(5);
    expect(bias.bpm).toBe(base.bpm);
    const count = (b: typeof bias | undefined) => {
      let n = 0;
      for (let seed = 1; seed <= 60; seed++) {
        const d = planDirection(genreById('trap'), 'joyeux', new Rng(seed), { energy: 0.5, complexity: 0.5, structure: 'loop', taste: b });
        if (d.lane.name === lane) n++;
      }
      return n;
    };
    const before = count(undefined);
    const after = count(bias);
    expect(after).toBeGreaterThan(before + 10);
    let disliked = emptyTaste();
    for (let i = 0; i < 4; i++) disliked = recordFeedback(disliked, base, false);
    expect(count(biasFor(disliked, 'trap'))).toBeLessThanOrEqual(before);
    // another style is untouched
    expect(biasFor(taste, 'house')).toBeUndefined();
  });
});

describe('robustness', () => {
  // Lot fiab2 : balayage éclaté par genre. Un seul test de 120 beats
  // (~30 s isolé) dépassait son timeout de 90 s sous charge
  // parallèle (cellule 1,5 CPU, 176 fichiers) sans qu'aucune
  // assertion échoue. Même couverture, mêmes seuils — appliqués par
  // genre, donc plus stricts — et travail réparti entre workers.
  const moods = ['sombre', 'mélancolique', 'énergique', 'chill', 'joyeux', 'épique', 'planant', 'agressif', 'romantique', ''];
  for (const g of GENRES) {
    it(`holds together: ${g.id} across moods, energies and structures`, async () => {
      let minHarmony = 100;
      let minArrangement = 100;
      let bad = 0;
      for (let s = 0; s < 4; s++) {
        for (const structure of ['song', 'loop'] as const) {
          const p = await produceBeat({ genre: g.id, mood: moods[(s * 3 + g.id.length) % moods.length], structure, sampling: 'off', complexity: [1, 0.6, 0.2, 0][s], energy: [0, 0.3, 0.6, 1][s], seed: 1000 + s * 31 + g.id.length }, ctx());
          for (const pt of p.patterns) for (const ns of Object.values(pt.notes)) for (const n of ns) {
            if (!(n.step >= 0 && n.step < pt.length && n.len > 0 && n.vel > 0 && n.vel <= 1 && n.pitch >= 12 && n.pitch <= 115)) bad++;
          }
          minHarmony = Math.min(minHarmony, p.crew?.review?.harmonie ?? 100);
          minArrangement = Math.min(minArrangement, p.crew?.review?.arrangement ?? 100);
        }
      }
      expect(bad).toBe(0);
      expect(minHarmony).toBeGreaterThanOrEqual(85);
      expect(minArrangement).toBeGreaterThanOrEqual(50);
    }, 90000);
  }
});
