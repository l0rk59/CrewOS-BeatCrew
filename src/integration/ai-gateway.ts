// AI Gateway partagé CrewOS / BeatCrew.
//
// Un seul point d'entrée pour les IA gratuites : un modèle local
// OpenAI-compatible (Ollama, LM Studio) pour le personnel et le sensible,
// un fournisseur cloud gratuit avec la clé personnelle de l'utilisateur
// (Groq, OpenRouter…) pour le lourd et le non sensible. La politique
// hybride décide avant tout appel ; aucun envoi cloud n'a lieu sans
// configuration explicite, et la clé ne quitte jamais l'en-tête
// d'autorisation de la requête qu'elle sert (jamais un bundle CrewLink,
// jamais un log, jamais un message d'erreur).

export type AiPolicy = 'hybrid' | 'local' | 'cloud' | 'ask';
export type AiProviderId = 'ollama' | 'lmstudio' | 'groq' | 'openrouter' | 'custom';
export type AiSensitivity = 'public' | 'personal' | 'private-notes' | 'raw-audio';
export type AiTarget = 'local' | 'cloud' | 'rules' | 'ask';

export interface AiGatewayConfig {
  enabled: boolean;
  policy: AiPolicy;
  provider: AiProviderId;
  baseUrl: string;
  model: string;
}

export interface AiProviderPreset {
  id: AiProviderId;
  label: string;
  baseUrl: string;
  /** true : tourne sur la machine de l'utilisateur, aucune clé requise */
  local: boolean;
  hint: string;
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  { id: 'ollama', label: 'Ollama (local, gratuit)', baseUrl: 'http://localhost:11434/v1', local: true, hint: 'Modèle sur ton PC : rien ne sort de la machine.' },
  { id: 'lmstudio', label: 'LM Studio (local, gratuit)', baseUrl: 'http://localhost:1234/v1', local: true, hint: 'Serveur local LM Studio, compatible OpenAI.' },
  { id: 'groq', label: 'Groq (cloud gratuit, ta clé)', baseUrl: 'https://api.groq.com/openai/v1', local: false, hint: 'Offre gratuite avec quotas ; clé personnelle requise.' },
  { id: 'openrouter', label: 'OpenRouter (modèles :free, ta clé)', baseUrl: 'https://openrouter.ai/api/v1', local: false, hint: 'Choisis un modèle dont l’identifiant se termine par :free.' },
  { id: 'custom', label: 'Endpoint OpenAI-compatible personnalisé', baseUrl: '', local: false, hint: 'Tout serveur qui parle /chat/completions.' },
];

export const DEFAULT_AI_GATEWAY: AiGatewayConfig = {
  enabled: true,
  policy: 'hybrid',
  provider: 'ollama',
  baseUrl: 'http://localhost:11434/v1',
  model: '',
};

export function aiPreset(id: AiProviderId): AiProviderPreset {
  return AI_PROVIDER_PRESETS.find((p) => p.id === id) ?? AI_PROVIDER_PRESETS[0];
}

/** Hôte local ou réseau domestique : le seul cas où http:// est accepté. */
export function isLocalAiHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || h.endsWith('.local')) return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  const m = /^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  return !!m && Number(m[1]) >= 16 && Number(m[1]) <= 31;
}

/**
 * Normalise une base URL d'endpoint : http(s) seulement, https obligatoire
 * hors réseau local, ni identifiants ni query/fragment (une clé n'a rien à
 * faire dans une URL). Renvoie null si l'adresse est refusée.
 */
