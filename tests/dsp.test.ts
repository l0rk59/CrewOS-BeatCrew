import { describe, expect, it } from 'vitest';
import { renderDrum } from '../src/audio/dsp/drums';
import { decodeWav, encodeWav } from '../src/audio/dsp/wav';
import { detectKey, detectOnsets, estimateBpm, measureLoudness, classifyHit } from '../src/audio/dsp/analysis';
import { pitchShift, timeStretch, equalSlices, gridSlices } from '../src/audio/dsp/edit';
import { vinylize } from '../src/audio/dsp/vinyl';
import { makeImpulse } from '../src/audio/dsp/impulse';
import { drumSound } from '../src/core/presets';
import type { AudioData, DrumType } from '../src/core/types';
import { buildChord, chordName, nameToMidi, midiToName, voiceChord, snapToScale } from '../src/core/theory';
import { swingStep, collectEvents, chainInfo } from '../src/core/timeline';
import { newProject } from '../src/core/project';
import { projectToMidi } from '../src/audio/midi';

const SR = 44100;

function sine(freq: number, seconds: number, amp = 0.5, sr = SR): AudioData {
  const n = Math.floor(seconds * sr);
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = Math.sin((2 * Math.PI * freq * i) / sr) * amp;
  return { sampleRate: sr, channels: [c, new Float32Array(c)] };
}

function clicks(bpm: number, seconds: number, sr = SR): AudioData {
  const n = Math.floor(seconds * sr);
  const c = new Float32Array(n);
  const period = (60 / bpm) * sr;
  for (let k = 0; k * period < n; k++) {
    const s = Math.floor(k * period);
    for (let i = 0; i < 400 && s + i < n; i++) c[s + i] = Math.sin(i * 0.3) * Math.exp(-i / 60) * 0.9;
  }
  return { sampleRate: sr, channels: [c] };
}

describe('theory', () => {
  it('names chords', () => {
    expect(chordName([5, 8, 0])).toBe('Fm');
    expect(chordName([5, 8, 0, 3])).toBe('Fm7');
    expect(chordName([0, 4, 7, 11])).toBe('Cmaj7');
    expect(chordName([7, 11, 2, 5])).toBe('G7');
    expect(chordName([11, 2, 5])).toBe('Bdim');
  });

  it('builds diatonic chords', () => {
    const fMinor = { root: 5, scale: 'minor' as const };
    expect(buildChord(fMinor, { degree: 0 }).name).toBe('Fm');
    expect(buildChord(fMinor, { degree: 5 }).name).toBe('C#');
    expect(buildChord(fMinor, { degree: 4, scale: 'harmonicMinor' }).name).toBe('C');
    expect(buildChord({ root: 0, scale: 'major' }, { degree: 1, size: 4 }).name).toBe('Dm7');
  });

  it('parses and prints notes', () => {
    expect(nameToMidi('C4')).toBe(60);
    expect(nameToMidi('F#3')).toBe(54);
    expect(nameToMidi('Bb2')).toBe(46);
    expect(nameToMidi('Ré4')).toBe(62);
    expect(midiToName(61)).toBe('C#4');
    expect(snapToScale(61, { root: 0, scale: 'major' })).toBe(60);
  });

  it('voices chords smoothly', () => {
    const a = voiceChord([0, 4, 7], null);
    const b = voiceChord([5, 9, 0], a);
    const move = b.reduce((s, p, i) => s + Math.abs(p - a[i]), 0);
    expect(move).toBeLessThanOrEqual(6);
  });
});

describe('drum synthesis', () => {
  const types: DrumType[] = ['kick', 'kick808', 'snare', 'clap', 'snap', 'rim', 'hat', 'openhat', 'ride', 'crash', 'tom', 'conga', 'perc', 'cowbell', 'shaker', 'woodblock', 'riser', 'impact'];
  for (const type of types) {
    it(`renders ${type}`, () => {
      const d = renderDrum(drumSound(type), SR);
      expect(d.length).toBeGreaterThan(100);
      let peak = 0;
      let finite = true;
      for (const v of d) {
        if (!Number.isFinite(v)) finite = false;
        peak = Math.max(peak, Math.abs(v));
      }
      expect(finite).toBe(true);
      expect(peak).toBeGreaterThan(0.3);
      expect(peak).toBeLessThanOrEqual(1);
    });
  }

  it('classifies kicks, snares and hats', () => {
    const mk = (t: DrumType) => ({ sampleRate: SR, channels: [renderDrum(drumSound(t), SR)] });
    expect(classifyHit(mk('kick'))).toBe('kick');
    expect(classifyHit(mk('hat'))).toBe('hat');
    expect(['snare', 'other']).toContain(classifyHit(mk('snare')));
  });
});

