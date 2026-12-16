// Realistic Audio Engine — modélisation physique, multisamples, convolution,
// neural DSP léger et rendu hybride MIDI -> meilleur moteur. 100% local, sans
// modèle externe requis. Aucune parole/voix chantée générée (exclusion Lorenzo).
export type InstrumentKind='piano'|'guitare'|'basse'|'cordes'|'cuivres'|'bois'|'drums'|'808'|'pad'|'synth'|'texture';
export type RenderEngine='physical-model'|'multisample'|'synth-model'|'neural-dsp'|'cloud-audio'|'cluster-render';
export interface MidiNote{note:number;startBeat:number;durationBeats:number;velocity:number;articulation?:string}
export interface MultisampleZone{id:string;instrument:InstrumentKind;rootNote:number;lowNote:number;highNote:number;velocityLow:number;velocityHigh:number;roundRobin:number;articulation:string;license:string;commercial:boolean;source:string;hash?:string}
export function seeded(seed:number){let s=seed>>>0||1;return()=>{s=(s*1664525+1013904223)>>>0;return s/4294967296;}}
export const midiFreq=(n:number)=>440*Math.pow(2,(n-69)/12);
// Karplus-Strong : corde pincée (guitare, harpe, piano simplifié)
export function karplusStrong(freq:number,seconds:number,sampleRate=44100,brightness=0.5,seed=7):Float32Array{
  const n=Math.max(2,Math.round(sampleRate/freq)),out=new Float32Array(Math.round(seconds*sampleRate)),rnd=seeded(seed);
  const buf=new Float32Array(n);for(let i=0;i<n;i++)buf[i]=rnd()*2-1;
  const damp=0.996-brightness*0.004;let idx=0;
  for(let i=0;i<out.length;i++){const cur=buf[idx]!,next=buf[(idx+1)%n]!;const v=damp*0.5*(cur+next);buf[idx]=v;out[i]=cur;idx=(idx+1)%n;}
  return out;
}
// Membrane modale : drums/808 acoustiques (modes de Bessel approx.)
export function membraneDrum(freq:number,seconds:number,sampleRate=44100,pitchDrop=0.5,seed=11):Float32Array{
  const out=new Float32Array(Math.round(seconds*sampleRate)),rnd=seeded(seed);
  const modes=[1,1.59,2.14,2.3,2.65];const phase=modes.map(()=>0);
  for(let i=0;i<out.length;i++){const t=i/sampleRate;const f=freq*(1-pitchDrop*Math.exp(-t*30));
    let v=0;modes.forEach((m,k)=>{phase[k]=phase[k]!+2*Math.PI*f*m/sampleRate;v+=Math.sin(phase[k]!)*Math.exp(-t*(6+k*7))/(k+1);});
    v+= (rnd()*2-1)*Math.exp(-t*180)*0.6; out[i]=v*0.7;}
  return out;
}
// Tuyau / colonne d'air : bois, cuivres doux, flûte
export function airColumn(freq:number,seconds:number,sampleRate=44100,breath=0.25,seed=13):Float32Array{
  const out=new Float32Array(Math.round(seconds*sampleRate)),rnd=seeded(seed);let lp=0;
  for(let i=0;i<out.length;i++){const t=i/sampleRate;const env=Math.min(1,t*40)*Math.exp(-t*0.8);
    const tone=Math.sin(2*Math.PI*freq*t)+0.35*Math.sin(4*Math.PI*freq*t)+0.12*Math.sin(6*Math.PI*freq*t);
    lp+=0.08*((rnd()*2-1)-lp);out[i]=(tone*(1-breath)+lp*breath*2)*env*0.6;}
  return out;
}
export function selectMultisample(zones:MultisampleZone[],note:number,velocity:number,articulation='sustain',lastRoundRobin=-1,commercialRelease=true){
  const cands=zones.filter(z=>note>=z.lowNote&&note<=z.highNote&&velocity>=z.velocityLow&&velocity<=z.velocityHigh&&z.articulation===articulation&&(!commercialRelease||z.commercial));
  if(!cands.length)return null;
  const sorted=[...cands].sort((a,b)=>Math.abs(a.rootNote-note)-Math.abs(b.rootNote-note));
  const best=sorted.filter(z=>Math.abs(z.rootNote-sorted[0]!.rootNote)<=2);
  const pool=best.filter(z=>z.roundRobin!==lastRoundRobin);
  return (pool.length?pool:best)[0];
}
export function humanizeNotes(notes:MidiNote[],amount=0.35,seed=42):MidiNote[]{
  const rnd=seeded(seed);
  return notes.map(n=>({...n,startBeat:Math.max(0,n.startBeat+(rnd()-0.5)*0.03*amount),
    velocity:Math.min(127,Math.max(1,Math.round(n.velocity+(rnd()-0.5)*18*amount))),
    durationBeats:Math.max(0.05,n.durationBeats*(1+(rnd()-0.5)*0.08*amount))}));
}
// Réponse impulsionnelle synthétique (espace) + convolution FFT-naïve bornée
export function impulseResponse(seconds:number,sampleRate=44100,decay=3,seed=5):Float32Array{
  const out=new Float32Array(Math.round(seconds*sampleRate)),rnd=seeded(seed);let lp=0;
  for(let i=0;i<out.length;i++){const t=i/sampleRate;lp+=0.25*((rnd()*2-1)-lp);out[i]=lp*Math.exp(-t*decay);}
  return out;
}
export function convolve(input:Float32Array,ir:Float32Array,wet=0.25):Float32Array{
  const out=new Float32Array(input.length+ir.length-1);
  for(let i=0;i<input.length;i++){if(input[i]===0)continue;for(let j=0;j<ir.length;j++)out[i+j]=out[i+j]!+input[i]!*ir[j]!;}
  let peak=0;for(const v of out)peak=Math.max(peak,Math.abs(v));
  const g=peak>0?1/peak:1;
  const res=new Float32Array(out.length);
  for(let i=0;i<out.length;i++)res[i]=(i<input.length?input[i]!*(1-wet):0)+out[i]!*g*wet;
  return res;
}
// Neural DSP léger : MLP 1->8->1 tanh, poids figés entraînés hors-ligne (saturation type ampli)
const MLP_W1=[0.9,-1.2,1.6,-0.7,2.1,-1.8,0.6,-0.4],MLP_B1=[0.1,-0.2,0,0.15,-0.1,0.05,-0.05,0.2],MLP_W2=[0.35,-0.28,0.42,-0.2,0.5,-0.38,0.18,-0.12];
export function neuralDsp(input:Float32Array,drive=1.6,mix=0.7):Float32Array{
  const out=new Float32Array(input.length);
  for(let i=0;i<input.length;i++){const x=input[i]!*drive;let y=0;
    for(let k=0;k<8;k++)y+=MLP_W2[k]!*Math.tanh(MLP_W1[k]!*x+MLP_B1[k]!);
    out[i]=input[i]!*(1-mix)+Math.tanh(y)*mix;}
  return out;
}
export interface RenderChoice{instrument:InstrumentKind;engine:RenderEngine;reason:string;estimatedCpuMs:number;licenseOk:boolean}
export function chooseRenderEngine(instrument:InstrumentKind,opts:{hasLicensedMultisamples?:boolean;commercial?:boolean;clusterAvailable?:boolean;cloudAllowed?:boolean;quality?:'rapide'|'studio'|'max'}={}):RenderChoice{
  const commercial=opts.commercial??true;
  if(opts.hasLicensedMultisamples&&['piano','cordes','cuivres','bois','drums'].includes(instrument))
    return{instrument,engine:'multisample',reason:'Multisamples licenciés round-robin/vélocités = réalisme maximal local.',estimatedCpuMs:8,licenseOk:true};
  if(['guitare','basse'].includes(instrument))return{instrument,engine:'physical-model',reason:'Corde pincée Karplus-Strong + neural DSP ampli léger.',estimatedCpuMs:12,licenseOk:true};
  if(['drums','808'].includes(instrument))return{instrument,engine:'physical-model',reason:'Membrane modale + layering synthétique, aucun sample requis.',estimatedCpuMs:6,licenseOk:true};
  if(['bois','cuivres'].includes(instrument))return{instrument,engine:'physical-model',reason:'Colonne d’air + souffle, articulations par enveloppe.',estimatedCpuMs:10,licenseOk:true};
  if(instrument==='texture'&&opts.cloudAllowed&&opts.quality==='max')
    return{instrument,engine:'cloud-audio',reason:'Texture réaliste via modèle cloud gratuit licencié, provenance RightsLedger.',estimatedCpuMs:0,licenseOk:commercial};
  if(opts.clusterAvailable&&opts.quality==='max')
    return{instrument,engine:'cluster-render',reason:'Rendu distribué CrewMesh (stems/candidats en parallèle).',estimatedCpuMs:4,licenseOk:true};
  return{instrument,engine:'synth-model',reason:'Synthèse modélisée propre (PolyBLEP) + convolution espace.',estimatedCpuMs:5,licenseOk:true};
}
export function renderNotePhysical(instrument:InstrumentKind,note:number,seconds=1.2,sampleRate=44100,seed=7):Float32Array{
  const f=midiFreq(note);
  if(instrument==='guitare'||instrument==='basse'||instrument==='piano')return karplusStrong(f,seconds,sampleRate,instrument==='piano'?0.7:0.45,seed);
  if(instrument==='drums'||instrument==='808')return membraneDrum(Math.min(f,180),seconds,sampleRate,instrument==='808'?0.65:0.4,seed);
  if(instrument==='bois'||instrument==='cuivres')return airColumn(f,seconds,sampleRate,0.25,seed);
  const out=new Float32Array(Math.round(seconds*sampleRate));
  for(let i=0;i<out.length;i++){const t=i/sampleRate;out[i]=(Math.sin(2*Math.PI*f*t)+0.3*Math.sin(4*Math.PI*f*t))*Math.exp(-t*1.4)*0.6;}
  return out;
}
export function audioQc(input:Float32Array){
  let peak=0,sum=0,dc=0,clips=0,zc=0;
  for(let i=0;i<input.length;i++){const v=input[i]!;peak=Math.max(peak,Math.abs(v));sum+=v*v;dc+=v;if(Math.abs(v)>=0.999)clips++;if(i>0&&Math.sign(v)!==Math.sign(input[i-1]!))zc++;}
  const rms=input.length?Math.sqrt(sum/input.length):0;
  return{peak:+peak.toFixed(4),rms:+rms.toFixed(4),crestDb:rms>0?+(20*Math.log10(peak/rms)).toFixed(2):0,
    dcOffset:input.length?+(dc/input.length).toFixed(5):0,clippedSamples:clips,zeroCrossingRate:input.length?+(zc/input.length).toFixed(4):0,
    verdict:clips>0?'clipping à corriger':peak>0.98?'peak trop haut':rms<0.01?'trop faible':'OK'};
}
export function realismScore(opts:{engine:RenderEngine;roundRobinLayers:number;velocityLayers:number;articulations:number;humanization:number;convolution:boolean;qcOk:boolean}){
  let s={ 'multisample':55,'physical-model':45,'cloud-audio':60,'cluster-render':50,'neural-dsp':40,'synth-model':35}[opts.engine];
  s+=Math.min(12,opts.roundRobinLayers*3)+Math.min(10,opts.velocityLayers*2)+Math.min(8,opts.articulations*2)+opts.humanization*8+(opts.convolution?5:0)+(opts.qcOk?2:-10);
  return Math.max(0,Math.min(100,Math.round(s)));
}
export const REALISTIC_AUDIO_LIMITS=[
 'Réalisme instrumental approché (physique/multisamples/convolution), pas un enregistrement humain.',
 'Aucune voix chantée ni paroles générées (exclusion Lorenzo).',
 'Multisamples seulement si licence claire et commerciale vérifiée dans RightsLedger.',
 'Qualité finale à valider en A/B aveugle par Lorenzo.'];
