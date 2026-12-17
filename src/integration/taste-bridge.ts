// Pont goût Spotify/CrewOS → génération (vague 2).
//
// Avant : deux systèmes de goût qui ne se parlaient pas — learning.taste
// côté CrewOS (tags Spotify/feedback, workspace IndexedDB) et Taste côté
// BeatCrew (verdicts, lanes, presets). La génération ne lisait que le
// second, et le seed Spotify n'était appliqué que sur clic explicite.
// Maintenant : un seul système effectif. CrewOS miroite learning.taste
// en localStorage (LEARNING_TASTE_KEY, store.tsx), la session le mappe
// ici en affinités genre/blueprint/ambiance bornées dans Taste, et
// l'auto-crew + le choix d'ambiance lisent ces affinités. Au premier
// lancement (aucun goût stocké), le seed Spotify observé est appliqué
// une fois, avec provenance — corrigeable, jamais compté comme verdict,
// aucun artiste copié (les noms d'artistes sont ignorés, pas mappés).

import { GENRE_IDS } from '../agents/genres';
import { normalizeTaste, type Taste } from '../agents/taste';
import { WORLD_BLUEPRINTS_DEEP } from '../crewos/core/worldMusic';
import { SEED_TASTE_PROFILE } from '../crewos/core/spotify';

export { LEARNING_TASTE_KEY, TASTE_SEED_KEY } from './taste-keys';

const BLUEPRINT_IDS = WORLD_BLUEPRINTS_DEEP.map((b) => b.id);
const MOOD_IDS = ['sombre', 'mélancolique', 'énergique', 'chill', 'joyeux', 'épique', 'planant', 'agressif', 'romantique'];

const strip = (tag: string): string => tag
  .toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/**
 * Tags libres → cibles du moteur. Un tag peut nourrir plusieurs cibles
 * avec des poids relatifs (rap français = trap + drill, jamais un
 * artiste). Tout tag inconnu est ignoré et compté, pas inventé.
 */
const TAG_TARGETS: Record<string, Array<[string, number]>> = {
  'rap francais': [['trap', 0.6], ['drill', 0.4]],
  'rap melodique': [['rnb', 0.5], ['trap', 0.5]],
  'cloud rap': [['trap', 0.6], ['guitare-cloud', 0.6]],
  'cloud': [['guitare-cloud', 0.7], ['trap', 0.3]],
  'piano nuit': [['piano-nuit', 1]],
  'afro trap': [['afrotrap', 1]],
  'afrotrap': [['afrotrap', 1]],
  'afrobeat': [['afrobeat', 1], ['afrobeats', 0.6]],
  'afrobeats': [['afrobeats', 1]],
  'amapiano': [['amapiano', 1]],
  'boom bap': [['boombap', 1]],
  'boombap': [['boombap', 1]],
  'lo-fi': [['lofi', 1]],
  'lofi': [['lofi', 1]],
  'r&b': [['rnb', 1]],
  'rnb': [['rnb', 1]],
  'reggaeton': [['reggaeton', 1]],
  'dembow': [['reggaeton', 0.8], ['latin-caraibes', 0.5]],
  'house': [['house', 1]],
  'garage': [['ukg', 1]],
  'uk garage': [['ukg', 1]],
  'ukg': [['ukg', 1]],
  'dnb': [['dnb', 1]],
  'drum and bass': [['dnb', 1]],
  'jungle': [['dnb', 0.8]],
  'jersey club': [['jerseyclub', 1]],
  'jersey': [['jerseyclub', 1]],
  'phonk': [['phonk', 1]],
  'rage': [['rage', 1]],
  'trap': [['trap', 1]],
  'drill': [['drill', 1]],
  'maqam': [['maghreb-levant', 1]],
  'raga': [['inde', 1]],
  'gamelan': [['gamelan', 1]],
  'flamenco': [['flamenco-celtique-balkan', 1]],
  'celtique': [['celtique', 1]],
  'balkan': [['balkan-aksak', 1]],
  'jazz': [['jazz-classique', 1]],
  'classique': [['jazz-classique', 0.7], ['cinematique', 0.5]],
  'cinematique': [['cinematique', 1]],
  'latin': [['latin-caraibes', 1]],
  'salsa': [['latin-caraibes', 1]],
  'pop': [['electro-rock-pop', 0.8]],
  'electro': [['electro-rock-pop', 0.8], ['house', 0.4]],
};

export interface MappedTaste {
  affinities: Record<string, number>;
  moodAffinities: Record<string, number>;
  /** tags ignorés (artistes, inconnus) : comptés, jamais mappés en douce */
  ignored: number;
}

const clampAffinity = (v: number): number => Math.round(Math.max(0, Math.min(10, v)) * 100) / 100;

/** Mappe des poids de tags (learning.taste ou seed) en affinités bornées. */
export function mapLearningTaste(tags: Record<string, number>): MappedTaste {
  const affinities: Record<string, number> = {};
  const moodAffinities: Record<string, number> = {};
  let ignored = 0;
  const known = new Set<string>([...GENRE_IDS, ...BLUEPRINT_IDS]);
  for (const [tag, weight] of Object.entries(tags).slice(0, 512)) {
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0) { ignored++; continue; }
    const key = strip(tag);
    const mood = MOOD_IDS.find((m) => strip(m) === key);
    if (mood) {
      moodAffinities[mood] = clampAffinity((moodAffinities[mood] ?? 0) + weight);
      continue;
    }
    const targets = TAG_TARGETS[key]
      ?? (known.has(key) ? [[key, 1] as [string, number]] : undefined);
    if (!targets) { ignored++; continue; }
    for (const [target, share] of targets) {
      affinities[target] = clampAffinity((affinities[target] ?? 0) + weight * share);
    }
  }
  return { affinities, moodAffinities, ignored };
}

/** Affinités du seed Spotify observé (genres seulement, pas d'artistes). */
export function seedMappedTaste(): MappedTaste {
  return mapLearningTaste(SEED_TASTE_PROFILE.genres);
}

/**
 * Applique le pont dans le système effectif unique (Taste) : affinités
 * remplacées par la source vivante, verdicts/lanes/presets intacts.
 */
export function applyTasteBridge(taste: Taste, mapped: MappedTaste, source: string): Taste {
  return normalizeTaste({
    ...taste,
    affinities: mapped.affinities,
    moodAffinities: mapped.moodAffinities,
    affinitySource: source,
  });
}

/** Le goût stocké est-il vierge (premier lancement) ? */
export function isVirginTaste(taste: Taste): boolean {
  return Object.keys(taste.genres).length === 0
    && !Object.keys(taste.affinities ?? {}).length
    && !Object.keys(taste.verdicts ?? {}).length
    && !taste.blind?.battles;
}
