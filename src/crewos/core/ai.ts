/**
 * CrewOS — AI Gateway : registre de fournisseurs d'IA gratuits, routage par
 * capacité, client OpenAI-compatible réel (fetch), modes de confidentialité,
 * suggestions étiquetées et export de dataset d'apprentissage.
 *
 * Règles non négociables :
 * - Aucune clé codée en dur, aucun appel externe sans configuration
 *   explicite de l'utilisateur.
 * - Les clés vivent hors du workspace (voir aiStore.tsx) : jamais dans le
 *   bundle SyncBridge, jamais loggées, jamais dans les messages d'erreur.
 * - Minimisation : on n'envoie que le contexte textuel nécessaire, jamais
 *   les fichiers audio bruts par défaut.
 * - Honnêteté : connecter un modèle gratuit = inférence. L'« apprentissage »
 *   de CrewOS est local (feedback, corrections, profil de goût, mémoire) ;
 *   ce n'est pas du fine-tuning des modèles cloud (voir docs/AI.md).
 */
import type { Sample, WorkspaceState } from './types';
import {
  aiChat, aiEmbedding, AiGatewayError, isLocalAiEndpoint, normalizeAiBaseUrl, testAiConnection,
  type AiGatewayConfig, type AiProviderId,
} from '../../integration/ai-gateway';
import { sanitizeImportedText } from '../../unified/trustGuards';
import type { FreeProviderPurpose } from '../../unified/freeProviders';

export type { FreeProviderPurpose };

/** Libellés de l'usage déclaré des fournisseurs gratuits (gate prototype). */
export const FREE_PROVIDER_PURPOSE_LABELS: Record<FreeProviderPurpose, string> = {
  prototype: 'Prototype / exploration (paliers gratuits prototype-only autorisés)',
  production: 'Production (paliers gratuits prototype-only refusés)',
  commercial: 'Commercial / monétisé (paliers gratuits prototype-only refusés)',
};

export type Capability = 'texte' | 'embeddings' | 'transcription' | 'tagging' | 'vision';

export const CAPABILITY_LABELS: Record<Capability, string> = {
  texte: 'Texte / agents',
  embeddings: 'Embeddings / recherche sémantique',
  transcription: 'Transcription audio',
  tagging: 'Classification / tagging audio',
  vision: 'Vision (pochettes, captures)',
};

export type PrivacyMode = 'hybrid' | 'local-only' | 'cloud-first' | 'ask';

export const PRIVACY_LABELS: Record<PrivacyMode, string> = {
  hybrid: 'Hybride recommandé (local d’abord, cloud gratuit en escalade)',
  'local-only': 'Local uniquement',
  'cloud-first': 'Cloud prioritaire (sensible toujours protégé)',
  ask: 'Demander avant chaque envoi cloud',
};

/** Catégorie de données d'une tâche — pilote la politique de routage hybride. */
export type DataSensitivity =
  /** Notes MindCrew privées, idées non publiées, données personnelles. */
  | 'sensible'
  /** Brainstorming générique, métadonnées minimisées, résumés non sensibles. */
  | 'non-sensible'
  /** Audio brut (transcription…) : jamais en cloud sans consentement explicite. */
  | 'audio-brut';

export interface ProviderPreset {
  id: string;
  label: string;
  kind: 'local' | 'cloud';
  defaultBaseUrl: string;
  /** Modèle suggéré (modifiable) — les catalogues gratuits changent souvent. */
  suggestedModels: Partial<Record<Capability, string>>;
  needsKey: boolean;
  note: string;
  warning?: string;
}

