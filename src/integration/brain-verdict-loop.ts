// Boucle verdicts réels bout en bout (lot cerveau6) : cohérence entre
// les deux stocks qui apprennent de Lorenzo — le journal de goût
// (agents/taste.ts, clé par VERSION `id@updatedAt`) et la mémoire
// épisodique du cerveau (brain-memory.ts, un épisode jugé par projet,
// résolution de la prédiction annoncée).
//
// Pourquoi un audit : les deux stocks sont sauvegardés séparément en
// localStorage. Un quota plein entre les deux écritures, une
// restauration partielle ou un « oublie le dernier » côté cerveau
// laissent un verdict dans un stock et pas l'autre — le récap
// racontait alors deux histoires. Ici : audit fidèle (comptes des
// deux côtés, divergences nommées) + réparation automatique bornée
// du cerveau depuis le journal de goût (la source datée la plus
// récente gagne, comme la fusion de sauvegarde cerveau5 ; aucun
// verdict, aucune prédiction, aucun trait inventés : tout vient du
// journal réel). L'inverse (réécrire le goût depuis le cerveau)
// n'est pas fait : les scores par genre/lane/preset du goût ne se
// reconstruisent pas honnêtement depuis un épisode — ces cas sont
// comptés et dits, pas maquillés.
//
// Divergence normale et expliquée : plusieurs versions jugées du même
// projet = plusieurs entrées du journal de goût, un seul épisode
// cerveau (le verdict le plus récent, celui qui résout la prédiction
// annoncée). Ce n'est pas une erreur, c'est compté à part.

import type { Taste, TasteVerdict } from '../agents/taste';
import {
  isForgottenVerdict, resolveOutcome, type BrainMemoryState, type EpisodeFeatures,
} from './brain-memory';

export interface VerdictCoherence {
  /** entrées du journal de goût (par version de projet) */
  tasteVerdicts: number;
  /** projets distincts jugés côté goût */
  tasteProjects: number;
  /** épisodes jugés conservés côté cerveau */
  brainJudged: number;
  /** projets où le verdict le plus récent des deux stocks concorde */
  matched: number;
  /** projets jugés au goût sans épisode cerveau jugé (réparable) */
  tasteOnly: string[];
  /** projets volontairement oubliés côté cerveau (inf15) : ni
   * réparables ni divergences, l'oubli de Lorenzo est respecté */
  forgotten: string[];
  /** projets jugés au cerveau sans entrée au journal de goût
   * (plafonds de journal, oublis : dit, pas réécrit) */
  brainOnly: string[];
  /** projets où le verdict le plus récent diverge entre stocks */
  conflicts: Array<{ projectId: string; tasteLiked: boolean; brainLiked: boolean; tasteAt: number; brainAt: number }>;
  /** projets jugés en plusieurs versions côté goût (expliqué, pas une erreur) */
  multiVersionProjects: number;
}

const projectIdOfKey = (key: string): string => {
  const at = key.lastIndexOf('@');
  return at > 0 ? key.slice(0, at) : key;
};

/** Version jugée portée par la clé `id@updatedAt` (undefined si absente). */
const versionOfKey = (key: string): number | undefined => {
  const at = key.lastIndexOf('@');
  const v = at > 0 ? Number(key.slice(at + 1)) : NaN;
  return Number.isFinite(v) && v > 0 ? v : undefined;
};

/** Dernier verdict de goût par projet (daté le plus récent ; sans date = ordre du journal). */
function latestTasteByProject(taste: Taste): Map<string, { key: string; verdict: TasteVerdict }> {
  const byProject = new Map<string, { key: string; verdict: TasteVerdict }>();
  for (const [key, verdict] of Object.entries(taste.verdicts ?? {})) {
    const projectId = projectIdOfKey(key);
    const existing = byProject.get(projectId);
    if (!existing || (verdict.at ?? 0) >= (existing.verdict.at ?? 0)) {
      byProject.set(projectId, { key, verdict });
    }
  }
  return byProject;
}

export function auditVerdictCoherence(taste: Taste, memory: BrainMemoryState): VerdictCoherence {
  const tasteByProject = latestTasteByProject(taste);
  const versionsPerProject = new Map<string, number>();
  for (const key of Object.keys(taste.verdicts ?? {})) {
    const projectId = projectIdOfKey(key);
    versionsPerProject.set(projectId, (versionsPerProject.get(projectId) ?? 0) + 1);
  }
  const brainByProject = new Map<string, { liked: boolean; at: number }>();
  let brainJudged = 0;
  for (const e of memory.episodes) {
    if (e.outcome?.liked === undefined) continue;
    brainJudged += 1;
    if (!e.projectId) continue;
    const existing = brainByProject.get(e.projectId);
    if (!existing || e.outcome.at >= existing.at) {
      brainByProject.set(e.projectId, { liked: e.outcome.liked, at: e.outcome.at });
    }
  }
  const tasteOnly: string[] = [];
  const forgotten: string[] = [];
  const conflicts: VerdictCoherence['conflicts'] = [];
  let matched = 0;
  for (const [projectId, { verdict }] of tasteByProject) {
    const brain = brainByProject.get(projectId);
    if (!brain) {
      // Oubli explicite (inf15) : ne pas « réparer » ce que Lorenzo
      // a demandé d'oublier. Un verdict plus récent que l'oubli
      // retombe en tasteOnly réparable normal.
      if (isForgottenVerdict(memory, projectId, verdict.at ?? 0)) forgotten.push(projectId);
      else tasteOnly.push(projectId);
      continue;
    }
    if (brain.liked === verdict.liked) matched += 1;
    else {
      conflicts.push({
        projectId, tasteLiked: verdict.liked, brainLiked: brain.liked,
        tasteAt: verdict.at ?? 0, brainAt: brain.at,
      });
    }
  }
  const brainOnly = [...brainByProject.keys()].filter((id) => !tasteByProject.has(id));
  return {
    tasteVerdicts: Object.keys(taste.verdicts ?? {}).length,
    tasteProjects: tasteByProject.size,
    brainJudged, matched, tasteOnly, forgotten, brainOnly, conflicts,
    multiVersionProjects: [...versionsPerProject.values()].filter((n) => n > 1).length,
  };
}

