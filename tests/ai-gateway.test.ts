import { describe, expect, it, vi } from 'vitest';
import {
  aiChat,
  AiGatewayError,
  isLocalAiEndpoint,
  normalizeAiBaseUrl,
  routeAiTask,
  testAiConnection,
  type AiGatewayConfig,
} from '../src/integration/ai-gateway';
import { normalizeSettings } from '../src/state/settings';

const local: AiGatewayConfig = {
  enabled: true, policy: 'hybrid', provider: 'ollama',
  baseUrl: 'http://localhost:11434/v1', model: 'qwen-test',
};
const cloud: AiGatewayConfig = {
  enabled: true, policy: 'hybrid', provider: 'groq',
  baseUrl: 'https://api.groq.com/openai/v1', model: 'modele-gratuit',
};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

describe('AI Gateway : adresses', () => {
  it('accepte le local en http et exige https ailleurs', () => {
    expect(normalizeAiBaseUrl('http://localhost:11434/v1/')).toBe('http://localhost:11434/v1');
    expect(normalizeAiBaseUrl('http://192.168.1.20:1234/v1')).toBe('http://192.168.1.20:1234/v1');
    expect(normalizeAiBaseUrl('http://api.example.com/v1')).toBeNull();
    expect(normalizeAiBaseUrl('https://api.example.com/v1')).toBe('https://api.example.com/v1');
    expect(normalizeAiBaseUrl('https://user:pass@api.example.com/v1')).toBeNull();
    expect(normalizeAiBaseUrl('https://api.example.com/v1?api_key=secret')).toBeNull();
    expect(normalizeAiBaseUrl('file:///etc/passwd')).toBeNull();
    expect(isLocalAiEndpoint('http://localhost:11434/v1')).toBe(true);
    expect(isLocalAiEndpoint('https://api.groq.com/openai/v1')).toBe(false);
  });
});

describe('AI Gateway : politique hybride', () => {
  it('le sensible ne part jamais en cloud sans autorisation explicite', () => {
    for (const sensitivity of ['personal', 'private-notes', 'raw-audio'] as const) {
      expect(routeAiTask({ policy: 'hybrid', sensitivity, heavy: true, localAvailable: true, cloudAvailable: true }).target).toBe('local');
      expect(routeAiTask({ policy: 'cloud', sensitivity, heavy: true, localAvailable: false, cloudAvailable: true }).target).toBe('rules');
    }
    expect(routeAiTask({ policy: 'hybrid', sensitivity: 'personal', localAvailable: false, cloudAvailable: true, userApprovedCloud: true }).target).toBe('cloud');
  });

  it('hybride : local d’abord, cloud gratuit pour le lourd non sensible', () => {
    expect(routeAiTask({ policy: 'hybrid', sensitivity: 'public', localAvailable: true, cloudAvailable: true }).target).toBe('local');
    expect(routeAiTask({ policy: 'hybrid', sensitivity: 'public', heavy: true, localAvailable: true, cloudAvailable: true }).target).toBe('cloud');
    expect(routeAiTask({ policy: 'hybrid', sensitivity: 'public', localAvailable: false, cloudAvailable: true }).target).toBe('cloud');
    expect(routeAiTask({ policy: 'hybrid', sensitivity: 'public', localAvailable: false, cloudAvailable: false }).target).toBe('rules');
  });

  it('local uniquement et demander sont respectés', () => {
    expect(routeAiTask({ policy: 'local', sensitivity: 'public', heavy: true, localAvailable: false, cloudAvailable: true }).target).toBe('rules');
    expect(routeAiTask({ policy: 'ask', sensitivity: 'public', heavy: true, localAvailable: true, cloudAvailable: true }).target).toBe('ask');
    expect(routeAiTask({ policy: 'ask', sensitivity: 'public', localAvailable: true, cloudAvailable: true }).target).toBe('local');
  });
});

describe('AI Gateway : client OpenAI-compatible (mocks)', () => {
  it('appelle /chat/completions, clé en en-tête seulement, provenance locale', async () => {
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('http://localhost:11434/v1/chat/completions');
      expect((init.headers as Record<string, string>).authorization).toBe('Bearer cle-test');
      expect(String(init.body)).not.toContain('cle-test');
      return jsonResponse({ model: 'qwen-test', choices: [{ message: { content: 'Direction : trap mélodique.' } }] });
    });
    const result = await aiChat(local, 'cle-test', [{ role: 'user', content: 'Prépare un brief' }], { fetchFn });
    expect(result).toMatchObject({ text: 'Direction : trap mélodique.', provenance: 'local', model: 'qwen-test' });
  });

  it('provenance cloud et contenu en parties', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({
      choices: [{ message: { content: [{ type: 'text', text: 'Bonjour ' }, { type: 'text', text: 'CrewOS' }] } }],
    }));
    const result = await aiChat(cloud, 'cle-test', [{ role: 'user', content: 'Salut' }], { fetchFn });
    expect(result.text).toBe('Bonjour CrewOS');
    expect(result.provenance).toBe('cloud');
  });

  it('quota gratuit, clé refusée et timeout donnent des erreurs propres sans la clé', async () => {
    const limited = vi.fn(async () => jsonResponse({ error: 'slow down' }, 429, { 'retry-after': '120' }));
    await expect(aiChat(cloud, 'cle-secrete', [{ role: 'user', content: 'x' }], { fetchFn: limited }))
      .rejects.toMatchObject({ kind: 'rate-limit', retryAfterSeconds: 120 });

    const refused = vi.fn(async () => jsonResponse({ error: 'bad key cle-secrete' }, 401));
    const err = await aiChat(cloud, 'cle-secrete', [{ role: 'user', content: 'x' }], { fetchFn: refused }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiGatewayError);
    expect((err as Error).message).not.toContain('cle-secrete');

    const hanging = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    await expect(aiChat(local, '', [{ role: 'user', content: 'x' }], { fetchFn: hanging, timeoutMs: 1000 }))
      .rejects.toMatchObject({ kind: 'timeout' });
  });

  it('teste la connexion via /models sans envoyer de contenu', async () => {
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('http://localhost:11434/v1/models');
      expect(init.body).toBeUndefined();
      return jsonResponse({ data: [{ id: 'qwen-test' }, { id: 'autre' }] });
    });
    const result = await testAiConnection(local, '', { fetchFn });
    expect(result).toMatchObject({ ok: true, provenance: 'local', modelAvailable: true, models: ['qwen-test', 'autre'] });
  });

  it('refuse une config incomplète avant tout appel', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({}));
    await expect(aiChat({ ...local, model: '' }, '', [{ role: 'user', content: 'x' }], { fetchFn }))
      .rejects.toMatchObject({ kind: 'config' });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('AI Gateway : réglages', () => {
  it('hybride par défaut, valeurs hostiles normalisées, ancien format préservé', () => {
    const fresh = normalizeSettings({});
    expect(fresh.agentMode).toBe('local');
    expect(fresh.aiPolicy).toBe('hybrid');
    expect(fresh.aiProvider).toBe('ollama');
    const hostile = normalizeSettings({
      aiPolicy: 'tout-envoyer-partout',
      aiProvider: 'fournisseur-inconnu',
      aiModel: 'x'.repeat(500),
      aiApiKey: 'k'.repeat(5000),
      aiClearKeyConsent: 'oui',
    });
    expect(hostile.aiPolicy).toBe('hybrid');
    expect(hostile.aiProvider).toBe('ollama');
    expect(hostile.aiModel.length).toBe(200);
    expect(hostile.aiApiKey.length).toBe(1024);
    expect(hostile.aiClearKeyConsent).toBe(false);
  });
});
