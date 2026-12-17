// Lot D point 7 : modules « aperçu » transformés en vrais moteurs.
// Chaque moteur est prouvé sur un projet réel avant de monter
// l'étiquette dans modules.ts.
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureTrainedData } from '../src/agents/trained-data';
import { projectToMidi } from '../src/audio/midi';
import { makeDrumTrack, makeSynthTrack, newPattern, newProject } from '../src/core/project';
import type { AudioData, Note, Project } from '../src/core/types';
import {
  coverForgeSpec, genreAtlas, genreAtlasApply, grooveDnaAnalyze, grooveDnaApply,
  listeningWorldProcess, midiForgeImport, midiForgeTransform, patchVaultApply,
  patchVaultCapture, patchVaultPresets, projectSearchEntries, smartSearch,
  textureLabGenerate, transitionLabApply, vinylProcess,
} from '../src/integration/module-engines';
import { PHASE_MODULES } from '../src/crewos/core/modules';

beforeAll(async () => { await ensureTrainedData(); });

const note = (step: number, pitch = 60, vel = 0.9, len = 1): Note => ({ step, len, pitch, vel });

function demoProject(): Project {
  const project = newProject('Démo moteurs');
  project.genre = 'boombap';
  project.bpm = 90;
  project.swing = 58;
  const kick = makeDrumTrack('kick', { role: 'kick' });
  const snare = makeDrumTrack('snare', { role: 'snare' });
  const hat = makeDrumTrack('hat', { role: 'hat' });
  const melody = makeSynthTrack('melody', 'piano');
  project.tracks = [kick, snare, hat, melody];
  const pattern = newPattern('Refrain', 64);
  pattern.part = 'hook';
  pattern.notes[kick.id] = [0, 10, 16, 26, 32, 42, 48, 58].map((s) => note(s));
  pattern.notes[snare.id] = [4, 12, 20, 28, 36, 44, 52, 60].map((s) => note(s));
  pattern.notes[hat.id] = Array.from({ length: 32 }, (_, i) => note(i * 2, 60, 0.6));
  pattern.notes[melody.id] = [note(0, 69, 0.8, 4), note(16, 72, 0.8, 4), note(32, 67, 0.8, 4)];
  project.patterns = [pattern];
  project.sections = [{ id: 's1', name: 'Refrain', patternId: pattern.id, bars: 4, muted: [], fx: {} }];
  project.chords = {
    [pattern.id]: [
      { tones: [9, 0, 4], name: 'Am', bar: 0, bars: 2 },
      { tones: [5, 9, 0], name: 'F', bar: 2, bars: 2 },
    ],
  };
  return project;
}

describe('GrooveDNA moteur', () => {
  it('analyse pocket + priors du projet réel', () => {
    const report = grooveDnaAnalyze(demoProject());
    expect(report.hits).toBeGreaterThan(40);
    expect(report.family).toBe('hiphop');
    expect(report.familyBars).toBeGreaterThan(500);
    expect(report.pocket.score).toBeGreaterThan(0);
    expect(report.summary).toContain('CC BY');
  });

  it('applique le pocket puis quantifie, de façon bornée', () => {
    const project = demoProject();
    const applied = grooveDnaApply(project, { mode: 'pocket', strength: 1, seed: 5 });
    expect(applied.summary).toContain('Pocket');
    const snare = applied.project.tracks.find((t) => t.role === 'snare')!;
    const steps = applied.project.patterns[0]!.notes[snare.id]!.map((n) => n.step);
    // laid-back : la caisse claire recule ou reste, jamais en avance franche
    expect(Math.max(...steps.map((s, i) => [4, 12, 20, 28, 36, 44, 52, 60][i]! - s))).toBeLessThan(0.2);
    const quantized = grooveDnaApply(applied.project, { mode: 'quantize', strength: 1 });
    const qSteps = quantized.project.patterns[0]!.notes[snare.id]!.map((n) => n.step);
    expect(qSteps).toEqual([4, 12, 20, 28, 36, 44, 52, 60]);
    // projet d'origine intact (fonction pure)
    expect(project.patterns[0]!.notes[project.tracks[1]!.id]![0]!.step).toBe(4);
  });
});

