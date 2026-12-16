// Effacement/enregistrement coffre free-provider vérifiés par relecture.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const vault = new Map<string, string>();
let kind: 'secure' | 'basic' | 'none' = 'secure';
let failWrites = false;

vi.mock('../src/platform', () => ({
  secretStoreKind: () => kind,
  secretGet: async (name: string) => vault.get(name) ?? null,
  secretSet: async (name: string, value: string) => {
    if (failWrites) return false;
    if (value) vault.set(name, value);
    else vault.delete(name);
    return true;
  },
}));

import { storeFreeProviderKey } from '../src/ui/views/free-provider-ui';

describe('coffre free-provider : écriture/effacement vérifiés', () => {
  beforeEach(() => {
    vault.clear();
    kind = 'secure';
    failWrites = false;
  });

  it('enregistrement relu = vault ; effacement relu = erased', async () => {
    expect(await storeFreeProviderKey('groq', 'cle-groq', false)).toBe('vault');
    expect(vault.get('free-provider-groq')).toBe('cle-groq');
    expect(await storeFreeProviderKey('groq', '', false)).toBe('erased');
    expect(vault.has('free-provider-groq')).toBe(false);
  });

  it('coffre qui refuse l’effacement : vault-failed, jamais « erased »', async () => {
    vault.set('free-provider-groq', 'cle-groq');
    failWrites = true;
    expect(await storeFreeProviderKey('groq', '', false)).toBe('vault-failed');
    expect(vault.get('free-provider-groq')).toBe('cle-groq');
  });

  it('basic_text sans consentement : session, coffre intact', async () => {
    kind = 'basic';
    expect(await storeFreeProviderKey('gemini', 'cle-gemini', false)).toBe('session');
    expect(vault.has('free-provider-gemini')).toBe(false);
    expect(await storeFreeProviderKey('gemini', 'cle-gemini', true)).toBe('vault');
    expect(vault.get('free-provider-gemini')).toBe('cle-gemini');
  });
});
