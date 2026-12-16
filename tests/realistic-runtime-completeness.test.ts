import { describe, expect, it } from 'vitest';
import { newProject } from '../src/core/project';
import {
  applyNeuralDsp, BUILTIN_NEURAL_DSP, chooseMultisample, compareRealismAb, convolveIr,
  freezeBounceManifest, planHybridRender, realismQc, renderMembrane, renderPluckedString,
  syntheticImpulseResponse, type MultisampleZone,
} from '../src/audio/dsp/realistic';
import {
  cloudMusicDecision, manualImportCheck, planCloudMusicJob, runCloudMusicJob,
} from '../src/integration/cloud-music';
import {
  benchmarkDevice, chooseModel, CREW_MODEL_CATALOG, nativeRuntimeRequest, planModelCache,
  type DeviceCapabilities,
} from '../src/integration/model-runtime';
import {
  defaultMeshNodes, failoverTask, makeMeshEnvelope, mergeMeshResults, parseMeshEnvelope,
  runLocalMeshWorker, scheduleMeshTasks, splitPipeline, type MeshTask,
} from '../src/integration/crewmesh';
import { routeBrainV3 } from '../src/integration/brain-v3';
import {
  backupManifest, completenessSummary, COMPLETENESS_MATRIX, diagnosticsReport,
  enqueueGenerationJob, HELP_TOPICS_FR, migrationPlan, nextOnboardingStep,
  normalizeGenerationQueue, normalizeOnboarding, offlineReadiness, planModelDownload,
  transitionGenerationJob,
} from '../src/integration/completeness';
import {
  createCrewLinkBundle, CREW_MODULE_COLLECTIONS, parseCrewLink, serializeCrewLink,
} from '../src/integration/crewos';

const device: DeviceCapabilities = {
  platform: 'android', ramMb: 12288, storageFreeGb: 820, cpuCores: 8,
  webgpu: true, wasmSimd: true, nativeBridge: true,
  batteryLevel: 0.82, charging: true, thermal: 'cool',
};

describe('Realistic Audio Engine', () => {
  it('rend cordes/membranes, convolution, neural DSP et QC A/B', () => {
    const sr = 22050;
    const string = renderPluckedString(57, { sampleRate: sr, seconds: 1, velocity: 0.85 });
    const membrane = renderMembrane(36, { sampleRate: sr, seconds: 0.6 });
    expect(string.length).toBe(sr);
    expect(Math.max(...string.map(Math.abs))).toBeGreaterThan(0.2);
    expect(Math.max(...membrane.map(Math.abs))).toBeGreaterThan(0.2);
    const wet = convolveIr(string, syntheticImpulseResponse(sr, 'studio'), 0.3);
    expect(wet.length).toBeGreaterThan(string.length);
    const neural = applyNeuralDsp(wet, BUILTIN_NEURAL_DSP[0], 0.5);
    expect(neural.every(Number.isFinite)).toBe(true);
    const qc = realismQc({ sampleRate: sr, channels: [neural] });
    expect(qc.score).toBeGreaterThan(0);
    const ab = compareRealismAb(
      { sampleRate: sr, channels: [string] },
      { sampleRate: sr, channels: [neural] },
    );
    expect(['A', 'B', 'egalite']).toContain(ab.winner);
  });

  it('choisit multisamples licenciés round-robin et refuse le non commercial', () => {
    const zones: MultisampleZone[] = [
      { id: 'piano-a', sampleId: 's1', rootMidi: 60, lowMidi: 48, highMidi: 72, velocityLow: 1, velocityHigh: 80, roundRobin: 1, articulation: 'normal', license: 'CC0', provenance: 'test' },
      { id: 'piano-b', sampleId: 's2', rootMidi: 60, lowMidi: 48, highMidi: 72, velocityLow: 60, velocityHigh: 127, roundRobin: 2, articulation: 'normal', license: 'CC BY', provenance: 'test' },
      { id: 'bad', sampleId: 's3', rootMidi: 60, lowMidi: 48, highMidi: 72, velocityLow: 1, velocityHigh: 127, roundRobin: 3, articulation: 'normal', license: 'CC BY-NC non-commercial', provenance: 'test' },
    ];
    const choice = chooseMultisample(zones, { midi: 60, velocity: 100, previousZoneId: 'piano-a', seed: 7 });
    expect(choice?.zone.id).toBe('piano-b');
    expect(choice?.humanize.timingMs).toBeGreaterThanOrEqual(-9);
    expect(chooseMultisample([zones[2]], { midi: 60, velocity: 90 })).toBeNull();
  });

  it('planifie rendu hybride et freeze réversible', () => {
    const project = newProject();
    const plan = planHybridRender(project, { multisampleZones: 12, clusterNodes: 2 });
    expect(plan.length).toBe(project.tracks.length);
    const freeze = freezeBounceManifest({ project, plan: plan[0] });
    expect(freeze.reversible).toBe(true);
    expect(freeze.sourceHash).toMatch(/^fnv1a-/);
  });
});

