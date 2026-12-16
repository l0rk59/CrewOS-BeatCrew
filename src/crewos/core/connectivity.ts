/**
 * Connectivité CrewOS — registre de flux, audit d'intégrité et améliorations
 * globales (30 points) implémentables côté CrewOS.
 *
 * Ce module est volontairement pur/testable. Il ne prétend pas piloter
 * BeatCrew : pour le séquenceur/piano roll/mixer/synthèse/rendu natifs, il
 * produit des contrats CrewLink et une liste d'application côté BeatCrew.
 */
import { AGENTS } from './agents';
import { MODULE_COLLECTIONS, PHASE_MODULES, moduleByCollection } from './modules';
import { duplicateKey, encodeMidi, type MidiNote } from './phase';
import { SEED_TASTE_PROFILE } from './spotify';

/**
 * Le seed Spotify de Lorenzo n'est un goût que s'il a été appliqué
 * explicitement (bouton TasteBridge/GenreAtlas -> learning.taste).
 * Avant, il était injecté dans chaque workflow/mission/mémoire comme
 * s'il était déjà appris : défaut non neutre pour tout nouvel état.
 */
export function appliedSeedTaste(state: WorkspaceState): Record<string, number> {
  const taste = state.learning?.taste ?? {};
  const applied = [...Object.keys(SEED_TASTE_PROFILE.genres), ...Object.keys(SEED_TASTE_PROFILE.artists)]
    .some((key) => key in taste);
  return applied ? SEED_TASTE_PROFILE.genres : {};
}
export function seedTasteApplied(state: WorkspaceState): boolean {
  return Object.keys(appliedSeedTaste(state)).length > 0;
}
import type {
  AppId, EntityRef, ModuleCollection, ModuleRecord, Relation, WorkspaceState,
} from './types';
import { APP_LABELS, KIND_APP } from './types';
import { defaultChecklist, globalSearch, newId, type SearchHit } from './workspace';

export interface ModuleFlow {
  app: AppId;
  family: string;
  inputs: string[];
  outputs: string[];
  events: string[];
  agentTools: string[];
  crewLink: 'lecture+écriture' | 'métadonnées' | 'contrat à valider BeatCrew' | 'local';
}

const CORE_FLOWS: ModuleFlow[] = [
  { app: 'hub', family: 'Système', inputs: ['inbox', 'activité', 'recherche'], outputs: ['navigation', 'diagnostics'], events: ['inbox/read'], agentTools: ['search'], crewLink: 'local' },
  { app: 'samplevault', family: 'Capture', inputs: ['audio', 'FieldRecorder', 'ResourceHunter', 'CrewLink'], outputs: ['samples', 'idées', 'agents', 'BeatCrew'], events: ['sample-added'], agentTools: ['search', 'chops', 'kit'], crewLink: 'lecture+écriture' },
  { app: 'ideacatcher', family: 'Création', inputs: ['samples', 'micro', 'agents', 'JamRoom'], outputs: ['notes', 'releases', 'missions', 'BeatCrew'], events: ['idea-created'], agentTools: ['create-idea'], crewLink: 'lecture+écriture' },
  { app: 'mindcrew', family: 'Intelligence', inputs: ['fiches cross-app', 'missions', 'notes'], outputs: ['briefs agents', 'contexte BeatCrew'], events: ['note-created'], agentTools: ['create-note', 'search'], crewLink: 'lecture+écriture' },
  { app: 'agenthub', family: 'Intelligence', inputs: ['contexte entités', 'AI Gateway', 'goût'], outputs: ['tâches', 'idées', 'notes', 'feedback'], events: ['task-completed'], agentTools: ['search', 'create-task'], crewLink: 'lecture+écriture' },
  { app: 'releasedeck', family: 'Business', inputs: ['idées', 'projets BeatCrew', 'droits', 'mix'], outputs: ['checklist', 'promo', 'store', 'sync'], events: ['release-ready'], agentTools: ['release', 'rights', 'metadata'], crewLink: 'lecture+écriture' },
  { app: 'earlab', family: 'Système', inputs: ['quiz intervalles'], outputs: ['erreurs adaptatives', 'apprentissage'], events: ['ear-recorded'], agentTools: [], crewLink: 'local' },
  { app: 'syncbridge', family: 'Système', inputs: ['bundle', 'CrewLink', '.beatcrew'], outputs: ['fusion workspace', 'fichiers'], events: ['workspace-imported'], agentTools: ['snapshot'], crewLink: 'lecture+écriture' },
  { app: 'aigateway', family: 'Intelligence', inputs: ['fournisseurs', 'clés session', 'budget'], outputs: ['chat/embeddings', 'provenance', 'fallback'], events: ['cloud-call'], agentTools: ['search'], crewLink: 'local' },
];

