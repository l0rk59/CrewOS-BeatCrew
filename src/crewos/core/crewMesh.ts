// CrewMesh Cluster — PC + 2-3 Android. Appairage, capacités, file de tâches,
// parallélisme, checkpoints/failover. Transport LAN/mDNS natif à valider sur
// appareils réels; la logique d’ordonnancement est testée en simulation.
export type NodeRole='coordinator'|'worker';
export type TaskKind='candidat-musique'|'stem-render'|'embeddings'|'index'|'mix-qc'|'model-inference'|'pipeline-layer';
export interface MeshNode{id:string;name:string;role:NodeRole;platform:'windows'|'android';ramGb:number;cpuThreads:number;
  gpu?:string;npu?:boolean;batteryLevel?:number;charging?:boolean;thermal:'normal'|'warm'|'hot';freeStorageGb:number;
  lastHeartbeatMs:number;transport:'wifi'|'usb'|'lan';models:string[]}
export interface MeshTask{id:string;kind:TaskKind;payloadKb:number;priority:number;requiresModel?:string;checkpoint?:string;attempts:number}
export function pairingPayload(coordinatorId:string,code:string,nowMs=Date.now()){
  if(!validatePairingCode(code))throw new Error('Code d’appairage : 6 chiffres requis.');
  return{kind:'crewmesh-pairing-v1',coordinatorId,code,qrText:`crewmesh://pair?c=${encodeURIComponent(coordinatorId)}&code=${encodeURIComponent(code)}`,
    issuedAtMs:nowMs,expiresAtMs:nowMs+300000,expiresInSec:300,simulated:true,
    note:'SIMULATION/protocole : aucun transport LAN/mDNS réel dans cette version web. Code à usage unique, confirmation sur les deux appareils, expiration 5 min à appliquer par le transport natif.'};
}
export function validatePairingCode(code:string){return/^\d{6}$/.test(code);}
export function nodeEligible(node:MeshNode,nowMs:number,task?:MeshTask){
  const reasons:string[]=[];
  if(!Number.isFinite(node.lastHeartbeatMs)||nowMs-node.lastHeartbeatMs>30000)reasons.push('heartbeat expiré');
  if(node.lastHeartbeatMs-nowMs>5000)reasons.push('heartbeat futur (horloge désynchronisée)');
  if(node.batteryLevel!==undefined&&(!Number.isFinite(node.batteryLevel)||node.batteryLevel<0||node.batteryLevel>1))reasons.push('batterie illisible');
  if(task&&Number.isFinite(task.payloadKb)&&node.freeStorageGb*1024*1024<task.payloadKb*4)reasons.push('stockage libre insuffisant pour la tâche');
  if(node.thermal==='hot')reasons.push('thermique chaud');
  if(node.platform==='android'&&node.batteryLevel!==undefined&&node.batteryLevel<0.25&&!node.charging)reasons.push('batterie <25% non branchée');
  if(task?.requiresModel&&!node.models.includes(task.requiresModel))reasons.push(`modèle ${task.requiresModel} absent`);
  return{eligible:reasons.length===0,reasons};
}
export function nodeScore(node:MeshNode,task:MeshTask){
  let s=node.cpuThreads*4+node.ramGb*2+(node.npu?15:0)+(node.gpu?10:0);
  if(node.role==='coordinator')s+=5;
  if(task.kind==='model-inference'&&node.npu)s+=20;
  if(node.transport==='usb')s+=8;else if(node.transport==='lan')s+=5;
  if(node.thermal==='warm')s-=15;
  return s;
}
export function scheduleTasks(nodes:MeshNode[],tasks:MeshTask[],nowMs=Date.now()){
  const assignments:{taskId:string;nodeId:string;score:number}[]=[],unassigned:{taskId:string;reasons:string[]}[]=[];
  const load=new Map(nodes.map(n=>[n.id,0]));
  for(const task of[...tasks].sort((a,b)=>b.priority-a.priority)){
    const cands=nodes.map(n=>({n,e:nodeEligible(n,nowMs,task)})).filter(x=>x.e.eligible)
      .map(x=>({n:x.n,score:nodeScore(x.n,task)-(load.get(x.n.id)??0)*12})).sort((a,b)=>b.score-a.score);
    if(!cands.length){unassigned.push({taskId:task.id,reasons:nodes.flatMap(n=>nodeEligible(n,nowMs,task).reasons)});continue;}
    assignments.push({taskId:task.id,nodeId:cands[0]!.n.id,score:cands[0]!.score});
    load.set(cands[0]!.n.id,(load.get(cands[0]!.n.id)??0)+1);
  }
  return{assignments,unassigned,parallelism:new Set(assignments.map(a=>a.nodeId)).size};
}
export function failoverPlan(nodes:MeshNode[],failedNodeId:string,tasks:MeshTask[],nowMs=Date.now()){
  const survivors=nodes.filter(n=>n.id!==failedNodeId);
  const exhausted=tasks.filter(t=>t.attempts>=3);
  const retried=tasks.filter(t=>t.attempts<3).map(t=>({...t,attempts:t.attempts+1,checkpoint:t.checkpoint??`ckpt-${t.id}-avant-failover`}));
  return{schedule:scheduleTasks(survivors,retried,nowMs),retriedTasks:retried,exhaustedTasks:exhausted,
    policy:'Reprise depuis checkpoint, idempotence par taskId, max 3 tentatives puis fallback local intégré (tâches épuisées listées, jamais relancées en boucle).'};
}
// Split pipeline/layer expérimental (LLM compatible uniquement)
export function pipelineSplitPlan(nodes:MeshNode[],totalLayers:number,nowMs=Date.now()){
  const eligible=nodes.filter(n=>nodeEligible(n,nowMs).eligible);
  const totalRam=eligible.reduce((s,n)=>s+n.ramGb,0)||1;let assigned=0;
  const stages=eligible.map((n,i)=>{
    const layers=i===eligible.length-1?totalLayers-assigned:Math.max(1,Math.round(totalLayers*n.ramGb/totalRam));
    const stage={nodeId:n.id,fromLayer:assigned,toLayer:assigned+layers-1,layers};assigned+=layers;return stage;});
  return{stages,experimental:true,
    warnings:['Latence LAN entre couches: souvent plus lent qu’un seul appareil pour petits modèles.',
      'Réservé aux LLM compatibles pipeline; préférer parallélisme tâches/candidats/stems.']};
}
export function simulateCluster(nowMs=Date.now()){
  const nodes:MeshNode[]=[
    {id:'pc',name:'PC Lorenzo',role:'coordinator',platform:'windows',ramGb:8,cpuThreads:8,thermal:'normal',freeStorageGb:120,lastHeartbeatMs:nowMs,transport:'lan',models:['llm-gguf-1b']},
    {id:'xiaomi',name:'Xiaomi 15T Pro',role:'worker',platform:'android',ramGb:12,cpuThreads:8,npu:true,batteryLevel:0.8,charging:true,thermal:'normal',freeStorageGb:700,lastHeartbeatMs:nowMs,transport:'wifi',models:['llm-litert-1b','embeddings-onnx']},
    {id:'android2',name:'Android 2',role:'worker',platform:'android',ramGb:6,cpuThreads:8,batteryLevel:0.6,charging:false,thermal:'normal',freeStorageGb:80,lastHeartbeatMs:nowMs,transport:'wifi',models:[]},
    {id:'android3',name:'Android 3',role:'worker',platform:'android',ramGb:4,cpuThreads:6,batteryLevel:0.15,charging:false,thermal:'warm',freeStorageGb:40,lastHeartbeatMs:nowMs,transport:'wifi',models:[]}];
  const tasks:MeshTask[]=[
    {id:'cand-1',kind:'candidat-musique',payloadKb:40,priority:9,attempts:0},
    {id:'cand-2',kind:'candidat-musique',payloadKb:40,priority:8,attempts:0},
    {id:'stem-1',kind:'stem-render',payloadKb:2000,priority:7,attempts:0},
    {id:'emb-1',kind:'embeddings',payloadKb:300,priority:6,requiresModel:'embeddings-onnx',attempts:0},
    {id:'qc-1',kind:'mix-qc',payloadKb:500,priority:5,attempts:0}];
  return{simulated:true,label:'Simulation — aucun appareil détecté, appairé ou contacté',nodes,tasks,schedule:scheduleTasks(nodes,tasks,nowMs),
    security:'Appairage code 6 chiffres + confirmation, chiffrement transport natif (TLS/WSS ou USB), aucun secret dans les tâches.',
    discovery:'mDNS _crewmesh._tcp + QR/code; USB tethering en secours faible latence.'};
}
export const CREWMESH_LIMITS=[
 'Transport LAN/mDNS et arrière-plan Android à valider sur PC + téléphones réels.',
 'Un cluster de téléphones ne remplace pas un gros GPU pour ACE-Step complet.',
 'Batterie/thermique: tâches lourdes seulement branché ou batterie suffisante.',
 'Split pipeline expérimental, souvent limité par la latence réseau.'];
