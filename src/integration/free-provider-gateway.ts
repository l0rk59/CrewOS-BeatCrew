// Branchement réel des fournisseurs IA gratuits (freeProviders) sur
// l'AI Gateway : budget strictement 0 €, clés uniquement via le coffre
// (keyref:// résolu par l'appelant, jamais stocké ni journalisé ici),
// sensible = local, fallback entre fournisseurs DISTINCTS (jamais de
// multi-comptes ni de contournement de quota), licences/quotas vérifiés
// avant l'appel, et distillation locale du résultat avec provenance.
//
// Seuls les endpoints OpenAI-compatibles déjà vérifiés dans le dépôt sont
// branchés (Groq, OpenRouter :free, Gemini, Cloudflare). Les autres
// fournisseurs de la matrice restent routables en théorie mais refusés ici
// tant qu'aucun endpoint vérifié n'est configuré : repli local honnête
// plutôt qu'une URL devinée où partirait une clé.

import {
  aiChat,
  AiGatewayError,
  normalizeAiBaseUrl,
  routeAiTask,
  type AiChatMessage,
  type AiGatewayConfig,
  type AiProviderId,
  type AiSensitivity,
} from './ai-gateway';
import {
  FREE_PROVIDERS,
  routeFreeProvider,
  type FreeProviderPurpose,
} from '../unified/freeProviders';
import { sanitizeImportedText } from '../unified/trustGuards';

interface WiredEndpoint {
  gatewayProvider: AiProviderId;
  /** Hôte exact attendu : la clé ne part jamais vers un autre hôte. */
  host: string;
  defaultBaseUrl: string;
  /** true : l'utilisateur doit fournir la base URL (ex. account id Cloudflare). */
  requiresUserBaseUrl?: boolean;
}

