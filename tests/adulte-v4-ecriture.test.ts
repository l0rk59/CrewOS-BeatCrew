// Son adulte v4 — axe écriture : motifs sobres (répétition + surprise
// bornée), cadences en deux temps (pré-dominante/emprunt/dominante
// secondaire → dominante, VII modal), dialogue mélodie↔contre-chant
// (call-response, zéro collision d'attaque), silence dramatique écrit
// avant refrain/drop, formes A/A'/retour et répétitions de sections qui
// évoluent au lieu de boucler. Tout déterministe par graine ; les
// blueprints monde (microtons/cycles) sont appliqués après compose et
// ne sont pas touchés ici.
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureTrainedData } from '../src/agents/trained-data';
import { Rng } from '../src/core/random';
import { mod } from '../src/core/theory';
import { genreById, GENRES } from '../src/agents/genres';
import { makeBassTrack, makeDrumTrack, makeSynthTrack } from '../src/core/project';
import type { Note } from '../src/core/types';
import { tileProgression, withTurnaround } from '../src/agents/music/harmony';
import { counterRange, expressionFor, generateCounter, generateMelody } from '../src/agents/music/melody';
import { formFor, planDirection } from '../src/agents/music/direction';
import { composeSong, type ComposeTracks } from '../src/agents/music/compose';

beforeAll(async () => {
  await ensureTrainedData();
});

const KEY = { root: 9, scale: 'minor' as const };
const CHORDS = tileProgression(
  [
    { tones: [9, 0, 4], name: 'Am', bar: 0, bars: 2 },
    { tones: [5, 9, 0], name: 'F', bar: 2, bars: 2 },
  ],
  8,
);

describe('motif adulte : répétition + surprise bornée', () => {
  it('hook trap mélancolique : répétition rythmique < 0,87 en moyenne, score tenu, densité sobre', () => {
    let rep = 0;
    let score = 0;
    let perBar = 0;
    let clashes = 0;
    let pickups = 0;
    const N = 24;
    for (let s = 1; s <= N; s++) {
      const m = generateMelody(KEY, CHORDS, {
        bars: 8, style: 'hook', density: 0.5, low: 60, high: 79,
        triplets: 0, complexity: 0.5, expression: expressionFor('mélancolique', 'trap'),
      }, new Rng(s * 13));
      rep += m.metrics.repetition;
      score += m.score;
      perBar += m.notes.length / 8;
      clashes += m.metrics.clashes;
      // anticipation : note sur la dernière double de la mesure 3 ou 7
      pickups += m.notes.filter((n) => [47, 111].includes(Math.round(n.step))).length;
    }
    // avant v4 (mesuré graines fixes) : répétition 0,889, 4,09 notes/mesure, score 0,944
    expect(rep / N).toBeLessThan(0.87);
    expect(rep / N).toBeGreaterThan(0.55); // identité du motif conservée
    expect(perBar / N).toBeLessThanOrEqual(4.2);
    expect(perBar / N).toBeGreaterThanOrEqual(3);
    expect(score / N).toBeGreaterThan(0.92);
    expect(clashes).toBe(0);
    expect(pickups).toBeGreaterThan(0);
  });

  it('déterministe par graine', () => {
    const params = {
      bars: 8, style: 'hook' as const, density: 0.5, low: 60, high: 79,
      triplets: 0, complexity: 0.5, expression: expressionFor('mélancolique', 'trap'),
    };
    const a = generateMelody(KEY, CHORDS, params, new Rng(99));
    const b = generateMelody(KEY, CHORDS, params, new Rng(99));
    expect(b.notes).toEqual(a.notes);
  });
});

