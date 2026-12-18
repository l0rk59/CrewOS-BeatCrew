// Rack d'effets auto/manuel BeatCrew.
//
// Lorenzo veut que reverb, delay et tous les effets soient gérés
// automatiquement par les agents/THE Brain, tout en pouvant y toucher
// lui-même en mode manuel. Modes par projet/piste/effet, verrous par
// paramètre, bypass, A/B, presets, automation, explications et
// apprentissage depuis les corrections manuelles.

import type { ChannelSettings, FxReturns, InternalPluginInstance, MasterSettings, Project, Track, TrackRole } from '../core/types';
import { genreById, isGenreId, type GenreProfile } from '../agents/genres';
import { applySubgenre, subgenreById } from '../agents/subgenres';
import { fuseGenreProfiles } from '../agents/music/fusion';
import { blueprintById, type WorldBlueprint } from '../crewos/core/worldMusic';
import { clamp01 } from '../core/util';

export type EffectsMode = 'auto' | 'assisted' | 'manual';

/**
 * Source unique du mode effets (vague 5) : le rack ci-dessous
 * (projectMode persisté sous EFFECTS_RACK_KEY) décide pour toute l'app.
 * Les libellés FR historiques (integratedIntel, plugins internes :
 * 'auto' | 'assisté' | 'manuel') sont de simples traductions de ce mode,
 * jamais un second réglage : convertir, ne pas stocker à part.
 */
export type EffectsModeFr = 'auto' | 'assisté' | 'manuel';
export const effectsModeToFr = (mode: EffectsMode): EffectsModeFr =>
  mode === 'manual' ? 'manuel' : mode === 'assisted' ? 'assisté' : 'auto';
export const effectsModeFromFr = (mode: EffectsModeFr): EffectsMode =>
  mode === 'manuel' ? 'manual' : mode === 'assisté' ? 'assisted' : 'auto';

/** Lit le mode projet du rack persisté (défaut auto si absent/illisible). */
export function loadProjectEffectsMode(storage?: Pick<Storage, 'getItem'> | null): EffectsMode {
  try {
    const store = storage === undefined
      ? (typeof localStorage !== 'undefined' ? localStorage : null)
      : storage;
    if (!store) return 'auto';
    const raw = store.getItem(EFFECTS_RACK_KEY);
    return normalizeEffectsRackState(raw ? JSON.parse(raw) : null).projectMode;
  } catch {
    return 'auto';
  }
}

/**
 * Écrit le mode projet dans le rack persisté en préservant verrous,
 * snapshots et corrections apprises. false = écriture refusée (quota).
 */
export function saveProjectEffectsMode(
  mode: EffectsMode,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): boolean {
  try {
    const store = storage === undefined
      ? (typeof localStorage !== 'undefined' ? localStorage : null)
      : storage;
    if (!store) return false;
    const raw = store.getItem(EFFECTS_RACK_KEY);
    const rack = normalizeEffectsRackState(raw ? JSON.parse(raw) : null);
    store.setItem(EFFECTS_RACK_KEY, JSON.stringify({ ...rack, projectMode: mode }));
    return true;
  } catch {
    return false;
  }
}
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
  blockedByLock: boolean;
  mode: EffectsMode;
}

/**
 * Verrou persistant par rôle + genre/blueprint : les réglages que Lorenzo
 * verrouille sur une piste protègent aussi la génération suivante (nouvelles
 * pistes, nouveaux track.id), dans le même genre ou le même blueprint monde.
 * `params` porte les valeurs exactes à restaurer, pas seulement les noms.
 */
export interface RoleLock {
  params: Record<string, number>;
  mode?: EffectsMode;
  at?: string;
}

export interface EffectsRackState {
  projectMode: EffectsMode;
  trackModes: Record<string, EffectsMode>;
  effectModes: Record<string, EffectsMode>;
  lockedParams: Record<string, string[]>;
  /** clé `${blueprintId ?? genreId}:${role}` — voir roleLockKey */
  roleLocks: Record<string, RoleLock>;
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
    roleLocks: {},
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
    roleLocks: typeof r.roleLocks === 'object' && r.roleLocks
      ? Object.fromEntries(Object.entries(r.roleLocks).slice(0, 256).flatMap(([k, v]) => {
        if (!k || k.length > 80 || typeof v !== 'object' || v === null || Array.isArray(v)) return [];
        const lock = v as Partial<RoleLock>;
        const params = typeof lock.params === 'object' && lock.params
          ? Object.fromEntries(Object.entries(lock.params).slice(0, 32)
            .filter(([param, value]) => /^[a-zA-Z]{2,32}$/.test(param)
              && typeof value === 'number' && Number.isFinite(value))
            .map(([param, value]) => [param, Math.max(-60, Math.min(20000, value as number))]))
          : {};
        const lockMode = lock.mode === 'manual' || lock.mode === 'assisted' || lock.mode === 'auto'
          ? lock.mode : undefined;
        if (!Object.keys(params).length && !lockMode) return [];
        return [[k, {
          params,
          ...(lockMode ? { mode: lockMode } : {}),
          ...(typeof lock.at === 'string' && lock.at.length <= 40 ? { at: lock.at } : {}),
        }]];
      }))
      : {},
    bypassed: typeof r.bypassed === 'object' && r.bypassed
      ? Object.fromEntries(Object.entries(r.bypassed).slice(0, 512).map(([k, v]) => [k, v === true]))
      : {},
    snapshots: Array.isArray(r.snapshots) ? r.snapshots.slice(-24) : [],
    learnedCorrections: Array.isArray(r.learnedCorrections) ? r.learnedCorrections.slice(-500) : [],
  };
}

