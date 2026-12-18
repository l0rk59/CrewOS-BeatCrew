// Source unique d'autonomie (vague 5).
//
// Avant, trois sources coexistaient et pouvaient se contredire :
//  1. réglages BeatCrew (autonomyLevel 0..4 + autoCrew) — lus par la
//     crew autonome à l'ouverture ;
//  2. état autonome Studio OS (level/paused/killSwitch persistés) —
//     son kill switch n'arrêtait PAS la création automatique au boot ;
//  3. clés CrewOS `crewos-autonomy` (libellé) + `crewos-autonomy-kill`
//     — un troisième niveau et un troisième kill switch, décoratifs
//     pour le reste de l'app.
//
// Désormais : le niveau et l'activation vivent dans les réglages
// (state/settings.ts, inchangé), pause + kill switch vivent dans l'état
// autonome Studio OS (clé ci-dessous, journal/objectifs inchangés), et
// TOUT consommateur (boot auto-crew, Studio OS, panneaux CrewOS,
// réglages) lit/écrit via ce module. Les anciennes clés CrewOS sont
// migrées une fois (kill posé là-bas reste posé) puis ignorées.

import { defaultLocalStorage as defaultStorage } from '../core/util';
export const AUTONOMOUS_STATE_KEY = 'beatcrew.autonomous-studio.v1';
const LEGACY_LEVEL_KEY = 'crewos-autonomy';
const LEGACY_KILL_KEY = 'crewos-autonomy-kill';

export interface AutonomyFlags {
  paused: boolean;
  killSwitch: boolean;
}

export interface AutonomySnapshot extends AutonomyFlags {
  /** 0 manuel … 4 studio autonome (réglages) */
  level: number;
  /** crew autonome à l'ouverture (réglages) */
  autoCrew: boolean;
  /** la création automatique peut-elle partir ? */
  autoAllowed: boolean;
  /** raison lisible si elle ne peut pas */
  blockedReason: string | null;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;


function readState(storage: StorageLike): Record<string, unknown> {
  try {
    const raw = storage.getItem(AUTONOMOUS_STATE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Pause + kill switch effectifs. Migration douce : un kill switch posé
 * dans l'ancien panneau CrewOS (crewos-autonomy-kill=1) vaut kill switch
 * tout court tant qu'il n'a pas été explicitement levé via
 * writeAutonomyFlags (qui efface la clé héritée).
 */
export function readAutonomyFlags(storage: StorageLike | null = defaultStorage()): AutonomyFlags {
  if (!storage) return { paused: false, killSwitch: false };
  const state = readState(storage);
  let legacyKill = false;
  try {
    legacyKill = storage.getItem(LEGACY_KILL_KEY) === '1';
  } catch { /* stockage illisible : flags par défaut */ }
  return {
    paused: state.paused === true,
    killSwitch: state.killSwitch === true || legacyKill,
  };
}

/**
 * Écrit pause/kill switch dans l'état autonome partagé (les autres
 * champs — objectifs, journal, scores — sont préservés tels quels) et
 * purge les clés héritées CrewOS : plus qu'une seule vérité.
 * Renvoie false si l'écriture a échoué (quota) : l'appelant doit le dire.
 */
export function writeAutonomyFlags(
  flags: Partial<AutonomyFlags>,
  storage: StorageLike | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  const state = readState(storage);
  const current = readAutonomyFlags(storage);
  const next: AutonomyFlags = {
    paused: flags.paused ?? current.paused,
    killSwitch: flags.killSwitch ?? current.killSwitch,
  };
  try {
    storage.setItem(AUTONOMOUS_STATE_KEY, JSON.stringify({ ...state, ...next }));
    // Clés héritées purgées seulement après écriture réussie de la
    // source unique : un kill hérité ne doit jamais se perdre en route.
    storage.setItem(LEGACY_KILL_KEY, next.killSwitch ? '1' : '0');
    return true;
  } catch {
    return false;
  }
}

/** Libellés CrewOS historiques ↔ niveau canonique 0..4. */
export type CrewosAutonomyLabel = 'manuel' | 'assisté' | 'autonome créatif' | 'autonome studio';

export function levelFromCrewosLabel(label: string | null | undefined): number | null {
  switch (label) {
    case 'manuel': return 0;
    case 'assisté': return 1;
    case 'autonome créatif': return 2;
    case 'autonome studio': return 4;
    default: return null;
  }
}

export function crewosLabelFromLevel(level: number): CrewosAutonomyLabel {
  if (level <= 0) return 'manuel';
  if (level === 1) return 'assisté';
  if (level >= 4) return 'autonome studio';
  return 'autonome créatif';
}

/**
 * Niveau hérité du panneau CrewOS, pour migration unique : seulement si
 * les réglages n'ont jamais été touchés, l'appelant décide. Renvoie
 * null si absent/illisible.
 */
export function legacyCrewosLevel(storage: StorageLike | null = defaultStorage()): number | null {
  if (!storage) return null;
  try {
    return levelFromCrewosLabel(storage.getItem(LEGACY_LEVEL_KEY));
  } catch {
    return null;
  }
}

/** Message unique du kill switch (source unique, affiché partout). */
export const KILL_SWITCH_MESSAGE =
  'Kill switch actif : toute autonomie est arrêtée, y compris la crew à l’ouverture.';

/** Photo complète et verdict unique pour la création automatique. */
export function autonomySnapshot(input: {
  level: number;
  autoCrew: boolean;
  flags?: AutonomyFlags;
  storage?: StorageLike | null;
}): AutonomySnapshot {
  const flags = input.flags ?? readAutonomyFlags(input.storage === undefined ? undefined : input.storage);
  const blockedReason = flags.killSwitch
    ? KILL_SWITCH_MESSAGE
    : flags.paused
      ? 'Autonomie en pause : les agents attendent ta demande.'
      : !input.autoCrew
        ? 'Crew autonome en pause (réglage).'
        : input.level < 2
          ? 'Niveau d’autonomie Manuel/Suggestions : les agents attendent ta demande.'
          : null;
  return {
    level: input.level,
    autoCrew: input.autoCrew,
    ...flags,
    autoAllowed: blockedReason === null,
    blockedReason,
  };
}
