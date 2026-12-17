// Album complet automatique (points 1-4, 2026-12-17) : 8 à 12 titres
// cohérents, interludes et arc, décidés seuls par les agents.
//
// Cohérence réelle, pas un slogan : même genre/fusion et même famille
// d'ambiance, tonique commune avec déplacements relatifs planifiés
// (i → VI → III → iv…), tempo de base commun modulé par l'arc, motif
// nominal partagé dans les titres, progressions enchaînées en évitement
// (chaque titre évite celles des précédents, via recentProgressions du
// pipeline). Chaque titre est un vrai produceBeat (morceau complet ;
// interlude = boucle courte et calme) — aucun titre « simulé ».

import { Rng } from '../core/random';
import { mod } from '../core/theory';
import type { ScaleName } from '../core/types';
import { genreById } from './genres';
import type { FusionSpec } from './music/fusion';
import { beatName } from './producer';
import type { Brief } from './types';

export type AlbumRole =
  | 'ouverture' | 'montée' | 'sommet' | 'interlude' | 'cœur'
  | 'respiration' | 'second sommet' | 'descente' | 'clôture';

export interface AlbumTrackPlan {
  index: number; // 1-based
  title: string;
  role: AlbumRole;
  interlude: boolean;
  brief: Brief;
  /** énergie cible de l'arc, 0..1 */
  arcEnergy: number;
}

export interface AlbumPlan {
  title: string;
  seed: number;
  genre: string;
  mood: string;
  baseBpm: number;
  root: number;
  scale: ScaleName;
  tracks: AlbumTrackPlan[];
  /** résumé lisible de l'arc, pour le journal et l'UI */
  arcSummary: string;
}

export interface AlbumOptions {
  genre: string;
  mood: string;
  /** 8..12 ; absent = les agents choisissent (9-11 selon la graine) */
  trackCount?: number;
  seed?: number;
  energy?: number;
  complexity?: number;
  fusion?: FusionSpec;
  worldBlueprintId?: string;
  prompt?: string;
}

/** Ambances voisines : l'album respire sans changer d'univers. */
const MOOD_NEIGHBORS: Record<string, string[]> = {
  sombre: ['sombre', 'mélancolique', 'épique'],
  'mélancolique': ['mélancolique', 'sombre', 'chill'],
  'énergique': ['énergique', 'joyeux', 'agressif'],
  chill: ['chill', 'planant', 'mélancolique'],
  joyeux: ['joyeux', 'énergique', 'chill'],
  'épique': ['épique', 'sombre', 'énergique'],
  planant: ['planant', 'chill', 'romantique'],
  agressif: ['agressif', 'sombre', 'énergique'],
  romantique: ['romantique', 'planant', 'mélancolique'],
};

/** Déplacements de tonique (demi-tons) : relatifs et sous-dominante. */
const ROOT_MOVES = [0, 0, 8, 3, 0, 5, 10, 0, 8, 0, 3, 0];

function arcRoles(count: number): AlbumRole[] {
  // Arc fixe par taille : ouverture, montée, sommet, interlude au tiers,
  // cœur, respiration, second sommet, descente, clôture. 2 interludes
  // dès 11 titres. Jamais d'interlude en ouverture ni en clôture.
  const roles: AlbumRole[] = new Array(count).fill('cœur');
  roles[0] = 'ouverture';
  roles[count - 1] = 'clôture';
  if (count > 2) roles[1] = 'montée';
  if (count > 3) roles[count - 2] = 'descente';
  const peak1 = Math.max(2, Math.round(count * 0.32));
  const peak2 = Math.min(count - 3, Math.round(count * 0.72));
  roles[peak1] = 'sommet';
  if (peak2 > peak1 + 1) roles[peak2] = 'second sommet';
  const inter1 = Math.min(count - 3, peak1 + 1);
  roles[inter1] = 'interlude';
  if (count >= 11) {
    const inter2 = Math.max(inter1 + 2, peak2 - 1);
    if (inter2 < count - 2 && roles[inter2] === 'cœur') roles[inter2] = 'interlude';
  }
  const breath = Math.round(count * 0.55);
  if (roles[breath] === 'cœur') roles[breath] = 'respiration';
  return roles;
}

