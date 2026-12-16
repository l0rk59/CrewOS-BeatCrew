// CrewModel Runtime — faire tourner des modèles dans CrewOS (PC + Android),
// sans Hugging Face/Ollama obligatoire. Socle testable + adaptateurs natifs
// déclaratifs (llama.cpp, ONNX Runtime, LiteRT-LM, ExecuTorch) documentés.
export type ModelFormat='GGUF'|'ONNX'|'LiteRT'|'ExecuTorch'|'safetensors-endpoint';
export type RuntimeKind='llama.cpp'|'onnxruntime-web'|'onnxruntime-mobile'|'litert-lm'|'executorch'|'webgpu'|'wasm-cpu'|'endpoint-personnel';
export interface ModelEntry{id:string;name:string;task:'musique'|'llm'|'embeddings'|'neural-dsp'|'audio-features';
  format:ModelFormat;runtimes:RuntimeKind[];sizeGb:number;minRamGb:number;quantization:string;license:string;
  commercial:boolean;hashRequired:boolean;source:string;notes:string}
export const MODEL_CATALOG:ModelEntry[]=[
 {id:'ace-step-15-turbo',name:'ACE-Step 1.5 Turbo (endpoint/cluster)',task:'musique',format:'safetensors-endpoint',runtimes:['endpoint-personnel'],sizeGb:8,minRamGb:8,quantization:'bf16/fp16 selon variante',license:'MIT',commercial:true,hashRequired:true,source:'ACE-Step officiel',notes:'Trop lourd pour téléphone seul: PC/cluster/endpoint personnel, jamais obligatoire.'},
 {id:'stable-audio-open-small',name:'Stable Audio Open Small',task:'musique',format:'ONNX',runtimes:['onnxruntime-mobile','onnxruntime-web','wasm-cpu'],sizeGb:1.4,minRamGb:3,quantization:'fp16/int8 selon export',license:'Stability Community License',commercial:true,hashRequired:true,source:'Stability AI',notes:'Candidat on-device; vérifier seuil de revenus de la licence.'},
 {id:'musicgen-small',name:'MusicGen Small (expérimental)',task:'musique',format:'safetensors-endpoint',runtimes:['endpoint-personnel'],sizeGb:1.2,minRamGb:4,quantization:'fp16',license:'CC-BY-NC 4.0 (poids)',commercial:false,hashRequired:true,source:'Meta AudioCraft',notes:'Bloqué pour releases monétisées.'},
 {id:'llm-gguf-1b',name:'LLM musique 1B GGUF Q4',task:'llm',format:'GGUF',runtimes:['llama.cpp','wasm-cpu'],sizeGb:0.8,minRamGb:2,quantization:'Q4_K_M',license:'Selon modèle choisi (vérifier)',commercial:false,hashRequired:true,source:'Catalogue opt-in',notes:'Licence selon modèle choisi : commercial seulement après vérification de la licence précise. THE Brain intégré reste le défaut.'},
 {id:'llm-litert-1b',name:'LLM 1B LiteRT-LM Android',task:'llm',format:'LiteRT',runtimes:['litert-lm'],sizeGb:1.0,minRamGb:3,quantization:'int8/int4',license:'Selon modèle choisi (vérifier)',commercial:false,hashRequired:true,source:'Google AI Edge',notes:'Licence selon modèle choisi (vérifier avant release monétisée). GPU/NPU Android via plugin natif Capacitor à valider sur Xiaomi.'},
 {id:'llm-executorch',name:'LLM ExecuTorch .pte',task:'llm',format:'ExecuTorch',runtimes:['executorch'],sizeGb:1.0,minRamGb:3,quantization:'int8/int4',license:'Selon modèle choisi (vérifier)',commercial:false,hashRequired:true,source:'PyTorch ExecuTorch',notes:'Licence selon modèle choisi (vérifier avant release monétisée). Backend délégué NPU/GPU selon SoC.'},
 {id:'embeddings-onnx',name:'Embeddings musique ONNX int8',task:'embeddings',format:'ONNX',runtimes:['onnxruntime-web','onnxruntime-mobile','webgpu'],sizeGb:0.12,minRamGb:0.5,quantization:'int8',license:'Selon modèle choisi (vérifier)',commercial:false,hashRequired:true,source:'Catalogue opt-in',notes:'Licence selon modèle choisi (vérifier avant release monétisée). RAG sémantique au-delà du TF-IDF intégré.'},
 {id:'neural-dsp-amp',name:'Neural DSP ampli/saturation',task:'neural-dsp',format:'ONNX',runtimes:['onnxruntime-web','onnxruntime-mobile','wasm-cpu'],sizeGb:0.02,minRamGb:0.2,quantization:'fp32/int8',license:'Modèle CrewOS / vérifiée',commercial:true,hashRequired:true,source:'CrewOS',notes:'MLP intégré déjà actif; ONNX pour variantes entraînées.'},
];
export interface DeviceCaps{platform:'android'|'windows'|'web';ramGb:number;freeStorageGb:number;webGpu:boolean;wasm:boolean;gpu?:string;npu?:boolean;batteryLevel?:number;charging?:boolean;thermal?:'normal'|'warm'|'hot';/** true seulement si le pont natif CrewModelRuntime a été sondé prêt (native-runtime.ts). */nativeBridgeReady?:boolean;/** Moteur ONNX Web réellement embarqué/initialisé. */onnxWebEngineReady?:boolean}
export function detectWebCaps():DeviceCaps{
  const nav=typeof navigator!=='undefined'?navigator as Navigator&{deviceMemory?:number;gpu?:unknown}:undefined;
  // Capacités inconnues = 0 (inconnu), jamais inventées : les plans qui en
  // dépendent avertissent au lieu de promettre RAM/stockage fictifs.
  return{platform:'web',ramGb:nav?.deviceMemory??0,freeStorageGb:0,webGpu:Boolean(nav?.gpu),wasm:typeof WebAssembly!=='undefined'};
}
// Honnête : une plateforme/capacité ne vaut pas moteur. Les runtimes
// natifs exigent un pont sondé prêt ; ONNX Web exige un moteur embarqué
// initialisé ; wasm-cpu = moteurs intégrés CrewOS (toujours là si WASM).
export function runtimeAvailable(runtime:RuntimeKind,caps:DeviceCaps){
  switch(runtime){
    case 'webgpu':return caps.webGpu&&Boolean(caps.onnxWebEngineReady);
    case 'wasm-cpu':return caps.wasm;
    case 'onnxruntime-web':return Boolean(caps.onnxWebEngineReady);
    case 'onnxruntime-mobile':case 'litert-lm':case 'executorch':return caps.platform==='android'&&Boolean(caps.nativeBridgeReady);
    case 'llama.cpp':return caps.platform!=='web'&&Boolean(caps.nativeBridgeReady);
    case 'endpoint-personnel':return true;
  }
}
export function planModelInstall(model:ModelEntry,caps:DeviceCaps,opts:{explicitConsent?:boolean;licenseShown?:boolean;hash?:string;commercialRelease?:boolean}={}){
  const blockers:string[]=[],warnings:string[]=[];
  if(!opts.explicitConsent)blockers.push('Téléchargement opt-in: consentement explicite requis.');
  if(!opts.licenseShown)blockers.push('Licence à afficher avant téléchargement.');
  if(model.hashRequired&&!opts.hash)blockers.push('Hash SHA-256 requis avant activation.');
  else if(opts.hash&&!/^[a-f0-9]{64}$/i.test(opts.hash))blockers.push('Hash SHA-256 invalide (64 hexadécimaux attendus).');
  if(caps.freeStorageGb<=0)warnings.push('Stockage libre inconnu sur cet appareil : vérifier avant téléchargement.');
  else if(model.sizeGb>caps.freeStorageGb)blockers.push('Stockage libre insuffisant.');
  if(caps.ramGb<=0)warnings.push('RAM inconnue (API navigateur limitée) : benchmark et essai borné avant gros modèle.');
  else if(model.minRamGb>caps.ramGb)warnings.push(`RAM conseillée ${model.minRamGb} Go > appareil ${caps.ramGb} Go: cluster/endpoint recommandé.`);
  if(opts.commercialRelease&&!model.commercial)blockers.push('Licence non commerciale: bloqué pour release monétisée.');
  const runtime=model.runtimes.find(r=>runtimeAvailable(r,caps))??null;
  if(!runtime)blockers.push('Aucun runtime compatible sur cet appareil.');
  return{ok:blockers.length===0,blockers,warnings,runtime,
    cacheTier:model.sizeGb>4?'froid (1 To)':model.sizeGb>0.5?'tiède':'chaud',
    quantization:model.quantization,fallback:'THE Brain intégré + Realistic Audio Engine (aucun modèle requis).'};
}
export function recommendModels(caps:DeviceCaps,task?:ModelEntry['task']){
  return MODEL_CATALOG.filter(m=>!task||m.task===task).map(m=>{
    let score=50;if(m.minRamGb<=caps.ramGb)score+=25;else score-=30;
    if(m.runtimes.some(r=>runtimeAvailable(r,caps)))score+=20;else score-=25;
    if(m.commercial)score+=5;score-=Math.min(15,m.sizeGb*2);
    return{model:m,score,fits:m.minRamGb<=caps.ramGb&&m.runtimes.some(r=>runtimeAvailable(r,caps))};
  }).sort((a,b)=>b.score-a.score);
}
// Benchmark appareil réel et borné (matmul + tanh), pas de chiffre inventé.
export function benchmarkDevice(iterations=20000){iterations=Math.max(100,Math.min(200000,Math.floor(iterations)||20000));
  const t0=performance.now();let acc=0;
  for(let i=0;i<iterations;i++)acc+=Math.tanh(Math.sin(i)*1.7);
  const elapsedMs=Math.max(0.01,performance.now()-t0);
  return{iterations,elapsedMs:+elapsedMs.toFixed(2),opsPerSecond:Math.round(iterations/(elapsedMs/1000)),checksum:+acc.toFixed(4),
    verdict:elapsedMs<50?'rapide':elapsedMs<200?'correct':'lent: privilégier intégré/cluster'};
}
export const RUNTIME_ADAPTERS_V3:{runtime:RuntimeKind;platforms:string;integration:string;status:'intégré'|'adaptateur natif à valider'|'endpoint'}[]=[
 {runtime:'wasm-cpu',platforms:'Web/Android/Windows',integration:'Moteurs intégrés CrewOS (défaut, aucun téléchargement).',status:'intégré'},
 {runtime:'webgpu',platforms:'Chrome/Electron/Android WebView selon support',integration:'ONNX Runtime Web WebGPU EP si disponible, fallback WASM.',status:'adaptateur natif à valider'},
 {runtime:'llama.cpp',platforms:'Windows/Android natif',integration:'Plugin natif Capacitor/Electron + GGUF opt-in, jamais app externe obligatoire.',status:'adaptateur natif à valider'},
 {runtime:'onnxruntime-mobile',platforms:'Android/Windows',integration:'Plugin natif ONNX Runtime Mobile/Desktop, modèles ONNX int8.',status:'adaptateur natif à valider'},
 {runtime:'litert-lm',platforms:'Android',integration:'Plugin Kotlin LiteRT-LM, .litertlm, GPU/NPU MediaTek à mesurer sur Xiaomi 15T Pro.',status:'adaptateur natif à valider'},
 {runtime:'executorch',platforms:'Android/Windows',integration:'Plugin natif ExecuTorch .pte, backend délégué selon SoC.',status:'adaptateur natif à valider'},
 {runtime:'endpoint-personnel',platforms:'PC/cluster/cloud personnel',integration:'ACE-Step/Stable Audio auto-hébergés, clé personnelle, provenance.',status:'endpoint'},
];
export function modelCachePlan(totalGb=1000){
  return{chaudGb:20,tiedeGb:180,froidGb:650,gardeLibreGb:100,margeGb:Math.max(0,totalGb-950),
    policy:'Modèles opt-in en tiède/froid, index et règles en chaud, jamais de téléchargement silencieux.'};
}
