// Point 7 : mode studio pro — partition MusicXML + bundle DAW vérifiable.
import { describe, expect, it } from 'vitest';
import { newProject } from '../src/core/project';
import type { Project } from '../src/core/types';
import { keyFifths, pitchToStepOctave, projectToMusicXml } from '../src/audio/musicxml';
import { dawManifest, dawReadme, verifyDawManifest } from '../src/audio/daw-bundle';

function fixture(): Project {
  const p = newProject('Studio & <Pro>');
  p.bpm = 92;
  p.key = { root: 5, scale: 'minor' }; // Fa mineur
  p.genre = 'lofi'; p.mood = 'chill';
  const pattern = p.patterns[0]!;
  pattern.length = 32;
  const melody = p.tracks.find((t) => t.role === 'melody') ?? p.tracks[0]!;
  const kick = p.tracks.find((t) => t.kind === 'drum');
  pattern.notes[melody.id] = [
    { step: 0, len: 20, pitch: 65, vel: 0.9 },          // traverse la mesure -> liée
    { step: 0, len: 8, pitch: 69, vel: 0.7 },           // accord même départ
    { step: 24, len: 4, pitch: 72, vel: 0.8, cents: -35 }, // microtonal
  ];
  if (kick) pattern.notes[kick.id] = [
    { step: 0, len: 1, pitch: 60, vel: 1 }, { step: 8, len: 1, pitch: 60, vel: 0.9 },
  ];
  p.chords[pattern.id] = [
    { tones: [5, 8, 0], name: 'Fm7', bar: 0, bars: 1 },
    { tones: [1, 5, 8], name: 'Dbmaj7', bar: 1, bars: 1 },
  ];
  p.sections = [{ id: 's1', name: 'Intro', patternId: pattern.id, bars: 2, muted: [], fx: {} }];
  return p;
}

describe('partition MusicXML (point 7)', () => {
  it('structure score-partwise, titre échappé, tempo, armure, sections', () => {
    const xml = projectToMusicXml(fixture(), 'song');
    expect(xml).toContain('<score-partwise version="4.0">');
    expect(xml).toContain('Studio &amp; &lt;Pro&gt;');
    expect(xml).toContain('<per-minute>92</per-minute>');
    expect(xml).toContain('<rehearsal>Intro</rehearsal>');
    expect(keyFifths(fixture())).toEqual({ fifths: -4, mode: 'minor' }); // Fa mineur = 4 bémols
    expect(xml).toContain('<fifths>-4</fifths>');
  });

  it('accords en symboles harmoniques, notes liées entre mesures, microtonal dit', () => {
    const xml = projectToMusicXml(fixture(), 'song');
    expect(xml).toContain('<kind text="Fm7">minor-seventh</kind>');
    expect(xml).toContain('<kind text="Dbmaj7">major-seventh</kind>');
    expect(xml).toContain('<tie type="start"/>');
    expect(xml).toContain('<tie type="stop"/>');
    expect(xml).toContain('<chord/>');
    expect(xml).toContain('-35 cents');
    expect(xml).toContain('quantifiée à la double-croche');
  });

  it('batterie en notes non pitchées, hauteur -> pas/octave', () => {
    const xml = projectToMusicXml(fixture(), 'song');
    expect(xml).toContain('<unpitched>');
    expect(xml).toContain('<sign>percussion</sign>');
    expect(pitchToStepOctave(60)).toEqual({ step: 'C', alter: 0, octave: 4 });
    expect(pitchToStepOctave(66)).toEqual({ step: 'F', alter: 1, octave: 4 });
  });

  it('aucune note = erreur honnête, pas de partition vide', () => {
    const p = newProject('Vide');
    for (const pattern of p.patterns) pattern.notes = {};
    expect(() => projectToMusicXml(p, 'song')).toThrow(/aucune piste avec des notes/);
  });
});

describe('bundle DAW (point 7)', () => {
  it('manifeste SHA-256 vérifiable, altération détectée', () => {
    const p = fixture();
    const files = {
      'stems/01 Kick.wav': new Uint8Array([1, 2, 3]),
      'midi/morceau.mid': new Uint8Array([4, 5]),
    };
    const manifest = dawManifest(p, files, 0);
    expect(verifyDawManifest(manifest, files).ok).toBe(true);
    const tampered = { ...files, 'midi/morceau.mid': new Uint8Array([4, 6]) };
    const verdict = verifyDawManifest(manifest, tampered);
    expect(verdict.ok).toBe(false);
    expect(verdict.problems.join(' ')).toContain('SHA-256');
    expect(verifyDawManifest(manifest, {}).ok).toBe(false);
  });

  it('mode d’emploi : tempo, alignement, limites dites', () => {
    const readme = dawReadme(fixture(), 'song', 'NOTE STEMS');
    expect(readme).toContain('92 BPM');
    expect(readme).toContain('mesure 1');
    expect(readme).toContain('NOTE STEMS');
    expect(readme).toContain('Intro');
  });
});
