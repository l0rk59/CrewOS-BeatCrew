/** Logiques pures phases 2–4 : métriques, groove, droits, MIDI, accords, etc. */
export interface AudioMetrics { durationSec:number; rmsDb:number; peakDb:number; crestDb:number; correlation:number; bands:{low:number;mid:number;high:number}; }
const db=(v:number)=>v<=0?-60:Math.max(-60,20*Math.log10(v));
export function computeAudioMetrics(channels:Float32Array[],sampleRate:number):AudioMetrics{
 const len=channels[0]?.length??0; let sum=0,peak=0,n=0,xy=0,xx=0,yy=0;
 const step=Math.max(1,Math.floor(len/200000));for(let i=0;i<len;i+=step){const a=channels[0]?.[i]??0,b=channels[1]?.[i]??a;sum+=a*a;peak=Math.max(peak,Math.abs(a),Math.abs(b));n++;xy+=a*b;xx+=a*a;yy+=b*b;}
 const rms=Math.sqrt(sum/Math.max(1,n));
 // Bandes approximatives par différences successives (proxy spectral, étiqueté approx.)
 let low=0,mid=0,high=0; const ch=channels[0]??new Float32Array();
 for(let i=1;i<ch.length;i+=Math.max(1,Math.floor(ch.length/100000))){const d=Math.abs(ch[i]!-ch[i-1]!);high+=d*d;mid+=Math.abs(ch[i]!)*d;low+=ch[i]!*ch[i]!;}
 const tot=low+mid+high||1;
 return {durationSec:sampleRate?len/sampleRate:0,rmsDb:db(rms),peakDb:db(peak),crestDb:db(peak)-db(rms),correlation:xx&&yy?xy/Math.sqrt(xx*yy):1,bands:{low:low/tot,mid:mid/tot,high:high/tot}};
}
export function estimateSwing(steps:boolean[]):number{const odd=steps.filter((v,i)=>v&&i%2===1).length,even=steps.filter((v,i)=>v&&i%2===0).length;return even+odd?Math.round(50+25*odd/(even+odd)):50;}
export function validateSplits(splits:{name:string;percent:number}[]):{ok:boolean;total:number;error?:string}{
 const total=splits.reduce((a,s)=>a+(Number(s.percent)||0),0);
 if(splits.some(s=>!s.name.trim()||s.percent<0||s.percent>100))return{ok:false,total,error:'Nom et pourcentage 0–100 requis.'};
 return Math.abs(total-100)<0.01?{ok:true,total}:{ok:false,total,error:`Total ${total}% ≠ 100%.`};
}
export function makeSlices(duration:number,count:number){const n=Math.max(1,Math.min(64,count));return Array.from({length:n},(_,i)=>({index:i,start:duration*i/n,end:duration*(i+1)/n,pitch:0,reverse:false}));}
export const NOTE_NAMES=['Do','Do#','Ré','Ré#','Mi','Fa','Fa#','Sol','Sol#','La','La#','Si'];
export function progression(root=9,mode:'mineur'|'majeur'='mineur'){const deg=mode==='mineur'?[0,8,3,10]:[0,7,9,5];const qual=mode==='mineur'?['m','','','']:['','','m',''];return deg.map((d,i)=>{const r=(root+d)%12;const third=qual[i]==='m'?3:4;return{name:`${NOTE_NAMES[r]}${qual[i]}`,root:r,notes:[60+r,60+r+third,67+r]};});}
export function melodyVariation(seed:number[],transpose=0){return seed.map((n,i)=>n+transpose+(i%4===3?2:0));}
export interface MidiNote{note:number;start:number;duration:number;velocity:number;channel?:number}
const vlq=(v:number)=>{const b=[v&127];v>>=7;while(v){b.unshift((v&127)|128);v>>=7;}return b;};
export function encodeMidi(notes:MidiNote[],bpm=120):Uint8Array{
 const ppq=480,events:{tick:number;bytes:number[]}[]=[];
 for(const n of notes){const ch=n.channel??0;events.push({tick:Math.round(n.start*ppq),bytes:[0x90|ch,n.note&127,Math.max(1,Math.min(127,n.velocity))]});events.push({tick:Math.round((n.start+n.duration)*ppq),bytes:[0x80|ch,n.note&127,0]});}
 events.sort((a,b)=>a.tick-b.tick);const track:number[]=[];let last=0;const tempo=Math.round(60000000/bpm);
 track.push(0,0xff,0x51,3,(tempo>>16)&255,(tempo>>8)&255,tempo&255);
 for(const e of events){track.push(...vlq(e.tick-last),...e.bytes);last=e.tick;}
 track.push(0,0xff,0x2f,0);
 const u32=(v:number)=>[(v>>>24)&255,(v>>>16)&255,(v>>>8)&255,v&255];const u16=(v:number)=>[(v>>8)&255,v&255];
 return new Uint8Array([...[77,84,104,100],...u32(6),...u16(0),...u16(1),...u16(ppq),...[77,84,114,107],...u32(track.length),...track]);
}
export function humanize(notes:MidiNote[],amount=0.03,seed=7){let x=seed;return notes.map(n=>{x=(x*1103515245+12345)%2147483648;const r=x/2147483648-0.5;return{...n,start:Math.max(0,n.start+r*amount),velocity:Math.max(1,Math.min(127,n.velocity+Math.round(r*18)))}});}
export function battleWinner(a:number,b:number){return a===b?'égalité':a>b?'A':'B';}
export function hearingRisk(minutes:number,levelDbApprox:number){const dose=minutes*Math.pow(2,(levelDbApprox-85)/3);return{dose:Math.round(dose),advice:dose>240?'Pause longue recommandée':dose>120?'Pause recommandée':'Continuer avec pauses régulières',warning:'Estimation non calibrée, pas un avis médical.'};}
export function snapshotDiff(a:Record<string,unknown>,b:Record<string,unknown>){const keys=new Set([...Object.keys(a),...Object.keys(b)]);return[...keys].map(k=>({key:k,before:Array.isArray(a[k])?(a[k] as unknown[]).length:0,after:Array.isArray(b[k])?(b[k] as unknown[]).length:0})).filter(x=>x.before!==x.after);}
export function randomPatch(seed:number){let x=seed;const rnd=()=>{x=(x*1103515245+12345)%2147483648;return x/2147483648;};return{wave:['sine','triangle','sawtooth','square'][Math.floor(rnd()*4)],cutoff:Math.round(200+rnd()*6000),resonance:Math.round(rnd()*100)/10,attack:Math.round(rnd()*100)/100,release:Math.round(rnd()*200)/100,detune:Math.round(rnd()*50-25)};}
export function referenceSections(duration:number){const names=['Intro','Couplet','Montée','Refrain','Break','Refrain final','Outro'];return names.map((name,i)=>({name,start:Math.round(duration*i/names.length),end:Math.round(duration*(i+1)/names.length),energy:[2,5,7,9,4,10,2][i]!}));}
export function duplicateKey(name:string,size:number,duration:number){return `${name.toLowerCase().replace(/\.[^.]+$/,'').replace(/\W+/g,'')}|${size}|${duration.toFixed(2)}`;}
export function arrangementEnergy(sections:{energy:number}[]){return sections.length?sections.reduce((a,s)=>a+s.energy,0)/sections.length:0;}
// Base64 par morceaux : String.fromCharCode(...u) explose la pile sur un
// backup complet (audio embarqué, plusieurs Mo).
const b64Chunked=(u:Uint8Array)=>{let bin='';for(let i=0;i<u.length;i+=0x8000)bin+=String.fromCharCode(...u.subarray(i,i+0x8000));return btoa(bin);};
/**
 * Chiffrement de backup par passphrase (AES-256-GCM, clé PBKDF2).
 * - v2 (écriture actuelle) : PBKDF2-HMAC-SHA-256, 600 000 itérations
 *   (recommandation OWASP), paramètres KDF explicites et versionnés dans
 *   l'enveloppe pour pouvoir les renforcer sans casser les anciens fichiers.
 * - v1 (lecture seule) : 120 000 itérations implicites, anciens exports.
 * À la lecture, les itérations déclarées sont bornées : un fichier piégé
 * annonçant des milliards d'itérations ne doit pas geler l'app (DoS).
 */
