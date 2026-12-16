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
import { normalizeTaste, type Taste } from '../agents/taste';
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
  /**
   * Score calibré par l'évidence externe (QC mesuré, feedback utilisateur,
   * observations de goût) : le candidat généré ET noté par les mêmes
   * heuristiques ne peut pas s'auto-décerner un 90. Sans évidence externe,
   * le score est ramené vers 50 et plafonné.
   */
  calibratedScore: number;
  /** Preuves externes réellement disponibles pour ce score. */
  evidence: string[];
  /**
   * Veto adverse borné : ne bloque que sur des motifs durs (droits, QC
   * mesuré sous le plancher, originalité effondrée), au plus
   * maxIterations relances, et toujours levable par Lorenzo — jamais une
   * boucle de critique infinie ni un veto de goût déguisé.
   */
  veto: { active: boolean; reasons: string[]; maxIterations: number; overridableBy: 'user' };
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
      // Aucun genre codé en dur : la signature s'apprend des feedbacks,
      // des références choisies et des projets — musique du monde incluse.
      { id: 'semantic-signature', concept: 'signature personnelle', facts: ['motif mémorable', 'centre solide', 'mono compatible', 'espace pour l’élément principal'], confidence: 0.6 },
    ],
    procedural: [
      { id: 'proc-qc', when: ['avant export'], then: 'Rendre, mesurer QC, corriger peak/mono/DC, exporter 24 bits + 32 float', confidence: 0.92 },
      { id: 'proc-rights', when: ['ressource externe'], then: 'Licence + provenance + quarantaine avant import', confidence: 0.95 },
    ],
    taste: {
      artists: [],
      genres: [],
      moods: [],
      likedTags: [],
      dislikedTags: [],
    },
    signature: {
      label: 'Signature personnelle — à apprendre',
      descriptors: ['motif mémorable', 'centre solide', 'espace pour l’élément principal'],
      avoid: ['copier une référence', 'basse qui masque le kick', 'largeur mono fragile', 'loudness sans punch'],
    },
    agents: Object.fromEntries((Object.keys(CREW) as AgentId[]).map((agent) => [agent, {
      wins: 0, losses: 0, missions: 0, specialty: CREW[agent].role,
    }])) as BrainMemory['agents'],
    preferences: { weights: {}, observations: 0 },
  };
}

/**
 * Frontière de confiance de la mémoire relue (stockage, import, CrewLink) :
 * chaque champ est revalidé et borné — aucun cast d'objet arbitraire, aucun
 * NaN, aucun compteur négatif ou géant ne survit à la relecture.
 */
export function normalizeBrainMemory(raw: unknown): BrainMemory {
  const base = defaultBrainMemory();
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return base;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max: number, fallback = ''): string =>
    // eslint-disable-next-line no-control-regex -- frontière d'import : on retire les caractères de contrôle
    typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) || fallback : fallback;
  const strList = (v: unknown, maxItems: number, maxLen: number): string[] =>
    Array.isArray(v)
      ? [...new Set(v.map((x) => str(x, maxLen)).filter(Boolean))].slice(0, maxItems)
      : [];
  const conf = (v: unknown, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;
  const count = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.max(0, Math.min(100000, v)) * 1000) / 1000 : 0;
  const rows = (v: unknown, max: number): Array<Record<string, unknown>> =>
    Array.isArray(v)
      ? v.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)).slice(0, max)
      : [];

  const episodic = rows(r.episodic, 200).map((e, i) => ({
    id: str(e.id, 80, `episode-${i + 1}`),
    at: str(e.at, 40, new Date(0).toISOString()),
    event: str(e.event, 300),
    outcome: str(e.outcome, 300),
  })).filter((e) => e.event || e.outcome);
  const semantic = rows(r.semantic, 200).map((e, i) => ({
    id: str(e.id, 80, `semantic-${i + 1}`),
    concept: str(e.concept, 120),
    facts: strList(e.facts, 24, 160),
    confidence: conf(e.confidence, 0.5),
  })).filter((e) => e.concept);
  const procedural = rows(r.procedural, 200).map((e, i) => ({
    id: str(e.id, 80, `proc-${i + 1}`),
    when: strList(e.when, 12, 120),
    then: str(e.then, 400),
    confidence: conf(e.confidence, 0.5),
  })).filter((e) => e.then);

  const tasteRaw = typeof r.taste === 'object' && r.taste !== null && !Array.isArray(r.taste)
    ? r.taste as Record<string, unknown> : {};
  const signatureRaw = typeof r.signature === 'object' && r.signature !== null && !Array.isArray(r.signature)
    ? r.signature as Record<string, unknown> : {};
  const agentsRaw = typeof r.agents === 'object' && r.agents !== null && !Array.isArray(r.agents)
    ? r.agents as Record<string, unknown> : {};
  const agents: BrainMemory['agents'] = {};
  for (const id of Object.keys(CREW) as AgentId[]) {
    const a = agentsRaw[id];
    const row = typeof a === 'object' && a !== null && !Array.isArray(a) ? a as Record<string, unknown> : {};
    agents[id] = {
      wins: count(row.wins),
      losses: count(row.losses),
      missions: Math.floor(count(row.missions)),
      specialty: str(row.specialty, 160, CREW[id].role),
    };
  }
  const prefRaw = typeof r.preferences === 'object' && r.preferences !== null && !Array.isArray(r.preferences)
    ? r.preferences as Record<string, unknown> : {};
  const weights: Record<string, number> = {};
  if (typeof prefRaw.weights === 'object' && prefRaw.weights !== null && !Array.isArray(prefRaw.weights)) {
    for (const [key, value] of Object.entries(prefRaw.weights as Record<string, unknown>)) {
      if (Object.keys(weights).length >= 512) break;
      const cleanKey = str(key, 120);
      if (!cleanKey || typeof value !== 'number' || !Number.isFinite(value)) continue;
      weights[cleanKey] = Math.max(-10, Math.min(10, value));
    }
  }
  return {
    episodic,
    semantic: semantic.length ? semantic : base.semantic,
    procedural: procedural.length ? procedural : base.procedural,
    taste: {
      artists: strList(tasteRaw.artists, 64, 120),
      genres: strList(tasteRaw.genres, 64, 80),
      moods: strList(tasteRaw.moods, 64, 80),
      likedTags: strList(tasteRaw.likedTags, 128, 80),
      dislikedTags: strList(tasteRaw.dislikedTags, 128, 80),
    },
    signature: {
      label: str(signatureRaw.label, 160, base.signature.label),
      descriptors: strList(signatureRaw.descriptors, 32, 160).length
        ? strList(signatureRaw.descriptors, 32, 160) : base.signature.descriptors,
      avoid: strList(signatureRaw.avoid, 32, 160).length
        ? strList(signatureRaw.avoid, 32, 160) : base.signature.avoid,
    },
    agents,
    preferences: {
      weights,
      observations: Math.floor(count(prefRaw.observations)),
    },
  };
}

