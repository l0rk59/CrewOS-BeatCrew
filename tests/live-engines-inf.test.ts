// Lot modules vague infinité : moteurs LivePad/JamRoom/PromoClipLab/
// VisualLab, série A/B multi-rounds, bundle album complet.
import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import {
  analyzeGroove, buildScenes, jamResponse, jamToMidiNotes, promoClipPlan,
  quantizeTake, sceneToMidiNotes, sceneTransition, sectionDensities,
  takeToMidiNotes, visualScore,
} from '../src/crewos/core/live-engines';
import {
  axisForRound, createSeries, recordRound, seriesConfidence, seriesDecided,
  seriesElo, summarizeSeries,
} from '../src/agents/blind-ab-series';
import { buildAlbumBundle, fnv1a64Hex } from '../src/release/album-bundle';
import { SCALES, mod } from '../src/core/theory';
import type { AudioData, Project } from '../src/core/types';

const grid = (on: number[]) => Array.from({ length: 16 }, (_, i) => on.includes(i));

function fakeProject(): Project {
  const note = (step: number, pitch = 60) => ({ step, len: 2, pitch, vel: 0.8 });
  return {
    version: 1, id: 'p1', name: 'Nuit Test', bpm: 92, swing: 54,
    key: { root: 9, scale: 'minor' }, genre: 'trap', mood: 'sombre',
    tracks: [
      { id: 'kick', name: 'Kick', kind: 'drum', role: 'kick' },
      { id: 'mel', name: 'Mélodie', kind: 'synth', role: 'melody' },
    ],
    patterns: [
      { id: 'intro', name: 'Intro', length: 16, notes: { kick: [note(0)], mel: [note(0, 69)] } },
      {
        id: 'hook', name: 'Hook', length: 16, part: 'hook',
        notes: {
          kick: [0, 4, 8, 12].map((s) => note(s)),
          mel: [0, 2, 4, 6, 8, 10, 12, 14].map((s, i) => note(s, 69 + [0, 3, 7, 10][i % 4]!)),
        },
      },
    ],
    sections: [
      { id: 's1', name: 'Intro', patternId: 'intro', bars: 4, muted: [], fx: {} },
      { id: 's2', name: 'Refrain', patternId: 'hook', bars: 8, muted: [], fx: {} },
    ],
    master: {} as Project['master'], fx: {} as Project['fx'], chords: {},
    createdAt: 0, updatedAt: 0,
  } as unknown as Project;
}

const tone = (sec: number, amp: number, freq = 220): AudioData => ({
  sampleRate: 44100,
  channels: [Float32Array.from({ length: Math.round(sec * 44100) }, (_, i) =>
    amp * Math.sin((2 * Math.PI * freq * i) / 44100))],
});

describe('LivePad : scènes dérivées de la grille', () => {
  it('A = grille intacte, C = respiration, D plus dense que A, déterministe', () => {
    const base = grid([0, 4, 7, 8, 12]);
    const scenes = buildScenes(base, 42);
    expect(scenes[0]!.steps).toEqual(base);
    expect(scenes[2]!.steps.filter(Boolean).length)
      .toBeLessThan(scenes[0]!.steps.filter(Boolean).length);
    expect(scenes[3]!.steps.filter(Boolean).length)
      .toBeGreaterThan(scenes[0]!.steps.filter(Boolean).length);
    expect(buildScenes(base, 42)).toEqual(scenes);
    expect(buildScenes(grid([]), 1)[2]!.steps.some(Boolean)).toBe(true);
  });

  it('transition quantifiée à la mesure', () => {
    const [a, , , d] = buildScenes(grid([0, 8]), 1);
    expect(sceneTransition(a!, d!, 5).waitSteps).toBe(11);
    expect(sceneTransition(a!, d!, 0).waitSteps).toBe(16);
    expect(sceneTransition(a!, d!, 5).fill).toBe(true);
  });

  it('analyse groove honnête', () => {
    expect(analyzeGroove(grid([])).verdict).toContain('vide');
    expect(analyzeGroove(grid([1, 3, 5, 7, 9, 11])).syncopation).toBe(1);
  });
});

