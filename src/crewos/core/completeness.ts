// Audit de complétude CrewOS — fonctions transversales : onboarding, cycle de
// vie modèles, clés, quotas, file de jobs, offline, stockage, droits, exports,
// presets/undo, accessibilité, diagnostics expurgés, backup/migrations/rollback, aide FR.
export const ONBOARDING_STEPS=[
 {id:'bienvenue',title:'Bienvenue',detail:'CrewOS + BeatCrew, local-first, aucun compte obligatoire.'},
 {id:'appareils',title:'Appareils',detail:'PC, Xiaomi 15T Pro 1 To, cluster CrewMesh optionnel.'},
 {id:'gout',title:'Goût musical',detail:'Spotify TasteBridge optionnel ou seed rap français corrigeable.'},
 {id:'autonomie',title:'Autonomie',detail:'Manuel / Assisté / Autonome créatif / Autonome studio, garde-fous sensibles.'},
 {id:'effets',title:'Effets',detail:'Auto/Assisté/Manuel, verrous prioritaires, A/B.'},
 {id:'modeles',title:'Modèles',detail:'Intégré par défaut; téléchargements opt-in licence/hash/taille/RAM.'},
 {id:'cloud',title:'Cloud gratuit',detail:'Quotas et licences honnêtes, clés personnelles sécurisées.'},
 {id:'backup',title:'Sauvegarde',detail:'Snapshot, export bundle, restauration et rollback.'},
] as const;
export function onboardingProgress(done:string[]){
  const valid=ONBOARDING_STEPS.filter(s=>done.includes(s.id));
  return{done:valid.length,total:ONBOARDING_STEPS.length,percent:Math.round(valid.length/ONBOARDING_STEPS.length*100),
    next:ONBOARDING_STEPS.find(s=>!done.includes(s.id))??null};
}
// --- Cycle de vie modèles ---
export interface InstalledModel{id:string;version:string;sizeGb:number;hash:string;license:string;installedAt:string}
export function compareVersions(a:string,b:string){
  const pa=a.split('.').map(Number),pb=b.split('.').map(Number);
  for(let i=0;i<3;i++){if((pa[i]??0)!==(pb[i]??0))return(pa[i]??0)-(pb[i]??0);}return 0;
}
export function modelLifecyclePlan(installed:InstalledModel|null,latest:{id:string;version:string;sizeGb:number;hash:string;license:string},
  opts:{explicitConsent?:boolean;freeStorageGb:number;ramOk?:boolean}){
  if(!installed)return{action:'installer' as const,allowed:Boolean(opts.explicitConsent)&&latest.sizeGb<=opts.freeStorageGb,
    reasons:[opts.explicitConsent?'consentement explicite':'consentement requis',`taille ${latest.sizeGb} Go`,`licence ${latest.license}`,`hash ${latest.hash.slice(0,12)}…`]};
  if(compareVersions(latest.version,installed.version)>0)return{action:'mettre-a-jour' as const,
    allowed:Boolean(opts.explicitConsent),reasons:[`${installed.version} → ${latest.version}`,'snapshot avant mise à jour','rollback vers version précédente conservé']};
  return{action:'a-jour' as const,allowed:false,reasons:['version déjà installée']};
}
export function modelRemovalPlan(m:InstalledModel,opts:{inUse?:boolean;snapshot?:boolean}={}){
  return{allowed:!opts.inUse,reasons:[opts.inUse?'modèle en cours d’utilisation':'non utilisé',
    opts.snapshot?'snapshot de restauration présent':'aucun snapshot: réinstallation opt-in nécessaire',
    `libère ${m.sizeGb} Go`],neverAutoDelete:true};
}
export function verifyModelHash(expected:string,actual:string){
  return{ok:expected.length>=16&&expected===actual,reason:expected===actual?'hash conforme':'hash différent: activation bloquée, fichier en quarantaine'};
}
// --- Clés API sécurisées : références coffre uniquement ---
export function validateKeyRef(ref:string){
  const rawSecret=/(sk-[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|xox[bap]-)/.test(ref);
  if(rawSecret)return{ok:false,reason:'Secret brut détecté: interdit hors coffre natif.'};
  if(!/^keyref:\/\/[a-z0-9-]+\/[a-z0-9-]+$/i.test(ref))return{ok:false,reason:'Format attendu keyref://fournisseur/nom (coffre natif Android/Windows).'};
  return{ok:true,reason:'Référence coffre valide; valeur jamais affichée, exportée ni loggée.'};
}
// --- Quotas / coûts ---
export interface UsageEntry{provider:string;units:number;unitCostEur:number;at:string}
export function usageSummary(entries:UsageEntry[],monthlyBudgetEur=0){
  const totalEur=entries.reduce((s,e)=>s+e.units*e.unitCostEur,0);
  const byProvider=new Map<string,number>();
  for(const e of entries)byProvider.set(e.provider,(byProvider.get(e.provider)??0)+e.units*e.unitCostEur);
  return{totalEur:+totalEur.toFixed(4),byProvider:[...byProvider].map(([provider,eur])=>({provider,eur:+eur.toFixed(4)})),
    budgetEur:monthlyBudgetEur,overBudget:monthlyBudgetEur>0&&totalEur>monthlyBudgetEur,
    policy:'Budget 0 € par défaut: seuls quotas gratuits; tout dépassement exige accord explicite.'};
}
// --- File de jobs : priorités, annulation, reprise, offline ---
export type JobStatus='en-attente'|'en-cours'|'termine'|'annule'|'echec'|'pause-offline';
export interface CrewJob{id:string;kind:string;priority:number;status:JobStatus;attempts:number;checkpoint?:string;needsNetwork?:boolean}
export function enqueueJob(queue:CrewJob[],job:CrewJob){
  if(queue.some(j=>j.id===job.id&&j.status!=='termine'))return{queue,added:false,reason:'idempotence: job déjà présent'};
  return{queue:[...queue,job].sort((a,b)=>b.priority-a.priority),added:true,reason:'ajouté'};
}
export function nextJob(queue:CrewJob[],online:boolean){
  return queue.find(j=>j.status==='en-attente'&&(!j.needsNetwork||online))??null;
}
export function transitionJob(queue:CrewJob[],id:string,action:'annuler'|'reprendre'|'echec'|'terminer'|'pause-offline'){
  return queue.map(j=>{if(j.id!==id)return j;
    if(action==='annuler')return{...j,status:'annule' as const};
    if(action==='reprendre')return{...j,status:'en-attente' as const,attempts:j.attempts+1};
    if(action==='echec')return{...j,status:j.attempts>=3?'echec' as const:'en-attente' as const,attempts:j.attempts+1,checkpoint:j.checkpoint??`ckpt-${j.id}`};
    if(action==='pause-offline')return{...j,status:'pause-offline' as const};
    return{...j,status:'termine' as const};});
}
export function offlinePlan(online:boolean){
  return{online,available:['THE Brain intégré','Realistic Audio Engine','modèles locaux installés','cluster LAN','édition/effets/exports locaux'],
    deferred:online?[]:['cloud musique','téléchargements modèles','Spotify sync','ressources gratuites'],
    policy:'Aucune perte: jobs réseau en pause-offline, reprise automatique au retour du réseau.'};
}
// --- Stockage 1 To : quotas, déduplication, nettoyage sûr ---
export interface StoredFile{id:string;hash:string;sizeGb:number;tier:'chaud'|'tiede'|'froid';protected?:boolean;lastUsedDays:number}
export function dedupePlan(files:StoredFile[]){
  const byHash=new Map<string,StoredFile[]>();
  for(const f of files)byHash.set(f.hash,[...(byHash.get(f.hash)??[]),f]);
  const duplicates=[...byHash.values()].filter(g=>g.length>1).map(g=>({hash:g[0]!.hash,keep:g[0]!.id,
    removable:g.slice(1).filter(f=>!f.protected).map(f=>f.id),
    reclaimGb:+g.slice(1).filter(f=>!f.protected).reduce((s,f)=>s+f.sizeGb,0).toFixed(3)}));
  return{duplicates,reclaimGb:+duplicates.reduce((s,d)=>s+d.reclaimGb,0).toFixed(3),policy:'Proposition seulement, jamais suppression automatique.'};
}
export function cleanupPlan(files:StoredFile[],freeGb:number,guardGb=100){
  const candidates=files.filter(f=>!f.protected&&f.tier==='froid'&&f.lastUsedDays>180)
    .sort((a,b)=>b.sizeGb-a.sizeGb);
  return{alert:freeGb<guardGb?'garde libre franchie':freeGb<guardGb*1.5?'garde libre proche':'OK',
    candidates:candidates.map(f=>f.id),reclaimGb:+candidates.reduce((s,f)=>s+f.sizeGb,0).toFixed(3),
    policy:'Archiver/compresser avant supprimer; confirmation Lorenzo requise.'};
}
export function storageQuotas(totalGb=1000){
  return{chaudGb:20,tiedeGb:180,froidGb:650,gardeLibreGb:100,margeGb:Math.max(0,totalGb-950),
    alerts:[70,85,95].map(p=>({percent:p,action:p>=95?'bloquer gros téléchargements':p>=85?'proposer nettoyage':'informer'}))};
}
// --- Provenance / droits ---
export function rightsEntryCheck(e:{title:string;source:string;license:string;commercial:boolean;attribution?:string}){
  const blockers:string[]=[];
  if(!e.license||/inconnu|unknown/i.test(e.license))blockers.push('licence inconnue');
  if(e.commercial&&/NC|non.?commercial/i.test(e.license))blockers.push('licence non commerciale');
  if(/CC BY(?!-NC)/i.test(e.license)&&!e.attribution)blockers.push('attribution CC BY manquante');
  return{ok:blockers.length===0,blockers,entry:{...e,status:blockers.length?'bloqué':'prêt RightsLedger'}};
}
// --- Exports DAW ---
export function exportPackManifest(projectTitle:string){
  return{project:projectTitle,files:['mix.wav (24 bits)','mix-32float.wav','stems/*.wav','midi/*.mid','musicxml/score.musicxml','manifest.json','rights-ledger.json','presets-effets.json'],
    guides:['FL Studio','Ableton Live','Reaper','DAW générique'],checks:['true-peak approximatif','mono/stéréo','droits vérifiés','provenance cloud/modèles']};
}
// --- Presets A/B, undo, snapshots ---
export class SnapshotStack<T>{
  private past:T[]=[];private future:T[]=[];constructor(private current:T){}
  push(next:T){this.past.push(this.current);this.current=next;this.future=[];return this.current;}
  undo(){const p=this.past.pop();if(p!==undefined){this.future.push(this.current);this.current=p;}return this.current;}
  redo(){const f=this.future.pop();if(f!==undefined){this.past.push(this.current);this.current=f;}return this.current;}
  snapshot(){return{current:this.current,undoDepth:this.past.length,redoDepth:this.future.length};}
}
export function effectLockGuard(lockedParams:string[],agentChanges:string[]){
  const blocked=agentChanges.filter(c=>lockedParams.includes(c));
  return{allowed:agentChanges.filter(c=>!lockedParams.includes(c)),blocked,
    policy:'Tout paramètre verrouillé par Lorenzo est prioritaire et jamais écrasé.'};
}
// --- Accessibilité / mobile / PC ---
export function accessibilityCheck(prefs:{fontScale:number;contrast:'normal'|'eleve';reduceMotion:boolean;touchTargetsPx:number}){
  const issues:string[]=[];
  if(prefs.fontScale<1)issues.push('taille de texte <100%');
  if(prefs.touchTargetsPx<44)issues.push('cibles tactiles <44 px');
  return{ok:issues.length===0,issues,features:['navigation clavier','lecteur d’écran (labels FR)','contraste élevé','réduction animations','gestes Xiaomi + raccourcis PC']};
}
// --- Diagnostics expurgés ---
export function redactDiagnostics(text:string){
  return text
    .replace(/(sk-[A-Za-z0-9]{12,}|AIza[0-9A-Za-z_-]{16,}|ghp_[A-Za-z0-9]{16,})/g,'[secret-expurgé]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g,'[email-expurgé]')
    .replace(/(token|api[_-]?key|password|secret)\s*[:=]\s*\S+/gi,'$1=[expurgé]')
    .replace(/([A-Za-z]:\\Users\\)[^\\]+/g,'$1[utilisateur]')
    .replace(/(\/home\/)[^/]+/g,'$1[utilisateur]');
}
// --- Backup / restauration / migrations / mises à jour ---
export function simpleChecksum(text:string){let h=5381;for(let i=0;i<text.length;i++)h=((h<<5)+h+text.charCodeAt(i))>>>0;return h.toString(16).padStart(8,'0');}
export function backupManifest(stateJson:string,appVersion:string){
  return{format:'crewos-backup-v1',appVersion,createdAt:new Date().toISOString(),checksum:simpleChecksum(stateJson),
    includes:['projets','mémoire THE Brain','goût','presets','droits','objectifs'],excludes:['clés API (coffre)','tokens Spotify','secrets cluster']};
}
export function restoreCheck(manifest:{format:string;checksum:string},stateJson:string){
  return{ok:manifest.format==='crewos-backup-v1'&&manifest.checksum===simpleChecksum(stateJson),
    policy:'Snapshot avant restauration; restauration annulable; secrets jamais restaurés depuis backup.'};
}
export function migrationPlan(fromVersion:number,toVersion:number){
  const steps:string[]=[];
  for(let v=fromVersion;v<toVersion;v++)steps.push(`migration v${v} → v${v+1} (idempotente, snapshot avant)`);
  return{steps,policy:'Migrations ascendantes testées, données anciennes préservées, rollback par snapshot.'};
}
export function updateRollbackPlan(current:string,next:string){
  return{current,next,steps:['snapshot complet','vérifier signature/hash du package','installer','smoke tests','rollback automatique si échec'],
    channels:['stable','bêta opt-in'],neverForce:true};
}
// --- Aide FR ---
export const HELP_FR=[
 {topic:'effets',title:'Effets auto, assisté, manuel',body:'Les agents proposent reverb/delay/etc. En manuel tu touches tout; verrouille un paramètre pour qu’il ne soit jamais écrasé. A/B compare agents et tes réglages.'},
 {topic:'cluster',title:'Cluster PC + téléphones',body:'Appairage par code/QR sur le même Wi-Fi. Batterie faible ou téléphone chaud = tâches lourdes refusées. Failover automatique depuis checkpoint.'},
 {topic:'modeles',title:'Modèles locaux',body:'Rien n’est téléchargé sans ton accord. Licence, taille, RAM et hash sont affichés avant. THE Brain intégré fonctionne sans modèle externe.'},
 {topic:'cloud',title:'Cloud musique gratuit',body:'Quotas limités et licences selon plan. ACE-Step MIT est l’option la plus libre; MusicGen est non commercial. Fallback local/cluster si quota atteint.'},
 {topic:'droits',title:'Droits et provenance',body:'Chaque sample, modèle et génération cloud laisse une trace RightsLedger. Licence inconnue ou non commerciale = release monétisée bloquée.'},
 {topic:'offline',title:'Hors ligne',body:'Composition, effets, modèles installés et cluster LAN continuent. Les jobs réseau attendent et reprennent automatiquement.'},
 {topic:'backup',title:'Sauvegarde et rollback',body:'Snapshot avant migration, mise à jour ou restauration. Les secrets ne sont jamais dans les backups.'},
];
export function searchHelp(query:string){
  const q=query.toLowerCase();
  return HELP_FR.filter(h=>(h.topic+' '+h.title+' '+h.body).toLowerCase().includes(q));
}
// --- Matrice de complétude (source docs/UI) ---
// CC(feature, module, flow, test, limit) — lot E marge bundle.
const CC = (feature: string, module: string, flow: string, test: string, limit: string) => ({ feature, module, flow, test, limit });
export const COMPLETENESS_MATRIX:{feature:string;module:string;flow:string;test:string;limit:string}[]=[
 CC('Onboarding', 'completeness', 'étapes → progression → prochain pas', 'completeness.test', 'UI guidée complète à valider sur appareils'),
 CC('Modèles install/update/remove/hash/licence/RAM', 'modelRuntime+completeness', 'catalogue → consentement → hash → cache 1 To', 'brainV3+completeness', 'plugins natifs à valider Xiaomi/PC'),
 CC('Clés API sécurisées', 'cloudMusic+completeness', 'keyRef coffre → job → provenance', 'completeness.test', 'coffre natif Android/Windows à brancher'),
 CC('Quotas/coûts', 'cloudMusic+completeness', 'quota → budget 0 € → fallback local', 'brainV3+completeness', 'quotas réels selon comptes Lorenzo'),
 CC('File jobs priorités/annulation/reprise/offline', 'completeness+crewMesh', 'enqueue idempotent → pause offline → reprise checkpoint', 'completeness.test', 'arrière-plan Android réel à valider'),
 CC('Cluster appairage/sécurité/batterie/thermique/failover', 'crewMesh', 'QR/code → heartbeat → scheduling → failover', 'brainV3.test simulation', 'LAN/mDNS/TLS réels à valider'),
 CC('Stockage 1 To quotas/dédup/nettoyage', 'storageIntel+completeness', 'tiers → alertes → proposition nettoyage', 'storageIntel+completeness', 'jamais suppression automatique'),
 CC('Provenance/droits/RightsLedger', 'cloudMusic+completeness', 'source → licence → blocage NC/inconnu', 'completeness.test', 'pas un avis juridique'),
 CC('Import/export DAW/MIDI/stems/WAV', 'platform+completeness', 'manifest pack → guides DAW → checks', 'platform+completeness', 'DAW réels à valider'),
 CC('Presets/A/B/undo/snapshots', 'completeness+integratedIntel', 'snapshot stack undo/redo, A/B effets', 'completeness.test', 'undo global cross-module partiel'),
 CC('Effets auto/assisté/manuel verrous', 'integratedIntel+theBrain', 'plan auto → overrides → verrous prioritaires', 'integratedIntel+theBrain', 'écoute subjective Lorenzo'),
 CC('Accessibilité/mobile/PC', 'completeness+UI', 'préférences → check cibles/contraste/texte', 'completeness.test', 'E2E lecteur écran à faire'),
 CC('Diagnostics expurgés', 'platform+completeness', 'logs → redaction secrets/emails/chemins', 'completeness.test', 'revue avant envoi toujours'),
 CC('Backup/restauration/migrations/rollback', 'completeness+workspace', 'manifest checksum → snapshot → migration idempotente', 'completeness+workspace', 'packages signés CI à produire'),
 CC('Aide FR', 'completeness', 'recherche aide intégrée', 'completeness.test', 'aide contextuelle à enrichir'),
 CC('Audio réaliste + THE Brain v3', 'realisticAudio+brainV3', 'MIDI → moteur hybride → QC → A/B apprentissage', 'brainV3.test', 'pas un enregistrement humain'),
 CC('Phase 1 Hub/SampleVault/IdeaCatcher/MindCrew/AgentHub/ReleaseDeck/EarLab/SyncBridge/Intelligence', 'apps phase 1', 'sample/idée/note → agents → release → sync CrewLink', 'workspace+connectivity', 'validation Xiaomi/PC réelle'),
 CC('Phase 2 MixCheck/GrooveDNA/FieldRecorder/RightsLedger/LivePad/StemVault/CollabRoom/BeatStore/TimeCapsule', 'PhaseModules p2', 'mix/groove/capture/droits/live/stems/collab/store/snapshot', 'phase+connectivity', 'LivePad scènes/prise réelles locales, contrôle distant à valider ; micro réel à valider, aucun paiement réel'),
 CC('Phase 3 DrumLab/ChordForge/SampleChopLab/MIDIForge/PromoClipLab/VersionBattle/PatchVault/ReferenceDNA/HearingGuard/PluginVault/JamRoom', 'PhaseModules p3', 'kit/accords/chop/MIDI/promo/A-B/patch/référence/santé/plugins/jam', 'phase+connectivity', 'PromoClip WebM selon appareil (GIF sinon), JamRoom locale ; plugins tiers non hébergés, santé non médicale'),
 CC('Phase 4 BassLab/ArrangementMap/TransitionLab/SmartSearch/ModelLab/BackupMesh/MelodyLab/TextureLab/VinylLab/RepairLab/CoverForge/MetadataForge/GenreAtlas', 'PhaseModules p4', 'basse/arrangement/transition/recherche/modèles/backup/mélodie/texture/finition/cover/metadata/genre', 'phase+integratedIntel', 'réparation audio simple, pas restauration pro'),
 CC('Phase 5 AgentOS/THE Brain/autonomie', 'agentos+theBrain+brainV3', 'objectif → plan → outils permissionnés → critique → apprentissage', 'agentos+theBrain+brainV3', 'spécialiste musical, pas LLM frontière'),
 CC('Phase 6 LAN/DAW/MIDI/natif/modèles audio/automation/collab temps réel/sync licensing/voix/live/SDK', 'platform+PhaseModules p6', 'deep links, packs DAW, MIDI Learn, automation, SDK validé', 'platform+connectivity', 'LAN/mDNS, DAW, MIDI, temps réel réels à valider'),
 CC('Phase 7 Spotify/ressources/Signature/Originality/Xiaomi Control/Career/Audience/Visual/Distributed/Bandmates/Listening/Legacy/Controller/OpenCrew', 'spotify+PhaseModules p7', 'goût → signature/agents; ressource → quarantaine → droits → vault', 'spotify+connectivity', 'OAuth personnel à valider avec son compte, similarité non juridique, simulations approximatives'),
 CC('Spotify TasteBridge', 'spotify', 'OAuth PKCE → métadonnées → goût → GenreAtlas/Signature/agents', 'spotify.test', 'aucun audio Spotify ; PKCE/pending/refresh/genres prêts, autorisation réelle avec son compte à valider'),
 CC('Free Resource Hunter', 'spotify/connectivity', 'registre → licence → quarantaine → SampleVault/PatchVault+RightsLedger', 'connectivity.test', 'licence par item à re-vérifier'),
 CC('Sync CrewLink BeatCrew', 'crewlink', 'export/import validé, secrets retirés, collections phases 1-7', 'crewlink+connectivity', 'aller-retour appareils réels à valider'),
 CC('Packaging Android/Windows', 'electron/capacitor/CI', 'APK/AAB debug/release, NSIS/portable, checksums', 'build web OK', 'aucun APK/AAB/installateur produit, signature à faire'),
 CC('Sécurité/données', 'workspace+platform+completeness', 'validation bundle, redaction, keyRef, garde-fous sensibles', 'workspace+completeness', 'audit sécurité externe non fait'),
 CC('Accessibilité', 'UI+completeness', 'labels FR, clavier, contraste, cibles tactiles', 'completeness.test', 'E2E lecteur écran réel à faire'),
];
