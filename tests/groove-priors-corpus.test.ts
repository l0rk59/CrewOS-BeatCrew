// Lot D point 8 : priors de placement Groove MIDI branchés aux agents
// batterie (styles joués seulement), index corpus + quarantaine,
// import .mid indexé. Aucun audio protégé, YouTube CC BY vérifié
// seulement par voie officielle, sinon refus.
import { beforeAll, describe, expect, it } from 'vitest';
import { genreById, GENRE_IDS } from '../src/agents/genres';
import { feelOf } from '../src/agents/music/direction';
import { generateDrums, type DrumTrackRef } from '../src/agents/music/drums';
import {
  placementPrior, priorGhostSpots, priorLikelihood, priorSelectionBonus,
} from '../src/agents/music/groove';
import { ensureTrainedData } from '../src/agents/trained-data';
import { projectToMidi } from '../src/audio/midi';
import { makeDrumTrack, newPattern, newProject } from '../src/core/project';
import { Rng } from '../src/core/random';
import type { Note } from '../src/core/types';
import { grooveCorpusIndex, indexGrooveMidi, embeddedGrooveItem } from '../src/integration/groove-corpus';

beforeAll(async () => { await ensureTrainedData(); });

const note = (step: number, vel = 0.9): Note => ({ step, len: 1, pitch: 60, vel });

