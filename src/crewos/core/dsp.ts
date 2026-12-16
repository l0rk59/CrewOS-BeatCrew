/** Audio Excellence — DSP pur testable, sans prétention de mastering certifié. */
export function polyBlep(t:number,dt:number){if(t<dt){const x=t/dt;return 2*x-x*x-1;}if(t>1-dt){const x=(t-1)/dt;return x*x+2*x+1;}return 0;}
export function renderOscillator(kind:'saw'|'square'|'sine',freq:number,seconds:number,sampleRate=44100,antiAliased=true){
  const n=Math.floor(seconds*sampleRate),out=new Float32Array(n);let phase=0;const dt=freq/sampleRate;
  for(let i=0;i<n;i++){let v:number;
    if(kind==='sine')v=Math.sin(2*Math.PI*phase);
    else if(kind==='saw'){v=2*phase-1;if(antiAliased)v-=polyBlep(phase,dt);}
    else{v=phase<0.5?1:-1;if(antiAliased){v+=polyBlep(phase,dt);v-=polyBlep((phase+0.5)%1,dt);}}
    out[i]=v*0.7;phase=(phase+dt)%1;}
  return out;
}
export function dcBlock(input:Float32Array,coef=0.995){const out=new Float32Array(input.length);let x1=0,y1=0;
  for(let i=0;i<input.length;i++){const x=input[i]!;const y=x-x1+coef*y1;out[i]=y;x1=x;y1=y;}return out;}
export function softClip(input:Float32Array,drive=2,oversample=2){
  const os=Math.max(1,oversample),out=new Float32Array(input.length);let prev=input[0]??0;
  for(let i=0;i<input.length;i++){let acc=0;const cur=input[i]!;
    for(let k=0;k<os;k++){const x=prev+(cur-prev)*((k+1)/os);acc+=Math.tanh(x*drive)/Math.tanh(drive);}
    out[i]=Math.max(-1,Math.min(1,acc/os));prev=cur;}
  return out;
}
export function truePeakApprox(input:Float32Array){
  let peak=0;for(let i=0;i<input.length;i++){peak=Math.max(peak,Math.abs(input[i]!));
    if(i>0){const mid=(input[i-1]!+input[i]!)/2;peak=Math.max(peak,Math.abs(mid)*1.02);}}
  return peak;
}
export function gainStage(input:Float32Array,targetPeak=0.89){const p=truePeakApprox(input);const g=p>targetPeak?targetPeak/p:1;
  return{output:Float32Array.from(input,x=>x*g),gainDb:20*Math.log10(g||1)};}
export function ditherQuantize(input:Float32Array,bits:16|24=24,seed=7){
  const levels=Math.pow(2,bits-1);let x=seed;const rnd=()=>{x=(x*1103515245+12345)%2147483648;return x/2147483648;};
  return Float32Array.from(input,v=>Math.round((v+(rnd()-rnd())/levels)*levels)/levels);
}
export function spectralEnergy(input:Float32Array,freq:number,sampleRate=44100){
  let re=0,im=0;const n=Math.min(input.length,8192);
  for(let i=0;i<n;i++){const a=2*Math.PI*freq*i/sampleRate;re+=input[i]!*Math.cos(a);im-=input[i]!*Math.sin(a);}
  return Math.sqrt(re*re+im*im)/Math.max(1,n);
}
export function aliasingScore(freq=6000,sampleRate=44100){
  const naive=renderOscillator('saw',freq,0.2,sampleRate,false),aa=renderOscillator('saw',freq,0.2,sampleRate,true);
  const aliasFreq=sampleRate-freq*7; // composante repliée indicative
  return{naive:spectralEnergy(naive,aliasFreq,sampleRate),antiAliased:spectralEnergy(aa,aliasFreq,sampleRate)};
}
export function audioSelfTest(){
  const saw=renderOscillator('saw',110,0.25),clean=dcBlock(softClip(saw,1.6,2)),staged=gainStage(clean);
  const alias=aliasingScore();
  return{truePeak:truePeakApprox(staged.output),gainDb:staged.gainDb,aliasNaive:alias.naive,aliasAntiAliased:alias.antiAliased,
    dc:Math.abs(clean.reduce((a,b)=>a+b,0)/clean.length),qualityModes:['Éco','Studio','Ultra']};
}