describe('LivePad : prise quantifiée', () => {
  it('ramène les frappes sur la grille, boucle, fusionne les doublons', () => {
    // 120 BPM : pas = 125 ms. Frappes à 10 ms, 140 ms, 30 ms (doublon pad 0)
    const take = quantizeTake([
      { pad: 0, atMs: 10 }, { pad: 1, atMs: 140 }, { pad: 0, atMs: 30, velocity: 0.4 },
      { pad: 2, atMs: 2010 }, // boucle 1 mesure = 2000 ms → pas 0
    ], 120, 1, 1);
    expect(take.hitsReceived).toBe(4);
    expect(take.notes.map((n) => [n.pad, n.step])).toEqual([[0, 0], [2, 0], [1, 1]]);
    // doublon : la plus forte vélocité gagne (accent temps fort 112 > 51)
    expect(take.notes[0]!.velocity).toBe(112);
    expect(take.meanDeviationMs).toBeGreaterThan(0);
    const midi = takeToMidiNotes(take);
    expect(midi[0]).toMatchObject({ note: 36, start: 0, channel: 9 });
  });

  it('force 0 = jeu brut conservé (fractionnaire)', () => {
    const take = quantizeTake([{ pad: 0, atMs: 60 }], 120, 1, 0);
    expect(take.notes[0]!.step).toBeCloseTo(0.48, 2);
  });

  it('scène → MIDI borné', () => {
    const notes = sceneToMidiNotes(buildScenes(grid([0, 4, 8, 12]), 3)[0]!);
    expect(notes).toHaveLength(4);
    expect(notes.every((n) => n.velocity >= 1 && n.velocity <= 127)).toBe(true);
  });
});

