// État visible de la radio personnelle — module LÉGER (budget bundle) :
// le store d'entrée n'a besoin que de l'état initial ; la logique de
// choix (catalogue genres/humeurs, goût) vit dans radio.ts, chargé
// avec la session paresseuse. Ne rien importer ici : un import statique
// depuis le store ramènerait genres.ts (~27 Ko) dans le premier écran.

export type RadioStatus = 'off' | 'generating' | 'playing' | 'error';

export interface RadioState {
  status: RadioStatus;
  mood: string;
  message: string;
  currentName?: string;
  currentGenre?: string;
  /** morceau suivant déjà pré-généré pendant l'écoute, s'il existe */
  nextName?: string;
  playedCount: number;
  keptCount: number;
}

export const RADIO_OFF: RadioState = {
  status: 'off', mood: 'chill',
  message: 'Radio éteinte : choisis une humeur, la crew enchaîne les morceaux toute seule.',
  playedCount: 0, keptCount: 0,
};
