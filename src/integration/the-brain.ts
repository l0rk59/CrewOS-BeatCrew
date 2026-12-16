// THE Brain BeatCrew : pendant intégré/léger du cerveau CrewOS.
//
// Couches : perception audio/MIDI/projet/goût/contexte ; mémoires
// épisodique/sémantique/procédurale/goût/signature/agents ; modèle du
// monde studio ; raisonnement hiérarchique 12 agents ; créativité
// probabiliste ; critique QC/originalité/droits/goût ; apprentissage et
// distillation ; action permissionnée ; langage FR explicable ;
// méta-cognition confiance/limites/budgets/benchmarks.
//
// Aucun modèle externe requis, PC faible respecté, stockage Xiaomi 1 To
// utilisé comme mémoire par niveaux. Ce n'est pas un LLM généraliste.

import type { Project, SampleMeta } from '../core/types';
import type { AgentId } from '../agents/types';
import { CREW } from '../agents/types';
import type { AutonomousState } from './autonomous';
import { EMBEDDED_INTELLIGENCE_BUDGET } from './local-intelligence';
import {
  generateBestCandidate,
  intelligenceTransparency,
  parseRichBrief,
  planTwelveAgents,
  predictContextualPreference,
  runLorenzoBenchmarks,
  updateContextualPreferences,
  type CandidateScore,
  type ContextualPreferenceModel,
  type GeneratedCandidate,
  type RichBrief,
} from './strong-local-intelligence';
import {
  storageDashboard,
  XIAOMI_1TB_STORAGE_BUDGETS,
  type IntelligenceStorageBudgets,
  type IntelligenceStorageEntry,
  type StorageDashboard,
} from './intelligence-storage';

export interface BrainMemory {
  episodic: Array<{ id: string; at: string; event: string; outcome: string }>;
  semantic: Array<{ id: string; concept: string; facts: string[]; confidence: number }>;
  procedural: Array<{ id: string; when: string[]; then: string; confidence: number }>;
  taste: { artists: string[]; genres: string[]; moods: string[]; likedTags: string[]; dislikedTags: string[] };
  signature: { label: string; descriptors: string[]; avoid: string[] };
  agents: Partial<Record<AgentId, { wins: number; losses: number; missions: number; specialty: string }>>;
  preferences: ContextualPreferenceModel;
}

export interface BrainPerception {
  project: {
    id: string;
    title: string;
    bpm: number;
    genre: string;
    mood: string;
    tracks: number;
    patterns: number;
    sections: number;
    notes: number;
    drumSteps: number;
  };
  audio: { qualityScore: number | null; issues: string[] };
  midi: { inputs: string[]; lastMessage: string | null };
  taste: { artists: string[]; source: 'spotify-seed' | 'spotify-import' | 'local-feedback' };
  context: { autonomyLevel: number; paused: boolean; killSwitch: boolean; batteryLevel: number | null; charging: boolean | null };
  library: { samples: number; sources: Record<string, number> };
}

export interface BrainWorldModel {
  studioState: 'empty' | 'sketch' | 'arranged' | 'mixing' | 'release-ready' | 'blocked';
  bottlenecks: string[];
  opportunities: string[];
  risks: string[];
  nextBestAction: string;
}

export interface BrainCritique {
  qc: number;
  originality: number;
  rights: 'clear' | 'unknown' | 'blocked';
  taste: number;
  signature: number;
  verdict: 'iterate' | 'ready-local-pack' | 'blocked-approval' | 'needs-listening';
  objections: string[];
}

export interface BrainAction {
  agent: AgentId;
  title: string;
  kind: 'create' | 'revise' | 'analyze' | 'export-local' | 'learn' | 'approval';
  needsApproval: boolean;
  rollback: string;
  verification: string;
}

export interface BrainThought {
  perception: BrainPerception;
  memorySummary: Record<keyof BrainMemory, number | string>;
  world: BrainWorldModel;
  brief: RichBrief;
  candidate: GeneratedCandidate;
  score: CandidateScore;
  critique: BrainCritique;
  hierarchicalPlan: ReturnType<typeof planTwelveAgents>;
  actions: BrainAction[];
  explanationFr: string;
  metacognition: {
    confidence: number;
    knows: string[];
    doesNotKnow: string[];
    budget: typeof EMBEDDED_INTELLIGENCE_BUDGET;
    storage: StorageDashboard;
    benchmarks: ReturnType<typeof runLorenzoBenchmarks>;
  };
  updatedMemory: BrainMemory;
}

