/** Phase 6 — protocoles plateforme purs et testables. */
export function pairingCode(seed=Date.now()){let x=seed;const chars='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';let out='';for(let i=0;i<8;i++){x=(x*1103515245+12345)%2147483648;out+=chars[x%chars.length];if(i===3)out+='-';}return out;}
export function parseDeepLink(url:string){
  try{const u=new URL(url);if(!['crewos:','beatcrew:','https:'].includes(u.protocol))return{ok:false,error:'Protocole refusé'};
    const action=u.hostname||u.pathname.replace(/\//g,'');const id=u.searchParams.get('id')??'';
    if(!/^[a-z0-9-]{1,40}$/i.test(action))return{ok:false,error:'Action invalide'};
    if(id&&!/^[\w-]{1,120}$/.test(id))return{ok:false,error:'Id invalide'};
    return{ok:true,action,id};}catch{return{ok:false,error:'URL illisible'};}
}
export interface SyncOp{id:string;updatedAt:number;kind:string;payload:unknown}
export function resolveConflicts(local:SyncOp[],remote:SyncOp[]){
  const by=new Map(local.map(o=>[o.id,o]));const conflicts:string[]=[];
  for(const r of remote){const l=by.get(r.id);if(!l||r.updatedAt>l.updatedAt)by.set(r.id,r);else if(r.updatedAt===l.updatedAt&&JSON.stringify(r.payload)!==JSON.stringify(l.payload))conflicts.push(r.id);}
  return{merged:[...by.values()].sort((a,b)=>a.updatedAt-b.updatedAt),conflicts};
}
export function dawPack(project:string){return{project,exports:['stems WAV','MIDI','kit JSON','arrangement JSON'],guides:{
  FL:'Importer MIDI dans Piano Roll, stems dans Playlist, kit dans Channel Rack.',
  Ableton:'Glisser MIDI/stems dans Arrangement, kit dans Drum Rack.',
  Reaper:'Importer MIDI/stems sur pistes, vérifier tempo map.'},plugin:'VST3/CLAP: spécification seulement, non livré'};}
export function midiLearn(message:number[]){return{status:message[0]??0,note:message[1]??0,velocity:message[2]??0,kind:((message[0]??0)&0xf0)===0x90?'noteOn':'autre'};}
export function automationDryRun(rule:{trigger:string;condition:string;action:string},event:string){
  const matched=event.toLowerCase().includes(rule.trigger.toLowerCase());
  return{matched,executed:false,log:matched?`Dry-run: ${rule.action} si ${rule.condition}`:'Aucun déclenchement',antiLoop:'max 1 exécution par événement + cooldown'};
}
export function parseVoiceCommand(text:string){
  const t=text.toLowerCase();
  if(t.includes('métronome')||t.includes('metronome'))return{action:'metronome',sensitive:false};
  if(t.includes('snapshot')||t.includes('sauvegarde'))return{action:'snapshot',sensitive:false};
  if(t.includes('supprime')||t.includes('publie')||t.includes('envoie'))return{action:'confirm-required',sensitive:true};
  if(t.includes('mix'))return{action:'open-mixcheck',sensitive:false};
  return{action:'unknown',sensitive:false};
}
export function validateSdkManifest(m:unknown){
  if(!m||typeof m!=='object')return{ok:false,error:'Manifeste objet requis'};
  const o=m as Record<string,unknown>;
  if(typeof o.id!=='string'||!/^[a-z0-9-]{3,60}$/.test(o.id))return{ok:false,error:'id invalide'};
  if(!Array.isArray(o.permissions)||o.permissions.some(p=>typeof p!=='string'))return{ok:false,error:'permissions invalides'};
  if(o.code!==undefined)return{ok:false,error:'Code tiers non sandboxé refusé'};
  return{ok:true,error:''};
}
export function redactDiagnostics(input:unknown):unknown{
  if(Array.isArray(input))return input.map(redactDiagnostics);
  if(input&&typeof input==='object')return Object.fromEntries(Object.entries(input as Record<string,unknown>).map(([k,v])=>
    [/key|secret|token|password|authorization/i.test(k)?k:k,/key|secret|token|password|authorization/i.test(k)?'[expurgé]':redactDiagnostics(v)]));
  return input;
}
export function qualityGate(m:{tests:number;failed:number;bundleKb:number}){return{ok:m.failed===0&&m.bundleKb<700,checks:[`tests ${m.tests}`,`échecs ${m.failed}`,`bundle ${m.bundleKb} Ko`]};}
