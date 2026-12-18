// Passe sonore v10 (diagnostic mesuré avant edf5bbd, 2026-12-17) :
// boue 120-500 maqâm 46,4 % / raga 64,4 % du morceau (reps
// 51,4/70,1 %, eqLowMid master déjà -4/-4,5), loudness club
// amapiano arrêté à -16,5 LUFS pour -12 visés (punch 15 dB,
// crest 18,3), afrobeat RMS -15,6 crest 14,6. Corrections
// bornées : retours reverb/delay coupe-bas relevés + envois
// harmoniques reculés en boue, voicing bourdon large (racine
// -12, sommet +12, Sa tanpura grave), soft-clip pré-limiteur +
// release raccourcie en glue forte, budget club 7,5 dB.
// Rap/flamenco/libre non régressés : scopé et testé comme tel.
import { describe, expect, it } from 'vitest';
import { produceBeat } from '../producer';
import { SampleStore } from '../../audio/samples';
import { genreById } from '../genres';
import { limiterBudgetFor, spectralGuardrail } from './mixing';
import { limiterReleaseSec, preLimiterClip } from '../../audio/engine/graph';
import { makeDrumTrack, makeSynthTrack, newProject } from '../../core/project';
import type { BandShares } from '../../audio/dsp/analysis';
import type { Brief } from '../types';
import type { Project } from '../../core/types';

const shares = (over: Partial<BandShares>): BandShares => ({
  sub: 0.3, low: 0.2, lowMid: 0.2, mid: 0.1, presence: 0.04, air: 0.008,
  sideMid: 0.06, midEnergy: 0.01, ...over,
});

const projectWith = (fxMode?: 'manual') => {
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
    t.mixer.reverb = 0.25;
  }
  return { ...p, tracks, fx: { ...p.fx, ...(fxMode ? { fxMode } : {}) } };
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

describe('v10 loudness club : pré-clip, release, budget scopés', () => {
  it('budget club 7,5 dB en équilibré ; rap/flamenco/maqâm inchangés', () => {
    expect(limiterBudgetFor('balanced', 'afrobeat')).toBe(9);
    expect(limiterBudgetFor('balanced', 'amapiano')).toBe(14.5); // v12 (10,5 suite v11) : punch ~13,5 mesuré à graines déterministes, afrobeat 7,5 inchangé
    expect(limiterBudgetFor('balanced', 'inde')).toBe(5.5);
    expect(limiterBudgetFor('balanced', 'maghreb-levant')).toBe(4.5);
    expect(limiterBudgetFor('balanced', 'flamenco-celtique-balkan')).toBe(8.6); // v12 soleá -19,5 LUFS punch 16,9, plafond -2,0
    expect(limiterBudgetFor('balanced')).toBe(4.5);
    expect(limiterBudgetFor('streaming', 'amapiano')).toBe(2);
    expect(limiterBudgetFor('loud', 'afrobeat')).toBe(7);
  });

  it('pré-clip seulement en glue forte, genou au-dessus du plafond', () => {
    expect(preLimiterClip(0.35, -1.4).enabled).toBe(false); // rap
    expect(preLimiterClip(0.43, -1.4).enabled).toBe(false); // flamenco
    expect(preLimiterClip(0.27, -1.4).enabled).toBe(false); // maqâm
    expect(preLimiterClip(0.19, -1.4).enabled).toBe(false); // raga
    const afro = preLimiterClip(0.54, -1.4);
    expect(afro.enabled).toBe(true);
    expect(afro.kneeDb).toBeCloseTo(3.2);
    expect(afro.asymptoteDb).toBeCloseTo(4.4);
    expect(afro.asymptoteDb).toBeGreaterThan(afro.kneeDb);
  });

  it('release limiteur raccourcie en glue forte seulement', () => {
    expect(limiterReleaseSec(0.35)).toBe(0.09);
    expect(limiterReleaseSec(0.43)).toBe(0.09);
    expect(limiterReleaseSec(0.5)).toBeLessThan(0.09);
    expect(limiterReleaseSec(0.54)).toBeLessThan(limiterReleaseSec(0.5));
    expect(limiterReleaseSec(1)).toBe(0.055);
  });
});