/** Traits d'épisode depuis le journal de goût : mesurés au verdict, rien d'inventé. */
function featuresOfVerdict(v: TasteVerdict): EpisodeFeatures {
  return {
    genre: v.genre,
    ...(v.mood ? { mood: v.mood } : {}),
    bpm: v.bpm,
    ...(v.features ? {
      energy: v.features.energy, complexity: v.features.complexity,
      density: v.features.density, structure: v.features.structure,
    } : {}),
    ...(v.freeSources?.length ? { sources: v.freeSources } : {}),
  };
}

export interface VerdictRepairReport {
  /** épisodes cerveau créés depuis le journal de goût */
  backfilled: number;
  /** conflits tranchés au verdict de goût le plus récent daté */
  conflictsResolved: number;
  /** conflits non tranchés (cerveau plus récent ou dates absentes) : dits */
  conflictsKept: number;
}

/**
 * Répare le cerveau depuis le journal de goût, idempotent :
 * - projet jugé au goût sans épisode cerveau → épisode verdict créé
 *   (sans prédiction inventée, traits du journal, date du journal ;
 *   date absente = 0, dite « date inconnue » au récap, poids récence ~0) ;
 * - conflit de polarité → le verdict de goût gagne seulement s'il est
 *   daté ET plus récent que l'épisode cerveau (même règle LWW datée
 *   que la fusion de sauvegarde) ; sinon le cerveau est conservé et
 *   le conflit compté.
 * Rejouer la réparation ne change rien la seconde fois.
 */
export function repairBrainFromTaste(
  memory: BrainMemoryState, taste: Taste,
): { state: BrainMemoryState; report: VerdictRepairReport } {
  const audit = auditVerdictCoherence(taste, memory);
  const tasteByProject = latestTasteByProject(taste);
  let state = memory;
  const report: VerdictRepairReport = { backfilled: 0, conflictsResolved: 0, conflictsKept: 0 };
  for (const projectId of audit.tasteOnly) {
    const { key, verdict } = tasteByProject.get(projectId)!;
    state = resolveOutcome(state, {
      projectId, liked: verdict.liked, at: verdict.at ?? 0,
      // Version jugée depuis la clé du journal : ne jamais résoudre la
      // décision d'une version plus récente que le verdict récupéré.
      versionAt: versionOfKey(key),
      decision: 'Verdict récupéré du journal de goût (mémoire cerveau réparée, aucune prédiction inventée)',
      features: featuresOfVerdict(verdict),
    });
    report.backfilled += 1;
  }
  for (const conflict of audit.conflicts) {
    if (conflict.tasteAt > 0 && conflict.tasteAt > conflict.brainAt) {
      const { key, verdict } = tasteByProject.get(conflict.projectId)!;
      state = resolveOutcome(state, {
        projectId: conflict.projectId, liked: verdict.liked, at: verdict.at!,
        versionAt: versionOfKey(key),
        decision: 'Verdict le plus récent du journal de goût (conflit tranché au daté)',
        features: featuresOfVerdict(verdict),
      });
      report.conflictsResolved += 1;
    } else {
      report.conflictsKept += 1;
    }
  }
  return { state, report };
}

/** Ligne de récap fidèle : seulement quand il y a quelque chose à dire. */
export function verdictCoherenceLine(audit: VerdictCoherence): string | null {
  const parts: string[] = [];
  if (audit.tasteOnly.length) {
    parts.push(`${audit.tasteOnly.length} verdict(s) au journal de goût sans épisode cerveau (réparation automatique au prochain démarrage)`);
  }
  if (audit.forgotten.length) {
    parts.push(`${audit.forgotten.length} verdict(s) volontairement oublié(s) côté cerveau (non réinjecté(s), goût conservé)`);
  }
  // Cerveau-seul (inf15) : compté dans l'audit mais jamais dit au
  // récap avant — les scores de goût ne se reconstruisent pas depuis
  // un épisode, c'est dit au lieu d'être maquillé.
  if (audit.brainOnly.length) {
    parts.push(`${audit.brainOnly.length} verdict(s) côté cerveau sans entrée au journal de goût (plafond ou oubli côté goût, non réécrit)`);
  }
  if (audit.conflicts.length) {
    parts.push(`${audit.conflicts.length} conflit(s) de verdict goût/cerveau (le plus récent daté gagne)`);
  }
  if (!parts.length) return null;
  return `Cohérence des verdicts : ${parts.join(' ; ')} — goût ${audit.tasteVerdicts} entrée(s) journal (${audit.tasteProjects} projet(s)), cerveau ${audit.brainJudged} épisode(s) jugé(s).`;
}