const FLOW_HINTS: Partial<Record<AppId, Partial<ModuleFlow>>> = {
  mixcheck: { inputs: ['audio', 'référence', 'stems'], outputs: ['métriques', 'tâche mix', 'release'], agentTools: ['mixcheck'] },
  groovedna: { inputs: ['grille', 'sample'], outputs: ['MIDI', 'kit', 'BeatCrew'], agentTools: ['midi', 'kit'] },
  fieldrecorder: { inputs: ['micro', 'audio'], outputs: ['SampleVault', 'idée'], events: ['sample-added'], agentTools: ['chops'] },
  rightsledger: { inputs: ['splits', 'licences', 'ressources'], outputs: ['alertes release/store/sync'], agentTools: ['rights'] },
  livepad: { inputs: ['kits', 'MIDI', 'control surface'], outputs: ['scènes', 'setlist'], agentTools: ['kit'] },
  stemvault: { inputs: ['stems', 'versions'], outputs: ['MixCheck', 'DAW', 'store'], agentTools: ['mixcheck'] },
  collabroom: { inputs: ['commentaires', 'votes'], outputs: ['tâches', 'bundle async'], agentTools: ['create-task'] },
  beatstore: { inputs: ['release', 'droits', 'métadonnées'], outputs: ['licences', 'catalogue'], agentTools: ['store'] },
  timecapsule: { inputs: ['workspace'], outputs: ['snapshot', 'rollback', 'backup chiffré'], events: ['snapshot-created'], agentTools: ['snapshot'] },
  drumlab: { inputs: ['samples', 'goût'], outputs: ['kit', 'LivePad', 'BeatCrew'], agentTools: ['kit'] },
  chordforge: { inputs: ['tonalité', 'goût'], outputs: ['MIDI', 'mélodie', 'idée'], agentTools: ['chords'] },
  samplechoplab: { inputs: ['sample'], outputs: ['slices', 'kit', 'idée'], agentTools: ['chops'] },
  midiforge: { inputs: ['groove', 'accords'], outputs: ['MIDI', 'DAW', 'BeatCrew'], agentTools: ['midi'] },
  promocliplab: { inputs: ['release', 'cover', 'audience'], outputs: ['PNG/WebM', 'publication'], agentTools: ['cover'] },
  versionbattle: { inputs: ['versions A/B'], outputs: ['feedback goût', 'agents'], events: ['battle-voted'], agentTools: ['search'] },
  patchvault: { inputs: ['presets', 'ressources'], outputs: ['synthèse', 'BeatCrew'], agentTools: ['texture'] },
  referencedna: { inputs: ['référence autorisée'], outputs: ['arrangement', 'brief'], agentTools: ['arrangement'] },
  hearingguard: { inputs: ['sessions écoute'], outputs: ['alertes fatigue'], agentTools: [] },
  pluginvault: { inputs: ['plugins', 'licences'], outputs: ['alternatives gratuites'], agentTools: [] },
  jamroom: { inputs: ['grille', 'MIDI'], outputs: ['idée', 'réponse agents'], agentTools: ['melody'] },
  basslab: { inputs: ['tonalité', 'kick'], outputs: ['808', 'patch', 'BeatCrew'], agentTools: ['bass'] },
  arrangementmap: { inputs: ['référence', 'idée'], outputs: ['sections', 'transitions'], agentTools: ['arrangement'] },
  transitionlab: { inputs: ['BPM', 'arrangement'], outputs: ['FX', 'stems'], agentTools: ['transition'] },
  smartsearch: { inputs: ['index workspace'], outputs: ['résultats universels', 'doublons'], agentTools: ['search'] },
  modellab: { inputs: ['fournisseurs', 'quotas'], outputs: ['routage AI Gateway'], agentTools: [] },
  backupmesh: { inputs: ['snapshots', 'appareils'], outputs: ['backup chiffré', 'restauration'], events: ['snapshot-created'], agentTools: ['snapshot'] },
  melodylab: { inputs: ['accords', 'goût'], outputs: ['MIDI', 'idée'], agentTools: ['melody'] },
  texturelab: { inputs: ['patch', 'sample'], outputs: ['pad/drone', 'arrangement'], agentTools: ['texture'] },
  vinyllab: { inputs: ['audio'], outputs: ['caractère', 'mix'], agentTools: ['mixcheck'] },
  repairlab: { inputs: ['audio'], outputs: ['WAV nettoyé', 'SampleVault'], agentTools: ['mixcheck'] },
  coverforge: { inputs: ['release', 'signature'], outputs: ['PNG', 'promo', 'store'], agentTools: ['cover'] },
  metadataforge: { inputs: ['release', 'droits'], outputs: ['métadonnées', 'store/sync'], agentTools: ['metadata'] },
  genreatlas: { inputs: ['Spotify goût', 'références'], outputs: ['briefs', 'presets', 'agents'], agentTools: ['search'] },
  agentos: { inputs: ['brief', 'mémoire', 'goût', 'outils'], outputs: ['livrables modules', 'note', 'snapshot'], events: ['mission-completed'], agentTools: ['search', 'kit', 'chords', 'bass', 'mixcheck'] },
  lansync: { inputs: ['WebSocket', 'deep links', 'file offline'], outputs: ['sync', 'conflits'], events: ['sync-op'], crewLink: 'contrat à valider BeatCrew' },
  dawbridge: { inputs: ['stems', 'MIDI', 'kit'], outputs: ['pack DAW', 'guides'], agentTools: ['midi'] },
  midicontrol: { inputs: ['Web MIDI'], outputs: ['mappings LivePad/BeatCrew'], events: ['midi-message'], crewLink: 'contrat à valider BeatCrew' },
  nativehub: { inputs: ['capacités appareil'], outputs: ['profil natif', 'permissions'], crewLink: 'local' },
  audiomodels: { inputs: ['modèles locaux configurés'], outputs: ['embeddings', 'classification'], agentTools: ['search'] },
  automationstudio: { inputs: ['événements workspace'], outputs: ['snapshot', 'inbox', 'tâches'], events: ['automation-run'], agentTools: ['snapshot'] },
  realtimecollab: { inputs: ['WebSocket relais optionnel'], outputs: ['présence', 'commentaires'], events: ['sync-op'], crewLink: 'contrat à valider BeatCrew' },
  synclicensing: { inputs: ['catalogue', 'droits', 'métadonnées'], outputs: ['pitch', 'placements'], agentTools: ['rights', 'metadata'] },
  voiceassistant: { inputs: ['voix/texte'], outputs: ['navigation', 'snapshot', 'confirmation sensible'], events: ['voice-command'] },
  livemode: { inputs: ['setlist', 'stems', 'snapshot'], outputs: ['live verrouillé', 'reprise'], agentTools: ['snapshot'] },
  sdk: { inputs: ['manifestes déclaratifs'], outputs: ['registre modules/agents'], crewLink: 'local' },
  tastebridge: { inputs: ['OAuth Spotify métadonnées'], outputs: ['goût', 'GenreAtlas', 'Signature', 'agents'], events: ['taste-updated'], agentTools: ['search'] },
  resourcehunter: { inputs: ['sources libres', 'licences'], outputs: ['quarantaine', 'SampleVault/PatchVault', 'RightsLedger'], events: ['resource-approved'], agentTools: ['search', 'rights'] },
  signaturelab: { inputs: ['goût Spotify', 'feedback', 'battles'], outputs: ['signature', 'presets', 'agents'], agentTools: ['search'] },
  originalityguard: { inputs: ['similarité locale', 'droits'], outputs: ['alertes', 'preuves'], agentTools: ['rights'] },
  xiaomicontrol: { inputs: ['Xiaomi', 'WebSocket LAN'], outputs: ['pads/mixer/transport BeatCrew'], events: ['control-message'], crewLink: 'contrat à valider BeatCrew' },
  careeros: { inputs: ['clients', 'sessions', 'releases'], outputs: ['objectifs', 'factures texte', 'suivi'], agentTools: ['release'] },
  audiencelab: { inputs: ['imports audience', 'promo'], outputs: ['tests extraits', 'feedback agents'], agentTools: ['search'] },
  visuallab: { inputs: ['release', 'signature'], outputs: ['visuels', 'promo'], agentTools: ['cover'] },
  distributedrender: { inputs: ['jobs', 'appareils appairés'], outputs: ['rendus', 'reprise'], events: ['render-job'], crewLink: 'contrat à valider BeatCrew' },
  aibandmates: { inputs: ['MIDI/WebAudio'], outputs: ['réponses live', 'idée'], events: ['midi-message'] },
  listeningworlds: { inputs: ['mix', 'profils écoute'], outputs: ['QC approximations'], agentTools: ['mixcheck'] },
  legacyvault: { inputs: ['workspace', 'stems', 'droits'], outputs: ['archive ouverte/chiffrée'], agentTools: ['snapshot'] },
  controllerlab: { inputs: ['mappings', 'gabarits'], outputs: ['profils contrôleurs'], crewLink: 'contrat à valider BeatCrew' },
  opencrew: { inputs: ['code public', 'docs'], outputs: ['contributions sans données privées'], crewLink: 'local' },
};

export const MODULE_FLOWS: ModuleFlow[] = [
  ...CORE_FLOWS,
  ...PHASE_MODULES.map((m) => {
    const hint = FLOW_HINTS[m.id] ?? {};
    return {
      app: m.id,
      family: m.family,
      inputs: hint.inputs ?? ['workspace', 'agents'],
      outputs: hint.outputs ?? ['fiche module', 'MindCrew', 'BeatCrew'],
      events: hint.events ?? ['module-created'],
      agentTools: hint.agentTools ?? ['search'],
      crewLink: hint.crewLink ?? 'lecture+écriture',
    } satisfies ModuleFlow;
  }),
];

