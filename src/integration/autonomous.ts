// Autonomous Studio Mode : les 12 agents choisissent et enchaînent des
// missions bornées selon le goût, l'état du projet, les quotas et la
// qualité. Le planificateur est pur et testable ; l'exécution réelle passe
// par les moteurs BeatCrew existants (équipe locale, Claude si configuré,
// AI Gateway hybride pour les outils) avec journal, budgets et rollback.

import { CREW, type AgentId, type Brief } from '../agents/types';
import type { Project } from '../core/types';

export type AutonomyLevel = 0 | 1 | 2 | 3 | 4;

export const AUTONOMY_LEVELS: Array<{ level: AutonomyLevel; label: string; description: string }> = [
  { level: 0, label: 'Manuel', description: 'Les agents n’agissent que sur demande explicite.' },
  { level: 1, label: 'Suggestions', description: 'Les agents proposent des missions, Lorenzo valide avant exécution.' },
  { level: 2, label: 'Supervisé', description: 'Missions créatives enchaînées, approbation avant tout effet externe.' },
  { level: 3, label: 'Autonome borné', description: 'Cycles complets production → critique → QC, budgets stricts, rollback.' },
  { level: 4, label: 'Studio autonome', description: 'Boucles de cycles bornées (budget itérations) lancées par toi, app ouverte, arrêt à tout moment, approbations et garde-fous inchangés. Pas de travail en arrière-plan app fermée.' },
];

export interface AutonomousGoal {
  id: string;
  title: string;
  genre: string;
  mood: string;
  targetBeats: number;
  completedBeats: number;
  minQuality: number;
  enabled: boolean;
  updatedAt: string;
}

export interface AutonomousState {
  version: 1;
  level: AutonomyLevel;
  paused: boolean;
  killSwitch: boolean;
  goals: AutonomousGoal[];
  journal: AutonomousJournalEntry[];
  agentScores: Partial<Record<AgentId, { wins: number; losses: number; missions: number }>>;
  /** Clés de feedback déjà comptées (anti double-comptage, borné). */
  feedbackLedger?: string[];
  /**
   * Détail du dernier vote par clé du ledger : permet de CHANGER d'avis
   * (défaire l'ancien vote, appliquer le nouveau) au lieu de cumuler ou
   * d'ignorer. Les anciens votes sans détail restent non modifiables,
   * et l'UI le dit honnêtement.
   */
  feedbackRecords?: Record<string, {
    liked: boolean;
    weight: number;
    shares: Array<{ agent: AgentId; share: number }>;
  }>;
  budget: { maxMissionsPerCycle: number; maxIterations: number; maxAiCalls: number; maxMinutes: number };
  updatedAt: string;
}

export interface AutonomousJournalEntry {
  id: string;
  at: string;
  agent: AgentId;
  mission: string;
  reason: string;
  outcome: 'planned' | 'done' | 'blocked' | 'rolled-back' | 'needs-approval';
  detail: string;
}

export const DEFAULT_AUTONOMOUS_GOALS: AutonomousGoal[] = [
  {
    id: 'goal-catalogue-signature',
    title: 'Construire un catalogue signature personnel',
    genre: '', // neutre : aucun genre imposé avant goût/projet explicite
    mood: 'à définir par le goût appris',
    targetBeats: 12,
    completedBeats: 0,
    minQuality: 78,
    enabled: true,
    updatedAt: new Date(0).toISOString(),
  },
  {
    id: 'goal-versions-pretes',
    title: 'Préparer des versions propres, stems et packs prêts à placer',
    genre: '', // neutre : aucun genre imposé avant goût/projet explicite
    mood: 'à définir par le goût appris',
    targetBeats: 6,
    completedBeats: 0,
    minQuality: 82,
    enabled: true,
    updatedAt: new Date(0).toISOString(),
  },
];

export function defaultAutonomousState(now = new Date()): AutonomousState {
  return {
    version: 1,
    level: 2,
    paused: false,
    killSwitch: false,
    goals: DEFAULT_AUTONOMOUS_GOALS.map((g) => ({ ...g, updatedAt: now.toISOString() })),
    journal: [],
    agentScores: {},
    budget: { maxMissionsPerCycle: 6, maxIterations: 3, maxAiCalls: 12, maxMinutes: 20 },
    updatedAt: now.toISOString(),
  };
}

const clampInt = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : fallback;
const clean = (v: unknown, max: number, fallback = '') =>
  typeof v === 'string' ? [...v].map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch)).join('').trim().slice(0, max) || fallback : fallback;

