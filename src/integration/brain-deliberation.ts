// Délibération musicale profonde (lot cerveau) : planification
// multi-étapes, hypothèses concurrentes, débat/critique structurés des
// 12 agents, prédiction calibrée annoncée avant écoute, auto-réflexion
// et réparation ciblée après mesure.
//
// Recherche (docs/CERVEAU-QI-MUSICAL.md) : exploration de plusieurs
// chemins de raisonnement avec auto-évaluation et retour arrière
// (Tree of Thoughts, Yao et al. 2023), débat multi-agents en plusieurs
// rounds qui améliore raisonnement et factualité (Du et al. 2024),
// réflexion verbale stockée pour l'essai suivant (Reflexion, Shinn et
// al. 2023). Ici les « agents » du débat sont les rôles réels de la
// crew et leurs critères mesurables — pas des personnages de LLM : le
// débat note des hypothèses de brief contre mémoire, goût, verrous et
// budget, puis le producteur déterministe exécute. Le tournoi/scorer
// (lot libre2) juge ensuite les candidats notes ; la délibération
// règle son budget selon l'incertitude, par interface Brief.tournament.

import type { Brief } from '../agents/types';
import type { AgentId } from '../agents/types';
import type { Project } from '../core/types';
import {
  calibrationStats, declaredPreferenceLean, episodicLean, recalibrateKeepProb, reflectMemory, retrieveEpisodes,
  type BrainMemoryState, type EpisodeFeatures,
} from './brain-memory';
import { clamp, round3 as r3 } from '../core/util';
import { SCALES } from '../core/theory';

export interface Hypothesis {
  id: 'fidele' | 'gout' | 'exploration' | 'contraste';
  label: string;
  energyDelta: number;
  complexityDelta: number;
  /** budget tournoi notes associé (interface libre2, pas de réécriture) */
  tournament: { maxCandidates: number; maxRounds: number; budgetMs: number };
  rationale: string;
}

export interface DebateVote {
  agent: AgentId;
  hypothesisId: Hypothesis['id'];
  /** -1..1, argumenté par un critère nommé */
  score: number;
  criterion: string;
  argument: string;
}

export interface Deliberation {
  hypotheses: Hypothesis[];
  debate: DebateVote[];
  /** scores agrégés par hypothèse, recomputables depuis le débat */
  scores: Record<Hypothesis['id'], number>;
  chosen: Hypothesis;
  /** plan multi-étapes avec dépendances et vérifications */
  plan: Array<{ step: string; owner: AgentId; dependsOn: string[]; verify: string }>;
  /** prédiction annoncée avant production/écoute (calibration) ;
   * interval = fourchette d'incertitude (effectif effectif Beta) */
  predicted: { keepProb: number; confidence: number; basis: string;
    interval: [number, number] };
  /** poids de vote effectifs (base × fiabilité apprise bornée) :
   * scores exactement recomputables depuis débat + ces poids */
  voteWeights: Partial<Record<AgentId, number>>;
  /** brief ajusté (borné, verrous respectés) à donner au producteur */
  brief: Brief;
  lines: string[];
}


/** Poids de vote par rôle : la critique et la direction pèsent, sans veto déguisé. */
export const BRAIN_VOTE_WEIGHT: Partial<Record<AgentId, number>> = {
  director: 1.4, critic: 1.4, producer: 1.2, melody: 1, drums: 1,
  harmony: 1, bass: 0.9, arranger: 1, sound: 0.8, mix: 0.7, master: 0.6,
};

/**
 * Fiabilité des rôles apprise sur les verdicts réels (snapshots de
 * délibération persistés dans les épisodes). Pour chaque épisode jugé,
 * le vote d'un rôle pour l'hypothèse RETENUE implique une probabilité
 * de garde (0,5 + 0,4·score) notée au Brier contre le verdict ; le
 * multiplicateur de poids est rétréci n/(n+8) et plafonné 0,75..1,25.
 * Honnêteté : seul le morceau retenu est jugé (pas de contrefactuel),
 * c'est une fiabilité d'alignement bornée, pas une vérité par rôle.
 * L'avocat du diable est exclu (rituel de désaccord, pas un pronostic).
 */
export function agentReliability(
  memory: BrainMemoryState,
): Partial<Record<AgentId, { n: number; multiplier: number }>> {
  const acc = new Map<string, { n: number; brier: number }>();
  for (const e of memory.episodes) {
    if (!e.deliberation || e.outcome?.liked === undefined) continue;
    const y = e.outcome.liked ? 1 : 0;
    for (const v of e.deliberation.votes) {
      if (v.hypothesisId !== e.deliberation.chosen) continue;
      if (v.criterion === 'avocat du diable') continue;
      const implied = 0.5 + 0.4 * v.score;
      const a = acc.get(v.agent) ?? { n: 0, brier: 0 };
      a.n += 1; a.brier += (implied - y) ** 2;
      acc.set(v.agent, a);
    }
  }
  const out: Partial<Record<AgentId, { n: number; multiplier: number }>> = {};
  for (const [agent, a] of acc) {
    // Brier 0,25 = hasard (vote nul) ; mieux = multiplicateur > 1.
    const skill = 0.25 - a.brier / a.n;
    const multiplier = r3(clamp(1 + skill * 1.6 * (a.n / (a.n + 8)), 0.75, 1.25));
    out[agent as AgentId] = { n: a.n, multiplier };
  }
  return out;
}

/** Nombre de fois où chaque hypothèse a été retenue ET jugée (UCB). */
export function hypothesisTrials(memory: BrainMemoryState): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const e of memory.episodes) {
    if (e.deliberation && e.outcome?.liked !== undefined) {
      counts[e.deliberation.chosen] = (counts[e.deliberation.chosen] ?? 0) + 1;
    }
  }
  return counts;
}

const T = (maxCandidates: number, maxRounds: number, budgetMs: number) =>
  ({ maxCandidates, maxRounds, budgetMs });

