// Crew autonome à l'ouverture — logique pure et testable.
//
// Demande de Lorenzo : les agents créent seuls, sans qu'il lance quoi que
// ce soit. Règles : activée par défaut (réglage `autoCrew` + niveau
// d'autonomie ≥ 2), travail uniquement app ouverte (à l'ouverture, jamais
// en arrière-plan ni boucle invisible), au plus une création automatique
// par jour, jamais d'écrasement du projet en cours (proposition séparée),
// jamais publier/dépenser/supprimer/partager. L'exécution réelle (moteurs
// locaux, effets auto, mix, mastering) vit dans state/session.ts.

import type { Brief } from '../agents/types';
import { freeBiasFor, type Taste } from '../agents/taste';
import { subgenreById } from '../agents/subgenres';
import { planFree } from '../agents/music/free';
import { KILL_SWITCH_MESSAGE } from './autonomy-source';

export { AUTO_CREW_IDLE, type AutoCrewState, type AutoCrewStatus } from './auto-crew-state';

/** Une création automatique par jour maximum (batterie, pas de spam). */
export const AUTO_CREW_MIN_INTERVAL_MS = 20 * 60 * 60 * 1000;

export type AutoCrewDecision =
  | { action: 'create-current'; reason: string }
  | { action: 'create-proposal'; reason: string }
  | { action: 'show-pending'; reason: string }
  | { action: 'skip'; reason: string };

export interface AutoCrewContext {
  /** réglage autoCrew (défaut true) */
  enabled: boolean;
  /** niveau d'autonomie 0..4 (défaut 2 Supervisé) */
  autonomyLevel: number;
  /** démo web : aucun travail automatique */
  demo: boolean;
  /** une proposition précédente attend encore écoute/garde/rejet */
  hasPendingProposal: boolean;
  /** dernière création automatique (epoch ms, 0 = jamais) */
  lastRunAt: number;
  now: number;
  /** projet par défaut intact, rien à écraser (premier lancement) */
  untouchedDefault: boolean;
  /** demande explicite de Lorenzo (bouton), ignore le rythme quotidien */
  manualRequest?: boolean;
  /** kill switch (source unique autonomy-source) : arrête tout, boot compris */
  killSwitch?: boolean;
  /** pause autonome (source unique autonomy-source) */
  paused?: boolean;
}

export function decideAutoCrew(ctx: AutoCrewContext): AutoCrewDecision {
  const skip = (reason: string): AutoCrewDecision => ({ action: 'skip', reason });
  if (ctx.killSwitch) return skip(KILL_SWITCH_MESSAGE);
  if (ctx.paused) return skip('Autonomie en pause : les agents attendent ta demande.');
  if (!ctx.enabled) return skip('Crew autonome en pause (réglage).');
  if (ctx.autonomyLevel < 2) {
    return skip('Niveau d’autonomie Manuel/Suggestions : les agents attendent ta demande.');
  }
  if (ctx.demo) return skip('Démo web : pas de création automatique.');
  if (ctx.hasPendingProposal && !ctx.manualRequest) {
    return { action: 'show-pending', reason: 'Une proposition de la crew attend déjà ton écoute.' };
  }
  // lastRunAt dans le futur (horloge reculée, donnée corrompue) :
  // sans garde, now-lastRunAt reste négatif et la crew autonome meurt
  // en silence avec un motif faux (« déjà créé aujourd'hui »).
  const lastRunSane = ctx.lastRunAt > 0 && ctx.lastRunAt <= ctx.now + AUTO_CREW_MIN_INTERVAL_MS
    ? ctx.lastRunAt : 0;
  if (!ctx.manualRequest && lastRunSane > 0 && ctx.now - lastRunSane < AUTO_CREW_MIN_INTERVAL_MS) {
    return skip('La crew a déjà créé un morceau aujourd’hui.');
  }
  return ctx.untouchedDefault
    ? { action: 'create-current', reason: 'Premier lancement : la crew crée ton premier morceau complet.' }
    : { action: 'create-proposal', reason: 'La crew crée une proposition sans toucher ton projet en cours.' };
}

/** Énergie/complexité tournantes, déterministes par jour. */
const ENERGY_ROTATION = [0.45, 0.65, 0.8, 0.55, 0.7, 0.4, 0.75, 0.6];
const COMPLEXITY_ROTATION = [0.4, 0.55, 0.7, 0.85, 0.5, 0.65, 0.35, 0.75];

/**
 * Brief zéro-geste de la proposition autonome : LIBRE PAR DÉFAUT
 * (décision Lorenzo 2026-12-17). Aucun genre imposé ni étiquette
 * affichée : le producteur tire le mélange du jour par graine
 * (grammaires internes, fusions, blueprints monde), pondéré par les
 * caractéristiques des morceaux gardés/jetés, exploration et rotation
 * bornées. Déterministe par jour : même proposition si l'app rouvre
 * le même jour avant création, label = étiquette descriptive du plan
 * exact qui sera joué. Le verrou de style de Lorenzo prime toujours.
 */
export function chooseAutoBrief(
  taste: Taste, now: number,
  styleLock?: { subgenre: string; intensity: number },
  variant = 0,
): { brief: Brief; label: string } {
  const day = Math.floor(now / 86400000);
  // Variante = numéro de tentative persisté (libre3) : avant, la
  // graine du jour seule faisait régénérer quasi le même morceau
  // après un Jeter + « Demander un morceau », et un échec
  // déterministe se répétait à l'identique au Réessayer. Même
  // (jour, variante) = même proposition ; tentative suivante =
  // autre graine et autre point de rotation énergie/complexité.
  const v = Math.max(0, Math.floor(variant) || 0);
  const seed = day * 7919 + 17 + v * 104729;
  const base = { structure: 'song' as const, sampling: 'auto' as const, seed };
  const lockedSub = styleLock ? subgenreById(styleLock.subgenre) : undefined;
  if (lockedSub && styleLock) {
    return {
      label: `${lockedSub.label} — ton verrou de style`,
      brief: {
        ...base, genre: lockedSub.genre, mood: lockedSub.mood,
        subgenre: lockedSub.id, subgenreIntensity: styleLock.intensity,
        styleLocked: true, energy: 0.6, complexity: 0.55,
      },
    };
  }
  const energy = ENERGY_ROTATION[(day + v) % 8]!;
  const complexity = COMPLEXITY_ROTATION[(day * 3 + v * 5) % 8]!;
  const bias = freeBiasFor(taste);
  const plan = planFree(seed, { energy, complexity, taste: bias?.free });
  return {
    label: plan.label,
    brief: {
      ...base, genre: '', mood: '', free: true, energy, complexity,
      ...(bias ? { taste: bias } : {}),
    },
  };
}