/** Relecture défensive de l'état autonome persisté localement. */
export function normalizeAutonomousState(raw: unknown, now = new Date()): AutonomousState {
  const base = defaultAutonomousState(now);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return base;
  const r = raw as Record<string, unknown>;
  const level = ([0, 1, 2, 3, 4] as const).includes(r.level as AutonomyLevel) ? (r.level as AutonomyLevel) : base.level;
  const goalsRaw = Array.isArray(r.goals) ? r.goals.slice(0, 24) : [];
  const goals = goalsRaw.flatMap((item, i): AutonomousGoal[] => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return [];
    const g = item as Record<string, unknown>;
    return [{
      id: clean(g.id, 80, `goal-${i + 1}`),
      title: clean(g.title, 180, 'Objectif studio'),
      genre: clean(g.genre, 40, ''),
      mood: clean(g.mood, 60, 'à définir par le goût appris'),
      targetBeats: clampInt(g.targetBeats, 1, 500, 12),
      completedBeats: clampInt(g.completedBeats, 0, 500, 0),
      minQuality: clampInt(g.minQuality, 0, 100, 78),
      enabled: g.enabled !== false,
      updatedAt: clean(g.updatedAt, 40, now.toISOString()),
    }];
  });
  const journalRaw = Array.isArray(r.journal) ? r.journal.slice(-200) : [];
  const journal = journalRaw.flatMap((item, i): AutonomousJournalEntry[] => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return [];
    const j = item as Record<string, unknown>;
    const agent = (Object.keys(CREW) as AgentId[]).includes(j.agent as AgentId) ? (j.agent as AgentId) : 'producer';
    const outcome = (['planned', 'done', 'blocked', 'rolled-back', 'needs-approval'] as const).includes(j.outcome as AutonomousJournalEntry['outcome'])
      ? (j.outcome as AutonomousJournalEntry['outcome']) : 'planned';
    return [{
      id: clean(j.id, 80, `journal-${i + 1}`),
      at: clean(j.at, 40, now.toISOString()),
      agent,
      mission: clean(j.mission, 220),
      reason: clean(j.reason, 500),
      outcome,
      detail: clean(j.detail, 800),
    }];
  });
  const budgetRaw = typeof r.budget === 'object' && r.budget !== null && !Array.isArray(r.budget)
    ? r.budget as Record<string, unknown> : {};
  const scores: AutonomousState['agentScores'] = {};
  if (typeof r.agentScores === 'object' && r.agentScores !== null && !Array.isArray(r.agentScores)) {
    for (const id of Object.keys(CREW) as AgentId[]) {
      const s = (r.agentScores as Record<string, unknown>)[id];
      if (typeof s !== 'object' || s === null || Array.isArray(s)) continue;
      const v = s as Record<string, unknown>;
      const frac = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
        ? Math.round(Math.max(0, Math.min(100000, x)) * 1000) / 1000 : 0;
      scores[id] = { wins: frac(v.wins), losses: frac(v.losses), missions: clampInt(v.missions, 0, 100000, 0) };
    }
  }
  return {
    version: 1,
    level,
    paused: r.paused === true,
    killSwitch: r.killSwitch === true,
    goals: goals.length ? goals : base.goals,
    journal,
    agentScores: scores,
    feedbackLedger: Array.isArray(r.feedbackLedger)
      ? [...new Set(r.feedbackLedger.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 160))].slice(-500)
      : [],
    feedbackRecords: normalizeFeedbackRecords(r.feedbackRecords),
    budget: {
      maxMissionsPerCycle: clampInt(budgetRaw.maxMissionsPerCycle, 1, 24, base.budget.maxMissionsPerCycle),
      maxIterations: clampInt(budgetRaw.maxIterations, 1, 8, base.budget.maxIterations),
      maxAiCalls: clampInt(budgetRaw.maxAiCalls, 0, 100, base.budget.maxAiCalls),
      maxMinutes: clampInt(budgetRaw.maxMinutes, 1, 240, base.budget.maxMinutes),
    },
    updatedAt: clean(r.updatedAt, 40, now.toISOString()),
  };
}

function normalizeFeedbackRecords(raw: unknown): AutonomousState['feedbackRecords'] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const out: NonNullable<AutonomousState['feedbackRecords']> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= 500) break;
    if (!key || key.length > 160 || typeof value !== 'object' || value === null || Array.isArray(value)) continue;
    const v = value as Record<string, unknown>;
    if (typeof v.liked !== 'boolean' || typeof v.weight !== 'number' || !Number.isFinite(v.weight)) continue;
    const shares = (Array.isArray(v.shares) ? v.shares : []).flatMap((item) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) return [];
      const c = item as Record<string, unknown>;
      const agent = (Object.keys(CREW) as AgentId[]).includes(c.agent as AgentId) ? c.agent as AgentId : null;
      const share = typeof c.share === 'number' && Number.isFinite(c.share) ? Math.max(0, Math.min(1, c.share)) : 0;
      return agent && share > 0 ? [{ agent, share }] : [];
    }).slice(0, 24);
    if (!shares.length) continue;
    out[key] = { liked: v.liked, weight: Math.max(0, Math.min(1, v.weight)), shares };
  }
  return out;
}

