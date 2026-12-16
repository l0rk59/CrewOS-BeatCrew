/**
 * Suite de plugins INTERNES ultra poussée — décision Lorenzo : développer
 * nos instruments/effets dans l'app plutôt que prioriser l'hébergement VST
 * externe (extension future seulement).
 *
 * Architecture : registre typé (paramètres bornés, unités, automation,
 * MIDI Learn, A/B, bypass, CPU/latence estimés), presets par blueprint
 * musique du monde, contrôle agents auto/assisté/manuel avec verrous
 * inviolables, noyaux DSP purs mesurables (anti-aliasing PolyBLEP,
 * oversampling ciblé saturation, convolution, dynamique lookahead bornée).
 */
import { oscillatorSample, oversampledSaturation, audioQc, softClipCeiling, translationAudit } from '../dsp/excellence';
import { renderPluckedString, renderMembrane, convolveIr, syntheticImpulseResponse, midiToFreq } from '../dsp/realistic';
import { WORLD_BLUEPRINTS_DEEP, type WorldBlueprint } from '../../crewos/core/worldMusic';
import type { InternalPluginInstance } from '../../core/types';
import {
  Biquad, benchmarkInsert, effectiveParamValue, isInsertPlugin, processInsertOffline,
} from './realtime';
export {
  abLevelMatched, agentApplyParams, automationSegments, benchmarkInsert,
  effectiveParamValue, masterOffline, processInsertOffline,
} from './realtime';

export type PluginKind = 'instrument' | 'effect' | 'mastering';
export type PluginFamily =
  | 'synth-subtractive' | 'synth-fm' | 'synth-wavetable' | 'synth-additive' | 'synth-granular' | 'synth-physical'
  | 'sampler' | 'drums' | 'bass' | 'keys-strings' | 'guitar' | 'winds' | 'world-percussion' | 'voice'
  | 'dynamic-eq' | 'compressor' | 'gate' | 'deesser' | 'saturation' | 'exciter' | 'modulation'
  | 'delay' | 'reverb' | 'spatial' | 'transient' | 'sidechain' | 'pitch-formant' | 'restoration' | 'mastering';

export interface PluginParam {
  id: string; label: string; min: number; max: number; default: number;
  unit: string; automatable: boolean; midiLearnable: boolean; curve: 'linear' | 'log' | 'exp';
}
export interface InternalPlugin {
  id: string; name: string; kind: PluginKind; family: PluginFamily;
  description: string; params: PluginParam[];
  cpuPercentEstimate: number; latencySamples: number; oversampling: 1 | 2 | 4;
  articulations: string[];
}
const P = (id: string, label: string, min: number, max: number, def: number, unit = '', curve: PluginParam['curve'] = 'linear'): PluginParam =>
  ({ id, label, min, max, default: def, unit, automatable: true, midiLearnable: true, curve });
const PL = (id: string, name: string, kind: PluginKind, family: PluginFamily, description: string,
  params: PluginParam[], cpu: number, latency: number, os: 1 | 2 | 4, articulations: string[] = []): InternalPlugin =>
  ({ id, name, kind, family, description, params, cpuPercentEstimate: cpu, latencySamples: latency, oversampling: os, articulations });

const env = [P('attack', 'Attaque', 0.001, 2, 0.01, 's', 'log'), P('decay', 'Decay', 0.01, 4, 0.4, 's', 'log'),
  P('sustain', 'Sustain', 0, 1, 0.6), P('release', 'Release', 0.01, 6, 0.8, 's', 'log')];
const mixP = [P('mix', 'Mix', 0, 1, 0.3), P('output', 'Sortie', -24, 12, 0, 'dB')];