export function allEntityRefs(state: WorkspaceState): EntityRef[] {
  return [
    ...state.samples.map((e) => ({ kind: 'sample' as const, id: e.id, label: e.name })),
    ...state.ideas.map((e) => ({ kind: 'idea' as const, id: e.id, label: e.title })),
    ...state.notes.map((e) => ({ kind: 'note' as const, id: e.id, label: e.title })),
    ...state.tasks.map((e) => ({ kind: 'task' as const, id: e.id, label: e.prompt })),
    ...state.releases.map((e) => ({ kind: 'release' as const, id: e.id, label: e.title })),
    ...state.files.map((e) => ({ kind: 'file' as const, id: e.id, label: e.name })),
    ...MODULE_COLLECTIONS.flatMap((c) => (state[c] ?? []).map((e) => ({ kind: 'module' as const, id: e.id, label: e.title }))),
  ];
}

export function resolveEntityApp(state: WorkspaceState, ref: EntityRef): AppId {
  if (ref.kind !== 'module') return KIND_APP[ref.kind];
  for (const c of MODULE_COLLECTIONS) {
    if ((state[c] ?? []).some((r) => r.id === ref.id)) return moduleByCollection(c)?.id ?? 'hub';
  }
  return 'hub';
}

export interface ConnectivityIssue {
  severity: 'erreur' | 'alerte' | 'info';
  code: string;
  message: string;
  ref?: EntityRef;
}

export interface ConnectivityAudit {
  modules: number;
  entities: number;
  relations: number;
  linkedModuleRecords: number;
  moduleRecords: number;
  issues: ConnectivityIssue[];
  byApp: { app: AppId; records: number; linked: number; crewLink: ModuleFlow['crewLink'] }[];
  ok: boolean;
}

export function auditConnectivity(state: WorkspaceState): ConnectivityAudit {
  const refs = allEntityRefs(state);
  const ids = new Set<string>();
  const issues: ConnectivityIssue[] = [];
  for (const ref of refs) {
    if (ids.has(ref.id)) issues.push({ severity: 'erreur', code: 'duplicate-id', message: `ID dupliqué : ${ref.id}`, ref });
    ids.add(ref.id);
  }
  const broken = (owner: string, id: string, ref?: EntityRef) => {
    if (!ids.has(id)) issues.push({ severity: 'erreur', code: 'broken-ref', message: `${owner} référence un objet absent : ${id}`, ref });
  };
  for (const idea of state.ideas) for (const id of idea.sampleIds) broken(`Idée « ${idea.title} »`, id, { kind: 'idea', id: idea.id, label: idea.title });
  for (const release of state.releases) if (release.ideaId) broken(`Release « ${release.title} »`, release.ideaId, { kind: 'release', id: release.id, label: release.title });
  for (const file of state.files) if (file.refId) broken(`Fichier « ${file.name} »`, file.refId, { kind: 'file', id: file.id, label: file.name });
  for (const task of state.tasks) for (const ctx of task.context) broken(`Tâche agent « ${task.prompt} »`, ctx.id, { kind: 'task', id: task.id, label: task.prompt });
  for (const rel of state.relations) {
    broken(`Relation « ${rel.label} » (source)`, rel.from.id, rel.from);
    broken(`Relation « ${rel.label} » (cible)`, rel.to.id, rel.to);
  }
  for (const msg of state.inbox) if (msg.ref) broken(`Inbox « ${msg.title} »`, msg.ref.id, msg.ref);

  let moduleRecords = 0;
  let linkedModuleRecords = 0;
  const relationIds = new Set(state.relations.flatMap((r) => [r.from.id, r.to.id]));
  const byApp = MODULE_FLOWS.map((flow) => {
    const def = PHASE_MODULES.find((m) => m.id === flow.app);
    const records = def ? (state[def.collection] ?? []) : [];
    const linked = records.filter((r) => r.linkedIds.length > 0 || relationIds.has(r.id)).length;
    moduleRecords += records.length;
    linkedModuleRecords += linked;
    for (const record of records) {
      for (const id of record.linkedIds) broken(`${APP_LABELS[flow.app]} « ${record.title} »`, id, { kind: 'module', id: record.id, label: record.title });
      if (!record.linkedIds.length && !relationIds.has(record.id)) {
        issues.push({ severity: 'alerte', code: 'isolated-record', message: `${APP_LABELS[flow.app]} « ${record.title} » n'est relié à aucun objet.`, ref: { kind: 'module', id: record.id, label: record.title } });
      }
    }
    return { app: flow.app, records: records.length, linked, crewLink: flow.crewLink };
  });

  const flowApps = new Set(MODULE_FLOWS.map((f) => f.app));
  for (const app of Object.keys(APP_LABELS) as AppId[]) {
    if (!flowApps.has(app)) issues.push({ severity: 'erreur', code: 'missing-flow', message: `Module sans flux déclaré : ${APP_LABELS[app]}` });
  }
  for (const sample of state.samples) {
    if (sample.kind === 'file' && !sample.blobKey) issues.push({ severity: 'alerte', code: 'missing-blob-ref', message: `Sample fichier sans blobKey : ${sample.name}`, ref: { kind: 'sample', id: sample.id, label: sample.name } });
  }
  return {
    modules: MODULE_FLOWS.length,
    entities: refs.length,
    relations: state.relations.length,
    linkedModuleRecords,
    moduleRecords,
    issues,
    byApp,
    ok: !issues.some((i) => i.severity === 'erreur'),
  };
}

/** Recherche universelle : délègue au noyau amélioré, avec limite explicite. */
export function universalSearch(state: WorkspaceState, query: string, limit = 60): SearchHit[] {
  return globalSearch(state, query, limit);
}

export function dashboardInsights(state: WorkspaceState, now = Date.now()) {
  const audit = auditConnectivity(state);
  const lastSnapshot = Math.max(0, ...(state.snapshots ?? []).map((r) => r.updatedAt), ...(state.backups ?? []).map((r) => r.updatedAt));
  return {
    hotIdeas: state.ideas.filter((i) => i.status === 'en cours').slice(0, 5),
    forgottenIdeas: state.ideas.filter((i) => i.status === 'brute' && now - i.updatedAt > 7 * 86400000).slice(0, 5),
    rightsAlerts: (state.rights ?? []).filter((r) => JSON.stringify(r.data).includes('à vérifier')),
    releasesInProgress: state.releases.filter((r) => r.status !== 'publiée'),
    missions: (state.agentMissions ?? []).slice(0, 5),
    unread: state.inbox.filter((m) => !m.read).length,
    backupAgeDays: lastSnapshot ? Math.floor((now - lastSnapshot) / 86400000) : null,
    connectivity: { ok: audit.ok, errors: audit.issues.filter((i) => i.severity === 'erreur').length, alerts: audit.issues.filter((i) => i.severity === 'alerte').length },
    nextActions: [
      ...(audit.issues.some((i) => i.severity === 'erreur') ? ['Réparer les références cassées dans le rapport de connectivité'] : []),
      ...(!lastSnapshot ? ['Créer un premier snapshot TimeCapsule'] : []),
      ...((state.rights ?? []).some((r) => JSON.stringify(r.data).includes('à vérifier')) ? ['Vérifier les droits avant release'] : []),
      ...(state.ideas.some((i) => i.status === 'brute') ? ['Relier une idée brute à un sample ou une mission'] : []),
    ],
  };
}

