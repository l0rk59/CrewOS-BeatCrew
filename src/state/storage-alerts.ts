// Alertes de stockage partagées (vague 2 UI) : plus aucun échec
// localStorage avalé en silence dans les vues StudioOS / Mixer / CrewOS
// ni dans aiStore. Un seul helper : écriture/lecture bornées, JSON
// corrompu mis en quarantaine (voir quarantine.ts) avant reset, et
// alerte visible via le handler enregistré par la coquille unifiée
// (toast + notice). Sans handler (tests, démarrage), l'alerte part en
// console.warn — jamais nulle part.

import { quarantineRaw, type QuarantineStorage } from './quarantine';

export type StorageAlertHandler = (message: string) => void;

let handler: StorageAlertHandler | null = null;
const lastAlertAt = new Map<string, number>();
const DEDUPE_MS = 10_000;

/** La coquille unifiée branche ici toast + notice. null = désinscrire. */
export function setStorageAlertHandler(fn: StorageAlertHandler | null): void {
  handler = fn;
}

/**
 * Signale un échec de stockage, dédupliqué par libellé sur 10 s pour ne
 * pas noyer l'écran quand un slider sauvegarde à chaque frappe.
 */
export function reportStorageFailure(label: string, detail?: string, now = Date.now()): void {
  const message = `Stockage local : ${label} n’a pas pu être sauvegardé (quota plein ou stockage indisponible). `
    + `La valeur reste en mémoire pour cette session.${detail ? ` ${detail}` : ''}`;
  if (now - (lastAlertAt.get(label) ?? -Infinity) < DEDUPE_MS) return;
  lastAlertAt.set(label, now);
  if (handler) handler(message);
  else console.warn(message);
}

/** Pour les tests : oublie la déduplication. */
export function resetStorageAlertDedupe(): void {
  lastAlertAt.clear();
}

function defaultStorage(): QuarantineStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Écrit une valeur texte ; renvoie false + alerte si le quota refuse.
 * `storage` injectable pour les tests.
 */
export function persistLocal(
  key: string,
  value: string,
  label: string,
  storage: QuarantineStorage | null = defaultStorage(),
): boolean {
  if (!storage) {
    reportStorageFailure(label, 'Aucun stockage local sur cet appareil.');
    return false;
  }
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    reportStorageFailure(label);
    return false;
  }
}

/** Sérialise puis persiste ; un échec de sérialisation alerte aussi. */
export function persistLocalJson(
  key: string,
  value: unknown,
  label: string,
  storage: QuarantineStorage | null = defaultStorage(),
): boolean {
  let text: string;
  try {
    text = JSON.stringify(value);
  } catch {
    reportStorageFailure(label, 'Donnée non sérialisable.');
    return false;
  }
  return persistLocal(key, text, label, storage);
}

/** Retire une clé ; échec = alerte, jamais silencieux. */
export function removeLocal(
  key: string,
  label: string,
  storage: QuarantineStorage | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch {
    reportStorageFailure(label);
    return false;
  }
}

export interface LoadLocalOptions {
  /** Libellé humain pour l'alerte (« l’état autonome », …). */
  label: string;
  /**
   * false : ne jamais copier le contenu en quarantaine (clés API :
   * la copie dupliquerait un secret). L'alerte dit alors honnêtement
   * que l'original illisible n'est pas conservé.
   */
  quarantine?: boolean;
  /** Expurge les secrets avant copie en quarantaine. */
  redact?: (raw: string) => string;
  storage?: QuarantineStorage | null;
}

/**
 * Lit et parse un JSON local. Absent → fallback sans bruit. Corrompu →
 * quarantaine (sauf secrets) + alerte + fallback : le prochain
 * enregistrement n'écrase plus l'original sans trace.
 */
export function loadLocalJson<T>(key: string, fallback: T, opts: LoadLocalOptions): T {
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  if (!storage) return fallback;
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    reportStorageFailure(opts.label, 'Lecture impossible sur cet appareil.');
    return fallback;
  }
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    if (opts.quarantine === false) {
      reportStorageFailure(opts.label, 'Contenu illisible écarté sans copie (il peut contenir des secrets).');
    } else {
      const kept = quarantineRaw(key, raw, `${opts.label} illisible (JSON corrompu), reparti sur les valeurs par défaut.`, opts.redact, storage);
      reportStorageFailure(
        opts.label,
        kept
          ? 'Contenu illisible mis en quarantaine avant repartir sur les valeurs par défaut.'
          : 'Contenu illisible, et la quarantaine a échoué (quota) : copie de secours impossible.',
      );
    }
    return fallback;
  }
}

/** Lit une valeur texte brute ; échec de lecture = alerte + fallback. */
export function loadLocalText(
  key: string,
  fallback: string,
  label: string,
  storage: QuarantineStorage | null = defaultStorage(),
): string {
  if (!storage) return fallback;
  try {
    return storage.getItem(key) ?? fallback;
  } catch {
    reportStorageFailure(label, 'Lecture impossible sur cet appareil.');
    return fallback;
  }
}