const ROLE_ENERGY: Record<AlbumRole, number> = {
  ouverture: 0.45, 'montée': 0.68, sommet: 0.92, interlude: 0.28,
  'cœur': 0.72, respiration: 0.42, 'second sommet': 0.95,
  descente: 0.5, 'clôture': 0.38,
};

const ROLE_COMPLEXITY: Record<AlbumRole, number> = {
  ouverture: 0.5, 'montée': 0.6, sommet: 0.72, interlude: 0.32,
  'cœur': 0.62, respiration: 0.45, 'second sommet': 0.78,
  descente: 0.5, 'clôture': 0.42,
};

export function planAlbum(opts: AlbumOptions): AlbumPlan {
  const seed = (opts.seed ?? Math.floor(Math.random() * 1e9)) >>> 0;
  const rng = new Rng(seed ^ 0xa1b00d);
  const genre = genreById(opts.genre);
  const count = Math.max(8, Math.min(12, Math.round(opts.trackCount ?? rng.int(9, 11))));
  const baseEnergy = Math.max(0, Math.min(1, opts.energy ?? 0.62));
  const baseComplexity = Math.max(0, Math.min(1, opts.complexity ?? 0.58));
  const baseBpm = Math.round((genre.bpm[0] + genre.bpm[1]) / 2 + rng.float(-4, 4));
  const root = rng.int(0, 11);
  const scale = rng.weighted(genre.scales.map(([s, w]) => [s, w] as const));
  const title = beatName(opts.mood, rng);
  const motif = title.split(' ')[0]!;
  const moods = MOOD_NEIGHBORS[opts.mood] ?? [opts.mood];
  const roles = arcRoles(count);
  const usedTitles = new Set<string>();
  const tracks: AlbumTrackPlan[] = roles.map((role, i) => {
    const interlude = role === 'interlude';
    const arcEnergy = Math.max(0.12, Math.min(1,
      ROLE_ENERGY[role] * (0.55 + baseEnergy * 0.7) + rng.float(-0.04, 0.04)));
    const mood = interlude || role === 'respiration' || role === 'clôture'
      ? moods[Math.min(moods.length - 1, 1 + (i % 2))]!
      : moods[i % moods.length]!;
    let trackTitle = interlude
      ? `Interlude — ${motif.toLowerCase()}`
      : beatName(mood, rng);
    // Motif nominal partagé : un titre sur trois porte le mot de l'album.
    if (!interlude && i % 3 === 2 && !trackTitle.includes(motif)) {
      trackTitle = `${motif} ${trackTitle.split(' ').slice(1).join(' ') || 'revient'}`;
    }
    if (usedTitles.has(trackTitle)) trackTitle = `${trackTitle} (${i + 1})`;
    usedTitles.add(trackTitle);
    const bpmShift = interlude ? -6 : Math.round((arcEnergy - 0.6) * 10);
    const brief: Brief = {
      genre: genre.id,
      mood,
      structure: interlude ? 'loop' : 'song',
      sampling: 'auto',
      energy: arcEnergy,
      complexity: Math.max(0.1, Math.min(1,
        ROLE_COMPLEXITY[role] * (0.6 + baseComplexity * 0.65))),
      seed: (seed + (i + 1) * 7919) >>> 0,
      bpm: Math.max(50, Math.min(220, baseBpm + bpmShift)),
      key: { root: mod(root + (ROOT_MOVES[i] ?? 0), 12), scale },
      name: `${title} — ${String(i + 1).padStart(2, '0')} ${trackTitle}`,
      ...(opts.fusion ? { fusion: opts.fusion } : {}),
      ...(opts.worldBlueprintId && !opts.fusion?.worldBlueprintId
        ? { worldBlueprintId: opts.worldBlueprintId, worldDeep: true }
        : {}),
      // Le prompt de l'album ne va qu'au titre d'ouverture : répété partout,
      // ses mots-clés forceraient genre/ambiance contre l'arc.
      ...(opts.prompt && i === 0 ? { prompt: opts.prompt } : {}),
    };
    return { index: i + 1, title: trackTitle, role, interlude, brief, arcEnergy };
  });
  return {
    title, seed, genre: genre.id, mood: opts.mood, baseBpm, root, scale, tracks,
    arcSummary: tracks.map((t) => `${t.index}. ${t.title} (${t.role})`).join(' → '),
  };
}
