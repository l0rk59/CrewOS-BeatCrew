// « Son adulte v4 », axe 4 : interprétation corrélée, profondeur 3D
// par rôle, glue analogique mesurée. Preuves déterministes : bornes,
// corrélations, ordre des plans, pas de clipping — l'oreille de
// Lorenzo reste juge du rendu, ces tests prouvent les mécanismes.
import { describe, expect, it } from 'vitest';
import { Rng } from '../src/core/random';
import { newProject, makeDrumTrack, makeSynthTrack, makeBassTrack } from '../src/core/project';
import { collectEvents, loopVariation, LOOP_OFFSET_MAX, LOOP_VEL_MAX } from '../src/core/timeline';
import {
  applyPerformance, leapFactor, phraseArcFactor, repetitionFactor,
} from '../src/agents/music/performance';
import { depthPlacement, ROLE_DEPTH, suggestEffects, suggestReturnsAndMaster, defaultEffectsRackState, applyAutoEffectsRack } from '../src/integration/effects-rack';
import {
  depthPredelayMs, parallelTapeSample, tapeBlend, tapeCurve, tapeDryGain, tapeSample, wowFlutterDepth,
} from '../src/audio/engine/graph';
import { brightnessCutoff, velocityBrightness } from '../src/audio/engine/voices';
import { vinylize } from '../src/audio/dsp/vinyl';
import { membraneModeTilt, renderMembrane } from '../src/audio/dsp/realistic';
import type { Note, Project, TrackRole } from '../src/core/types';

const corr = (xs: number[], ys: number[]) => {
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let xy = 0; let xx = 0; let yy = 0;
  xs.forEach((x, i) => { xy += (x - mx) * (ys[i] - my); xx += (x - mx) ** 2; yy += (ys[i] - my) ** 2; });
  return xy / Math.sqrt(xx * yy);
};

function melodyProject(): Project {
  const p = newProject('v4');
  const melody = makeSynthTrack('melody', 'pluck');
  melody.id = 'mel1';
  p.tracks = [melody];
  // deux phrases séparées par une respiration, répétitions + saut
  const notes: Note[] = [
    { step: 0, len: 2, pitch: 69, vel: 0.7 },
    { step: 2, len: 2, pitch: 69, vel: 0.7 },
    { step: 4, len: 2, pitch: 69, vel: 0.7 },
    { step: 6, len: 4, pitch: 76, vel: 0.7 },
    { step: 20, len: 2, pitch: 72, vel: 0.7 },
    { step: 22, len: 2, pitch: 74, vel: 0.7 },
    { step: 24, len: 6, pitch: 71, vel: 0.7 },
  ];
  p.patterns = [{ id: 'pat1', name: 'A', length: 32, notes: { [melody.id]: notes } }];
  p.sections = [{ id: 's1', name: 'Refrain', patternId: 'pat1', bars: 8, muted: [], fx: {} } as Project['sections'][number]];
  return p;
}

