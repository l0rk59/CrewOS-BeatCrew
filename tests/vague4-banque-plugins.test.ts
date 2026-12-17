// Vague 4 banque de sons + plugins vérité : inventaire chiffré,
// distinctivité mesurée (empreinte spectrale anti-doublon), ornements,
// macros, choix scoré, matrice piste/master, retours pilotés, chaînes
// agents. La modélisation n'est pas un instrument enregistré : ces tests
// prouvent des mécanismes distincts et audibles, pas un timbre réel.
import { describe, expect, it } from 'vitest';
import { MODELS, MODEL_SR, renderModelNote } from '../src/audio/dsp/instruments';
import { renderDrum, WORLD_PERC } from '../src/audio/dsp/drums';
import { TIMBRES } from '../src/audio/dsp/timbres';
import {
  BASS_PRESETS, DRUM_LABELS, SYNTH_PRESETS, applyMacros, drumSound,
} from '../src/core/presets';
import { makeSynthTrack, newProject, normalizeProject } from '../src/core/project';
import { planOrnament, ornamentIsAudible } from '../src/audio/engine/ornaments';
import { scorePresetChoices, presetFamily } from '../src/agents/music/sounds';
import { presetForWorldInstrument } from '../src/agents/music/worldDeep';
import { pluginPlacement, unwiredPluginParams, INTERNAL_PLUGINS } from '../src/audio/plugins/internalSuite';
import { resolveFxPluginOverrides } from '../src/audio/engine/graph';
import { attachAgentPluginChains } from '../src/integration/effects-rack';
import type { DrumType } from '../src/core/types';

/** Empreinte : énergies par bandes log (Goertzel), centroïde, décroissance. */
function fingerprint(d: Float32Array, sr: number): number[] {
  const bands = [80, 160, 320, 640, 1280, 2560, 5120, 10240];
  const start = Math.round(0.01 * sr);
  const n = Math.min(d.length - start, Math.round(0.5 * sr));
  const energies = bands.map((f) => {
    const w = (2 * Math.PI * f) / sr;
    const k = 2 * Math.cos(w);
    let s1 = 0;
    let s2 = 0;
    for (let i = start; i < start + n; i++) {
      const s0 = d[i]! + k * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / n;
  });
  const total = energies.reduce((a, b) => a + b, 0) || 1;
  const centroid = energies.reduce((a, e, i) => a + e * Math.log2(bands[i]!), 0) / total;
  const rms = (from: number, to: number) => {
    let acc = 0;
    const a = Math.floor(from * sr);
    const b = Math.min(d.length, Math.floor(to * sr));
    for (let i = a; i < b; i++) acc += d[i]! * d[i]!;
    return Math.sqrt(acc / Math.max(1, b - a));
  };
  const decay = rms(0.35, 0.6) / Math.max(1e-6, rms(0.01, 0.12));
  let zc = 0;
  for (let i = start + 1; i < start + n; i++) if ((d[i - 1]! < 0) !== (d[i]! < 0)) zc++;
  return [
    ...energies.map((e) => Math.log10(e / total + 1e-4)),
    centroid / 4,
    Math.log10(decay + 1e-3),
    Math.log10(zc / n + 1e-4),
  ];
}

function closestPairs(prints: Map<string, number[]>): Array<{ pair: string; dist: number }> {
  const names = [...prints.keys()];
  const out: Array<{ pair: string; dist: number }> = [];
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const a = prints.get(names[i]!)!;
      const b = prints.get(names[j]!)!;
      const dist = Math.sqrt(a.reduce((acc, v, k) => acc + (v - b[k]!) ** 2, 0));
      out.push({ pair: `${names[i]}~${names[j]}`, dist });
    }
  }
  return out.sort((x, y) => x.dist - y.dist);
}

