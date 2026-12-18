// Son v12 (base 4f489be, mesures 2026-12-18) :
// 1. Variance de tirage à graines égales (~1 dB loudness) : cause =
//    graines de rendu hashées sur track.id/pattern.id, des uids
//    aléatoires (crypto.randomUUID) recréés à chaque génération.
//    Tournoi innocent (même gagnant, 159-481 ms pour 3000 de budget),
//    mais variante par note, round-robin et humanisation de boucle
//    différents à chaque tirage -> drive amapiano 7,5/6,8/7,3 dB sur
//    3 tirages mêmes graines. Fix : clés stables musicales.
// 2. Amapiano loudness : hook ~-15 LUFS pour -12, punch ~13,5,
//    PLR club documenté 6-11 -> budget 14,5, glue +0,20, comp
//    transitoires +0,34/transient -0,55.
// 3. Maqâm/raga corps dominant (54,2/46,0 % morceau, boue
//    25,0/30,8) : plafond corps bourdon 44 %, bodyCut + eqMid
//    harmonique levé (pas de retour de boue en part relative).
// 4. Pic bulerías 0,00 dBFS : ringing de l'oversampling 2x du clip
//    final au-dessus de l'asymptote (-0,4 dBTP hook pour plafond
//    -1,4) -> clip final sans oversampling, plafond tenu.
import { describe, expect, it } from 'vitest';
import { genreById } from '../genres';
import { limiterBudgetFor, ruleMix, spectralGuardrail, spectralTargetsFor } from './mixing';
import { FINAL_CLIP_OVERSAMPLE } from '../../audio/engine/graph';
import { noteVariant } from '../../audio/engine/voices';
import { hitVariant } from '../../audio/dsp/drums';
import { loopVariation } from '../../core/timeline';
import {
  makeDrumTrack, newPattern, makeSynthTrack, newProject,
  stablePatternKey, stableTrackKey,
} from '../../core/project';
import type { BandShares } from '../../audio/dsp/analysis';
import type { Project } from '../../core/types';

const shares = (over: Partial<BandShares>): BandShares => ({
  sub: 0.1, low: 0.5, lowMid: 0.28, mid: 0.07, presence: 0.015, air: 0.01,
  sideMid: 0.05, midEnergy: 0.01, ...over,
});

const projectWith = () => {
  const p = newProject('test');
  const tracks = [
    makeDrumTrack('kick'), makeSynthTrack('bass', 'piano'),
    makeSynthTrack('melody', 'flute'), makeSynthTrack('chords', 'epiano'),
    makeSynthTrack('counter', 'flute'), makeSynthTrack('counter', 'flute'),
  ];
  for (const t of tracks) {
    t.mixer.volume = -10;
    t.mixer.lowCut = 110;
    t.mixer.eqLow = 0;
    t.mixer.eqMid = 0;
    t.mixer.eqHigh = 0;
    t.mixer.reverb = 0.25;
  }
  return { ...p, tracks };
};
const byRole = (p: Project, r: string) => p.tracks.find((t) => t.role === r)!;

describe('v12 déterminisme : clés stables, plus les uids aléatoires', () => {
  it('même identité musicale, ids différents -> même clé, mêmes variantes', () => {
    const a = projectWith();
    const b = projectWith(); // uids frais, comme une régénération
    expect(a.tracks[0].id).not.toBe(b.tracks[0].id);
    for (let i = 0; i < a.tracks.length; i++) {
      expect(stableTrackKey(a, a.tracks[i])).toBe(stableTrackKey(b, b.tracks[i]));
    }
    const keyA = stableTrackKey(a, a.tracks[2]);
    const keyB = stableTrackKey(b, b.tracks[2]);
    expect(noteVariant(keyA, 16, 60)).toEqual(noteVariant(keyB, 16, 60));
    expect(hitVariant(keyA, 16)).toBe(hitVariant(keyB, 16));
  });

  it('pistes jumelles différenciées par le rang, renommage sans effet', () => {
    const p = projectWith();
    const counters = p.tracks.filter((t) => t.role === 'counter');
    expect(stableTrackKey(p, counters[0])).not.toBe(stableTrackKey(p, counters[1]));
    const renamed = { ...p, tracks: p.tracks.map((t) => ({ ...t, name: 'Autre nom' })) };
    expect(stableTrackKey(renamed, renamed.tracks[2])).toBe(stableTrackKey(p, p.tracks[2]));
  });

  it('pattern : clé stable à ids différents, humanisation identique', () => {
    const p = projectWith();
    const patA = newPattern("Hook", 64);
    const patB = newPattern("Hook", 64);
    expect(patA.id).not.toBe(patB.id);
    const projA = { ...p, patterns: [patA] };
    const projB = { ...p, patterns: [patB] };
    expect(stablePatternKey(projA, patA)).toBe(stablePatternKey(projB, patB));
    const track = p.tracks[2];
    const note = { step: 8, len: 2, pitch: 65, vel: 0.7 };
    const keysA = { track: stableTrackKey(projA, track), pattern: stablePatternKey(projA, patA) };
    const keysB = { track: stableTrackKey(projB, track), pattern: stablePatternKey(projB, patB) };
    for (const loop of [1, 2, 3]) {
      expect(loopVariation(patA, track, loop, 3, note, keysA))
        .toEqual(loopVariation(patB, track, loop, 3, note, keysB));
    }
  });
});

