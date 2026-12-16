import { describe, expect, it, vi } from 'vitest';
import {
  buildDataset, chatCompletion, clearAiCache, createEmbedding, decideRoute, defaultAiSettings,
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
/** Registre quotas partagé injecté : quota suivi obligatoire en cloud gratuit. */
const freeLedger = () => [
  { providerId: 'groq', left: 10, resetAt: new Date(Date.now() + 86_400_000).toISOString() },
  { providerId: 'openrouter-free', left: 10, resetAt: new Date(Date.now() + 86_400_000).toISOString() },
];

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
    // Transport délégué à ai-gateway : en-tête authorization en minuscules.
    expect(init.headers.authorization).toBe('Bearer cle-secrete-test');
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
      fetchImpl, freeQuotaLedger: freeLedger(),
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
      fetchImpl, freeQuotaLedger: freeLedger(),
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
      fetchImpl, freeQuotaLedger: freeLedger(),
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
      hasKey, getKey: () => 'k', rulesFallback: () => 'règles', fetchImpl, freeQuotaLedger: freeLedger(),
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

describe('unification gateway : ai.ts délègue à ai-gateway / free-provider', () => {
  it('cloud non sensible Groq : free-provider (budget 0 €, hôte épinglé) dans la provenance', async () => {
    clearAiCache();
    const fetchImpl = mockFetch(200, { choices: [{ message: { content: 'via free gateway' } }] });
    const s = settingsWith();
    s.capabilities.texte.local = { providerId: '', baseUrl: '', model: '' };
    const { text, provenance } = await executeChat({
      settings: s, capability: 'texte', sensitivity: 'non-sensible',
      messages: [{ role: 'user', content: 'question publique unification' }],
      hasKey, getKey: () => 'k', rulesFallback: () => 'règles', fetchImpl, freeQuotaLedger: freeLedger(),
    });
    expect(text).toBe('via free gateway');
    expect(provenance.mode).toBe('cloud');
    expect(provenance.reason).toContain('budget 0 €');
    const url = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(String(url)).toContain('https://api.groq.com/openai/v1/chat/completions');
  });

  it('clé Groq jamais envoyée vers un autre hôte : refus, repli règles, aucun fetch', async () => {
    clearAiCache();
    const s = settingsWith();
    s.capabilities.texte.local = { providerId: '', baseUrl: '', model: '' };
    s.capabilities.texte.cloud = {
      providerId: 'groq', baseUrl: 'https://hote-inconnu.example/v1', model: 'llama-3.3-70b-versatile',
    };
    const fetchImpl = vi.fn(async () => { throw new Error('ne doit pas être appelé'); }) as unknown as typeof fetch;
    const { text, provenance } = await executeChat({
      settings: s, capability: 'texte', sensitivity: 'non-sensible',
      messages: [{ role: 'user', content: 'question publique hote' }],
      hasKey, getKey: () => 'k', rulesFallback: () => 'règles', fetchImpl, freeQuotaLedger: freeLedger(),
    });
    expect(text).toBe('règles');
    expect(provenance.mode).toBe('rules');
    expect(provenance.reason).toContain('api.groq.com');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('OpenRouter modèle payant refusé (budget 0 €) sans aucun appel', async () => {
    clearAiCache();
    const s = settingsWith();
    s.capabilities.texte.local = { providerId: '', baseUrl: '', model: '' };
    s.capabilities.texte.cloud = {
      providerId: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'modele/payant',
    };
    const fetchImpl = vi.fn(async () => { throw new Error('ne doit pas être appelé'); }) as unknown as typeof fetch;
    const { provenance } = await executeChat({
      settings: s, capability: 'texte', sensitivity: 'non-sensible',
      messages: [{ role: 'user', content: 'question publique openrouter' }],
      hasKey: () => true, getKey: () => 'k', rulesFallback: () => 'règles', fetchImpl, freeQuotaLedger: freeLedger(),
    });
    expect(provenance.mode).toBe('rules');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('URL http distante refusée dès le routage (clé jamais en clair)', () => {
    const s = settingsWith();
    s.capabilities.texte.cloud = {
      providerId: 'groq', baseUrl: 'http://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile',
    };
    const d = decideRoute(s, 'texte', hasKey, {
      sensitivity: 'non-sensible', heavyOrLowConfidence: true,
    });
    expect(d.target).toBe('local');
    expect(d.chain).not.toContain('cloud');
  });

  it('sensible + consentement explicite : chemin ai-gateway direct préservé', async () => {
    clearAiCache();
    const s = settingsWith({ consents: { audioCloud: false, sensitiveCloud: true } });
    s.capabilities.texte.local = { providerId: '', baseUrl: '', model: '' };
    const fetchImpl = mockFetch(200, { choices: [{ message: { content: 'consenti' } }] });
    const { text, provenance } = await executeChat({
      settings: s, capability: 'texte', sensitivity: 'sensible',
      messages: [{ role: 'user', content: 'note sensible consentie' }],
      hasKey, getKey: () => 'k', rulesFallback: () => 'règles', fetchImpl, freeQuotaLedger: freeLedger(),
    });
    expect(text).toBe('consenti');
    expect(provenance.mode).toBe('cloud');
  });

  it('embeddings délégués au gateway unique', async () => {
    const fetchImpl = mockFetch(200, { data: [{ embedding: [0.1, 0.2, 0.3] }] });
    const route: ResolvedRoute = {
      provider: providerById('ollama')!,
      baseUrl: 'http://localhost:11434/v1', model: 'nomic-embed-text', mode: 'local',
    };
    await expect(createEmbedding(route, undefined, 'bonjour', fetchImpl))
      .resolves.toEqual([0.1, 0.2, 0.3]);
    const url = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(String(url)).toContain('/embeddings');
  });

  it('quota partagé : non suivi = aucun fetch ; suivi = décrémenté, provenance honnête', async () => {
    clearAiCache();
    const s = settingsWith();
    s.capabilities.texte.local = { providerId: '', baseUrl: '', model: '' };
    const fetchImpl = mockFetch(200, { choices: [{ message: { content: 'quota ok' } }] });
    const refused = await executeChat({
      settings: s, capability: 'texte', sensitivity: 'non-sensible',
      messages: [{ role: 'user', content: 'question quota non suivi' }],
      hasKey, getKey: () => 'k', rulesFallback: () => 'règles', fetchImpl,
      freeQuotaLedger: [],
    });
    expect(refused.text).toBe('règles');
    expect(refused.provenance.reason).toMatch(/quota groq non suivi/);
    expect(fetchImpl).not.toHaveBeenCalled();
    const ledger = freeLedger();
    const ok = await executeChat({
      settings: s, capability: 'texte', sensitivity: 'non-sensible',
      messages: [{ role: 'user', content: 'question quota suivi' }],
      hasKey, getKey: () => 'k', rulesFallback: () => 'règles', fetchImpl,
      freeQuotaLedger: ledger,
    });
    expect(ok.text).toBe('quota ok');
    expect(ledger.find((e) => e.providerId === 'groq')!.left).toBe(9);
    expect(ok.provenance.reason).toMatch(/usage prototype/);
    expect(ok.provenance.reason).toMatch(/9 appel/);
  });

  it('purpose commercial des réglages CrewOS : palier prototype-only refusé, aucun fetch', async () => {
    clearAiCache();
    expect(defaultAiSettings().freeProviderPurpose).toBe('prototype');
    const s = settingsWith({ freeProviderPurpose: 'commercial' });
    s.capabilities.texte.local = { providerId: '', baseUrl: '', model: '' };
    s.capabilities.texte.cloud = {
      providerId: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1',
      model: 'meta-llama/llama-3.3-70b-instruct:free',
    };
    const fetchImpl = vi.fn(async () => { throw new Error('ne doit pas être appelé'); }) as unknown as typeof fetch;
    const { text, provenance } = await executeChat({
      settings: s, capability: 'texte', sensitivity: 'non-sensible',
      messages: [{ role: 'user', content: 'question publique purpose commercial' }],
      hasKey: () => true, getKey: () => 'k', rulesFallback: () => 'règles', fetchImpl, freeQuotaLedger: freeLedger(),
    });
    expect(text).toBe('règles');
    expect(provenance.mode).toBe('rules');
    expect(provenance.reason).toMatch(/prototypage|commercial/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