export function defaultBrainMemory(): BrainMemory {
  return {
    episodic: [],
    semantic: [
      { id: 'semantic-rap-fr', concept: 'rap FR mélancolique', facts: ['mineur', 'piano/keys sombres', '808 lisible', 'espace voix'], confidence: 0.9 },
      { id: 'semantic-signature', concept: 'signature Lorenzo', facts: ['centre solide', 'motif mémorable', 'hats précis', 'mono compatible'], confidence: 0.88 },
    ],
    procedural: [
      { id: 'proc-qc', when: ['avant export'], then: 'Rendre, mesurer QC, corriger peak/mono/DC, exporter 24 bits + 32 float', confidence: 0.92 },
      { id: 'proc-rights', when: ['ressource externe'], then: 'Licence + provenance + quarantaine avant import', confidence: 0.95 },
    ],
    taste: {
      artists: ['So La Lune', 'Bouss', 'Jul', 'SCH', 'Maes', 'PNL', 'Vald', 'Souffrance'],
      genres: ['trap', 'drill', 'rap FR'],
      moods: ['mélancolique', 'sombre'],
      likedTags: ['piano', '808', 'mineur'],
      dislikedTags: [],
    },
    signature: {
      label: 'Signature Lorenzo — rap FR mélancolique',
      descriptors: ['mélodies mineures mémorables', 'piano/keys sombres', '808 lisible et accordée', 'hats précis', 'centre solide', 'espace pour la voix'],
      avoid: ['copier une référence', '808 qui masque le kick', 'largeur mono fragile', 'loudness sans punch'],
    },
    agents: Object.fromEntries((Object.keys(CREW) as AgentId[]).map((agent) => [agent, {
      wins: 0, losses: 0, missions: 0, specialty: CREW[agent].role,
    }])) as BrainMemory['agents'],
    preferences: { weights: {}, observations: 0 },
  };
}

export function normalizeBrainMemory(raw: unknown): BrainMemory {
  const base = defaultBrainMemory();
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return base;
  const r = raw as Partial<BrainMemory>;
  const cleanList = (value: unknown, max = 200) => Array.isArray(value) ? value.slice(0, max) : [];
  return {
    episodic: cleanList(r.episodic) as BrainMemory['episodic'],
    semantic: cleanList(r.semantic).length ? cleanList(r.semantic) as BrainMemory['semantic'] : base.semantic,
    procedural: cleanList(r.procedural).length ? cleanList(r.procedural) as BrainMemory['procedural'] : base.procedural,
    taste: { ...base.taste, ...(typeof r.taste === 'object' && r.taste ? r.taste : {}) },
    signature: { ...base.signature, ...(typeof r.signature === 'object' && r.signature ? r.signature : {}) },
    agents: { ...base.agents, ...(typeof r.agents === 'object' && r.agents ? r.agents : {}) },
    preferences: {
      weights: typeof r.preferences?.weights === 'object' && r.preferences.weights ? r.preferences.weights : {},
      observations: Math.max(0, Math.floor(r.preferences?.observations ?? 0)),
    },
  };
}

export function perceiveStudio(input: {
  project: Project;
  library: SampleMeta[];
  autonomous: AutonomousState;
  qualityScore?: number | null;
  qualityIssues?: string[];
  midiInputs?: string[];
  lastMidiMessage?: string | null;
  tasteArtists?: string[];
  batteryLevel?: number | null;
  charging?: boolean | null;
}): BrainPerception {
  const notes = input.project.patterns.reduce(
    (sum, pattern) => sum + Object.values(pattern.notes).reduce((n, list) => n + list.length, 0),
    0,
  );
  const drumTrackIds = new Set(input.project.tracks.filter((track) => track.kind === 'drum').map((track) => track.id));
  const drumSteps = input.project.patterns.reduce(
    (sum, pattern) => sum + Object.entries(pattern.notes)
      .filter(([trackId]) => drumTrackIds.has(trackId))
      .reduce((n, [, list]) => n + list.length, 0),
    0,
  );
  const sources: Record<string, number> = {};
  for (const sample of input.library) sources[sample.source] = (sources[sample.source] ?? 0) + 1;
  return {
    project: {
      id: input.project.id,
      title: input.project.name,
      bpm: Math.round(input.project.bpm),
      genre: input.project.genre ?? 'trap',
      mood: input.project.mood ?? 'mélancolique',
      tracks: input.project.tracks.length,
      patterns: input.project.patterns.length,
      sections: input.project.sections.length,
      notes,
      drumSteps,
    },
    audio: { qualityScore: input.qualityScore ?? null, issues: input.qualityIssues ?? [] },
    midi: { inputs: input.midiInputs ?? [], lastMessage: input.lastMidiMessage ?? null },
    taste: {
      artists: input.tasteArtists?.length ? input.tasteArtists : defaultBrainMemory().taste.artists,
      source: input.tasteArtists?.length ? 'spotify-import' : 'spotify-seed',
    },
    context: {
      autonomyLevel: input.autonomous.level,
      paused: input.autonomous.paused,
      killSwitch: input.autonomous.killSwitch,
      batteryLevel: input.batteryLevel ?? null,
      charging: input.charging ?? null,
    },
    library: { samples: input.library.length, sources },
  };
}

