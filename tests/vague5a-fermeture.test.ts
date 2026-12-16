// Vague 5A — fermetures P1/P2 de revue finale :
// Spotify StudioOS unifié, coffre free-provider croisé/basic_text,
// cluster LAN étiqueté CSP, confirmAction CrewOS, endpoint LAN, mode ask.
import { readFileSync } from 'node:fs';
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

import { spotifyAuthorizeUrl } from '../src/integration/studio-os';
import { lanTransportPackagedNote, validateLanWebSocketUrl } from '../src/integration/cluster-transport';
import { AI_ASK_HONEST_NOTE, aiEndpointReachNote, routeAiTask } from '../src/integration/ai-gateway';
import {
  crewosIdForFreeProvider, emitFreeProviderKeyErased, freeProviderEraseNote,
  freeProviderIdForCrewos, onFreeProviderKeyErased, shouldClearAiGatewayKey,
} from '../src/integration/free-provider-key-events';
import {
  hasSessionFreeProviderKey, makeResolveKeyRef, storeFreeProviderKey,
} from '../src/ui/views/free-provider-ui';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('P1-1 Spotify StudioOS = flux durci CrewOS', () => {
  it('scopes minimaux seulement, redirect et state validés', () => {
    const url = spotifyAuthorizeUrl({
      clientId: 'cid', redirectUri: 'beatcrew://spotify-callback',
      codeChallenge: 'challenge', state: 'state-crypto-1234567890',
    });
    expect(new URL(url).searchParams.get('scope')).toBe('user-top-read user-read-recently-played');
    expect(url).not.toMatch(/user-library-read|playlist-read-private|user-read-playback-state|streaming/);
    expect(() => spotifyAuthorizeUrl({
      clientId: 'cid', redirectUri: 'http://evil.example/cb',
      codeChallenge: 'challenge', state: 'state-crypto-1234567890',
    })).toThrow(/HTTPS|redirect/i);
    expect(() => spotifyAuthorizeUrl({
      clientId: 'cid', redirectUri: 'beatcrew://spotify-callback',
      codeChallenge: 'challenge', state: 'court',
    })).toThrow(/state/i);
  });

  it('StudioOSView : mêmes clés session que la finalisation CrewOS, démo désactivée', () => {
    const studio = read('src/ui/views/StudioOSView.tsx');
    for (const key of ['spotify-verifier', 'spotify-state', 'spotify-client-id', 'spotify-redirect']) {
      expect(studio).toContain(`sessionStorage.setItem('${key}'`);
    }
    expect(studio).not.toContain("sessionStorage.setItem('beatcrew.spotify.verifier'");
    expect(studio).toContain('pkcePair()');
    expect(studio).toContain('spotifyOAuthState()');
    expect(studio).toContain('spotifyAuthUrl(');
    expect(studio).toContain('disabled={DEMO}');
    expect(studio).toContain('OAuth Spotify désactivé');
  });
});

describe('P1-3 coffre free-provider : effacement croisé et basic_text', () => {
  beforeEach(() => { vault.clear(); kind = 'secure'; failWrites = false; });

  it('effacement basic_text sans consentement d’écriture purge quand même le coffre + émet', async () => {
    kind = 'basic';
    vault.set('free-provider-groq', 'ancienne-cle');
    const seen: string[] = [];
    const off = onFreeProviderKeyErased((e) => seen.push(`${e.providerId}:${e.source}`));
    expect(await storeFreeProviderKey('groq', '', false)).toBe('erased');
    off();
    expect(vault.has('free-provider-groq')).toBe(false);
    expect(seen).toContain('groq:settings');
  });

  it('coffre qui refuse : vault-failed, message honnête, invalidation quand même émise', async () => {
    vault.set('free-provider-gemini', 'cle');
    failWrites = true;
    const seen: string[] = [];
    const off = onFreeProviderKeyErased((e) => seen.push(e.providerId));
    const outcome = await storeFreeProviderKey('gemini', '', false);
    off();
    expect(outcome).toBe('vault-failed');
    expect(seen).toContain('gemini');
    expect(freeProviderEraseNote(outcome, false)).toContain('non confirmé');
    expect(freeProviderEraseNote(outcome, false)).not.toContain('vérifié par relecture), de la session');
    expect(freeProviderEraseNote('erased', true)).toContain('repli clé AI Gateway');
  });

  it('effacement CrewOS purge la clé de session BeatCrew (inversement)', async () => {
    kind = 'basic';
    expect(await storeFreeProviderKey('gemini', 'cle-session', false)).toBe('session');
    expect(hasSessionFreeProviderKey('gemini')).toBe(true);
    emitFreeProviderKeyErased({ providerId: 'gemini', source: 'crewos' });
    expect(hasSessionFreeProviderKey('gemini')).toBe(false);
  });

  it('basic_text sans consentement : keyref ne relit pas le coffre obfusqué', async () => {
    kind = 'basic';
    vault.set('free-provider-cloudflare', 'cle-coffre');
    const resolve = makeResolveKeyRef({ provider: 'custom', key: '' }, false);
    expect(await resolve('keyref://cloudflare')).toBeNull();
    const resolveConsented = makeResolveKeyRef({ provider: 'custom', key: '' }, true);
    expect(await resolveConsented('keyref://cloudflare')).toBe('cle-coffre');
  });

  it('nouvelle clé de session basic sans consentement purge l’ancienne copie coffre', async () => {
    kind = 'basic';
    vault.set('free-provider-groq', 'ancienne-cle-coffre');
    expect(await storeFreeProviderKey('groq', 'nouvelle-cle-session', false)).toBe('session');
    expect(vault.has('free-provider-groq')).toBe(false);
    expect(hasSessionFreeProviderKey('groq')).toBe(true);
    emitFreeProviderKeyErased({ providerId: 'groq', source: 'crewos' });
  });

  it('correspondances fournisseurs et repli AI Gateway', () => {
    expect(crewosIdForFreeProvider('openrouter-free')).toBe('openrouter');
    expect(freeProviderIdForCrewos('openrouter')).toBe('openrouter-free');
    expect(shouldClearAiGatewayKey('groq', 'groq')).toBe(true);
    expect(shouldClearAiGatewayKey('openrouter-free', 'openrouter')).toBe(true);
    expect(shouldClearAiGatewayKey('gemini', 'groq')).toBe(false);
    expect(shouldClearAiGatewayKey('groq', 'openrouter')).toBe(false);
  });

  it('aiStore : pas de chargement basic sans consentement, purge au décochage, abonnement croisé', () => {
    const aiStore = read('src/crewos/core/aiStore.tsx');
    expect(aiStore).not.toContain('{ ...fromVault, ...prev }');
    expect(aiStore).toContain('ne pas LIRE le coffre obfusqué');
    expect(aiStore).toContain("kind === 'basic' && !remember");
    expect(aiStore).toContain('Purge du coffre basic_text non confirmée');
    expect(aiStore).toContain('onFreeProviderKeyErased');
    expect(aiStore).toContain("source: 'crewos'");
    expect(aiStore).toContain('crewos-ai-remember-keys');
    const store = read('src/state/store.ts');
    expect(store).toContain('shouldClearAiGatewayKey');
    const settings = read('src/ui/views/SettingsView.tsx');
    expect(settings).toContain("freeProviderEraseNote(outcome, clearedGateway, secretStoreKind() !== 'none')");
    expect(settings).not.toContain(".then(() => setKeyNotes");
  });
});

