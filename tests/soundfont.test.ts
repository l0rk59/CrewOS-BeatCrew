import { describe, expect, it } from 'vitest';
import { parseSoundFont, sampleAudio, zoneRate, zonesFor } from '../src/audio/soundfont';

/** A tiny SoundFont 2: one preset, one instrument zone (keys 60-80, looped), one sine sample. */
function tinyBank(): ArrayBuffer {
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
  const frames = 1000;
  chunk('RIFF', () => {
    str('sfbk', 4);
    chunk('LIST', () => {
      str('INFO', 4);
      chunk('ifil', () => { u16(2); u16(1); });
      chunk('INAM', () => str('Banque test', 12));
      chunk('ICOP', () => str('CC0', 4));
    });
    chunk('LIST', () => {
      str('sdta', 4);
      chunk('smpl', () => {
        for (let i = 0; i < frames; i++) u16(Math.round(Math.sin((2 * Math.PI * 440 * i) / 22050) * 16000) & 0xffff);
      });
    });
    chunk('LIST', () => {
      str('pdta', 4);
      chunk('phdr', () => {
        str('Piano test', 20); u16(0); u16(0); u16(0); u32(0); u32(0); u32(0);
        str('EOP', 20); u16(0); u16(0); u16(1); u32(0); u32(0); u32(0);
      });
      chunk('pbag', () => { u16(0); u16(0); u16(1); u16(0); });
      chunk('pmod', () => { for (let i = 0; i < 10; i++) u8(0); });
      chunk('pgen', () => { u16(41); u16(0); u16(0); u16(0); });
      chunk('inst', () => { str('Inst', 20); u16(0); str('EOI', 20); u16(1); });
      chunk('ibag', () => { u16(0); u16(0); u16(3); u16(0); });
      chunk('imod', () => { for (let i = 0; i < 10; i++) u8(0); });
      chunk('igen', () => {
        u16(43); u8(60); u8(80); // keys 60-80
        u16(54); u16(1); // looped
        u16(53); u16(0); // sample 0
        u16(0); u16(0);
      });
      chunk('shdr', () => {
        str('sine', 20); u32(0); u32(frames); u32(100); u32(900); u32(22050); u8(69); u8(0); u16(0); u16(1);
        str('EOS', 20); u32(0); u32(0); u32(0); u32(0); u32(0); u8(0); u8(0); u16(0); u16(0);
      });
    });
  });
  return new Uint8Array(parts).buffer;
}

describe('SoundFont banks', () => {
  it('reads presets, zones, loops and samples', async () => {
    const sf = parseSoundFont(tinyBank());
    expect(sf.name).toBe('Banque test');
    expect(sf.copyright).toBe('CC0');
    expect(sf.compressed).toBe(false);
    expect(sf.presets).toHaveLength(1);
    const p = sf.presets[0];
    expect(p.name).toBe('Piano test');
    expect(p.program).toBe(0);
    expect(p.zones).toHaveLength(1);
    const z = p.zones[0];
    expect([z.lo, z.hi, z.root, z.loop, z.loopStart, z.loopEnd, z.end]).toEqual([60, 80, 69, true, 100, 900, 1000]);
    expect(z.attack).toBeLessThan(0.002);
    const audio = await sampleAudio(sf, z.sample);
    expect(audio.sampleRate).toBe(22050);
    expect(audio.data.length).toBe(1000);
    expect(Math.abs(audio.data[5] - Math.sin((2 * Math.PI * 440 * 5) / 22050) * (16000 / 32768))).toBeLessThan(0.001);
  });

  it('finds the zone of a note and its pitch', () => {
    const p = parseSoundFont(tinyBank()).presets[0];
    expect(zonesFor(p, 70, 100)).toHaveLength(1);
    // outside the range, the nearest zone still plays
    expect(zonesFor(p, 40, 100)).toHaveLength(1);
    expect(zoneRate(p.zones[0], 81)).toBeCloseTo(2, 5);
    expect(zoneRate(p.zones[0], 69)).toBeCloseTo(1, 5);
  });

  it('refuses files that are not banks', () => {
    expect(() => parseSoundFont(new Uint8Array(64).buffer)).toThrow(/SoundFont/);
  });
});

