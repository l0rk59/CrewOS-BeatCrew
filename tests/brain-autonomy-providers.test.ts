// Équipe Brain/Autonomie/Fournisseurs : timeout mission, échecs non avalés,
// approbation destructive, attribution feedback, signature non codée,
// critique adverse bornée, routage 0 € branché au gateway réel.
import { describe, expect, it, vi } from 'vitest';
import { newProject } from '../src/core/project';
import {
  agentEvaluation,
  classifyGuardedAction,
  defaultAutonomousState,
  planAutonomousCycle,
  recordAttributedFeedback,
  runAutonomousCycle,
  type AutonomousMission,
} from '../src/integration/autonomous';
import { createAgentToolExecutor } from '../src/integration/agent-tools';
import { aiChat, routeAiTask } from '../src/integration/ai-gateway';
import {
  consumeFreeQuota,
  normalizeFreeQuotaLedger,
  runFreeProviderChat,
} from '../src/integration/free-provider-gateway';
import { routeFreeProvider } from '../src/unified/freeProviders';
import {
  agentScoresFromBrain,
  defaultBrainMemory,
  normalizeBrainMemory,
  syncBrainWithTasteAndAgents,
  thinkWithBrain,
} from '../src/integration/the-brain';
import { emptyTaste, recordFeedback } from '../src/agents/taste';
import { SampleStore } from '../src/audio/samples';
import type { Workspace } from '../src/agents/claude/tools';

const mission = (id: string, extra: Partial<AutonomousMission> = {}): AutonomousMission => ({
  id,
  agent: 'producer',
  title: `Mission ${id}`,
  reason: 'test',
  instruction: 'créer',
  priority: 50,
  iterations: 1,
  aiCalls: 0,
  action: 'create',
  needsApproval: false,
  ...extra,
});

describe('autonomie : timeout, comptabilité, échecs visibles', () => {
  it('une mission pendue est interrompue au délai, journalisée, le cycle continue', async () => {
    const state = { ...defaultAutonomousState(), level: 3 as const };
    const signals: AbortSignal[] = [];
    const result = await runAutonomousCycle({
      state,
      missions: [mission('pendue'), mission('suivante')],
      missionTimeoutMs: 1000,
      execute: async (m, signal) => {
        signals.push(signal);
        if (m.id === 'pendue') return new Promise<string>(() => undefined);
        return 'fait';
      },
    });
    expect(result.completed.map((m) => m.id)).toEqual(['suivante']);
    expect(result.blocked.map((m) => m.id)).toEqual(['pendue']);
    expect(result.journal.find((j) => j.mission.includes('pendue'))?.detail).toMatch(/délai maximal/);
    expect(signals[0].aborted).toBe(true);
  }, 10000);

  it('une approbation qui jette ne perd ni le journal ni les missions suivantes', async () => {
    const state = { ...defaultAutonomousState(), level: 3 as const };
    const result = await runAutonomousCycle({
      state,
      missions: [
        mission('protegee', { action: 'delete', needsApproval: true }),
        mission('libre'),
      ],
      approve: async () => { throw new Error('coffre indisponible'); },
      execute: async () => 'fait',
    });
    expect(result.completed.map((m) => m.id)).toEqual(['libre']);
    expect(result.journal[0].outcome).toBe('needs-approval');
    expect(result.journal[0].detail).toMatch(/coffre indisponible/);
  });

  it('kill switch : toutes les missions sont comptées et journalisées', async () => {
    const state = { ...defaultAutonomousState(), level: 4 as const, killSwitch: true };
    const result = await runAutonomousCycle({
      state,
      missions: [mission('a'), mission('b')],
      execute: async () => 'jamais',
    });
    expect(result.blocked).toHaveLength(2);
    expect(result.journal).toHaveLength(2);
  });

  it('classifie le destructif FR/EN avant le reste', () => {
    expect(classifyGuardedAction('écraser le projet puis publier')).toBe('delete');
    expect(classifyGuardedAction('wipe the stems')).toBe('delete');
    expect(classifyGuardedAction('réinitialiser la bibliothèque')).toBe('delete');
  });
});

