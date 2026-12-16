import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { makeSamplerTrack, newProject, normalizeProject } from '../src/core/project';
import { assertImportSize, checkWatermark, importAudio, packProject, unpackProject, PROJECT_IMPORT_LIMITS } from '../src/state/files';
import { decodeWav, encodeWav } from '../src/audio/dsp/wav';
import { parseSoundFont, sampleAudio } from '../src/audio/soundfont';
import { samples } from '../src/audio/samples';
import { produceBeat } from '../src/agents/producer';
import { SampleStore } from '../src/audio/samples';

function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

describe('normalizeProject: a valid project is untouched', () => {
  it('round-trips a new project with notes, automation, chords and crew meta', () => {
    const p = newProject('Test');
    const sampler = makeSamplerTrack('smp_abc', { name: 'Break', sampler: { mode: 'slices', slices: [0, 0.5, 1], sampleBpm: 140 } });
    p.tracks.push(sampler);
    p.library = ['smp_abc'];
    p.genre = 'trap';
    p.mood = 'sombre';
    p.swing = 58;
    p.swingUnit = 2;
    p.master.eqLowMid = -2;
    p.master.loudness = 'loud';
    p.tracks[0].mixer.volume = -60; // the silence sentinel
    p.tracks[0].mixer.width = 0.4;
    p.patterns[0].notes[p.tracks[0].id] = [
      { step: 0, len: 1, pitch: 60, vel: 0.9 },
      { step: 4.5, len: 2, pitch: 62, vel: 0.5, slide: true },
    ];
    p.patterns[0].part = 'hook';
    p.patterns[0].energy = 0.9;
    p.patterns[0].automation = { [p.tracks[0].id]: [{ param: 'volume', points: [{ step: 0, value: 0.2 }, { step: 32, value: 0.8 }] }] };
    p.chords = { [p.patterns[0].id]: [{ tones: [5, 8, 0], name: 'Fm', bar: 0, bars: 2 }] };
    p.crew = {
      energy: 0.7,
      complexity: 0.4,
      seed: 12345,
      structure: 'loop',
      vision: {
        lane: 'Trap mélodique',
        color: ['sombre', 'brillant'],
        signature: 'une cloche',
        palette: { melody: 'bells' },
        feel: { family: 'trap', pocket: 0.5, loose: 0.2, dynamics: 0.6, realGrooves: 12, realFills: 3 },
        harmonicRhythm: 1,
        plan: ['intro', 'hook'],
        notes: ['garder simple'],
      },
      review: { groove: 82 },
      progression: 'i bVI iv V',
      ear: { valence: -0.4, target: -0.5, tension: 0.3, color: 0.6 },
      reference: {
        name: 'Morceau de référence',
        profile: {
          seconds: 187.5,
          gridStart: 0.42,
          bpm: 140,
          bpmConfidence: 0.9,
          gridFit: 0.8,
          swing16: 54,
          swing8: 50,
          key: { root: 5, minor: true, confidence: 0.7 },
          chords: ['Fm', 'Db', 'Ab', 'Eb'],
          harmonicRhythm: 0.5,
          energy: [-6, -3, 0, -1.5],
          sections: [0, 8, 24],
          drums: {
            kick: Array(16).fill(0.5),
            snare: Array(16).fill(0.25),
            hat: Array(16).fill(0.75),
            kickVel: Array(16).fill(0.9),
            snareVel: Array(16).fill(0.8),
            hatVel: Array(16).fill(0.6),
            patterns: [{ k: 'x.......x.......', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.', n: 24 }],
          },
          density: { kick: 2, snare: 2, hat: 8 },
          spectrum: { bands: [31.5, 63, 125, 250], db: [-3, -1, 0, -2], tilt: -4.5 },
          stereo: { width: 0.4, lowWidth: 0.1 },
          loudness: { lufs: -9.5, truePeakDb: -1, crestDb: 8, psrDb: 6, lra: 4 },
        },
      },
    };
    expect(normalizeProject(clone(p))).toEqual(p);
  });

  it('round-trips a project the local crew produced', async () => {
    const p = await produceBeat(
      { genre: 'trap', mood: 'sombre', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.7, seed: 7 },
      { samples: new SampleStore(), log: () => undefined },
    );
    expect(normalizeProject(clone(p))).toEqual(clone(p));
  }, 60000);
});

describe('normalizeProject: hostile values are clamped or repaired', () => {
  it('clamps every gain to the UI range, master first', () => {
    const p = clone(newProject()) as unknown as Record<string, unknown>;
    p.swing = NaN;
    p.bpm = Infinity;
    p.key = { root: 99, scale: 'locrian-ish' };
    p.master = { volume: 60, drive: 999, glue: NaN, saturation: 5, lofi: -2, eqLow: 99, eqLowMid: 99, eqHigh: -99, ceiling: 12, width: 99, loudness: 'deafening' };
    p.fx = { reverbSize: 999, reverbTone: 5, delaySteps: 999, delayFeedback: 5, delayTone: -1 };
    const tracks = p.tracks as Array<Record<string, unknown>>;
    tracks[0].mixer = { volume: 500, pan: 5, mute: 'yes', reverb: 9, delay: -3, eqLow: 99, eqMid: -99, eqHigh: 99, lowCut: 1, highCut: 999999, drive: 9, comp: 9, sidechain: 9, chorus: 9, width: 9 };
    tracks[0].drum = { type: 'kick', tune: 999, decay: NaN, tone: 5, punch: -1, drive: 5, noise: 5, seed: 'x' };
    const synth = tracks.find((t) => t.kind === 'synth')!;
    synth.synth = { preset: 'piano', gain: 60, cutoff: NaN, reso: 999, unison: 999, attack: -5, release: 999, wave1: 'sawtooth' };
    const bass = tracks.find((t) => t.kind === 'bass')!;
    bass.bass = { preset: '808', type: '808', gain: 60, decay: 999, drive: 5, glide: 99, tone: 5, punch: 5 };
    const sampler = makeSamplerTrack('smp_x') as unknown as Record<string, unknown>;
    sampler.sampler = { mode: 'oneshot', gain: 60, pitch: 999, rootNote: 999, start: 0.9, end: 0.1, slices: 'no', attack: 99, release: 99 };
    tracks.push(sampler);

    const n = normalizeProject(p);
    expect(n.swing).toBe(50);
    expect(n.bpm).toBe(240);
    expect(n.key).toEqual({ root: 3, scale: 'minor' });
    expect(n.master.volume).toBe(6);
    expect(n.master.drive).toBe(18);
    expect(n.master.ceiling).toBe(0);
    expect(n.master.eqLow).toBe(12);
    expect(n.master.eqLowMid).toBe(8);
    expect(n.master.eqHigh).toBe(-12);
    expect(n.master.width).toBe(2);
    expect(n.master.glue).toBe(0.3);
    expect(n.master.loudness).toBeUndefined();
    expect(n.fx).toEqual({ reverbSize: 8, reverbTone: 1, delaySteps: 16, delayFeedback: 0.85, delayTone: 0 });
    const kick = n.tracks[0];
    expect(kick.mixer.volume).toBe(6);
    expect(kick.mixer.pan).toBe(1);
    expect(kick.mixer.mute).toBe(false);
    expect(kick.mixer.eqLow).toBe(12);
    expect(kick.mixer.lowCut).toBe(20);
    expect(kick.mixer.highCut).toBe(20000);
    expect(kick.drum!.tune).toBe(24);
    expect(kick.drum!.decay).toBe(1);
    expect(kick.drum!.tone).toBe(1);
    const synthTrack = n.tracks.find((t) => t.kind === 'synth')!;
    expect(synthTrack.synth!.gain).toBe(6);
    expect(synthTrack.synth!.cutoff).toBe(18000);
    expect(synthTrack.synth!.unison).toBe(7);
    expect(synthTrack.synth!.attack).toBe(0);
    const bassTrack = n.tracks.find((t) => t.kind === 'bass')!;
    expect(bassTrack.bass!.gain).toBe(6);
    expect(bassTrack.bass!.decay).toBe(4);
    const samplerTrack = n.tracks.find((t) => t.kind === 'sampler')!;
    expect(samplerTrack.sampler!.gain).toBe(12);
    expect(samplerTrack.sampler!.pitch).toBe(24);
    expect(samplerTrack.sampler!.rootNote).toBe(127);
    expect(samplerTrack.sampler!.start).toBe(0);
    expect(samplerTrack.sampler!.end).toBe(1);
    expect(samplerTrack.sampler!.slices).toEqual([]);
    // every number in the result is finite
    const walk = (x: unknown): void => {
      if (typeof x === 'number') expect(Number.isFinite(x)).toBe(true);
      else if (Array.isArray(x)) x.forEach(walk);
      else if (x && typeof x === 'object') Object.values(x).forEach(walk);
    };
    walk(n);
  });

  it('clamps notes and drops the ones outside the pattern', () => {
    const p = clone(newProject());
    const id = p.tracks[0].id;
    p.patterns[0].notes[id] = [
      { step: 0, len: 1e9, pitch: 10000, vel: 42 },
      { step: 4, len: NaN, pitch: -50, vel: NaN },
      { step: 9999, len: 1, pitch: 60, vel: 0.5 },
      { step: -4, len: 1, pitch: 60, vel: 0.5 },
      { step: NaN, len: 1, pitch: 60, vel: 0.5 },
      { step: 8, len: 1, pitch: NaN, vel: 0.5 },
    ];
    const notes = normalizeProject(p).patterns[0].notes[id];
    expect(notes).toEqual([
      { step: 0, len: 256, pitch: 127, vel: 1 },
      { step: 4, len: 1, pitch: 0, vel: 0.85 },
    ]);
  });

  it('survives wrong types everywhere, including crew.vision.color', () => {
    const n = normalizeProject({
      id: 42,
      name: ['x'],
      genre: 7,
      tracks: 'no',
      patterns: [{ id: 'pat1', name: 3, length: 'long', notes: [], automation: 'no' }],
      sections: [{ id: 'sec1', patternId: 'pat1', bars: 'many', muted: 'kick', fx: 'wet' }],
      chords: { pat1: [{ tones: 'Fm', name: 9 }, { tones: [0, 4, 7, 99], name: 'C', bar: -1, bars: 999 }] },
      library: 'smp_1',
      crew: {
        energy: 'high',
        complexity: 9,
        seed: -1,
        structure: 'album',
        vision: { lane: 3, color: 'red', signature: null, palette: [], feel: 'loose', plan: 'intro', notes: [1, 'ok'] },
        review: { groove: '82', mix: 999 },
      },
      evil: 'dropped',
    });
    expect(n.tracks.length).toBeGreaterThan(0);
    expect(n.patterns[0].length).toBe(64);
    expect(n.sections[0].bars).toBe(4);
    expect(n.sections[0].muted).toEqual([]);
    expect(n.chords.pat1).toEqual([{ tones: [0, 4, 7, 3], name: 'C', bar: 0, bars: 64 }]);
    expect(n.library).toBeUndefined();
    expect(n.genre).toBeUndefined();
    expect(n.crew!.energy).toBe(0.5);
    expect(n.crew!.complexity).toBe(1);
    expect(n.crew!.structure).toBe('loop');
    expect(n.crew!.vision!.color).toEqual([]);
    expect(n.crew!.vision!.plan).toEqual([]);
    expect(n.crew!.vision!.notes).toEqual(['ok']);
    expect(n.crew!.review).toEqual({ mix: 100 });
    expect((n as unknown as Record<string, unknown>).evil).toBeUndefined();
    expect(normalizeProject(null).tracks.length).toBeGreaterThan(0);
    expect(normalizeProject('beat').patterns.length).toBe(1);
    expect(normalizeProject({ tracks: [] }).tracks.length).toBeGreaterThan(0);
  });

  it('deduplicates ids and caps counts and section bars', () => {
    const p = clone(newProject());
    p.tracks[1].id = p.tracks[0].id;
    p.patterns.push(clone(p.patterns[0]));
    p.sections = Array.from({ length: 50 }, (_, i) => ({
      id: 'sec_same',
      name: `S${i}`,
      patternId: p.patterns[0].id,
      bars: 100000,
      muted: [],
      fx: {},
    }));
    const n = normalizeProject(p);
    expect(new Set(n.tracks.map((t) => t.id)).size).toBe(n.tracks.length);
    expect(new Set(n.patterns.map((x) => x.id)).size).toBe(n.patterns.length);
    expect(new Set(n.sections.map((x) => x.id)).size).toBe(n.sections.length);
    expect(n.sections.every((s) => s.bars <= 64)).toBe(true);
    expect(n.sections.reduce((a, s) => a + s.bars, 0)).toBeLessThanOrEqual(512);

    const many = clone(newProject());
    many.tracks = Array.from({ length: 300 }, (_, i) => ({ ...clone(many.tracks[0]), id: `trk_${i}` }));
    many.patterns[0].notes = { trk_0: Array.from({ length: 20000 }, (_, i) => ({ step: i % 64, len: 1, pitch: 60, vel: 0.5 })) };
    many.patterns[0].automation = {
      trk_0: [
        { param: 'volume', points: Array.from({ length: 3000 }, (_, i) => ({ step: i, value: 2 })) },
        { param: 'volume', points: [{ step: 0, value: 0.5 }] },
      ],
    };
    const capped = normalizeProject(many);
    expect(capped.tracks.length).toBe(128);
    expect(capped.patterns[0].notes.trk_0.length).toBe(8192);
    expect(capped.patterns[0].automation!.trk_0).toHaveLength(1);
    expect(capped.patterns[0].automation!.trk_0[0].points).toEqual([{ step: 0, value: 0.5 }]);
  });
});

describe('unpackProject: quotas and format validation', () => {
  const doc = (over: Record<string, unknown> = {}) =>
    strToU8(JSON.stringify({ app: 'BeatCrew', format: 1, project: clone(newProject()), samples: [], ...over }));

  it('round-trips packProject, samples included', () => {
    const meta = samples.add(
      { sampleRate: 44100, channels: [new Float32Array(4410).fill(0.25)] },
      { name: 'Break', source: 'import' },
    );
    try {
      const p = newProject('Avec sample');
      p.library = [meta.id];
      const out = unpackProject(packProject(p));
      expect(out.project.name).toBe('Avec sample');
      expect(out.samples).toHaveLength(1);
      expect(out.samples[0].meta.id).toBe(meta.id);
      expect(out.samples[0].data.channels[0].length).toBe(4410);
    } finally {
      samples.remove(meta.id);
    }
  });

  it('refuses foreign, future and corrupt files with a French error', () => {
    expect(() => unpackProject(new Uint8Array([1, 2, 3]))).toThrow(/pas un projet BeatCrew/);
    expect(() => unpackProject(zipSync({ 'readme.txt': strToU8('salut') }))).toThrow(/pas un projet BeatCrew/);
    expect(() => unpackProject(zipSync({ 'project.json': strToU8('{oops') }))).toThrow(/corrompu/);
    expect(() => unpackProject(zipSync({ 'project.json': doc({ format: 2 }) }))).toThrow(/format non reconnu/);
    expect(() => unpackProject(zipSync({ 'project.json': doc({ app: 'Autre' }) }))).toThrow(/format non reconnu/);
    expect(() => unpackProject(zipSync({ 'project.json': doc({ project: null }) }))).toThrow(/corrompu/);
  });

  it('enforces entry, size and ratio quotas before decompressing', () => {
    const small = { ...PROJECT_IMPORT_LIMITS, entries: 4, jsonBytes: 8192, sampleBytes: 8192, totalBytes: 16384, ratio: 10, ratioFloorBytes: 4096 };
    const mini = strToU8(JSON.stringify({ app: 'BeatCrew', format: 1, project: {}, samples: [] }));
    // too many entries
    const many: Record<string, Uint8Array> = { 'project.json': mini };
    for (let i = 0; i < 10; i++) many[`samples/s${i}.wav`] = new Uint8Array(10);
    expect(() => unpackProject(zipSync(many), small)).toThrow(/trop d’éléments/);
    // project.json too big
    const bigJson = zipSync({ 'project.json': doc({ padding: 'x'.repeat(20000) }) });
    expect(() => unpackProject(bigJson, small)).toThrow(/trop gros/);
    // one sample too big
    const bigSample = zipSync({ 'project.json': mini, 'samples/a.wav': new Uint8Array(20000) });
    expect(() => unpackProject(bigSample, small)).toThrow(/sample.*trop gros/);
    // zip bomb at small scale: zeros compress ~1000:1
    const bomb = zipSync(
      { 'project.json': mini, 'samples/a.wav': new Uint8Array(8000), 'samples/b.wav': new Uint8Array(8000) },
      { level: 9 },
    );
    expect(bomb.length).toBeLessThan(4096);
    expect(() => unpackProject(bomb, { ...small, sampleBytes: 100000, totalBytes: 1000000 })).toThrow(/ratio de compression/);
    // total cap
    expect(() => unpackProject(bomb, { ...small, sampleBytes: 100000, totalBytes: 12000, ratio: 100000 })).toThrow(/se décompresse en plus/);
    // compressed file cap
    expect(() => unpackProject(bomb, { ...small, fileBytes: 10 })).toThrow(/trop lourd/);
  });

  it('validates sample metadata and skips unreadable samples', () => {
    const wav = encodeWav({ sampleRate: 22050, channels: [new Float32Array(100).fill(0.1)] }, 16);
    const bytes = zipSync({
      'project.json': doc({
        samples: [
          { id: '../evil', name: 'Evil', source: 'import' },
          { id: 'smp_ok', name: 42, source: 'bogus', bpm: 9999, createdAt: 'hier' },
          { id: 'smp_missing', name: 'Absent', source: 'mic' },
          { id: 'smp_ok', name: 'Doublon', source: 'import' },
          'pas un objet',
        ],
      }),
      'samples/smp_ok.wav': wav,
      'samples/evil.wav': wav,
    });
    const out = unpackProject(bytes);
    expect(out.samples).toHaveLength(1);
    expect(out.samples[0].meta).toMatchObject({ id: 'smp_ok', name: 'Sample', source: 'import', bpm: 400 });
    expect(out.samples[0].data.sampleRate).toBe(22050);
  });
});

describe('import size caps are checked before reading', () => {
  const fakeFile = (name: string, size: number) => {
    const f = new File([new Uint8Array(8)], name);
    Object.defineProperty(f, 'size', { value: size });
    return f;
  };

  it('assertImportSize refuses in French', () => {
    expect(() => assertImportSize(fakeFile('gros.wav', 300 * 1024 * 1024), 100 * 1024 * 1024, 'un sample')).toThrow(/trop lourd/);
    expect(() => assertImportSize(fakeFile('petit.wav', 10), 100 * 1024 * 1024, 'un sample')).not.toThrow();
  });

  it('importAudio and checkWatermark refuse oversized files unread', async () => {
    await expect(importAudio([fakeFile('gros.wav', 500 * 1024 * 1024)])).rejects.toThrow(/trop lourd/);
    await expect(checkWatermark(fakeFile('gros.wav', 500 * 1024 * 1024))).rejects.toThrow(/trop lourd/);
    await expect(importAudio(Array.from({ length: 200 }, (_, i) => fakeFile(`s${i}.wav`, 10)))).rejects.toThrow(/Trop de fichiers/);
  });

  it('importAudio accepts a real WAV and refuses an over-long one', async () => {
    const wav = encodeWav({ sampleRate: 44100, channels: [new Float32Array(4410).fill(0.2)] }, 16);
    const metas = await importAudio([new File([wav.buffer as ArrayBuffer], 'boucle.wav')]);
    expect(metas).toHaveLength(1);
    expect(metas[0].name).toBe('boucle');
    samples.remove(metas[0].id);
    const long = encodeWav({ sampleRate: 1000, channels: [new Float32Array(700000)] }, 16);
    await expect(importAudio([new File([long.buffer as ArrayBuffer], 'long.wav')])).rejects.toThrow(/trop long/);
  });
});

describe('decodeWav: malformed headers return null, never throw', () => {
  const valid = () => encodeWav({ sampleRate: 44100, channels: [new Float32Array(100).fill(0.5), new Float32Array(100).fill(-0.5)] }, 16);
  const patch = (bytes: Uint8Array, offset: number, write: (v: DataView) => void) => {
    const copy = new Uint8Array(bytes);
    write(new DataView(copy.buffer));
    void offset;
    return copy;
  };

  it('still decodes a valid file', () => {
    const out = decodeWav(valid());
    expect(out?.sampleRate).toBe(44100);
    expect(out?.channels).toHaveLength(2);
    expect(out?.channels[0][0]).toBeCloseTo(0.5, 2);
  });

  it('refuses absurd channels, bits, rate, format and truncated chunks', () => {
    expect(decodeWav(patch(valid(), 22, (v) => v.setUint16(22, 65535, true)))).toBeNull();
    expect(decodeWav(patch(valid(), 22, (v) => v.setUint16(22, 0, true)))).toBeNull();
    expect(decodeWav(patch(valid(), 34, (v) => v.setUint16(34, 0, true)))).toBeNull();
    expect(decodeWav(patch(valid(), 34, (v) => v.setUint16(34, 12, true)))).toBeNull();
    expect(decodeWav(patch(valid(), 24, (v) => v.setUint32(24, 0, true)))).toBeNull();
    expect(decodeWav(patch(valid(), 24, (v) => v.setUint32(24, 4000000000, true)))).toBeNull();
    expect(decodeWav(patch(valid(), 20, (v) => v.setUint16(20, 85, true)))).toBeNull();
    // data chunk announcing far more than the file holds
    expect(decodeWav(patch(valid(), 40, (v) => v.setUint32(40, 0x7fffffff, true)))).toBeNull();
    // fmt chunk truncated
    expect(decodeWav(valid().slice(0, 30))).toBeNull();
    expect(decodeWav(new Uint8Array(10))).toBeNull();
  });

  it('sanitizes NaN and Infinity float samples', () => {
    const bytes = encodeWav({ sampleRate: 44100, channels: [new Float32Array([0.5, 0, 0, 0])] }, 32);
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    v.setFloat32(48, NaN, true);
    v.setFloat32(52, Infinity, true);
    v.setFloat32(56, -Infinity, true);
    const out = decodeWav(bytes);
    expect(out).not.toBeNull();
    expect([...out!.channels[0]]).toEqual([0.5, 0, 0, 0]);
  });
});

/** A SoundFont with pZones preset zones over one instrument of iZones zones. */
function zoneBank(pZones: number, iZones: number, disjoint = false): ArrayBuffer {
  const parts: number[] = [];
  const u8 = (x: number) => parts.push(x & 0xff);
  const u16 = (x: number) => { u8(x); u8(x >> 8); };
  const u32 = (x: number) => { u16(x & 0xffff); u16((x >>> 16) & 0xffff); };
  const str = (s: string, n: number) => { for (let i = 0; i < n; i++) u8(i < s.length ? s.charCodeAt(i) : 0); };
  const chunk = (id: string, body: () => void) => {
    str(id, 4);
    const sizeAt = parts.length;
    u32(0);
    const start = parts.length;
    body();
    const size = parts.length - start;
    if (size & 1) u8(0);
    const b = [size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, (size >>> 24) & 0xff];
    for (let i = 0; i < 4; i++) parts[sizeAt + i] = b[i];
  };
  const frames = 100;
  chunk('RIFF', () => {
    str('sfbk', 4);
    chunk('LIST', () => {
      str('INFO', 4);
      chunk('ifil', () => { u16(2); u16(1); });
      chunk('INAM', () => str('Banque zones', 12));
    });
    chunk('LIST', () => {
      str('sdta', 4);
      chunk('smpl', () => { for (let i = 0; i < frames; i++) u16(1000); });
    });
    chunk('LIST', () => {
      str('pdta', 4);
      chunk('phdr', () => {
        str('Preset', 20); u16(0); u16(0); u16(0); u32(0); u32(0); u32(0);
        str('EOP', 20); u16(0); u16(0); u16(pZones); u32(0); u32(0); u32(0);
      });
      chunk('pbag', () => { for (let i = 0; i <= pZones; i++) { u16(i * 2); u16(0); } });
      chunk('pmod', () => { for (let i = 0; i < 10; i++) u8(0); });
      chunk('pgen', () => {
        for (let i = 0; i < pZones; i++) {
          u16(41); u16(0); // instrument 0
          u16(43); u8(disjoint ? 0 : 0); u8(disjoint ? 0 : 127); // key range
        }
      });
      chunk('inst', () => { str('Inst', 20); u16(0); str('EOI', 20); u16(iZones); });
      chunk('ibag', () => { for (let i = 0; i <= iZones; i++) { u16(i * 2); u16(0); } });
      chunk('imod', () => { for (let i = 0; i < 10; i++) u8(0); });
      chunk('igen', () => {
        for (let i = 0; i < iZones; i++) {
          u16(53); u16(0); // sample 0
          u16(43); u8(disjoint ? 127 : 0); u8(127);
        }
      });
      chunk('shdr', () => {
        str('sine', 20); u32(0); u32(frames); u32(0); u32(frames); u32(44100); u8(60); u8(0); u16(0); u16(1);
        str('EOS', 20); u32(0); u32(0); u32(0); u32(0); u32(0); u8(0); u8(0); u16(0); u16(0);
      });
    });
  });
  return new Uint8Array(parts).buffer;
}

describe('parseSoundFont: malformed banks fail cleanly', () => {
  it('still parses a normal bank', () => {
    const sf = parseSoundFont(zoneBank(2, 3));
    expect(sf.presets).toHaveLength(1);
    expect(sf.presets[0].zones).toHaveLength(6);
  });

  it('refuses a truncated bank and a lying chunk size without a RangeError', () => {
    const bank = new Uint8Array(zoneBank(1, 1));
    expect(() => parseSoundFont(bank.slice(0, bank.length - 40).buffer)).toThrow(/corrompue|incomplète/);
    const lying = new Uint8Array(bank);
    const at = lying.findIndex((_, i) => String.fromCharCode(...lying.subarray(i, i + 4)) === 'pdta');
    new DataView(lying.buffer).setUint32(at - 4, 0xffffffff, true);
    expect(() => parseSoundFont(lying.buffer)).toThrow(/corrompue/);
    expect(() => parseSoundFont(new Uint8Array(4).buffer)).toThrow(/SoundFont/);
  });

  it('bounds the preset-zone x instrument-zone product', () => {
    // disjoint key ranges: no zone is kept, the work itself must be bounded
    expect(() => parseSoundFont(zoneBank(1100, 1100, true))).toThrow(/trop de zones/);
    // overlapping ranges: kept zones are capped too
    expect(() => parseSoundFont(zoneBank(600, 600))).toThrow(/trop de zones/);
  });

  it('clamps sample offsets into the pool instead of reading outside', async () => {
    const bank = new Uint8Array(zoneBank(1, 1));
    const at = bank.findIndex((_, i) => String.fromCharCode(...bank.subarray(i, i + 4)) === 'shdr');
    const v = new DataView(bank.buffer);
    v.setUint32(at + 8 + 20, 0xfffffff0, true); // start
    v.setUint32(at + 8 + 24, 0xffffffff, true); // end
    v.setUint32(at + 8 + 36, 0, true); // sampleRate
    const sf = parseSoundFont(bank.buffer);
    expect(sf.samples[0].end).toBeLessThanOrEqual(sf.poolBytes / 2);
    expect(sf.samples[0].sampleRate).toBe(44100);
    const audio = await sampleAudio(sf, 0);
    expect(audio.data.length).toBeLessThanOrEqual(100);
  });
});
