// Registre de quotas + usage (purpose) des fournisseurs IA gratuits :
// UNE seule source partagée par les réglages BeatCrew, AgentHub,
// SampleVault (crewos/core/ai.ts) et l'assistant CrewOSView. Avant, seul
// l'écran Réglages suivait le quota ; les autres chemins appelaient le
// cloud gratuit sans quota suivi ni décrément. Ici : aucun appel cloud
// gratuit sans entrée de registre non expirée, décrément seulement après
// une réponse cloud réelle, purpose persisté au même endroit pour tous.

import {
  consumeFreeQuota, normalizeFreeQuotaLedger, type FreeQuotaLedgerEntry,
} from './free-provider-gateway';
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
 */
export function consumeSharedFreeQuota(providerId: string, now = new Date()): string {
  const consumed = consumeFreeQuota(loadFreeQuotaLedger(), providerId, now);
  if (!consumed.allowed) {
    return `Réponse reçue mais registre partagé non décrémenté : ${consumed.reason}`;
  }
  saveFreeQuotaLedger(consumed.ledger);
  return consumed.reason;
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