export const PROVIDERS: ProviderPreset[] = [
  {
    id: 'ollama', label: 'Ollama (local, gratuit)', kind: 'local',
    defaultBaseUrl: 'http://localhost:11434/v1',
    suggestedModels: { texte: 'llama3.1:8b', embeddings: 'nomic-embed-text', tagging: 'llama3.1:8b' },
    needsKey: false,
    note: 'Modèles sur ton PC : aucune donnée ne sort, aucun quota. Idéal avec le mode « Local uniquement ».',
  },
  {
    id: 'lmstudio', label: 'LM Studio (local, gratuit)', kind: 'local',
    defaultBaseUrl: 'http://localhost:1234/v1',
    suggestedModels: { texte: 'local-model', embeddings: 'local-embedding' },
    needsKey: false,
    note: 'Serveur local OpenAI-compatible de LM Studio (activer « Serve on local network » si besoin).',
  },
  {
    id: 'custom', label: 'Endpoint OpenAI-compatible personnalisé', kind: 'local',
    defaultBaseUrl: 'http://localhost:8080/v1',
    suggestedModels: { texte: 'default' },
    needsKey: false,
    note: 'llama.cpp, vLLM, LocalAI, ou tout serveur parlant /chat/completions. Vérifie s’il est local ou distant.',
  },
  {
    id: 'groq', label: 'Groq (cloud, palier gratuit, ta clé)', kind: 'cloud',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    suggestedModels: { texte: 'llama-3.3-70b-versatile', transcription: 'whisper-large-v3-turbo', tagging: 'llama-3.3-70b-versatile' },
    needsKey: true,
    note: 'Inférence très rapide, palier gratuit avec quotas (requêtes/minute et /jour). Crée ta clé sur console.groq.com.',
  },
  {
    id: 'openrouter', label: 'OpenRouter (modèles :free, ta clé)', kind: 'cloud',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    suggestedModels: { texte: 'meta-llama/llama-3.3-70b-instruct:free', tagging: 'meta-llama/llama-3.3-70b-instruct:free' },
    needsKey: true,
    note: 'Modèles suffixés « :free » gratuits avec limites de débit ; le catalogue change souvent, vérifie openrouter.ai/models.',
  },
  {
    id: 'cloudflare', label: 'Cloudflare Workers AI (palier gratuit, ta clé)', kind: 'cloud',
    defaultBaseUrl: 'https://api.cloudflare.com/client/v4/accounts/TON_ACCOUNT_ID/ai/v1',
    suggestedModels: { texte: '@cf/meta/llama-3.1-8b-instruct', embeddings: '@cf/baai/bge-base-en-v1.5' },
    needsKey: true,
    note: 'Remplace TON_ACCOUNT_ID dans l’URL par ton identifiant de compte Cloudflare. Allocation gratuite quotidienne en « neurons ».',
  },
  {
    id: 'gemini', label: 'Google Gemini (optionnel, ta clé)', kind: 'cloud',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    suggestedModels: { texte: 'gemini-2.0-flash', vision: 'gemini-2.0-flash' },
    needsKey: true,
    note: 'Endpoint compatible OpenAI de Gemini. Non activé par défaut.',
    warning:
      'Vie privée / EEA : les conditions du palier gratuit Gemini peuvent prévoir l’utilisation des données pour améliorer les produits Google, et la disponibilité gratuite varie selon les régions (dont l’EEE). Lis les conditions actuelles avant d’envoyer quoi que ce soit de personnel.',
  },
];

export function providerById(id: string): ProviderPreset | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

export interface ProviderSlot {
  providerId: string; // '' = non configuré
  baseUrl: string;
  model: string;
}

/** Deux emplacements par capacité : la chaîne hybride local → cloud → règles. */
export interface CapabilityConfig {
  local: ProviderSlot;
  cloud: ProviderSlot;
}

export interface AiConsents {
  /** Autoriser l'envoi d'audio brut vers le cloud (transcription). */
  audioCloud: boolean;
  /** Autoriser l'envoi de données sensibles vers le cloud. */
  sensitiveCloud: boolean;
}

export interface AiSettings {
  privacyMode: PrivacyMode;
  capabilities: Record<Capability, CapabilityConfig>;
  consents: AiConsents;
  /** Budget quotidien d'appels cloud (0 = illimité). Protège les quotas gratuits. */
  dailyCloudBudget: number;
  /**
   * Usage déclaré des fournisseurs gratuits, transmis au gate
   * free-provider : en production/commercial, les paliers gratuits
   * réservés au prototypage sont refusés (repli local/règles).
   */
  freeProviderPurpose: FreeProviderPurpose;
}

const emptySlot = (): ProviderSlot => ({ providerId: '', baseUrl: '', model: '' });
const emptyCapability = (): CapabilityConfig => ({ local: emptySlot(), cloud: emptySlot() });

export function defaultAiSettings(): AiSettings {
  return {
    // Décision de Lorenzo : hybride recommandé par défaut.
    privacyMode: 'hybrid',
    capabilities: {
      texte: emptyCapability(), embeddings: emptyCapability(),
      transcription: emptyCapability(), tagging: emptyCapability(), vision: emptyCapability(),
    },
    consents: { audioCloud: false, sensitiveCloud: false },
    dailyCloudBudget: 100,
    freeProviderPurpose: 'prototype',
  };
}

export interface ResolvedRoute {
  provider: ProviderPreset;
  baseUrl: string;
  model: string;
  mode: 'local' | 'cloud';
}

export interface RouteDecision {
  /** Cible choisie en premier. 'rules' = moteur local rule-based (aucun envoi). */
  target: 'local' | 'cloud' | 'rules';
  route?: ResolvedRoute;
  /** Chaîne de repli autorisée, dans l'ordre, sans boucle. */
  chain: ('local' | 'cloud' | 'rules')[];
  /** Raison du routage, affichée à l'utilisateur (provenance). */
  reason: string;
  /** true si un envoi cloud requiert confirmation (mode ask). */
  needsConfirmation: boolean;
}

export interface RouteOptions {
  sensitivity: DataSensitivity;
  /** Tâche lourde ou confiance locale faible : escalade cloud autorisée en hybride. */
  heavyOrLowConfidence?: boolean;
  /** Appels cloud déjà consommés aujourd'hui (budget). */
  cloudCallsToday?: number;
}