export const INTENTIONS: { id: string; label: string; apps: AppId[] }[] = [
  { id: 'creer', label: 'Créer', apps: ['ideacatcher', 'drumlab', 'chordforge', 'basslab', 'melodylab', 'jamroom'] },
  { id: 'chercher-son', label: 'Chercher un son', apps: ['samplevault', 'smartsearch', 'resourcehunter', 'samplechoplab', 'patchvault'] },
  { id: 'finir', label: 'Finir un morceau', apps: ['arrangementmap', 'mixcheck', 'versionbattle', 'stemvault', 'listeningworlds'] },
  { id: 'publier', label: 'Publier', apps: ['releasedeck', 'rightsledger', 'metadataforge', 'coverforge', 'promocliplab'] },
  { id: 'vendre', label: 'Vendre / placer', apps: ['beatstore', 'synclicensing', 'careeros', 'audiencelab'] },
  { id: 'apprendre', label: 'Apprendre', apps: ['earlab', 'genreatlas', 'referencedna', 'signaturelab', 'agentos'] },
];

export interface WorkflowTemplate {
  id: string;
  title: string;
  description: string;
  collections: ModuleCollection[];
}
export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  { id: 'rap-melancolique', title: 'Beat rap mélancolique', description: 'Pad sombre, 808 accordée, drums secs, mix propre.', collections: ['kits', 'progressions', 'basses', 'arrangements', 'mixChecks', 'rights'] },
  { id: 'drill', title: 'Beat drill', description: 'Basse glissante, hats syncopés, énergie sombre.', collections: ['kits', 'grooves', 'basses', 'transitions', 'mixChecks', 'rights'] },
  { id: 'cloud', title: 'Beat cloud', description: 'Arpèges cristallins, textures larges, espace.', collections: ['progressions', 'melodies', 'textures', 'arrangements', 'mixChecks'] },
  { id: 'sync-placement', title: 'Placement sync', description: 'Catalogue, droits, métadonnées, versions.', collections: ['syncPitches', 'rights', 'metadata', 'stems', 'covers'] },
  { id: 'beatstore-pack', title: 'Pack BeatStore', description: 'Licences, visuel, métadonnées, promo.', collections: ['listings', 'rights', 'metadata', 'covers', 'promoClips'] },
  { id: 'session-client', title: 'Session client', description: 'Brief, collab, stems, droits, livraison.', collections: ['career', 'collab', 'stems', 'rights', 'metadata'] },
];

function moduleRecord(collection: ModuleCollection, title: string, notes: string, linkedIds: string[], data: Record<string, unknown> = {}): ModuleRecord {
  const def = moduleByCollection(collection);
  const t = Date.now();
  return { id: newId(collection), collection, title, status: 'en cours', notes, tags: ['workflow'], linkedIds, data, sourceApp: def?.id ?? 'hub', createdAt: t, updatedAt: t };
}

export function buildWorkflowState(state: WorkspaceState, templateId: string): WorkspaceState {
  const template = WORKFLOW_TEMPLATES.find((t) => t.id === templateId) ?? WORKFLOW_TEMPLATES[0]!;
  const t = Date.now();
  const ideaId = newId('idea');
  const releaseId = newId('release');
  const noteId = newId('note');
  const records = template.collections.map((c) => moduleRecord(c, `${template.title} — ${moduleByCollection(c)?.id ?? c}`, template.description, [ideaId, releaseId], { workflow: template.id, seedTaste: appliedSeedTaste(state) }));
  const patch: Partial<WorkspaceState> = {};
  for (const record of records) {
    const existing = state[record.collection] ?? [];
    (patch as Record<string, unknown>)[record.collection] = [record, ...existing];
  }
  const relations: Relation[] = [
    { id: newId('rel'), from: { kind: 'idea', id: ideaId, label: template.title }, to: { kind: 'release', id: releaseId, label: template.title }, label: 'devient', createdAt: t },
    ...records.map((r) => ({ id: newId('rel'), from: { kind: 'module' as const, id: r.id, label: r.title }, to: { kind: 'idea' as const, id: ideaId, label: template.title }, label: 'sert le workflow', createdAt: t })),
  ];
  return {
    ...state,
    ...patch,
    ideas: [{ id: ideaId, title: template.title, description: template.description, chords: '', musicalKey: '', mood: 'à définir par le goût appris', status: 'en cours', sampleIds: [], sourceApp: 'ideacatcher', createdAt: t, updatedAt: t }, ...state.ideas],
    releases: [{ id: releaseId, title: template.title, artist: 'Lorenzo', status: 'production', releaseDate: '', platforms: ['Spotify'], checklist: defaultChecklist(), ideaId, sourceApp: 'releasedeck', createdAt: t, updatedAt: t }, ...state.releases],
    notes: [{ id: noteId, title: `Workflow : ${template.title}`, body: `${template.description}\nModules : ${template.collections.join(', ')}`, tags: ['workflow'], sourceApp: 'mindcrew', createdAt: t, updatedAt: t }, ...state.notes],
    relations: [...relations, ...state.relations],
  };
}

