import { describe, expect, it } from 'vitest';
import { newProject } from '../src/core/project';
import {
  antiClickFade,
  approximateTruePeakDb,
  audioQc,
  dcBlock,
  gainStageToCeiling,
  oscillatorSample,
  oversampledSaturation,
  SIGNATURE_MASTER_PRESETS,
} from '../src/audio/dsp/excellence';
import { decodeWav, encodeWav } from '../src/audio/dsp/wav';
import {
  actionNeedsApproval,
  classifyGuardedAction,
  defaultAutonomousState,
  normalizeAutonomousState,
  planAutonomousCycle,
  recordAgentFeedback,
  runAutonomousCycle,
  runAutonomousLoop,
  type AutonomousMission,
} from '../src/integration/autonomous';
import { AGENT_TOOL_PERMISSIONS, createAgentToolExecutor, toolDefinitionsForAgent } from '../src/integration/agent-tools';
import {
  cloudDistillationCacheKey,
  compareBenchmarks,
  cosineSimilarity,
  detectHardware,
  EMBEDDED_COMPONENTS,
  EMBEDDED_INTELLIGENCE_BUDGET,
  evaluateEmbeddedBudget,
  IntelligenceCache,
  LOCAL_BENCHMARKS,
  personalTagScores,
  planIncrementalPrecompute,
  recommendLocalModels,
  routeIntelligence,
  RUNTIME_ADAPTERS,
  searchRag,
  tinyHashEmbedding,
} from '../src/integration/local-intelligence';
import {
  applyMixerSnapshot,
  bandmateNotes,
  buildBeatCrewDeepLink,
  dawPackManifest,
  deterministicHumanize,
  diagnosticsReport,
  makeLanEnvelope,
  mergeCollabOps,
  mixerSnapshot,
  normalizeSpotifyTracks,
  originalityCheck,
  parseBeatCrewDeepLink,
  parseControlCommand,
  parseLanEnvelope,
  parseVoiceCommand,
  projectToMusicXml,
  ratchetNotes,
  resourceDecision,
  signatureProfile,
  spotifyAuthorizeUrl,
  spotifyPkceChallenge,
  spotifyTasteProfile,
  universalSearch,
  validateSdkManifest,
} from '../src/integration/studio-os';
import { createCrewLinkBundle, parseCrewLink, serializeCrewLink } from '../src/integration/crewos';
import { emptyTaste } from '../src/agents/taste';
import { SampleStore } from '../src/audio/samples';
import type { Workspace } from '../src/agents/claude/tools';

