// Vague 6 : routage mix — validation, cycles, groupes auto, gel timeline.
import { describe, expect, it } from 'vitest';
import { autoGroupForRole, defaultBuses, outputChain, validateRouting, wouldCycle } from '../src/core/routing';
import { makeAudioTrack, newProject } from '../src/core/project';
import { collectAudioSegments, collectEvents } from '../src/core/timeline';

describe('routage', () => {
  it('chaîne piste -> groupe -> master, cycle détecté et signalé', () => {
    const p = newProject('r');
    p.buses = defaultBuses();
    p.tracks[0]!.routing = { outputId: 'bus-drums' };
    expect(outputChain(p, p.tracks[0]!.id)).toEqual(['bus-drums', 'master']);
    expect(wouldCycle(p, 'bus-drums', 'bus-drums')).toBe(true);
    p.buses[0]!.routing = { outputId: 'bus-music' };
    p.buses[1]!.routing = { outputId: 'bus-drums' };
    expect(outputChain(p, p.tracks[0]!.id)).toBeNull();
    const issues = validateRouting(p);
    expect(issues.some((i) => i.message.includes('cycle'))).toBe(true);
  });

  it('cible absente et envoi vers soi-même signalés, jamais silencieux', () => {
    const p = newProject('r');
    p.buses = defaultBuses();
    p.tracks[0]!.routing = {
      outputId: 'bus-absent',
      sends: [{ busId: p.tracks[0]!.id, level: 0.5, preFader: false }, { busId: 'aux-echo', level: 0.3, preFader: true }],
      sidechainSourceId: p.tracks[0]!.id,
    };
    const messages = validateRouting(p).map((i) => i.message).join(' ');
    expect(messages).toContain('repli master');
    expect(messages).toContain('soi-même');
    expect(outputChain(p, p.tracks[0]!.id)).toEqual(['bus-absent', 'master']);
  });

  it('groupes auto par rôle', () => {
    expect(autoGroupForRole('kick')).toBe('bus-drums');
    expect(autoGroupForRole('voice')).toBe('bus-voice');
    expect(autoGroupForRole('chords')).toBe('bus-music');
    expect(defaultBuses().map((b) => b.kind)).toEqual(['group', 'group', 'group', 'aux']);
  });

  it('gel : les notes se taisent, le segment gelé joue, dégel = retour', () => {
    const p = newProject('gel');
    const voice = makeAudioTrack();
    p.tracks.push(voice);
    p.patterns[0]!.notes[p.tracks[0]!.id] = [{ step: 0, len: 1, pitch: 60, vel: 1 }];
    p.tracks[0]!.frozen = { sampleId: 'gel1', startStep: 0, lenSteps: 64, at: 1 };
    const events = collectEvents(p, { mode: 'song', from: 0, to: 64 });
    expect(events.some((e) => e.track.id === p.tracks[0]!.id)).toBe(false);
    const segs = collectAudioSegments(p, { mode: 'song', from: 0, to: 64 });
    expect(segs).toHaveLength(1);
    expect(segs[0]).toMatchObject({ sampleId: 'gel1', source: 'frozen' });
    delete p.tracks[0]!.frozen;
    expect(collectEvents(p, { mode: 'song', from: 0, to: 64 })
      .some((e) => e.track.id === p.tracks[0]!.id)).toBe(true);
  });
});
