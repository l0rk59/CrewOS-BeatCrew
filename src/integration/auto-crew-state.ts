// État visible de la crew autonome — module LÉGER (vague 4 bundle) :
// le store d'entrée n'a besoin que de l'état initial ; la logique de
// décision (genres, goût, blueprints monde) vit dans auto-crew.ts,
// chargé avec la session paresseuse. Ne rien importer ici.
export type AutoCrewStatus = 'idle' | 'working' | 'ready' | 'preview' | 'current' | 'off' | 'error';

export interface AutoCrewState {
  status: AutoCrewStatus;
  /** phrase claire affichée à Lorenzo */
  message: string;
  proposalName?: string;
  proposalGenre?: string;
  /** projet à restaurer après une écoute en aperçu (preview) */
  previousName?: string;
  /** epoch ms de la dernière création automatique */
  at?: number;
}

export const AUTO_CREW_IDLE: AutoCrewState = {
  status: 'idle',
  message: 'Crew autonome active : à l’ouverture, les agents créent un morceau complet tout seuls. Tu n’as qu’à écouter.',
};

/**
 * Visibilité de la bannière crew (bug terrain Lorenzo 2026-12-17 :
 * l'encadré « Crew autonome active » ne s'enlevait jamais).
 * - pleine seulement quand un verdict attend Lorenzo
 *   (proposition à écouter/garder/retoucher/jeter) ;
 * - compacte et discrète sinon, erreur comprise (audit vécu
 *   premier lancement : « la crew n'a pas pu créer » en plein
 *   encadré s'empilait sur onboarding + téléchargement + lecteur ;
 *   en ligne compacte, le message, Réessayer et la croix restent) ;
 * - fermable partout (croix), mémorisée pour la journée et l'état
 *   concerné : une nouvelle proposition ou une nouvelle erreur
 *   réaffiche la bannière, le même état fermé ne revient pas.
 */
export function autoCrewBannerMode(status: AutoCrewStatus): 'full' | 'compact' {
  return status === 'ready' || status === 'preview' || status === 'current'
    ? 'full'
    : 'compact';
}

/** Temps écoulé de création, dit honnêtement (audit inf18 : sur
 * machine lente la bannière restait figée plusieurs minutes sans
 * aucun repère — ni pourcentage inventé, juste le temps réel). */
export function creationElapsedLabel(startedAt: number, now: number): string {
  const s = Math.max(0, Math.floor((now - startedAt) / 1000));
  if (s < 5) return '';
  if (s < 60) return ` · depuis ${s} s`;
  const m = Math.floor(s / 60);
  return ` · depuis ${m} min${s % 60 ? ` ${String(s % 60).padStart(2, '0')} s` : ''}`;
}

/** Clé de fermeture : jour + état + instance (proposition/erreur). */
export function autoCrewDismissKey(state: AutoCrewState, day: string): string {
  return [day, state.status, state.at ?? '', state.proposalName ?? '', state.message].join('|');
}

export function localDayKey(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * Sous-texte de la bannière compacte, sans répéter le titre
 * (audit vécu inf16, capture premier lancement : « La crew crée un
 * morceau toute seule… La crew crée un morceau toute seule
 * (libre…) » — le titre et le message disaient la même phrase).
 * Le détail utile (libre/humeur, composition…) reste affiché.
 */
export function autoCrewCompactSub(status: AutoCrewStatus, message: string): string {
  if (status === 'working') {
    return message.replace(/^La crew crée un morceau toute seule\s*/, '');
  }
  return message.replace(/^Crew autonome (?:active|en pause) : /, '');
}

/**
 * Ligne crew de l'accueil Écouter (audit inf17) : pendant une
 * création autonome, la bannière au-dessus du lecteur porte déjà le
 * détail et l'arrêt — cette ligne dit la présence et où suivre le
 * détail, pas une deuxième copie du libellé. Un autre travail
 * (retouche…) n'a pas de bannière : son libellé reste dit ici.
 */
export function homeCrewStatusLine(
  autoWorking: boolean, busy: boolean, busyLabel: string, agentCount: number,
): string {
  if (autoWorking) return `${agentCount} agents à l’œuvre — détail en direct dans Créer.`;
  if (busy) return busyLabel || 'La crew travaille…';
  return `${agentCount} agents au repos — prêts à créer.`;
}