export function buildWorldModel(perception: BrainPerception, rightsAlerts = 0): BrainWorldModel {
  const bottlenecks: string[] = [];
  const opportunities: string[] = [];
  const risks: string[] = [];
  if (perception.project.notes < 24 && perception.project.drumSteps < 32) bottlenecks.push('Projet encore sketch : matière musicale insuffisante');
  if (perception.project.sections < 4) bottlenecks.push('Arrangement peu développé');
  if (perception.audio.qualityScore === null) bottlenecks.push('QC audio non mesuré');
  else if (perception.audio.qualityScore < 78) bottlenecks.push(`QC audio ${perception.audio.qualityScore}/100 à corriger`);
  if (perception.library.samples < 8) opportunities.push('Bibliothèque légère : ressources libres en quarantaine à proposer');
  if (perception.taste.artists.length) opportunities.push(`Goût ${perception.taste.artists.slice(0, 3).join(', ')} exploitable comme direction, sans copie`);
  if (rightsAlerts > 0) risks.push(`${rightsAlerts} alerte(s) droits : publication/placement bloqués sans approbation`);
  if (perception.context.killSwitch) risks.push('Kill switch actif');
  if (perception.context.paused) risks.push('Autonomie en pause');
  const studioState: BrainWorldModel['studioState'] =
    rightsAlerts > 0 ? 'blocked'
      : perception.project.notes < 24 && perception.project.drumSteps < 32 ? 'sketch'
        : perception.project.sections < 4 ? 'arranged'
          : perception.audio.qualityScore === null || perception.audio.qualityScore < 78 ? 'mixing'
            : 'release-ready';
  const nextBestAction =
    studioState === 'blocked' ? 'Vérifier les droits avant toute publication'
      : studioState === 'sketch' ? 'Créer drums/basse/harmonie/mélodie signature'
        : studioState === 'arranged' ? 'Développer arrangement et transitions'
          : studioState === 'mixing' ? 'Mesurer QC, corriger mix/master'
            : 'Préparer pack local stems/versions, publication seulement avec approbation';
  return { studioState, bottlenecks, opportunities, risks, nextBestAction };
}

