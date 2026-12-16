// Verrous auto/manuel bout en bout (vague 2) : un agent qui remplace le
// projet entier ne contourne plus les verrous plugin, un verrou partiel
// n'empêche plus le reste de la suggestion, bornes d'export propres.
import { describe, expect, it } from 'vitest';
import { newProject } from '../core/project';
import type { InternalPluginInstance, Project } from '../core/types';
import { encodeWav } from '../audio/dsp/wav';
import { encodeMp3 } from '../audio/mp3';
import { projectToMidi } from '../audio/midi';
import {
  applyEffectSuggestions, defaultEffectsRackState, restoreLockedEffects, suggestEffects,
} from './effects-rack';

const inst = (pluginId: string, params: Record<string, number>, locked: string[], mode: InternalPluginInstance['mode'] = 'assisté'): InternalPluginInstance => ({
  pluginId, params, bypass: false, mode, locked, midiLearn: {}, automation: [],
});

function projectWithLocks(): Project {
  const p = newProject('Verrous');
  p.tracks[0].plugins = [inst('reverb', { mix: 0.42, decay: 2.4 }, ['mix'])];
  p.tracks[1].plugins = [inst('saturation', { drive: 0.7, mix: 0.5 }, [], 'manuel')];
  p.masterPlugins = [inst('mastering', { ceiling: -1.5, glue: 0.4 }, ['ceiling'])];
  return p;
}

describe('restoreLockedEffects — plugins', () => {
  it('paramètre plugin verrouillé restauré, libre laissé à l’agent', () => {
    const before = projectWithLocks();
    const after = structuredClone(before);
    after.tracks[0].plugins![0].params.mix = 0.05;
    after.tracks[0].plugins![0].params.decay = 5;
    after.masterPlugins![0].params.ceiling = 0;
    after.masterPlugins![0].params.glue = 0.9;
    const restored = restoreLockedEffects(before, after, defaultEffectsRackState());
    expect(restored.tracks[0].plugins![0].params.mix).toBe(0.42);
    expect(restored.tracks[0].plugins![0].params.decay).toBe(5);
    expect(restored.masterPlugins![0].params.ceiling).toBe(-1.5);
    expect(restored.masterPlugins![0].params.glue).toBe(0.9);
  });

  it('instance en mode manuel : entière intacte', () => {
    const before = projectWithLocks();
    const after = structuredClone(before);
    after.tracks[1].plugins![0].params.drive = 0.1;
    after.tracks[1].plugins![0].bypass = true;
    const restored = restoreLockedEffects(before, after, defaultEffectsRackState());
    expect(restored.tracks[1].plugins![0].params.drive).toBe(0.7);
    expect(restored.tracks[1].plugins![0].bypass).toBe(false);
  });

  it('instance verrouillée supprimée par l’agent : ré-attachée', () => {
    const before = projectWithLocks();
    const after = structuredClone(before);
    after.tracks[0].plugins = [];
    after.masterPlugins = undefined;
    const restored = restoreLockedEffects(before, after, defaultEffectsRackState());
    expect(restored.tracks[0].plugins![0].params.mix).toBe(0.42);
    expect(restored.masterPlugins![0].params.ceiling).toBe(-1.5);
  });

  it('verrou mixer toujours restauré (non-régression)', () => {
    const before = projectWithLocks();
    before.tracks[0].mixer.lockedFxParams = ['reverb'];
    before.tracks[0].mixer.reverb = 0.33;
    const after = structuredClone(before);
    after.tracks[0].mixer.reverb = 0.9;
    const restored = restoreLockedEffects(before, after, defaultEffectsRackState());
    expect(restored.tracks[0].mixer.reverb).toBe(0.33);
  });
});

describe('applyEffectSuggestions — verrou partiel', () => {
  it('les paramètres libres s’appliquent, le verrouillé ne bouge pas', () => {
    const p = newProject('Partiel');
    const kick = p.tracks.find((t) => t.role === 'kick') ?? p.tracks[0];
    kick.mixer.lockedFxParams = ['eqLow'];
    kick.mixer.eqLow = 3;
    const state = defaultEffectsRackState();
    const suggestions = suggestEffects(p, state).filter((s) => s.trackId === kick.id && s.effect === 'eq');
    expect(suggestions.length).toBe(1);
    expect(suggestions[0].blockedByLock).toBe(true);
    const result = applyEffectSuggestions(p, state, suggestions);
    const track = result.project.tracks.find((t) => t.id === kick.id)!;
    expect(track.mixer.eqLow).toBe(3); // verrouillé
    expect(track.mixer.lowCut).toBe(suggestions[0].params.lowCut); // libre appliqué
    expect(result.applied.length).toBe(1);
  });

  it('mode manuel : rien ne s’applique', () => {
    const p = newProject('Manuel');
    const state = { ...defaultEffectsRackState(), projectMode: 'manual' as const };
    const suggestions = suggestEffects(p, state);
    const result = applyEffectSuggestions(p, state, suggestions);
    expect(result.applied.length).toBe(0);
  });
});

describe('bornes d’export propres', () => {
  it('encodeWav refuse un audio vide, tronque les canaux inégaux', () => {
    expect(() => encodeWav({ sampleRate: 44100, channels: [] })).toThrow(/Export WAV impossible/);
    const bytes = encodeWav({ sampleRate: 44100, channels: [new Float32Array(100), new Float32Array(50)] }, 16);
    expect(bytes.length).toBe(44 + 50 * 2 * 2);
  });
  it('encodeMp3 refuse vide et fréquence non supportée, avant l’encodeur', async () => {
    await expect(encodeMp3({ sampleRate: 44100, channels: [new Float32Array(0)] })).rejects.toThrow(/audio vide/);
    await expect(encodeMp3({ sampleRate: 12345, channels: [new Float32Array(100)] })).rejects.toThrow(/non supportée/);
  });
  it('MIDI : tempo NaN borné, fichier valide', () => {
    const p = newProject('Midi');
    p.bpm = NaN;
    const bytes = projectToMidi(p, 'pattern', p.patterns[0].id);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('MThd');
  });
});
