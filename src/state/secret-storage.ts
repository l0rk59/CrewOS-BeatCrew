// Où la clé API a le droit d'être gardée, et comment ses écritures sont
// sérialisées (audit S4). Logique pure, sans plateforme : settings.ts et
// platform.ts l'appliquent, les tests la vérifient directement.
//
// Trois coffres possibles sur l'appareil :
// - 'secure' : chiffrement par le système (DPAPI, Keychain, libsecret,
//   Keystore Android) ;
// - 'basic'  : Linux sans trousseau, Electron retombe sur le backend
//   basic_text — une simple obfuscation, pas un chiffrement ;
// - 'none'   : aucun coffre (navigateur web) : le seul stockage possible
//   est le localStorage, en clair.
//
// Règle : hors coffre 'secure', rien n'est persisté sans le consentement
// explicite de l'utilisateur (réglage clearKeyConsent, coché dans les
// réglages après l'avertissement). Sans consentement, la clé vit en mémoire
// pour la session seulement. Et jamais de dégradation silencieuse : si le
// coffre échoue, on le dit, on ne rebascule pas en clair.

export type SecretStoreKind = 'secure' | 'basic' | 'none';

export type KeyStoragePlan =
  /** chiffrée par le système */
  | 'vault'
  /** obfusquée par basic_text, avec consentement explicite */
  | 'basic-vault'
  /** en clair dans le localStorage, avec consentement explicite */
  | 'clear'
  /** pas persistée : mémoire de session seulement */
  | 'memory-only'
  /** pas de clé : effacer partout où elle a pu être gardée */
  | 'erase';

export function planKeyStorage(kind: SecretStoreKind, apiKey: string, clearConsent: boolean): KeyStoragePlan {
  if (!apiKey) return 'erase';
  if (kind === 'secure') return 'vault';
  if (!clearConsent) return 'memory-only';
  return kind === 'basic' ? 'basic-vault' : 'clear';
}

/** Ce que l'écran des réglages doit dire à propos du stockage de la clé. */
export type KeyStorageWarning =
  /** coffre système : rien à signaler */
  | 'secure'
  /** pas de coffre, pas encore de clé : avertir avant la saisie */
  | 'clear-available'
  /** pas de coffre, clé saisie sans consentement : elle n'est pas gardée */
  | 'clear-consent-needed'
  /** pas de coffre, clé gardée en clair avec consentement */
  | 'clear-stored'
  /** obfuscation basic_text, pas encore de clé */
  | 'basic-available'
  /** obfuscation basic_text, clé saisie sans consentement */
  | 'basic-consent-needed'
  /** obfuscation basic_text, clé gardée avec consentement */
  | 'basic-stored';

export function keyStorageWarning(kind: SecretStoreKind, apiKey: string, clearConsent: boolean): KeyStorageWarning {
  if (kind === 'secure') return 'secure';
  const base = kind === 'basic' ? 'basic' : 'clear';
  if (!apiKey) return `${base}-available`;
  return clearConsent ? `${base}-stored` : `${base}-consent-needed`;
}

export interface SerializedWriter<T> {
  /**
   * Demande l'écriture d'une valeur. Les demandes rapprochées sont
   * regroupées (debounce) : seule la dernière valeur part, et toutes les
   * promesses en attente se règlent avec le résultat de l'écriture réelle.
   * `immediate` court-circuite le debounce (effacement d'une clé : ne pas
   * la laisser survivre à une fermeture d'app dans la fenêtre de debounce).
   * Les écritures ne se recouvrent jamais : une valeur plus ancienne ne
   * peut pas ressusciter après une plus récente.
   */
  write(value: T, opts?: { immediate?: boolean }): Promise<boolean>;
  /** Force l'écriture en attente, s'il y en a une, et attend la fin. */
  flush(): Promise<void>;
}

export function createSerializedWriter<T>(
  save: (value: T) => Promise<boolean>,
  delayMs = 400,
): SerializedWriter<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: { value: T; waiters: Array<(ok: boolean) => void> } | null = null;
  let inFlight: Promise<void> | null = null;

  const run = async (): Promise<void> => {
    while (pending) {
      const current = pending;
      pending = null;
      const ok = await save(current.value).catch(() => false);
      for (const resolve of current.waiters) resolve(ok);
    }
  };

  const start = (): void => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!pending || inFlight) return;
    inFlight = run().finally(() => {
      inFlight = null;
      // une valeur arrivée pendant l'écriture attend son tour, sans délai
      // supplémentaire : elle est déjà la plus récente connue
      if (pending) start();
    });
  };

  return {
    write(value, opts) {
      return new Promise<boolean>((resolve) => {
        if (pending) {
          pending.value = value;
          pending.waiters.push(resolve);
        } else {
          pending = { value, waiters: [resolve] };
        }
        if (opts?.immediate) {
          start();
        } else if (!inFlight) {
          if (timer) clearTimeout(timer);
          timer = setTimeout(start, delayMs);
        }
        // si une écriture est en cours, start() enchaînera à sa fin
      });
    },
    async flush() {
      start();
      while (inFlight) await inFlight;
    },
  };
}
