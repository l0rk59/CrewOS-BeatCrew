// Passe sonore v11 (stems mesurés dc26c1f, 2026-12-18) : la boue
// maqâm/raga était portée par la basse (maqâm 47-59 : 69 % de la
// boue solo du hook ; raga 44-51 : 77 %), pas par le bourdon
// (qanun 1 %, tanpura 2,4 %). Amapiano : kick 59 % de l'énergie
// solo, crest 19, log drum écrasé par bodyCut (eqLow -6, fader
// -34,6), sub morceau 6,4 % v10, arrêté -16,2/-17,8 LUFS.
// Corrections : plafond registre basse 47 (bourdon + amapiano),
// cibles corps par tradition, bodyCut amapiano sur le kick,
// plancher eqLow master amapiano, queue log drum allongée.
// Rap/flamenco/afrobeat : chemins inchangés, testés comme tels.
import { describe, expect, it } from 'vitest';
import { produceBeat } from '../producer';
import { SampleStore } from '../../audio/samples';
import { genreById } from '../genres';
import { spectralGuardrail, spectralTargetsFor } from './mixing';
import { bassPreset } from '../../core/presets';
import { makeDrumTrack, makeSynthTrack, newProject } from '../../core/project';
import type { BandShares } from '../../audio/dsp/analysis';
import type { Brief } from '../types';
import type { Project } from '../../core/types';

const shares = (over: Partial<BandShares>): BandShares => ({
  sub: 0.12, low: 0.65, lowMid: 0.15, mid: 0.06, presence: 0.013, air: 0.002,
  sideMid: 0.06, midEnergy: 0.01, ...over,
});

const projectWith = () => {
  const p = newProject('test');
  const tracks = [
    makeDrumTrack('kick'), makeSynthTrack('bass', 'piano'),
    makeSynthTrack('melody', 'flute'), makeSynthTrack('chords', 'epiano'),
  ];
  for (const t of tracks) {
    t.mixer.volume = -10;
    t.mixer.lowCut = 110;
    t.mixer.eqLow = 0;
    t.mixer.reverb = 0.2;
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
const bassPitches = (p: Project) => {
  const t = p.tracks.find((x) => x.role === 'bass');
  return t ? p.patterns.flatMap((pat) => pat.notes[t.id] ?? []).map((n) => n.pitch) : [];
};

describe('v11 cibles spectrales par tradition', () => {
  it('bourdon : corps jusqu’à 52 %, pas de plancher sub ; amapiano corps 45 %', () => {
    expect(spectralTargetsFor('trap', 'maghreb-levant').body).toEqual([0.03, 0.36]); // v13 : 0,44 -> 0,40, corps maqâm morceau encore 49,8 % v12
    expect(spectralTargetsFor('trap', 'maghreb-levant').sub[0]).toBe(0);
    expect(spectralTargetsFor('trap', 'inde').body).toEqual([0.03, 0.36]); // v13 : 0,44 -> 0,40, corps maqâm morceau encore 49,8 % v12
    expect(spectralTargetsFor('amapiano', 'amapiano').body).toEqual([0.14, 0.45]);
  });

  it('afrobeat/flamenco/trap inchangés', () => {
    expect(spectralTargetsFor('afrobeats', 'afrobeat').body).toEqual([0.14, 0.32]);
    expect(spectralTargetsFor('trap', 'flamenco-celtique-balkan').body).toEqual([0.05, 0.65]);
    expect(spectralTargetsFor('trap', false).body).toEqual([0.16, 0.32]);
  });
});

describe('v11 bodyCut amapiano : le kick recule, le log drum tient', () => {
  it('amapiano : volume kick coupé, basse sans coupe volume, eqLow basse moitié', () => {
    const g = spectralGuardrail(projectWith(), genreById('amapiano'), shares({}),
      { blueprint: 'amapiano', strength: 0.95 });
    expect(byRole(g.project, 'kick').mixer.volume).toBeLessThan(-10);
    expect(byRole(g.project, 'bass').mixer.volume).toBe(-10);
    const afro = spectralGuardrail(projectWith(), genreById('afrobeats'), shares({}),
      { blueprint: 'afrobeat', strength: 0.95 });
    expect(byRole(afro.project, 'kick').mixer.volume).toBeLessThan(-10); // v15 : fader kick coupé en excès de corps (porteur mesuré maqâm/house)
    expect(byRole(afro.project, 'bass').mixer.volume).toBeLessThan(-10);
    expect(byRole(g.project, 'bass').mixer.eqLow)
      .toBeGreaterThan(byRole(afro.project, 'bass').mixer.eqLow);
  });

  it('verrou volume kick jamais écrasé en amapiano', () => {
    const g = spectralGuardrail(projectWith(), genreById('amapiano'), shares({}),
      { blueprint: 'amapiano', strength: 0.95, lockedOf: () => new Set(['volume']) });
    expect(byRole(g.project, 'kick').mixer.volume).toBe(-10);
  });
});

describe('v11 registre basse : fondamentale hors boue', () => {
  it('maqâm graine 13 : basse ≤43 (suite v11, stems 078c164)', async () => {
    const p = await produce({ mood: 'sombre', seed: 13, bpm: 100, worldBlueprintId: 'maghreb-levant' });
    const xs = bassPitches(p);
    expect(xs.length).toBeGreaterThan(0);
    expect(Math.max(...xs)).toBeLessThanOrEqual(43);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(31);
  });

  it('raga graine 17 : basse ≤43 (suite v11)', async () => {
    const p = await produce({ seed: 17, bpm: 100, worldBlueprintId: 'inde' });
    const xs = bassPitches(p);
    expect(xs.length).toBeGreaterThan(0);
    expect(Math.max(...xs)).toBeLessThanOrEqual(43);
  });

  it('amapiano graine 7 : log drum ≤43 (suite v11), queue allongée', async () => {
    const p = await produce({ genre: 'amapiano', seed: 7, bpm: 114, worldBlueprintId: 'amapiano' });
    const xs = bassPitches(p);
    expect(xs.length).toBeGreaterThan(0);
    expect(Math.max(...xs)).toBeLessThanOrEqual(43);
    expect(bassPreset('logdrum').decay).toBeGreaterThanOrEqual(0.8);
    expect(bassPreset('logfm').decay).toBeGreaterThanOrEqual(0.8);
  });
});
