// Client API Anthropic interne — remplace @anthropic-ai/sdk dans le bundle
// (lot E marge bundle : le SDK pesait ~390 Ko attribués / ~83 Ko gzip
// embarqués pour deux usages réels, beta.messages.stream et
// models.retrieve, son constructeur tirant tool runners, environnements,
// tracing et credentials que le treeshake ne peut pas écarter ; même
// précédent que zod remplacé par schema.ts en vague 4).
//
// Surface et comportement repris du SDK installé (1.17.0), relevés dans
// ses sources : en-têtes (Authorization Bearer, anthropic-version
// 2026-10-21, anthropic-dangerous-direct-browser-access, anthropic-beta
// depuis `betas`, X-Stainless-Retry-Count/Timeout), timeout de 600 s
// jusqu'aux en-têtes de réponse, retries (x-should-retry, 408/409/429/
// >=500 et erreurs de connexion, retry-after[-ms] sinon backoff
// 0,5 s * 2^n plafonné 8 s avec jitter 25 %), classes d'erreur par
// statut et format de message, accumulation SSE du message (blocs
// texte/thinking+signature/tool_use en JSON partiel, citations,
// compaction, bloc fallback qui renomme le modèle, usage fusionné en
// écrasement), événement `error` en cours de flux en APIError sans
// statut, JSON d'outil illisible en AnthropicError (la crew relance le
// tour), abort utilisateur en APIUserAbortError. Les tests
// tests/claude-client.test.ts prouvent chaque point sur fetch simulé ;
// la crew et ses tests à faux client sont inchangés.

export interface BetaUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  [key: string]: unknown;
}

export interface BetaTextBlock {
  type: 'text';
  text: string;
  citations?: unknown[] | null;
  [key: string]: unknown;
}

export interface BetaThinkingBlock {
  type: 'thinking';
  thinking: string;
  signature: string;
  [key: string]: unknown;
}

export interface BetaToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: unknown;
  [key: string]: unknown;
}

/**
 * Blocs de contenu typés : ceux que la crew lit. Tout autre bloc renvoyé
 * par l'API (fallback, compaction, server tools…) est conservé tel quel
 * à l'exécution dans le message accumulé — donc renvoyé intact dans
 * l'historique, signature comprise — mais n'apparaît pas dans ce type.
 */
export type BetaContentBlock = BetaTextBlock | BetaThinkingBlock | BetaToolUseBlock;

export interface BetaMessage {
  id: string;
  type: 'message';
  role: 'assistant';
  model: string;
  content: BetaContentBlock[];
  stop_reason: string | null;
  stop_sequence: string | null;
  usage: BetaUsage;
  [key: string]: unknown;
}

export interface BetaToolResultBlockParam {
  type: 'tool_result';
  tool_use_id: string;
  content?: string;
  is_error?: boolean;
  [key: string]: unknown;
}

export type BetaContentBlockParam =
  | BetaTextBlock
  | BetaThinkingBlock
  | BetaToolUseBlock
  | BetaToolResultBlockParam;

export interface BetaMessageParam {
  role: 'user' | 'assistant';
  content: string | BetaContentBlockParam[];
}

export interface BetaTool {
  name: string;
  description?: string;
  input_schema: { type: 'object'; properties?: Record<string, unknown>; required?: string[]; [key: string]: unknown };
  eager_input_streaming?: boolean;
  [key: string]: unknown;
}

export interface BetaMessageStreamParams {
  model: string;
  max_tokens: number;
  messages: BetaMessageParam[];
  system?: Array<{ type: 'text'; text: string; [key: string]: unknown }>;
  tools?: BetaTool[];
  thinking?: { type: 'adaptive'; display?: string; [key: string]: unknown };
  output_config?: { effort?: string; [key: string]: unknown };
  cache_control?: { type: 'ephemeral'; [key: string]: unknown };
  betas?: string[];
  fallbacks?: 'default' | Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface ModelInfo {
  id: string;
  display_name?: string;
  [key: string]: unknown;
}

// --- Erreurs : mêmes classes, mêmes noms, même format de message que le SDK.

interface ErrorBody {
  error?: { type?: string; message?: string; details?: { error_code?: unknown; [key: string]: unknown } };
  message?: unknown;
  request_id?: unknown;
  [key: string]: unknown;
}

export class AnthropicError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    Object.defineProperty(this, 'name', { value: new.target.name, writable: true, configurable: true });
  }
}

