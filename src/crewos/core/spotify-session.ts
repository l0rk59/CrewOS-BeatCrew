// Session Spotify personnelle (vague 2) : le flux complet, préparé au
// maximum sans compte de Lorenzo — il ne restera que SON Client ID, le
// redirect déclaré dans SON app Spotify et son autorisation.
//
// - PKCE S256 + state crypto, scopes minimaux (top/récents).
// - Pending persisté 10 min (localStorage) : le retour OAuth survit à la
//   mort de la WebView/session Android et au redémarrage PC.
// - Callback deep link (beatcrew://spotify-callback) ou URL web, finalisé
//   automatiquement dès le retour (zéro geste de plus), usage unique.
// - Refresh token uniquement dans le coffre système (Keystore Android /
//   safeStorage PC) quand il existe ; sinon non conservé et dit. Jamais
//   dans localStorage, jamais exporté, jamais loggé.
// - Erreurs typées FR (SpotifyError) : refus, redirect différent, Client
//   ID, compte non listé en mode développement, quota, réseau.

import { hasSecureStore, openExternal, platform, secretGet, secretSet } from '../../platform';
import {
  SPOTIFY_CALLBACK_KEY, SPOTIFY_PENDING_KEY, SpotifyError, exchangeSpotifyCode,
  fetchSpotifyTasteMetadata, parseSpotifyCallback, parseSpotifyPending, pkcePair,
  refreshSpotifyToken, serializeSpotifyPending, spotifyAuthUrl, spotifyOAuthState,
  spotifyRedirectForPlatform, tasteProfileFromSpotify, validateSpotifyRedirectUri,
  type SpotifyTrackMeta,
} from './spotify';

export const SPOTIFY_REFRESH_SECRET = 'spotify-refresh-token';

function storage(): Storage | null {
  try { return localStorage; } catch { return null; }
}

/** Redirect effectif : réglage manuel valide, sinon défaut de la surface. */
export function effectiveSpotifyRedirect(manual?: string): string {
  const trimmed = manual?.trim();
  if (trimmed) return validateSpotifyRedirectUri(trimmed);
  return spotifyRedirectForPlatform({
    protocol: location.protocol, hostname: location.hostname,
    origin: location.origin, pathname: location.pathname,
    isNativeApp: platform.isNative || platform.isElectron,
  });
}

/** Démarre l'autorisation dans le navigateur système. Retourne le redirect à déclarer. */
export async function startSpotifyOAuth(clientId: string, manualRedirect?: string): Promise<string> {
  const id = clientId.trim();
  if (!id) throw new Error('Renseigne d’abord le Client ID de TON app Spotify (dashboard développeur Spotify).');
  const redirectUri = effectiveSpotifyRedirect(manualRedirect);
  const pair = await pkcePair();
  const state = spotifyOAuthState();
  const store = storage();
  if (!store) throw new Error('Stockage local indisponible : impossible de garder le flux OAuth en attente.');
  store.setItem(SPOTIFY_PENDING_KEY, serializeSpotifyPending({
    verifier: pair.verifier, state, clientId: id, redirectUri, createdAt: Date.now(),
  }));
  store.removeItem(SPOTIFY_CALLBACK_KEY);
  openExternal(spotifyAuthUrl(id, redirectUri, pair.challenge, state));
  return redirectUri;
}

/** Le retour deep link/web est-il arrivé et en attente de finalisation ? */
export function spotifyCallbackWaiting(): boolean {
  const store = storage();
  if (!store) return false;
  if (store.getItem(SPOTIFY_CALLBACK_KEY)) return true;
  // Retour web : code/error dans l'URL de la page + pending vivant.
  const params = new URLSearchParams(location.search);
  return (params.has('code') || params.has('error'))
    && parseSpotifyPending(store.getItem(SPOTIFY_PENDING_KEY)) !== null;
}

/** Préserve l'URL de retour (deep link) pour finalisation automatique. */
export function storeSpotifyCallback(url: string): void {
  try { storage()?.setItem(SPOTIFY_CALLBACK_KEY, url.slice(0, 4096)); } catch { /* stockage plein */ }
}

async function keepRefreshToken(token: string | undefined): Promise<boolean> {
  if (!token || !hasSecureStore()) return false;
  try { return await secretSet(SPOTIFY_REFRESH_SECRET, token); } catch { return false; }
}

export interface SpotifyImportResult {
  tracks: SpotifyTrackMeta[];
  profile: ReturnType<typeof tasteProfileFromSpotify>;
  /** refresh token rangé dans le coffre système (resync sans re-autorisation) */
  refreshStored: boolean;
  message: string;
}

