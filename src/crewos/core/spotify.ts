export const SPOTIFY_SCOPES=['user-library-read','playlist-read-private','user-top-read','user-read-recently-played','user-read-playback-state'];
const b64url=(u:Uint8Array)=>btoa(String.fromCharCode(...u)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export async function pkcePair(){
 const verifier=b64url(crypto.getRandomValues(new Uint8Array(32)));
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier));
 return{verifier,challenge:b64url(new Uint8Array(digest))};
}
export function spotifyAuthUrl(clientId:string,redirectUri:string,challenge:string,state:string){
 if(!clientId.trim()||!challenge.trim()||state.length<8)throw new Error('Spotify OAuth : clientId, challenge PKCE et state (8+ caractères) requis.');
 let redirect:URL;try{redirect=new URL(redirectUri);}catch{throw new Error('Spotify OAuth : redirectUri invalide.');}
 if(redirect.protocol!=='https:'&&redirect.hostname!=='localhost'&&redirect.protocol!=='crewos:')
  throw new Error('Spotify OAuth : redirectUri HTTPS (ou localhost/app) requis, jamais HTTP public.');
 const u=new URL('https://accounts.spotify.com/authorize');
 u.searchParams.set('client_id',clientId);u.searchParams.set('response_type','code');u.searchParams.set('redirect_uri',redirectUri);
 u.searchParams.set('code_challenge_method','S256');u.searchParams.set('code_challenge',challenge);u.searchParams.set('state',state);
 u.searchParams.set('scope',SPOTIFY_SCOPES.join(' '));return u.toString();
}
export function parseSpotifyCallback(url:string,expectedState:string){
 if(expectedState.length<8)return{ok:false,error:'State OAuth absent ou trop court : callback refusé'};
 let u:URL;try{u=new URL(url);}catch{return{ok:false,error:'Callback Spotify illisible'};}
 const code=u.searchParams.get('code');const state=u.searchParams.get('state');const error=u.searchParams.get('error');
 if(error)return{ok:false,error};if(!code||state!==expectedState)return{ok:false,error:'Code ou state invalide'};return{ok:true,code};
}
export interface SpotifyTrackMeta{name:string;artists:string[];album?:string;genres?:string[];url?:string;image?:string}
export function tasteProfileFromSpotify(tracks:SpotifyTrackMeta[]){
 const count=(vals:string[]):Record<string,number>=>Object.fromEntries([...new Set(vals)].map(v=>[v,vals.filter(x=>x===v).length] as [string,number]).sort((a,b)=>b[1]-a[1]));
 return{artists:count(tracks.flatMap(t=>t.artists)),genres:count(tracks.flatMap(t=>t.genres??[])),tracks:tracks.length,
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
export async function exchangeSpotifyCode(
  clientId: string, code: string, redirectUri: string, verifier: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SpotifyTokenResponse> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code', code, redirect_uri: redirectUri,
    client_id: clientId, code_verifier: verifier,
  });
  const res = await fetchImpl('https://accounts.spotify.com/api/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
  });
  if (!res.ok) throw new Error(`Spotify token HTTP ${res.status}`);
  const data = await res.json() as SpotifyTokenResponse;
  if (!data.access_token) throw new Error('Spotify token absent');
  return data;
}

interface SpotifyApiTrack { name?: string; artists?: { name?: string }[]; album?: { name?: string }; external_urls?: { spotify?: string } }
export async function fetchSpotifyTasteMetadata(
  accessToken: string, fetchImpl: typeof fetch = fetch,
): Promise<SpotifyTrackMeta[]> {
  const get = async (path: string) => {
    const res = await fetchImpl(`https://api.spotify.com/v1${path}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      // 401 (token expiré) et 429 (quota) ne doivent pas ressembler à une
      // bibliothèque vide : l’appelant doit re-authentifier ou attendre.
      const retryAfter = typeof res.headers?.get === 'function' ? res.headers.get('retry-after') : null;
      throw new Error(`Spotify HTTP ${res.status}${res.status === 429 && retryAfter ? ` (retry-after ${retryAfter}s)` : ''}${res.status === 401 ? ' : token expiré, reconnecter Spotify' : ''}`);
    }
    return res.json() as Promise<Record<string, unknown>>;
  };
  const [top, recent] = await Promise.all([
    get('/me/top/tracks?limit=30&time_range=medium_term'),
    get('/me/player/recently-played?limit=30'),
  ]);
  const tracks: SpotifyTrackMeta[] = [];
  const pushTrack = (t: SpotifyApiTrack | undefined) => {
    if (!t?.name) return;
    tracks.push({
      name: t.name,
      artists: (t.artists ?? []).map((a) => a.name ?? '').filter(Boolean),
      album: t.album?.name,
      url: t.external_urls?.spotify,
    });
  };
  for (const item of ((top?.items as SpotifyApiTrack[] | undefined) ?? [])) pushTrack(item);
  for (const item of ((recent?.items as { track?: SpotifyApiTrack }[] | undefined) ?? [])) pushTrack(item.track);
  return tracks;
}
