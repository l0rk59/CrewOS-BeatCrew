// Les données entraînées (grooves de batteurs, progressions de chansons,
// références de mix : voir trained/*.json pour les sources et licences)
// pèsent environ 190 Ko. Elles ne servent qu'aux agents locaux, donc elles
// sont chargées en import() dynamique au premier usage (premier
// produceBeat / reviseBeat, premier appel de la crew Claude, ou l'écran
// des crédits) plutôt que dans le chunk d'entrée : l'app démarre sans les
// parser, et les chunks restent des fichiers locaux de dist/, chargeables
// hors ligne sur Android (Capacitor) comme en file:// (Electron).
//
// Les consommateurs (groove.ts, learned.ts, references.ts, ear.ts) lisent
// les données de façon synchrone via trainedData() : tout point d'entrée
// asynchrone doit donc attendre ensureTrainedData() avant de composer.
// Le chargement ne consomme aucun tirage aléatoire : le déterminisme des
// beats (même graine, même beat) est inchangé.

export interface TrainedData {
  grooves: unknown;
  progressions: unknown;
  references: unknown;
}

let loaded: TrainedData | null = null;
let loading: Promise<void> | null = null;

/** Charge les trois JSON entraînés, une seule fois ; les appels suivants sont immédiats. */
export function ensureTrainedData(): Promise<void> {
  if (loaded) return Promise.resolve();
  loading ??= (async () => {
    const [grooves, progressions, references] = await Promise.all([
      import('./trained/grooves.json'),
      import('./trained/progressions.json'),
      import('./trained/references.json'),
    ]);
    loaded = { grooves: grooves.default, progressions: progressions.default, references: references.default };
  })().catch((e: unknown) => {
    // un échec de chargement (fichier local illisible) ne doit pas condamner
    // les tentatives suivantes
    loading = null;
    throw e;
  });
  return loading;
}

/** Les données entraînées, une fois chargées ; lève si ensureTrainedData() n'a pas été attendu. */
export function trainedData(): TrainedData {
  if (!loaded) throw new Error('Données entraînées non chargées : attendre ensureTrainedData() avant de lancer les agents locaux.');
  return loaded;
}