export class APIError extends AnthropicError {
  readonly status: number | undefined;
  readonly headers: Headers | undefined;
  readonly requestID: string | null | undefined;
  readonly error: ErrorBody | undefined;
  readonly type: string | null;
  readonly apiMessage: string | null;

  constructor(status: number | undefined, error: ErrorBody | undefined, message: string | undefined, headers: Headers | undefined, type?: string, requestPath?: string) {
    super(APIError.makeMessage(status, error, message, headers, requestPath));
    this.status = status;
    this.headers = headers;
    this.requestID = headers?.get('request-id');
    this.error = error;
    this.apiMessage = error?.error?.message ?? null;
    this.type = type ?? error?.error?.type ?? null;
  }

  private static makeMessage(
    status: number | undefined,
    error: ErrorBody | undefined,
    message: string | undefined,
    headers: Headers | undefined,
    requestPath: string | undefined,
  ): string {
    const apiMessage = error?.error?.message;
    const msg =
      typeof apiMessage === 'string' && apiMessage
        ? apiMessage
        : error?.message
          ? typeof error.message === 'string'
            ? error.message
            : JSON.stringify(error.message)
          : error
            ? JSON.stringify(error)
            : message;
    const values = (
      [
        ['error_code', error?.error?.details?.error_code],
        ['request_id', headers?.get('request-id') || error?.request_id],
        ['path', requestPath],
        ['type', error?.error?.type],
      ] as Array<[string, unknown]>
    ).flatMap(([label, value]) => (typeof value === 'string' && value ? [`${label}: ${value}`] : []));
    const brackets = values.length ? ` (${values.join(', ')})` : '';
    const details = error?.error?.details;
    const hasMoreThanCode =
      details != null &&
      (typeof details !== 'object' || Array.isArray(details) || Object.keys(details).some((key) => key !== 'error_code'));
    const suffix = msg === apiMessage && hasMoreThanCode ? `${brackets}\n\n${JSON.stringify(details, null, 2)}` : brackets;
    if (status && msg) return `${status} ${msg}${suffix}`;
    if (status) return `${status} status code (no body)${suffix}`;
    if (msg) return `${msg}${suffix}`;
    return `(no status code or body)${suffix}`;
  }

  static generate(status: number, error: ErrorBody | undefined, message: string | undefined, headers: Headers, requestPath: string): APIError {
    const errorClass = STATUS_ERROR_CLASSES.get(status);
    if (errorClass) return new errorClass(status, error, message, headers, undefined, requestPath);
    if (status >= 500) return new InternalServerError(status, error, message, headers, undefined, requestPath);
    return new APIError(status, error, message, headers, undefined, requestPath);
  }
}

export class APIUserAbortError extends APIError {
  constructor(message = 'Request was aborted.') {
    super(undefined, undefined, message, undefined);
  }
}

export class APIConnectionError extends APIError {
  constructor(message = 'Connection error.', cause?: unknown) {
    super(undefined, undefined, message, undefined);
    if (cause) this.cause = cause;
  }
}

export class APIConnectionTimeoutError extends APIConnectionError {
  constructor(message = 'Request timed out.') {
    super(message);
  }
}

export class BadRequestError extends APIError {}
export class AuthenticationError extends APIError {}
export class PaymentRequiredError extends APIError {}
export class PermissionDeniedError extends APIError {}
export class NotFoundError extends APIError {}
export class RequestTimeoutError extends APIError {}
export class ConflictError extends APIError {}
export class PreconditionFailedError extends APIError {}
export class ContentTooLargeError extends APIError {}
export class UnprocessableEntityError extends APIError {}
export class RateLimitError extends APIError {}
export class RequestHeaderFieldsTooLargeError extends APIError {}
export class ClientClosedRequestError extends APIError {}
export class InternalServerError extends APIError {}
export class NotImplementedError extends InternalServerError {}
export class ServiceUnavailableError extends InternalServerError {}
export class GatewayTimeoutError extends InternalServerError {}
export class OverloadedError extends InternalServerError {}

