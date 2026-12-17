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
import { favouriteMood, favouriteSubgenre, moodTasteScore, subgenreTasteScore, topAffinityGenre, type Taste } from '../agents/taste';
import { SUBGENRES, subgenreById, subgenreFor } from '../agents/subgenres';
import { GENRES, GENRE_IDS } from '../agents/genres';
import { WORLD_BLUEPRINTS_DEEP } from '../crewos/core/worldMusic';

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
  if (ctx.killSwitch) return { action: 'skip', reason: 'Kill switch actif : toute autonomie est arrêtée, y compris la crew à l’ouverture.' };
  if (ctx.paused) return { action: 'skip', reason: 'Autonomie en pause : les agents attendent ta demande.' };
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
 * Rotation musique du monde des propositions autonomes (vague 2) :
 * les 15 genres ET les 16 blueprints profonds alternent jour après
 * jour (31 emplacements), plus un emplacement « ton goût » quand un
 * style préféré ou une affinité du pont Spotify/CrewOS existe (32).
 * Avant : 10 genres seulement, aucun blueprint, énergie/complexité
 * figées, ambiance « mélancolique » imposée les jours de favori.
 */
export interface AutoCrewSlot {
  kind: 'genre' | 'blueprint' | 'taste';
  genre: string;
  worldBlueprintId?: string;
  label: string;
}

const genreName = (id: string): string => GENRES.find((g) => g.id === id)?.name ?? id;

/** Emplacements de rotation hors goût : genre, blueprint, genre… (31). */
export function autoCrewRotation(): AutoCrewSlot[] {
  const slots: AutoCrewSlot[] = [];
  for (let i = 0; i < Math.max(GENRE_IDS.length, WORLD_BLUEPRINTS_DEEP.length); i++) {
    if (i < GENRE_IDS.length) {
      const genre = GENRE_IDS[i]!;
      slots.push({ kind: 'genre', genre, label: genreName(genre) });
    }
    if (i < WORLD_BLUEPRINTS_DEEP.length) {
      const bp = WORLD_BLUEPRINTS_DEEP[i]!;
      // Genre de base tournant (pas toujours le hip-hop sous le monde).
      const genre = GENRE_IDS[(i * 7 + 3) % GENRE_IDS.length]!;
      slots.push({
        kind: 'blueprint', genre, worldBlueprintId: bp.id,
        label: `${bp.name} (${bp.culture})`,
      });
    }
  }
  return slots;
}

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
 * Choix « ton goût » : verdicts d'abord (style aimé), sinon affinité
 * maximale du pont Spotify/CrewOS (learning.taste / seed). Un seul
 * système effectif, provenance lisible dans le label.
 */
export function tasteChoiceGenre(taste: Taste): { genre: string; source: string } | null {
  const favourite = favouriteGenre(taste);
  if (favourite) return { genre: favourite, source: 'ton style préféré (tes « J’aime »)' };
  const affinity = topAffinityGenre(taste, GENRE_IDS);
  if (affinity) {
    return { genre: affinity, source: `ton goût Spotify/CrewOS (${taste.affinitySource ?? 'pont goût'})` };
  }
  return null;
}

/** Énergie/complexité tournantes, déterministes par jour. */
const ENERGY_ROTATION = [0.45, 0.65, 0.8, 0.55, 0.7, 0.4, 0.75, 0.6];
const COMPLEXITY_ROTATION = [0.4, 0.55, 0.7, 0.85, 0.5, 0.65, 0.35, 0.75];

/**
 * Brief zéro-geste de la proposition autonome : morceau complet, sample
 * auto, aucun brief à écrire. Déterministe par jour (même proposition si
 * l'app rouvre le même jour avant création). Ambiance apprise du style
 * quand elle existe, sinon rotation des ambiances du genre — jamais
 * « mélancolique » imposée. Énergie bornée à la plage du blueprint.
 */
