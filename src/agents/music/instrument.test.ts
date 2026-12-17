// Lot D « réalisme des instruments » (verdict 2026-12-17 : « trop faux
// instruments »). Mesures avant lot D (scripts/eval/instruments.ts,
// base 5cd6219) : réalisme min genre 76,5 / monde 73,2 / libre 94,6 ;
// mutant sans-respiration invisible au scoring (+0,6 sur sound),
// polyphonie impossible −3,7 seulement ; voicings guitare injouables
// sur 69–100 % des accords ; aucun slide posé sur une mélodie de vent.
import { describe, expect, it } from 'vitest';
import { makeBassTrack, makeSynthTrack, newPattern, newProject, newSection } from '../../core/project';
import { Rng } from '../../core/random';
import type { Note, Project, Track } from '../../core/types';
import { produceBeat } from '../producer';
import { SampleStore } from '../../audio/samples';
import { planOrnament, ornamentIsAudible } from '../../audio/engine/ornaments';
import {
  analyzeInstrumentRealism, instrumentProfileOf, machineGunRuns, presetsWithoutProfile,
} from './instrument';
import { applyPerformance } from './performance';
import { scoreProject } from './scoring';

function projectWith(entries: Array<{ track: Track; notes: Note[] }>, bpm = 120): Project {
  const base = newProject('test-instrument');
  const tracks = entries.map((e) => e.track);
  const pattern = newPattern('A', 128, tracks.map((t) => t.id));
  for (const e of entries) pattern.notes[e.track.id] = e.notes;
  return {
    ...base, bpm, tracks, patterns: [pattern],
    sections: [newSection('Boucle', pattern.id, 8)],
  };
}
const notesOf = (p: Project, role: string): Note[] => {
  const t = p.tracks.find((x) => x.role === role);
  return t ? p.patterns.flatMap((pat) => pat.notes[t.id] ?? []) : [];
};
const line = (pitches: number[], step = 4, len = 3.9): Note[] =>
  pitches.map((pitch, i) => ({ step: i * step, len, pitch, vel: 0.72 + (i % 3) * 0.07 }));

describe('profils physiques par famille', () => {
  it('tout preset a un profil explicite', () => {
    expect(presetsWithoutProfile()).toEqual([]);
  });
  it('mono/souffle/polyphonie selon le corps de l’instrument', () => {
    const flute = instrumentProfileOf(makeSynthTrack('melody', 'flute'))!;
    expect(flute.maxPoly).toBe(1);
    expect(flute.breathSec).not.toBeNull();
    expect(flute.legato).toBe('slide');
    expect(instrumentProfileOf(makeSynthTrack('chords', 'nylon'))!.maxPoly).toBe(6);
    expect(instrumentProfileOf(makeSynthTrack('counter', 'cello'))!.maxPoly).toBe(2);
    expect(instrumentProfileOf(makeSynthTrack('chords', 'piano'))!.maxPoly).toBe(10);
    expect(instrumentProfileOf(makeBassTrack('808'))!.maxPoly).toBe(1);
    expect(instrumentProfileOf(makeSynthTrack('pad', 'strings'))!.breathSec).toBeNull();
  });
});

describe('analyse « faux instrument »', () => {
  it('un accord de flûte est impossible, le même au piano est jouable', () => {
    const chord: Note[] = [60, 64, 67, 71].map((pitch) => ({ step: 0, len: 16, pitch, vel: 0.8 }));
    const flute = analyzeInstrumentRealism(projectWith([
      { track: makeSynthTrack('melody', 'flute'), notes: chord },
    ]));
    const piano = analyzeInstrumentRealism(projectWith([
      { track: makeSynthTrack('chords', 'piano'), notes: chord },
    ]));
    expect(flute.tracks[0].polyExcessShare).toBeGreaterThan(0.5);
    expect(flute.score!).toBeLessThan(piano.score! - 25);
  });
  it('mitraillette, registre injouable et souffle dépassé sont vus', () => {
    const gun: Note[] = Array.from({ length: 16 }, (_, i) => (
      { step: i * 2, len: 1.5, pitch: 72, vel: 0.8 }
    ));
    expect(machineGunRuns(gun).length).toBe(1);
    const gunReport = analyzeInstrumentRealism(projectWith([
      { track: makeSynthTrack('melody', 'flute'), notes: gun },
    ]));
    expect(gunReport.tracks[0].machineShare).toBe(1);
    expect(gunReport.tracks[0].flatVelocity).toBe(true);

    const high = analyzeInstrumentRealism(projectWith([
      { track: makeSynthTrack('counter', 'cello'), notes: line([88, 90, 91, 93]) },
    ]));
    expect(high.tracks[0].rangeSeverityShare).toBeGreaterThan(0.8);

    const held: Note[] = Array.from({ length: 8 }, (_, i) => (
      { step: i * 16, len: 15.9, pitch: 60 + (i % 3), vel: 0.8 }
    ));
    const choir = analyzeInstrumentRealism(projectWith([
      { track: makeSynthTrack('chords', 'choir'), notes: held },
    ], 140));
    expect(choir.tracks[0].breathExcessShare).toBeGreaterThan(0.3);
  });
});

