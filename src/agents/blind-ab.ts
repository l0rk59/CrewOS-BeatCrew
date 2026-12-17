// A/B aveugle intégré (point 1, validé Lorenzo 2026-12-17).
//
// Deux versions du même morceau, côtés mélangés par graine, présentées
// « Version 1 » / « Version 2 » sans nom, genre, lane, BPM ni score :
// Lorenzo écoute, choisit à l'oreille, et seulement après le choix
// l'identité est révélée. Le choix apprend aux agents de deux façons
// réelles : verdict gagnant/perdant dans le Taste existant (lanes,
// presets, tempo, bandit) + préférences par paire mesurées sur les
// features des deux candidates (énergie, complexité, densité, swing,
// BPM), qui penchent les prochaines générations via biasFor.

import type { Project } from '../core/types';
import { clamp } from '../core/theory';
import { candidateFeatures, recordFeedback, type Taste } from './taste';

export interface BlindSide {
  /** seul libellé visible avant le choix */
  label: 'Version 1' | 'Version 2';
  project: Project;
}

export interface BlindBattle {
  id: string;
  createdAt: number;
  seed: number;
  sides: [BlindSide, BlindSide];
  /** pattern d'écoute commun (boucle principale des deux versions) */
  excerptPatternId: string;
}

/** Vue publique d'un côté : aucune métadonnée identifiante, par construction. */
export function blindSideView(side: BlindSide): { label: string } {
  return { label: side.label };
}

/** Pattern d'écoute : hook/drop si présent, sinon le plus fourni en notes. */
export function excerptPatternOf(p: Project): string {
  const hook = p.patterns.find((pt) => pt.part === 'hook' || pt.part === 'drop');
  if (hook) return hook.id;
  let best = p.patterns[0];
  let bestCount = -1;
  for (const pt of p.patterns) {
    const count = Object.values(pt.notes).reduce((a, ns) => a + ns.length, 0);
    if (count > bestCount) { best = pt; bestCount = count; }
  }
  return best?.id ?? '';
}

function hashSeed(seed: number): number {
  let h = (seed >>> 0) || 1;
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Crée le duel : ordre des côtés décidé par la graine (reproductible en
 * test, imprévisible à l'écran), refus si les deux versions sont la
 * même (id + updatedAt identiques : rien à apprendre d'un choix forcé).
 */
export function createBlindBattle(a: Project, b: Project, seed: number): BlindBattle {
  if (a.id === b.id && a.updatedAt === b.updatedAt) {
    throw new Error('A/B aveugle impossible : les deux versions sont identiques.');
  }
  const swapped = hashSeed(seed) % 2 === 1;
  const [first, second] = swapped ? [b, a] : [a, b];
  return {
    id: `blind_${hashSeed(seed ^ 0x9e3779b9).toString(36)}`,
    createdAt: Date.now(),
    seed,
    sides: [
      { label: 'Version 1', project: first },
      { label: 'Version 2', project: second },
    ],
    excerptPatternId: excerptPatternOf(first),
  };
}

/** Identité révélée APRÈS le choix seulement. */
export function revealSide(side: BlindSide): string {
  const p = side.project;
  const lane = p.crew?.vision?.lane;
  const score = p.crew?.tournament?.winnerGlobal ?? p.crew?.review?.global;
  return [
    `« ${p.name} »`,
    p.genre ?? 'style libre',
    lane ? `direction ${lane}` : null,
    `${Math.round(p.bpm)} BPM`,
    typeof score === 'number' ? `score agents ${Math.round(score)}/100` : null,
  ].filter(Boolean).join(' · ');
}

export interface BlindLearning {
  taste: Taste;
  /** résumé FR de ce qui a été appris, faits mesurés seulement */
  learned: string[];
}

const signStep = (delta: number, threshold: number): number =>
  Math.abs(delta) < threshold ? 0 : Math.sign(delta) * Math.min(1, Math.abs(delta) / (threshold * 4));

/**
 * Apprend du choix aveugle : verdicts gagnant/perdant + préférences par
 * paire bornées (±6, comme les autres scores de goût). Un delta trop
 * faible sur une dimension n'apprend rien sur cette dimension.
 */
export function learnBlindChoice(taste: Taste, battle: BlindBattle, winnerIndex: 0 | 1): BlindLearning {
  const winner = battle.sides[winnerIndex].project;
  const loser = battle.sides[1 - winnerIndex].project;
  let next = recordFeedback(taste, winner, true);
  next = recordFeedback(next, loser, false);
  const wf = candidateFeatures(winner);
  const lf = candidateFeatures(loser);
  const blind = { ...(next.blind ?? { battles: 0, energy: 0, complexity: 0, density: 0, swing: 0, bpm: 0 }) };
  blind.battles = Math.min(100000, blind.battles + 1);
  const learned: string[] = [
    `Verdict aveugle enregistré : ${revealSide(battle.sides[winnerIndex])} gardée, l'autre écartée.`,
  ];
  const dims: Array<[keyof typeof blind, number, number, string, string]> = [
    ['energy', wf.energy - lf.energy, 0.04, 'plus énergique', 'plus calme'],
    ['complexity', wf.complexity - lf.complexity, 0.04, 'plus chargée', 'plus simple'],
    ['density', (wf.density - lf.density) / 40, 0.04, 'plus dense', 'plus aérée'],
    ['swing', (wf.swing - lf.swing) / 25, 0.04, 'plus swinguée', 'plus droite'],
    ['bpm', (wf.bpm - lf.bpm) / 60, 0.04, 'plus rapide', 'plus lente'],
  ];
  for (const [key, delta, threshold, up, down] of dims) {
    const step = signStep(delta, threshold);
    if (!step || key === 'battles') continue;
    blind[key] = clamp(Math.round(((blind[key] as number) + step) * 100) / 100, -6, 6);
    learned.push(`Ton oreille a choisi la version ${delta > 0 ? up : down} : les agents pencheront ${delta > 0 ? up : down} sur ce style.`);
  }
  return { taste: { ...next, blind }, learned };
}
