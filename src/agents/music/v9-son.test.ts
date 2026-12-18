// Passe sonore v9 (diagnostic mesuré vs v8, 2026-12-17) : boue
// 120-500 maqâm 42 % / raga 54 % encore dominante (eqLowMid master
// au plancher -4, empilement pitch 47-71 0,82-0,86) et loudness en
// recul afro RMS -18,8 / amapiano -20,9 (crest 19,5) / raga -19,0.
// Corrections bornées : écriture traditions à bourdon (voicing
// ouvert, tanpura pincé, basse brève), garde-fou boue forte,
// budget limiteur club/raga, attaque glue forte. Rap/flamenco
// non régressés : scopé et testé comme tel.
import { describe, expect, it } from 'vitest';
import { produceBeat } from '../producer';
import { SampleStore } from '../../audio/samples';
import { genreById } from '../genres';
import { limiterBudgetFor, spectralGuardrail } from './mixing';
import { glueAttackSec } from '../../audio/engine/graph';
import { makeDrumTrack, makeSynthTrack, newProject } from '../../core/project';
import type { BandShares } from '../../audio/dsp/analysis';
import type { Brief } from '../types';
import type { Project } from '../../core/types';

const shares = (over: Partial<BandShares>): BandShares => ({
  sub: 0.3, low: 0.2, lowMid: 0.2, mid: 0.1, presence: 0.04, air: 0.008,
  sideMid: 0.06, midEnergy: 0.01, ...over,
});

const projectWith = () => {
  const p = newProject('test');
  const tracks = [
    makeDrumTrack('kick'), makeSynthTrack('bass', 'piano'),
    makeDrumTrack('hat'), makeDrumTrack('perc'),
    makeSynthTrack('melody', 'flute'), makeSynthTrack('chords', 'epiano'),
    makeSynthTrack('counter', 'epiano'), makeSynthTrack('arp', 'epiano'),
  ];
  for (const t of tracks) {
    t.mixer.volume = -10;
    t.mixer.width = 0.65;
    t.mixer.lowCut = 110;
    t.mixer.eqHigh = 0.5;
    t.mixer.eqLow = 0;
  }
  return { ...p, tracks };
};
const byRole = (p: Project, r: string) => p.tracks.find((t) => t.role === r)!;

const brief = (over: Partial<Brief>): Brief => ({
  genre: 'trap', mood: '', structure: 'song', sampling: 'off',
  complexity: 0.6, energy: 0.6, ...over,
});
const produce = (over: Partial<Brief>) =>
  produceBeat(brief(over), { log: () => {}, samples: new SampleStore() });
const notesOf = (p: Project, role: string) => {
  const t = p.tracks.find((x) => x.role === role);
  return t ? p.patterns.flatMap((pat) => pat.notes[t.id] ?? []) : [];
};

describe('v9 loudness : budget limiteur et attaque glue scopés', () => {
  it('club +3 dB (v10, pré-clip), raga +1 dB en équilibré ; rap/flamenco/autres inchangés', () => {
    expect(limiterBudgetFor('balanced', 'afrobeat')).toBe(9); // v15 it.2 recul loudness afro -1,08 dB
    expect(limiterBudgetFor('balanced', 'amapiano')).toBe(14.5); // v12 (10,5 suite v11) : punch ~13,5 mesuré à graines déterministes, afrobeat 7,5 inchangé
    expect(limiterBudgetFor('balanced', 'inde')).toBe(5.5);
    expect(limiterBudgetFor('balanced', 'maghreb-levant')).toBe(4.5);
    expect(limiterBudgetFor('balanced', 'flamenco-celtique-balkan')).toBe(8.6); // v15 it.2 soleá recul RMS, v12 soleá -19,5 LUFS punch 16,9, plafond -2,0
    expect(limiterBudgetFor('balanced')).toBe(4.5); // rap sans blueprint
    expect(limiterBudgetFor('streaming', 'amapiano')).toBe(2);
    expect(limiterBudgetFor('loud', 'afrobeat')).toBe(7);
  });

  it('glue forte = attaque franche, glue rap/flamenco/maqâm inchangée', () => {
    expect(glueAttackSec(0.35)).toBe(0.03); // rap
    expect(glueAttackSec(0.43)).toBe(0.03); // flamenco
    expect(glueAttackSec(0.27)).toBe(0.03); // maqâm
    expect(glueAttackSec(0.5)).toBeLessThan(0.03); // amapiano mesuré
    expect(glueAttackSec(0.54)).toBeLessThan(glueAttackSec(0.5)); // afro
    expect(glueAttackSec(1)).toBe(0.012); // plancher
  });
});

