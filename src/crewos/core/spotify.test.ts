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