export type GuardedAction =
  | 'publish' | 'sell' | 'spend' | 'contact' | 'delete' | 'share-sensitive'
  | 'download-ambiguous-license' | 'create' | 'mix' | 'export-local' | 'analyze';

const APPROVAL_ACTIONS = new Set<GuardedAction>([
  'publish', 'sell', 'spend', 'contact', 'delete', 'share-sensitive', 'download-ambiguous-license',
]);

/** Garde-fou non négociable, quel que soit le niveau d'autonomie. */
export function actionNeedsApproval(action: GuardedAction): boolean {
  return APPROVAL_ACTIONS.has(action);
}

export function classifyGuardedAction(text: string): GuardedAction {
  const t = text.toLowerCase();
  // Destructif d'abord : « supprimer puis publier » reste destructif.
  if (/supprim|effacer|vider|purger|[ée]craser|formater|r[ée]initialiser|delete|erase|wipe|overwrite|destroy|remove permanently/.test(t)) return 'delete';
  if (/publi|poster|mettre en ligne|release|upload publicly/.test(t)) return 'publish';
  if (/vend|factur|licence payante|beatstore/.test(t)) return 'sell';
  if (/achet|payer|d[ée]pens|abonnement/.test(t)) return 'spend';
  if (/contacter|envoyer un message|e-?mail|dm\b/.test(t)) return 'contact';
  if (/partager|envoyer.*(projet|stems|priv)/.test(t)) return 'share-sensitive';
  if (/t[ée]l[ée]charger.*(licence|sample|pack)/.test(t)) return 'download-ambiguous-license';
  if (/export|stems|pack/.test(t)) return 'export-local';
  if (/mix|master/.test(t)) return 'mix';
  if (/analys|qc|qualit/.test(t)) return 'analyze';
  return 'create';
}

export interface AutonomousContext {
  project: Project;
  qualityScore?: number;
  rightsAlerts?: number;
  sampleCount?: number;
  aiCallsRemaining?: number;
  tasteArtists?: string[];
  signature?: string;
  now?: Date;
}

export interface AutonomousMission {
  id: string;
  agent: AgentId;
  title: string;
  reason: string;
  instruction: string;
  priority: number;
  iterations: number;
  aiCalls: number;
  action: GuardedAction;
  needsApproval: boolean;
  brief?: Brief;
}

function projectNoteCount(project: Project): number {
  return project.patterns.reduce(
    (sum, pattern) => sum + Object.values(pattern.notes).reduce((n, notes) => n + notes.length, 0),
    0,
  );
}

function mission(
  agent: AgentId,
  title: string,
  reason: string,
  instruction: string,
  priority: number,
  extra: Partial<AutonomousMission> = {},
): AutonomousMission {
  const action = extra.action ?? classifyGuardedAction(`${title} ${instruction}`);
  return {
    id: `${agent}-${title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').slice(0, 48)}`,
    agent,
    title,
    reason,
    instruction,
    priority,
    iterations: extra.iterations ?? 1,
    aiCalls: extra.aiCalls ?? 0,
    action,
    needsApproval: actionNeedsApproval(action),
    brief: extra.brief,
  };
}

/**
 * Planificateur autonome : il ne demande pas de direction, il lit l'état.
 * Projet vide → créer ; projet faible → itérer ; qualité suffisante →
 * préparer versions/pack ; droits bloquants → signaler sans publier.
 */