describe('wav', () => {
  it('round-trips 16 and 24 bit', () => {
    const a = sine(440, 0.1);
    for (const bits of [16, 24] as const) {
      const bytes = encodeWav(a, bits);
      const b = decodeWav(bytes)!;
      expect(b.sampleRate).toBe(SR);
      expect(b.channels.length).toBe(2);
      expect(b.channels[0].length).toBe(a.channels[0].length);
      expect(Math.abs(b.channels[0][100] - a.channels[0][100])).toBeLessThan(0.001);
    }
  });
});

describe('analysis', () => {
  it('finds onsets of clicks', () => {
    const on = detectOnsets(clicks(120, 4));
    expect(on.length).toBeGreaterThanOrEqual(7);
    expect(on.length).toBeLessThanOrEqual(9);
    expect(Math.abs(on[1] - on[0] - 0.5)).toBeLessThan(0.03);
  });

  it('estimates tempo', () => {
    for (const bpm of [90, 120, 140]) {
      const est = estimateBpm(clicks(bpm, 12));
      const ok = [bpm, bpm * 2, bpm / 2].some((b) => Math.abs(est.bpm - b) < 2);
      expect(ok, `got ${est.bpm} for ${bpm}`).toBe(true);
    }
  });

  it('detects a key', () => {
    // A minor triad + scale tones over time
    const sr = 22050;
    const n = sr * 3;
    const c = new Float32Array(n);
    const notes = [57, 60, 64, 69, 72, 76, 59, 62];
    for (let i = 0; i < n; i++) {
      let s = 0;
      notes.forEach((m, k) => {
        const f = 440 * Math.pow(2, (m - 69) / 12);
        s += Math.sin((2 * Math.PI * f * i) / sr) * (k < 6 ? 0.12 : 0.04);
      });
      c[i] = s;
    }
    const key = detectKey({ sampleRate: sr, channels: [c] });
    expect(['Am', 'C']).toContain(key.name);
  });

  it('measures loudness', () => {
    const quiet = measureLoudness(sine(1000, 5, 0.1));
    const loud = measureLoudness(sine(1000, 5, 0.316));
    expect(Math.abs(loud.lufs - quiet.lufs - 10)).toBeLessThan(0.3);
    // a 1 kHz sine at -20 dBFS peak in both channels reads about -20.4 LUFS
    expect(quiet.lufs).toBeGreaterThan(-22);
    expect(quiet.lufs).toBeLessThan(-19);
    expect(Math.abs(quiet.peakDb + 20)).toBeLessThan(0.1);
  });
});

describe('editing', () => {
  it('time-stretches to the right length', () => {
    const a = sine(220, 1);
    const b = timeStretch(a, 1.5);
    expect(Math.abs(b.channels[0].length / a.channels[0].length - 1.5)).toBeLessThan(0.01);
    const c = pitchShift(a, 3);
    expect(c.channels[0].length).toBe(a.channels[0].length);
  });

  it('slices', () => {
    expect(equalSlices(2, 4)).toEqual([0, 0.5, 1, 1.5]);
    expect(gridSlices(2, 120, 1)).toEqual([0, 0.5, 1, 1.5]);
  });

  it('presses vinyl and builds impulses without NaN', () => {
    const v = vinylize(sine(330, 0.5), { amount: 0.8, seed: 3 });
    expect(v.channels[0].every((x) => Number.isFinite(x))).toBe(true);
    const ir = makeImpulse(SR, 1.5, 0.5);
    expect(ir.channels[1].length).toBeGreaterThan(SR);
  });
});

describe('timeline', () => {
  it('swings odd sixteenths', () => {
    expect(swingStep(0, 66)).toBe(0);
    expect(swingStep(1, 50)).toBe(1);
    expect(swingStep(1, 66)).toBeCloseTo(1.32, 5);
    expect(swingStep(2, 66)).toBe(2);
    expect(swingStep(3, 75)).toBeCloseTo(3.5, 5);
  });

  it('collects pattern events across loops and builds slide chains', () => {
    const p = newProject();
    const bass = p.tracks.find((t) => t.kind === 'bass')!;
    const pat = p.patterns[0];
    pat.notes[bass.id] = [
      { step: 0, len: 4, pitch: 41, vel: 1 },
      { step: 4, len: 4, pitch: 44, vel: 1, slide: true },
      { step: 12, len: 2, pitch: 41, vel: 1 },
    ];
    const info = chainInfo(pat.notes[bass.id]);
    expect(info.continuation.size).toBe(1);
    const ev = collectEvents(p, { mode: 'pattern', patternId: pat.id, from: 0, to: 128 });
    const bassEv = ev.filter((e) => e.track.id === bass.id);
    expect(bassEv.length).toBe(4);
    expect(bassEv[0].chain?.length).toBe(1);
    expect(bassEv[0].end).toBe(8);
  });

  it('writes a MIDI file', () => {
    const p = newProject();
    const kick = p.tracks[0];
    p.patterns[0].notes[kick.id] = [{ step: 0, len: 1, pitch: 60, vel: 1 }, { step: 8, len: 1, pitch: 60, vel: 0.8 }];
    const midi = projectToMidi(p, 'pattern', p.patterns[0].id);
    expect(String.fromCharCode(...midi.slice(0, 4))).toBe('MThd');
    expect(midi.length).toBeGreaterThan(40);
  });
});

