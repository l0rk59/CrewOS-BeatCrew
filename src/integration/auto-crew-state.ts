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
 * - pleine seulement quand une décision attend Lorenzo
 *   (proposition à écouter/garder/jeter, erreur à voir) ;
 * - compacte et discrète quand c'est juste informatif
 *   (idle, pause, en création) ;
 * - fermable partout (croix), mémorisée pour la journée et l'état
 *   concerné : une nouvelle proposition ou une nouvelle erreur
 *   réaffiche la bannière, le même état fermé ne revient pas.
 */
export function autoCrewBannerMode(status: AutoCrewStatus): 'full' | 'compact' {
  return status === 'ready' || status === 'preview' || status === 'current' || status === 'error'
    ? 'full'
    : 'compact';
}

/** Clé de fermeture : jour + état + instance (proposition/erreur). */
export function autoCrewDismissKey(state: AutoCrewState, day: string): string {
  return [day, state.status, state.at ?? '', state.proposalName ?? '', state.message].join('|');
}

export function localDayKey(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
