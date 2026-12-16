// Registre de quotas + usage (purpose) des fournisseurs IA gratuits :
// UNE seule source partagée par les réglages BeatCrew, AgentHub,
// SampleVault (crewos/core/ai.ts) et l'assistant CrewOSView. Avant, seul
// l'écran Réglages suivait le quota ; les autres chemins appelaient le
// cloud gratuit sans quota suivi ni décrément. Ici : aucun appel cloud
// gratuit sans entrée de registre non expirée, quota RÉSERVÉ (décrémenté
// et persisté) dès la tentative d'envoi — pas après le succès — et
// réservations sérialisées pour que deux appels parallèles avec un seul
// appel restant ne partent pas tous les deux. Purpose persisté au même
// endroit pour tous.

import {
  consumeFreeQuota, normalizeFreeQuotaLedger, seedDocumentedQuota,
  syncQuotaFromHeaders, type FreeQuotaLedgerEntry,
} from './free-provider-gateway';
import type { AiRateLimitInfo } from './ai-gateway';
import type { FreeProviderPurpose } from '../unified/freeProviders';
import { loadLocalJson, loadLocalText, persistLocal, persistLocalJson } from '../state/storage-alerts';

export const FREE_QUOTA_KEY = 'beatcrew.free-quota-ledger.v1';
export const FREE_PURPOSE_KEY = 'beatcrew.free-provider-purpose.v1';
const LEDGER_LABEL = 'le registre de quotas gratuits partagé';

export function loadFreeQuotaLedger(): FreeQuotaLedgerEntry[] {
  return normalizeFreeQuotaLedger(loadLocalJson(FREE_QUOTA_KEY, null, { label: LEDGER_LABEL }));
}

export function saveFreeQuotaLedger(ledger: FreeQuotaLedgerEntry[]): boolean {
  return persistLocalJson(FREE_QUOTA_KEY, normalizeFreeQuotaLedger(ledger), LEDGER_LABEL);
}

export interface FreeQuotaCheck {
  allowed: boolean;
  /** Appels restants suivis (undefined = non suivi). */
  left?: number;
  reason: string;
}

/** Quota suivi et non expiré ? Fail-closed : inconnu = refusé. */
export function checkFreeQuota(
  ledger: FreeQuotaLedgerEntry[], providerId: string, now = new Date(),
): FreeQuotaCheck {
  const entry = ledger.find((e) => e.providerId === providerId);
  if (!entry) {
    return {
      allowed: false,
      reason: `quota ${providerId} non suivi : renseigne appels restants + date de reset dans Réglages › Fournisseurs gratuits avant tout appel`,
    };
  }
  if (Date.parse(entry.resetAt) <= now.getTime()) {
    return {
      allowed: false, left: entry.left,
      reason: `quota ${providerId} à resynchroniser après reset (${entry.resetAt}) : aucun appel deviné`,
    };
  }
  if (entry.left <= 0) {
    return {
      allowed: false, left: 0,
      reason: `quota ${providerId} épuisé jusqu’à ${entry.resetAt} : attendre, aucun multi-compte`,
    };
  }
  return { allowed: true, left: entry.left, reason: `quota ${providerId} suivi : ${entry.left} appel(s) restant(s) avant ${entry.resetAt}` };
}

/**
 * Décrémente le registre partagé après une réponse cloud réelle et le
 * persiste. Renvoie la note honnête à afficher en provenance.
 * Chemin historique : les appels passent désormais par
 * reserveSharedFreeQuota (dès la tentative) ; conservé pour compatibilité.
 */
export function consumeSharedFreeQuota(providerId: string, now = new Date()): string {
  const consumed = consumeFreeQuota(loadFreeQuotaLedger(), providerId, now);
  if (!consumed.allowed) {
    return `Réponse reçue mais registre partagé non décrémenté : ${consumed.reason}`;
  }
  saveFreeQuotaLedger(consumed.ledger);
  return consumed.reason;
}

