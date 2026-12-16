import { describe, expect, it } from 'vitest';
import { newProject } from '../core/project';
import type { AudioData, Project } from '../core/types';
import {
  arrangementMapApply, bandmatesCounter, bassLabGenerate, careerSummary,
  chopAudio, chordForgeGenerate, computeSplits, defaultContributors,
  distributedRenderPlan, drumLabGenerate, hearingDose, melodyIntervals,
  melodyLabGenerate, mixCheckProject, originalityLocal, parseAudienceCsv,
  signatureFromProject,
} from './module-executors';

function project(): Project {
  const p = newProject('Test vague 5');
  p.genre = 'trap';
  p.mood = 'sombre';
  p.bpm = 140;
  return p;
}

const notesOf = (p: Project, role: string) => {
  const track = p.tracks.find((t) => t.role === role);
  return track ? p.patterns[0]!.notes[track.id] ?? [] : [];
};

describe('exécuteurs génération réelle vers BeatCrew', () => {
  it('DrumLab programme le kit du genre dans le pattern', () => {
    const out = drumLabGenerate(project(), { seed: 42 });
    expect(notesOf(out.project, 'kick').length).toBeGreaterThan(0);
    expect(notesOf(out.project, 'hat').length).toBeGreaterThan(0);
    expect(out.summary).toContain('Kicko');
    expect(out.data.kind).toBe('drumlab-generation');
  });

  it('ChordForge écrit grille + voicings, BassLab et MelodyLab suivent', () => {
    const chords = chordForgeGenerate(project(), { seed: 7 });
    expect(chords.project.chords[chords.project.patterns[0]!.id]?.length).toBeGreaterThan(0);
    expect(notesOf(chords.project, 'chords').length).toBeGreaterThan(0);
    const bass = bassLabGenerate(chords.project, { seed: 7 });
    expect(notesOf(bass.project, 'bass').length).toBeGreaterThan(0);
    const melody = melodyLabGenerate(bass.project, { seed: 7 });
    expect(notesOf(melody.project, 'melody').length).toBeGreaterThan(0);
    // Le projet d'origine n'est pas muté (undo propre côté UI).
    const original = project();
    drumLabGenerate(original, { seed: 1 });
    expect(notesOf(original, 'kick')).toHaveLength(0);
  });

  it('ArrangementMap pose les sections du genre, énergies mesurées', () => {
    const withDrums = drumLabGenerate(project(), { seed: 3 }).project;
    const out = arrangementMapApply(withDrums);
    expect(out.project.sections.length).toBeGreaterThan(3);
    expect(out.sections[0]!.name).toBeTruthy();
    expect(out.sections.every((s) => s.density >= 0 && s.density <= 1)).toBe(true);
    expect(out.summary).toContain('Archi');
  });

  it('bandmates répond à la mélodie, ou dit honnêtement qu’il n’y en a pas', () => {
    const empty = bandmatesCounter(project(), { seed: 5 });
    expect(empty.data.notes).toBe(0);
    expect(empty.summary).toContain('Aucune mélodie');
    const withMelody = melodyLabGenerate(chordForgeGenerate(project(), { seed: 5 }).project, { seed: 5 }).project;
    const out = bandmatesCounter(withMelody, { seed: 5 });
    expect(notesOf(out.project, 'counter').length).toBeGreaterThan(0);
  });
});