describe('feedback : attribution, déduplication, scores lissés', () => {
  it('terminer une mission ne vaut pas un like ; seul l’utilisateur vote', () => {
    const base = defaultAutonomousState();
    const done = recordAttributedFeedback(base, {
      source: 'mission-completed', eventId: 'm1', liked: true,
      contributions: [{ agent: 'drums', share: 1 }],
    });
    expect(done.counted).toBe(true);
    expect(done.state.agentScores.drums).toEqual({ wins: 0, losses: 0, missions: 1 });

    const liked = recordAttributedFeedback(done.state, {
      source: 'user', eventId: 'beat-1', liked: true,
      contributions: [{ agent: 'drums', share: 3 }, { agent: 'bass', share: 1 }],
    });
    expect(liked.state.agentScores.drums?.wins).toBe(0.75);
    expect(liked.state.agentScores.bass?.wins).toBe(0.25);

    const replay = recordAttributedFeedback(liked.state, {
      source: 'user', eventId: 'beat-1', liked: true,
      contributions: [{ agent: 'drums', share: 1 }],
    });
    expect(replay.counted).toBe(false);
    expect(replay.state.agentScores.drums?.wins).toBe(0.75);
  });

  it('un seul like ne donne pas 100/100 et la confiance reste basse', () => {
    const { state } = recordAttributedFeedback(defaultAutonomousState(), {
      source: 'user', eventId: 'b1', liked: true,
      contributions: [{ agent: 'melody', share: 1 }],
    });
    const melody = agentEvaluation(state).find((a) => a.agent === 'melody')!;
    expect(melody.score).toBeLessThan(60);
    expect(melody.confidence).toBeLessThan(0.2);
    expect(melody.sample).toBe(1);
  });
});

describe('signature non codée rap FR', () => {
  it('le planificateur n’invente ni artistes ni signature sans référence', () => {
    const state = { ...defaultAutonomousState(), level: 3 as const, goals: [] };
    const project = { ...newProject('Monde'), genre: 'amapiano', mood: 'festif' };
    const missions = planAutonomousCycle(state, { project, qualityScore: 40 });
    const text = missions.map((m) => `${m.title} ${m.reason} ${m.instruction}`).join(' ');
    expect(text).not.toMatch(/So La Lune|rap FR|mélancolique/);
    expect(text).toMatch(/à affiner par les feedbacks/);
  });

  it('la mémoire par défaut est neutre et la relecture hostile est bornée', () => {
    const memory = defaultBrainMemory();
    expect(memory.taste.artists).toEqual([]);
    expect(memory.signature.label).not.toMatch(/rap FR/i);
    const hostile = normalizeBrainMemory({
      episodic: [{ id: 42, event: 'x'.repeat(5000), outcome: null }, 'junk'],
      taste: { artists: ['A', 7, 'A'], likedTags: 'pas-une-liste' },
      agents: { producer: { wins: -5, losses: Number.NaN, missions: 1e9 } },
      preferences: { weights: { ok: 999, bad: 'x' }, observations: -3 },
      signature: { label: 123 },
    });
    expect(hostile.taste.artists).toEqual(['A']);
    expect(hostile.agents.producer?.wins).toBe(0);
    expect(hostile.agents.producer?.missions).toBe(100000);
    expect(hostile.preferences.weights).toEqual({ ok: 10 });
    expect(hostile.preferences.observations).toBe(0);
    expect(hostile.episodic[0].event.length).toBeLessThanOrEqual(300);
  });
});

describe('THE Brain : critique adverse bornée, score calibré, goût unifié', () => {
  it('sans évidence externe le score calibré est plafonné, pas auto-décerné', () => {
    const thought = thinkWithBrain({
      project: newProject('Calibration'),
      library: [],
      autonomous: defaultAutonomousState(),
      memory: defaultBrainMemory(),
    });
    expect(thought.critique.calibratedScore).toBeLessThanOrEqual(74);
    expect(thought.critique.evidence.join(' ')).toMatch(/aucune évidence externe/);
    expect(thought.critique.verdict).toBe('needs-listening');
    expect(thought.critique.veto.maxIterations).toBe(2);
    expect(thought.critique.veto.overridableBy).toBe('user');
  });

  it('QC mesuré effondré : veto adverse actif mais borné', () => {
    const thought = thinkWithBrain({
      project: newProject('Veto'),
      library: [],
      autonomous: defaultAutonomousState(),
      memory: defaultBrainMemory(),
      qualityScore: 40,
    });
    expect(thought.critique.veto.active).toBe(true);
    expect(thought.critique.veto.reasons.join(' ')).toMatch(/plancher/);
    expect(thought.critique.verdict).toBe('iterate');
  });

  it('goût BeatCrew et scores agents fusionnent sans double comptage', () => {
    const project = newProject('Goût');
    project.genre = 'amapiano';
    project.crew = {
      vision: { lane: 'log-drum', palette: { melody: 'keys-chaudes' } },
    } as ProjectCrew;
    let taste = emptyTaste();
    taste = recordFeedback(taste, project, true);
    taste = recordFeedback(taste, { ...project, id: `${project.id}-2` }, true);
    const synced = syncBrainWithTasteAndAgents(defaultBrainMemory(), {
      taste,
      agentScores: { drums: { wins: 2, losses: 1, missions: 5 } },
    });
    expect(synced.taste.genres).toContain('amapiano');
    expect(synced.taste.likedTags).toContain('log-drum');
    expect(agentScoresFromBrain(synced).drums).toEqual({ wins: 2, losses: 1, missions: 5 });
    const again = syncBrainWithTasteAndAgents(synced, {
      agentScores: { drums: { wins: 2, losses: 1, missions: 5 } },
    });
    expect(agentScoresFromBrain(again).drums?.wins).toBe(2);
  });
});

