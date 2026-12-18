// Tournoi / itération automatique bornée (vague 3).
//
// Le crew ne livre plus la première prise : il génère N candidats notes
// (graines filles déterministes), les note à la ScoreCard, répare le
// rôle le plus faible du meilleur candidat (redo ciblé / opérateur de
// réparation par diagnostic), et s'arrête sur seuil, plateau, budget
// temps ou nombre de rounds — jamais de boucle infinie, annulable
// entre chaque candidat, zéro geste demandé à Lorenzo. Une variante
// Pareto-diverse (non dominée sur les rôles musicaux, différente du
// gagnant) est conservée pour l'A/B : le score global ne doit pas
// écraser toute diversité.
//
// Le moteur est générique et injecté (génération/réparation/score) :
// producer.ts le branche sur redo*/applyWorldDeep au stade notes,
// AVANT le mix/master mesurés (un seul rendu mesuré, celui du gagnant).

import type { AgentId } from '../types';
import type { ScoreCard } from './scoring';

/** Rôles musicaux réparables ciblés par le tournoi. */
export const REPAIRABLE_ROLES: AgentId[] = [
  'sound', 'harmony', 'melody', 'bass', 'drums', 'arranger',
];

export interface TournamentRound {
  round: number;
  /** graine fille déterministe du candidat évalué */
  seed: string;
  global: number | null;
  weakestRole?: string;
  action: string;
  accepted: boolean;
  stopReason?: string;
}

export interface TournamentCandidate<T> {
  seed: string;
  value: T;
  card: ScoreCard;
  /** global pénalisé par les hard gates en échec (classement) */
  effective: number;
}

export interface TournamentResult<T> {
  winner: TournamentCandidate<T>;
  /** variante Pareto-diverse pour A/B (différente du gagnant), si elle existe */
  pareto?: TournamentCandidate<T> & { strengths: string[] };
  journal: TournamentRound[];
  stopReason: string;
  evaluated: number;
  elapsedMs: number;
}

export interface TournamentOptions<T> {
  /** candidat initial (la prise composée) */
  initial: { seed: string; value: T };
  /** variantes supplémentaires par graine fille (index 1..N-1) */
  generateVariant: (index: number, seed: string) => T | Promise<T>;
  /** réparation ciblée du rôle le plus faible du meilleur candidat */
  repair: (best: TournamentCandidate<T>, weakest: AgentId, round: number, seed: string) => T | Promise<T>;
  score: (value: T) => ScoreCard;
  /** nombre total de candidats de départ, initial inclus (défaut 3) */
  maxCandidates?: number;
  /** rounds de réparation maximum (défaut 2) */
  maxRounds?: number;
  /** budget temps du stade notes, ms (défaut 3000) */
  budgetMs?: number;
  /** arrêt si le meilleur global atteint ce seuil (défaut 91,5) */
  threshold?: number;
  /** gain minimal pour ne pas déclarer un plateau (défaut 0,25 pt) */
  plateauGain?: number;
  /** horloge injectable (tests déterministes) */
  now?: () => number;
  /** annulation : lève AbortError si Lorenzo a arrêté */
  checkAborted?: () => void | Promise<void>;
  /** bonus goût borné par candidat (modèle de récompense, vague 3 goût) */
  tasteBonus?: (value: T) => number;
  /**
   * Pénalité de classement (points) pour motifs durs hors ScoreCard
   * (ex. harmonie review effondrée) : un candidat ne doit pas échanger
   * un motif de veto contre du score global.
   */
  penalty?: (value: T, card: ScoreCard) => number;
  /**
   * Descripteur musical du candidat (densité, énergie…) pour la
   * variante Pareto : la diversité de rôles seule peut conserver un
   * quasi-doublon musical. Distance normalisée par l'appelant.
   */
  descriptor?: (value: T) => number[];
  log?: (line: string) => void;
}

export function effectiveScore(card: ScoreCard): number {
  const failures = card.hardGates.filter((g) => g.passed === false).length;
  return (card.global ?? 0) - failures * 8;
}