describe('v4 interprétation corrélée', () => {
  it('fonctions pures bornées : arc, répétition, saut', () => {
    expect(phraseArcFactor(0)).toBeCloseTo(0.94); // v6 : arc ±6 %
    expect(phraseArcFactor(0.5)).toBeCloseTo(1.06);
    expect(phraseArcFactor(1)).toBeCloseTo(0.94);
    expect(repetitionFactor(0)).toBe(1);
    expect(repetitionFactor(2)).toBeCloseTo(0.968);
    expect(repetitionFactor(99)).toBeCloseTo(0.95);
    expect(leapFactor(4)).toBe(1);
    expect(leapFactor(7)).toBeCloseTo(1.024);
    expect(leapFactor(-12)).toBeCloseTo(1.04);
  });

  it('répétition relâchée, saut porté, respiration avant reprise', () => {
    const { project, stats } = applyPerformance(melodyProject(), new Rng(5), { energy: 0.5 });
    const notes = project.patterns[0].notes.mel1;
    // arc de phrase : montée vers le saut porté, reprise douce après
    // respiration, montée, relâchement final (mesuré vel 0,66→0,69,
    // reprise 0,67→0,74→0,68 sur cette fixture)
    expect(notes[3].vel).toBeGreaterThan(notes[0].vel + 0.01);
    expect(notes[5].vel).toBeGreaterThan(notes[4].vel + 0.02);
    expect(notes[6].vel).toBeLessThan(notes[5].vel);
    // note de fin de phrase raccourcie (respiration), reprise douce
    expect(notes[3].len).toBeLessThan(4 * 0.9);
    expect(stats.breaths).toBeGreaterThanOrEqual(1);
    // placement/dynamique corrélés négativement (porté = devant)
    expect(stats.timingVelocityCorrelation).toBeLessThan(0);
    for (const n of notes) {
      expect(n.vel).toBeGreaterThan(0.05);
      expect(n.vel).toBeLessThanOrEqual(1);
      expect(Math.abs(n.step - Math.round(n.step))).toBeLessThanOrEqual(0.19); // v6 : pocket à échelle humaine
    }
  });

  it('variation de boucle corrélée, bornée, déterministe', () => {
    const p = melodyProject();
    const pattern = p.patterns[0];
    const track = p.tracks[0];
    const offsets: number[] = [];
    const factors: number[] = [];
    for (let loop = 1; loop <= 6; loop++) {
      pattern.notes.mel1.forEach((n, i) => {
        const v = loopVariation(pattern, track, loop, i, n);
        expect(Math.abs(v.offset)).toBeLessThanOrEqual(LOOP_OFFSET_MAX + 1e-9);
        expect(Math.abs(v.vel / n.vel - 1)).toBeLessThanOrEqual(LOOP_VEL_MAX + 1e-9);
        offsets.push(v.offset);
        factors.push(v.vel / n.vel);
        // déterministe
        expect(loopVariation(pattern, track, loop, i, n)).toEqual(v);
      });
    }
    // corrélation placement/dynamique négative par construction
    expect(corr(offsets, factors)).toBeLessThan(-0.15);
    // première boucle intacte
    expect(loopVariation(pattern, track, 0, 0, pattern.notes.mel1[0]))
      .toEqual({ vel: 0.7, offset: 0, drop: false });
  });

  it('live = render = MIDI : notes en slide variées comme en plat', () => {
    const p = newProject('slide');
    const bass = makeBassTrack('sub');
    bass.id = 'bass1';
    p.tracks = [bass];
    p.patterns = [{
      id: 'pat1', name: 'A', length: 16,
      notes: {
        [bass.id]: [
          { step: 0, len: 4, pitch: 41, vel: 0.9 },
          { step: 4, len: 4, pitch: 44, vel: 0.8, slide: true },
          { step: 8, len: 4, pitch: 41, vel: 0.85 },
        ],
      },
    }];
    p.sections = [{ id: 's1', name: 'S', patternId: 'pat1', bars: 4, muted: [], fx: {} } as Project['sections'][number]];
    const chained = collectEvents(p, { mode: 'song', from: 0, to: 64 })
      .filter((e) => e.track.id === bass.id && e.step >= 16 && e.step < 32);
    const flat = collectEvents(p, { mode: 'song', from: 0, to: 64, flat: true })
      .filter((e) => e.track.id === bass.id && e.step >= 16 && e.step < 32);
    const chainNote = chained[0].chain?.[0];
    const flatNote = flat.find((e) => e.pitch === 44);
    expect(chainNote).toBeDefined();
    expect(flatNote).toBeDefined();
    expect(chainNote!.vel).toBeCloseTo(flatNote!.vel, 9);
    expect(chainNote!.step).toBeCloseTo(flatNote!.step, 9);
  });
});