describe('interprétation par famille (performance)', () => {
  it('vents : legato en slide sur les pas conjoints, réarticulation des répétitions', () => {
    const p = projectWith([
      { track: makeSynthTrack('melody', 'flute'), notes: line([72, 74, 76, 77, 76, 74, 72, 74]) },
    ]);
    const { project, stats } = applyPerformance(p, new Rng(7));
    expect(stats.legatoLinks).toBeGreaterThan(2);
    expect(notesOf(project, 'melody').some((n) => n.slide)).toBe(true);

    const repeated = projectWith([
      { track: makeSynthTrack('melody', 'flute'), notes: line([72, 72, 72, 72, 72, 72]) },
    ]);
    const out = applyPerformance(repeated, new Rng(7)).project;
    expect(notesOf(out, 'melody').every((n) => !n.slide)).toBe(true);
  });
  it('polyphonie impossible ramenée au jouable, registre replié', () => {
    const chord: Note[] = [60, 64, 67, 71].map((pitch) => ({ step: 0, len: 16, pitch, vel: 0.8 }));
    const { project, stats } = applyPerformance(projectWith([
      { track: makeSynthTrack('melody', 'flute'), notes: chord },
      { track: makeSynthTrack('counter', 'cello'), notes: [{ step: 0, len: 8, pitch: 91, vel: 0.8 }] },
    ]), new Rng(3));
    expect(notesOf(project, 'melody')).toHaveLength(1);
    expect(stats.impossibleDropped).toBeGreaterThanOrEqual(3);
    expect(notesOf(project, 'counter')[0].pitch).toBeLessThanOrEqual(76);
    expect(stats.rangeFolded).toBe(1);
  });
  it('guitare : voicing de piano replié en jouable, classes intactes', () => {
    // Voicing mesuré sur lofi généré : 55,58,60,63 (cluster injouable).
    const groups: Note[] = [0, 16, 32, 48].flatMap((step) =>
      [55, 58, 60, 63].map((pitch) => ({ step, len: 14, pitch, vel: 0.8 })));
    const before = projectWith([{ track: makeSynthTrack('chords', 'nylon'), notes: groups }]);
    expect(analyzeInstrumentRealism(before).tracks[0].voicingBadShare).toBe(1);
    const { project, stats } = applyPerformance(before, new Rng(5));
    expect(stats.voicingsRepaired).toBeGreaterThan(0);
    const after = analyzeInstrumentRealism(project);
    expect(after.tracks[0].voicingBadShare).toBe(0);
    const classes = new Set(notesOf(project, 'chords').map((n) => n.pitch % 12));
    expect(classes).toEqual(new Set([55, 58, 60, 63].map((x) => x % 12)));
  });
  it('chœur : respirations posées dans les tenues, notes communes liées aux cordes', () => {
    const held: Note[] = Array.from({ length: 8 }, (_, i) => (
      [55, 60, 63].map((pitch) => ({ step: i * 16, len: 15.9, pitch: pitch + (i % 2), vel: 0.8 }))
    )).flat();
    const { project, stats } = applyPerformance(projectWith([
      { track: makeSynthTrack('chords', 'choir'), notes: held },
    ], 140), new Rng(11));
    expect(stats.breathsTaken).toBeGreaterThan(0);
    const report = analyzeInstrumentRealism(project);
    expect(report.tracks[0].breathExcessShare).toBeLessThan(0.15);

    const common: Note[] = [0, 16, 32].flatMap((step, i) =>
      [55, 60, 63 + i].map((pitch) => ({ step, len: 15.9, pitch, vel: 0.8 })));
    const strings = applyPerformance(projectWith([
      { track: makeSynthTrack('pad', 'strings'), notes: common },
    ]), new Rng(11));
    expect(strings.stats.commonTonesMerged).toBeGreaterThan(0);
    expect(notesOf(strings.project, 'pad').length).toBeLessThan(common.length);
  });
  it('mitraillette accentuée comme une main', () => {
    const gun: Note[] = Array.from({ length: 16 }, (_, i) => (
      { step: i * 2, len: 1.5, pitch: 72, vel: 0.8 }
    ));
    const { project, stats } = applyPerformance(projectWith([
      { track: makeSynthTrack('melody', 'marimba'), notes: gun },
    ]), new Rng(13));
    expect(stats.machineRunsShaped).toBeGreaterThan(0);
    const vels = notesOf(project, 'melody').map((n) => n.vel);
    expect(Math.max(...vels) - Math.min(...vels)).toBeGreaterThan(0.05);
    expect(analyzeInstrumentRealism(project).tracks[0].machineShare).toBe(0);
  });
  it('ornements legato/portamento rendus et bornés', () => {
    expect(ornamentIsAudible('legato')).toBe(true);
    expect(ornamentIsAudible('portamento')).toBe(true);
    for (const name of ['legato', 'portamento']) {
      const plan = planOrnament(name, 0.6);
      expect(plan.pitchCurve.length).toBeGreaterThan(0);
      expect(Math.max(...plan.pitchCurve.map((p) => Math.abs(p.cents)))).toBeLessThanOrEqual(200);
    }
  });
});