describe('priors de placement Groove MIDI', () => {
  it('les styles programmés et amapiano restent à priors 0', () => {
    for (const id of ['trap', 'drill', 'rage', 'jerseyclub', 'phonk', 'afrotrap', 'amapiano'] as const) {
      expect(feelOf(id).priors ?? 0, id).toBe(0);
    }
    for (const id of ['boombap', 'lofi', 'rnb', 'afrobeats'] as const) {
      expect(feelOf(id).priors ?? 0, id).toBeGreaterThan(0);
    }
    for (const id of GENRE_IDS) {
      const p = feelOf(id).priors ?? 0;
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
  });

  it('le prior sait où les batteurs frappent (backbeat, kick sur le 1)', () => {
    expect(placementPrior('hiphop', 'snare', 'snare', 4)).toBeGreaterThan(0.5);
    expect(placementPrior('hiphop', 'snare', 'snare', 12)).toBeGreaterThan(0.5);
    expect(placementPrior('funk', 'kick', 'kick', 0)).toBeGreaterThan(placementPrior('funk', 'kick', 'kick', 1));
    expect(placementPrior('afro', 'hat', 'hat', 0)).toBeGreaterThan(0);
  });

  it('vraisemblance : un groove de batteur bat un placement absurde', () => {
    const human = [
      { role: 'kick' as const, type: 'kick' as const, notes: [0, 7, 8].map((s) => note(s)) },
      { role: 'snare' as const, type: 'snare' as const, notes: [4, 12].map((s) => note(s)) },
      { role: 'hat' as const, type: 'hat' as const, notes: [0, 2, 4, 6, 8, 10, 12, 14].map((s) => note(s, 0.6)) },
    ];
    const absurd = [
      { role: 'kick' as const, type: 'kick' as const, notes: [1, 5, 9, 13].map((s) => note(s)) },
      { role: 'snare' as const, type: 'snare' as const, notes: [1, 3, 9, 11].map((s) => note(s)) },
      { role: 'hat' as const, type: 'hat' as const, notes: [1, 3, 5, 7, 9, 11, 13, 15].map((s) => note(s, 0.6)) },
    ];
    const a = priorLikelihood(human, 1, 'hiphop');
    const b = priorLikelihood(absurd, 1, 'hiphop');
    expect(a.meanLogLik).toBeGreaterThan(b.meanLogLik);
    expect(a.cells).toBe(48);
    const feel = feelOf('boombap');
    expect(priorSelectionBonus(human, 1, feel)).toBeGreaterThan(priorSelectionBonus(absurd, 1, feel));
    expect(Math.abs(priorSelectionBonus(human, 1, feel))).toBeLessThanOrEqual(0.025);
    // style programmé : aucun bonus, jamais
    expect(priorSelectionBonus(human, 1, feelOf('trap'))).toBe(0);
  });

  it('ghost notes : positions apprises, jamais le backbeat, déterministes', () => {
    const feel = feelOf('boombap');
    const a = priorGhostSpots(feel, 0.8, new Rng(7));
    const b = priorGhostSpots(feel, 0.8, new Rng(7));
    expect(a).toEqual(b);
    expect(a).not.toBeNull();
    for (const pos of a!) expect([4, 12]).not.toContain(pos);
    expect(priorGhostSpots(feelOf('trap'), 0.8, new Rng(7))).toBeNull();
  });

  it('génération batterie : priors actifs en boombap, rapport honnête, déterministe', () => {
    const genre = genreById('boombap');
    const tracks: DrumTrackRef[] = [
      { id: 'k', role: 'kick', type: 'kick' },
      { id: 's', role: 'snare', type: 'snare' },
      { id: 'h', role: 'hat', type: 'hat' },
    ];
    const params = {
      bars: 8, density: 0, rolls: 0, complexity: 0.6, variant: 'A' as const,
      fill: true, extras: false, feel: feelOf('boombap'), takes: 6,
    };
    const a = generateDrums(genre, tracks, params, new Rng(42));
    const b = generateDrums(genre, tracks, params, new Rng(42));
    expect(a.notes).toEqual(b.notes);
    expect(a.report).toContain('priors Groove MIDI');
    const total = Object.values(a.notes).reduce((n, l) => n + l.length, 0);
    expect(total).toBeGreaterThan(40);
    // trap : aucun priors, le rapport ne le prétend pas
    const trap = generateDrums(genreById('trap'), tracks, {
      ...params, feel: feelOf('trap'),
    }, new Rng(42));
    expect(trap.report).not.toContain('priors Groove MIDI');
  });
});

describe('index corpus Groove MIDI + quarantaine', () => {
  it('index explicite : familles, mesures, licence, attribution, quarantaine acceptée', () => {
    const idx = grooveCorpusIndex();
    expect(idx.licence).toBe('CC-BY-4.0');
    expect(idx.quarantine.accepted).toBe(true);
    expect(idx.totals.families).toBe(8);
    expect(idx.totals.bars).toBeGreaterThan(8000);
    expect(idx.totals.minutes).toBeGreaterThan(400);
    expect(idx.attribution).toContain('CC BY');
    for (const fam of idx.families) {
      expect(fam.bars).toBeGreaterThan(200);
      expect(fam.topPositions.snare?.length).toBe(4);
    }
    expect(embeddedGrooveItem().officialAccess).toBe(true);
  });

  function drumMidiBytes(): Uint8Array {
    const project = newProject('Groove test');
    const kick = makeDrumTrack('kick', { role: 'kick' });
    const snare = makeDrumTrack('snare', { role: 'snare' });
    const hat = makeDrumTrack('hat', { role: 'hat' });
    project.tracks = [kick, snare, hat];
    const pattern = newPattern('A', 32);
    pattern.notes[kick.id] = [note(0), note(8), note(16), note(24)];
    pattern.notes[snare.id] = [note(4), note(12), note(20), note(28)];
    pattern.notes[hat.id] = Array.from({ length: 16 }, (_, i) => note(i * 2, 0.6));
    project.patterns = [pattern];
    return projectToMidi(project, 'pattern', pattern.id);
  }

  it('import .mid indexé seulement après quarantaine positive', () => {
    const bytes = drumMidiBytes();
    const ok = indexGrooveMidi(bytes, embeddedGrooveItem());
    expect(ok.accepted).toBe(true);
    expect(ok.entry?.notes).toBeGreaterThan(10);
    expect(ok.entry?.features.densityPerBar).toBeGreaterThan(0);
    expect(ok.entry?.licence).toBe('CC-BY-4.0');
    // licence non vérifiée : refus, rien d'extrait
    const refused = indexGrooveMidi(bytes, { ...embeddedGrooveItem(), licenceVerified: false });
    expect(refused.accepted).toBe(false);
    expect(refused.entry).toBeUndefined();
    // YouTube protégé / contournement : refus dit
    const yt = indexGrooveMidi(bytes, {
      sourceId: 'youtube', title: 'Beat YouTube', licence: 'Standard YouTube License',
      attribution: 'Auteur', provenanceUrl: 'https://youtube.com/watch?v=x',
      licenceVerified: true, officialAccess: false,
    });
    expect(yt.accepted).toBe(false);
    expect(yt.entry).toBeUndefined();
  });
});