export const INTERNAL_PLUGINS: InternalPlugin[] = [
  PL('sub-synth', 'Crew Subtractive', 'instrument', 'synth-subtractive', 'Oscillateurs PolyBLEP anti-aliasés, filtre résonant, enveloppes', [P('wave', 'Forme', 0, 3, 2), P('cutoff', 'Cutoff', 40, 18000, 4200, 'Hz', 'log'), P('resonance', 'Résonance', 0, 0.95, 0.3), P('detune', 'Detune', -50, 50, 6, 'cents'), ...env], 1.8, 0, 2, ['legato', 'staccato', 'glide']),
  PL('fm-synth', 'Crew FM', 'instrument', 'synth-fm', 'FM 4 opérateurs, ratios harmoniques/inharmoniques, cloches et basses', [P('ratio', 'Ratio', 0.5, 8, 2), P('index', 'Index FM', 0, 12, 3.2), P('feedback', 'Feedback', 0, 0.9, 0.15), ...env], 1.4, 0, 2, ['cloche', 'basse FM', 'épiano']),
  PL('wavetable', 'Crew Wavetable', 'instrument', 'synth-wavetable', 'Tables morphables, scan automatisable, unison', [P('position', 'Position table', 0, 1, 0.35), P('unison', 'Unison', 1, 7, 3), P('spread', 'Spread', 0, 1, 0.4), P('cutoff', 'Cutoff', 40, 18000, 6000, 'Hz', 'log'), ...env], 2.6, 0, 2, ['pad', 'pluck', 'lead']),
  PL('additive', 'Crew Additive', 'instrument', 'synth-additive', 'Partiels harmoniques/inharmoniques, morphing spectral', [P('partials', 'Partiels', 4, 64, 24), P('brightness', 'Brillance', 0, 1, 0.55), P('inharmonicity', 'Inharmonicité', 0, 1, 0.08), ...env], 2.2, 0, 1, ['orgue', 'cloche', 'cordes synthétiques']),
  PL('granular', 'Crew Granular', 'instrument', 'synth-granular', 'Grains fenêtrés Hann, densité, spray, freeze', [P('grainMs', 'Grain', 10, 400, 90, 'ms', 'log'), P('density', 'Densité', 1, 80, 24, '/s'), P('spray', 'Spray', 0, 1, 0.35), P('freeze', 'Freeze', 0, 1, 0), ...env], 3.4, 256, 1, ['texture', 'pad gelé', 'rythmique']),
  PL('physical', 'Crew Physical', 'instrument', 'synth-physical', 'Corde pincée Karplus-Strong, membrane modale, colonne d’air', [P('brightness', 'Brillance', 0, 1, 0.55), P('damping', 'Amortissement', 0, 1, 0.4), P('body', 'Corps modal', 0, 1, 0.45), P('breath', 'Souffle', 0, 1, 0.2), ...env], 2.0, 0, 1, ['pincé', 'frappé', 'soufflé', 'pizzicato']),
  PL('sampler', 'Crew Sampler Pro', 'instrument', 'sampler', 'Multisample zones note/vélocité, round-robin, articulations, licence vérifiée', [P('root', 'Note racine', 0, 127, 60), P('stretch', 'Time-stretch', 0.5, 2, 1), P('pitch', 'Pitch', -24, 24, 0, 'st'), P('rr', 'Round-robin', 1, 8, 4), ...env], 1.6, 128, 1, ['sustain', 'staccato', 'legato', 'chop']),
  PL('drums', 'Crew Drums / 808', 'instrument', 'drums', 'Kits synthétisés/modélisés, 808 accordée glissante, layering', [P('tune', 'Accordage', -12, 12, 0, 'st'), P('punch', 'Punch', 0, 1, 0.6), P('decay808', 'Decay 808', 0.1, 3, 1.4, 's', 'log'), P('glideMs', 'Glide 808', 0, 240, 80, 'ms')], 1.2, 0, 2, ['kick', 'snare', 'hat fermé/ouvert', '808 glide']),
  PL('bass', 'Crew Bass', 'instrument', 'bass', 'Sub, reese, acid, électrique, log drum, mono grave', [P('sub', 'Sub', 0, 1, 0.7), P('drive', 'Drive', 0, 1, 0.25), P('cutoff', 'Cutoff', 40, 8000, 900, 'Hz', 'log'), P('glideMs', 'Glide', 0, 240, 40, 'ms')], 1.3, 0, 2, ['sub', 'reese', 'acid', 'log drum', 'walking']),
  PL('keys-strings', 'Crew Piano & Cordes', 'instrument', 'keys-strings', 'Piano modélisé, épianos, cordes, harpe, koto', [P('hammer', 'Marteau', 0, 1, 0.55), P('pedal', 'Pédale', 0, 1, 0.35), P('bow', 'Archet', 0, 1, 0.5), ...env], 2.4, 0, 1, ['legato', 'staccato', 'pizzicato', 'tremolo']),
  PL('guitar', 'Crew Guitares', 'instrument', 'guitar', 'Nylon, acoustique, électrique, oud/guitare flamenca modélisés', [P('pick', 'Attaque médiator/doigt', 0, 1, 0.5), P('body', 'Caisse', 0, 1, 0.5), P('slide', 'Slides', 0, 1, 0.3), ...env], 2.0, 0, 1, ['arpège', 'rasgueado', 'picado', 'muted']),
  PL('winds', 'Crew Vents', 'instrument', 'winds', 'Flûtes, ney, bansuri, shakuhachi, cuivres, anches', [P('breath', 'Souffle', 0, 1, 0.35), P('vibrato', 'Vibrato', 0, 1, 0.3), P('growl', 'Growl', 0, 1, 0.1), ...env], 1.9, 0, 1, ['legato', 'staccato', 'souffle', 'cuivres stab']),
  PL('world-perc', 'Crew Percussions Monde', 'instrument', 'world-percussion', 'Darbuka, tabla, congas, palmas, cajón, métallophones', [P('skin', 'Peau', 0, 1, 0.55), P('room', 'Salle', 0, 1, 0.3), P('accent', 'Accent cycle', 0, 1, 0.6)], 1.1, 0, 1, ['dum/tek', 'theka', 'tumbao', 'palmas', 'gong']),
  PL('voice', 'Crew Voice', 'instrument', 'voice', 'Voix synthétiques originales, formants, tags, consentement requis pour clone', [P('formant', 'Formant', -12, 12, 0, 'st'), P('pitch', 'Pitch', -12, 12, 0, 'st'), P('breath', 'Souffle', 0, 1, 0.25), P('emotion', 'Émotion', 0, 1, 0.5)], 2.8, 512, 1, ['tag', 'intro', 'dialogue fictif', 'chœur synthétique']),
  PL('dynamic-eq', 'Crew Dynamic EQ', 'effect', 'dynamic-eq', 'EQ dynamique par bande, sidechain interne/externe', [P('freq', 'Fréquence', 20, 20000, 300, 'Hz', 'log'), P('gain', 'Gain', -18, 18, -3, 'dB'), P('threshold', 'Seuil', -60, 0, -24, 'dB'), P('q', 'Q', 0.3, 12, 1.2)], 1.5, 128, 2),
  PL('compressor', 'Crew Compressor', 'effect', 'compressor', 'VCA/opto/FET, lookahead borné, sidechain filtré', [P('threshold', 'Seuil', -60, 0, -16, 'dB'), P('ratio', 'Ratio', 1, 20, 3), P('attack', 'Attaque', 0.1, 200, 18, 'ms', 'log'), P('release', 'Release', 10, 1000, 180, 'ms', 'log'), P('makeup', 'Makeup', 0, 24, 2, 'dB')], 1.2, 256, 2),
  PL('gate', 'Crew Gate/Expander', 'effect', 'gate', 'Gate lookahead temps réel (AudioWorklet + noyau pur), hystérésis, hold', [P('threshold', 'Seuil', -80, 0, -42, 'dB'), P('range', 'Range', 0, 60, 24, 'dB'), P('hold', 'Hold', 0, 500, 40, 'ms'), P('attack', 'Attaque', 0.05, 100, 1, 'ms', 'log'), P('release', 'Release', 5, 2000, 120, 'ms', 'log')], 0.7, 128, 1),
  PL('deesser', 'Crew De-esser', 'effect', 'deesser', 'De-esser split-band temps réel : seule la bande aiguë est réduite', [P('freq', 'Fréquence', 3000, 12000, 6500, 'Hz', 'log'), P('threshold', 'Seuil', -60, 0, -22, 'dB'), P('range', 'Réduction max', 0, 18, 6, 'dB'), P('attack', 'Attaque', 0.05, 50, 1, 'ms', 'log'), P('release', 'Release', 5, 1000, 60, 'ms', 'log')], 0.9, 0, 2),
  PL('saturation', 'Crew Saturation', 'effect', 'saturation', 'Tape/tube/transistor, oversampling 2x/4x anti-aliasing', [P('drive', 'Drive', 0, 1, 0.3), P('tone', 'Tone', 0, 1, 0.5), ...mixP], 2.4, 64, 4),
  PL('exciter', 'Crew Exciter', 'effect', 'exciter', 'Harmoniques aiguës contrôlées, air', [P('amount', 'Quantité', 0, 1, 0.25), P('freq', 'Fréquence', 2000, 16000, 8000, 'Hz', 'log'), ...mixP], 1.4, 64, 2),
  PL('modulation', 'Crew Chorus/Phaser/Flanger', 'effect', 'modulation', 'Chorus, phaser, flanger synchronisables tempo', [P('rate', 'Vitesse', 0.01, 8, 0.3, 'Hz', 'log'), P('depth', 'Profondeur', 0, 1, 0.4), P('feedback', 'Feedback', 0, 0.9, 0.25), ...mixP], 1.1, 0, 1),
  PL('delay', 'Crew Delay', 'effect', 'delay', 'Ping-pong, ducking, divisions tempo, filtre feedback', [P('division', 'Division temps', 0.125, 2, 0.75), P('feedback', 'Feedback', 0, 0.92, 0.38), P('duckDb', 'Ducking', -18, 0, -5, 'dB'), P('lowCut', 'Low-cut', 40, 2000, 220, 'Hz', 'log'), ...mixP], 0.9, 0, 1),
  PL('reverb', 'Crew Reverb', 'effect', 'reverb', 'Convolution IR synthétiques + algorithmique, pré-delay, ducking', [P('decay', 'Decay', 0.2, 12, 2.4, 's', 'log'), P('preDelay', 'Pré-delay', 0, 200, 34, 'ms'), P('damping', 'Damping', 0, 1, 0.45), P('duckDb', 'Ducking', -18, 0, -4, 'dB'), ...mixP], 3.2, 512, 1),
  PL('spatial', 'Crew Spatial/Width', 'effect', 'spatial', 'Largeur, mono grave, binaural léger, corrélation', [P('width', 'Largeur', 0, 2, 1), P('monoBelow', 'Mono sous', 40, 500, 130, 'Hz', 'log'), P('rotation', 'Rotation', -45, 45, 0, '°')], 0.8, 64, 1),
  PL('transient', 'Crew Transient', 'effect', 'transient', 'Attaque/sustain indépendants du niveau', [P('attack', 'Attaque', -1, 1, 0.25), P('sustain', 'Sustain', -1, 1, -0.1), P('sensitivity', 'Sensibilité', 0, 1, 0.55)], 1.0, 256, 1),
  PL('sidechain', 'Crew Sidechain', 'effect', 'sidechain', 'Ducking kick→basse/pad, courbe et filtre', [P('amountDb', 'Ducking', -24, 0, -5, 'dB'), P('attack', 'Attaque', 0.1, 100, 4, 'ms', 'log'), P('release', 'Release', 10, 800, 160, 'ms', 'log')], 0.7, 128, 1),
  PL('pitch-formant', 'Crew Pitch/Formant', 'effect', 'pitch-formant', 'Pitch granulaire OLA temps réel, formant approché, microtons cents', [P('semitones', 'Demi-tons', -24, 24, 0, 'st'), P('cents', 'Cents', -100, 100, 0, 'cents'), P('formant', 'Formant', -12, 12, 0, 'st'), ...mixP], 3.6, 1024, 1),
  PL('restoration', 'Crew Restoration', 'effect', 'restoration', 'De-click médian, de-hum notch 50/60 Hz, de-noise expander aigu — temps réel', [P('declick', 'De-click', 0, 1, 0.5), P('denoise', 'De-noise', 0, 1, 0.35), P('dehum', 'De-hum', 0, 1, 0.4), P('humFreq', 'Ronflement', 50, 60, 50, 'Hz')], 3.0, 2, 1),
  PL('mastering', 'Crew Mastering/QC', 'mastering', 'mastering', 'EQ, glue, exciter, limiteur true-peak approx., LUFS approx., traduction', [P('ceiling', 'Ceiling', -6, 0, -1, 'dBTP approx.'), P('loudness', 'Cible loudness', -23, -8, -14, 'LUFS approx.'), P('glue', 'Glue', 0, 1, 0.4), P('width', 'Largeur', 0, 1.5, 0.95)], 2.6, 512, 4),
];