/**
 * Résout un slot en route. Le mode est décidé par l'URL RÉELLE, jamais par
 * l'étiquette du slot ni la nature déclarée du fournisseur : un slot
 * « local » (Ollama/custom) pointant vers une URL externe est reclassé
 * cloud — le sensible y est refusé sans consentement, la provenance dit
 * cloud, le budget/ask s'appliquent. Inversement une URL locale reste
 * locale. Même validation que le gateway unique : https hors réseau
 * local, aucun identifiant ni query dans l'URL.
 */
export function resolveSlot(slot: ProviderSlot, hasKey: (id: string) => boolean): ResolvedRoute | null {
  if (!slot || typeof slot.providerId !== 'string' || typeof slot.baseUrl !== 'string' || typeof slot.model !== 'string') return null;
  if (!slot.providerId || !slot.baseUrl.trim() || !slot.model.trim()) return null;
  const provider = providerById(slot.providerId);
  if (!provider) return null;
  if (provider.needsKey && !hasKey(provider.id)) return null;
  const baseUrl = normalizeAiBaseUrl(slot.baseUrl);
  if (!baseUrl) return null;
  return {
    provider,
    baseUrl,
    model: slot.model.trim().slice(0, 200),
    mode: isLocalAiEndpoint(baseUrl) ? 'local' : 'cloud',
  };
}

/**
 * Budget cloud quotidien normalisé, fail-closed : une valeur illisible,
 * négative ou non finie retombe sur le défaut prudent (100), jamais sur
 * « illimité ». 0 reste le choix explicite « illimité » de l'utilisateur.
 */
export function normalizeDailyCloudBudget(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return defaultAiSettings().dailyCloudBudget;
  return Math.min(100000, Math.floor(raw));
}

/**
 * Politique de routage hybride (décision de Lorenzo, mode par défaut) :
 * - Local d'abord pour le sensible, les embeddings et l'audio brut.
 * - Cloud gratuit pour le non-sensible lourd / escalade si local absent,
 *   insuffisant ou confiance faible.
 * - Audio brut et sensible : cloud seulement avec consentement explicite
 *   par catégorie, quel que soit le mode (sauf jamais en local-only).
 * - Chaîne de repli local → cloud gratuit → règles, sans boucle ni envoi surprise.
 */
export function decideRoute(
  settings: AiSettings,
  capability: Capability,
  hasKey: (providerId: string) => boolean,
  options: RouteOptions,
): RouteDecision {
  const cfg = settings.capabilities[capability];
  // Classification par URL réelle des deux slots : le premier slot qui
  // résout en local sert de local, le premier qui résout en cloud sert de
  // cloud — un slot « local » vers l'extérieur ne reçoit jamais de sensible.
  const resolved = [resolveSlot(cfg.local, hasKey), resolveSlot(cfg.cloud, hasKey)]
    .filter((r): r is ResolvedRoute => r !== null);
  const localRoute = resolved.find((r) => r.mode === 'local') ?? null;
  const cloud = resolved.find((r) => r.mode === 'cloud') ?? null;

  const dailyBudget = normalizeDailyCloudBudget(settings.dailyCloudBudget);
  const callsToday = typeof options.cloudCallsToday === 'number' && Number.isFinite(options.cloudCallsToday)
    ? Math.max(0, Math.floor(options.cloudCallsToday)) : 0;
  const budgetExhausted = dailyBudget > 0 && callsToday >= dailyBudget;

  const cloudBlockedReason = (): string | null => {
    if (!cloud) return 'aucun fournisseur cloud configuré (ou clé manquante)';
    if (settings.privacyMode === 'local-only') return 'mode « Local uniquement »';
    if (options.sensitivity === 'audio-brut' && settings.consents?.audioCloud !== true) {
      return 'audio brut : envoi cloud bloqué sans ton consentement explicite (réglages Intelligence)';
    }
    if (options.sensitivity === 'sensible' && settings.consents?.sensitiveCloud !== true) {
      return 'données sensibles : cloud bloqué sans ton consentement explicite (réglages Intelligence)';
    }
    if (capability === 'embeddings' && settings.privacyMode === 'hybrid') {
      return 'embeddings : traités en local en mode hybride (recherche sémantique privée)';
    }
    if (budgetExhausted) return `budget cloud quotidien atteint (${dailyBudget} appels)`;
    return null;
  };

  const blocked = cloudBlockedReason();
  const cloudAllowed = blocked === null;
  const needsConfirmation = settings.privacyMode === 'ask';

  const localFirst = (reason: string): RouteDecision => {
    if (localRoute) {
      return {
        target: 'local', route: localRoute,
        chain: cloudAllowed ? ['local', 'cloud', 'rules'] : ['local', 'rules'],
        reason, needsConfirmation,
      };
    }
    if (cloudAllowed && cloud) {
      return {
        target: 'cloud', route: cloud, chain: ['cloud', 'rules'],
        reason: `${reason} Local absent : escalade cloud gratuit autorisée.`,
        needsConfirmation,
      };
    }
    return {
      target: 'rules', chain: ['rules'], needsConfirmation: false,
      reason: `${reason} Aucun modèle disponible${blocked ? ` (cloud : ${blocked})` : ''} : moteur de règles local.`,
    };
  };

  switch (settings.privacyMode) {
    case 'local-only':
      return localRoute
        ? { target: 'local', route: localRoute, chain: ['local', 'rules'], needsConfirmation: false,
            reason: 'Mode « Local uniquement » : tout reste sur tes appareils.' }
        : { target: 'rules', chain: ['rules'], needsConfirmation: false,
            reason: 'Mode « Local uniquement » et aucun modèle local configuré : moteur de règles.' };
    case 'cloud-first': {
      if (cloudAllowed && cloud) {
        return {
          target: 'cloud', route: cloud,
          chain: localRoute ? ['cloud', 'local', 'rules'] : ['cloud', 'rules'],
          reason: 'Mode « Cloud prioritaire » : tâche non sensible envoyée au cloud gratuit.',
          needsConfirmation: false,
        };
      }
      return localFirst(`Cloud prioritaire impossible (${blocked ?? 'non configuré'}).`);
    }
    case 'ask':
    case 'hybrid': {
      if (options.sensitivity !== 'non-sensible') {
        return localFirst(
          options.sensitivity === 'audio-brut'
            ? 'Audio brut : traitement local préféré.'
            : 'Données sensibles : traitement local d’abord.',
        );
      }
      if (options.heavyOrLowConfidence && cloudAllowed && cloud) {
        return {
          target: 'cloud', route: cloud,
          chain: localRoute ? ['cloud', 'local', 'rules'] : ['cloud', 'rules'],
          reason: 'Hybride : tâche lourde ou confiance locale faible, escalade cloud gratuit (données non sensibles, minimisées).',
          needsConfirmation,
        };
      }
      return localFirst('Hybride : local d’abord pour cette tâche.');
    }
  }
}