describe('v4 brillance continue selon la vélocité', () => {
  it('courbe monotone, bornée, neutre au jeu habituel', () => {
    const vs = [0, 0.2, 0.4, 0.6, 0.8, 1].map(velocityBrightness);
    for (let i = 1; i < vs.length; i++) expect(vs[i]).toBeGreaterThan(vs[i - 1]);
    expect(vs[0]).toBeCloseTo(0.62);
    expect(velocityBrightness(0.65)).toBeCloseTo(1, 1);
    expect(vs[5]).toBeCloseTo(1.37);
    // continuité : pas de saut de couche
    expect(Math.abs(velocityBrightness(0.62) - velocityBrightness(0.61))).toBeLessThan(0.02);
    expect(brightnessCutoff(8000, 69, 0.3)).toBeLessThan(brightnessCutoff(8000, 69, 0.9));
    expect(brightnessCutoff(20000, 96, 1)).toBeLessThanOrEqual(18000);
  });

  it('membrane : modes aigus et niveau suivent la frappe', () => {
    expect(membraneModeTilt(0.9, 6)).toBeGreaterThan(membraneModeTilt(0.3, 6) * 2);
    expect(membraneModeTilt(0.6, 0)).toBe(1);
    const peak = (vel: number) => Math.max(...renderMembrane(45, { seconds: 0.3, velocity: vel }).map(Math.abs));
    expect(peak(0.9)).toBeGreaterThan(peak(0.3) + 0.2);
    expect(peak(1)).toBeLessThanOrEqual(0.92 + 1e-6);
  });
});

describe('v4 profondeur par rôle', () => {
  const frontToBack: TrackRole[] = ['kick', 'bass', 'melody', 'arp', 'counter', 'chords', 'pad'];

  it('plans ordonnés : send croissant, LP décroissant, pré-delay décroissant', () => {
    const depths = frontToBack.map((r) => ROLE_DEPTH[r]);
    for (let i = 1; i < depths.length; i++) expect(depths[i]).toBeGreaterThan(depths[i - 1]);
    const harmonic: TrackRole[] = ['melody', 'arp', 'counter', 'chords', 'pad'];
    const sends = harmonic.map((r) => depthPlacement(r).reverb);
    const cuts = harmonic.map((r) => depthPlacement(r).highCut);
    const predelays = harmonic.map((r) => depthPredelayMs(r));
    for (let i = 1; i < harmonic.length; i++) {
      expect(sends[i]).toBeGreaterThan(sends[i - 1]);
      expect(cuts[i]).toBeLessThan(cuts[i - 1]);
      expect(predelays[i]).toBeLessThanOrEqual(predelays[i - 1]);
    }
    // premier plan sec et clair, fond large et sombre
    expect(depthPlacement('kick').reverb).toBeLessThanOrEqual(0.02);
    expect(depthPlacement('pad').width).toBeGreaterThan(depthPlacement('melody').width);
    expect(depthPlacement('pad').eqHigh).toBeLessThan(depthPlacement('melody').eqHigh);
    expect(depthPredelayMs(undefined)).toBe(0);
  });

  it('suggestions appliquées ordonnées, LP jamais éclairci, verrou respecté', () => {
    const p = newProject('depth');
    const mk = (role: TrackRole, id: string) => {
      const t = role === 'kick' ? makeDrumTrack('kick') : role === 'bass' ? makeBassTrack('sub') : makeSynthTrack(role as 'melody', 'keys');
      t.id = id;
      return t;
    };
    const melody = mk('melody', 'm'); const chords = mk('chords', 'c');
    const pad = mk('pad', 'pd'); const counter = mk('counter', 'ct');
    pad.mixer.highCut = 6000; // genre déjà sombre : ne pas ré-éclaircir
    melody.mixer.reverb = 0.37;
    melody.mixer.lockedFxParams = ['reverb'];
    p.tracks = [melody, counter, chords, pad];
    const { project } = applyAutoEffectsRack(p, defaultEffectsRackState());
    const byId = (id: string) => project.tracks.find((t) => t.id === id)!;
    expect(byId('m').mixer.reverb).toBe(0.37); // verrou manuel intact
    expect(byId('ct').mixer.reverb).toBeLessThan(byId('c').mixer.reverb);
    expect(byId('c').mixer.reverb).toBeLessThan(byId('pd').mixer.reverb);
    expect(byId('pd').mixer.highCut).toBe(6000);
    expect(byId('c').mixer.highCut).toBeLessThanOrEqual(10500);
    expect(byId('m').mixer.highCut).toBeGreaterThan(byId('pd').mixer.highCut);
    // suggestions brutes : aucun send harmonique au même plan
    const sends = suggestEffects(p, defaultEffectsRackState())
      .filter((s) => s.effect === 'reverb')
      .map((s) => s.params.reverb!);
    expect(new Set(sends).size).toBeGreaterThanOrEqual(3);
  });

  it('retours génériques alignés anti-cartoon (sombre, pré-delay, LP delay)', () => {
    const p = newProject('generic');
    const { fx } = suggestReturnsAndMaster(p);
    expect(fx.reverbPredelayMs).toBeGreaterThanOrEqual(52);
    expect(fx.reverbTone).toBeLessThanOrEqual(0.5);
    // delay LP = 1200 + tone*9000 ≈ 3,5 kHz
    expect(1200 + (fx.delayTone ?? 1) * 9000).toBeLessThan(4000);
  });
});