export const pluginById = (id: string) => INTERNAL_PLUGINS.find((p) => p.id === id);

/**
 * Paramètres réellement branchés sur le moteur temps réel (strip/master
 * graph.ts, voix voices.ts, inserts worklet, sampler scheduler.ts).
 * Tout paramètre déclaré hors de cette liste est conservé dans le projet
 * (presets/agents) mais SANS effet sonore : l'UI doit l'étiqueter
 * « non branché » au lieu de laisser croire qu'il agit. Les retours
 * reverb/delay sont partagés par toutes les pistes : leurs paramètres de
 * retour (decay, division…) vivent dans les réglages FX du projet, pas
 * par piste : le mix est l'envoi de la piste, les autres paramètres
 * pilotent le retour partagé (priorité manuelle/verrouillée, sinon
 * première instance attachée, journalisée par MixGraph).
 */
export const WIRED_PLUGIN_PARAMS: Record<string, readonly string[]> = {
  'sub-synth': ['wave', 'cutoff', 'resonance', 'detune', 'attack', 'decay', 'sustain', 'release'],
  'fm-synth': ['ratio', 'index', 'feedback', 'attack', 'decay', 'sustain', 'release'],
  wavetable: ['position', 'unison', 'spread', 'cutoff', 'attack', 'decay', 'sustain', 'release'],
  additive: ['partials', 'brightness', 'inharmonicity', 'attack', 'decay', 'sustain', 'release'],
  granular: ['grainMs', 'density', 'spray', 'freeze', 'attack', 'decay', 'sustain', 'release'],
  physical: ['brightness', 'damping', 'body', 'breath', 'attack', 'decay', 'sustain', 'release'],
  sampler: ['root', 'stretch', 'pitch', 'rr', 'attack', 'decay', 'sustain', 'release'],
  drums: ['tune', 'punch', 'decay808', 'glideMs'],
  bass: ['sub', 'drive', 'cutoff', 'glideMs'],
  'keys-strings': ['hammer', 'pedal', 'bow', 'attack', 'decay', 'sustain', 'release'],
  guitar: ['pick', 'body', 'slide', 'attack', 'decay', 'sustain', 'release'],
  winds: ['breath', 'vibrato', 'growl', 'attack', 'decay', 'sustain', 'release'],
  'world-perc': ['skin', 'room', 'accent'],
  voice: ['formant', 'pitch', 'breath', 'emotion'],
  'dynamic-eq': ['freq', 'gain', 'threshold', 'q'],
  compressor: ['threshold', 'ratio', 'attack', 'release', 'makeup'],
  gate: ['threshold', 'range', 'hold', 'attack', 'release'],
  deesser: ['freq', 'threshold', 'range', 'attack', 'release'],
  saturation: ['drive', 'tone', 'mix', 'output'],
  exciter: ['amount', 'freq', 'mix', 'output'],
  modulation: ['rate', 'depth', 'feedback', 'mix', 'output'],
  delay: ['division', 'feedback', 'duckDb', 'lowCut', 'mix', 'output'],
  reverb: ['decay', 'preDelay', 'damping', 'duckDb', 'mix', 'output'],
  spatial: ['width', 'monoBelow', 'rotation'],
  transient: ['attack', 'sustain', 'sensitivity'],
  sidechain: ['amountDb', 'attack', 'release'],
  'pitch-formant': ['semitones', 'cents', 'formant', 'mix', 'output'],
  restoration: ['declick', 'denoise', 'dehum', 'humFreq'],
  mastering: ['ceiling', 'loudness', 'glue', 'width'],
};

