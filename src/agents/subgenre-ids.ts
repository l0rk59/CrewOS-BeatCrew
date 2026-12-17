// Ids des sous-genres — module LÉGER (budget bundle) : la validation des
// réglages relus au démarrage (state/settings.ts, dans le chunk d'entrée)
// n'a besoin que des ids, pas des grammaires complètes de subgenres.ts
// (~10 Ko, chargé avec les surfaces paresseuses). Ne rien importer ici.
//
// Source de vérité partagée : Subgenre.id est typé SubgenreId (tout id du
// catalogue doit figurer ici, sinon erreur de type) et un test vérifie
// l'égalité exacte avec SUBGENRES (aucun id orphelin dans l'autre sens).

export const SUBGENRE_IDS = [
  'rap-neutre', 'rap-melancolique', 'rap-sombre', 'rap-drill', 'rap-cloud',
  'rap-boombap', 'rap-festif', 'rap-epique',
  'rap-phonk-drift', 'rap-phonk-memphis', 'rap-rage',
  'afro-neutre', 'afro-solaire', 'afro-love', 'afro-amapiano', 'afro-trap',
  'afro-private',
  'club-neutre', 'club-deep', 'club-garage', 'club-liquid', 'club-dark-dnb',
  'club-jersey',
  'latin-neutre', 'latin-romantico', 'latin-perreo', 'latin-sombre',
  'soul-neutre', 'soul-nocturne', 'soul-trap-soul',
  'soul-lofi-neutre', 'soul-lofi-jazzy', 'soul-lofi-pluie',
] as const;

export type SubgenreId = (typeof SUBGENRE_IDS)[number];

export function isSubgenreId(id: string): id is SubgenreId {
  return (SUBGENRE_IDS as readonly string[]).includes(id);
}
