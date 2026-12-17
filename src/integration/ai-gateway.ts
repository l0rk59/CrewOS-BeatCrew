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

import type { AiGatewayConfig, AiPolicy, AiProviderId } from './ai-gateway-config';
export {
  DEFAULT_AI_GATEWAY, type AiGatewayConfig, type AiPolicy, type AiProviderId,
} from './ai-gateway-config';
export type AiSensitivity = 'public' | 'personal' | 'private-notes' | 'raw-audio';
export type AiTarget = 'local' | 'cloud' | 'rules' | 'ask';

/** Hôtes exacts des fournisseurs nommés à clé : pinning non négociable. */
export const AI_PROVIDER_PINNED_HOSTS: Partial<Record<AiProviderId, string>> = {
  groq: 'api.groq.com',
  openrouter: 'openrouter.ai',
};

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

/**
 * Étiquetage honnête d'un endpoint saisi dans les Réglages, au regard de
 * la CSP packagée (connect-src : https: + http loopback seulement).
 * http LAN = bloqué en packagé ; https LAN = un autre appareil du réseau
 * (les données quittent cette machine, certificat valide requis).
 */
export function aiEndpointReachNote(baseUrl: string): string {
  const clean = normalizeAiBaseUrl(baseUrl);
  if (!clean) return 'Adresse refusée : https requis hors réseau local, sans identifiants ni query/fragment.';
  const url = new URL(clean);
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const loopback = host === 'localhost' || host === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
  if (loopback) return 'Endpoint loopback : même machine, compatible CSP packagée (http loopback autorisé).';
  if (isLocalAiHost(host)) {
    return url.protocol === 'http:'
      ? 'Endpoint LAN en http : bloqué par la CSP en version packagée (seul http loopback passe) — non branché tant qu’un pont natif ne le porte pas. Utilise la même machine (localhost) ou https.'
      : 'Endpoint LAN en https : c’est un autre appareil de ton réseau, les demandes quittent cette machine (certificat valide requis, sinon échec). Ce n’est pas « local » au sens même machine.';
  }
  return 'Endpoint cloud https : seules les demandes autorisées par la politique y partent.';
}

/** Message honnête du mode « demander » (ask) : rien n'est parti. */
export const AI_ASK_HONEST_NOTE =
  'Mode « Demander » : aucun envoi n’a eu lieu. Autoriser envoie cette demande précise au cloud gratuit configuré (budget 0 € pour Groq/OpenRouter :free via le registre de quotas ; fournisseur personnalisé = quota/licence non vérifiés). Refuser ou ignorer = règles/local seulement, rien ne part.';