const STATUS_ERROR_CLASSES = new Map<number, typeof APIError>([
  [400, BadRequestError],
  [401, AuthenticationError],
  [402, PaymentRequiredError],
  [403, PermissionDeniedError],
  [404, NotFoundError],
  [408, RequestTimeoutError],
  [409, ConflictError],
  [412, PreconditionFailedError],
  [413, ContentTooLargeError],
  [422, UnprocessableEntityError],
  [429, RateLimitError],
  [431, RequestHeaderFieldsTooLargeError],
  [499, ClientClosedRequestError],
  [501, NotImplementedError],
  [503, ServiceUnavailableError],
  [504, GatewayTimeoutError],
  [529, OverloadedError],
]);

const BASE_URL = 'https://api.anthropic.com';
const TIMEOUT_MS = 600_000;

function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'name' in err && err.name === 'AbortError';
}

/** Résout après ms, ou dès l'abort (comme le SDK : l'appelant revérifie le signal). */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function describeFetchFailure(err: unknown): string {
  let innermost = err as { cause?: unknown; code?: unknown; name?: unknown };
  const seen = new Set<unknown>();
  while (typeof innermost?.cause === 'object' && innermost.cause !== null && !seen.has(innermost.cause)) {
    seen.add(innermost);
    innermost = innermost.cause as typeof innermost;
  }
  return typeof innermost?.code === 'string' ? innermost.code : typeof innermost?.name === 'string' ? innermost.name : 'Error';
}

export interface AnthropicOptions {
  apiKey: string;
  dangerouslyAllowBrowser?: boolean;
  maxRetries?: number;
  baseURL?: string;
  fetch?: typeof fetch;
}

interface RequestSpec {
  method: 'GET' | 'POST';
  path: string;
  body?: Record<string, unknown>;
  betas?: string[];
  signal?: AbortSignal;
}

export class Anthropic {
  static AnthropicError = AnthropicError;
  static APIError = APIError;
  static APIUserAbortError = APIUserAbortError;
  static APIConnectionError = APIConnectionError;
  static APIConnectionTimeoutError = APIConnectionTimeoutError;
  static BadRequestError = BadRequestError;
  static AuthenticationError = AuthenticationError;
  static PaymentRequiredError = PaymentRequiredError;
  static PermissionDeniedError = PermissionDeniedError;
  static NotFoundError = NotFoundError;
  static RequestTimeoutError = RequestTimeoutError;
  static ConflictError = ConflictError;
  static PreconditionFailedError = PreconditionFailedError;
  static ContentTooLargeError = ContentTooLargeError;
  static UnprocessableEntityError = UnprocessableEntityError;
  static RateLimitError = RateLimitError;
  static RequestHeaderFieldsTooLargeError = RequestHeaderFieldsTooLargeError;
  static ClientClosedRequestError = ClientClosedRequestError;
  static InternalServerError = InternalServerError;
  static NotImplementedError = NotImplementedError;
  static ServiceUnavailableError = ServiceUnavailableError;
  static GatewayTimeoutError = GatewayTimeoutError;
  static OverloadedError = OverloadedError;

  private readonly apiKey: string;
  private readonly dangerouslyAllowBrowser: boolean;
  private readonly maxRetries: number;
  private readonly baseURL: string;
  private readonly fetchFn: typeof fetch;

  readonly beta = {
    messages: {
      stream: (params: BetaMessageStreamParams, options?: { signal?: AbortSignal }): MessageStream =>
        new MessageStream(this, params, options?.signal),
    },
  };

  readonly models = {
    retrieve: async (modelID: string): Promise<ModelInfo> => {
      const response = await this.request({ method: 'GET', path: `/v1/models/${encodeURIComponent(modelID)}` });
      return (await response.json()) as ModelInfo;
    },
  };

  constructor(options: AnthropicOptions) {
    this.apiKey = options.apiKey;
    this.dangerouslyAllowBrowser = options.dangerouslyAllowBrowser ?? false;
    this.maxRetries = options.maxRetries ?? 2;
    this.baseURL = (options.baseURL ?? BASE_URL).replace(/\/$/, '');
    this.fetchFn = options.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
  }

