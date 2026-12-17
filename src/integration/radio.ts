// Radio personnelle (point 5) — logique pure et testable.
//
// Lorenzo choisit une humeur, la crew enchaîne les morceaux toute seule :
// chaque brief est décidé ici (genre compatible avec l'humeur, goût réel
// de Lorenzo — verdicts d'abord, affinités Spotify/CrewOS ensuite —,
// jamais deux fois le même genre de suite quand une alternative existe),
// produit par le vrai pipeline (state/session.ts), pré-généré pendant
// l'écoute du morceau courant. « Garder au passage » = verdict positif
// appris + projet conservé dans Mes projets, sans interrompre le flux.

import type { Brief } from '../agents/types';
import type { Taste } from '../agents/taste';
import { GENRES, MOODS } from '../agents/genres';

export interface RadioMoodProfile {
  mood: string;
  label: string;
  energy: number;
  complexity: number;
}

/** Énergie/complexité de départ par humeur (le goût du genre ajuste ensuite). */
const MOOD_PROFILES: Record<string, { energy: number; complexity: number }> = {
  sombre: { energy: 0.55, complexity: 0.6 },
  'mélancolique': { energy: 0.4, complexity: 0.55 },
  'énergique': { energy: 0.85, complexity: 0.6 },
  chill: { energy: 0.35, complexity: 0.45 },
  joyeux: { energy: 0.7, complexity: 0.5 },
  'épique': { energy: 0.8, complexity: 0.75 },
  planant: { energy: 0.45, complexity: 0.65 },
  agressif: { energy: 0.9, complexity: 0.65 },
  romantique: { energy: 0.45, complexity: 0.6 },
};

export const RADIO_MOODS: RadioMoodProfile[] = MOODS.map((m) => ({
  mood: m.id,
  label: m.label,
  energy: MOOD_PROFILES[m.id]?.energy ?? 0.55,
  complexity: MOOD_PROFILES[m.id]?.complexity ?? 0.55,
}));

export function radioMoodProfile(mood: string): RadioMoodProfile {
  return RADIO_MOODS.find((m) => m.mood === mood) ?? RADIO_MOODS[0]!;
}

export interface RadioChoice {
  brief: Brief;
  /** pourquoi ce genre, en français, depuis des données réelles */
  reason: string;
  score: number;
}

/**
 * Score d'un genre pour la radio : compatibilité humeur du catalogue
 * (genre.moods), verdicts réels de Lorenzo (likes − dislikes, bornés),
 * affinité du pont goût (jamais comptée comme un « J'aime »).
 */
export function radioGenreScore(genreId: string, mood: string, taste: Taste): number {
  const genre = GENRES.find((g) => g.id === genreId);
  if (!genre) return -Infinity;
  let score = genre.moods.includes(mood) ? 3 : 0;
  const g = taste.genres[genreId];
  if (g) score += Math.max(-3, Math.min(4, g.likes - g.dislikes));
  const affinity = taste.affinities?.[genreId];
  if (typeof affinity === 'number' && Number.isFinite(affinity)) {
    score += Math.max(0, Math.min(10, affinity)) / 5; // 0..2
  }
  if (g?.moods?.[mood]) score += Math.min(2, g.moods[mood]! / 2);
  return score;
}

/**
 * Prochain brief de la radio. Déterministe à (humeur, goût, historique,
 * index) donnés : rotation dans les genres les mieux notés pour ne pas
 * rejouer toujours le favori, exclusion des genres récents quand il
 * reste une alternative, graine distincte par morceau.
 */
export function nextRadioBrief(opts: {
  mood: string;
  taste: Taste;
  /** genres des derniers morceaux de la session radio (plus récent d'abord) */
  recentGenres?: string[];
  /** numéro du morceau dans la session (0 = premier) */
  index: number;
  seedBase?: number;
}): RadioChoice {
  const profile = radioMoodProfile(opts.mood);
  const recent = new Set((opts.recentGenres ?? []).slice(0, 3));
  const ranked = GENRES
    .map((g) => ({ genre: g, score: radioGenreScore(g.id, profile.mood, opts.taste) }))
    .sort((a, b) => b.score - a.score || (a.genre.id < b.genre.id ? -1 : 1));
  const fresh = ranked.filter((r) => !recent.has(r.genre.id));
  const pool = (fresh.length ? fresh : ranked).slice(0, 5);
  const pick = pool[Math.abs(opts.index) % pool.length]!;
  const g = opts.taste.genres[pick.genre.id];
  const reasons: string[] = [];
  if (pick.genre.moods.includes(profile.mood)) reasons.push(`${pick.genre.name} colle à l’humeur ${profile.label.toLowerCase()}`);
  else reasons.push(`${pick.genre.name} en exploration pour l’humeur ${profile.label.toLowerCase()}`);
  if (g && g.likes > g.dislikes) reasons.push(`tu as aimé ${g.likes} beat(s) de ce style`);
  else if (typeof opts.taste.affinities?.[pick.genre.id] === 'number') {
    reasons.push('affinité de ton goût Spotify/CrewOS');
  }
  // Variation douce d'énergie dans la session : la radio respire au lieu
  // d'enchaîner des morceaux au même niveau.
  const wave = [0, 0.08, -0.06, 0.12, -0.1][Math.abs(opts.index) % 5]!;
  const energy = Math.round(Math.max(0.15, Math.min(0.95, profile.energy + wave)) * 100) / 100;
  return {
    score: pick.score,
    reason: reasons.join(' · '),
    brief: {
      genre: pick.genre.id,
      mood: profile.mood,
      structure: 'song',
      sampling: 'auto',
      energy,
      complexity: profile.complexity,
      seed: (opts.seedBase ?? 1) * 100003 + Math.abs(opts.index) * 7919 + 17,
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
