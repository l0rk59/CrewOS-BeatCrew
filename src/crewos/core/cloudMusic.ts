// Cloud musique gratuit — catalogue honnête licences/quotas. Aucune API
// gratuite illimitée promise, aucun scraping, aucune API non officielle.
// Clés personnelles référencées par keyRef (coffre natif), jamais en clair ici.
export type CloudAccess='api-key'|'hf-space'|'endpoint-personnel'|'import-manuel'|'guide-job';
export interface CloudMusicProvider{
  id:string;name:string;access:CloudAccess;license:string;commercialUse:'oui'|'non'|'selon-plan'|'a-verifier';
  freeQuota:string;endpoint?:string;keyRef?:string;instrumentalOnly:boolean;notes:string;officialUrl:string;
}
export const CLOUD_MUSIC_CATALOG:CloudMusicProvider[]=[
 {id:'ace-step-15',name:'ACE-Step 1.5 (open, MIT)',access:'endpoint-personnel',license:'MIT (code et poids publiés)',commercialUse:'oui',
  freeQuota:'Gratuit en auto-hébergement / HF Space ZeroGPU selon disponibilité et quotas du Space; pas d’API gratuite illimitée.',
  instrumentalOnly:true,notes:'Meilleure option réaliste gratuite: endpoint personnel (PC/cluster/Colab export) ou Space officiel. Prompt instrumental uniquement dans CrewOS.',
  officialUrl:'https://github.com/ACE-Music/ACE-Step-1.5'},
 {id:'stable-audio',name:'Stable Audio (hosted / Open Small)',access:'api-key',license:'Stability Community License (poids ouverts, seuil revenus) / conditions API',commercialUse:'selon-plan',
  freeQuota:'Crédits gratuits limités à l’inscription puis payant à l’usage; Open Small auto-hébergeable gratuitement sous licence.',
  instrumentalOnly:true,notes:'Vérifier plan et licence avant release monétisée; enregistrer provenance.',officialUrl:'https://stability.ai/stable-audio'},
 {id:'elevenlabs-music',name:'ElevenLabs Music',access:'api-key',license:'Conditions ElevenLabs Music selon plan',commercialUse:'selon-plan',
  freeQuota:'Crédits gratuits mensuels limités; plan gratuit sans licence commerciale (attribution, usage personnel).',
  instrumentalOnly:true,notes:'Commercial seulement sur plan payant adapté; CrewOS bloque les releases monétisées en plan gratuit.',officialUrl:'https://elevenlabs.io/music'},
 {id:'musicgen',name:'Meta MusicGen',access:'endpoint-personnel',license:'Code MIT, poids CC-BY-NC 4.0',commercialUse:'non',
  freeQuota:'Gratuit en local/Colab, mais non commercial.',instrumentalOnly:true,
  notes:'Bloqué par défaut pour toute release monétisée; expérimentation personnelle seulement.',officialUrl:'https://facebookresearch.github.io/audiocraft/model_cards/MUSICGEN_MODEL_CARD.html'},
 {id:'hf-inference',name:'Hugging Face Inference / Spaces',access:'hf-space',license:'Selon modèle et Space',commercialUse:'a-verifier',
  freeQuota:'Quotas gratuits variables (ZeroGPU/Inference), files d’attente possibles.',instrumentalOnly:true,
  notes:'Toujours vérifier licence du modèle précis avant usage commercial.',officialUrl:'https://huggingface.co/docs/inference-providers'},
 {id:'suno-udio-manuel',name:'Suno / Udio (import manuel uniquement)',access:'import-manuel',license:'Conditions du service selon plan',commercialUse:'selon-plan',
  freeQuota:'Plans gratuits généralement non commerciaux.',instrumentalOnly:true,
  notes:'Aucun scraping ni API non officielle: Lorenzo génère lui-même puis importe le fichier avec provenance.',officialUrl:'https://suno.com'},
 {id:'colab-kaggle',name:'Colab / Kaggle (guide + export job)',access:'guide-job',license:'Selon modèle exécuté',commercialUse:'a-verifier',
  freeQuota:'GPU gratuit limité, sessions éphémères, conditions anti-abus.',instrumentalOnly:true,
  notes:'CrewOS exporte un job reproductible; aucune automatisation abusive ni contournement de quotas.',officialUrl:'https://colab.research.google.com'},
];
export interface CloudJobRequest{providerId:string;prompt:string;durationSec:number;commercial:boolean;seed?:number;keyRef?:string;endpoint?:string}
export function validateCloudJob(req:CloudJobRequest){
  const p=CLOUD_MUSIC_CATALOG.find(x=>x.id===req.providerId);
  const blockers:string[]=[],warnings:string[]=[];
  if(!p)blockers.push('Fournisseur inconnu.');
  if(/\b(paroles|lyrics|chant|voix chantée|singing|vocals)\b/i.test(req.prompt))blockers.push('Paroles/voix chantée exclues par Lorenzo: prompt instrumental uniquement.');
  if(p&&req.commercial&&p.commercialUse==='non')blockers.push(`${p.name}: licence non commerciale, release monétisée bloquée.`);
  if(p&&req.commercial&&p.commercialUse==='selon-plan')warnings.push('Vérifier que le plan actif autorise l’usage commercial avant publication.');
  if(p&&req.commercial&&p.commercialUse==='a-verifier')warnings.push('Licence du modèle précis à vérifier et enregistrer dans RightsLedger.');
  if(p?.access==='api-key'&&!req.keyRef)warnings.push('Clé personnelle requise (référence coffre, jamais en clair).');
  if(p?.access==='endpoint-personnel'&&!req.endpoint)warnings.push('Endpoint personnel à configurer (PC, cluster ou Space).');
  if(!req.prompt.trim())blockers.push('Prompt instrumental vide.');
  if(!Number.isFinite(req.durationSec)||req.durationSec<1||req.durationSec>600)blockers.push('Durée hors limites (1–600 s).');
  if(req.seed!==undefined&&(!Number.isInteger(req.seed)||req.seed<0))blockers.push('Seed entier positif requis.');
  if(req.keyRef&&!/^keyref:\/\/[a-z0-9._-]+$/i.test(req.keyRef))blockers.push('keyRef doit être une référence coffre (keyref://…), jamais une clé en clair.');
  if(req.endpoint){try{const u=new URL(req.endpoint);
    if(u.protocol!=='https:'&&u.protocol!=='http:')blockers.push('Endpoint http(s) uniquement.');
    else if(u.username||u.password)blockers.push('Endpoint sans identifiants dans l’URL (coffre/keyRef).');
    else if(u.protocol==='http:'&&!['localhost','127.0.0.1'].includes(u.hostname)&&!u.hostname.endsWith('.local')&&u.hostname.includes('.')&&!/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname))
      blockers.push('Endpoint HTTP public refusé : HTTPS, ou HTTP LAN/localhost seulement.');
    else if(u.protocol==='http:')warnings.push('Endpoint HTTP LAN/local : pas de secret en transit, réseau de confiance uniquement.');
  }catch{blockers.push('Endpoint invalide.');}}
  return{ok:blockers.length===0,blockers,warnings,provider:p??null};
}
export function buildCloudJob(req:CloudJobRequest){
  const v=validateCloudJob(req);
  return{...v,job:v.ok?{kind:'cloud-music-job',provider:req.providerId,prompt:req.prompt,durationSec:req.durationSec,
    instrumental:true,seed:req.seed??null,keyRef:req.keyRef??null,endpoint:req.endpoint??null,
    provenance:{source:v.provider?.name,license:v.provider?.license,commercial:req.commercial,quota:v.provider?.freeQuota},
    rightsLedgerEntry:{title:`Cloud music — ${v.provider?.name}`,license:v.provider?.license,commercial:req.commercial,status:'à vérifier avant release'},
    fallback:'local/cluster (Realistic Audio Engine) si quota atteint ou endpoint indisponible'}:null};
}
export interface QuotaState{providerId:string;used:number;limit:number;resetAt?:string}
export function quotaDecision(q:QuotaState){
  if(!Number.isFinite(q.limit)||q.limit<=0)return{allowed:false,reason:'Quota inconnu: configurer la limite réelle du plan (jamais inventée).',remaining:0};
  if(!Number.isFinite(q.used)||q.used<0)return{allowed:false,reason:'Compteur d’usage invalide: revérifier le quota réel du plan.',remaining:0};
  const remaining=Math.max(0,q.limit-q.used);
  return{allowed:remaining>0,remaining,reason:remaining>0?`${remaining} génération(s) restantes (quota déclaré).`:'Quota atteint: fallback local/cluster.'};
}
export function exportNotebookJob(req:CloudJobRequest){
  const v=validateCloudJob(req);
  return{format:'crewos-notebook-job-v1',ok:v.ok,blockers:v.blockers,
    instructions:['Ouvrir Colab/Kaggle manuellement (aucune automatisation abusive).','Charger le modèle licencié indiqué, prompt instrumental ci-dessous.',
      'Exporter WAV + métadonnées, réimporter dans CrewOS: provenance et RightsLedger automatiques.'],
    job:{provider:req.providerId,prompt:req.prompt,durationSec:req.durationSec,seed:req.seed??null}};
}
export function manualImportChecklist(providerName:string){
  return[`Générer manuellement dans ${providerName} (aucun scraping/API non officielle).`,
   'Vérifier plan et droits commerciaux du fichier exporté.','Importer WAV/MP3 + capture des conditions dans RightsLedger.',
   'QC audio + Originality Guard avant release.'];
}