describe('cadence en deux temps (tension → résolution)', () => {
  const rel = (pc: number, root: number) => mod(pc - root, 12);

  it('rnb majeur : pré-dominante (ii, V/V ou iv emprunté) puis dominante, couverture exacte', () => {
    const key = { root: 0, scale: 'major' as const };
    const ch = withTurnaround(tileProgression([{ tones: [0, 4, 7], name: 'C', bar: 0, bars: 4 }], 8), key, genreById('rnb'), 8);
    const last = ch[ch.length - 1];
    const penult = ch[ch.length - 2];
    expect(last.bar).toBe(7);
    expect(rel(last.tones[0], 0)).toBe(7); // V
    expect(penult.bar).toBe(6);
    expect([2, 5]).toContain(rel(penult.tones[0], 0)); // ii / V/V (racine 2) ou iv emprunté (5)
    expect(ch.reduce((a, c) => a + c.bars, 0)).toBe(8);
  });

  it('trap mineur modal : emprunt ♭II/♭VI puis VII, pas de dominante classique imposée', () => {
    const ch = withTurnaround(tileProgression([{ tones: [9, 0, 4], name: 'Am', bar: 0, bars: 4 }], 8), KEY, genreById('trap'), 8);
    const last = ch[ch.length - 1];
    const penult = ch[ch.length - 2];
    expect(rel(last.tones[0], 9)).toBe(10); // VII
    expect([1, 8]).toContain(rel(penult.tones[0], 9)); // ♭II ou ♭VI
    expect(ch.reduce((a, c) => a + c.bars, 0)).toBe(8);
  });

  it('amapiano mineur : iiø7/V-V/♭VImaj7 puis V7', () => {
    const ch = withTurnaround(tileProgression([{ tones: [9, 0, 4], name: 'Am', bar: 0, bars: 4 }], 8), KEY, genreById('amapiano'), 8);
    expect(rel(ch[ch.length - 1].tones[0], 9)).toBe(7);
    expect([2, 8]).toContain(rel(ch[ch.length - 2].tones[0], 9));
  });

  it('partie courte (< 4 mesures) : un seul accord de retour, inchangé', () => {
    const ch = withTurnaround(tileProgression([{ tones: [9, 0, 4], name: 'Am', bar: 0, bars: 2 }], 2), KEY, genreById('rnb'), 2);
    expect(ch[ch.length - 1].bar).toBe(1);
    expect(ch.reduce((a, c) => a + c.bars, 0)).toBe(2);
  });
});

describe('dialogue mélodie ↔ contre-chant (call-response)', () => {
  it('zéro collision d’attaque avec la mélodie, réponses présentes, registre séparé', () => {
    let collisions = 0;
    let counterNotes = 0;
    let echoBars = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const rng = new Rng(seed * 31);
      const m = generateMelody(KEY, CHORDS, {
        bars: 8, style: 'hook', density: 0.5, low: 62, high: 81,
        triplets: 0, complexity: 0.5, expression: expressionFor('romantique', 'rnb'),
      }, rng);
      const [lo, hi] = counterRange(m.notes, [48, 84]);
      const bassOnsets = [0, 6, 16, 22, 32, 38, 48, 54, 64, 70, 80, 86, 96, 102, 112, 118];
      const c = generateCounter(KEY, CHORDS, m.notes, { bars: 8, low: lo, high: hi, avoidOnsets: bassOnsets }, rng);
      const mainOnsets = new Set(m.notes.map((n) => Math.round(n.step)));
      collisions += c.filter((n) => mainOnsets.has(Math.round(n.step))).length;
      counterNotes += c.length;
      // mesures impaires : l'écho répond (≥ 2 notes courtes) au moins parfois
      for (const b of [1, 3, 5, 7]) {
        if (c.filter((n) => n.step >= b * 16 && n.step < b * 16 + 16 && n.len <= 2).length >= 2) echoBars++;
      }
      expect(c.length).toBeGreaterThan(4);
    }
    expect(collisions).toBe(0);
    expect(counterNotes).toBeGreaterThan(40);
    expect(echoBars).toBeGreaterThan(8);
  });
});

