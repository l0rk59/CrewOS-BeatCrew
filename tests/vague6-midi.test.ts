// Vague 6 : import MIDI multi-pistes, cartes tempo/signature, aller-retour.
import { describe, expect, it } from 'vitest';
import { importMidiToProject, parseMidi } from '../src/audio/midi-import';
import { projectToMidi } from '../src/audio/midi';
import { newProject } from '../src/core/project';

function vlq(n: number): number[] {
  const bytes = [n & 0x7f];
  let v = n >> 7;
  while (v > 0) { bytes.unshift((v & 0x7f) | 0x80); v >>= 7; }
  return bytes;
}
function chunk(id: string, data: number[]): number[] {
  return [...id].map((c) => c.charCodeAt(0)).concat(
    [(data.length >>> 24) & 0xff, (data.length >>> 16) & 0xff, (data.length >>> 8) & 0xff, data.length & 0xff], data);
}
function track(events: Array<[number, number[]]>): number[] {
  const data: number[] = [];
  let last = 0;
  for (const [tick, bytes] of events.sort((a, b) => a[0] - b[0])) {
    data.push(...vlq(tick - last), ...bytes);
    last = tick;
  }
  data.push(0, 0xff, 0x2f, 0);
  return chunk('MTrk', data);
}
const name = (s: string) => [0xff, 0x03, s.length, ...[...s].map((c) => c.charCodeAt(0))];
const tempo = (bpm: number) => { const mpq = Math.round(60000000 / bpm); return [0xff, 0x51, 3, (mpq >> 16) & 0xff, (mpq >> 8) & 0xff, mpq & 0xff]; };
const sig = (num: number, denPow: number) => [0xff, 0x58, 4, num, denPow, 24, 8];
const on = (ch: number, pitch: number, vel = 100) => [0x90 | ch, pitch, vel];
const off = (ch: number, pitch: number) => [0x80 | ch, pitch, 0];

function buildMidi(): Uint8Array {
  const ppq = 96;
  const conductor = track([[0, name('Test Song')], [0, tempo(120)], [0, sig(4, 2)], [ppq * 16, tempo(90)], [ppq * 16, sig(3, 2)]]);
  const drums = track([
    [0, name('Drums')],
    [0, on(9, 36)], [24, off(9, 36)], [48, on(9, 38)], [72, off(9, 38)],
    [96, on(9, 42)], [120, off(9, 42)], [ppq * 4, on(9, 36)], [ppq * 4 + 24, off(9, 36)],
  ]);
  const bass = track([
    [0, name('Sub Bass')], [0, [0xc1, 38]],
    [0, on(1, 36)], [ppq, off(1, 36)], [ppq * 2, on(1, 41)], [ppq * 3, off(1, 41)],
  ]);
  const chords = track([
    [0, name('Piano Chords')], [0, [0xc2, 0]],
    [0, on(2, 60)], [0, on(2, 64)], [0, on(2, 67)],
    [ppq * 4, off(2, 60)], [ppq * 4, off(2, 64)], [ppq * 4, off(2, 67)],
  ]);
  const lead = track([
    [0, name('Lead')], [0, [0xc3, 80]],
    [0, on(3, 72)], [ppq, off(3, 72)], [ppq, on(3, 74)], [ppq * 2, off(3, 74)],
  ]);
  const header = chunk('MThd', [0, 1, 0, 5, (ppq >> 8) & 0xff, ppq & 0xff]);
  return new Uint8Array([...header, ...conductor, ...drums, ...bass, ...chords, ...lead]);
}

describe('import MIDI', () => {
  it('assigne les rôles, éclate la batterie, lit tempo/signature', () => {
    const { project, report } = importMidiToProject(buildMidi(), 'test.mid');
    expect(report.bpm).toBe(120);
    expect(report.tempoPoints).toBe(2);
    expect(project.tempoMap).toEqual([{ step: 0, bpm: 120 }, { step: 64, bpm: 90 }]);
    expect(project.timeSigMap).toEqual([{ step: 0, stepsPerBar: 16 }, { step: 64, stepsPerBar: 12 }]);
    const roles = project.tracks.map((t) => t.role);
    expect(roles).toContain('kick');
    expect(roles).toContain('snare');
    expect(roles).toContain('hat');
    expect(roles).toContain('bass');
    expect(roles).toContain('chords');
    expect(roles).toContain('melody');
    expect(report.assignments.join(' ')).toContain('canal batterie éclaté');
    expect(report.notes).toBe(11);
  });

  it('aller-retour export -> import conserve notes et cartes', () => {
    const p = newProject('roundtrip');
    p.bpm = 120;
    p.tempoMap = [{ step: 0, bpm: 120 }, { step: 64, bpm: 90 }];
    p.timeSigMap = [{ step: 0, stepsPerBar: 16 }, { step: 64, stepsPerBar: 12 }];
    p.patterns[0]!.notes[p.tracks[0]!.id] = [{ step: 0, len: 1, pitch: 60, vel: 0.9 }];
    p.sections = [
      { id: 'a', name: 'A', patternId: p.patterns[0]!.id, bars: 4, muted: [], fx: {} },
      { id: 'b', name: 'B', patternId: p.patterns[0]!.id, bars: 4, muted: [], fx: {} },
    ];
    const bytes = projectToMidi(p, 'song');
    const parsed = parseMidi(bytes);
    expect(parsed.tempo.map((t) => t.bpm)).toEqual([120, 90]);
    expect(parsed.timeSig.map((t) => t.stepsPerBar)).toEqual([16, 12]);
    const { project } = importMidiToProject(bytes, 'roundtrip.mid');
    expect(project.tempoMap).toHaveLength(2);
  });

  it('rejette un fichier non MIDI avec un message clair', () => {
    expect(() => importMidiToProject(new Uint8Array([1, 2, 3]))).toThrow(/MThd/);
  });
});
