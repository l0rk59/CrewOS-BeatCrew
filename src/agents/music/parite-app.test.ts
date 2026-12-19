// Parité app (audit vécu 2026-12-18, graines app variantes 0-4) :
// pistes mortes/doublons livrés, reviews 54/55 sans réparation,
// air 16,5 % nourri par le presenceBoost, LUFS morceau 4-5,5 LU
// sous la visée hook. Chaque garde-fou est verrouillé ici.
import { describe, expect, it } from 'vitest';
import { genreById } from '../genres';
import { pruneDeadAndDuplicateTracks } from './delivery-guard';
import { combineLufs, spectralGuardrail } from './mixing';
import { reflectOnTake } from '../../integration/brain-deliberation';
import { makeDrumTrack, makeSynthTrack, newProject } from '../../core/project';
import type { BandShares } from '../../audio/dsp/analysis';
import type { Note, Project } from '../../core/types';

const notes = (count: number, pitch = 60): Note[] =>
  Array.from({ length: count }, (_, i) => ({
    step: i % 64, pitch: pitch + (i % 5), len: 1, vel: 0.8,
  }));

const projectWith = (specs: Array<[string, string, number]>): Project => {
  const p = newProject('parite');
  const tracks = specs.map(([role, preset]) =>
    role === 'kick' ? makeDrumTrack('kick') : makeSynthTrack(role as never, preset));
  const pattern = {
    id: 'pat1', name: 'Hook', length: 64,
    notes: Object.fromEntries(tracks.map((t, i) => [t.id, notes(specs[i][2])])),
  };
  return {
    ...p, tracks, patterns: [pattern as never],
    sections: [{ id: 's1', name: 'Drop', patternId: 'pat1', bars: 8 } as never],
  };
};

describe('garde-fou livraison : pistes mortes/doublons', () => {
  it('arp morte 0 événement retirée (reggaeton variante 1)', () => {
    const p = projectWith([['kick', 'kick', 32], ['bass', '808', 16], ['arp', 'nylon', 0], ['melody', 'lead', 24]]);
    const { project, removed } = pruneDeadAndDuplicateTracks(p);
    expect(removed).toEqual([{ role: 'arp', name: expect.any(String), reason: 'morte', events: 0 }]);
    expect(project.tracks.map((t) => t.role)).toEqual(['kick', 'bass', 'melody']);
  });

  it('deux basses notes identiques : la seconde retirée (dnb variante 4)', () => {
    const p = projectWith([['kick', 'kick', 32], ['bass', 'pickbass', 16], ['bass', 'reese', 16], ['melody', 'eguitar', 24]]);
    const { project, removed } = pruneDeadAndDuplicateTracks(p);
    expect(removed).toHaveLength(1);
    expect(removed[0].reason).toBe('doublon');
    expect(project.tracks.filter((t) => t.role === 'bass')).toHaveLength(1);
  });

  it('doublure quasi muette ≤3 événements retirée, contre-chant épars gardé', () => {
    const p = projectWith([['kick', 'kick', 32], ['arp', 'balafon', 3], ['counter', 'brass', 12], ['melody', 'lead', 24]]);
    const { project, removed } = pruneDeadAndDuplicateTracks(p);
    expect(removed.map((r) => r.reason)).toEqual(['quasi-muette']);
    expect(project.tracks.map((t) => t.role)).toContain('counter');
  });

  it('projet sain inchangé (même référence)', () => {
    const p = projectWith([['kick', 'kick', 32], ['bass', '808', 16], ['melody', 'lead', 24], ['chords', 'epiano', 40]]);
    const { project, removed } = pruneDeadAndDuplicateTracks(p);
    expect(removed).toEqual([]);
    expect(project).toBe(p);
  });
});

describe('réparation review : seuil 65', () => {
  it('groove 54 déclenche une réparation (lofi variante 2)', () => {
    const r = reflectOnTake({
      predictedKeepProb: 0.5, vetoActive: false,
      reviewScores: { harmonie: 100, arrangement: 100, groove: 54 },
    });
    expect(r.repair?.criterion).toBe('groove');
  });

  it('arrangement 55 déclenche, basse 66 seule non (plancher tournoi)', () => {
    const r = reflectOnTake({
      predictedKeepProb: 0.5, vetoActive: false,
      reviewScores: { harmonie: 99, arrangement: 55, groove: 84 },
    });
    expect(r.repair?.criterion).toBe('arrangement');
    const ok = reflectOnTake({
      predictedKeepProb: 0.5, vetoActive: false,
      reviewScores: { harmonie: 99, arrangement: 90, basse: 66, groove: 82 },
    });
    expect(ok.repair).toBeNull();
  });
});

const shares = (over: Partial<BandShares>): BandShares => ({
  sub: 0.3, low: 0.25, lowMid: 0.2, mid: 0.1, presence: 0.01, air: 0.005,
  sideMid: 0.05, midEnergy: 0.01, ...over,
});

describe('garde-fou spectral : air extrême', () => {
  it('presenceBoost ne monte plus eqHigh quand air en excès (dnb v4)', () => {
    const p = projectWith([['kick', 'kick', 32], ['melody', 'eguitar', 24], ['chords', 'eguitar', 40]]);
    for (const t of p.tracks) t.mixer.eqHigh = 0;
    const g = spectralGuardrail(p, genreById('dnb'),
      shares({ presence: 0.01, air: 0.165 }), { strength: 0.95 });
    const mel = g.project.tracks.find((t) => t.role === 'melody')!;
    const chords = g.project.tracks.find((t) => t.role === 'chords')!;
    expect(mel.mixer.eqHigh).toBeLessThanOrEqual(0);
    // accords porteurs d'air coupés en air extrême
    expect(chords.mixer.eqHigh).toBeLessThan(0);
    expect(g.project.master.eqHigh).toBeLessThan(p.master.eqHigh);
  });

  it('présence effondrée air sain : boost toujours actif', () => {
    const p = projectWith([['kick', 'kick', 32], ['melody', 'flute', 24]]);
    for (const t of p.tracks) t.mixer.eqHigh = 0;
    const g = spectralGuardrail(p, genreById('trap'),
      shares({ presence: 0.008, air: 0.004 }), { strength: 0.95 });
    const mel = g.project.tracks.find((t) => t.role === 'melody')!;
    expect(mel.mixer.eqHigh).toBeGreaterThan(0);
  });
});

describe('combineLufs : visée morceau', () => {
  it('pondère par mesures en puissance', () => {
    // hook dense -9 (8 mesures) + sections éparses -16 (24 mesures)
    const combined = combineLufs([{ lufs: -9, bars: 8 }, { lufs: -16, bars: 24 }]);
    expect(combined).toBeLessThan(-11);
    expect(combined).toBeGreaterThan(-16);
  });

  it('un seul pattern = son LUFS', () => {
    expect(combineLufs([{ lufs: -12.3, bars: 8 }])).toBe(-12.3);
  });
});
