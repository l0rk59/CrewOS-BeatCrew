// Chantier anti-cartoon (verdict Lorenzo : WAV v2 « jeux vidéos /
// enfantin / cartoonesque »). Audit mesuré : sub 20-60 Hz ≈70 % de
// l'énergie, afro/amapiano >6 kHz ≈0 %, image quasi mono. Ces tests
// verrouillent les corrections cœur sonore : macros relatives au preset,
// cibles de mix par genre, registre/densité adultes, 808/log drum,
// choix d'instrument scoré anti-jouet. Les objectifs spectraux v3
// (20-60 Hz trap 45-55 %, afro 25-40 % ; >6 kHz 0,4-1 % ; side/mid
// 0,04-0,08) se vérifient sur WAV rendus, pas ici.
import { describe, expect, it } from 'vitest';
import { applyMacros, SYNTH_PRESETS } from '../src/core/presets';
import { makeBassTrack, makeDrumTrack, makeSynthTrack, newProject } from '../src/core/project';
import { Rng } from '../src/core/random';
import { genreById } from '../src/agents/genres';
import { balanceAgainstReference, matchTone, ruleMix, spectralGuardrail, spectralTargetsFor, targetFor, toneGaps } from '../src/agents/music/mixing';
import { bandShares, type BandShares } from '../src/audio/dsp/analysis';
import { applyRegisterCap, foldToCeiling, melodicCapFor } from '../src/agents/music/register';
import { scorePresetChoices } from '../src/agents/music/sounds';
import { expressionFor, generateMelody } from '../src/agents/music/melody';
import { generateBass } from '../src/agents/music/bass';
import { tileProgression } from '../src/agents/music/harmony';
import { modelLayer, renderModelNote } from '../src/audio/dsp/instruments';
import { BASS_808, LOG_DRUM } from '../src/audio/engine/voices';
import type { StyleReference } from '../src/agents/music/references';

describe('macros relatives au preset (P0)', () => {
  it('un piano mélancolique garde son air : cutoff relatif, plancher modèle', () => {
    const t = makeSynthTrack('melody', 'piano');
    applyMacros(t, { brightness: 0.42, body: 0.52, attack: 0.65, buzz: 0.28 }, 'agent');
    // avant : 2,2 kHz absolus pour tout le monde. Maintenant ~14 kHz.
    expect(t.synth!.cutoff).toBeGreaterThan(7000);
    expect(t.synth!.gain).toBeCloseTo(SYNTH_PRESETS.piano.patch.gain!, 1);
    // modèle : jamais de sub/noise ajoutés
    expect(t.synth!.sub).toBe(0);
    expect(t.synth!.noise).toBe(0);
  });

  it('un pad lent garde au moins 70 % de son attaque et son gain relatif', () => {
    const t = makeSynthTrack('pad', 'pad');
    applyMacros(t, { brightness: 0.42, body: 0.68, attack: 0.65, buzz: 0.28 }, 'agent');
    expect(t.synth!.attack).toBeGreaterThanOrEqual(0.65 * 0.7 - 0.001);
    // gain preset -12 + ~1 dB, pas le -7,5 absolu d'avant
    expect(t.synth!.gain).toBeGreaterThan(-12.5);
    expect(t.synth!.gain).toBeLessThan(-10);
    // sub relatif discret, pas 0,24 absolu
    expect(t.synth!.sub).toBeLessThan(0.1);
    // cutoff relatif au preset (2100 × ~0,8), pas 2,2 kHz pour tous
    expect(t.synth!.cutoff).toBeGreaterThan(1200);
    expect(t.synth!.cutoff).toBeLessThan(2100);
  });

  it('brillance idempotente et réversible (pas de dérive)', () => {
    const t = makeSynthTrack('chords', 'strings');
    const start = t.synth!.cutoff;
    applyMacros(t, { brightness: 0.42 }, 'agent');
    const dark = t.synth!.cutoff;
    applyMacros(t, { brightness: 0.42 }, 'agent');
    expect(t.synth!.cutoff).toBe(dark);
    applyMacros(t, { brightness: 0.58 }, 'agent');
    expect(Math.abs(t.synth!.cutoff - start)).toBeLessThanOrEqual(2);
  });

  it('decay drums/basse : mapping identité, plus d’inflation +20 %', () => {
    const kick = makeDrumTrack('kick', { sound: { decay: 0.55 } });
    applyMacros(kick, { body: 0.55 / 2.2 }, 'agent');
    expect(kick.drum!.decay).toBeCloseTo(0.55, 2);
    const log = makeBassTrack('logdrum');
    applyMacros(log, { body: 0.45 / 2.4 }, 'agent');
    expect(log.bass!.decay).toBeCloseTo(0.45, 2);
  });
});

