// Vague 2 — ordre du pipeline et verrous persistants.
//
// Avant : produceBeat mesurait mix/master/review, PUIS la session
// appliquait le rack d'effets générique par-dessus (retours monde/genre
// écrasés, confiances inventées, verrous liés au seul track.id donc
// perdus à la génération suivante). Le projet livré n'était pas celui
// mesuré. Ces tests verrouillent le nouvel ordre :
// règles genre → rack (genre/blueprint, verrous restaurés) → goût →
// mix mesuré → mastering mesuré → review, et rien après.
import { describe, expect, it } from 'vitest';
import { produceBeat } from '../src/agents/producer';
import { SampleStore } from '../src/audio/samples';
import { newProject } from '../src/core/project';
import type { AudioData, Project } from '../src/core/types';
import {
  applyAutoEffectsRack, defaultEffectsRackState, normalizeEffectsRackState,
  restoreLockedEffects, setRoleLock, suggestEffects, suggestReturnsAndMaster,
  type EffectsRackState,
} from '../src/integration/effects-rack';

const sine = (seconds = 2, sampleRate = 22050): AudioData => {
  const n = Math.floor(seconds * sampleRate);
  const ch = new Float32Array(n);
  for (let i = 0; i < n; i++) ch[i] = 0.4 * Math.sin((2 * Math.PI * 220 * i) / sampleRate);
  return { sampleRate, channels: [ch, new Float32Array(ch)] };
};

describe('pipeline : rack avant mix/master mesurés, livré = mesuré', () => {
  it('chaque rendu de mesure voit déjà les réglages livrés (verrou de rôle inclus)', async () => {
    const rack = defaultEffectsRackState();
    rack.roleLocks['trap:melody'] = { params: { reverb: 0.37, delay: 0.11 } };
    const seen: Array<{ reverb: number; delay: number; fxSize: number }> = [];
    const project = await produceBeat(
      { genre: 'trap', mood: 'sombre', structure: 'song', sampling: 'off', energy: 0.6, complexity: 0.55, seed: 4242 },
      {
        log: () => undefined,
        samples: new SampleStore(),
        effectsRack: rack,
        render: async (p: Project) => {
          const melody = p.tracks.find((t) => t.role === 'melody');
          if (melody) seen.push({ reverb: melody.mixer.reverb, delay: melody.mixer.delay, fxSize: p.fx.reverbSize });
          return sine();
        },
      },
    );
    const melody = project.tracks.find((t) => t.role === 'melody')!;
    // Verrou persistant de Lorenzo : valeurs exactes livrées, re-marquées.
    expect(melody.mixer.reverb).toBe(0.37);
    expect(melody.mixer.delay).toBe(0.11);
    expect(melody.mixer.lockedFxParams).toEqual(expect.arrayContaining(['reverb', 'delay']));
    // Retours du genre trap, pas du générique (2,1/2,8 s avant).
    expect(project.fx.reverbSize).toBe(2.2);
    expect(project.fx.delaySteps).toBe(3);
    // La mesure a vu exactement ces réglages, à chaque rendu.
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) {
      expect(s.reverb).toBe(0.37);
      expect(s.delay).toBe(0.11);
      expect(s.fxSize).toBe(2.2);
    }
    // Master du genre, mesuré après le rack.
    expect(project.master.glue).toBe(0.35);
    expect(project.master.ceiling).toBe(-1.4);
    expect(project.crew?.review).toBeTruthy();
  });

  it('blueprint monde : retours du blueprint jamais écrasés par le rack', async () => {
    const project = await produceBeat(
      {
        genre: 'house', mood: '', structure: 'song', sampling: 'off',
        energy: 0.6, complexity: 0.55, seed: 11, worldBlueprintId: 'flamenco-celtique-balkan',
      },
      { log: () => undefined, samples: new SampleStore(), effectsRack: defaultEffectsRackState() },
    );
    // Palette mix flamenco : decay 1,6 s, pré-delay 24 ms, delay 0,5 → 2 pas.
    expect(project.fx.reverbSize).toBe(1.6);
    expect(project.fx.reverbPredelayMs).toBe(24);
    expect(project.fx.delaySteps).toBe(2);
    expect(project.fx.delayFeedback).toBe(0.14);
  });

  it('suggestions genre-aware, sans confiance inventée', () => {
    const trap = { ...newProject('Trap'), genre: 'trap' };
    const house = { ...newProject('House'), genre: 'house' };
    const bassSidechain = (p: Project) => suggestEffects(p, defaultEffectsRackState())
      .find((s) => s.effect === 'sidechain')?.params.sidechain;
    expect(bassSidechain(trap)).toBe(0.15);
    expect(bassSidechain(house)).toBe(0.5);
    for (const s of suggestEffects(trap, defaultEffectsRackState())) {
      expect(s).not.toHaveProperty('confidence');
      expect(s.reason.length).toBeGreaterThan(0);
    }
    // Retours : seuls les champs définis par le genre sont proposés.
    const returns = suggestReturnsAndMaster(trap);
    expect(returns.fx.reverbSize).toBe(2.2);
    expect(returns.fx).not.toHaveProperty('reverbTone');
    expect(returns.fx).not.toHaveProperty('delayDucking');
  });
});

