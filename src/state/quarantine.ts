// Quarantaine des petites données localStorage (goût, réglages, …).
//
// Avant : un JSON corrompu repartait sur les valeurs par défaut en silence,
// et la première sauvegarde suivante écrasait définitivement l'original —
// perte de données sans trace. Maintenant le contenu illisible est copié
// sous une clé de quarantaine bornée (nombre + taille) avant tout reset,
// et la clé d'origine n'est pas effacée par la quarantaine elle-même.

import { defaultLocalStorage as defaultStorage } from '../core/util';
export const QUARANTINE_PREFIX = 'beatcrew.quarantine.';
const MAX_ENTRIES = 5;
const MAX_CHARS = 256 * 1024;

export interface QuarantineStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}


function quarantineKeys(storage: QuarantineStorage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k?.startsWith(QUARANTINE_PREFIX)) keys.push(k);
  }
  return keys.sort(); // le timestamp est dans la clé : tri = chronologique
}

/**
 * Met `raw` (contenu illisible de `originKey`) en quarantaine.
 * `redact` permet de retirer les secrets avant copie (réglages avec clé API).
 * Renvoie true si la copie est réellement stockée.
 */
export function quarantineRaw(
  originKey: string,
  raw: string,
  reason: string,
  redact?: (raw: string) => string,
  storage: QuarantineStorage | null = defaultStorage(),
  now = Date.now(),
): boolean {
  if (!storage) return false;
  try {
    const safe = redact ? redact(raw) : raw;
    const truncated = safe.length > MAX_CHARS;
    const kept = truncated ? `${safe.slice(0, MAX_CHARS)}\n…[tronqué, ${safe.length} caractères au total]` : safe;
    // Déduplication : le même contenu illisible relu à chaque chargement
    // ne doit pas remplir la quarantaine et éjecter les autres traces
    // (la réparation partielle au chargement peut ainsi quarantiner
    // sans spam). Même origine + même contenu conservé = déjà à l'abri.
    for (const existing of quarantineKeys(storage)) {
      try {
        const parsed = JSON.parse(storage.getItem(existing) ?? '{}') as {
          originKey?: string; raw?: string;
        };
        if (parsed.originKey === originKey && parsed.raw === kept) return true;
      } catch { /* entrée illisible : on continue */ }
    }
    const key = `${QUARANTINE_PREFIX}${now}.${originKey}`;
    storage.setItem(key, JSON.stringify({ at: now, originKey, reason, truncated, raw: kept }));
    const keys = quarantineKeys(storage);
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) {
      storage.removeItem(old);
    }
    return true;
  } catch {
    // Quota plein : on ne peut pas garder la copie, mais l'appelant le sait
    // (false) au lieu de croire la donnée à l'abri.
    return false;
  }
}

export function listQuarantine(
  storage: QuarantineStorage | null = defaultStorage(),
): Array<{ key: string; at: number; originKey: string; reason: string }> {
  if (!storage) return [];
  return quarantineKeys(storage).map((key) => {
    try {
      const parsed = JSON.parse(storage.getItem(key) ?? '{}') as {
        at?: number; originKey?: string; reason?: string;
      };
      return { key, at: parsed.at ?? 0, originKey: parsed.originKey ?? '?', reason: parsed.reason ?? '?' };
    } catch {
      return { key, at: 0, originKey: '?', reason: 'Entrée illisible' };
    }
  });
}