describe('MidiForge moteur', () => {
  it('importe un .mid réel dans le pattern (batterie éclatée, mélodie assignée)', () => {
    const source = demoProject();
    const bytes = projectToMidi(source, 'pattern', source.patterns[0]!.id);
    const target = demoProject();
    target.patterns[0]!.notes = {};
    const result = midiForgeImport(target, bytes, { fileName: 'demo.mid' });
    expect(result.data.placed as number).toBeGreaterThan(40);
    const kick = result.project.tracks.find((t) => t.role === 'kick')!;
    expect(result.project.patterns[0]!.notes[kick.id]!.length).toBeGreaterThan(0);
    expect(result.summary).toContain('MIDI importé');
  });

  it('transformations réelles et bornées', () => {
    const project = demoProject();
    const up = midiForgeTransform(project, { op: 'transpose-up' });
    const melody = up.project.tracks.find((t) => t.role === 'melody')!;
    expect(up.project.patterns[0]!.notes[melody.id]![0]!.pitch).toBe(70);
    const human = midiForgeTransform(project, { op: 'humanize', seed: 3 });
    for (const notes of Object.values(human.project.patterns[0]!.notes)) {
      for (const n of notes) {
        expect(n.vel).toBeGreaterThan(0);
        expect(n.vel).toBeLessThanOrEqual(1);
        expect(n.step).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe('TransitionLab / PatchVault / TextureLab moteurs', () => {
  it('transition écrite en notes FX + automation + flag de section', () => {
    const result = transitionLabApply(demoProject(), { kind: 'riser-impact' });
    const fx = result.project.tracks.find((t) => t.role === 'fx')!;
    const notes = result.project.patterns[0]!.notes[fx.id]!;
    expect(notes.length).toBeGreaterThan(5);
    expect(notes.some((n) => n.step === 0 && n.vel === 1)).toBe(true);
    expect(result.project.sections[0]!.fx.riser).toBe(true);
    expect(result.data.automation).toBe(true);
    const drop = transitionLabApply(demoProject(), { kind: 'drop-silence' });
    const hat = drop.project.tracks.find((t) => t.role === 'hat')!;
    expect(drop.project.patterns[0]!.notes[hat.id]!.every((n) => n.step < 60)).toBe(true);
  });

  it('patch capturé puis réappliqué, presets réels listés', () => {
    const project = demoProject();
    const captured = patchVaultCapture(project);
    expect(captured?.preset).toBe('piano');
    const applied = patchVaultApply(project, { preset: 'epiano' });
    expect(applied.project.tracks.find((t) => t.role === 'melody')!.synth!.preset).toBe('epiano');
    const back = patchVaultApply(applied.project, { captured: captured! });
    expect(back.project.tracks.find((t) => t.role === 'melody')!.synth!.preset).toBe('piano');
    expect(patchVaultPresets().length).toBeGreaterThan(20);
  });

  it('textures pad/drone/grain écrites en notes sur les accords', () => {
    for (const kind of ['pad', 'drone', 'grain'] as const) {
      const result = textureLabGenerate(demoProject(), { kind, seed: 11 });
      const pad = result.project.tracks.find((t) => t.role === 'pad')!;
      const notes = result.project.patterns[0]!.notes[pad.id]!;
      expect(notes.length, kind).toBeGreaterThan(1);
      for (const n of notes) {
        expect(n.step).toBeGreaterThanOrEqual(0);
        expect(n.step).toBeLessThan(64);
        expect(n.pitch).toBeGreaterThanOrEqual(12);
        expect(n.pitch).toBeLessThanOrEqual(115);
      }
    }
  });
});

describe('GenreAtlas / CoverForge / SmartSearch moteurs', () => {
  it('atlas calculé des 15 genres + direction appliquée sans détruire les notes', () => {
    const atlas = genreAtlas();
    expect(atlas.length).toBe(15);
    expect(atlas.find((g) => g.id === 'trap')!.priors).toBe(0);
    expect(atlas.find((g) => g.id === 'boombap')!.corpusBars).toBeGreaterThan(500);
    const project = demoProject();
    const before = Object.values(project.patterns[0]!.notes).reduce((n, l) => n + l.length, 0);
    const result = genreAtlasApply(project, 'house');
    expect(result.project.genre).toBe('house');
    expect(result.project.bpm).toBeGreaterThanOrEqual(118);
    const after = Object.values(result.project.patterns[0]!.notes).reduce((n, l) => n + l.length, 0);
    expect(after).toBe(before);
  });

  it('pochette déterministe dérivée des densités réelles', () => {
    const a = coverForgeSpec(demoProject());
    const b = coverForgeSpec(demoProject());
    expect(a).toEqual(b);
    expect(a.bars.length).toBe(1);
    expect(a.bars[0]).toBeGreaterThan(0);
    expect(a.title).toBe('Démo moteurs');
  });

  it('recherche classée insensible aux accents, projet inclus', () => {
    const entries = projectSearchEntries(demoProject());
    const hits = smartSearch(entries, 'refrain');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.label.toLowerCase()).toContain('refrain');
    expect(smartSearch(entries, 'batterie inexistante xyz')).toEqual([]);
    expect(smartSearch(entries, '  ')).toEqual([]);
    const accented = smartSearch(
      [{ id: '1', kind: 'note', label: 'Mélodie été', text: 'mélodie estivale' }],
      'melodie ete',
    );
    expect(accented.length).toBe(1);
  });
});

describe('VinylLab / ListeningWorlds DSP réel', () => {
  function tone(seconds = 1, freq = 220): AudioData {
    const sr = 44100;
    const mk = (phase: number) => Float32Array.from(
      { length: sr * seconds },
      (_, i) => 0.5 * Math.sin((2 * Math.PI * freq * i) / sr + phase)
        + 0.2 * Math.sin((2 * Math.PI * freq * 8 * i) / sr),
    );
    return { sampleRate: sr, channels: [mk(0), mk(0.4)] };
  }

  it('téléphone : mono réel, mesures avant/après dites', () => {
    const out = listeningWorldProcess(tone(), 'telephone');
    const [l, r] = out.audio.channels;
    expect(l!.length).toBe(r!.length);
    for (let i = 0; i < l!.length; i += 997) expect(l![i]).toBeCloseTo(r![i]!, 6);
    expect(out.summary).toContain('Approximation étiquetée');
    expect(out.data.before).toBeTruthy();
    expect(out.data.after).toBeTruthy();
  });

  it('vinyle : audio modifié, borné, déterministe à graine égale', () => {
    const a = vinylProcess(tone(), { amount: 0.7, seed: 5 });
    const b = vinylProcess(tone(), { amount: 0.7, seed: 5 });
    expect(Array.from(a.audio.channels[0]!.slice(0, 64)))
      .toEqual(Array.from(b.audio.channels[0]!.slice(0, 64)));
    let peak = 0;
    for (const ch of a.audio.channels) for (const v of ch) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThanOrEqual(0.93);
    expect(peak).toBeGreaterThan(0.1);
    expect(a.summary).toContain('Vinyle appliqué');
  });
});

describe('étiquettes montées seulement si prouvé', () => {
  it('les modules transformés ne sont plus « aperçu »', () => {
    const byId = new Map(PHASE_MODULES.map((m) => [m.id, m]));
    for (const id of ['groovedna', 'midiforge', 'transitionlab', 'patchvault', 'smartsearch', 'genreatlas', 'coverforge', 'texturelab'] as const) {
      expect(byId.get(id)!.reality, id).toBe('réel');
    }
    for (const id of ['vinyllab', 'listeningworlds', 'aibandmates'] as const) {
      expect(byId.get(id)!.reality, id).toBe('partiel');
    }
    // transformés au lot modules vague infinité : moteurs réels branchés,
    // limites restantes dites (distant/multi-appareils/WebM selon appareil)
    for (const id of ['livepad', 'jamroom', 'promocliplab'] as const) {
      expect(byId.get(id)!.reality, id).toBe('partiel');
    }
    expect(byId.get('visuallab')!.reality).toBe('réel');
    // plus aucun module en simple aperçu
    expect([...byId.values()].filter((m) => m.reality === 'aperçu')).toHaveLength(0);
  });
});
