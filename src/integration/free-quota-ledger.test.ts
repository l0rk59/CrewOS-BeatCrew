import { describe, expect, it } from 'vitest';
import { checkFreeQuota } from './free-quota-ledger';
import { runFreeProviderChat } from './free-provider-gateway';

describe('registre quotas partagé free-providers', () => {
  const now = new Date('2026-12-16T12:00:00Z');
  it('fail-closed : non suivi, expiré, épuisé refusés ; suivi autorisé', () => {
    expect(checkFreeQuota([], 'groq', now).allowed).toBe(false);
    expect(checkFreeQuota([], 'groq', now).reason).toMatch(/non suivi/);
    expect(checkFreeQuota([{ providerId: 'groq', left: 5, resetAt: '2026-12-16T11:00:00Z' }], 'groq', now).reason)
      .toMatch(/resynchroniser/);
    expect(checkFreeQuota([{ providerId: 'groq', left: 0, resetAt: '2026-12-17T00:00:00Z' }], 'groq', now).reason)
      .toMatch(/aucun multi-compte/);
    const ok = checkFreeQuota([{ providerId: 'groq', left: 3, resetAt: '2026-12-17T00:00:00Z' }], 'groq', now);
    expect(ok).toMatchObject({ allowed: true, left: 3 });
  });

  it('gateway : candidat sans quotaLeft refusé, aucun fetch (chemin unique)', async () => {
    let fetched = false;
    const result = await runFreeProviderChat({
      candidates: [{ providerId: 'groq', model: 'm', keyRef: 'keyref://groq' }],
      messages: [{ role: 'user', content: 'x' }],
      sensitivity: 'public', consentCloud: true, budgetEur: 0, purpose: 'prototype',
      resolveKeyRef: () => 'k',
      localFallback: () => 'local',
      fetchFn: async () => { fetched = true; throw new Error('ne doit pas partir'); },
    });
    expect(fetched).toBe(false);
    expect(result.provenance).toBe('local');
    expect(result.attempts[0]!.detail).toMatch(/quota groq non suivi/);
  });
});
