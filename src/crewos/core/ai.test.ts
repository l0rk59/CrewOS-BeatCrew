import { describe, expect, it, vi } from 'vitest';
import {
  buildDataset, chatCompletion, clearAiCache, decideRoute, defaultAiSettings,
  executeChat, localSuggestions, parseTagSuggestions,
  type AiSettings, type ResolvedRoute,
} from './ai';
import { providerById } from './ai';
import { createInitialState } from './workspace';

function settingsWith(patch: Partial<AiSettings> = {}): AiSettings {
  const s = defaultAiSettings();
  s.capabilities.texte.local = {
    providerId: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'llama3.1:8b',
  };
  s.capabilities.texte.cloud = {
    providerId: 'groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile',
  };
  return { ...s, ...patch };
}
const hasKey = (id: string) => id === 'groq';

describe('politique hybride (défaut)', () => {
  it('le mode par défaut est hybride', () => {
    expect(defaultAiSettings().privacyMode).toBe('hybrid');
    expect(defaultAiSettings().consents.audioCloud).toBe(false);
    expect(defaultAiSettings().consents.sensitiveCloud).toBe(false);
  });

  it('sensible → local d’abord, jamais cloud sans consentement', () => {
    const d = decideRoute(settingsWith(), 'texte', hasKey, { sensitivity: 'sensible' });
    expect(d.target).toBe('local');
    // Sans local configuré, le sensible tombe sur les règles, pas le cloud.
    const s = settingsWith();
    s.capabilities.texte.local = { providerId: '', baseUrl: '', model: '' };
    const d2 = decideRoute(s, 'texte', hasKey, { sensitivity: 'sensible' });
    expect(d2.target).toBe('rules');
    expect(d2.chain).not.toContain('cloud');
  });

  it('sensible + consentement explicite → escalade cloud possible', () => {
    const s = settingsWith({ consents: { audioCloud: false, sensitiveCloud: true } });
    s.capabilities.texte.local = { providerId: '', baseUrl: '', model: '' };
    const d = decideRoute(s, 'texte', hasKey, { sensitivity: 'sensible' });
    expect(d.target).toBe('cloud');
  });

  it('audio brut bloqué en cloud par défaut (transcription)', () => {
    const s = settingsWith();
    s.capabilities.transcription.cloud = {
      providerId: 'groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo',
    };
    const d = decideRoute(s, 'transcription', hasKey, { sensitivity: 'audio-brut' });
    expect(d.target).toBe('rules');
    expect(d.reason).toContain('audio brut');
    const consented = decideRoute(
      { ...s, consents: { audioCloud: true, sensitiveCloud: false } },
      'transcription', hasKey, { sensitivity: 'audio-brut' },
    );
    expect(consented.target).toBe('cloud');
  });

  it('non-sensible lourd → escalade cloud ; sinon local d’abord', () => {
    const heavy = decideRoute(settingsWith(), 'texte', hasKey, {
      sensitivity: 'non-sensible', heavyOrLowConfidence: true,
    });
    expect(heavy.target).toBe('cloud');
    expect(heavy.chain).toEqual(['cloud', 'local', 'rules']);
    const light = decideRoute(settingsWith(), 'texte', hasKey, { sensitivity: 'non-sensible' });
    expect(light.target).toBe('local');
    expect(light.chain).toEqual(['local', 'cloud', 'rules']);
  });

  it('embeddings restent locaux en hybride', () => {
    const s = settingsWith();
    s.capabilities.embeddings.cloud = {
      providerId: 'cloudflare', baseUrl: 'https://api.cloudflare.com/x', model: '@cf/baai/bge-base-en-v1.5',
    };
    const d = decideRoute(s, 'embeddings', () => true, { sensitivity: 'non-sensible' });
    expect(d.target).toBe('rules');
    expect(d.reason).toContain('embeddings');
  });

  it('local-only ne part jamais en cloud ; cloud-first protège le sensible', () => {
    const localOnly = decideRoute(
      settingsWith({ privacyMode: 'local-only' }), 'texte', hasKey,
      { sensitivity: 'non-sensible', heavyOrLowConfidence: true },
    );
    expect(localOnly.target).toBe('local');
    expect(localOnly.chain).not.toContain('cloud');

    const cloudFirst = decideRoute(
      settingsWith({ privacyMode: 'cloud-first' }), 'texte', hasKey,
      { sensitivity: 'non-sensible' },
    );
    expect(cloudFirst.target).toBe('cloud');
    const cloudFirstSensitive = decideRoute(
      settingsWith({ privacyMode: 'cloud-first' }), 'texte', hasKey,
      { sensitivity: 'sensible' },
    );
    expect(cloudFirstSensitive.target).toBe('local');
  });

  it('budget quotidien épuisé bloque le cloud', () => {
    const d = decideRoute(settingsWith({ dailyCloudBudget: 5 }), 'texte', hasKey, {
      sensitivity: 'non-sensible', heavyOrLowConfidence: true, cloudCallsToday: 5,
    });
    expect(d.target).toBe('local');
  });

  it('clé manquante → pas de cloud, repli propre', () => {
    const d = decideRoute(settingsWith(), 'texte', () => false, {
      sensitivity: 'non-sensible', heavyOrLowConfidence: true,
    });
    expect(d.target).toBe('local');
  });
});

const groqRoute: ResolvedRoute = {
  provider: providerById('groq')!,
  baseUrl: 'https://api.groq.com/openai/v1',
  model: 'llama-3.3-70b-versatile',
  mode: 'cloud',
};

function mockFetch(status: number, body: unknown) {
  return vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  })) as unknown as typeof fetch;
}

