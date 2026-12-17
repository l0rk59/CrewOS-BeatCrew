// Durée affichée = durée réelle (bug terrain Lorenzo 2026-12-17 :
// accueil « 26:45 » pour un beat de quelques minutes — l'accueil
// multipliait les mesures par la longueur du pattern au lieu de
// 16 pas par mesure). Source unique : songDurationSeconds.
import { describe, expect, it } from 'vitest';
import {
  formatClock, newProject, newSection, songDurationSeconds, songSteps,
  stepPositionSeconds,
} from '../src/core/project';
import { stepToSeconds } from '../src/core/tempo-map';

describe('durée du morceau', () => {
  it('reproduit le cas 26:45 : pattern 128 pas, 112 mesures, 134 BPM → 3:21', () => {
    const project = newProject('Orage des bas-fonds');
    project.bpm = 134;
    project.patterns[0]!.length = 128;
    project.sections = Array.from({ length: 8 }, (_, i) =>
      newSection(`Section ${i + 1}`, project.patterns[0]!.id, 14));
    // ancien calcul fautif de l'accueil
    const oldSeconds = Math.round((112 * 128 / 4) * (60 / 134));
    expect(formatClock(oldSeconds)).toBe('26:45');
    // durée réelle : 112 mesures × 16 pas, le pattern boucle
    expect(songSteps(project)).toBe(112 * 16);
    expect(formatClock(songDurationSeconds(project))).toBe('3:21');
  });

  it('la longueur du pattern ne change pas la durée des sections', () => {
    const project = newProject('Boucle');
    project.bpm = 120;
    project.sections = [newSection('Intro', project.patterns[0]!.id, 4),
      newSection('Refrain', project.patterns[0]!.id, 8)];
    for (const len of [16, 32, 64, 128, 256]) {
      project.patterns[0]!.length = len;
      expect(songDurationSeconds(project)).toBeCloseTo(12 * 16 * (60 / 120 / 4), 9);
    }
  });

  it('sections en cycles monde : cycles × cycleSteps', () => {
    const project = newProject('Soleá');
    project.bpm = 52;
    project.patterns[0]!.length = 96;
    project.patterns[0]!.cycle = { name: 'compás', cycleSteps: 24 } as never;
    const section = newSection('Falseta', project.patterns[0]!.id, 4);
    section.cycles = 6;
    project.sections = [section];
    expect(songSteps(project)).toBe(144);
    expect(songDurationSeconds(project)).toBeCloseTo(144 * (60 / 52 / 4), 9);
  });

  it('carte tempo intégrée, comme lecture et rendu', () => {
    const project = newProject('Tempo map');
    project.bpm = 120;
    project.tempoMap = [{ step: 0, bpm: 120 }, { step: 64, bpm: 60 }];
    project.sections = [newSection('A', project.patterns[0]!.id, 8)];
    // 64 pas à 120 + 64 pas à 60
    expect(songDurationSeconds(project)).toBeCloseTo(64 * 0.125 + 64 * 0.25, 9);
    expect(stepPositionSeconds(project, songSteps(project)))
      .toBe(stepToSeconds(project, songSteps(project)));
  });

  it('formatClock borné et arrondi', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(-5)).toBe('0:00');
    expect(formatClock(59.6)).toBe('1:00');
    expect(formatClock(200.6)).toBe('3:21');
  });
});