export function planAutonomousCycle(state: AutonomousState, ctx: AutonomousContext): AutonomousMission[] {
  if (state.killSwitch || state.paused || state.level === 0) return [];
  const goal = state.goals.find((g) => g.enabled && g.completedBeats < g.targetBeats) ?? state.goals.find((g) => g.enabled);
  const genre = goal?.genre || ctx.project.genre || '';
  const genreLabel = genre || 'genre à définir par le goût appris / musique du monde';
  const mood = goal?.mood ?? ctx.project.mood ?? 'à définir par le goût appris';
  // Signature/goût appris ou fournis, jamais codés en dur (musique du monde) :
  // sans référence explicite, on dit honnêtement qu'elle reste à apprendre.
  const taste = (ctx.tasteArtists ?? []).slice(0, 6).join(', ');
  const signature = ctx.signature?.trim() || `signature personnelle ${genreLabel} / ${mood}, à affiner par les feedbacks de Lorenzo`;
  const notes = projectNoteCount(ctx.project);
  const quality = ctx.qualityScore ?? (notes > 80 ? 76 : notes > 0 ? 62 : 0);
  const aiRemaining = Math.max(0, Math.min(state.budget.maxAiCalls, ctx.aiCallsRemaining ?? state.budget.maxAiCalls));
  const missions: AutonomousMission[] = [];

  missions.push(mission(
    'director',
    'Fixer la direction du cycle',
    `Objectif « ${goal?.title ?? 'catalogue signature'} » ; ${taste ? `goût de référence : ${taste}. ` : 'aucune référence de goût fournie : ne pas en inventer. '}Signature visée : ${signature}.`,
    `Direction autonome : ${genreLabel} ${mood}, signature ${signature}, sans copier un artiste de référence.`,
    100,
  ));

  if (notes === 0 || ctx.project.tracks.length < 4) {
    missions.push(mission(
      'producer',
      'Créer un nouveau beat complet',
      'Le projet courant est vide ou trop léger pour atteindre l’objectif.',
      `Nouveau beat ${genreLabel} ${mood}, structure morceau, drums/basse/harmonie/mélodie/arrangement/mix/master, signature ${signature}.`,
      95,
      {
        iterations: Math.min(2, state.budget.maxIterations),
        aiCalls: Math.min(2, aiRemaining),
        brief: {
          genre,
          mood,
          structure: 'song',
          sampling: 'auto',
          complexity: 0.62,
          energy: /énergique|energique|festif|dansant/.test(mood) ? 0.78 : 0.55,
          prompt: `Autonomous Studio : ${signature}.${taste ? ` Références de goût seulement : ${taste}.` : ''} Ne copie aucun morceau.`,
        },
      },
    ));
  } else if (quality < (goal?.minQuality ?? 78)) {
    missions.push(
      mission('drums', 'Renforcer le groove', `Qualité estimée ${quality}/100, sous le seuil ${goal?.minQuality ?? 78}.`, 'refais la batterie avec plus de pocket, ghost notes et rolls contrôlés', 90),
      mission('bass', 'Verrouiller le bas', 'Le bas doit porter le morceau sans masquer le kick, dans le langage du genre visé.', `refais la basse (${genreLabel}), accordée à la tonalité, espace pour le kick`, 88),
      mission('harmony', 'Revoir la grille', 'Une harmonie faible plafonne tout le reste : nouvelle grille dans le système du style, voicings qui respirent.', 'nouvelle grille d’accords, harmonie du style respectée', 87),
      mission('melody', 'Rendre le motif mémorable', 'La signature a besoin d’un motif simple et identifiable.', `nouvelle mélodie ${mood} mémorable, peu de notes, beaucoup d’espace`, 86),
      mission('sound', 'Renouveler la palette sonore', 'Des timbres fatigués donnent un beat daté : nouveau kit et synthés dans la palette de la direction, verrous manuels respectés.', 'renouvelle la palette de sons et les timbres dans la direction du morceau', 84),
      mission('arranger', 'Créer de la respiration', 'Éviter la boucle statique : intro, hook, break et outro doivent raconter quelque chose.', 'fais-en un morceau complet avec une structure, transitions et respiration', 82),
    );
  } else {
    missions.push(
      mission('critic', 'Critique et débat final', `Qualité estimée ${quality}/100 : vérifier avant de figer la version.`, 'critique le beat, débat avec mix/master, garde seulement les corrections à fort impact', 92),
      mission('producer', 'Préparer le pack de versions', 'Le beat est au niveau : préparer stems, instrumentale, boucle et métadonnées localement.', 'préparer pack stems versions métadonnées en local', 84, { action: 'export-local' }),
    );
  }

  missions.push(
    mission('mix', 'Mix de contrôle', 'Équilibre, mono, sidechain et fatigue auditive avant mastering.', 'refais le mix, centre solide, mono compatible, sidechain propre', 80),
    mission('master', 'Master et QC audio', 'True-peak, dynamique et loudness doivent passer le contrôle qualité.', 'refais le master avec marge true-peak et dynamique préservée', 78),
    mission('critic', 'Notation et apprentissage', 'La note et le feedback alimentent l’évaluation des agents et le goût.', 'note le beat et explique les trois décisions les plus importantes', 70),
  );

  if ((ctx.rightsAlerts ?? 0) > 0) {
    missions.push(mission(
      'producer',
      'Bloquer la publication pour droits',
      `${ctx.rightsAlerts} alerte(s) de droits : aucune publication/vente sans validation.`,
      'publier le morceau',
      99,
      { action: 'publish' },
    ));
  }
  if ((ctx.sampleCount ?? 0) < 8) {
    missions.push(mission(
      'digger',
      'Chercher des ressources libres compatibles',
      'Bibliothèque légère : proposer seulement des sources à licence claire, quarantaine avant import.',
      'télécharger un pack de samples à licence claire après quarantaine',
      64,
      { action: 'download-ambiguous-license' },
    ));
  }

  // Les votes réels de Lorenzo pèsent sur l'ordre des missions (borné
  // ±5, seulement avec un échantillon suffisant) : un agent souvent aimé
  // passe devant, un agent souvent rejeté recule — jamais d'exclusion.
  const evaluations = new Map(agentEvaluation(state).map((e) => [e.agent, e]));
  for (const m of missions) {
    const ev = evaluations.get(m.agent);
    if (ev && ev.sample >= 2) {
      m.priority += Math.max(-5, Math.min(5, Math.round((ev.score - 50) / 10)));
    }
  }
  const seenAgents = new Set<AgentId>();
  return missions
    .sort((a, b) => b.priority - a.priority)
    .filter((m) => {
      // Un agent peut revenir dans un cycle, mais pas monopoliser le plan.
      if (seenAgents.has(m.agent) && m.agent !== 'producer' && m.agent !== 'critic') return false;
      seenAgents.add(m.agent);
      return true;
    })
    .slice(0, state.budget.maxMissionsPerCycle)
    .map((m) => ({ ...m, iterations: Math.min(m.iterations, state.budget.maxIterations) }));
}

