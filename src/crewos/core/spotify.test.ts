import { describe, expect, it } from 'vitest';
import { FREE_SOURCES, licenceAllowed, parseSpotifyCallback, pkcePair, quarantineCheck, spotifyAuthUrl, tasteProfileFromSpotify } from './spotify';
describe('Spotify + ressources gratuites',()=>{
 it('PKCE et auth URL scopes minimaux',async()=>{const p=await pkcePair();expect(p.verifier.length).toBeGreaterThan(30);
  const u=spotifyAuthUrl('cid','crewos://spotify',p.challenge,'state1234state1234');expect(u).toContain('code_challenge_method=S256');expect(u).not.toContain('streaming');});
 it('callback state et profil métadonnées',()=>{expect(parseSpotifyCallback('crewos://spotify?code=abc&state=state1234state1234','state1234state1234').ok).toBe(true);
  expect(parseSpotifyCallback('crewos://spotify?code=abc&state=x','state1234state1234').ok).toBe(false);
  expect(tasteProfileFromSpotify([{name:'A',artists:['X'],genres:['rap']}]).genres.rap).toBe(1);});
 it('registre licences et quarantaine',()=>{expect(FREE_SOURCES.length).toBeGreaterThanOrEqual(15);
  expect(licenceAllowed('CC BY-NC').ok).toBe(false);expect(licenceAllowed('CC0').ok).toBe(true);
  expect(quarantineCheck({name:'kick.wav',sizeBytes:1000,licence:'CC0',source:'Freesound'}).ok).toBe(true);
  expect(quarantineCheck({name:'x.exe',sizeBytes:1000,licence:'CC0',source:'?'}).ok).toBe(false);});
});

import {
  SpotifyError, exchangeSpotifyCode, fetchSpotifyTasteMetadata, parseSpotifyPending,
  refreshSpotifyToken, serializeSpotifyPending, spotifyHttpError, spotifyRedirectForPlatform,
} from './spotify';

describe('Spotify vague 2 : pending, redirect, erreurs, refresh, genres', () => {
  it('redirect par surface : app packagée deep link, web https/loopback page', () => {
    expect(spotifyRedirectForPlatform({ protocol: 'https:', hostname: 'localhost', origin: 'https://localhost', pathname: '/', isNativeApp: true }))
      .toBe('beatcrew://spotify-callback');
    expect(spotifyRedirectForPlatform({ protocol: 'https:', hostname: 'exemple.fr', origin: 'https://exemple.fr', pathname: '/app', isNativeApp: false }))
      .toBe('https://exemple.fr/app');
    expect(spotifyRedirectForPlatform({ protocol: 'http:', hostname: '127.0.0.1', origin: 'http://127.0.0.1:5173', pathname: '/', isNativeApp: false }))
      .toBe('http://127.0.0.1:5173/');
    expect(spotifyRedirectForPlatform({ protocol: 'file:', hostname: '', origin: 'null', pathname: '/index.html', isNativeApp: false }))
      .toBe('beatcrew://spotify-callback');
  });

  it('pending persisté borné par TTL et revalidé', () => {
    const pending = {
      verifier: 'v'.repeat(43), state: 's'.repeat(32), clientId: 'cid',
      redirectUri: 'beatcrew://spotify-callback', createdAt: 1_000_000,
    };
    const raw = serializeSpotifyPending(pending);
    expect(parseSpotifyPending(raw, 1_000_000 + 60_000)?.clientId).toBe('cid');
    expect(parseSpotifyPending(raw, 1_000_000 + 11 * 60_000)).toBeNull();
    expect(parseSpotifyPending('{"verifier":"court"}', 1_000_000)).toBeNull();
    expect(parseSpotifyPending('pas du json')).toBeNull();
  });

  it('callback refusé/state : messages honnêtes distincts', () => {
    const state = 's'.repeat(32);
    expect(parseSpotifyCallback(`beatcrew://spotify-callback?error=access_denied&state=${state}`, state).error)
      .toContain('refusée sur la page Spotify');
    expect(parseSpotifyCallback('beatcrew://spotify-callback?code=abc&state=autre-autre-autre-autre', state).error)
      .toContain('state différent');
  });

  it('erreurs HTTP typées et actionnables', () => {
    expect(spotifyHttpError(400, { error: 'invalid_client' }).kind).toBe('invalid-client');
    expect(spotifyHttpError(400, { error: 'invalid_grant', error_description: 'Invalid redirect URI' }).kind).toBe('redirect-mismatch');
    expect(spotifyHttpError(400, { error: 'invalid_grant' }).kind).toBe('invalid-grant');
    expect(spotifyHttpError(403, {}).message).toContain('utilisateur de TON app');
    const limited = spotifyHttpError(429, {}, '30');
    expect(limited.kind).toBe('rate-limited');
    expect(limited.retryAfterSec).toBe(30);
  });

  it('échange + refresh : refresh_token récupéré, rotation, invalid_grant typé', async () => {
    const ok = (async () => new Response(JSON.stringify({
      access_token: 'at', token_type: 'Bearer', expires_in: 3600, refresh_token: 'r'.repeat(40),
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as unknown as typeof fetch;
    const token = await exchangeSpotifyCode('cid', 'code', 'beatcrew://spotify-callback', 'v'.repeat(43), ok);
    expect(token.refresh_token).toBe('r'.repeat(40));
    const refreshed = await refreshSpotifyToken('cid', 'r'.repeat(40), ok);
    expect(refreshed.access_token).toBe('at');
    const revoked = (async () => new Response(JSON.stringify({ error: 'invalid_grant' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } })) as unknown as typeof fetch;
    await expect(refreshSpotifyToken('cid', 'r'.repeat(40), revoked))
      .rejects.toMatchObject({ kind: 'invalid-grant' });
    const offline = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    await expect(refreshSpotifyToken('cid', 'r'.repeat(40), offline))
      .rejects.toBeInstanceOf(SpotifyError);
  });

  it('genres branchés via top artists (les titres n’en portent pas)', async () => {
    const fetchMock = (async (url: string) => {
      const body = url.includes('/me/top/artists')
        ? { items: [{ name: 'Artiste A', genres: ['rap français', 'trap'] }, { name: 'Artiste B', genres: ['drill'] }] }
        : url.includes('/me/top/tracks')
          ? { items: [{ name: 'Titre 1', artists: [{ name: 'Artiste A' }] }] }
          : { items: [{ track: { name: 'Titre 2', artists: [{ name: 'Artiste A' }] } }] };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;
    const tracks = await fetchSpotifyTasteMetadata('at', fetchMock);
    const profile = tasteProfileFromSpotify(tracks);
    expect(profile.genres['rap français']).toBeGreaterThanOrEqual(2);
    expect(profile.genres.drill).toBe(1);
    expect(profile.artists['Artiste B']).toBe(1);
  });
});