export function normalizeAiBaseUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().slice(0, 512);
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.protocol === 'http:' && !isLocalAiHost(url.hostname)) return null;
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${path}`;
}

export function isLocalAiEndpoint(baseUrl: string): boolean {
  const clean = normalizeAiBaseUrl(baseUrl);
  if (!clean) return false;
  try {
    return isLocalAiHost(new URL(clean).hostname);
  } catch {
    return false;
  }
}

export interface AiRouteRequest {
  policy: AiPolicy;
  sensitivity: AiSensitivity;
  /** tâche lourde (long contexte, raisonnement) : candidate au cloud gratuit */
  heavy?: boolean;
  localAvailable: boolean;
  cloudAvailable: boolean;
  /** l'utilisateur vient d'autoriser explicitement un envoi cloud */
  userApprovedCloud?: boolean;
}

export interface AiRoute {
  target: AiTarget;
  reason: string;
}

const SENSITIVE: ReadonlySet<AiSensitivity> = new Set(['personal', 'private-notes', 'raw-audio']);

/**
 * Politique hybride de Lorenzo : le personnel/sensible reste local, le
 * cloud gratuit ne sert qu'au lourd ou au non sensible, ou à une escalade
 * explicitement autorisée. Sans moteur disponible, on retombe sur les
 * règles locales de BeatCrew plutôt que d'envoyer quoi que ce soit.
 */
export function routeAiTask(req: AiRouteRequest): AiRoute {
  const sensitive = SENSITIVE.has(req.sensitivity);
  // Notes privées et audio brut : jamais de cloud, même avec un drapeau
  // d'approbation (trop facile à poser par erreur dans un appelant).
  if (req.sensitivity === 'private-notes' || req.sensitivity === 'raw-audio') {
    if (req.localAvailable) return { target: 'local', reason: 'Notes privées/audio brut : IA locale uniquement, sans exception.' };
    return { target: 'rules', reason: 'Notes privées/audio brut et pas d’IA locale : règles locales, aucun envoi cloud.' };
  }
  if (sensitive && !req.userApprovedCloud) {
    if (req.localAvailable) return { target: 'local', reason: 'Données sensibles : IA locale uniquement.' };
    return { target: 'rules', reason: 'Données sensibles et pas d’IA locale : règles locales, aucun envoi cloud.' };
  }
  if (req.policy === 'local') {
    return req.localAvailable
      ? { target: 'local', reason: 'Politique locale uniquement.' }
      : { target: 'rules', reason: 'Politique locale et pas d’IA locale joignable : règles locales.' };
  }
  if (req.policy === 'ask' && !req.userApprovedCloud) {
    if (req.localAvailable && !req.heavy) return { target: 'local', reason: 'Tâche légère traitée en local sans déranger.' };
    if (req.cloudAvailable) return { target: 'ask', reason: 'Politique « demander » : autorisation requise avant le cloud gratuit.' };
    return req.localAvailable
      ? { target: 'local', reason: 'Pas de cloud configuré : IA locale.' }
      : { target: 'rules', reason: 'Aucun moteur IA configuré : règles locales.' };
  }
  if (req.policy === 'cloud' || req.userApprovedCloud) {
    if (req.cloudAvailable) return { target: 'cloud', reason: req.userApprovedCloud ? 'Envoi cloud autorisé explicitement.' : 'Politique cloud gratuit en priorité.' };
    return req.localAvailable
      ? { target: 'local', reason: 'Cloud indisponible : repli sur l’IA locale.' }
      : { target: 'rules', reason: 'Cloud indisponible : règles locales.' };
  }
  // hybride
  if (req.heavy && req.cloudAvailable) return { target: 'cloud', reason: 'Tâche lourde non sensible : cloud gratuit.' };
  if (req.localAvailable) return { target: 'local', reason: 'Hybride : local d’abord.' };
  if (req.cloudAvailable) return { target: 'cloud', reason: 'Hybride : pas d’IA locale, cloud gratuit pour du non sensible.' };
  return { target: 'rules', reason: 'Aucun moteur IA configuré : règles locales.' };
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiChatResult {
  text: string;
  model: string;
  /** provenance affichable : où la réponse a été produite */
  provenance: 'local' | 'cloud';
  baseUrl: string;
}

/** Définition d'outil au format OpenAI-compatible (function calling). */
export interface AiToolDefinition {
  name: string;
  description: string;
  /** JSON Schema des paramètres, fourni par l'appelant (jamais le modèle) */
  parameters: Record<string, unknown>;
}

/** Appel d'outil demandé par le modèle : arguments JSON non validés ici. */
export interface AiToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

export interface AiToolMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** appels émis par l'assistant, à renvoyer tels quels au tour suivant */
  toolCalls?: AiToolCall[];
  /** pour role 'tool' : id de l'appel auquel ce résultat répond */
  toolCallId?: string;
}

export interface AiToolChatResult extends AiChatResult {
  toolCalls: AiToolCall[];
}

export class AiGatewayError extends Error {
  readonly kind: 'config' | 'auth' | 'rate-limit' | 'provider' | 'network' | 'timeout' | 'aborted' | 'shape';
  readonly retryAfterSeconds?: number;
  constructor(kind: AiGatewayError['kind'], message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = 'AiGatewayError';
    this.kind = kind;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

const MAX_PROMPT_CHARS = 24000;
const MAX_RESPONSE_CHARS = 60000;

function endpoint(config: AiGatewayConfig, apiKey = ''): { baseUrl: string; model: string } {
  const baseUrl = normalizeAiBaseUrl(config.baseUrl);
  if (!config.enabled) throw new AiGatewayError('config', 'AI Gateway désactivé dans les réglages.');
  if (!baseUrl) throw new AiGatewayError('config', 'Adresse du fournisseur IA invalide (https requis hors réseau local).');
  const model = config.model.trim().slice(0, 200);
  if (!model) throw new AiGatewayError('config', 'Choisis un modèle IA dans les réglages.');
  // Budget 0 € : sur OpenRouter, seuls les modèles :free sont autorisés —
  // un modèle payant saisi par erreur ne doit jamais partir en facturation.
  if (config.provider === 'openrouter' && !model.endsWith(':free')) {
    throw new AiGatewayError('config', 'Budget 0 € : choisis un modèle OpenRouter dont l’identifiant se termine par :free.');
  }
  if ((config.provider === 'groq' || config.provider === 'openrouter') && !apiKey.trim()) {
    throw new AiGatewayError('config', 'Clé personnelle requise pour ce fournisseur cloud gratuit (coffre système).');
  }
  return { baseUrl, model };
}

async function callJson(
  url: string,
  init: RequestInit,
  fetchFn: FetchLike,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<unknown> {
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (externalSignal?.aborted) controller.abort();
  else externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(1000, Math.min(120000, timeoutMs)));
  let response: Response;
  try {
    response = await fetchFn(url, { ...init, signal: controller.signal });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') {
      // Distinguer l'arrêt demandé par Lorenzo du vrai timeout fournisseur.
      if (!timedOut && externalSignal?.aborted) {
        throw new AiGatewayError('aborted', 'Appel IA arrêté avant la réponse du fournisseur.');
      }
      throw new AiGatewayError('timeout', 'Le fournisseur IA n’a pas répondu à temps.');
    }
    throw new AiGatewayError('network', 'Fournisseur IA injoignable (réseau ou serveur arrêté).');
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
  if (response.status === 401 || response.status === 403) {
    throw new AiGatewayError('auth', 'Clé IA refusée par le fournisseur. Vérifie-la dans les réglages.');
  }
  if (response.status === 429) {
    const retry = Number(response.headers?.get?.('retry-after'));
    throw new AiGatewayError(
      'rate-limit',
      'Quota gratuit du fournisseur atteint pour le moment. Réessaie plus tard ou bascule en local.',
      Number.isFinite(retry) && retry > 0 ? Math.min(86400, Math.round(retry)) : undefined,
    );
  }
  if (!response.ok) {
    throw new AiGatewayError('provider', `Le fournisseur IA a répondu ${response.status}.`);
  }
  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new AiGatewayError('network', 'Réponse du fournisseur IA interrompue pendant la lecture.');
  }
  if (text.length > 1024 * 1024) throw new AiGatewayError('shape', 'Réponse du fournisseur IA anormalement grosse : refusée.');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new AiGatewayError('shape', 'Réponse du fournisseur IA illisible.');
  }
}

function headers(apiKey: string): Record<string, string> {
  const h: Record<string, string> = { 'content-type': 'application/json' };
  const key = apiKey.trim();
  if (key) h.authorization = `Bearer ${key}`;
  return h;
}

/** Un appel chat OpenAI-compatible. La clé n'apparaît que dans l'en-tête. */
export async function aiChat(
  config: AiGatewayConfig,
  apiKey: string,
  messages: AiChatMessage[],
  opts: { fetchFn?: FetchLike; timeoutMs?: number; maxTokens?: number; temperature?: number; signal?: AbortSignal } = {},
): Promise<AiChatResult> {
  const { baseUrl, model } = endpoint(config, apiKey);
  const cleanMessages = messages
    .filter((m) => m && typeof m.content === 'string' && m.content.trim())
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_PROMPT_CHARS) }));
  if (!cleanMessages.length) throw new AiGatewayError('config', 'Rien à demander à l’IA.');
  const data = await callJson(
    `${baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: headers(apiKey),
      body: JSON.stringify({
        model,
        messages: cleanMessages,
        temperature: Math.max(0, Math.min(2, opts.temperature ?? 0.7)),
        max_tokens: Math.max(16, Math.min(4096, Math.round(opts.maxTokens ?? 800))),
      }),
    },
    opts.fetchFn ?? ((input, init) => fetch(input, init)),
    opts.timeoutMs ?? 60000,
    opts.signal,
  );
  const root = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  const choices = Array.isArray(root.choices) ? root.choices : [];
  const first = (typeof choices[0] === 'object' && choices[0] !== null ? choices[0] : {}) as Record<string, unknown>;
  const message = (typeof first.message === 'object' && first.message !== null ? first.message : {}) as Record<string, unknown>;
  let text = '';
  if (typeof message.content === 'string') text = message.content;
  else if (Array.isArray(message.content)) {
    text = message.content
      .map((part) => {
        const p = (typeof part === 'object' && part !== null ? part : {}) as Record<string, unknown>;
        return typeof p.text === 'string' ? p.text : '';
      })
      .join('');
  }
  text = text.trim().slice(0, MAX_RESPONSE_CHARS);
  if (!text) throw new AiGatewayError('shape', 'Le fournisseur IA a répondu sans texte utilisable.');
  return {
    text,
    model: typeof root.model === 'string' && root.model ? root.model.slice(0, 200) : model,
    provenance: isLocalAiEndpoint(baseUrl) ? 'local' : 'cloud',
    baseUrl,
  };
}

