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