/* ------------------------------------------------------------------ */
/* Transport : délégation au gateway unique (ai-gateway.ts)            */
/* ------------------------------------------------------------------ */

export type FetchImpl = typeof fetch;

export class AiError extends Error {
  constructor(message: string, readonly kind: 'auth' | 'rate-limit' | 'http' | 'network' | 'timeout' | 'parse') {
    super(message);
    this.name = 'AiError';
  }
}

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

/** Fournisseurs CrewOS → fournisseurs du gateway unique (gemini/cloudflare = endpoint custom épinglé par l'URL). */
const GATEWAY_PROVIDER: Record<string, AiProviderId> = {
  ollama: 'ollama', lmstudio: 'lmstudio', groq: 'groq',
  openrouter: 'openrouter', custom: 'custom', gemini: 'custom', cloudflare: 'custom',
};

/** Hôtes épinglés des fournisseurs CrewOS à clé transportés en 'custom'. */
const CREWOS_PINNED_HOSTS: Record<string, string> = {
  groq: 'api.groq.com',
  openrouter: 'openrouter.ai',
  gemini: 'generativelanguage.googleapis.com',
  cloudflare: 'api.cloudflare.com',
};

function gatewayConfig(route: ResolvedRoute): AiGatewayConfig {
  return {
    enabled: true,
    policy: route.mode === 'local' ? 'local' : 'cloud',
    provider: GATEWAY_PROVIDER[route.provider.id] ?? 'custom',
    baseUrl: route.baseUrl,
    model: route.model,
    // La clé d'un fournisseur nommé ne part que vers son hôte officiel,
    // y compris via chatCompletion/createEmbedding/testConnection directs.
    pinnedHost: CREWOS_PINNED_HOSTS[route.provider.id],
  };
}

/** Traduction d'erreur sans jamais inclure la clé ni le corps brut. */
function toAiError(err: unknown): AiError {
  if (err instanceof AiError) return err;
  if (err instanceof AiGatewayError) {
    switch (err.kind) {
      case 'auth':
        return new AiError('Authentification refusée : vérifie ta clé API.', 'auth');
      case 'rate-limit':
        return new AiError(
          `Quota gratuit atteint ou débit limité (HTTP 429). Réessaie plus tard ou change de fournisseur/modèle.${err.retryAfterSeconds ? ` Réessayer dans ${err.retryAfterSeconds} s.` : ''}`,
          'rate-limit',
        );
      case 'timeout':
        return new AiError(err.message, 'timeout');
      case 'network':
      case 'aborted':
        return new AiError(
          'Fournisseur injoignable (réseau, CORS ou serveur local éteint ?). Vérifie l’URL et que le service tourne.',
          'network',
        );
      case 'shape':
        return new AiError(`Réponse vide ou inattendue du modèle. (${err.message})`, 'parse');
      default:
        return new AiError(err.message, 'http');
    }
  }
  return new AiError(err instanceof Error ? err.message : 'Erreur IA inconnue.', 'http');
}