/**
 * Matrice piste/master EXPLICITE (vague 4) : où chaque plugin agit
 * réellement. L'UI propose le choix quand les deux sont vrais, refuse
 * et explique sinon ; le graphe ignore + journalise les placements
 * impossibles des anciens projets.
 */
export interface PluginPlacement { track: boolean; master: boolean; note: string }
export const PLUGIN_PLACEMENT: Record<string, PluginPlacement> = Object.fromEntries(
  INTERNAL_PLUGINS.map((plugin) => {
    if (plugin.kind === 'instrument') {
      return [plugin.id, { track: true, master: false, note: 'Instrument : voix d’une piste, jamais sur le master.' }];
    }
    if (plugin.id === 'mastering') {
      return [plugin.id, { track: false, master: true, note: 'Mastering : bus master uniquement.' }];
    }
    if (['dynamic-eq', 'compressor', 'saturation', 'exciter', 'gate', 'deesser', 'restoration', 'pitch-formant'].includes(plugin.id)) {
      return [plugin.id, { track: true, master: true, note: 'Piste ou master : mêmes paramètres branchés des deux côtés.' }];
    }
    if (plugin.id === 'reverb' || plugin.id === 'delay') {
      return [plugin.id, { track: true, master: true, note: 'Envoi par piste ; les paramètres de retour pilotent le retour partagé (priorité manuelle/verrouillée).' }];
    }
    return [plugin.id, { track: true, master: false, note: 'Effet de piste uniquement (le master a sa propre chaîne).' }];
  }),
);