describe('cibles de mix par genre (P0)', () => {
  it('basse trap -3,5 LU, afro kick reculé, shaker/perc remontés', () => {
    const trap = genreById('trap');
    const afro = genreById('afrobeats');
    const piano = genreById('amapiano');
    expect(targetFor('bass', trap)).toBe(-3.5);
    expect(targetFor('bass', afro)).toBe(-2);
    expect(targetFor('hat', afro)).toBe(-8.5);
    expect(targetFor('hat', piano)).toBe(-8.5);
    expect(targetFor('perc', piano)).toBe(-8);
    expect(targetFor('melody', trap)).toBe(-7.5);
    expect(targetFor('chords', trap)).toBe(-9);
    // hats trap reculés (aigus >6 kHz mesurés 3,6 % en v3), afro gardés
    expect(targetFor('hat', trap)).toBe(-14);
    expect(targetFor('hat', afro)).toBe(-8.5);
  });

  it('plafonds de correction relevés : basse -8 dB, hats +6 dB', () => {
    const p = newProject('test');
    const bass = p.tracks.find((t) => t.role === 'bass') ?? p.tracks[0]!;
    bass.role = 'bass';
    bass.mixer.volume = 0;
    const hat = makeDrumTrack('hat');
    hat.mixer.volume = 0;
    hat.mixer.eqHigh = 1.5;
    const proj = { ...p, tracks: [bass, hat] };
    const moved = balanceAgainstReference(proj, { sub: 12, lowMid: 0, presence: 0, high: -12 });
    expect(moved.project.tracks[0]!.mixer.volume).toBe(-8);
    expect(moved.project.tracks[1]!.mixer.eqHigh).toBe(6);
  });

  it('matchTone : eqLow master jusqu’à -4 (v6, corrections non empilées), jamais +2 ; air jusqu’à +3,5', () => {
    const bands = [50, 80, 125, 250, 500, 1000, 2000, 4000, 8000, 10000];
    const ref = { spectrum: { bands, db: bands.map(() => -20) } } as unknown as StyleReference;
    // sub énorme, aigus absents
    const ours = [0, 0, -20, -20, -20, -20, -20, -20, -45, -45];
    const eq = matchTone(ours, bands, ref, false);
    expect(eq.eqLow).toBe(-4);
    expect(eq.eqHigh).toBeGreaterThan(2);
    expect(eq.eqHigh).toBeLessThanOrEqual(3.5);
  });

  it('toneGaps pondéré en puissance : un sub concentré à 50 Hz ne se moyenne plus', () => {
    // Audit Welch 2026-12-17 : 57 % de l'énergie dans le tiers d'octave
    // 50 Hz, voisines vides — l'ancienne moyenne de dB voyait un écart
    // sub ≈ 0 et le mix ne corrigeait rien (20-60 Hz restait à 70 %).
    const bands = [31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000];
    const ref = { spectrum: { bands, db: bands.map(() => -20) } } as unknown as StyleReference;
    const ours = bands.map((b) => (b === 50 ? -2.4 : b >= 125 && b <= 1600 ? -20 : -30));
    expect(toneGaps(ours, bands, ref).sub).toBeGreaterThan(6);
    expect(matchTone(ours, bands, ref, false).eqLow).toBeLessThan(-2);
  });

  it('ruleMix : sends différenciés, pans réels, retours sombres', () => {
    const p = newProject('test');
    const mel = makeSynthTrack('melody', 'piano');
    const chords = makeSynthTrack('chords', 'epiano');
    const pad = makeSynthTrack('pad', 'pad');
    const perc = makeDrumTrack('conga', { role: 'perc' });
    const proj = { ...p, tracks: [mel, chords, pad, perc] };
    const ruled = ruleMix(proj, genreById('afrobeats'));
    const byRole = (r: string) => ruled.tracks.find((t) => t.role === r)!;
    expect(byRole('melody').mixer.reverb).toBeCloseTo(0.18);
    expect(byRole('pad').mixer.reverb).toBeCloseTo(0.3);
    expect(byRole('perc').mixer.reverb).toBeCloseTo(0.02); // une perc afro sèche
    expect(Math.abs(byRole('chords').mixer.pan)).toBeCloseTo(0.3);
    expect(ruled.fx.reverbTone).toBeLessThanOrEqual(0.42);
    expect(ruled.fx.reverbPredelayMs).toBeGreaterThanOrEqual(45);
    expect(ruled.fx.reverbPredelayMs).toBeLessThanOrEqual(70);
    expect(ruled.fx.delayFeedback).toBeLessThanOrEqual(0.28);
    // delay passe-bas 2,8-3,8 kHz : tone = 1200 + tone×9000
    const delayHz = 1200 + ruled.fx.delayTone * 9000;
    expect(delayHz).toBeGreaterThanOrEqual(2800);
    expect(delayHz).toBeLessThanOrEqual(3800);
  });

  it('kick decay par genre et pattern amapiano épars', () => {
    const kickOf = (id: string) => genreById(id).drums.find((d) => d.role === 'kick')!;
    expect(kickOf('afrobeats').sound?.decay).toBeCloseTo(0.55);
    expect(kickOf('amapiano').sound?.decay).toBeCloseTo(0.5);
    expect(kickOf('trap').sound?.decay).toBeCloseTo(0.65);
    for (const pat of kickOf('amapiano').patterns) {
      const beats = [0, 4, 8, 12].filter((i) => pat[i] === 'x').length;
      expect(beats).toBeLessThan(4);
    }
  });
});