export interface AutonomousRunResult {
  completed: AutonomousMission[];
  blocked: AutonomousMission[];
  journal: AutonomousJournalEntry[];
  stoppedReason?: string;
}

export class MissionTimeoutError extends Error {
  readonly missionId: string;
  readonly timeoutMs: number;
  constructor(missionId: string, timeoutMs: number) {
    super(`Mission ${missionId} interrompue : délai maximal de ${Math.round(timeoutMs / 1000)} s dépassé.`);
    this.name = 'MissionTimeoutError';
    this.missionId = missionId;
    this.timeoutMs = timeoutMs;
  }
}

/**
 * Course bornée : le signal est transmis à l'exécutant (coopératif), et la
 * promesse est abandonnée au délai même s'il l'ignore — le cycle ne peut
 * jamais rester pendu sur une mission. L'abandon est journalisé, pas avalé.
 */
async function withMissionDeadline<T>(
  missionId: string,
  timeoutMs: number,
  external: AbortSignal | undefined,
  run: (signal: AbortSignal) => Promise<T> | T,
): Promise<T> {
  const controller = new AbortController();
  const onExternal = () => controller.abort(external?.reason);
  if (external?.aborted) controller.abort(external.reason);
  else external?.addEventListener('abort', onExternal, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(() => run(controller.signal)),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          const err = new MissionTimeoutError(missionId, timeoutMs);
          controller.abort(err);
          reject(err);
        }, timeoutMs);
        controller.signal.addEventListener('abort', () => {
          if (!(controller.signal.reason instanceof MissionTimeoutError)) {
            reject(controller.signal.reason instanceof Error ? controller.signal.reason : new DOMException('Arrêté', 'AbortError'));
          }
        }, { once: true });
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    external?.removeEventListener('abort', onExternal);
  }
}

/**
 * Exécuteur borné injectable : pause/kill switch, budget temps/appels,
 * délai maximal PAR mission (défaut : reste du budget du cycle, plafond
 * 10 min), approbations et journal. Chaque mission du plan est comptée :
 * terminée, bloquée ou en attente d'approbation — aucune ne disparaît, et
 * un échec d'approbation ou d'exécution est journalisé sans perdre le reste
 * du cycle. L'appelant fournit l'exécution réelle et le snapshot/rollback ;
 * aucun effet externe n'est contourné ici.
 */
