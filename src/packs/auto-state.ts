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
  /** total estimé (taille catalogue approximative) : affiché avec ≈ */
  totalApprox?: boolean;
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

/**
 * Progression coalescée : un chunk réseau peut arriver des centaines
 * de fois par seconde en Wi-Fi rapide ; chaque émission re-rend la
 * bannière (et le panneau packs). Les patches purement numériques
 * (received/total) sont émis au plus toutes les 250 ms, la dernière
 * valeur étant toujours livrée par le minuteur. Tout patch qui change
 * phase/current/message/queue/installed part immédiatement.
 */
const PROGRESS_MIN_INTERVAL_MS = 250;
let lastEmitAt = 0;
let pendingProgress: Partial<AutoDownloadState> | null = null;
let progressTimer: ReturnType<typeof setTimeout> | null = null;

function emit(patch: Partial<AutoDownloadState>): void {
  state = { ...state, ...patch };
  lastEmitAt = Date.now();
  for (const fn of listeners) fn();
}

export function setAutoDownloadState(patch: Partial<AutoDownloadState>): void {
  const keys = Object.keys(patch);
  const progressOnly = keys.length > 0 && keys.every((k) => k === 'received' || k === 'total');
  if (!progressOnly) {
    if (progressTimer) { clearTimeout(progressTimer); progressTimer = null; }
    const merged = pendingProgress ? { ...pendingProgress, ...patch } : patch;
    pendingProgress = null;
    emit(merged);
    return;
  }
  const now = Date.now();
  const wait = PROGRESS_MIN_INTERVAL_MS - (now - lastEmitAt);
  if (wait <= 0) {
    pendingProgress = null;
    emit(patch);
    return;
  }
  pendingProgress = { ...pendingProgress, ...patch };
  if (!progressTimer) {
    progressTimer = setTimeout(() => {
      progressTimer = null;
      if (pendingProgress) {
        const p = pendingProgress;
        pendingProgress = null;
        emit(p);
      }
    }, wait);
  }
}

export function subscribeAutoDownloads(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
