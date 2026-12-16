import { describe, expect, it } from 'vitest';
import {
  ALL_BLUEPRINT_PRESETS, INTERNAL_PLUGINS, automationValue, instantiatePlugin,
  instrumentTrackCompatibility, measurePluginQuality, midiLearnValue,
  processEffect, recallPluginSnapshot, renderSynthNote,
  setPluginParam, suiteReport, togglePluginLock,
} from './internalSuite';

describe('suite plugins internes', () => {
  it('registre complet familles demandées, VST externe non prioritaire', () => {
    const r = suiteReport();
    expect(r.plugins).toBeGreaterThanOrEqual(28);
    expect(r.instruments).toBeGreaterThanOrEqual(14);
    expect(r.effects).toBeGreaterThanOrEqual(14);
    expect(r.blueprintPresets).toBe(16);
    expect(r.externalVst).toMatch(/future/);
    for (const p of INTERNAL_PLUGINS) {
      expect(p.params.length).toBeGreaterThanOrEqual(3);
      expect(p.cpuPercentEstimate).toBeGreaterThan(0);
      expect(p.latencySamples).toBeGreaterThanOrEqual(0);
    }
  });

  it('verrous manuels inviolables, automation et MIDI Learn', () => {
    let inst = instantiatePlugin('reverb');
    inst = setPluginParam(inst, 'mix', 0.42, 'manuel');
    const afterAgent = setPluginParam(inst, 'mix', 0.9, 'agent');
    expect(afterAgent.params.mix).toBe(0.42);
    inst = { ...inst, automation: [{ param: 'decay', points: [{ step: 0, value: 1 }, { step: 16, value: 3 }] }] };
    expect(automationValue(inst, 'decay', 8)).toBeCloseTo(2);
    inst = { ...inst, midiLearn: { decay: 74 } };
    expect(midiLearnValue(inst, 74, 127).params.decay).toBeCloseTo(12);
  });

  it('verrou déverrouillable : agents et automation reprennent la main', () => {
    let inst = setPluginParam(instantiatePlugin('reverb'), 'mix', 0.42, 'manuel');
    expect(inst.locked).toContain('mix');
    expect(inst.mode).toBe('manuel');
    inst = togglePluginLock(inst, 'mix');
    expect(inst.locked).not.toContain('mix');
    expect(inst.mode).toBe('assisté'); // déverrouillage non cosmétique
    expect(setPluginParam(inst, 'mix', 0.9, 'agent').params.mix).toBe(0.9);
    // Re-verrouiller puis déverrouiller un paramètre inconnu : sans effet.
    inst = togglePluginLock(inst, 'decay');
    expect(inst.locked).toContain('decay');
    expect(togglePluginLock(inst, 'inconnu')).toBe(inst);
  });

  it('snapshot A/B : rappel exact, borné, verrouillé ; absent = inchangé', () => {
    let inst = instantiatePlugin('reverb');
    expect(recallPluginSnapshot(inst, 'A')).toBe(inst);
    inst = { ...inst, params: { ...inst.params, mix: 0.2, decay: 2 }, snapshotA: { mix: 0.8, decay: 999, inconnu: 1 } };
    inst = { ...inst, params: { ...inst.params, mix: 0.1 }, snapshotB: { mix: 0.5 } };
    const a = recallPluginSnapshot(inst, 'A');
    expect(a.params.mix).toBe(0.8);
    expect(a.params.decay).toBe(12); // borné au registre
    expect(a.locked).toEqual(expect.arrayContaining(['mix', 'decay']));
    expect(setPluginParam(a, 'mix', 0.1, 'agent').params.mix).toBe(0.8);
    expect(recallPluginSnapshot(a, 'B').params.mix).toBe(0.5);
  });

  it('instrument attachable restreint/averti selon track.kind (fidèle scheduler)', () => {
    expect(instrumentTrackCompatibility('drums', 'drum').ok).toBe(true);
    expect(instrumentTrackCompatibility('drums', 'synth').ok).toBe(false);
    expect(instrumentTrackCompatibility('world-perc', 'sampler').ok).toBe(false);
    expect(instrumentTrackCompatibility('sampler', 'sampler').ok).toBe(true);
    expect(instrumentTrackCompatibility('sampler', 'synth').ok).toBe(false);
    expect(instrumentTrackCompatibility('sub-synth', 'synth').ok).toBe(true);
    expect(instrumentTrackCompatibility('sub-synth', 'drum').ok).toBe(false);
    expect(instrumentTrackCompatibility('keys-strings', 'sampler').ok).toBe(false);
    const bassOnSynth = instrumentTrackCompatibility('bass', 'synth');
    expect(bassOnSynth.ok).toBe(true);
    expect(bassOnSynth.warning).toMatch(/mono/);
    expect(instrumentTrackCompatibility('reverb', 'drum').ok).toBe(true); // effet partout
  });

  it('presets blueprint paramétrés depuis le mix du blueprint', () => {
    const chain = ALL_BLUEPRINT_PRESETS['maghreb-levant']!;
    expect(chain.map((c) => c.pluginId)).toContain('reverb');
    expect(chain.find((c) => c.pluginId === 'mastering')!.params.ceiling).toBe(-1);
  });

  it('noyaux DSP propres et mesurés', () => {
    for (const family of ['synth-subtractive', 'synth-fm', 'synth-wavetable', 'synth-additive', 'synth-granular', 'synth-physical'] as const) {
      const note = renderSynthNote(family, 69, 0.2);
      expect(note.every((x) => Number.isFinite(x) && Math.abs(x) <= 1)).toBe(true);
      expect(Math.max(...note.map(Math.abs))).toBeGreaterThan(0.05);
    }
    const input = renderSynthNote('synth-subtractive', 57, 0.3);
    for (const id of ['saturation', 'delay', 'reverb', 'compressor', 'gate', 'deesser', 'modulation', 'transient', 'restoration', 'mastering']) {
      const out = processEffect(id, input, { mix: 0.4, drive: 0.3, ceiling: -1 });
      expect(out.every((x) => Number.isFinite(x))).toBe(true);
    }
    const q = measurePluginQuality('saturation');
    expect(q.oversampling).toBe(4);
    expect(q.clipped).toBe(0);
  });
});

