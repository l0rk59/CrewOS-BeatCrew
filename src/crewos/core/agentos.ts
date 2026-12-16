/** Phase 5 — cerveau partagé, outils permissionnés, missions bornées, débat. */
import type { ModuleCollection, WorkspaceState } from './types';
import { MODULE_COLLECTIONS } from './modules';

export interface AgentProfile { id:string; name:string; role:string; personality:string; skills:string[]; tools:string[]; autonomy:'assisté'|'semi-autonome'|'autonome borné'; budgetTokens:number; routing:'hybride'|'local'|'cloud gratuit'|'claude si configuré'; }
export const AGENT_TOOLS = [
  'search','create-idea','create-note','create-task','kit','chords','midi','chops','bass','arrangement','melody','texture','transition','mixcheck','rights','release','store','cover','metadata','snapshot',
] as const;
export type AgentTool = typeof AGENT_TOOLS[number];
export function canUseTool(profile:AgentProfile,tool:string,approved=false){
  if(!AGENT_TOOLS.includes(tool as AgentTool))return{ok:false,reason:'Outil inconnu'};
  if(!profile.tools.includes(tool)&&!profile.tools.includes('*'))return{ok:false,reason:'Outil non autorisé pour cet agent'};
  if(profile.autonomy==='assisté'&&!approved&&tool!=='search')return{ok:false,reason:'Approbation humaine requise'};
  return{ok:true,reason:'autorisé'};
}
export interface MissionStep{agentId:string;title:string;tool:AgentTool;status:'à faire'|'faite'|'bloquée';result?:string}
export function planMission(brief:string,maxIterations=3):{brief:string;steps:MissionStep[];maxIterations:number;budget:{tokens:number;minutes:number}}{
  const bounded=Math.max(1,Math.min(5,maxIterations));
  return{brief,maxIterations:bounded,budget:{tokens:12000,minutes:20},steps:[
    {agentId:'production',title:'Planifier la mission',tool:'search',status:'à faire'},
    {agentId:'harmonie',title:'Proposer accords et structure',tool:'chords',status:'à faire'},
    {agentId:'batterie',title:'Groove et kit',tool:'kit',status:'à faire'},
    {agentId:'basse',title:'Basse et 808',tool:'bass',status:'à faire'},
    {agentId:'mix',title:'Contrôle mix approximatif',tool:'mixcheck',status:'à faire'},
    {agentId:'critique',title:'Critique et itération bornée',tool:'create-note',status:'à faire'},
  ]};
}
export function runMission(brief:string,profile:AgentProfile,approved=true){
  const plan=planMission(brief);const audit:string[]=[];let iterations=0;
  for(const step of plan.steps){const perm=canUseTool(profile,step.tool,approved);
    if(!perm.ok){step.status='bloquée';step.result=perm.reason;audit.push(`${step.title}: bloqué (${perm.reason})`);continue;}
    step.status='faite';step.result=`Livrable local structuré pour : ${brief}`;audit.push(`${step.agentId} · ${step.tool} · ${step.title}`);}
  iterations=1;
  const debate=debateAgents(brief);
  return{...plan,iterations,status:plan.steps.some(s=>s.status==='bloquée')?'partielle':'terminée',audit,debate,
    report:`Mission « ${brief} » : ${plan.steps.filter(s=>s.status==='faite').length}/${plan.steps.length} étapes, ${iterations} itération bornée.`};
}
export function debateAgents(topic:string){
  const proposals=[
    {agentId:'production',proposal:`Structure claire pour ${topic}`,confidence:0.82,votes:3},
    {agentId:'critique',proposal:'Réduire les éléments concurrents et vérifier le mix',confidence:0.76,votes:2},
    {agentId:'direction',proposal:'Renforcer l’identité sonore avant les détails',confidence:0.7,votes:2},
  ];
  return{topic,proposals,decision:proposals[0]!.proposal,objections:['Risque de surcharge','Vérifier droits des samples']};
}
export function sharedMemory(state:WorkspaceState,query=''){
  const q=query.toLowerCase();const items=[
    ...state.notes.map(n=>({source:'MindCrew',title:n.title,text:n.body,provenance:n.sourceApp})),
    ...state.samples.map(s=>({source:'SampleVault',title:s.name,text:s.tags.join(' '),provenance:s.sourceApp})),
    ...state.ideas.map(i=>({source:'IdeaCatcher',title:i.title,text:i.description,provenance:i.sourceApp})),
    ...MODULE_COLLECTIONS.flatMap(c=>(state[c]??[]).map(m=>({source:c,title:m.title,text:m.notes,provenance:m.sourceApp}))),
  ];
  return items.filter(x=>!q||`${x.title} ${x.text}`.toLowerCase().includes(q)).slice(0,30);
}
export function proactiveSuggestions(state:WorkspaceState,level:'silence'|'doux'|'actif'='doux'){
  if(level==='silence')return[];
  const out:string[]=[];
  if(state.ideas.some(i=>i.status==='brute'))out.push('Une idée brute peut être reliée à un sample compatible.');
  if((state.rights??[]).some(r=>JSON.stringify(r.data).includes('à vérifier')))out.push('Droits à vérifier avant release.');
  if(!(state.snapshots??[]).length)out.push('Créer un snapshot TimeCapsule avant la prochaine mission.');
  if(state.releases.some(r=>r.status!=='publiée'))out.push('Release en cours : vérifier MixCheck, droits et métadonnées.');
  return level==='doux'?out.slice(0,2):out;
}
export function routeAgentTask(sensitive:boolean,heavy:boolean,cloudConfigured:boolean){
  if(sensitive)return{engine:'local',reason:'données sensibles/audio brut'};
  if(heavy&&cloudConfigured)return{engine:'cloud gratuit',reason:'tâche lourde non sensible'};
  return{engine:'local',reason:'local d’abord, fallback règles'};
}
export function tasteProfile(state:WorkspaceState){
  return{tags:state.learning.taste,feedback:state.learning.feedback.length,corrections:state.learning.corrections.length,
    battles:(state.battles??[]).length,exportable:true,fineTuning:'préparation dataset local/LoRA documentée, aucun entraînement cloud'};
}
export const TOOL_COLLECTION:Partial<Record<AgentTool,ModuleCollection>>={
  kit:'kits',chords:'progressions',midi:'midiPatterns',chops:'chops',bass:'basses',arrangement:'arrangements',
  melody:'melodies',texture:'textures',transition:'transitions',mixcheck:'mixChecks',rights:'rights',store:'listings',cover:'covers',metadata:'metadata',snapshot:'snapshots',
};