describe('v9 boue forte : garde-fou renforcé, verrous et flamenco intacts', () => {
  it('boue >50 % : coupe-bas harmoniques 260 max, mélodie/arpège nettoyés', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0, low: 0.24, lowMid: 0.61, presence: 0.013, air: 0.0025, sideMid: 0.049 }),
      { blueprint: 'inde' });
    expect(byRole(g.project, 'chords').mixer.lowCut).toBe(220); // plancher harmoniques bourdon v14 (110 × 1,5 = 165 avant)
    expect(byRole(g.project, 'chords').mixer.eqLow).toBe(-1.5);
    expect(byRole(g.project, 'melody').mixer.lowCut).toBe(143); // 110 × 1,3
    expect(byRole(g.project, 'arp').mixer.lowCut).toBe(143);
    expect(g.project.master.eqLowMid ?? 0).toBeLessThanOrEqual(-2);
    const flam = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0.001, low: 0.19, lowMid: 0.631, air: 0.0027, sideMid: 0.031 }),
      { blueprint: 'flamenco-celtique-balkan' });
    expect(byRole(flam.project, 'chords').mixer.lowCut).toBe(110);
    expect(byRole(flam.project, 'melody').mixer.lowCut).toBe(110);
  });

  it('verrous manuels jamais écrasés en boue très forte', () => {
    const lockedOf = () => new Set(['volume', 'eqHigh', 'lowCut', 'eqLow', 'pan', 'width']);
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0, low: 0.24, lowMid: 0.64, sideMid: 0.03 }),
      { blueprint: 'inde', lockedOf });
    for (const t of g.project.tracks) {
      expect(t.mixer.lowCut).toBe(110);
      expect(t.mixer.eqLow).toBe(0);
      expect(t.mixer.volume).toBe(-10);
    }
  });
});

describe('v9 écriture maqâm/raga : voicing ouvert, tanpura pincé, basse brève', () => {
  it('maqâm : sommet des accords ouvert (+12), tenue qanun raccourcie, basse ≤2,5', async () => {
    const p = await produce({
      mood: 'sombre', seed: 13, bpm: 100, worldBlueprintId: 'maghreb-levant',
    });
    const chords = notesOf(p, 'chords');
    expect(chords.length).toBeGreaterThan(0);
    // v8 : qanun 59-66 tout dans le 120-500 ; v9 : sommet ≥72 présent
    expect(Math.max(...chords.map((n) => n.pitch))).toBeGreaterThanOrEqual(72);
    const lenMean = chords.reduce((a, n) => a + n.len, 0) / chords.length;
    expect(lenMean).toBeLessThan(6.36); // v8 mesuré
    const bass = notesOf(p, 'bass').filter((n) => n.ornament !== 'ancrage cycle');
    expect(Math.max(...bass.map((n) => n.len))).toBeLessThanOrEqual(2.5);
  });

  it('raga : tanpura en cycle pincé (notes uniques, sommet ouvert), basse brève', async () => {
    const p = await produce({ seed: 17, bpm: 100, worldBlueprintId: 'inde' });
    const chords = notesOf(p, 'chords');
    expect(chords.length).toBeGreaterThan(0);
    expect(chords.every((n) => n.ornament === 'bourdon pincé')).toBe(true);
    const lenMean = chords.reduce((a, n) => a + n.len, 0) / chords.length;
    expect(lenMean).toBeLessThan(8.3); // v8 bloc tenu mesuré
    expect(Math.max(...chords.map((n) => n.pitch))).toBeGreaterThanOrEqual(72);
    const bass = notesOf(p, 'bass').filter((n) => n.ornament !== 'ancrage cycle');
    expect(Math.max(...bass.map((n) => n.len))).toBeLessThanOrEqual(2.5);
  });

  it('flamenco : écriture guitare inchangée (pas de voicing ouvert imposé)', async () => {
    const p = await produce({
      mood: 'sombre', seed: 19, bpm: 52, worldBlueprintId: 'flamenco-celtique-balkan',
    });
    const chords = notesOf(p, 'chords');
    expect(chords.length).toBeGreaterThan(0);
    expect(chords.every((n) => n.ornament === 'rasgueado')).toBe(true);
    expect(Math.max(...chords.map((n) => n.pitch))).toBeLessThanOrEqual(72);
  });
});
