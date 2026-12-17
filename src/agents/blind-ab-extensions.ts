// A/B aveugle multi-rounds — extensions récursives (vague infinité, lot B).
//
// La série champion–challenger existait (blind-ab-series.ts). Extensions :
// décider seule de prolonger une série serrée (rounds adaptatifs bornés),
// apprendre quels axes de challenger gagnent vraiment pour choisir le
// prochain axe au lieu de tourner à l'aveugle, garde-fou fatigue
// (l'oreille qui tranche fatiguée apprend faux), et plan de revanche.
// Tout est pur et borné : jamais de série infinie imposée à Lorenzo.

import {
  AXIS_ORDER, seriesConfidence,
  type BlindSeriesState, type ChallengerAxis,
} from './blind-ab-series';

export const MAX_SERIES_ROUNDS = 9;
export const FATIGUE_ROUNDS_PER_SESSION = 12;

export interface ExtensionDecision {
  /** rounds à ajouter (0 = série close telle quelle) */
  addRounds: number;
  reason: string;
}

/**
 * Série terminée mais serrée (confiance < 70 %) : proposer +2 rounds,
 * bornés à 9 au total. Série nette ou déjà longue : on clôt, l'oreille
 * a parlé. La décision est une proposition — Lorenzo peut refuser.
 */
export function adaptiveExtension(state: BlindSeriesState): ExtensionDecision {
  if (!state.finished) return { addRounds: 0, reason: 'Série encore en cours.' };
  const confidence = seriesConfidence(state);
  if (state.totalRounds >= MAX_SERIES_ROUNDS) {
    return { addRounds: 0, reason: `Série déjà à ${state.totalRounds} rounds : on clôt, même serrée — au-delà, la fatigue fausse les choix.` };
  }
  if (confidence >= 0.7) {
    return { addRounds: 0, reason: `Confiance ${Math.round(confidence * 100)} % : préférence assez nette, pas besoin de rounds en plus.` };
  }
  const add = Math.min(2, MAX_SERIES_ROUNDS - state.totalRounds);
  return {
    addRounds: add,
    reason: `Série serrée (confiance ${Math.round(confidence * 100)} %) : ${add} round(s) de plus trancheraient mieux. À toi de dire oui ou de garder la championne telle quelle.`,
  };
}

/** Prolonge l'état (nouveau total), sans toucher aux rounds déjà tranchés. */
export function extendSeries(state: BlindSeriesState, addRounds: number): BlindSeriesState {
  const add = Math.max(0, Math.min(MAX_SERIES_ROUNDS - state.totalRounds, Math.round(addRounds)));
  if (!add) return state;
  return {
    ...state, totalRounds: state.totalRounds + add,
    finished: false, finishReason: null,
  };
}

export interface AxisLearning {
  axis: ChallengerAxis;
  /** fois où un challenger de cet axe a pris le titre */
  challengerWins: number;
  rounds: number;
  /** poids conseillé pour choisir cet axe au prochain challenger (0..1) */
  weight: number;
}

/**
 * Apprentissage par axe, cumulable sur plusieurs séries : un axe dont
 * les challengers gagnent souvent est une direction que l'oreille aime
 * — le proposer plus ; un axe toujours repoussé, moins. Laplace lissé :
 * peu de données = poids neutre, jamais d'exclusion définitive.
 */
export function axisLearning(states: BlindSeriesState[]): AxisLearning[] {
  return AXIS_ORDER.map((axis) => {
    let wins = 0; let rounds = 0;
    for (const s of states) {
      for (const r of s.records) {
        if (r.axis !== axis) continue;
        rounds++;
        if (!r.championWon) wins++;
      }
    }
    const rate = (wins + 1) / (rounds + 2); // lissage de Laplace
    return { axis, challengerWins: wins, rounds, weight: Math.round(rate * 1000) / 1000 };
  });
}

/**
 * Prochain axe de challenger : le plus prometteur selon l'apprentissage,
 * jamais deux fois de suite le même (la rotation d'origine reste le
 * repli quand on ne sait encore rien).
 */
export function nextChallengerAxis(
  states: BlindSeriesState[], lastAxis: ChallengerAxis | null,
): { axis: ChallengerAxis; reason: string } {
  const learning = axisLearning(states);
  const known = learning.filter((l) => l.rounds > 0);
  if (!known.length) {
    const idx = lastAxis ? (AXIS_ORDER.indexOf(lastAxis) + 1) % AXIS_ORDER.length : 0;
    return { axis: AXIS_ORDER[idx]!, reason: 'Pas encore d’historique par axe : rotation classique.' };
  }
  const candidates = learning
    .filter((l) => l.axis !== lastAxis)
    .sort((a, b) => b.weight - a.weight || AXIS_ORDER.indexOf(a.axis) - AXIS_ORDER.indexOf(b.axis));
  const best = candidates[0]!;
  return {
    axis: best.axis,
    reason: best.rounds
      ? `Axe « ${best.axis} » : ses challengers ont pris le titre ${best.challengerWins}/${best.rounds} fois — direction que ton oreille récompense.`
      : `Axe « ${best.axis} » jamais essayé : on explore.`,
  };
}

export interface FatigueVerdict {
  ok: boolean;
  message: string;
}

/** Garde-fou fatigue : au-delà de 12 rounds dans la session, pause conseillée. */
export function fatigueVerdict(roundsThisSession: number): FatigueVerdict {
  if (roundsThisSession >= FATIGUE_ROUNDS_PER_SESSION) {
    return {
      ok: false,
      message: `${roundsThisSession} rounds tranchés dans cette session : pause conseillée. Une oreille fatiguée choisit au hasard et apprend faux aux agents — la série reprendra où elle s’est arrêtée.`,
    };
  }
  if (roundsThisSession >= FATIGUE_ROUNDS_PER_SESSION - 3) {
    return { ok: true, message: `Encore ${FATIGUE_ROUNDS_PER_SESSION - roundsThisSession} round(s) avant la pause conseillée.` };
  }
  return { ok: true, message: 'Oreille fraîche : continue.' };
}

/** Bilan d'extensions en lignes FR, à joindre au résumé de série. */
export function extensionLines(state: BlindSeriesState, history: BlindSeriesState[] = []): string[] {
  const ext = adaptiveExtension(state);
  const learning = axisLearning([state, ...history]).filter((l) => l.rounds > 0);
  const lines = [ext.reason];
  if (learning.length) {
    const best = [...learning].sort((a, b) => b.weight - a.weight)[0]!;
    if (best.challengerWins > 0) {
      lines.push(`Axe le plus récompensé par ton oreille : « ${best.axis} » (${best.challengerWins}/${best.rounds} titres pris) — les prochains challengers y reviendront plus souvent.`);
    }
  }
  return lines;
}