  /** Requête avec la politique de retry du SDK ; rend la réponse OK non consommée. */
  async request(spec: RequestSpec): Promise<Response> {
    const url = `${this.baseURL}${spec.path}`;
    let retriesRemaining = this.maxRetries;
    for (;;) {
      if (spec.signal?.aborted) throw new APIUserAbortError();
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      spec.signal?.addEventListener('abort', onAbort, { once: true });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, TIMEOUT_MS);
      let response: Response;
      try {
        response = await this.fetchFn(url, {
          method: spec.method,
          headers: {
            Accept: 'application/json',
            ...(spec.body ? { 'Content-Type': 'application/json' } : {}),
            Authorization: `Bearer ${this.apiKey}`,
            'anthropic-version': '2026-10-21',
            ...(this.dangerouslyAllowBrowser ? { 'anthropic-dangerous-direct-browser-access': 'true' } : {}),
            ...(spec.betas?.length ? { 'anthropic-beta': spec.betas.join(',') } : {}),
            'X-Stainless-Retry-Count': String(this.maxRetries - retriesRemaining),
            'X-Stainless-Timeout': String(Math.trunc(TIMEOUT_MS / 1000)),
          },
          ...(spec.body ? { body: JSON.stringify(spec.body) } : {}),
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        spec.signal?.removeEventListener('abort', onAbort);
        if (spec.signal?.aborted) throw new APIUserAbortError();
        const isTimeout = timedOut || isAbortError(err) || /timed? ?out/i.test(String(err) + ('cause' in (err as object) ? String((err as { cause?: unknown }).cause) : ''));
        if (retriesRemaining > 0) {
          retriesRemaining -= 1;
          await sleep(this.retryDelayMs(retriesRemaining), spec.signal);
          continue;
        }
        const host = new URL(url).host;
        if (isTimeout) {
          throw new APIConnectionTimeoutError(`Request to ${host} timed out${timedOut ? ` after ${TIMEOUT_MS / 1000}s` : ''}`);
        }
        throw new APIConnectionError(`Connection to ${host} failed: ${describeFetchFailure(err)}`, err);
      }
      clearTimeout(timer);
      spec.signal?.removeEventListener('abort', onAbort);
      if (response.ok) return response;
      if (retriesRemaining > 0 && shouldRetry(response)) {
        retriesRemaining -= 1;
        const delay = retryAfterMs(response.headers) ?? this.retryDelayMs(retriesRemaining);
        await response.body?.cancel().catch(() => undefined);
        await sleep(delay, spec.signal);
        continue;
      }
      const errText = await response.text().catch((err: unknown) => (err instanceof Error ? err.message : String(err)));
      let errJSON: ErrorBody | undefined;
      try {
        errJSON = JSON.parse(errText) as ErrorBody;
      } catch {
        errJSON = undefined;
      }
      throw APIError.generate(response.status, errJSON, errJSON ? undefined : errText, response.headers, spec.path);
    }
  }

  /** Backoff par défaut du SDK : 0,5 s * 2^n (n = retries déjà faits), plafond 8 s, jitter jusqu'à -25 %. */
  private retryDelayMs(retriesRemaining: number): number {
    const numRetries = this.maxRetries - retriesRemaining;
    const sleepSeconds = Math.min(0.5 * Math.pow(2, numRetries), 8.0);
    return sleepSeconds * (1 - Math.random() * 0.25) * 1000;
  }
}

function shouldRetry(response: Response): boolean {
  const header = response.headers.get('x-should-retry');
  if (header === 'true') return true;
  if (header === 'false') return false;
  return response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500;
}

function retryAfterMs(headers: Headers): number | undefined {
  const retryAfterMsHeader = headers.get('retry-after-ms');
  if (retryAfterMsHeader) {
    const timeoutMs = parseFloat(retryAfterMsHeader);
    if (!Number.isNaN(timeoutMs) && timeoutMs > 0 && timeoutMs <= 2 ** 31 - 1) return timeoutMs;
  }
  const retryAfterHeader = headers.get('retry-after');
  if (retryAfterHeader) {
    const timeoutSeconds = parseFloat(retryAfterHeader);
    const timeoutMs = !Number.isNaN(timeoutSeconds) ? timeoutSeconds * 1000 : Date.parse(retryAfterHeader) - Date.now();
    if (timeoutMs > 0 && timeoutMs <= 2 ** 31 - 1) return timeoutMs;
  }
  return undefined;
}

// --- Stream de message : accumulation SSE identique au BetaMessageStream du SDK.

interface StreamEvent {
  type: string;
  index?: number;
  message?: BetaMessage;
  content_block?: BetaContentBlock;
  delta?: { type: string; [key: string]: unknown };
  usage?: Record<string, unknown>;
  [key: string]: unknown;
}

const TOOL_INPUT_BLOCKS = new Set(['tool_use', 'server_tool_use', 'mcp_tool_use']);

export class MessageStream {
  private readonly thinkingListeners: Array<(delta: string, snapshot: string) => void> = [];
  private readonly done: Promise<BetaMessage>;