/** Contexte de verrouillage d'un projet : blueprint monde sinon genre. */
export function lockContextOf(project: Project): string {
  return project.crew?.worldDeep?.blueprintId ?? project.genre ?? '';
}

export function roleLockKey(project: Project, role: string): string {
  return `${lockContextOf(project)}:${role}`;
}

/**
 * Verrou de rôle applicable : clé blueprint d'abord, repli clé genre
 * (un verrou posé en trap protège aussi un trap+blueprint, jamais
 * l'inverse sans le dire).
 */
export function roleLockFor(
  state: EffectsRackState,
  project: Project,
  track: Track,
): RoleLock | undefined {
  const direct = state.roleLocks[roleLockKey(project, track.role)];
  if (direct) return direct;
  if (project.crew?.worldDeep?.blueprintId && project.genre) {
    return state.roleLocks[`${project.genre}:${track.role}`];
  }
  return undefined;
}

/** Pose/met à jour le verrou persistant d'un rôle (valeurs exactes). */
export function setRoleLock(
  state: EffectsRackState,
  project: Project,
  role: string,
  patch: { params?: Record<string, number>; removeParams?: string[]; mode?: EffectsMode | null },
): EffectsRackState {
  const key = roleLockKey(project, role);
  const current = state.roleLocks[key] ?? { params: {} };
  const params = { ...current.params, ...(patch.params ?? {}) };
  for (const param of patch.removeParams ?? []) delete params[param];
  const mode = patch.mode === null ? undefined : patch.mode ?? current.mode;
  const roleLocks = { ...state.roleLocks };
  if (!Object.keys(params).length && !mode) delete roleLocks[key];
  else roleLocks[key] = { params, ...(mode ? { mode } : {}), at: new Date().toISOString() };
  return { ...state, roleLocks };
}

export function effectiveEffectsMode(
  state: EffectsRackState,
  track: Track,
  effect?: EffectId,
  project?: Project,
): EffectsMode {
  if (track.mixer.fxMode) return track.mixer.fxMode;
  if (effect && state.effectModes[`${track.id}:${effect}`]) return state.effectModes[`${track.id}:${effect}`];
  if (state.trackModes[track.id]) return state.trackModes[track.id];
  if (project) {
    const roleMode = roleLockFor(state, project, track)?.mode;
    if (roleMode) return roleMode;
  }
  return state.projectMode;
}

export function isParamLocked(
  state: EffectsRackState,
  track: Track,
  param: string,
  project?: Project,
): boolean {
  if ((track.mixer.lockedFxParams ?? []).includes(param)) return true;
  if ((state.lockedParams[track.id] ?? []).includes(param)) return true;
  if (project && roleLockFor(state, project, track)?.params[param] !== undefined) return true;
  return effectiveEffectsMode(state, track, undefined, project) === 'manual';
}

/** Genre/blueprint du projet, pour des suggestions qui suivent le contexte. */
export function fxContextOf(project: Project): { genre?: GenreProfile; blueprint?: WorldBlueprint } {
  // Sous-genre réglé par Lorenzo : le rack lit le profil EFFECTIF
  // (grammaire appliquée), sinon il écraserait reverb/delay/glue du
  // sous-genre avec les valeurs du genre de base.
  const sub = subgenreById(project.crew?.subgenre?.id);
  const base = isGenreId(project.genre) ? genreById(project.genre) : undefined;
  // Lot A : même reconstruction pour la fusion genre×genre — avant, le
  // rack écrasait reverb/delay/glue interpolés par les valeurs du genre
  // pur A (fusion trap×afro : reverb figée à 2,2 s quel que soit le mix).
  const fusion = project.crew?.fusion;
  const withSub = base && sub
    ? applySubgenre(base, sub, project.crew?.subgenre?.intensity ?? 0.7).profile
    : base;
  return {
    genre: withSub && fusion?.genreB && isGenreId(fusion.genreB)
      ? fuseGenreProfiles(withSub, genreById(fusion.genreB), fusion.mix)
      : withSub,
    blueprint: project.crew?.worldDeep?.blueprintId
      ? blueprintById(project.crew.worldDeep.blueprintId)
      : undefined,
  };
}


/**
 * Profondeur par rôle (v4, espace 3D) : 0 = premier plan, 1 = fond.
 * La distance n'est pas un seul réglage : un rôle loin reçoit plus de
 * reverb, moins de delay articulé, un passe-bas plus fermé (l'air
 * absorbe les aigus), un eqHigh en retrait et plus de largeur ; un
 * rôle devant reste sec, clair et centré. Avant, counter/chords/pad
 * recevaient le même send (0,34) : tout au même plan, bouillie plate.
 * Le pré-delay par rôle vit dans le graphe (depthPredelayMs, graph.ts)
 * car le retour reverb est partagé : devant = pré-delay d'envoi plus
 * long (attaque claire, pièce derrière), fond = fusionné.
 */
