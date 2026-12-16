// Branchement UI des fournisseurs IA gratuits (vague 2 réglages).
//
// - Candidats = seuls les endpoints vérifiés de WIRED_FREE_ENDPOINTS
//   (Groq, OpenRouter :free, Gemini, Cloudflare), configurés sans
//   secret : modèle, base URL éventuelle, activé ou non. La clé vit
//   dans le coffre système (secret-storage via platform.secretGet/Set)
//   sous `free-provider-<id>`, référencée par keyref://<id> ; sans
//   coffre chiffré elle reste en mémoire de session, jamais en clair
//   dans localStorage. La clé AI Gateway déjà saisie (Groq/OpenRouter)
//   est réutilisée en repli pour ne pas la redemander.
// - Registre de quotas persisté (normalizeFreeQuotaLedger /
//   consumeFreeQuota) : aucun appel sans quota suivi et non expiré,
//   décrément seulement après une réponse cloud réelle.
// - Budget strictement 0 € : runFreeProviderChat refuse tout le reste.

import {
  consumeFreeQuota, runFreeProviderChat,
  WIRED_FREE_ENDPOINTS, type FreeProviderCandidate, type FreeProviderChatResult,
  type FreeQuotaLedgerEntry,
} from '../../integration/free-provider-gateway';
import type { AiSensitivity } from '../../integration/ai-gateway';
import type { FreeProviderPurpose } from '../../unified/freeProviders';
import { FREE_PROVIDERS } from '../../unified/freeProviders';
import { secretGet, secretSet, secretStoreKind } from '../../platform';
import { loadLocalJson, persistLocalJson } from '../../state/storage-alerts';
import {
  FREE_QUOTA_KEY as SHARED_FREE_QUOTA_KEY, loadFreeQuotaLedger, saveFreeQuotaLedger,
} from '../../integration/free-quota-ledger';
export {
  loadFreeProviderPurpose, saveFreeProviderPurpose,
} from '../../integration/free-quota-ledger';

export const FREE_CANDIDATES_KEY = 'beatcrew.free-providers.v1';
export const FREE_QUOTA_KEY = SHARED_FREE_QUOTA_KEY;

export interface FreeCandidateConfig {
  providerId: string;
  model: string;
  baseUrl: string;
  enabled: boolean;
}

export const WIRED_PROVIDER_IDS = Object.keys(WIRED_FREE_ENDPOINTS);

export function providerLabel(providerId: string): string {
  return FREE_PROVIDERS.find((p) => p.id === providerId)?.name ?? providerId;
}

export function defaultCandidateConfigs(): FreeCandidateConfig[] {
  return WIRED_PROVIDER_IDS.map((providerId) => ({
    providerId, model: '', baseUrl: '', enabled: false,
  }));
}

/** Relecture défensive : seuls les fournisseurs branchés, champs bornés. */
export function normalizeCandidateConfigs(raw: unknown): FreeCandidateConfig[] {
  const byId = new Map(defaultCandidateConfigs().map((c) => [c.providerId, c]));
  if (Array.isArray(raw)) {
    for (const item of raw.slice(0, 16)) {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
      const r = item as Record<string, unknown>;
      if (typeof r.providerId !== 'string' || !byId.has(r.providerId)) continue;
      byId.set(r.providerId, {
        providerId: r.providerId,
        model: typeof r.model === 'string' ? r.model.trim().slice(0, 200) : '',
        baseUrl: typeof r.baseUrl === 'string' ? r.baseUrl.trim().slice(0, 512) : '',
        enabled: r.enabled === true,
      });
    }
  }
  return WIRED_PROVIDER_IDS.map((id) => byId.get(id)!);
}

export function loadCandidateConfigs(): FreeCandidateConfig[] {
  return normalizeCandidateConfigs(loadLocalJson(FREE_CANDIDATES_KEY, null, {
    label: 'la configuration des fournisseurs gratuits',
  }));
}