export async function runAutonomousCycle(input: {
  state: AutonomousState;
  missions: AutonomousMission[];
  execute: (mission: AutonomousMission, signal: AbortSignal) => Promise<string>;
  approve?: (mission: AutonomousMission, signal: AbortSignal) => Promise<boolean> | boolean;
  now?: () => number;
  signal?: AbortSignal;
  /** Délai maximal par mission (approbation + exécution), ms. */
  missionTimeoutMs?: number;
}): Promise<AutonomousRunResult> {
  const now = input.now ?? Date.now;
  const started = now();
  const completed: AutonomousMission[] = [];
  const blocked: AutonomousMission[] = [];
  const journal: AutonomousJournalEntry[] = [];
  let aiCalls = 0;
  const push = (m: AutonomousMission, outcome: AutonomousJournalEntry['outcome'], detail: string) => {
    journal.push({
      id: `${m.id}-${journal.length + 1}`,
      at: new Date(now()).toISOString(),
      agent: m.agent,
      mission: m.title,
      reason: m.reason,
      outcome,
      detail: detail.slice(0, 800),
    });
  };
  const planned = input.missions.slice(0, input.state.budget.maxMissionsPerCycle);
  const overflow = input.missions.slice(input.state.budget.maxMissionsPerCycle);
  for (const m of overflow) {
    blocked.push(m);
    push(m, 'blocked', 'Hors budget de missions du cycle : reportée, pas exécutée.');
  }
  const blockAll = (missions: AutonomousMission[], detail: string, stoppedReason: string): AutonomousRunResult => {
    for (const m of missions) {
      blocked.push(m);
      push(m, 'blocked', detail);
    }
    return { completed, blocked, journal, stoppedReason };
  };

  if (input.state.killSwitch) return blockAll(planned, 'Kill switch actif.', 'Kill switch actif.');
  if (input.state.paused) return blockAll(planned, 'Mode autonome en pause.', 'Mode autonome en pause.');
  if (input.state.level === 0) return blockAll(planned, 'Niveau manuel.', 'Niveau manuel.');

  const cycleBudgetMs = input.state.budget.maxMinutes * 60000;
  const perMissionCap = Math.max(1000, Math.min(10 * 60000, Math.round(input.missionTimeoutMs ?? 10 * 60000)));

  for (let i = 0; i < planned.length; i++) {
    const m = planned[i];
    const remaining = planned.slice(i);
    if (input.signal?.aborted) return blockAll(remaining, 'Arrêté par Lorenzo.', 'Arrêté par Lorenzo.');
    const elapsedMs = now() - started;
    if (elapsedMs >= cycleBudgetMs) {
      return blockAll(remaining, 'Budget temps du cycle épuisé.', 'Budget temps épuisé.');
    }
    if (aiCalls + m.aiCalls > input.state.budget.maxAiCalls) {
      blocked.push(m);
      push(m, 'blocked', 'Budget d’appels IA épuisé : fallback règles/local requis.');
      continue;
    }
    const deadlineMs = Math.max(1, Math.min(perMissionCap, cycleBudgetMs - elapsedMs));
    if (input.state.level === 1 || m.needsApproval) {
      let approved: boolean;
      try {
        approved = input.approve
          ? await withMissionDeadline(m.id, deadlineMs, input.signal, (signal) => input.approve!(m, signal))
          : false;
      } catch (e) {
        // Approbation en échec/timeout : journalisée, jamais avalée, et le
        // cycle continue sur les missions suivantes au lieu de tout perdre.
        blocked.push(m);
        push(m, 'needs-approval', `Approbation impossible : ${e instanceof Error ? e.message : String(e)} Aucune exécution.`);
        continue;
      }
      if (!approved) {
        blocked.push(m);
        push(m, 'needs-approval', m.needsApproval
          ? 'Action protégée : approbation explicite requise, quel que soit le niveau d’autonomie.'
          : 'Niveau suggestions : validation requise avant exécution.');
        continue;
      }
    }
    aiCalls += m.aiCalls;
    try {
      const detail = await withMissionDeadline(m.id, deadlineMs, input.signal, (signal) => input.execute(m, signal));
      completed.push(m);
      push(m, 'done', detail || 'Mission terminée.');
    } catch (e) {
      blocked.push(m);
      push(m, 'blocked', e instanceof MissionTimeoutError
        ? `${e.message} Signal d’annulation transmis à l’exécutant ; vérifier l’état avant de relancer.`
        : e instanceof Error ? e.message : String(e));
    }
  }
  return { completed, blocked, journal };
}

export interface AutonomousLoopResult extends AutonomousRunResult {
  cycles: number;
}

/**
 * Niveau 4 : boucle de cycles SÉRIALISÉE et bornée. Chaque cycle est
 * re-planifié depuis l'état frais (onCycle persiste journal/objectifs et
 * renvoie l'état à jour), exécuté jusqu'au bout avant le suivant — jamais
 * deux cycles en parallèle. Arrêts : signal, pause/kill/niveau<4 relus à
 * chaque cycle, plan vide, cycle sans aucune mission terminée (évite de
 * re-planifier éternellement le même blocage), plafond maxCycles
 * (défaut : budget.maxIterations, borné 1..8). Niveaux 0-3 : un seul cycle.
 */
