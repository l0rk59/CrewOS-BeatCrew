// A/B aveugle multi-rounds approfondi (vague infinité, lot modules).
//
// Le duel unique existait (blind-ab.ts) : un choix, un apprentissage.
// Ici, une SÉRIE champion–challenger : la version gagnante reste, les
// agents fabriquent un nouveau challenger en changeant d'axe à chaque
// round (batterie → mélodie → basse → harmonie → tout), côtés remélangés
// à chaque round, identités cachées jusqu'à la fin de la série. On
// s'arrête quand le champion est mathématiquement intouchable ou au
// nombre de rounds prévu ; chaque choix apprend au goût (blind-ab) et
// la série produit un bilan mesuré : victoires par axe, confiance
// binomiale, Elo interne des versions — jamais affiché avant la fin.

export type ChallengerAxis = 'batterie' | 'mélodie' | 'basse' | 'harmonie' | 'tout';

export const AXIS_ORDER: ChallengerAxis[] = ['batterie', 'mélodie', 'basse', 'harmonie', 'tout'];

/** Axe du challenger au round n (1-based) : rotation, jamais deux fois de suite le même. */
export function axisForRound(round: number): ChallengerAxis {
  return AXIS_ORDER[(Math.max(1, Math.round(round)) - 1) % AXIS_ORDER.length]!;
}

export interface SeriesRoundRecord {
  round: number;
  axis: ChallengerAxis;
  /** le champion en titre a-t-il gagné ce round ? */
  championWon: boolean;
  /** identité révélée du challenger (consignée, affichée en fin de série) */
  challengerReveal: string;
  championReveal: string;
}

export interface BlindSeriesState {
  totalRounds: number;
  /** rounds déjà tranchés */
  played: number;
  championWins: number;
  challengerWins: number;
  /** série de victoires consécutives du champion en titre */
  championStreak: number;
  records: SeriesRoundRecord[];
  finished: boolean;
  finishReason: string | null;
}

export function createSeries(totalRounds = 5): BlindSeriesState {
  const total = Math.max(2, Math.min(9, Math.round(totalRounds)));
  return {
    totalRounds: total, played: 0, championWins: 0, challengerWins: 0,
    championStreak: 0, records: [], finished: false, finishReason: null,
  };
}

/**
 * Le champion est intouchable si même en perdant tous les rounds
 * restants, les challengers ne peuvent plus le rattraper au score.
 * (Le champion change d'identité quand un challenger gagne : le score
 * suit le TITRE, pas une version — c'est la lignée gagnante qu'on suit.)
 */
export function seriesDecided(state: BlindSeriesState): boolean {
  const remaining = state.totalRounds - state.played;
  return state.championWins > state.challengerWins + remaining
    || state.challengerWins > state.championWins + remaining;
}

export function recordRound(
  state: BlindSeriesState,
  outcome: { championWon: boolean; challengerReveal: string; championReveal: string; axis?: ChallengerAxis },
): BlindSeriesState {
  if (state.finished) return state;
  const round = state.played + 1;
  const next: BlindSeriesState = {
    ...state,
    played: round,
    championWins: state.championWins + (outcome.championWon ? 1 : 0),
    challengerWins: state.challengerWins + (outcome.championWon ? 0 : 1),
    championStreak: outcome.championWon ? state.championStreak + 1 : 1,
    records: [...state.records, {
      round, axis: outcome.axis ?? axisForRound(round), championWon: outcome.championWon,
      challengerReveal: outcome.challengerReveal, championReveal: outcome.championReveal,
    }],
    finished: false, finishReason: null,
  };
  if (next.played >= next.totalRounds) {
    next.finished = true;
    next.finishReason = `Série terminée : ${next.totalRounds} rounds tranchés à l’oreille.`;
  } else if (seriesDecided(next)) {
    next.finished = true;
    next.finishReason = 'Série décidée avant la fin : le score ne peut plus être rattrapé, on ne te fait pas écouter pour rien.';
  }
  return next;
}

/**
 * Confiance que la lignée championne est réellement préférée, modèle
 * binomial simple : P(X ≥ victoires champion) sous hasard 50/50,
 * ramenée en confiance 0..1. Honnête : 3/5 n'est pas une preuve.
 */
export function seriesConfidence(state: BlindSeriesState): number {
  const n = state.played;
  if (n === 0) return 0;
  const k = Math.max(state.championWins, state.challengerWins);
  // coefficients binomiaux exacts (n ≤ 9)
  const coeff = (nn: number, kk: number): number => {
    let r = 1;
    for (let i = 0; i < kk; i++) r = (r * (nn - i)) / (i + 1);
    return r;
  };
  let tail = 0;
  for (let i = k; i <= n; i++) tail += coeff(n, i) * Math.pow(0.5, n);
  return Math.round((1 - tail) * 1000) / 1000;
}

/** Elo interne d'une lignée après la série (K=32, départ 1500). */
export function seriesElo(state: BlindSeriesState): number {
  let elo = 1500;
  for (const r of state.records) {
    const expected = 1 / (1 + Math.pow(10, (1500 - elo) / 400));
    elo += 32 * ((r.championWon ? 1 : 0) - expected);
  }
  return Math.round(elo);
}

export interface SeriesSummary {
  lines: string[];
  axisVerdicts: Array<{ axis: ChallengerAxis; championHeld: boolean }>;
  confidence: number;
  elo: number;
}

/** Bilan FR de fin de série : faits mesurés, identités révélées ici seulement. */
export function summarizeSeries(state: BlindSeriesState, finalChampionReveal: string): SeriesSummary {
  const confidence = seriesConfidence(state);
  const axisVerdicts = state.records.map((r) => ({ axis: r.axis, championHeld: r.championWon }));
  const held = axisVerdicts.filter((a) => a.championHeld).map((a) => a.axis);
  const fell = axisVerdicts.filter((a) => !a.championHeld).map((a) => a.axis);
  const lines = [
    `Série A/B terminée : ${state.played} round(s), lignée championne ${state.championWins} — challengers ${state.challengerWins}.`,
    `Championne finale : ${finalChampionReveal}. Elle est installée comme version ouverte.`,
    held.length ? `Ton oreille a défendu la championne contre les challengers : ${held.join(', ')}.` : 'Aucun challenger repoussé : chaque nouvelle version a gagné.',
    fell.length ? `Les challengers ont pris le titre sur : ${fell.join(', ')} — les agents retiendront ces directions.` : 'Aucun challenger n’a pris le titre : la version de départ a tenu toute la série.',
    confidence >= 0.9
      ? `Confiance ${Math.round(confidence * 100)} % : préférence nette, les agents pencheront fort dans ce sens.`
      : confidence >= 0.7
        ? `Confiance ${Math.round(confidence * 100)} % : préférence probable, les agents pencheront doucement.`
        : `Confiance ${Math.round(confidence * 100)} % seulement : série serrée, les agents n’en tireront qu’un léger penchant.`,
    ...state.records.map((r) => `Round ${r.round} (${r.axis}) : ${r.championWon ? 'championne gardée' : `titre pris par ${r.challengerReveal}`}.`),
  ];
  return { lines, axisVerdicts, confidence, elo: seriesElo(state) };
}
