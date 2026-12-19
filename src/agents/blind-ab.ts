// A/B aveugle intégré (point 1, validé Lorenzo 2026-12-17).
//
// Deux versions du même morceau, côtés mélangés par graine, présentées
// « Version 1 » / « Version 2 » sans nom, genre, lane, BPM ni score :
// Lorenzo écoute, choisit à l'oreille, et seulement après le choix
// l'identité est révélée. Le choix apprend aux agents en COMPARATIF
// pur (cerveau4) : préférences par paire mesurées sur les features des
// deux candidates (énergie, complexité, densité, swing, BPM), qui
// penchent les prochaines générations via biasFor/freeBiasFor. Avant,
// il écrivait aussi un verdict garder/jeter absolu gagnant/perdant :
// choisir une version ne veut pas dire jeter l'autre, un garder
// explicite du champion était retourné en jeté, et le récap comptait
// des gardés/jetés jamais dits. Un choix par paire identifie une
// différence, pas un niveau absolu (Bradley-Terry, voir doc cerveau).

import type { Project } from '../core/types';
import { clamp } from '../core/theory';
import { candidateFeatures, tasteVerdictKey, type Taste } from './taste';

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
  /** même paire déjà tranchée dans le même sens : rien recompté */
  alreadyCounted?: boolean;
}

const signStep = (delta: number, threshold: number): number =>
  Math.abs(delta) < threshold ? 0 : Math.sign(delta) * Math.min(1, Math.abs(delta) / (threshold * 4));

/**
 * Apprend du choix aveugle : préférences par paire bornées (±6, comme
 * les autres scores de goût), AUCUN verdict garder/jeter absolu.
 * Idempotent par paire de versions (clé stable dérivée de l'événement,
 * pas de l'instant de traitement) : re-choisir la même gagnante ne
 * recompte rien ; changer d'avis sur la même paire défait les pas
 * appliqués puis applique les nouveaux, sans gonfler le compteur de
 * duels. Un delta trop faible sur une dimension n'apprend rien dessus.
 */
export function learnBlindChoice(taste: Taste, battle: BlindBattle, winnerIndex: 0 | 1): BlindLearning {
  const winner = battle.sides[winnerIndex].project;
  const loser = battle.sides[1 - winnerIndex].project;
  const pairKey = [tasteVerdictKey(winner), tasteVerdictKey(loser)].sort().join('|');
  const winnerKey = tasteVerdictKey(winner);
  const previous = taste.blind?.duels?.[pairKey];
  if (previous?.winner === winnerKey) {
    return {
      taste, alreadyCounted: true,
      learned: [`Choix aveugle déjà compté pour cette paire : ${revealSide(battle.sides[winnerIndex])} reste la préférée, rien n’est compté deux fois.`],
    };
  }
  const wf = candidateFeatures(winner);
  const lf = candidateFeatures(loser);
  const blind = { ...(taste.blind ?? { battles: 0, energy: 0, complexity: 0, density: 0, swing: 0, bpm: 0 }) };
  // Changement d'avis sur la même paire : défaire l'ancien pas d'abord.
  if (previous) {
    for (const [dim, step] of Object.entries(previous.steps)) {
      const key = dim as 'energy' | 'complexity' | 'density' | 'swing' | 'bpm';
      blind[key] = clamp(Math.round((blind[key] - step) * 100) / 100, -6, 6);
    }
  } else {
    blind.battles = Math.min(100000, blind.battles + 1);
  }
  const learned: string[] = [
    `Choix aveugle enregistré : ${revealSide(battle.sides[winnerIndex])} préférée à l’autre version à l’oreille (comparatif : l’autre n’est pas jetée pour autant).`,
  ];
  const dims: Array<[keyof typeof blind, number, number, string, string]> = [
    ['energy', wf.energy - lf.energy, 0.04, 'plus énergique', 'plus calme'],
    ['complexity', wf.complexity - lf.complexity, 0.04, 'plus chargée', 'plus simple'],
    ['density', (wf.density - lf.density) / 40, 0.04, 'plus dense', 'plus aérée'],
    ['swing', (wf.swing - lf.swing) / 25, 0.04, 'plus swinguée', 'plus droite'],
    ['bpm', (wf.bpm - lf.bpm) / 60, 0.04, 'plus rapide', 'plus lente'],
  ];
  const steps: Record<string, number> = {};
  for (const [key, delta, threshold, up, down] of dims) {
    const step = signStep(delta, threshold);
    if (!step || key === 'battles' || key === 'duels') continue;
    steps[key] = step;
    blind[key] = clamp(Math.round(((blind[key] as number) + step) * 100) / 100, -6, 6);
    learned.push(`Ton oreille a choisi la version ${delta > 0 ? up : down} : les agents pencheront ${delta > 0 ? up : down} sur ce style.`);
  }
  // Re-trancher une paire = duel récent (inf15) : clé déplacée en fin
  // de journal, sinon le plafond de 32 évictiait le duel tout frais.
  const duels = { ...(blind.duels ?? {}) };
  delete duels[pairKey];
  duels[pairKey] = { winner: winnerKey, steps, at: Math.max(battle.createdAt, previous?.at ?? 0) };
  const duelKeys = Object.keys(duels);
  for (const stale of duelKeys.slice(0, Math.max(0, duelKeys.length - 32))) delete duels[stale];
  // Saturation + changement d'avis (inf15, même cause que le goût) :
  // scores plafonnés ±6 à l'application, défaire un pas saturé
  // dérivait. Journal complet (compteur = duels conservés) : scores
  // recalculés depuis les pas du journal, somme brute puis plafond.
  if (blind.battles === Object.keys(duels).length) {
    for (const dim of ['energy', 'complexity', 'density', 'swing', 'bpm'] as const) {
      const sum = Object.values(duels).reduce((a, d) => a + (d.steps[dim] ?? 0), 0);
      blind[dim] = clamp(Math.round(sum * 100) / 100, -6, 6);
    }
  }
  return { taste: { ...taste, blind: { ...blind, duels } }, learned };
}
