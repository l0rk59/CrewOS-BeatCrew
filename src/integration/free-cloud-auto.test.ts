import { describe, expect, it } from 'vitest';
import {
  runFreeProviderChat, seedDocumentedQuota, syncQuotaFromHeaders,
} from './free-provider-gateway';
import { parseRateLimitHeaders } from './ai-gateway';
import { buildCandidates } from '../ui/views/free-provider-ui';

const NOW = new Date('2026-12-16T10:00:00Z');

describe('cloud gratuit auto : quotas documentés', () => {
  it('amorce Groq 1000/jour et OpenRouter 50/jour, reset minuit UTC', () => {
    const groq = seedDocumentedQuota([], 'groq', NOW);
    expect(groq.seeded).toBe(true);
    expect(groq.ledger[0]).toMatchObject({ left: 1000, source: 'documenté', resetAt: '2026-12-17T00:00:00.000Z' });
    const or = seedDocumentedQuota([], 'openrouter-free', NOW);
    expect(or.ledger[0]!.left).toBe(50);
  });

  it('ne réamorce pas un quota suivi, réamorce après expiration', () => {
    const active = [{ providerId: 'groq', left: 3, resetAt: '2026-12-17T00:00:00.000Z' }];
    expect(seedDocumentedQuota(active, 'groq', NOW).seeded).toBe(false);
    const expired = [{ providerId: 'groq', left: 0, resetAt: '2026-12-16T00:00:00.000Z' }];
    const reseeded = seedDocumentedQuota(expired, 'groq', NOW);
    expect(reseeded.seeded).toBe(true);
    expect(reseeded.ledger[0]!.left).toBe(1000);
  });

  it('Gemini/Cloudflare non documentés en requêtes : aucun chiffre deviné', () => {
    expect(seedDocumentedQuota([], 'gemini', NOW).seeded).toBe(false);
    expect(seedDocumentedQuota([], 'cloudflare', NOW).reason).toContain('aucun chiffre deviné');
  });

  it('candidats : quota documenté amorcé sans saisie', () => {
    const built = buildCandidates(
      [{ providerId: 'groq', model: 'llama-3.3-70b-versatile', baseUrl: '', enabled: true }],
      [], NOW,
    );
    expect(built.candidates).toHaveLength(1);
    expect(built.candidates[0]!.quotaLeft).toBe(1000);
    expect(built.ledger[0]!.source).toBe('documenté');
  });
});

describe('cloud gratuit auto : en-têtes rate-limit', () => {
  it('parse x-ratelimit-* et retry-after', () => {
    const headers = new Headers({
      'x-ratelimit-remaining-requests': '42',
      'x-ratelimit-remaining-tokens': '9000',
    });
    expect(parseRateLimitHeaders(headers)).toMatchObject({ remainingRequests: 42, remainingTokens: 9000 });
    expect(parseRateLimitHeaders(new Headers())).toBeUndefined();
  });

  it('synchronise le registre : remaining fait foi, retry-after épuise', () => {
    const ledger = [{ providerId: 'groq', left: 999, resetAt: '2026-12-17T00:00:00.000Z' }];
    const synced = syncQuotaFromHeaders(ledger, 'groq', { remainingRequests: 42 }, NOW);
    expect(synced.ledger[0]).toMatchObject({ left: 42, source: 'en-têtes' });
    const limited = syncQuotaFromHeaders(ledger, 'groq', { retryAfterSeconds: 3600 }, NOW);
    expect(limited.ledger[0]!.left).toBe(0);
    expect(limited.ledger[0]!.resetAt).toBe('2026-12-16T11:00:00.000Z');
    expect(syncQuotaFromHeaders(ledger, 'groq', {}, NOW).synced).toBe(false);
  });
});

describe('cloud gratuit auto : fallback multi-candidats, sensible local', () => {
  const okResponse = (text: string) => new Response(JSON.stringify({
    model: 'm', choices: [{ message: { content: text } }],
  }), { status: 200, headers: { 'x-ratelimit-remaining-requests': '7' } });

  it('429 sur Groq → OpenRouter répond, en-têtes synchronisés', async () => {
    const synced: Array<[string, unknown]> = [];
    const fetchFn = async (url: string) =>
      url.includes('groq')
        ? new Response('{}', { status: 429, headers: { 'retry-after': '120' } })
        : okResponse('réponse openrouter');
    const result = await runFreeProviderChat({
      candidates: [
        { providerId: 'groq', model: 'llama', keyRef: 'keyref://groq', quotaLeft: 10 },
        { providerId: 'openrouter-free', model: 'x:free', keyRef: 'keyref://openrouter-free', quotaLeft: 10 },
      ],
      messages: [{ role: 'user', content: 'idée de groove' }],
      sensitivity: 'public', consentCloud: true, budgetEur: 0,
      resolveKeyRef: () => 'test-key',
      fetchFn,
      onRateLimit: (providerId, info) => synced.push([providerId, info]),
    });
    expect(result.providerId).toBe('openrouter-free');
    expect(result.attempts[0]!.ok).toBe(false);
    expect(synced[0]).toEqual(['groq', { retryAfterSeconds: 120 }]);
    expect(synced[1]).toEqual(['openrouter-free', { remainingRequests: 7 }]);
  });

  it('sensible : aucun envoi, repli local', async () => {
    let sent = false;
    const result = await runFreeProviderChat({
      candidates: [{ providerId: 'groq', model: 'llama', keyRef: 'keyref://groq', quotaLeft: 10 }],
      messages: [{ role: 'user', content: 'note privée' }],
      sensitivity: 'private-notes', consentCloud: true, budgetEur: 0,
      resolveKeyRef: () => 'test-key',
      fetchFn: async () => { sent = true; return okResponse('jamais'); },
      localFallback: () => 'réponse locale',
    });
    expect(sent).toBe(false);
    expect(result.provenance).toBe('local');
  });
});