export const ROLE_DEPTH: Record<TrackRole, number> = {
  kick: 0.05, bass: 0.08, voice: 0.16, snare: 0.2, melody: 0.24,
  clap: 0.3, sample: 0.32, chops: 0.32, audio: 0.36, hat: 0.38,
  perc: 0.42, openhat: 0.48, arp: 0.55, cymbal: 0.58, counter: 0.64,
  chords: 0.74, fx: 0.82, pad: 0.9,
};

export interface DepthPlacement {
  depth: number;
  /** send reverb de base (avant échelle genre/blueprint/humeur) */
  reverb: number;
  /** send delay de base */
  delay: number;
  /** passe-bas de distance, Hz (jamais appliqué en éclaircissement) */
  highCut: number;
  /** retrait d'air, dB */
  eqHigh: number;
  width: number;
}

const DEPTH_TABLE: Record<TrackRole, Omit<DepthPlacement, 'depth'>> = {
  kick: { reverb: 0.02, delay: 0, highCut: 20000, eqHigh: 0, width: 0 },
  bass: { reverb: 0.03, delay: 0, highCut: 20000, eqHigh: 0, width: 0.02 },
  voice: { reverb: 0.2, delay: 0.14, highCut: 18000, eqHigh: 0.5, width: 0.2 },
  snare: { reverb: 0.16, delay: 0.04, highCut: 18000, eqHigh: 0.5, width: 0.1 },
  melody: { reverb: 0.16, delay: 0.15, highCut: 16500, eqHigh: 0.7, width: 0.5 },
  clap: { reverb: 0.18, delay: 0.06, highCut: 16000, eqHigh: 0, width: 0.35 },
  sample: { reverb: 0.1, delay: 0.05, highCut: 15000, eqHigh: 0, width: 0.45 },
  chops: { reverb: 0.1, delay: 0.05, highCut: 15000, eqHigh: 0, width: 0.4 },
  audio: { reverb: 0.12, delay: 0.06, highCut: 15000, eqHigh: 0, width: 0.3 },
  hat: { reverb: 0.06, delay: 0.08, highCut: 18000, eqHigh: -0.6, width: 0.4 },
  perc: { reverb: 0.12, delay: 0.05, highCut: 14000, eqHigh: -0.2, width: 0.55 },
  openhat: { reverb: 0.1, delay: 0.06, highCut: 16000, eqHigh: -0.4, width: 0.5 },
  arp: { reverb: 0.2, delay: 0.14, highCut: 13000, eqHigh: -0.2, width: 0.75 },
  cymbal: { reverb: 0.14, delay: 0.04, highCut: 15000, eqHigh: -0.8, width: 0.65 },
  counter: { reverb: 0.22, delay: 0.11, highCut: 12000, eqHigh: -0.4, width: 0.8 },
  chords: { reverb: 0.24, delay: 0.07, highCut: 10500, eqHigh: -0.8, width: 0.65 },
  fx: { reverb: 0.28, delay: 0.16, highCut: 9000, eqHigh: -1.2, width: 0.7 },
  pad: { reverb: 0.3, delay: 0.05, highCut: 8200, eqHigh: -1.6, width: 0.85 },
};

export function depthPlacement(role: TrackRole): DepthPlacement {
  return { depth: ROLE_DEPTH[role], ...DEPTH_TABLE[role] };
}

/**
 * Suggestions par rôle, modulées par le contexte réel du projet :
 * blueprint monde profond d'abord (palette mix du blueprint), sinon
 * profil du genre (reverbSize/sidechain/drives de genres.ts), sinon
 * signature générique. Avant la vague 2, les mêmes valeurs génériques
 * écrasaient le mix du genre et les retours du blueprint. Aucune
 * « confiance » inventée : la raison cite la source du réglage.
 */