describe('formes narratives A/A′/retour', () => {
  it('chaque section avant refrain/drop porte le silence dramatique (dropLastBeat)', () => {
    for (const g of GENRES) {
      const form = formFor(g.id, 'song');
      const kinds = new Map(form.parts.map((p) => [p.id, p.kind]));
      form.sections.forEach((s, i) => {
        const next = form.sections[i + 1];
        if (!next) return;
        const nextKind = kinds.get(next.part);
        if (nextKind === 'hook' || nextKind === 'drop') {
          expect(s.fx.dropLastBeat, `${g.id} ${s.name} → ${next.name}`).toBe(true);
        }
      });
    }
  });

  it('refrain varié A′ et intro/outro amincis (hip-hop, pop, sample, club)', () => {
    for (const id of ['trap', 'rnb', 'boombap'] as const) {
      const form = formFor(id, 'song');
      const hook2 = form.parts.find((p) => p.id === 'hook2');
      expect(hook2?.kind, id).toBe('hook');
      expect(hook2?.switchUp, id).toBe(true);
      expect(form.parts.find((p) => p.id === 'intro')?.melody, id).toBe('thin');
      expect(form.parts.find((p) => p.id === 'outro')?.melody, id).toBe('thin');
      // le refrain final rejoue A (retour), pas A′
      const hooks = form.sections.filter((s) => s.part === 'hook' || s.part === 'hook2');
      expect(hooks.map((s) => s.part), id).toEqual(['hook', 'hook2', 'hook']);
    }
    const club = formFor('house', 'song');
    expect(club.parts.find((p) => p.id === 'drop2')?.switchUp).toBe(true);
    expect(club.sections.filter((s) => s.part === 'drop' || s.part === 'drop2').map((s) => s.part)).toEqual(['drop', 'drop2']);
  });
});

function tracksFor(): ComposeTracks & { ids: Record<string, string> } {
  const mk = (role: 'chords' | 'melody' | 'counter' | 'pad', preset: string, range: [number, number]) => ({
    track: makeSynthTrack(role, preset), range,
  });
  const kick = makeDrumTrack('kick');
  const snare = makeDrumTrack('snare');
  const hat = makeDrumTrack('hat');
  const bass = makeBassTrack('808');
  const chords = mk('chords', 'piano', [48, 76]);
  const melody = mk('melody', 'piano', [60, 79]);
  const counter = mk('counter', 'strings', [50, 72]);
  const double = mk('melody', 'pluck', [60, 79]);
  const ambience = mk('pad', 'pad', [48, 72]);
  return {
    drums: [
      { id: kick.id, role: 'kick', type: 'kick' },
      { id: snare.id, role: 'snare', type: 'snare' },
      { id: hat.id, role: 'hat', type: 'hat' },
    ],
    kick, bass, chords, melody, counter, double, ambience,
    ids: {
      melody: melody.track.id, counter: counter.track.id, chords: chords.track.id,
      double: double.track.id, ambience: ambience.track.id, bass: bass.id, kick: kick.id,
    },
  };
}

function song(genreId: 'trap' | 'house', mood: string, seed: number) {
  const genre = genreById(genreId);
  const rng = new Rng(seed);
  const dir = planDirection(genre, mood, rng, { energy: 0.6, complexity: 0.55, structure: 'song' });
  const tracks = tracksFor();
  const res = composeSong({
    genre, dir, key: { root: 9, scale: 'minor' }, energy: 0.6, complexity: 0.55,
    rolls: 1, tracks, mood, log: () => {}, rng,
  });
  return { res, ids: tracks.ids, dir };
}