  constructor(client: Anthropic, params: BetaMessageStreamParams, signal?: AbortSignal) {
    this.done = this.run(client, params, signal);
    // Comme le SDK : pas de rejet non géré si l'appelant n'attend jamais finalMessage().
    this.done.catch(() => undefined);
  }

  on(event: 'thinking', listener: (delta: string, snapshot: string) => void): this {
    if (event === 'thinking') this.thinkingListeners.push(listener);
    return this;
  }

  async finalMessage(): Promise<BetaMessage> {
    return this.done;
  }

  private async run(client: Anthropic, params: BetaMessageStreamParams, signal?: AbortSignal): Promise<BetaMessage> {
    const { betas, ...rest } = params;
    let response: Response;
    try {
      response = await client.request({
        method: 'POST',
        path: '/v1/messages',
        body: { ...rest, stream: true },
        betas,
        signal,
      });
    } catch (err) {
      throw wrapStreamError(err, signal);
    }
    if (!response.body) throw new AnthropicError('request ended without sending any chunks');
    let snapshot: BetaMessage | undefined;
    let final: BetaMessage | undefined;
    const jsonBuffers = new Map<number, string>();
    try {
      for await (const event of iterSSE(response.body, response.headers, signal)) {
        snapshot = this.accumulate(event, snapshot, jsonBuffers);
        if (event.type === 'message_stop' && snapshot) final = snapshot;
      }
    } catch (err) {
      throw wrapStreamError(err, signal);
    }
    if (signal?.aborted) throw new APIUserAbortError();
    if (!final) throw new AnthropicError('stream ended without producing a Message with role=assistant');
    return final;
  }