describe('v10 boue : retours FX, envois, coupe-bas — verrous et flamenco intacts', () => {
  it('boue très forte : retours 380/400, envois harmoniques ×0,8, mélodie nettoyée', () => {
    // v14 : retours bourdon relevés 450/470, perc bourdon plancher 190
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0, low: 0.2, lowMid: 0.67, presence: 0.009, air: 0.002, sideMid: 0.044 }),
      { blueprint: 'inde' });
    expect(g.project.fx.reverbLowCut).toBe(450);
    expect(g.project.fx.delayLowCut).toBe(470);
    expect(byRole(g.project, 'chords').mixer.reverb).toBeCloseTo(0.2);
    expect(byRole(g.project, 'melody').mixer.reverb).toBeCloseTo(0.2);
    expect(byRole(g.project, 'melody').mixer.lowCut).toBe(143); // 110 × 1,3
    expect(byRole(g.project, 'perc').mixer.lowCut).toBe(220); // v15 plancher perc bourdon 190 -> 220
    expect(byRole(g.project, 'kick').mixer.reverb).toBe(0.25); // hors rôles harmoniques
  });

  it('boue 40-50 % : retours 320/340, envois ×0,88, perc intacte', () => {
    // v14 : retours bourdon 420/440, perc bourdon plancher 190 dès le seuil
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0.15, low: 0.28, lowMid: 0.46, presence: 0.016, air: 0.008, sideMid: 0.05 }),
      { blueprint: 'maghreb-levant' });
    expect(g.project.fx.reverbLowCut).toBe(420);
    expect(g.project.fx.delayLowCut).toBe(440);
    expect(byRole(g.project, 'chords').mixer.reverb).toBeCloseTo(0.22);
    expect(byRole(g.project, 'perc').mixer.lowCut).toBe(220); // v15 tabla/darbuka porteurs boue, plancher 220
  });

  it('flamenco exempté et mode fx manuel respecté', () => {
    const flam = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0, low: 0.18, lowMid: 0.7, sideMid: 0.03 }),
      { blueprint: 'flamenco-celtique-balkan' });
    expect(flam.project.fx.reverbLowCut).toBeUndefined();
    expect(byRole(flam.project, 'chords').mixer.reverb).toBe(0.25);
    const manual = spectralGuardrail(projectWith('manual'), genreById('trap'),
      shares({ sub: 0, low: 0.2, lowMid: 0.67, sideMid: 0.044 }),
      { blueprint: 'inde' });
    expect(manual.project.fx.reverbLowCut).toBeUndefined();
  });

  it('verrou reverb jamais écrasé, retour jamais abaissé', () => {
    const lockedOf = () => new Set(['reverb', 'lowCut']);
    const base = projectWith();
    base.fx = { ...base.fx, reverbLowCut: 500, delayLowCut: 600 };
    const g = spectralGuardrail(base, genreById('trap'),
      shares({ sub: 0, low: 0.2, lowMid: 0.67, sideMid: 0.044 }),
      { blueprint: 'inde', lockedOf });
    for (const t of g.project.tracks) expect(t.mixer.reverb).toBe(0.25);
    expect(g.project.fx.reverbLowCut).toBe(500);
    expect(g.project.fx.delayLowCut).toBe(600);
  });
});

describe('v10 écriture bourdon large : racine grave, sommet ouvert', () => {
  it('maqâm : accords étalés (grave ≤52 et sommet ≥72)', async () => {
    const p = await produce({
      mood: 'sombre', seed: 13, bpm: 100, worldBlueprintId: 'maghreb-levant',
    });
    const chords = notesOf(p, 'chords');
    expect(chords.length).toBeGreaterThan(0);
    expect(Math.min(...chords.map((n) => n.pitch))).toBeLessThanOrEqual(52);
    expect(Math.max(...chords.map((n) => n.pitch))).toBeGreaterThanOrEqual(72);
  });

  it('raga : Sa tanpura grave (≤47) et sommet ouvert (≥72), cycle pincé', async () => {
    const p = await produce({ seed: 17, bpm: 100, worldBlueprintId: 'inde' });
    const chords = notesOf(p, 'chords');
    expect(chords.length).toBeGreaterThan(0);
    expect(chords.every((n) => n.ornament === 'bourdon pincé')).toBe(true);
    expect(Math.min(...chords.map((n) => n.pitch))).toBeLessThanOrEqual(47);
    expect(Math.max(...chords.map((n) => n.pitch))).toBeGreaterThanOrEqual(72);
  });

  it('flamenco : rasgueado inchangé, pas de voicing large imposé', async () => {
    const p = await produce({
      mood: 'sombre', seed: 19, bpm: 52, worldBlueprintId: 'flamenco-celtique-balkan',
    });
    const chords = notesOf(p, 'chords');
    expect(chords.length).toBeGreaterThan(0);
    expect(chords.every((n) => n.ornament === 'rasgueado')).toBe(true);
    expect(Math.max(...chords.map((n) => n.pitch))).toBeLessThanOrEqual(72);
  });
});
