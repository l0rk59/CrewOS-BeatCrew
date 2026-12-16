import {describe,it,expect} from 'vitest';
import {onboardingProgress,modelLifecyclePlan,modelRemovalPlan,verifyModelHash,validateKeyRef,usageSummary,
 enqueueJob,nextJob,transitionJob,offlinePlan,dedupePlan,cleanupPlan,storageQuotas,rightsEntryCheck,
 exportPackManifest,SnapshotStack,effectLockGuard,accessibilityCheck,redactDiagnostics,backupManifest,
 restoreCheck,migrationPlan,updateRollbackPlan,searchHelp,COMPLETENESS_MATRIX} from './completeness';

describe('Audit complétude transversal',()=>{
  it('onboarding progression',()=>{
    const p=onboardingProgress(['bienvenue','appareils']);
    expect(p.percent).toBe(25);expect(p.next?.id).toBe('gout');
  });
  it('cycle de vie modèles',()=>{
    const latest={id:'m',version:'1.1.0',sizeGb:1,hash:'abcdef0123456789',license:'MIT'};
    expect(modelLifecyclePlan(null,latest,{explicitConsent:true,freeStorageGb:10}).action).toBe('installer');
    expect(modelLifecyclePlan({id:'m',version:'1.0.0',sizeGb:1,hash:'x',license:'MIT',installedAt:''},latest,{explicitConsent:true,freeStorageGb:10}).action).toBe('mettre-a-jour');
    expect(modelRemovalPlan({id:'m',version:'1',sizeGb:2,hash:'x',license:'MIT',installedAt:''},{inUse:true}).allowed).toBe(false);
    expect(verifyModelHash('abcdef0123456789','abcdef0123456789').ok).toBe(true);
    expect(verifyModelHash('abcdef0123456789','autre').ok).toBe(false);
  });
  it('clés sécurisées et quotas/coûts',()=>{
    expect(validateKeyRef('keyref://elevenlabs/music').ok).toBe(true);
    expect(validateKeyRef('sk-1234567890abcdefghij').ok).toBe(false);
    const u=usageSummary([{provider:'cloud',units:10,unitCostEur:0.01,at:''}],0);
    expect(u.totalEur).toBeCloseTo(0.1);expect(u.policy).toMatch(/0 €/);
  });
  it('file jobs priorités annulation reprise offline',()=>{
    let q=enqueueJob([],{id:'a',kind:'cloud',priority:1,status:'en-attente',attempts:0,needsNetwork:true}).queue;
    q=enqueueJob(q,{id:'b',kind:'local',priority:9,status:'en-attente',attempts:0}).queue;
    expect(enqueueJob(q,{id:'a',kind:'cloud',priority:1,status:'en-attente',attempts:0}).added).toBe(false);
    expect(nextJob(q,false)?.id).toBe('b');
    q=transitionJob(q,'b','annuler');expect(q.find(j=>j.id==='b')?.status).toBe('annule');
    q=transitionJob(q,'a','pause-offline');expect(offlinePlan(false).deferred.length).toBeGreaterThan(0);
    q=transitionJob(q,'a','reprendre');expect(q.find(j=>j.id==='a')?.attempts).toBe(1);
  });
  it('stockage dédup nettoyage quotas',()=>{
    const files=[{id:'1',hash:'h',sizeGb:2,tier:'froid' as const,lastUsedDays:300},
      {id:'2',hash:'h',sizeGb:2,tier:'froid' as const,lastUsedDays:300},
      {id:'3',hash:'x',sizeGb:5,tier:'froid' as const,protected:true,lastUsedDays:400}];
    expect(dedupePlan(files).reclaimGb).toBe(2);
    expect(cleanupPlan(files,50).alert).toMatch(/garde/);
    expect(storageQuotas(1000).gardeLibreGb).toBe(100);
  });
  it('droits, exports, undo, verrous effets',()=>{
    expect(rightsEntryCheck({title:'x',source:'y',license:'CC-BY-NC',commercial:true}).ok).toBe(false);
    expect(rightsEntryCheck({title:'x',source:'y',license:'CC0',commercial:true}).ok).toBe(true);
    expect(exportPackManifest('Projet').files.join(' ')).toMatch(/stems/);
    const s=new SnapshotStack({v:1});s.push({v:2});expect(s.undo().v).toBe(1);expect(s.redo().v).toBe(2);
    expect(effectLockGuard(['reverb.mix'],['reverb.mix','delay.mix']).blocked).toEqual(['reverb.mix']);
  });
  it('accessibilité, diagnostics expurgés, backup/migration/rollback, aide',()=>{
    expect(accessibilityCheck({fontScale:1.1,contrast:'eleve',reduceMotion:true,touchTargetsPx:48}).ok).toBe(true);
    const red=redactDiagnostics('key sk-1234567890abcdefghij mail a@b.fr /home/lorenzo/x');
    expect(red).not.toMatch(/sk-|a@b|lorenzo/);
    const m=backupManifest('{"a":1}','0.1.0');
    expect(restoreCheck(m,'{"a":1}').ok).toBe(true);
    expect(migrationPlan(1,3).steps.length).toBe(2);
    expect(updateRollbackPlan('1','2').neverForce).toBe(true);
    expect(searchHelp('cluster').length).toBeGreaterThan(0);
  });
  it('matrice couvre phases 1-7 et transversal',()=>{
    const text=COMPLETENESS_MATRIX.map(r=>r.feature).join(' ');
    for(const k of ['Phase 1','Phase 2','Phase 3','Phase 4','Phase 5','Phase 6','Phase 7','Spotify','CrewLink','Packaging','Accessibilité','Onboarding'])
      expect(text).toContain(k);
    expect(COMPLETENESS_MATRIX.length).toBeGreaterThanOrEqual(28);
  });
});