describe('scoring : discrimination des mutants faux instrument', () => {
  it('mitraillette / polyphonie / sans respiration perdent des points', async () => {
    const project = await produceBeat(
      { genre: 'trap', mood: '', structure: 'song', sampling: 'off', energy: 0.6, complexity: 0.6, seed: 11 },
      { log: () => {}, samples: new SampleStore() },
    );
    const base = scoreProject(project);
    const clone = () => JSON.parse(JSON.stringify(project)) as Project;

    const gun = clone();
    for (const pattern of gun.patterns) {
      for (const t of gun.tracks.filter((x) => x.role === 'melody')) {
        pattern.notes[t.id] = Array.from({ length: Math.floor(pattern.length / 2) },
          (_, i) => ({ step: i * 2, len: 1.5, pitch: 72, vel: 0.8 }));
      }
    }
    expect(scoreProject(gun).roles.melody.score!).toBeLessThan(base.roles.melody.score! - 8);

    const poly = clone();
    for (const pattern of poly.patterns) {
      for (const t of poly.tracks.filter((x) => ['melody', 'counter', 'chords', 'pad'].includes(x.role))) {
        const ns = pattern.notes[t.id] ?? [];
        pattern.notes[t.id] = [...ns, ...ns.flatMap((n) => [1, 6, 13].map((d) => ({ ...n, pitch: n.pitch + d })))];
      }
    }
    expect(scoreProject(poly).roles.sound.score!).toBeLessThan(base.roles.sound.score! - 4);

    const breathless = clone();
    for (const pattern of breathless.patterns) {
      for (const t of breathless.tracks.filter((x) => ['melody', 'counter', 'chords', 'pad'].includes(x.role))) {
        const ns = [...(pattern.notes[t.id] ?? [])].sort((a, b) => a.step - b.step);
        ns.forEach((n, i) => {
          n.vel = 0.8;
          n.len = Math.max(n.len, (ns[i + 1] ? ns[i + 1].step : pattern.length) - n.step);
        });
        pattern.notes[t.id] = ns;
      }
    }
    // Avant lot D : +0,6 sur sound (invisible). Maintenant : négatif net.
    expect(scoreProject(breathless).roles.sound.score!).toBeLessThan(base.roles.sound.score! - 1);
    expect(scoreProject(breathless).global!).toBeLessThan(base.global!);
  }, 120000);

  it('non-régression libre et monde : réalisme haut, global tenu', async () => {
    const libre = await produceBeat(
      { genre: '', mood: '', structure: 'loop', sampling: 'off', energy: 0.6, complexity: 0.55, seed: 1000, free: true },
      { log: () => {}, samples: new SampleStore() },
    );
    expect(analyzeInstrumentRealism(libre).score!).toBeGreaterThanOrEqual(90);
    expect(scoreProject(libre).global!).toBeGreaterThanOrEqual(85);

    const monde = await produceBeat(
      {
        genre: 'trap', mood: '', structure: 'song', sampling: 'off',
        energy: 0.6, complexity: 0.6, seed: 11, worldBlueprintId: 'afrobeat',
      },
      { log: () => {}, samples: new SampleStore() },
    );
    expect(analyzeInstrumentRealism(monde).score!).toBeGreaterThanOrEqual(90);
    expect(scoreProject(monde).global!).toBeGreaterThanOrEqual(85);
  }, 120000);
});
