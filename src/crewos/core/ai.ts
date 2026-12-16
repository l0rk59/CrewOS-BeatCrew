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

function resolveSlot(slot: ProviderSlot, hasKey: (id: string) => boolean): ResolvedRoute | null {
  if (!slot.providerId || !slot.baseUrl.trim() || !slot.model.trim()) return null;
  const provider = providerById(slot.providerId);
  if (!provider) return null;
  if (provider.needsKey && !hasKey(provider.id)) return null;
  return {
    provider,
    baseUrl: slot.baseUrl.replace(/\/+$/, ''),
    model: slot.model.trim(),
    mode: provider.kind,
  };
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
  const local = resolveSlot(cfg.local, hasKey);
  // Un slot « local » pointant vers un fournisseur cloud est traité comme cloud.
  const localRoute = local && local.mode === 'local' ? local : null;
  const cloudFromLocalSlot = local && local.mode === 'cloud' ? local : null;
  const cloud = resolveSlot(cfg.cloud, hasKey) ?? cloudFromLocalSlot;

  const budgetExhausted =
    settings.dailyCloudBudget > 0 &&
    (options.cloudCallsToday ?? 0) >= settings.dailyCloudBudget;

  const cloudBlockedReason = (): string | null => {
    if (!cloud) return 'aucun fournisseur cloud configuré (ou clé manquante)';
    if (settings.privacyMode === 'local-only') return 'mode « Local uniquement »';
    if (options.sensitivity === 'audio-brut' && !settings.consents.audioCloud) {
      return 'audio brut : envoi cloud bloqué sans ton consentement explicite (réglages Intelligence)';
    }
    if (options.sensitivity === 'sensible' && !settings.consents.sensitiveCloud) {
      return 'données sensibles : cloud bloqué sans ton consentement explicite (réglages Intelligence)';
    }
    if (capability === 'embeddings' && settings.privacyMode === 'hybrid') {
      return 'embeddings : traités en local en mode hybride (recherche sémantique privée)';
    }
    if (budgetExhausted) return `budget cloud quotidien atteint (${settings.dailyCloudBudget} appels)`;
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
/* Client OpenAI-compatible (fetch injectable pour les tests)          */
/* ------------------------------------------------------------------ */

export type FetchImpl = typeof fetch;

export class AiError extends Error {
  constructor(message: string, readonly kind: 'auth' | 'rate-limit' | 'http' | 'network' | 'timeout' | 'parse') {
    super(message);
    this.name = 'AiError';
  }
}

async function requestJson(
  url: string,
  init: RequestInit,
  apiKey: string | undefined,
  fetchImpl: FetchImpl,
  timeoutMs = 30000,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetchImpl(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new AiError(`Délai dépassé (${Math.round(timeoutMs / 1000)} s) en contactant le fournisseur.`, 'timeout');
    }
    throw new AiError(
      'Fournisseur injoignable (réseau, CORS ou serveur local éteint ?). Vérifie l’URL et que le service tourne.',
      'network',
    );
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  if (!res.ok) {
    // Ne jamais inclure la clé ni le corps brut complet dans l'erreur affichée.
    if (res.status === 401 || res.status === 403) {
      throw new AiError(`Authentification refusée (HTTP ${res.status}) : vérifie ta clé API.`, 'auth');
    }
    if (res.status === 429) {
      throw new AiError('Quota gratuit atteint ou débit limité (HTTP 429). Réessaie plus tard ou change de fournisseur/modèle.', 'rate-limit');
    }
    throw new AiError(`Erreur du fournisseur (HTTP ${res.status}).`, 'http');
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new AiError('Réponse du fournisseur illisible (JSON invalide).', 'parse');
  }
}

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

export async function chatCompletion(
  route: ResolvedRoute,
  apiKey: string | undefined,
  messages: ChatMessage[],
  fetchImpl: FetchImpl = fetch,
  timeoutMs = 30000,
): Promise<string> {
  const data = await requestJson(
    `${route.baseUrl}/chat/completions`,
    { method: 'POST', body: JSON.stringify({ model: route.model, messages, temperature: 0.7 }) },
    apiKey, fetchImpl, timeoutMs,
  ) as { choices?: { message?: { content?: string } }[] };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new AiError('Réponse vide ou inattendue du modèle.', 'parse');
  }
  return content.trim();
}

export async function createEmbedding(
  route: ResolvedRoute,
  apiKey: string | undefined,
  input: string,
  fetchImpl: FetchImpl = fetch,
  timeoutMs = 30000,
): Promise<number[]> {
  const data = await requestJson(
    `${route.baseUrl}/embeddings`,
    { method: 'POST', body: JSON.stringify({ model: route.model, input }) },
    apiKey, fetchImpl, timeoutMs,
  ) as { data?: { embedding?: number[] }[] };
  const embedding = data.data?.[0]?.embedding;
  if (!Array.isArray(embedding) || embedding.length === 0) {
    throw new AiError('Embedding absent de la réponse du fournisseur.', 'parse');
  }
  return embedding;
}

/** Test de connexion : GET /models (léger, ne consomme pas de génération). */
export async function testConnection(
  route: ResolvedRoute,
  apiKey: string | undefined,
  fetchImpl: FetchImpl = fetch,
  timeoutMs = 10000,
): Promise<string> {
  const data = await requestJson(
    `${route.baseUrl}/models`,
    { method: 'GET' },
    apiKey, fetchImpl, timeoutMs,
  ) as { data?: { id?: string }[] };
  const ids = (data.data ?? []).map((m) => m.id).filter(Boolean) as string[];
  const hasModel = ids.includes(route.model);
  return hasModel
    ? `Connexion OK — modèle « ${route.model} » présent (${ids.length} modèles listés).`
    : `Connexion OK (${ids.length} modèles listés), mais « ${route.model} » n’apparaît pas dans la liste : vérifie le nom exact du modèle.`;
}

/* ------------------------------------------------------------------ */
/* Cache de réponses + exécution avec chaîne de repli                  */
/* ------------------------------------------------------------------ */

interface CacheEntry { text: string; at: number; provenance: string }
const responseCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 1000 * 60 * 60 * 6;
const CACHE_MAX = 100;

function cacheKey(route: ResolvedRoute, messages: ChatMessage[]): string {
  // Hash simple non cryptographique ; la clé API n'entre jamais dans le cache.
  const raw = `${route.provider.id}|${route.model}|${messages.map((m) => m.content).join('\n')}`;
  let h = 0;
  for (let i = 0; i < raw.length; i++) h = (h * 31 + raw.charCodeAt(i)) | 0;
  return `c${h}_${raw.length}`;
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
  /** Appelé après chaque appel cloud réel (budget/quota). */
  onCloudCall?: () => void;
  /** Confirmation utilisateur pour le mode ask ; false = annuler l'envoi cloud. */
  confirmCloud?: (route: ResolvedRoute, reason: string) => boolean;
  /** Réponse du moteur de règles si toute la chaîne échoue. */
  rulesFallback: () => string;
  fetchImpl?: FetchImpl;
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

  const attempts: { target: 'local' | 'cloud'; route: ResolvedRoute }[] = [];
  for (const step of decision.chain) {
    if (step === 'rules') continue;
    // Re-résoudre chaque maillon de la chaîne depuis les réglages.
    const slot = step === 'local'
      ? input.settings.capabilities[input.capability].local
      : input.settings.capabilities[input.capability].cloud;
    const route = resolveSlot(slot, input.hasKey);
    if (route && route.mode === step) attempts.push({ target: step, route });
    else if (step === 'cloud' && decision.target === 'cloud' && decision.route) {
      attempts.push({ target: 'cloud', route: decision.route });
    }
  }
  // La cible décidée passe en premier.
  attempts.sort((a, b) => (a.target === decision.target ? -1 : b.target === decision.target ? 1 : 0));

  let lastError = '';
  for (const attempt of attempts) {
    const { route } = attempt;
    if (route.mode === 'cloud' && decision.needsConfirmation) {
      const ok = input.confirmCloud?.(route, decision.reason) ?? false;
      if (!ok) {
        lastError = 'envoi cloud refusé par l’utilisateur';
        continue;
      }
    }
    const key = cacheKey(route, input.messages);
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
    try {
      const text = await chatCompletion(
        route, input.getKey(route.provider.id), input.messages, input.fetchImpl,
      );
      if (route.mode === 'cloud') input.onCloudCall?.();
      if (responseCache.size >= CACHE_MAX) {
        const oldest = responseCache.keys().next().value;
        if (oldest) responseCache.delete(oldest);
      }
      responseCache.set(key, { text, at: Date.now(), provenance: route.provider.label });
      return {
        text,
        provenance: {
          mode: route.mode, providerLabel: route.provider.label, model: route.model,
          reason: lastError
            ? `${decision.reason} Repli après échec (${lastError}).`
            : decision.reason,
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
  return text
    .split(/[\n,;]/)
    .map((s) => s.replace(/^[-•\d.)\s]+/, '').trim().toLowerCase())
    .filter((s) => s.length >= 2 && s.length <= 30)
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
