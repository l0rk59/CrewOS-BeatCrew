// Rack d'effets auto/manuel BeatCrew.
//
// Lorenzo veut que reverb, delay et tous les effets soient gérés
// automatiquement par les agents/THE Brain, tout en pouvant y toucher
// lui-même en mode manuel. Modes par projet/piste/effet, verrous par
// paramètre, bypass, A/B, presets, automation, explications et
// apprentissage depuis les corrections manuelles.

import type { ChannelSettings, FxReturns, InternalPluginInstance, MasterSettings, Project, Track } from '../core/types';

export type EffectsMode = 'auto' | 'assisted' | 'manual';
export type EffectId =
  | 'eq' | 'compression' | 'saturation' | 'chorus' | 'phaser' | 'flanger'
  | 'delay' | 'reverb' | 'width' | 'transient' | 'sidechain' | 'crush';

export const EFFECT_LABELS: Record<EffectId, string> = {
  eq: 'EQ',
  compression: 'Compression',
  saturation: 'Saturation',
  chorus: 'Chorus',
  phaser: 'Phaser',
  flanger: 'Flanger',
  delay: 'Delay tempo-sync',
  reverb: 'Reverb',
  width: 'Largeur stéréo',
  transient: 'Transient',
  sidechain: 'Sidechain/ducking',
  crush: 'Crush',
};

export const EFFECT_PARAMS: Record<EffectId, Array<keyof ChannelSettings>> = {
  eq: ['eqLow', 'eqMid', 'eqHigh', 'lowCut', 'highCut'],
  compression: ['comp'],
  saturation: ['drive'],
  chorus: ['chorus'],
  phaser: ['phaser'],
  flanger: ['flanger'],
  delay: ['delay'],
  reverb: ['reverb'],
  width: ['width'],
  transient: ['transient'],
  sidechain: ['sidechain'],
  crush: ['crush'],
};

export interface EffectSuggestion {
  trackId: string;
  trackName: string;
  effect: EffectId;
  params: Partial<ChannelSettings>;
  reason: string;
  confidence: number;
  blockedByLock: boolean;
  mode: EffectsMode;
}

export interface EffectsRackState {
  projectMode: EffectsMode;
  trackModes: Record<string, EffectsMode>;
  effectModes: Record<string, EffectsMode>;
  lockedParams: Record<string, string[]>;
  bypassed: Record<string, boolean>;
  snapshots: Array<{ id: string; label: string; at: string; project: Project }>;
  learnedCorrections: Array<{ trackRole: string; effect: EffectId; param: string; delta: number; at: string }>;
}

export function defaultEffectsRackState(): EffectsRackState {
  return {
    projectMode: 'auto',
    trackModes: {},
    effectModes: {},
    lockedParams: {},
    bypassed: {},
    snapshots: [],
    learnedCorrections: [],
  };
}

export function normalizeEffectsRackState(raw: unknown): EffectsRackState {
  const base = defaultEffectsRackState();
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return base;
  const r = raw as Partial<EffectsRackState>;
  const mode = (value: unknown): EffectsMode => value === 'manual' || value === 'assisted' ? value : 'auto';
  const modes = (value: unknown): Record<string, EffectsMode> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).slice(0, 512).map(([k, v]) => [k, mode(v)]))
      : {};
  return {
    projectMode: mode(r.projectMode),
    trackModes: modes(r.trackModes),
    effectModes: modes(r.effectModes),
    lockedParams: typeof r.lockedParams === 'object' && r.lockedParams
      ? Object.fromEntries(Object.entries(r.lockedParams).slice(0, 512).map(([k, v]) => [
        k,
        Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 64) : [],
      ]))
      : {},
    bypassed: typeof r.bypassed === 'object' && r.bypassed
      ? Object.fromEntries(Object.entries(r.bypassed).slice(0, 512).map(([k, v]) => [k, v === true]))
      : {},
    snapshots: Array.isArray(r.snapshots) ? r.snapshots.slice(-24) : [],
    learnedCorrections: Array.isArray(r.learnedCorrections) ? r.learnedCorrections.slice(-500) : [],
  };
}

export function effectiveEffectsMode(
  state: EffectsRackState,
  track: Track,
  effect?: EffectId,
): EffectsMode {
  if (track.mixer.fxMode) return track.mixer.fxMode;
  if (effect && state.effectModes[`${track.id}:${effect}`]) return state.effectModes[`${track.id}:${effect}`];
  return state.trackModes[track.id] ?? state.projectMode;
}