describe('MixCheck : analyse projet, mesures seulement si audio', () => {
  it('sans audio : constats structurels, aucun LUFS inventé', () => {
    const report = mixCheckProject(project());
    expect(report.loudness).toBeNull();
    expect(report.findings.join(' ')).toContain('aucun LUFS inventé');
    expect(report.tracks.length).toBeGreaterThan(0);
  });

  it('avec audio : LUFS et balance mesurés', () => {
    const sr = 44100;
    const data = new Float32Array(sr);
    for (let i = 0; i < sr; i++) data[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * 0.5;
    const audio: AudioData = { sampleRate: sr, channels: [data, data] };
    const report = mixCheckProject(project(), audio);
    expect(report.loudness).not.toBeNull();
    expect(report.loudness!.lufs).toBeLessThan(0);
    expect(report.balance!.mid).toBeGreaterThan(50);
  });
});

describe('RightsLedger / HearingGuard : réels et éditables', () => {
  it('défaut honnête : Lorenzo 100 %, pas de collaborateur fictif', () => {
    const defaults = defaultContributors(project());
    expect(defaults).toHaveLength(1);
    expect(computeSplits(defaults).ok).toBe(true);
  });

  it('splits : validation, normalisation exacte, montants', () => {
    expect(computeSplits([{ name: 'A', role: 'x', percent: 70 }, { name: 'B', role: 'y', percent: 20 }]).ok).toBe(false);
    const normalized = computeSplits(
      [{ name: 'A', role: 'x', percent: 2 }, { name: 'B', role: 'y', percent: 1 }],
      { normalize: true, amountEur: 300 },
    );
    expect(normalized.ok).toBe(true);
    expect(normalized.contributors.reduce((n, c) => n + c.percent, 0)).toBeCloseTo(100, 5);
    expect(normalized.contributors[0]!.amount).toBeCloseTo(200, 0);
    expect(computeSplits([]).ok).toBe(false);
  });

  it('dose d’écoute : vide honnête, cumul réel', () => {
    expect(hearingDose([]).dose).toBe(0);
    const dose = hearingDose([
      { minutes: 60, levelDbApprox: 85, at: '2026-12-16T10:00:00Z' },
      { minutes: 30, levelDbApprox: 88, at: '2026-12-16T12:00:00Z' },
    ]);
    expect(dose.totalMinutes).toBe(90);
    expect(dose.dose).toBe(120);
    expect(dose.warning).toContain('pas un avis médical');
  });
});

describe('SampleChopLab : vrai timestretch', () => {
  it('stretch vers BPM cible change la durée, slices rendues', () => {
    const sr = 22050;
    const data = new Float32Array(sr * 2);
    for (let i = 0; i < data.length; i++) data[i] = Math.sin((2 * Math.PI * 220 * i) / sr) * 0.4;
    const out = chopAudio(
      { sampleRate: sr, channels: [data] },
      { slices: 8, sourceBpm: 120, targetBpm: 60 },
    );
    expect(out.slices).toHaveLength(8);
    expect(out.audio.channels[0]!.length).toBeGreaterThan(data.length * 1.8);
    expect(out.summary).toContain('timestretch WSOLA');
  });
});

describe('phase 7 spécifique : données du projet/workspace', () => {
  it('signature dérivée du projet, originalité locale seulement', () => {
    const p = melodyLabGenerate(chordForgeGenerate(project(), { seed: 9 }).project, { seed: 9 }).project;
    const sig = signatureFromProject(p, ['trap']);
    expect(sig.genre).toBe('trap');
    expect(sig.bpm).toBe(140);
    const intervals = melodyIntervals(p);
    expect(intervals.length).toBeGreaterThan(0);
    const same = originalityLocal(p, [{ title: 'copie', intervals }]);
    expect(same.closest?.similarity).toBe(1);
    expect(originalityLocal(p, []).note).toContain('Catalogue local vide');
  });

  it('audience CSV, carrière, rendu distribué honnêtes', () => {
    const csv = parseAudienceCsv('titre;streams;revenus\nA;100;2.5\nB;50;1.5');
    expect(csv.rows).toBe(2);
    expect(csv.totals.streams).toBe(150);
    expect(parseAudienceCsv('').error).toBeTruthy();
    const career = careerSummary({ releases: [{ status: 'publié' }, { status: 'brouillon' }], listings: 3, rights: 2 });
    expect(career.releases).toBe(2);
    const plan = distributedRenderPlan(project(), 0);
    expect(plan.mode).toContain('local uniquement');
  });
});