describe('registre et densité adultes (P1)', () => {
  const chords = tileProgression(
    [{ tones: [9, 0, 4], name: 'Am', bar: 0, bars: 2 }, { tones: [5, 9, 0], name: 'F', bar: 2, bars: 2 }],
    8,
  );
  const key = { root: 9, scale: 'minor' as const };

  it('hook trap mélancolique : 3-5 notes/mesure en moyenne, registre borné', () => {
    const m = generateMelody(key, chords, {
      bars: 8, style: 'hook', density: 0.5, low: 60, high: 79,
      triplets: 0, complexity: 0.5, expression: expressionFor('mélancolique', 'trap'),
    }, new Rng(42));
    expect(m.notes.length / 8).toBeLessThanOrEqual(5.5);
    expect(Math.max(...m.notes.map((n) => n.pitch))).toBeLessThanOrEqual(79);
    expect(expressionFor('mélancolique', 'trap').register).toBe(-5);
  });

  it('riff afro : 4-6 notes/mesure en moyenne', () => {
    const m = generateMelody(key, chords, {
      bars: 8, style: 'riff', density: 0.55, low: 62, high: 81,
      triplets: 0, complexity: 0.5, expression: expressionFor('chill', 'afrobeats'),
    }, new Rng(7));
    expect(m.notes.length / 8).toBeLessThanOrEqual(6.5);
    expect(m.notes.length / 8).toBeGreaterThanOrEqual(3);
  });

  it('vélocités mélodiques dynamiques (pas un plateau)', () => {
    const m = generateMelody(key, chords, {
      bars: 8, style: 'hook', density: 0.5, low: 60, high: 79,
      triplets: 0, complexity: 0.5, expression: expressionFor('mélancolique', 'trap'),
    }, new Rng(3));
    const vels = m.notes.map((n) => n.vel);
    expect(Math.max(...vels) - Math.min(...vels)).toBeGreaterThan(0.15);
  });
});

