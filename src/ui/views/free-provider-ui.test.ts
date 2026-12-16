import { describe, expect, it } from 'vitest';
import {
  buildCandidates, defaultCandidateConfigs, keyRefFor, normalizeCandidateConfigs,
  runFreeChatFromSettings,
} from './free-provider-ui';

const future = new Date(Date.now() + 86_400_000).toISOString();

describe('free-provider-ui', () => {
  it('normalise : seuls les fournisseurs branchés, aucun secret conservé', () => {
    const configs = normalizeCandidateConfigs([
      { providerId: 'groq', model: ' llama ', enabled: true, apiKey: 'sk-ne-doit-pas-rester' },
      { providerId: 'inconnu', model: 'x', enabled: true },
    ]);
    expect(configs.map((c) => c.providerId)).toEqual(['groq', 'openrouter-free', 'gemini', 'cloudflare']);
    expect(configs[0]).toEqual({ providerId: 'groq', model: 'llama', baseUrl: '', enabled: true });
    expect(JSON.stringify(configs)).not.toContain('sk-');
  });

  it('candidats : quota suivi exigé, exclusions honnêtes', () => {
    const configs = defaultCandidateConfigs().map((c) => (
      c.providerId === 'groq' ? { ...c, enabled: true, model: 'llama-3.3-70b-versatile' }
        : c.providerId === 'gemini' ? { ...c, enabled: true, model: 'gemini-2.5-flash' }
          : c
    ));
    const { candidates, excluded } = buildCandidates(configs, [
      { providerId: 'groq', left: 5, resetAt: future },
    ]);
    expect(candidates).toEqual([{
      providerId: 'groq', model: 'llama-3.3-70b-versatile', keyRef: keyRefFor('groq'), quotaLeft: 5,
    }]);
    expect(excluded[0]?.providerId).toBe('gemini');
    expect(excluded[0]?.reason).toContain('quota non suivi');
  });

  it('chat 0 € : clé AI Gateway réutilisée via keyref, quota décrémenté après réponse', async () => {
    const configs = defaultCandidateConfigs().map((c) => (
      c.providerId === 'groq' ? { ...c, enabled: true, model: 'llama-3.3-70b-versatile' } : c
    ));
    let seenAuth = '';
    const fetchFn = async (_url: string, init: RequestInit) => {
      seenAuth = String((init.headers as Record<string, string>).authorization ?? '');
      return new Response(JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        choices: [{ message: { content: 'Idée : 808 glissée, piano sombre.' } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const outcome = await runFreeChatFromSettings({
      configs,
      ledger: [{ providerId: 'groq', left: 5, resetAt: future }],
      prompt: 'Une idée de beat non sensible',
      sensitivity: 'public',
      consentCloud: true,
      purpose: 'prototype',
      existingAiKey: { provider: 'groq', key: 'cle-groq-test' },
      fetchFn,
    });
    expect(seenAuth).toBe('Bearer cle-groq-test');
    expect(outcome.result.provenance).toBe('cloud');
    expect(outcome.result.text).toContain('808');
    expect(outcome.ledger[0]?.left).toBe(4);
    expect(outcome.quotaNote).toContain('4 appel(s) restant(s)');
  });

  it('sensible : refus honnête, aucun fetch, quota intact', async () => {
    const configs = defaultCandidateConfigs().map((c) => (
      c.providerId === 'groq' ? { ...c, enabled: true, model: 'llama-3.3-70b-versatile' } : c
    ));
    let fetched = false;
    await expect(runFreeChatFromSettings({
      configs,
      ledger: [{ providerId: 'groq', left: 5, resetAt: future }],
      prompt: 'mes notes privées',
      sensitivity: 'private-notes',
      consentCloud: true,
      purpose: 'prototype',
      existingAiKey: { provider: 'groq', key: 'cle-groq-test' },
      fetchFn: async () => { fetched = true; throw new Error('ne doit pas partir'); },
    })).rejects.toThrow(/sensible|local/i);
    expect(fetched).toBe(false);
  });
});
