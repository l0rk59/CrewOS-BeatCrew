import { sanitizeImportedText } from '../../unified/trustGuards';
import { readBoundedBody } from '../../integration/ai-gateway';
/**
 * Scopes minimaux : seuls les endpoints réellement appelés
 * (/me/top/tracks, /me/player/recently-played). Pas de bibliothèque, pas
 * de playlists privées, pas d'état de lecture.
 */
export const SPOTIFY_SCOPES=['user-top-read','user-read-recently-played'];
const b64url=(u:Uint8Array)=>btoa(String.fromCharCode(...u)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export async function pkcePair(){
 const verifier=b64url(crypto.getRandomValues(new Uint8Array(32)));
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier));
 return{verifier,challenge:b64url(new Uint8Array(digest))};
}
/** State OAuth cryptographique (256 bits), jamais Math.random. */
export function spotifyOAuthState():string{
 return b64url(crypto.getRandomValues(new Uint8Array(32)));
}
/**
 * Redirect URI acceptée : https public, http loopback uniquement
 * (localhost/127.0.0.1, exigence Spotify), ou schéma d'app exact
 * beatcrew://spotify-callback / crewos://spotify. Jamais d'identifiants,
 * jamais de fragment, jamais un autre schéma.
 */
export function validateSpotifyRedirectUri(redirectUri:string):string{
 let redirect:URL;try{redirect=new URL(redirectUri);}catch{throw new Error('Spotify OAuth : redirectUri invalide.');}
 if(redirect.username||redirect.password||redirect.hash)
  throw new Error('Spotify OAuth : redirectUri sans identifiants ni fragment requis.');
 const loopback=redirect.hostname==='localhost'||redirect.hostname==='127.0.0.1'||redirect.hostname==='[::1]';
 if(redirect.protocol==='https:'&&!loopback)return redirectUri;
 if(redirect.protocol==='http:'&&loopback)return redirectUri;
 if(redirect.protocol==='beatcrew:'&&redirect.hostname==='spotify-callback')return redirectUri;
 if(redirect.protocol==='crewos:'&&redirect.hostname==='spotify')return redirectUri;
 throw new Error('Spotify OAuth : redirectUri HTTPS (ou loopback/app beatcrew://spotify-callback) requis, jamais HTTP public.');
}
export function spotifyAuthUrl(clientId:string,redirectUri:string,challenge:string,state:string){
 if(!clientId.trim()||clientId.length>128||!challenge.trim()||state.length<16)throw new Error('Spotify OAuth : clientId, challenge PKCE et state crypto (16+ caractères) requis.');
 validateSpotifyRedirectUri(redirectUri);
 const u=new URL('https://accounts.spotify.com/authorize');
 u.searchParams.set('client_id',clientId.trim());u.searchParams.set('response_type','code');u.searchParams.set('redirect_uri',redirectUri);
 u.searchParams.set('code_challenge_method','S256');u.searchParams.set('code_challenge',challenge);u.searchParams.set('state',state);
 u.searchParams.set('scope',SPOTIFY_SCOPES.join(' '));return u.toString();
}
export function parseSpotifyCallback(url:string,expectedState:string){
 if(expectedState.length<16)return{ok:false,error:'State OAuth absent ou trop court : callback refusé'};
 if(url.length>4096)return{ok:false,error:'Callback Spotify trop long : refusé'};
 let u:URL;try{u=new URL(url);}catch{return{ok:false,error:'Callback Spotify illisible'};}
 const code=u.searchParams.get('code');const state=u.searchParams.get('state');const error=u.searchParams.get('error');
 if(error)return{ok:false,error:'Spotify a refusé l’autorisation'};if(!code||code.length>1024||state!==expectedState)return{ok:false,error:'Code ou state invalide'};return{ok:true,code};
}
export interface SpotifyTrackMeta{name:string;artists:string[];album?:string;genres?:string[];url?:string;image?:string}
export function tasteProfileFromSpotify(tracks:SpotifyTrackMeta[]){
 // Métadonnées externes = données importées : sanitizeImportedText avant
 // tout affichage/réinjection dans un prompt (injection, bidi, zero-width).
 const clean=(v:string)=>sanitizeImportedText(v,120).text;
 const safeTracks=tracks.slice(0,200).map(t=>({...t,artists:t.artists.map(clean).filter(a=>a&&!a.includes('métadonnée suspecte')),genres:(t.genres??[]).map(clean).filter(g=>g&&!g.includes('métadonnée suspecte'))}));
 const count=(vals:string[]):Record<string,number>=>Object.fromEntries([...new Set(vals)].map(v=>[v,vals.filter(x=>x===v).length] as [string,number]).sort((a,b)=>b[1]-a[1]));
 return{artists:count(safeTracks.flatMap(t=>t.artists)),genres:count(safeTracks.flatMap(t=>t.genres??[])),tracks:safeTracks.length,
  note:'Métadonnées autorisées uniquement; aucun audio Spotify, aucune ingestion ML du contenu Spotify.'};
}
export const FREE_SOURCES=[
 {name:'Freesound',access:'API',licence:'par item CC0/CC BY/CC BY-NC',commercial:'selon item',attribution:'souvent requise',limits:'clé API, rate limits'},
 {name:'Internet Archive',access:'API/lien',licence:'par item',commercial:'selon item',attribution:'selon item',limits:'vérifier droits'},
 {name:'Wikimedia Commons',access:'API',licence:'libre par fichier',commercial:'selon licence',attribution:'souvent requise',limits:'par fichier'},
 {name:'Openverse',access:'API',licence:'CC par item',commercial:'filtre licence',attribution:'requise selon CC',limits:'rate limits'},
 {name:'MusicBrainz',access:'API',licence:'métadonnées ouvertes',commercial:'métadonnées',attribution:'courtoisie',limits:'1 req/s'},
 {name:'Jamendo',access:'API/lien',licence:'CC/licence',commercial:'selon licence',attribution:'selon licence',limits:'conditions Jamendo'},
 {name:'Pianobook / Decent Sampler',access:'lien',licence:'par instrument',commercial:'selon instrument',attribution:'selon instrument',limits:'téléchargement manuel'},
 {name:'VSCO2',access:'lien',licence:'CC0 (vérifier version)',commercial:'oui si CC0',attribution:'non si CC0',limits:'gros fichiers'},
 {name:'Philharmonia',access:'lien',licence:'usage échantillons selon conditions',commercial:'vérifier',attribution:'vérifier',limits:'conditions site'},
 {name:'MusicRadar SampleRadar',access:'lien',licence:'royalty-free selon pack',commercial:'selon pack',attribution:'selon pack',limits:'pas de redistribution'},
 {name:'Looperman',access:'lien',licence:'par loop',commercial:'selon loop',attribution:'souvent',limits:'Content ID possible'},
 {name:'BandLab Sounds',access:'lien/app',licence:'royalty-free selon conditions',commercial:'selon conditions',attribution:'selon conditions',limits:'compte/conditions'},
 {name:'99Sounds',access:'lien',licence:'royalty-free selon pack',commercial:'selon pack',attribution:'selon pack',limits:'pas de redistribution'},
 {name:'Ghosthack / Cymatics free packs',access:'lien',licence:'royalty-free selon pack',commercial:'selon pack',attribution:'selon pack',limits:'email/conditions, pas de bypass'},
 {name:'Datasets MIDI ouverts',access:'lien/API',licence:'par dataset',commercial:'selon dataset',attribution:'selon dataset',limits:'provenance à vérifier'},
];
export interface LicenceVerdict{ok:boolean;reason:string;attributionRequired:boolean;shareAlike:boolean;nonCommercial:boolean;noDerivatives:boolean}
/**
 * Verdict licence par jetons (pas par sous-chaînes : « sync » contient « nc »).
 * NC bloque le monétisé, ND bloque tout usage dérivé (sample transformé),
 * SA impose le partage à l’identique, BY impose l’attribution. Une licence
 * mixte « par item » n’est jamais approuvée en bloc.
 */