describe('Audio Excellence', () => {
  it('mesure QC, true-peak approximatif, DC, saturation et anti-clics', () => {
    const sr = 44100;
    const left = new Float32Array(sr / 10);
    for (let i = 0; i < left.length; i++) left[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * 0.9 + 0.02;
    const audio = { sampleRate: sr, channels: [left, new Float32Array(left)] };
    const qc = audioQc(audio);
    expect(qc.peakDb).toBeLessThan(0);
    expect(qc.truePeakDbApprox).toBeGreaterThanOrEqual(qc.peakDb - 0.01);
    expect(approximateTruePeakDb(audio)).toBeCloseTo(qc.truePeakDbApprox, 5);
    expect(Math.abs(dcBlock(left).reduce((a, b) => a + b, 0) / left.length)).toBeLessThan(0.01);
    expect(Math.max(...oversampledSaturation(left, 0.8).map(Math.abs))).toBeLessThanOrEqual(1);
    expect(antiClickFade(left, sr)[0]).toBeCloseTo(0, 6);
    expect(gainStageToCeiling(audio, -6).channels[0][100]).toBeLessThan(left[100]);
    expect(Number.isFinite(oscillatorSample('sawtooth', 0.01, 440 / sr))).toBe(true);
    expect(Object.keys(SIGNATURE_MASTER_PRESETS)).toContain('rap-fr-melancolique');
  });

  it('exporte WAV 24 bits ditheré et 32 float avec headroom', () => {
    const audio = { sampleRate: 44100, channels: [new Float32Array([0, 0.5, 1.25, -1.25])] };
    expect(decodeWav(encodeWav(audio, 24))).not.toBeNull();
    const float = decodeWav(encodeWav(audio, 32));
    expect(float?.channels[0][2]).toBeCloseTo(1.25, 5);
    expect(float?.channels[0][3]).toBeCloseTo(-1.25, 5);
  });
});

describe('Autonomous Studio Mode', () => {
  it('planifie sans direction et bloque les actions protégées', async () => {
    const project = newProject('Autonomie');
    const state = { ...defaultAutonomousState(), level: 3 as const };
    const missions = planAutonomousCycle(state, {
      project,
      qualityScore: 45,
      sampleCount: 0,
      rightsAlerts: 1,
      tasteArtists: ['So La Lune', 'Bouss'],
      signature: 'rap FR mélancolique',
    });
    expect(missions.length).toBeGreaterThan(2);
    expect(missions.some((m) => m.needsApproval)).toBe(true);
    expect(actionNeedsApproval('publish')).toBe(true);
    expect(classifyGuardedAction('publier et vendre le beat')).not.toBe('none');

    const result = await runAutonomousCycle({
      state,
      missions,
      execute: async (mission) => `fait ${mission.id}`,
      approve: () => false,
    });
    expect(result.completed.length).toBeGreaterThan(0);
    expect(result.blocked.some((m) => m.needsApproval)).toBe(true);
    expect(result.journal.length).toBeGreaterThan(0);
  });

  it('niveau 4 : boucle sérialisée bornée, re-planifiée, signal propagé', async () => {
    const project = newProject('Boucle');
    const state = { ...defaultAutonomousState(), level: 4 as const };
    state.budget = { ...state.budget, maxIterations: 3 };
    let running = 0;
    let maxRunning = 0;
    const signals: AbortSignal[] = [];
    const result = await runAutonomousLoop({
      state,
      plan: (cycleState) => planAutonomousCycle(cycleState, { project, qualityScore: 45, sampleCount: 20 })
        .filter((m) => !m.needsApproval),
      execute: async (mission, signal) => {
        signals.push(signal);
        running += 1; maxRunning = Math.max(maxRunning, running);
        await new Promise((r) => setTimeout(r, 1));
        running -= 1;
        return `fait ${mission.id}`;
      },
      approve: () => false,
    });
    expect(result.cycles).toBe(3);
    expect(result.stoppedReason).toMatch(/Plafond de 3/);
    expect(maxRunning).toBe(1); // sérialisé, jamais parallèle
    expect(signals.length).toBe(result.completed.length);
    expect(signals.every((sig) => sig instanceof AbortSignal)).toBe(true);
  });

  it('boucle : arrêt par signal et blocage total stoppent sans re-planifier', async () => {
    const project = newProject('Arrêt boucle');
    const state = { ...defaultAutonomousState(), level: 4 as const };
    const controller = new AbortController();
    let plans = 0;
    const stopped = await runAutonomousLoop({
      state,
      signal: controller.signal,
      plan: (cycleState) => { plans += 1; return planAutonomousCycle(cycleState, { project, qualityScore: 45, sampleCount: 20 }).filter((m) => !m.needsApproval); },
      execute: async () => { controller.abort(); throw new DOMException('Arrêté', 'AbortError'); },
    });
    expect(stopped.cycles).toBe(1);
    expect(plans).toBe(1);
    expect(stopped.completed).toHaveLength(0);
    expect(stopped.journal.some((j) => j.outcome === 'blocked')).toBe(true);
    // Niveau 3 : un seul cycle même si tout réussit.
    const once = await runAutonomousLoop({
      state: { ...state, level: 3 as const },
      plan: (cycleState) => planAutonomousCycle(cycleState, { project, qualityScore: 45, sampleCount: 20 }).filter((m) => !m.needsApproval),
      execute: async (m: AutonomousMission) => `fait ${m.id}`,
    });
    expect(once.cycles).toBe(1);
  });

  it('respecte pause, kill switch, normalisation et apprentissage', async () => {
    const project = newProject('Pause');
    const paused = { ...defaultAutonomousState(), level: 4 as const, paused: true };
    expect(planAutonomousCycle(paused, { project })).toEqual([]);
    const killed = { ...paused, paused: false, killSwitch: true };
    expect(planAutonomousCycle(killed, { project })).toEqual([]);
    const normalized = normalizeAutonomousState({ level: 99, budget: { maxMissionsPerCycle: 999 } });
    expect(normalized.level).toBeLessThanOrEqual(4);
    expect(normalized.budget.maxMissionsPerCycle).toBeLessThanOrEqual(24);
    const learned = recordAgentFeedback(defaultAutonomousState(), [{ agent: 'producer', liked: true }]);
    expect(learned.agentScores.producer?.wins).toBe(1);
  });
});

describe('outils des 12 agents', () => {
  it('permissionne chaque rôle et refuse le destructif sans approbation', async () => {
    expect(Object.keys(AGENT_TOOL_PERMISSIONS)).toHaveLength(12);
    expect(toolDefinitionsForAgent('critic').every((t) => ['get_project', 'get_notes', 'analyze_music', 'analyze_mix'].includes(t.name))).toBe(true);
    const project = newProject('Outils');
    const ws: Workspace = {
      project,
      ctx: { signal: new AbortController().signal, log: () => undefined, samples: new SampleStore() },
      growth: { tracks: 0, patterns: 0, notes: 0 },
      commit: (p) => { ws.project = p; },
    };
    const audit: Array<{ agent: 'producer'; tool: string; ok: boolean; detail: string; at: string }> = [];
    const executor = createAgentToolExecutor({
      agent: 'producer',
      workspace: ws,
      autonomy: 'equilibre',
      audit,
      approve: () => false,
    });
    await expect(executor.run(
      { id: '1', name: 'remove_track', argumentsJson: '{}' },
      { track_id: project.tracks[0].id },
    )).rejects.toThrow(/Approbation refusée/);
    expect(audit[0].ok).toBe(false);
    await expect(executor.run(
      { id: '2', name: 'set_tempo_and_key', argumentsJson: '{}' },
      { bpm: 'vite' },
    )).rejects.toThrow(/Arguments invalides/);
  });
});

describe('Local Intelligence Max intégrée et légère', () => {
  it('ne requiert aucune application externe par défaut', async () => {
    const hardware = await detectHardware({ hardwareConcurrency: 4, deviceMemory: 8, userAgent: 'Windows' });
    expect(hardware.externalRuntimeRequired).toBe(false);
    expect(hardware.embeddedBudget).toEqual(EMBEDDED_INTELLIGENCE_BUDGET);
    expect(recommendLocalModels(hardware)).toEqual([]);
    expect(recommendLocalModels(hardware, undefined, { advancedExternalModels: true }).length).toBeGreaterThan(0);
    expect(RUNTIME_ADAPTERS.find((r) => r.runtime === 'rules')?.defaultEnabled).toBe(true);
    expect(RUNTIME_ADAPTERS.filter((r) => r.externalAppRequired).every((r) => !r.defaultEnabled)).toBe(true);
    expect(EMBEDDED_COMPONENTS.every((c) => !c.externalAppRequired)).toBe(true);
  });

  it('borne CPU/RAM/modèle/RAG/cache et précalcule seulement en idle', () => {
    expect(evaluateEmbeddedBudget({
      cpuSliceMs: 8,
      ramMb: 64,
      embeddedModelMb: 25,
      ragDocuments: 2000,
      cacheEntries: 512,
    }).ok).toBe(true);
    expect(evaluateEmbeddedBudget({
      cpuSliceMs: 100,
      ramMb: 512,
      embeddedModelMb: 5000,
      ragDocuments: 9999,
      cacheEntries: 9999,
    }).violations).toHaveLength(5);
    const tasks = [
      { id: 'a', label: 'RAG', estimatedMs: 5, priority: 2 },
      { id: 'b', label: 'QC', estimatedMs: 5, priority: 1 },
    ];
    expect(planIncrementalPrecompute(tasks, { idle: false, batteryLevel: 1, charging: true }).run).toEqual([]);
    expect(planIncrementalPrecompute(tasks, { idle: true, batteryLevel: 0.1, charging: false }).run).toEqual([]);
    expect(planIncrementalPrecompute(tasks, { idle: true, batteryLevel: 0.8, charging: false }).run.map((t) => t.id)).toEqual(['a']);
  });

  it('RAG, embedding minuscule, statistiques, cache et distillation', () => {
    const docs = [
      { id: 'taste', kind: 'taste' as const, title: 'Rap FR mélancolique', text: 'So La Lune Bouss piano 808', tags: ['signature'], updatedAt: new Date().toISOString() },
      { id: 'other', kind: 'note' as const, title: 'Cuisine', text: 'recette', tags: [], updatedAt: new Date().toISOString() },
    ];
    expect(searchRag(docs, 'piano 808 mélancolique')[0].doc.id).toBe('taste');
    const a = tinyHashEmbedding('piano sombre 808');
    expect(cosineSimilarity(a, tinyHashEmbedding('piano sombre 808'))).toBeCloseTo(1, 3);
    expect(personalTagScores([{ tag: 'piano', liked: 8, disliked: 1, completions: 5, skips: 0 }])[0].score).toBeGreaterThan(70);
    const cache = new IntelligenceCache<string>(2, 1000);
    cache.set('a', '1', 0);
    cache.set('b', '2', 0);
    cache.set('c', '3', 0);
    expect(cache.get('a', 1)).toBeUndefined();
    expect(cloudDistillationCacheKey({ brief: 'Beat piano', agent: 'producer', contextTags: ['rap-fr'] }))
      .toBe(cloudDistillationCacheKey({ brief: 'beat piano', agent: 'producer', contextTags: ['rap-fr'] }));
  });

  it('route le sensible en intégré et le lourd autorisé en cloud distillable', () => {
    expect(routeIntelligence({
      sensitivity: 'personal', qualityNeed: 80, latencyBudgetMs: 30000, batteryLevel: 0.8, charging: false,
      localQuality: 78, cloudQuality: 95, localLatencyMs: 100, cloudLatencyMs: 100,
    }).target).toBe('local');
    const cloud = routeIntelligence({
      sensitivity: 'public', qualityNeed: 90, latencyBudgetMs: 30000, batteryLevel: 0.8, charging: false,
      localQuality: 60, cloudQuality: 95, localLatencyMs: 100, cloudLatencyMs: 100,
    });
    expect(cloud.target).toBe('cloud');
    expect(cloud.reason).toMatch(/distiller/);
    expect(compareBenchmarks([{
      taskId: LOCAL_BENCHMARKS[0].id, engine: 'rules', model: 'intégré', quality: 85,
      latencyMs: 100, privacy: 'local', checksPassed: LOCAL_BENCHMARKS[0].checks,
    }])[0].mean).toBeGreaterThan(80);
  });
});

describe('Studio OS phases 6/7, Spotify et ressources', () => {
  it('valide deep links, LAN expurgé, DAW, MIDI/control, collab, voix et SDK', () => {
    const link = buildBeatCrewDeepLink({ action: 'open-studio', entityId: 'p1', label: 'Projet' });
    expect(parseBeatCrewDeepLink(link)?.action).toBe('open-studio');
    expect(parseBeatCrewDeepLink('beatcrew://delete?id=p1')).toBeNull();
    const envelope = makeLanEnvelope({
      deviceId: 'pc', pairingCode: '123456', sentAt: new Date().toISOString(), entity: 'project', entityId: 'p1',
      updatedAt: new Date().toISOString(), payload: { title: 'Ok', apiKey: 'secret', lyrics: 'non' },
    });
    expect(JSON.stringify(envelope)).not.toContain('secret');
    expect(JSON.stringify(envelope)).not.toContain('lyrics');
    expect(parseLanEnvelope(envelope, '000000')).toBeNull();
    const project = newProject('DAW');
    expect(dawPackManifest(project).files.some((f) => f.format === 'wav32f')).toBe(true);
    expect(projectToMusicXml(project)).toContain('<score-partwise');
    expect(parseControlCommand({ type: 'tempo', bpm: 142 })).toMatchObject({ type: 'tempo', bpm: 142 });
    expect(parseControlCommand({ type: 'delete' })).toBeNull();
    expect(mergeCollabOps(
      [{ id: '1', lamport: 1, author: 'pc', kind: 'comment', text: 'a', at: '2026-01-01' }],
      [{ id: '1', lamport: 1, author: 'pc', kind: 'comment', text: 'a', at: '2026-01-01' }],
    )).toHaveLength(1);
    expect(parseVoiceCommand('publier le beat')?.needsConfirmation).toBe(true);
    expect(validateSdkManifest({ id: 'module-test', name: 'Module test', version: '1.0.0', permissions: ['read-project'], tools: [] }).ok).toBe(true);
    expect(validateSdkManifest({ id: 'module-test', name: 'Module test', version: '1.0.0', permissions: ['shell'], tools: [] }).ok).toBe(false);
  });

  it('signature, originalité, bandmates, recherche et snapshots mixer', () => {
    const project = newProject('Signature');
    expect(signatureProfile(['So La Lune']).descriptors.join(' ')).toMatch(/mélancolique|808|piano/i);
    expect(originalityCheck(project).score).toBeGreaterThanOrEqual(0);
    expect(bandmateNotes(project, 'bass', 2).length).toBeGreaterThan(0);
    expect(universalSearch(project, project.name).length).toBeGreaterThan(0);
    const snapshot = mixerSnapshot(project, 'A');
    expect(applyMixerSnapshot(project, snapshot).master).toEqual(project.master);
    const notes = bandmateNotes(project, 'arp', 1);
    expect(deterministicHumanize(notes, 0.05, 3)).toHaveLength(notes.length);
    expect(ratchetNotes(notes.slice(0, 1), 2)).toHaveLength(2);
    expect(JSON.stringify(diagnosticsReport({ project, appVersion: 'test' }))).not.toMatch(/apiKey|token/i);
  });

  it('Spotify métadonnées/PKCE et licences ressources', async () => {
    const tracks = normalizeSpotifyTracks([
      { track: { id: '1', name: 'Titre', artists: [{ name: 'So La Lune' }], album: { name: 'Album' } } },
      { id: '2', name: 'Autre', artists: [{ name: 'Bouss' }] },
    ]);
    expect(tracks).toHaveLength(2);
    expect(spotifyTasteProfile(tracks).artists[0].count).toBe(1);
    const challenge = await spotifyPkceChallenge('verifier-test-1234567890');
    expect(challenge).not.toContain('=');
    const url = spotifyAuthorizeUrl({ clientId: 'client', redirectUri: 'beatcrew://spotify-callback', codeChallenge: challenge, state: 'state-crypto-1234567890' });
    expect(url).toContain('accounts.spotify.com');
    expect(url).not.toMatch(/streaming|user-modify|user-library-read|playlist-read-private|user-read-playback-state/);
    expect(new URL(url).searchParams.get('scope')).toBe('user-top-read user-read-recently-played');
    expect(resourceDecision({ license: 'cc0', commercialRelease: true, attributionReady: true }).allowed).toBe(true);
    expect(resourceDecision({ license: 'ambiguous', commercialRelease: true, attributionReady: true }).quarantine).toBe(true);
    expect(resourceDecision({ license: 'non-commercial', commercialRelease: true, attributionReady: true }).allowed).toBe(false);
  });

  it('CrewLink aller-retour phases 6/7 sans secrets ni paroles', () => {
    const project = newProject('CrewLink 67');
    const bundle = createCrewLinkBundle({
      project,
      samples: [],
      taste: emptyTaste(),
      version: 'test',
    });
    const parsed = parseCrewLink(JSON.parse(serializeCrewLink(bundle)) as unknown);
    expect(parsed.entities.signatures.length).toBeGreaterThan(0);
    expect(parsed.entities.dawExports.length).toBeGreaterThan(0);
    expect(parsed.entities.spotifyImports.length).toBeGreaterThan(0);
    expect(parsed.entities.resourceHunts.length).toBeGreaterThan(0);
    expect(parsed.entities.legacyArchives.length).toBeGreaterThan(0);
    const text = serializeCrewLink(parsed);
    expect(text).not.toMatch(/apiKey|accessToken|refreshToken|lyrics|paroles/i);
  });
});

describe('stockage intelligence Xiaomi 1 To', () => {
  it('budgets, déduplication, quotas, nettoyage sûr, reprise et synchro sélective', async () => {
    const {
      deduplicateEntries,
      normalizeIndexingState,
      normalizeStorageBudgets,
      nextIndexingBatch,
      planIntelligentCleanup,
      planSelectiveSync,
      sha256Hex,
      storageDashboard,
      XIAOMI_1TB_STORAGE_BUDGETS,
    } = await import('../src/integration/intelligence-storage');
    expect(XIAOMI_1TB_STORAGE_BUDGETS.deviceCapacityGb).toBe(1024);
    const budgets = normalizeStorageBudgets({ deviceCapacityGb: 1024, reserveFreeGb: 128, hotGb: 500, warmGb: 500, coldGb: 500 });
    expect(budgets.hotGb + budgets.warmGb + budgets.coldGb).toBeLessThanOrEqual(896.1);
    const gb = 1024 ** 3;
    const entries = [
      { id: 'hot', tier: 'hot' as const, kind: 'rag-index', title: 'Index', bytes: 2 * gb, hash: 'aaa', updatedAt: '2026-01-01', protected: true },
      { id: 'dup', tier: 'cold' as const, kind: 'sample', title: 'Doublon', bytes: 2 * gb, hash: 'aaa', updatedAt: '2025-01-01' },
      { id: 'cold', tier: 'cold' as const, kind: 'stem', title: 'Stem', bytes: 10 * gb, hash: 'bbb', updatedAt: '2025-01-01', lastUsedAt: '2025-01-01' },
      { id: 'rights', tier: 'cold' as const, kind: 'rights', title: 'Droits', bytes: 10 * gb, hash: 'ccc', updatedAt: '2025-01-01', rightsCritical: true },
      { id: 'expired', tier: 'hot' as const, kind: 'cache', title: 'Cache', bytes: gb, hash: 'ddd', updatedAt: '2025-01-01', expiresAt: '2025-06-01' },
    ];
    expect(deduplicateEntries(entries).duplicates.map((e) => e.id)).toEqual(['dup']);
    const dashboard = storageDashboard(entries, { deviceCapacityGb: 1024, reserveFreeGb: 128, hotGb: 4, warmGb: 64, coldGb: 5 });
    expect(dashboard.tiers.find((t) => t.tier === 'cold')?.overBudget).toBe(true);
    expect(dashboard.alerts.join(' ')).toMatch(/doublon|Froid/);
    const cleanup = planIntelligentCleanup(entries, { deviceCapacityGb: 1024, reserveFreeGb: 128, hotGb: 4, warmGb: 64, coldGb: 5 }, new Date('2026-01-01'));
    expect(cleanup.remove.map((e) => e.id)).toContain('dup');
    expect(cleanup.remove.map((e) => e.id)).toContain('expired');
    expect(cleanup.remove.map((e) => e.id)).not.toContain('rights');
    expect(cleanup.remove.map((e) => e.id)).not.toContain('hot');
    const items = Array.from({ length: 250 }, (_, i) => ({ id: `s-${i}` }));
    const first = nextIndexingBatch(items, normalizeIndexingState(null, items.length), 100);
    const second = nextIndexingBatch(items, first.nextState, 100);
    expect(first.batch).toHaveLength(100);
    expect(second.batch[0].id).toBe('s-100');
    expect(second.done).toBe(false);
    const sync = planSelectiveSync(entries, {
      direction: 'xiaomi-to-pc', wifi: true, charging: false, includeCold: false,
      targetFreeGb: 900, reserveFreeGb: 128,
    });
    expect(sync.send.some((e) => e.tier === 'hot')).toBe(true);
    expect(sync.send.some((e) => e.tier === 'cold')).toBe(false);
    expect(await sha256Hex(new TextEncoder().encode('beatcrew'))).toHaveLength(64);
  });

  it('compression et chiffrement AES-GCM aller-retour', async () => {
    const { compressBytes, decompressBytes, decryptBytes, encryptBytes } = await import('../src/integration/intelligence-storage');
    const plain = new TextEncoder().encode('rap-fr-melancolique-'.repeat(200));
    const compressed = await compressBytes(plain);
    if (compressed.compressed) {
      expect(compressed.bytes.length).toBeLessThan(plain.length);
      expect(await decompressBytes(compressed.bytes)).toEqual(plain);
    }
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const encrypted = await encryptBytes(plain, key);
    expect(encrypted.cipher).not.toEqual(plain);
    expect(await decryptBytes(encrypted.cipher, encrypted.iv, key)).toEqual(plain);
  });
});

describe('intelligence locale renforcée sans modèle externe', () => {
  it('comprend un brief riche, génère/score, apprend contextuellement et planifie 12 agents', async () => {
    const {
      distillDecisionToRule,
      generateBestCandidate,
      intelligenceTransparency,
      parseRichBrief,
      planTwelveAgents,
      predictContextualPreference,
      runLorenzoBenchmarks,
      updateContextualPreferences,
    } = await import('../src/integration/strong-local-intelligence');
    const brief = parseRichBrief('Beat rap FR mélancolique 142 BPM en Fa mineur, piano sombre, 808 lisible, espace pour la voix, mono compatible, sans copier So La Lune');
    expect(brief.genre).toBe('trap');
    expect(brief.mood).toBe('mélancolique');
    expect(brief.bpm).toBe(142);
    expect(brief.mode).toBe('minor');
    expect(brief.instruments).toContain('piano');
    expect(brief.references).toContain('So La Lune');
    expect(brief.confidence).toBeGreaterThan(0.7);
    const best = generateBestCandidate(brief, { seeds: 24 });
    expect(best.evaluated).toBe(24);
    expect(best.candidate.drums.hat).toHaveLength(64);
    expect(best.candidate.melody.length).toBeGreaterThan(20);
    expect(best.score.total).toBeGreaterThan(65);
    expect(best.score.confidence).toBeGreaterThan(0.6);
    let model = { weights: {}, observations: 0 };
    model = updateContextualPreferences(model, { genre: 'trap', mood: 'mélancolique', bpm: 142, instruments: ['piano', '808'] }, true);
    model = updateContextualPreferences(model, { genre: 'trap', mood: 'mélancolique', bpm: 140, instruments: ['piano'] }, true);
    const prediction = predictContextualPreference(model, { genre: 'trap', mood: 'mélancolique', bpm: 142, instruments: ['piano', '808'] });
    expect(prediction.score).toBeGreaterThan(55);
    expect(prediction.reasons.length).toBeGreaterThan(2);
    const plan = planTwelveAgents(brief);
    expect(plan.tasks).toHaveLength(12);
    expect(plan.tasks.at(-1)?.agent).toBe('critic');
    expect(plan.budget.maxCpuSliceMs).toBe(8);
    const rule = distillDecisionToRule({
      brief: 'trap mélancolique 142 piano',
      decision: 'Motif piano mineur répété, 808 accordée, hats précis, espace voix',
      outcomeScore: 88,
      liked: true,
      source: 'cloud-free',
    });
    expect(rule?.when).toContain('genre:trap');
    expect(distillDecisionToRule({
      brief: 'trap', decision: 'api key secret', outcomeScore: 99, liked: true, source: 'cloud-free',
    })).toBeNull();
    const benchmarks = runLorenzoBenchmarks();
    expect(benchmarks).toHaveLength(12);
    expect(benchmarks.every((b) => b.score.total > 50)).toBe(true);
    const transparency = intelligenceTransparency(brief, best.score);
    expect(transparency.agents).toHaveLength(12);
    expect(transparency.doesNotKnow.join(' ')).toMatch(/LLM généraliste/);
  });
});

describe('THE Brain BeatCrew', () => {
  it('perçoit, mémorise, modélise, crée, critique, apprend et explique', async () => {
    const { brainCrewLinkEntity, defaultBrainMemory, normalizeBrainMemory, thinkWithBrain } =
      await import('../src/integration/the-brain');
    const { defaultAutonomousState } = await import('../src/integration/autonomous');
    const project = newProject('THE Brain');
    const thought = thinkWithBrain({
      project,
      library: [],
      autonomous: { ...defaultAutonomousState(), level: 3 },
      memory: defaultBrainMemory(),
      briefText: 'Beat rap FR mélancolique 142 BPM piano sombre 808 lisible, espace pour la voix',
      qualityScore: 84,
      feedback: { liked: true },
    });
    expect(thought.perception.project.title).toBe('THE Brain');
    expect(thought.memorySummary.agents).toBe(12);
    expect(thought.world.nextBestAction.length).toBeGreaterThan(5);
    expect(thought.candidate.melody.length).toBeGreaterThan(20);
    expect(thought.score.total).toBeGreaterThan(60);
    expect(thought.critique.verdict).toMatch(/ready-local-pack|iterate|needs-listening/);
    expect(thought.actions).toHaveLength(12);
    expect(thought.explanationFr).toMatch(/Je perçois/);
    expect(thought.metacognition.budget.maxRamMb).toBe(64);
    expect(thought.metacognition.storage.budgets.deviceCapacityGb).toBe(1024);
    expect(thought.updatedMemory.preferences.observations).toBe(1);
    expect(normalizeBrainMemory(thought.updatedMemory).episodic.length).toBeGreaterThan(0);
    const entity = brainCrewLinkEntity(thought);
    expect(JSON.stringify(entity)).not.toMatch(/apiKey|accessToken|refreshToken|lyrics|paroles/i);
    expect((entity.data as Record<string, unknown>).externalModelRequired).toBe(false);
  });

  it('bloque publication si droits alertés et exige approbation', async () => {
    const { defaultBrainMemory, thinkWithBrain } = await import('../src/integration/the-brain');
    const { defaultAutonomousState } = await import('../src/integration/autonomous');
    const thought = thinkWithBrain({
      project: newProject('Droits'),
      library: [],
      autonomous: defaultAutonomousState(),
      memory: defaultBrainMemory(),
      qualityScore: 90,
      rightsAlerts: 2,
    });
    expect(thought.world.studioState).toBe('blocked');
    expect(thought.critique.verdict).toBe('blocked-approval');
    expect(thought.actions.some((a) => a.needsApproval)).toBe(true);
  });
});

describe('rack d’effets auto/manuel', () => {
  it('suggère, applique en auto, respecte manuel/verrous/bypass et apprend', async () => {
    const {
      applyEffectSuggestions,
      applyReturnsAndMaster,
      defaultEffectsRackState,
      effectsAutomationLane,
      effectsCpuBudget,
      learnManualCorrection,
      restoreLockedEffects,
      suggestEffects,
    } = await import('../src/integration/effects-rack');
    const project = newProject('Effets');
    const rack = defaultEffectsRackState();
    const suggestions = suggestEffects(project, rack);
    expect(suggestions.some((s) => s.effect === 'reverb')).toBe(true);
    expect(suggestions.some((s) => s.effect === 'delay')).toBe(true);
    const applied = applyEffectSuggestions(project, rack, suggestions);
    expect(applied.applied.length).toBeGreaterThan(0);
    expect(applied.explanations.join(' ')).toMatch(/Reverb|Delay/);
    const returns = applyReturnsAndMaster(applied.project, rack);
    expect(returns.project.fx.delayPingPong).toBe(true);
    expect(returns.project.fx.delayDucking).toBeGreaterThan(0);
    expect(returns.project.fx.reverbPredelayMs).toBeGreaterThan(0);

    const manualProject = {
      ...project,
      tracks: project.tracks.map((track, i) => i === 0
        ? { ...track, mixer: { ...track.mixer, fxMode: 'manual' as const, reverb: 0.77, lockedFxParams: ['delay'] } }
        : track),
    };
    const manualSuggestions = suggestEffects(manualProject, rack).filter((s) => s.trackId === manualProject.tracks[0].id);
    expect(manualSuggestions.every((s) => s.mode === 'manual' && s.blockedByLock)).toBe(true);
    const afterAgent = {
      ...manualProject,
      tracks: manualProject.tracks.map((track, i) => i === 0
        ? { ...track, mixer: { ...track.mixer, reverb: 0.01, delay: 0.99 } }
        : track),
    };
    const restored = restoreLockedEffects(manualProject, afterAgent, rack);
    expect(restored.tracks[0].mixer.reverb).toBe(0.77);
    expect(restored.tracks[0].mixer.delay).toBe(manualProject.tracks[0].mixer.delay);

    const learned = learnManualCorrection(rack, {
      track: project.tracks[0], effect: 'reverb', param: 'reverb', before: 0.2, after: 0.5,
    });
    expect(learned.learnedCorrections[0].delta).toBeCloseTo(0.3);
    expect(effectsAutomationLane('delay', 8)).toHaveLength(4);
    expect(effectsCpuBudget(applied.project).estimatedPercent).toBeGreaterThanOrEqual(0);
  });

  it('DSP pur delay ping-pong/ducking, reverb, transient, flanger', async () => {
    const { algorithmicReverb, flanger, pingPongDelay, tempoDelaySamples, transientShape } =
      await import('../src/integration/effects-rack');
    expect(tempoDelaySamples(120, 3, 44100)).toBe(Math.round(0.375 * 44100));
    const left = new Float32Array(44100);
    const right = new Float32Array(44100);
    left[0] = 1;
    const delayed = pingPongDelay(left, right, {
      bpm: 120, steps: 3, sampleRate: 44100, feedback: 0.4, mix: 0.5, ducking: 0.5,
    });
    expect(Math.max(...delayed.right)).toBeGreaterThan(0.1);
    const impulse = new Float32Array(44100);
    impulse[0] = 1;
    expect(Math.max(...algorithmicReverb(impulse, 44100, 0.6).slice(1000))).toBeGreaterThan(0.01);
    expect(transientShape(impulse, 0.8)[0]).toBeGreaterThan(1);
    expect(Math.max(...flanger(impulse, 44100, 0.8).slice(50, 500))).toBeGreaterThan(0.01);
  });
});
