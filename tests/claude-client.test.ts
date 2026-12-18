// Client Anthropic interne : équivalence avec le SDK remplacé, prouvée sur
// fetch simulé — en-têtes/corps de requête, accumulation SSE (thinking +
// signature, texte, tool_use en JSON partiel, usage fusionné, bloc
// fallback), classes d'erreur par statut, retries, abort, erreur en cours
// de flux. Voir src/agents/claude/client.ts.
import { describe, expect, it } from 'vitest';
import { Anthropic } from '../src/agents/claude/client';
import { describeApiError } from '../src/agents/claude/crew';

interface RecordedCall {
  url: string;
  init: RequestInit;
}

function sseResponse(events: Array<[string, unknown]>, headers: Record<string, string> = {}): Response {
  const text = events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join('');
  const bytes = new TextEncoder().encode(text);
  // Découpage arbitraire, y compris au milieu des lignes et des événements.
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 17) controller.enqueue(bytes.slice(i, i + 17));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream', ...headers } });
}

function errorResponse(status: number, message: string, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ type: 'error', error: { type: 'api_error', message } }), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function clientWith(handler: (call: RecordedCall, n: number) => Response | Promise<Response>, maxRetries = 2) {
  const calls: RecordedCall[] = [];
  const client = new Anthropic({
    apiKey: 'sk-ant-test',
    dangerouslyAllowBrowser: true,
    maxRetries,
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      const call = { url: String(url), init: init ?? {} };
      calls.push(call);
      return handler(call, calls.length - 1);
    }) as typeof fetch,
  });
  return { client, calls };
}

const PARAMS = {
  model: 'claude-test',
  max_tokens: 64000,
  system: [{ type: 'text' as const, text: 'sys' }],
  messages: [{ role: 'user' as const, content: 'salut' }],
  thinking: { type: 'adaptive' as const, display: 'summarized' },
  output_config: { effort: 'high' },
  cache_control: { type: 'ephemeral' as const },
  betas: ['server-side-fallback-2026-07-01'],
  fallbacks: 'default' as const,
};

function messageStart(content: unknown[] = []) {
  return {
    type: 'message_start',
    message: {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-test',
      content,
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 40, cache_creation_input_tokens: 0 },
    },
  };
}

describe('client Anthropic interne — stream', () => {
  it('envoie la même requête que le SDK et accumule le message complet', async () => {
    const { client, calls } = clientWith(() =>
      sseResponse([
        ['ping', { type: 'ping' }],
        ['message_start', messageStart()],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'je ré' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'fléchis' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig123' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Voilà ' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'le beat.' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 1 }],
        ['content_block_start', { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'write_notes', input: {} } }],
        ['content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"pattern_id":"A",' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"notes":[1,2]}' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 2 }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 250, input_tokens: 120 } }],
        ['message_stop', { type: 'message_stop' }],
      ]),
    );
    const thinking: string[] = [];
    const stream = client.beta.messages.stream(PARAMS);
    stream.on('thinking', (delta) => thinking.push(delta));
    const msg = await stream.finalMessage();

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');
    expect(calls[0].init.method).toBe('POST');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer sk-ant-test');
    expect(headers['anthropic-version']).toBe('2026-10-21');
    expect(headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(headers['anthropic-beta']).toBe('server-side-fallback-2026-07-01');
    expect(headers['X-Stainless-Retry-Count']).toBe('0');
    const body = JSON.parse(calls[0].init.body as string) as Record<string, unknown>;
    expect(body.stream).toBe(true);
    expect(body.betas).toBeUndefined();
    expect(body.fallbacks).toBe('default');
    expect(body.max_tokens).toBe(64000);

    expect(thinking.join('')).toBe('je réfléchis');
    expect(msg.stop_reason).toBe('tool_use');
    expect(msg.content[0]).toEqual({ type: 'thinking', thinking: 'je réfléchis', signature: 'sig123' });
    expect(msg.content[1]).toEqual({ type: 'text', text: 'Voilà le beat.' });
    expect(msg.content[2]).toEqual({ type: 'tool_use', id: 'toolu_1', name: 'write_notes', input: { pattern_id: 'A', notes: [1, 2] } });
    // usage : output et input écrasés par message_delta, cache conservé du start
    expect(msg.usage).toEqual({ input_tokens: 120, output_tokens: 250, cache_read_input_tokens: 40, cache_creation_input_tokens: 0 });
  });

  it('conserve les blocs inconnus et le bloc fallback renomme le modèle', async () => {
    const { client } = clientWith(() =>
      sseResponse([
        ['message_start', messageStart()],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'fallback', from: { model: 'a' }, to: { model: 'claude-fallback' } } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: 'ok' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 1 }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } }],
        ['message_stop', { type: 'message_stop' }],
      ]),
    );
    const msg = await client.beta.messages.stream(PARAMS).finalMessage();
    expect(msg.model).toBe('claude-fallback');
    expect(msg.content[0]).toEqual({ type: 'fallback', from: { model: 'a' }, to: { model: 'claude-fallback' } });
    expect(msg.stop_reason).toBe('end_turn');
  });

  it('JSON d’outil illisible : AnthropicError (pas APIError, la crew relance)', async () => {
    const { client } = clientWith(() =>
      sseResponse([
        ['message_start', messageStart()],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't1', name: 'x', input: {} } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"a":' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['message_stop', { type: 'message_stop' }],
      ]),
    );
    const err = await client.beta.messages.stream(PARAMS).finalMessage().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Anthropic.AnthropicError);
    expect(err).not.toBeInstanceOf(Anthropic.APIError);
    expect((err as Error).message).toContain('Unable to parse tool parameter JSON');
  });

  it('événement error en cours de flux : APIError sans statut', async () => {
    const { client } = clientWith(() =>
      sseResponse([
        ['message_start', messageStart()],
        ['error', { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }],
      ]),
    );
    const err = await client.beta.messages.stream(PARAMS).finalMessage().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Anthropic.APIError);
    expect((err as InstanceType<typeof Anthropic.APIError>).status).toBeUndefined();
    expect((err as Error).message).toContain('Overloaded');
  });

  it('flux coupé sans message_stop : AnthropicError relançable', async () => {
    const { client } = clientWith(() => sseResponse([['message_start', messageStart()]]));
    const err = await client.beta.messages.stream(PARAMS).finalMessage().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Anthropic.AnthropicError);
    expect(err).not.toBeInstanceOf(Anthropic.APIError);
    expect((err as Error).message).toContain('stream ended without producing a Message');
  });

  it('abort utilisateur avant et pendant le flux : APIUserAbortError', async () => {
    const { client } = clientWith(() => sseResponse([['message_start', messageStart()]]));
    const pre = new AbortController();
    pre.abort();
    const err1 = await client.beta.messages.stream(PARAMS, { signal: pre.signal }).finalMessage().catch((e: unknown) => e);
    expect(err1).toBeInstanceOf(Anthropic.APIUserAbortError);

    const during = new AbortController();
    const slow = clientWith(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(`event: message_start\ndata: ${JSON.stringify(messageStart())}\n\n`));
              // jamais fermé : l'abort doit débloquer
            },
          }),
          { status: 200 },
        ),
    );
    const pending = slow.client.beta.messages.stream(PARAMS, { signal: during.signal }).finalMessage().catch((e: unknown) => e);
    setTimeout(() => during.abort(), 20);
    const err2 = await pending;
    expect(err2).toBeInstanceOf(Anthropic.APIUserAbortError);
  });
});

