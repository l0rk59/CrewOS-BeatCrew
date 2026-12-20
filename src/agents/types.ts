// The crew and what they report while they work.

import type { AudioData, KeySignature, Project, ReferenceTrack, BankRef } from '../core/types';
import type { RenderOptions } from '../audio/engine/render';
import type { SampleStore } from '../audio/samples';
import type { TasteBias } from './taste';
import type { SignatureProfile } from './signature';
import type { EffectsRackState } from '../integration/effects-rack';
import { CREW_ROSTER, type CrewAgentId } from '../crew-roster';

/** Ids canoniques de la crew — source unique : src/crew-roster.ts. */
export type AgentId = CrewAgentId;

export interface AgentInfo {
  id: AgentId;
  name: string;
  role: string;
  color: string;
  /** what the agent does, shown on its card */
  skills: string;
}

export const CREW: Record<AgentId, AgentInfo> = Object.fromEntries(
  CREW_ROSTER.map((m) => [m.id, { id: m.id, name: m.name, role: m.role, color: m.color, skills: m.skills }]),
) as Record<AgentId, AgentInfo>;

export type AgentEventKind = 'start' | 'info' | 'done' | 'warn' | 'error' | 'think' | 'tool';

export interface AgentEvent {
  id: number;
  agent: AgentId;
  kind: AgentEventKind;
  text: string;
  detail?: string;
  time: number;
  /** written by a generative model (Claude): the user can report it */
  ai?: boolean;
}

export type RenderFn = (project: Project, opts: RenderOptions) => Promise<AudioData>;

/** What an agent needs from the app while it works. */
/** The SoundFont banks imported on the device, as the crew sees them. */
export interface BankFinder {
  /**
   * an installed preset for a General MIDI program (melodic banks
   * first). `prefer` = mots du nom de la famille demandée : plusieurs
   * familles partagent un programme GM (marimba/balafon = 12,
   * kalimba/mbira = 108) et le finder ne doit pas servir l'une pour
   * l'autre (lot inst-suite).
   */
  program(program: number, prefer?: string[]): BankRef | null;
  /** an installed drum kit, in order of preference (General MIDI kit programs), else any kit */
  kit(programs: number[]): BankRef | null;
  /** a preset by name, or "bank:program" */
  find(query: string): BankRef | null;
  /** everything installed */
  list(): Array<{ name: string; presets: Array<{ name: string; bank: number; program: number }> }>;
}

export interface AgentContext {
  log: (agent: AgentId, kind: AgentEventKind, text: string, detail?: string, ai?: boolean) => void;
  /** offline renderer; absent in tests (agents skip listening steps) */
  render?: RenderFn;
  samples: SampleStore;
  signal?: AbortSignal;
  /** recorded instruments the user imported, when they let the crew use them */
  banks?: BankFinder;
  /**
   * État du rack d'effets de Lorenzo (mode auto/assisté/manuel, verrous
   * par piste et par rôle+genre/blueprint). Le pipeline l'applique AVANT
   * le mix mesuré et le mastering ; absent = rack auto par défaut.
   */
  effectsRack?: EffectsRackState;
  /**
   * Variante Pareto-diverse du tournoi borné (stade notes), conservée
   * par la session pour l'A/B de Lorenzo. Absent = journal seul.
   */
  onTournamentVariant?: (variant: import('../core/types').Project, info: {
    seed: string; global: number | null; strengths: string[];
  }) => void;
  /** signature sonore personnelle de Lorenzo, appliquée avant le mix mesuré */
  signature?: SignatureProfile;
}

export type Structure = 'loop' | 'song';
export type SamplingChoice = 'auto' | 'on' | 'off';