function roleSuggestion(track: Track, project: Project): Array<Omit<EffectSuggestion, 'trackId' | 'trackName' | 'blockedByLock' | 'mode'>> {
  const mood = project.mood ?? '';
  const melancholic = /mélancolique|melancolique|sombre/.test(mood);
  const { genre, blueprint } = fxContextOf(project);
  const source = blueprint
    ? `blueprint « ${blueprint.name} »`
    : genre ? `genre ${genre.name}` : 'signature';
  const r3 = (v: number) => Math.round(clamp01(v) * 1000) / 1000;
  // Échelles d'envoi : blueprint (reverbMix/delayMix) > genre (taille de
  // reverb) > neutre. Bornées pour ne jamais noyer ni assécher le rôle.
  const reverbScale = blueprint
    ? Math.max(0.45, Math.min(1.3, blueprint.mix.reverbMix / 0.25))
    : genre ? Math.max(0.6, Math.min(1.35, genre.mix.reverbSize / 2.2)) : 1;
  const delayScale = blueprint
    ? Math.max(0.35, Math.min(1.5, blueprint.mix.delayMix / 0.15))
    : 1;
  const send = (base: number) => r3(base * reverbScale * (melancholic ? 1.1 : 1));
  const echo = (base: number) => r3(base * delayScale);
  const sidechain = blueprint
    ? r3(Math.abs(blueprint.mix.sidechainDb) / 9)
    : genre ? genre.mix.sidechain : 0.3;
  const bassDrive = blueprint ? blueprint.mix.saturationDrive : genre ? genre.mix.bassDrive : 0.2;
  const drumDrive = genre ? genre.mix.drumDrive : 0.15;
  const chorusMix = blueprint ? blueprint.mix.chorusMix : 0.16;
  // Largeur par rôle (audit v3 : side/mid 0,015-0,026, cible 0,04-0,08 ;
  // l'ancien 0,42 uniforme écrasait les widths du ruleMix). La copie
  // side est passe-haut 250 Hz : le grave reste mono.
  const widthMix = blueprint ? Math.max(0.1, Math.min(0.7, blueprint.mix.width * 0.5))
    : track.role === 'counter' ? 0.8
    : track.role === 'pad' ? 0.85
    : track.role === 'chords' ? 0.65
    : track.role === 'arp' ? 0.75
    : 0.5;
  const compMix = blueprint
    ? Math.max(0.12, Math.min(0.55, (blueprint.mix.compression.ratio - 1) / 4))
    : 0.3;
  // Palette monde complète (vague 3) : pan de l'instrument du blueprint,
  // mono sous monoBelowHz (lowCut des pistes mélodiques), présence/air,
  // ducking des couches harmoniques sous le kick/temps fort.
  const assignment = blueprint
    ? project.crew?.worldDeep?.instruments?.find((a) => a.role === track.role)
    : undefined;
  const paletteParams: Partial<ChannelSettings> = blueprint ? {
    ...(assignment ? { pan: assignment.pan } : {}),
    lowCut: ['kick', 'bass'].includes(track.role)
      ? blueprint.mix.lowCutHz
      : Math.max(60, blueprint.mix.monoBelowHz),
    eqMid: Math.round(blueprint.mix.presenceDb * 0.4 * 10) / 10,
    eqHigh: Math.round(blueprint.mix.airDb * 0.5 * 10) / 10,
    ...(['chords', 'pad', 'counter', 'arp'].includes(track.role)
      ? { sidechain: r3(Math.abs(blueprint.mix.sidechainDb) / 12) } : {}),
  } : {};
  // Profondeur v4 : send/LP/largeur cohérents par rôle. Le passe-bas
  // de distance ne fait qu'assombrir (min avec l'existant) : un genre
  // déjà sombre (lofi 9 kHz, hats trap 12 kHz) n'est jamais ré-éclairci.
  const place = depthPlacement(track.role);
  const depthHighCut = Math.min(place.highCut, track.mixer.highCut || 20000);
  const withPalette = (suggestions: Array<Omit<EffectSuggestion, 'trackId' | 'trackName' | 'blockedByLock' | 'mode'>>) =>
    blueprint
      ? [...suggestions, {
          effect: 'eq' as const, params: paletteParams,
          reason: `Palette du blueprint « ${blueprint.name} » : pan instrument, mono sous ${blueprint.mix.monoBelowHz} Hz, présence/air, ducking ${blueprint.mix.sidechainDb} dB`,
        }]
      : suggestions;
  switch (track.role) {
    case 'kick':
      return withPalette([
        { effect: 'transient', params: { transient: 0.55 }, reason: `Kick lisible sans écraser la basse (${source})` },
        { effect: 'saturation', params: { drive: r3(drumDrive) }, reason: `Drive batterie du ${source}` },
        { effect: 'eq', params: { lowCut: 28, eqLow: 1.2, eqMid: -1.5 }, reason: 'Centre grave propre, boue réduite' },
        { effect: 'reverb', params: { reverb: send(place.reverb) }, reason: 'Kick presque sec au premier plan pour garder le punch' },
      ]);
    case 'bass':
      return withPalette([
        { effect: 'saturation', params: { drive: r3(bassDrive) }, reason: `Drive basse du ${source} (audible sur petit haut-parleur)` },
        { effect: 'sidechain', params: { sidechain }, reason: `Ducking sous le kick du ${source}, centre solide` },
        { effect: 'width', params: { width: 0.02 }, reason: 'Basse centrée et mono compatible' },
        { effect: 'reverb', params: { reverb: send(place.reverb) }, reason: 'Basse devant et sèche : éviter la boue dans le bas' },
      ]);
    case 'melody':
      return withPalette([
        { effect: 'reverb', params: { reverb: send(melancholic ? 0.19 : place.reverb) }, reason: `Premier plan ${source}${melancholic ? ', ambiance mélancolique (envoi v7 borné : l’ancien 0,27×échelle noyait le motif à 0,30 mesuré, contre 0,16 visé devant)' : ''} : motif devant, pièce derrière (pré-delay d'envoi long)` },
        { effect: 'delay', params: { delay: echo(place.delay) }, reason: `Delay tempo-sync du ${source} pour répondre au motif` },
        { effect: 'chorus', params: { chorus: r3(chorusMix) }, reason: `Chorus du ${source}, vie stéréo sans flou` },
        { effect: 'width', params: { width: blueprint ? r3(widthMix) : place.width }, reason: `Largeur mélodie du ${source}, mono-safe` },
        { effect: 'eq', params: { lowCut: 140, eqMid: -0.8, eqHigh: place.eqHigh, highCut: depthHighCut }, reason: 'Place pour kick/basse, présence douce, air du premier plan' },
      ]);
    case 'arp':
    case 'counter':
    case 'chords':
    case 'pad':
      return withPalette([
        { effect: 'reverb', params: { reverb: send(place.reverb) }, reason: `Profondeur ${track.role} du ${source} : derrière la mélodie, plan ${Math.round(place.depth * 100)} %` },
        { effect: 'delay', params: { delay: echo(place.delay) }, reason: `Delay de fond du ${source}, moins articulé qu'au premier plan` },
        { effect: 'width', params: { width: r3(widthMix) }, reason: `Largeur harmonique du ${source}, mono-safe` },
        { effect: 'chorus', params: { chorus: r3(Math.max(chorusMix, 0.12)) }, reason: `Mouvement lent du ${source}` },
        { effect: 'compression', params: { comp: r3(compMix) }, reason: `Glue des accords du ${source}` },
        { effect: 'eq', params: { eqHigh: place.eqHigh, highCut: depthHighCut }, reason: `Distance : l'air absorbe les aigus (passe-bas ${Math.round(depthHighCut / 100) / 10} kHz, jamais un éclaircissement)` },
      ]);
    case 'hat':
    case 'cymbal':
      return withPalette([
        // lowCut borné à 2000 par normalizeProject : 6500 ne survivait
        // pas au round-trip (révélé quand le rack est entré dans le pipeline).
        // eqHigh par genre (audit v3) : trap-family adoucie (aigus >6 kHz
        // à 3,6 %), afro/amapiano éclaircies (air à préserver).
        { effect: 'eq', params: { lowCut: 1200, eqHigh: genre && ['trap', 'drill', 'afrotrap', 'phonk', 'rage', 'jerseyclub'].includes(genre.id) ? -2 : genre && ['afrobeats', 'amapiano'].includes(genre.id) ? 1.5 : -0.6 }, reason: 'Hats précis sans agressivité' },
        { effect: 'reverb', params: { reverb: send(place.reverb) }, reason: `Hats presque secs du ${source} : le groove reste devant` },
        { effect: 'delay', params: { delay: echo(place.delay) }, reason: `Micro-écho rythmique du ${source}` },
        { effect: 'transient', params: { transient: 0.35 }, reason: 'Attaque nette, groove lisible' },
      ]);
    case 'snare':
    case 'clap':
      // Suite v11 : en amapiano, le woodblock (snare, crest 25,3
      // stems 078c164) mangeait le budget limiteur — comp renforcée
      // et transient adouci au lieu du claquement générique ; le
      // niveau solo mesuré compense le LUFS, kick/log gardent le
      // punch. Verrous manuels toujours prioritaires (suggestEffects).
      if (blueprint?.id === 'amapiano') {
        return withPalette([
          { effect: 'reverb', params: { reverb: send(place.reverb) }, reason: `Queue courte du ${source}, ${track.role} devant la nappe` },
          { effect: 'compression', params: { comp: 0.61 }, reason: 'Woodblock crest 25,3 : crête contrôlée pour le loudness amapiano (suite v11)' },
          { effect: 'transient', params: { transient: -0.4 }, reason: 'Attaque woodblock adoucie, le log porte le punch (suite v11)' },
        ]);
      }
      return withPalette([
        { effect: 'reverb', params: { reverb: send(place.reverb) }, reason: `Queue courte du ${source}, ${track.role} devant la nappe` },
        { effect: 'compression', params: { comp: r3(Math.max(compMix, 0.3)) }, reason: `Impact contrôlé du ${source}` },
        { effect: 'transient', params: { transient: 0.5 }, reason: 'Claquement sans dureté' },
      ]);
    default:
      return withPalette([
        { effect: 'reverb', params: { reverb: send(place.reverb) }, reason: `Profondeur ${track.role} du ${source} (plan ${Math.round(place.depth * 100)} %)` },
        { effect: 'delay', params: { delay: echo(place.delay) }, reason: `Réponse rythmique discrète du ${source}` },
        { effect: 'eq', params: { lowCut: 90, highCut: depthHighCut }, reason: 'Nettoyage bas du spectre, passe-bas de distance' },
      ]);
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
      const mode = effectiveEffectsMode(state, track, suggestion.effect, project);
      const blockedByLock = Object.keys(suggestion.params).some((param) => isParamLocked(state, track, param, project));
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
      if (isParamLocked(state, track, param, project)) continue;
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
    explanations: applied.map((s) => `${s.trackName} · ${EFFECT_LABELS[s.effect]} : ${s.reason}`),
  };
}