describe('plugins branchés temps réel (round 3)', () => {
  it('automation évaluée au step + persistance projet bornée', async () => {
    const { pluginParamAt } = await import('../engine/graph');
    const { normalizeProject, newProject } = await import('../../core/project');
    const inst = instantiatePlugin('reverb');
    inst.automation = [{ param: 'mix', points: [{ step: 0, value: 0.1 }, { step: 16, value: 0.5 }] }];
    expect(pluginParamAt(inst, 'mix', 8)).toBeCloseTo(0.3);
    expect(pluginParamAt(inst, 'mix', 99)).toBe(0.5);
    const project = newProject('test plugins');
    project.tracks[0]!.plugins = [inst];
    project.masterPlugins = [instantiatePlugin('mastering')];
    const roundTrip = normalizeProject(JSON.parse(JSON.stringify(project)));
    expect(roundTrip.tracks[0]!.plugins?.[0]?.pluginId).toBe('reverb');
    expect(roundTrip.tracks[0]!.plugins?.[0]?.automation[0]?.points).toHaveLength(2);
    expect(roundTrip.masterPlugins?.[0]?.pluginId).toBe('mastering');
  });

  it('exemples rendus mesurés pour les 29 plugins', () => {
    for (const p of INTERNAL_PLUGINS) {
      const q = measurePluginQuality(p.id);
      expect(q.samples).toBeGreaterThan(0);
      expect(q.clipped).toBe(0);
      expect(q.latencyMs).toBeGreaterThanOrEqual(0);
    }
  });
});
