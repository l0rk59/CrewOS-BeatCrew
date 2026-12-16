/**
 * AudioWorklet des inserts gate / de-esser / restauration / pitch-formant.
 *
 * Même algorithme que les noyaux purs de realtime.ts (référence testée),
 * transcrit en JS autonome pour le thread audio : aucun import possible
 * là-bas. Paramètres a-rate : l'automation planifiée par le moteur
 * (setValueAtTime + rampes) est échantillon-précise, en live comme en
 * export OfflineAudioContext — c'est ce qui rend l'automation offline
 * fidèle pour ces familles.
 *
 * Chargement par Blob URL (CSP worker-src blob: autorisé). Si le navigateur
 * refuse (vieux WebView…), ensureInsertWorklet résout false et le graphe
 * laisse passer le signal sec : jamais de piste silencieuse, statut exposé
 * par MixGraph.pluginWorkletStatus.
 */
import type { InsertPluginId } from './realtime';

/** Paramètres AudioParam exposés par plugin (noms = ids du registre). */
export const INSERT_WORKLET_PARAMS: Record<InsertPluginId, string[]> = {
  gate: ['threshold', 'range', 'hold', 'attack', 'release'],
  deesser: ['freq', 'threshold', 'range', 'attack', 'release'],
  restoration: ['declick', 'denoise', 'dehum', 'humFreq'],
  'pitch-formant': ['semitones', 'cents', 'formant', 'mix', 'output'],
};

/** Défauts registre, pour les instances sauvegardées avant un paramètre. */
export const INSERT_PARAM_DEFAULTS: Record<InsertPluginId, Record<string, number>> = {
  gate: { threshold: -42, range: 24, hold: 40, attack: 1, release: 120 },
  deesser: { freq: 6500, threshold: -22, range: 6, attack: 1, release: 60 },
  restoration: { declick: 0.5, denoise: 0.35, dehum: 0.4, humFreq: 50 },
  'pitch-formant': { semitones: 0, cents: 0, formant: 0, mix: 0.3, output: 0 },
};

