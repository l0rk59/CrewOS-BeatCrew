/**
 * THE Brain CrewOS — architecture cognitive intégrée et légère.
 *
 * Ce n'est ni une conscience, ni un LLM généraliste, ni un modèle externe.
 * C'est une orchestration explicable de perception, mémoires, modèle du
 * monde, raisonnement symbolique/probabiliste, créativité musicale, critique,
 * apprentissage personnel, action permissionnée, langage FR par composition
 * et méta-cognition budgétaire. Le 1 To sert de mémoire; le calcul reste
 * borné pour PC faible et Xiaomi.
 */
import { debateAgents } from './agentos';
import {
  INTELLIGENCE_LEVEL, PERFORMANCE_BUDGETS, applyDistilledRules, generateMusicCandidates,
  integratedAnswer, learnPreferenceModel, nextPreferenceQuestion, parseBrief,
  planIntelligentMission, runIntegratedBenchmarks, searchWorkspaceIntel,
  workspaceDocs, type DistilledCacheEntry, type GeneratedCandidate, type ParsedBrief,
} from './integratedIntel';
import { storageDashboard } from './storageIntel';
import type { WorkspaceState } from './types';

const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));
const round2 = (v: number) => Math.round(v * 100) / 100;

export interface BrainContext {
  now?: number;
  batteryLevel?: number | null;
  charging?: boolean | null;
  thermal?: 'froid' | 'normal' | 'chaud' | 'inconnu';
  online?: boolean;
  cloudBudget?: number;
  autonomy?: 'manuel' | 'assisté' | 'autonome créatif' | 'autonome studio';
  voiceTranscript?: string;
  midiNotes?: number[];
  audioFeatures?: { bpm?: number; musicalKey?: string; peakDb?: number; correlation?: number; crestDb?: number };
  distilled?: DistilledCacheEntry[];
}

export function perceive(state: WorkspaceState, input: string, ctx: BrainContext = {}) {
  const brief = parseBrief(input);
  const hour = new Date(ctx.now ?? Date.now()).getHours();
  return {
    text: { raw: input, brief },
    voice: ctx.voiceTranscript
      ? { transcript: ctx.voiceTranscript, note: 'transcription fournie par la plateforme; aucune écoute permanente' }
      : { transcript: null, note: 'voix inactive tant que Lorenzo ne l’active pas' },
    audio: {
      samples: state.samples.length,
      analyzed: state.samples.filter((s) => s.bpm || s.musicalKey || s.levelDb !== undefined).length,
      features: ctx.audioFeatures ?? null,
      limits: 'features approximatives, pas écoute subjective',
    },
    midi: {
      notes: ctx.midiNotes ?? [],
      patterns: (state.midiPatterns ?? []).length,
      grooves: (state.grooves ?? []).length,
    },
    projects: {
      ideas: state.ideas.length,
      activeIdeas: state.ideas.filter((i) => i.status === 'en cours').length,
      releases: state.releases.length,
      missions: (state.agentMissions ?? []).length,
    },
    spotifyTaste: {
      imports: (state.spotifyImports ?? []).length,
      genres: (state.genres ?? []).length,
      signatures: (state.signatures ?? []).length,
      policy: 'métadonnées autorisées seulement, aucun audio Spotify',
    },
    resources: {
      hunts: (state.resourceHunts ?? []).length,
      rights: (state.rights ?? []).length,
      policy: 'quarantaine et licence claire avant import',
    },
    device: {
      hour,
      period: hour < 6 ? 'nuit' : hour < 12 ? 'matin' : hour < 18 ? 'après-midi' : 'soir',
      batteryLevel: ctx.batteryLevel ?? null,
      charging: ctx.charging ?? null,
      thermal: ctx.thermal ?? 'inconnu',
      online: Boolean(ctx.online),
      energyMode: (ctx.batteryLevel !== null && ctx.batteryLevel !== undefined && ctx.batteryLevel < 0.2 && !ctx.charging) || ctx.thermal === 'chaud'
        ? 'éco strict' : 'léger',
    },
  };
}

