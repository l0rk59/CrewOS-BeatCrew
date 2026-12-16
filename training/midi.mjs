// Minimal Standard MIDI File reader: every note-on with its absolute tick,
// plus tempo and time signature events. Enough for drum performances.

/**
 * @param {Uint8Array} data
 * @returns {{ division: number, notes: Array<{ tick: number, note: number, vel: number, ch: number }>, tempos: Array<{ tick: number, usPerBeat: number }>, timeSigs: Array<{ tick: number, num: number, den: number }> }}
 */
export function readMidi(data) {
  let p = 0;
  const u32 = () => {
    const v = ((data[p] << 24) | (data[p + 1] << 16) | (data[p + 2] << 8) | data[p + 3]) >>> 0;
    p += 4;
    return v;
  };
  const u16 = () => {
    const v = (data[p] << 8) | data[p + 1];
    p += 2;
    return v;
  };
  const str = (n) => {
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(data[p + i]);
    p += n;
    return s;
  };
  const vlq = () => {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const b = data[p++];
      v = (v << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return v;
  };

  if (str(4) !== 'MThd') throw new Error('not a MIDI file');
  const headerLength = u32();
  u16(); // format
  const trackCount = u16();
  const division = u16();
  p += headerLength - 6;
  if (division & 0x8000) throw new Error('SMPTE time division is not supported');

  const notes = [];
  const tempos = [];
  const timeSigs = [];
  for (let t = 0; t < trackCount && p < data.length; t++) {
    const id = str(4);
    const length = u32();
    const end = p + length;
    if (id !== 'MTrk') {
      p = end;
      continue;
    }
    let tick = 0;
    let status = 0;
    while (p < end) {
      tick += vlq();
      if (data[p] & 0x80) status = data[p++];
      else if (!status) throw new Error('running status without a status byte');
      const type = status & 0xf0;
      if (status === 0xff) {
        const meta = data[p++];
        const l = vlq();
        if (meta === 0x51 && l === 3) tempos.push({ tick, usPerBeat: (data[p] << 16) | (data[p + 1] << 8) | data[p + 2] });
        if (meta === 0x58 && l >= 2) timeSigs.push({ tick, num: data[p], den: 1 << data[p + 1] });
        p += l;
        status = 0; // meta and sysex events cancel running status
      } else if (status === 0xf0 || status === 0xf7) {
        p += vlq();
        status = 0;
      } else if (type === 0x90 || type === 0x80) {
        const note = data[p++];
        const vel = data[p++];
        if (type === 0x90 && vel > 0) notes.push({ tick, note, vel, ch: status & 0x0f });
      } else if (type === 0xa0 || type === 0xb0 || type === 0xe0) {
        p += 2;
      } else if (type === 0xc0 || type === 0xd0) {
        p += 1;
      } else {
        throw new Error(`unexpected status byte ${status}`);
      }
    }
    p = end;
  }
  notes.sort((a, b) => a.tick - b.tick);
  return { division, notes, tempos, timeSigs };
}