describe('v12 amapiano loudness sans écraser', () => {
  it('budget 14,5 amapiano seul, afro/rap/streaming/loud inchangés', () => {
    expect(limiterBudgetFor('balanced', 'amapiano')).toBe(14.5);
    expect(limiterBudgetFor('balanced', 'afrobeat')).toBe(9);
    expect(limiterBudgetFor('balanced', 'maghreb-levant')).toBe(4.5);
    expect(limiterBudgetFor('balanced', 'flamenco-celtique-balkan')).toBe(8.6); // v12 soleá -19,5 LUFS punch 16,9, plafond -2,0 true-peak palmas
    expect(limiterBudgetFor('streaming', 'amapiano')).toBe(2);
    expect(limiterBudgetFor('loud', 'amapiano')).toBe(7);
  });

  it('comp transitoires renforcée amapiano, afro inchangée', () => {
    const p = projectWith();
    p.tracks.push(makeDrumTrack('snare'), makeDrumTrack('perc'));
    const mixed = ruleMix(p, genreById('amapiano'));
    expect(byRole(mixed, 'kick').mixer.comp).toBeGreaterThan(0.6);
    expect(byRole(mixed, 'snare').mixer.comp).toBeGreaterThan(0.6);
    expect(byRole(mixed, 'snare').mixer.transient).toBe(-0.55);
    expect(byRole(mixed, 'kick').mixer.transient).not.toBe(-0.55);
    const afro = ruleMix(projectWith(), genreById('afrobeats'));
    expect(byRole(afro, 'kick').mixer.comp).toBe(0.35);
  });
});

describe('v12 maqâm/raga : corps dominant réduit sans boue', () => {
  it('plafond corps bourdon 44 %, autres cibles inchangées', () => {
    expect(spectralTargetsFor('trap', 'maghreb-levant').body).toEqual([0.03, 0.36]) // v15 it.2 maqâm morceau corps 51 %; // v13 : plafond corps bourdon 0,44 -> 0,40
    expect(spectralTargetsFor('trap', 'inde').body).toEqual([0.03, 0.36]) // v15 it.2 maqâm morceau corps 51 %; // v13 : plafond corps bourdon 0,44 -> 0,40
    expect(spectralTargetsFor('trap', 'maghreb-levant').sub).toEqual([0, 0.55]);
    expect(spectralTargetsFor('amapiano', 'amapiano').body).toEqual([0.14, 0.45]);
    expect(spectralTargetsFor('afrobeats', 'afrobeat').body).toEqual([0.14, 0.32]);
    expect(spectralTargetsFor('trap', 'flamenco-celtique-balkan').body).toEqual([0.05, 0.65]);
  });

  it('corps en excès bourdon : bodyCut basse/kick + eqMid harmonique levé', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'), shares({}),
      { blueprint: 'maghreb-levant', strength: 0.95 });
    expect(byRole(g.project, 'bass').mixer.eqLow).toBeLessThan(0);
    expect(byRole(g.project, 'bass').mixer.volume).toBeLessThan(-10);
    expect(byRole(g.project, 'melody').mixer.eqMid).toBeGreaterThan(0);
    expect(byRole(g.project, 'chords').mixer.eqMid).toBeGreaterThan(0);
    // verrous : eqMid/volume jamais écrasés
    const locked = spectralGuardrail(projectWith(), genreById('trap'), shares({}),
      { blueprint: 'inde', strength: 0.95, lockedOf: () => new Set(['eqMid', 'volume', 'eqLow']) });
    expect(byRole(locked.project, 'melody').mixer.eqMid).toBe(0);
    expect(byRole(locked.project, 'bass').mixer.volume).toBe(-10);
    expect(byRole(locked.project, 'bass').mixer.eqLow).toBe(0);
  });

  it('hors bourdon : pas de levier eqMid (afro/flamenco inchangés)', () => {
    const afro = spectralGuardrail(projectWith(), genreById('afrobeats'),
      shares({ low: 0.5 }), { blueprint: 'afrobeat', strength: 0.95 });
    expect(byRole(afro.project, 'melody').mixer.eqMid).toBe(0);
    const flamenco = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ low: 0.55, lowMid: 0.35 }), { blueprint: 'flamenco-celtique-balkan', strength: 0.95 });
    expect(byRole(flamenco.project, 'melody').mixer.eqMid).toBe(0);
  });
});

describe('v12 pic bulerías : plafond tenu', () => {
  it('clip final sans oversampling (ringing 2x au-dessus du plafond)', () => {
    expect(FINAL_CLIP_OVERSAMPLE).toBe('none');
  });
});