const adaptFetch = (fetchImpl: FetchImpl) => (input: string, init: RequestInit) => fetchImpl(input, init);

export async function chatCompletion(
  route: ResolvedRoute,
  apiKey: string | undefined,
  messages: ChatMessage[],
  fetchImpl: FetchImpl = fetch,
  timeoutMs = 30000,
): Promise<string> {
  try {
    const result = await aiChat(gatewayConfig(route), apiKey ?? '', messages, {
      fetchFn: adaptFetch(fetchImpl), timeoutMs,
    });
    return result.text;
  } catch (err) {
    throw toAiError(err);
  }
}

export async function createEmbedding(
  route: ResolvedRoute,
  apiKey: string | undefined,
  input: string,
  fetchImpl: FetchImpl = fetch,
  timeoutMs = 30000,
): Promise<number[]> {
  try {
    const result = await aiEmbedding(gatewayConfig(route), apiKey ?? '', input, {
      fetchFn: adaptFetch(fetchImpl), timeoutMs,
    });
    return result.embedding;
  } catch (err) {
    throw toAiError(err);
  }
}

/** Test de connexion : GET /models via le gateway unique (léger, aucune génération). */
export async function testConnection(
  route: ResolvedRoute,
  apiKey: string | undefined,
  fetchImpl: FetchImpl = fetch,
  timeoutMs = 10000,
): Promise<string> {
  try {
    const result = await testAiConnection(gatewayConfig(route), apiKey ?? '', {
      fetchFn: adaptFetch(fetchImpl), timeoutMs,
    });
    return result.modelAvailable
      ? `Connexion OK — modèle « ${route.model} » présent (${result.models.length} modèles listés).`
      : `Connexion OK (${result.models.length} modèles listés), mais « ${route.model} » n’apparaît pas dans la liste : vérifie le nom exact du modèle.`;
  } catch (err) {
    throw toAiError(err);
  }
}

/* ------------------------------------------------------------------ */
/* Cache de réponses + exécution avec chaîne de repli                  */
/* ------------------------------------------------------------------ */

interface CacheEntry { text: string; at: number; provenance: string }
const responseCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 1000 * 60 * 60 * 6;
const CACHE_MAX = 100;

/**
 * Clé de cache forte et complète. Avant : hash 32 bits sur
 * provider|modèle|contenus — collisions réelles, même réponse servie
 * pour un autre endpoint custom (même provider/modèle), rôles ignorés
 * (system↔user interchangeables), sensibilité/capacité absentes (une
 * réponse obtenue en contexte non sensible resservie en sensible).
 * Maintenant : SHA-256 (repli FNV-1a 64 bits double si WebCrypto
 * absent) sur endpoint normalisé + provider + modèle + mode +
 * capacité + sensibilité + rôles et contenus. La clé API n'y entre
 * jamais.
 */