export function pluginPlacement(pluginId: string): PluginPlacement {
  return PLUGIN_PLACEMENT[pluginId] ?? { track: true, master: false, note: '' };
}

/** Règle de conflit de nœuds, affichée dans l'UI (priorité explicite). */
export const PLUGIN_CONFLICT_RULE =
  'Conflits de nœuds : le premier plugin attaché qui réclame un nœud le garde, '
  + 'les suivants sont ignorés et journalisés. Un plugin attaché prime sur le '
  + 'réglage mixer/master du même nœud (EQ aigu, chorus, largeur, saturation…) '
  + 'jusqu’à son détachement, qui restaure les réglages du projet.';

export function isPluginParamWired(pluginId: string, paramId: string): boolean {
  return (WIRED_PLUGIN_PARAMS[pluginId] ?? []).includes(paramId);
}

/** Paramètres déclarés mais sans effet sonore (à étiqueter, jamais masquer). */
export function unwiredPluginParams(pluginId: string): PluginParam[] {
  const plugin = pluginById(pluginId);
  if (!plugin) return [];
  return plugin.params.filter((param) => !isPluginParamWired(pluginId, param.id));
}


export type PluginInstance = InternalPluginInstance;
export function instantiatePlugin(id: string): PluginInstance {
  const p = pluginById(id);
  if (!p) throw new Error(`Plugin interne inconnu : ${id}`);
  return {
    pluginId: id,
    params: Object.fromEntries(p.params.map((x) => [x.id, x.default])),
    bypass: false, mode: 'assisté', locked: [], midiLearn: {}, automation: [],
  };
}
export function setPluginParam(inst: PluginInstance, param: string, value: number, source: 'agent' | 'manuel'): PluginInstance {
  const p = pluginById(inst.pluginId)!;
  const spec = p.params.find((x) => x.id === param);
  if (!spec) throw new Error(`Paramètre inconnu ${param} sur ${inst.pluginId}`);
  if (source === 'agent' && (inst.mode === 'manuel' || inst.locked.includes(param))) return inst; // verrou inviolable
  if (!Number.isFinite(value)) return inst; // un NaN ne s'écrit jamais dans le projet
  const clamped = Math.min(spec.max, Math.max(spec.min, value));
  return {
    ...inst,
    params: { ...inst.params, [param]: clamped },
    locked: source === 'manuel' && !inst.locked.includes(param) ? [...inst.locked, param] : inst.locked,
    mode: source === 'manuel' ? 'manuel' : inst.mode,
  };
}
export function automationValue(inst: PluginInstance, param: string, step: number): number {
  // Verrou manuel inviolable : lane gelée sur la valeur manuelle.
  return effectiveParamValue(inst, param, step);
}
export function midiLearnValue(inst: PluginInstance, cc: number, value127: number): PluginInstance {
  const param = Object.entries(inst.midiLearn).find(([, c]) => c === cc)?.[0];
  if (!param) return inst;
  const spec = pluginById(inst.pluginId)!.params.find((x) => x.id === param)!;
  const t = Math.min(127, Math.max(0, value127)) / 127;
  const v = spec.curve === 'log' && spec.min > 0
    ? spec.min * Math.pow(spec.max / spec.min, t)
    : spec.min + t * (spec.max - spec.min);
  return setPluginParam(inst, param, v, 'manuel');
}
/**
 * Verrouiller / déverrouiller un paramètre à la main. Déverrouiller le
 * dernier paramètre en mode manuel repasse en assisté : sinon le
 * déverrouillage serait cosmétique (les agents resteraient bloqués par
 * le mode) et l'automation seule reprendrait.
 */
export function togglePluginLock(inst: PluginInstance, param: string): PluginInstance {
  const spec = pluginById(inst.pluginId)?.params.find((x) => x.id === param);
  if (!spec) return inst;
  if (inst.locked.includes(param)) {
    const locked = inst.locked.filter((x) => x !== param);
    return { ...inst, locked, mode: locked.length === 0 && inst.mode === 'manuel' ? 'assisté' : inst.mode };
  }
  return { ...inst, locked: [...inst.locked, param], mode: 'manuel' };
}

/**
 * Rappel snapshot A/B : paramètres du snapshot réappliqués (bornés au
 * registre, paramètres inconnus ignorés) et verrouillés comme un geste
 * manuel — sinon l'automation écraserait le rappel au step suivant.
 * Sans snapshot, instance inchangée.
 */
export function recallPluginSnapshot(inst: PluginInstance, which: 'A' | 'B'): PluginInstance {
  const snap = which === 'A' ? inst.snapshotA : inst.snapshotB;
  const plugin = pluginById(inst.pluginId);
  if (!snap || !plugin) return inst;
  const params = { ...inst.params };
  const recalled: string[] = [];
  for (const spec of plugin.params) {
    const v = snap[spec.id];
    if (typeof v === 'number' && Number.isFinite(v)) {
      params[spec.id] = Math.min(spec.max, Math.max(spec.min, v));
      recalled.push(spec.id);
    }
  }
  if (!recalled.length) return inst;
  return {
    ...inst, params, mode: 'manuel',
    locked: [...new Set([...inst.locked, ...recalled])],
  };
}