export function brainMemories(state: WorkspaceState) {
  const preference = learnPreferenceModel(state);
  const docs = workspaceDocs(state);
  const episodic = [
    ...state.activity.slice(0, 12).map((a) => ({ title: a.message, at: a.createdAt, provenance: a.appId })),
    ...(state.agentMissions ?? []).slice(0, 8).map((m) => ({ title: m.title, at: m.updatedAt, provenance: 'agentMissions' })),
  ].sort((a, b) => b.at - a.at);
  const successes = state.learning.feedback.filter((f) => f.useful);
  const errors = state.learning.feedback.filter((f) => !f.useful);
  return {
    episodic: { count: episodic.length, recent: episodic.slice(0, 8), provenance: 'activité, missions, décisions' },
    semanticGraph: {
      documents: docs.length,
      relations: state.relations.length,
      notes: state.notes.length,
      search: 'TF-IDF + synonymes FR + hash embeddings 64d + graphe + features audio/patterns',
    },
    procedural: {
      workflows: (state.automations ?? []).length,
      missions: (state.agentMissions ?? []).length,
      patterns: (state.midiPatterns ?? []).length + (state.grooves ?? []).length,
      note: 'procédures rejouables et bornées, pas habitudes opaques',
    },
    tasteSignature: {
      weights: Object.entries(preference.weights).sort((a, b) => b[1] - a[1]).slice(0, 12),
      evidence: preference.evidence,
      uncertainty: preference.uncertainty,
      signatures: (state.signatures ?? []).length,
    },
    agents: {
      tasks: state.tasks.length,
      missions: (state.agentMissions ?? []).length,
      battles: (state.battles ?? []).length,
    },
    errorsSuccesses: {
      successes: successes.length,
      errors: errors.length,
      corrections: state.learning.corrections.length,
      recentCorrections: state.learning.corrections.slice(0, 5),
    },
    consolidation: [
      'résumer épisodes anciens en règles/goûts quand feedback répété',
      'dédupliquer documents par hash avant indexation',
      'promouvoir patterns réussis en procédures réutilisables',
      'garder provenance source/date pour chaque souvenir utile',
    ],
    forgetting: {
      policy: 'oubli contrôlé seulement : proposer, montrer impact, snapshot, approbation Lorenzo; aucune suppression autonome',
      candidates: [
        ...state.ideas.filter((i) => i.status === 'abandonnée').slice(0, 5).map((i) => ({ kind: 'idea', id: i.id, title: i.title, reason: 'idée abandonnée' })),
        ...(state.snapshots ?? []).slice(10, 15).map((s) => ({ kind: 'snapshot', id: s.id, title: s.title, reason: 'ancien snapshot archivable' })),
      ],
    },
  };
}

export function exportBrainMemory(state: WorkspaceState) {
  const memories = brainMemories(state);
  return {
    format: 'crewos-the-brain-memory',
    version: 1,
    exportedAt: new Date().toISOString(),
    memories,
    taste: state.learning.taste,
    feedback: state.learning.feedback,
    corrections: state.learning.corrections,
    relations: state.relations,
    note: 'Export local explicite; aucun secret, aucun token Spotify/API.',
  };
}

export function worldModel(state: WorkspaceState) {
  const rightsRisks = (state.rights ?? []).filter((r) => /verifier|vérifier|ambigu|manquant/i.test(`${r.status} ${r.notes} ${JSON.stringify(r.data)}`));
  const releaseRisks = state.releases.filter((r) => r.status !== 'publiée' && r.checklist.some((c) => !c.done));
  const storage = storageDashboard(state);
  return {
    projects: state.ideas.map((i) => ({ id: i.id, title: i.title, status: i.status, bpm: i.bpm, key: i.musicalKey, samples: i.sampleIds.length })),
    samples: {
      total: state.samples.length,
      favorites: state.samples.filter((s) => s.favorite).length,
      missingFeatures: state.samples.filter((s) => !s.bpm && !s.musicalKey).length,
      totalGb: round2(state.samples.reduce((a, s) => a + s.sizeBytes, 0) / 1024 ** 3),
    },
    rights: { records: (state.rights ?? []).length, risks: rightsRisks.map((r) => r.title) },
    clients: { careerRecords: (state.career ?? []).length, listings: (state.listings ?? []).length, syncPitches: (state.syncPitches ?? []).length },
    releases: state.releases.map((r) => ({ title: r.title, status: r.status, remaining: r.checklist.filter((c) => !c.done).length })),
    objectives: [
      ...state.releases.filter((r) => r.status !== 'publiée').map((r) => `finir release ${r.title}`),
      ...state.ideas.filter((i) => i.status === 'en cours').map((i) => `faire avancer ${i.title}`),
      'renforcer signature sans copier les références',
    ].slice(0, 10),
    constraints: ['PC faible : calcul intégré léger', 'aucun modèle externe requis', 'actions sensibles avec approbation', 'licences claires avant import/publication'],
    risks: [
      ...rightsRisks.map((r) => `droits: ${r.title}`),
      ...releaseRisks.map((r) => `release incomplète: ${r.title}`),
      ...(storage.safetyAlert.includes('menacée') ? [storage.safetyAlert] : []),
      ...(!(state.snapshots ?? []).length ? ['aucun snapshot récent'] : []),
    ],
    moduleState: {
      missions: (state.agentMissions ?? []).length,
      automations: (state.automations ?? []).length,
      inboxUnread: state.inbox.filter((i) => !i.read).length,
      storageTiers: storage.tiers.map((t) => ({ tier: t.tier, percent: round2(t.percent), alert: t.alert })),
    },
  };
}