describe('morceau composé : silences, évolution, arc de densité', () => {
  it('trap : aucune attaque mélodique/accords sur le dernier temps des parties turnaround', () => {
    const { res, ids, dir } = song('trap', 'mélancolique', 1234);
    const turnaroundKinds = new Set(dir.form.parts.filter((p) => p.turnaround).map((p) => p.kind));
    const melodicIds = [ids.melody, ids.counter, ids.chords, ids.double, ids.ambience];
    let checked = 0;
    for (const pattern of res.patterns) {
      if (!pattern.part || !turnaroundKinds.has(pattern.part) || pattern.length < 64) continue;
      if (pattern.id.includes('~v')) continue;
      const cut = pattern.length - 4;
      for (const id of melodicIds) {
        for (const n of pattern.notes[id] ?? []) {
          expect(n.step, `${pattern.part} ${id}`).toBeLessThan(cut);
          expect(n.step + n.len, `${pattern.part} ${id}`).toBeLessThanOrEqual(cut + 0.01);
        }
      }
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(3); // intro, couplets, pont
  });

  it('trap : refrain A, A′ puis retour évolué — trois patterns distincts, couches différées', () => {
    const { res, ids } = song('trap', 'mélancolique', 1234);
    const hookSections = res.sections.filter((s) => s.name.startsWith('Refrain'));
    expect(hookSections.length).toBe(3);
    expect(new Set(hookSections.map((s) => s.patternId)).size).toBe(3);
    // A′ : contre-chant seulement en seconde moitié
    const aPrime = res.patterns.find((p) => p.id === hookSections[1].patternId)!;
    const counterA = aPrime.notes[ids.counter] ?? [];
    expect(counterA.every((n: Note) => n.step >= 64)).toBe(true);
    // retour final (clone évolué) : accords absents la 1re mesure, couches secondaires différées
    const final = res.patterns.find((p) => p.id === hookSections[2].patternId)!;
    expect(final.id).toContain('~v');
    expect((final.notes[ids.chords] ?? []).every((n: Note) => n.step >= 16)).toBe(true);
    expect((final.notes[ids.counter] ?? []).every((n: Note) => n.step >= 32)).toBe(true);
    // identité : la mélodie du retour est celle de A (vélocités près)
    const a = res.patterns.find((p) => p.id === hookSections[0].patternId)!;
    expect((final.notes[ids.melody] ?? []).map((n) => [n.step, n.pitch]))
      .toEqual((a.notes[ids.melody] ?? []).map((n) => [n.step, n.pitch]));
    // arc : intro et outro moins denses que le refrain
    const density = (part: string) => {
      const p = res.patterns.find((x) => x.part === part && !x.id.includes('~v'))!;
      return new Set(Object.values(p.notes).flat().map((n) => Math.round(n.step * 8))).size / (p.length / 16);
    };
    expect(density('intro')).toBeLessThan(density('hook'));
    expect(density('outro')).toBeLessThan(density('hook'));
  });

  it('house : drop 16 mesures = énoncé + reprise dépouillée, drop 2 distinct', () => {
    const { res, ids } = song('house', 'énergique', 777);
    const drops = res.sections.filter((s) => s.name.startsWith('Drop'));
    // inf13 : sections uniques pleine longueur (fin des doublons
    // Intro/Drop/Outro ×2) — 2 drops de 16 mesures, reprise
    // dépouillée dans la 2e moitié du pattern fusionné.
    expect(drops.length).toBe(2);
    expect(new Set(drops.map((s) => s.patternId)).size).toBe(2);
    expect(drops.reduce((a, s) => a + s.bars, 0)).toBe(32);
    const first = res.patterns.find((p) => p.id === drops[0].patternId)!;
    expect((first.notes[ids.chords] ?? []).filter((n: Note) => n.step >= 128)
      .every((n: Note) => n.step >= 144)).toBe(true);
    expect(drops[0].fx.impact).toBe(true);
  });

  it('déterministe : même graine, mêmes notes et même structure (ids de patterns près)', () => {
    const one = song('trap', 'mélancolique', 4242);
    const two = song('trap', 'mélancolique', 4242);
    const shape = (r: typeof one) => ({
      sections: r.res.sections.map((s) => [s.name, s.bars, s.fx]),
      patterns: r.res.patterns.map((p) => [p.part, p.length, Object.values(p.notes).map((ns) => ns.map((n) => [n.step, n.len, n.pitch, n.vel]))]),
    });
    expect(shape(two)).toEqual(shape(one));
  });

  it('aucune note microtonale écrite par compose (les blueprints monde restent maîtres)', () => {
    const { res } = song('trap', 'sombre', 55);
    for (const p of res.patterns) {
      for (const ns of Object.values(p.notes)) {
        for (const n of ns) expect(n.cents).toBeUndefined();
      }
    }
  });
});