export function saveCandidateConfigs(configs: FreeCandidateConfig[]): boolean {
  return persistLocalJson(FREE_CANDIDATES_KEY, normalizeCandidateConfigs(configs),
    'la configuration des fournisseurs gratuits');
}

export function loadQuotaLedger(): FreeQuotaLedgerEntry[] {
  return loadFreeQuotaLedger();
}

export function saveQuotaLedger(ledger: FreeQuotaLedgerEntry[]): boolean {
  return saveFreeQuotaLedger(ledger);
}

/** Nom du secret coffre pour un fournisseur (jamais la clé elle-même). */
export function freeProviderSecretName(providerId: string): string {
  return `free-provider-${providerId}`;
}

export function keyRefFor(providerId: string): string {
  return `keyref://${providerId}`;
}

// Clés de session quand aucun coffre chiffré n'est disponible : mémoire
// seulement, perdues à la fermeture, et l'UI le dit.
const sessionKeys = new Map<string, string>();

export type KeyStoreOutcome = 'vault' | 'session' | 'erased' | 'vault-failed';

/**
 * Range une clé fournisseur : coffre système si chiffré (ou basic_text
 * avec le consentement déjà donné pour la clé IA), sinon session.
 * Jamais de repli en clair dans localStorage.
 */
export async function storeFreeProviderKey(
  providerId: string,
  key: string,
  clearConsent: boolean,
): Promise<KeyStoreOutcome> {
  const clean = key.trim();
  if (!clean) {
    sessionKeys.delete(providerId);
    if (secretStoreKind() !== 'none') {
      // Effacement VÉRIFIÉ : écriture vide puis relecture du coffre. Si la
      // clé est toujours là (ou le coffre refuse), on le dit au lieu de
      // prétendre « effacée ».
      const ok = await secretSet(freeProviderSecretName(providerId), '');
      const remaining = ok ? await secretGet(freeProviderSecretName(providerId)) : 'inconnu';
      if (!ok || (remaining !== null && remaining !== '')) return 'vault-failed';
    }
    return 'erased';
  }
  const kind = secretStoreKind();
  if (kind === 'secure' || (kind === 'basic' && clearConsent === true)) {
    const ok = await secretSet(freeProviderSecretName(providerId), clean);
    // Readback : le coffre doit relire exactement ce qui vient d'être écrit
    // (allowlist native, écriture atomique) avant d'annoncer « coffre ».
    const readBack = ok ? await secretGet(freeProviderSecretName(providerId)) : null;
    if (ok && readBack === clean) {
      sessionKeys.delete(providerId);
      return 'vault';
    }
    sessionKeys.set(providerId, clean);
    return 'vault-failed';
  }
  sessionKeys.set(providerId, clean);
  return 'session';
}

export function hasSessionFreeProviderKey(providerId: string): boolean {
  return sessionKeys.has(providerId);
}

/**
 * resolveKeyRef pour runFreeProviderChat : keyref://<id> → coffre
 * système, puis clé de session, puis clé AI Gateway existante quand le
 * fournisseur correspond (groq / openrouter). Aucune autre source.
 */
export function makeResolveKeyRef(existingAiKey: { provider: string; key: string }) {
  return async (keyRef: string): Promise<string | null> => {
    const providerId = keyRef.startsWith('keyref://') ? keyRef.slice('keyref://'.length) : '';
    if (!WIRED_PROVIDER_IDS.includes(providerId)) return null;
    if (secretStoreKind() !== 'none') {
      const fromVault = await secretGet(freeProviderSecretName(providerId));
      if (fromVault?.trim()) return fromVault;
    }
    const session = sessionKeys.get(providerId);
    if (session) return session;
    const matchesExisting = (providerId === 'groq' && existingAiKey.provider === 'groq')
      || (providerId === 'openrouter-free' && existingAiKey.provider === 'openrouter');
    return matchesExisting && existingAiKey.key.trim() ? existingAiKey.key : null;
  };
}