describe('v4 glue analogique mesurée', () => {
  it('saturation parallèle : corps monté, crêtes ~unité, pas de clipping', () => {
    for (const sat of [0.15, 0.3, 0.6, 1]) {
      // dépendante du niveau : gain faible > gain crête
      expect(parallelTapeSample(0.1, sat) / 0.1).toBeGreaterThan(parallelTapeSample(0.9, sat) / 0.9);
      // bornée : entrée pleine échelle ne dépasse pas 1
      expect(Math.abs(parallelTapeSample(1, sat))).toBeLessThanOrEqual(1);
      expect(Math.abs(parallelTapeSample(-1, sat))).toBeLessThanOrEqual(1);
      expect(parallelTapeSample(0, sat)).toBe(0);
    }
    // avant compensation : x=0,9 sat 0,3 donnait 1,05 ; maintenant < 0,9
    expect(parallelTapeSample(0.9, 0.3)).toBeLessThan(0.9);
    expect(parallelTapeSample(0.1, 0.3)).toBeGreaterThan(0.1);
    expect(tapeBlend(0)).toBe(0);
    expect(tapeDryGain(0)).toBe(1);
    // asymétrie douce : harmoniques paires, bornée
    expect(Math.abs(tapeSample(0.5, 0.3) + tapeSample(-0.5, 0.3))).toBeGreaterThan(0.005);
    expect(Math.abs(tapeSample(0.5, 0.3) + tapeSample(-0.5, 0.3))).toBeLessThan(0.05);
    const curve = tapeCurve(0.3);
    expect(Math.max(...curve.map(Math.abs))).toBeLessThan(0.75);
  });

  it('wow/flutter : seulement si lofi, borné ~3 cents', () => {
    expect(wowFlutterDepth(0).enabled).toBe(false);
    expect(wowFlutterDepth(0.01).enabled).toBe(false);
    expect(wowFlutterDepth(0.3).enabled).toBe(true);
    expect(wowFlutterDepth(1).maxCents).toBeLessThanOrEqual(3.1);
    expect(wowFlutterDepth(0.3).maxCents).toBeLessThan(wowFlutterDepth(0.6).maxCents);
    expect(wowFlutterDepth(Number.NaN).enabled).toBe(false);
  });

  it('bruit d’air vinyle : stéréo décorrélé, RMS et crête bornés', () => {
    const sr = 44100;
    const n = sr * 2;
    const out = vinylize(
      { sampleRate: sr, channels: [new Float32Array(n), new Float32Array(n)] },
      { amount: 0.7, seed: 11, width: 0.6 },
    );
    const [l, r] = out.channels;
    const rmsDb = (c: Float32Array) => 10 * Math.log10(c.reduce((a, x) => a + x * x, 0) / c.length);
    expect(rmsDb(l)).toBeGreaterThan(-54);
    expect(rmsDb(l)).toBeLessThan(-46);
    expect(Math.max(...l.map(Math.abs))).toBeLessThan(0.08);
    // avant : corrélation L/R = 1,000 (mono collé au centre)
    expect(Math.abs(corr([...l], [...r]))).toBeLessThan(0.2);
  });
});