/**
 * Retours FX + suggestion master, depuis le contexte réel : blueprint
 * monde (palette mix du blueprint) sinon genre (reverbSize/delaySteps/
 * glue). Seuls les champs que le contexte définit sont proposés — les
 * autres retours (tone, ducking, ping-pong…) gardent leurs valeurs
 * actuelles au lieu d'être écrasés par un générique. Sans contexte
 * (projet vierge), signature générique documentée.
 */
export function suggestReturnsAndMaster(project: Project): {
  fx: Partial<FxReturns>;
  master: Partial<MasterSettings>;
  explanations: string[];
} {
  const { genre, blueprint } = fxContextOf(project);
  if (blueprint) {
    const mix = blueprint.mix;
    return {
      fx: {
        reverbSize: mix.reverbDecaySec,
        reverbPredelayMs: mix.preDelayMs,
        reverbTone: Math.max(0, Math.min(1, 0.45 + mix.airDb * 0.12)),
        delaySteps: Math.max(1, Math.round(mix.delayDivision * 4)),
        delayFeedback: mix.delayFeedback,
        delayTone: Math.max(0, Math.min(1, 0.42 + mix.presenceDb * 0.12)),
        delayPingPong: mix.delayDivision === 0.75,
        delayDucking: Math.max(0, Math.min(1, Math.abs(mix.sidechainDb) / 12)),
      },
      master: {
        glue: Math.max(0.05, Math.min(0.85, (mix.compression.ratio - 1) / 3.2 + (mix.compression.thresholdDb + 18) / 60)),
        saturation: mix.saturationDrive,
        ceiling: Math.min(-1.2, mix.ceilingDbtpApprox - 0.4),
        width: Math.max(0.85, Math.min(1.3, mix.width + 0.15)),
        eqPresence: mix.presenceDb,
        eqHigh: mix.airDb,
      },
      explanations: [
        `Retours du blueprint « ${blueprint.name} » : reverb ${mix.reverbDecaySec} s (pré-delay ${mix.preDelayMs} ms), delay ${Math.max(1, Math.round(mix.delayDivision * 4))} pas, feedback ${Math.round(mix.delayFeedback * 100)} %, ducking dérivé du sidechain palette (${mix.sidechainDb} dB), ping-pong ${mix.delayDivision === 0.75 ? 'oui (division pointée)' : 'non'}.`,
        `Master palette : compression ${mix.compression.ratio}:1 @ ${mix.compression.thresholdDb} dB, largeur ×${Math.max(0.85, Math.min(1.3, mix.width + 0.15)).toFixed(2)}, présence ${mix.presenceDb} dB, air ${mix.airDb} dB, mono sous ${mix.monoBelowHz} Hz, cible ${mix.loudnessTargetLufsApprox} LUFS (appliquée au mastering mesuré).`,
      ],
    };
  }
  if (genre) {
    return {
      fx: {
        reverbSize: genre.mix.reverbSize,
        delaySteps: genre.mix.delaySteps,
      },
      master: {
        glue: genre.mix.glue,
        saturation: genre.id === 'phonk' || genre.id === 'rage' ? 0.3 : 0.15,
        ceiling: -1.4,
        width: genre.id === 'lofi' || genre.id === 'boombap' ? 0.95
          : ['house', 'dnb', 'ukg', 'amapiano'].includes(genre.id) ? 1.15 : 1.05,
      },
      explanations: [
        `Retours du genre ${genre.name} : reverb ${genre.mix.reverbSize} s, delay ${genre.mix.delaySteps} pas (tempo-sync).`,
        'Tone/ducking/ping-pong actuels conservés : le genre ne les définit pas, rien n’est écrasé.',
      ],
    };
  }
  const melancholic = /mélancolique|melancolique|sombre/.test(project.mood ?? '');
  return {
    // Aligné anti-cartoon v3 (v4) : avant, le générique ré-éclaircissait
    // ce que le mix avait assombri (pré-delay 38 ms, delay LP ~5,5 kHz).
    fx: {
      reverbSize: melancholic ? 2.8 : 2.1,
      reverbTone: melancholic ? 0.42 : 0.5,
      reverbPredelayMs: 54,
      delaySteps: 3,
      delayFeedback: 0.3,
      delayTone: 0.26,
      delayPingPong: true,
      delayDucking: 0.45,
    },
    master: {
      glue: 0.34,
      saturation: 0.2,
      ceiling: -1.4,
      width: 1.08,
    },
    explanations: [
      'Signature générique (aucun genre/blueprint sur le projet) : reverb convolution légère, pré-delay pour garder l’attaque devant.',
      'Delay 1/8 pointée tempo-sync, ping-pong, ducking pour ne pas masquer la mélodie.',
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
    if (!original) {
      // Piste nouvelle (génération suivante) : le verrou persistant par
      // rôle+genre/blueprint s'applique même sans piste d'origine.
      const roleLock = roleLockFor(state, after, track);
      if (!roleLock || !Object.keys(roleLock.params).length) return track;
      const mixer = { ...track.mixer };
      for (const [param, value] of Object.entries(roleLock.params)) {
        (mixer as unknown as Record<string, unknown>)[param] = value;
      }
      mixer.lockedFxParams = [...new Set([...(mixer.lockedFxParams ?? []), ...Object.keys(roleLock.params)])];
      return { ...track, mixer };
    }
    const plugins = restorePluginLocks(original.plugins, track.plugins);
    const mixer = { ...track.mixer };
    const mode = effectiveEffectsMode(state, original, undefined, before);
    if (mode === 'manual') return { ...track, mixer: { ...original.mixer }, ...(plugins ? { plugins } : {}) };
    for (const param of [...(original.mixer.lockedFxParams ?? []), ...(state.lockedParams[track.id] ?? [])]) {
      (mixer as unknown as Record<string, unknown>)[param] =
        (original.mixer as unknown as Record<string, unknown>)[param];
    }
    const roleLock = roleLockFor(state, after, track);
    if (roleLock) {
      for (const [param, value] of Object.entries(roleLock.params)) {
        (mixer as unknown as Record<string, unknown>)[param] = value;
      }
      mixer.lockedFxParams = [...new Set([...(mixer.lockedFxParams ?? []), ...Object.keys(roleLock.params)])];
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
    fx: { reverbSize: 2.8, reverbTone: 0.42, reverbPredelayMs: 56, delaySteps: 3, delayFeedback: 0.3, delayTone: 0.24, delayPingPong: true, delayDucking: 0.45 },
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
 * Restaure les verrous persistants par rôle+genre/blueprint sur les
 * pistes du projet (génération suivante incluse : nouveaux track.id).
 * Les valeurs exactes de Lorenzo sont ré-appliquées et les paramètres
 * re-marqués verrouillés sur la piste livrée, pour que les étapes
 * suivantes (mix mesuré, agents) les respectent aussi. Ce n'est pas un
 * choix d'agent : appliqué dans tous les modes, manuel compris.
 */
export function applyRoleLocks(
  project: Project,
  state: EffectsRackState,
): { project: Project; restored: number; explanations: string[] } {
  let restored = 0;
  const explanations: string[] = [];
  const tracks = project.tracks.map((track) => {
    const lock = roleLockFor(state, project, track);
    if (!lock || !Object.keys(lock.params).length) return track;
    const mixer = { ...track.mixer };
    const changed: string[] = [];
    for (const [param, value] of Object.entries(lock.params)) {
      if ((mixer as unknown as Record<string, unknown>)[param] !== value) changed.push(param);
      (mixer as unknown as Record<string, unknown>)[param] = value;
    }
    mixer.lockedFxParams = [...new Set([...(mixer.lockedFxParams ?? []), ...Object.keys(lock.params)])];
    restored += Object.keys(lock.params).length;
    explanations.push(
      `Verrou de Lorenzo restauré (${track.name}, rôle ${track.role} · ${lockContextOf(project) || 'sans contexte'}) : ${Object.keys(lock.params).join(', ')}${changed.length ? '' : ' (déjà à ses valeurs)'}.`,
    );
    return { ...track, mixer };
  });
  if (!restored) return { project, restored: 0, explanations: [] };
  return { project: { ...project, tracks }, restored, explanations };
}


/* ------------------------------------------------ chaînes plugins agents */

/** Défauts registre des effets attachés par les agents (miroir internalSuite). */
const AGENT_PLUGIN_DEFAULTS: Record<string, Record<string, number>> = {
  compressor: { threshold: -16, ratio: 3, attack: 18, release: 180, makeup: 2 },
  sidechain: { amountDb: -5, attack: 4, release: 160 },
  'dynamic-eq': { freq: 300, gain: -3, threshold: -24, q: 1.2 },
  transient: { attack: 0.25, sustain: -0.1, sensitivity: 0.55 },
  saturation: { drive: 0.3, tone: 0.5, mix: 0.3, output: 0 },
  reverb: { decay: 2.4, preDelay: 34, damping: 0.45, duckDb: -4, mix: 0.3, output: 0 },
  delay: { division: 0.75, feedback: 0.38, duckDb: -5, lowCut: 220, mix: 0.3, output: 0 },
  spatial: { width: 1, monoBelow: 130, rotation: 0 },
  modulation: { rate: 0.3, depth: 0.4, feedback: 0.25, mix: 0.3, output: 0 },
  mastering: { ceiling: -1, loudness: -14, glue: 0.4, width: 0.95 },
};

function agentPlugin(id: string, params: Record<string, number>): InternalPluginInstance {
  return {
    pluginId: id,
    params: { ...AGENT_PLUGIN_DEFAULTS[id], ...params },
    bypass: false, mode: 'auto', locked: [], midiLearn: {}, automation: [],
  };
}

/**
 * Chaînes de plugins internes attachées AUTOMATIQUEMENT par les agents
 * (vague 4) : par rôle et par style (blueprint monde > genre), dans le
 * pipeline de génération. Jamais de doublon : un plugin déjà présent
 * (manuel, bypassé, verrouillé) n'est ni remplacé ni ré-attaché.
 * Les instruments plugins ne sont pas imposés (ils remplaceraient la
 * voix choisie par la direction) : seuls les effets/mastering le sont.
 */
export function attachAgentPluginChains(project: Project): {
  project: Project; attached: number; explanations: string[];
} {
  const { genre, blueprint } = fxContextOf(project);
  const source = blueprint ? `blueprint « ${blueprint.name} »` : genre ? `genre ${genre.name}` : 'signature';
  const explanations: string[] = [];
  let attached = 0;
  const chainFor = (track: Track): InternalPluginInstance[] => {
    const bp = blueprint?.mix;
    switch (track.role) {
      case 'bass':
        return [
          agentPlugin('compressor', bp
            ? { threshold: bp.compression.thresholdDb, ratio: bp.compression.ratio }
            : { threshold: -18, ratio: 4, attack: 8, release: 140 }),
          agentPlugin('dynamic-eq', { freq: 250, gain: -3, threshold: -26, q: 1 }),
          ...((genre?.mix.sidechain ?? 0) > 0.25 || bp
            ? [agentPlugin('sidechain', { amountDb: bp ? bp.sidechainDb : -6, release: 160 })]
            : []),
        ];
      case 'kick':
      case 'snare':
      case 'perc':
      case 'hat':
        return [
          agentPlugin('transient', { attack: track.role === 'kick' ? 0.35 : 0.25, sustain: -0.05 }),
          ...(bp && bp.saturationDrive > 0.15
            ? [agentPlugin('saturation', { drive: bp.saturationDrive, mix: 0.35 })]
            : genre && genre.mix.drumDrive > 0.2
              ? [agentPlugin('saturation', { drive: genre.mix.drumDrive, mix: 0.35 })]
              : []),
        ];
      case 'melody':
      case 'counter':
        return [
          agentPlugin('reverb', bp
            ? { mix: bp.reverbMix, decay: bp.reverbDecaySec, preDelay: bp.preDelayMs }
            : { mix: 0.28, decay: genre?.mix.reverbSize ?? 2.2 }),
          agentPlugin('delay', bp
            ? { mix: bp.delayMix, division: bp.delayDivision, feedback: bp.delayFeedback }
            : { mix: 0.18, division: 0.75, feedback: 0.34 }),
        ];
      case 'chords':
      case 'pad':
      case 'arp':
        return [
          agentPlugin('spatial', bp
            ? { width: bp.width, monoBelow: bp.monoBelowHz }
            : { width: 1.15, monoBelow: 130 }),
          agentPlugin('modulation', { mix: bp ? bp.chorusMix : 0.16, rate: 0.35, depth: 0.35 }),
        ];
      default:
        return [];
    }
  };
  const tracks = project.tracks.map((track) => {
    if (track.mixer.fxBypass) return track;
    const existing = new Set((track.plugins ?? []).map((x) => x.pluginId));
    const fresh = chainFor(track).filter((inst) => !existing.has(inst.pluginId)).slice(0, 3);
    if (!fresh.length) return track;
    attached += fresh.length;
    explanations.push(
      `Chaîne plugins agents (${source}) sur ${track.name} : ${fresh.map((x) => x.pluginId).join(', ')} — bypass/verrous à ta main, jamais de doublon.`,
    );
    return { ...track, plugins: [...(track.plugins ?? []), ...fresh] };
  });
  let masterPlugins = project.masterPlugins ?? [];
  const masterExisting = new Set(masterPlugins.map((x) => x.pluginId));
  const masterFresh: InternalPluginInstance[] = [];
  if (!masterExisting.has('mastering')) {
    masterFresh.push(agentPlugin('mastering', blueprint
      ? {
          ceiling: blueprint.mix.ceilingDbtpApprox,
          loudness: blueprint.mix.loudnessTargetLufsApprox,
          width: blueprint.mix.width,
        }
      : { ceiling: -1, loudness: -14 }));
  }
  if (blueprint && blueprint.mix.saturationDrive > 0.12 && !masterExisting.has('saturation')) {
    masterFresh.push(agentPlugin('saturation', { drive: blueprint.mix.saturationDrive, mix: 0.4 }));
  }
  if (masterFresh.length) {
    attached += masterFresh.length;
    masterPlugins = [...masterPlugins, ...masterFresh];
    explanations.push(
      `Chaîne plugins agents (${source}) sur le master : ${masterFresh.map((x) => x.pluginId).join(', ')}.`,
    );
  }
  if (!attached) return { project, attached: 0, explanations: [] };
  return { project: { ...project, tracks, masterPlugins }, attached, explanations };
}

/**
 * Effets/mix automatiques du pipeline de génération : les agents règlent
 * reverb/delay/EQ/comp/etc. piste par piste + retours reverb/delay, sans
 * geste de Lorenzo, dans le contexte du genre/blueprint du projet. Le
 * mode du rack décide : auto = appliqué, assisté = suggestions
 * journalisées non appliquées, manuel = aucune suggestion appliquée.
 * Verrous (piste, rôle+genre/blueprint), bypass et modes par piste
 * toujours respectés ; les verrous de rôle sont restaurés dans tous les
 * modes. Le master n'est pas retouché ici sauf demande explicite
 * (`includeMaster`) : dans le pipeline, le rack est appliqué AVANT le
 * mix mesuré et le mastering (producer.ts), jamais après.
 */
export function applyAutoEffectsRack(
  project: Project,
  state: EffectsRackState,
  opts: { includeMaster?: boolean } = {},
): AutoEffectsResult {
  const mode = state.projectMode;
  if (mode === 'manual') {
    const locks = applyRoleLocks(project, state);
    return {
      project: locks.project, applied: 0, skipped: 0, mode,
      explanations: [
        'Effets en mode manuel : les agents ne touchent pas à tes réglages.',
        ...locks.explanations,
      ],
    };
  }
  const suggestions = suggestEffects(project, state);
  if (mode === 'assisted') {
    const locks = applyRoleLocks(project, state);
    return {
      project: locks.project, applied: 0, skipped: suggestions.length, mode,
      explanations: [
        `Effets en mode assisté : ${suggestions.length} suggestion(s) des agents, non appliquées (bouton « Appliquer Auto » dans Mix pour les appliquer).`,
        ...suggestions.slice(0, 6).map((s) => `${s.trackName} · ${EFFECT_LABELS[s.effect]} : ${s.reason}`),
        ...locks.explanations,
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
  // Chaînes de plugins internes par rôle/style (vague 4), sans doublon
  // ni écrasement d'un plugin manuel/bypassé déjà attaché.
  const chains = attachAgentPluginChains(next);
  next = chains.project;
  explanations.push(...chains.explanations);
  // Verrous de rôle en dernier mot du rack : ses valeurs exactes, jamais
  // la suggestion de l'agent, même si un paramètre libre a bougé avant.
  const locks = applyRoleLocks(next, state);
  next = locks.project;
  explanations.push(...locks.explanations);
  return {
    project: next,
    applied: tracks.applied.length + chains.attached,
    skipped: tracks.skipped.length,
    explanations,
    mode,
  };
}