describe('client Anthropic interne — erreurs et retries', () => {
  it('mappe les statuts sur les mêmes classes que le SDK, sans retry sur 4xx', async () => {
    const cases: Array<[number, typeof Anthropic.APIError]> = [
      [400, Anthropic.BadRequestError],
      [401, Anthropic.AuthenticationError],
      [403, Anthropic.PermissionDeniedError],
      [404, Anthropic.NotFoundError],
      [429, Anthropic.RateLimitError],
    ];
    for (const [status, klass] of cases) {
      const { client, calls } = clientWith(() => errorResponse(status, `erreur ${status}`, { 'retry-after-ms': '1' }), status === 429 ? 0 : 2);
      const err = await client.beta.messages.stream(PARAMS).finalMessage().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(klass);
      expect((err as InstanceType<typeof Anthropic.APIError>).status).toBe(status);
      expect((err as Error).message).toContain(`${status} erreur ${status}`);
      expect(calls).toHaveLength(1);
    }
  });

  it('describeApiError de la crew reconnaît les erreurs du client interne', async () => {
    const { client } = clientWith(() => errorResponse(401, 'invalid x-api-key'));
    const err = await client.models.retrieve('claude-test').catch((e: unknown) => e);
    expect(describeApiError(err)).toBe('Clé API refusée : vérifie-la dans les réglages.');
  });

  it('retry sur 429/500 avec retry-after, puis succès', async () => {
    const { client, calls } = clientWith((_call, n) =>
      n < 2
        ? errorResponse(n === 0 ? 429 : 500, 'réessaie', { 'retry-after-ms': '1' })
        : sseResponse([
            ['message_start', messageStart()],
            ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } }],
            ['message_stop', { type: 'message_stop' }],
          ]),
    );
    const msg = await client.beta.messages.stream(PARAMS).finalMessage();
    expect(msg.stop_reason).toBe('end_turn');
    expect(calls).toHaveLength(3);
    expect((calls[2].init.headers as Record<string, string>)['X-Stainless-Retry-Count']).toBe('2');
  });

  it('x-should-retry: false interdit le retry même sur 500', async () => {
    const { client, calls } = clientWith(() => errorResponse(500, 'non', { 'x-should-retry': 'false' }));
    const err = await client.beta.messages.stream(PARAMS).finalMessage().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Anthropic.InternalServerError);
    expect(calls).toHaveLength(1);
  });

  it('erreur de connexion : retry puis APIConnectionError', async () => {
    const { client, calls } = clientWith(() => {
      throw new TypeError('fetch failed');
    }, 1);
    const err = await client.beta.messages.stream(PARAMS).finalMessage().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Anthropic.APIConnectionError);
    expect((err as Error).message).toContain('Connection to api.anthropic.com failed');
    expect(calls).toHaveLength(2);
  });

  it('models.retrieve : GET encodé, display_name renvoyé', async () => {
    const { client, calls } = clientWith(() =>
      new Response(JSON.stringify({ id: 'claude-test', display_name: 'Claude Test' }), { status: 200 }),
    );
    const model = await client.models.retrieve('claude-test');
    expect(model.display_name).toBe('Claude Test');
    expect(calls[0].url).toBe('https://api.anthropic.com/v1/models/claude-test');
    expect(calls[0].init.method).toBe('GET');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer sk-ant-test');
  });
});