describe('P1-4 cluster LAN : étiquetage CSP honnête, CSP non élargie', () => {
  it('ws:// LAN/loopback bloqué en packagé, wss:// certificat valide seulement', () => {
    expect(validateLanWebSocketUrl('ws://192.168.1.10:8787').warning).toContain('CSP bloque ws://');
    expect(lanTransportPackagedNote('ws://192.168.1.10:8787')).toContain('non branché');
    expect(lanTransportPackagedNote('ws://127.0.0.1:8787')).toContain('bloqué par la CSP');
    expect(lanTransportPackagedNote('wss://pair.local:8787')).toContain('certificat du pair est valide');
    const index = read('index.html');
    const csp = /connect-src ([^;"]*)/.exec(index)?.[1] ?? '';
    expect(csp).toContain('wss:');
    expect(csp).not.toMatch(/(^|\s)ws:/);
    const studio = read('src/ui/views/StudioOSView.tsx');
    expect(studio).not.toContain('transport LAN réel');
    expect(studio).not.toContain('ws://192.168');
    expect(studio).toContain('transport non branché en packagé sans pont natif');
  });
});

describe('P2 confirmAction, endpoint LAN, mode ask', () => {
  it('aucun confirm direct dans les apps CrewOS visées', () => {
    for (const app of ['AgentHub', 'SampleVault', 'SyncBridge', 'PhaseModules', 'IdeaCatcher', 'MindCrew', 'ReleaseDeck']) {
      const src = read(`src/crewos/apps/${app}.tsx`);
      expect(src, app).not.toContain('window.confirm(');
      expect(src, app).not.toMatch(/(?<![\w.])confirm\(/);
      expect(src, app).toContain('confirmAction(');
    }
  });

  it('endpoint LAN : http bloqué CSP, https = autre appareil, loopback même machine', () => {
    expect(aiEndpointReachNote('http://192.168.1.10:11434/v1')).toContain('bloqué par la CSP');
    expect(aiEndpointReachNote('https://192.168.1.10:11434/v1')).toContain('autre appareil');
    expect(aiEndpointReachNote('http://localhost:11434/v1')).toContain('même machine');
    expect(aiEndpointReachNote('https://api.groq.com/openai/v1')).toContain('cloud https');
    const settings = read('src/ui/views/SettingsView.tsx');
    expect(settings).toContain('aiEndpointReachNote(s.aiBaseUrl)');
    expect(settings).not.toContain('les demandes restent sur ton réseau');
  });

  it('mode ask : rien ne part sans autorisation, message honnête affiché', () => {
    const route = routeAiTask({
      policy: 'ask', sensitivity: 'public', heavy: true,
      localAvailable: false, cloudAvailable: true,
    });
    expect(route.target).toBe('ask');
    expect(AI_ASK_HONEST_NOTE).toContain('aucun envoi n’a eu lieu');
    expect(AI_ASK_HONEST_NOTE).toContain('budget 0 €');
    expect(read('src/ui/views/SettingsView.tsx')).toContain('AI_ASK_HONEST_NOTE');
    expect(read('src/ui/views/CrewOSView.tsx')).toContain('AI_ASK_HONEST_NOTE');
  });
});