export const WIRED_FREE_ENDPOINTS: Record<string, WiredEndpoint> = {
  groq: { gatewayProvider: 'groq', host: 'api.groq.com', defaultBaseUrl: 'https://api.groq.com/openai/v1' },
  'openrouter-free': { gatewayProvider: 'openrouter', host: 'openrouter.ai', defaultBaseUrl: 'https://openrouter.ai/api/v1' },
  gemini: { gatewayProvider: 'custom', host: 'generativelanguage.googleapis.com', defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  cloudflare: { gatewayProvider: 'custom', host: 'api.cloudflare.com', defaultBaseUrl: '', requiresUserBaseUrl: true },
};

export interface FreeProviderCandidate {
  providerId: string;
  model: string;
  /** Référence coffre, jamais la clé : keyref://groq */
  keyRef: string;
  baseUrl?: string;
  quotaLeft?: number;
}

export interface FreeProviderAttempt {
  providerId: string;
  ok: boolean;
  /** Raison courte, sans clé ni contenu envoyé. */
  detail: string;
  /** true si la requête est réellement partie (quota réservé/consommé). */
  sent?: boolean;
}

export interface DistillationRecord {
  providerId: string;
  providerName: string;
  model: string;
  provenance: 'cloud' | 'local';
  /** Licence/conditions du palier gratuit au moment de l'appel. */
  licence: string;
  quota: string;
  verified: string;
  at: string;
  responseChars: number;
  /** Résumé extractif local (début de réponse), jamais le prompt ni la clé. */
  summary: string;
}

export interface FreeProviderChatResult {
  text: string;
  providerId: string;
  model: string;
  provenance: 'cloud' | 'local';
  attempts: FreeProviderAttempt[];
  distillation: DistillationRecord;
}

export class FreeProviderError extends Error {
  readonly kind: 'sensitive' | 'routing' | 'all-failed';
  readonly attempts: FreeProviderAttempt[];
  constructor(kind: FreeProviderError['kind'], message: string, attempts: FreeProviderAttempt[] = []) {
    super(message);
    this.name = 'FreeProviderError';
    this.kind = kind;
    this.attempts = attempts;
  }
}

const SENSITIVE: ReadonlySet<AiSensitivity> = new Set(['personal', 'private-notes', 'raw-audio']);

function distill(
  providerId: string,
  model: string,
  provenance: 'cloud' | 'local',
  text: string,
  now: Date,
): DistillationRecord {
  const meta = FREE_PROVIDERS.find((p) => p.id === providerId);
  return {
    providerId,
    providerName: meta?.name ?? 'THE Brain local',
    model,
    provenance,
    licence: meta?.production ?? 'local, aucune licence externe',
    quota: meta?.quota ?? 'aucun quota (local)',
    verified: meta?.verified ?? now.toISOString().slice(0, 10),
    at: now.toISOString(),
    responseChars: text.length,
    summary: sanitizeImportedText(text.replace(/\s+/g, ' ').trim(), 280).text,
  };
}

/**
 * Un appel chat via la chaîne de fournisseurs gratuits configurés.
 * `resolveKeyRef` lit le coffre système (secret-storage) : il reçoit la
 * référence, renvoie la clé pour l'en-tête uniquement. Aucun échec n'est
 * avalé : chaque candidat produit une tentative journalisée dans le
 * résultat ou dans l'erreur finale.
 */
export async function runFreeProviderChat(input: {
  candidates: FreeProviderCandidate[];
  messages: AiChatMessage[];
  sensitivity: AiSensitivity;
  consentCloud: boolean;
  /** Doit valoir exactement 0 : ce chemin ne dépense jamais. */
  budgetEur: number;
  purpose?: FreeProviderPurpose;
  resolveKeyRef: (keyRef: string) => Promise<string | null> | string | null;
  /**
   * Réservation de quota appelée juste avant l'envoi réel, par tentative :
   * décrémenter dès la tentative (pas après le succès) et sérialiser, pour
   * que deux appels parallèles avec quotaLeft=1 ne partent pas tous les
   * deux. false = tentative refusée, aucun fetch pour ce candidat.
   */
  reserveQuota?: (providerId: string) => Promise<boolean> | boolean;
  /** Repli local (THE Brain / règles) : sensible, ou tous quotas épuisés. */
  localFallback?: () => Promise<string> | string;
  fetchFn?: (input: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
  signal?: AbortSignal;
  now?: () => Date;
}): Promise<FreeProviderChatResult> {
  const now = input.now?.() ?? new Date();
  const attempts: FreeProviderAttempt[] = [];
  const local = async (reason: string): Promise<FreeProviderChatResult> => {
    if (!input.localFallback) {
      throw new FreeProviderError(
        SENSITIVE.has(input.sensitivity) ? 'sensitive' : 'all-failed',
        `${reason} Aucun repli local fourni : rien n’a été envoyé.`,
        attempts,
      );
    }
    const text = await input.localFallback();
    attempts.push({ providerId: 'local', ok: true, detail: reason });
    return {
      text,
      providerId: 'local',
      model: 'the-brain-local',
      provenance: 'local',
      attempts,
      distillation: distill('local', 'the-brain-local', 'local', text, now),
    };
  };

  if (SENSITIVE.has(input.sensitivity)) {
    return local('Données sensibles : cloud gratuit interdit, traitement local uniquement.');
  }
  if (input.budgetEur !== 0) {
    return local(`Budget ${input.budgetEur} € refusé : chemin strictement 0 €.`);
  }
  // Consentement strict : seule la valeur booléenne true autorise le cloud
  // (une valeur hostile truthy relue d'un stockage ne vaut pas accord).
  const consentCloud = input.consentCloud === true;

  const seen = new Set<string>();
  for (const candidate of input.candidates.slice(0, 16)) {
    const dedupeKey = `${candidate.providerId}|${candidate.keyRef}`;
    if (seen.has(dedupeKey)) {
      attempts.push({ providerId: candidate.providerId, ok: false, detail: 'doublon fournisseur+clé ignoré (aucun contournement de quota)' });
      continue;
    }
    seen.add(dedupeKey);

    // La référence coffre doit désigner CE fournisseur : sinon la clé d'un
    // fournisseur partirait vers l'hôte d'un autre (fuite inter-fournisseurs).
    if (candidate.keyRef !== `keyref://${candidate.providerId}`) {
      attempts.push({ providerId: candidate.providerId, ok: false, detail: `keyref ${candidate.keyRef} refusée : elle doit valoir keyref://${candidate.providerId}` });
      continue;
    }
    // Quota suivi obligatoire : tous les chemins (Réglages, AgentHub,
    // SampleVault, CrewOSView) passent par le registre partagé
    // (free-quota-ledger) ; un candidat sans quotaLeft ne part jamais.
    if (candidate.quotaLeft === undefined) {
      attempts.push({ providerId: candidate.providerId, ok: false, detail: `quota ${candidate.providerId} non suivi : registre partagé requis avant tout appel (Réglages › Fournisseurs gratuits)` });
      continue;
    }
    const route = routeFreeProvider({
      sensitive: false,
      consentCloud,
      budgetEur: input.budgetEur,
      providerId: candidate.providerId,
      keyRef: candidate.keyRef,
      quotaLeft: candidate.quotaLeft,
      purpose: input.purpose,
      model: candidate.model,
    });
    if (!route.allowed) {
      attempts.push({ providerId: candidate.providerId, ok: false, detail: route.reason });
      continue;
    }
    const wired = WIRED_FREE_ENDPOINTS[candidate.providerId];
    if (!wired) {
      attempts.push({
        providerId: candidate.providerId,
        ok: false,
        detail: 'aucun endpoint OpenAI-compatible vérifié branché pour ce fournisseur : repli, aucune URL devinée',
      });
      continue;
    }
    const baseUrl = normalizeAiBaseUrl(candidate.baseUrl ?? wired.defaultBaseUrl);
    if (!baseUrl || (wired.requiresUserBaseUrl && !candidate.baseUrl)) {
      attempts.push({ providerId: candidate.providerId, ok: false, detail: 'base URL manquante ou invalide (https requis)' });
      continue;
    }
    let host: string;
    try { host = new URL(baseUrl).hostname.toLowerCase(); } catch { host = ''; }
    if (host !== wired.host) {
      attempts.push({ providerId: candidate.providerId, ok: false, detail: `hôte ${host || 'inconnu'} refusé : la clé ${candidate.providerId} ne part que vers ${wired.host}` });
      continue;
    }
    const gatewayRoute = routeAiTask({
      policy: 'hybrid',
      sensitivity: input.sensitivity,
      heavy: true,
      localAvailable: false,
      cloudAvailable: true,
      userApprovedCloud: consentCloud,
    });
    if (gatewayRoute.target !== 'cloud') {
      attempts.push({ providerId: candidate.providerId, ok: false, detail: gatewayRoute.reason });
      continue;
    }
    let apiKey: string | null;
    try {
      apiKey = await input.resolveKeyRef(candidate.keyRef);
    } catch (e) {
      attempts.push({ providerId: candidate.providerId, ok: false, detail: `coffre illisible pour ${candidate.keyRef} : ${e instanceof Error ? e.message : String(e)}` });
      continue;
    }
    if (!apiKey?.trim()) {
      attempts.push({ providerId: candidate.providerId, ok: false, detail: `clé absente du coffre pour ${candidate.keyRef}` });
      continue;
    }
    const config: AiGatewayConfig = {
      enabled: true,
      policy: 'hybrid',
      provider: wired.gatewayProvider,
      baseUrl,
      model: candidate.model,
      // Défense en profondeur : le gateway re-vérifie le pinning d'hôte.
      pinnedHost: wired.host,
    };
    if (input.reserveQuota) {
      let reserved: boolean;
      try {
        reserved = await input.reserveQuota(candidate.providerId);
      } catch {
        reserved = false;
      }
      if (!reserved) {
        attempts.push({
          providerId: candidate.providerId, ok: false,
          detail: `quota ${candidate.providerId} : réservation refusée (épuisé ou déjà réservé par un appel parallèle), aucun envoi`,
        });
        continue;
      }
    }
    try {
      const result = await aiChat(config, apiKey, input.messages, {
        fetchFn: input.fetchFn,
        timeoutMs: input.timeoutMs,
        signal: input.signal,
      });
      attempts.push({ providerId: candidate.providerId, ok: true, sent: true, detail: `réponse ${result.model} via ${baseUrl}` });
      return {
        text: result.text,
        providerId: candidate.providerId,
        model: result.model,
        provenance: 'cloud',
        attempts,
        distillation: distill(candidate.providerId, result.model, 'cloud', result.text, now),
      };
    } catch (e) {
      if (e instanceof AiGatewayError && e.kind === 'aborted') throw e;
      const detail = e instanceof AiGatewayError
        ? `${e.kind} : ${e.message}${e.retryAfterSeconds ? ` (réessayer dans ${e.retryAfterSeconds} s, sans changer de compte)` : ''}`
        : e instanceof Error ? e.message : String(e);
      attempts.push({ providerId: candidate.providerId, ok: false, sent: true, detail });
      // Fallback : fournisseur distinct suivant, jamais retry même compte.
      // Le quota de cette tentative reste consommé : la requête est partie.
    }
  }
  return local('Tous les fournisseurs gratuits configurés sont indisponibles ou hors quota.');
}

/** Registre de quotas local : décrément borné, jamais négatif, reset daté. */
export interface FreeQuotaLedgerEntry { providerId: string; left: number; resetAt: string }

export function normalizeFreeQuotaLedger(raw: unknown): FreeQuotaLedgerEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: FreeQuotaLedgerEntry[] = [];
  for (const item of raw.slice(0, 64)) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.providerId !== 'string' || !FREE_PROVIDERS.some((p) => p.id === r.providerId)) continue;
    if (out.some((e) => e.providerId === r.providerId)) continue;
    out.push({
      providerId: r.providerId,
      left: typeof r.left === 'number' && Number.isFinite(r.left) ? Math.max(0, Math.min(1000000, Math.floor(r.left))) : 0,
      resetAt: typeof r.resetAt === 'string' && !Number.isNaN(Date.parse(r.resetAt)) ? r.resetAt : new Date(0).toISOString(),
    });
  }
  return out;
}

export function consumeFreeQuota(
  ledger: FreeQuotaLedgerEntry[],
  providerId: string,
  now = new Date(),
): { ledger: FreeQuotaLedgerEntry[]; allowed: boolean; reason: string } {
  const entry = ledger.find((e) => e.providerId === providerId);
  if (!entry) return { ledger, allowed: false, reason: `quota ${providerId} non suivi : configurer le quota gratuit avant tout appel` };
  if (Date.parse(entry.resetAt) <= now.getTime()) {
    return { ledger, allowed: false, reason: `quota ${providerId} à resynchroniser après reset (${entry.resetAt}) : aucun appel deviné` };
  }
  if (entry.left <= 0) return { ledger, allowed: false, reason: `quota ${providerId} épuisé jusqu’à ${entry.resetAt} : attendre, aucun multi-compte` };
  return {
    ledger: ledger.map((e) => (e.providerId === providerId ? { ...e, left: e.left - 1 } : e)),
    allowed: true,
    reason: `quota ${providerId} : ${entry.left - 1} appel(s) restant(s) avant ${entry.resetAt}`,
  };
}