export function mutateCandidate(candidate: GeneratedCandidate, mutation: 'rythme' | 'harmonie' | 'densité' | 'timbre') {
  const copy = JSON.parse(JSON.stringify(candidate)) as GeneratedCandidate;
  if (mutation === 'rythme') {
    copy.drums.hat = copy.drums.hat.filter((_, i) => i % 3 !== 0);
    copy.groove.swing = round2(clamp(copy.groove.swing + 0.025, 0.5, 0.66));
    copy.features.push('mutation rythme');
  }
  if (mutation === 'harmonie') {
    copy.chords = [copy.chords[0]!, copy.chords[2]!, copy.chords[1]!, copy.chords[3]!];
    copy.features.push('mutation harmonie');
  }
  if (mutation === 'densité') {
    copy.melody = copy.melody.filter((_, i) => i % 4 !== 3);
    copy.groove.density = round2(clamp(copy.groove.density - 0.12));
    copy.features.push('mutation densité');
  }
  if (mutation === 'timbre') {
    copy.features.push('timbre alternatif', 'texture signature');
    copy.transitions.push('changement timbre avant refrain');
  }
  copy.id = `${candidate.id}-${mutation}`;
  copy.scores.novelty = round2(clamp(copy.scores.novelty + 0.07));
  copy.scores.total = round2(clamp(copy.scores.total + 0.015));
  copy.explanations.push(`mutation contrôlée : ${mutation}`);
  return copy;
}

export function crossoverCandidates(a: GeneratedCandidate, b: GeneratedCandidate) {
  const child = JSON.parse(JSON.stringify(a)) as GeneratedCandidate;
  child.id = `${a.id}x${b.id}`;
  child.drums = b.drums;
  child.bass = b.bass;
  child.arrangement = b.arrangement;
  child.features = [...new Set([...a.features, ...b.features, 'croisement contrôlé'])];
  child.scores = {
    coherence: round2((a.scores.coherence + b.scores.coherence) / 2),
    novelty: round2(clamp((a.scores.novelty + b.scores.novelty) / 2 + 0.06)),
    taste: round2(Math.max(a.scores.taste, b.scores.taste)),
    signature: round2(Math.max(a.scores.signature, b.scores.signature)),
    originality: round2(clamp((a.scores.originality + b.scores.originality) / 2 + 0.04)),
    total: 0,
  };
  child.scores.total = round2(child.scores.coherence * 0.3 + child.scores.novelty * 0.16 + child.scores.taste * 0.24 + child.scores.signature * 0.16 + child.scores.originality * 0.14);
  child.explanations.push('croisement harmonie/mélodie A + drums/basse/arrangement B');
  return child;
}

export function critiqueCandidate(state: WorkspaceState, candidate: GeneratedCandidate, brief: ParsedBrief) {
  const world = worldModel(state);
  const checks = [
    { name: 'cohérence', score: candidate.scores.coherence, ok: candidate.scores.coherence >= 0.58 },
    { name: 'goût', score: candidate.scores.taste, ok: candidate.scores.taste >= 0.48 },
    { name: 'signature', score: candidate.scores.signature, ok: candidate.scores.signature >= 0.55 },
    { name: 'originalité locale', score: candidate.scores.originality, ok: candidate.scores.originality >= 0.58 },
    { name: 'faisabilité', score: candidate.melody.length > 6 && candidate.bass.length > 5 ? 0.86 : 0.45, ok: candidate.melody.length > 6 },
    { name: 'droits', score: world.rights.risks.length ? 0.42 : 0.82, ok: world.rights.risks.length === 0 },
    { name: 'QC audio proxy', score: candidate.groove.density > 0.82 ? 0.48 : 0.78, ok: candidate.groove.density <= 0.82 },
    {
      name: 'effets auto/manuels',
      score: candidate.effects.effects.length >= 8 ? 0.88 : 0.45,
      ok: candidate.effects.effects.length >= 8 && candidate.effects.crewLinkPayload.kind === 'effect-plan',
    },
  ];
  const debate = debateAgents(`${brief.genres.join('+')} ${candidate.chords.join('-')}`);
  return {
    checks,
    verdict: checks.every((c) => c.ok) ? 'prêt brouillon' : 'itérer avant pack',
    blockers: checks.filter((c) => !c.ok).map((c) => c.name),
    debate,
    verifier: 'vérificateur local : seuils explicites, droits et garde-fous avant action sensible',
    limits: 'QC/originalité approximatifs; pas jugement juridique ni écoute humaine',
  };
}