describe('808 et log drum (P1)', () => {
  it('constantes : saturation parallèle HP150, tau 0,25-0,36, harmoniques réelles, log bois', () => {
    expect(BASS_808.gritHighpassHz).toBe(150);
    expect(BASS_808.tauMin).toBeGreaterThanOrEqual(0.25);
    expect(BASS_808.tauMax).toBeLessThanOrEqual(0.36);
    // fondamental reculé, harmoniques 2/3 qui répartissent vers 60-500 Hz
    expect(BASS_808.fund).toBeLessThan(1);
    expect(BASS_808.harm2).toBeGreaterThanOrEqual(0.3);
    expect(BASS_808.harm3).toBeGreaterThanOrEqual(0.15);
    expect(LOG_DRUM.dropSemitones).toBeGreaterThanOrEqual(3);
    expect(LOG_DRUM.dropSemitones).toBeLessThanOrEqual(5);
    expect(LOG_DRUM.dropTau).toBeCloseTo(0.035, 3);
    expect(LOG_DRUM.knockHz).toBeGreaterThanOrEqual(450);
    expect(LOG_DRUM.knockHz).toBeLessThanOrEqual(700);
    expect(LOG_DRUM.knockGain).toBeCloseTo(0.45);
    expect(LOG_DRUM.bodyHz).toBeGreaterThanOrEqual(200);
    expect(LOG_DRUM.bodyHz).toBeLessThanOrEqual(300);
  });

  it('trou avant le kick : la 808 se relâche avant le prochain coup', () => {
    const chords = tileProgression([{ tones: [9, 0, 4], name: 'Am', bar: 0, bars: 4 }], 4);
    const kick = [0, 10, 16, 26].map((step) => ({ step, len: 1, pitch: 60, vel: 1 }));
    const b = generateBass({ root: 9, scale: 'minor' }, chords, kick, {
      bars: 4, style: '808', glide: 0, octaveJumps: 0.2, low: 28, high: 43,
      complexity: 0.5, density: 0,
    }, new Rng(11));
    for (const n of b.notes) {
      for (const k of kick) {
        if (k.step > n.step + 0.5) expect(n.step + n.len).toBeLessThanOrEqual(k.step - 0.3 + 0.01);
      }
    }
  });
});

describe('instruments modélisés et choix scoré (P1)', () => {
  it('brillance continue selon la vélocité (4 pas, pas de saut binaire)', () => {
    const layers = [0.3, 0.5, 0.65, 0.8, 1].map((v) => modelLayer(v));
    expect(new Set(layers).size).toBeGreaterThanOrEqual(3);
    expect(layers[0]).toBe(0);
    expect(layers[layers.length - 1]).toBe(1);
  });

  it('compensation de registre : l’aigu ne pic plus comme le médium', () => {
    const peak = (d: Float32Array) => { let m = 0; for (const x of d) m = Math.max(m, Math.abs(x)); return m; };
    const mid = peak(renderModelNote('piano', 60, 0.67));
    const high = peak(renderModelNote('piano', 84, 0.67));
    // -2 dB/octave au-dessus de 72 : à 84, environ -2 dB sous le médium
    expect(high).toBeLessThan(mid * 0.9);
    expect(high).toBeGreaterThan(mid * 0.6);
  });

  it('presets jouet pénalisés en trap sombre, moins en afro', () => {
    const dark = scorePresetChoices(['bells', 'piano', 'celesta', 'nylon'], {
      role: 'melody', mood: 'mélancolique', genreId: 'trap',
    });
    const bells = dark.find((s) => s.preset === 'bells')!;
    const piano = dark.find((s) => s.preset === 'piano')!;
    expect(piano.total).toBeGreaterThan(bells.total);
    expect(bells.reason).toContain('jouet');
    const afro = scorePresetChoices(['marimba'], { role: 'melody', mood: 'joyeux', genreId: 'afrobeats' })[0]!;
    const trapDark = scorePresetChoices(['marimba'], { role: 'melody', mood: 'sombre', genreId: 'trap' })[0]!;
    expect(afro.total).toBeGreaterThan(trapDark.total);
  });

  it('arpège cloches pénalisé aussi en amapiano (doublure octave aiguë)', () => {
    const bells = scorePresetChoices(['bells'], { role: 'arp', mood: 'joyeux', genreId: 'amapiano' })[0]!;
    const pluck = scorePresetChoices(['pluck'], { role: 'arp', mood: 'joyeux', genreId: 'amapiano' })[0]!;
    expect(pluck.total).toBeGreaterThan(bells.total);
    expect(bells.reason).toContain('jouet');
  });
});

