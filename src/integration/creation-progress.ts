// Progression honnête d'une création longue (audit vécu inf20).
//
// Constat VM : une création autonome dépasse 2 min (digger ~30 s sans
// nouvel événement, mastering > 100 s), la bannière ne montrait qu'un
// libellé générique et un compteur — gelé pendant les phases
// synchrones — sans dire quelle étape tournait ni si c'était normal.
// Ici : la phase RÉELLE dérivée des événements du journal des agents
// (jamais un pourcentage inventé), une phrase d'attente qui dit le
// temps réel et l'étape longue, et la décision de reprise après
// rechargement (marqueur persisté par la session).
// Module léger : aucun import, utilisable par le store et les tests.

/** Phase affichable déduite d'un événement journal, ou null si
 *  l'événement ne marque pas une nouvelle étape de travail. */
export function creationPhaseLabel(agent: string, kind: string, text: string): string | null {
  if (kind === 'done' || kind === 'error') return null;
  const t = text.toLowerCase();
  if (agent === 'director' && (kind === 'start' || t.includes('direction artistique'))) {
    return 'Direction artistique…';
  }
  if (agent === 'sound' && kind === 'start') return 'Palette de sons…';
  if (agent === 'digger') return 'Sample pressé et analysé par le digger…';
  if (agent === 'arranger' && kind === 'start') return 'Composition des parties…';
  if (agent === 'critic' && t.includes('tournoi')) return 'Tournoi des candidats (notes)…';
  if (agent === 'critic' && (t.includes('écoute critique') || t.includes('je relance'))) {
    return 'Écoute critique et réparation mesurée…';
  }
  if (agent === 'mix' && kind === 'start') return 'Mix mesuré à l’écoute, piste par piste…';
  if (agent === 'mix' && t.includes('effets réglés automatiquement')) {
    return 'Effets automatiques, puis mix mesuré…';
  }
  if (agent === 'master') return 'Mastering mesuré (rendus du morceau entier)…';
  if (agent === 'producer' && kind === 'start') return 'Préparation du brief…';
  if (kind === 'start') return 'La crew travaille…';
  return null;
}

function elapsedFr(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 ? `${m} min ${String(s % 60).padStart(2, '0')} s` : `${m} min`;
}

/**
 * Phrase d'attente de la bannière pendant une création : phase réelle,
 * temps réel écoulé, et — seulement quand l'attente devient longue —
 * le repère honnête (plusieurs minutes possibles sur appareil lent,
 * navigation libre, reprise dite si l'app est fermée/rechargée).
 * Étape sans nouvel événement depuis longtemps : le dire aussi
 * (rendu/mesure en cours), plutôt qu'un compteur muet qui a l'air figé.
 */
export function creationWaitLine(opts: {
  startedAt: number;
  now: number;
  phase: string;
  lastActivityAt?: number;
}): string {
  const elapsedMs = Math.max(0, opts.now - opts.startedAt);
  const phase = opts.phase || 'Préparation…';
  let line = `Étape en cours : ${phase} · depuis ${elapsedFr(elapsedMs)}`;
  const silentMs = opts.lastActivityAt ? opts.now - opts.lastActivityAt : 0;
  if (silentMs > 45_000) {
    line += ` — étape longue, dernier signe il y a ${elapsedFr(silentMs)} : pas un blocage, Arrêter reste possible.`;
  } else if (elapsedMs > 60_000) {
    line += ' — plusieurs minutes sont possibles sur appareil lent : change d’écran librement ; en cas de fermeture, la reprise sera dite.';
  }
  return line;
}

/** Marqueur persisté avant une création, effacé à sa fin (succès,
 *  échec ou arrêt explicite). Sa présence au boot = création
 *  interrompue par un rechargement/fermeture, jamais un état normal. */
export interface CreationInProgress {
  startedAt: number;
  /** premier lancement : le morceau devait devenir le projet ouvert */
  asCurrent: boolean;
  label: string;
  /** variante de graine déjà comptée : la reprise rejoue la même */
  variant: number;
  /** création manuelle (brief de Lorenzo) : dite, pas rejouée seule */
  manual?: boolean;
  /** anticipation cerveau (brief non persisté) : dite, pas rejouée */
  anticipation?: boolean;
}

export type CreationResumeDecision =
  | { action: 'none' }
  | { action: 'landed' }
  | { action: 'resume'; asCurrent: boolean }
  | { action: 'tell-only'; reason: 'manual' | 'anticipation' | 'paused' };

/**
 * Décision de reprise au boot, pure et testable :
 * - proposition déjà sauvegardée → rien à reprendre (elle s'affiche) ;
 * - morceau déjà atterri dans le projet ouvert avant le reload →
 *   le dire une fois, ne pas recréer (pas de doublon) ;
 * - création autonome interrompue → repartir de la même graine,
 *   en proposition si le projet ouvert n'est plus le défaut intact
 *   (jamais d'écrasement) ;
 * - manuelle/anticipation/crew en pause → le dire une fois, sans
 *   rejouer un brief qu'on n'a pas persisté ni forcer la pause.
 */
export function decideCreationResume(
  marker: CreationInProgress | null | undefined,
  ctx: {
    hasPendingProposal: boolean;
    /** projet ouvert non vide, plus récent que le début de création */
    currentLanded: boolean;
    untouchedDefault: boolean;
    crewAllowed: boolean;
  },
): CreationResumeDecision {
  if (!marker || !Number.isFinite(marker.startedAt) || marker.startedAt <= 0) {
    return { action: 'none' };
  }
  if (ctx.hasPendingProposal) return { action: 'none' };
  if (marker.asCurrent && ctx.currentLanded) return { action: 'landed' };
  if (marker.manual) return { action: 'tell-only', reason: 'manual' };
  if (marker.anticipation) return { action: 'tell-only', reason: 'anticipation' };
  if (!ctx.crewAllowed) return { action: 'tell-only', reason: 'paused' };
  return { action: 'resume', asCurrent: marker.asCurrent && ctx.untouchedDefault };
}