export function thinkWithBrain(input: {
  project: Project;
  library: SampleMeta[];
  autonomous: AutonomousState;
  memory?: BrainMemory;
  briefText?: string;
  qualityScore?: number | null;
  qualityIssues?: string[];
  rightsAlerts?: number;
  tasteArtists?: string[];
  batteryLevel?: number | null;
  charging?: boolean | null;
  storageEntries?: IntelligenceStorageEntry[];
  storageBudgets?: Partial<IntelligenceStorageBudgets>;
  feedback?: { liked: boolean };
}): BrainThought {
  const memory = normalizeBrainMemory(input.memory ?? defaultBrainMemory());
  const perception = perceiveStudio(input);
  const world = buildWorldModel(perception, input.rightsAlerts ?? 0);
  const briefText = input.briefText?.trim() || `Beat ${perception.project.genre} ${perception.project.mood} ${perception.project.bpm} BPM piano sombre 808 lisible, espace pour la voix, signature Lorenzo`;
  const brief = parseRichBrief(briefText);
  const preference = predictContextualPreference(memory.preferences, {
    genre: brief.genre,
    mood: brief.mood,
    bpm: brief.bpm ?? perception.project.bpm,
    instruments: brief.instruments,
  });
  const best = generateBestCandidate(brief, {
    seeds: 24,
    likedTags: memory.taste.likedTags,
    dislikedTags: memory.taste.dislikedTags,
  });
  const score: CandidateScore = {
    ...best.score,
    taste: Math.max(0, Math.min(100, Math.round(best.score.taste * 0.8 + preference.score * 0.2))),
  };
  score.total = Math.round(score.taste * 0.3 + score.signature * 0.3 + score.originality * 0.2 + score.qcProxy * 0.2);
  const critique: BrainCritique = {
    qc: input.qualityScore ?? score.qcProxy,
    originality: score.originality,
    rights: (input.rightsAlerts ?? 0) > 0 ? 'blocked' : 'unknown',
    taste: score.taste,
    signature: score.signature,
    verdict: (input.rightsAlerts ?? 0) > 0 ? 'blocked-approval'
      : input.qualityScore === null || input.qualityScore === undefined ? 'needs-listening'
        : score.total >= 80 && input.qualityScore >= 78 ? 'ready-local-pack' : 'iterate',
    objections: [
      ...score.weaknesses,
      ...world.risks,
      ...(critiqueRightsObjection(input.rightsAlerts ?? 0)),
    ],
  };
  const hierarchicalPlan = planTwelveAgents(brief);
  const actions: BrainAction[] = hierarchicalPlan.tasks.map((task) => ({
    agent: task.agent,
    title: task.title,
    kind: task.agent === 'critic' ? 'analyze' : task.agent === 'master' ? 'export-local' : 'create',
    needsApproval: false,
    rollback: 'Snapshot projet avant cycle, undo global, rollback Studio OS',
    verification: task.verification,
  }));
  if (critique.rights === 'blocked') {
    actions.push({
      agent: 'director',
      title: 'Approuver ou corriger les droits avant publication/placement',
      kind: 'approval',
      needsApproval: true,
      rollback: 'Aucune action externe tant que non approuvée',
      verification: 'RightsLedger relu par Lorenzo',
    });
  }
  const updatedMemory: BrainMemory = {
    ...memory,
    episodic: [
      ...memory.episodic,
      {
        id: `episode-${Date.now()}`,
        at: new Date().toISOString(),
        event: `Réflexion THE Brain sur ${perception.project.title}`,
        outcome: `${world.studioState}, candidat ${score.total}/100, verdict ${critique.verdict}`,
      },
    ].slice(-200),
    preferences: input.feedback
      ? updateContextualPreferences(memory.preferences, {
        genre: brief.genre,
        mood: brief.mood,
        bpm: brief.bpm ?? perception.project.bpm,
        instruments: brief.instruments,
      }, input.feedback.liked)
      : memory.preferences,
  };
  const transparency = intelligenceTransparency(brief, score);
  const storage = storageDashboard(input.storageEntries ?? [], input.storageBudgets ?? XIAOMI_1TB_STORAGE_BUDGETS);
  return {
    perception,
    memorySummary: {
      episodic: updatedMemory.episodic.length,
      semantic: updatedMemory.semantic.length,
      procedural: updatedMemory.procedural.length,
      taste: updatedMemory.taste.artists.join(', '),
      signature: updatedMemory.signature.label,
      agents: Object.keys(updatedMemory.agents).length,
      preferences: updatedMemory.preferences.observations,
    },
    world,
    brief,
    candidate: best.candidate,
    score,
    critique,
    hierarchicalPlan,
    actions,
    explanationFr: [
      `Je perçois « ${perception.project.title} » en état ${world.studioState}.`,
      `Prochaine meilleure action : ${world.nextBestAction}.`,
      `Candidat local ${score.total}/100 après ${best.evaluated} graines probabilistes.`,
      `Critique : QC ${critique.qc}, originalité ${critique.originality}, goût ${critique.taste}, signature ${critique.signature}, droits ${critique.rights}.`,
      critique.objections.length ? `Objections : ${critique.objections.join(' ; ')}.` : 'Aucune objection bloquante locale.',
      'Aucun modèle externe requis ; cloud gratuit seulement en renfort distillé.',
    ].join(' '),
    metacognition: {
      confidence: score.confidence,
      knows: transparency.knows,
      doesNotKnow: transparency.doesNotKnow,
      budget: EMBEDDED_INTELLIGENCE_BUDGET,
      storage,
      benchmarks: runLorenzoBenchmarks(),
    },
    updatedMemory,
  };
}

function critiqueRightsObjection(rightsAlerts: number): string[] {
  return rightsAlerts > 0 ? ['Droits à vérifier avant publication, vente ou placement'] : [];
}

/** Entité CrewLink sûre : mémoire/goût/objectifs/missions/feedback, sans secrets. */
export function brainCrewLinkEntity(thought: BrainThought, now = new Date()): Record<string, unknown> {
  return {
    id: `the-brain-${thought.perception.project.id}`,
    title: 'THE Brain BeatCrew',
    status: thought.world.studioState,
    notes: thought.explanationFr.slice(0, 1000),
    tags: ['the-brain', 'memoire', 'gout', 'objectifs', 'missions'],
    linkedIds: [thought.perception.project.id],
    data: {
      confidence: Math.round(thought.metacognition.confidence * 100),
      score: thought.score.total,
      taste: thought.score.taste,
      signature: thought.score.signature,
      originality: thought.score.originality,
      qc: thought.critique.qc,
      verdict: thought.critique.verdict,
      nextBestAction: thought.world.nextBestAction,
      artists: thought.perception.taste.artists.slice(0, 12),
      memoryEpisodic: Number(thought.memorySummary.episodic),
      memorySemantic: Number(thought.memorySummary.semantic),
      memoryProcedural: Number(thought.memorySummary.procedural),
      preferenceObservations: Number(thought.memorySummary.preferences),
      storageBudgetGb: thought.metacognition.storage.totalBudgetGb,
      reserveFreeGb: thought.metacognition.storage.budgets.reserveFreeGb,
      externalModelRequired: false,
    },
    updatedAt: now.toISOString(),
  };
}
