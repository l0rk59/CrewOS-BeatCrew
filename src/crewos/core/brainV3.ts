// THE Brain v3 — runtime/cluster/cloud comme organes. Routage valeur/coût/
// latence/licence/confidentialité, apprentissage A/B réalisme, mémoire modèles.
import {chooseRenderEngine,type InstrumentKind} from './realisticAudio';
import {CLOUD_MUSIC_CATALOG,validateCloudJob} from './cloudMusic';
import {MODEL_CATALOG,recommendModels,type DeviceCaps} from './modelRuntime';
import {scheduleTasks,type MeshNode,type MeshTask} from './crewMesh';
export type Organ='brain-integre'|'realistic-audio'|'model-runtime'|'crewmesh-cluster'|'cloud-musique';
export interface RouteRequest{instrument:InstrumentKind;commercial:boolean;sensitive:boolean;quality:'rapide'|'studio'|'max';
  clusterNodes?:MeshNode[];cloudProviderId?:string;cloudAllowed?:boolean;device?:DeviceCaps;hasLicensedMultisamples?:boolean}
export function routeBrainV3(req:RouteRequest){
  const render=chooseRenderEngine(req.instrument,{hasLicensedMultisamples:req.hasLicensedMultisamples,commercial:req.commercial,
    clusterAvailable:Boolean(req.clusterNodes?.length),cloudAllowed:req.cloudAllowed&&!req.sensitive,quality:req.quality});
  const organs:{organ:Organ;score:number;reason:string}[]=[
    {organ:'brain-integre',score:70,reason:'Composition, goût, mémoire, critique: toujours local et privé.'},
    {organ:'realistic-audio',score:render.engine==='multisample'?92:render.engine==='physical-model'?84:76,reason:render.reason}];
  if(req.clusterNodes?.length)organs.push({organ:'crewmesh-cluster',score:req.quality==='max'?88:72,
    reason:`${req.clusterNodes.length} nœud(s): candidats/stems/embeddings en parallèle.`});
  if(req.device){const rec=recommendModels(req.device,'musique')[0];
    if(rec)organs.push({organ:'model-runtime',score:rec.fits?80:45,reason:`Modèle local candidat: ${rec.model.name} (${rec.model.license}).`});}
  if(req.cloudAllowed&&req.cloudProviderId&&!req.sensitive){
    const v=validateCloudJob({providerId:req.cloudProviderId,prompt:'instrumental rap mélancolique',durationSec:60,commercial:req.commercial});
    organs.push({organ:'cloud-musique',score:v.ok&&req.quality==='max'?86:40,
      reason:v.ok?`Cloud licencié possible: ${v.provider?.name}, quota limité.`:`Cloud bloqué: ${v.blockers.join(' ')}`});
  }
  if(req.sensitive)organs.push({organ:'cloud-musique',score:0,reason:'Données sensibles: cloud interdit, local/cluster uniquement.'});
  const ranked=[...organs].sort((a,b)=>b.score-a.score);
  return{render,ranked,primary:ranked[0]!,fallback:'brain-integre + realistic-audio (toujours disponible hors ligne)',
    policy:'Licence et confidentialité priment sur qualité; coût/quota cloud explicites; aucun organe externe obligatoire.'};
}
export interface RealismAB{engineA:string;engineB:string;winsA:number;winsB:number;context:string}
export function learnRealismAB(history:RealismAB[],choice:{engineA:string;engineB:string;winner:'A'|'B';context:string}):RealismAB[]{
  const next=history.map(h=>({...h}));
  let row=next.find(h=>h.engineA===choice.engineA&&h.engineB===choice.engineB&&h.context===choice.context);
  if(!row){row={engineA:choice.engineA,engineB:choice.engineB,winsA:0,winsB:0,context:choice.context};next.push(row);}
  if(choice.winner==='A')row.winsA++;else row.winsB++;
  return next;
}
export function realismPreference(history:RealismAB[],context:string){
  const rows=history.filter(h=>h.context===context);
  const scores=new Map<string,number>();
  for(const r of rows){scores.set(r.engineA,(scores.get(r.engineA)??0)+r.winsA-r.winsB);
    scores.set(r.engineB,(scores.get(r.engineB)??0)+r.winsB-r.winsA);}
  return[...scores.entries()].map(([engine,score])=>({engine,score})).sort((a,b)=>b.score-a.score);
}
export function modelMemory(){
  return{localModels:MODEL_CATALOG.map(m=>({id:m.id,license:m.license,commercial:m.commercial,sizeGb:m.sizeGb})),
    cloudProviders:CLOUD_MUSIC_CATALOG.map(p=>({id:p.id,license:p.license,commercialUse:p.commercialUse,quota:p.freeQuota})),
    rule:'Mémoire des licences/quotas/performances; re-vérifier avant chaque release monétisée.'};
}
export function planClusterWork(nodes:MeshNode[],candidateCount=4){
  const tasks:MeshTask[]=Array.from({length:candidateCount},(_,i)=>({id:`cand-${i+1}`,kind:'candidat-musique' as const,payloadKb:40,priority:10-i,attempts:0}));
  tasks.push({id:'qc-final',kind:'mix-qc',payloadKb:500,priority:5,attempts:0});
  return scheduleTasks(nodes,tasks);
}
export const BRAIN_V3_LIMITS=[
 'THE Brain v3 orchestre des organes; il ne devient pas un LLM frontière.',
 'Cloud musique gratuit = quotas limités et licences selon plan, jamais illimité.',
 'Runtime natif et cluster à valider sur Xiaomi/PC/téléphones réels.',
 'Aucune parole/voix chantée, aucun scraping, aucune API non officielle.'];