describe('verrous persistants par rôle+genre/blueprint', () => {
  it('le verrou posé sur une génération protège la suivante (nouveaux track.id)', () => {
    const first = { ...newProject('Un'), genre: 'trap' };
    const melody = first.tracks.find((t) => t.role === 'melody')!;
    melody.mixer.reverb = 0.37;
    const rack = setRoleLock(defaultEffectsRackState(), first, 'melody', { params: { reverb: 0.37 } });

    const next = { ...newProject('Deux'), genre: 'trap' };
    const nextMelody = next.tracks.find((t) => t.role === 'melody')!;
    nextMelody.id = 'track-nouveau-id';
    nextMelody.mixer.reverb = 0.05;
    const result = applyAutoEffectsRack(next, rack);
    const after = result.project.tracks.find((t) => t.role === 'melody')!;
    expect(after.mixer.reverb).toBe(0.37);
    expect(after.mixer.lockedFxParams).toContain('reverb');
    expect(result.explanations.join(' ')).toMatch(/Verrou de Lorenzo restauré/);

    // Autre genre : pas de fuite du verrou trap vers la house.
    const house = { ...newProject('House'), genre: 'house' };
    house.tracks.find((t) => t.role === 'melody')!.mixer.reverb = 0.05;
    const houseAfter = applyAutoEffectsRack(house, rack).project
      .tracks.find((t) => t.role === 'melody')!;
    expect(houseAfter.mixer.reverb).not.toBe(0.37);
  });

  it('mode manuel : aucune suggestion, mais le verrou de rôle est restauré', () => {
    const project = { ...newProject('Manuel'), genre: 'drill' };
    project.tracks.find((t) => t.role === 'bass')!.mixer.drive = 0.02;
    const rack: EffectsRackState = {
      ...defaultEffectsRackState(),
      projectMode: 'manual',
      roleLocks: { 'drill:bass': { params: { drive: 0.44 } } },
    };
    const result = applyAutoEffectsRack(project, rack);
    expect(result.applied).toBe(0);
    expect(result.project.tracks.find((t) => t.role === 'bass')!.mixer.drive).toBe(0.44);
  });

  it('restoreLockedEffects couvre les pistes nouvelles via le verrou de rôle', () => {
    const before = { ...newProject('Avant'), genre: 'trap' };
    const after = { ...newProject('Après'), genre: 'trap' };
    after.tracks = after.tracks.map((t) => ({ ...t, id: `${t.id}-nouveau` }));
    after.tracks.find((t) => t.role === 'melody')!.mixer.reverb = 0.9;
    const rack: EffectsRackState = {
      ...defaultEffectsRackState(),
      roleLocks: { 'trap:melody': { params: { reverb: 0.37 } } },
    };
    const restored = restoreLockedEffects(before, after, rack);
    expect(restored.tracks.find((t) => t.role === 'melody')!.mixer.reverb).toBe(0.37);
  });

  it('normalize : ancien rack sans roleLocks, entrées hostiles bornées', () => {
    expect(normalizeEffectsRackState({ projectMode: 'auto' }).roleLocks).toEqual({});
    const hostile = normalizeEffectsRackState({
      roleLocks: {
        'trap:melody': { params: { reverb: 0.37, 'x;DROP': 1, delay: 'beaucoup' }, mode: 'manual' },
        '': { params: { reverb: 1 } },
        'trap:bass': { params: {}, mode: 'nimporte' },
      },
    });
    expect(hostile.roleLocks['trap:melody']).toEqual({ params: { reverb: 0.37 }, mode: 'manual' });
    expect(hostile.roleLocks['']).toBeUndefined();
    expect(hostile.roleLocks['trap:bass']).toBeUndefined();
  });
});