/**
 * Mémoire/goût unifiés : le goût BeatCrew (lanes/presets par genre), les
 * scores agents autonomes et la mémoire THE Brain racontent la même
 * histoire au lieu de trois copies divergentes. Fusion sans double
 * comptage : les compteurs agents prennent le max des deux sources (même
 * événement vu des deux côtés), les tags de goût viennent des lanes et
 * presets réellement aimés/rejetés.
 */
export function syncBrainWithTasteAndAgents(
  memory: BrainMemory,
  input: { taste?: Taste; agentScores?: AutonomousState['agentScores'] },
): BrainMemory {
  const base = normalizeBrainMemory(memory);
  const liked = new Set(base.taste.likedTags);
  const disliked = new Set(base.taste.dislikedTags);
  const genres = new Set(base.taste.genres);
  if (input.taste) {
    const taste = normalizeTaste(input.taste);
    for (const [genre, g] of Object.entries(taste.genres)) {
      if (g.likes > g.dislikes) genres.add(genre);
      for (const [lane, score] of Object.entries(g.lanes)) {
        if (score >= 2) { liked.add(lane); disliked.delete(lane); }
        else if (score <= -2) { disliked.add(lane); liked.delete(lane); }
      }
      for (const [preset, score] of Object.entries(g.presets)) {
        if (score >= 2) { liked.add(preset); disliked.delete(preset); }
        else if (score <= -2) { disliked.add(preset); liked.delete(preset); }
      }
    }
  }
  const agents = { ...base.agents };
  if (input.agentScores) {
    for (const id of Object.keys(CREW) as AgentId[]) {
      const external = input.agentScores[id];
      const current = agents[id] ?? { wins: 0, losses: 0, missions: 0, specialty: CREW[id].role };
      if (!external) { agents[id] = current; continue; }
      agents[id] = {
        ...current,
        wins: Math.max(current.wins, external.wins),
        losses: Math.max(current.losses, external.losses),
        missions: Math.max(current.missions, external.missions),
      };
    }
  }
  return normalizeBrainMemory({
    ...base,
    taste: {
      ...base.taste,
      genres: [...genres],
      likedTags: [...liked],
      dislikedTags: [...disliked],
    },
    agents,
  });
}

