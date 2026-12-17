// Radio personnelle (point 5) — logique pure et testable.
//
// Lorenzo choisit une humeur (1 tap), la crew enchaîne les morceaux
// toute seule en LIBRE piloté par cette humeur : aucun genre imposé,
// le mélange de grammaires est tiré par graine et pondéré par les
// caractéristiques des morceaux gardés/jetés, rotation bornée sur les
// sources récentes. Produit par le vrai pipeline (state/session.ts),
// pré-généré pendant l'écoute du morceau courant. « Garder au
// passage » = verdict positif appris + projet conservé dans Mes
// projets, sans interrompre le flux.

import type { Brief } from '../agents/types';
import { freeBiasFor, type Taste } from '../agents/taste';
import { MOODS } from '../agents/genres';
import { planFree } from '../agents/music/free';

export interface RadioMoodProfile {
  mood: string;
  label: string;
  energy: number;
  complexity: number;
}

/** Énergie/complexité de départ par humeur (le goût-caractéristiques ajuste ensuite). */
const MOOD_PROFILES: Record<string, [number, number]> = {
  sombre: [0.55, 0.6], 'mélancolique': [0.4, 0.55], 'énergique': [0.85, 0.6],
  chill: [0.35, 0.45], joyeux: [0.7, 0.5], 'épique': [0.8, 0.75],
  planant: [0.45, 0.65], agressif: [0.9, 0.65], romantique: [0.45, 0.6],
};

export const RADIO_MOODS: RadioMoodProfile[] = MOODS.map((m) => ({
  mood: m.id, label: m.label,
  energy: MOOD_PROFILES[m.id]?.[0] ?? 0.55,
  complexity: MOOD_PROFILES[m.id]?.[1] ?? 0.55,
}));

export function radioMoodProfile(mood: string): RadioMoodProfile {
  return RADIO_MOODS.find((m) => m.mood === mood) ?? RADIO_MOODS[0]!;
}

export interface RadioChoice {
  brief: Brief;
  /** étiquette descriptive du mélange libre, sans nom de genre */
  reason: string;
}

/**
 * Prochain brief de la radio : libre piloté par l'humeur choisie.
 * Déterministe à (humeur, goût, sources récentes, index) donnés ;
 * les sources des derniers morceaux sont pénalisées (rotation
 * bornée), graine distincte par morceau.
 */
export function nextRadioBrief(opts: {
  mood: string;
  taste: Taste;
  /** sources des derniers morceaux de la session radio (plus récent d'abord) */
  recentGenres?: string[];
  /** numéro du morceau dans la session (0 = premier) */
  index: number;
  seedBase?: number;
}): RadioChoice {
  const profile = radioMoodProfile(opts.mood);
  // Variation douce d'énergie dans la session : la radio respire au lieu
  // d'enchaîner des morceaux au même niveau.
  const wave = [0, 0.08, -0.06, 0.12, -0.1][Math.abs(opts.index) % 5]!;
  const energy = Math.round(Math.max(0.15, Math.min(0.95, profile.energy + wave)) * 100) / 100;
  const seed = (opts.seedBase ?? 1) * 100003 + Math.abs(opts.index) * 7919 + 17;
  const bias = freeBiasFor(opts.taste);
  const avoid = [...new Set([...(opts.recentGenres ?? []).slice(0, 6), ...(bias?.free?.avoid ?? [])])];
  const taste = bias
    ? { ...bias, free: { ...bias.free, avoid } }
    : { lanes: {}, presets: {}, free: { avoid } };
  const plan = planFree(seed, {
    mood: profile.mood, energy, complexity: profile.complexity, taste: taste.free,
  });
  return {
    reason: plan.label,
    brief: {
      genre: '',
      mood: profile.mood,
      free: true,
      structure: 'song',
      sampling: 'auto',
      energy,
      complexity: profile.complexity,
      seed,
      taste,
    },
  };
}

// État initial dans radio-state.ts (module léger pour le chunk d'entrée) ;
// réexporté ici pour les consommateurs paresseux de la logique radio.
export { RADIO_OFF, type RadioState, type RadioStatus } from './radio-state';

/** Historique radio persisté (borné) : ce qui a été joué/gardé, rien d'inventé. */
export interface RadioHistoryEntry {
  projectId: string;
  name: string;
  genre?: string;
  mood: string;
  at: number;
  kept?: boolean;
}

export const RADIO_HISTORY_MAX = 100;

export function normalizeRadioHistory(raw: unknown): RadioHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: RadioHistoryEntry[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.projectId !== 'string' || !r.projectId) continue;
    if (typeof r.name !== 'string' || typeof r.mood !== 'string') continue;
    out.push({
      projectId: r.projectId.slice(0, 128),
      name: r.name.slice(0, 160),
      ...(typeof r.genre === 'string' ? { genre: r.genre.slice(0, 64) } : {}),
      mood: r.mood.slice(0, 64),
      at: typeof r.at === 'number' && Number.isFinite(r.at) ? r.at : 0,
      ...(r.kept === true ? { kept: true } : {}),
    });
    if (out.length >= RADIO_HISTORY_MAX) break;
  }
  return out;
}

export function pushRadioHistory(
  history: RadioHistoryEntry[], entry: RadioHistoryEntry,
): RadioHistoryEntry[] {
  return [entry, ...history.filter((h) => h.projectId !== entry.projectId)]
    .slice(0, RADIO_HISTORY_MAX);
}