function hypothesesFor(
  brief: Brief,
  lean: { energy: number; complexity: number; target?: { energy: number; complexity: number } },
  judgedPoints: Array<{ energy: number; complexity: number }> = [],
  tasteShift: { energy: number; complexity: number } = { energy: 0, complexity: 0 },
): Hypothesis[] {
  const locked = !!brief.styleLocked;
  const scale = locked ? 0.35 : 1; // verrou Lorenzo : penchants très bornés
  // Cible = centroïde des gardés : approcher sans dépasser (un brief déjà
  // dans la zone gardée n'est pas poussé plus loin), borné comme le lean.
  // Garde anti-dépassement seulement : si le brief est déjà au-delà de la
  // cible dans le sens du penchant, on revient doucement vers elle au lieu
  // de pousser plus loin ; sinon le penchant mesuré s'applique tel quel
  // (cible pleine = prédictions écrasées au harnais préquentiel, rejetée).
  const toward = (current: number, target: number | undefined, fallback: number) =>
    target === undefined || (fallback < 0) !== (current <= target) && fallback !== 0
      ? fallback
      : r3(clamp((target - current) * 0.25, -0.04, 0.04));
  // Anti double comptage (cerveau5) : le producteur ajoute AUSSI le
  // penchant goût (brief.taste.energyLean, mêmes verdicts) après la
  // délibération. Avant, les deux s'additionnaient sans plafond commun
  // (jusqu'à ±0,38) et pouvaient dépasser la zone gardée quand le
  // brief y était déjà. Désormais : la cible est jugée sur les traits
  // EFFECTIFS (brief + goût), et le décalage total goût+cerveau est
  // plafonné à ±0,24 par axe (le plafond historique du goût seul).
  const capTotal = (delta: number, taste: number) =>
    r3(clamp(delta + taste, -0.24, 0.24) - taste);
  const goutE = capTotal(
    toward(brief.energy + tasteShift.energy, lean.target?.energy, lean.energy), tasteShift.energy);
  const goutC = capTotal(
    toward(brief.complexity + tasteShift.complexity, lean.target?.complexity, lean.complexity),
    tasteShift.complexity);
  return [
    {
      id: 'fidele', label: 'fidèle au brief',
      energyDelta: 0, complexityDelta: 0,
      tournament: T(3, 2, 3000),
      rationale: 'aucun décalage : ce qui est demandé, tel quel',
    },
    {
      id: 'gout', label: 'penchée mémoire/goût',
      energyDelta: r3(goutE * scale), complexityDelta: r3(goutC * scale),
      // Grand décalage adossé à l'évidence = recherche élargie au
      // tournoi notes pour ne pas payer la préférence en qualité mesurée.
      tournament: Math.abs(lean.energy) + Math.abs(lean.complexity) > 0.16
        ? T(4, 2, 4000) : T(3, 2, 3000),
      rationale: 'énergie/complexité vers ce que Lorenzo garde réellement',
    },
    (() => {
      // Exploration orthogonale et informative (bandit contextuel) :
      // parmi 4 quadrants bornés, celui le moins couvert par les
      // verdicts passés ET qui n'amplifie pas le penchant déjà connu
      // (produit scalaire ≤ 0 si possible) — on apprend quelque chose,
      // on ne répète pas le goût en plus fort.
      const candidates = [
        { e: 0.07, c: 0.08 }, { e: 0.07, c: -0.08 },
        { e: -0.07, c: 0.08 }, { e: -0.07, c: -0.08 },
      ].map((d) => {
        const targetE = brief.energy + d.e; const targetC = brief.complexity + d.c;
        const coverage = judgedPoints.filter((pt) =>
          Math.abs(pt.energy - targetE) < 0.22 && Math.abs(pt.complexity - targetC) < 0.22).length;
        const amplifies = d.e * lean.energy + d.c * lean.complexity > 0.002;
        return { ...d, coverage, amplifies };
      }).sort((a, b) => (Number(a.amplifies) - Number(b.amplifies)) || (a.coverage - b.coverage));
      const pick = candidates[0]!;
      return {
        id: 'exploration' as const, label: 'exploration bornée',
        energyDelta: r3(pick.e * scale), complexityDelta: r3(pick.c * scale),
        tournament: T(4, 2, 4000),
        rationale: `quadrant peu jugé (${pick.coverage} verdict(s) proche(s)), orthogonal au penchant connu, tournoi élargi pour trancher`,
      };
    })(),
    {
      id: 'contraste', label: 'contraste/arc',
      energyDelta: r3((brief.energy > 0.6 ? -0.09 : 0.09) * scale),
      complexityDelta: r3(-0.06 * scale),
      tournament: T(3, 2, 3000),
      rationale: 'respiration contre la tendance du brief, arc plus lisible',
    },
  ];
}

/**
 * Délibère avant production. Entrées réelles : brief, mémoire
 * épisodique, exclusions/profil, calibration passée. Sortie : brief
 * ajusté borné (±0,12 énergie/complexité, jamais genre/mood/BPM/clé/
 * verrou touchés), prédiction keepProb calibrée par l'évidence, plan
 * et débat journalisables. Déterministe à entrées égales.
 */