/** Scores agents vus par THE Brain, réinjectables dans l'état autonome. */
export function agentScoresFromBrain(memory: BrainMemory): AutonomousState['agentScores'] {
  const base = normalizeBrainMemory(memory);
  const out: AutonomousState['agentScores'] = {};
  for (const id of Object.keys(CREW) as AgentId[]) {
    const a = base.agents[id];
    if (a) out[id] = { wins: a.wins, losses: a.losses, missions: a.missions };
  }
  return out;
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
      genre: input.project.genre ?? 'à définir',
      mood: input.project.mood ?? 'à définir',
      tracks: input.project.tracks.length,
      patterns: input.project.patterns.length,
      sections: input.project.sections.length,
      notes,
      drumSteps,
    },
    audio: { qualityScore: input.qualityScore ?? null, issues: input.qualityIssues ?? [] },
    midi: { inputs: input.midiInputs ?? [], lastMessage: input.lastMidiMessage ?? null },
    taste: {
      artists: input.tasteArtists?.length ? input.tasteArtists.slice(0, 64) : [],
      source: input.tasteArtists?.length ? 'spotify-import' : 'local-feedback',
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
  else opportunities.push('Goût pas encore appris : demander un feedback ou importer des références choisies, sans genre imposé');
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
  feedback?: { liked: boolean; contributions?: Array<{ agent: AgentId; share: number }> };
}): BrainThought {
  const memory = normalizeBrainMemory(input.memory ?? defaultBrainMemory());
  const perception = perceiveStudio(input);
  const world = buildWorldModel(perception, input.rightsAlerts ?? 0);
  const briefText = input.briefText?.trim() || `Morceau ${perception.project.genre} ${perception.project.mood} ${perception.project.bpm} BPM, motif mémorable, espace pour l’élément principal, signature personnelle apprise`;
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
  // Critique adverse : cherche ce qui invalide le score auto-référentiel.
  const evidence: string[] = [];
  let evidenceWeight = 0.25; // heuristiques internes seules
  if (input.qualityScore !== null && input.qualityScore !== undefined) {
    evidence.push(`QC audio mesuré ${input.qualityScore}/100`);
    evidenceWeight += 0.35;
  }
  if (input.feedback) {
    evidence.push(input.feedback.liked ? 'feedback utilisateur positif' : 'feedback utilisateur négatif');
    evidenceWeight += 0.25;
  }
  if (memory.preferences.observations > 0) {
    evidence.push(`${memory.preferences.observations} observation(s) de goût passées`);
    evidenceWeight += 0.15;
  }
  if (!evidence.length) evidence.push('aucune évidence externe : score interne seulement, plafonné');
  const calibratedScore = Math.max(0, Math.min(
    evidenceWeight <= 0.25 ? 74 : 100,
    Math.round(50 + (score.total - 50) * Math.min(1, evidenceWeight)),
  ));
  const vetoReasons: string[] = [];
  if ((input.rightsAlerts ?? 0) > 0) vetoReasons.push('droits bloquants : publication/vente interdites sans validation');
  if (input.qualityScore !== null && input.qualityScore !== undefined && input.qualityScore < 55) {
    vetoReasons.push(`QC mesuré ${input.qualityScore}/100 sous le plancher 55`);
  }
  if (score.originality < 35) vetoReasons.push(`originalité ${score.originality}/100 : trop proche d’une référence`);
  const critique: BrainCritique = {
    qc: input.qualityScore ?? score.qcProxy,
    originality: score.originality,
    rights: (input.rightsAlerts ?? 0) > 0 ? 'blocked' : 'unknown',
    taste: score.taste,
    signature: score.signature,
    verdict: vetoReasons.length && (input.rightsAlerts ?? 0) > 0 ? 'blocked-approval'
      : vetoReasons.length ? 'iterate'
        : input.qualityScore === null || input.qualityScore === undefined ? 'needs-listening'
          : calibratedScore >= 80 && input.qualityScore >= 78 ? 'ready-local-pack' : 'iterate',
    objections: [
      ...score.weaknesses,
      ...world.risks,
      ...vetoReasons,
      ...(critiqueRightsObjection(input.rightsAlerts ?? 0)),
    ],
    calibratedScore,
    evidence,
    veto: { active: vetoReasons.length > 0, reasons: vetoReasons, maxIterations: 2, overridableBy: 'user' },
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
  const creditedAgents = { ...memory.agents };
  if (input.feedback?.contributions?.length) {
    const valid = input.feedback.contributions.filter(
      (c) => (Object.keys(CREW) as AgentId[]).includes(c.agent) && Number.isFinite(c.share) && c.share > 0,
    );
    const totalShare = valid.reduce((sum, c) => sum + c.share, 0);
    for (const c of valid) {
      const share = c.share / totalShare;
      const current = creditedAgents[c.agent] ?? { wins: 0, losses: 0, missions: 0, specialty: CREW[c.agent].role };
      creditedAgents[c.agent] = {
        ...current,
        wins: Math.round((current.wins + (input.feedback.liked ? share : 0)) * 1000) / 1000,
        losses: Math.round((current.losses + (input.feedback.liked ? 0 : share)) * 1000) / 1000,
      };
    }
  }
  const updatedMemory: BrainMemory = {
    ...memory,
    agents: creditedAgents,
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
      `Critique : QC ${critique.qc}, originalité ${critique.originality}, goût ${critique.taste}, signature ${critique.signature}, droits ${critique.rights}, score calibré ${critique.calibratedScore}/100 (évidence : ${critique.evidence.join(' ; ')})${critique.veto.active ? `, veto borné actif : ${critique.veto.reasons.join(' ; ')}` : ''}.`,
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