export function agentEvaluation(state: WorkspaceState) {
  return AGENTS.map((agent) => {
    const tasks = state.tasks.filter((t) => t.agentId === agent.id);
    const feedback = state.learning.feedback.filter((f) => tasks.some((t) => t.id === f.targetId));
    const useful = feedback.filter((f) => f.useful).length;
    return {
      agentId: agent.id,
      name: agent.name,
      tasks: tasks.length,
      feedback: feedback.length,
      score: feedback.length ? Math.round((useful / feedback.length) * 100) : null,
      lastEngine: tasks[0]?.engineLabel ?? tasks[0]?.engine ?? 'aucun',
    };
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
}

export function explainMemory(state: WorkspaceState, query = '') {
  const q = query.toLowerCase();
  const items = [
    ...state.notes.map((n) => ({ title: n.title, source: 'MindCrew', reason: 'note explicite de Lorenzo', text: n.body, ref: { kind: 'note' as const, id: n.id, label: n.title } })),
    ...state.samples.map((s) => ({ title: s.name, source: 'SampleVault', reason: `tags/type : ${s.type}, ${s.tags.join(', ')}`, text: s.tags.join(' '), ref: { kind: 'sample' as const, id: s.id, label: s.name } })),
    ...Object.entries(state.learning.taste).map(([tag, weight]) => ({ title: tag, source: 'Profil de goût', reason: `poids ${weight} issu de favoris/feedback/corrections`, text: tag, ref: undefined })),
    ...(seedTasteApplied(state)
      ? Object.entries(SEED_TASTE_PROFILE.artists).map(([artist, weight]) => ({ title: artist, source: 'Seed Spotify appliqué', reason: `pondération ${weight}, corrigeable`, text: artist, ref: undefined }))
      : []),
  ];
  return items.filter((i) => !q || `${i.title} ${i.text} ${i.reason}`.toLowerCase().includes(q)).slice(0, 40);
}

export function activeLearningQuestion(state: WorkspaceState) {
  const taste = Object.entries(state.learning.taste).sort((a, b) => b[1] - a[1]);
  const a = taste[0]?.[0] ?? 'pad mélancolique';
  const b = taste[1]?.[0] ?? 'arpège cloud';
  return { question: `Pour ton prochain beat, tu préfères ${a} ou ${b} ?`, options: [a, b], reason: 'Question A/B courte pour affiner le goût sans spam.' };
}

export function privacyInventory(state: WorkspaceState) {
  return [
    { category: 'Workspace local', count: allEntityRefs(state).length, destination: 'appareil', control: 'export/suppression locale' },
    { category: 'Spotify métadonnées', count: (state.spotifyImports ?? []).length, destination: 'Spotify OAuth seulement', control: 'déconnexion + suppression fiches' },
    { category: 'Ressources gratuites', count: (state.resourceHunts ?? []).length, destination: 'source choisie après licence', control: 'quarantaine + approbation' },
    { category: 'IA cloud', count: state.tasks.filter((t) => t.engine !== 'local').length, destination: 'fournisseur configuré, consentement', control: 'mode local-only / budget' },
    { category: 'Clés API', count: 0, destination: 'session/coffre, jamais exportées', control: 'effacement session' },
  ];
}

export function backupPlan(state: WorkspaceState) {
  const snapshots = (state.snapshots ?? []).length;
  const backups = (state.backups ?? []).length;
  const legacy = (state.legacyArchives ?? []).length;
  return {
    rule: '3 copies, 2 supports, 1 hors site/chiffrée',
    copies: [
      { label: 'Workspace local', ok: true },
      { label: 'Snapshot TimeCapsule', ok: snapshots > 0 },
      { label: 'Backup chiffré / Legacy Vault', ok: backups + legacy > 0 },
    ],
    restoreTest: snapshots > 0 ? 'restauration possible depuis snapshot, à tester sur appareil' : 'aucun snapshot à tester',
  };
}

export function libraryIndex(state: WorkspaceState, page = 0, pageSize = 50) {
  const duplicates = new Map<string, string[]>();
  for (const s of state.samples) {
    const key = duplicateKey(s.name, s.sizeBytes, s.durationSec);
    duplicates.set(key, [...(duplicates.get(key) ?? []), s.id]);
  }
  const sorted = [...state.samples].sort((a, b) => b.updatedAt - a.updatedAt);
  return {
    total: state.samples.length,
    totalBytes: state.samples.reduce((a, s) => a + s.sizeBytes, 0),
    duplicates: [...duplicates.values()].filter((v) => v.length > 1),
    missingBlobRefs: state.samples.filter((s) => s.kind === 'file' && !s.blobKey).map((s) => s.id),
    page: sorted.slice(page * pageSize, page * pageSize + pageSize),
    pageSize,
    strategy: 'index métadonnées incrémental + pagination/virtualisation UI, blobs IndexedDB séparés',
  };
}

export function audioQcSummary(state: WorkspaceState) {
  const checks = state.mixChecks ?? [];
  const metrics = checks.map((r) => r.data.metrics as { peakDb?: number; correlation?: number; crestDb?: number } | undefined).filter(Boolean);
  return {
    checks: checks.length,
    clippingRisk: metrics.filter((m) => (m?.peakDb ?? -99) > -0.3).length,
    monoRisk: metrics.filter((m) => (m?.correlation ?? 1) < 0.2).length,
    calibrationProfiles: (state.listeningWorlds ?? []).length + (state.hearingSessions ?? []).length,
    note: 'QC local approximatif : peak/corrélation/crest, pas LUFS certifié.',
  };
}

export function openFormatsManifest(state: WorkspaceState) {
  return {
    formats: ['JSON workspace', 'CrewLink JSON', 'WAV', 'MIDI', 'MusicXML', 'CSV droits/métadonnées', 'PNG/WebM'],
    counts: { samples: state.samples.length, ideas: state.ideas.length, releases: state.releases.length, modules: MODULE_COLLECTIONS.reduce((a, c) => a + (state[c]?.length ?? 0), 0) },
    noLockIn: true,
  };
}

export function musicXmlForNotes(title: string, notes: number[] = [57, 60, 64, 67]): string {
  const names = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'];
  const alters = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
  const body = notes.map((n) => `<note><pitch><step>${names[n % 12]}</step>${alters[n % 12] ? '<alter>1</alter>' : ''}<octave>${Math.floor(n / 12) - 1}</octave></pitch><duration>1</duration></note>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1"><work><work-title>${title.replace(/[<>&]/g, '')}</work-title></work><part-list><score-part id="P1"><part-name>CrewOS</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions></attributes>${body}</measure></part></score-partwise>`;
}

export function csvEscape(value: unknown): string {
  const s = String(value ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function rightsCsv(state: WorkspaceState): string {
  const rows = [['id', 'title', 'status', 'notes', 'data'], ...(state.rights ?? []).map((r) => [r.id, r.title, r.status, r.notes, JSON.stringify(r.data)])];
  return rows.map((r) => r.map(csvEscape).join(',')).join('\n');
}

export function midiForModule(record: ModuleRecord): Uint8Array {
  const raw = (record.data.notes ?? record.data.melody ?? []) as unknown;
  const notes: MidiNote[] = Array.isArray(raw)
    ? raw.map((n, i) => typeof n === 'number' ? { note: n, start: i / 2, duration: 0.45, velocity: 90 } : n as MidiNote)
    : [57, 60, 64, 67].map((n, i) => ({ note: n, start: i / 2, duration: 0.45, velocity: 90 }));
  return encodeMidi(notes, typeof record.data.bpm === 'number' ? record.data.bpm : 120);
}

export interface BeatCrewContract {
  area: 'séquenceur' | 'piano-roll' | 'mixer' | 'synthèse' | 'rendu' | 'control-surface' | 'lan';
  crewosPayload: string;
  beatcrewAction: string;
  validation: string;
}
export const BEATCREW_CONTRACTS: BeatCrewContract[] = [
  { area: 'séquenceur', crewosPayload: 'grooves/kits/midiPatterns CrewLink + steps/bpm/swing', beatcrewAction: 'appliquer grille, probabilités, ratchets, humanisation avec confirmation/undo', validation: 'import fixture + lecture + export retour' },
  { area: 'piano-roll', crewosPayload: 'progressions/melodies/basses MIDI + MusicXML', beatcrewAction: 'créer notes, voicings, arpèges, courbes expression', validation: 'notes identiques après aller-retour' },
  { area: 'mixer', crewosPayload: 'mixChecks/stems/listeningWorlds métriques', beatcrewAction: 'bus/sends/sidechain/snapshots A/B', validation: 'métriques avant/après + mono' },
  { area: 'synthèse', crewosPayload: 'patches/basses/textures/signature', beatcrewAction: 'charger presets drums/808/pads/leads sans écraser projet', validation: 'audition + rendu déterministe' },
  { area: 'rendu', crewosPayload: 'releases/stems/metadata/rights', beatcrewAction: 'stems, instrumental, preview, pack DAW', validation: 'fichiers relus par CrewOS' },
  { area: 'control-surface', crewosPayload: 'controlSurfaces/midiMappings WebSocket', beatcrewAction: 'pads/mixer/transport/macros agents', validation: 'Xiaomi + PC même Wi-Fi, latence mesurée' },
  { area: 'lan', crewosPayload: 'lanSync ops + conflits updatedAt', beatcrewAction: 'appairage, chiffrement, file offline', validation: 'deux appareils réels, reprise coupure' },
];

export function beatcrewContractDoc(): string {
  return BEATCREW_CONTRACTS.map((c) => `- ${c.area} : CrewOS envoie ${c.crewosPayload}; BeatCrew doit ${c.beatcrewAction}; validation : ${c.validation}.`).join('\n');
}

export const GLOBAL_IMPROVEMENTS = [
  'Données unifiées et relations', 'Recherche universelle', 'Undo global', 'Offline total', 'Formats ouverts',
  'Séquenceur musical BeatCrew (contrat)', 'Piano roll pro BeatCrew (contrat)', 'Mixer studio BeatCrew (contrat)',
  'Synthèse signature BeatCrew (contrat)', 'Rendu intelligent BeatCrew (contrat)', 'Dashboard vivant',
  'Navigation par intention', 'Bibliothèque massive', 'Templates workflows', 'Évaluation agents',
  'Mémoire explicable', 'Budget IA visible', 'Apprentissage actif', 'Calibration écoute', 'QC audio automatique',
  'Continuité Xiaomi ↔ PC', 'Gestes et raccourcis', 'Batterie/thermique', 'Sauvegarde 3-2-1',
  'Centre confidentialité', 'Diagnostics expurgés', 'Accessibilité', 'Onboarding par objectif', 'Aide intégrée',
  'Bêta/changelog/retour arrière',
] as const;

/* ------------------------------------------------------------------ */
/* Exécution missions, goût, ressources, Autonomous Studio Mode        */
/* ------------------------------------------------------------------ */
import { TOOL_COLLECTION, runMission, type AgentProfile } from './agentos';
import { generateMusicCandidates, planIntelligentMission, type IntelligentPlan } from './integratedIntel';
import { licenceAllowed, quarantineCheck } from './spotify';

function appendRecords(state: WorkspaceState, records: ModuleRecord[]): WorkspaceState {
  let next = state;
  for (const record of records) {
    next = { ...next, [record.collection]: [record, ...(next[record.collection] ?? [])] } as WorkspaceState;
  }
  return next;
}

function snapshotRecord(state: WorkspaceState, title: string, linkedIds: string[] = []): ModuleRecord {
  const snap = JSON.parse(JSON.stringify(state)) as Record<string, unknown>;
  delete snap.snapshots; delete snap.backups;
  return moduleRecord('snapshots', title, 'Snapshot avant action autonome/mission, rollback possible.', linkedIds, { state: snap });
}

export function executeMissionState(state: WorkspaceState, brief: string, profile: AgentProfile, approved = true): WorkspaceState {
  const mission = runMission(brief, profile, approved);
  const missionRecord = moduleRecord('agentMissions', `Mission : ${brief}`, mission.report, [], {
    profile, mission, audit: mission.audit, debate: mission.debate, kind: 'mission',
  });
  const deliverables: ModuleRecord[] = [];
  for (const step of mission.steps) {
    const collection = TOOL_COLLECTION[step.tool];
    if (!collection || step.status !== 'faite') continue;
    deliverables.push(moduleRecord(collection, `${step.title} — ${brief}`, step.result ?? '', [missionRecord.id], {
      missionId: missionRecord.id, agentId: step.agentId, tool: step.tool, brief,
      seedTaste: appliedSeedTaste(state),
    }));
  }
  missionRecord.linkedIds = deliverables.map((r) => r.id);
  const noteId = newId('note');
  const relations: Relation[] = deliverables.map((r) => ({
    id: newId('rel'), from: { kind: 'module', id: missionRecord.id, label: missionRecord.title },
    to: { kind: 'module', id: r.id, label: r.title }, label: 'produit', createdAt: Date.now(),
  }));
  let next = appendRecords(state, [snapshotRecord(state, 'Snapshot avant mission AgentOS', [missionRecord.id]), missionRecord, ...deliverables]);
  next = {
    ...next,
    notes: [{ id: noteId, title: `Rapport mission : ${brief}`, body: `${mission.report}\nLivrables : ${deliverables.map((r) => r.title).join(', ')}\nDébat : ${JSON.stringify(mission.debate)}\nAudit : ${mission.audit.join('\n')}`, tags: ['agentos', 'mission'], sourceApp: 'agentos', createdAt: Date.now(), updatedAt: Date.now() }, ...next.notes],
    relations: [...relations, { id: newId('rel'), from: { kind: 'module', id: missionRecord.id, label: missionRecord.title }, to: { kind: 'note', id: noteId, label: `Rapport mission : ${brief}` }, label: 'documentée dans', createdAt: Date.now() }, ...next.relations],
    inbox: [{ id: newId('inbox'), fromApp: 'agentos', toApp: 'hub', title: 'Mission terminée', body: mission.report, ref: { kind: 'module', id: missionRecord.id, label: missionRecord.title }, read: false, createdAt: Date.now() }, ...next.inbox],
  };
  return next;
}

export function buildTastePropagationState(
  state: WorkspaceState,
  profile: { artists?: Record<string, number>; genres?: Record<string, number> },
  source = 'Spotify TasteBridge',
): WorkspaceState {
  const weights: Record<string, number> = {};
  for (const [k, v] of Object.entries(profile.genres ?? {})) weights[k] = (weights[k] ?? 0) + v;
  for (const [k, v] of Object.entries(profile.artists ?? {})) weights[k] = (weights[k] ?? 0) + Math.min(3, v / 3);
  const taste = { ...state.learning.taste };
  for (const [k, v] of Object.entries(weights)) taste[k] = (taste[k] ?? 0) + v;
  const genre = moduleRecord('genres', 'Goût propagé — GenreAtlas', `Depuis ${source}, corrigeable par Lorenzo.`, [], { profile, weights });
  const signature = moduleRecord('signatures', 'Signature mise à jour depuis le goût', 'Inspirée du goût, sans copier un artiste.', [genre.id], { profile, weights });
  const spotify = moduleRecord('spotifyImports', `Import goût ${source}`, 'Métadonnées autorisées uniquement.', [genre.id, signature.id], { profile, weights });
  genre.linkedIds = [spotify.id, signature.id];
  let next = appendRecords(state, [spotify, genre, signature]);
  next = {
    ...next,
    learning: { ...next.learning, taste },
    relations: [
      { id: newId('rel'), from: { kind: 'module', id: spotify.id, label: spotify.title }, to: { kind: 'module', id: genre.id, label: genre.title }, label: 'alimente', createdAt: Date.now() },
      { id: newId('rel'), from: { kind: 'module', id: genre.id, label: genre.title }, to: { kind: 'module', id: signature.id, label: signature.title }, label: 'oriente', createdAt: Date.now() },
      ...next.relations,
    ],
  };
  return next;
}

export function buildResourceApprovalState(
  state: WorkspaceState,
  huntId: string,
  target: 'sample' | 'patch' = 'sample',
): { ok: boolean; reason: string; state: WorkspaceState } {
  const hunt = (state.resourceHunts ?? []).find((r) => r.id === huntId);
  if (!hunt) return { ok: false, reason: 'Ressource introuvable', state };
  const data = hunt.data as {
    name?: string; licence?: string; source?: string; sizeBytes?: number;
    quarantine?: { ok?: boolean }; blobKey?: string; mime?: string;
    durationSec?: number; peaks?: number[]; attribution?: string;
    creator?: string; landingUrl?: string; sha256?: string; provenance?: string;
  };
  const name = data.name ?? hunt.title;
  const licence = data.licence ?? 'ambiguë';
  const check = quarantineCheck({ name, sizeBytes: data.sizeBytes ?? 1024, licence, source: data.source ?? 'source libre' });
  const allowed = licenceAllowed(licence, true);
  if (!check.ok || !allowed.ok) return { ok: false, reason: allowed.reason, state };
  const rights = moduleRecord('rights', `Licence ressource : ${name}`, allowed.reason, [hunt.id], {
    licence, source: data.source ?? '',
    attribution: data.attribution ?? 'conserver selon licence',
    creator: data.creator ?? '', landingUrl: data.landingUrl ?? '',
    sha256: data.sha256 ?? '', clearance: 'vérifiée avant import (quarantaine)',
  });
  let next = appendRecords(state, [rights]);
  if (target === 'patch') {
    const patch = moduleRecord('patches', name, `Ressource libre approuvée depuis ${data.source ?? 'source'}`, [hunt.id, rights.id], { licence, source: data.source ?? '' });
    next = appendRecords(next, [patch]);
    next = { ...next, relations: [{ id: newId('rel'), from: { kind: 'module', id: hunt.id, label: hunt.title }, to: { kind: 'module', id: patch.id, label: patch.title }, label: 'approuvée vers PatchVault', createdAt: Date.now() }, ...next.relations] };
  } else {
    const sampleId = newId('sample');
    next = {
      ...next,
      samples: [{
        id: sampleId, name, kind: 'file',
        ...(data.blobKey ? { blobKey: data.blobKey } : {}),
        ...(data.mime ? { mime: data.mime } : {}),
        sizeBytes: data.sizeBytes ?? 0,
        durationSec: typeof data.durationSec === 'number' ? data.durationSec : 0,
        peaks: Array.isArray(data.peaks) ? data.peaks.slice(0, 512) : [],
        type: 'autre',
        tags: ['ressource-libre', licence, ...(data.source ? [data.source] : [])],
        favorite: false, sourceApp: 'resourcehunter', createdAt: Date.now(), updatedAt: Date.now(),
      }, ...next.samples],
      relations: [{ id: newId('rel'), from: { kind: 'module', id: hunt.id, label: hunt.title }, to: { kind: 'sample', id: sampleId, label: name }, label: 'approuvée vers SampleVault', createdAt: Date.now() }, ...next.relations],
    };
  }
  next = {
    ...next,
    resourceHunts: (next.resourceHunts ?? []).map((r) => r.id === hunt.id ? { ...r, status: 'validé', linkedIds: [...new Set([...r.linkedIds, rights.id])], updatedAt: Date.now() } : r),
  };
  return { ok: true, reason: 'Ressource approuvée, licence tracée dans RightsLedger', state: next };
}

export type AutonomyLevel = 'manuel' | 'assisté' | 'autonome créatif' | 'autonome studio';
export type GuardedAction = 'publier' | 'vendre' | 'dépenser' | 'contacter' | 'supprimer' | 'partager sensible' | 'télécharger licence ambiguë' | 'créer brouillon' | 'snapshot' | 'analyser local';

export function guardrailCheck(action: GuardedAction, level: AutonomyLevel) {
  const alwaysApproval: GuardedAction[] = ['publier', 'vendre', 'dépenser', 'contacter', 'supprimer', 'partager sensible', 'télécharger licence ambiguë'];
  if (alwaysApproval.includes(action)) return { ok: false, approvalRequired: true, reason: `${action} requiert toujours l'approbation de Lorenzo` };
  if (level === 'manuel') return { ok: false, approvalRequired: true, reason: 'mode Manuel : aucune action autonome' };
  if (level === 'assisté' && action === 'créer brouillon') return { ok: false, approvalRequired: true, reason: 'mode Assisté : plan proposé, création après approbation' };
  return { ok: true, approvalRequired: false, reason: 'action locale réversible autorisée par le niveau choisi' };
}

export interface AutonomousContext {
  level: AutonomyLevel;
  goal?: string;
  now?: number;
  batteryLevel?: number | null;
  charging?: boolean | null;
  thermal?: 'froid' | 'normal' | 'chaud' | 'inconnu';
  online?: boolean;
  cloudCallsToday?: number;
  dailyCloudBudget?: number;
  quality?: 'éco' | 'équilibré' | 'max';
  killSwitch?: boolean;
}

export interface AutonomousPlan {
  level: AutonomyLevel;
  goal: string;
  focusIdeaId?: string;
  focusTitle: string;
  steps: { id: string; title: string; collection: ModuleCollection; action: GuardedAction; approvalRequired: boolean }[];
  budget: { tokens: number; cloudCalls: number; minutes: number };
  blockers: string[];
  explanations: string[];
  nextRunAt: number;
  resumeFrom?: string;
  intelligentPlan: IntelligentPlan;
  candidate: ReturnType<typeof generateMusicCandidates>['candidates'][number];
}

export function planAutonomousStudio(state: WorkspaceState, ctx: AutonomousContext): AutonomousPlan {
  const nowMs = ctx.now ?? Date.now();
  const tasteTags = new Set(Object.entries(state.learning.taste).filter(([, v]) => v > 0).map(([k]) => k.toLowerCase()));
  const scoredIdeas = [...state.ideas].map((idea) => {
    let score = idea.status === 'en cours' ? 30 : idea.status === 'brute' ? 18 : 5;
    score += idea.sampleIds.length * 8;
    if (tasteTags.has(idea.mood.toLowerCase())) score += 10;
    if (/mélancolique|nocturne|cloud|drill/i.test(`${idea.mood} ${idea.description}`)) score += 12;
    score += Math.max(0, 10 - Math.floor((nowMs - idea.updatedAt) / 86400000));
    return { idea, score };
  }).sort((a, b) => b.score - a.score);
  const focus = scoredIdeas[0]?.idea;
  const previousRun = (state.agentMissions ?? []).find((r) => (r.data as { kind?: string }).kind === 'autonomous-run' && ['en cours', 'partielle', 'pause'].includes(r.status));
  const blockers: string[] = [];
  if (ctx.killSwitch) blockers.push('kill switch actif');
  if (ctx.level === 'manuel') blockers.push('mode Manuel');
  if (ctx.batteryLevel !== null && ctx.batteryLevel !== undefined && ctx.batteryLevel < 0.2 && !ctx.charging) blockers.push('batterie faible');
  if (ctx.thermal === 'chaud') blockers.push('thermique chaud : reporter les rendus lourds');
  const cloudBudget = ctx.dailyCloudBudget ?? 20;
  const cloudUsed = ctx.cloudCallsToday ?? 0;
  const cloudCalls = ctx.online && cloudUsed < cloudBudget && ctx.quality === 'max' ? 1 : 0;
  if (cloudUsed >= cloudBudget) blockers.push('quota IA cloud gratuit atteint : local seulement');
  const goal = ctx.goal?.trim() || (focus ? `Faire avancer « ${focus.title} » ${focus.mood} ${focus.bpm ?? ''} BPM ${focus.musicalKey} jusqu'à un pack prêt à publier` : 'Créer un beat rap FR mélodique mélancolique prêt à publier');
  const intelligentPlan = planIntelligentMission(state, goal, {
    batteryLevel: ctx.batteryLevel, charging: ctx.charging, thermal: ctx.thermal,
    cloudBudget: Math.max(0, cloudBudget - cloudUsed), quality: ctx.quality,
  });
  const candidate = generateMusicCandidates(state, goal, { count: ctx.thermal === 'chaud' ? 8 : 20 }).candidates[0]!;
  const rawSteps: AutonomousPlan['steps'] = [
    { id: 'resources', title: 'Chercher ressources libres compatibles goût', collection: 'resourceHunts', action: 'analyser local', approvalRequired: false },
    { id: 'kit', title: 'Créer kit drums', collection: 'kits', action: 'créer brouillon', approvalRequired: false },
    { id: 'chords', title: 'Progression et mélodie', collection: 'progressions', action: 'créer brouillon', approvalRequired: false },
    { id: 'bass', title: 'Basse/808 accordée', collection: 'basses', action: 'créer brouillon', approvalRequired: false },
    { id: 'arrangement', title: 'Arrangement et transitions', collection: 'arrangements', action: 'créer brouillon', approvalRequired: false },
    { id: 'critique', title: 'Critique agents et itération bornée', collection: 'battles', action: 'analyser local', approvalRequired: false },
    { id: 'effects', title: 'Effets auto reverb/delay avec verrous manuels', collection: 'patches', action: 'créer brouillon', approvalRequired: false },
    { id: 'mix', title: 'Mix/QC local', collection: 'mixChecks', action: 'analyser local', approvalRequired: false },
    { id: 'rights', title: 'Droits et licences', collection: 'rights', action: 'analyser local', approvalRequired: false },
    { id: 'pack', title: 'Pack prêt à publier (sans publier)', collection: 'metadata', action: 'créer brouillon', approvalRequired: false },
    { id: 'publish', title: 'Publier / vendre / contacter', collection: 'listings', action: 'publier', approvalRequired: true },
  ];
  const steps = rawSteps.map((step) => ({ ...step, approvalRequired: guardrailCheck(step.action, ctx.level).approvalRequired }));
  return {
    level: ctx.level,
    goal,
    focusIdeaId: focus?.id,
    focusTitle: focus?.title ?? 'Nouveau beat autonome',
    steps,
    budget: { tokens: ctx.quality === 'max' ? 16000 : ctx.quality === 'éco' ? 4000 : 9000, cloudCalls: Math.min(cloudCalls, intelligentPlan.estimated.cloudCalls), minutes: ctx.thermal === 'chaud' ? 5 : 25 },
    blockers,
    explanations: [
      `Focus choisi par score goût/projet/samples : ${focus?.title ?? 'nouveau beat'}`,
      `THE Brain : ${candidate.bpm} BPM, ${candidate.musicalKey}, ${candidate.chords.join(' – ')}, score ${candidate.scores.total}`,
      ...intelligentPlan.explanations,
      `Critique : ${intelligentPlan.critiqueChecks.join(', ')}`,
      'Publication, vente, dépense, contact, suppression et partage sensible toujours bloqués sans approbation',
    ],
    nextRunAt: nowMs + (ctx.level === 'autonome studio' ? 6 * 3600000 : 24 * 3600000),
    resumeFrom: previousRun?.id,
    intelligentPlan,
    candidate,
  };
}

export function runAutonomousStudio(state: WorkspaceState, ctx: AutonomousContext): { ok: boolean; reason: string; plan: AutonomousPlan; state: WorkspaceState } {
  const plan = planAutonomousStudio(state, ctx);
  if (ctx.killSwitch) return { ok: false, reason: 'Kill switch actif : aucune action autonome', plan, state };
  if (ctx.level === 'manuel') return { ok: false, reason: 'Mode Manuel : plan seulement, aucune création', plan, state };
  if (plan.blockers.includes('batterie faible')) return { ok: false, reason: 'Batterie faible : reprise reportée', plan, state };
  const lastRun = Math.max(0, ...(state.agentMissions ?? []).filter((r) => (r.data as { kind?: string }).kind === 'autonomous-run').map((r) => r.updatedAt));
  const nowMs = ctx.now ?? Date.now();
  if (lastRun && nowMs - lastRun < 30 * 60000 && !plan.resumeFrom) {
    return { ok: false, reason: 'Anti-boucle : cooldown 30 min entre runs autonomes', plan, state };
  }
  const runRecord = moduleRecord('agentMissions', `Autonomous Studio — ${plan.focusTitle}`, plan.goal, plan.focusIdeaId ? [plan.focusIdeaId] : [], {
    kind: 'autonomous-run', level: ctx.level, plan, journal: plan.explanations, budget: plan.budget,
    guardrails: ['publier/vendre/dépenser/contacter/supprimer/partager sensible = approbation'],
  });
  runRecord.status = ctx.level === 'assisté' ? 'en attente approbation' : 'terminée';
  if (ctx.level === 'assisté') {
    const next = appendRecords(state, [runRecord]);
    return { ok: true, reason: 'Plan autonome proposé, création en attente d’approbation', plan, state: next };
  }
  const deliverables = plan.steps
    .filter((step) => !step.approvalRequired)
    .map((step) => moduleRecord(step.collection, `${step.title} — ${plan.focusTitle}`, `Étape autonome ${step.id} THE Brain : ${plan.candidate.bpm} BPM, ${plan.candidate.musicalKey}, ${plan.candidate.chords.join(' – ')}, score ${plan.candidate.scores.total}.`, [runRecord.id, ...(plan.focusIdeaId ? [plan.focusIdeaId] : [])], {
      autonomousRunId: runRecord.id, step: step.id, goal: plan.goal, seedTaste: appliedSeedTaste(state),
      intelligentStep: plan.intelligentPlan.steps.find((s) => s.id === step.id || (step.id === 'resources' && s.id === 'retrieve') || (step.id === 'chords' && s.id === 'generate') || (step.id === 'mix' && s.id === 'mixqc')),
      candidate: step.id === 'kit' ? { drums: plan.candidate.drums, groove: plan.candidate.groove }
        : step.id === 'chords' ? { chords: plan.candidate.chords, chordMidi: plan.candidate.chordMidi, melody: plan.candidate.melody }
        : step.id === 'bass' ? { bass: plan.candidate.bass, bpm: plan.candidate.bpm, musicalKey: plan.candidate.musicalKey }
        : step.id === 'arrangement' ? { arrangement: plan.candidate.arrangement, transitions: plan.candidate.transitions }
        : step.id === 'critique' ? { scores: plan.candidate.scores, risks: plan.candidate.risks, checks: plan.intelligentPlan.critiqueChecks }
        : step.id === 'effects' || step.id === 'mix' ? { effects: plan.candidate.effects, crewLinkPayload: plan.candidate.effects.crewLinkPayload, scores: plan.candidate.scores }
        : { scores: plan.candidate.scores, features: plan.candidate.features },
      licence: step.collection === 'resourceHunts' ? 'CC0/CC BY seulement, quarantaine avant import' : undefined,
      clearance: step.collection === 'rights' ? 'à vérifier avant publication' : undefined,
    }));
  runRecord.linkedIds = [...new Set([...runRecord.linkedIds, ...deliverables.map((r) => r.id)])];
  const noteId = newId('note');
  let next = appendRecords(state, [snapshotRecord(state, 'Snapshot avant Autonomous Studio', [runRecord.id]), runRecord, ...deliverables]);
  next = {
    ...next,
    notes: [{ id: noteId, title: `Journal autonome : ${plan.focusTitle}`, body: [...plan.explanations, `Livrables : ${deliverables.map((r) => r.title).join(', ')}`, 'Prochaine action bloquée sans approbation : publier/vendre/contacter.'].join('\n'), tags: ['autonome', 'journal'], sourceApp: 'agentos', createdAt: nowMs, updatedAt: nowMs }, ...next.notes],
    relations: [...deliverables.map((r) => ({ id: newId('rel'), from: { kind: 'module' as const, id: runRecord.id, label: runRecord.title }, to: { kind: 'module' as const, id: r.id, label: r.title }, label: 'produit en autonomie', createdAt: nowMs })), ...next.relations],
    inbox: [{ id: newId('inbox'), fromApp: 'agentos', toApp: 'hub', title: 'Autonomous Studio a avancé', body: `${plan.focusTitle} : pack brouillon prêt, publication en attente d’approbation.`, ref: { kind: 'module', id: runRecord.id, label: runRecord.title }, read: false, createdAt: nowMs }, ...next.inbox],
  };
  return { ok: true, reason: 'Run autonome terminé jusqu’au pack brouillon, publication bloquée sans approbation', plan, state: next };
}
