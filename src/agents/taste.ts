// What the user likes. Each "J'aime" or "Pas pour moi" on a beat updates, for
// its style, a score per lane (sub-style) and per instrument, and the tempo
// the user keeps. Visio then leans towards what was liked. Everything stays
// on the device; nothing is sent anywhere.

import type { Project } from '../core/types';
import { clamp } from '../core/theory';

export interface GenreTaste {
  likes: number;
  dislikes: number;
  /** score per lane name: +1 per like, -1 per dislike */
  lanes: Record<string, number>;
  /** score per instrument preset (melody, chords, counter-melody) */
  presets: Record<string, number>;
  /** running average tempo of the liked beats */
  bpm: number | null;
}

export interface Taste {
  version: 1;
  genres: Record<string, GenreTaste>;
}

/** What the art director receives: multiplicative leanings and a tempo. */
export interface TasteBias {
  lanes: Record<string, number>;
  presets: Record<string, number>;
  bpm?: number;
}

export function emptyTaste(): Taste {
  return { version: 1, genres: {} };
}

/** Records a like or a dislike of the project's direction. */
export function recordFeedback(taste: Taste, p: Project, liked: boolean): Taste {
  const genre = p.genre ?? 'trap';
  const g: GenreTaste = taste.genres[genre]
    ? { ...taste.genres[genre], lanes: { ...taste.genres[genre].lanes }, presets: { ...taste.genres[genre].presets } }
    : { likes: 0, dislikes: 0, lanes: {}, presets: {}, bpm: null };
  const d = liked ? 1 : -1;
  if (liked) g.likes++;
  else g.dislikes++;
  const lane = p.crew?.vision?.lane;
  if (lane) g.lanes[lane] = clamp((g.lanes[lane] ?? 0) + d, -4, 6);
  for (const preset of Object.values(p.crew?.vision?.palette ?? {})) {
    if (preset) g.presets[preset] = clamp((g.presets[preset] ?? 0) + d, -4, 6);
  }
  if (liked) g.bpm = g.bpm === null ? p.bpm : Math.round(g.bpm * 0.7 + p.bpm * 0.3);
  return { ...taste, genres: { ...taste.genres, [genre]: g } };
}

/** The leanings for a style: exp(score × 0.45) per lane and per preset. */
export function biasFor(taste: Taste, genreId: string): TasteBias | undefined {
  const g = taste.genres[genreId];
  if (!g || g.likes + g.dislikes === 0) return undefined;
  const map = (scores: Record<string, number>) => Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, Math.exp(v * 0.45)]));
  return { lanes: map(g.lanes), presets: map(g.presets), bpm: g.likes >= 2 && g.bpm !== null ? g.bpm : undefined };
}

/** Verdicts réels enregistrés pour un style (évidence feedback, pas un poids). */
export function feedbackFor(
  taste: Taste,
  genreId: string,
): { likes: number; dislikes: number } | undefined {
  const g = taste.genres[genreId];
  if (!g || g.likes + g.dislikes === 0) return undefined;
  return { likes: g.likes, dislikes: g.dislikes };
}

export function tasteCount(taste: Taste): number {
  return Object.values(taste.genres).reduce((a, g) => a + g.likes + g.dislikes, 0);
}

const MAX_TASTE_GENRES = 64;
const MAX_TASTE_SCORES = 128;

function cleanScores(raw: unknown): Record<string, number> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_TASTE_SCORES) break;
    // eslint-disable-next-line no-control-regex -- frontière d'import : les caractères de contrôle sont précisément ce qu'on refuse/retire
    if (!key || key.length > 120 || /[\u0000-\u001f\u007f]/.test(key)) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    out[key] = clamp(value, -4, 6);
  }
  return out;
}

/**
 * Frontière de confiance pour un profil de goût relu du stockage ou reçu
 * d'une autre app CrewOS : seuls les champs connus survivent, les compteurs
 * et scores sont bornés, et aucun champ arbitraire (secret compris) ne passe.
 */
export function normalizeTaste(raw: unknown): Taste {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return emptyTaste();
  const source = (raw as Record<string, unknown>).genres;
  if (typeof source !== 'object' || source === null || Array.isArray(source)) return emptyTaste();
  const genres: Record<string, GenreTaste> = {};
  for (const [genre, value] of Object.entries(source as Record<string, unknown>)) {
    if (Object.keys(genres).length >= MAX_TASTE_GENRES) break;
    // eslint-disable-next-line no-control-regex -- frontière d'import : les caractères de contrôle sont précisément ce qu'on refuse/retire
    if (!genre || genre.length > 80 || /[\u0000-\u001f\u007f]/.test(genre)) continue;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue;
    const g = value as Record<string, unknown>;
    const count = (v: unknown): number =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100000, Math.round(v))) : 0;
    genres[genre] = {
      likes: count(g.likes),
      dislikes: count(g.dislikes),
      lanes: cleanScores(g.lanes),
      presets: cleanScores(g.presets),
      bpm: typeof g.bpm === 'number' && Number.isFinite(g.bpm) ? Math.max(20, Math.min(400, Math.round(g.bpm))) : null,
    };
  }
  return { version: 1, genres };
}

/**
 * Fusion additive d'un goût importé. À appliquer une seule fois par bundle :
 * réimporter le même fichier ne doit pas compter les mêmes avis en double
 * (l'écran CrewOS mémorise le bundle déjà appliqué).
 */
export function mergeTaste(local: Taste, imported: Taste): Taste {
  const a = normalizeTaste(local);
  const b = normalizeTaste(imported);
  const genres: Record<string, GenreTaste> = { ...a.genres };
  for (const [genre, g] of Object.entries(b.genres)) {
    const current = genres[genre];
    if (!current) {
      genres[genre] = { ...g, lanes: { ...g.lanes }, presets: { ...g.presets } };
      continue;
    }
    const mergeScores = (x: Record<string, number>, y: Record<string, number>): Record<string, number> => {
      const out = { ...x };
      for (const [key, value] of Object.entries(y)) out[key] = clamp((out[key] ?? 0) + value, -4, 6);
      return out;
    };
    const likes = current.likes + g.likes;
    const bpm =
      current.bpm !== null && g.bpm !== null
        ? Math.round((current.bpm * Math.max(1, current.likes) + g.bpm * Math.max(1, g.likes)) / (Math.max(1, current.likes) + Math.max(1, g.likes)))
        : current.bpm ?? g.bpm;
    genres[genre] = {
      likes,
      dislikes: current.dislikes + g.dislikes,
      lanes: mergeScores(current.lanes, g.lanes),
      presets: mergeScores(current.presets, g.presets),
      bpm,
    };
  }
  return normalizeTaste({ version: 1, genres });
}