/**
 * Un appel chat OpenAI-compatible avec outils (function calling). Socle
 * limité et honnête : le modèle peut DEMANDER des outils, mais rien n'est
 * exécuté ici — l'exécution, la validation des arguments, les budgets et
 * l'annulation vivent dans la boucle appelante (ai-tool-loop.ts), et le
 * branchement aux outils projet des agents vit dans agent-tools.ts avec les
 * mêmes garde-fous que Claude (rôles, budgets de croissance, commit/undo).
 * Tous les fournisseurs gratuits ne supportent pas les outils : un modèle
 * sans support répond en texte seul, ce qui est un résultat valide.
 */
export async function aiChatWithTools(
  config: AiGatewayConfig,
  apiKey: string,
  messages: AiToolMessage[],
  tools: AiToolDefinition[],
  opts: { fetchFn?: FetchLike; timeoutMs?: number; maxTokens?: number; temperature?: number; signal?: AbortSignal } = {},
): Promise<AiToolChatResult> {
  const { baseUrl, model } = endpoint(config, apiKey);
  const cleanTools = tools
    .filter((t) => t && /^[A-Za-z0-9_-]{1,64}$/.test(t.name))
    .slice(0, 64)
    .map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: String(t.description ?? '').slice(0, 1000),
        parameters: t.parameters && typeof t.parameters === 'object' ? t.parameters : { type: 'object', properties: {} },
      },
    }));
  const cleanMessages = messages.slice(-40).map((m) => {
    if (m.role === 'tool') {
      return { role: 'tool', tool_call_id: String(m.toolCallId ?? '').slice(0, 128), content: m.content.slice(0, MAX_PROMPT_CHARS) };
    }
    if (m.role === 'assistant' && m.toolCalls?.length) {
      return {
        role: 'assistant',
        content: m.content ? m.content.slice(0, MAX_PROMPT_CHARS) : null,
        tool_calls: m.toolCalls.slice(0, 16).map((call) => ({
          id: call.id.slice(0, 128),
          type: 'function',
          function: { name: call.name.slice(0, 64), arguments: call.argumentsJson.slice(0, MAX_PROMPT_CHARS) },
        })),
      };
    }
    return { role: m.role, content: m.content.slice(0, MAX_PROMPT_CHARS) };
  });
  if (!cleanMessages.length) throw new AiGatewayError('config', 'Rien à demander à l’IA.');
  const data = await callJson(
    `${baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: headers(apiKey),
      body: JSON.stringify({
        model,
        messages: cleanMessages,
        ...(cleanTools.length ? { tools: cleanTools, tool_choice: 'auto' } : {}),
        temperature: Math.max(0, Math.min(2, opts.temperature ?? 0.7)),
        max_tokens: Math.max(16, Math.min(16384, Math.round(opts.maxTokens ?? 4096))),
      }),
    },
    opts.fetchFn ?? ((input, init) => fetch(input, init)),
    opts.timeoutMs ?? 60000,
    opts.signal,
  );
  const root = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  const choices = Array.isArray(root.choices) ? root.choices : [];
  const first = (typeof choices[0] === 'object' && choices[0] !== null ? choices[0] : {}) as Record<string, unknown>;
  const message = (typeof first.message === 'object' && first.message !== null ? first.message : {}) as Record<string, unknown>;
  const text = typeof message.content === 'string' ? message.content.trim().slice(0, MAX_RESPONSE_CHARS) : '';
  const rawCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const toolCalls: AiToolCall[] = rawCalls.slice(0, 16).flatMap((raw, i) => {
    const call = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const fn = (typeof call.function === 'object' && call.function !== null ? call.function : {}) as Record<string, unknown>;
    const name = typeof fn.name === 'string' ? fn.name.slice(0, 64) : '';
    if (!name) return [];
    return [{
      id: typeof call.id === 'string' && call.id ? call.id.slice(0, 128) : `call-${i}`,
      name,
      argumentsJson: typeof fn.arguments === 'string' ? fn.arguments.slice(0, MAX_PROMPT_CHARS) : '{}',
    }];
  });
  if (!text && !toolCalls.length) {
    throw new AiGatewayError('shape', 'Le fournisseur IA a répondu sans texte ni appel d’outil utilisable.');
  }
  return {
    text,
    toolCalls,
    model: typeof root.model === 'string' && root.model ? root.model.slice(0, 200) : model,
    provenance: isLocalAiEndpoint(baseUrl) ? 'local' : 'cloud',
    baseUrl,
  };
}

export interface AiConnectionTest {
  ok: true;
  baseUrl: string;
  provenance: 'local' | 'cloud';
  models: string[];
  modelAvailable: boolean | null;
}

/** Teste l'endpoint via /models, sans envoyer de contenu utilisateur. */
export async function testAiConnection(
  config: AiGatewayConfig,
  apiKey: string,
  opts: { fetchFn?: FetchLike; timeoutMs?: number } = {},
): Promise<AiConnectionTest> {
  const baseUrl = normalizeAiBaseUrl(config.baseUrl);
  if (!baseUrl) throw new AiGatewayError('config', 'Adresse du fournisseur IA invalide (https requis hors réseau local).');
  const data = await callJson(
    `${baseUrl}/models`,
    { method: 'GET', headers: headers(apiKey) },
    opts.fetchFn ?? ((input, init) => fetch(input, init)),
    opts.timeoutMs ?? 15000,
  );
  const root = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  const list = Array.isArray(root.data) ? root.data : [];
  const models = list
    .map((m) => {
      const row = (typeof m === 'object' && m !== null ? m : {}) as Record<string, unknown>;
      return typeof row.id === 'string' ? row.id.slice(0, 200) : '';
    })
    .filter(Boolean)
    .slice(0, 200);
  const wanted = config.model.trim();
  return {
    ok: true,
    baseUrl,
    provenance: isLocalAiEndpoint(baseUrl) ? 'local' : 'cloud',
    models,
    modelAvailable: wanted ? models.includes(wanted) : null,
  };
}

export interface AiEmbeddingResult {
  embedding: number[];
  model: string;
  provenance: 'local' | 'cloud';
  baseUrl: string;
}

/**
 * Un embedding OpenAI-compatible, même validation d'endpoint/clé/budget 0 €
 * que aiChat : c'est le transport unique, y compris pour l'ancien gateway
 * CrewOS (src/crewos/core/ai.ts) qui délègue ici.
 */
export async function aiEmbedding(
  config: AiGatewayConfig,
  apiKey: string,
  input: string,
  opts: { fetchFn?: FetchLike; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<AiEmbeddingResult> {
  const { baseUrl, model } = endpoint(config, apiKey);
  const text = input.trim().slice(0, MAX_PROMPT_CHARS);
  if (!text) throw new AiGatewayError('config', 'Rien à vectoriser.');
  const data = await callJson(
    `${baseUrl}/embeddings`,
    { method: 'POST', headers: headers(apiKey), body: JSON.stringify({ model, input: text }) },
    opts.fetchFn ?? ((inputUrl, init) => fetch(inputUrl, init)),
    opts.timeoutMs ?? 30000,
    opts.signal,
  );
  const root = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  const rows = Array.isArray(root.data) ? root.data : [];
  const first = (typeof rows[0] === 'object' && rows[0] !== null ? rows[0] : {}) as Record<string, unknown>;
  const embedding = Array.isArray(first.embedding)
    ? first.embedding.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)).slice(0, 8192)
    : [];
  if (!embedding.length) throw new AiGatewayError('shape', 'Embedding absent de la réponse du fournisseur.');
  return {
    embedding,
    model: typeof root.model === 'string' && root.model ? root.model.slice(0, 200) : model,
    provenance: isLocalAiEndpoint(baseUrl) ? 'local' : 'cloud',
    baseUrl,
  };
}