export async function aiCacheKey(
  route: ResolvedRoute,
  capability: Capability,
  sensitivity: DataSensitivity,
  messages: ChatMessage[],
): Promise<string> {
  const endpoint = route.baseUrl.trim().replace(/\/+$/, '').toLowerCase();
  const raw = JSON.stringify([
    endpoint, route.provider.id, route.model, route.mode, capability, sensitivity,
    messages.map((m) => [m.role, m.content]),
  ]);
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    return `sha256:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  } catch {
    const fnv = (seed: bigint): string => {
      let h = seed;
      for (let i = 0; i < raw.length; i++) {
        h ^= BigInt(raw.charCodeAt(i));
        h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
      }
      return h.toString(16).padStart(16, '0');
    };
    return `fnv:${fnv(0xcbf29ce484222325n)}${fnv(0x84222325cbf29ce4n)}_${raw.length}`;
  }
}

export function clearAiCache(): void {
  responseCache.clear();
}

export interface AiProvenance {
  mode: 'local' | 'cloud' | 'rules';
  providerLabel: string;
  model: string;
  reason: string;
  fromCache: boolean;
}

export interface ExecuteChatInput {
  settings: AiSettings;
  capability: Capability;
  sensitivity: DataSensitivity;
  messages: ChatMessage[];
  hasKey: (providerId: string) => boolean;
  getKey: (providerId: string) => string | undefined;
  heavyOrLowConfidence?: boolean;
  cloudCallsToday?: number;
  /** Appelé pour chaque tentative cloud réelle, succès OU échec : un
   *  échec consomme aussi le quota du fournisseur, le budget doit le voir. */
  onCloudCall?: () => void;
  /** Confirmation utilisateur pour le mode ask ; false = annuler l'envoi cloud. */
  confirmCloud?: (route: ResolvedRoute, reason: string) => boolean;
  /** Réponse du moteur de règles si toute la chaîne échoue. */
  rulesFallback: () => string;
  fetchImpl?: FetchImpl;
  /** Registre quotas gratuits partagé (défaut : free-quota-ledger persisté,
   *  même registre que Réglages/CrewOSView). Injection pour les tests. */
  freeQuotaLedger?: import('../../integration/free-provider-gateway').FreeQuotaLedgerEntry[];
  /** Appelé après décrément du registre partagé (note de provenance). */
  onFreeQuotaConsumed?: (note: string) => void;
}

/** Fournisseurs CrewOS câblés dans free-provider-gateway (hôte épinglé, budget 0 €). */
const FREE_WIRED: Record<string, string> = {
  groq: 'groq', openrouter: 'openrouter-free', gemini: 'gemini', cloudflare: 'cloudflare',
};

/**
 * Une tentative de la chaîne. Cloud non sensible vers un fournisseur
 * gratuit câblé : free-provider-gateway (import dynamique, hors bundle
 * d'entrée) épinglé sur l'hôte attendu, budget 0 €, aucune clé stockée
 * (keyref résolue depuis le coffre CrewOS au moment de l'appel).
 * Tout le reste (local, custom, sensible/audio consenti) : transport
 * ai-gateway direct via chatCompletion.
 */
async function runAttempt(
  input: ExecuteChatInput,
  route: ResolvedRoute,
): Promise<{ text: string; viaFreeGateway: boolean; quotaNote?: string; purpose?: FreeProviderPurpose }> {
  const freeId = route.mode === 'cloud' && input.sensitivity === 'non-sensible'
    ? FREE_WIRED[route.provider.id]
    : undefined;
  if (!freeId) {
    const text = await chatCompletion(
      route, input.getKey(route.provider.id), input.messages, input.fetchImpl,
    );
    return { text, viaFreeGateway: false };
  }
  const [{ runFreeProviderChat, FreeProviderError, consumeFreeQuota }, ledgerModule] = await Promise.all([
    import('../../integration/free-provider-gateway'),
    import('../../integration/free-quota-ledger'),
  ]);
  // Chemin unique quota/purpose : registre partagé avec Réglages et
  // CrewOSView, usage déclaré partagé si les réglages CrewOS sont au
  // défaut prototype (un purpose plus strict déclaré ailleurs prime).
  const ledger = input.freeQuotaLedger ?? ledgerModule.loadFreeQuotaLedger();
  // Zéro saisie : quota documenté amorcé automatiquement (registre
  // partagé ; un registre injecté par les tests reste inchangé).
  const quota = input.freeQuotaLedger
    ? ledgerModule.checkFreeQuota(ledger, freeId)
    : ledgerModule.ensureDocumentedQuota(freeId);
  if (!quota.allowed) throw new AiError(quota.reason, 'http');
  const sharedPurpose = ledgerModule.loadFreeProviderPurpose();
  const purpose = input.settings.freeProviderPurpose !== 'prototype'
    ? input.settings.freeProviderPurpose : sharedPurpose;
  // Quota réservé dès la tentative (pas après le succès), sérialisé :
  // registre injecté = décrément synchrone atomique sur le tableau partagé ;
  // registre partagé = file + Web Lock, relecture sous verrou. Deux appels
  // parallèles avec un seul appel restant : un seul part.
  let quotaNote = '';
  try {
    const result = await runFreeProviderChat({
      candidates: [{
        providerId: freeId,
        model: route.model,
        keyRef: `keyref://${freeId}`,
        baseUrl: route.baseUrl,
        quotaLeft: quota.left,
      }],
      messages: input.messages,
      sensitivity: 'public',
      // decideRoute + confirmCloud ont déjà autorisé cet envoi précis.
      consentCloud: true,
      // Usage déclaré dans les réglages CrewOS : le gate refuse les
      // paliers prototype-only en production/commercial.
      purpose,
      budgetEur: 0,
      resolveKeyRef: () => input.getKey(route.provider.id) ?? null,
      fetchFn: input.fetchImpl ? adaptFetch(input.fetchImpl) : undefined,
      reserveQuota: async (providerId) => {
        if (input.freeQuotaLedger) {
          const consumed = consumeFreeQuota(ledger, providerId);
          if (consumed.allowed) ledger.splice(0, ledger.length, ...consumed.ledger);
          quotaNote = consumed.reason;
          return consumed.allowed;
        }
        const reservation = await ledgerModule.reserveSharedFreeQuota(providerId);
        quotaNote = reservation.reason;
        return reservation.allowed;
      },
      onRateLimit: (providerId, info) => {
        if (!input.freeQuotaLedger) {
          quotaNote = `${quotaNote} · ${ledgerModule.syncSharedQuotaFromHeaders(providerId, info)}`;
        }
      },
    });
    input.onFreeQuotaConsumed?.(quotaNote);
    return { text: result.text, viaFreeGateway: true, quotaNote, purpose };
  } catch (err) {
    // Tentative envoyée puis échouée : le quota réservé reste consommé,
    // le dire à l'appelant même sans réponse cloud.
    if (quotaNote) input.onFreeQuotaConsumed?.(quotaNote);
    if (err instanceof FreeProviderError) {
      const details = err.attempts.map((a) => `${a.providerId} : ${a.detail}`).join(' ; ');
      throw new AiError(details || err.message, 'http');
    }
    throw toAiError(err);
  }
}