export const BACKUP_KDF_ITERATIONS_V2 = 600000;
const BACKUP_KDF_ITERATIONS_V1 = 120000;
const BACKUP_KDF_MAX_ITERATIONS = 2000000;
const b64DecodeStrict=(s:string):Uint8Array<ArrayBuffer>=>{
 if(!/^[A-Za-z0-9+/]*={0,2}$/.test(s)||s.length%4!==0)throw new Error('Enveloppe chiffrée corrompue (base64).');
 try{return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}catch{throw new Error('Enveloppe chiffrée corrompue (base64).');}
};
async function deriveBackupKey(passphrase:string,salt:Uint8Array<ArrayBuffer>,iterations:number,usage:'encrypt'|'decrypt'):Promise<CryptoKey>{
 const base=await crypto.subtle.importKey('raw',new TextEncoder().encode(passphrase),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,[usage]);
}
export async function encryptText(plain:string,passphrase:string):Promise<string>{
 if(passphrase.length<8)throw new Error('Passphrase trop courte : 8 caractères minimum pour un backup chiffré.');
 const enc=new TextEncoder(),salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
 const key=await deriveBackupKey(passphrase,salt,BACKUP_KDF_ITERATIONS_V2,'encrypt');
 const cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,enc.encode(plain)));
 return JSON.stringify({format:'crewos-encrypted',version:2,kdf:{name:'PBKDF2',hash:'SHA-256',iterations:BACKUP_KDF_ITERATIONS_V2},salt:b64Chunked(salt),iv:b64Chunked(iv),cipher:b64Chunked(cipher)});
}
export async function decryptText(payload:string,passphrase:string):Promise<string>{
 let o:{format?:unknown;version?:unknown;kdf?:{name?:unknown;hash?:unknown;iterations?:unknown};salt?:unknown;iv?:unknown;cipher?:unknown};
 try{o=JSON.parse(payload) as typeof o;}catch{throw new Error('Fichier chiffré illisible : JSON invalide.');}
 if(o.format!=='crewos-encrypted'||(o.version!==1&&o.version!==2)||typeof o.salt!=='string'||typeof o.iv!=='string'||typeof o.cipher!=='string')
  throw new Error('Format chiffré inconnu : restauration refusée.');
 let iterations=BACKUP_KDF_ITERATIONS_V1;
 if(o.version===2){
  const declared=o.kdf?.iterations;
  if(o.kdf?.name!=='PBKDF2'||o.kdf?.hash!=='SHA-256'||typeof declared!=='number'||!Number.isInteger(declared)
   ||declared<BACKUP_KDF_ITERATIONS_V1||declared>BACKUP_KDF_MAX_ITERATIONS)
   throw new Error('Paramètres KDF du backup chiffré invalides ou hors bornes : restauration refusée.');
  iterations=declared;
 }
 const salt=b64DecodeStrict(o.salt),iv=b64DecodeStrict(o.iv),cipher=b64DecodeStrict(o.cipher);
 if(salt.length!==16||iv.length!==12||cipher.length===0)throw new Error('Enveloppe chiffrée corrompue (salt/IV/cipher).');
 const key=await deriveBackupKey(passphrase,salt,iterations,'decrypt');
 try{
  return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv},key,cipher));
 }catch{
  throw new Error('Déchiffrement impossible : passphrase incorrecte ou fichier altéré.');
 }
}
