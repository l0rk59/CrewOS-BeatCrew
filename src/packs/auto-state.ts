// État observable du téléchargement automatique (léger : la bannière
// de la coquille l'importe sans charger le moteur de téléchargement).

export type AutoDownloadPhase =
  | 'idle' | 'running' | 'paused' | 'waiting-network' | 'retrying'
  | 'done' | 'error' | 'disabled';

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
  /** échecs de session avec raison, jamais écrasés par la suite (dlfix) */
  failed?: string[];
  /** dernier incident dit honnêtement (coupure + reprise annoncée) */
  notice?: string | null;
  /** étape réelle de l'élément en cours (lot pcfix) : après 100 %
   *  téléchargé, l'installation continue (copie, indexation,
   *  calibration) — la bannière doit la dire, pas rester figée sur
   *  « Téléchargement 100 % » comme sur la capture PC Salamander. */
  step?: string | null;
  /** détail d'étape affichable (fichier x/y, nom court…) */
  stepDetail?: string | null;
  /** échéance de la reprise automatique (inf19) : le compte à
   *  rebours de la bannière est recalculé chaque seconde au lieu
   *  du « dans ~15 s » figé dans le message. null hors retrying. */
  retryAt?: number | null;
  /** état honnête du service de premier plan Android (lot dlfg) :
   *  actif (notification), actif sans notification, ou indisponible
   *  avec raison. null hors Android / service arrêté. */
  foreground?: string | null;
}

export interface AutoStep { step: string; detail: string | null }

const STEP_LABELS: Record<string, string> = {
  telechargement: 'Téléchargement',
  // Liste officielle GitHub avant tout octet (inf17) : ce n'est ni
  // un téléchargement ni une installation, l'étape le dit.
  preparation: 'Préparation',
  extraction: 'Décompression — copie des fichiers',
  indexation: 'Installation — indexation des instruments',
  verification: 'Installation — vérification des samples',
  calibration: 'Installation — calibration des niveaux',
  installation: 'Installation',
  termine: 'Terminé',
};

/**
 * Traduit un progrès pack/modèle en étape honnête pour la bannière.
 * Pur et testé (tests/pcfix.test.ts). Sans phase (modèles) =
 * téléchargement. Le détail ne montre que le nom court du fichier.
 */
export function describeAutoStep(p: {
  phase?: string; current?: string; filesDone?: number; filesTotal?: number;
}): AutoStep {
  const step = STEP_LABELS[p.phase ?? 'telechargement'] ?? 'Téléchargement';
  const short = p.current ? (p.current.split('/').pop() ?? p.current) : null;
  if (p.filesDone !== undefined && p.filesTotal) {
    return { step, detail: `fichier ${p.filesDone}/${p.filesTotal}${short ? ` · ${short}` : ''}` };
  }
  if (p.filesDone !== undefined && p.phase && p.phase !== 'telechargement') {
    return { step, detail: `fichier ${p.filesDone}${short ? ` · ${short}` : ''}` };
  }
  if (p.phase && p.phase !== 'telechargement' && short) return { step, detail: short };
  return { step, detail: null };
}

const initial: AutoDownloadState = {
  phase: 'idle', current: null, received: 0, total: null, queue: [], message: null, installed: [], failed: [], notice: null, step: null, stepDetail: null, retryAt: null, foreground: null,
};

/**
 * Pourcentage affiché d'un téléchargement (inf19) : jamais 100 %
 * arrondi tant que received < total (999/1000 affichait « 100 % »
 * pendant que ça téléchargeait encore). Total estimé : plafond
 * 99 % même au-delà de l'estimation tant que l'appelant ne dit
 * pas fini (approxCap). Null si total inconnu.
 */
export function downloadPercent(
  received: number,
  total: number | null | undefined,
  opts: { approxCap?: boolean } = {},
): number | null {
  if (!total || total <= 0 || !Number.isFinite(total)) return null;
  const pct = Math.round((Math.max(0, received) / total) * 100);
  const cap = opts.approxCap || received < total ? 99 : 100;
  return Math.min(cap, Math.max(0, pct));
}

/**
 * Message de reprise avec compte à rebours vivant (inf19) : le
 * message figé « reprise automatique dans ~15 s » est réécrit avec
 * le temps restant réel jusqu'à retryAt. Sans échéance ou sans
 * motif reconnu, le message est rendu tel quel.
 */
/**
 * Pourcentage panneau manuel par phase (inf21) : les octets ne
 * mesurent l'avancement qu'en téléchargement/préparation (reçu /
 * total) et extraction (copié / total). En indexation/
 * vérification/calibration, received vaut le total téléchargé :
 * afficher « calibration… 100 % » prétendait fini pendant que ça
 * mesurait encore. Null = l'étape seule se dit, sans pourcentage.
 */
export function packProgressPercent(p: {
  phase?: string; received: number; total: number | null; totalApprox?: boolean;
}): number | null {
  if (p.phase && p.phase !== 'telechargement'
    && p.phase !== 'preparation' && p.phase !== 'extraction') return null;
  return downloadPercent(p.received, p.total, {
    approxCap: p.totalApprox === true && p.phase !== 'extraction',
  });
}

export function retryCountdownMessage(
  message: string | null | undefined,
  retryAt: number | null | undefined,
  now: number,
): string | null {
  if (!message) return message ?? null;
  if (!retryAt || !Number.isFinite(retryAt)) return message;
  const remaining = Math.ceil((retryAt - now) / 1000);
  if (remaining <= 0) return message.replace(/dans ~\d+ s/, 'maintenant');
  return message.replace(/dans ~\d+ s/, `dans ~${remaining} s`);
}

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
  const progressOnly = keys.length > 0 && keys.every((k) => k === 'received' || k === 'total' || k === 'totalApprox');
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