/** Rôle musical le plus faible mesuré (jamais un null inventé). */
export function weakestRole(card: ScoreCard): AgentId | null {
  let weakest: AgentId | null = null;
  let worst = Infinity;
  for (const role of REPAIRABLE_ROLES) {
    const score = card.roles[role].score;
    if (score !== null && score < worst) {
      worst = score;
      weakest = role;
    }
  }
  return weakest;
}

function roleVector(card: ScoreCard): number[] {
  return REPAIRABLE_ROLES.map((r) => card.roles[r].score ?? 0);
}

/** a domine b si a ≥ b sur tous les rôles musicaux et > sur au moins un. */
function dominates(a: ScoreCard, b: ScoreCard): boolean {
  const va = roleVector(a);
  const vb = roleVector(b);
  return va.every((v, i) => v >= vb[i]) && va.some((v, i) => v > vb[i]);
}

export async function runTournament<T>(opts: TournamentOptions<T>): Promise<TournamentResult<T>> {
  const maxCandidates = Math.max(1, Math.min(6, opts.maxCandidates ?? 3));
  const maxRounds = Math.max(0, Math.min(5, opts.maxRounds ?? 2));
  const budgetMs = Math.max(0, opts.budgetMs ?? 3000);
  const threshold = opts.threshold ?? 91.5;
  const plateauGain = opts.plateauGain ?? 0.25;
  const now = opts.now ?? (() => Date.now());
  const started = now();
  const journal: TournamentRound[] = [];
  const evaluated: Array<TournamentCandidate<T>> = [];
  let stopReason = 'rounds-max';

  const evaluate = (seed: string, value: T): TournamentCandidate<T> => {
    const card = opts.score(value);
    const bonus = opts.tasteBonus ? Math.max(-1, Math.min(1, opts.tasteBonus(value))) : 0;
    const candidate = { seed, value, card, effective: effectiveScore(card) + bonus - Math.max(0, opts.penalty?.(value, card) ?? 0) };
    evaluated.push(candidate);
    return candidate;
  };
  const overBudget = () => now() - started > budgetMs;

  await opts.checkAborted?.();
  let best = evaluate(opts.initial.seed, opts.initial.value);
  journal.push({
    round: 0, seed: best.seed, global: best.card.global,
    weakestRole: weakestRole(best.card) ?? undefined,
    action: 'prise initiale composée', accepted: true,
  });

  // Phase 1 : candidats par graines filles déterministes.
  // Qualité-diversité (libre2) : même si la prise initiale atteint le
  // seuil, une variante est sondée — avant, 5/12 morceaux libres
  // s'arrêtaient au seuil sans variante Pareto pour l'A/B (le gagnant
  // ne peut que s'améliorer, le budget reste borné).
  {
    for (let i = 1; i < maxCandidates; i++) {
      if (i >= 2 && best.effective >= threshold) { stopReason = 'seuil'; break; }
      if (overBudget()) { stopReason = 'budget'; break; }
      await opts.checkAborted?.();
      const seed = `${opts.initial.seed}|cand${i}`;
      const value = await opts.generateVariant(i, seed);
      const candidate = evaluate(seed, value);
      const accepted = candidate.effective > best.effective;
      journal.push({
        round: 0, seed, global: candidate.card.global,
        weakestRole: weakestRole(candidate.card) ?? undefined,
        action: `candidat graine fille ${i}`, accepted,
      });
      if (accepted) best = candidate;
      if (best.effective >= threshold) { stopReason = 'seuil'; break; }
    }
  }

  // Phase 2 : réparation ciblée du rôle le plus faible, bornée.
  // Plancher cumulé (libre2) : accepter −0,2 par round pouvait
  // dériver de −0,4 sur 2 rounds ; le gagnant ne descend jamais
  // sous le meilleur effectif vu moins 0,2.
  let bestEver = best.effective;
  let plateauRounds = 0;
  for (let round = 1; round <= maxRounds; round++) {
    if (stopReason === 'seuil' || stopReason === 'budget') break;
    if (best.effective >= threshold) { stopReason = 'seuil'; break; }
    if (overBudget()) { stopReason = 'budget'; break; }
    const weakest = weakestRole(best.card);
    if (!weakest) { stopReason = 'aucun-role-mesurable'; break; }
    await opts.checkAborted?.();
    const seed = `${opts.initial.seed}|repair${round}:${weakest}`;
    const before = best.effective;
    const weakestBefore = best.card.roles[weakest].score ?? 0;
    const value = await opts.repair(best, weakest, round, seed);
    const candidate = evaluate(seed, value);
    const weakestAfter = candidate.card.roles[weakest].score ?? 0;
    // Accepté si le global monte, ou si le rôle visé progresse nettement
    // sans faire chuter le global (réparation, pas déplacement du problème).
    const accepted = candidate.effective > before + 0.05
      || (weakestAfter >= weakestBefore + 1.5
        && candidate.effective >= Math.max(before - 0.2, bestEver - 0.2));
    journal.push({
      round, seed, global: candidate.card.global, weakestRole: weakest,
      action: `réparation ciblée ${weakest} (${weakestBefore.toFixed(1)} → ${weakestAfter.toFixed(1)})`,
      accepted,
    });
    if (accepted) {
      const gain = candidate.effective - before;
      best = candidate.effective >= before - 0.2 ? candidate : best;
      bestEver = Math.max(bestEver, best.effective);
      if (gain < plateauGain && weakestAfter - weakestBefore < 1.5) plateauRounds++;
      else plateauRounds = 0;
    } else {
      plateauRounds++;
    }
    if (plateauRounds >= 1 && round >= 2) { stopReason = 'plateau'; break; }
    if (round === maxRounds) stopReason = plateauRounds ? 'plateau' : 'rounds-max';
  }
  if (journal.length) journal[journal.length - 1].stopReason = stopReason;

  // Variante Pareto-diverse : non dominée, différente du gagnant,
  // global proche, distance de rôles maximale (diversité réelle).
  const winnerVec = roleVector(best.card);
  const winnerDesc = opts.descriptor?.(best.value);
  const descDistance = (c: TournamentCandidate<T>) => {
    if (!winnerDesc || !opts.descriptor) return 0;
    const d = opts.descriptor(c.value);
    return Math.hypot(...d.map((v, i) => v - (winnerDesc[i] ?? 0)));
  };
  const paretoPool = evaluated
    .filter((c) => c !== best && c.effective >= best.effective - 3.5)
    // Non dominée sur les rôles, OU musicalement loin du gagnant
    // (descripteur) : une variante dominée de peu mais vraiment
    // différente sert l'A/B garder/jeter mieux qu'un doublon.
    .filter((c) => !evaluated.some((other) => other !== c && dominates(other.card, c.card))
      || descDistance(c) >= 0.35);
  let pareto: TournamentResult<T>['pareto'];
  if (paretoPool.length) {
    const ranked = paretoPool
      .map((c) => ({
        c,
        distance: roleVector(c.card).reduce((a, v, i) => a + Math.abs(v - winnerVec[i]), 0) / 10
          + descDistance(c),
      }))
      .sort((a, b) => b.distance - a.distance || b.c.effective - a.c.effective);
    const chosen = ranked[0].c;
    const strengths = REPAIRABLE_ROLES
      .filter((r) => (chosen.card.roles[r].score ?? 0) > (best.card.roles[r].score ?? 0) + 0.5)
      .map((r) => `${r} ${(chosen.card.roles[r].score ?? 0).toFixed(1)} vs ${(best.card.roles[r].score ?? 0).toFixed(1)}`);
    pareto = { ...chosen, strengths };
  }

  const elapsedMs = Math.round(now() - started);
  opts.log?.(
    `Tournoi borné : ${evaluated.length} candidat(s) notes évalués, gagnant ${best.seed} `
    + `(global ${best.card.global ?? '—'}), arrêt ${stopReason}, ${elapsedMs} ms`
    + (pareto ? `, variante Pareto ${pareto.seed} conservée pour A/B` : ''),
  );
  return { winner: best, pareto, journal, stopReason, evaluated: evaluated.length, elapsedMs };
}