describe('the banks on the device and the crew', () => {
  it('imports a bank, finds its presets and decodes only what a project plays', async () => {
    const { banks } = await import('../src/audio/banks');
    const { newProject, makeSynthTrack } = await import('../src/core/project');
    const { info, stored } = await banks.import(new File([tinyBank()], 'test.sf2'));
    // no IndexedDB in the test runner: the bank is kept for the session
    expect(stored).toBe(false);
    expect(banks.temporary(info.id)).toBe(true);
    expect(info.name).toBe('Banque test');
    expect(info.presets).toEqual([{ name: 'Piano test', bank: 0, program: 0 }]);
    const finder = banks.finder();
    const ref = finder.program(0)!;
    expect(ref).toMatchObject({ id: info.id, bank: 0, program: 0 });
    expect(finder.find('piano test')?.id).toBe(info.id);
    expect(finder.find('0:0')?.id).toBe(info.id);
    expect(finder.kit([0])).toBeNull();
    expect(finder.program(40)).toBeNull();

    const p = newProject();
    const t = makeSynthTrack('chords', 'piano', 'Piano');
    t.synth!.bank = ref;
    p.tracks.push(t);
    p.patterns[0].notes[t.id] = [{ step: 0, len: 4, pitch: 64, vel: 0.8 }];
    expect(banks.sample(info.id, 0)).toBeUndefined();
    expect(await banks.warm(p)).toBe(1);
    expect(banks.sample(info.id, 0)?.channels[0].length).toBe(1000);
    expect(await banks.warm(p)).toBe(0);
    expect(banks.preset(ref)?.name).toBe('Piano test');

    await banks.remove(info.id);
    expect(banks.list().some((b) => b.id === info.id)).toBe(false);
    expect(banks.preset(ref)).toBeNull();
  });

  it('lets Sona play acoustic instruments and kits from the banks, never the synth leads', async () => {
    const { recordedInstrument, recordedKit } = await import('../src/agents/music/sounds');
    const { makeSynthTrack, makeDrumTrack } = await import('../src/core/project');
    const { drumSound } = await import('../src/core/presets');
    const { Rng } = await import('../src/core/random');
    const ref = (program: number, bank = 0) => ({ id: 'b1', bank, program, name: `P${program} (Test)` });
    const finder = {
      program: (program: number) => ref(program),
      kit: (programs: number[]) => ref(programs[0], 128),
      find: () => null,
      list: () => [],
    };
    let taken = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const piano = { track: makeSynthTrack('chords', 'piano', 'Piano'), range: [48, 72] as [number, number] };
      if (recordedInstrument(piano, 'piano', finder, new Rng(seed))) {
        taken++;
        expect(piano.track.synth!.bank).toMatchObject({ bank: 0, program: 0 });
      }
      const lead = { track: makeSynthTrack('melody', 'sawlead', 'Lead'), range: [60, 84] as [number, number] };
      expect(recordedInstrument(lead, 'sawlead', finder, new Rng(seed))).toBeNull();
    }
    expect(taken).toBeGreaterThan(12);
    const piano = { track: makeSynthTrack('chords', 'piano', 'Piano'), range: [48, 72] as [number, number] };
    expect(recordedInstrument(piano, 'piano', undefined, new Rng(1))).toBeNull();

    const kit = [
      makeDrumTrack('kick', { name: 'Kick', role: 'kick', sound: { ...drumSound('kick'), model: 'acoustic', tune: 1.5 } }),
      makeDrumTrack('hat', { name: 'Hats', role: 'hat', sound: { ...drumSound('hat'), model: 'acoustic' } }),
      makeDrumTrack('snare', { name: 'Snare', role: 'snare', sound: { ...drumSound('snare'), model: 'dusty' } }),
    ];
    expect(recordedKit(kit, 'lofi', finder)).toBe('P40 (Test)');
    expect(kit[0].drum!.bank).toMatchObject({ bank: 128, program: 40, note: 36 });
    expect(kit[0].drum!.tune).toBe(0);
    expect(kit[1].drum!.bank?.note).toBe(42);
    // the dusty snare keeps its 12-bit grit
    expect(kit[2].drum!.bank).toBeUndefined();
  });
});