export function deliberate(
  brief: Brief, memory: BrainMemoryState, now: number,
  opts: { resourceBudget?: 'normal' | 'eco' } = {},
): Deliberation {
  const query: EpisodeFeatures = {
    genre: brief.genre || undefined, mood: brief.mood || undefined,
    energy: brief.energy, complexity: brief.complexity, bpm: brief.bpm,
    structure: brief.structure,
  };
  const baseLean = episodicLean(memory, now);
  // Profil explicite déclaré par Lorenzo : mots-clés énergie/complexité
  // bornés, ils priment sur le penchant inféré sans l'effacer.
  const declared = { energy: 0, complexity: 0 };
  for (const p of memory.preferences) {
    const d = declaredPreferenceLean(p.label, p.polarity, p.strength);
    declared.energy += d.energy; declared.complexity += d.complexity;
  }
  // Force de la déclaration (cerveau4) : une préférence dite en phrase
  // (« je préfère le calme ») ne gagnait jamais contre la fidélité au
  // brief — mesuré : hypothèse goût à -7 pts, fidèle retenue. Elle
  // compte désormais comme évidence du penchant (pas comme verdict :
  // la prédiction, elle, reste adossée aux seuls épisodes jugés).
  const declaredStrength = Math.min(1,
    (Math.abs(declared.energy) + Math.abs(declared.complexity)) / 0.09);
  // Goût bimodal : cible = mode gardé le plus proche du brief (égalité
  // = mode le plus lourd), penchant = direction vers ce mode bornée —
  // jamais le centroïde, qui tombe dans la zone rejetée entre les modes.
  const mode = baseLean.modes?.length
    ? [...baseLean.modes].sort((a, b) =>
      (Math.hypot(a.energy - brief.energy, a.complexity - brief.complexity)
        - Math.hypot(b.energy - brief.energy, b.complexity - brief.complexity))
      || (b.weight - a.weight))[0]!
    : undefined;
  const lean = {
    energy: r3(clamp((mode
      ? clamp((mode.energy - brief.energy) * 0.45, -0.12, 0.12)
      : baseLean.energy) + declared.energy, -0.14, 0.14)),
    complexity: r3(clamp((mode
      ? clamp((mode.complexity - brief.complexity) * 0.45, -0.12, 0.12)
      : baseLean.complexity) + declared.complexity, -0.14, 0.14)),
    n: baseLean.n,
    // Une préférence déclarée déplace aussi la cible, bornée.
    ...((mode ?? baseLean.target) ? {
      target: {
        energy: clamp((mode ?? baseLean.target)!.energy + declared.energy, 0.05, 0.95),
        complexity: clamp((mode ?? baseLean.target)!.complexity + declared.complexity, 0.05, 0.95),
      },
    } : {}),
  };
  const near = retrieveEpisodes(memory, query, now, 8);
  const judgedNear = near.filter(({ episode }) => episode.outcome?.liked !== undefined);
  const insights = reflectMemory(memory, now);
  const cal = calibrationStats(memory);
  const tasteShift = {
    energy: brief.taste?.energyLean ?? 0,
    complexity: brief.taste?.complexityLean ?? 0,
  };
  const hypotheses = hypothesesFor(brief, lean, memory.episodes
    .filter((e) => e.outcome?.liked !== undefined
      && e.features.energy !== undefined && e.features.complexity !== undefined)
    .map((e) => ({ energy: e.features.energy!, complexity: e.features.complexity! })),
  tasteShift);
  const eco = opts.resourceBudget === 'eco';
  if (eco) {
    for (const h of hypotheses) {
      h.tournament = T(2, 1, 1500);
    }
  }

  // Débat structuré : chaque rôle note chaque hypothèse sur SON critère.
  // Les arguments citent l'évidence (n, taux, calibration) — un vote sans
  // évidence vaut presque zéro, jamais un avis inventé.
  const debate: DebateVote[] = [];
  const vote = (agent: AgentId, h: Hypothesis, score: number, criterion: string, argument: string) =>
    debate.push({ agent, hypothesisId: h.id, score: r3(clamp(score, -1, 1)), criterion, argument });
  const evidenceStrength = Math.min(1, judgedNear.length / 6);
  const goutEvidence = Math.max(evidenceStrength, declaredStrength,
    Math.min(1, baseLean.corrections / 3) * 0.6);
  // Prédiction par hypothèse : récupération aux traits AJUSTÉS de
  // l'hypothèse (pas du brief brut) — sinon baisser l'énergie vers la
  // zone gardée serait jugé sur la zone jetée.
  const predictedFor = (h: Hypothesis): { keepProb: number; n: number; effectiveN: number } => {
    const rows = retrieveEpisodes(memory, {
      ...query,
      // Traits effectifs : le producteur ajoutera le penchant goût
      // après nous — prédire sans lui jugerait un autre morceau.
      energy: clamp(brief.energy + h.energyDelta + tasteShift.energy, 0, 1),
      complexity: clamp(brief.complexity + h.complexityDelta + tasteShift.complexity, 0, 1),
    }, now, 8).filter(({ episode }) => episode.outcome?.liked !== undefined);
    if (!rows.length) return { keepProb: 0.5, n: 0, effectiveN: 0 };
    // Postérieur Beta(1,1) sur les poids de récupération : petit effectif
    // effectif = prédiction tirée vers 50 % (honnête), gros effectif
    // concordant = confiance gagnée. Puis recalibration bornée sur les
    // prédictions passées jugées (remplace l'ancienne correction de biais,
    // pas d'empilement des deux).
    const keptW = rows.reduce((a, { episode, score }) => a + score * (episode.outcome!.liked ? 1 : 0), 0);
    const totalW = rows.reduce((a, { score }) => a + score, 0);
    const posterior = (keptW + 1) / (totalW + 2);
    return {
      keepProb: r3(clamp(recalibrateKeepProb(memory, posterior, query), 0.08, 0.92)),
      n: rows.length, effectiveN: Math.round(totalW * 100) / 100,
    };
  };
  const predictions = new Map(hypotheses.map((h) => [h.id, predictedFor(h)]));
  // Contexte de séquence (mémoire épisodique exploitée, pas décorative) :
  // série récente garder/jeter et monotonie des énergies jugées modulent
  // l'appétit d'exploration de l'arrangeur — borné, cité dans son vote.
  const judgedSeq = memory.episodes
    .filter((e) => e.outcome?.liked !== undefined)
    .sort((a, b) => (a.outcome!.at ?? a.at) - (b.outcome!.at ?? b.at));
  let streak = 0;
  for (let i = judgedSeq.length - 1; i >= 0; i--) {
    const liked = judgedSeq[i]!.outcome!.liked!;
    if (streak === 0) streak = liked ? 1 : -1;
    else if ((streak > 0) === liked) streak += liked ? 1 : -1;
    else break;
  }
  const recentEnergies = judgedSeq.slice(-4)
    .map((e) => e.features.energy).filter((v): v is number => v !== undefined);
  const monotony = recentEnergies.length >= 3
    && Math.max(...recentEnergies) - Math.min(...recentEnergies) < 0.12;
  for (const h of hypotheses) {
    const shift = Math.abs(h.energyDelta) + Math.abs(h.complexityDelta);
    const prediction = predictions.get(h.id)!;
    // Direction : fidélité au brief et au verrou ; un décalage adossé à
    // l'évidence (goût mesuré) coûte moins qu'un décalage gratuit.
    const fidelityPenalty = shift * 3.2 * (h.id === 'gout' ? 1 - goutEvidence * 0.8 : 1);
    vote('director', h, h.id === 'fidele' ? 0.8 : 0.8 - fidelityPenalty, 'fidélité brief/verrou',
      h.id === 'fidele' ? 'brief respecté à la lettre'
        : `décalage borné ${Math.round(shift * 100)} pts, genre/humeur/verrou intacts${h.id === 'gout' ? ', adossé aux verdicts' : ''}`);
    // Préférence déclarée en phrase : instruction explicite de Lorenzo
    // pour la suite, elle soutient l'hypothèse goût (bornée par le
    // décalage déjà plafonné) au lieu d'être notée puis ignorée.
    if (h.id === 'gout' && declaredStrength > 0) {
      vote('director', h, declaredStrength, 'préférence déclarée',
        `préférence dite en phrase (${memory.preferences.map((p) => p.label).slice(0, 3).join(', ')}) : penchant borné appliqué`);
    }
    // Critique : prédiction de garde de CETTE hypothèse, évidence citée.
    vote('critic', h,
      prediction.n ? (prediction.keepProb - 0.5) * 1.6 : h.id === 'exploration' ? -0.3 : 0.1,
      'risque/évidence',
      prediction.n
        ? `garde prédite ${Math.round(prediction.keepProb * 100)} % sur ${prediction.n} épisode(s) proche(s) aux traits ajustés`
        : 'aucun épisode proche jugé : prudence');
    // Producteur : coût ressources du tournoi associé.
    const cost = h.tournament.maxCandidates * h.tournament.maxRounds;
    // Recherche élargie justifiée quand elle protège un décalage
    // adossé à l'évidence ; sinon le coût compte contre l'hypothèse.
    vote('producer', h, eco ? (cost <= 2 ? 0.7 : -0.4)
      : cost <= 6 || (h.id === 'gout' && goutEvidence > 0.5) ? 0.4 : -0.1, 'budget ressources',
      `tournoi ${h.tournament.maxCandidates} candidats × ${h.tournament.maxRounds} rounds (${h.tournament.budgetMs} ms max)`);
    // Mélodie/harmonie : complexité vers la zone gardée.
    const complexityFit = lean.n >= 3 || declared.complexity !== 0
      ? -Math.abs((brief.complexity + h.complexityDelta + tasteShift.complexity)
        - (brief.complexity + lean.complexity)) * 4 + 0.5
      : 0;
    vote('melody', h, complexityFit, 'complexité gardée',
      lean.n >= 3 || declared.complexity !== 0
        ? `penchant complexité ${lean.complexity > 0 ? '+' : ''}${Math.round(lean.complexity * 100)} pts (${lean.n} verdict(s)${declared.complexity !== 0 ? ', préférence déclarée' : ''})`
        : 'pas encore de penchant complexité mesuré');
    vote('harmony', h,
      h.id === 'contraste' ? (brief.structure === 'song' ? 0.45 : 0.15)
        : h.id === 'exploration' ? -0.1 : 0.05, 'arc/tension',
      h.id === 'contraste'
        ? `contraste = tension anticipée puis relâchée${brief.structure === 'song' ? ' sur la forme longue' : ' (boucle : effet moindre)'}`
        : h.id === 'exploration' ? 'tension à re-prouver hors zone connue' : 'tension standard');
    // Batterie/basse : énergie vers la zone gardée, groove tenu.
    const energyFit = lean.n >= 3 || declared.energy !== 0
      ? -Math.abs((brief.energy + h.energyDelta + tasteShift.energy)
        - (brief.energy + lean.energy)) * 4 + 0.5
      : 0;
    vote('drums', h, energyFit, 'énergie gardée',
      lean.n >= 3 || declared.energy !== 0
        ? `penchant énergie ${lean.energy > 0 ? '+' : ''}${Math.round(lean.energy * 100)} pts (${lean.n} verdict(s)${declared.energy !== 0 ? ', préférence déclarée' : ''})`
        : 'pas encore de penchant énergie mesuré');
    vote('bass', h, h.id === 'exploration' ? -0.15 : shift > 0.16 ? -0.05 : 0.2, 'pocket',
      h.id === 'exploration' ? 'exploration : pocket à re-prouver'
        : shift > 0.16 ? 'gros décalage énergie : pocket à re-mesurer' : 'pocket dans la zone connue');
    // Arrangeur : structure longue = contraste utile.
    const seqBonus = h.id === 'exploration'
      ? (streak >= 2 ? 0.35 : streak <= -2 ? -0.45 : 0) + (monotony ? 0.3 : 0)
      : h.id === 'contraste' && monotony ? 0.3
        : h.id === 'fidele' && streak <= -2 ? 0.3 : 0;
    vote('arranger', h,
      (brief.structure === 'song' && h.id === 'contraste' ? 0.55 : 0.1) + seqBonus,
      'cohérence longue/séquence',
      `${brief.structure === 'song' ? 'morceau complet : arc et respirations comptent' : 'boucle : tenue d’abord'}`
      + `${streak >= 2 ? ` ; ${streak} gardés d’affilée : exploration abordable` : streak <= -2 ? ` ; ${-streak} jetés d’affilée : prudence, pas d’exploration gratuite` : ''}`
      + `${monotony ? ' ; énergies récentes monotones : contraste utile' : ''}`);
    // Sound/mix/master : exclusions et profil explicite.
    const excludedHit = memory.exclusions.length && h.id === 'exploration';
    vote('sound', h, excludedHit ? -0.6 : 0.15, 'exclusions Lorenzo',
      memory.exclusions.length
        ? `exclusions actives : ${memory.exclusions.slice(0, 4).join(', ')}${excludedHit ? ' — exploration sous surveillance' : ''}`
        : 'aucune exclusion déclarée');
    vote('mix', h, shift > 0.16 && h.id !== 'gout' ? -0.3 : 0.2, 'espace mix',
      shift > 0.16 && h.id !== 'gout' ? 'gros décalage : espace à re-mesurer' : 'espace dans la zone mesurée');
    vote('master', h, shift > 0.18 ? -0.15 : 0.05, 'loudness/punch',
      shift > 0.18 ? 'gros décalage : punch à re-mesurer' : 'chaîne mesurée inchangée, verrous respectés');
    // Bonus d'incertitude UCB : une hypothèse rarement retenue+jugeée
    // garde une chance mesurée d'être essayée (sinon le goût se fige
    // sur la première hypothèse gagnante). Égal pour toutes sans
    // historique = aucun effet ; plafonné, cité, jamais un veto.
    const trials = hypothesisTrials(memory);
    const totalTrials = Object.values(trials).reduce((a, v) => a + v, 0);
    const ucb = totalTrials
      ? Math.min(0.35, 0.22 * Math.sqrt(Math.log(totalTrials + 1) / ((trials[h.id] ?? 0) + 1)))
      : 0;
    if (ucb > 0.01) {
      vote('producer', h, ucb, 'incertitude UCB',
        `hypothèse retenue et jugée ${trials[h.id] ?? 0} fois sur ${totalTrials} : bonus d’essai borné +${Math.round(ucb * 100) / 100}`);
    }
  }

  const reliability = agentReliability(memory);
  const voteWeights: Partial<Record<AgentId, number>> = {};
  for (const [agent, base] of Object.entries(BRAIN_VOTE_WEIGHT)) {
    voteWeights[agent as AgentId] = r3(base! * (reliability[agent as AgentId]?.multiplier ?? 1));
  }
  const scores = Object.fromEntries(hypotheses.map((h) => [h.id, 0])) as Record<Hypothesis['id'], number>;
  for (const v of debate) scores[v.hypothesisId] += v.score * (voteWeights[v.agent] ?? 1);
  for (const id of Object.keys(scores) as Array<Hypothesis['id']>) scores[id] = r3(scores[id]);
  // Avocat du diable (désaccord utile, borné) : le Critik attaque le
  // leader provisoire sur son point faible mesurable et soutient le
  // challenger. Un leader adossé à une forte évidence survit ; un leader
  // fragile (peu d'épisodes proches, calibration biaisée, gros décalage)
  // peut être renversé — jamais par un avis inventé, toujours cité.
  const ranked = [...hypotheses].sort((a, b) => scores[b.id] - scores[a.id]);
  const leader = ranked[0]!; const challenger = ranked[1]!;
  const leaderPred = predictions.get(leader.id)!;
  const fragility = clamp(
    (leaderPred.n < 3 ? 0.5 : leaderPred.n < 6 ? 0.25 : 0)
    + (cal.n >= 5 && cal.bias !== null && Math.abs(cal.bias) > 0.15 ? 0.3 : 0)
    + (leaderPred.n < 6 && Math.abs(leader.energyDelta) + Math.abs(leader.complexityDelta) > 0.18 ? 0.2 : 0),
    0, 1);
  // Base quasi nulle : un leader adossé à une forte évidence n'est pas
  // renversé par le rituel du désaccord (mesuré au harnais : adhérence
  // préférence dégradée sinon), seul un leader fragile l'est.
  const dissent = r3(0.05 + fragility * 0.6);
  vote('critic', leader, -dissent, 'avocat du diable',
    `contre « ${leader.label} » : ${leaderPred.n} épisode(s) proche(s)`
    + `${cal.n >= 5 && cal.bias !== null ? `, biais de calibration ${cal.bias}` : ', calibration pas encore mesurée'}`
    + ` — fragilité ${Math.round(fragility * 100)} %`);
  vote('critic', challenger, dissent * 0.6, 'avocat du diable',
    `challenger « ${challenger.label} » soutenu contre le leader fragile, à évidence égale le débat tranche`);
  scores[leader.id] = r3(scores[leader.id] - dissent * (voteWeights.critic ?? 1));
  scores[challenger.id] = r3(scores[challenger.id] + dissent * 0.6 * (voteWeights.critic ?? 1));
  // Égalité proche : la fidélité gagne (pas de décalage gratuit), puis le goût.
  const order: Array<Hypothesis['id']> = ['fidele', 'gout', 'contraste', 'exploration'];
  const chosen = [...hypotheses].sort((a, b) =>
    (scores[b.id] - scores[a.id]) || (order.indexOf(a.id) - order.indexOf(b.id)))[0]!;

  // Prédiction calibrée de l'hypothèse RETENUE (traits ajustés),
  // biais passé corrigé si mesuré.
  const keepProb = predictions.get(chosen.id)!.keepProb;
  // Fourchette d'incertitude : approximation normale sur l'effectif
  // effectif Beta (poids de récupération) — peu d'évidence = large,
  // dit comme tel au lieu d'un pourcentage sec surconfiant.
  const effN = predictions.get(chosen.id)!.effectiveN;
  const halfWidth = effN > 0
    ? Math.min(0.45, 1.28 * Math.sqrt((keepProb * (1 - keepProb)) / (effN + 2)))
    : 0.45;
  const interval: [number, number] = [
    r3(clamp(keepProb - halfWidth, 0.02, 0.98)),
    r3(clamp(keepProb + halfWidth, 0.02, 0.98)),
  ];
  const calPenalty = cal.n >= 8 && cal.ece !== null ? Math.min(0.25, cal.ece * 0.6) : 0;
  const confidence = r3(clamp(0.25 + evidenceStrength * 0.55
    + (insights.length ? 0.1 : 0) - calPenalty - halfWidth * 0.25, 0.1, 0.9));

  const adjusted: Brief = {
    ...brief,
    energy: clamp(brief.energy + chosen.energyDelta, 0.05, 0.98),
    complexity: clamp(brief.complexity + chosen.complexityDelta, 0.05, 0.98),
    tournament: brief.tournament === false ? false
      : { ...(typeof brief.tournament === 'object' ? brief.tournament : {}), ...chosen.tournament },
  };

  // Plan linéaire : chaque étape dépend de la précédente (dependsOn dérivé,
  // mêmes chaînes qu'avant sans les répéter).
  const planSteps: Array<[string, AgentId, string]> = [
    ['percevoir brief + mémoire + verrous', 'director', 'exclusions et verrou relus'],
    ['hypothèses concurrentes + débat des rôles', 'producer', 'scores recomputables depuis les votes'],
    [`produire l’hypothèse « ${chosen.label} » (tournoi notes borné)`, 'producer', 'ScoreCard + review mesurées'],
    ['critique adverse + veto borné existant', 'critic', 'motifs durs seulement, 1 relance max ; arc/tension anticipés confrontés aux sections livrées'],
    ['auto-réflexion : prédiction vs mesure, réparation ciblée si faute plantée/mesurée', 'critic', 'réparation gardée seulement si review meilleure'],
    ['épisode décision → verdict Lorenzo → recalibration', 'director', 'prédiction annoncée avant verdict, Brier/ECE à jour'],
  ];
  const plan: Deliberation['plan'] = planSteps.map(([step, owner, verify], i) => ({
    step, owner, verify, dependsOn: i ? [planSteps[i - 1]![0]] : [],
  }));

  const arc = brief.structure === 'song'
    ? `arc anticipé : ouverture contenue → montée → sommet (énergie visée ${Math.round(adjusted.energy * 100)} %) → relâchement, contraste ${chosen.id === 'contraste' ? 'renforcé' : 'standard'}`
    : `boucle anticipée : tenue du groove, variation au dernier cycle, énergie visée ${Math.round(adjusted.energy * 100)} %`;
  const lines = [
    `Délibération : ${hypotheses.map((h) => `${h.label} ${scores[h.id] > 0 ? '+' : ''}${scores[h.id]}`).join(' · ')} → « ${chosen.label} » (${chosen.rationale}) ; ${arc}.`,
    `Prédiction avant écoute : garde probable ${Math.round(keepProb * 100)} % (fourchette ${Math.round(interval[0] * 100)}-${Math.round(interval[1] * 100)} %, confiance ${Math.round(confidence * 100)} %, ${judgedNear.length} épisode(s) proche(s)${cal.n >= 5 ? `, biais passé ${cal.bias} corrigé` : ''}). Ton verdict recalibrera.`,
  ];
  return {
    hypotheses, debate, scores, chosen, plan, voteWeights,
    predicted: {
      keepProb, confidence, interval,
      basis: predictions.get(chosen.id)!.n
        ? `${predictions.get(chosen.id)!.n} épisodes proches aux traits ajustés de l’hypothèse retenue`
        : 'aucune évidence proche : prior 50 %, confiance basse dite comme telle',
    },
    brief: adjusted, lines,
  };
}