describe('client OpenAI-compatible (mocks)', () => {
  it('parse une réponse chat valide et envoie la clé en Bearer', async () => {
    const fetchImpl = mockFetch(200, { choices: [{ message: { content: 'Salut Lorenzo' } }] });
    const text = await chatCompletion(groqRoute, 'cle-secrete-test', [
      { role: 'user', content: 'Bonjour' },
    ], fetchImpl);
    expect(text).toBe('Salut Lorenzo');
    const init = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![1];
    expect(init.headers.Authorization).toBe('Bearer cle-secrete-test');
  });

  it('429 → erreur quota explicite, sans fuiter la clé', async () => {
    const fetchImpl = mockFetch(429, { error: 'rate limited' });
    await expect(chatCompletion(groqRoute, 'cle-secrete-test', [
      { role: 'user', content: 'x' },
    ], fetchImpl)).rejects.toThrow(/429/);
    try {
      await chatCompletion(groqRoute, 'cle-secrete-test', [{ role: 'user', content: 'x' }], fetchImpl);
    } catch (err) {
      expect(String(err)).not.toContain('cle-secrete-test');
    }
  });

  it('401 → erreur authentification ; réponse vide → erreur parse', async () => {
    await expect(chatCompletion(groqRoute, 'k', [{ role: 'user', content: 'x' }],
      mockFetch(401, {}))).rejects.toThrow(/Authentification/);
    await expect(chatCompletion(groqRoute, 'k', [{ role: 'user', content: 'x' }],
      mockFetch(200, { choices: [] }))).rejects.toThrow(/vide|inattendue/);
  });
});

describe('executeChat : chaîne de repli et cache', () => {
  it('local échoue → cloud répond, provenance affichée', async () => {
    clearAiCache();
    let calls = 0;
    const fetchImpl = vi.fn(async (url: string) => {
      calls += 1;
      if (String(url).includes('localhost')) throw new Error('ECONNREFUSED');
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({ choices: [{ message: { content: 'Réponse cloud' } }] }),
      };
    }) as unknown as typeof fetch;
    let cloudCalls = 0;
    const { text, provenance } = await executeChat({
      settings: settingsWith(), capability: 'texte', sensitivity: 'non-sensible',
      messages: [{ role: 'user', content: 'test repli' }],
      hasKey, getKey: () => 'k',
      onCloudCall: () => { cloudCalls += 1; },
      rulesFallback: () => 'règles',
      fetchImpl,
    });
    expect(text).toBe('Réponse cloud');
    expect(provenance.mode).toBe('cloud');
    expect(cloudCalls).toBe(1);
    expect(calls).toBe(2);
  });

  it('tout échoue → règles locales, jamais d’exception', async () => {
    clearAiCache();
    const fetchImpl = vi.fn(async () => { throw new Error('down'); }) as unknown as typeof fetch;
    const { text, provenance } = await executeChat({
      settings: settingsWith(), capability: 'texte', sensitivity: 'non-sensible',
      messages: [{ role: 'user', content: 'test règles' }],
      hasKey, getKey: () => 'k',
      rulesFallback: () => 'réponse règles',
      fetchImpl,
    });
    expect(text).toBe('réponse règles');
    expect(provenance.mode).toBe('rules');
  });

  it('sensible sans local : aucun appel réseau, règles directes', async () => {
    clearAiCache();
    const s = settingsWith();
    s.capabilities.texte.local = { providerId: '', baseUrl: '', model: '' };
    const fetchImpl = vi.fn(async () => { throw new Error('ne doit pas être appelé'); }) as unknown as typeof fetch;
    const { provenance } = await executeChat({
      settings: s, capability: 'texte', sensitivity: 'sensible',
      messages: [{ role: 'user', content: 'note privée' }],
      hasKey, getKey: () => 'k',
      rulesFallback: () => 'règles',
      fetchImpl,
    });
    expect(provenance.mode).toBe('rules');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('cache : deuxième appel identique sans réseau', async () => {
    clearAiCache();
    const fetchImpl = mockFetch(200, { choices: [{ message: { content: 'caché' } }] });
    const input = {
      settings: settingsWith(), capability: 'texte' as const,
      sensitivity: 'non-sensible' as const,
      messages: [{ role: 'user' as const, content: 'même question' }],
      hasKey, getKey: () => 'k', rulesFallback: () => 'règles', fetchImpl,
    };
    const first = await executeChat(input);
    const second = await executeChat(input);
    expect(first.provenance.fromCache).toBe(false);
    expect(second.provenance.fromCache).toBe(true);
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
  });
});

describe('suggestions et dataset', () => {
  it('suggestions locales étiquetées avec confiance et provenance', () => {
    const s = createInitialState();
    const kick = s.samples.find((x) => x.type === 'kick')!;
    const suggestions = localSuggestions(kick, s);
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions[0]!.provenance).toContain('heuristique locale');
    expect(suggestions[0]!.confidence).toBeGreaterThan(0);
    expect(suggestions[0]!.confidence).toBeLessThanOrEqual(1);
  });

  it('parse les tags renvoyés par un modèle', () => {
    const parsed = parseTagSuggestions('- punchy\n- sec\n1. vinyle', 'IA · Groq · modèle');
    expect(parsed.map((p) => p.label)).toEqual(['punchy', 'sec', 'vinyle']);
    expect(parsed[0]!.provenance).toContain('Groq');
  });

  it('dataset exportable sans aucun secret', () => {
    const s = createInitialState();
    const records = buildDataset(s);
    const raw = JSON.stringify(records);
    expect(raw).not.toMatch(/apiKey|authorization|Bearer/i);
  });
});