export function learningCurriculum(state: WorkspaceState) {
  const preference = learnPreferenceModel(state);
  const question = nextPreferenceQuestion(state);
  const agentScores = new Map<string, { useful: number; total: number }>();
  for (const task of state.tasks) {
    const feedback = state.learning.feedback.find((f) => f.targetKind === 'task' && f.targetId === task.id);
    const current = agentScores.get(task.agentId) ?? { useful: 0, total: 0 };
    current.total += 1;
    if (feedback?.useful) current.useful += 1;
    agentScores.set(task.agentId, current);
  }
  return {
    uncertainty: preference.uncertainty,
    evidence: preference.evidence,
    nextQuestion: question,
    curriculum: [
      preference.uncertainty > 0.55 ? 'questions A/B goût ciblées' : 'missions autonomes avec feedback sur livrables',
      'comparer variantes générées en VersionBattle aveugle',
      'corriger tags/BPM/tonalités samples pour améliorer RAG audio',
      'distiller réponses cloud utiles en règles locales',
      'benchmarker briefs Lorenzo après chaque gros changement',
    ],
    agentEvaluation: [...agentScores.entries()].map(([agentId, s]) => ({
      agentId, tasks: s.total, usefulRate: s.total ? round2(s.useful / s.total) : null,
    })),
  };
}

export function metacognition(state: WorkspaceState, ctx: BrainContext = {}, confidence = 0.65) {
  const benchmarks = runIntegratedBenchmarks(state);
  const storage = storageDashboard(state);
  const lowEnergy = (ctx.batteryLevel !== null && ctx.batteryLevel !== undefined && ctx.batteryLevel < 0.2 && !ctx.charging) || ctx.thermal === 'chaud';
  const cloudRecommended = confidence < 0.55 && Boolean(ctx.online) && (ctx.cloudBudget ?? 0) > 0 && !lowEnergy;
  return {
    selfAssessment: {
      level: INTELLIGENCE_LEVEL.summary,
      strengths: INTELLIGENCE_LEVEL.strengths,
      limits: INTELLIGENCE_LEVEL.limits,
      confidence: round2(confidence),
    },
    route: cloudRecommended
      ? 'cloud gratuit en renfort lourd non sensible, puis distillation'
      : 'local intégré suffisant / préféré',
    budgets: {
      ...PERFORMANCE_BUDGETS,
      storage: storage.tiers.map((t) => `${t.tier} ${round2(t.percent)}% (${t.alert})`),
      energyMode: lowEnergy ? 'éco strict' : 'léger',
    },
    benchmarks: benchmarks.summary,
    improvementLoop: [
      'mesurer échecs benchmarks',
      'ajouter règles/exemples distillés',
      'poser question A/B seulement si incertitude utile',
      'réduire candidats si latence/batterie dépasse budget',
    ],
  };
}