export async function runAutonomousLoop(input: {
  state: AutonomousState;
  plan: (state: AutonomousState, cycle: number) => AutonomousMission[];
  execute: (mission: AutonomousMission, signal: AbortSignal) => Promise<string>;
  approve?: (mission: AutonomousMission, signal: AbortSignal) => Promise<boolean> | boolean;
  onCycle?: (result: AutonomousRunResult, cycle: number) => AutonomousState | void;
  signal?: AbortSignal;
  maxCycles?: number;
  missionTimeoutMs?: number;
  now?: () => number;
}): Promise<AutonomousLoopResult> {
  const cap = input.state.level === 4
    ? Math.max(1, Math.min(8, Math.round(input.maxCycles ?? input.state.budget.maxIterations)))
    : 1;
  let state = input.state;
  const completed: AutonomousMission[] = [];
  const blocked: AutonomousMission[] = [];
  const journal: AutonomousJournalEntry[] = [];
  let cycles = 0;
  let stoppedReason: string | undefined;
  while (cycles < cap) {
    if (input.signal?.aborted) { stoppedReason = 'Arrêté par Lorenzo.'; break; }
    if (state.killSwitch || state.paused || state.level === 0) {
      stoppedReason = state.killSwitch ? 'Kill switch actif.' : state.paused ? 'Mode autonome en pause.' : 'Niveau manuel.';
      break;
    }
    const missions = input.plan(state, cycles);
    if (!missions.length) { stoppedReason = 'Aucune mission à planifier (objectif atteint ou garde-fou).'; break; }
    const result = await runAutonomousCycle({
      state, missions, execute: input.execute, approve: input.approve,
      signal: input.signal, missionTimeoutMs: input.missionTimeoutMs, now: input.now,
    });
    cycles += 1;
    completed.push(...result.completed);
    blocked.push(...result.blocked);
    journal.push(...result.journal);
    const next = input.onCycle?.(result, cycles - 1);
    if (next) state = next;
    if (result.stoppedReason) { stoppedReason = result.stoppedReason; break; }
    if (!result.completed.length) {
      stoppedReason = 'Cycle sans mission terminée : boucle arrêtée plutôt que re-planifier le même blocage.';
      break;
    }
    if (state.level !== 4) break;
  }
  if (!stoppedReason && cycles >= cap && state.level === 4) {
    stoppedReason = `Plafond de ${cap} cycle(s) atteint (budget itérations) : relance pour continuer.`;
  }
  return { cycles, completed, blocked, journal, stoppedReason };
}

/**
 * Apprentissage historique (compatibilité) : votes directs par agent.
 * Préférer recordAttributedFeedback, qui sait d'où vient le signal et ne
 * confond jamais « mission terminée » avec « Lorenzo a aimé ».
 */
export function recordAgentFeedback(
  state: AutonomousState,
  feedback: Array<{ agent: AgentId; liked: boolean }>,
  now = new Date(),
): AutonomousState {
  const agentScores = { ...state.agentScores };
  for (const item of feedback) {
    const current = agentScores[item.agent] ?? { wins: 0, losses: 0, missions: 0 };
    agentScores[item.agent] = {
      wins: current.wins + (item.liked ? 1 : 0),
      losses: current.losses + (item.liked ? 0 : 1),
      missions: current.missions + 1,
    };
  }
  return { ...state, agentScores, updatedAt: now.toISOString() };
}

export type FeedbackSource = 'user' | 'mission-completed' | 'critic';

export interface AttributedFeedback {
  source: FeedbackSource;
  /** Identifiant stable de l'événement (mission, beat…) : dédupliqué. */
  eventId: string;
  liked: boolean;
  /** Qui a réellement contribué, avec part relative (normalisée, total ≤ 1). */
  contributions: Array<{ agent: AgentId; share: number }>;
}

/**
 * Attribution honnête du feedback :
 * - seul un signal `user` (J'aime / Pas pour moi de Lorenzo) déplace
 *   victoires/défaites ; une mission terminée compte comme mission, pas
 *   comme un like (sinon l'équipe se note elle-même) ;
 * - un signal `critic` vaut un quart de vote utilisateur au maximum ;
 * - le crédit est réparti selon les contributions réelles, total borné à 1 ;
 * - le même eventId+source n'est jamais compté deux fois.
 */
