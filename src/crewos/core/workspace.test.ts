import { describe, expect, it } from 'vitest';
import {
  backlinks, createInitialState, exportBundle, extractWikiLinks,
  globalSearch, reducer, validateBundle,
} from './workspace';
import { MODULE_COLLECTION_APPS, MODULE_COLLECTIONS, appIdForCollection } from './module-collections';
import { PHASE_MODULES } from './modules';

describe('collections légères (chunk d’entrée) = catalogue modules, sans dérive', () => {
  it('même mapping collection → app, même ordre', () => {
    expect(MODULE_COLLECTION_APPS.map(([c, id]) => [c, id]))
      .toEqual(PHASE_MODULES.map((m) => [m.collection, m.id]));
    expect(MODULE_COLLECTIONS).toEqual(PHASE_MODULES.map((m) => m.collection));
    for (const m of PHASE_MODULES) expect(appIdForCollection(m.collection)).toBe(m.id);
  });
});

describe('état initial', () => {
  it('contient des samples de démo jouables et des relations', () => {
    const s = createInitialState();
    expect(s.samples.length).toBeGreaterThanOrEqual(6);
    expect(s.samples.every((x) => x.kind === 'demo' && x.demoRecipe)).toBe(true);
    expect(s.relations.length).toBeGreaterThan(0);
    expect(s.learning.feedback).toEqual([]);
  });
});

describe('interconnexions cross-app', () => {
  it('sample → nouvelle idée (relation + inbox + activité)', () => {
    const s0 = createInitialState();
    const sample = s0.samples[2]!;
    const s1 = reducer(s0, { type: 'cross/sampleToIdea', sampleId: sample.id });
    const idea = s1.ideas.find((i) => i.sampleIds.includes(sample.id) && i.title.includes(sample.name));
    expect(idea).toBeTruthy();
    expect(s1.relations.some((r) => r.from.id === sample.id && r.to.id === idea!.id)).toBe(true);
    expect(s1.inbox[0]!.toApp).toBe('ideacatcher');
    expect(s1.activity[0]!.message).toContain('IdeaCatcher');
  });

  it('sample → idée existante, sans doublon', () => {
    const s0 = createInitialState();
    const idea = s0.ideas[0]!;
    const sample = s0.samples.find((x) => !idea.sampleIds.includes(x.id))!;
    const s1 = reducer(s0, { type: 'cross/sampleToIdea', sampleId: sample.id, ideaId: idea.id });
    const s2 = reducer(s1, { type: 'cross/sampleToIdea', sampleId: sample.id, ideaId: idea.id });
    const updated = s2.ideas.find((i) => i.id === idea.id)!;
    expect(updated.sampleIds.filter((id) => id === sample.id)).toHaveLength(1);
  });

  it('objet → agent : tâche créée avec contexte et réponse locale', () => {
    const s0 = createInitialState();
    const sample = s0.samples[0]!;
    const s1 = reducer(s0, {
      type: 'cross/sendToAgent', agentId: 'batterie', prompt: 'Groove ?',
      context: [{ kind: 'sample', id: sample.id, label: sample.name }],
      fromApp: 'samplevault',
    });
    expect(s1.tasks).toHaveLength(1);
    expect(s1.tasks[0]!.output).toContain(sample.name);
    expect(s1.tasks[0]!.engine).toBe('local');
    expect(s1.relations.some((r) => r.to.kind === 'task')).toBe(true);
  });

  it('idée → note, idée → release, tâche → note/idée', () => {
    let s = createInitialState();
    const idea = s.ideas[0]!;
    s = reducer(s, { type: 'cross/ideaToNote', ideaId: idea.id });
    expect(s.notes.some((n) => n.title === idea.title)).toBe(true);
    s = reducer(s, { type: 'cross/ideaToRelease', ideaId: idea.id });
    expect(s.releases.some((r) => r.ideaId === idea.id)).toBe(true);
    expect(s.ideas.find((i) => i.id === idea.id)!.status).toBe('arrangée');

    s = reducer(s, {
      type: 'cross/sendToAgent', agentId: 'mix', prompt: 'Conseil mix',
      context: [], fromApp: 'agenthub',
    });
    const task = s.tasks[0]!;
    const notesBefore = s.notes.length;
    s = reducer(s, { type: 'cross/taskToMind', taskId: task.id });
    expect(s.notes.length).toBe(notesBefore + 1);
    const ideasBefore = s.ideas.length;
    s = reducer(s, { type: 'cross/taskToIdea', taskId: task.id });
    expect(s.ideas.length).toBe(ideasBefore + 1);
  });

  it('objet → MindCrew crée une fiche liée', () => {
    const s0 = createInitialState();
    const sample = s0.samples[5]!;
    const s1 = reducer(s0, {
      type: 'cross/sendToMind',
      ref: { kind: 'sample', id: sample.id, label: sample.name },
      fromApp: 'samplevault',
    });
    expect(s1.notes[0]!.title).toContain(sample.name);
    expect(s1.notes[0]!.body).toContain('92');
  });
});