export interface InstrumentTrackCompatibility {
  ok: boolean;
  /** Avertissement non bloquant (ok=true) ou raison du refus (ok=false). */
  warning?: string;
}

/**
 * Compatibilité instrument attachable ↔ track.kind, fidèle au scheduler :
 * drums/world-perc ne jouent que sur piste drum, le sampler pilote une
 * piste sampler, les autres instruments deviennent la voix des pistes
 * synth/bass. Ailleurs l'instrument serait muet : attache refusée,
 * jamais d'empilement silencieux. Effets/mastering : partout.
 */
export function instrumentTrackCompatibility(
  pluginId: string, trackKind: string,
): InstrumentTrackCompatibility {
  const plugin = pluginById(pluginId);
  if (!plugin || plugin.kind !== 'instrument') return { ok: true };
  if (plugin.family === 'drums' || plugin.family === 'world-percussion') {
    return trackKind === 'drum'
      ? { ok: true }
      : { ok: false, warning: `${plugin.name} ne joue que sur une piste drum (piste ${trackKind} : il resterait muet). Choisis une piste drum.` };
  }
  if (plugin.family === 'sampler') {
    return trackKind === 'sampler'
      ? { ok: true }
      : { ok: false, warning: `${plugin.name} pilote la lecture d'une piste sampler (piste ${trackKind} : aucun sample à piloter). Choisis une piste sampler.` };
  }
  if (trackKind === 'drum' || trackKind === 'sampler') {
    return { ok: false, warning: `${plugin.name} devient la voix d'une piste synth ou bass (piste ${trackKind} : le scheduler garderait son son d'origine, instrument muet). Choisis une piste synth/bass.` };
  }
  if (plugin.family === 'bass' && trackKind === 'synth') {
    return { ok: true, warning: 'Instrument basse sur piste synth : voix mono grave, elle remplace le synthé de la piste.' };
  }
  if (plugin.family !== 'bass' && trackKind === 'bass') {
    return { ok: true, warning: 'Instrument mélodique sur piste bass : voix mono, registre grave de la piste conservé.' };
  }
  return { ok: true };
}

export function abCompare(inst: PluginInstance): { a?: Record<string, number>; b?: Record<string, number>; diff: string[] } {
  const diff = Object.keys(inst.snapshotA ?? {}).filter((k) => inst.snapshotA![k] !== inst.snapshotB?.[k]);
  return { a: inst.snapshotA, b: inst.snapshotB, diff };
}

/** Presets par blueprint : chaîne instrument+effets+mastering paramétrée. */
export function presetChainForBlueprint(bp: WorldBlueprint): PluginInstance[] {
  const instrument = bp.id.includes('drill') || bp.id.includes('piano') ? 'keys-strings'
    : bp.id.includes('maghreb') || bp.id.includes('flamenco') ? 'guitar'
    : bp.id.includes('inde') || bp.id.includes('asie') ? 'winds'
    : bp.id.includes('afro') || bp.id.includes('latin') ? 'world-perc' : 'sub-synth';
  const chain = [instrument, 'drums', 'bass', 'dynamic-eq', 'compressor', 'saturation', 'delay', 'reverb', 'spatial', 'mastering']
    .map(instantiatePlugin);
  const set = (id: string, param: string, v: number) => {
    const i = chain.findIndex((c) => c.pluginId === id);
    if (i >= 0) chain[i] = setPluginParam({ ...chain[i]!, mode: 'auto' }, param, v, 'agent');
  };
  set('reverb', 'mix', bp.mix.reverbMix); set('reverb', 'decay', bp.mix.reverbDecaySec); set('reverb', 'preDelay', bp.mix.preDelayMs);
  set('delay', 'mix', bp.mix.delayMix); set('delay', 'feedback', bp.mix.delayFeedback); set('delay', 'division', bp.mix.delayDivision);
  set('saturation', 'drive', bp.mix.saturationDrive);
  set('compressor', 'threshold', bp.mix.compression.thresholdDb); set('compressor', 'ratio', bp.mix.compression.ratio);
  set('spatial', 'width', bp.mix.width); set('spatial', 'monoBelow', bp.mix.monoBelowHz);
  set('mastering', 'ceiling', bp.mix.ceilingDbtpApprox); set('mastering', 'loudness', bp.mix.loudnessTargetLufsApprox);
  return chain;
}
export const ALL_BLUEPRINT_PRESETS = Object.fromEntries(WORLD_BLUEPRINTS_DEEP.map((bp) => [bp.id, presetChainForBlueprint(bp)]));