export interface AiRouteRequest {
  policy: AiPolicy;
  sensitivity: AiSensitivity;
  /** tâche lourde (long contexte, raisonnement) : candidate au cloud gratuit */
  heavy?: boolean;
  localAvailable: boolean;
  /**
   * Modèle embarqué opt-in prêt sur l'appareil (Qwen2.5 0.5B via
   * le runtime ONNX de src/localai) : compte comme local pour le
   * routage, provenance 'local', usages bornés (brief→JSON,
   * critique courte — jamais les notes ni les outils).
   */
  embeddedLocalAvailable?: boolean;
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
  const embeddedOnly = !req.localAvailable && req.embeddedLocalAvailable === true;
  const localAvailable = req.localAvailable || embeddedOnly;
  const localNote = embeddedOnly ? ' (modèle embarqué opt-in, sur l’appareil)' : '';
  // Notes privées et audio brut : jamais de cloud, même avec un drapeau
  // d'approbation (trop facile à poser par erreur dans un appelant).
  if (req.sensitivity === 'private-notes' || req.sensitivity === 'raw-audio') {
    if (localAvailable) return { target: 'local', reason: `Notes privées/audio brut : IA locale uniquement, sans exception${localNote}.` };
    return { target: 'rules', reason: 'Notes privées/audio brut et pas d’IA locale : règles locales, aucun envoi cloud.' };
  }
  if (sensitive && req.userApprovedCloud !== true) {
    if (localAvailable) return { target: 'local', reason: `Données sensibles : IA locale uniquement${localNote}.` };
    return { target: 'rules', reason: 'Données sensibles et pas d’IA locale : règles locales, aucun envoi cloud.' };
  }
  if (req.policy === 'local') {
    return localAvailable
      ? { target: 'local', reason: `Politique locale uniquement${localNote}.` }
      : { target: 'rules', reason: 'Politique locale et pas d’IA locale joignable : règles locales.' };
  }
  if (req.policy === 'ask' && req.userApprovedCloud !== true) {
    if (localAvailable && !req.heavy) return { target: 'local', reason: 'Tâche légère traitée en local sans déranger.' };
    if (req.cloudAvailable) return { target: 'ask', reason: 'Politique « demander » : autorisation requise avant le cloud gratuit.' };
    return localAvailable
      ? { target: 'local', reason: 'Pas de cloud configuré : IA locale.' }
      : { target: 'rules', reason: 'Aucun moteur IA configuré : règles locales.' };
  }
  if (req.policy === 'cloud' || req.userApprovedCloud === true) {
    if (req.cloudAvailable) return { target: 'cloud', reason: req.userApprovedCloud === true ? 'Envoi cloud autorisé explicitement.' : 'Politique cloud gratuit en priorité.' };
    return localAvailable
      ? { target: 'local', reason: 'Cloud indisponible : repli sur l’IA locale.' }
      : { target: 'rules', reason: 'Cloud indisponible : règles locales.' };
  }
  // hybride
  if (req.heavy && req.cloudAvailable) return { target: 'cloud', reason: 'Tâche lourde non sensible : cloud gratuit.' };
  if (localAvailable) return { target: 'local', reason: `Hybride : local d’abord${localNote}.` };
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
  /** En-têtes rate-limit du fournisseur, si présents (quota auto). */
  rateLimit?: AiRateLimitInfo;
}

/** Quota lu dans les en-têtes de réponse (x-ratelimit-*, retry-after). */
export interface AiRateLimitInfo {
  remainingRequests?: number;
  remainingTokens?: number;
  retryAfterSeconds?: number;
}

