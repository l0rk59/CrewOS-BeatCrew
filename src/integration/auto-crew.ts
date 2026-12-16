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
import type { Taste } from '../agents/taste';

/** État visible de la crew autonome (bannière accueil / Agents). */
export type AutoCrewStatus = 'idle' | 'working' | 'ready' | 'current' | 'off' | 'error';

export interface AutoCrewState {
  status: AutoCrewStatus;
  /** phrase claire affichée à Lorenzo */
  message: string;
  proposalName?: string;
  proposalGenre?: string;
  /** epoch ms de la dernière création automatique */
  at?: number;
}

export const AUTO_CREW_IDLE: AutoCrewState = {
  status: 'idle',
  message: 'Crew autonome active : à l’ouverture, les agents créent un morceau complet tout seuls. Tu n’as qu’à écouter.',
};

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
}

export function decideAutoCrew(ctx: AutoCrewContext): AutoCrewDecision {
  if (!ctx.enabled) return { action: 'skip', reason: 'Crew autonome en pause (réglage).' };
  if (ctx.autonomyLevel < 2) {
    return { action: 'skip', reason: 'Niveau d’autonomie Manuel/Suggestions : les agents attendent ta demande.' };
  }
  if (ctx.demo) return { action: 'skip', reason: 'Démo web : pas de création automatique.' };
  if (ctx.hasPendingProposal && !ctx.manualRequest) {
    return { action: 'show-pending', reason: 'Une proposition de la crew attend déjà ton écoute.' };
  }
  if (!ctx.manualRequest && ctx.lastRunAt > 0 && ctx.now - ctx.lastRunAt < AUTO_CREW_MIN_INTERVAL_MS) {
    return { action: 'skip', reason: 'La crew a déjà créé un morceau aujourd’hui.' };
  }
  return ctx.untouchedDefault
    ? { action: 'create-current', reason: 'Premier lancement : la crew crée ton premier morceau complet.' }
    : { action: 'create-proposal', reason: 'La crew crée une proposition sans toucher ton projet en cours.' };
}

/**
 * Rotation musique du monde pour les propositions autonomes : la crew ne
 * refait pas toujours le même style. Si Lorenzo a aimé un style plusieurs
 * fois, elle revient vers son goût un jour sur deux.
 */
export const AUTO_CREW_WORLD_ROTATION: Array<{ genre: string; mood: string; label: string }> = [
  { genre: 'afrobeats', mood: 'joyeux', label: 'Afrobeats solaire' },
  { genre: 'amapiano', mood: 'planant', label: 'Amapiano profond' },
  { genre: 'boombap', mood: 'mélancolique', label: 'Boom bap nocturne' },
  { genre: 'reggaeton', mood: 'énergique', label: 'Reggaeton / dembow' },
  { genre: 'house', mood: 'énergique', label: 'House dansante' },
  { genre: 'lofi', mood: 'chill', label: 'Lo-fi poussiéreux' },
  { genre: 'drill', mood: 'sombre', label: 'Drill sombre' },
  { genre: 'rnb', mood: 'romantique', label: 'R&B velours' },
  { genre: 'ukg', mood: 'énergique', label: 'UK garage' },
  { genre: 'trap', mood: 'sombre', label: 'Trap cinématique' },
];

/** Style le plus aimé par Lorenzo (≥ 2 « J’aime »), sinon null. */
export function favouriteGenre(taste: Taste): string | null {
  let best: string | null = null;
  let bestScore = 1;
  for (const [genre, g] of Object.entries(taste.genres)) {
    const score = g.likes - g.dislikes;
    if (g.likes >= 2 && score > bestScore) {
      best = genre;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Brief zéro-geste de la proposition autonome : morceau complet, sample
 * auto, aucun brief à écrire. Déterministe par jour (même proposition si
 * l'app rouvre le même jour avant création), goût appris respecté.
 */
export function chooseAutoBrief(taste: Taste, now: number): { brief: Brief; label: string } {
  const day = Math.floor(now / 86400000);
  const favourite = favouriteGenre(taste);
  const rotation = AUTO_CREW_WORLD_ROTATION[day % AUTO_CREW_WORLD_ROTATION.length]!;
  const useFavourite = favourite !== null && day % 2 === 0;
  const genre = useFavourite ? favourite : rotation.genre;
  const mood = useFavourite ? 'mélancolique' : rotation.mood;
  return {
    label: useFavourite ? 'dans ton style préféré' : rotation.label,
    brief: {
      genre,
      mood,
      structure: 'song',
      sampling: 'auto',
      energy: 0.65,
      complexity: 0.55,
      seed: day * 7919 + 17,
    },
  };
}
