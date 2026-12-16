import {describe,it,expect} from 'vitest';
import {karplusStrong,membraneDrum,airColumn,selectMultisample,humanizeNotes,impulseResponse,convolve,neuralDsp,chooseRenderEngine,audioQc,realismScore} from './realisticAudio';
import {validateCloudJob,buildCloudJob,quotaDecision,exportNotebookJob} from './cloudMusic';
import {planModelInstall,recommendModels,benchmarkDevice,MODEL_CATALOG,detectWebCaps} from './modelRuntime';
import {simulateCluster,scheduleTasks,failoverPlan,pipelineSplitPlan,validatePairingCode,pairingPayload} from './crewMesh';
import {routeBrainV3,learnRealismAB,realismPreference,modelMemory,planClusterWork} from './brainV3';

describe('Realistic Audio Engine',()=>{
  it('modélisation physique produit de l’audio non silencieux',()=>{
    for(const buf of [karplusStrong(220,0.3),membraneDrum(60,0.3),airColumn(440,0.3)]){
      expect(buf.length).toBeGreaterThan(1000);
      expect(Math.max(...Array.from(buf.slice(0,2000)).map(Math.abs))).toBeGreaterThan(0.01);
    }
  });
  it('multisample round-robin et licence commerciale',()=>{
    const zones=[0,1].map(rr=>({id:`z${rr}`,instrument:'piano' as const,rootNote:60,lowNote:55,highNote:65,velocityLow:0,velocityHigh:127,roundRobin:rr,articulation:'sustain',license:'CC0',commercial:true,source:'test'}));
    expect(selectMultisample(zones,60,90,'sustain',0)?.roundRobin).toBe(1);
    expect(selectMultisample(zones.map(z=>({...z,commercial:false})),60,90)).toBeNull();
  });
  it('humanisation, convolution, neural DSP et QC',()=>{
    const notes=humanizeNotes([{note:60,startBeat:0,durationBeats:1,velocity:90}],0.5,3);
    expect(notes[0]!.velocity).toBeGreaterThanOrEqual(1);
    const wet=convolve(karplusStrong(196,0.2),impulseResponse(0.2),0.3);
    expect(audioQc(wet).peak).toBeGreaterThan(0);
    expect(audioQc(neuralDsp(karplusStrong(110,0.2))).verdict).toBeDefined();
    expect(realismScore({engine:'multisample',roundRobinLayers:4,velocityLayers:4,articulations:2,humanization:0.5,convolution:true,qcOk:true})).toBeGreaterThan(80);
  });
  it('choix moteur hybride',()=>{
    expect(chooseRenderEngine('piano',{hasLicensedMultisamples:true}).engine).toBe('multisample');
    expect(chooseRenderEngine('guitare').engine).toBe('physical-model');
    expect(chooseRenderEngine('texture',{cloudAllowed:true,quality:'max'}).engine).toBe('cloud-audio');
  });
});
describe('Cloud musique gratuit honnête',()=>{
  it('MusicGen bloqué en commercial, paroles bloquées',()=>{
    expect(validateCloudJob({providerId:'musicgen',prompt:'trap instrumental',durationSec:30,commercial:true}).ok).toBe(false);
    expect(validateCloudJob({providerId:'ace-step-15',prompt:'avec paroles chantées',durationSec:30,commercial:true}).ok).toBe(false);
    expect(buildCloudJob({providerId:'ace-step-15',prompt:'drill instrumental mélancolique',durationSec:60,commercial:true,endpoint:'http://pc:8000'}).job?.rightsLedgerEntry).toBeDefined();
  });
  it('quota et export notebook sans automatisation abusive',()=>{
    expect(quotaDecision({providerId:'x',used:10,limit:10}).allowed).toBe(false);
    expect(exportNotebookJob({providerId:'colab-kaggle',prompt:'cloud instrumental',durationSec:30,commercial:false}).instructions.join(' ')).toMatch(/manuellement/);
  });
});
describe('CrewModel Runtime',()=>{
  it('installation opt-in licence/hash/RAM',()=>{
    const caps={platform:'android' as const,ramGb:12,freeStorageGb:700,webGpu:false,wasm:true,npu:true};
    const m=MODEL_CATALOG.find(x=>x.id==='llm-litert-1b')!;
    expect(planModelInstall(m,caps).ok).toBe(false);
    // Sans pont natif sondé prêt, aucun modèle LiteRT n'est installable/chargeable.
    expect(planModelInstall(m,caps,{explicitConsent:true,licenseShown:true,hash:'a'.repeat(64)}).ok).toBe(false);
    expect(planModelInstall(m,{...caps,nativeBridgeReady:true},{explicitConsent:true,licenseShown:true,hash:'a'.repeat(64)}).ok).toBe(true);
    const mg=MODEL_CATALOG.find(x=>x.id==='musicgen-small')!;
    expect(planModelInstall(mg,caps,{explicitConsent:true,licenseShown:true,hash:'a'.repeat(64),commercialRelease:true}).ok).toBe(false);
  });
  it('recommandations et benchmark réel borné',()=>{
    expect(recommendModels(detectWebCaps()).length).toBeGreaterThan(3);
    expect(benchmarkDevice(2000).opsPerSecond).toBeGreaterThan(0);
  });
});
describe('CrewMesh cluster',()=>{
  it('simulation PC + Android, batterie faible exclue des lourdes',()=>{
    const sim=simulateCluster();
    expect(sim.schedule.assignments.length).toBeGreaterThanOrEqual(4);
    expect(sim.schedule.assignments.find(a=>a.taskId==='emb-1')?.nodeId).toBe('xiaomi');
    expect(validatePairingCode('123456')).toBe(true);
    expect(pairingPayload('pc','123456').qrText).toContain('crewmesh://');
  });
  it('failover et pipeline split',()=>{
    const sim=simulateCluster();
    const fo=failoverPlan(sim.nodes,'xiaomi',sim.tasks);
    expect(fo.retriedTasks[0]!.attempts).toBe(1);
    const split=pipelineSplitPlan(sim.nodes,24);
    expect(split.stages.reduce((s,x)=>s+x.layers,0)).toBe(24);
    expect(scheduleTasks(sim.nodes,[]).parallelism).toBe(0);
  });
});
describe('THE Brain v3',()=>{
  it('routage organes, sensible bloque cloud',()=>{
    const sim=simulateCluster();
    const r=routeBrainV3({instrument:'piano',commercial:true,sensitive:false,quality:'max',clusterNodes:sim.nodes,cloudAllowed:true,cloudProviderId:'ace-step-15',hasLicensedMultisamples:true});
    expect(r.primary!.score).toBeGreaterThan(70);
    const s=routeBrainV3({instrument:'texture',commercial:true,sensitive:true,quality:'max',cloudAllowed:true,cloudProviderId:'ace-step-15'});
    expect(s.ranked.find(x=>x.organ==='cloud-musique')?.score).toBe(0);
  });
  it('apprentissage A/B réalisme et mémoire modèles',()=>{
    let h=learnRealismAB([],{engineA:'multisample',engineB:'physical-model',winner:'A',context:'piano'});
    h=learnRealismAB(h,{engineA:'multisample',engineB:'physical-model',winner:'A',context:'piano'});
    expect(realismPreference(h,'piano')[0]!.engine).toBe('multisample');
    expect(modelMemory().cloudProviders.length).toBeGreaterThan(5);
    expect(planClusterWork(simulateCluster().nodes,4).assignments.length).toBeGreaterThan(3);
  });
});