export function brainThink(state: WorkspaceState, input: string, ctx: BrainContext = {}) {
  const perception = perceive(state, input, ctx);
  const memories = brainMemories(state);
  const world = worldModel(state);
  const answer = integratedAnswer(state, input, { distilled: ctx.distilled });
  const generated = generateMusicCandidates(state, input, { count: ctx.thermal === 'chaud' ? 8 : 20 });
  const best = generated.candidates[0]!;
  const variants = [
    best,
    mutateCandidate(best, 'rythme'),
    mutateCandidate(best, 'densité'),
    generated.candidates[1] ? crossoverCandidates(best, generated.candidates[1]) : mutateCandidate(best, 'harmonie'),
  ].sort((a, b) => b.scores.total - a.scores.total);
  const critique = critiqueCandidate(state, variants[0]!, generated.brief);
  const plan = planIntelligentMission(state, input, {
    batteryLevel: ctx.batteryLevel, charging: ctx.charging, thermal: ctx.thermal,
    cloudBudget: ctx.cloudBudget, quality: ctx.autonomy === 'autonome studio' ? 'max' : 'équilibré',
  });
  const retrieved = searchWorkspaceIntel(state, input, 6);
  const learning = learningCurriculum(state);
  const confidence = round2(clamp(answer.confidence * 0.55 + plan.confidence * 0.25 + variants[0]!.scores.total * 0.2));
  const meta = metacognition(state, ctx, confidence);
  const distilledRules = applyDistilledRules(ctx.distilled ?? [], input);
  const dialogue = [
    `Je comprends : ${generated.brief.genres.join(' + ')}${generated.brief.moods.length ? `, mood ${generated.brief.moods.join('/')}` : ''}, objectif ${generated.brief.objectives.join(', ')}.`,
    `Direction retenue : ${variants[0]!.bpm} BPM, ${variants[0]!.musicalKey}, ${variants[0]!.chords.join(' – ')}. Effets auto : reverb/delay/saturation réglés par intention, verrous manuels prioritaires.`,
    `Pourquoi : ${variants[0]!.explanations.slice(0, 3).join(' ; ')}.`,
    critique.blockers.length ? `À corriger avant pack : ${critique.blockers.join(', ')}.` : 'Critique locale : prêt en brouillon, actions sensibles toujours à approuver.',
    meta.route === 'local intégré suffisant / préféré'
      ? 'Je reste en local intégré : pas besoin de cloud pour cette tâche.'
      : 'Un renfort cloud gratuit peut aider ici, seulement sur données non sensibles, puis je distillerai la règle utile.',
  ].join(' ');
  return {
    input,
    perception,
    memories,
    world,
    reasoning: {
      brief: generated.brief,
      inferredConstraints: [
        ...generated.brief.constraints,
        ...(generated.brief.avoided.length ? [`éviter ${generated.brief.avoided.join(', ')}`] : []),
        ...(world.risks.length ? [`risques studio: ${world.risks.slice(0, 3).join(' ; ')}`] : []),
      ],
      plan,
      simulatedConsequences: plan.steps.map((s) => ({
        step: s.id, expectedValue: s.value, cost: s.cost, risk: s.risk,
        consequence: s.approvalRequired ? 'bloqué sans approbation' : s.verification,
      })),
      uncertainty: {
        brief: round2(1 - generated.brief.confidence),
        preference: generated.preference.uncertainty,
        ambiguities: generated.brief.ambiguities,
      },
    },
    creativity: { candidates: variants, best: variants[0]!, noveltyPolicy: 'mutations/croisements bornés, signature sans copie de référence' },
    critique,
    learning,
    action: {
      autonomy: ctx.autonomy ?? 'assisté',
      nextSteps: plan.steps.filter((s) => !s.approvalRequired).slice(0, 6),
      guardedSteps: plan.steps.filter((s) => s.approvalRequired),
      rollback: 'snapshot avant mission, journal, cooldown, kill switch',
      tools: [...new Set(plan.steps.map((s) => s.tool))],
    },
    language: {
      dialogue,
      confidence,
      why: answer.why,
      activeQuestion: learning.nextQuestion,
      sources: retrieved.map((r) => ({ title: r.doc.title, source: r.doc.source, explanation: r.explanation, score: round2(r.score) })),
      distilledRules,
    },
    metacognition: meta,
    trace: [
      'perception texte/contexte', 'mémoires + graphe', 'modèle du monde', 'brief + contraintes',
      'génération variantes', 'critique/vérificateur', 'plan valeur/coût/risque', 'méta-cognition budgets',
    ],
    honesty: 'Pensées = trace de calcul explicable, pas conscience. Intelligence spécialisée musique, limites affichées.',
  };
}

export function brainStateSummary(state: WorkspaceState, ctx: BrainContext = {}) {
  const memories = brainMemories(state);
  const world = worldModel(state);
  const meta = metacognition(state, ctx, 0.68);
  return {
    name: 'THE Brain CrewOS',
    level: INTELLIGENCE_LEVEL,
    memories: {
      episodic: memories.episodic.count,
      semanticDocuments: memories.semanticGraph.documents,
      relations: memories.semanticGraph.relations,
      procedural: memories.procedural,
      tasteEvidence: memories.tasteSignature.evidence,
      uncertainty: memories.tasteSignature.uncertainty,
    },
    objectives: world.objectives,
    risks: world.risks,
    recentLearnings: [
      ...state.learning.corrections.slice(0, 3).map((c) => `correction ${c.field}: ${c.from} → ${c.to}`),
      ...state.learning.feedback.slice(0, 3).map((f) => `feedback ${f.useful ? 'utile' : 'à éviter'}: ${f.note ?? f.targetKind}`),
    ],
    confidence: meta.selfAssessment.confidence,
    budgets: meta.budgets,
    benchmarks: meta.benchmarks,
    controls: ['autonomie réglable', 'kill switch', 'oubli contrôlé avec approbation', 'export mémoire', 'cloud renfort seulement'],
  };
}
