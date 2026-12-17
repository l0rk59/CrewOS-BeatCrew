// État observable du téléchargement automatique (léger : la bannière
// de la coquille l'importe sans charger le moteur de téléchargement).

export type AutoDownloadPhase =
  | 'idle' | 'running' | 'paused' | 'waiting-network' | 'done' | 'error' | 'disabled';

export interface AutoDownloadState {
  phase: AutoDownloadPhase;
  /** élément en cours (pack ou modèle), en français */
  current: string | null;
  received: number;
  total: number | null;
  /** file restante, noms lisibles */
  queue: string[];
  /** dernier message honnête (pause réseau, espace, échec…) */
  message: string | null;
  /** éléments installés pendant cette session */
  installed: string[];
}

const initial: AutoDownloadState = {
  phase: 'idle', current: null, received: 0, total: null, queue: [], message: null, installed: [],
};

let state: AutoDownloadState = initial;
const listeners = new Set<() => void>();

export function autoDownloadState(): AutoDownloadState {
  return state;
}

export function setAutoDownloadState(patch: Partial<AutoDownloadState>): void {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
}

export function subscribeAutoDownloads(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
