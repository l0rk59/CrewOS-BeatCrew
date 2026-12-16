import { describe, expect, it } from 'vitest';
import { AGENT_TOOLS, type AgentProfile } from './agentos';
import {
  MODULE_FLOWS, auditConnectivity, buildResourceApprovalState, buildTastePropagationState,
  buildWorkflowState, dashboardInsights, executeMissionState, guardrailCheck,
  planAutonomousStudio, runAutonomousStudio, universalSearch,
} from './connectivity';
import { exportCrewLink, mergeCrewLink, validateCrewLink } from './crewlink';
import type { ModuleRecord } from './types';
import { createInitialState, exportBundle, newId, reducer, validateBundle } from './workspace';

const profile: AgentProfile = {
  id: 'test', name: 'Test', role: 'Production', personality: 'direct', skills: ['production'],
  tools: [...AGENT_TOOLS], autonomy: 'autonome borné', budgetTokens: 12000, routing: 'hybride',
};

function record(collection: ModuleRecord['collection'], title: string, linkedIds: string[] = [], data: Record<string, unknown> = {}): ModuleRecord {
  const t = Date.now();
  return { id: newId(collection), collection, title, status: 'en cours', notes: '', tags: [], linkedIds, data, sourceApp: 'hub', createdAt: t, updatedAt: t };
}

describe('connectivité de bout en bout', () => {
  it('déclare un flux pour chaque module phases 1-7', () => {
    expect(MODULE_FLOWS.length).toBeGreaterThanOrEqual(65);
    expect(new Set(MODULE_FLOWS.map((f) => f.app)).size).toBe(MODULE_FLOWS.length);
  });

  it('parcours sample -> chop/kit -> idée -> mission -> mix/droits/release/store/promo', () => {
    let state = createInitialState();
    const sample = state.samples[0]!;
    const chop = record('chops', 'Chop kick', [sample.id]);
    const kit = record('kits', 'Kit rap FR', [sample.id, chop.id]);
    state = reducer(state, { type: 'module/add', record: chop });
    state = reducer(state, { type: 'module/add', record: kit });
    state = reducer(state, { type: 'cross/sampleToIdea', sampleId: sample.id });
    const idea = state.ideas[0]!;
    state = executeMissionState(state, `Beat autour de ${idea.title}`, profile, true);
    expect(state.agentMissions.length).toBeGreaterThan(0);
    expect(state.kits.length).toBeGreaterThan(1);
    expect(state.mixChecks.length).toBeGreaterThan(0);
    const mission = state.agentMissions[0]!;
    for (const collection of ['arrangements', 'rights', 'listings', 'promoClips'] as const) {
      state = reducer(state, { type: 'module/add', record: record(collection, `${collection} parcours`, [idea.id, mission.id]) });
    }
    state = reducer(state, { type: 'cross/ideaToRelease', ideaId: idea.id });
    const audit = auditConnectivity(state);
    expect(audit.issues.filter((i) => i.severity === 'erreur')).toEqual([]);
    expect(universalSearch(state, 'melancolique').length).toBeGreaterThan(0);
    expect(dashboardInsights(state).connectivity.errors).toBe(0);
  });

  it('Spotify goût -> GenreAtlas/Signature/agents et ressource -> licence -> SampleVault', () => {
    let state = createInitialState();
    state = buildTastePropagationState(state, { artists: { 'So La Lune': 10 }, genres: { 'rap français': 10 } });
    expect(state.genres.length).toBe(1);
    expect(state.signatures.length).toBe(1);
    expect(state.learning.taste['rap français']).toBeGreaterThan(0);
    const hunt = record('resourceHunts', 'kick.wav', [], { name: 'kick.wav', licence: 'CC0', source: 'Freesound', sizeBytes: 1234 });
    state = reducer(state, { type: 'module/add', record: hunt });
    const approved = buildResourceApprovalState(state, hunt.id, 'sample');
    expect(approved.ok).toBe(true);
    expect(approved.state.samples.some((s) => s.name === 'kick.wav')).toBe(true);
    expect(approved.state.rights.length).toBeGreaterThan(0);
    const ambiguous = record('resourceHunts', 'loop.wav', [], { name: 'loop.wav', licence: 'inconnue', source: 'web', sizeBytes: 10 });
    const blocked = buildResourceApprovalState(reducer(approved.state, { type: 'module/add', record: ambiguous }), ambiguous.id, 'sample');
    expect(blocked.ok).toBe(false);
  });

  it('note MindCrew -> CrewLink -> fusion relations et goût idempotent', () => {
    const state = createInitialState();
    const note = state.notes[0]!;
    const doc = exportCrewLink(state, { only: [{ kind: 'note', id: note.id, label: note.title }] });
    const raw = JSON.stringify(doc);
    expect(validateCrewLink(raw).ok).toBe(true);
    const empty = createInitialState();
    empty.notes = []; empty.relations = []; empty.learning.taste = {};
    const once = mergeCrewLink(empty, doc);
    const twice = mergeCrewLink(once.state, doc);
    expect(once.state.notes.some((n) => n.id === note.id)).toBe(true);
    expect(twice.state.learning.taste).toEqual(once.state.learning.taste);
  });

  it('snapshot/rollback bundle et automation release prête', () => {
    let state = createInitialState();
    const bundle = JSON.stringify(exportBundle(state));
    const restored = validateBundle(bundle);
    expect(restored.ok).toBe(true);
    const rule = record('automations', 'Snapshot release', [], { rule: { trigger: 'release', condition: 'droits cleared', action: 'snapshot' } });
    state = reducer(state, { type: 'module/add', record: rule });
    const release = state.releases[0]!;
    state = reducer(state, { type: 'release/update', id: release.id, patch: { status: 'prête' } });
    expect(state.snapshots.length).toBeGreaterThan(0);
    expect(state.inbox.some((m) => m.fromApp === 'automationstudio')).toBe(true);
  });

  it('workflow template crée idée/release/modules reliés', () => {
    const state = buildWorkflowState(createInitialState(), 'rap-melancolique');
    expect(state.kits.length).toBeGreaterThan(0);
    expect(state.rights.length).toBeGreaterThan(0);
    expect(auditConnectivity(state).issues.filter((i) => i.severity === 'erreur')).toEqual([]);
  });
});

