// The crew and what they report while they work.

import type { AudioData, KeySignature, Project, ReferenceTrack, BankRef } from '../core/types';
import type { RenderOptions } from '../audio/engine/render';
import type { SampleStore } from '../audio/samples';
import type { TasteBias } from './taste';

export type AgentId =
  | 'director'
  | 'producer'
  | 'sound'
  | 'harmony'
  | 'melody'
  | 'bass'
  | 'drums'
  | 'digger'
  | 'arranger'
  | 'mix'
  | 'master'
  | 'critic';

export interface AgentInfo {
  id: AgentId;
  name: string;
  role: string;
  color: string;
  /** what the agent does, shown on its card */
  skills: string;
}

export const CREW: Record<AgentId, AgentInfo> = {
  director: { id: 'director', name: 'Visio', role: 'Directrice artistique', color: '#f4a6ff', skills: 'Fixe la direction : couleur, palette, signature, groove, plan du morceau. Écoute la version finale comme une A&R.' },
  producer: { id: 'producer', name: 'Maestro', role: 'Producteur · chef de projet', color: '#ffd166', skills: 'Lit ta demande, planifie, répartit le travail, fait passer les contrôles qualité et renvoie ce qui ne tient pas.' },
  sound: { id: 'sound', name: 'Sona', role: 'Sound designer', color: '#c3b1e1', skills: 'Fabrique les kits de batterie, la 808 et choisit les synthés.' },
  harmony: { id: 'harmony', name: 'Harmo', role: 'Harmoniste', color: '#8c9eff', skills: 'Tonalité, grilles d’accords, voicings, rythme des accords.' },
  melody: { id: 'melody', name: 'Mélo', role: 'Mélodiste', color: '#64ffda', skills: 'Motifs, mélodies, arpèges, contre-chants.' },
  bass: { id: 'bass', name: 'Subby', role: 'Bassiste', color: '#ff7eb6', skills: '808 glissées, lignes de basse, log drums.' },
  drums: { id: 'drums', name: 'Kicko', role: 'Batteur', color: '#ff5d73', skills: 'Grooves, rolls de hi-hats, ghost notes, fills.' },
  digger: { id: 'digger', name: 'Crate', role: 'Digger / sampleur', color: '#ffab91', skills: 'Presse des disques vintage libres de droits, analyse, découpe et retourne les samples.' },
  arranger: { id: 'arranger', name: 'Archi', role: 'Arrangeur', color: '#9ad1d4', skills: 'Structure du morceau, variations, transitions.' },
  mix: { id: 'mix', name: 'Mixo', role: 'Ingé mix', color: '#7bdff2', skills: 'Niveaux, EQ, panoramique, envois, sidechain.' },
  master: { id: 'master', name: 'Masta', role: 'Ingé mastering', color: '#b8f2a6', skills: 'Volume final en LUFS, limiteur, couleur.' },
  critic: { id: 'critic', name: 'Critik', role: 'Critique', color: '#ff8a65', skills: 'Écoute les versions, les note et garde la meilleure.' },
};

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
  /** an installed preset for a General MIDI program (melodic banks first) */
  program(program: number): BankRef | null;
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
  /** explicit deep world-music blueprint id (maqâm, raga, clave…) */
  worldBlueprintId?: string;
  /** force the deep world-music overlay even without a keyword in the prompt */
  worldDeep?: boolean;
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
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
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