// ------------------------------------------------- diagnostic / réparation

export interface ProjectDiagnosis {
  faults: Array<{ criterion: string; score: number; role: AgentId; repairInstruction: string }>;
  reviewMean: number;
  weakest: string | null;
}

/** Critère review → rôle responsable + instruction de réparation ciblée réelle (reviseBeat). */
const REPAIR_BY_CRITERION: Record<string, { role: AgentId; instruction: string }> = {
  harmonie: { role: 'harmony', instruction: 'refais la grille d’accords' },
  melodie: { role: 'melody', instruction: 'nouvelle mélodie plus simple' },
  groove: { role: 'drums', instruction: 'refais la batterie' },
  batterie: { role: 'drums', instruction: 'refais la batterie' },
  basse: { role: 'bass', instruction: 'refais la basse' },
  arrangement: { role: 'arranger', instruction: 'fais-en un morceau complet avec une structure' },
  mix: { role: 'mix', instruction: 'refais le mix' },
  espace: { role: 'mix', instruction: 'refais le mix' },
};

/**
 * Diagnostic structuré depuis les scores review mesurés (critic.ts) :
 * fautes sous seuil, rôle responsable, réparation ciblée. Sert
 * l'auto-réflexion post-production et le harnais erreurs plantées —
 * même code, pas un détecteur de démonstration.
 */