export interface FreeQuotaReservation {
  allowed: boolean;
  /** Appels restants après réservation (si autorisée). */
  left?: number;
  reason: string;
}

/** File de réservation intra-onglet : une seule à la fois, dans l'ordre. */
let reservationQueue: Promise<unknown> = Promise.resolve();

/**
 * Réserve un appel du quota partagé DÈS la tentative : lecture, contrôle,
 * décrément et persistance sérialisés (file intra-onglet + Web Lock
 * inter-onglet quand disponible, relecture du registre sous verrou).
 * Deux appels parallèles avec left=1 : le premier réserve, le second est
 * refusé avant tout envoi. Une tentative envoyée puis échouée (429, 5xx…)
 * garde son quota consommé : le fournisseur l'a comptée.
 */
export function reserveSharedFreeQuota(providerId: string, now = new Date()): Promise<FreeQuotaReservation> {
  const run = async (): Promise<FreeQuotaReservation> => {
    const locks = typeof navigator !== 'undefined'
      ? (navigator as { locks?: { request: <T>(name: string, cb: () => Promise<T>) => Promise<T> } }).locks
      : undefined;
    const reserve = (): FreeQuotaReservation => {
      const consumed = consumeFreeQuota(loadFreeQuotaLedger(), providerId, now);
      if (!consumed.allowed) return { allowed: false, reason: consumed.reason };
      if (!saveFreeQuotaLedger(consumed.ledger)) {
        return {
          allowed: false,
          reason: `quota ${providerId} : réservation non persistable (stockage plein/indisponible), aucun envoi`,
        };
      }
      const left = consumed.ledger.find((e) => e.providerId === providerId)?.left;
      return { allowed: true, left, reason: consumed.reason };
    };
    return locks?.request ? locks.request('beatcrew-free-quota', async () => reserve()) : reserve();
  };
  const result = reservationQueue.then(run, run);
  reservationQueue = result.then(() => undefined, () => undefined);
  return result;
}

const PURPOSES: FreeProviderPurpose[] = ['prototype', 'production', 'commercial'];

/** Usage déclaré partagé (prototype par défaut, fail-closed). */
export function loadFreeProviderPurpose(): FreeProviderPurpose {
  const raw = loadLocalText(FREE_PURPOSE_KEY, '', 'l’usage déclaré des fournisseurs gratuits');
  return PURPOSES.includes(raw as FreeProviderPurpose)
    ? (raw as FreeProviderPurpose) : 'prototype';
}

export function saveFreeProviderPurpose(purpose: FreeProviderPurpose): boolean {
  return persistLocal(FREE_PURPOSE_KEY, purpose, 'l’usage déclaré des fournisseurs gratuits');
}


/**
 * Zéro saisie : amorce le quota documenté dans le registre partagé si
 * absent/expiré, puis contrôle. Sans quota documenté, le refus honnête
 * de checkFreeQuota s'applique (synchronisation manuelle/en-têtes).
 */
export function ensureDocumentedQuota(providerId: string, now = new Date()): FreeQuotaCheck {
  const seeded = seedDocumentedQuota(loadFreeQuotaLedger(), providerId, now);
  if (seeded.seeded) saveFreeQuotaLedger(seeded.ledger);
  const check = checkFreeQuota(seeded.ledger, providerId, now);
  return seeded.seeded ? { ...check, reason: `${seeded.reason} · ${check.reason}` } : check;
}

/** Synchronise le registre partagé depuis les en-têtes rate-limit réels. */
export function syncSharedQuotaFromHeaders(providerId: string, info: AiRateLimitInfo, now = new Date()): string {
  const synced = syncQuotaFromHeaders(loadFreeQuotaLedger(), providerId, info, now);
  if (synced.synced) saveFreeQuotaLedger(synced.ledger);
  return synced.reason;
}
