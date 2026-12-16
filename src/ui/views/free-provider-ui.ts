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
//   quota réservé (décrémenté + persisté) dès la tentative d'envoi,
//   réservations sérialisées entre appels parallèles.
// - Budget strictement 0 € : runFreeProviderChat refuse tout le reste.

import {
  consumeFreeQuota, runFreeProviderChat, seedDocumentedQuota, syncQuotaFromHeaders,
  WIRED_FREE_ENDPOINTS, type FreeProviderCandidate, type FreeProviderChatResult,
  type FreeQuotaLedgerEntry,
} from '../../integration/free-provider-gateway';
import type { AiSensitivity } from '../../integration/ai-gateway';
import type { FreeProviderPurpose } from '../../unified/freeProviders';
import { FREE_PROVIDERS } from '../../unified/freeProviders';
import { secretGet, secretSet, secretStoreKind } from '../../platform';
import {
  emitFreeProviderKeyErased, freeProviderIdForGateway, onFreeProviderKeyErased,
} from '../../integration/free-provider-key-events';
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

// Invalidation croisée : un effacement complet CrewOS (aiStore) purge
// aussi la clé de session BeatCrew, sinon elle ressuscite via keyref://.
// Une purge 'vault-only' (décochage consentement basic) la conserve :
// la clé reste en session, comme promis.
onFreeProviderKeyErased((event) => {
  if (event.scope !== 'vault-only') sessionKeys.delete(event.providerId);
});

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
  opts: { scope?: 'full' | 'vault-only' } = {},
): Promise<KeyStoreOutcome> {
  const clean = key.trim();
  if (!clean) {
    const scope = opts.scope ?? 'full';
    if (scope === 'full') sessionKeys.delete(providerId);
    // Invalidation émise SYNCHRONEMENT, avant l'attente du coffre :
    // l'état React CrewOS + le repli clé AI Gateway (abonné dans
    // state/store) sont purgés tout de suite — une nouvelle clé saisie
    // pendant la purge du coffre ne sera pas effacée par un événement
    // tardif, et l'epoch aiStore bloque toute réinjection d'un
    // chargement coffre en cours. En 'vault-only', les abonnés gardent
    // leurs copies de session (seule la copie coffre part).
    emitFreeProviderKeyErased({ providerId, source: 'settings', scope });
    // Effacement du coffre quel que soit le consentement d'écriture
    // (basic_text sans consentement inclus) : sinon résurrection.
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
  if (kind === 'basic') {
    // Clé de session sans consentement basic_text : purger l'ancienne
    // copie coffre, sinon elle ressuscite (et prime) au prochain usage
    // consenti. Échec = vault-failed honnête, session conservée.
    const ok = await secretSet(freeProviderSecretName(providerId), '');
    const remaining = ok ? await secretGet(freeProviderSecretName(providerId)) : 'inconnu';
    if (!ok || (remaining !== null && remaining !== '')) return 'vault-failed';
  }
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
export function makeResolveKeyRef(
  existingAiKey: { provider: string; key: string; baseUrl?: string },
  clearConsent = false,
) {
  return async (keyRef: string): Promise<string | null> => {
    const providerId = keyRef.startsWith('keyref://') ? keyRef.slice('keyref://'.length) : '';
    if (!WIRED_PROVIDER_IDS.includes(providerId)) return null;
    // basic_text sans consentement : ne pas relire le coffre obfusqué
    // (une ancienne copie ne doit pas resservir sans consentement).
    const kind = secretStoreKind();
    if (kind === 'secure' || (kind === 'basic' && clearConsent === true)) {
      const fromVault = await secretGet(freeProviderSecretName(providerId));
      if (fromVault?.trim()) return fromVault;
    }
    const session = sessionKeys.get(providerId);
    if (session) return session;
    // Nommé groq/openrouter, ou custom épinglé sur leur hôte exact.
    const matchesExisting = freeProviderIdForGateway(existingAiKey.provider, existingAiKey.baseUrl) === providerId;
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
): {
  candidates: FreeProviderCandidate[];
  excluded: Array<{ providerId: string; reason: string }>;
  /** Registre après amorçage automatique des quotas documentés. */
  ledger: FreeQuotaLedgerEntry[];
} {
  const candidates: FreeProviderCandidate[] = [];
  const excluded: Array<{ providerId: string; reason: string }> = [];
  let working = ledger;
  for (const config of configs) {
    if (!config.enabled) continue;
    if (!config.model.trim()) {
      excluded.push({ providerId: config.providerId, reason: 'modèle non renseigné' });
      continue;
    }
    // Zéro saisie : quota documenté amorcé automatiquement (Groq,
    // OpenRouter :free…) ; sans quota documenté, refus honnête.
    const seeded = seedDocumentedQuota(working, config.providerId, now);
    if (seeded.seeded) working = seeded.ledger;
    const entry = working.find((e) => e.providerId === config.providerId);
    if (!entry) {
      excluded.push({ providerId: config.providerId, reason: seeded.reason });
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
  return { candidates, excluded, ledger: working };
}

export interface FreeChatOutcome {
  result: FreeProviderChatResult;
  /** Registre après décrément éventuel (à persister par l'appelant). */
  ledger: FreeQuotaLedgerEntry[];
  quotaNote: string;
}

/**
 * Un chat budget 0 € via la passerelle. Le quota de chaque tentative
 * réellement envoyée est réservé avant l'envoi (décrémenté, persisté
 * dans le registre partagé et reflété dans le tableau de l'appelant,
 * même si la passerelle échoue ensuite) ; les réservations sont
 * sérialisées pour que deux envois parallèles avec un seul appel
 * restant ne partent pas tous les deux. Les erreurs de la passerelle
 * (FreeProviderError avec tentatives) remontent telles quelles : aucun
 * repli local inventé.
 */
/** File de réservation quota des envois depuis les réglages. */
let settingsReservationQueue: Promise<unknown> = Promise.resolve();

export async function runFreeChatFromSettings(input: {
  configs: FreeCandidateConfig[];
  ledger: FreeQuotaLedgerEntry[];
  prompt: string;
  sensitivity: AiSensitivity;
  consentCloud: boolean;
  purpose: FreeProviderPurpose;
  existingAiKey: { provider: string; key: string; baseUrl?: string };
  /** Consentement basic_text (lecture coffre obfusqué). */
  clearConsent?: boolean;
  fetchFn?: (input: string, init: RequestInit) => Promise<Response>;
  now?: Date;
}): Promise<FreeChatOutcome> {
  const built = buildCandidates(input.configs, input.ledger, input.now);
  const { candidates, excluded } = built;
  if (built.ledger !== input.ledger) {
    input.ledger.splice(0, input.ledger.length, ...built.ledger);
    saveFreeQuotaLedger(built.ledger);
  }
  let workingLedger = input.ledger;
  const quotaNotes: string[] = [];
  const reserveQuota = (providerId: string): Promise<boolean> => {
    const run = (): boolean => {
      // Base fraîche : registre partagé s'il connaît ce fournisseur
      // (une réservation parallèle y est déjà persistée), sinon le
      // tableau de l'appelant, muté en place à chaque réservation.
      const shared = loadFreeQuotaLedger();
      const base = shared.some((e) => e.providerId === providerId) ? shared : input.ledger;
      const consumed = consumeFreeQuota(base, providerId, input.now);
      if (!consumed.allowed) {
        quotaNotes.push(consumed.reason);
        return false;
      }
      // Persisté dès la tentative : si le stockage existe mais refuse,
      // la réservation n'est pas sûre inter-onglet → aucun envoi.
      if (!saveFreeQuotaLedger(consumed.ledger) && typeof localStorage !== 'undefined') {
        quotaNotes.push(`quota ${providerId} : réservation non persistable (stockage plein/indisponible), aucun envoi`);
        return false;
      }
      workingLedger = consumed.ledger;
      input.ledger.splice(0, input.ledger.length, ...consumed.ledger);
      quotaNotes.push(consumed.reason);
      return true;
    };
    const queued = settingsReservationQueue.then(run, run);
    settingsReservationQueue = queued.then(() => undefined, () => undefined);
    return queued;
  };
  const result = await runFreeProviderChat({
    candidates,
    messages: [{ role: 'user', content: input.prompt }],
    sensitivity: input.sensitivity,
    consentCloud: input.consentCloud,
    budgetEur: 0,
    purpose: input.purpose,
    resolveKeyRef: makeResolveKeyRef(input.existingAiKey, input.clearConsent === true),
    fetchFn: input.fetchFn,
    now: input.now ? () => input.now! : undefined,
    reserveQuota,
    onRateLimit: (providerId, info) => {
      const synced = syncQuotaFromHeaders(workingLedger, providerId, info, input.now);
      if (synced.synced) {
        workingLedger = synced.ledger;
        input.ledger.splice(0, input.ledger.length, ...synced.ledger);
        saveFreeQuotaLedger(synced.ledger);
        quotaNotes.push(synced.reason);
      }
    },
  });
  // Les exclusions locales (quota/modèle) font partie du journal honnête.
  result.attempts.unshift(...excluded.map((e) => ({ providerId: e.providerId, ok: false, detail: e.reason })));
  if (!result.attempts.some((a) => a.sent)) {
    return { result, ledger: workingLedger, quotaNote: 'Aucun quota consommé (aucune tentative envoyée).' };
  }
  return {
    result,
    ledger: workingLedger,
    quotaNote: quotaNotes.join(' · ') || 'Quota réservé dès la tentative.',
  };
}