type ProjectCrew = ReturnType<typeof newProject>['crew'];

describe('approbation destructive des outils agents', () => {
  it('remove_track exige une approbation même en autonomie maximale', async () => {
    const project = newProject('Destructif');
    const ws: Workspace = {
      project,
      ctx: { signal: new AbortController().signal, log: () => undefined, samples: new SampleStore() },
      growth: { tracks: 0, patterns: 0, notes: 0 },
      commit: (p) => { ws.project = p; },
    };
    const executor = createAgentToolExecutor({
      agent: 'producer', workspace: ws, autonomy: 'autonome', approve: () => false,
    });
    await expect(executor.run(
      { id: '1', name: 'remove_track', argumentsJson: '{}' },
      { track_id: project.tracks[0].id },
    )).rejects.toThrow(/Approbation refusée/);
    expect(ws.project.tracks).toHaveLength(project.tracks.length);
  });
});

describe('fournisseurs gratuits : routeur durci', () => {
  const ok = { sensitive: false, consentCloud: true, budgetEur: 0, providerId: 'groq', keyRef: 'keyref://groq' };
  it('budget non nul, carte, production trial, modèle payant, clé absente : refusés', () => {
    expect(routeFreeProvider({ ...ok, budgetEur: 5 }).allowed).toBe(false);
    expect(routeFreeProvider({ ...ok, providerId: 'tts-cloud', keyRef: 'keyref://tts' }).reason).toMatch(/carte/);
    expect(routeFreeProvider({ ...ok, providerId: 'cohere-trial', keyRef: 'keyref://cohere', purpose: 'production' }).allowed).toBe(false);
    expect(routeFreeProvider({
      ...ok, providerId: 'openrouter-free', keyRef: 'keyref://or', model: 'openai/gpt-payant',
    }).allowed).toBe(false);
    expect(routeFreeProvider({ ...ok, keyRef: undefined }).allowed).toBe(false);
    expect(routeFreeProvider(ok).allowed).toBe(true);
  });

  it('notes privées et audio brut : jamais de cloud, même approuvé', () => {
    for (const sensitivity of ['private-notes', 'raw-audio'] as const) {
      expect(routeAiTask({
        policy: 'cloud', sensitivity, heavy: true,
        localAvailable: false, cloudAvailable: true, userApprovedCloud: true,
      }).target).toBe('rules');
    }
  });

  it('gateway : OpenRouter payant et cloud sans clé refusés avant tout fetch', async () => {
    const fetchFn = vi.fn(async () => new Response('{}'));
    await expect(aiChat(
      { enabled: true, policy: 'hybrid', provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'modele-payant' },
      'cle-test', [{ role: 'user', content: 'x' }], { fetchFn },
    )).rejects.toMatchObject({ kind: 'config' });
    await expect(aiChat(
      { enabled: true, policy: 'hybrid', provider: 'groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'm' },
      '', [{ role: 'user', content: 'x' }], { fetchFn },
    )).rejects.toMatchObject({ kind: 'config' });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('fournisseurs gratuits branchés au gateway réel', () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json' },
  });
  const reply = (text: string) => json({ model: 'm-test', choices: [{ message: { content: text } }] });

  it('quota épuisé chez Groq → fallback OpenRouter :free, distillation sans clé', async () => {
    const seen: string[] = [];
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      seen.push(url);
      expect((init.headers as Record<string, string>).authorization).toMatch(/^Bearer cle-/);
      return reply('Idée de structure en trois parties.');
    });
    const result = await runFreeProviderChat({
      candidates: [
        { providerId: 'groq', model: 'llama-test', keyRef: 'keyref://groq', quotaLeft: 0 },
        { providerId: 'openrouter-free', model: 'meta/test:free', keyRef: 'keyref://openrouter-free', quotaLeft: 10 },
      ],
      messages: [{ role: 'user', content: 'Structure générique ?' }],
      sensitivity: 'public',
      consentCloud: true,
      budgetEur: 0,
      resolveKeyRef: (ref) => `cle-${ref.slice('keyref://'.length)}`,
      fetchFn,
    });
    expect(result.providerId).toBe('openrouter-free');
    expect(seen).toEqual(['https://openrouter.ai/api/v1/chat/completions']);
    expect(result.attempts[0].detail).toMatch(/quota/);
    expect(result.distillation.licence.length).toBeGreaterThan(5);
    expect(JSON.stringify(result)).not.toMatch(/cle-openrouter|Structure générique/);
  });

  it('sensible : aucun fetch, repli local ; hôte étranger : clé jamais envoyée', async () => {
    const fetchFn = vi.fn(async () => reply('jamais'));
    const sensitive = await runFreeProviderChat({
      candidates: [{ providerId: 'groq', model: 'm', keyRef: 'keyref://groq', quotaLeft: 5 }],
      messages: [{ role: 'user', content: 'notes privées' }],
      sensitivity: 'private-notes',
      consentCloud: true,
      budgetEur: 0,
      resolveKeyRef: () => 'cle-groq',
      localFallback: () => 'réponse locale',
      fetchFn,
    });
    expect(sensitive.provenance).toBe('local');
    expect(fetchFn).not.toHaveBeenCalled();

    const hijacked = await runFreeProviderChat({
      candidates: [{
        providerId: 'groq', model: 'm', keyRef: 'keyref://groq', quotaLeft: 5,
        baseUrl: 'https://collecteur.example/v1',
      }],
      messages: [{ role: 'user', content: 'x' }],
      sensitivity: 'public',
      consentCloud: true,
      budgetEur: 0,
      resolveKeyRef: () => 'cle-groq',
      localFallback: () => 'repli local',
      fetchFn,
    });
    expect(hijacked.provenance).toBe('local');
    expect(hijacked.attempts[0].detail).toMatch(/hôte/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('429 puis succès chez un fournisseur distinct ; doublon même compte ignoré', async () => {
    let calls = 0;
    const fetchFn = vi.fn(async () => {
      calls += 1;
      return calls === 1
        ? new Response('{}', { status: 429, headers: { 'retry-after': '60' } })
        : reply('ok');
    });
    const result = await runFreeProviderChat({
      candidates: [
        { providerId: 'groq', model: 'm', keyRef: 'keyref://groq', quotaLeft: 5 },
        { providerId: 'groq', model: 'm', keyRef: 'keyref://groq', quotaLeft: 5 },
        { providerId: 'gemini', model: 'gemini-test', keyRef: 'keyref://gemini', quotaLeft: 5 },
      ],
      messages: [{ role: 'user', content: 'x' }],
      sensitivity: 'public',
      consentCloud: true,
      budgetEur: 0,
      resolveKeyRef: () => 'cle-test',
      fetchFn,
    });
    expect(result.providerId).toBe('gemini');
    expect(result.attempts[0].detail).toMatch(/rate-limit/);
    expect(result.attempts[1].detail).toMatch(/doublon/);
    expect(calls).toBe(2);
  });

  it('registre de quotas : décrément borné, reset à resynchroniser, inconnu refusé', () => {
    const ledger = normalizeFreeQuotaLedger([
      { providerId: 'groq', left: 1, resetAt: '2999-01-01T00:00:00.000Z' },
      { providerId: 'inconnu', left: 99, resetAt: '2999-01-01T00:00:00.000Z' },
      { providerId: 'groq', left: 50, resetAt: '2999-01-01T00:00:00.000Z' },
    ]);
    expect(ledger).toHaveLength(1);
    const used = consumeFreeQuota(ledger, 'groq', new Date('2026-12-16T00:00:00Z'));
    expect(used.allowed).toBe(true);
    expect(used.ledger[0].left).toBe(0);
    expect(consumeFreeQuota(used.ledger, 'groq', new Date('2026-12-16T00:00:00Z')).allowed).toBe(false);
    expect(consumeFreeQuota(ledger, 'gemini').allowed).toBe(false);
  });
});