describe('apprentissage', () => {
  it('feedback sur sample ajuste le profil de goût', () => {
    const s0 = createInitialState();
    const sample = s0.samples[0]!;
    const s1 = reducer(s0, {
      type: 'learning/feedback', targetKind: 'sample', targetId: sample.id, useful: true,
    });
    expect(s1.learning.feedback).toHaveLength(1);
    expect(s1.learning.taste[sample.type]).toBe(1);
  });

  it('correction BPM appliquée, journalisée, estimation effacée', () => {
    let s = createInitialState();
    const sample = { ...s.samples[0]!, bpm: 140, bpmEstimated: true };
    s = reducer(s, { type: 'sample/update', id: sample.id, patch: { bpm: 140, bpmEstimated: true } });
    s = reducer(s, { type: 'learning/correction', sampleId: sample.id, field: 'bpm', to: '92' });
    const updated = s.samples.find((x) => x.id === sample.id)!;
    expect(updated.bpm).toBe(92);
    expect(updated.bpmEstimated).toBe(false);
    expect(s.learning.corrections[0]).toMatchObject({ field: 'bpm', from: '140', to: '92' });
  });

  it('EarLab adaptatif : erreurs par intervalle enregistrées', () => {
    let s = createInitialState();
    s = reducer(s, { type: 'ear/record', correct: false, intervalId: 'triton' });
    s = reducer(s, { type: 'ear/record', correct: true, intervalId: 'triton' });
    expect(s.learning.earErrors.triton).toBe(1);
    expect(s.learning.earAttempts.triton).toBe(2);
    expect(s.ear.total).toBe(2);
  });
});

describe('recherche globale et liens', () => {
  it('trouve samples, idées et notes', () => {
    const s = createInitialState();
    expect(globalSearch(s, 'kick').some((h) => h.ref.kind === 'sample')).toBe(true);
    expect(globalSearch(s, 'nocturne').some((h) => h.ref.kind === 'idea')).toBe(true);
    expect(globalSearch(s, 'second cerveau').some((h) => h.ref.kind === 'note')).toBe(true);
    expect(globalSearch(s, '')).toEqual([]);
  });

  it('extrait les [[liens]] et calcule les backlinks', () => {
    const s = createInitialState();
    expect(extractWikiLinks('voir [[A]] et [[B C]]')).toEqual(['A', 'B C']);
    const welcome = s.notes.find((n) => n.title === 'Bienvenue dans CrewOS')!;
    expect(backlinks(s, welcome).length).toBeGreaterThan(0);
  });
});

describe('bundle SyncBridge', () => {
  it('export → import valide, aller-retour', () => {
    const s = createInitialState();
    const raw = JSON.stringify(exportBundle(s));
    const result = validateBundle(raw);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.state.samples).toHaveLength(s.samples.length);
  });

  it('rejette format inconnu, JSON cassé et secrets', () => {
    expect(validateBundle('pas du json').ok).toBe(false);
    expect(validateBundle(JSON.stringify({ format: 'autre' })).ok).toBe(false);
    const s = createInitialState() as unknown as Record<string, unknown>;
    const poisoned = JSON.stringify({
      format: 'crewos-bundle', bundleVersion: 1, exportedAt: 'x',
      includesAudioBlobs: false,
      state: { ...s, apiKey: 'sk-secret' },
    });
    const result = validateBundle(poisoned);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('secret');
  });

  it('import externe > 5 Mo toujours refusé (le plafond interne ne le remplace pas)', () => {
    const s = createInitialState();
    s.notes[0]!.body = 'x'.repeat(6 * 1024 * 1024);
    const result = validateBundle(JSON.stringify(exportBundle(s)));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/trop gros/);
  });

  it('le bundle exporté ne contient aucun champ de clé', () => {
    const raw = JSON.stringify(exportBundle(createInitialState()));
    expect(raw).not.toMatch(/apiKey|authorization/i);
  });
});