describe('JamRoom : réponse en tonalité, complémentaire', () => {
  it('mélodie strictement en gamme, progression mineure, rounds densifient', () => {
    const user = grid([0, 4, 8, 12]);
    const r1 = jamResponse({ userSteps: user, bpm: 92, key: { root: 9, scale: 'minor' }, round: 1, seed: 5 });
    const r4 = jamResponse({ userSteps: user, bpm: 92, key: { root: 9, scale: 'minor' }, round: 4, seed: 5 });
    const pcs = SCALES.minor.map((i) => mod(9 + i, 12));
    expect(r1.melody.length).toBeGreaterThan(0);
    expect(r1.melody.every((n) => pcs.includes(mod(n.pitch, 12)))).toBe(true);
    expect(r1.chords[0]).toContain('La');
    expect(r4.density).toBeGreaterThan(r1.density);
    expect(r1.explanation).toContain('Round 1');
    // pas de caisse claire doublée sur tes temps 4/12 déjà frappés
    expect(r1.drums.filter((d) => d.recipe === 'snare')).toHaveLength(0);
    // déterministe
    expect(jamResponse({ userSteps: user, bpm: 92, key: { root: 9, scale: 'minor' }, round: 1, seed: 5 }))
      .toEqual(r1);
    expect(jamToMidiNotes(r1).length).toBe(r1.bass.length + r1.melody.length + r1.drums.length);
  });

  it('grille dense → réponse plus aérée que grille vide', () => {
    const dense = jamResponse({ userSteps: grid([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), bpm: 120, key: { root: 0, scale: 'major' }, round: 2, seed: 2 });
    const sparse = jamResponse({ userSteps: grid([0]), bpm: 120, key: { root: 0, scale: 'major' }, round: 2, seed: 2 });
    expect(dense.density).toBeLessThan(sparse.density);
  });
});

describe('PromoClipLab : plan depuis le morceau réel', () => {
  it('extrait = section la plus dense, formats et zones sûres', () => {
    const p = fakeProject();
    const plan = promoClipPlan(p, 'vertical', 15);
    expect(plan.excerpt.sectionName).toBe('Refrain');
    expect(plan.width).toBe(1080);
    expect(plan.height).toBe(1920);
    expect(plan.beatTimesSec.length).toBeGreaterThan(20); // 92 BPM, 15 s
    expect(plan.caption).toContain('instrumental');
    expect(plan.cutTimesSec).toHaveLength(1);
    expect(promoClipPlan(p, 'wide', 99).durationSec).toBe(30);
    expect(promoClipPlan(p, 'square', 3).durationSec).toBe(7);
  });

  it('densités de sections comptées, mutes respectés', () => {
    const p = fakeProject();
    const d = sectionDensities(p);
    expect(d[1]!.notes).toBe(12);
    expect(d[1]!.energy01).toBe(1);
    p.sections[1]!.muted = ['mel'];
    expect(sectionDensities(p)[1]!.notes).toBe(4);
  });
});

describe('VisualLab : partition visuelle comptée', () => {
  it('notes, histogramme hors batterie, palette par tonique', () => {
    const score = visualScore(fakeProject());
    expect(score.totalNotes).toBe(14);
    expect(score.pitchHistogram.reduce((a, b) => a + b, 0)).toBe(9);
    expect(score.stepDensity).toHaveLength(16);
    expect(score.stepDensity[0]).toBe(1);
    expect(visualScore(fakeProject()).baseHue).toBe(score.baseHue);
  });
});

describe('A/B multi-rounds : série champion–challenger', () => {
  it('axes en rotation sans répétition consécutive', () => {
    const axes = [1, 2, 3, 4, 5, 6].map(axisForRound);
    expect(axes.slice(0, 5)).toEqual(['batterie', 'mélodie', 'basse', 'harmonie', 'tout']);
    for (let i = 1; i < axes.length; i++) expect(axes[i]).not.toBe(axes[i - 1]);
  });

  it('arrêt anticipé quand le score est intouchable', () => {
    let s = createSeries(5);
    for (let i = 0; i < 3; i++) {
      s = recordRound(s, { championWon: true, challengerReveal: 'X', championReveal: 'Y' });
    }
    expect(s.played).toBe(3);
    expect(s.finished).toBe(true); // 3-0, 2 rounds restants : intouchable
    expect(seriesDecided(s)).toBe(true);
    // un round de plus ne change rien une fois fini
    expect(recordRound(s, { championWon: false, challengerReveal: 'X', championReveal: 'Y' })).toBe(s);
  });

  it('série serrée va au bout, confiance honnête', () => {
    let s = createSeries(5);
    for (const won of [true, false, true, false]) {
      s = recordRound(s, { championWon: won, challengerReveal: 'X', championReveal: 'Y' });
      expect(s.finished).toBe(false);
    }
    s = recordRound(s, { championWon: true, challengerReveal: 'X', championReveal: 'Y' });
    expect(s.finished).toBe(true);
    expect(seriesConfidence(s)).toBeLessThan(0.7); // 3/5 n'est pas une preuve
    const summary = summarizeSeries(s, '« Championne »');
    expect(summary.lines.join('\n')).toContain('Championne');
    expect(summary.axisVerdicts).toHaveLength(5);
  });

  it('confiance et Elo montent avec les victoires', () => {
    let s = createSeries(9);
    for (let i = 0; i < 5; i++) s = recordRound(s, { championWon: true, challengerReveal: 'X', championReveal: 'Y' });
    expect(seriesConfidence(s)).toBeGreaterThan(0.9);
    expect(seriesElo(s)).toBeGreaterThan(1500);
  });
});

describe('Album complet : bundle ZIP', () => {
  const input = () => ({
    albumTitle: 'Nuit Test', artist: 'Lorenzo', genre: 'trap', mood: 'sombre',
    dateIso: '2026-12-17',
    tracks: [
      { index: 2, title: 'Sommet', role: 'sommet', bpm: 95, keyLabel: 'La mineur', audio: tone(1, 1.4) },
      { index: 1, title: 'Ouverture', role: 'ouverture', bpm: 92, keyLabel: 'La mineur', audio: tone(1, 0.5) },
      { index: 3, title: 'Interlude', role: 'interlude', interlude: true, bpm: 86, keyLabel: 'Fa majeur', audio: tone(0.5, 0.3), missingSamples: ['smp_x'] },
    ],
  });

  it('ZIP complet trié, gain d’album commun, manifeste et empreintes', () => {
    const bundle = buildAlbumBundle(input());
    const entries = unzipSync(bundle.zip);
    const names = Object.keys(entries);
    expect(names).toContain('01 - Ouverture.wav');
    expect(names).toContain('02 - Sommet.wav');
    expect(names).toContain('pochette.png');
    expect(names).toContain('tracklist.txt');
    expect(names).toContain('album.m3u');
    expect(names).toContain('credits-licence.txt');
    expect(names).toContain('album-manifest.json');
    // titre à 1.4 de crête → gain commun négatif, dit dans les warnings
    expect(bundle.albumGainDb).toBeLessThan(0);
    expect(bundle.warnings.join(' ')).toContain('Gain d’album commun');
    expect(bundle.warnings.join(' ')).toContain('smp_x');
    expect(bundle.totalDurationSec).toBeCloseTo(2.5, 1);
    const manifest = JSON.parse(new TextDecoder().decode(entries['album-manifest.json'])) as {
      tracks: Array<{ file: string; fnv1a64: string; peakDbApprox: number }>;
    };
    expect(manifest.tracks.map((t) => t.file)).toEqual([
      '01 - Ouverture.wav', '02 - Sommet.wav', '03 - Interlude.wav',
    ]);
    for (const t of manifest.tracks) {
      expect(t.peakDbApprox).toBeLessThanOrEqual(-0.9);
      expect(fnv1a64Hex(entries[t.file]!)).toBe(t.fnv1a64);
    }
    // WAV 24 bits valide (en-tête RIFF)
    expect(new TextDecoder().decode(entries['01 - Ouverture.wav']!.slice(0, 4))).toBe('RIFF');
  });

  it('refuse album vide et titre sans audio', () => {
    expect(() => buildAlbumBundle({ albumTitle: 'X', artist: 'L', tracks: [] })).toThrow();
    const bad = input();
    bad.tracks[0]!.audio = { sampleRate: 44100, channels: [new Float32Array(0)] };
    expect(() => buildAlbumBundle(bad)).toThrow(/sans|pas d’audio/);
  });
});
