export const SPOTIFY_SCOPES=['user-library-read','playlist-read-private','user-top-read','user-read-recently-played','user-read-playback-state'];
const b64url=(u:Uint8Array)=>btoa(String.fromCharCode(...u)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export async function pkcePair(){
 const verifier=b64url(crypto.getRandomValues(new Uint8Array(32)));
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier));
 return{verifier,challenge:b64url(new Uint8Array(digest))};
}
export function spotifyAuthUrl(clientId:string,redirectUri:string,challenge:string,state:string){
 const u=new URL('https://accounts.spotify.com/authorize');
 u.searchParams.set('client_id',clientId);u.searchParams.set('response_type','code');u.searchParams.set('redirect_uri',redirectUri);
 u.searchParams.set('code_challenge_method','S256');u.searchParams.set('code_challenge',challenge);u.searchParams.set('state',state);
 u.searchParams.set('scope',SPOTIFY_SCOPES.join(' '));return u.toString();
}
export function parseSpotifyCallback(url:string,expectedState:string){
 const u=new URL(url);const code=u.searchParams.get('code');const state=u.searchParams.get('state');const error=u.searchParams.get('error');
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
export function licenceAllowed(licence:string,monetized=true){
 const l=licence.toLowerCase();
 if(l.includes('nc')||l.includes('non-commercial')||l.includes('non commercial'))return{ok:!monetized,reason:'Non-commercial séparé, bloqué pour release monétisée par défaut'};
 if(l.includes('cc0')||l.includes('cc by')||l.includes('royalty-free'))return{ok:true,reason:'Licence claire, attribution à conserver si requise'};
 return{ok:false,reason:'Licence ambiguë : quarantaine, pas de téléchargement automatique'};
}
export function quarantineCheck(item:{name:string;sizeBytes:number;licence:string;source:string}){
 const lic=licenceAllowed(item.licence,true);const ext=item.name.split('.').pop()?.toLowerCase()??'';
 const safeExt=['wav','mp3','flac','ogg','mid','midi','json','zip'].includes(ext);
 return{ok:lic.ok&&safeExt&&item.sizeBytes>0&&item.sizeBytes<500*1024*1024,licence:lic,checks:['type','taille','hash à calculer','licence/provenance','doublons SmartSearch','RightsLedger']};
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
    if (!res.ok) return null;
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