export interface Brief {
  genre: string;
  mood: string;
  bpm?: number;
  key?: Partial<KeySignature>;
  structure: Structure;
  sampling: SamplingChoice;
  /** 0..1 how adventurous the parts are */
  complexity: number;
  /** 0..1 how busy */
  energy: number;
  seed?: number;
  /** free text from the user, read by Claude (local agents pick up keywords) */
  prompt?: string;
  name?: string;
  /** what the user liked before in this style (learned on the device) */
  taste?: TasteBias;
  /** verdicts réels (« J'aime » / « Pas pour moi ») de ce style, pour l'évidence feedback */
  feedback?: { likes: number; dislikes: number };
  /** a track the user wants the beat to feel like: only its measurements, nothing is copied */
  reference?: ReferenceTrack;
  /** progressions of the last beats of this style: the next one takes another */
  recentProgressions?: string[];
  /**
   * Sous-genre réglé par Lorenzo (src/agents/subgenres.ts) : 'rap-neutre'
   * par défaut quand il choisit « Rap », jamais mélancolique figé.
   * Absent = automatique (rotation/goût/prompt), comportement inchangé.
   */
  subgenre?: string;
  /** intensité de la grammaire du sous-genre, 0..1 (défaut 0,7) */
  subgenreIntensity?: number;
  /**
   * Verrou de style : le sous-genre/genre/ambiance du brief priment sur
   * les mots du prompt, le goût et la rotation automatique.
   */
  styleLocked?: boolean;
  /** explicit deep world-music blueprint id (maqâm, raga, clave…) */
  worldBlueprintId?: string;
  /** force the deep world-music overlay even without a keyword in the prompt */
  worldDeep?: boolean;
  /**
   * Fusion de genres au curseur : source B (genre ou blueprint monde) et
   * son dosage mix 0..1. Voir agents/music/fusion.ts.
   */
  fusion?: import('./music/fusion').FusionSpec;
  /**
   * Tournoi/itération borné au stade notes (défaut : actif, 3 candidats,
   * 2 rounds de réparation, budget 3 s). false = première prise livrée.
   */
  tournament?: false | {
    maxCandidates?: number; maxRounds?: number; budgetMs?: number; threshold?: number;
  };
  /** signature personnelle explicite du brief (sinon celle du contexte) */
  signature?: SignatureProfile;
  /**
   * LIBRE PAR DÉFAUT (2026-12-17) : aucun genre imposé, les agents
   * mélangent leurs grammaires internes (agents/music/free.ts).
   * `genre` peut alors être '' ou 'libre'. Un pilotage explicite
   * (genre/sous-genre/fusion/blueprint nommés, verrou) prime toujours ;
   * une humeur ou un tempo dit en phrase oriente le mélange.
   */
  free?: boolean;
}

export type { ReferenceTrack };

export function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Arrêté', 'AbortError');
}

/**
 * Rend la main à la boucle d'événements entre deux étapes synchrones, puis
 * vérifie l'annulation (audit R8). Sans cette respiration, un clic sur
 * « Arrêter » ne peut même pas être traité pendant une phase de composition
 * synchrone : le signal ne passe à aborted qu'une fois le thread libéré, et
 * l'arrêt semble sans effet pendant des secondes.
 */
export async function yieldAndCheckAborted(signal?: AbortSignal): Promise<void> {
  checkAborted(signal);
  // Laisser PEINDRE la phase/compteur d'attente avant la prochaine
  // phase synchrone (audit inf20 : setTimeout(0) rendait la main aux
  // timers mais pas toujours au rendu — bannière gelée, attente qui
  // avait l'air bloquée). rAF borné par un timeout : onglet masqué
  // (rAF en pause) ou environnement sans rAF (tests) ne bloque rien.
  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    setTimeout(finish, 50);
    if (typeof requestAnimationFrame === 'function'
      && typeof document !== 'undefined' && document.visibilityState === 'visible') {
      requestAnimationFrame(() => requestAnimationFrame(finish));
    } else {
      setTimeout(finish, 0);
    }
  });
  checkAborted(signal);
}

/**
 * Rend une promesse (un rendu hors ligne, typiquement) interruptible par
 * l'annulation : dès que le signal avorte, l'attente se termine en
 * AbortError sans attendre la fin du rendu. Le rendu lui-même continue en
 * arrière-plan jusqu'à son terme — un OfflineAudioContext ne s'annule pas —
 * mais son résultat est ignoré et rien n'est écrit dans le projet ni dans
 * la bibliothèque stagée, qui est simplement abandonnée.
 */
export function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.catch(() => undefined); // le résultat ignoré ne doit pas rejeter dans le vide
    return Promise.reject(new DOMException('Arrêté', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Arrêté', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}
