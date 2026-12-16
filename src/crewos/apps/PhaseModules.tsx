/** Modules phases 2–4 : outils fonctionnels interconnectés, sans paroles. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { analyzeAudioFile, audioCtx, playDemo, playMidi } from '../core/audio';
import { getBlob, putBlob } from '../core/idb';
import { moduleById, type ModuleDef } from '../core/modules';
import {
  arrangementEnergy, battleWinner, computeAudioMetrics, duplicateKey,
  encodeMidi, estimateSwing, hearingRisk, humanize, makeSlices,
  melodyVariation, progression, randomPatch, referenceSections, snapshotDiff,
  validateSplits, type MidiNote,
} from '../core/phase';
import { useStore } from '../core/store';
import type { AppId, DemoRecipe, ModuleRecord } from '../core/types';
import { APP_LABELS } from '../core/types';
import { newId, validateInternalWorkspaceState } from '../core/workspace';
import { createEncryptedFullBackup, decryptBackupForRestore, restoreFullBackup } from '../core/persistence';
import { AGENT_TOOLS, proactiveSuggestions, routeAgentTask, sharedMemory, tasteProfile, type AgentProfile } from '../core/agentos';
import { audioSelfTest } from '../core/dsp';
import { automationDryRun, dawPack, midiLearn, pairingCode, parseDeepLink, parseVoiceCommand, validateSdkManifest } from '../core/platform';
import { FREE_SOURCES, SEED_TASTE_PROFILE, exchangeSpotifyCode, fetchSpotifyTasteMetadata, licenceAllowed, parseSpotifyCallback, pkcePair, quarantineCheck, spotifyAuthUrl, spotifyOAuthState, tasteProfileFromSpotify } from '../core/spotify';
import { DEMO, confirmAction, openExternal } from '../../platform';
import { allEntityRefs, beatcrewContractDoc, buildResourceApprovalState, buildTastePropagationState, executeMissionState, planAutonomousStudio, runAutonomousStudio, universalSearch, type AutonomyLevel } from '../core/connectivity';
import { PERFORMANCE_BUDGETS, applyEffectOverrides, integratedAnswer, learnEffectCorrection, measurePerformance, precomputeIncremental, runIntegratedBenchmarks, runtimePlan, type EffectMode, type EffectName } from '../core/integratedIntel';
import { brainStateSummary, brainThink, exportBrainMemory } from '../core/theBrain';
import { LOCAL_MODEL_CATALOG, MUSIC_BENCHMARKS, RUNTIME_ADAPTERS, detectHardware, distillSuccesses, ensembleRoute, modelDownloadGuard, ragContext, recommendModels, scoreBenchmark, type HardwareProfile } from '../core/localIntel';
import { CLOUD_MUSIC_CATALOG } from '../core/cloudMusic';
import { MODEL_CATALOG, RUNTIME_ADAPTERS_V3, benchmarkDevice, detectWebCaps, recommendModels as recommendRuntimeModels } from '../core/modelRuntime';
import { CREWMESH_LIMITS, simulateCluster } from '../core/crewMesh';
import { BRAIN_V3_LIMITS, modelMemory, routeBrainV3 } from '../core/brainV3';
import { REALISTIC_AUDIO_LIMITS, chooseRenderEngine } from '../core/realisticAudio';
import { COMPLETENESS_MATRIX, HELP_FR, ONBOARDING_STEPS, offlinePlan, onboardingProgress, storageQuotas } from '../core/completeness';
import { CrewProposalCard, CrossActions, EmptyState, RelationsList, SendToBeatCrew, TagList, downloadFile, formatDate } from './shared';
import { crewProposalForModule } from '../core/crewDefaults';
import { validateLanWebSocketUrl } from '../../integration/cluster-transport';

const RECIPES: DemoRecipe[] = ['kick','snare','hat','clap','bass','pad','arp','pluck'];
/** Onboarding relu du stockage : JSON corrompu ou forme inattendue = repartir à zéro, jamais planter le render. */
function loadOnboardingDone(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem('crewos-onboarding') || '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, 64) : [];
  } catch { return []; }
}
function saveOnboardingDone(done: string[]): void {
  try { localStorage.setItem('crewos-onboarding', JSON.stringify([...new Set(done)].slice(0, 64))); } catch { /* stockage plein : l'étape reste affichée, sans crash */ }
}
const asStr=(v:unknown,f='')=>typeof v==='string'?v:f;

function synth(freq:number,type:OscillatorType,dur=0.8,peak=0.35,glideTo?:number,filterFreq=8000){
  const ac=audioCtx(),t=ac.currentTime+0.02,o=ac.createOscillator(),g=ac.createGain(),f=ac.createBiquadFilter();
  o.type=type;o.frequency.setValueAtTime(freq,t);if(glideTo)o.frequency.exponentialRampToValueAtTime(Math.max(20,glideTo),t+dur*0.7);
  f.type='lowpass';f.frequency.value=filterFreq;g.gain.setValueAtTime(0.0001,t);g.gain.exponentialRampToValueAtTime(peak,t+0.02);g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
  o.connect(f).connect(g).connect(ac.destination);o.start(t);o.stop(t+dur+0.05);
}
function noiseFx(kind:string,bpm=120){
  const ac=audioCtx(),dur=kind==='impact'?0.7:60/bpm*2,buf=ac.createBuffer(1,ac.sampleRate*dur,ac.sampleRate),d=buf.getChannelData(0);
  for(let i=0;i<d.length;i++){const p=i/d.length;d[i]=(Math.random()*2-1)*(kind==='riser'?p:kind==='reverse'?p*p:1-p);}
  const src=ac.createBufferSource();src.buffer=buf;const f=ac.createBiquadFilter();f.type='bandpass';const t=ac.currentTime;
  f.frequency.setValueAtTime(kind==='sweep-down'?6000:300,t);f.frequency.exponentialRampToValueAtTime(kind==='sweep-down'?300:6000,t+dur);
  const g=ac.createGain();g.gain.value=0.5;src.connect(f).connect(g).connect(ac.destination);src.start();
  if(kind==='impact')synth(120,'sine',0.7,0.8,38);
}
async function decodeMetrics(file:File){
  if(file.size>100*1024*1024)throw new Error('Fichier audio trop volumineux (>100 Mo) : décodage refusé avant lecture.');
  const ac=audioCtx(),buf=await ac.decodeAudioData(await file.arrayBuffer());
  const channels=Array.from({length:buf.numberOfChannels},(_,i)=>buf.getChannelData(i));
  return {buf,metrics:computeAudioMetrics(channels,buf.sampleRate)};
}
function encodeWav(channels:Float32Array[],sampleRate:number):Blob{
  const len=channels[0]?.length??0,n=channels.length,bytes=44+len*n*2,ab=new ArrayBuffer(bytes),v=new DataView(ab);
  const wstr=(o:number,s:string)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i));};
  wstr(0,'RIFF');v.setUint32(4,bytes-8,true);wstr(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,n,true);
  v.setUint32(24,sampleRate,true);v.setUint32(28,sampleRate*n*2,true);v.setUint16(32,n*2,true);v.setUint16(34,16,true);wstr(36,'data');v.setUint32(40,len*n*2,true);
  let o=44;for(let i=0;i<len;i++)for(let c=0;c<n;c++){const x=Math.max(-1,Math.min(1,channels[c]?.[i]??0));v.setInt16(o,x*32767,true);o+=2;}
  return new Blob([ab],{type:'audio/wav'});
}