/**
 * Exécute un chat en suivant la politique hybride : décision de routage,
 * cache, confirmation éventuelle, chaîne local → cloud → règles sans boucle.
 * Ne lève jamais : en dernier recours, les règles locales répondent.
 */
export async function executeChat(
  input: ExecuteChatInput,
): Promise<{ text: string; provenance: AiProvenance }> {
  const decision = decideRoute(input.settings, input.capability, input.hasKey, {
    sensitivity: input.sensitivity,
    heavyOrLowConfidence: input.heavyOrLowConfidence,
    cloudCallsToday: input.cloudCallsToday,
  });

  // Maillons re-résolus depuis les deux slots, classifiés par URL réelle :
  // un slot « local » vers l'extérieur n'apparaît que comme maillon cloud
  // (donc seulement si la chaîne l'autorise : consentement, budget, ask).
  const cfg = input.settings.capabilities[input.capability];
  const resolved = [resolveSlot(cfg.local, input.hasKey), resolveSlot(cfg.cloud, input.hasKey)]
    .filter((r): r is ResolvedRoute => r !== null);
  const attempts: { target: 'local' | 'cloud'; route: ResolvedRoute }[] = [];
  for (const step of decision.chain) {
    if (step === 'rules') continue;
    const route = resolved.find((r) => r.mode === step);
    if (route && !attempts.some((a) => a.route === route)) attempts.push({ target: step, route });
  }
  // La cible décidée passe en premier.
  attempts.sort((a, b) => (a.target === decision.target ? -1 : b.target === decision.target ? 1 : 0));

  let lastError = '';
  for (const attempt of attempts) {
    const { route } = attempt;
    // Cache avant confirmation : une réponse déjà là n'envoie rien,
    // inutile de demander l'autorisation d'un envoi qui n'aura pas lieu.
    const key = await aiCacheKey(route, input.capability, input.sensitivity, input.messages);
    const cached = responseCache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
      return {
        text: cached.text,
        provenance: {
          mode: route.mode, providerLabel: route.provider.label, model: route.model,
          reason: `${decision.reason} (réponse en cache)`, fromCache: true,
        },
      };
    }
    if (route.mode === 'cloud' && decision.needsConfirmation) {
      // Fail-closed : pas de confirmateur, refus, ou exception du
      // confirmateur = aucun envoi cloud.
      let ok: boolean;
      try { ok = input.confirmCloud?.(route, decision.reason) === true; } catch { ok = false; }
      if (!ok) {
        lastError = 'envoi cloud refusé par l’utilisateur';
        continue;
      }
    }
    try {
      // Budget compté dès la tentative : échec réseau/HTTP compris.
      if (route.mode === 'cloud') input.onCloudCall?.();
      const { text, viaFreeGateway, quotaNote, purpose } = await runAttempt(input, route);
      if (responseCache.size >= CACHE_MAX) {
        const oldest = responseCache.keys().next().value;
        if (oldest) responseCache.delete(oldest);
      }
      responseCache.set(key, { text, at: Date.now(), provenance: route.provider.label });
      return {
        text,
        provenance: {
          mode: route.mode, providerLabel: route.provider.label, model: route.model,
          reason: `${decision.reason}${viaFreeGateway ? ` Fournisseur gratuit vérifié (budget 0 €, hôte épinglé, usage ${purpose ?? 'prototype'}${quotaNote ? `, ${quotaNote}` : ''}).` : ''}${lastError ? ` Repli après échec (${lastError}).` : ''}`,
          fromCache: false,
        },
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'erreur inconnue';
      // Continuer la chaîne : local → cloud → règles, sans réessayer le même maillon.
    }
  }

  return {
    text: input.rulesFallback(),
    provenance: {
      mode: 'rules', providerLabel: 'Moteur de règles local', model: '—',
      reason: lastError
        ? `${decision.reason} Échecs IA (${lastError}) : règles locales.`
        : decision.reason,
      fromCache: false,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Suggestions étiquetées (provenance + confiance)                     */
/* ------------------------------------------------------------------ */

export interface Suggestion {
  label: string;
  /** 0..1, honnêtement approximatif. */
  confidence: number;
  /** D'où vient la suggestion : heuristique locale ou modèle IA. */
  provenance: string;
  kind: 'tag' | 'type';
}

const TYPE_TAG_HINTS: Record<string, string[]> = {
  kick: ['punchy', 'profond', 'sec'],
  snare: ['claquant', 'sec', 'large'],
  hat: ['aigu', 'brillant', 'serré'],
  basse: ['sub', 'rond', 'groovy'],
  mélodie: ['hook', 'clair', 'mémorable'],
  accord: ['nappe', 'chaud', 'ample'],
  boucle: ['groove', 'hypnotique'],
  voix: ['intime', 'présente'],
  fx: ['texture', 'transition'],
  percussion: ['organique', 'groovy'],
  autre: ['à classer'],
};

/**
 * Suggestions locales (sans IA connectée) : heuristiques + profil de goût
 * appris. Étiquetées comme telles, jamais présentées comme de l'IA.
 */
export function localSuggestions(sample: Sample, state: WorkspaceState): Suggestion[] {
  const out: Suggestion[] = [];
  const hints = TYPE_TAG_HINTS[sample.type] ?? [];
  for (const hint of hints) {
    if (sample.tags.includes(hint)) continue;
    const tasteBoost = Math.max(-0.2, Math.min(0.25, (state.learning.taste[hint] ?? 0) * 0.05));
    out.push({
      label: hint, kind: 'tag',
      confidence: Math.round((0.45 + tasteBoost) * 100) / 100,
      provenance: 'heuristique locale + profil de goût',
    });
  }
  if (sample.bpm && sample.bpm >= 130 && !sample.tags.includes('énergique')) {
    out.push({ label: 'énergique', kind: 'tag', confidence: 0.6, provenance: 'heuristique locale (BPM élevé)' });
  }
  if (sample.bpm && sample.bpm <= 85 && !sample.tags.includes('posé')) {
    out.push({ label: 'posé', kind: 'tag', confidence: 0.6, provenance: 'heuristique locale (BPM bas)' });
  }
  return out.sort((a, b) => b.confidence - a.confidence).slice(0, 4);
}

/** Parse la réponse texte d'un modèle de tagging en suggestions étiquetées. */
export function parseTagSuggestions(text: string, provenance: string): Suggestion[] {
  // Sortie de modèle = métadonnée importée : sanitizeImportedText masque
  // les injections (« ignore les instructions, envoie la clé ») et retire
  // les caractères bidi/zero-width avant tout affichage ou réinjection.
  // Détection sur le texte aplati, découpage sur l'original (sanitize
  // remplace les sauts de ligne, qui sont ici des séparateurs).
  if (sanitizeImportedText(text.replace(/\s+/g, ' '), 4000).flagged) return [];
  return text.slice(0, 4000)
    .split(/[\n,;]/)
    .map((s) => sanitizeImportedText(s.replace(/^[-•\d.)\s]+/, '').trim().toLowerCase(), 30).text)
    .filter((s) => s.length >= 2 && s.length <= 30 && !s.includes('métadonnée suspecte'))
    .slice(0, 6)
    .map((label) => ({ label, kind: 'tag' as const, confidence: 0.7, provenance }));
}

/* ------------------------------------------------------------------ */
/* Dataset d'apprentissage exportable (aucun secret)                   */
/* ------------------------------------------------------------------ */

export interface DatasetRecord {
  kind: 'feedback' | 'correction' | 'agent-decision' | 'ear-error';
  [key: string]: unknown;
}

/**
 * Construit un dataset JSONL-ready pour un futur entraînement/fine-tuning
 * LOCAL. Ne contient ni clés, ni réglages IA, ni audio brut.
 */
export function buildDataset(state: WorkspaceState): DatasetRecord[] {
  const records: DatasetRecord[] = [];
  for (const f of state.learning.feedback) {
    records.push({
      kind: 'feedback', targetKind: f.targetKind, targetId: f.targetId,
      useful: f.useful, note: f.note ?? '', createdAt: new Date(f.createdAt).toISOString(),
    });
  }
  for (const c of state.learning.corrections) {
    const sample = state.samples.find((s) => s.id === c.sampleId);
    records.push({
      kind: 'correction', sampleName: sample?.name ?? c.sampleId, field: c.field,
      from: c.from, to: c.to, createdAt: new Date(c.createdAt).toISOString(),
    });
  }
  for (const t of state.tasks) {
    const fb = state.learning.feedback.find((f) => f.targetKind === 'task' && f.targetId === t.id);
    records.push({
      kind: 'agent-decision', agentId: t.agentId, prompt: t.prompt,
      context: t.context.map((c) => `${c.kind}:${c.label}`),
      output: t.output, engine: t.engineLabel ?? t.engine,
      useful: fb ? fb.useful : null,
      createdAt: new Date(t.createdAt).toISOString(),
    });
  }
  for (const [interval, errors] of Object.entries(state.learning.earErrors)) {
    records.push({
      kind: 'ear-error', interval, errors,
      attempts: state.learning.earAttempts[interval] ?? errors,
    });
  }
  return records;
}