function importMessage(tracks: SpotifyTrackMeta[], refreshStored: boolean): string {
  const genres = new Set(tracks.flatMap((t) => t.genres ?? [])).size;
  return `Spotify importé : ${tracks.length} titres (métadonnées), ${genres} genres d’artistes, goût propagé aux agents ✓ `
    + (refreshStored
      ? 'Refresh token dans le coffre système : resync en un toucher, sans re-autorisation.'
      : 'Pas de coffre système ici : aucun token conservé, il faudra re-autoriser pour resynchroniser.');
}

/**
 * Finalise le retour OAuth (code -> token -> métadonnées -> profil goût).
 * Pending et callback effacés AVANT l'échange : usage unique, pas de rejeu.
 */
export async function finalizeSpotifyOAuth(): Promise<SpotifyImportResult> {
  const store = storage();
  if (!store) throw new Error('Stockage local indisponible : reconnecte Spotify.');
  const pending = parseSpotifyPending(store.getItem(SPOTIFY_PENDING_KEY));
  const callbackUrl = store.getItem(SPOTIFY_CALLBACK_KEY) || location.href;
  store.removeItem(SPOTIFY_PENDING_KEY);
  store.removeItem(SPOTIFY_CALLBACK_KEY);
  if (!pending) {
    throw new SpotifyError('invalid-grant',
      'Retour Spotify sans flux en attente (expiré après 10 min, ou démarré sur un autre appareil) : relance la connexion Spotify.');
  }
  const parsed = parseSpotifyCallback(callbackUrl, pending.state);
  if (!parsed.ok || !parsed.code) throw new Error(parsed.error ?? 'Retour Spotify incomplet.');
  const token = await exchangeSpotifyCode(pending.clientId, parsed.code, pending.redirectUri, pending.verifier);
  const refreshStored = await keepRefreshToken(token.refresh_token);
  const tracks = await fetchSpotifyTasteMetadata(token.access_token);
  if (!tracks.length) {
    throw new Error('Spotify connecté mais aucun titre top/récent lisible : écoute quelques titres puis resynchronise. Rien n’a été écrasé.');
  }
  return { tracks, profile: tasteProfileFromSpotify(tracks), refreshStored, message: importMessage(tracks, refreshStored) };
}

/** Resync via refresh token du coffre (rotation gérée). */
export async function resyncSpotify(clientId: string): Promise<SpotifyImportResult> {
  const id = clientId.trim();
  if (!id) throw new Error('Client ID Spotify manquant dans les réglages : resync impossible.');
  if (!hasSecureStore()) {
    throw new Error('Pas de coffre système sur cette surface : aucun refresh token conservé, reconnecte Spotify (PKCE).');
  }
  const refresh = await secretGet(SPOTIFY_REFRESH_SECRET);
  if (!refresh) throw new Error('Aucune connexion Spotify conservée : connecte Spotify une première fois (PKCE).');
  let token;
  try {
    token = await refreshSpotifyToken(id, refresh);
  } catch (e) {
    // Révoqué/expiré : on efface le coffre pour ne pas boucler sur un mort.
    if (e instanceof SpotifyError && e.kind === 'invalid-grant') {
      await secretSet(SPOTIFY_REFRESH_SECRET, '').catch(() => false);
    }
    throw e;
  }
  const refreshStored = token.refresh_token
    ? await keepRefreshToken(token.refresh_token) : true;
  const tracks = await fetchSpotifyTasteMetadata(token.access_token);
  if (!tracks.length) throw new Error('Resync Spotify : aucun titre top/récent lisible, goût précédent conservé.');
  return { tracks, profile: tasteProfileFromSpotify(tracks), refreshStored, message: importMessage(tracks, refreshStored) };
}

/** Déconnexion locale complète : pending, callback et refresh du coffre. */
export async function disconnectSpotify(): Promise<void> {
  const store = storage();
  store?.removeItem(SPOTIFY_PENDING_KEY);
  store?.removeItem(SPOTIFY_CALLBACK_KEY);
  // Anciennes clés session des versions précédentes.
  try {
    for (const key of ['spotify-verifier', 'spotify-state', 'spotify-client-id', 'spotify-redirect', 'spotify-callback-url']) {
      sessionStorage.removeItem(key);
    }
  } catch { /* session indisponible */ }
  if (hasSecureStore()) await secretSet(SPOTIFY_REFRESH_SECRET, '').catch(() => false);
}