export function recordAttributedFeedback(
  state: AutonomousState,
  feedback: AttributedFeedback,
  now = new Date(),
): { state: AutonomousState; counted: boolean; reason: string } {
  const eventId = feedback.eventId.trim().slice(0, 120);
  if (!eventId) return { state, counted: false, reason: 'eventId manquant : feedback non attribuable, ignoré.' };
  const key = `${feedback.source}:${eventId}`;
  const ledger = state.feedbackLedger ?? [];
  const records = state.feedbackRecords ?? {};
  const previous = records[key];
  if (ledger.includes(key) && !previous) {
    return { state, counted: false, reason: 'Feedback déjà compté pour cet événement (ancien vote sans détail : avis non modifiable dans les scores).' };
  }
  if (previous && previous.liked === feedback.liked) {
    return { state, counted: false, reason: 'Même avis déjà compté pour cet événement : aucun double comptage.' };
  }
  const valid = feedback.contributions.filter(
    (c) => (Object.keys(CREW) as AgentId[]).includes(c.agent) && Number.isFinite(c.share) && c.share > 0,
  );
  if (!valid.length) return { state, counted: false, reason: 'Aucune contribution valide : rien à attribuer.' };
  const totalShare = valid.reduce((sum, c) => sum + c.share, 0);
  const weight = feedback.source === 'user' ? 1 : feedback.source === 'critic' ? 0.25 : 0;
  const shares = valid.map((c) => ({ agent: c.agent, share: Math.round((c.share / totalShare) * 1000) / 1000 }));
  const agentScores = { ...state.agentScores };
  const applyVote = (liked: boolean, voteWeight: number, voteShares: typeof shares, sign: 1 | -1) => {
    for (const c of voteShares) {
      const current = agentScores[c.agent] ?? { wins: 0, losses: 0, missions: 0 };
      agentScores[c.agent] = {
        wins: Math.max(0, Math.round((current.wins + sign * (liked ? voteWeight * c.share : 0)) * 1000) / 1000),
        losses: Math.max(0, Math.round((current.losses + sign * (liked ? 0 : voteWeight * c.share)) * 1000) / 1000),
        missions: current.missions,
      };
    }
  };
  // Changer d'avis : défaire exactement l'ancien vote, puis le nouveau.
  if (previous) applyVote(previous.liked, previous.weight, previous.shares, -1);
  applyVote(feedback.liked, weight, shares, 1);
  if (feedback.source === 'mission-completed' && !previous) {
    for (const c of shares) {
      const current = agentScores[c.agent] ?? { wins: 0, losses: 0, missions: 0 };
      agentScores[c.agent] = { ...current, missions: current.missions + 1 };
    }
  }
  const nextRecords = { ...records, [key]: { liked: feedback.liked, weight, shares } };
  const recordKeys = Object.keys(nextRecords);
  for (const stale of recordKeys.slice(0, Math.max(0, recordKeys.length - 500))) delete nextRecords[stale];
  return {
    state: {
      ...state,
      agentScores,
      feedbackLedger: [...new Set([...ledger, key])].slice(-500),
      feedbackRecords: nextRecords,
      updatedAt: now.toISOString(),
    },
    counted: true,
    reason: previous
      ? `Avis remplacé : ancien vote défait, nouveau vote ${feedback.liked ? 'positif' : 'négatif'} réparti entre ${valid.length} contributeur(s).`
      : feedback.source === 'mission-completed'
        ? 'Mission comptée, sans vote : terminer n’est pas être aimé.'
        : `Vote ${feedback.source} réparti entre ${valid.length} contributeur(s), total borné à ${weight}.`,
  };
}

export interface AgentEvaluation {
  agent: AgentId;
  name: string;
  /** Score lissé (prior 50, 10 pseudo-votes) : 1 like ne vaut pas 100/100. */
  score: number;
  missions: number;
  /** Nombre de votes effectifs derrière le score. */
  sample: number;
  /** 0..1 : croît avec l'échantillon, jamais 1 sur quelques votes. */
  confidence: number;
}

export function agentEvaluation(state: AutonomousState): AgentEvaluation[] {
  return (Object.keys(CREW) as AgentId[]).map((agent) => {
    const s = state.agentScores[agent] ?? { wins: 0, losses: 0, missions: 0 };
    const sample = s.wins + s.losses;
    return {
      agent,
      name: CREW[agent].name,
      score: Math.round(((s.wins + 5) / (sample + 10)) * 100),
      missions: s.missions,
      sample: Math.round(sample * 1000) / 1000,
      confidence: Math.round((sample / (sample + 10)) * 1000) / 1000,
    };
  }).sort((a, b) => b.score - a.score || b.confidence - a.confidence || b.missions - a.missions);
}