describe('Cloud musique gratuit/configurable', () => {
  it('bloque MusicGen commercial, Suno scraping et quota épuisé', () => {
    expect(cloudMusicDecision({
      providerId: 'musicgen', endpointUrl: 'https://example.invalid', hasApiKey: true,
      monthlyQuotaUnits: 10, usedUnits: 0, commercialRelease: true, licenseConfirmed: true,
    }).route).toBe('blocked');
    expect(cloudMusicDecision({
      providerId: 'suno-manual', hasApiKey: false, monthlyQuotaUnits: 0, usedUnits: 0,
      commercialRelease: true, licenseConfirmed: false,
    }).allowed).toBe(false);
    expect(manualImportCheck({
      providerId: 'udio-manual', fileName: 'loop.wav', bytes: 1000,
      planName: 'plan personnel', commercialRightsConfirmed: true,
    }).status).toBe('quarantine');
    expect(cloudMusicDecision({
      providerId: 'ace-step', endpointUrl: 'https://example.invalid', hasApiKey: true,
      monthlyQuotaUnits: 1, usedUnits: 1, commercialRelease: false, licenseConfirmed: true,
    }).route).toBe('cluster-fallback');
  });

  it('appelle un endpoint personnel mocké et met en quarantaine sans fuiter la clé', async () => {
    const config = {
      providerId: 'hf-endpoint' as const, endpointUrl: 'https://example.invalid/music',
      model: 'modele-personnel', hasApiKey: true, monthlyQuotaUnits: 10, usedUnits: 0,
      commercialRelease: true, licenseConfirmed: true,
    };
    const { job, decision } = planCloudMusicJob({ config, prompt: 'piano sombre rap FR', output: 'loop', bpm: 142 });
    expect(decision.allowed).toBe(true);
    expect(job.prompt).toContain('no lyrics');
    let seenAuth = '';
    const result = await runCloudMusicJob({
      config, job, apiKey: 'secret-test',
      fetchImpl: async (_url, init) => {
        seenAuth = String((init?.headers as Record<string, string>).authorization);
        return new Response(JSON.stringify({ audio_url: 'https://example.invalid/a.wav' }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      },
    });
    expect(seenAuth).toBe('Bearer secret-test');
    expect(result.status).toBe('quarantine');
    expect(JSON.stringify(result)).not.toContain('secret-test');
    expect(result.rightsLedgerEntry.status).toBe('quarantine');
  });
});

describe('CrewModel Runtime', () => {
  it('choisit modèle/adaptateur, benchmark, cache et requête native bornée', () => {
    const choice = chooseModel({ task: 'language', device, commercialRelease: true, installedIds: [] });
    expect(choice).not.toBeNull();
    expect(choice!.model.commercialUse).not.toBe('blocked');
    expect(benchmarkDevice(20).opsPerSecond).toBeGreaterThan(0);
    const model = CREW_MODEL_CATALOG.find((m) => m.id === 'qwen-small-gguf-q4')!;
    const cache = planModelCache({
      entries: [{ modelId: 'old', sizeMb: 900, lastUsedAt: '2026-01-01T00:00:00Z', pinned: false }],
      budgetMb: 1200, wanted: model,
    });
    expect(cache.evict).toContain('old');
    const request = nativeRuntimeRequest({
      adapter: 'llama-cpp-native', modelId: model.id, task: 'language',
      prompt: 'x'.repeat(9000), maxTokens: 99999,
    });
    expect(request.prompt.length).toBe(8000);
    expect(request.maxTokens).toBe(4096);
  });
});

describe('CrewMesh Cluster', () => {
  const tasks: MeshTask[] = [
    { id: 't-render', kind: 'render', title: 'Rendu', payload: { projectId: 'p1' }, ramMb: 1024, estimatedSeconds: 180, priority: 5, attempts: 0 },
    { id: 't-emb', kind: 'embeddings', title: 'Embeddings', payload: { modelId: 'crew-embeddings-hash-64' }, ramMb: 512, estimatedSeconds: 90, priority: 3, attempts: 0 },
  ];

  it('ordonnance PC+Android, pipeline, failover, fusion et enveloppes expurgées', () => {
    const nodes = defaultMeshNodes(new Date('2026-12-16T00:00:00Z'));
    const assignments = scheduleMeshTasks(nodes, tasks);
    expect(assignments.every((a) => a.nodeId)).toBe(true);
    expect(splitPipeline(tasks[0], nodes)).toHaveLength(3);
    const failed = assignments[0].nodeId!;
    const failover = failoverTask(tasks[0], nodes, [failed]);
    expect(failover.task.attempts).toBe(1);
    expect(failover.assignment.nodeId).not.toBe(failed);
    const result = runLocalMeshWorker(tasks[1], 'xiaomi-15t-pro');
    const merged = mergeMeshResults([result, result]);
    expect(merged.done).toHaveLength(1);
    expect(merged.duplicatesRemoved).toBe(1);
    const envelope = makeMeshEnvelope({
      fromNodeId: 'pc', pairingCode: '123-456', sentAt: '2026-12-16T00:00:00Z',
      type: 'task', payload: { apiKey: 'secret', title: 'ok', lyrics: 'non' },
    });
    expect(JSON.stringify(envelope)).not.toContain('secret');
    expect(JSON.stringify(envelope)).not.toContain('lyrics');
    expect(parseMeshEnvelope(envelope, '123-456')?.type).toBe('task');
    expect(parseMeshEnvelope(envelope, '000-000')).toBeNull();
  });

  it('respecte batterie/thermique', () => {
    const nodes = defaultMeshNodes().map((n) => n.id === 'xiaomi-15t-pro'
      ? { ...n, batteryLevel: 0.1, charging: false, thermal: 'hot' as const }
      : n);
    const [assignment] = scheduleMeshTasks(nodes, [tasks[0]]);
    expect(assignment.nodeId).toBe('pc-lorenzo');
  });
});

describe('THE Brain v3 + complétude ensemble BeatCrew', () => {
  it('route local/cluster/cloud et protège les verrous effets', () => {
    const decision = routeBrainV3({
      task: 'audio-generation', sensitivity: 'personal', commercialRelease: true,
      qualityNeed: 88, latencyBudgetMs: 120000, batteryLevel: 0.8, charging: true,
      thermal: 'cool', clusterNodesOnline: 3, cloudConfigured: true,
      cloudQuotaRemaining: 5, cloudLicenseConfirmed: true, localModelInstalled: false,
      effectsMode: 'manual', lockedEffectParams: ['reverb', 'delay'],
    });
    expect(decision.route).not.toBe('cloud-free');
    expect(decision.effectsGuard).toContain('verrouillé');
    expect(decision.options.find((o) => o.kind === 'cloud-free')?.rejected).toContain('personnelles');
  });

  it('matrice couvre tout BeatCrew et exclusions respectées', () => {
    const areas = new Set(COMPLETENESS_MATRIX.map((i) => i.area));
    for (const area of ['Studio', 'Agents', 'Phases 2-5', 'Phase 6', 'Phase 7', 'THE Brain', 'Spotify', 'Packaging', 'Sécurité', 'Sync CrewOS']) {
      expect(areas.has(area), area).toBe(true);
    }
    expect(completenessSummary().total).toBe(COMPLETENESS_MATRIX.length);
    const text = JSON.stringify(COMPLETENESS_MATRIX);
    expect(text).not.toMatch(/LyricLab|AcousticRoom|ChallengeRoom|Marketplace CrewOS/);
  });

  it('onboarding, téléchargement modèle, file génération, offline, diagnostics, backup', () => {
    const onboarding = normalizeOnboarding({ done: ['bienvenue', 'inconnu'], autonomy: 'assiste', storageGb: 1024 });
    expect(onboarding.done).toEqual(['bienvenue']);
    expect(nextOnboardingStep(onboarding)?.id).toBe('autonomie');
    const model = CREW_MODEL_CATALOG.find((m) => m.id === 'musicgen-small')!;
    const download = planModelDownload({
      model, storageFreeGb: 820, ramMb: 12288, wifi: true, charging: true,
      batteryLevel: 0.9, licenseAccepted: true, commercialRelease: true,
    });
    expect(download.allowed).toBe(false);
    let queue = enqueueGenerationJob([], { id: 'job-1', kind: 'cloud-music', title: 'Loop piano' });
    queue = transitionGenerationJob(queue, 'job-1', 'start');
    queue = transitionGenerationJob(queue, 'job-1', 'progress', 0.5);
    queue = transitionGenerationJob(queue, 'job-1', 'pause');
    expect(queue[0].status).toBe('paused');
    queue = transitionGenerationJob(queue, 'job-1', 'resume');
    queue = transitionGenerationJob(queue, 'job-1', 'cancel');
    expect(queue[0].status).toBe('cancelled');
    expect(normalizeGenerationQueue([{ ...queue[0], status: 'running' }])[0].status).toBe('paused');
    expect(offlineReadiness({
      localBrain: true, localDsp: true, projectsLocal: true, samplesLocal: true,
      cloudConfigured: false, clusterOnline: false,
    }).ready).toBe(true);
    const diagnostics = diagnosticsReport({ apiKey: 'secret', nested: { token: 'abc', ok: true } });
    expect(JSON.stringify(diagnostics)).not.toContain('secret');
    expect(JSON.stringify(diagnostics)).not.toContain('abc');
    expect(backupManifest().excludesSecrets).toBe(true);
    expect(migrationPlan(1, 2).steps.join(' ')).toContain('Rollback');
    expect(HELP_TOPICS_FR.length).toBeGreaterThanOrEqual(7);
  });

  it('CrewLink phase 8 aller-retour sans secrets ni exclusions', () => {
    const project = newProject();
    const bundle = createCrewLinkBundle({ project, samples: [], now: new Date('2026-12-16T00:00:00Z') });
    expect(CREW_MODULE_COLLECTIONS).toHaveLength(56);
    for (const collection of ['realisticAudio', 'cloudMusic', 'modelRuntime', 'crewMesh', 'brainRoutes', 'completenessAudits'] as const) {
      expect(bundle.entities[collection].length, collection).toBeGreaterThan(0);
    }
    const parsed = parseCrewLink(JSON.parse(serializeCrewLink(bundle)) as unknown);
    expect(parsed.entities.completenessAudits[0].title).toContain('complétude');
    const text = serializeCrewLink(parsed);
    expect(text).not.toMatch(/apiKey|secret-test|LyricLab|acousticRooms|challengeRooms/);
  });
});