export default function PhaseModule({appId}:{appId:AppId}){
  const def=moduleById(appId)!;const {state,dispatch,route,navigate}=useStore();
  const records=state[def.collection]??[];
  const [title,setTitle]=useState('');const [notes,setNotes]=useState('');const [tags,setTags]=useState('');const [query,setQuery]=useState('');const [linkId,setLinkId]=useState('');
  const [editingId,setEditingId]=useState('');const [editingTitle,setEditingTitle]=useState('');const [notice,setNotice]=useState('');
  const [proposalSeed,setProposalSeed]=useState(0);const [proposalHidden,setProposalHidden]=useState(false);
  const proposal=crewProposalForModule(def,state,proposalSeed);
  const create=(data:Record<string,unknown>={},t?:string,noteText?:string,tagList?:string[])=>{
    const r:ModuleRecord={id:newId(def.collection),collection:def.collection,title:t||title.trim()||`${def.id} ${records.length+1}`,
      status:def.defaultStatus,notes:noteText??notes,tags:tagList??tags.split(',').map(x=>x.trim()).filter(Boolean),linkedIds:linkId?[linkId]:[],data,
      sourceApp:def.id,createdAt:Date.now(),updatedAt:Date.now()};
    dispatch({type:'module/add',record:r});setTitle('');setNotes('');return r;
  };
  const update=(r:ModuleRecord,patch:Partial<ModuleRecord>)=>dispatch({type:'module/update',collection:def.collection,id:r.id,patch});
  const filtered=records.filter(r=>`${r.title} ${r.status} ${r.notes} ${r.tags.join(' ')}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="page">
    <header className="page-head"><p className="ux-eyebrow">{def.family}</p>
      <h1>{def.emoji} {APP_LABELS[def.id]}</h1>
      <p className="subtitle">{def.tagline}. Connecté à la vue d’ensemble, aux agents, aux notes, à la synchro et à BeatCrew.</p></header>
    {notice&&<p role="status" className="sent-note">{notice}</p>}
    {!proposalHidden&&<CrewProposalCard
      title={proposal.title} notes={proposal.notes} rationale={proposal.rationale} agentLabel={proposal.agentLabel}
      keepLabel="Garder la proposition"
      onKeep={()=>{create(proposal.data,proposal.title,proposal.notes,proposal.tags);setNotice(`Proposition de la crew gardée : « ${proposal.title} ». Elle est dans la liste ci-dessous, prête à envoyer ou retoucher.`);setProposalSeed(s=>s+1);}}
      onOther={()=>setProposalSeed(s=>s+1)}
      onDiscard={()=>setProposalHidden(true)}/>}
    <ToolPanel def={def} records={records} create={create} update={update}/>
    <details className="panel"><summary><strong>Personnaliser (optionnel)</strong> — créer un élément à ta façon</summary>
    <h2>Nouvel élément</h2><div className="form-row">
      <label>Titre<input value={title} onChange={e=>setTitle(e.target.value)} placeholder={def.tagline}/></label>
      <label>Tags<input value={tags} onChange={e=>setTags(e.target.value)} placeholder="séparés par virgules"/></label></div>
      <label>Notes<textarea value={notes} onChange={e=>setNotes(e.target.value)} rows={2}/></label>
      <label>Relier à un objet existant<select value={linkId} onChange={e=>setLinkId(e.target.value)}>
        <option value="">Aucun lien initial</option>
        {allEntityRefs(state).slice(0,200).map(ref=><option key={`${ref.kind}-${ref.id}`} value={ref.id}>{ref.kind} · {ref.label}</option>)}
      </select></label>
      <div className="card-actions"><button className="btn primary" onClick={()=>create()}>Créer</button>
      <button className="btn" onClick={()=>downloadFile(`${def.id}.json`,JSON.stringify(records,null,2))}>Exporter JSON</button></div>
    </details>
    <div className="toolbar"><label>Rechercher<input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <span className="muted">{filtered.length} élément(s)</span></div>
    {filtered.length===0&&<EmptyState>Rien ici pour l’instant — la proposition de la crew ci-dessus est déjà prête : garde-la en 1 tap, ou personnalise seulement si tu veux.</EmptyState>}
    <ul className="cards">{filtered.map(r=><li key={r.id} className={`card${route.focusId===r.id?' focused':''}`}>
      <div className="card-head"><div className="card-title"><strong>{r.title}</strong>
      <span className="muted">{r.status} · {formatDate(r.updatedAt)}</span></div>
      <label className="status-select">Statut
        <select value={r.status} onChange={e=>update(r,{status:e.target.value})}>
          {['brute','en cours','prêt','validé','publié','archivé'].map(s=><option key={s}>{s}</option>)}</select>
      </label></div>
      {r.notes&&<p>{r.notes}</p>}<TagList tags={r.tags}/>
      <details><summary>Données de l’outil</summary><pre className="data-pre">{JSON.stringify(r.data,null,2).slice(0,4000)}</pre></details>
      <RelationsList kind="module" id={r.id}/>
      <div className="card-actions">
        {editingId===r.id?(
          <form className="inline" onSubmit={e=>{e.preventDefault();const t=editingTitle.trim();if(t)update(r,{title:t});setEditingId('');}}>
            <label className="sr-only" htmlFor={`rename-${r.id}`}>Nouveau titre</label>
            <input id={`rename-${r.id}`} value={editingTitle} onChange={e=>setEditingTitle(e.target.value)} autoFocus/>
            <button type="submit" className="btn small primary">Valider</button>
            <button type="button" className="btn small ghost" onClick={()=>setEditingId('')}>Annuler</button>
          </form>
        ):(
          <button type="button" className="btn small" onClick={()=>{setEditingId(r.id);setEditingTitle(r.title);}}>Renommer</button>
        )}
        <button className="btn small" onClick={()=>dispatch({type:'cross/sendToAgent',agentId:def.agentId,prompt:`Analyse « ${r.title} » dans ${def.id} et propose la prochaine action.`,context:[{kind:'module',id:r.id,label:r.title}],fromApp:def.id})}>Agent spécialisé</button>
        <button type="button" className="btn small" onClick={()=>navigate('agenthub')}>Voir les agents</button>
        <SendToBeatCrew refObj={{kind:'module',id:r.id,label:r.title}}/>
        {def.id==='resourcehunter'&&<><button type="button" className="btn small" onClick={()=>{const out=buildResourceApprovalState(state,r.id,'sample');setNotice(out.reason);if(out.ok)dispatch({type:'workspace/replace',state:out.state,message:out.reason});}}>Approuver vers les Samples</button>
        <button type="button" className="btn small" onClick={()=>{const out=buildResourceApprovalState(state,r.id,'patch');setNotice(out.reason);if(out.ok)dispatch({type:'workspace/replace',state:out.state,message:out.reason});}}>Approuver vers les Presets</button></>}
        <button className="btn small danger" onClick={()=>{if(confirmAction(`Supprimer « ${r.title} » ?`))dispatch({type:'module/delete',collection:def.collection,id:r.id});}}>Supprimer</button>
      </div>
      <CrossActions refObj={{kind:'module',id:r.id,label:r.title}} fromApp={def.id}/>
    </li>)}</ul>
  </div>;
}

type CreateFn=(data?:Record<string,unknown>,title?:string,notes?:string)=>ModuleRecord;
function ToolPanel({def,records,create,update:_update}:{def:ModuleDef;records:ModuleRecord[];create:CreateFn;update:(r:ModuleRecord,p:Partial<ModuleRecord>)=>void}){
  const {state,dispatch,navigate,persistence}=useStore();const [msg,setMsg]=useState('');const [bpm,setBpm]=useState(120);
  const [steps,setSteps]=useState<boolean[]>(Array.from({length:16},(_,i)=>i%4===0));
  const [root,setRoot]=useState(9);const [pass,setPass]=useState('');const [query,setQuery]=useState('');
  const canvasRef=useRef<HTMLCanvasElement|null>(null);const recRef=useRef<MediaRecorder|null>(null);const chunks=useRef<Blob[]>([]);
  const latest=records[0];
  useEffect(()=>{
    if(def.id!=='tastebridge')return;
    try{
      if(localStorage.getItem('crewos-spotify-seed-auto')==='done')return;
      localStorage.setItem('crewos-spotify-seed-auto','done');
    }catch{return;}
    const next=buildTastePropagationState(state,{artists:SEED_TASTE_PROFILE.artists,genres:SEED_TASTE_PROFILE.genres},'seed Spotify rap FR');
    const raf=requestAnimationFrame(()=>{
      dispatch({type:'workspace/replace',state:next,message:'Goût de départ appliqué automatiquement par la crew.'});
      setMsg('🤖 La crew a appliqué ton goût de départ (rap FR, une référence parmi d’autres, corrigeable) — zéro geste. Connecter Spotify (OAuth, ton Client ID) reste optionnel : sans lui, tout continue en local.');
    });
    return ()=>cancelAnimationFrame(raf);
    // une seule fois à l’ouverture du module
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[def.id]);
  const saveData=(data:Record<string,unknown>,title:string,notes='')=>{create(data,title,notes);setMsg('Enregistré et interconnecté ✓');};

  const audioImport=async(file:File,role='audio')=>{
    try{const a=await analyzeAudioFile(file);const {metrics}=await decodeMetrics(file);
      const blobKey=newId('blob');await putBlob(blobKey,file);
      saveData({role,fileName:file.name,blobKey,...a,metrics,approx:true},file.name,`Analyse approximative locale : RMS ${metrics.rmsDb.toFixed(1)} dBFS, peak ${metrics.peakDb.toFixed(1)}, crest ${metrics.crestDb.toFixed(1)} dB, corrélation ${metrics.correlation.toFixed(2)}. Pas un LUFS certifié.`);
    }catch{setMsg('Audio non décodable par le navigateur.');}
  };
  const recordMic=async()=>{
    if(recRef.current){recRef.current.stop();recRef.current=null;return;}
    try{const stream=await navigator.mediaDevices.getUserMedia({audio:true});const rec=new MediaRecorder(stream);chunks.current=[];
      rec.ondataavailable=e=>{if(e.data.size)chunks.current.push(e.data);};
      rec.onstop=async()=>{stream.getTracks().forEach(t=>t.stop());const blob=new Blob(chunks.current,{type:rec.mimeType||'audio/webm'});
        const blobKey=newId('blob');await putBlob(blobKey,blob);
        let dur=0;try{dur=(await analyzeAudioFile(new File([blob],'field.webm'))).durationSec;}catch{/* durée inconnue */}
        saveData({blobKey,durationSec:dur,lieu:'à compléter',contexte:'terrain'},'Enregistrement terrain','Envoyable vers SampleVault depuis la fiche.');
        dispatch({type:'sample/add',sample:{id:newId('sample'),name:'Field recording',kind:'file',blobKey,mime:blob.type,sizeBytes:blob.size,durationSec:dur,peaks:[],type:'autre',tags:['field'],favorite:false,sourceApp:'fieldrecorder',createdAt:Date.now(),updatedAt:Date.now()}});
      };recRef.current=rec;rec.start();setMsg('Enregistrement… reclique pour arrêter.');
    }catch{setMsg('Micro inaccessible ou permission refusée.');}
  };
  const playSteps=()=>{steps.forEach((on,i)=>{if(on)setTimeout(()=>playDemo(i%8===0?'kick':i%4===2?'snare':'hat'),i*(60000/bpm/4));});};
  const midiNotes=():MidiNote[]=>steps.flatMap((on,i)=>on?[{note:i%8===0?36:i%4===2?38:42,start:i/4,duration:0.2,velocity:100,channel:9}]:[]);
  const downloadMidi=(notes:MidiNote[],name:string)=>downloadFile(name,new Blob([encodeMidi(humanize(notes),bpm) as BlobPart],{type:'audio/midi'}),'audio/midi');

  let tool:React.ReactNode=null;
  switch(def.id){
    case 'mixcheck': case 'referencedna': case 'stemvault': case 'repairlab': case 'vinyllab': case 'samplechoplab':
      tool=<><p className="notice">Analyse locale approximative (RMS/peak/crest/corrélation/bandes proxy), jamais présentée comme LUFS certifié.</p>
      <div className="form-row"><label>Morceau / audio<input type="file" accept="audio/*" onChange={e=>e.target.files?.[0]&&void audioImport(e.target.files[0],'morceau')}/></label>
      <label>Référence<input type="file" accept="audio/*" onChange={e=>e.target.files?.[0]&&void audioImport(e.target.files[0],'référence')}/></label></div>
      {def.id==='mixcheck'&&<button className="btn" onClick={()=>{const r=audioSelfTest();saveData({audioExcellence:r},'Audio Excellence self-test',`True-peak approx ${r.truePeak.toFixed(3)}, aliasing ${r.aliasNaive.toFixed(5)} → ${r.aliasAntiAliased.toFixed(5)}.`);}}>Lancer Audio Excellence self-test</button>}
      {def.id==='mixcheck'&&<div className="checkbox-grid">{['Volumes','Graves mono','Espace','Transitoires','Référence A/B','Export'].map(x=><label className="check" key={x}><input type="checkbox"/>{x}</label>)}</div>}
      {def.id==='samplechoplab'&&<button className="btn" onClick={()=>saveData({slices:makeSlices(4,16),timestretch:'non implémenté'},'Chop 16 slices','Slices grille, pitch/reverse éditables dans les données.')}>Créer 16 slices démo</button>}
      {def.id==='referencedna'&&<button className="btn" onClick={()=>saveData({sections:referenceSections(180)},'Carte d’arrangement référence','Brief structurel, sans copier l’œuvre.')}>Générer carte 3 min</button>}
      {def.id==='repairlab'&&<p className="muted">Importe un audio : métriques avant traitement. Normalisation/gate réels via export WAV ci-dessous quand un blob est présent.</p>}
      {def.id==='vinyllab'&&<button className="btn" onClick={()=>{playDemo('pad');noiseFx('reverse',bpm);saveData({preset:'vinyle doux',wow:0.4,noise:0.2,bitcrush:'approx'},'Preset vinyle');}}>Prévisualiser caractère vinyle</button>}
      {latest&&asStr(latest.data.blobKey)&&<button className="btn" onClick={async()=>{const b=await getBlob(asStr(latest.data.blobKey));if(!b)return;
        const {buf,metrics}=await decodeMetrics(new File([b],'audio'));const gain=Math.min(4,0.89/Math.pow(10,metrics.peakDb/20));
        const chans=Array.from({length:buf.numberOfChannels},(_,c)=>{const src=buf.getChannelData(c),out=new Float32Array(src.length);
          for(let i=0;i<src.length;i++){let x=src[i]!*gain;if(Math.abs(x)<0.003)x=0;out[i]=Math.max(-0.98,Math.min(0.98,x));}return out;});
        downloadFile('repair-normalized.wav',encodeWav(chans,buf.sampleRate),'audio/wav');setMsg('WAV normalisé + gate exporté ✓');}}>Exporter WAV normalisé/gate</button>}
      </>;break;
    case 'fieldrecorder':
      tool=<><button className="btn primary" onClick={()=>void recordMic()}>🎙️ Enregistrer / arrêter</button>
      <label>Ou importer<input type="file" accept="audio/*" onChange={e=>e.target.files?.[0]&&void audioImport(e.target.files[0],'terrain')}/></label></>;break;
    case 'groovedna': case 'midiforge': case 'livepad': case 'drumlab': case 'jamroom':
      tool=<><div className="toolbar"><label>BPM<input type="number" value={bpm} onChange={e=>setBpm(Number(e.target.value)||120)}/></label>
      <span>Swing estimé : {estimateSwing(steps)}% (expérimental)</span></div>
      <div className="pad-grid" role="group" aria-label="Pads et grille">{Array.from({length:16},(_,i)=>
        <button key={i} className={`pad${steps[i]?' on':''}`} aria-pressed={!!steps[i]}
          onClick={()=>{setSteps(steps.map((v,j)=>j===i?!v:v));playDemo(RECIPES[i%RECIPES.length]!);}}>{i+1}<small>{RECIPES[i%RECIPES.length]}</small></button>)}</div>
      <div className="card-actions"><button className="btn" onClick={playSteps}>▶ Lire la grille</button>
      <button className="btn" onClick={()=>saveData({steps,bpm,swing:estimateSwing(steps),scene:'A',mapping:RECIPES},`${def.id} ${bpm} BPM`)}>Sauvegarder</button>
      <button className="btn" onClick={()=>downloadMidi(midiNotes(),'crewos-pattern.mid')}>Exporter MIDI</button>
      {def.id==='jamroom'&&<button className="btn" onClick={()=>{const resp=melodyVariation([57,60,64,67]);resp.forEach((n,i)=>playMidi(n,i*0.25,0.5));
        dispatch({type:'idea/add',idea:{id:newId('idea'),title:'Session JamRoom',description:`Réponse agents notes ${resp.join(', ')}`,chords:'Am',bpm,musicalKey:'La mineur',mood:'jam',status:'brute',sampleIds:[],sourceApp:'jamroom',createdAt:Date.now(),updatedAt:Date.now()}});
        saveData({steps,response:resp},'Session JamRoom');}}>Réponse agents + idée</button>}
      </div><p className="muted">Contrôle distant BeatCrew : roadmap LAN, aucune connexion simulée.</p></>;break;
    case 'rightsledger': {
      const splits=[{name:'Lorenzo',percent:70},{name:'Collaborateur',percent:30}];const v=validateSplits(splits);
      tool=<><p>Splits exemple : {splits.map(s=>`${s.name} ${s.percent}%`).join(' · ')} — {v.ok?'total valide ✓':v.error}</p>
      <button className="btn" onClick={()=>saveData({splits,clearance:'à vérifier',licences:[]},'Droits du morceau','Alerte : vérifier clearance avant release.')}>Créer fiche droits</button>
      <button className="btn" onClick={()=>downloadFile('droits.txt',records.map(r=>`${r.title}\n${r.notes}\n${JSON.stringify(r.data)}`).join('\n\n'),'text/plain')}>Exporter rapport</button></>;break;}
    case 'timecapsule': case 'backupmesh':
      tool=<><div className="card-actions"><button className="btn primary" onClick={()=>{
        const snap=JSON.parse(JSON.stringify(state)) as Record<string,unknown>;delete snap.snapshots;delete snap.backups;delete snap.automations;
        saveData({state:snap,counts:Object.fromEntries(Object.entries(snap).map(([k,v])=>[k,Array.isArray(v)?v.length:0]))},`Snapshot ${new Date().toLocaleString('fr-FR')}`);}}>Créer snapshot</button>
      <label>Passphrase export chiffré (8+ caractères)<input type="password" value={pass} onChange={e=>setPass(e.target.value)}/></label>
      <button className="btn" disabled={pass.length<8} onClick={async()=>{try{const b=await createEncryptedFullBackup(state,getBlob,pass);
        downloadFile('crewos-backup-complet.encrypted.json',b.encryptedJson);
        setMsg(`Backup chiffré complet exporté : workspace + ${b.includedBlobKeys.length} fichier(s) audio${b.missingBlobKeys.length?` — ⚠️ ${b.missingBlobKeys.length} audio référencé(s) introuvable(s), listés dans le backup`:''}.`);}
        catch(err){setMsg(`Export chiffré impossible : ${err instanceof Error?err.message:String(err)}`);}}}>Exporter chiffré complet (audio inclus) AES-GCM</button>
      <label>Importer chiffré<input type="file" accept=".json" onChange={async e=>{const f=e.target.files?.[0];if(!f||!pass)return;
        if(f.size>384*1024*1024){setMsg('Backup chiffré trop volumineux (>384 Mo) : lecture refusée.');return;}
        const r=await decryptBackupForRestore(await f.text(),pass);
        if(!r.ok||!r.plainJson){setMsg(r.ok?'Backup illisible.':r.error);return;}
        if(!persistence){setMsg('Persistance non prête : restauration impossible pour le moment.');return;}
        if(!confirmAction(`Restaurer ce backup ?\nContenu : ${r.summary}\nUn snapshot préalable sera créé.`)){setMsg('Restauration annulée.');return;}
        const out=await restoreFullBackup(r.plainJson,{currentState:state,persistence,putBlobFn:putBlob});
        if(out.ok){dispatch({type:'workspace/replace',state:out.state,message:'Backup chiffré complet restauré.'});
          setMsg(`Backup restauré : ${out.summary}`);}else setMsg(out.error);}}/></label></div>
      <p className="muted">Le backup chiffré embarque workspace + audio (comme SyncBridge). Les anciens exports chiffrés métadonnées-seules restent lisibles mais sont signalés « sans audio » avant restauration. Le snapshot ci-dessus, lui, ne contient que l’état (pas les fichiers audio).</p>
      {latest&&<button className="btn" onClick={async ()=>{const snap=latest.data.state as Record<string,unknown>|undefined;if(!snap){setMsg('Snapshot sans état embarqué : restauration impossible.');return;}
        setMsg(`Diff compteurs : ${JSON.stringify(snapshotDiff(snap,state as unknown as Record<string,unknown>))}`);
        if(!confirmAction('Restaurer ce snapshot ? Un snapshot de l’état actuel sera conservé avant (slot pré-restauration, restaurable depuis SyncBridge).'))return;
        // Validation INTERNE (plafond large) : un snapshot d'état complet
        // dépasse vite les 5 Mo d'import externe, il ne doit pas « bricker ».
        const r=validateInternalWorkspaceState(snap);
        if(!r.ok){setMsg(`Snapshot refusé, rien n’a été modifié : ${r.error}`);return;}
        if(!persistence){setMsg('Persistance non prête : restauration refusée plutôt que risquer une perte sans snapshot préalable.');return;}
        try{await persistence.snapshotPreRestore(state);}
        catch(err){setMsg(`Snapshot préalable impossible, restauration annulée : ${err instanceof Error?err.message:String(err)}`);return;}
        dispatch({type:'workspace/replace',state:r.state,message:'Snapshot restauré.'});
        setMsg('Snapshot restauré. L’état précédent est conservé dans le slot pré-restauration (SyncBridge).');}}>Comparer / restaurer le dernier</button>}
      <p className="muted">Appairage LAN : protocole documenté, transport natif non prétendu. Transfert fichier chiffré réel.</p></>;break;
    case 'chordforge': case 'melodylab': {
      const prog=progression(root,'mineur');
      tool=<><label>Racine (0=Do … 9=La)<input type="number" min={0} max={11} value={root} onChange={e=>setRoot(Number(e.target.value))}/></label>
      <p>{prog.map(c=>c.name).join(' – ')}</p><div className="card-actions">
      <button className="btn" onClick={()=>prog.forEach((c,i)=>c.notes.forEach(n=>playMidi(n,i*0.7,0.9)))}>▶ Audition</button>
      <button className="btn" onClick={()=>saveData({progression:prog,melody:melodyVariation(prog.flatMap(c=>c.notes))},'Progression générée')}>Sauvegarder</button>
      <button className="btn" onClick={()=>downloadMidi(prog.flatMap((c,i)=>c.notes.map(n=>({note:n,start:i,duration:0.9,velocity:88}))), 'crewos-accords.mid')}>Exporter MIDI</button></div></>;break;}
    case 'basslab': case 'texturelab': case 'patchvault': {
      const patch=randomPatch(records.length*7919+def.id.length*104729);
      tool=<><p>Patch : {JSON.stringify(patch)}</p><div className="card-actions">
      <button className="btn" onClick={()=>synth(def.id==='basslab'?55:220,def.id==='basslab'?'sine':'sawtooth',1.4,0.5,def.id==='basslab'?41:undefined,patch.cutoff)}>▶ Audition</button>
      <button className="btn" onClick={()=>saveData({patch,glide:0.08,saturation:0.3},'Preset généré')}>Sauvegarder preset</button></div></>;break;}
    case 'transitionlab':
      tool=<><label>BPM<input type="number" value={bpm} onChange={e=>setBpm(Number(e.target.value)||120)}/></label>
      <div className="card-actions">{['riser','impact','sweep-down','reverse'].map(k=><button key={k} className="btn" onClick={()=>{noiseFx(k,bpm);saveData({kind:k,bpm,durationBeats:2},`Transition ${k}`);}}>{k}</button>)}</div></>;break;
    case 'promocliplab': case 'coverforge':
      tool=<><canvas ref={canvasRef} width={540} height={960} className="promo-canvas" aria-label="Aperçu vertical"/>
      <div className="card-actions"><button className="btn" onClick={()=>{const c=canvasRef.current;if(!c)return;const x=c.getContext('2d')!;
        const g=x.createLinearGradient(0,0,0,960);g.addColorStop(0,'#2a1e4d');g.addColorStop(1,'#0c0a12');x.fillStyle=g;x.fillRect(0,0,540,960);
        x.fillStyle='#ffb454';for(let i=0;i<48;i++){const h=60+Math.abs(Math.sin(i))*220;x.fillRect(30+i*10,480-h/2,6,h);}
        x.fillStyle='#fff';x.font='bold 54px sans-serif';x.fillText(state.releases[0]?.title??'CrewOS',40,140);x.font='30px sans-serif';x.fillText('Nouveau beat',40,190);
        saveData({format:'9:16',durationSec:30},def.id==='coverforge'?'Pochette générée':'Clip promo 30s');}}>Générer visuel</button>
      <button className="btn" onClick={()=>canvasRef.current?.toBlob(b=>b&&downloadFile('crewos-visuel.png',b,'image/png'))}>Exporter PNG</button>
      <button className="btn" onClick={()=>{
        const c=canvasRef.current as HTMLCanvasElement&{captureStream?:(fps:number)=>MediaStream};if(!c?.captureStream||typeof MediaRecorder==='undefined'){setMsg('WebM non supporté ici : export PNG disponible.');return;}
        const rec=new MediaRecorder(c.captureStream(30),{mimeType:'video/webm'}),ch:Blob[]=[];rec.ondataavailable=e=>ch.push(e.data);
        rec.onstop=()=>downloadFile('crewos-promo.webm',new Blob(ch,{type:'video/webm'}),'video/webm');rec.start();setTimeout(()=>rec.stop(),3000);setMsg('Capture WebM 3 s…');}}>Exporter WebM 3 s</button></div></>;break;
    case 'versionbattle':
      tool=<div className="card-actions"><button className="btn" onClick={()=>playDemo('pad')}>Écouter A (aveugle)</button>
      <button className="btn" onClick={()=>playDemo('arp')}>Écouter B (aveugle)</button>
      {['A','B'].map(v=><button key={v} className="btn primary" onClick={()=>{saveData({winner:v,blind:true},`Battle gagnant ${v}`);
        dispatch({type:'learning/feedback',targetKind:'suggestion',targetId:`battle-${v}`,useful:true,note:`Version ${v} préférée`});}}>Voter {v}</button>)}
      <span>Résultat type : {battleWinner(3,2)}</span></div>;break;
    case 'hearingguard': {
      const risk=hearingRisk(90,88);
      tool=<><p>Session exemple 90 min à niveau estimé 88 dB : dose {risk.dose}, {risk.advice}. {risk.warning}</p>
      <button className="btn" onClick={()=>saveData({minutes:90,levelDbApprox:88,...risk},'Session d’écoute')}>Journaliser session</button></>;break;}
    case 'smartsearch': {
      const hits=universalSearch(state,query,30);
      const dup=new Map<string,string[]>();state.samples.forEach(s=>{const k=duplicateKey(s.name,s.sizeBytes,s.durationSec);dup.set(k,[...(dup.get(k)??[]),s.name]);});
      tool=<><label>Recherche locale<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="texte, tag, BPM, tonalité…"/></label>
      <ul className="feed">{hits.map(h=><li key={`${h.ref.kind}-${h.ref.id}`}><button type="button" className="feed-item" onClick={()=>navigate(h.app,h.ref.id)}><strong>{h.ref.label}</strong><span>{h.snippet}</span></button></li>)}</ul>
      {query&&hits.length===0&&<p>Aucun résultat</p>}
      <p>Doublons probables : {[...dup.values()].filter(v=>v.length>1).flat().join(', ')||'aucun'}</p>
      <button className="btn" onClick={()=>saveData({query,hits:hits.map(h=>h.ref)},`Recherche ${query}`)}>Sauvegarder recherche</button>
      <p className="muted">Embeddings IA optionnels via Intelligence ; fallback métadonnées local toujours actif.</p></>;break;}
    case 'modellab':
      tool=<LocalIntelPanel saveData={saveData}/>;break;
    case 'arrangementmap': {
      const sections=referenceSections(180);
      tool=<><p>Énergie moyenne : {arrangementEnergy(sections).toFixed(1)}/10</p>
      <div className="energy-row">{sections.map(s=><span key={s.name} style={{height:`${s.energy*12}px`}} title={`${s.name} ${s.energy}`}/>)}</div>
      <button className="btn" onClick={()=>saveData({sections},'Arrangement généré')}>Sauvegarder structure</button></>;break;}
    case 'metadataforge': case 'genreatlas': case 'beatstore': case 'collabroom': case 'pluginvault':
      tool=<><button className="btn primary" onClick={()=>{
        const rel=state.releases[0];const data=def.id==='metadataforge'?{title:rel?.title??'Titre',tags:['beat','instrumental'],credits:'Lorenzo',description:'Production instrumentale CrewOS.'}
        :def.id==='genreatlas'?(()=>{const tags=Object.entries(tasteProfile(state).tags).sort((a,b)=>b[1]-a[1]).map(([k])=>k);
          return tags.length
            ? {genre:tags.slice(0,4).join(' / '),bpm:'à définir depuis le goût appris',rhythm:'à définir',harmony:'à définir',sounds:tags.slice(0,6),source:'goût appris (feedback/corrections/seed appliqué)'}
            : {genre:'à définir — aucun goût appris pour l’instant',bpm:'',rhythm:'',harmony:'',sounds:[],source:'modèle neutre : applique le seed Spotify ou donne des feedbacks pour remplir depuis ton goût réel'};})()
        :def.id==='beatstore'?{price:29,licence:'MP3/WAV',client:'',saleStatus:'disponible'}
        :def.id==='collabroom'?{collaborators:[],comments:[],votes:{},async:true}
        :{plugin:'',licence:'',version:'',cpu:'',freeAlternative:''};
        saveData(data,def.id==='genreatlas'?'Fiche GenreAtlas (goût appris ou modèle neutre)':'Élément généré');}}>Générer modèle</button>
      {def.id==='beatstore'&&<button className="btn" onClick={()=>downloadFile('licence.txt',records.map(r=>`${r.title}\nLicence instrumentale — ${JSON.stringify(r.data)}`).join('\n\n'),'text/plain')}>Exporter licences</button>}
      </>;break;
    case 'agentos': {
      const profile:AgentProfile={id:'custom-1',name:'Agent personnalisé',role:'Spécialiste',personality:'direct',skills:['production'],tools:[...AGENT_TOOLS],autonomy:'semi-autonome',budgetTokens:12000,routing:'hybride'};
      const suggestions=proactiveSuggestions(state,'actif'); const memory=sharedMemory(state,query);
      tool=<><p>Cerveau partagé : {memory.length} souvenirs pertinents · Goût : {JSON.stringify(tasteProfile(state))}</p>
      <p>Routage sensible : {routeAgentTask(true,true,true).engine} · lourd non sensible : {routeAgentTask(false,true,true).engine}</p>
      <label>Brief mission<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Créer un beat nocturne 92 BPM…"/></label>
      <div className="card-actions"><button className="btn primary" onClick={()=>{
        const brief=query.trim()||'Créer un beat instrumental cohérent';
        const next=executeMissionState(state,brief,profile,true);
        dispatch({type:'workspace/replace',state:next,message:`Mission AgentOS exécutée avec livrables reliés : ${brief}`});
        setMsg('Mission exécutée : snapshot, livrables modules, note et relations créés ✓');
      }}>Lancer mission bornée</button>
      <button className="btn" onClick={()=>downloadFile('agent-profile.json',JSON.stringify(profile,null,2))}>Exporter profil agent sans secret</button></div>
      <h3>Proactivité réglable</h3><ul>{suggestions.map(x=><li key={x}>{x}</li>)}</ul>
      <p className="muted">Pause/reprise/annulation : statut de mission éditable dans la fiche ; rollback via snapshot TimeCapsule. Approbations selon autonomie du profil.</p>
      <AutonomousPanel/></>;break;}

    case 'lansync': case 'realtimecollab':
      tool=<><p>Code d’appairage : <strong>{pairingCode(123456)}</strong> · file offline et résolution par updatedAt.</p>
      <label>URL WebSocket locale / relais<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="wss://pair.local:8787 (certificat valide ; ws:// bloqué par la CSP packagée)"/></label>
      <div className="card-actions"><button className="btn" onClick={()=>{
        const verdict=validateLanWebSocketUrl(query);
        if(!verdict.ok||!verdict.url){setMsg(verdict.reason??'URL LAN invalide.');return;}
        const ws=new WebSocket(verdict.url);
        ws.onopen=()=>{ws.close();setMsg('Socket ouverte puis refermée : ce n’est pas un appairage. Le client appairé/signé vit dans Studio OS → CrewMesh (transport LAN non branché en packagé sans pont natif, wss:// certificat valide seulement).');};
        ws.onerror=()=>setMsg('Transport injoignable : file offline conservée, aucun succès simulé.');}}>Tester la socket LAN (sans appairage)</button>
      <button className="btn" onClick={()=>{const r=parseDeepLink('crewos://mixcheck?id=demo');setMsg(JSON.stringify(r));}}>Valider deep link</button></div>
      <p className="muted">En packagé, la CSP bloque ws:// (LAN comme loopback) : ce test ne peut passer qu’en wss:// avec certificat valide, ou hors CSP en dev. Découverte mDNS seulement via pont natif (absent tant qu’aucun plugin n’est enregistré, état affiché dans Studio OS) ; relais temps réel non déployé, mode asynchrone disponible.</p></>;break;
    case 'dawbridge':
      tool=<><button className="btn primary" onClick={()=>{const pack=dawPack(state.releases[0]?.title??'Projet');saveData(pack,'Pack DAW');downloadFile('crewos-daw-pack.json',JSON.stringify(pack,null,2));}}>Exporter pack DAW + guides</button>
      <p className="muted">VST3/CLAP : spécification seulement, non livré.</p><details><summary>Contrats BeatCrew à valider</summary><pre className="data-pre">{beatcrewContractDoc()}</pre></details></>;break;
    case 'midicontrol':
      tool=<><button className="btn" onClick={async()=>{
        const nav=navigator as Navigator&{requestMIDIAccess?:()=>Promise<{inputs:Map<string,{name?:string;onmidimessage:((e:{data:Uint8Array})=>void)|null}>}>};
        if(!nav.requestMIDIAccess){setMsg('Web MIDI non disponible dans ce navigateur.');return;}
        try{const access=await nav.requestMIDIAccess();const names=[...access.inputs.values()].map(i=>i.name??'MIDI');
          access.inputs.forEach(i=>{i.onmidimessage=e=>setMsg(`MIDI Learn : ${JSON.stringify(midiLearn(Array.from(e.data ?? [])))}`);});
          saveData({inputs:names,mapping:{36:'kick',38:'snare',42:'hat'}},'Profil contrôleur MIDI');setMsg(`Entrées MIDI : ${names.join(', ')||'aucune'}`);
        }catch{setMsg('Accès MIDI refusé.');}}}>Activer Web MIDI / Learn</button></>;break;
    case 'nativehub':
      tool=<><p>Capacités détectées : micro {navigator.mediaDevices?'oui':'non'} · partage {typeof navigator.share==='function'?'oui':'non'} · Web MIDI {'requestMIDIAccess' in navigator?'oui':'non'} · notifications {'Notification' in window?'oui':'non'}.</p>
      <button className="btn" onClick={()=>saveData({platform:navigator.userAgent,permissions:['micro','fichiers','notifications']},'Profil natif appareil')}>Enregistrer profil</button>
      <p className="muted">Widgets/arrière-plan audio Android à valider sur Xiaomi ; configs packaging prêtes.</p></>;break;
    case 'audiomodels':
      tool=<><p>Adaptateurs : embeddings/CLAP, Whisper, classification, stems, génération — seulement fournisseurs locaux/gratuits configurés, licences affichées, aucun téléchargement sans consentement.</p>
      <button className="btn" onClick={()=>navigate('aigateway')}>Configurer AI Gateway</button>
      <button className="btn" onClick={()=>saveData({adapters:['clap','whisper','classification','stems'],fallback:'règles locales'},'Registre modèles audio')}>Enregistrer registre</button></>;break;
    case 'automationstudio': {
      const dry=automationDryRun({trigger:'release',condition:'droits cleared',action:'créer snapshot'},query||'release prête');
      tool=<><label>Événement test<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="release prête"/></label>
      <p>{dry.log} · {dry.antiLoop}</p><button className="btn" onClick={()=>saveData({rule:{trigger:'release',condition:'droits cleared',action:'snapshot'},dryRun:dry},'Règle automation')}>Sauvegarder règle</button></>;break;}
    case 'synclicensing': case 'voiceassistant': case 'livemode': case 'sdk':
      tool=<><label>{def.id==='voiceassistant'?'Commande texte (équivalent vocal)':'Entrée'}<input value={query} onChange={e=>setQuery(e.target.value)} placeholder={def.id==='voiceassistant'?'ouvre mixcheck / snapshot / supprime…':'Titre ou manifeste…'}/></label>
      <div className="card-actions">
      {def.id==='voiceassistant'&&<><button className="btn" onClick={()=>setMsg(JSON.stringify(parseVoiceCommand(query)))}>Interpréter</button>
      <button className="btn" onClick={()=>{const w=window as unknown as {webkitSpeechRecognition?:new()=>{lang:string;onresult:(e:{results:{0:{0:{transcript:string}}}})=>void;start:()=>void}};
        if(!w.webkitSpeechRecognition){setMsg('Web Speech indisponible : saisie texte équivalente active.');return;}
        const rec=new w.webkitSpeechRecognition();rec.lang='fr-FR';rec.onresult=e=>setQuery(e.results[0][0].transcript);rec.start();}}>🎙️ Écouter</button></>}
      {def.id==='sdk'&&<button className="btn" onClick={()=>{const m={id:'mon-module',permissions:['read:samples']};setMsg(JSON.stringify(validateSdkManifest(m)));saveData({manifest:m},'Manifeste SDK exemple');}}>Valider manifeste exemple</button>}
      {def.id==='livemode'&&<><button className="btn" onClick={()=>saveData({setlist:state.releases.map(r=>r.title),locked:true,backup:'snapshot avant live'},'Setlist verrouillée')}>Créer setlist verrouillée</button>
      <button className="btn" onClick={()=>playMidi(69,0,0.2)}>Métronome test</button></>}
      {def.id==='synclicensing'&&<button className="btn" onClick={()=>saveData({catalogue:state.releases.map(r=>r.title),rights:'à vérifier',placements:[]},'Catalogue sync licensing')}>Créer catalogue pitch</button>}
      </div></>;break;

    case 'tastebridge':
      tool=<><p className="warning">Métadonnées autorisées uniquement. Aucun téléchargement/ripping Spotify, aucune extraction stems/patterns, aucune ingestion ML du contenu Spotify, pas d’audio-features promis.</p>
      <label>Client ID Spotify<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Client ID de ton app Spotify"/></label>
      <div className="card-actions"><button className="btn primary" disabled={!query.trim()||DEMO} title={DEMO?'Démo web : OAuth Spotify désactivé (aucun réseau)':undefined} onClick={async()=>{
        try{
        const pair=await pkcePair();const stateValue=spotifyOAuthState();
        // Redirect réel : page web https/loopback déclarée chez Spotify, ou
        // schéma d'app en packagé (callback deep link préservé par la coquille).
        const webRedirect=(location.protocol==='https:'&&location.hostname!=='localhost')
          ||(location.protocol==='http:'&&['localhost','127.0.0.1'].includes(location.hostname));
        const redirect=webRedirect?location.origin+location.pathname:'beatcrew://spotify-callback';
        sessionStorage.setItem('spotify-verifier',pair.verifier);sessionStorage.setItem('spotify-state',stateValue);
        sessionStorage.setItem('spotify-client-id',query.trim());sessionStorage.setItem('spotify-redirect',redirect);
        sessionStorage.removeItem('spotify-callback-url');
        openExternal(spotifyAuthUrl(query.trim(),redirect,pair.challenge,stateValue));
        setMsg(`OAuth PKCE ouvert (scopes minimaux top/récents). Déclare exactement ce redirect dans ton app Spotify : ${redirect}. Tokens jamais exportés/loggés/CrewLink.`);
        }catch(e){setMsg(`Spotify non démarré : ${e instanceof Error?e.message:'erreur'}`);}}}>Connecter Spotify (PKCE)</button>
      <button className="btn" onClick={()=>{sessionStorage.removeItem('spotify-verifier');sessionStorage.removeItem('spotify-state');sessionStorage.removeItem('spotify-callback-url');sessionStorage.removeItem('spotify-redirect');setMsg('Déconnecté localement. Supprime les fiches importées si tu veux effacer les métadonnées.');}}>Déconnecter</button>
      <button className="btn" onClick={()=>{
        const next=buildTastePropagationState(state,{artists:SEED_TASTE_PROFILE.artists,genres:SEED_TASTE_PROFILE.genres},'seed Spotify rap FR');
        dispatch({type:'workspace/replace',state:next,message:'Goût Spotify propagé vers GenreAtlas, Signature et agents.'});
        setMsg('Seed de goût Spotify (rap FR) propagé comme une référence parmi d’autres, corrigeable : GenreAtlas, Signature et profil agents. Ce n’est pas un import OAuth.');}}>Appliquer seed goût Spotify (référence)</button>
      <button className="btn" disabled={DEMO} onClick={async()=>{
        const clientId=sessionStorage.getItem('spotify-client-id')||query.trim();
        const verifier=sessionStorage.getItem('spotify-verifier')||'';
        const expected=sessionStorage.getItem('spotify-state')||'';
        const redirect=sessionStorage.getItem('spotify-redirect')||'';
        // Callback : deep link packagé préservé par la coquille, ou URL web.
        const callbackUrl=sessionStorage.getItem('spotify-callback-url')||location.href;
        const parsed=parseSpotifyCallback(callbackUrl,expected);
        if(!parsed.ok||!parsed.code||!clientId||!verifier||!redirect){setMsg('Retour Spotify incomplet : reconnecte avec Client ID puis reviens sur cette page.');return;}
        // Code/state/verifier à usage unique : effacés avant l'échange.
        sessionStorage.removeItem('spotify-verifier');sessionStorage.removeItem('spotify-state');
        sessionStorage.removeItem('spotify-callback-url');sessionStorage.removeItem('spotify-redirect');
        try{
          const token=await exchangeSpotifyCode(clientId,parsed.code,redirect,verifier);
          const tracks=await fetchSpotifyTasteMetadata(token.access_token);
          const profile=tasteProfileFromSpotify(tracks);
          const next=buildTastePropagationState(state,profile,'Spotify OAuth métadonnées');
          dispatch({type:'workspace/replace',state:next,message:'Spotify importé et goût propagé.'});
          history.replaceState(null,'',location.pathname);
          setMsg(`Spotify importé : ${tracks.length} titres métadonnées, goût propagé ✓`);
        }catch(e){setMsg(`Import Spotify impossible : ${e instanceof Error?e.message:'erreur'}`);}
      }}>Finaliser retour OAuth Spotify</button></div>
      <p className="muted">Redirect URI à déclarer exactement dans ton app Spotify : l’URL de cette page en web https/loopback, ou beatcrew://spotify-callback en app packagée. Scopes minimaux : top titres + écoutes récentes seulement.{DEMO?' Démo web : connexion Spotify désactivée (aucun réseau).':''}</p></>;break;
    case 'resourcehunter':
      tool=<><label>Filtrer sources/licences<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="CC0, MIDI, drums…"/></label>
      <ul className="feed">{FREE_SOURCES.filter(x=>`${x.name} ${x.licence}`.toLowerCase().includes(query.toLowerCase())).map(x=>
        <li key={x.name}><div className="feed-item static"><strong>{x.name}</strong><span>{x.access} · {x.licence} · commercial : {x.commercial}</span>
        <small>Attribution : {x.attribution} · Limites : {x.limits} · {licenceAllowed(x.licence).reason}</small></div></li>)}</ul>
      <button className="btn" onClick={()=>{const q=quarantineCheck({name:'kick.wav',sizeBytes:1000,licence:'CC0',source:'Freesound'});
        saveData({quarantine:q,exemple:true,provenance:'EXEMPLE de démonstration (kick.wav CC0 fictif) : aucun fichier réel, provenance à compléter avant tout import réel',rights:'RightsLedger'},'Exemple de quarantaine (démonstration)');}}>Tester la quarantaine (exemple kick.wav CC0)</button>
      <p className="muted">Exemple étiqueté : aucun fichier n’est téléchargé ni importé ici. Import réel seulement avec licence claire par item + provenance consignée + approbation, respect ToS/robots/rate limits, aucun bypass.</p></>;break;

    case 'signaturelab': case 'originalityguard': case 'xiaomicontrol': case 'careeros': case 'audiencelab':
    case 'visuallab': case 'distributedrender': case 'aibandmates': case 'listeningworlds': case 'legacyvault':
    case 'controllerlab': case 'opencrew':
      tool=<><p className="notice">Module phase 7 local et interconnecté. Limites visibles : pas de jugement juridique, pas de paiement réel, pas de scraping, simulations étiquetées approximations.</p>
      <div className="card-actions">
      <button className="btn primary" onClick={()=>{
        const data:Record<string,unknown>={phase:7,seedTaste:'rap FR mélodique/mélancolique',protocol:def.id==='xiaomicontrol'||def.id==='distributedrender'?'WebSocket LAN + file offline':'local',
          latencyMs:def.id==='aibandmates'?Math.round(performance.now()%20+5):undefined,
          simulation:def.id==='listeningworlds'?'voiture/téléphone/club approximations':'',
          archive:def.id==='legacyvault'?'JSON/WAV/MIDI ouverts + chiffrement passphrase':'',
          contribution:def.id==='opencrew'?'code public séparé des données privées':''};
        saveData(data,`${def.id} — élément phase 7`);}}>Créer élément phase 7</button>
      {(def.id==='visuallab'||def.id==='signaturelab')&&<button className="btn" onClick={()=>{playDemo('pad');setMsg('Aperçu sonore/visuel local lancé.');}}>Aperçu</button>}
      {def.id==='aibandmates'&&<button className="btn" onClick={()=>{[57,60,64,67].forEach((n,i)=>playMidi(n,i*0.22,0.5));setMsg('Bandmates MIDI/WebAudio local, latence à mesurer sur appareil.');}}>Jam bandmates</button>}
      {def.id==='legacyvault'&&<button className="btn" onClick={()=>downloadFile('legacy-vault.json',JSON.stringify({exportedAt:new Date().toISOString(),records},null,2))}>Exporter archive ouverte</button>}
      </div></>;break;
    default:
      tool=<p className="muted">Outil interconnecté prêt.</p>;
  }
  return <section className="panel tool-panel"><h2>Outil · {APP_LABELS[def.id]}</h2>{tool}{msg&&<p role="status" className="sent-note">{msg}</p>}</section>;
}

function AutonomousPanel(){
  const {state,dispatch}=useStore();
  const [level,setLevel]=useState<AutonomyLevel>(()=> (localStorage.getItem('crewos-autonomy') as AutonomyLevel)||'autonome créatif');
  const [goal,setGoal]=useState('');
  const [kill,setKill]=useState(()=>localStorage.getItem('crewos-autonomy-kill')==='1');
  const [msg,setMsg]=useState('');
  const plan=planAutonomousStudio(state,{level,goal,online:navigator.onLine,killSwitch:kill,quality:'équilibré'});
  return <section className="panel"><h3>Autonomous Studio Mode</h3>
    <p>Objectif persistant, planificateur goût/projets, budgets, journal, snapshot/rollback. Publication/vente/dépense/contact/suppression/partage sensible toujours avec approbation.</p>
    <div className="form-row">
      <label>Niveau<select value={level} onChange={e=>{const v=e.target.value as AutonomyLevel;setLevel(v);localStorage.setItem('crewos-autonomy',v);}}>
        <option value="manuel">Manuel</option><option value="assisté">Assisté</option>
        <option value="autonome créatif">Autonome créatif</option><option value="autonome studio">Autonome studio</option>
      </select></label>
      <label>Objectif<input value={goal} onChange={e=>setGoal(e.target.value)} placeholder="Pack rap FR mélancolique prêt à publier"/></label>
      <label className="check"><input type="checkbox" checked={kill} onChange={e=>{setKill(e.target.checked);localStorage.setItem('crewos-autonomy-kill',e.target.checked?'1':'0');}}/> Kill switch</label>
    </div>
    <p><strong>Focus :</strong> {plan.focusTitle} · Budget {plan.budget.tokens} tokens, {plan.budget.cloudCalls} cloud, {plan.budget.minutes} min.</p>
    <ul>{plan.explanations.map(x=><li key={x}>{x}</li>)}</ul>
    {plan.blockers.length>0&&<p className="warning">Blocages : {plan.blockers.join(' · ')}</p>}
    <ol>{plan.steps.map(step=><li key={step.id}>{step.title}{step.approvalRequired?' — approbation requise':''}</li>)}</ol>
    <div className="card-actions">
      <button className="btn primary" onClick={()=>{
        const out=runAutonomousStudio(state,{level,goal,online:navigator.onLine,killSwitch:kill,quality:'équilibré'});
        setMsg(out.reason);
        if(out.ok)dispatch({type:'workspace/replace',state:out.state,message:out.reason});
      }}>Planifier / lancer selon niveau</button>
      <button className="btn" onClick={()=>{setKill(true);localStorage.setItem('crewos-autonomy-kill','1');setMsg('Kill switch activé : autonomie arrêtée.');}}>Pause / kill switch</button>
    </div>
    <p className="muted">Arrière-plan : minuteur premier plan web/Electron/Capacitor selon plateforme ; Android peut suspendre l’app, reprise par cooldown et journal. Validation Xiaomi/PC requise.</p>
    {msg&&<p role="status" className="sent-note">{msg}</p>}
  </section>;
}

function LocalIntelPanel({saveData}:{saveData:(data:Record<string,unknown>,title:string,notes?:string)=>void}){
  const {state,dispatch,navigate}=useStore();
  const [hardware,setHardware]=useState<HardwareProfile|null>(null);
  const [msg,setMsg]=useState('');
  const [consent,setConsent]=useState(false);
  const [brainBrief,setBrainBrief]=useState('beat rap français mélancolique 140 BPM, La mineur, pad et 808, sans sample, pour release');
  const [brainAutonomy,setBrainAutonomy]=useState<'manuel'|'assisté'|'autonome créatif'|'autonome studio'>(()=>(localStorage.getItem('crewos-autonomy') as 'manuel'|'assisté'|'autonome créatif'|'autonome studio')||'assisté');
  const [showBench,setShowBench]=useState(false);
  const [onboardingDone,setOnboardingDone]=useState<string[]>(loadOnboardingDone);
  const [effectMode,setEffectMode]=useState<EffectMode>('auto');
  const [effectAB,setEffectAB]=useState<'auto'|'manuel'>('auto');
  const [effectLocks,setEffectLocks]=useState<Record<string,boolean>>({reverb:true,delay:true,saturation:false,stereoWidth:false});
  const [manualEffects,setManualEffects]=useState({reverbMix:0.22,reverbDecay:2.4,delayMix:0.16,delayFeedback:0.32,saturationDrive:0.24,width:0.88});
  // Calculs lourds mémoïsés : avant, benchmark/simulation/RAG/distillation
  // tournaient à CHAQUE render (chaque frappe dans le brief, chaque slider).
  const recommendations=useMemo(()=>hardware?recommendModels(hardware,'musique'):[],[hardware]);
  const route=useMemo(()=>ensembleRoute({task:'musique',sensitive:false,heavy:true,cloudConfigured:true,quality:'max',batteryLevel:hardware?.batteryLevel,charging:hardware?.charging}),[hardware]);
  const rag=useMemo(()=>ragContext(state,'rap mélancolique 808 pad',8),[state]);
  const distilled=useMemo(()=>distillSuccesses(state),[state]);
  const bench=useMemo(()=>scoreBenchmark(MUSIC_BENCHMARKS.flatMap((c,i)=>[
    {caseId:c.id,engine:'local' as const,quality:86+i,latencyMs:900+i*100,energy:35,privacy:100},
    {caseId:c.id,engine:'cloud gratuit' as const,quality:88+i,latencyMs:1400+i*100,energy:55,privacy:55},
  ])),[]);
  const integrated=useMemo(()=>measurePerformance(()=>integratedAnswer(state,brainBrief)),[state,brainBrief]);
  const precompute=useMemo(()=>precomputeIncremental(state),[state]);
  const runtime=useMemo(()=>runtimePlan({webGpu:Boolean(hardware?.gpu),wasm:typeof WebAssembly!=='undefined',batteryLevel:hardware?.batteryLevel,charging:hardware?.charging,thermal:hardware?.thermal}),[hardware]);
  const v3=useMemo(()=>{
    const sim=simulateCluster();
    const caps=detectWebCaps();
    return {
      sim,
      route:routeBrainV3({instrument:'piano',commercial:true,sensitive:false,quality:'max',clusterNodes:sim.nodes,cloudAllowed:true,cloudProviderId:'ace-step-15',device:caps,hasLicensedMultisamples:true}),
      benchDev:benchmarkDevice(8000),
      recs:recommendRuntimeModels(caps,'musique').slice(0,4),
    };
  },[]);
  const brain=useMemo(()=>brainThink(state,brainBrief,{autonomy:brainAutonomy,online:navigator.onLine,cloudBudget:2,batteryLevel:hardware?.batteryLevel,charging:hardware?.charging,thermal:hardware?.thermal}),[state,brainBrief,brainAutonomy,hardware]);
  const brainSummary=useMemo(()=>brainStateSummary(state,{batteryLevel:hardware?.batteryLevel,charging:hardware?.charging,thermal:hardware?.thermal}),[state,hardware]);
  const realBench=useMemo(()=>showBench?runIntegratedBenchmarks(state):null,[state,showBench]);
  const autoEffectPlan=brain.creativity.best.effects;
  const manualEffectPlan=applyEffectOverrides(autoEffectPlan,{
    reverb:{mode:effectMode==='auto'?'manuel':effectMode,locked:effectLocks.reverb,params:{mix:manualEffects.reverbMix,decaySec:manualEffects.reverbDecay}},
    delay:{mode:effectMode==='auto'?'manuel':effectMode,locked:effectLocks.delay,params:{mix:manualEffects.delayMix,feedback:manualEffects.delayFeedback}},
    saturation:{mode:effectMode,locked:effectLocks.saturation,params:{drive:manualEffects.saturationDrive}},
    stereoWidth:{mode:effectMode,locked:effectLocks.stereoWidth,params:{width:manualEffects.width}},
  },'projet','master + pistes mélodie/drums/basse');
  const shownEffectPlan=effectAB==='auto'?autoEffectPlan:manualEffectPlan;
  return <><section className="panel"><h3>THE Brain CrewOS</h3>
    <p><strong>Cerveau complet intégré et léger :</strong> perception, mémoires, modèle du monde, raisonnement, créativité, critique, apprentissage, action permissionnée, langage FR et méta-cognition. Sans Hugging Face/Ollama/LM Studio requis. Trace explicable, pas fausse conscience.</p>
    <div className="form-row">
      <label>Brief / objectif<input value={brainBrief} onChange={e=>setBrainBrief(e.target.value)} /></label>
      <label>Autonomie<select value={brainAutonomy} onChange={e=>{const v=e.target.value as typeof brainAutonomy;setBrainAutonomy(v);localStorage.setItem('crewos-autonomy',v);}}>
        <option value="manuel">Manuel</option><option value="assisté">Assisté</option>
        <option value="autonome créatif">Autonome créatif</option><option value="autonome studio">Autonome studio</option>
      </select></label>
    </div>
    <p>{brain.language.dialogue}</p>
    <p><strong>Confiance :</strong> {brain.language.confidence} · <strong>Route :</strong> {brain.metacognition.route} · <strong>Critique :</strong> {brain.critique.verdict}{brain.critique.blockers.length?` (${brain.critique.blockers.join(', ')})`:''}</p>
    <p><strong>Mémoire :</strong> {brainSummary.memories.semanticDocuments} docs, {brainSummary.memories.relations} relations, incertitude goût {brainSummary.memories.uncertainty}. <strong>Objectifs :</strong> {brainSummary.objectives.slice(0,3).join(' · ')||'aucun objectif actif'}.</p>
    <p><strong>Plan explicable :</strong> {brain.reasoning.plan.steps.slice(0,6).map(s=>`${s.title} (valeur ${s.value}, coût ${s.cost}, risque ${s.risk})`).join(' → ')}</p>
    <p><strong>Pourquoi :</strong> {brain.language.why.slice(0,4).join(' · ')}</p>
    <p><strong>Sources :</strong> {brain.language.sources.slice(0,3).map(s=>`${s.title} (${s.explanation})`).join(' · ')||'mémoire encore faible'}</p>
    <p><strong>Question active :</strong> {brain.language.activeQuestion.question} <span className="muted">({brain.language.activeQuestion.reason})</span></p>
    <h4>Effets agents + contrôle manuel</h4>
    <p>Reverb, delay, chorus, saturation, compression, EQ, filtre et largeur sont proposés automatiquement par intention. Tout réglage manuel verrouillé devient prioritaire et ne sera jamais écrasé par les agents. Payload CrewLink prêt pour BeatCrew.</p>
    <div className="form-row">
      <label>Mode effets<select value={effectMode} onChange={e=>setEffectMode(e.target.value as EffectMode)}>
        <option value="auto">Auto</option><option value="assisté">Assisté</option><option value="manuel">Manuel</option>
      </select></label>
      <label>A/B<select value={effectAB} onChange={e=>setEffectAB(e.target.value as 'auto'|'manuel')}>
        <option value="auto">A — agents auto</option><option value="manuel">B — mes réglages</option>
      </select></label>
    </div>
    <ul>{shownEffectPlan.effects.map(effect=><li key={effect.name}><strong>{effect.name}</strong> · {effect.mode}{effect.locked?' · verrouillé':''} · {effect.intention} · {Object.entries(effect.params).map(([k,v])=>`${k}=${v}`).join(', ')}<br/><span className="muted">{effect.explanation}</span></li>)}</ul>
    <div className="form-row">
      <label>Reverb mix {manualEffects.reverbMix}<input type="range" min="0" max="0.7" step="0.01" value={manualEffects.reverbMix} onChange={e=>setManualEffects(v=>({...v,reverbMix:Number(e.target.value)}))}/></label>
      <label>Reverb decay {manualEffects.reverbDecay}s<input type="range" min="0.4" max="6" step="0.1" value={manualEffects.reverbDecay} onChange={e=>setManualEffects(v=>({...v,reverbDecay:Number(e.target.value)}))}/></label>
      <label>Delay mix {manualEffects.delayMix}<input type="range" min="0" max="0.6" step="0.01" value={manualEffects.delayMix} onChange={e=>setManualEffects(v=>({...v,delayMix:Number(e.target.value)}))}/></label>
      <label>Delay feedback {manualEffects.delayFeedback}<input type="range" min="0" max="0.75" step="0.01" value={manualEffects.delayFeedback} onChange={e=>setManualEffects(v=>({...v,delayFeedback:Number(e.target.value)}))}/></label>
      <label>Saturation {manualEffects.saturationDrive}<input type="range" min="0" max="0.8" step="0.01" value={manualEffects.saturationDrive} onChange={e=>setManualEffects(v=>({...v,saturationDrive:Number(e.target.value)}))}/></label>
      <label>Largeur {manualEffects.width}<input type="range" min="0" max="1.2" step="0.01" value={manualEffects.width} onChange={e=>setManualEffects(v=>({...v,width:Number(e.target.value)}))}/></label>
    </div>
    <div className="form-row">{(['reverb','delay','saturation','stereoWidth'] as EffectName[]).map(name=>
      <label key={name} className="check"><input type="checkbox" checked={Boolean(effectLocks[name])} onChange={e=>setEffectLocks(v=>({...v,[name]:e.target.checked}))}/> Verrouiller {name}</label>)}</div>
    <div className="card-actions">
      <button className="btn" onClick={()=>saveData({kind:'effect-preset',auto:autoEffectPlan,manual:manualEffectPlan,crewLinkPayload:manualEffectPlan.crewLinkPayload},'Preset effets THE Brain — MixCheck/PatchVault/Signature','Modes Auto/Assisté/Manuel, verrous manuels prioritaires, payload BeatCrew.')}>Sauvegarder preset effets</button>
      <button className="btn" onClick={()=>{
        const learned=learnEffectCorrection('reverb',autoEffectPlan.effects.find(e=>e.name==='reverb')?.params??{},manualEffectPlan.effects.find(e=>e.name==='reverb')?.params??{});
        dispatch({type:'learning/feedback',targetKind:'suggestion',targetId:'effects-reverb-manual',useful:true,note:learned.rule});
        setMsg(`Correction effets apprise : ${learned.rule}`);
      }}>Apprendre mes corrections effets</button>
    </div>
    <p className="muted"><strong>Limites :</strong> {brain.metacognition.selfAssessment.limits.join(' · ')}</p>
    <div className="card-actions">
      <button className="btn" onClick={()=>setShowBench(v=>!v)}>{showBench?'Masquer benchmarks':'Lancer benchmarks réels intégrés'}</button>
      <button className="btn" onClick={()=>downloadFile('the-brain-memory.json',JSON.stringify(exportBrainMemory(state),null,2))}>Exporter mémoire</button>
      <button className="btn" onClick={()=>saveData({kind:'controlled-forgetting-plan',candidates:brain.memories.forgetting.candidates,policy:brain.memories.forgetting.policy},'THE Brain — oubli contrôlé à approuver','Aucune suppression automatique; snapshot et approbation requis.')}>Préparer oubli contrôlé</button>
      <button className="btn" onClick={()=>saveData({kind:'the-brain-thought',brief:brainBrief,trace:brain.trace,confidence:brain.language.confidence,candidate:brain.creativity.best,plan:brain.reasoning.plan,critique:brain.critique},'THE Brain — pensée explicable')}>Enregistrer pensée/plan</button>
    </div>
    {realBench&&<><h4>Benchmarks intégrés exécutés</h4><p>{realBench.summary.passed}/{realBench.summary.total} réussis · qualité proxy {realBench.summary.averageQuality} · latence max {realBench.summary.maxLatencyMs} ms · {realBench.summary.level}</p>
    <ul>{realBench.cases.map(c=><li key={c.id}>{c.task} : {c.passed?'OK':'échec'} · qualité {c.qualityProxy} · {c.latencyMs} ms · RAM estimée {c.estimatedRamMb} Mo · batterie {c.estimatedBattery}{c.failures.length?` · ${c.failures.join(', ')}`:''}</li>)}</ul></>}
    </section>
    <section className="panel"><h3>THE Brain v3 — organes : audio réaliste, modèles, cluster, cloud</h3>
    {(()=>{const {sim,route,benchDev,recs}=v3;
    return <><p><strong>Organe principal :</strong> {route.primary.organ} ({route.primary.score}) — {route.primary.reason}</p>
    <p><strong>Rendu hybride piano :</strong> {chooseRenderEngine('piano',{hasLicensedMultisamples:true}).reason} Guitare : {chooseRenderEngine('guitare').reason}</p>
    <p><strong>Cluster simulé PC + 3 Android :</strong> {sim.schedule.assignments.map(a=>`${a.taskId}→${a.nodeId}`).join(' · ')}. {sim.discovery} {sim.security}</p>
    <p><strong>Benchmark appareil :</strong> {benchDev.opsPerSecond} ops/s · {benchDev.verdict}.</p>
    <h4>Modèles locaux opt-in (aucun téléchargement silencieux)</h4>
    <ul>{recs.map(r=><li key={r.model.id}><strong>{r.model.name}</strong> · {r.model.format} · {r.model.sizeGb} Go · {r.model.license} · score {r.score} · {r.fits?'compatible':'cluster/endpoint conseillé'}</li>)}</ul>
    <h4>Cloud musique gratuit — licences et quotas honnêtes</h4>
    <ul>{CLOUD_MUSIC_CATALOG.map(p=><li key={p.id}><strong>{p.name}</strong> · {p.license} · commercial : {p.commercialUse} · {p.freeQuota}</li>)}</ul>
    <h4>Runtimes</h4>
    <ul>{RUNTIME_ADAPTERS_V3.map(a=><li key={a.runtime}><strong>{a.runtime}</strong> · {a.status} · {a.integration}</li>)}</ul>
    <p className="muted"><strong>Limites :</strong> {[...BRAIN_V3_LIMITS,...REALISTIC_AUDIO_LIMITS,...CREWMESH_LIMITS].join(' ')}</p>
    <div className="card-actions">
      <button className="btn" onClick={()=>saveData({kind:'brain-v3-route',route,cluster:sim.schedule,models:MODEL_CATALOG.map(m=>m.id),memory:modelMemory()},'THE Brain v3 — routage organes','Audio réaliste, runtime, cluster et cloud licencié.')}>Enregistrer routage v3</button>
      <button className="btn" onClick={()=>downloadFile('crewos-cloud-music-catalog.json',JSON.stringify(CLOUD_MUSIC_CATALOG,null,2))}>Exporter catalogue cloud</button>
    </div></>;})()}
    </section>
    <section className="panel"><h3>Audit de complétude — tout CrewOS (phases 1-7)</h3>
    {(()=>{const prog=onboardingProgress(onboardingDone);const off=offlinePlan(navigator.onLine);const quotas=storageQuotas(1000);
    return <><p><strong>Onboarding :</strong> {prog.done}/{prog.total} ({prog.percent}%){prog.next?` · prochain : ${prog.next.title} — ${prog.next.detail}`:' · terminé'}</p>
    <div className="card-actions">{ONBOARDING_STEPS.map(step=><button key={step.id} className="btn small" aria-pressed={onboardingDone.includes(step.id)} onClick={()=>{const done=[...onboardingDone,step.id];setOnboardingDone([...new Set(done)]);saveOnboardingDone(done);setMsg(`Étape onboarding validée : ${step.title}`);}}>{onboardingDone.includes(step.id)?'✓ ':''}{step.title}</button>)}</div>
    <p><strong>{off.online?'En ligne':'Hors ligne'} :</strong> disponible {off.available.join(', ')}{off.deferred.length?` · différé ${off.deferred.join(', ')}`:''}. {off.policy}</p>
    <p><strong>Stockage 1 To :</strong> chaud {quotas.chaudGb} Go · tiède {quotas.tiedeGb} Go · froid {quotas.froidGb} Go · garde libre {quotas.gardeLibreGb} Go.</p>
    <details><summary>Matrice fonctionnalité → module → flux → test → limite ({COMPLETENESS_MATRIX.length} lignes)</summary>
    <ul>{COMPLETENESS_MATRIX.map(r=><li key={r.feature}><strong>{r.feature}</strong> · {r.module} · {r.flow} · test {r.test} · limite : {r.limit}</li>)}</ul></details>
    <details><summary>Aide FR intégrée</summary><ul>{HELP_FR.map(h=><li key={h.topic}><strong>{h.title}</strong> — {h.body}</li>)}</ul></details>
    <div className="card-actions"><button className="btn" onClick={()=>downloadFile('crewos-completeness-audit.json',JSON.stringify(COMPLETENESS_MATRIX,null,2))}>Exporter matrice audit</button></div>
    </>;})()}
    </section>
    <p>{integrated.result.answer}</p>
    <p>Performance mesurée ici : {integrated.elapsedMs} ms / budget {integrated.budgetMs} ms · RAM cible {PERFORMANCE_BUDGETS.ramMbTarget} Mo · embeddings {PERFORMANCE_BUDGETS.embeddingDim} dims · index incrémental {precompute.changedDocs}/{precompute.totalDocs} docs.</p>
    <p>{runtime.defaultEngine}. {runtime.acceleration}. {runtime.externalModels}. {runtime.cloudReinforcement}.</p>
    <details><summary>Options avancées externes désactivées par défaut</summary>
    <p>Catalogue ci-dessous seulement si Lorenzo active explicitement un modèle externe. Son PC n'a pas à faire tourner une app/modèle Hugging Face en parallèle pour utiliser CrewOS.</p>
    <div className="card-actions">
      <button className="btn primary" onClick={async()=>{const h=await detectHardware();setHardware(h);setMsg('Matériel détecté au mieux des API disponibles.');}}>Détecter RAM/GPU/batterie</button>
      <button className="btn" onClick={()=>navigate('aigateway')}>Ouvrir AI Gateway</button>
      <button className="btn" onClick={()=>saveData({hardware,recommendations:recommendations.map(r=>({id:r.model.id,score:r.score,fits:r.fits})),route,benchmark:bench},'Local Intelligence Max — rapport')}>Enregistrer rapport local</button>
      <button className="btn" onClick={()=>downloadFile('crewos-distillation.jsonl',distilled.jsonl,'text/plain')}>Exporter dataset distillation</button>
    </div>
    {hardware&&<p>RAM {hardware.ramGb??'inconnue'} Go · threads {hardware.cpuThreads??'inconnus'} · GPU {hardware.gpu??'non exposé'} · batterie {hardware.batteryLevel===null?'inconnue':`${Math.round(hardware.batteryLevel*100)}%`} · thermique {hardware.thermal}. {hardware.limits.join(' · ')}</p>}
    <p>Ensemble : {route.primary} + {route.critic} + {route.verifier}. {route.reason}. Outils : {route.tools.join(', ')}.</p>
    <h3>Modèles recommandés musique</h3>
    <ul>{(recommendations.length?recommendations:LOCAL_MODEL_CATALOG.filter(m=>m.tasks.includes('musique')).map(m=>({model:m,score:0,fits:true}))).slice(0,6).map(({model,score,fits})=>
      <li key={model.id}><strong>{model.name}</strong> · {model.sizeGb} Go · {model.quantization} · RAM min {model.minRamGb} Go · {model.licence} · score {score} · {fits?'compatible':'trop gros'} · {model.caution}</li>)}</ul>
    <label className="check"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> Je consens explicitement après lecture taille/licence</label>
    <div className="card-actions">{LOCAL_MODEL_CATALOG.slice(0,4).map(model=><button key={model.id} className="btn small" onClick={()=>{
      const guard=modelDownloadGuard(model,{explicitConsent:consent,sizeDisplayed:true,licenceDisplayed:true});
      setMsg(guard.ok?`Téléchargement autorisé à lancer dans ${model.runtime[0]} : ${model.name} ${model.sizeGb} Go, ${model.licence}. Aucun téléchargement automatique par CrewOS.`:`Bloqué : ${guard.reasons.join(' · ')}`);
    }}>Préparer {model.name}</button>)}</div>
    <h3>Adaptateurs</h3><ul>{RUNTIME_ADAPTERS.map(a=><li key={a.runtime}>{a.runtime} · {a.endpoint} · {a.capabilities.join(', ')} · {a.note}</li>)}</ul>
    <h3>RAG mémoire/goût/projets</h3><ul>{rag.map((r,i)=><li key={i}>{r.title} — {r.source} — {r.reason}</li>)}</ul>
    <h3>Benchmarks musique/agents (mock à remplacer par mesures réelles)</h3>
    <ul>{bench.map(b=><li key={b.engine}>{b.engine} : total {b.total}, qualité {b.quality}, latence {b.latencyMs} ms, énergie {b.energy}, confidentialité {b.privacy}</li>)}</ul>
    <p className="muted">Distillation : {distilled.examples.length} exemples, cache local prioritaire, LoRA seulement option avancée si matériel adapté.</p>
    </details>
    {msg&&<p role="status" className="sent-note">{msg}</p>}
  </>;
}