export function chooseAutoBrief(
  taste: Taste, now: number,
  styleLock?: { subgenre: string; intensity: number },
): { brief: Brief; label: string } {
  const day0 = Math.floor(now / 86400000);
  // Verrou de Lorenzo : son sous-genre, tous les jours, sans discussion
  // (ni rotation musique du monde, ni goût ne passent devant).
  const lockedSub = styleLock ? subgenreById(styleLock.subgenre) : undefined;
  if (lockedSub && styleLock) {
    return {
      label: `${lockedSub.label} — ton verrou de style`,
      brief: {
        genre: lockedSub.genre,
        mood: lockedSub.mood,
        subgenre: lockedSub.id,
        subgenreIntensity: styleLock.intensity,
        styleLocked: true,
        structure: 'song',
        sampling: 'auto',
        energy: 0.6,
        complexity: 0.55,
        seed: day0 * 7919 + 17,
      },
    };
  }
  const day = Math.floor(now / 86400000);
  const rotation = autoCrewRotation();
  const choice = tasteChoiceGenre(taste);
  const period = rotation.length + (choice ? 1 : 0);
  const slotIndex = ((day % period) + period) % period;
  const slot: AutoCrewSlot = choice && slotIndex === rotation.length
    ? { kind: 'taste', genre: choice.genre, label: `${genreName(choice.genre)} — ${choice.source}` }
    : rotation[slotIndex]!;
  const profile = GENRES.find((g) => g.id === slot.genre);
  const moods = profile?.moods ?? ['sombre'];
  // Goût exploité dans les deux sens (inf3) : une ambiance rejetée
  // (score ≤ -2) n'est plus reproposée en rotation ; on avance dans la
  // rotation jusqu'à une ambiance non rejetée (repli : la première).
  const rotatedMood = (() => {
    for (let k = 0; k < moods.length; k++) {
      const candidate = moods[(((day + k) % moods.length) + moods.length) % moods.length]!;
      if (moodTasteScore(taste, slot.genre, candidate) > -2) return candidate;
    }
    return moods[0]!;
  })();
  const mood = favouriteMood(taste, slot.genre) ?? rotatedMood;
  // Emplacement « ton goût » : si un sous-genre est appris (verdicts),
  // c'est lui qui joue — grammaire comprise, pas juste le genre.
  // inf3 : sur un emplacement genre aussi, si le sous-genre favori
  // appartient au genre du jour, il joue (le genre de rotation reste,
  // seule la couleur suit l'oreille) au lieu d'attendre l'emplacement
  // goût 1 jour sur 32. Un sous-genre rejeté (≤ -2) est remplacé par
  // le neutre du même genre (ou genre pur), dit dans le label.
  const fav = subgenreById(favouriteSubgenre(taste)?.id);
  const favSub = slot.kind === 'taste'
    ? fav
    : (fav && fav.genre === slot.genre ? fav : undefined);
  let slotSub = favSub ?? subgenreFor(slot.genre, mood);
  let avoidedSub: string | null = null;
  if (!favSub && slotSub && subgenreTasteScore(taste, slotSub.id) <= -2) {
    // Neutre du MÊME genre seulement : appliquer la grammaire d'un
    // autre genre au profil du jour serait un mensonge de label.
    // Sans neutre compatible, on retire le sous-genre (genre pur).
    const neutral = SUBGENRES.find((x) => x.genre === slot.genre && x.mood === 'neutre'
      && subgenreTasteScore(taste, x.id) > -2);
    avoidedSub = slotSub.label;
    slotSub = neutral && neutral.id !== slotSub.id ? neutral : undefined;
  }
  let energy = ENERGY_ROTATION[((day % ENERGY_ROTATION.length) + ENERGY_ROTATION.length) % ENERGY_ROTATION.length]!;
  const complexity = COMPLEXITY_ROTATION[(((day * 3) % COMPLEXITY_ROTATION.length) + COMPLEXITY_ROTATION.length) % COMPLEXITY_ROTATION.length]!;
  const blueprint = slot.worldBlueprintId
    ? WORLD_BLUEPRINTS_DEEP.find((b) => b.id === slot.worldBlueprintId)
    : undefined;
  if (blueprint) {
    energy = Math.round(Math.max(blueprint.energy[0], Math.min(blueprint.energy[1], energy)) * 100) / 100;
  }
  return {
    label: favSub
      ? `${favSub.label} — ton sous-genre préféré (tes « J’aime »)`
      : avoidedSub
        ? `${slot.label} — ${avoidedSub} évité (tu l’as rejeté), couleur neutre ou genre pur à la place`
        : slot.label,
    brief: {
      genre: favSub?.genre ?? slot.genre,
      mood: favSub?.mood ?? (avoidedSub && slotSub ? slotSub.mood : mood),
      ...(slotSub ? { subgenre: slotSub.id, subgenreIntensity: 0.7 } : {}),
      structure: 'song',
      sampling: 'auto',
      energy,
      complexity,
      seed: day * 7919 + 17,
      ...(slot.worldBlueprintId
        ? { worldBlueprintId: slot.worldBlueprintId, worldDeep: true }
        : {}),
    },
  };
}