export function licenceAllowed(licence:string,monetized=true):LicenceVerdict{
 const l=` ${licence.toLowerCase().replace(/[^a-z0-9]+/g,' ')} `;
 const has=(...tokens:string[])=>tokens.some(t=>l.includes(` ${t} `));
 const nonCommercial=has('nc')||l.includes(' non commercial ')||l.includes(' noncommercial ');
 const noDerivatives=has('nd')||l.includes(' no derivatives ')||l.includes(' no derivative ');
 const shareAlike=has('sa')||l.includes(' share alike ')||l.includes(' sharealike ');
 const attributionRequired=has('by')||l.includes(' attribution ');
 const base={attributionRequired,shareAlike,nonCommercial,noDerivatives};
 if(l.includes(' par item ')||l.includes(' selon item ')||l.includes(' selon licence ')||l.includes(' selon pack ')||l.includes(' selon instrument '))
  return{...base,ok:false,reason:'Licence variable par item : vérifier l’item précis, jamais approuver la source en bloc'};
 if(noDerivatives)return{...base,ok:false,reason:'ND (pas de dérivés) : sample transformé/beat dérivé bloqué, quarantaine'};
 if(nonCommercial)return{...base,ok:!monetized,reason:'Non-commercial séparé, bloqué pour release monétisée par défaut'};
 if(has('mit')||has('apache')||l.includes(' bsd '))
  return{...base,attributionRequired:true,ok:true,reason:'MIT/Apache/BSD : usage commercial libre, notice de licence à conserver'};
 if(has('cc0')||l.includes(' public domain ')||l.includes(' domaine public '))
  return{...base,attributionRequired:false,ok:true,reason:'CC0/domaine public : usage commercial libre, provenance conservée'};
 if(has('cc')&&(attributionRequired||shareAlike))
  return{...base,ok:true,reason:`CC ${shareAlike?'SA : partage à l’identique des dérivés ; ':''}${attributionRequired?'attribution obligatoire à consigner':''}`.trim()};
 if(l.includes(' royalty free ')&&!l.includes(' not royalty free ')&&!l.includes(' pas royalty free '))
  return{...base,ok:true,reason:'Royalty-free déclaré : conserver les conditions du pack dans RightsLedger'};
 if(l.includes(' sync ')||l.includes(' master ')||l.includes(' licence commerciale ')||l.includes(' commercial license '))
  return{...base,ok:false,reason:'Licence commerciale/sync à documenter (contrat, territoire, durée) avant usage'};
 return{...base,ok:false,reason:'Licence ambiguë : quarantaine, pas de téléchargement automatique'};
}
export function quarantineCheck(item:{name:string;sizeBytes:number;licence:string;source:string;sha256?:string}){
 const lic=licenceAllowed(item.licence,true);
 const name=item.name.trim();
 const ext=name.split('.').pop()?.toLowerCase()??'';
 const safeExt=['wav','mp3','flac','ogg','mid','midi','json'].includes(ext);
 const pathTraversal=name.includes('/')||name.includes('\\')||name.includes('..');
 const doubleExt=/\.(exe|dll|sh|bat|cmd|js|jar|zip|rar|7z)\.[a-z0-9]+$/i.test(name);
 const sizeOk=Number.isFinite(item.sizeBytes)&&item.sizeBytes>0&&item.sizeBytes<500*1024*1024;
 const hashOk=item.sha256===undefined||/^[a-f0-9]{64}$/i.test(item.sha256);
 return{ok:lic.ok&&safeExt&&sizeOk&&hashOk&&!pathTraversal&&!doubleExt,licence:lic,
  checks:['type (archives refusées : décompresser et inspecter manuellement)','taille finie bornée','hash SHA-256 à calculer/vérifier','licence/provenance par item','doublons SmartSearch','RightsLedger']};
}