describe('wav metadata', () => {
  it('writes a LIST/INFO chunk that readers skip and that names the AI generation', async () => {
    const { encodeWav, decodeWav } = await import('../src/audio/dsp/wav');
    const audio = { sampleRate: 44100, channels: [new Float32Array(1000).fill(0.25), new Float32Array(1000).fill(-0.25)] };
    const bytes = encodeWav(audio, 16, { title: 'Brume de minuit', software: 'BeatCrew', comment: 'AI-generated content' });
    const text = new TextDecoder().decode(bytes.subarray(0, 200));
    expect(text).toContain('LIST');
    expect(text).toContain('INFO');
    expect(text).toContain('Brume de minuit');
    expect(text).toContain('AI-generated content');
    const back = decodeWav(bytes)!;
    expect(back.channels.length).toBe(2);
    expect(back.channels[0].length).toBe(1000);
    expect(back.channels[0][10]).toBeCloseTo(0.25, 2);
    expect(back.channels[1][10]).toBeCloseTo(-0.25, 2);
  });
});

describe('sound palette', () => {
  it('every drum machine makes every drum, cleanly and differently', async () => {
    const { describe: timbre, distance } = await import('../scripts/eval/sound-variety');
    const models = ['classic', 'analog', 'digital', 'acoustic', 'dusty', 'hard'] as const;
    for (const type of ['kick', 'snare', 'clap', 'hat', 'openhat', 'tom', 'conga', 'rim', 'cowbell', 'shaker', 'bongo', 'tambourine', 'clave', 'triangle'] as DrumType[]) {
      const prints: number[][] = [];
      for (const model of models) {
        const d = renderDrum(drumSound(type, { model, seed: 7 }), SR);
        expect(d.length).toBeGreaterThan(100);
        let peak = 0;
        for (const x of d) {
          expect(Number.isFinite(x)).toBe(true);
          peak = Math.max(peak, Math.abs(x));
        }
        expect(peak).toBeGreaterThan(0.2);
        expect(peak).toBeLessThanOrEqual(1);
        prints.push(timbre(d));
      }
      // kicks, snares, claps and hats sound different from one machine to the next
      if (['kick', 'snare', 'hat'].includes(type)) {
        const far = prints.slice(1).filter((p) => distance(p, prints[0]) > 2).length;
        expect(far).toBeGreaterThanOrEqual(3);
      }
    }
  }, 180000); // 84 rendus + empreintes timbre : ~31 s seul, >60 s sous workers parallèles

  it('spectral timbres have the harmonics of their instrument', async () => {
    const { timbreHarmonics } = await import('../src/audio/dsp/timbres');
    // a clarinet's low register: odd harmonics far above the even ones
    const cl = timbreHarmonics('clarinet', 147, 44100);
    expect(cl[3]).toBeGreaterThan(cl[2] * 3);
    expect(cl[5]).toBeGreaterThan(cl[4] * 3);
    // an organ plays from its 16' foot: the 8' (harmonic 2) is there, harmonic 5 is not
    const org = timbreHarmonics('organ-jazz', 220, 44100);
    expect(org[2]).toBeGreaterThan(0.9);
    expect(org[5]).toBe(0);
    // a choir singing "ah": the harmonics near 800 Hz stand above those near 2 kHz
    const ah = timbreHarmonics('choir-ah', 200, 44100);
    expect(ah[4]).toBeGreaterThan(ah[10] * 4);
  });

  it('two beats of the same style get different kits and basses', async () => {
    const { buildKit, makeBass } = await import('../src/agents/music/sounds');
    const { genreById } = await import('../src/agents/genres');
    const { Rng } = await import('../src/core/random');
    const { describe: timbre, distance } = await import('../scripts/eval/sound-variety');
    const g = genreById('trap');
    const kicks: number[][] = [];
    const basses = new Set<string>();
    for (let b = 0; b < 8; b++) {
      const kit = buildKit(g, 'sombre', new Rng(100 + b * 31));
      const kick = kit.find((t) => t.role === 'kick')!;
      kicks.push(timbre(renderDrum(kick.drum!, SR)));
      basses.add(makeBass(g, 'sombre', new Rng(200 + b * 17)).bass!.preset);
    }
    const d: number[] = [];
    for (let i = 0; i < kicks.length; i++) for (let j = i + 1; j < kicks.length; j++) d.push(distance(kicks[i], kicks[j]));
    expect(d.reduce((a, b) => a + b, 0) / d.length).toBeGreaterThan(3);
    expect(basses.size).toBeGreaterThanOrEqual(2);
  });
});