export function diagnoseReview(
  scores: Record<string, number>, threshold = 55,
): ProjectDiagnosis {
  const entries = Object.entries(scores)
    .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
    .sort((a, b) => a[1] - b[1]);
  const reviewMean = entries.length
    ? Math.round((entries.reduce((a, [, v]) => a + v, 0) / entries.length) * 10) / 10 : 0;
  const faults = entries
    .filter(([, v]) => v < threshold)
    .map(([criterion, score]) => {
      const repair = REPAIR_BY_CRITERION[criterion]
        ?? { role: 'producer' as AgentId, instruction: 'refais le mix' };
      return { criterion, score, role: repair.role, repairInstruction: repair.instruction };
    });
  return { faults, reviewMean, weakest: entries[0]?.[0] ?? null };
}

/**
 * Diagnostic notes réelles (au-delà des 4 critères review) : piste
 * essentielle muette, densité effondrée/explosée, registre mélodique
 * hors zone. Faits comptés sur les patterns joués, seuils durs — le
 * harnais erreurs plantées mesure exactement ce détecteur-ci.
 */
export function diagnoseProjectNotes(project: Project): ProjectDiagnosis['faults'] {
  const used = new Set(project.sections.map((s) => s.patternId));
  const patterns = project.patterns.filter((p) => used.has(p.id) || project.patterns.length === 1);
  const countByRole = (roles: string[]) => project.tracks
    .filter((t) => roles.includes(t.role))
    .reduce((a, t) => a + patterns.reduce((x, p) => x + (p.notes[t.id]?.length ?? 0), 0), 0);
  const faults: ProjectDiagnosis['faults'] = [];
  const bars = patterns.reduce((a, p) => a + Math.max(1, p.length / 16), 0) || 1;
  const drums = countByRole(['kick', 'snare', 'hat', 'openhat', 'perc', 'clap', 'tom', 'shaker']);
  const bass = countByRole(['bass', 'sub', '808']);
  const melody = countByRole(['melody', 'counter', 'arp', 'lead']);
  const total = patterns.reduce((a, p) =>
    a + Object.values(p.notes).reduce((x, ns) => x + ns.length, 0), 0);
  if (drums / bars < 2) {
    faults.push({ criterion: 'batterie-muette', score: Math.round((drums / bars) * 10), role: 'drums', repairInstruction: 'refais la batterie' });
  }
  if (bass === 0) {
    faults.push({ criterion: 'basse-absente', score: 0, role: 'bass', repairInstruction: 'refais la basse' });
  }
  if (melody === 0) {
    faults.push({ criterion: 'melodie-absente', score: 0, role: 'melody', repairInstruction: 'nouvelle mélodie plus simple' });
  }
  if (total / bars > 90) {
    faults.push({ criterion: 'densite-excessive', score: 30, role: 'arranger', repairInstruction: 'plus simple, épure l’arrangement' });
  }
  // Angles morts fermés (mutants du harnais) : seuils durs seulement,
  // scores 45-54 = diagnostic sans réparation automatique sauf faute
  // franche (< 50) — un style épuré/microtonal ne doit pas être « réparé ».
  const notesOf = (roles: string[]) => project.tracks
    .filter((t) => roles.includes(t.role))
    .flatMap((t) => patterns.flatMap((pt) => pt.notes[t.id] ?? []));
  const melNotes = notesOf(['melody', 'counter', 'arp', 'lead']);
  if (melNotes.length >= 8 && new Set(melNotes.map((n) => n.pitch)).size <= 2) {
    faults.push({ criterion: 'melodie-monotone', score: 42, role: 'melody', repairInstruction: 'nouvelle mélodie plus simple' });
  }
  const snareHat = countByRole(['snare', 'clap']) + countByRole(['hat', 'openhat', 'shaker']);
  if (drums >= 8 && snareHat === 0) {
    faults.push({ criterion: 'batterie-incomplete', score: 44, role: 'drums', repairInstruction: 'refais la batterie' });
  }
  const pitched = notesOf(['melody', 'counter', 'arp', 'lead', 'bass', 'sub', '808', 'chords', 'pad'])
    .filter((n) => !n.cents); // microtonal monde : hors jugement tempéré
  if (pitched.length >= 24 && project.key) {
    const pcs = new Set((SCALES[project.key.scale] ?? []).map((i) => (project.key.root + i) % 12));
    const outside = pitched.filter((n) => !pcs.has(((n.pitch % 12) + 12) % 12)).length / pitched.length;
    if (outside > 0.42) {
      faults.push({ criterion: 'notes-hors-gamme', score: Math.round(55 - outside * 30), role: 'harmony', repairInstruction: 'refais la grille d’accords' });
    }
  }
  const allNotes = patterns.flatMap((pt) => Object.values(pt.notes).flat());
  if (allNotes.length >= 32 && new Set(allNotes.map((n) => Math.round(n.vel * 20))).size <= 1) {
    faults.push({ criterion: 'velocites-plates', score: 52, role: 'drums', repairInstruction: 'refais la batterie' });
  }
  if (project.crew?.structure === 'song' && project.sections.length >= 4 && used.size <= 1) {
    faults.push({ criterion: 'boucle-figee', score: 46, role: 'arranger', repairInstruction: 'fais-en un morceau complet avec une structure' });
  }
  const bassNotes = notesOf(['bass', 'sub', '808']);
  if (melNotes.length >= 8 && bassNotes.length >= 4) {
    const meanPitch = (ns: typeof melNotes) => ns.reduce((a, n) => a + n.pitch, 0) / ns.length;
    if (meanPitch(melNotes) <= meanPitch(bassNotes) + 2) {
      faults.push({ criterion: 'collision-registre', score: 52, role: 'sound', repairInstruction: 'change les sons, nouveaux timbres' });
    }
  }
  if (total > 0 && total / bars < 3) {
    faults.push({ criterion: 'densite-effondree', score: 48, role: 'arranger', repairInstruction: 'plus chargé, densifie l’arrangement' });
  }
  // Angles morts suite : section jouée vide (silence non demandé),
  // groove figé sur les temps, mélodie dispersée en sauts, arc plat
  // en morceau complet. Seuils durs, scores prudents (≥ 46 sauf vide).
  const sectionPatterns = project.sections
    .map((sec) => project.patterns.find((pt) => pt.id === sec.patternId))
    .filter((pt): pt is NonNullable<typeof pt> => !!pt);
  if (sectionPatterns.some((pt) =>
    Object.values(pt.notes).reduce((x, ns) => x + ns.length, 0) === 0)) {
    faults.push({ criterion: 'section-vide', score: 20, role: 'arranger', repairInstruction: 'fais-en un morceau complet avec une structure' });
  }
  if (allNotes.length >= 32
    && allNotes.every((n) => Math.abs(n.step % 4) < 0.01)) {
    faults.push({ criterion: 'groove-fige', score: 50, role: 'drums', repairInstruction: 'refais la batterie' });
  }
  if (melNotes.length >= 12) {
    const sorted = [...melNotes].sort((x, y) => x.step - y.step);
    const leaps = sorted.slice(1).map((n, i) => Math.abs(n.pitch - sorted[i]!.pitch));
    const meanLeap = leaps.reduce((x, v) => x + v, 0) / Math.max(1, leaps.length);
    if (meanLeap > 11) {
      faults.push({ criterion: 'melodie-dispersee', score: 52, role: 'melody', repairInstruction: 'nouvelle mélodie plus simple' });
    }
  }
  // Angles morts suite 3 (mutants mesurés aveugles avant) : backbeat
  // inversé, mélodie au rythme figé (harmonie en notes seules rejetée :
  // faux positifs jazz/libre mesurés, c'est un style). Scores
  // 52-54 = diagnostic dit, jamais de réparation automatique (< 50).
  const kickNotes = notesOf(['kick']);
  const backbeat = notesOf(['snare', 'clap']);
  const shareOn = (ns: typeof kickNotes, steps: number[]) => ns.length
    ? ns.filter((n) => steps.includes(((Math.round(n.step) % 16) + 16) % 16)).length / ns.length : 0;
  // Temps 1 porté par la snare pendant que le kick l'a déserté : rôles
  // inversés (mesuré : originaux snare@0 ≈ 3 %, mutant échange ≈ 38 %).
  if (kickNotes.length >= 8 && backbeat.length >= 8
    && shareOn(backbeat, [0]) >= 0.22 && shareOn(kickNotes, [0]) <= 0.1) {
    faults.push({ criterion: 'backbeat-inverse', score: 52, role: 'drums', repairInstruction: 'refais la batterie' });
  }
  const leadNotes = notesOf(['melody', 'lead']);
  if (leadNotes.length >= 12 && new Set(leadNotes.map((n) => n.pitch)).size >= 4) {
    const steps = [...new Set(leadNotes.map((n) => Math.round(n.step)))].sort((a, b) => a - b);
    const gaps = steps.slice(1).map((step, i) => step - steps[i]!);
    if (gaps.length >= 8 && new Set(gaps).size === 1) {
      faults.push({ criterion: 'melodie-rythme-fige', score: 54, role: 'melody', repairInstruction: 'nouvelle mélodie plus simple' });
    }
  }
  if (project.crew?.structure === 'song' && sectionPatterns.length >= 4) {
    const densities = sectionPatterns.map((pt) =>
      Object.values(pt.notes).reduce((x, ns) => x + ns.length, 0) / Math.max(1, pt.length / 16));
    const meanD = densities.reduce((x, v) => x + v, 0) / densities.length;
    if (meanD > 4 && Math.max(...densities) - Math.min(...densities) < meanD * 0.08) {
      faults.push({ criterion: 'arc-plat', score: 52, role: 'arranger', repairInstruction: 'fais-en un morceau complet avec une structure' });
    }
  }
  return faults;
}