  private accumulate(event: StreamEvent, snapshot: BetaMessage | undefined, jsonBuffers: Map<number, string>): BetaMessage | undefined {
    if (event.type === 'message_start') {
      if (snapshot) throw new AnthropicError(`Unexpected event order, got ${event.type} before receiving "message_stop"`);
      return event.message;
    }
    if (!snapshot) return snapshot;
    switch (event.type) {
      case 'message_stop':
        return snapshot;
      case 'message_delta': {
        const delta: Record<string, unknown> = event.delta ?? {};
        snapshot.stop_reason = (delta.stop_reason as string | null) ?? null;
        snapshot.stop_sequence = (delta.stop_sequence as string | null) ?? null;
        if ('stop_details' in delta) snapshot.stop_details = delta.stop_details;
        if (delta.container != null) snapshot.container = delta.container;
        if (event.context_management != null) snapshot.context_management = event.context_management;
        if (event.input_transformations != null) snapshot.input_transformations = event.input_transformations;
        const usage = event.usage ?? {};
        snapshot.usage.output_tokens = usage.output_tokens as number;
        // Compteurs cumulatifs du message entier, omis quand ils ne s'appliquent
        // pas : écraser quand présents, ne jamais additionner.
        for (const key of ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'server_tool_use', 'iterations', 'fallback_credit', 'output_tokens_details']) {
          if (usage[key] != null) snapshot.usage[key] = usage[key];
        }
        return snapshot;
      }
      case 'content_block_start': {
        const block = event.content_block as BetaContentBlock;
        snapshot.content.push(block);
        if ((block.type as string) === 'fallback') {
          // Le bloc fallback du dernier saut nomme le modèle qui a servi la réponse.
          const to = (block as { to?: { model?: string } }).to;
          if (to?.model) snapshot.model = to.model;
        }
        return snapshot;
      }
      case 'content_block_delta': {
        const index = event.index as number;
        const block = snapshot.content.at(index);
        const delta = event.delta as { type: string; [key: string]: unknown };
        switch (delta.type) {
          case 'text_delta':
            if (block?.type === 'text') {
              const text = (block.text || '') + (delta.text as string);
              snapshot.content[index] = { ...block, text };
            }
            break;
          case 'citations_delta':
            if (block?.type === 'text') {
              snapshot.content[index] = { ...block, citations: [...(block.citations ?? []), delta.citation] };
            }
            break;
          case 'input_json_delta':
            if (block && TOOL_INPUT_BLOCKS.has(block.type)) {
              jsonBuffers.set(index, (jsonBuffers.get(index) ?? '') + (delta.partial_json as string));
            }
            break;
          case 'thinking_delta':
            if (block?.type === 'thinking') {
              const thinking = block.thinking + (delta.thinking as string);
              snapshot.content[index] = { ...block, thinking };
              for (const listener of this.thinkingListeners) listener(delta.thinking as string, thinking);
            }
            break;
          case 'signature_delta':
            if (block?.type === 'thinking') {
              snapshot.content[index] = { ...block, signature: delta.signature as string };
            }
            break;
          case 'compaction_delta':
            if (block && (block.type as string) === 'compaction') {
              const next: Record<string, unknown> = { ...(block as Record<string, unknown>), content: delta.content };
              if ('encrypted_content' in delta) next.encrypted_content = delta.encrypted_content;
              snapshot.content[index] = next as BetaContentBlock;
            }
            break;
          default:
            break;
        }
        return snapshot;
      }
      case 'content_block_stop': {
        const index = event.index as number;
        const block = snapshot.content.at(index);
        if (block && TOOL_INPUT_BLOCKS.has(block.type) && jsonBuffers.has(index)) {
          const jsonBuf = jsonBuffers.get(index) as string;
          let input: unknown;
          try {
            input = JSON.parse(jsonBuf);
          } catch (err) {
            throw new AnthropicError(
              `Unable to parse tool parameter JSON from model. Please retry your request or adjust your prompt. Error: ${err}. JSON: ${jsonBuf}`,
            );
          }
          snapshot.content[index] = { ...block, input } as BetaContentBlock;
        }
        return snapshot;
      }
      default:
        return snapshot;
    }
  }
}

/** Le SDK enveloppe toute erreur non-Anthropic du flux en AnthropicError (cause conservée) ; l'abort devient APIUserAbortError. */
function wrapStreamError(err: unknown, signal?: AbortSignal): unknown {
  if (signal?.aborted || isAbortError(err)) return new APIUserAbortError();
  if (err instanceof AnthropicError) return err;
  if (err instanceof Error) {
    const wrapped = new AnthropicError(err.message);
    wrapped.cause = err;
    return wrapped;
  }
  return new AnthropicError(String(err));
}

/** Itère les événements SSE JSON ; ping et événements sans nom ignorés, `error` levé en APIError sans statut (comme le SDK). */
async function* iterSSE(body: ReadableStream<Uint8Array>, headers: Headers, signal?: AbortSignal): AsyncGenerator<StreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const onAbort = () => void reader.cancel().catch(() => undefined);
  signal?.addEventListener('abort', onAbort, { once: true });
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      for (;;) {
        const match = /\r\n\r\n|\n\n|\r\r/.exec(buffer);
        if (!match) break;
        const raw = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        const event = parseSSE(raw, headers);
        if (event) yield event;
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const event = parseSSE(buffer, headers);
      if (event) yield event;
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
}

function parseSSE(raw: string, headers: Headers): StreamEvent | undefined {
  let eventName: string | null = null;
  const dataLines: string[] = [];
  for (const line of raw.split(/\r\n|\n|\r/)) {
    if (line.startsWith('event:')) eventName = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
  }
  if (eventName === 'ping' || eventName === null) return undefined;
  const data = dataLines.join('\n');
  if (eventName === 'error') {
    let body: ErrorBody | undefined;
    try {
      body = JSON.parse(data) as ErrorBody;
    } catch {
      body = undefined;
    }
    throw new APIError(undefined, body, body ? undefined : data, headers, body?.error?.type);
  }
  if (!data) return undefined;
  return JSON.parse(data) as StreamEvent;
}
