import { describe, expect, it } from 'vitest';
import { autoLabel, autoShape, autoToAudio, autoValueAt, automatedTracks, setLane } from '../src/core/automation';
import { newProject, normalizeProject } from '../src/core/project';
import { produceBeat } from '../src/agents/producer';
import { SampleStore } from '../src/audio/samples';
import type { AgentEvent } from '../src/agents/types';

describe('automation curves', () => {
  it('moves in straight lines between points and holds before and after', () => {
    const pts = [{ step: 4, value: 0.2 }, { step: 12, value: 1 }];
    expect(autoValueAt(pts, 0)).toBe(0.2);
    expect(autoValueAt(pts, 8)).toBeCloseTo(0.6, 6);
    expect(autoValueAt(pts, 40)).toBe(1);
    expect(Number.isNaN(autoValueAt([], 3))).toBe(true);
  });

  it('maps values to what the audio needs', () => {
    expect(autoToAudio('volume', 0.8)).toBeCloseTo(1, 6);
    expect(autoToAudio('volume', 1)).toBeCloseTo(Math.pow(10, 6 / 20), 4);
    expect(autoToAudio('volume', 0)).toBe(0);
    expect(autoToAudio('pan', 0)).toBe(-1);
    expect(autoToAudio('pan', 0.5)).toBe(0);
    expect(autoToAudio('filter', 1)).toBeCloseTo(20000, 0);
    expect(autoToAudio('filter', 0)).toBeCloseTo(40, 6);
    expect(autoLabel('volume', 0.8)).toBe('+0,0 dB');
    expect(autoLabel('pan', 0.5)).toBe('centre');
    expect(autoLabel('pan', 0.25)).toBe('G 50 %');
    expect(autoLabel('filter', 1)).toBe('20,0 kHz');
  });

  it('draws, sorts, clears, and survives saving and loading', () => {
    const p = newProject();
    const pat = p.patterns[0];
    const id = p.tracks[0].id;
    setLane(pat, id, 'filter', [{ step: 30, value: 1 }, { step: 0, value: 0.3 }]);
    setLane(pat, id, 'volume', autoShape('volume', 'fadeOut', pat.length));
    expect(pat.automation?.[id]?.find((l) => l.param === 'filter')?.points.map((x) => x.step)).toEqual([0, 30]);
    expect(automatedTracks(p).has(id)).toBe(true);
    const loaded = normalizeProject(JSON.parse(JSON.stringify(p)));
    expect(loaded.patterns[0].automation?.[id]?.length).toBe(2);
    // a curve of a track that no longer exists is dropped on load
    const ghost = JSON.parse(JSON.stringify(p));
    ghost.patterns[0].automation.gone = [{ param: 'pan', points: [{ step: 0, value: 0 }] }];
    expect(normalizeProject(ghost).patterns[0].automation?.gone).toBeUndefined();
    setLane(pat, id, 'filter', []);
    setLane(pat, id, 'volume', []);
    expect(pat.automation?.[id]).toBeUndefined();
    expect(automatedTracks(p).size).toBe(0);
  });

  it('the arranger draws curves in songs (intro filter, bridge pan, outro fade)', async () => {
    let drawn = 0;
    let logged = 0;
    for (const genre of ['trap', 'rnb', 'house', 'lofi']) {
      const events: AgentEvent[] = [];
      let id = 0;
      const p = await produceBeat({ genre, mood: '', structure: 'song', sampling: 'off', complexity: 0.7, energy: 0.6, seed: 31 }, {
        samples: new SampleStore(),
        log: (agent, kind, text, detail) => events.push({ id: id++, agent, kind, text, detail, time: 0 }),
      });
      drawn += automatedTracks(p).size;
      if (events.some((e) => /courbes d’automation/.test(e.text))) logged++;
      for (const pt of p.patterns) for (const lanes of Object.values(pt.automation ?? {})) for (const l of lanes) for (const x of l.points) {
        expect(x.step).toBeGreaterThanOrEqual(0);
        expect(x.step).toBeLessThanOrEqual(pt.length);
        expect(x.value).toBeGreaterThanOrEqual(0);
        expect(x.value).toBeLessThanOrEqual(1);
      }
    }
    expect(drawn).toBeGreaterThan(0);
    expect(logged).toBeGreaterThan(0);
  }, 30000);
});

describe('automation in MIDI', () => {
  it('writes the curves as controllers 7, 10 and 74', async () => {
    const { automationControllers, projectToMidi } = await import('../src/audio/midi');
    const p = newProject();
    const pat = p.patterns[0];
    const id = p.tracks[0].id;
    setLane(pat, id, 'volume', [{ step: 0, value: 0 }, { step: 16, value: 0.8 }]);
    setLane(pat, id, 'pan', [{ step: 0, value: 0.5 }]);
    const cc = automationControllers(p, id, 'pattern', pat.id, pat.length);
    const vol = cc.filter((c) => c.cc === 7);
    expect(vol[0]).toEqual({ step: 0, cc: 7, value: 0 });
    expect(vol[vol.length - 1].value).toBe(100);
    // values only where they change
    expect(vol.length).toBeLessThanOrEqual(17);
    expect(cc.filter((c) => c.cc === 10)).toEqual([{ step: 0, cc: 10, value: 64 }]);
    // a track is written to MIDI when it plays something
    pat.notes[id] = [{ step: 0, len: 4, pitch: 60, vel: 0.8 }];
    const bytes = projectToMidi(p, 'pattern', pat.id);
    let found = false;
    for (let i = 0; i < bytes.length - 2; i++) if ((bytes[i] & 0xf0) === 0xb0 && bytes[i + 1] === 7) found = true;
    expect(found).toBe(true);
  });
});