describe('garde-fou spectral en parts d’énergie (itération v3)', () => {
  const shares = (over: Partial<BandShares>): BandShares => ({
    sub: 0.5, low: 0.15, lowMid: 0.2, mid: 0.1, presence: 0.04, air: 0.01, sideMid: 0.06, midEnergy: 0.01, ...over,
  });
  const projectWith = () => {
    const p = newProject('test');
    const bass = makeSynthTrack('bass', 'piano');
    const kick = makeDrumTrack('kick');
    const hat = makeDrumTrack('hat');
    const mel = makeSynthTrack('melody', 'flute');
    const chords = makeSynthTrack('chords', 'epiano');
    for (const t of [bass, kick, hat, mel, chords]) t.mixer.volume = -10;
    return { ...p, tracks: [kick, bass, hat, mel, chords] };
  };

  it('bandShares : sinus 49 Hz + 98 Hz + 8 kHz, parts et side/mid justes', () => {
    const sr = 44100;
    const n = sr * 2;
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const mono = Math.sin(2 * Math.PI * 49 * t) + 0.5 * Math.sin(2 * Math.PI * 98 * t);
      L[i] = mono + 0.2 * Math.sin(2 * Math.PI * 8000 * t);
      R[i] = mono + 0.05 * Math.sin(2 * Math.PI * 8000 * t);
    }
    const s = bandShares({ sampleRate: sr, channels: [L, R] });
    // puissances : 1 / 0,25 / 0,01 → sub ~79 %, low ~20 %, air ~0,8 %
    expect(s.sub).toBeGreaterThan(0.72);
    expect(s.sub).toBeLessThan(0.86);
    expect(s.low).toBeGreaterThan(0.14);
    expect(s.low).toBeLessThan(0.27);
    expect(s.air).toBeGreaterThan(0.003);
    expect(s.air).toBeLessThan(0.02);
    expect(s.sideMid).toBeGreaterThan(0.002);
    expect(s.sideMid).toBeLessThan(0.02);
  });

  it('trap v3 mesuré (sub 68 %, air 3,6 %, side/mid 0,02) : corrections bornées mais efficaces', () => {
    const p = projectWith();
    const g = spectralGuardrail(p, genreById('trap'), shares({ sub: 0.684, low: 0.104, air: 0.036, sideMid: 0.02 }));
    expect(g.moved).toBe(true);
    const byRole = (r: string) => g.project.tracks.find((t) => t.role === r)!;
    expect(byRole('bass').mixer.volume).toBeLessThan(-11);
    expect(byRole('kick').mixer.volume).toBeLessThan(-10);
    expect(g.project.master.eqLow).toBeLessThan(-1);
    expect(byRole('hat').mixer.eqHigh).toBeLessThan(-2);
    expect(byRole('hat').mixer.highCut).toBeLessThanOrEqual(10000); // v6 : air préservé
    expect(byRole('hat').mixer.volume).toBeLessThan(-10);
    expect(g.project.master.eqHigh).toBeLessThan(0);
    // largeur : pans/widths ouverts, master élargi mais borné
    expect(Math.abs(byRole('chords').mixer.pan)).toBeGreaterThanOrEqual(0.3);
    expect(byRole('melody').mixer.width).toBeGreaterThanOrEqual(0.5);
    expect(g.project.master.width).toBeGreaterThan(1);
    expect(g.project.master.width).toBeLessThanOrEqual(1.3); // v6 : plus de chasing x1,75
    expect(g.lines.join(' ')).toContain('sub 20-60');
  });

  it('amapiano dans les cibles : le garde-fou ne touche à rien', () => {
    const p = projectWith();
    const g = spectralGuardrail(p, genreById('amapiano'), shares({ sub: 0.30, low: 0.165, air: 0.0109, sideMid: 0.067 }));
    expect(g.moved).toBe(false);
    expect(g.project.master.eqLow).toBe(p.master.eqLow);
  });

  it('afro sub en excès mais air à préserver : basse reculée, hats non éteints', () => {
    const p = projectWith();
    const g = spectralGuardrail(p, genreById('afrobeats'), shares({ sub: 0.521, low: 0.226, air: 0.0124, sideMid: 0.026 }));
    expect(g.moved).toBe(true);
    const hat = g.project.tracks.find((t) => t.role === 'hat')!;
    // air 1,24 % dans la cible afro (≤1,4) : pas de coupe hats
    expect(hat.mixer.eqHigh).toBeGreaterThanOrEqual(0);
    expect(hat.mixer.volume).toBe(-10);
    expect(g.project.tracks.find((t) => t.role === 'bass')!.mixer.volume).toBeLessThan(-11);
  });

  it('verrous respectés : volume basse verrouillé intact', () => {
    const p = projectWith();
    const lockedOf = (t: { role: string }) => new Set(t.role === 'bass' ? ['volume', 'eqLow'] : []);
    const g = spectralGuardrail(p, genreById('trap'), shares({ sub: 0.684, air: 0.036, sideMid: 0.02 }),
      { lockedOf: lockedOf as never });
    expect(g.project.tracks.find((t) => t.role === 'bass')!.mixer.volume).toBe(-10);
    // le master compense quand même
    expect(g.project.master.eqLow).toBeLessThan(-1);
  });

  it('cibles par genre : trap 45-55, afro/amapiano 25-40, blueprint doux', () => {
    expect(spectralTargetsFor('trap').sub).toEqual([0.45, 0.55]);
    expect(spectralTargetsFor('afrobeats').sub).toEqual([0.25, 0.4]);
    expect(spectralTargetsFor('amapiano').air[1]).toBeGreaterThanOrEqual(0.014);
    // v8 : plancher largeur blueprint relevé à 0,04 (raga morceau
    // quasi mono 0,014 avec l'ancien plancher 0,025, reps 0,040)
    expect(spectralTargetsFor('trap', true).width[0]).toBe(0.04);
  });
});