/* ---------------- Noyaux DSP mesurables ---------------- */
const SR = 44100;
export function renderSynthNote(family: PluginFamily, midi: number, seconds = 0.5, params: Record<string, number> = {}): Float32Array {
  const n = Math.round(seconds * SR);
  const f = midiToFreq(midi) * Math.pow(2, (params.cents ?? 0) / 1200);
  const out = new Float32Array(n);
  if (family === 'synth-physical' || family === 'guitar' || family === 'keys-strings') {
    return renderPluckedString(midi, { seconds, brightness: params.brightness ?? 0.55 });
  }
  if (family === 'drums' || family === 'world-percussion') return renderMembrane(midi, { seconds });
  let phase = 0, modPhase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const envv = Math.min(1, t / 0.01) * Math.exp(-t * (params.decayRate ?? 2.2));
    let x = 0;
    if (family === 'synth-fm') {
      modPhase += (f * (params.ratio ?? 2)) / SR;
      x = Math.sin(2 * Math.PI * phase + (params.index ?? 3) * envv * Math.sin(2 * Math.PI * modPhase));
      phase += f / SR;
    } else if (family === 'synth-additive') {
      const partials = Math.round(params.partials ?? 24);
      for (let k = 1; k <= partials; k++) {
        if (f * k > SR * 0.45) break;
        x += Math.sin(2 * Math.PI * f * k * t) / Math.pow(k, 1.6 - (params.brightness ?? 0.55));
      }
      x *= 0.5;
    } else if (family === 'synth-wavetable') {
      const pos = params.position ?? 0.35;
      x = oscillatorSample(pos < 0.33 ? 'sine' : pos < 0.66 ? 'triangle' : 'sawtooth', phase, f / SR);
      phase += f / SR;
    } else if (family === 'synth-granular') {
      const grain = Math.round(((params.grainMs ?? 90) / 1000) * SR);
      const local = (i % grain) / grain;
      x = Math.sin(2 * Math.PI * f * t) * Math.sin(Math.PI * local) ** 2;
    } else {
      x = oscillatorSample('sawtooth', phase, f / SR);
      phase += f / SR;
      // filtre one-pole résonant simplifié borné
      const cutoff = params.cutoff ?? 4200;
      const a = Math.exp(-2 * Math.PI * cutoff / SR);
      x = (1 - a) * x + a * (out[i - 1] ?? 0);
    }
    out[i] = Math.max(-1, Math.min(1, x * envv * 0.8));
  }
  return out;
}

export function processEffect(id: string, input: Float32Array, params: Record<string, number> = {}, sidechain?: Float32Array): Float32Array {
  // Gate/de-esser/restauration/pitch-formant : noyaux temps réel de référence
  // (même algorithme que l'AudioWorklet live/export).
  if (isInsertPlugin(id)) return processInsertOffline(id, input, params, { sidechain });
  const out = new Float32Array(input.length);
  // Entrée et paramètres assainis une fois : un NaN ne traverse aucun noyau.
  const src = Float32Array.from(input, (x) => (Number.isFinite(x) ? x : 0));
  const par = (name: string, fallback: number) => {
    const v = params[name];
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  };
  const mix = Math.max(0, Math.min(1, par('mix', 0.3)));
  input = src;
  if (id === 'saturation') {
    const wet = oversampledSaturation(input, Math.max(0, Math.min(1, par('drive', 0.3))));
    for (let i = 0; i < input.length; i++) out[i] = input[i]! * (1 - mix) + wet[i]! * mix;
    return out;
  }
  if (id === 'reverb') {
    const ir = syntheticImpulseResponse(SR, par('decay', 2.4) > 2.2 ? 'hall' : par('decay', 2.4) > 1.2 ? 'room' : 'studio');
    return convolveIr(input, ir, mix);
  }
  if (id === 'delay') {
    const delaySamples = Math.max(1, Math.round(Math.max(0.01, par('division', 0.75)) * SR * 0.5));
    // Feedback borné + amortissement passe-bas dans la boucle : avant,
    // fb 0,92 sans tone résonnait à 2,46 pour une entrée de 0,5.
    const fb = Math.max(0, Math.min(0.8, par('feedback', 0.38)));
    let lp = 0;
    // passe-haut ~140 Hz dans la boucle (comme le retour live) : sans lui,
    // le grave résonne et s'accumule à chaque répétition
    let hpY = 0;
    let hpX = 0;
    const hpA = Math.exp((-2 * Math.PI * 140) / SR);
    for (let i = 0; i < input.length; i++) {
      const echo = i >= delaySamples ? out[i - delaySamples]! : 0;
      lp += 0.35 * (echo - lp);
      hpY = hpA * (hpY + lp - hpX);
      hpX = lp;
      out[i] = input[i]! + hpY * fb;
    }
    for (let i = 0; i < input.length; i++) out[i] = input[i]! * (1 - mix) + out[i]! * mix;
    return out;
  }
  if (id === 'dynamic-eq') {
    // EQ dynamique pur : gain de bande proportionnel au dépassement de seuil
    const band = new Biquad(SR);
    let envv = 0;
    let lastGainDb = 999;
    const thresholdDb = par('threshold', -24);
    for (let i = 0; i < input.length; i++) {
      const detRaw = sidechain?.[i] ?? input[i]!;
      const det = Math.abs(Number.isFinite(detRaw) ? detRaw : 0);
      envv = det > envv ? 0.9 * envv + 0.1 * det : 0.999 * envv + 0.001 * det;
      const envDb = 20 * Math.log10(Math.max(1e-9, envv));
      const amount = Math.max(0, Math.min(1, (envDb - thresholdDb) / 12));
      const gainDb = par('gain', -3) * amount;
      if (Math.abs(gainDb - lastGainDb) > 0.1) {
        band.set('peaking', par('freq', 300), par('q', 1.2), gainDb);
        lastGainDb = gainDb;
      }
      out[i] = band.process(input[i]!);
    }
    return out;
  }
  if (id === 'compressor' || id === 'sidechain') {
    const threshold = Math.pow(10, Math.max(-80, Math.min(0, par('threshold', -16))) / 20);
    const ratio = Math.max(1, Math.min(20, par('ratio', 3)));
    let envv = 0;
    const attack = Math.exp(-1 / (SR * (Math.max(0.05, par('attack', 18)) / 1000)));
    const release = Math.exp(-1 / (SR * (Math.max(1, par('release', 180)) / 1000)));
    for (let i = 0; i < input.length; i++) {
      const detRaw2 = sidechain?.[i] ?? input[i]!;
      const detector = Math.abs(Number.isFinite(detRaw2) ? detRaw2 : 0);
      envv = detector > envv ? attack * envv + (1 - attack) * detector : release * envv + (1 - release) * detector;
      let gain = 1;
      if (envv > threshold) gain = Math.pow(threshold / envv, 1 - 1 / ratio);
      if (id === 'sidechain') gain = Math.min(1, gain * Math.pow(10, (par('amountDb', -5)) / 20 * Math.min(1, envv / Math.max(threshold, 1e-6))));
      out[i] = input[i]! * gain;
    }
    return out;
  }
  if (id === 'modulation') {
    const rate = Math.max(0, Math.min(8, par('rate', 0.3)));
    const depth = Math.max(0, Math.min(1, par('depth', 0.4)));
    for (let i = 0; i < input.length; i++) {
      // délai fractionnaire interpolé : l'arrondi entier zippait
      // (saut max 2x celui de l'entrée sur un sinus 1 kHz)
      const d = Math.max(1, (0.012 + depth * 0.01 * Math.sin(2 * Math.PI * rate * i / SR)) * SR);
      const i0 = Math.floor(d);
      const frac = d - i0;
      const a = i - i0 >= 0 ? input[i - i0]! : 0;
      const b = i - i0 - 1 >= 0 ? input[i - i0 - 1]! : 0;
      const wet = a * (1 - frac) + b * frac;
      out[i] = input[i]! * (1 - mix) + wet * mix;
    }
    return out;
  }
  if (id === 'transient') {
    let slow = 0, fast = 0;
    for (let i = 0; i < input.length; i++) {
      const x = Math.abs(input[i]!);
      fast += 0.08 * (x - fast); slow += 0.004 * (x - slow);
      const gain = 1 + par('attack', 0.25) * Math.max(0, fast - slow) * 4 + par('sustain', -0.1) * slow;
      out[i] = Math.max(-1, Math.min(1, input[i]! * gain));
    }
    return out;
  }
  if (id === 'mastering') {
    const ceiling = Math.pow(10, Math.max(-12, Math.min(0, par('ceiling', -1))) / 20);
    for (let i = 0; i < input.length; i++) out[i] = softClipCeiling(input[i]!, ceiling);
    return out;
  }
  // exciter / spatial mono : harmoniques douces bornées
  const wet = oversampledSaturation(input, 0.18);
  for (let i = 0; i < input.length; i++) out[i] = input[i]! * (1 - mix * 0.5) + wet[i]! * mix * 0.5;
  return out;
}

