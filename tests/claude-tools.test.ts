import { describe, expect, it } from 'vitest';
import { ALL_TOOLS, inputSchema, parseDrumSteps, toolByName, type Workspace } from '../src/agents/claude/tools';
import { ROLE_TOOLS, systemFor } from '../src/agents/claude/prompts';
import { addUsage, emptyUsage } from '../src/agents/claude/models';
import { produceBeat } from '../src/agents/producer';
import { SampleStore } from '../src/audio/samples';
import type { Project } from '../src/core/types';

async function workspace(): Promise<Workspace> {
  const ctx = { samples: new SampleStore(), log: () => {} };
  const project = await produceBeat({ genre: 'trap', mood: 'sombre', structure: 'loop', sampling: 'off', complexity: 0.5, energy: 0.5, seed: 21 }, ctx);
  const ws: Workspace = { project, ctx, commit: (p: Project) => { ws.project = p; } };
  return ws;
}

async function run(ws: Workspace, name: string, input: unknown): Promise<string> {
  const t = toolByName(name)!;
  const parsed = t.schema.safeParse(input);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error.issues));
  return t.run(ws, parsed.data as never, 'producer');
}

describe('claude tools', () => {
  it('have valid JSON schemas', () => {
    for (const t of ALL_TOOLS) {
      const s = inputSchema(t.schema);
      expect(s.type).toBe('object');
      expect(s.$schema).toBeUndefined();
      expect(t.description.length).toBeGreaterThan(20);
    }
    for (const list of Object.values(ROLE_TOOLS)) for (const n of list) expect(toolByName(n)).toBeDefined();
    expect(systemFor('producer')[0].text).toContain('trap');
  });

  it('parses drum grids with rolls', () => {
    const n = parseDrumSteps('x.o.X.2.t...', 0, 16);
    expect(n.map((x) => x.step)).toEqual([0, 2, 4, 6, 6.5, 8, 8 + 2 / 3, 8 + 4 / 3]);
  });

  it('edits the project', async () => {
    const ws = await workspace();
    const A = ws.project.patterns[0];
    const mel = ws.project.tracks.find((t) => t.role === 'melody') ?? ws.project.tracks.find((t) => t.kind === 'synth')!;
    await run(ws, 'write_notes', { pattern_id: A.id, track_id: mel.id, notes: [{ step: 0, len: 2, pitch: 'F4' }, { step: 4, len: 2, pitch: 67, vel: 0.7 }] });
    expect(ws.project.patterns[0].notes[mel.id].map((n) => n.pitch)).toEqual([65, 67]);

    const hat = ws.project.tracks.find((t) => t.role === 'hat')!;
    await run(ws, 'write_drum_steps', { pattern_id: A.id, track_id: hat.id, steps: 'x.x.x.x.x.x.x.x.' });
    expect(ws.project.patterns[0].notes[hat.id].length).toBe(8 * (A.length / 16));

    const out = await run(ws, 'set_tempo_and_key', { bpm: 150, key_root: 'G', scale: 'minor' });
    expect(out).toContain('150');
    expect(ws.project.key.root).toBe(7);

    const added = await run(ws, 'add_track', { kind: 'synth', role: 'pad', synth_preset: 'choir', name: 'Chœur' });
    const id = /id (\S+)/.exec(added)![1];
    expect(ws.project.tracks.some((t) => t.id === id)).toBe(true);

    await run(ws, 'set_mixer', { track_id: id, volume_db: -9, reverb: 0.4, pan: -0.3 });
    expect(ws.project.tracks.find((t) => t.id === id)!.mixer.volume).toBe(-9);

    await run(ws, 'set_chord_progression', { pattern_id: A.id, chords: [{ bar: 0, bars: 2, notes: ['G3', 'Bb3', 'D4'] }, { bar: 2, bars: 2, notes: ['Eb', 'G', 'Bb'] }] });
    expect(ws.project.chords[A.id].map((c) => c.name)).toEqual(['Gm', 'D#']);

    await run(ws, 'run_local_agent', { agent: 'bass', glide: 0.9 });
    await run(ws, 'run_local_agent', { agent: 'arranger', structure: 'song' });
    expect(ws.project.sections.length).toBeGreaterThan(3);

    const summary = JSON.parse(await run(ws, 'get_project', {}));
    expect(summary.tracks.length).toBe(ws.project.tracks.length);
    const notes = JSON.parse(await run(ws, 'get_notes', { pattern_id: A.id, track_id: mel.id }));
    expect(notes.notes[0].pitch).toMatch(/[A-G]/);
  });

  it('rejects bad input', async () => {
    const t = toolByName('write_notes')!;
    expect(t.schema.safeParse({ pattern_id: 'x', track_id: 'y', notes: [{ step: -1, len: 1, pitch: 60 }] }).success).toBe(false);
    const ws = await workspace();
    await expect(run(ws, 'get_notes', { pattern_id: 'nope', track_id: 'nope' })).rejects.toThrow(/Unknown pattern_id/);
  });

  it('estimates cost', () => {
    const u = emptyUsage();
    addUsage(u, 'claude-opus-5-5', { input_tokens: 1_000_000, output_tokens: 100_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
    expect(u.cost).toBeCloseTo(6, 5);
  });
});