describe('cap registre en aval (itération v3)', () => {
  it('plafonds : trap sombre 79, afro/amapiano 81, trap joyeux/neutre 81 (sous-genres)', () => {
    expect(melodicCapFor('trap', 'mélancolique')).toEqual([60, 79]);
    expect(melodicCapFor('afrobeats', '')).toEqual([62, 81]);
    expect(melodicCapFor('amapiano', 'joyeux')).toEqual([62, 81]);
    // sous-genres réglables : festif/neutre/cloud gardent un plafond
    // adulte (81) au lieu du registre libre qui sonnait comptine
    expect(melodicCapFor('trap', 'joyeux')).toEqual([60, 81]);
    expect(melodicCapFor('trap', 'neutre')).toEqual([60, 81]);
    expect(foldToCeiling(93, 81)).toBe(81);
    expect(foldToCeiling(89, 79)).toBe(77);
  });

  it('applyRegisterCap replie flûte/kalimba/arpège cloches, basse intacte', () => {
    const p = newProject('test');
    const mel = makeSynthTrack('melody', 'flute');
    const arp = makeSynthTrack('arp', 'bells');
    const bass = makeSynthTrack('bass', 'piano');
    const proj = {
      ...p,
      tracks: [mel, arp, bass],
      patterns: [{
        id: 'pat1', name: 'hook', length: 64,
        notes: {
          [mel.id]: [{ step: 0, len: 2, pitch: 89, vel: 0.8 }, { step: 4, len: 2, pitch: 72, vel: 0.8 }],
          [arp.id]: [{ step: 0, len: 1, pitch: 93, vel: 0.4 }],
          [bass.id]: [{ step: 0, len: 4, pitch: 88, vel: 0.9 }],
        },
      }],
    } as never;
    const trap = applyRegisterCap(proj, 'trap', 'mélancolique');
    expect(trap.folded).toBe(2);
    const notes = (trap.project.patterns[0] as { notes: Record<string, Array<{ pitch: number }>> }).notes;
    expect(Math.max(...notes[mel.id].map((n) => n.pitch))).toBeLessThanOrEqual(79);
    expect(notes[arp.id][0].pitch).toBe(69); // 93 → 81 → 69, sous le plafond 79
    expect(notes[bass.id][0].pitch).toBe(88);
    const afro = applyRegisterCap(proj, 'amapiano', '');
    const afroNotes = (afro.project.patterns[0] as { notes: Record<string, Array<{ pitch: number }>> }).notes;
    expect(afroNotes[arp.id][0].pitch).toBe(81);
  });
});