export function isParamLocked(state: EffectsRackState, track: Track, param: string): boolean {
  return (track.mixer.lockedFxParams ?? []).includes(param)
    || (state.lockedParams[track.id] ?? []).includes(param)
    || effectiveEffectsMode(state, track) === 'manual';
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function roleSuggestion(track: Track, project: Project): Array<Omit<EffectSuggestion, 'trackId' | 'trackName' | 'blockedByLock' | 'mode'>> {
  const mood = project.mood ?? '';
  const melancholic = /mélancolique|melancolique|sombre/.test(mood);
  switch (track.role) {
    case 'kick':
      return [
        { effect: 'transient', params: { transient: 0.55 }, reason: 'Kick lisible sans écraser la 808', confidence: 0.9 },
        { effect: 'eq', params: { lowCut: 28, eqLow: 1.2, eqMid: -1.5 }, reason: 'Centre grave propre, boue réduite', confidence: 0.86 },
        { effect: 'reverb', params: { reverb: 0.02 }, reason: 'Kick presque sec pour garder le punch', confidence: 0.94 },
      ];
    case 'bass':
      return [
        { effect: 'saturation', params: { drive: 0.22 }, reason: '808 audible sur petit haut-parleur', confidence: 0.88 },
        { effect: 'sidechain', params: { sidechain: 0.55 }, reason: 'Ducking sous le kick, centre solide', confidence: 0.9 },
        { effect: 'width', params: { width: 0.02 }, reason: 'Basse centrée et mono compatible', confidence: 0.95 },
        { effect: 'reverb', params: { reverb: 0.03 }, reason: 'Éviter la boue dans le bas', confidence: 0.93 },
      ];
    case 'melody':
      return [
        { effect: 'reverb', params: { reverb: melancholic ? 0.38 : 0.26 }, reason: 'Profondeur mélancolique, espace voix conservé', confidence: 0.87 },
        { effect: 'delay', params: { delay: 0.24 }, reason: 'Delay tempo-sync pointé pour répondre au motif', confidence: 0.84 },
        { effect: 'chorus', params: { chorus: 0.18 }, reason: 'Légère vie stéréo sans flou', confidence: 0.78 },
        { effect: 'eq', params: { lowCut: 140, eqMid: -0.8, eqHigh: 0.7 }, reason: 'Place pour kick/808 et présence douce', confidence: 0.85 },
      ];
    case 'chords':
      return [
        { effect: 'reverb', params: { reverb: 0.34 }, reason: 'Nappe profonde derrière la mélodie', confidence: 0.86 },
        { effect: 'width', params: { width: 0.42 }, reason: 'Largeur harmonique mono-safe', confidence: 0.82 },
        { effect: 'phaser', params: { phaser: 0.12 }, reason: 'Mouvement lent, pas d’effet gratuit', confidence: 0.72 },
        { effect: 'compression', params: { comp: 0.28 }, reason: 'Glue douce des accords', confidence: 0.8 },
      ];
    case 'hat':
    case 'cymbal':
      return [
        { effect: 'eq', params: { lowCut: 6500, eqHigh: -0.6 }, reason: 'Hats précis sans agressivité', confidence: 0.88 },
        { effect: 'delay', params: { delay: 0.08 }, reason: 'Micro-écho rythmique discret', confidence: 0.74 },
        { effect: 'transient', params: { transient: 0.35 }, reason: 'Attaque nette, groove lisible', confidence: 0.82 },
      ];
    case 'snare':
      return [
        { effect: 'reverb', params: { reverb: 0.22 }, reason: 'Queue courte, snare devant', confidence: 0.86 },
        { effect: 'compression', params: { comp: 0.42 }, reason: 'Impact contrôlé', confidence: 0.84 },
        { effect: 'transient', params: { transient: 0.5 }, reason: 'Claquement sans dureté', confidence: 0.83 },
      ];
    default:
      return [
        { effect: 'reverb', params: { reverb: 0.18 }, reason: 'Profondeur par défaut signature', confidence: 0.76 },
        { effect: 'delay', params: { delay: 0.12 }, reason: 'Réponse rythmique discrète', confidence: 0.72 },
        { effect: 'eq', params: { lowCut: 90 }, reason: 'Nettoyage bas du spectre', confidence: 0.8 },
      ];
  }
}

export function suggestEffects(project: Project, state: EffectsRackState): EffectSuggestion[] {
  // Corrections manuelles apprises : le delta moyen que Lorenzo applique
  // à la main sur ce rôle+paramètre déplace la suggestion auto (borné
  // ±0,3, paramètres 0..1 seulement). Sans cela, l'apprentissage était
  // stocké mais jamais relu — décoratif.
  const learnedDelta = (role: string, param: string): { delta: number; count: number } => {
    const hits = state.learnedCorrections.filter((c) => c.trackRole === role && c.param === param && Number.isFinite(c.delta));
    if (!hits.length) return { delta: 0, count: 0 };
    const mean = hits.reduce((a, c) => a + c.delta, 0) / hits.length;
    return { delta: Math.max(-0.3, Math.min(0.3, mean)), count: hits.length };
  };
  return project.tracks.flatMap((track) =>
    roleSuggestion(track, project).map((suggestion) => {
      const mode = effectiveEffectsMode(state, track, suggestion.effect);
      const blockedByLock = Object.keys(suggestion.params).some((param) => isParamLocked(state, track, param));
      const params: Partial<ChannelSettings> = { ...suggestion.params };
      const notes: string[] = [];
      for (const [param, value] of Object.entries(params)) {
        if (typeof value !== 'number' || value < 0 || value > 1) continue;
        const { delta, count } = learnedDelta(track.role, param);
        if (!count || Math.abs(delta) < 0.01) continue;
        (params as Record<string, number>)[param] = Math.round(clamp01(value + delta) * 1000) / 1000;
        notes.push(`${param} ${delta > 0 ? '+' : ''}${Math.round(delta * 100)} % (tes ${count} correction(s) manuelle(s) sur ce rôle)`);
      }
      return {
        ...suggestion,
        params,
        reason: notes.length ? `${suggestion.reason} · ajusté par tes corrections : ${notes.join(', ')}` : suggestion.reason,
        trackId: track.id,
        trackName: track.name,
        mode,
        blockedByLock,
      };
    }));
}

export function applyEffectSuggestions(
  project: Project,
  state: EffectsRackState,
  suggestions: EffectSuggestion[],
): { project: Project; applied: EffectSuggestion[]; skipped: EffectSuggestion[]; explanations: string[] } {
  const applied: EffectSuggestion[] = [];
  const skipped: EffectSuggestion[] = [];
  const tracks = project.tracks.map((track) => ({ ...track, mixer: { ...track.mixer } }));
  for (const suggestion of suggestions) {
    const track = tracks.find((t) => t.id === suggestion.trackId);
    if (!track || suggestion.mode !== 'auto' || state.bypassed[`${suggestion.trackId}:${suggestion.effect}`]) {
      skipped.push(suggestion);
      continue;
    }
    // Verrou partiel : les paramètres libres s'appliquent, les verrouillés
    // ne bougent jamais (avant, un seul verrou bloquait toute la suggestion).
    let touched = 0;
    for (const [param, value] of Object.entries(suggestion.params)) {
      if (isParamLocked(state, track, param)) continue;
      (track.mixer as unknown as Record<string, unknown>)[param] = value;
      touched++;
    }
    if (touched) applied.push(suggestion);
    else skipped.push(suggestion);
  }
  return {
    project: { ...project, tracks },
    applied,
    skipped,
    explanations: applied.map((s) => `${s.trackName} · ${EFFECT_LABELS[s.effect]} : ${s.reason} (confiance ${Math.round(s.confidence * 100)} %)`),
  };
}

export function suggestReturnsAndMaster(project: Project): {
  fx: Partial<FxReturns>;
  master: Partial<MasterSettings>;
  explanations: string[];
} {
  const melancholic = /mélancolique|melancolique|sombre/.test(project.mood ?? '');
  return {
    fx: {
      reverbSize: melancholic ? 2.8 : 2.1,
      reverbTone: melancholic ? 0.52 : 0.62,
      reverbPredelayMs: 38,
      delaySteps: 3,
      delayFeedback: 0.34,
      delayTone: 0.48,
      delayPingPong: true,
      delayDucking: 0.45,
    },
    master: {
      glue: 0.34,
      saturation: 0.2,
      eqLow: 0.7,
      eqLowMid: -0.9,
      eqPresence: 0.6,
      eqHigh: 0.8,
      ceiling: -1,
      width: 1.08,
    },
    explanations: [
      'Reverb convolution légère, pré-delay pour garder l’attaque devant.',
      'Delay 1/8 pointée tempo-sync, ping-pong, ducking pour ne pas masquer la voix/mélodie.',
      'Master signature : glue, saturation douce, centre solide, plafond -1 dB.',
    ],
  };
}

export function applyReturnsAndMaster(
  project: Project,
  state: EffectsRackState,
): { project: Project; explanations: string[]; skipped: boolean } {
  if (state.projectMode === 'manual') {
    return { project, explanations: ['Mode manuel projet : retours/master non modifiés par les agents.'], skipped: true };
  }
  if (state.projectMode === 'assisted') {
    return { project, explanations: ['Mode assisté : suggestions retours/master affichées, non appliquées automatiquement.'], skipped: true };
  }
  const suggestion = suggestReturnsAndMaster(project);
  return {
    project: {
      ...project,
      fx: { ...project.fx, ...suggestion.fx },
      master: { ...project.master, ...suggestion.master },
    },
    explanations: suggestion.explanations,
    skipped: false,
  };
}

/** Restaure les réglages verrouillés/manuels après une action agent. */
/**
 * Restaure les verrous d'une liste de plugins internes après une action
 * agent : paramètre verrouillé = valeur manuelle intacte, instance en
 * mode manuel = instance entière intacte, instance verrouillée supprimée
 * par l'agent = ré-attachée telle quelle. Sans cela, un agent qui
 * remplace le projet entier contournait les verrous plugin.
 */
function restorePluginLocks(
  before: InternalPluginInstance[] | undefined,
  after: InternalPluginInstance[] | undefined,
): InternalPluginInstance[] | undefined {
  if (!before?.length) return after;
  const result = (after ?? []).map((inst) => {
    const orig = before.find((b) => b.pluginId === inst.pluginId);
    if (!orig) return inst;
    if (orig.mode === 'manuel') return orig;
    if (!orig.locked.length) return inst;
    const params = { ...inst.params };
    for (const param of orig.locked) {
      if (param in orig.params) params[param] = orig.params[param];
    }
    return { ...inst, params, locked: [...new Set([...inst.locked, ...orig.locked])] };
  });
  for (const orig of before) {
    if ((orig.mode === 'manuel' || orig.locked.length) && !result.some((inst) => inst.pluginId === orig.pluginId)) {
      result.push(orig);
    }
  }
  return result.length ? result : after;
}

export function restoreLockedEffects(before: Project, after: Project, state: EffectsRackState): Project {
  const beforeById = new Map(before.tracks.map((track) => [track.id, track]));
  const tracks = after.tracks.map((track) => {
    const original = beforeById.get(track.id);
    if (!original) return track;
    const plugins = restorePluginLocks(original.plugins, track.plugins);
    const mixer = { ...track.mixer };
    const mode = effectiveEffectsMode(state, original);
    if (mode === 'manual') return { ...track, mixer: { ...original.mixer }, ...(plugins ? { plugins } : {}) };
    for (const param of [...(original.mixer.lockedFxParams ?? []), ...(state.lockedParams[track.id] ?? [])]) {
      (mixer as unknown as Record<string, unknown>)[param] =
        (original.mixer as unknown as Record<string, unknown>)[param];
    }
    return { ...track, mixer, ...(plugins ? { plugins } : {}) };
  });
  const masterPlugins = restorePluginLocks(before.masterPlugins, after.masterPlugins);
  return {
    ...after,
    tracks,
    ...(masterPlugins ? { masterPlugins } : {}),
    ...(state.projectMode === 'manual' ? { fx: before.fx, master: before.master } : {}),
  };
}

export function learnManualCorrection(
  state: EffectsRackState,
  input: { track: Track; effect: EffectId; param: string; before: number; after: number },
): EffectsRackState {
  return {
    ...state,
    learnedCorrections: [
      ...state.learnedCorrections,
      {
        trackRole: input.track.role,
        effect: input.effect,
        param: input.param,
        delta: Math.round((input.after - input.before) * 1000) / 1000,
        at: new Date().toISOString(),
      },
    ].slice(-500),
  };
}

export const EFFECT_PRESETS: Record<string, { label: string; mixer: Partial<ChannelSettings>; fx?: Partial<FxReturns> }> = {
  'rap-fr-melancolique': {
    label: 'Rap FR mélancolique',
    mixer: { reverb: 0.34, delay: 0.22, chorus: 0.16, width: 0.32, drive: 0.14, comp: 0.3 },
    fx: { reverbSize: 2.8, reverbTone: 0.52, reverbPredelayMs: 38, delaySteps: 3, delayFeedback: 0.34, delayPingPong: true, delayDucking: 0.45 },
  },
  'sec-devant': {
    label: 'Sec et devant',
    mixer: { reverb: 0.06, delay: 0.05, chorus: 0.03, width: 0.08, transient: 0.45, comp: 0.38 },
    fx: { reverbSize: 1.2, delayFeedback: 0.18, delayDucking: 0.65 },
  },
  'cloud-large': {
    label: 'Cloud large',
    mixer: { reverb: 0.48, delay: 0.3, chorus: 0.32, phaser: 0.14, width: 0.55 },
    fx: { reverbSize: 4.2, reverbTone: 0.68, delaySteps: 6, delayFeedback: 0.42, delayPingPong: true },
  },
  'drill-sombre': {
    label: 'Drill sombre',
    mixer: { reverb: 0.2, delay: 0.16, drive: 0.24, sidechain: 0.5, width: 0.18, transient: 0.5 },
    fx: { reverbSize: 2.0, reverbTone: 0.42, delaySteps: 3, delayFeedback: 0.3, delayDucking: 0.55 },
  },
};

export function effectsAutomationLane(effect: 'reverb' | 'delay', bars = 8): Array<{ step: number; value: number }> {
  const total = Math.max(16, bars * 16);
  return [
    { step: 0, value: effect === 'reverb' ? 0.45 : 0.35 },
    { step: total * 0.45, value: effect === 'reverb' ? 0.8 : 0.65 },
    { step: total * 0.75, value: effect === 'reverb' ? 1 : 0.9 },
    { step: total, value: effect === 'reverb' ? 0.55 : 0.4 },
  ];
}

export function effectsCpuBudget(project: Project): { activeEffects: number; estimatedPercent: number; advice: string } {
  let active = 0;
  for (const track of project.tracks) {
    const m = track.mixer;
    active += [m.drive, m.comp, m.chorus, m.phaser ?? 0, m.flanger ?? 0, m.width ?? 0, m.crush ?? 0]
      .filter((v) => v > 0.001).length;
    if (m.reverb > 0.001) active += 0.4;
    if (m.delay > 0.001) active += 0.3;
  }
  const estimatedPercent = Math.round(Math.min(100, active * 1.8) * 10) / 10;
  return {
    activeEffects: Math.round(active * 10) / 10,
    estimatedPercent,
    advice: estimatedPercent > 55
      ? 'CPU élevé : bypasser chorus/phaser/flanger inutiles, reverb/delay en sends partagés.'
      : 'Budget CPU raisonnable : effets coûteux seulement quand actifs, sends partagés.',
  };
}

/* ---------------------------------------------------------- DSP pur testable */

export function tempoDelaySamples(bpm: number, steps: number, sampleRate: number): number {
  return Math.max(1, Math.round((60 / Math.max(30, bpm) / 4) * steps * sampleRate));
}

export function pingPongDelay(
  left: Float32Array,
  right: Float32Array,
  input: { bpm: number; steps: number; sampleRate: number; feedback: number; mix: number; ducking?: number },
): { left: Float32Array; right: Float32Array } {
  const delay = tempoDelaySamples(input.bpm, input.steps, input.sampleRate);
  const outL = new Float32Array(left);
  const outR = new Float32Array(right);
  const feedback = Math.max(0, Math.min(0.85, input.feedback));
  const mix = clamp01(input.mix);
  const ducking = clamp01(input.ducking ?? 0);
  for (let i = delay; i < left.length; i++) {
    const dry = Math.max(Math.abs(left[i]), Math.abs(right[i]));
    const duck = 1 - ducking * Math.min(1, dry * 1.5);
    outL[i] += (right[i - delay] + (outR[i - delay] - right[i - delay]) * feedback) * mix * duck;
    outR[i] += (left[i - delay] + (outL[i - delay] - left[i - delay]) * feedback) * mix * duck;
  }
  return { left: outL, right: outR };
}

export function algorithmicReverb(channel: Float32Array, sampleRate: number, amount: number): Float32Array {
  const out = new Float32Array(channel);
  const taps = [0.037, 0.071, 0.113, 0.173, 0.257].map((sec) => Math.round(sec * sampleRate));
  const gains = [0.42, 0.31, 0.22, 0.15, 0.09];
  const mix = clamp01(amount);
  for (let i = 0; i < channel.length; i++) {
    let wet = 0;
    taps.forEach((tap, index) => {
      if (i >= tap) wet += out[i - tap] * gains[index];
    });
    out[i] = channel[i] * (1 - mix * 0.35) + wet * mix;
  }
  return out;
}

export function transientShape(channel: Float32Array, amount: number): Float32Array {
  const out = new Float32Array(channel.length);
  let envelope = 0;
  const strength = Math.max(-1, Math.min(1, amount));
  for (let i = 0; i < channel.length; i++) {
    envelope += (Math.abs(channel[i]) - envelope) * 0.01;
    const attack = Math.max(0, Math.abs(channel[i]) - envelope);
    out[i] = channel[i] * (1 + strength * Math.min(1, attack * 4));
  }
  return out;
}

export function flanger(channel: Float32Array, sampleRate: number, amount: number): Float32Array {
  const out = new Float32Array(channel.length);
  const mix = clamp01(amount) * 0.55;
  for (let i = 0; i < channel.length; i++) {
    const delay = Math.round((0.003 + 0.002 * Math.sin((2 * Math.PI * 0.35 * i) / sampleRate)) * sampleRate);
    out[i] = channel[i] + (i >= delay ? channel[i - delay] * mix : 0);
  }
  return out;
}

/** Clé localStorage du rack (partagée Mixer / session / pipeline auto). */
export const EFFECTS_RACK_KEY = 'beatcrew.effects-rack.v1';

export interface AutoEffectsResult {
  project: Project;
  /** réglages réellement appliqués (0 en manuel/assisté) */
  applied: number;
  skipped: number;
  /** journal clair, affichable tel quel dans le fil d'activité */
  explanations: string[];
  mode: EffectsMode;
}

/**
 * Effets/mix automatiques du pipeline de génération : les agents règlent
 * reverb/delay/EQ/comp/etc. piste par piste + retours reverb/delay, sans
 * geste de Lorenzo. Le mode du rack décide : auto = appliqué, assisté =
 * suggestions journalisées non appliquées, manuel = rien ne bouge. Les
 * verrous par paramètre et les bypass sont toujours respectés. Le master
 * n'est pas retouché ici (autoMaster mesuré l'a déjà réglé) sauf demande
 * explicite du Mixer (`includeMaster`, bouton « Appliquer Auto »).
 */
export function applyAutoEffectsRack(
  project: Project,
  state: EffectsRackState,
  opts: { includeMaster?: boolean } = {},
): AutoEffectsResult {
  const mode = state.projectMode;
  if (mode === 'manual') {
    return {
      project, applied: 0, skipped: 0, mode,
      explanations: ['Effets en mode manuel : les agents ne touchent pas à tes réglages.'],
    };
  }
  const suggestions = suggestEffects(project, state);
  if (mode === 'assisted') {
    return {
      project, applied: 0, skipped: suggestions.length, mode,
      explanations: [
        `Effets en mode assisté : ${suggestions.length} suggestion(s) des agents, non appliquées (bouton « Appliquer Auto » dans Mix pour les appliquer).`,
        ...suggestions.slice(0, 6).map((s) => `${s.trackName} · ${EFFECT_LABELS[s.effect]} : ${s.reason}`),
      ],
    };
  }
  const tracks = applyEffectSuggestions(project, state, suggestions);
  let next = tracks.project;
  const explanations = [...tracks.explanations];
  if (opts.includeMaster) {
    const returns = applyReturnsAndMaster(next, state);
    next = returns.project;
    explanations.push(...returns.explanations);
  } else {
    const returns = suggestReturnsAndMaster(next);
    next = { ...next, fx: { ...next.fx, ...returns.fx } };
    explanations.push(...returns.explanations);
  }
  return {
    project: next,
    applied: tracks.applied.length,
    skipped: tracks.skipped.length,
    explanations,
    mode,
  };
}