describe('Autonomous Studio Mode', () => {
  it('planificateur choisit focus, budget et garde-fous', () => {
    const state = createInitialState();
    const plan = planAutonomousStudio(state, { level: 'autonome studio', online: true, quality: 'max', cloudCallsToday: 0, dailyCloudBudget: 5 });
    expect(plan.focusTitle).toBeTruthy();
    expect(plan.steps.at(-1)?.approvalRequired).toBe(true);
    expect(plan.budget.cloudCalls).toBe(1);
    expect(guardrailCheck('publier', 'autonome studio').approvalRequired).toBe(true);
    expect(guardrailCheck('créer brouillon', 'autonome créatif').ok).toBe(true);
    expect(guardrailCheck('créer brouillon', 'assisté').approvalRequired).toBe(true);
  });

  it('run autonome crée livrables reliés, bloque publication, anti-boucle et kill switch', () => {
    const state = createInitialState();
    const now = Date.now();
    const out = runAutonomousStudio(state, { level: 'autonome studio', now, online: true });
    expect(out.ok).toBe(true);
    expect(out.state.agentMissions.length).toBeGreaterThan(0);
    expect(out.state.mixChecks.length).toBeGreaterThan(0);
    expect(out.state.rights.length).toBeGreaterThan(0);
    expect(out.state.listings.length).toBe(0);
    const again = runAutonomousStudio(out.state, { level: 'autonome studio', now: now + 1000, online: true });
    expect(again.ok).toBe(false);
    expect(again.reason).toContain('Anti-boucle');
    const killed = runAutonomousStudio(state, { level: 'autonome studio', killSwitch: true });
    expect(killed.ok).toBe(false);
  });

  it('assisté propose sans créer de livrables, reprise détectée', () => {
    let state = createInitialState();
    const assisted = runAutonomousStudio(state, { level: 'assisté' });
    expect(assisted.ok).toBe(true);
    expect(assisted.state.kits.length).toBe(0);
    state = reducer(state, { type: 'module/add', record: { ...record('agentMissions', 'Run pause'), status: 'pause', data: { kind: 'autonomous-run' } } });
    const plan = planAutonomousStudio(state, { level: 'autonome créatif' });
    expect(plan.resumeFrom).toBeTruthy();
  });
});