/** Parse les en-têtes rate-limit usuels (Groq/OpenRouter/OpenAI). */
export function parseRateLimitHeaders(headers: { get(name: string): string | null } | undefined | null): AiRateLimitInfo | undefined {
  if (!headers?.get) return undefined;
  const num = (name: string): number | undefined => {
    const raw = headers.get(name);
    if (raw === null || raw.trim() === '') return undefined;
    const v = Number(raw);
    return Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined;
  };
  const info: AiRateLimitInfo = {
    remainingRequests: num('x-ratelimit-remaining-requests') ?? num('x-ratelimit-remaining'),
    remainingTokens: num('x-ratelimit-remaining-tokens'),
    retryAfterSeconds: num('retry-after'),
  };
  return info.remainingRequests !== undefined || info.remainingTokens !== undefined
    || info.retryAfterSeconds !== undefined ? info : undefined;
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
  readonly rateLimit?: AiRateLimitInfo;
  constructor(kind: AiGatewayError['kind'], message: string, retryAfterSeconds?: number, rateLimit?: AiRateLimitInfo) {
    super(message);
    this.name = 'AiGatewayError';
    this.kind = kind;
    this.retryAfterSeconds = retryAfterSeconds;
    this.rateLimit = rateLimit;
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
  // Host pinning : une clé de fournisseur nommé ne part que vers son hôte
  // officiel (ou l'hôte épinglé explicite pour Gemini/Cloudflare en
  // 'custom'). Modifier l'URL ne doit jamais détourner la clé.
  const pinnedHost = (config.pinnedHost?.trim().toLowerCase() || AI_PROVIDER_PINNED_HOSTS[config.provider] || '');
  if (pinnedHost) {
    let host: string;
    try { host = new URL(baseUrl).hostname.toLowerCase(); } catch { host = ''; }
    if (host !== pinnedHost) {
      throw new AiGatewayError('config', `Hôte ${host || 'inconnu'} refusé : la clé de ce fournisseur ne part que vers ${pinnedHost}.`);
    }
  }
  // Fournisseur local nommé (Ollama/LM Studio) + URL externe : l'appel est
  // reclassé cloud par la provenance, mais une clé saisie pour le local ne
  // doit jamais suivre vers l'extérieur.
  if ((config.provider === 'ollama' || config.provider === 'lmstudio') && apiKey.trim() && !isLocalAiEndpoint(baseUrl)) {
    throw new AiGatewayError('config', 'URL externe pour un fournisseur local : clé refusée (reclassé cloud, sans la clé locale). Retire la clé ou choisis le fournisseur cloud correspondant.');
  }
  return { baseUrl, model };
}

const MAX_JSON_BYTES = 1024 * 1024;

/**
 * Lit un corps de réponse en flux, plafond dur en octets : un fournisseur
 * (ou un MITM local) ne peut ni épuiser la mémoire ni faire durer la
 * lecture au-delà du timeout de l'appel (le timer couvre les en-têtes ET
 * le corps). Repli text() borné pour les mocks sans ReadableStream.
 */
export async function readBoundedBody(
  response: Response,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    try { await response.body?.cancel(); } catch { /* déjà fermé */ }
    throw new AiGatewayError('shape', 'Réponse anormalement grosse : refusée avant lecture.');
  }
  const reader = response.body?.getReader?.();
  if (!reader) {
    if (typeof response.text !== 'function') return new Uint8Array();
    const text = await new Promise<string>((resolve, reject) => {
      const onAbort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      if (signal?.aborted) { onAbort(); return; }
      signal?.addEventListener('abort', onAbort, { once: true });
      response.text().then(
        (t) => { signal?.removeEventListener('abort', onAbort); resolve(t); },
        (e) => { signal?.removeEventListener('abort', onAbort); reject(e); },
      );
    });
    const bytes = new TextEncoder().encode(text);
    if (bytes.length > maxBytes) throw new AiGatewayError('shape', 'Réponse anormalement grosse : refusée.');
    return bytes;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    // Course contre l'abandon : un flux qui ignore le signal (serveur qui
    // goutte indéfiniment) ne doit pas dépasser le timeout de l'appel.
    const { done, value } = await new Promise<{ done: boolean; value?: Uint8Array }>((resolve, reject) => {
      const onAbort = () => {
        reader.cancel().catch(() => undefined);
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      };
      if (signal?.aborted) { onAbort(); return; }
      signal?.addEventListener('abort', onAbort, { once: true });
      reader.read().then(
        (r) => { signal?.removeEventListener('abort', onAbort); resolve(r); },
        (e) => { signal?.removeEventListener('abort', onAbort); reject(e); },
      );
    });
    if (done) break;
    if (!value) continue;
    total += value.length;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch { /* déjà fermé */ }
      throw new AiGatewayError('shape', 'Réponse anormalement grosse : lecture interrompue au plafond.');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
  return out;
}

async function callJson(
  url: string,
  init: RequestInit,
  fetchFn: FetchLike,
  timeoutMs: number,
  externalSignal?: AbortSignal,
  out?: { rateLimit?: AiRateLimitInfo },
): Promise<unknown> {
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (externalSignal?.aborted) controller.abort();
  else externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(1000, Math.min(120000, timeoutMs)));
  const abortError = () => (!timedOut && externalSignal?.aborted
    ? new AiGatewayError('aborted', 'Appel IA arrêté avant la réponse du fournisseur.')
    : new AiGatewayError('timeout', 'Le fournisseur IA n’a pas répondu à temps (en-têtes ou corps).'));
  try {
    // Redirections suivies à la main, même hôte uniquement : un 30x vers un
    // autre hôte ne doit jamais emporter l'en-tête Authorization (clé
    // épinglée) ni changer silencieusement de provenance.
    let currentUrl = url;
    let response: Response | null = null;
    for (let hop = 0; hop <= 3; hop++) {
      try {
        response = await fetchFn(currentUrl, { ...init, redirect: 'manual', signal: controller.signal });
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') throw abortError();
        throw new AiGatewayError('network', 'Fournisseur IA injoignable (réseau ou serveur arrêté).');
      }
      if (response.status < 300 || response.status >= 400) break;
      const location = response.headers?.get?.('location') ?? '';
      try { await response.body?.cancel(); } catch { /* déjà fermé */ }
      if (hop === 3 || !location) {
        throw new AiGatewayError('provider', 'Redirection du fournisseur IA refusée (boucle ou sans destination).');
      }
      let next: URL;
      try { next = new URL(location, currentUrl); } catch {
        throw new AiGatewayError('provider', 'Redirection du fournisseur IA illisible : refusée.');
      }
      const current = new URL(currentUrl);
      if (next.origin !== current.origin || next.username || next.password) {
        throw new AiGatewayError('provider', `Redirection vers ${next.host} refusée : la clé et les données restent sur ${current.host}.`);
      }
      currentUrl = next.href;
      response = null;
    }
    if (!response) throw new AiGatewayError('provider', 'Redirection du fournisseur IA refusée.');
    const rateLimit = parseRateLimitHeaders(response.headers);
    if (out && rateLimit) out.rateLimit = rateLimit;
    if (response.status === 401 || response.status === 403) {
      try { await response.body?.cancel(); } catch { /* déjà fermé */ }
      throw new AiGatewayError('auth', 'Clé IA refusée par le fournisseur. Vérifie-la dans les réglages.');
    }
    if (response.status === 429) {
      const retry = Number(response.headers?.get?.('retry-after'));
      try { await response.body?.cancel(); } catch { /* déjà fermé */ }
      throw new AiGatewayError(
        'rate-limit',
        'Quota gratuit du fournisseur atteint pour le moment. Réessaie plus tard ou bascule en local.',
        Number.isFinite(retry) && retry > 0 ? Math.min(86400, Math.round(retry)) : undefined,
        rateLimit,
      );
    }
    if (!response.ok) {
      try { await response.body?.cancel(); } catch { /* déjà fermé */ }
      throw new AiGatewayError('provider', `Le fournisseur IA a répondu ${response.status}.`);
    }
    let bytes: Uint8Array;
    try {
      bytes = await readBoundedBody(response, MAX_JSON_BYTES, controller.signal);
    } catch (e) {
      if (e instanceof AiGatewayError) throw e;
      if ((e as Error)?.name === 'AbortError' || controller.signal.aborted) throw abortError();
      throw new AiGatewayError('network', 'Réponse du fournisseur IA interrompue pendant la lecture.');
    }
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    } catch {
      throw new AiGatewayError('shape', 'Réponse du fournisseur IA illisible.');
    }
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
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
  const meta: { rateLimit?: AiRateLimitInfo } = {};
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
    meta,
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
    ...(meta.rateLimit ? { rateLimit: meta.rateLimit } : {}),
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
  const meta: { rateLimit?: AiRateLimitInfo } = {};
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
    meta,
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
  // Même validation que les appels réels (pinning d'hôte de la clé, budget
  // 0 € OpenRouter, clé requise) : le test de connexion ne doit pas être le
  // chemin qui envoie la clé vers un hôte arbitraire. Modèle optionnel ici
  // (le test sert justement à lister les modèles), d'où le repli.
  const { baseUrl } = endpoint({ ...config, model: config.model.trim() || 'test-connexion:free' }, apiKey);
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