describe('inventaire banque vague 4 (avant -> après)', () => {
  it('presets/modèles/timbres/basses/drums chiffrés, 0 fichier audio', () => {
    // avant : 42 mélodiques, 18 modèles, 16 timbres, 13 basses, 22 drums
    expect(Object.keys(SYNTH_PRESETS).length).toBe(63);
    expect(MODELS.length).toBe(34);
    expect(Object.keys(TIMBRES).length).toBe(18);
    expect(Object.keys(BASS_PRESETS).length).toBe(17);
    expect(Object.keys(DRUM_LABELS).length).toBe(40);
    expect(WORLD_PERC.size).toBe(18);
    // organ-full n'est plus orphelin, harpe/harmonica existent en presets
    expect(SYNTH_PRESETS.organfull?.patch.timbre).toBe('organ-full');
    expect(SYNTH_PRESETS.harp).toBeTruthy();
    expect(SYNTH_PRESETS.harmonica).toBeTruthy();
    for (const id of ['oud', 'qanun', 'sitar', 'tanpura', 'kora', 'ngoni', 'guzheng',
      'balafon', 'mbira', 'saron', 'gender', 'gong', 'handpan', 'xylophone',
      'glockenspiel', 'tubular', 'choirmorph', 'stringmachine', 'supersawcurve', 'fmkeys']) {
      expect(SYNTH_PRESETS[id], id).toBeTruthy();
    }
    for (const id of ['pickbass', 'mutedbass', 'logfm', '808par']) {
      expect(BASS_PRESETS[id], id).toBeTruthy();
    }
  });

  it('nouveaux types persistés au rechargement (normalisation)', () => {
    const p = newProject('Monde');
    const t = makeSynthTrack('melody', 'oud');
    applyMacros(t, { brightness: 0.8 }, 'manuel');
    p.tracks.push(t);
    p.tracks[0]!.drum = drumSound('darbuka-dum');
    const back = normalizeProject(JSON.parse(JSON.stringify(p)));
    const oud = back.tracks.find((x) => x.synth?.model === 'oud');
    expect(oud).toBeTruthy();
    expect(oud!.macros?.brightness).toBeCloseTo(0.8);
    expect(oud!.macroLocks).toContain('brightness');
    expect(back.tracks.some((x) => x.drum?.type === 'darbuka-dum')).toBe(true);
  });
});

describe('distinctivité mesurée (anti-doublon)', () => {
  it('34 modèles : aucune paire quasi identique à hauteur égale', () => {
    const prints = new Map(MODELS.map((m) => [m, fingerprint(renderModelNote(m, 60, 1), MODEL_SR)]));
    const closest = closestPairs(prints);
    // Seuil justifié par la mesure : la paire la plus proche des 34
    // modèles est musicbox~kalimba à 0,219 (préexistante, deux lames
    // douces) ; un doublon de mécanisme tomberait nettement sous 0,15.
    expect(closest[0]!.dist, `plus proches : ${closest.slice(0, 5).map((c) => `${c.pair}=${c.dist.toFixed(3)}`).join(' ')}`)
      .toBeGreaterThan(0.2);
  });

  it('18 percussions articulées : frappes distinctes, pas des renommages', () => {
    const types = [...WORLD_PERC] as DrumType[];
    const prints = new Map(types.map((t) => [t, fingerprint(renderDrum(drumSound(t), 44100), 44100)]));
    const closest = closestPairs(prints);
    expect(closest[0]!.dist, `plus proches : ${closest.slice(0, 5).map((c) => `${c.pair}=${c.dist.toFixed(3)}`).join(' ')}`)
      .toBeGreaterThan(0.18);
    // articulations d'une même famille audiblement différentes
    const dist = (a: string, b: string) => closest.find((c) => c.pair === `${a}~${b}` || c.pair === `${b}~${a}`)!.dist;
    expect(dist('darbuka-dum', 'darbuka-tek')).toBeGreaterThan(0.4);
    expect(dist('tabla-dayan', 'tabla-bayan')).toBeGreaterThan(0.4);
    expect(dist('djembe-bass', 'djembe-slap')).toBeGreaterThan(0.4);
  });
});

describe('ornements rendus, macros, choix scoré', () => {
  it('plans d’ornement bornés et audibles, marqueurs d’arrangement muets', () => {
    for (const o of ['meend (glissé)', 'gamak', 'kan', 'mordent', 'glissando oud',
      'tremolo koto', 'rasgueado', 'rolls fiddle', 'cuts', 'crans', 'trilles',
      'appoggiature', 'slide guitare', 'vibrato tardif',
      'picado', 'ligado', 'mordente flamenco']) {
      expect(ornamentIsAudible(o), o).toBe(true);
      const plan = planOrnament(o, 0.8);
      for (const pt of plan.pitchCurve) expect(Math.abs(pt.cents)).toBeLessThanOrEqual(400);
      expect(plan.grace.length).toBeLessThanOrEqual(8);
    }
    expect(planOrnament('meend', 0.8).pitchCurve[0]!.cents).toBeLessThan(0);
    expect(planOrnament('rasgueado', 0.8).stagger).toBeGreaterThan(0);
    expect(ornamentIsAudible('ancrage cycle')).toBe(false);
    expect(ornamentIsAudible(undefined)).toBe(false);
  });

  it('macros : agent pose, manuel verrouille, agent ne retouche plus', () => {
    const t = makeSynthTrack('melody', 'oud');
    applyMacros(t, { brightness: 0.9, buzz: 0.7 }, 'agent');
    const cutAgent = t.synth!.cutoff;
    applyMacros(t, { brightness: 0.2 }, 'manuel');
    expect(t.macroLocks).toContain('brightness');
    expect(t.synth!.cutoff).toBeLessThan(cutAgent);
    const cutManual = t.synth!.cutoff;
    applyMacros(t, { brightness: 0.95 }, 'agent');
    expect(t.synth!.cutoff).toBe(cutManual);
    expect(t.macros!.brightness).toBeCloseTo(0.2);
  });

  it('choix scoré : diversité et masquage pénalisent le doublon de famille', () => {
    const scored = scorePresetChoices(['oud', 'qanun', 'balafon', 'piano'], {
      role: 'melody', mood: 'chill', chosen: ['nylon'],
    });
    const oud = scored.find((s) => s.preset === 'oud')!;
    const balafon = scored.find((s) => s.preset === 'balafon')!;
    expect(presetFamily('oud')).toBe('cordes-pincees');
    expect(oud.diversity).toBeLessThan(balafon.diversity);
    expect(oud.reason).toContain('masquage');
    expect(scored[0]!.total).toBeGreaterThanOrEqual(scored[scored.length - 1]!.total);
  });

  it('blueprints : chaque instrument monde a son modèle, pas un substitut', () => {
    const spec = (role: string) => ({ role, articulation: '', pan: 0, register: [50, 80] as [number, number], licenceNote: 'test' });
    expect(presetForWorldInstrument(spec('oud'))).toBe('oud');
    expect(presetForWorldInstrument(spec('qanun'))).toBe('qanun');
    expect(presetForWorldInstrument(spec('sitar'))).toBe('sitar');
    expect(presetForWorldInstrument(spec('tanpura bourdon'))).toBe('tanpura');
    expect(presetForWorldInstrument(spec('guzheng'))).toBe('guzheng');
    expect(presetForWorldInstrument(spec('saron metallophone'))).toBe('saron');
    expect(presetForWorldInstrument(spec('gender'))).toBe('gender');
    expect(presetForWorldInstrument(spec('gong ageng'))).toBe('gong');
    expect(presetForWorldInstrument(spec('balafon'))).toBe('balafon');
    expect(presetForWorldInstrument(spec('harpe'))).toBe('harp');
  });
});