/** Qualité DSP mesurée : aliasing proxy, THD proxy, latence, CPU borné. */
export function measurePluginQuality(id: string) {
  const p = pluginById(id);
  if (!p) throw new Error(`Plugin inconnu ${id}`);
  const t0 = performance.now();
  const note = p.kind === 'instrument'
    ? renderSynthNote(p.family, 69, 0.25)
    : processEffect(id, renderSynthNote('synth-subtractive', 69, 0.25), { mix: 0.4, drive: 0.3 });
  const ms = performance.now() - t0;
  const qc = audioQc({ sampleRate: SR, channels: [note, note] });
  const translation = translationAudit({ sampleRate: SR, channels: [note, note] });
  let zeroCross = 0;
  for (let i = 1; i < note.length; i++) if ((note[i - 1]! < 0) !== (note[i]! < 0)) zeroCross++;
  const measured = isInsertPlugin(id) ? benchmarkInsert(id, SR, 0.25, 3) : null;
  return {
    id, samples: note.length, renderMs: Math.round(ms * 100) / 100,
    cpuPercentEstimate: p.cpuPercentEstimate,
    cpuPercentMeasured: measured?.cpuPercentMeasured ?? null,
    cpuLabel: measured ? measured.label : 'Estimation catalogue (non mesurée sur cette machine).',
    latencySamples: measured?.latencySamples ?? p.latencySamples,
    latencyMs: Math.round((measured?.latencySamples ?? p.latencySamples) / SR * 1000 * 100) / 100,
    oversampling: p.oversampling, peakDb: qc.peakDb, crestDb: qc.crestDb,
    clipped: qc.clippedSamples, zeroCrossings: zeroCross, translation: translation.profiles.map((x) => x.id),
    verdict: qc.clippedSamples === 0 && qc.peakDb <= 0.1 ? 'propre (proxy)' : 'à corriger',
    limits: 'Mesures proxy locales ; aliasing/THD certifiés et écoute réelle restent à valider.',
  };
}
export function suiteReport() {
  return {
    plugins: INTERNAL_PLUGINS.length,
    instruments: INTERNAL_PLUGINS.filter((p) => p.kind === 'instrument').length,
    effects: INTERNAL_PLUGINS.filter((p) => p.kind === 'effect').length,
    mastering: INTERNAL_PLUGINS.filter((p) => p.kind === 'mastering').length,
    families: [...new Set(INTERNAL_PLUGINS.map((p) => p.family))],
    blueprintPresets: Object.keys(ALL_BLUEPRINT_PRESETS).length,
    realtimeInserts: ['gate', 'deesser', 'restoration', 'pitch-formant'],
    instrumentsPlayable: 'voix natives du scheduler (synth/bass/drums/sampler), automation+verrous',
    externalVst: 'extension future seulement, non prioritaire',
  };
}
