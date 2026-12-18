// Écart preuves vs app réelle (verdict Lorenzo 2026-12-18 11h54,
// MP3 « Satellite des bas-fonds » trap 123 BPM Dm, 80 mesures) :
// le pipeline est le même (produceBeat + garde-fou + tournoi),
// mais les preuves sont des graines réglées v7-v14 rendues en
// extrait 24 mesures sampling off, quand l'app tire des graines
// quelconques libre/sampling auto en morceau complet. Mesuré
// hook sur 5 graines app : corps 51-65 % et sub 0,4-3 % sur
// 2 d'entre elles, très loin des cibles — 2 passes bornées de
// garde-fou, la 2e jamais vérifiée, ne suffisaient pas.
import { describe, expect, it } from 'vitest';
import { genreById } from '../genres';
import {
  GUARDRAIL_MAX_PASSES, guardrailShouldContinue, spectralClose,
  spectralGuardrail, spectralTargetsFor,
} from './mixing';
import { makeDrumTrack, makeSynthTrack, newProject } from '../../core/project';
import type { BandShares } from '../../audio/dsp/analysis';
import type { Project } from '../../core/types';

const shares = (over: Partial<BandShares>): BandShares => ({
  sub: 0.5, low: 0.2, lowMid: 0.2, mid: 0.06, presence: 0.03, air: 0.006,
  sideMid: 0.05, midEnergy: 0.01, ...over,
});

const projectWith = () => {
  const p = newProject('test');
  const tracks = [
    makeDrumTrack('kick'), makeSynthTrack('bass', 'piano'),
    makeSynthTrack('melody', 'flute'), makeSynthTrack('chords', 'epiano'),
    makeSynthTrack('counter', 'flute'), makeDrumTrack('hat'),
  ];
  for (const t of tracks) {
    t.mixer.volume = -10; t.mixer.eqHigh = 0; t.mixer.eqLow = 0;
  }
  return { ...p, tracks };
};
const byRole = (p: Project, r: string) => p.tracks.find((t) => t.role === r)!;

describe('écart app/preuves : garde-fou jusqu’à convergence bornée', () => {
  const targets = spectralTargetsFor('trap');

  it('graine de preuve proche des cibles : une passe, comportement historique', () => {
    expect(spectralClose(shares({}), targets)).toBe(true);
    expect(guardrailShouldContinue(0, true, shares({}), targets)).toBe(false);
  });

  it('graine app loin des cibles (corps 65 %, sub 3 %) : on continue, borné à 4', () => {
    const far = shares({ sub: 0.032, low: 0.652, lowMid: 0.241, presence: 0.026 });
    expect(spectralClose(far, targets)).toBe(false);
    expect(guardrailShouldContinue(0, true, far, targets)).toBe(true);
    expect(guardrailShouldContinue(1, true, far, targets)).toBe(true);
    expect(guardrailShouldContinue(GUARDRAIL_MAX_PASSES - 1, true, far, targets)).toBe(false);
    expect(guardrailShouldContinue(0, false, far, targets)).toBe(false);
  });

  it('présence effondrée (<1 %) : pas « écarts petits », même trap', () => {
    expect(spectralClose(shares({ presence: 0.005 }), targets)).toBe(false);
  });

  it('présence mate trap (<1,2 % reps) : harmoniques ouvertes, verrous respectés', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ presence: 0.008 }), { strength: 0.95 });
    expect(byRole(g.project, 'melody').mixer.eqHigh).toBeGreaterThan(0);
    expect(byRole(g.project, 'chords').mixer.eqHigh).toBeGreaterThan(0);
    const locked = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ presence: 0.008 }),
      { strength: 0.95, lockedOf: () => new Set(['eqHigh']) });
    expect(byRole(locked.project, 'melody').mixer.eqHigh).toBe(0);
  });

  it('présence saine trap : aucune ouverture forcée', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ presence: 0.03 }), { strength: 0.95 });
    expect(byRole(g.project, 'melody').mixer.eqHigh).toBe(0);
  });
});