describe('plugins vérité', () => {
  it('matrice piste/master explicite et aucun paramètre muet', () => {
    expect(pluginPlacement('mastering')).toMatchObject({ track: false, master: true });
    expect(pluginPlacement('sub-synth')).toMatchObject({ track: true, master: false });
    expect(pluginPlacement('compressor')).toMatchObject({ track: true, master: true });
    expect(pluginPlacement('modulation')).toMatchObject({ track: true, master: false });
    expect(pluginPlacement('reverb')).toMatchObject({ track: true, master: true });
    for (const plugin of INTERNAL_PLUGINS) {
      expect(unwiredPluginParams(plugin.id), plugin.id).toEqual([]);
      const placement = pluginPlacement(plugin.id);
      expect(placement.track || placement.master).toBe(true);
      expect(placement.note.length).toBeGreaterThan(10);
    }
  });

  it('retours partagés : priorité manuelle/verrouillée, journalisée', () => {
    const p = newProject('Retours');
    const mk = (decay: number, mode: 'auto' | 'manuel', locked: string[] = []) => ({
      pluginId: 'reverb',
      params: { decay, preDelay: 20, damping: 0.5, duckDb: -9, mix: 0.3, output: -3 },
      bypass: false, mode, locked, midiLearn: {}, automation: [],
    });
    p.tracks[0]!.plugins = [mk(1.2, 'auto')];
    p.tracks[1]!.plugins = [mk(5.5, 'manuel', ['decay'])];
    const overrides = resolveFxPluginOverrides(p);
    expect(overrides.fx.reverbSize).toBeCloseTo(5.5);
    expect(overrides.reverbDucking).toBeCloseTo(0.5);
    expect(overrides.reverbOutputDb).toBe(-3);
    expect(overrides.reasons.join(' ')).toContain('priorité manuelle/verrouillée');
  });

  it('chaînes agents : attachées par rôle, sans doublon ni écrasement', () => {
    const p = newProject('Chaînes');
    const first = attachAgentPluginChains(p);
    expect(first.attached).toBeGreaterThan(0);
    expect(first.explanations.join(' ')).toContain('Chaîne plugins agents');
    expect(first.project.masterPlugins?.some((x) => x.pluginId === 'mastering')).toBe(true);
    const second = attachAgentPluginChains(first.project);
    expect(second.attached).toBe(0);
    // un plugin manuel bypassé n'est pas ré-attaché par-dessus
    const manual = newProject('Manuel');
    const bass = manual.tracks.find((t) => t.role === 'bass') ?? manual.tracks[0]!;
    bass.plugins = [{
      pluginId: 'compressor', params: { threshold: -30, ratio: 2, attack: 10, release: 100, makeup: 0 },
      bypass: true, mode: 'manuel', locked: ['threshold'], midiLearn: {}, automation: [],
    }];
    const out = attachAgentPluginChains(manual);
    const bassOut = out.project.tracks.find((t) => t.id === bass.id)!;
    const comps = (bassOut.plugins ?? []).filter((x) => x.pluginId === 'compressor');
    expect(comps).toHaveLength(1);
    expect(comps[0]!.bypass).toBe(true);
    expect(comps[0]!.params.threshold).toBe(-30);
  });
});