export const SEED_TASTE_PROFILE={
 source:'Spotify connecté à Muse, métadonnées observées, corrigeable par Lorenzo',
 genres:{'rap français':10,'rap mélodique':8,'trap':7,'drill':5,'cloud rap':6,'mélancolique':8},
 artists:{'So La Lune':10,'Bouss':8,'Jul':6,'SCH':6,'Maes':5,'PNL':5,'Vald':5,'Souffrance':5,'HOUDI':4,'RK':4,'Hornet La Frappe':4,'Naps':4,'Sadek':4,'Aladin 135':4},
 resourcePriorities:['drums trap/drill libres','808 accordées','pads mélancoliques','arpèges cloud','samples CC0/CC BY compatibles rap FR'],
 note:'Seed par défaut uniquement; aucun audio Spotify, aucun token stocké, pondérations corrigeables.'
};

export interface SpotifyTokenResponse { access_token: string; token_type: string; expires_in: number; scope?: string }

/**
 * Fetch Spotify borné : hôte épinglé par l'URL codée en dur, redirects
 * refusés (le token/code ne suit aucun 30x), timeout couvrant en-têtes +
 * corps, corps streamé plafonné à 512 Kio.
 */
async function spotifyJson(
  url: string, init: RequestInit, fetchImpl: typeof fetch, timeoutMs = 15000,
): Promise<{ status: number; headers: Headers; data: Record<string, unknown> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, Math.min(60000, timeoutMs)));
  try {
    const res = await fetchImpl(url, { ...init, redirect: 'manual', signal: controller.signal });
    if (res.status >= 300 && res.status < 400) {
      try { await res.body?.cancel(); } catch { /* déjà fermé */ }
      throw new Error(`Spotify redirection refusée (HTTP ${res.status}) : le token reste sur l’hôte Spotify épinglé.`);
    }
    // Mocks historiques sans body/headers : repli json() borné par le timer.
    if (!res.body && typeof res.json === 'function' && typeof res.text !== 'function') {
      const data = await res.json() as Record<string, unknown>;
      return { status: res.status, headers: res.headers, data };
    }
    const bytes = await readBoundedBody(res, 512 * 1024, controller.signal);
    let data: Record<string, unknown> = {};
    if (bytes.length) {
      try { data = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>; }
      catch (e) { throw new Error('Spotify réponse illisible.', { cause: e }); }
    }
    return { status: res.status, headers: res.headers, data };
  } catch (e) {
    if (controller.signal.aborted) throw new Error('Spotify délai dépassé (en-têtes ou corps) : réessaie.', { cause: e });
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function exchangeSpotifyCode(
  clientId: string, code: string, redirectUri: string, verifier: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SpotifyTokenResponse> {
  if (!clientId.trim() || clientId.length > 128) throw new Error('Spotify OAuth : clientId invalide.');
  if (!code || code.length > 1024) throw new Error('Spotify OAuth : code absent ou trop long.');
  if (!verifier || verifier.length < 43 || verifier.length > 128) throw new Error('Spotify OAuth : verifier PKCE invalide.');
  // Le redirect d'échange doit être exactement celui validé à l'autorisation.
  validateSpotifyRedirectUri(redirectUri);
  const body = new URLSearchParams({
    grant_type: 'authorization_code', code, redirect_uri: redirectUri,
    client_id: clientId.trim(), code_verifier: verifier,
  });
  const { status, data } = await spotifyJson('https://accounts.spotify.com/api/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
  }, fetchImpl);
  if (status < 200 || status >= 300) throw new Error(`Spotify token HTTP ${status}`);
  const token = data as unknown as SpotifyTokenResponse;
  if (typeof token.access_token !== 'string' || !token.access_token || token.access_token.length > 4096) {
    throw new Error('Spotify token absent');
  }
  if (typeof token.token_type !== 'string' || token.token_type.toLowerCase() !== 'bearer') {
    throw new Error('Spotify token_type inattendu');
  }
  return {
    access_token: token.access_token,
    token_type: token.token_type,
    expires_in: typeof token.expires_in === 'number' && Number.isFinite(token.expires_in)
      ? Math.max(0, Math.min(86400, Math.floor(token.expires_in))) : 0,
    scope: typeof token.scope === 'string' ? token.scope.slice(0, 512) : undefined,
  };
}

interface SpotifyApiTrack { name?: string; artists?: { name?: string }[]; album?: { name?: string }; external_urls?: { spotify?: string } }
export async function fetchSpotifyTasteMetadata(
  accessToken: string, fetchImpl: typeof fetch = fetch,
): Promise<SpotifyTrackMeta[]> {
  if (!accessToken || accessToken.length > 4096) throw new Error('Spotify token absent : reconnecter Spotify.');
  const get = async (path: string) => {
    const { status, headers, data } = await spotifyJson(`https://api.spotify.com/v1${path}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    }, fetchImpl);
    if (status < 200 || status >= 300) {
      // 401 (token expiré) et 429 (quota) ne doivent pas ressembler à une
      // bibliothèque vide : l’appelant doit re-authentifier ou attendre.
      const retryAfter = typeof headers?.get === 'function' ? headers.get('retry-after') : null;
      const retry = retryAfter && /^\d{1,6}$/.test(retryAfter) ? retryAfter : null;
      throw new Error(`Spotify HTTP ${status}${status === 429 && retry ? ` (retry-after ${retry}s)` : ''}${status === 401 ? ' : token expiré, reconnecter Spotify' : ''}`);
    }
    return data;
  };
  const [top, recent] = await Promise.all([
    get('/me/top/tracks?limit=30&time_range=medium_term'),
    get('/me/player/recently-played?limit=30'),
  ]);
  const tracks: SpotifyTrackMeta[] = [];
  const clean = (v: unknown, max = 200) => typeof v === 'string'
    ? sanitizeImportedText(v, max).text : '';
  const pushTrack = (t: SpotifyApiTrack | undefined) => {
    const name = clean(t?.name);
    if (!name || name.includes('métadonnée suspecte')) return;
    let url: string | undefined;
    const rawUrl = t?.external_urls?.spotify;
    if (typeof rawUrl === 'string' && rawUrl.length <= 512) {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol === 'https:' && parsed.hostname === 'open.spotify.com') url = parsed.href;
      } catch { url = undefined; }
    }
    tracks.push({
      name,
      artists: (t?.artists ?? []).slice(0, 10).map((a) => clean(a.name, 120))
        .filter((a) => a && !a.includes('métadonnée suspecte')),
      album: clean(t?.album?.name) || undefined,
      url,
    });
  };
  for (const item of ((top?.items as SpotifyApiTrack[] | undefined) ?? []).slice(0, 50)) pushTrack(item);
  for (const item of ((recent?.items as { track?: SpotifyApiTrack }[] | undefined) ?? []).slice(0, 50)) pushTrack(item.track);
  return tracks.slice(0, 100);
}