export const PROCESSOR_SOURCE = `
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,Number.isFinite(v)?v:lo));
const dbToGain=(db)=>Math.pow(10,db/20);
const gainToDb=(g)=>20*Math.log10(Math.max(1e-9,g));
class Biquad{
  constructor(){this.x1=0;this.x2=0;this.y1=0;this.y2=0;this.b0=1;this.b1=0;this.b2=0;this.a1=0;this.a2=0;}
  set(type,freq,q,gainDb){
    const sr=sampleRate;const f=clamp(freq,10,sr*0.49);const w=2*Math.PI*f/sr;
    const alpha=Math.sin(w)/(2*Math.max(0.1,q||0.707));const cos=Math.cos(w);
    const A=Math.pow(10,(gainDb||0)/40);let b0=1,b1=0,b2=0,a0=1,a1=0,a2=0;
    if(type==='lowpass'){b0=(1-cos)/2;b1=1-cos;b2=(1-cos)/2;a0=1+alpha;a1=-2*cos;a2=1-alpha;}
    else if(type==='peaking'){b0=1+alpha*A;b1=-2*cos;b2=1-alpha*A;a0=1+alpha/A;a1=-2*cos;a2=1-alpha/A;}
    else{b0=1;b1=-2*cos;b2=1;a0=1+alpha;a1=-2*cos;a2=1-alpha;}
    this.b0=b0/a0;this.b1=b1/a0;this.b2=b2/a0;this.a1=a1/a0;this.a2=a2/a0;return this;
  }
  process(x){const v=Number.isFinite(x)?x:0;
    const y=this.b0*v+this.b1*this.x1+this.b2*this.x2-this.a1*this.y1-this.a2*this.y2;
    if(!Number.isFinite(y)){this.x1=0;this.x2=0;this.y1=0;this.y2=0;return 0;}
    this.x2=this.x1;this.x1=v;this.y2=this.y1;this.y1=y;return y;}
}
class CrewInsert extends AudioWorkletProcessor{
  static get parameterDescriptors(){
    const names=['threshold','range','hold','attack','release','freq','declick','denoise','dehum','humFreq','semitones','cents','formant','mix','output'];
    return names.map((name)=>({name,defaultValue:0,minValue:-1000,maxValue:20000,automationRate:'a-rate'}));
  }
  constructor(options){
    super();
    this.pluginId=(options&&options.processorOptions&&options.processorOptions.pluginId)||'gate';
    this.smooth=null;this.env=0;this.gain=0;this.gainHigh=1;this.holdLeft=0;this.open=false;
    this.phase=0;this.lastFreq=-1;this.lastHum=-1;this.lastFormant=999;
    this.paramNames={
      gate:['threshold','range','hold','attack','release'],
      deesser:['freq','threshold','range','attack','release'],
      restoration:['declick','denoise','dehum','humFreq'],
      'pitch-formant':['semitones','cents','formant','mix','output'],
    }[this.pluginId]||[];
    this.ch=[0,1].map(()=>({
      delay:new Float32Array(128),pos:0,
      lp:new Biquad(),hist:new Float32Array(5),scratch:new Float32Array(5),
      notches:[new Biquad(),new Biquad(),new Biquad(),new Biquad()],
      denoiseLp:new Biquad().set('lowpass',4000,0.707),envHigh:0,
      ring:new Float32Array(16384),write:0,formantA:new Biquad(),formantB:new Biquad(),
    }));
  }
  restoreSample(st,x,declick,dehum,denoise,rDenoise){
    st.hist.copyWithin(0,1);st.hist[4]=x;let y=st.hist[2];
    if(declick>0.001){
      st.scratch.set(st.hist);st.scratch.sort();const median=st.scratch[2];
      if(Math.abs(y-median)>0.55-0.45*declick)y=y+(median-y)*declick;
    }
    if(dehum>0.001){let notched=y;for(const n of st.notches)notched=n.process(notched);y=y*(1-dehum)+notched*dehum;}
    if(denoise>0.001){
      const low=st.denoiseLp.process(y);const high=y-low;const det=Math.abs(high);
      st.envHigh=det>st.envHigh?0.7*st.envHigh+0.3*det:rDenoise*st.envHigh+(1-rDenoise)*det;
      const floor=1-0.85*denoise;
      y=low+high*(floor+(1-floor)*clamp(st.envHigh/0.03,0,1));
    }
    return y;
  }
  pitchSample(st,x,formant,mix,outGain,window){
    st.ring[st.write]=x;st.write=(st.write+1)%st.ring.length;
    let wet=0;
    for(let g=0;g<2;g++){
      const ph=(this.phase+g*0.5)%1;
      wet+=this.readRing(st,64+ph*window)*(Math.sin(Math.PI*ph)**2);
    }
    if(Math.abs(formant)>0.01)wet=st.formantB.process(st.formantA.process(wet));
    return Math.tanh((x*(1-mix)+wet*mix)*outGain);
  }
  readRing(st,delaySamples){
    const size=st.ring.length;const pos=((st.write-delaySamples)%size+size)%size;
    const i0=Math.floor(pos);const frac=pos-i0;
    return st.ring[i0]*(1-frac)+st.ring[(i0+1)%size]*frac;
  }
  process(inputs,outputs,parameters){
    const input=inputs[0];const output=outputs[0];
    if(!input||!input.length){return true;}
    const frames=input[0].length;const sr=sampleRate;
    const names=this.paramNames;
    if(!this.smooth){this.smooth={};for(const n of names)this.smooth[n]=parameters[n][0];}
    const kSmooth=1-Math.exp(-1/(sr*0.005));
    // coefficients d'enveloppe constants ou par bloc : aucun exp() ni
    // allocation dans la boucle échantillon (thread audio, téléphone)
    const aEnvGate=Math.exp(-1/(sr*0.001));const rEnvGate=Math.exp(-1/(sr*0.05));
    const rDenoise=Math.exp(-1/(sr*0.08));
    const kGainHigh=1-Math.exp(-1/(sr*0.003));
    const p0=this.smooth;
    const aDeess=Math.exp(-1/(sr*(clamp(p0.attack,0.05,50)/1000)));
    const rDeess=Math.exp(-1/(sr*(clamp(p0.release,5,1000)/1000)));
    const in0=input[0];const in1=input.length>1?input[1]:input[0];
    for(let i=0;i<frames;i++){
      const p=this.smooth;
      for(const n of names){const arr=parameters[n];const target=arr.length>1?arr[i]:arr[0];p[n]+=(target-p[n])*kSmooth;}
      const raw0=in0[i];const raw1=in1[i];
      const x0=Number.isFinite(raw0)?raw0:0;
      const x1=Number.isFinite(raw1)?raw1:0;
      let y0=0;let y1=0;
      if(this.pluginId==='gate'){
        const threshold=dbToGain(clamp(p.threshold,-80,0));const floor=dbToGain(-clamp(p.range,0,60));
        const det=Math.max(Math.abs(x0),Math.abs(x1));
        this.env=det>this.env?aEnvGate*this.env+(1-aEnvGate)*det:rEnvGate*this.env+(1-rEnvGate)*det;
        const holdSamples=Math.round(clamp(p.hold,0,500)/1000*sr);
        if(!this.open&&this.env>=threshold){this.open=true;this.holdLeft=holdSamples;}
        else if(this.open){
          if(this.env>=threshold*dbToGain(-3))this.holdLeft=holdSamples;
          else if(this.holdLeft>0)this.holdLeft--;else this.open=false;
        }
        const target=this.open?1:floor;
        const tau=(target>this.gain?clamp(p.attack,0.05,100):clamp(p.release,5,2000))/1000;
        this.gain+=(target-this.gain)*(1-Math.exp(-1/(sr*tau)));
        const st0=this.ch[0];const d0=st0.delay[st0.pos];st0.delay[st0.pos]=x0;st0.pos=(st0.pos+1)%128;y0=d0*this.gain;
        const st1=this.ch[1];const d1=st1.delay[st1.pos];st1.delay[st1.pos]=x1;st1.pos=(st1.pos+1)%128;y1=d1*this.gain;
      }else if(this.pluginId==='deesser'){
        const freq=clamp(p.freq,2000,14000);
        if(Math.abs(freq-this.lastFreq)>1){for(const st of this.ch)st.lp.set('lowpass',freq,0.707);this.lastFreq=freq;}
        const low0=this.ch[0].lp.process(x0);const high0=x0-low0;
        const low1=this.ch[1].lp.process(x1);const high1=x1-low1;
        const det=Math.max(Math.abs(high0),Math.abs(high1));
        this.env=det>this.env?aDeess*this.env+(1-aDeess)*det:rDeess*this.env+(1-rDeess)*det;
        const overDb=gainToDb(this.env)-clamp(p.threshold,-60,0);
        const target=dbToGain(-clamp(overDb*0.9,0,clamp(p.range,0,18)));
        this.gainHigh+=(target-this.gainHigh)*kGainHigh;
        y0=low0+high0*this.gainHigh;
        y1=low1+high1*this.gainHigh;
      }else if(this.pluginId==='restoration'){
        const declick=clamp(p.declick,0,1);const dehum=clamp(p.dehum,0,1);const denoise=clamp(p.denoise,0,1);
        const hum=p.humFreq>=55?60:50;
        if(hum!==this.lastHum){for(const st of this.ch)st.notches.forEach((n,idx)=>n.set('notch',hum*(idx+1),18));this.lastHum=hum;}
        y0=this.restoreSample(this.ch[0],x0,declick,dehum,denoise,rDenoise);
        y1=this.restoreSample(this.ch[1],x1,declick,dehum,denoise,rDenoise);
      }else{ // pitch-formant
        const semis=clamp(p.semitones,-24,24)+clamp(p.cents,-100,100)/100;
        const ratio=Math.pow(2,semis/12);const window=2048;
        this.phase+=(1-ratio)/window;this.phase-=Math.floor(this.phase);
        const formant=clamp(p.formant,-12,12);
        if(Math.abs(formant-this.lastFormant)>0.05){
          const scale=Math.pow(2,formant/12);const gainDb=clamp(formant*0.7,-8,8);
          for(const st of this.ch){st.formantA.set('peaking',800*scale,1.1,gainDb);st.formantB.set('peaking',2400*scale,1.1,gainDb*0.7);}
          this.lastFormant=formant;
        }
        const mix=clamp(p.mix,0,1);const outGain=dbToGain(clamp(p.output,-24,12));
        y0=this.pitchSample(this.ch[0],x0,formant,mix,outGain,window);
        y1=this.pitchSample(this.ch[1],x1,formant,mix,outGain,window);
      }
      if(output.length>0)output[0][i]=y0;
      if(output.length>1)output[1][i]=y1;
      for(let c=2;c<output.length;c++)output[c][i]=y1;
    }
    return true;
  }
}
registerProcessor('crew-insert',CrewInsert);
`;

const readyContexts = new WeakSet<BaseAudioContext>();
const pendingContexts = new WeakMap<BaseAudioContext, Promise<boolean>>();

export function insertWorkletReady(ctx: BaseAudioContext): boolean {
  return readyContexts.has(ctx);
}

/** Charge le processeur une fois par contexte ; false = repli sec documenté. */
export function ensureInsertWorklet(ctx: BaseAudioContext): Promise<boolean> {
  if (readyContexts.has(ctx)) return Promise.resolve(true);
  const pending = pendingContexts.get(ctx);
  if (pending) return pending;
  const promise = (async () => {
    try {
      if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') return false;
      const url = URL.createObjectURL(new Blob([PROCESSOR_SOURCE], { type: 'application/javascript' }));
      try {
        await ctx.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      readyContexts.add(ctx);
      return true;
    } catch {
      return false;
    } finally {
      pendingContexts.delete(ctx);
    }
  })();
  pendingContexts.set(ctx, promise);
  return promise;
}

export function createInsertNode(ctx: BaseAudioContext, pluginId: InsertPluginId): AudioWorkletNode {
  return new AudioWorkletNode(ctx, 'crew-insert', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: { pluginId },
  });
}
