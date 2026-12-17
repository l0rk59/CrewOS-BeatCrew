/**
 * CrewOS — noyau partagé : état initial, reducer, actions cross-app,
 * recherche globale, liens MindCrew, export/import de bundle validé.
 *
 * Tout est pur et testable (voir workspace.test.ts) : les modules UI ne font
 * que dispatcher des actions. C'est le « bus » commun de l'écosystème.
 */
import { agentById, localEngine } from './agents';
import type {
  ActivityEvent, AgentTask, AppId, ChecklistItem, EntityKind, EntityRef,
  Idea, InboxItem, ModuleCollection, ModuleRecord, Note, Relation, Release, Sample, SharedFile, WorkspaceState,
} from './types';
import { MODULE_COLLECTIONS, appIdForCollection } from './module-collections';
import { APP_LABELS } from './types';

let counter = 0;
export function newId(prefix: string): string {
  counter += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${rand}`;
}

const now = () => Date.now();

/* ------------------------------------------------------------------ */
/* État initial + données de démo                                      */
/* ------------------------------------------------------------------ */

function demoPeaks(seed: number, n = 72): number[] {
  const out: number[] = [];
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) % 2147483648;
    const env = Math.exp(-i / (n * 0.55));
    out.push(Math.min(1, Math.max(0.04, env * (0.35 + (x / 2147483648) * 0.75))));
  }
  return out;
}

export function createInitialState(): WorkspaceState {
  const t = now();
  const mk = (
    name: string, recipe: Sample['demoRecipe'], type: Sample['type'],
    durationSec: number, bpm: number | undefined, key: string | undefined,
    tags: string[], seed: number,
  ): Sample => ({
    id: newId('sample'), name, kind: 'demo', demoRecipe: recipe,
    sizeBytes: 0, durationSec, peaks: demoPeaks(seed),
    bpm, musicalKey: key, type, tags, favorite: false,
    sourceApp: 'samplevault', createdAt: t, updatedAt: t,
  });

  const samples: Sample[] = [
    mk('Kick punchy démo', 'kick', 'kick', 0.45, undefined, undefined, ['démo', 'punchy'], 11),
    mk('Snare claquant démo', 'snare', 'snare', 0.35, undefined, undefined, ['démo'], 23),
    mk('Hat fermé démo', 'hat', 'hat', 0.12, undefined, undefined, ['démo', 'aigu'], 37),
    mk('Clap large démo', 'clap', 'percussion', 0.5, undefined, undefined, ['démo'], 41),
    mk('Basse sub La démo', 'bass', 'basse', 1.2, undefined, 'La mineur', ['démo', 'sub'], 53),
    mk('Pad La mineur démo', 'pad', 'accord', 2.4, 92, 'La mineur', ['démo', 'nappe'], 67),
    mk('Arpège cristallin démo', 'arp', 'mélodie', 1.6, 120, 'Do majeur', ['démo', 'arpège'], 71),
    mk('Pluck mélodique démo', 'pluck', 'mélodie', 0.9, 100, 'Ré mineur', ['démo'], 83),
  ];

  const idea1: Idea = {
    id: newId('idea'), title: 'Boucle nocturne',
    description: 'Pad sombre + kick sec, ambiance trajet de nuit.',
    chords: 'Am – F – C – G', bpm: 92, musicalKey: 'La mineur',
    mood: 'nocturne, mélancolique', status: 'en cours',
    sampleIds: [samples[5]!.id, samples[0]!.id],
    sourceApp: 'ideacatcher', createdAt: t, updatedAt: t,
  };
  const idea2: Idea = {
    id: newId('idea'), title: 'Refrain qui monte',
    description: 'Arpège clair, basse qui répond au kick.',
    chords: 'C – G – Am – F',
    bpm: 120, musicalKey: 'Do majeur', mood: 'lumineux', status: 'brute',
    sampleIds: [samples[6]!.id],
    sourceApp: 'ideacatcher', createdAt: t, updatedAt: t,
  };

  const notes: Note[] = [
    {
      id: newId('note'), title: 'Bienvenue dans CrewOS',
      body: 'Ceci est ton second cerveau musical. Lie tes notes avec [[Références sonores]] et [[Processus de mix]], rattache des samples à tes idées, et demande conseil aux agents dans AgentHub.\n\nTout est local-first : tes données restent sur ton appareil.',
      tags: ['crewos', 'démarrage'], sourceApp: 'mindcrew', createdAt: t, updatedAt: t,
    },
    {
      id: newId('note'), title: 'Références sonores',
      body: 'Textures à explorer : vinyle craquant, pad analogique, drums secs années 90. Voir aussi [[Bienvenue dans CrewOS]].',
      tags: ['références'], sourceApp: 'mindcrew', createdAt: t, updatedAt: t,
    },
    {
      id: newId('note'), title: 'Processus de mix',
      body: '1. Volumes à plat.\n2. Nettoyage des graves.\n3. Espace (reverb/delay) en envois.\n4. Comparaison A/B avec [[Références sonores]].',
      tags: ['mix', 'processus'], sourceApp: 'mindcrew', createdAt: t, updatedAt: t,
    },
  ];

  const releases: Release[] = [{
    id: newId('release'), title: 'Premier EP (exemple)', artist: 'Lorenzo',
    status: 'production', releaseDate: '', platforms: ['Spotify', 'YouTube'],
    checklist: defaultChecklist().map((c, i) => ({ ...c, done: i < 2 })),
    ideaId: idea1.id, sourceApp: 'releasedeck', createdAt: t, updatedAt: t,
  }];

  return {
    version: 1,
    samples,
    ideas: [idea1, idea2],
    notes,
    tasks: [],
    releases,
    files: [],
    inbox: [{
      id: newId('inbox'), fromApp: 'hub', toApp: 'hub',
      title: 'Bienvenue dans CrewOS',
      body: 'Explore SampleVault, envoie un sample vers une idée ou un agent, et regarde l’activité partagée se remplir ici.',
      read: false, createdAt: t,
    }],
    activity: [{
      id: newId('act'), appId: 'hub',
      message: 'Workspace CrewOS créé avec des samples de démo synthétisés.',
      createdAt: t,
    }],
    relations: [
      rel(refOf('sample', samples[5]!), refOf('idea', idea1), 'rattaché à'),
      rel(refOf('sample', samples[0]!), refOf('idea', idea1), 'rattaché à'),
      rel(refOf('sample', samples[6]!), refOf('idea', idea2), 'rattaché à'),
      rel(refOf('idea', idea1), refOf('release', releases[0]!), 'devient'),
    ],
    ...Object.fromEntries(MODULE_COLLECTIONS.map((c) => [c, []])) as unknown as Record<ModuleCollection, ModuleRecord[]>,
    ear: { total: 0, correct: 0, streak: 0, bestStreak: 0 },
    learning: { feedback: [], corrections: [], taste: {}, earErrors: {}, earAttempts: {} },
  };
}

export function emptyLearning() {
  return { feedback: [], corrections: [], taste: {}, earErrors: {}, earAttempts: {} };
}

export function defaultChecklist(): ChecklistItem[] {
  return [
    'Composition terminée', 'Arrangement validé', 'Mix terminé', 'Mastering terminé',
    'Pochette prête', 'Métadonnées (titre, crédits, ISRC)', 'Distribution programmée',
    'Annonce réseaux sociaux',
  ].map((label) => ({ id: newId('chk'), label, done: false }));
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export function refOf(
  kind: EntityKind,
  e: { id: string; name?: string; title?: string },
): EntityRef {
  return { kind, id: e.id, label: e.name || e.title || e.id };
}

function rel(from: EntityRef, to: EntityRef, label: string): Relation {
  return { id: newId('rel'), from, to, label, createdAt: now() };
}

function act(appId: AppId, message: string, ref?: EntityRef): ActivityEvent {
  return { id: newId('act'), appId, message, ref, createdAt: now() };
}

function inboxMsg(fromApp: AppId, toApp: AppId, title: string, body: string, ref?: EntityRef): InboxItem {
  return { id: newId('inbox'), fromApp, toApp, title, body, ref, read: false, createdAt: now() };
}

function findRef(state: WorkspaceState, kind: EntityKind, id: string): EntityRef | null {
  const pools: Record<EntityKind, { id: string }[]> = {
    sample: state.samples, idea: state.ideas, note: state.notes,
    task: state.tasks, release: state.releases, file: state.files,
    module: MODULE_COLLECTIONS.flatMap((c) => state[c] ?? []),
  };
  const found = pools[kind].find((e) => e.id === id) as
    | ({ id: string } & Record<string, unknown>) | undefined;
  if (!found) return null;
  if (kind === 'task') {
    const task = found as unknown as AgentTask;
    return { kind, id, label: `${agentById(task.agentId).name} : ${task.prompt.slice(0, 40) || 'conseil'}` };
  }
  return refOf(kind, found);
}

function describeForNote(state: WorkspaceState, ref: EntityRef): string {
  switch (ref.kind) {
    case 'sample': {
      const s = state.samples.find((x) => x.id === ref.id);
      if (!s) return '';
      return [
        `Sample **${s.name}** (${s.type}, ${s.durationSec.toFixed(1)} s)`,
        s.bpm ? `BPM : ${s.bpm}${s.bpmEstimated ? ' (estimé, à confirmer)' : ''}` : '',
        s.musicalKey ? `Tonalité : ${s.musicalKey}` : '',
        s.tags.length ? `Tags : ${s.tags.join(', ')}` : '',
      ].filter(Boolean).join('\n');
    }
    case 'idea': {
      const i = state.ideas.find((x) => x.id === ref.id);
      if (!i) return '';
      return [
        i.description, i.chords ? `Accords : ${i.chords}` : '',
        i.bpm ? `BPM : ${i.bpm}` : '', i.musicalKey ? `Tonalité : ${i.musicalKey}` : '',
        i.mood ? `Mood : ${i.mood}` : '',
      ].filter(Boolean).join('\n');
    }
    case 'task': {
      const t = state.tasks.find((x) => x.id === ref.id);
      return t ? t.output : '';
    }
    case 'release': {
      const r = state.releases.find((x) => x.id === ref.id);
      if (!r) return '';
      const done = r.checklist.filter((c) => c.done).length;
      return `Release **${r.title}** — statut ${r.status}, checklist ${done}/${r.checklist.length}.`;
    }
    case 'module': {
      const m = MODULE_COLLECTIONS.flatMap((c) => state[c] ?? []).find((x) => x.id === ref.id);
      return m ? `${m.title} — ${m.status}\n${m.notes}\n${JSON.stringify(m.data).slice(0, 1200)}` : ref.label;
    }
    default:
      return ref.label;
  }
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

export type Action =
  | { type: 'sample/add'; sample: Sample; file?: SharedFile }
  | { type: 'sample/update'; id: string; patch: Partial<Sample> }
  | { type: 'sample/delete'; id: string }
  | { type: 'idea/add'; idea: Idea }
  | { type: 'idea/update'; id: string; patch: Partial<Idea> }
  | { type: 'idea/delete'; id: string }
  | { type: 'note/add'; note: Note }
  | { type: 'note/update'; id: string; patch: Partial<Note> }
  | { type: 'note/delete'; id: string }
  | { type: 'release/add'; release: Release }
  | { type: 'release/update'; id: string; patch: Partial<Release> }
  | { type: 'release/delete'; id: string }
  | { type: 'task/add'; task: AgentTask }
  | { type: 'task/delete'; id: string }
  | { type: 'learning/feedback'; targetKind: 'sample' | 'idea' | 'note' | 'task' | 'release' | 'file' | 'suggestion'; targetId: string; useful: boolean; note?: string }
  | { type: 'learning/correction'; sampleId: string; field: 'tags' | 'bpm' | 'musicalKey' | 'type'; to: string }
  | { type: 'file/register'; file: SharedFile }
  | { type: 'file/delete'; id: string }
  | { type: 'inbox/markRead'; id: string }
  | { type: 'inbox/markAllRead' }
  | { type: 'ear/record'; correct: boolean; intervalId?: string }
  // --- interconnexions cross-app ---
  | { type: 'cross/sampleToIdea'; sampleId: string; ideaId?: string }
  | { type: 'cross/sendToAgent'; agentId: string; prompt: string; context: EntityRef[]; fromApp: AppId }
  | { type: 'cross/sendToMind'; ref: EntityRef; fromApp: AppId }
  | { type: 'cross/ideaToNote'; ideaId: string }
  | { type: 'cross/ideaToRelease'; ideaId: string }
  | { type: 'cross/taskToMind'; taskId: string }
  | { type: 'cross/taskToIdea'; taskId: string }
  | { type: 'cross/link'; from: EntityRef; to: EntityRef; label: string }
  | { type: 'learning/tasteSeed'; weights: Record<string, number>; source: string }
  | { type: 'workspace/import'; state: WorkspaceState }
  | { type: 'workspace/replace'; state: WorkspaceState; message: string }
  // Adoption silencieuse d'un état écrit par un autre onglet : aucun ajout
  // d'activité/inbox, sinon chaque onglet réécrirait et rebroadcasterait
  // en boucle (voir garde multi-onglet dans persistence.ts).
  | { type: 'workspace/sync'; state: WorkspaceState }
  | { type: 'module/add'; record: ModuleRecord }
  | { type: 'module/update'; collection: ModuleCollection; id: string; patch: Partial<ModuleRecord> }
  | { type: 'module/delete'; collection: ModuleCollection; id: string }
  | { type: 'workspace/reset' };

function touch<T extends { updatedAt: number }>(e: T): T {
  return { ...e, updatedAt: now() };
}

function stripLinkedIds(state: WorkspaceState, id: string): WorkspaceState {
  const patch: Record<string, ModuleRecord[]> = {};
  for (const c of MODULE_COLLECTIONS) {
    patch[c] = (state[c] ?? []).map((r) => r.linkedIds.includes(id) ? { ...r, linkedIds: r.linkedIds.filter((x) => x !== id) } : r);
  }
  return { ...state, ...patch } as WorkspaceState;
}

function applyAutomations(state: WorkspaceState, event: string): WorkspaceState {
  const rules = state.automations ?? [];
  if (!rules.length) return state;
  let next = state;
  const nowMs = now();
  for (const rule of rules) {
    const data = rule.data as { rule?: { trigger?: string; condition?: string; action?: string }; lastRunAt?: number };
    const trigger = data.rule?.trigger?.toLowerCase() ?? '';
    if (!trigger || !event.toLowerCase().includes(trigger)) continue;
    if (data.lastRunAt && nowMs - data.lastRunAt < 60000) continue;
    const actionLabel = data.rule?.action ?? 'snapshot';
    const snapshotState = JSON.parse(JSON.stringify(next)) as Record<string, unknown>;
    delete snapshotState.snapshots; delete snapshotState.backups; delete snapshotState.automations;
    const snapshot: ModuleRecord = {
      id: newId('snapshots'), collection: 'snapshots',
      title: `Automation : ${rule.title}`, status: 'validé',
      notes: `Déclenchée par ${event}; action ${actionLabel}; condition ${data.rule?.condition ?? 'aucune'}.`,
      tags: ['automation'], linkedIds: [rule.id], data: { state: snapshotState, event, action: actionLabel },
      sourceApp: 'automationstudio', createdAt: nowMs, updatedAt: nowMs,
    };
    next = {
      ...next,
      snapshots: [snapshot, ...(next.snapshots ?? [])],
      automations: (next.automations ?? []).map((r) => r.id === rule.id
        ? touch({ ...r, data: { ...r.data, lastRunAt: nowMs, lastEvent: event } }) : r),
      inbox: [inboxMsg('automationstudio', 'hub', 'Automation exécutée', `${rule.title} → ${actionLabel} (${event})`, { kind: 'module', id: snapshot.id, label: snapshot.title }), ...next.inbox],
      activity: [act('automationstudio', `Automation « ${rule.title} » exécutée sur ${event}.`, { kind: 'module', id: snapshot.id, label: snapshot.title }), ...next.activity],
      relations: [rel({ kind: 'module', id: rule.id, label: rule.title }, { kind: 'module', id: snapshot.id, label: snapshot.title }, 'déclenche'), ...next.relations],
    };
  }
  return next;
}

export function reducer(state: WorkspaceState, action: Action): WorkspaceState {
  switch (action.type) {
    case 'sample/add': {
      const s = action.sample;
      return {
        ...state,
        samples: [s, ...state.samples],
        files: action.file ? [action.file, ...state.files] : state.files,
        activity: [act('samplevault', `Sample « ${s.name} » importé dans SampleVault.`, refOf('sample', s)), ...state.activity],
      };
    }
    case 'sample/update':
      return { ...state, samples: state.samples.map((s) => (s.id === action.id ? touch({ ...s, ...action.patch }) : s)) };
    case 'sample/delete': {
      const s = state.samples.find((x) => x.id === action.id);
      return {
        ...state,
        samples: state.samples.filter((x) => x.id !== action.id),
        ideas: state.ideas.map((i) => ({ ...i, sampleIds: i.sampleIds.filter((id) => id !== action.id) })),
        relations: state.relations.filter((r) => r.from.id !== action.id && r.to.id !== action.id),
        activity: s ? [act('samplevault', `Sample « ${s.name} » supprimé.`), ...state.activity] : state.activity,
        ...Object.fromEntries(MODULE_COLLECTIONS.map((c) => [c, (state[c] ?? []).map((r) => ({ ...r, linkedIds: r.linkedIds.filter((id) => id !== action.id) }))])) ,
      };
    }
    case 'idea/add':
      return {
        ...state, ideas: [action.idea, ...state.ideas],
        activity: [act('ideacatcher', `Idée « ${action.idea.title} » capturée.`, refOf('idea', action.idea)), ...state.activity],
      };
    case 'idea/update':
      return { ...state, ideas: state.ideas.map((i) => (i.id === action.id ? touch({ ...i, ...action.patch }) : i)) };
    case 'idea/delete':
      return stripLinkedIds({
        ...state,
        ideas: state.ideas.filter((i) => i.id !== action.id),
        releases: state.releases.map((r) => r.ideaId === action.id ? { ...r, ideaId: undefined } : r),
        relations: state.relations.filter((r) => r.from.id !== action.id && r.to.id !== action.id),
      }, action.id);
    case 'note/add':
      return {
        ...state, notes: [action.note, ...state.notes],
        activity: [act('mindcrew', `Note « ${action.note.title} » créée dans MindCrew.`, refOf('note', action.note)), ...state.activity],
      };
    case 'note/update':
      return { ...state, notes: state.notes.map((n) => (n.id === action.id ? touch({ ...n, ...action.patch }) : n)) };
    case 'note/delete':
      return stripLinkedIds({
        ...state,
        notes: state.notes.filter((n) => n.id !== action.id),
        relations: state.relations.filter((r) => r.from.id !== action.id && r.to.id !== action.id),
      }, action.id);
    case 'release/add':
      return {
        ...state, releases: [action.release, ...state.releases],
        activity: [act('releasedeck', `Release « ${action.release.title} » créée.`, refOf('release', action.release)), ...state.activity],
      };
    case 'release/update': {
      const next = { ...state, releases: state.releases.map((r) => (r.id === action.id ? touch({ ...r, ...action.patch }) : r)) };
      return action.patch.status === 'prête' ? applyAutomations(next, 'release prête') : next;
    }
    case 'release/delete':
      return stripLinkedIds({ ...state, releases: state.releases.filter((r) => r.id !== action.id), relations: state.relations.filter((r) => r.from.id !== action.id && r.to.id !== action.id) }, action.id);
    case 'task/add': {
      const task = action.task;
      return {
        ...state,
        tasks: [task, ...state.tasks],
        relations: [
          ...task.context.map((c) => rel(c, { kind: 'task' as const, id: task.id, label: task.prompt }, 'analysé par')),
          ...state.relations,
        ],
        inbox: [inboxMsg(task.sourceApp, 'agenthub',
          `${agentById(task.agentId).name} (${agentById(task.agentId).role}) a répondu`,
          `Moteur : ${task.engineLabel ?? task.engine}.`,
          { kind: 'task', id: task.id, label: task.prompt }), ...state.inbox],
        activity: [act('agenthub',
          `${agentById(task.agentId).name} a traité une demande via ${task.engineLabel ?? task.engine}.`,
          { kind: 'task', id: task.id, label: task.prompt }), ...state.activity],
      };
    }
    case 'task/delete':
      return stripLinkedIds({ ...state, tasks: state.tasks.filter((t) => t.id !== action.id), relations: state.relations.filter((r) => r.from.id !== action.id && r.to.id !== action.id) }, action.id);
    case 'learning/feedback': {
      const entry = {
        id: newId('fb'), targetKind: action.targetKind, targetId: action.targetId,
        useful: action.useful, note: action.note, createdAt: now(),
      };
      // Le feedback ajuste le profil de goût quand la cible est un sample.
      const taste = { ...state.learning.taste };
      if (action.targetKind === 'sample') {
        const s = state.samples.find((x) => x.id === action.targetId);
        if (s) {
          for (const tag of [s.type, ...s.tags]) {
            taste[tag] = (taste[tag] ?? 0) + (action.useful ? 1 : -1);
          }
        }
      }
      return {
        ...state,
        learning: { ...state.learning, feedback: [entry, ...state.learning.feedback], taste },
      };
    }
    case 'learning/correction': {
      const sample = state.samples.find((s) => s.id === action.sampleId);
      if (!sample) return state;
      const from = action.field === 'tags' ? sample.tags.join(', ')
        : action.field === 'bpm' ? String(sample.bpm ?? '')
        : action.field === 'musicalKey' ? (sample.musicalKey ?? '')
        : sample.type;
      const patch: Partial<Sample> = {};
      if (action.field === 'tags') patch.tags = action.to.split(',').map((t) => t.trim()).filter(Boolean);
      if (action.field === 'bpm') { patch.bpm = Number(action.to) || undefined; patch.bpmEstimated = false; }
      if (action.field === 'musicalKey') patch.musicalKey = action.to || undefined;
      if (action.field === 'type') patch.type = action.to as Sample['type'];
      const taste = { ...state.learning.taste };
      if (action.field === 'tags') {
        for (const tag of patch.tags ?? []) taste[tag] = (taste[tag] ?? 0) + 1;
      }
      return {
        ...state,
        samples: state.samples.map((s) => (s.id === sample.id ? touch({ ...s, ...patch }) : s)),
        learning: {
          ...state.learning, taste,
          corrections: [{
            id: newId('corr'), sampleId: sample.id, field: action.field,
            from, to: action.to, createdAt: now(),
          }, ...state.learning.corrections],
        },
        activity: [act('samplevault',
          `Correction humaine sur « ${sample.name} » (${action.field} : ${from || '∅'} → ${action.to || '∅'}) — enregistrée pour l’apprentissage.`,
          refOf('sample', sample)), ...state.activity],
      };
    }
    case 'file/register':
      return {
        ...state, files: [action.file, ...state.files],
        activity: [act('syncbridge', `Fichier « ${action.file.name} » enregistré dans SyncBridge.`), ...state.activity],
      };
    case 'file/delete':
      return stripLinkedIds({ ...state, files: state.files.filter((f) => f.id !== action.id), relations: state.relations.filter((r) => r.from.id !== action.id && r.to.id !== action.id) }, action.id);
    case 'inbox/markRead':
      return { ...state, inbox: state.inbox.map((m) => (m.id === action.id ? { ...m, read: true } : m)) };
    case 'inbox/markAllRead':
      return { ...state, inbox: state.inbox.map((m) => ({ ...m, read: true })) };
    case 'ear/record': {
      const streak = action.correct ? state.ear.streak + 1 : 0;
      const learning = { ...state.learning };
      if (action.intervalId) {
        learning.earAttempts = {
          ...learning.earAttempts,
          [action.intervalId]: (learning.earAttempts[action.intervalId] ?? 0) + 1,
        };
        if (!action.correct) {
          learning.earErrors = {
            ...learning.earErrors,
            [action.intervalId]: (learning.earErrors[action.intervalId] ?? 0) + 1,
          };
        }
      }
      return {
        ...state,
        learning,
        ear: {
          total: state.ear.total + 1,
          correct: state.ear.correct + (action.correct ? 1 : 0),
          streak,
          bestStreak: Math.max(state.ear.bestStreak, streak),
        },
      };
    }

    /* ---------------- Interconnexions ---------------- */

    case 'cross/sampleToIdea': {
      const sample = state.samples.find((s) => s.id === action.sampleId);
      if (!sample) return state;
      let ideas = state.ideas;
      let idea = action.ideaId ? ideas.find((i) => i.id === action.ideaId) : undefined;
      if (!idea) {
        idea = {
          id: newId('idea'), title: `Idée autour de ${sample.name}`,
          description: `Point de départ : le sample « ${sample.name} » de SampleVault.`,
          chords: '', bpm: sample.bpm, musicalKey: sample.musicalKey ?? '',
          mood: '', status: 'brute', sampleIds: [],
          sourceApp: 'samplevault', createdAt: now(), updatedAt: now(),
        };
        ideas = [idea, ...ideas];
      }
      if (idea.sampleIds.includes(sample.id)) return state;
      const updatedIdea = touch({ ...idea, sampleIds: [...idea.sampleIds, sample.id] });
      ideas = ideas.map((i) => (i.id === updatedIdea.id ? updatedIdea : i));
      return {
        ...state, ideas,
        relations: [rel(refOf('sample', sample), refOf('idea', updatedIdea), 'rattaché à'), ...state.relations],
        inbox: [inboxMsg('samplevault', 'ideacatcher',
          `Sample envoyé vers IdeaCatcher`,
          `« ${sample.name} » est maintenant rattaché à l’idée « ${updatedIdea.title} ».`,
          refOf('idea', updatedIdea)), ...state.inbox],
        activity: [act('samplevault',
          `Sample « ${sample.name} » envoyé vers l’idée « ${updatedIdea.title} » (IdeaCatcher).`,
          refOf('idea', updatedIdea)), ...state.activity],
      };
    }

    case 'cross/sendToAgent': {
      const agent = agentById(action.agentId);
      const output = localEngine.respond({
        agent, prompt: action.prompt, context: action.context, state,
      });
      const task: AgentTask = {
        id: newId('task'), agentId: agent.id,
        prompt: action.prompt || `Conseil ${agent.role.toLowerCase()}`,
        context: action.context, status: 'terminée', output, engine: 'local',
        sourceApp: action.fromApp, createdAt: now(), updatedAt: now(),
      };
      const ctxLabel = action.context.map((c) => c.label).join(', ');
      return {
        ...state,
        tasks: [task, ...state.tasks],
        relations: [
          ...action.context.map((c) => rel(c, { kind: 'task' as const, id: task.id, label: task.prompt }, 'analysé par')),
          ...state.relations,
        ],
        inbox: [inboxMsg(action.fromApp, 'agenthub',
          `${agent.name} (${agent.role}) a répondu`,
          ctxLabel ? `À propos de : ${ctxLabel}.` : 'Conseil général, sans contexte rattaché.',
          { kind: 'task', id: task.id, label: task.prompt }), ...state.inbox],
        activity: [act('agenthub',
          `${agent.name} (${agent.role}) a traité une demande${ctxLabel ? ` sur ${ctxLabel}` : ''} depuis ${APP_LABELS[action.fromApp]}.`,
          { kind: 'task', id: task.id, label: task.prompt }), ...state.activity],
      };
    }

    case 'cross/sendToMind': {
      const ref = findRef(state, action.ref.kind, action.ref.id) ?? action.ref;
      const note: Note = {
        id: newId('note'),
        title: `Fiche : ${ref.label}`,
        body: `${describeForNote(state, ref)}\n\nEnvoyé depuis ${APP_LABELS[action.fromApp]} vers MindCrew.`,
        tags: ['fiche', action.fromApp],
        sourceApp: action.fromApp, createdAt: now(), updatedAt: now(),
      };
      return {
        ...state,
        notes: [note, ...state.notes],
        relations: [rel(ref, refOf('note', note), 'documenté dans'), ...state.relations],
        inbox: [inboxMsg(action.fromApp, 'mindcrew', 'Nouvelle fiche dans MindCrew',
          `« ${ref.label} » a été documenté dans ton second cerveau.`, refOf('note', note)), ...state.inbox],
        activity: [act('mindcrew', `« ${ref.label} » documenté dans MindCrew depuis ${APP_LABELS[action.fromApp]}.`, refOf('note', note)), ...state.activity],
      };
    }

    case 'cross/ideaToNote': {
      const idea = state.ideas.find((i) => i.id === action.ideaId);
      if (!idea) return state;
      const note: Note = {
        id: newId('note'), title: idea.title,
        body: describeForNote(state, refOf('idea', idea)),
        tags: ['idée', ...(idea.mood ? [idea.mood] : [])],
        sourceApp: 'ideacatcher', createdAt: now(), updatedAt: now(),
      };
      return {
        ...state, notes: [note, ...state.notes],
        relations: [rel(refOf('idea', idea), refOf('note', note), 'transformée en note'), ...state.relations],
        activity: [act('mindcrew', `Idée « ${idea.title} » transformée en note MindCrew.`, refOf('note', note)), ...state.activity],
      };
    }

    case 'cross/ideaToRelease': {
      const idea = state.ideas.find((i) => i.id === action.ideaId);
      if (!idea) return state;
      const release: Release = {
        id: newId('release'), title: idea.title, artist: 'Lorenzo',
        status: 'production', releaseDate: '', platforms: ['Spotify'],
        checklist: defaultChecklist(), ideaId: idea.id,
        sourceApp: 'ideacatcher', createdAt: now(), updatedAt: now(),
      };
      return {
        ...state, releases: [release, ...state.releases],
        ideas: state.ideas.map((i) => (i.id === idea.id ? touch({ ...i, status: 'arrangée' as const }) : i)),
        relations: [rel(refOf('idea', idea), refOf('release', release), 'devient'), ...state.relations],
        inbox: [inboxMsg('ideacatcher', 'releasedeck', 'Nouvelle release',
          `L’idée « ${idea.title} » est devenue une release dans ReleaseDeck.`, refOf('release', release)), ...state.inbox],
        activity: [act('releasedeck', `Idée « ${idea.title} » promue en release.`, refOf('release', release)), ...state.activity],
      };
    }

    case 'cross/taskToMind': {
      const task = state.tasks.find((t) => t.id === action.taskId);
      if (!task) return state;
      const agent = agentById(task.agentId);
      const note: Note = {
        id: newId('note'),
        title: `Conseil de ${agent.name} : ${task.prompt.slice(0, 60)}`,
        body: task.output, tags: ['agent', agent.role.toLowerCase()],
        sourceApp: 'agenthub', createdAt: now(), updatedAt: now(),
      };
      return {
        ...state, notes: [note, ...state.notes],
        relations: [rel({ kind: 'task', id: task.id, label: task.prompt }, refOf('note', note), 'sauvegardé dans'), ...state.relations],
        activity: [act('mindcrew', `Réponse de ${agent.name} sauvegardée dans MindCrew.`, refOf('note', note)), ...state.activity],
      };
    }

    case 'cross/taskToIdea': {
      const task = state.tasks.find((t) => t.id === action.taskId);
      if (!task) return state;
      const agent = agentById(task.agentId);
      const sampleCtx = task.context.find((c) => c.kind === 'sample');
      const idea: Idea = {
        id: newId('idea'),
        title: `Piste de ${agent.name} : ${task.prompt.slice(0, 50)}`,
        description: task.output, chords: '', musicalKey: '',
        mood: '', status: 'brute',
        sampleIds: sampleCtx ? [sampleCtx.id] : [],
        sourceApp: 'agenthub', createdAt: now(), updatedAt: now(),
      };
      return {
        ...state, ideas: [idea, ...state.ideas],
        relations: [rel({ kind: 'task', id: task.id, label: task.prompt }, refOf('idea', idea), 'devient'), ...state.relations],
        activity: [act('ideacatcher', `Réponse de ${agent.name} transformée en idée.`, refOf('idea', idea)), ...state.activity],
      };
    }

    case 'module/add': {
      const r = action.record; const ownerApp = appIdForCollection(r.collection);
      const linkedRefs = r.linkedIds.map((id) => findRef(state, 'sample', id) ?? findRef(state, 'idea', id) ?? findRef(state, 'note', id) ?? findRef(state, 'task', id) ?? findRef(state, 'release', id) ?? findRef(state, 'file', id) ?? findRef(state, 'module', id)).filter((x): x is EntityRef => Boolean(x));
      const next: WorkspaceState = { ...state, [r.collection]: [r, ...(state[r.collection] ?? [])],
        relations: [...linkedRefs.map((ref) => rel(ref, { kind: 'module' as const, id: r.id, label: r.title }, 'relié à')), ...state.relations],
        inbox: [inboxMsg(r.sourceApp, ownerApp ?? 'hub', `${r.title} créé`, `Nouveau élément dans ${APP_LABELS[r.sourceApp]}.`, { kind: 'module', id: r.id, label: r.title }), ...state.inbox],
        activity: [act(r.sourceApp, `« ${r.title} » créé dans ${APP_LABELS[r.sourceApp]}.`, { kind: 'module', id: r.id, label: r.title }), ...state.activity] };
      return r.collection === 'automations' || r.collection === 'snapshots' ? next : applyAutomations(next, `module-created ${r.collection}`);
    }
    case 'module/update':
      return { ...state, [action.collection]: (state[action.collection] ?? []).map((r) => r.id === action.id ? touch({ ...r, ...action.patch }) : r) };
    case 'module/delete':
      return stripLinkedIds({ ...state, [action.collection]: (state[action.collection] ?? []).filter((r) => r.id !== action.id),
        relations: state.relations.filter((r) => r.from.id !== action.id && r.to.id !== action.id) }, action.id);
    case 'cross/link': {
      const from = findRef(state, action.from.kind, action.from.id);
      const to = findRef(state, action.to.kind, action.to.id);
      if (!from || !to || from.id === to.id) return state;
      if (state.relations.some((r) => r.from.id === from.id && r.to.id === to.id && r.label === action.label)) return state;
      let next: WorkspaceState = { ...state, relations: [rel(from, to, action.label), ...state.relations] };
      // Synchroniser les champs de liaison natifs quand ils existent.
      if (from.kind === 'sample' && to.kind === 'idea') {
        next = { ...next, ideas: next.ideas.map((i) => i.id === to.id && !i.sampleIds.includes(from.id) ? touch({ ...i, sampleIds: [...i.sampleIds, from.id] }) : i) };
      }
      if (from.kind === 'idea' && to.kind === 'release') {
        next = { ...next, releases: next.releases.map((r) => r.id === to.id ? touch({ ...r, ideaId: from.id }) : r) };
      }
      if (to.kind === 'module') {
        const patch: Record<string, ModuleRecord[]> = {};
        for (const c of MODULE_COLLECTIONS) patch[c] = (next[c] ?? []).map((r) => r.id === to.id && !r.linkedIds.includes(from.id) ? touch({ ...r, linkedIds: [...r.linkedIds, from.id] }) : r);
        next = { ...next, ...patch } as WorkspaceState;
      }
      if (from.kind === 'module') {
        const patch: Record<string, ModuleRecord[]> = {};
        for (const c of MODULE_COLLECTIONS) patch[c] = (next[c] ?? []).map((r) => r.id === from.id && !r.linkedIds.includes(to.id) ? touch({ ...r, linkedIds: [...r.linkedIds, to.id] }) : r);
        next = { ...next, ...patch } as WorkspaceState;
      }
      return { ...next, activity: [act('hub', `Lien créé : ${from.label} → ${to.label} (${action.label}).`, to), ...next.activity] };
    }
    case 'learning/tasteSeed': {
      const taste = { ...state.learning.taste };
      for (const [k, v] of Object.entries(action.weights)) {
        if (Number.isFinite(v)) taste[k] = (taste[k] ?? 0) + v;
      }
      return { ...state, learning: { ...state.learning, taste },
        activity: [act('tastebridge', `Goût mis à jour depuis ${action.source}.`), ...state.activity] };
    }
    case 'workspace/import':
      return {
        ...action.state,
        activity: [act('syncbridge', 'Workspace importé depuis un bundle SyncBridge.'), ...action.state.activity],
      };

    case 'workspace/replace':
      return {
        ...action.state,
        activity: [act('syncbridge', action.message), ...action.state.activity],
        inbox: [inboxMsg('syncbridge', 'hub', 'Pont BeatCrew', action.message), ...action.state.inbox],
      };

    case 'workspace/sync':
      return action.state;

    case 'workspace/reset':
      return createInitialState();

    default:
      return state;
  }
}

/* ------------------------------------------------------------------ */
/* Recherche globale + relations + liens [[...]]                       */
/* ------------------------------------------------------------------ */

export interface SearchHit {
  ref: EntityRef;
  app: AppId;
  snippet: string;
}

const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function globalSearch(state: WorkspaceState, query: string, limit = 60): SearchHit[] {
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const scored: { hit: SearchHit; score: number }[] = [];
  const push = (ref: EntityRef, app: AppId, snippet: string, haystack: string) => {
    const folded = fold(haystack);
    if (!tokens.every((t) => folded.includes(t))) return;
    const title = fold(ref.label);
    const score = tokens.reduce((acc, t) => acc + (title.includes(t) ? 5 : 1), 0);
    scored.push({ hit: { ref, app, snippet }, score });
  };
  for (const s of state.samples) push(refOf('sample', s), 'samplevault', `${s.type}${s.bpm ? ` · ${s.bpm} BPM` : ''}${s.musicalKey ? ` · ${s.musicalKey}` : ''}`, `${s.name} ${s.type} ${s.tags.join(' ')} ${s.musicalKey ?? ''} ${s.bpm ?? ''}`);
  for (const i of state.ideas) push(refOf('idea', i), 'ideacatcher', `${i.status}${i.bpm ? ` · ${i.bpm} BPM` : ''} · ${i.description.slice(0, 60)}`, `${i.title} ${i.description} ${i.mood} ${i.chords} ${i.musicalKey} ${i.bpm ?? ''}`);
  for (const n of state.notes) push(refOf('note', n), 'mindcrew', n.body.slice(0, 80).replace(/\n/g, ' '), `${n.title} ${n.body} ${n.tags.join(' ')}`);
  for (const t of state.tasks) push({ kind: 'task', id: t.id, label: t.prompt }, 'agenthub', `${agentById(t.agentId).name} · ${t.output.slice(0, 60).replace(/\n/g, ' ')}`, `${t.prompt} ${t.output} ${agentById(t.agentId).name}`);
  for (const r of state.releases) push(refOf('release', r), 'releasedeck', `${r.status}${r.releaseDate ? ` · sortie ${r.releaseDate}` : ''}`, `${r.title} ${r.artist} ${r.status} ${r.platforms.join(' ')}`);
  for (const f of state.files) push(refOf('file', f), 'syncbridge', `${f.kind} · ${f.sizeBytes} octets`, `${f.name} ${f.kind} ${f.sourceApp}`);
  for (const c of MODULE_COLLECTIONS) for (const m of state[c] ?? []) {
    const ownerApp = appIdForCollection(c);
    push({ kind: 'module', id: m.id, label: m.title }, ownerApp ?? 'hub', `${APP_LABELS[ownerApp ?? 'hub']} · ${m.status} · ${m.notes.slice(0, 70)}`, `${m.title} ${m.status} ${m.notes} ${m.tags.join(' ')} ${JSON.stringify(m.data)} ${ownerApp ?? ''}`);
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, Math.max(1, limit)).map((x) => x.hit);
}

export function relationsFor(state: WorkspaceState, kind: EntityKind, id: string): Relation[] {
  return state.relations.filter(
    (r) => (r.from.kind === kind && r.from.id === id) || (r.to.kind === kind && r.to.id === id),
  );
}

/** Extrait les liens [[Titre]] d'un corps de note. */
export function extractWikiLinks(body: string): string[] {
  const out: string[] = [];
  const re = /\[\[([^\]]+)\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) out.push(m[1]!.trim());
  return out;
}

export function backlinks(state: WorkspaceState, note: Note): Note[] {
  const title = note.title.toLowerCase();
  return state.notes.filter(
    (n) => n.id !== note.id && extractWikiLinks(n.body).some((l) => l.toLowerCase() === title),
  );
}

export function noteByTitle(state: WorkspaceState, title: string): Note | undefined {
  return state.notes.find((n) => n.title.toLowerCase() === title.toLowerCase());
}

/* ------------------------------------------------------------------ */
/* Bundle SyncBridge : export / import validé                          */
/* ------------------------------------------------------------------ */

export const BUNDLE_FORMAT = 'crewos-bundle';
/**
 * Plafond d'IMPORT EXTERNE d'un bundle SyncBridge (fichier reçu, métadonnées
 * seules) : borne anti-DoS à la frontière. Il ne doit JAMAIS s'appliquer aux
 * données que l'app a elle-même écrites (slots IndexedDB, snapshots d'état
 * complet, backup complet) : un workspace légitime dépasse vite 5 Mo dès
 * qu'il contient des snapshots, et le refuser à la relecture « bricke »
 * l'utilisateur hors de ses propres données (P0 vague 4).
 */
export const BUNDLE_MAX_BYTES = 5 * 1024 * 1024; // 5 Mo de métadonnées max (externe)
/**
 * Plafond INTERNE (relecture de nos slots/snapshots/backup) : aligné sur le
 * plafond du backup complet (256 Mio). Au-delà, refus explicite et
 * quarantaine côté persistance — jamais de troncature silencieuse.
 */
export const WORKSPACE_INTERNAL_MAX_CHARS = 256 * 1024 * 1024;

export interface Bundle {
  format: typeof BUNDLE_FORMAT;
  bundleVersion: 1;
  exportedAt: string;
  /** Les blobs audio (IndexedDB) ne sont PAS embarqués : voir SyncBridge. */
  includesAudioBlobs: false;
  state: WorkspaceState;
}

export function exportBundle(state: WorkspaceState): Bundle {
  return {
    format: BUNDLE_FORMAT,
    bundleVersion: 1,
    exportedAt: new Date().toISOString(),
    includesAudioBlobs: false,
    state,
  };
}

export type BundleResult =
  | { ok: true; state: WorkspaceState; summary: string }
  | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Deux profils de validation, un seul schéma :
 * - `external` : fichier bundle reçu de l'extérieur, bornes strictes ;
 * - `internal` : état produit par l'app (slot, snapshot, backup), bornes
 *   larges mais finies. Le contrôle anti-secret s'applique aux deux.
 */
export type WorkspaceValidationProfile = 'external' | 'internal';

interface ValidationLimits {
  maxChars: number;
  maxPerCollection: number;
  maxTotalEntities: number;
  maxStringChars: number;
  maxArrayItems: number;
}

const VALIDATION_LIMITS: Record<WorkspaceValidationProfile, ValidationLimits> = {
  external: {
    maxChars: BUNDLE_MAX_BYTES,
    maxPerCollection: 20_000,
    maxTotalEntities: 30_000,
    maxStringChars: 100_000,
    maxArrayItems: 5_000,
  },
  internal: {
    maxChars: WORKSPACE_INTERNAL_MAX_CHARS,
    maxPerCollection: 200_000,
    maxTotalEntities: 1_000_000,
    // Une note/sortie d'agent ou un snapshot sérialisé peut légitimement
    // dépasser les 100 k externes ; le plafond global de 256 Mio borne le tout.
    maxStringChars: 128 * 1024 * 1024,
    maxArrayItems: 1_000_000,
  },
};

function checkEntityArray(
  v: unknown, name: string, requiredStrings: string[], limits: ValidationLimits,
): string | null {
  if (!Array.isArray(v)) return `Champ « ${name} » absent ou invalide.`;
  if (v.length > limits.maxPerCollection) return `Champ « ${name} » trop volumineux (${v.length} entrées).`;
  for (const item of v) {
    if (!isObj(item)) return `Entrée invalide dans « ${name} ».`;
    if (typeof item.id !== 'string' || !item.id) return `Entrée sans id dans « ${name} ».`;
    // Tous les champs, pas seulement les requis : chaîne géante, tableau
    // démesuré ou timestamp absurde refusés avant remplacement du workspace.
    for (const [f, value] of Object.entries(item)) {
      if (typeof value === 'string' && value.length > limits.maxStringChars) return `Champ « ${f} » trop long dans « ${name} ».`;
      if (Array.isArray(value) && value.length > limits.maxArrayItems) return `Champ « ${f} » trop volumineux dans « ${name} ».`;
      if ((f === 'updatedAt' || f === 'createdAt') && value !== undefined
        && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 4_102_444_800_000)) {
        return `Champ « ${f} » hors limites dans « ${name} ».`;
      }
    }
    for (const f of requiredStrings) {
      if (typeof item[f] !== 'string') return `Champ « ${f} » manquant dans « ${name} ».`;
    }
  }
  return null;
}

/**
 * Valide un état workspace déjà parsé selon le profil demandé. C'est la
 * source unique du schéma ; `validateBundle` (externe) et la persistance
 * (interne) passent par ici, sans re-sérialiser/re-parser l'état.
 */
export function validateWorkspaceState(
  candidate: unknown,
  profile: WorkspaceValidationProfile = 'external',
  options: {
    /**
     * Scan anti-secret : frontières de partage uniquement (import externe,
     * export/restauration de backup). Jamais à la relecture interne : une
     * note contenant un motif ressemblant à une clé ne doit pas rendre le
     * workspace illisible par l'app qui l'a écrit.
     */
    secretScan?: boolean;
    /** Taille déjà connue (raw parsé) : évite de re-sérialiser des dizaines de Mo. */
    knownChars?: number;
  } = {},
): BundleResult {
  const limits = VALIDATION_LIMITS[profile];
  if (!isObj(candidate)) return { ok: false, error: 'Workspace sans état (« state » manquant).' };
  const s = candidate;
  if (s.version !== 1) return { ok: false, error: `Version de workspace non supportée : ${String(s.version)}.` };

  const checks: [unknown, string, string[]][] = [
    [s.samples, 'samples', ['name', 'type']],
    [s.ideas, 'ideas', ['title', 'status']],
    [s.notes, 'notes', ['title', 'body']],
    [s.tasks, 'tasks', ['agentId', 'prompt', 'output']],
    [s.releases, 'releases', ['title', 'status']],
    [s.files, 'files', ['name', 'kind']],
    [s.inbox, 'inbox', ['title']],
    [s.activity, 'activity', ['message']],
    [s.relations, 'relations', ['label']],
  ];
  let totalEntities = 0;
  for (const [v, name, fields] of checks) {
    const err = checkEntityArray(v, name, fields, limits);
    if (err) return { ok: false, error: err };
    totalEntities += (v as unknown[]).length;
  }
  for (const c of MODULE_COLLECTIONS) {
    if (s[c] !== undefined) {
      const err = checkEntityArray(s[c], c, ['title', 'status'], limits);
      if (err) return { ok: false, error: err };
      totalEntities += (s[c] as unknown[]).length;
    }
  }
  if (totalEntities > limits.maxTotalEntities) {
    return { ok: false, error: `Workspace trop volumineux : ${totalEntities} entités (max ${limits.maxTotalEntities}).` };
  }
  if (!isObj(s.ear)) return { ok: false, error: 'Statistiques EarLab (« ear ») manquantes.' };

  const state = s as unknown as WorkspaceState;
  // Compatibilité : les anciens bundles sans couche d'apprentissage sont acceptés.
  if (!isObj(state.learning)) state.learning = emptyLearning();
  for (const c of MODULE_COLLECTIONS) if (!Array.isArray(state[c])) state[c] = [];
  const secretScan = options.secretScan ?? profile === 'external';
  const serialized = secretScan || options.knownChars === undefined ? JSON.stringify(state) : null;
  const chars = serialized?.length ?? options.knownChars ?? 0;
  if (chars > limits.maxChars) {
    return {
      ok: false,
      error: profile === 'external'
        ? `Bundle trop gros (${(chars / 1024 / 1024).toFixed(1)} Mo, max 5 Mo).`
        : `Workspace trop gros (${(chars / 1024 / 1024).toFixed(0)} Mo, max ${Math.round(limits.maxChars / 1024 / 1024)} Mo) : exporte un backup complet et archive les anciens snapshots.`,
    };
  }
  if (secretScan && serialized !== null
    && (/"(api[_-]?key|aiApiKey|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|authorization|secret|password|passwd)"\s*:/i.test(serialized)
    || /(sk-ant-[A-Za-z0-9_-]{16,}|sk-or-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|hf_[A-Za-z0-9]{24,}|gsk_[A-Za-z0-9]{24,})/.test(serialized))) {
    return { ok: false, error: 'Workspace rejeté : il contient un champ ou une valeur ressemblant à un secret (clé API). Les clés ne voyagent jamais dans SyncBridge.' };
  }
  const summary =
    `${state.samples.length} samples, ${state.ideas.length} idées, ${state.notes.length} notes, ` +
    `${state.tasks.length} tâches agent, ${state.releases.length} releases.`;
  return { ok: true, state, summary };
}

/**
 * Validation INTERNE : relecture de nos propres slots IndexedDB, snapshots
 * d'état complet et backups. Plafond large (voir WORKSPACE_INTERNAL_MAX_CHARS),
 * jamais le plafond d'import externe de 5 Mo.
 */
export function validateInternalWorkspaceState(
  candidate: unknown,
  options: { secretScan?: boolean; knownChars?: number } = {},
): BundleResult {
  return validateWorkspaceState(candidate, 'internal', options);
}

/** Valide un bundle importé de l'extérieur : taille, format, version, schéma. */
export function validateBundle(raw: string): BundleResult {
  if (raw.length > BUNDLE_MAX_BYTES) {
    return { ok: false, error: `Bundle trop gros (${(raw.length / 1024 / 1024).toFixed(1)} Mo, max 5 Mo).` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Fichier illisible : ce n’est pas du JSON valide.' };
  }
  if (!isObj(parsed)) return { ok: false, error: 'Bundle invalide : racine non-objet.' };
  if (parsed.format !== BUNDLE_FORMAT) {
    return { ok: false, error: `Format inconnu (« ${String(parsed.format)} »), attendu « ${BUNDLE_FORMAT} ».` };
  }
  if (parsed.bundleVersion !== 1) {
    return { ok: false, error: `Version de bundle non supportée : ${String(parsed.bundleVersion)}.` };
  }
  return validateWorkspaceState(parsed.state, 'external');
}
