/**
 * Registre de provenance des datasets embarqués — source unique, testée
 * contre les JSON réels (datasetProvenance.test.ts) pour empêcher la dérive.
 *
 * Point dur : les progressions viennent de Chordonomicon (CC BY-NC 4.0) et
 * les références de mix de productions CC majoritairement NC/ND. Seules des
 * statistiques agrégées sont embarquées (aucun audio, aucune progression
 * d'une chanson donnée), mais l'usage commercial de statistiques dérivées
 * de données NC n'est pas tranché par ce code : le gate ci-dessous bloque
 * le « tout est libre » et exige une validation juridique/attribution avant
 * release monétisée. Ce n'est pas un avis juridique.
 */
export interface DatasetProvenance {
  id: string;
  name: string;
  licence: string;
  /** Ce qui est réellement embarqué dans l'app. */
  embedded: string;
  attribution: string;
  commercial: 'oui' | 'non' | 'a-valider';
  note: string;
}

export const DATASET_PROVENANCE: DatasetProvenance[] = [
  {
    id: 'grooves',
    name: 'Groove MIDI Dataset v1.0.0, Magenta (Google LLC)',
    licence: 'CC BY 4.0',
    embedded: 'Statistiques de placement/nuances/fills par famille (grooves.json), aucun enregistrement.',
    attribution: 'J. Gillick, A. Roberts, J. Engel, M. Gorman, P. Bamman, « Learning to Groove with Inverse Sequence Transformations », ICML 2019 — attribution CC BY requise dans les crédits.',
    commercial: 'oui',
    note: 'Commercial autorisé sous CC BY 4.0 avec attribution conservée.',
  },
  {
    id: 'progressions',
    name: 'Chordonomicon (Kantarelis et al., 2024, arXiv:2410.22046)',
    licence: 'CC BY-NC 4.0',
    embedded: 'Comptages de phrases d’accords et transitions par style (progressions.json) ; aucune chanson ni progression d’une chanson donnée.',
    attribution: 'Attribution requise ; extraction par fouille de textes/données (directive UE 2019/790, art. 4) déclarée dans le JSON.',
    commercial: 'a-valider',
    note: 'NC : ne pas présenter comme libre commercial. Valider juridiquement l’usage de statistiques agrégées dérivées avant release monétisée, ou désactiver ces données pour le commercial.',
  },
  {
    id: 'references',
    name: 'Productions Creative Commons Internet Archive (netlabels), mesurées par l’oreille de l’équipe',
    licence: 'CC mixtes, majoritairement NC et/ou ND (voir training/CORPUS.md, 268 morceaux)',
    embedded: 'Mesures agrégées par style (tempo, dynamique, largeur, courbe tonale) ; aucun audio, aucune note.',
    attribution: 'Liste complète des artistes/titres/licences dans training/CORPUS.md ; remercier/créditer selon licence.',
    commercial: 'a-valider',
    note: 'ND/NC majoritaires : statistiques de mesures seulement, mais validation juridique recommandée avant de revendiquer un usage commercial des références.',
  },
  {
    id: 'world-blueprints',
    name: 'Blueprints musique du monde CrewOS/BeatCrew',
    licence: 'Paramètres originaux du projet (systèmes musicaux génériques)',
    embedded: 'Échelles en cents, cycles, progressions génériques, palettes — aucun sample, aucun thème protégé.',
    attribution: 'Culture/contexte et garde-fous portés par chaque blueprint (sources/avoid).',
    commercial: 'oui',
    note: 'Répertoires sacrés/restreints exclus sans autorisation ; traditions distinctes séparées.',
  },
];

export const DATASET_GATE_DISCLAIMER =
  'Ce gate est un garde-fou produit, pas un avis juridique : il bloque la revendication « libre commercial » tant que les sources NC/ND n’ont pas été validées juridiquement ou désactivées pour l’usage commercial.';

export interface DatasetCommercialGate {
  /** true seulement si la revendication commerciale est permise par ce gate. */
  ok: boolean;
  /** Alias explicite de `ok` pour les écrans release. */
  commercialClaimAllowed: boolean;
  blockers: string[];
  warnings: string[];
  attributions: string[];
  /** Datasets NC/ND restant à valider/désactiver pour cette release. */
  pendingDatasetIds: string[];
  disclaimer: string;
}

/**
 * Gate release commerciale. `resolvedDatasetIds` = datasets NC/ND que
 * l'utilisateur déclare avoir fait valider juridiquement ou désactivés
 * pour le commercial (déclaration tracée dans la release, pas vérifiée
 * par le code). Sans résolution complète, la revendication commerciale
 * est bloquée et l'avertissement doit être affiché tel quel.
 */
export function datasetCommercialGate(
  commercialRelease: boolean,
  opts: { resolvedDatasetIds?: Iterable<string> } = {},
): DatasetCommercialGate {
  const attributions = DATASET_PROVENANCE.map((d) => `${d.name} — ${d.licence}. ${d.attribution}`);
  if (!commercialRelease) {
    return {
      ok: true, commercialClaimAllowed: true, blockers: [],
      warnings: ['Usage non commercial : attributions à conserver quand même.'],
      attributions, pendingDatasetIds: [], disclaimer: DATASET_GATE_DISCLAIMER,
    };
  }
  const resolved = new Set(opts.resolvedDatasetIds ?? []);
  const pending = DATASET_PROVENANCE.filter(
    (d) => d.commercial !== 'oui' && !resolved.has(d.id),
  );
  const blockers = pending.map(
    (d) => `${d.name} (${d.licence}) : validation juridique ou désactivation requise avant release monétisée — revendication « libre commercial » bloquée.`,
  );
  return {
    // Pas un blocage absolu du produit, mais un blocage de la revendication
    // « libre commercial » : l'appelant doit valider ou désactiver.
    ok: pending.length === 0,
    commercialClaimAllowed: pending.length === 0,
    blockers,
    warnings: [
      'Release commerciale/monétisée : des statistiques dérivées de sources NC/ND sont embarquées (progressions CC BY-NC, références de mix majoritairement NC/ND).',
      'Attributions CC BY à publier dans les crédits de la release.',
      ...(pending.length === 0
        ? ['Sources NC/ND déclarées validées ou désactivées pour cette release : déclaration de l’utilisateur, non vérifiée par l’app.']
        : []),
    ],
    attributions,
    pendingDatasetIds: pending.map((d) => d.id),
    disclaimer: DATASET_GATE_DISCLAIMER,
  };
}