/**
 * Auto-réflexion après mesure : compare prédiction et review réelle,
 * décide d'UNE réparation ciblée (faute la plus grave sous seuil dur)
 * ou dit pourquoi elle s'abstient. L'appelant garde la réparation
 * seulement si la review remesurée est meilleure (jamais d'aggravation
 * silencieuse, verrous restaurés par le pipeline existant).
 */
export function reflectOnTake(input: {
  predictedKeepProb: number;
  reviewScores: Record<string, number>;
  vetoActive: boolean;
}): { repair: ProjectDiagnosis['faults'][number] | null; lines: string[]; diagnosis: ProjectDiagnosis } {
  // Seuil réparation 65 (parité app, audit 2026-12-18) : groove
  // 54 / arrangement 55 livrés sans réparation au seuil dur 50.
  // Une réparation bornée, gardée seulement si remesure meilleure.
  const diagnosis = diagnoseReview(input.reviewScores, 70);
  const hard = diagnosis.faults.filter((f) => f.score < 65);
  const repair = hard[0] ?? null;
  const lines = [
    `Auto-réflexion : review moyenne ${diagnosis.reviewMean}/100, plus faible « ${diagnosis.weakest ?? '—'} »`
    + `${input.vetoActive ? ', veto borné actif (relance du producteur déjà faite)' : ''}`
    + ` ; prédiction de garde ${Math.round(input.predictedKeepProb * 100)} % en attente de ton verdict.`,
    repair
      ? `Faute mesurée « ${repair.criterion} » ${repair.score}/100 : réparation ciblée ${repair.role} (« ${repair.repairInstruction} »), gardée seulement si remesure meilleure.`
      : diagnosis.faults.length
        ? `Faiblesses sous 70 (${diagnosis.faults.map((f) => `${f.criterion} ${f.score}`).join(', ')}) mais aucune sous le seuil de réparation 65 : pas de retouche automatique, à ton oreille de trancher.`
        : 'Aucune faute mesurée sous les seuils : je ne retouche pas ce qui tient.',
  ];
  return { repair, lines, diagnosis };
}