/**
 * Candidats prêts pour la passerelle : activés, modèle renseigné,
 * quota suivi dans le registre (quotaLeft lu du registre, jamais
 * deviné). Les exclusions sont listées pour affichage honnête.
 */
export function buildCandidates(
  configs: FreeCandidateConfig[],
  ledger: FreeQuotaLedgerEntry[],
  now = new Date(),
): { candidates: FreeProviderCandidate[]; excluded: Array<{ providerId: string; reason: string }> } {
  const candidates: FreeProviderCandidate[] = [];
  const excluded: Array<{ providerId: string; reason: string }> = [];
  for (const config of configs) {
    if (!config.enabled) continue;
    if (!config.model.trim()) {
      excluded.push({ providerId: config.providerId, reason: 'modèle non renseigné' });
      continue;
    }
    const entry = ledger.find((e) => e.providerId === config.providerId);
    if (!entry) {
      excluded.push({ providerId: config.providerId, reason: 'quota non suivi : renseigne appels restants + date de reset avant tout appel' });
      continue;
    }
    if (Date.parse(entry.resetAt) <= now.getTime()) {
      excluded.push({ providerId: config.providerId, reason: `quota à resynchroniser après reset (${entry.resetAt})` });
      continue;
    }
    if (entry.left <= 0) {
      excluded.push({ providerId: config.providerId, reason: `quota épuisé jusqu’à ${entry.resetAt} : attendre, aucun multi-compte` });
      continue;
    }
    candidates.push({
      providerId: config.providerId,
      model: config.model.trim(),
      keyRef: keyRefFor(config.providerId),
      ...(config.baseUrl.trim() ? { baseUrl: config.baseUrl.trim() } : {}),
      quotaLeft: entry.left,
    });
  }
  return { candidates, excluded };
}

export interface FreeChatOutcome {
  result: FreeProviderChatResult;
  /** Registre après décrément éventuel (à persister par l'appelant). */
  ledger: FreeQuotaLedgerEntry[];
  quotaNote: string;
}

/**
 * Un chat budget 0 € via la passerelle, puis décrément du registre
 * seulement si une réponse cloud réelle est revenue. Les erreurs de
 * la passerelle (FreeProviderError avec tentatives) remontent telles
 * quelles : aucun repli local inventé.
 */
export async function runFreeChatFromSettings(input: {
  configs: FreeCandidateConfig[];
  ledger: FreeQuotaLedgerEntry[];
  prompt: string;
  sensitivity: AiSensitivity;
  consentCloud: boolean;
  purpose: FreeProviderPurpose;
  existingAiKey: { provider: string; key: string };
  fetchFn?: (input: string, init: RequestInit) => Promise<Response>;
  now?: Date;
}): Promise<FreeChatOutcome> {
  const { candidates, excluded } = buildCandidates(input.configs, input.ledger, input.now);
  const result = await runFreeProviderChat({
    candidates,
    messages: [{ role: 'user', content: input.prompt }],
    sensitivity: input.sensitivity,
    consentCloud: input.consentCloud,
    budgetEur: 0,
    purpose: input.purpose,
    resolveKeyRef: makeResolveKeyRef(input.existingAiKey),
    fetchFn: input.fetchFn,
    now: input.now ? () => input.now! : undefined,
  });
  // Les exclusions locales (quota/modèle) font partie du journal honnête.
  result.attempts.unshift(...excluded.map((e) => ({ providerId: e.providerId, ok: false, detail: e.reason })));
  if (result.provenance !== 'cloud') {
    return { result, ledger: input.ledger, quotaNote: 'Aucun quota consommé (réponse locale).' };
  }
  const consumed = consumeFreeQuota(input.ledger, result.providerId, input.now);
  return {
    result,
    ledger: consumed.ledger,
    quotaNote: consumed.allowed
      ? consumed.reason
      : `Réponse reçue mais registre non décrémenté : ${consumed.reason}`,
  };
}