/**
 * Garder une réparation ciblée seulement si la remesure la justifie :
 * review moyenne strictement meilleure, ou faute dure résolue sans
 * régression de la moyenne. Avant (session), une moyenne ÉGALE avec
 * les mêmes fautes gardait la réparation — churn sans bénéfice mesuré,
 * présenté comme une amélioration. Exclusion déclarée toujours
 * présente = jamais gardée.
 */
export function repairKeepDecision(input: {
  beforeMean: number;
  afterMean: number;
  beforeHardFaults: number;
  afterHardFaults: number;
  stillExcluded: boolean;
}): { keep: boolean; reason: string } {
  if (input.stillExcluded) {
    return { keep: false, reason: 'exclusion déclarée toujours présente après réparation' };
  }
  if (input.afterMean > input.beforeMean) {
    return { keep: true, reason: `review remesurée meilleure (${input.beforeMean} → ${input.afterMean}/100)` };
  }
  if (input.afterMean >= input.beforeMean && input.afterHardFaults < input.beforeHardFaults) {
    return {
      keep: true,
      reason: `faute(s) dure(s) résolue(s) (${input.beforeHardFaults} → ${input.afterHardFaults}) sans régression de review (${input.beforeMean} → ${input.afterMean}/100)`,
    };
  }
  return {
    keep: false,
    reason: `remesure non meilleure (${input.beforeMean} → ${input.afterMean}/100, fautes dures ${input.beforeHardFaults} → ${input.afterHardFaults})`,
  };
}
