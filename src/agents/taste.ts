// What the user likes. Each "J'aime" or "Pas pour moi" on a beat updates, for
// its style, a score per lane (sub-style) and per instrument, and the tempo
// the user keeps. Visio then leans towards what was liked. Everything stays
// on the device; nothing is sent anywhere.

import type { Project } from '../core/types';
import { clamp } from '../core/theory';
import { normalizeSignature, type SignatureProfile } from './signature';

export type { SignatureProfile };

export interface GenreTaste {
  likes: number;
  dislikes: number;
  /** score per lane name: +1 per like, -1 per dislike */
  lanes: Record<string, number>;
  /** score per instrument preset (melody, chords, counter-melody) */
  presets: Record<string, number>;
  /** running average tempo of the liked beats */
  bpm: number | null;
  /**
   * Penchants appris des retouches demandées (« plus simple », « plus
   * chargé », « plus calme »…) : scores bornés, appliqués à l'énergie et
   * à la complexité des générations suivantes du même style.
   */
  leans?: { energy: number; complexity: number };
  /**
   * Envois reverb/delay verrouillés à la main par Lorenzo (moyenne
   * glissante des valeurs verrouillées) : le mix auto des prochains beats
   * du style tend vers ces valeurs au lieu de les ignorer.
   */
  fx?: { reverb?: number; delay?: number; samples: number };
  /** ambiances des beats aimés de ce style (score borné) : l'auto-crew
   *  revient vers l'ambiance apprise au lieu d'imposer « mélancolique » */
  moods?: Record<string, number>;
  /**
   * Scores par sous-genre réglable (rap-neutre, rap-cloud…) : les
   * verdicts apprennent le sous-domaine aimé, pas seulement le genre.
   * L'auto-crew et le défaut de l'écran Créer reviennent vers lui —
   * jamais contre un verrou de Lorenzo.
   */
  subgenres?: Record<string, number>;
  /**
   * Bandit léger (vague 3) : bras lane:/preset:/energy:/complexity:/
   * structure:/world:, tirages et récompense cumulée décayée.
   * L'exploration UCB propose parfois un bras sous-exploré au lieu de
   * toujours exploiter le préféré — borné, jamais un brief écrasé.
   */
  bandit?: Record<string, { pulls: number; reward: number }>;
}

export interface TasteVerdict {
  genre: string;
  mood?: string;
  /** sous-genre réellement appliqué au beat jugé (crew.subgenre) */
  subgenre?: string;
  lane?: string;
  presets: string[];
  bpm: number;
  liked: boolean;
  /** features du candidat jugé (vague 3) : ce qui a été gardé/jeté, mesuré */
  features?: CandidateFeatures;
  /** sources du mélange libre jugé (rotation/exploration, pas une étiquette) */
  freeSources?: string[];
  /** gamme réellement entendue au verdict (goût de gamme, libre) */
  scale?: string;
  /** instant du verdict (fusion multi-appareils : le plus récent gagne
   * à clé égale ; absent sur les anciens verdicts = inconnu, jamais inventé) */
  at?: number;
}

/** Features mesurées d'un candidat au moment du verdict garder/jeter. */
export interface CandidateFeatures {
  energy: number;
  complexity: number;
  bpm: number;
  swing: number;
  /** attaques par mesure/cycle, moyenne des patterns joués */
  density: number;
  /** global ScoreCard du tournoi si disponible (notes), sinon absent */
  globalScore?: number;
  structure: 'loop' | 'song';
  worldBlueprintId?: string;
}

/** Extrait les features d'un projet livré (aucune valeur inventée). */
export function candidateFeatures(p: Project): CandidateFeatures {
  const used = new Set(p.sections.map((s) => s.patternId));
  const patterns = p.patterns.filter((pt) => used.has(pt.id) || p.patterns.length === 1);
  const attacks = patterns.reduce(
    (a, pt) => a + Object.values(pt.notes).reduce((x, ns) => x + ns.length, 0), 0,
  );
  const bars = patterns.reduce((a, pt) => a + Math.max(1, pt.length / 16), 0) || 1;
  return {
    energy: clamp(p.crew?.energy ?? 0.5),
    complexity: clamp(p.crew?.complexity ?? 0.5),
    bpm: p.bpm,
    swing: p.swing,
    density: Math.round((attacks / bars) * 10) / 10,
    ...(p.crew?.tournament?.winnerGlobal != null
      ? { globalScore: p.crew.tournament.winnerGlobal } : {}),
    structure: p.crew?.structure ?? (p.sections.length > 1 ? 'song' : 'loop'),
    ...(p.crew?.worldDeep?.blueprintId
      ? { worldBlueprintId: p.crew.worldDeep.blueprintId } : {}),
  };
}

export interface Taste {
  version: 1;
  genres: Record<string, GenreTaste>;
  /**
   * Dernier avis par version de projet (`id@updatedAt`) : changer d'avis
   * remplace l'ancien (compteurs et scores défaits puis refaits) au lieu
   * de cumuler un like ET un dislike pour le même beat. Borné.
   */
  verdicts?: Record<string, TasteVerdict>;
  /**
   * Affinités genre/blueprint (0..10) issues du pont goût Spotify/CrewOS
   * (learning.taste) ou du seed de premier lancement. Système effectif
   * unique : l'auto-crew choisit avec, les verdicts restent séparés —
   * une affinité n'est jamais comptée comme un « J'aime ».
   */
  affinities?: Record<string, number>;
  /** affinités d'ambiance du pont goût (0..10) */
  moodAffinities?: Record<string, number>;
  /** provenance des affinités (seed Spotify, learning.taste CrewOS…) */
  affinitySource?: string;
  /**
   * Préférences par paire apprises en A/B aveugle (point 1) : scores
   * bornés ±6 par dimension mesurée, tous styles confondus (l'oreille
   * de Lorenzo, pas un genre). Appliquées via biasFor.
   */
  blind?: {
    battles: number; energy: number; complexity: number; density: number; swing: number; bpm: number;
    /** journal idempotent des duels tranchés (clé = paire de versions) :
     * re-choisir la même paire ne recompte pas, changer d'avis défait
     * les pas appliqués. Borné aux 32 derniers duels. */
    duels?: Record<string, { winner: string; steps: Record<string, number>; at?: number }>;
  };
  /** signature sonore personnelle dosable/verrouillable (point 2) */
  signature?: SignatureProfile;
}

export function tasteVerdictKey(p: Project): string {
  return `${p.id}@${p.updatedAt}`;
}

/** What the art director receives: multiplicative leanings and a tempo. */
export interface TasteBias {
  lanes: Record<string, number>;
  presets: Record<string, number>;
  bpm?: number;
  /** décalages bornés (±0,24) appris des retouches, appliqués au brief */
  energyLean?: number;
  complexityLean?: number;
  /** décalage de swing appris en A/B aveugle, borné ±3 points */
  swingLean?: number;
  /** cibles d'envoi apprises des verrous manuels (0..1) */
  fx?: { reverb?: number; delay?: number };
  /** exploration bandit UCB : petit décalage borné vers un bras sous-exploré */
  explore?: { arm: string; energyOffset: number; complexityOffset: number; reason: string };
  /**
   * Modèle de récompense logistique entraîné sur les verdicts réels
   * (≥16, deux classes) : bonus borné ±0,8 pt au classement du tournoi.
   * Absent sans évidence suffisante — jamais un goût fabriqué.
   */
  reward?: { weights: number[]; bias: number; samples: number };
  /**
   * Signal du moteur libre (agents/music/free.ts) : centroïdes
   * caractéristiques gardés/jetés (même espace que rewardVector,
   * force bornée par le nombre de verdicts), humeurs apprises,
   * sources déjà entendues (exploration) et récentes (rotation),
   * affinités Spotify/CrewOS en prior faible. Aucune étiquette de
   * genre ne décide : ce sont les caractéristiques qui pèsent.
   */
  free?: {
    liked?: number[];
    disliked?: number[];
    /**
     * Exemplaires caractéristiques gardés/jetés (libre3) : un goût
     * BIMODAL (lent clairsemé ET rapide dense) ou « milieu » (rejet
     * des extrêmes) est invisible pour un centroïde — mesuré : le
     * centroïde gardé tombait au milieu rejeté, plans inchangés.
     * Le moteur libre pondère par proximité noyau à ces points
     * (récence en poids), le centroïde reste le repli sans points.
     */
    exemplars?: {
      liked: Array<{ x: number[]; w: number }>;
      disliked: Array<{ x: number[]; w: number }>;
    };
    moods?: Record<string, number>;
    seen?: Record<string, number>;
    /** sources des derniers morceaux JETÉS : évitement fort, borné */
    avoid?: string[];
    /** sources des derniers morceaux GARDÉS : rotation douce seulement
     *  (garder n'est pas rejeter — mesuré libre2 : avant, like et
     *  dislike produisaient le même avoid ×0,1) */
    recent?: string[];
    affinities?: Record<string, number>;
    /** scores d'étiquette existants (genre/sous-genre aimés/rejetés) : signal secondaire borné */
    labels?: Record<string, number>;
    /** goût de gamme signé des verdicts (gardé +, jeté −, récence) */
    scales?: Record<string, number>;
    /** gammes déjà entendues au verdict (exploration bornée) */
    seenScales?: Record<string, number>;
  };
}

export function emptyTaste(): Taste {
  return { version: 1, genres: {} };
}

const MAX_TASTE_VERDICTS = 500;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Records a like or a dislike of the project's direction. */
export function recordFeedback(taste: Taste, p: Project, liked: boolean, now = Date.now()): Taste {
  const genre = p.genre ?? 'trap';
  const key = tasteVerdictKey(p);
  const previous = taste.verdicts?.[key];
  // Même avis sur la même version : aucun double comptage.
  if (previous && previous.liked === liked && previous.genre === genre) return taste;
  const genres: Record<string, GenreTaste> = { ...taste.genres };
  const ensure = (id: string): GenreTaste => {
    const current = genres[id];
    const copy: GenreTaste = current
      ? {
          ...current, lanes: { ...current.lanes }, presets: { ...current.presets },
          ...(current.moods ? { moods: { ...current.moods } } : {}),
          ...(current.subgenres ? { subgenres: { ...current.subgenres } } : {}),
          ...(current.bandit ? { bandit: Object.fromEntries(Object.entries(current.bandit).map(([k, v]) => [k, { ...v }])) } : {}),
        }
      : { likes: 0, dislikes: 0, lanes: {}, presets: {}, bpm: null };
    genres[id] = copy;
    return copy;
  };
  // Décroissance du bandit à chaque verdict : le goût récent pèse plus,
  // les bras anciens redeviennent explorables au lieu d'être figés.
  const decayed = ensure(genre);
  if (decayed.bandit) {
    for (const arm of Object.values(decayed.bandit)) {
      arm.pulls = r3(arm.pulls * 0.98);
      arm.reward = r3(arm.reward * 0.98);
    }
  }
  const apply = (verdict: TasteVerdict, sign: 1 | -1) => {
    const g = ensure(verdict.genre);
    const d = (verdict.liked ? 1 : -1) * sign;
    if (verdict.liked) g.likes = Math.max(0, g.likes + sign);
    else g.dislikes = Math.max(0, g.dislikes + sign);
    const bump = (scores: Record<string, number>, key: string, delta: number, hi = 6) => {
      scores[key] = clamp((scores[key] ?? 0) + delta, hi === 6 ? -4 : -6, hi);
      if (!scores[key]) delete scores[key];
    };
    if (verdict.lane) bump(g.lanes, verdict.lane, d);
    if (verdict.subgenre) bump(g.subgenres ??= {}, verdict.subgenre, d);
    // Humeur signée (ent-fiab) : jeter un morceau sombre apprend
    // « sombre − », pas seulement garder apprend « + ». Avant, le
    // rejet d'humeur n'existait nulle part dans le goût.
    if (verdict.mood) bump(g.moods ??= {}, verdict.mood, d, 12);
    for (const preset of verdict.presets) bump(g.presets, preset, d);
    // Bras du bandit : lane, presets, buckets énergie/complexité,
    // structure et blueprint monde du candidat réellement jugé.
    g.bandit = g.bandit ?? {};
    for (const arm of banditArmsOf(verdict)) {
      const current = g.bandit[arm] ?? { pulls: 0, reward: 0 };
      current.pulls = Math.max(0, r3(current.pulls + sign));
      current.reward = r3(current.reward + d);
      if (current.pulls <= 0 && sign < 0) delete g.bandit[arm];
      else g.bandit[arm] = current;
    }
    const armKeys = Object.keys(g.bandit);
    for (const stale of armKeys.slice(0, Math.max(0, armKeys.length - 96))) delete g.bandit[stale];
  };
  // Changer d'avis : défaire l'ancien verdict avant d'appliquer le nouveau.
  if (previous) apply(previous, -1);
  const verdict: TasteVerdict = {
    genre,
    mood: p.mood,
    subgenre: p.crew?.subgenre?.id,
    lane: p.crew?.vision?.lane,
    presets: Object.values(p.crew?.vision?.palette ?? {}).filter(Boolean),
    bpm: p.bpm,
    liked,
    at: now,
    scale: p.key?.scale,
    features: candidateFeatures(p),
    // Sources namespacées par type (libre3) : « amapiano » existe en
    // genre ET en blueprint monde — en id nu, jeter l'un évitait
    // l'autre et le détail affichait deux fois le même nom.
    ...(p.crew?.free?.sources.length
      ? { freeSources: p.crew.free.sources.map((s) => `${s.kind}:${s.id}`) } : {}),
  };
  apply(verdict, 1);
  // Changement d'avis = verdict RÉCENT (inf15) : la clé est déplacée
  // en fin de journal. Avant, elle gardait sa position d'origine et
  // la récence du goût libre (poids, avoid/recent, plafond) traitait
  // le verdict tout frais comme le plus vieux du journal.
  const verdicts: Record<string, TasteVerdict> = { ...(taste.verdicts ?? {}) };
  delete verdicts[key];
  verdicts[key] = verdict;
  const keys = Object.keys(verdicts);
  for (const stale of keys.slice(0, Math.max(0, keys.length - MAX_TASTE_VERDICTS))) {
    delete verdicts[stale];
  }
  // Saturation + changement d'avis (inf15) : les scores sont plafonnés
  // à l'application (lane ±, mood 12), défaire un verdict saturé
  // soustrayait un pas plein que le plafond avait absorbé (10 j'aime
  // lane=6, un changement d'avis donnait 4 au lieu de 6). Quand le
  // journal explique exactement les compteurs du genre, les scores
  // sont recalculés depuis le journal — exact, sans résidu inventé.
  // Journal incomplet (plafond/import) : comportement historique.
  for (const genreId of new Set([genre, previous?.genre].filter(Boolean) as string[])) {
    const g = genres[genreId];
    if (!g) continue;
    const journal = Object.values(verdicts).filter((v) => v.genre === genreId);
    const journalLikes = journal.filter((v) => v.liked).length;
    if (journalLikes !== g.likes || journal.length - journalLikes !== g.dislikes) continue;
    const sums = {
      lanes: {} as Record<string, number>, presets: {} as Record<string, number>,
      moods: {} as Record<string, number>, subgenres: {} as Record<string, number>,
    };
    // Somme brute d'abord, plafond à la fin : plafonner à chaque pas
    // réintroduirait la dérive (9 j'aime puis 1 jeté = 5 au lieu de 6).
    const add = (scores: Record<string, number>, k: string, d: number) => {
      scores[k] = (scores[k] ?? 0) + d;
    };
    for (const v of journal) {
      const d = v.liked ? 1 : -1;
      if (v.lane) add(sums.lanes, v.lane, d);
      if (v.subgenre) add(sums.subgenres, v.subgenre, d);
      if (v.mood) add(sums.moods, v.mood, d);
      for (const preset of v.presets) add(sums.presets, preset, d);
    }
    const capScores = (scores: Record<string, number>, lo: number, hi: number) => {
      for (const [k, v] of Object.entries(scores)) {
        scores[k] = clamp(v, lo, hi);
        if (!scores[k]) delete scores[k];
      }
    };
    capScores(sums.lanes, -4, 6);
    capScores(sums.presets, -4, 6);
    capScores(sums.subgenres, -4, 6);
    capScores(sums.moods, -6, 12);
    g.lanes = sums.lanes;
    g.presets = sums.presets;
    if (Object.keys(sums.moods).length) g.moods = sums.moods; else delete g.moods;
    if (Object.keys(sums.subgenres).length) g.subgenres = sums.subgenres; else delete g.subgenres;
  }
  // Tempo appris recalculé depuis les verdicts aimés du genre quand ils
  // existent (cohérent après un changement d'avis) ; sinon EMA historique.
  const g = genres[genre]!;
  const likedBpms = Object.values(verdicts)
    .filter((v) => v.genre === genre && v.liked)
    .map((v) => v.bpm);
  if (likedBpms.length) {
    g.bpm = Math.round(likedBpms.reduce((a, b) => a + b, 0) / likedBpms.length);
  } else if (previous?.liked && !liked) {
    g.bpm = g.likes > 0 ? g.bpm : null;
  } else if (liked) {
    g.bpm = g.bpm === null ? p.bpm : Math.round(g.bpm * 0.7 + p.bpm * 0.3);
  }
  return { ...taste, genres, verdicts };
}

/** Avis actuel sur cette version précise du projet, si déjà donné. */
export function verdictFor(taste: Taste, p: Project): boolean | undefined {
  return taste.verdicts?.[tasteVerdictKey(p)]?.liked;
}

/** The leanings for a style: exp(score × 0.45) per lane and per preset. */
const expScores = (scores: Record<string, number>) =>
  Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, Math.exp(v * 0.45)]));
const roundedLean = (v: number, bound: number) => {
  const c = clamp(v, -bound, bound);
  return c !== 0 ? Math.round(c * 100) / 100 : undefined;
};
const swingLeanOf = (taste: Taste) => taste.blind?.swing
  ? Math.round(clamp(taste.blind.swing * 0.6, -3, 3) * 10) / 10 : undefined;

export function biasFor(taste: Taste, genreId: string): TasteBias | undefined {
  const g = taste.genres[genreId];
  if (!g) {
    // A/B aveugle seul (aucun verdict sur ce style) : les penchants
    // d'oreille s'appliquent quand même, bornés comme les autres.
    if (!taste.blind?.battles) return undefined;
    return {
      lanes: {}, presets: {},
      energyLean: roundedLean(taste.blind.energy * 0.03, 0.18),
      complexityLean: roundedLean((taste.blind.complexity + taste.blind.density * 0.5) * 0.03, 0.18),
      swingLean: swingLeanOf(taste) || undefined,
    };
  }
  const hasSignal = g.likes + g.dislikes > 0
    || (g.leans && (g.leans.energy !== 0 || g.leans.complexity !== 0))
    || (g.fx && g.fx.samples > 0)
    || (g.bandit && Object.keys(g.bandit).length > 0);
  if (!hasSignal) return undefined;
  const lean = (score: number | undefined, blind: number) =>
    roundedLean((roundedLean((score ?? 0) * 0.04, 0.24) ?? 0)
      + clamp(blind * 0.03, -0.18, 0.18), 0.24);
  return {
    lanes: expScores(g.lanes),
    presets: expScores(g.presets),
    bpm: g.likes >= 2 && g.bpm !== null ? g.bpm : undefined,
    energyLean: lean(g.leans?.energy, taste.blind?.energy ?? 0),
    complexityLean: lean(g.leans?.complexity,
      (taste.blind?.complexity ?? 0) + (taste.blind?.density ?? 0) * 0.5),
    swingLean: swingLeanOf(taste),
    fx: g.fx && g.fx.samples > 0 ? { reverb: g.fx.reverb, delay: g.fx.delay } : undefined,
    explore: exploreArm(g),
    reward: rewardModelFor(taste, genreId),
  };
}

/**
 * Goût du moteur LIBRE : agrégé sur tous les verdicts garder/jeter,
 * par caractéristiques (centroïdes énergie/complexité/tempo/swing/
 * densité des morceaux gardés vs jetés), directions et instruments
 * aimés tous styles confondus, modèle de récompense global. Le genre
 * du morceau jugé ne sert qu'à compter les sources entendues
 * (exploration/rotation bornées), jamais à imposer une étiquette.
 */
export function freeBiasFor(taste: Taste): TasteBias | undefined {
  // Récence par DATE du verdict (inf15), pas par position d'insertion :
  // un journal importé/fusionné ou un changement d'avis sur une
  // vieille version déplaçait les poids de récence sur les mauvais
  // verdicts. Sans date = ancien (0), ordre relatif conservé (tri stable).
  const verdicts = Object.values(taste.verdicts ?? {})
    .sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  const liked = verdicts.filter((v) => v.liked);
  const disliked = verdicts.filter((v) => !v.liked);
  const genres = Object.entries(taste.genres);
  const genreSignal = genres.some(([, g]) => g.likes + g.dislikes > 0
    || Object.keys(g.moods ?? {}).length || Object.keys(g.subgenres ?? {}).length
    || (g.leans && (g.leans.energy !== 0 || g.leans.complexity !== 0)));
  if (!verdicts.length && !genreSignal && !taste.affinities && !taste.blind?.battles) {
    return undefined;
  }
  // Agrégation tous styles confondus, en une passe : directions,
  // instruments, humeurs et scores d'étiquette secondaires bornés.
  const lanes: Record<string, number> = {};
  const presets: Record<string, number> = {};
  const moods: Record<string, number> = {};
  const labels: Record<string, number> = {};
  const addScores = (into: Record<string, number>, from?: Record<string, number>, scale = 1) => {
    for (const [k, v] of Object.entries(from ?? {})) {
      into[k] = clamp((into[k] ?? 0) + v * scale, -4, 6);
    }
  };
  // Humeurs du journal d'abord (ent-fiab) : signé garder/jeter,
  // pondéré récence — l'historique déjà stocké apprend enfin le
  // rejet. Les scores par genre ne remplissent que les humeurs
  // absentes du journal (héritage sans verdicts), sinon le gardé
  // compterait double.
  const verdictMoods = new Set<string>();
  verdicts.forEach((v, i) => {
    if (!v.mood) return;
    verdictMoods.add(v.mood);
    moods[v.mood] = clamp((moods[v.mood] ?? 0)
      + (v.liked ? 1 : -1) * Math.pow(0.5, (verdicts.length - 1 - i) / 8), -4, 6);
  });
  for (const [genre, g] of genres) {
    addScores(lanes, g.lanes);
    addScores(presets, g.presets);
    for (const [m, v] of Object.entries(g.moods ?? {})) {
      if (!verdictMoods.has(m)) moods[m] = clamp((moods[m] ?? 0) + v, -4, 6);
    }
    addScores(labels, g.subgenres);
    const net = clamp(g.likes - g.dislikes, -4, 6);
    if (net) labels[genre] = net;
  }
  addScores(moods, taste.moodAffinities, 1 / 3);
  // Récence (libre2) : le goût dérive — un verdict ancien pèse moins
  // (demi-vie ≈ 8 verdicts, ordre d'insertion du journal). Mesuré :
  // 20 gardés rapides anciens + 8 verdicts récents inverses ne
  // déplaçaient presque pas les plans (124,5 BPM vs 123,8 sans goût) ;
  // la pondération rend le récent audible sans effacer l'ancien.
  const recency = verdicts.map((_, i) => Math.pow(0.5, (verdicts.length - 1 - i) / 8));
  const weightOf = new Map(verdicts.map((v, i) => [v, recency[i]]));
  const centroid = (vs: TasteVerdict[]): number[] | undefined => {
    const xs = vs.filter((v) => v.features);
    if (!xs.length) return undefined;
    // Force bornée : 1 verdict penche à peine, 6+ (pondérés) à pleine dose.
    const totalW = xs.reduce((a, v) => a + (weightOf.get(v) ?? 1), 0);
    const k = Math.min(1, totalW / 6) / totalW;
    const sum = new Array(6).fill(0);
    for (const v of xs) {
      const w = weightOf.get(v) ?? 1;
      rewardVector(v.features!).forEach((x, i) => { sum[i] += x * w; });
    }
    return sum.map((v) => r3(v * k));
  };
  const lean = (key: 'energy' | 'complexity') => {
    const mean = (vs: TasteVerdict[]) => {
      const xs = vs.filter((v) => v.features);
      if (!xs.length) return null;
      const totalW = xs.reduce((a, v) => a + (weightOf.get(v) ?? 1), 0);
      return xs.reduce((a, v) => a + v.features![key] * (weightOf.get(v) ?? 1), 0) / totalW;
    };
    const l = mean(liked);
    const verdictLean = l === null ? 0 : (l - (mean(disliked) ?? 0.5)) * 0.3;
    // Cerveau4 : retouches et choix aveugles doivent aussi pencher le
    // LIBRE (défaut) — avant, les leans par genre et les scores A/B
    // énergie/complexité/densité n'existaient que pour un genre imposé,
    // donc une retouche « plus simple » en libre n'apprenait rien au
    // goût de la génération suivante. Bornés, en plus du verdict lean.
    const correctionLean = clamp(
      genres.reduce((a, [, g]) => a + (g.leans?.[key] ?? 0), 0) * 0.02, -0.12, 0.12);
    const blindLean = clamp(((key === 'energy'
      ? (taste.blind?.energy ?? 0)
      : (taste.blind?.complexity ?? 0) + (taste.blind?.density ?? 0) * 0.5) * 0.03), -0.18, 0.18);
    return roundedLean(verdictLean + correctionLean + blindLean, 0.24);
  };
  const seen: Record<string, number> = {};
  // Gammes signées + entendues (ent-fiab), même passe et même
  // récence que les sources — factorisation, pas un second balayage.
  const scales: Record<string, number> = {};
  const seenScales: Record<string, number> = {};
  verdicts.forEach((v, i) => {
    if (v.scale) {
      scales[v.scale] = r3(clamp((scales[v.scale] ?? 0) + (v.liked ? 1 : -1) * recency[i], -4, 6));
      seenScales[v.scale] = r3((seenScales[v.scale] ?? 0) + recency[i]);
    }
    // Dédupliqué par verdict : l'ancre comptait double (genre +
    // freeSources) et gonflait sa pénalité d'exploration. Namespacé
    // par type (libre3, collision amapiano genre/monde) ; les
    // anciens verdicts en id nu restent lus en repli côté moteur.
    const ids = new Set([
      `genre:${v.genre}`,
      ...(v.subgenre ? [`subgenre:${v.subgenre}`] : []),
      ...(v.features?.worldBlueprintId ? [`world:${v.features.worldBlueprintId}`] : []),
      ...(v.freeSources ?? []),
    ]);
    for (const id of ids) seen[id] = r3((seen[id] ?? 0) + recency[i]);
  });
  // Exemplaires bornés : 24 derniers de chaque classe, poids de
  // récence — assez pour deux pôles de goût, pas un historique brut.
  const points = (vs: TasteVerdict[]) => vs.filter((v) => v.features).slice(-24)
    .map((v) => ({ x: rewardVector(v.features!), w: r3(weightOf.get(v) ?? 1) }));
  const exemplars = { liked: points(liked), disliked: points(disliked) };
  // Jeté récemment = évitement fort ; gardé récemment = rotation
  // douce (variété), jamais la même punition.
  const avoid = [...new Set(disliked.slice(-4).flatMap((v) => v.freeSources ?? []))];
  const recent = [...new Set(liked.slice(-3).flatMap((v) => v.freeSources ?? []))]
    .filter((id) => !avoid.includes(id));
  const likedBpms = liked.map((v) => v.bpm).sort((a, b) => a - b);
  // Exploration libre (libre2) : le bandit UCB n'existait que par
  // genre imposé ; en libre, les bras énergie/complexité agrégés
  // tous styles donnent le même petit décalage borné (±0,06).
  const banditAll: NonNullable<GenreTaste['bandit']> = {};
  for (const [, g] of genres) {
    for (const [arm, v] of Object.entries(g.bandit ?? {})) {
      const cur = banditAll[arm] ?? { pulls: 0, reward: 0 };
      banditAll[arm] = { pulls: cur.pulls + v.pulls, reward: cur.reward + v.reward };
    }
  }
  return {
    lanes: expScores(lanes),
    presets: expScores(presets),
    explore: exploreFromBandit(banditAll, verdicts.length),
    bpm: likedBpms.length >= 2 ? likedBpms[likedBpms.length >> 1] : undefined,
    energyLean: lean('energy'),
    complexityLean: lean('complexity'),
    swingLean: swingLeanOf(taste),
    reward: rewardModelFor(taste),
    free: {
      liked: centroid(liked), disliked: centroid(disliked),
      ...(exemplars.liked.length || exemplars.disliked.length ? { exemplars } : {}),
      seen, moods, avoid, recent, affinities: taste.affinities, labels,
      ...(Object.keys(scales).length ? { scales, seenScales } : {}),
    },
  };
}

/** Buckets d'exploration énergie/complexité du bandit. */
const BUCKETS = ['low', 'mid', 'high'] as const;
function bucketOf(v: number): string {
  return v < 0.38 ? 'low' : v > 0.68 ? 'high' : 'mid';
}

/** Bras du bandit touchés par un verdict (candidat réellement jugé). */
export function banditArmsOf(verdict: TasteVerdict): string[] {
  const arms: string[] = [];
  if (verdict.lane) arms.push(`lane:${verdict.lane}`);
  for (const preset of verdict.presets) arms.push(`preset:${preset}`);
  const f = verdict.features;
  if (f) {
    arms.push(`energy:${bucketOf(f.energy)}`, `complexity:${bucketOf(f.complexity)}`);
    arms.push(`structure:${f.structure}`);
    if (f.worldBlueprintId) arms.push(`world:${f.worldBlueprintId}`);
  }
  return arms;
}

/** Score UCB d'un bras : moyenne + bonus d'exploration des bras peu tirés. */
export function ucbScore(
  arm: { pulls: number; reward: number } | undefined,
  totalPulls: number,
  c = 0.45,
): number {
  const pulls = arm?.pulls ?? 0;
  const mean = pulls > 0 ? (arm!.reward / pulls) : 0;
  return mean + c * Math.sqrt(Math.log(totalPulls + 2) / (pulls + 1));
}

/**
 * Exploration légère : parmi les buckets énergie/complexité, le bras
 * UCB maximal s'il est sous-exploré donne un petit décalage borné
 * (±0,06) vers ce bucket. Déterministe, seulement après quelques
 * verdicts (sinon on exploite le brief, on n'explore pas au hasard).
 */
function exploreArm(g: GenreTaste): TasteBias['explore'] {
  return exploreFromBandit(g.bandit ?? {}, g.likes + g.dislikes);
}

function exploreFromBandit(
  bandit: NonNullable<GenreTaste['bandit']>, verdictCount: number,
): TasteBias['explore'] {
  const total = Object.values(bandit).reduce((a, arm) => a + arm.pulls, 0);
  if (verdictCount < 4 || total < 8) return undefined;
  const candidates: Array<{ arm: string; ucb: number; pulls: number }> = [];
  for (const kind of ['energy', 'complexity'] as const) {
    for (const bucket of BUCKETS) {
      const arm = `${kind}:${bucket}`;
      candidates.push({ arm, ucb: ucbScore(bandit[arm], total), pulls: bandit[arm]?.pulls ?? 0 });
    }
  }
  candidates.sort((a, b) => b.ucb - a.ucb || a.arm.localeCompare(b.arm));
  const chosen = candidates[0];
  const medianPulls = [...candidates].sort((a, b) => a.pulls - b.pulls)[3].pulls;
  if (chosen.pulls > medianPulls + 2) return undefined;
  const [kind, bucket] = chosen.arm.split(':');
  const offset = bucket === 'low' ? -0.06 : bucket === 'high' ? 0.06 : 0;
  if (offset === 0) return undefined;
  return {
    arm: chosen.arm,
    energyOffset: kind === 'energy' ? offset : 0,
    complexityOffset: kind === 'complexity' ? offset : 0,
    reason: `exploration bandit UCB : bras ${chosen.arm} sous-exploré (${chosen.pulls} tirage(s) décayés), décalage borné ${offset > 0 ? '+' : ''}${Math.round(offset * 100)} %`,
  };
}

// ---------------------------------------------------------- modèle de récompense
//
// Régression logistique simple sur les features des verdicts réels.
// Honnêteté : entraîné seulement avec ≥16 verdicts des deux classes,
// bonus borné au classement du tournoi, jamais présenté comme un goût
// prouvé. L'AUC de test est mesurée sur données SYNTHÉTIQUES étiquetées
// comme telles (tests/vague3-taste.test.ts), pas sur Lorenzo.

export interface RewardSample { x: number[]; y: 0 | 1; /** poids de récence (défaut 1) */ w?: number }
export interface RewardModel { weights: number[]; bias: number; samples: number }

/** Vecteur caractéristique normalisé (échelles fixes documentées). */
export const featureVector = (
  energy: number, complexity: number, bpm: number, swing: number,
  density: number, globalScore?: number,
) => [energy, complexity, (bpm - 60) / 120, (swing - 50) / 25, density / 60,
  globalScore === undefined ? 0.5 : (globalScore - 70) / 30]
  .map((x, i) => (i === 5 && globalScore === undefined ? 0 : clamp(x) * 2 - 1));

export function rewardVector(f: CandidateFeatures): number[] {
  // Le global ScoreCard est EXCLU du vecteur (libre2) : à
  // l'entraînement il vient du gagnant du tournoi, au classement les
  // candidats n'en ont pas encore (décalage train/serve mesuré :
  // poids 1,08 sur cette dimension fantôme) et il compterait double
  // avec le score du tournoi (Goodhart : le proxy se récompense
  // lui-même). Dimension conservée à 0 pour compatibilité des
  // modèles déjà entraînés ; globalScore reste journalisé ailleurs.
  return featureVector(f.energy, f.complexity, f.bpm, f.swing, f.density);
}

/**
 * Expansion quadratique bornée (libre3) : un modèle linéaire ne voit
 * ni un goût bimodal ni un goût « milieu » (AUC hold-out simulée
 * étiquetée : 0,44/0,54 en linéaire, 0,74–0,80 avec carrés +
 * interactions énergie×complexité, BPM×densité, énergie×BPM, sans
 * perte sur les goûts linéaires 0,95). Les 6 premières dimensions
 * gardent leur sens (la 6e, fantôme, reste à poids 0) ; les termes
 * quadratiques suivent. Swing sans carré : préférence monotone.
 */
export function expandReward(x: number[]): number[] {
  if (x.length < 5) return x;
  const [e, c, b, s, d] = x as [number, number, number, number, number];
  return [e, c, b, s, d, x[5] ?? 0, e * e, c * c, b * b, d * d, e * c, b * d, e * b];
}

export function trainRewardModel(samples: RewardSample[]): RewardModel | null {
  const positives = samples.filter((s) => s.y === 1).length;
  if (samples.length < 16 || positives < 4 || samples.length - positives < 4) return null;
  const rows = samples.map((s) => ({ ...s, x: expandReward(s.x) }));
  const dim = rows[0].x.length;
  const weights = new Array(dim).fill(0);
  let bias = 0;
  const lr = 0.4;
  const l2 = 0.02;
  const totalW = rows.reduce((a, s) => a + (s.w ?? 1), 0) || rows.length;
  for (let iter = 0; iter < 400; iter++) {
    const grad = new Array(dim).fill(0);
    let gradBias = 0;
    for (const s of rows) {
      const z = bias + s.x.reduce((a, v, i) => a + v * weights[i], 0);
      const p = 1 / (1 + Math.exp(-z));
      const err = (p - s.y) * (s.w ?? 1);
      for (let i = 0; i < dim; i++) grad[i] += err * s.x[i];
      gradBias += err;
    }
    for (let i = 0; i < dim; i++) weights[i] -= lr * (grad[i] / totalW + l2 * weights[i]);
    bias -= lr * (gradBias / totalW);
  }
  return {
    weights: weights.map((w) => Math.round(w * 10000) / 10000),
    bias: Math.round(bias * 10000) / 10000,
    samples: samples.length,
  };
}

export function predictReward(model: RewardModel, f: CandidateFeatures): number {
  const x = model.weights.length > 6 ? expandReward(rewardVector(f)) : rewardVector(f);
  const z = model.bias + x.reduce((a, v, i) => a + v * (model.weights[i] ?? 0), 0);
  return 1 / (1 + Math.exp(-z));
}

/** AUC (Mann-Whitney) d'un prédicteur sur des échantillons étiquetés. */
export function aucScore(samples: RewardSample[], predict: (x: number[]) => number): number {
  const pos = samples.filter((s) => s.y === 1).map((s) => predict(s.x));
  const neg = samples.filter((s) => s.y === 0).map((s) => predict(s.x));
  if (!pos.length || !neg.length) return 0.5;
  let wins = 0;
  for (const p of pos) for (const n of neg) wins += p > n ? 1 : p === n ? 0.5 : 0;
  return wins / (pos.length * neg.length);
}

function rewardModelFor(taste: Taste, genreId?: string): TasteBias['reward'] {
  const all = Object.values(taste.verdicts ?? {});
  const samples: RewardSample[] = all
    .map((v, i) => ({ v, w: Math.pow(0.5, (all.length - 1 - i) / 8) }))
    .filter(({ v }) => (!genreId || v.genre === genreId) && v.features)
    .map(({ v, w }) => ({
      x: rewardVector(v.features!), y: v.liked ? 1 as const : 0 as const, w,
    }));
  const model = trainRewardModel(samples);
  return model ?? undefined;
}

/**
 * Ce qu'une retouche demandée en français apprend au goût : des penchants
 * directionnels seulement, jamais une interprétation inventée. Renvoie les
 * décalages de score à appliquer (bornés par recordCorrection).
 */
export function correctionLeans(instruction: string): { energy: number; complexity: number; labels: string[] } {
  // Apostrophe typographique du clavier mobile = même retouche.
  const t = instruction.toLowerCase().replace(/’/g, "'");
  // Refus en queue (inf22) : « plus sombre, non » apprenait la
  // direction refusée. Un refus n'apprend rien, n'inverse pas.
  if (/,\s*(?:non|surtout pas|pas question|jamais)\s*[.!…]*$/.test(t)) return { energy: 0, complexity: 0, labels: [] };
  let energy = 0;
  let complexity = 0;
  // Labels signés (inf17) : le filtre final ne garde que ceux alignés
  // sur le net de l'axe — « plus sombre mais plus énergique » (net
  // +0,5) journalisait aussi « plus sombre », leçon inverse du net.
  const signed: Array<{ label: string; axis: 'e' | 'c'; sign: number }> = [];
  const pushLabel = (label: string, axis: 'e' | 'c', sign: number) => {
    if (!signed.some((s) => s.label === label)) signed.push({ label, axis, sign });
  };
  // Concepts directionnels + modificateur lu AVANT le concept : avant,
  // « pas plus simple » apprenait « plus simple » (l'inverse demandé),
  // « moins énergique » / « trop chargé » n'apprenaient rien et
  // « pas de rolls » apprenait « plus de rolls ». Signes : plus = sens
  // du concept, moins/sans/pas de/trop = sens inverse, pas plus = rien
  // (refus, pas une direction). Source unique goût + cerveau.
  const concepts: Array<[string, 'e' | 'c', number, string, string]> = [
    // Féminin et noms d'axe (inf23, sondés) : « plus chargée/
    // agressive/dansante/joyeuse/posée/forte/douce », « plus de
    // douceur/luminosité/agressivité/espace » n'apprenaient rien —
    // le concept ne connaissait que le masculin singulier.
    ['simple|minimal(?:e)?|[ée]pur[ée]e?|all[ée]g[ée]e?|d[ée]pouill[ée]e?|a[ée]r[ée]e?|silence|espace',
      'c', -1, 'plus simple', 'plus chargé'],
    ['charg[ée]e?|complexe|riche|technique|dense|notes?',
      'c', 1, 'plus chargé', 'plus simple'],
    ['calme|chill|doux|douce|douceur|planant(?:e)?|pos[ée]e?', 'e', -1, 'plus calme', 'plus énergique'],
    ['[ée]nergique|[ée]nergie|dansant(?:e)?|hype|punch|fort(?:e)?|agressi(?:f|ve|fs|ves)|agressivit[ée]',
      'e', 1, 'plus énergique', 'plus calme'],
    ['sombre', 'e', -0.5, 'plus sombre', 'plus lumineux'],
    ['lumineu(?:x|se)|joyeu(?:x|se)|luminosit[ée]', 'e', 0.5, 'plus lumineux', 'plus sombre'],
    ['rolls?', 'c', 1, 'plus de rolls', 'moins de rolls'],
    ['complexit[ée]', 'c', 1, 'plus chargé', 'plus simple'],
  ];
  for (const [source, axis, dir, labelPlus, labelMinus] of concepts) {
    // « pas assez sombre » = en vouloir plus, « zéro roll » = aucun
    // (inf18) : aucun des deux n'apprenait rien.
    const m = t.match(new RegExp(
      `\\b(pas plus|pas trop|pas assez|plus jamais|jamais de|trop|plus|moins|davantage|sans|aucune?|zéro|zero|pas (?:de|d['’]|un|une))(?:\\s+(?:de\\s+|d['’]\\s*)?|\\s*)(?<![a-zà-ÿ])(?:${source})(?![a-zà-ÿ])`));
    if (!m) continue;
    const modifier = m[1]!;
    if (modifier === 'pas plus') continue; // refus : aucune direction inventée
    // Négation composée (inf17, sondée) : « jamais plus de rolls »,
    // « ne mets plus de rolls », « plus jamais de rolls » apprenaient
    // « plus de rolls » — l'inverse exact. Le « ne/jamais » de la même
    // proposition inverse le « plus » ; « pas moins simple » (double
    // négation) n'apprend rien plutôt que « plus chargé ».
    const clauseBefore = t.slice(Math.max(0, m.index! - 32), m.index!)
      .split(/[,;]|\bmais\b/).pop()!;
    if ((modifier === 'moins' || modifier === 'trop')
      && /\b(?:pas|non)\s*$/.test(clauseBefore)) continue;
    // Refus « non » (inf21) : « non plus sombre », « non, plus de
    // rolls » apprenaient la direction refusée. Un refus n'apprend
    // rien, il n'inverse pas non plus (comme « pas plus »).
    // Refus élargi (inf22) : « non merci plus sombre », « pas
    // question de plus sombre », « non moins sombre » apprenaient
    // la direction refusée, quel que soit le modificateur.
    if (/(?:\bnon|\bpas question)(?:\s+(?:merci|de))?[\s,]*$/.test(
      t.slice(Math.max(0, m.index! - 32), m.index!))) continue;
    const negatedPlus = (modifier === 'plus' || modifier === 'davantage')
      && /\b(?:ne|n['’]|jamais)\b/.test(clauseBefore);
    const sign = modifier === 'plus jamais' || negatedPlus
      ? -dir
      : modifier === 'plus' || modifier === 'davantage' || modifier === 'pas assez' ? dir : -dir;
    if (axis === 'e') energy += sign; else complexity += sign;
    pushLabel(sign === dir ? labelPlus : labelMinus, axis, sign);
  }
  // Verbes nus sans modificateur (« simplifie », « apaise »…), jamais
  // niés (inf16) : « ne simplifie pas », « pas simplifier »,
  // « simplifie pas trop » apprenaient la direction refusée — un
  // refus borné n'apprend rien, il n'inverse pas non plus.
  const verbs: Array<[string, 'e' | 'c', number, string]> = [
    ['simplifie[rz]?|[ée]pure[rz]?|all[èe]ge[rz]?|d[ée]pouille[rz]?', 'c', -1, 'plus simple'],
    ['densifie[rz]?|remplis', 'c', 1, 'plus chargé'],
    ['apaise[rz]?|adoucis|calme le jeu', 'e', -1, 'plus calme'],
    // Impératifs naturels (inf18) : « calme-le », « enlève tous les
    // rolls », « ajoute plein de rolls », « évite les rolls »
    // n'apprenaient rien. « calme » adjectif seul ne matche pas :
    // objet/pronom exigé, aucun penchant inventé sur « c'est calme ».
    ['calme(?:-le|-la|-moi| le morceau| ce morceau| ça| ca)', 'e', -1, 'plus calme'],
    ['(?:enl[èe]ve|retire|vire)(?:-moi)? (?:tous les |toutes les |les |des )?rolls', 'c', -1, 'moins de rolls'],
    ['(?:enl[èe]ve|retire|vire)(?:-moi)? (?:toutes les |les |des )?notes', 'c', -1, 'plus simple'],
    ['(?:ajoute|mets)(?:-moi)? (?:plein de |des |les )?rolls', 'c', 1, 'plus de rolls'],
    ['(?:ajoute|mets)(?:-moi)? (?:plein de |des |les )?notes', 'c', 1, 'plus chargé'],
    ['[ée]vite (?:les |des )?rolls', 'c', -1, 'moins de rolls'],
    ['[ée]vite (?:les |des )?notes', 'c', -1, 'plus simple'],
    // « arrête les rolls », « évite de mettre des rolls » (inf19).
    ['(?:arr[êe]te|stoppe|stop)(?:-moi)? (?:de (?:mettre|ajouter) )?(?:les |des )?rolls', 'c', -1, 'moins de rolls'],
    ['(?:arr[êe]te|stoppe|stop)(?:-moi)? de (?:mettre|ajouter) (?:des |les )?notes', 'c', -1, 'plus simple'],
    ['[ée]vite de (?:mettre|ajouter) (?:des |les )?rolls', 'c', -1, 'moins de rolls'],
    ['[ée]vite de (?:mettre|ajouter) (?:des |les )?notes', 'c', -1, 'plus simple'],
    // Axe nommé par le verbe (inf20) : « monte/baisse l'énergie »,
    // « monte la complexité », « énergise-le » routait en retouche
    // mais n'apprenait aucune direction. « monte pas l'énergie »
    // (négation orale intercalée) n'apprend rien : lookahead pas.
    ['monte(?! pas)(?:-moi)? (?:l\'[ée]nergie|en [ée]nergie)', 'e', 1, 'plus énergique'],
    ['baisse(?! pas)(?:-moi)? (?:l\'[ée]nergie|en [ée]nergie)', 'e', -1, 'plus calme'],
    ['monte(?! pas)(?:-moi)? (?:la|en) complexit[ée]', 'c', 1, 'plus chargé'],
    ['baisse(?! pas)(?:-moi)? (?:la|en) complexit[ée]', 'c', -1, 'plus simple'],
    ['[ée]nergise[rz]?', 'e', 1, 'plus énergique'],
    // Verbes nus restants (inf22) : « supprime/efface/coupe les
    // rolls », « arrête les notes », « augmente/diminue/réduis
    // l'énergie/la complexité » routait sans rien apprendre.
    ['(?:supprime[rz]?|efface[rz]?|coupe[rz]?)(?:-moi)? (?:tous les |toutes les |les |des )?rolls', 'c', -1, 'moins de rolls'],
    ['(?:arr[êe]te|stoppe|stop)(?:-moi)? (?:les |des )?notes', 'c', -1, 'plus simple'],
    ['augmente(?! pas)(?:-moi)? (?:l\'[ée]nergie|en [ée]nergie)', 'e', 1, 'plus énergique'],
    ['(?:diminue|r[ée]duis)(?! pas)(?:-moi)? (?:l\'[ée]nergie|en [ée]nergie)', 'e', -1, 'plus calme'],
    ['augmente(?! pas)(?:-moi)? (?:la|en) complexit[ée]', 'c', 1, 'plus chargé'],
    ['(?:diminue|r[ée]duis)(?! pas)(?:-moi)? (?:la|en) complexit[ée]', 'c', -1, 'plus simple'],
  ];
  for (const [source, axis, delta, label] of verbs) {
    // Pas de \b en tête (inf18) : frontière ASCII, « évite » en
    // début de phrase ne matchait jamais (é = non-mot).
    const m = t.match(new RegExp(`(?:^|[^a-zà-ÿ0-9])(?:${source})(?![a-zà-ÿ])`));
    if (!m || signed.some((s) => s.label === label)) continue;
    const before = t.slice(Math.max(0, m.index! - 24), m.index!)
      + (/^[^a-zà-ÿ0-9]/.test(m[0]) ? ' ' : '');
    const after = t.slice(m.index! + m[0].length, m.index! + m[0].length + 20);
    // Refus sans « ne…pas » (inf17) : « évite de simplifier »,
    // « arrête de densifier », « inutile de simplifier »,
    // « simplifie surtout pas » apprenaient la direction refusée.
    if (/(?:^|\s)(?:ne|n['’]|pas|jamais|sans|non|[ée]vite[rz]?|arr[êe]te[rz]?|inutile|pas la peine|pas question)\s*(?:\w+\s+)?$/.test(before)
      || /^\s+(?:(?:surtout|vraiment|absolument)\s+)?(?:pas|plus|jamais)\b/.test(after)) continue;
    if (axis === 'e') energy += delta; else complexity += delta;
    pushLabel(label, axis, delta);
  }
  // Une phrase = un pas par axe au plus (inf16) : « plus simple et
  // moins chargé » comptait double côté goût (-2) alors que le
  // cerveau plafonnait à -1 — même retouche, deux doses. Contradiction
  // sur un axe (« plus chargé mais plus simple ») = net nul et aucun
  // label : avant, le cerveau journalisait une correction 0/0.
  const capAxis = (v: number) => Math.max(-1, Math.min(1, v));
  energy = capAxis(energy);
  complexity = capAxis(complexity);
  return {
    energy, complexity,
    labels: signed
      .filter(({ axis, sign }) => {
        const net = axis === 'e' ? energy : complexity;
        return net !== 0 && Math.sign(sign) === Math.sign(net);
      })
      .map(({ label }) => label),
  };
}

/** Copie mutable du goût d'un style (ou style vierge). */
function copyGenreTaste(taste: Taste, genreId: string): GenreTaste {
  const current = taste.genres[genreId];
  return current
    ? { ...current, lanes: { ...current.lanes }, presets: { ...current.presets },
        ...(current.moods ? { moods: { ...current.moods } } : {}),
        ...(current.subgenres ? { subgenres: { ...current.subgenres } } : {}),
        ...(current.bandit ? { bandit: Object.fromEntries(Object.entries(current.bandit).map(([k, v]) => [k, { ...v }])) } : {}) }
    : { likes: 0, dislikes: 0, lanes: {}, presets: {}, bpm: null };
}

/** Enregistre une retouche réussie comme signal de goût du style. */
export function recordCorrection(taste: Taste, genreId: string, instruction: string): { taste: Taste; labels: string[] } {
  const { energy, complexity, labels } = correctionLeans(instruction);
  if (!energy && !complexity) return { taste, labels: [] };
  // Sans genre (projet manuel/libre sans ancre) : bucket « libre »,
  // agrégé par freeBiasFor — avant, la retouche était perdue côté goût.
  const bucket = genreId || 'libre';
  const g = copyGenreTaste(taste, bucket);
  g.leans = {
    energy: clamp((g.leans?.energy ?? 0) + energy, -6, 6),
    complexity: clamp((g.leans?.complexity ?? 0) + complexity, -6, 6),
  };
  return { taste: { ...taste, genres: { ...taste.genres, [bucket]: g } }, labels };
}

/**
 * Apprend des verrous manuels présents dans le projet : les valeurs
 * d'envoi reverb/delay que Lorenzo a verrouillées contre les agents sont
 * ses valeurs de référence pour ce style (moyenne glissante bornée).
 */
export function recordManualLocks(taste: Taste, p: Project): { taste: Taste; learned: string[] } {
  const genreId = p.genre ?? '';
  if (!genreId) return { taste, learned: [] };
  const values: { reverb: number[]; delay: number[] } = { reverb: [], delay: [] };
  for (const track of p.tracks) {
    const locked = track.mixer.lockedFxParams ?? [];
    if (locked.includes('reverb') && Number.isFinite(track.mixer.reverb)) values.reverb.push(clamp(track.mixer.reverb, 0, 1));
    if (locked.includes('delay') && Number.isFinite(track.mixer.delay)) values.delay.push(clamp(track.mixer.delay, 0, 1));
  }
  if (!values.reverb.length && !values.delay.length) return { taste, learned: [] };
  const g = copyGenreTaste(taste, genreId);
  const fx = { ...(g.fx ?? { samples: 0 }) };
  const learned: string[] = [];
  for (const key of ['reverb', 'delay'] as const) {
    if (!values[key].length) continue;
    const mean = values[key].reduce((a, v) => a + v, 0) / values[key].length;
    fx[key] = r3(fx[key] === undefined ? mean : fx[key]! * 0.6 + mean * 0.4);
    learned.push(`${key} ≈ ${Math.round(fx[key]! * 100)} %`);
  }
  fx.samples = Math.min(1000, fx.samples + 1);
  g.fx = fx;
  return { taste: { ...taste, genres: { ...taste.genres, [genreId]: g } }, learned };
}

/**
 * Résumé de goût pour un moteur génératif (gateway/Claude), construit
 * depuis les signaux réels de Lorenzo. Musique du monde : le profil
 * Spotify (rap FR) est une référence parmi d'autres, jamais le centre ;
 * aucune parole, jamais.
 */
export function crewTastePrompt(taste: Taste, genreId: string): string {
  const g = taste.genres[genreId];
  // Les clés lanes/presets peuvent venir d'un profil de goût importé
  // (CrewLink) : ce sont des données, jamais des instructions — aplanies,
  // délimiteurs neutralisés, tronquées avant d'entrer dans le prompt
  // système (même discipline que untrustedText, audit vague 4).
  const safeKey = (k: string) => k
    // eslint-disable-next-line no-control-regex -- on retire précisément les caractères de contrôle d'une clé tierce
    .replace(/[\u0000-\u001f\u007f«»]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  const top = (scores: Record<string, number> | undefined) => Object.entries(scores ?? {})
    .filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => safeKey(k)).filter(Boolean);
  const lanes = top(g?.lanes);
  const presets = top(g?.presets);
  const parts = [
    'Application de musique du monde : ne centre pas les choix sur un genre.',
    'Aucune fonction liée aux paroles.',
  ];
  if (lanes.length) parts.push(`Directions aimées : ${lanes.join(', ')}.`);
  const subs = top(g?.subgenres);
  if (subs.length) parts.push(`Sous-genres aimés : ${subs.join(', ')}.`);
  if (presets.length) parts.push(`Instruments aimés : ${presets.join(', ')}.`);
  if (g?.leans?.complexity) parts.push(g.leans.complexity < 0 ? 'Ses retouches demandent plus simple/épuré.' : 'Ses retouches demandent plus chargé/riche.');
  if (g?.leans?.energy) parts.push(g.leans.energy < 0 ? 'Ses retouches demandent plus calme.' : 'Ses retouches demandent plus énergique.');
  parts.push('Son écoute Spotify est une référence parmi d’autres, pas un modèle.');
  return parts.join(' ');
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

/** Ambiance apprise d'un style : beats aimés d'abord, pont goût ensuite. */
export function favouriteMood(taste: Taste, genreId: string): string | null {
  const learned = Object.entries(taste.genres[genreId]?.moods ?? {})
    .filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0];
  if (learned) return learned[0];
  const bridged = Object.entries(taste.moodAffinities ?? {})
    .filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0];
  return bridged ? bridged[0] : null;
}

/**
 * Sous-genre le plus aimé (score ≥ 2, tous genres confondus, famille
 * optionnelle par préfixe d'id) : le défaut intelligent de l'auto-crew
 * et de l'écran Créer. Un verrou de Lorenzo prime toujours dessus.
 */
export function favouriteSubgenre(taste: Taste, family?: string): { id: string; score: number } | null {
  let best: { id: string; score: number } | null = null;
  for (const g of Object.values(taste.genres)) {
    for (const [id, score] of Object.entries(g.subgenres ?? {})) {
      if (family && !id.startsWith(`${family}-`)) continue;
      if (score >= 2 && (!best || score > best.score)) best = { id, score };
    }
  }
  return best;
}

/** Genre d'affinité maximale du pont goût (hors verdicts), sinon null. */
export function topAffinityGenre(taste: Taste, genreIds: readonly string[]): string | null {
  let best: string | null = null;
  let bestScore = 0;
  for (const id of genreIds) {
    const score = taste.affinities?.[id] ?? 0;
    if (score > bestScore) { best = id; bestScore = score; }
  }
  return best;
}

/**
 * Score appris d'un sous-genre (tous genres confondus, le plus fort en
 * valeur absolue) : négatif = Lorenzo l'a rejeté, l'auto-crew doit
 * l'éviter au lieu de le reproposer en rotation aveugle.
 */
export function subgenreTasteScore(taste: Taste, subgenreId: string): number {
  let best = 0;
  for (const g of Object.values(taste.genres)) {
    const v = g.subgenres?.[subgenreId] ?? 0;
    if (Math.abs(v) > Math.abs(best)) best = v;
  }
  return best;
}

/** Score appris d'une ambiance dans un style (négatif = rejetée). */
export function moodTasteScore(taste: Taste, genreId: string, mood: string): number {
  return taste.genres[genreId]?.moods?.[mood] ?? 0;
}

export function tasteCount(taste: Taste): number {
  return Object.values(taste.genres).reduce((a, g) => a + g.likes + g.dislikes, 0);
}

const MAX_TASTE_GENRES = 64;
const MAX_TASTE_SCORES = 128;

const badTasteKey = (key: string) =>
  // eslint-disable-next-line no-control-regex -- frontière d'import : les caractères de contrôle sont précisément ce qu'on refuse/retire
  !key || key.length > 120 || /[\u0000-\u001f\u007f]/.test(key);

function cleanScores(raw: unknown, lo = -4, hi = 6): Record<string, number> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_TASTE_SCORES) break;
    if (badTasteKey(key)) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    out[key] = clamp(value, lo, hi);
  }
  return out;
}

function cleanBandit(raw: unknown): GenreTaste['bandit'] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const out: NonNullable<GenreTaste['bandit']> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= 96) break;
    if (badTasteKey(key)) continue;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue;
    const arm = value as Record<string, unknown>;
    if (typeof arm.pulls !== 'number' || !Number.isFinite(arm.pulls)) continue;
    if (typeof arm.reward !== 'number' || !Number.isFinite(arm.reward)) continue;
    out[key] = {
      pulls: clamp(arm.pulls, 0, 10000),
      reward: clamp(arm.reward, -10000, 10000),
    };
  }
  return Object.keys(out).length ? out : undefined;
}

function cleanFeatures(raw: unknown): CandidateFeatures | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const f = raw as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fallback;
  return {
    energy: num(f.energy, 0, 1, 0.5),
    complexity: num(f.complexity, 0, 1, 0.5),
    bpm: num(f.bpm, 20, 400, 120),
    swing: num(f.swing, 0, 100, 50),
    density: num(f.density, 0, 500, 0),
    globalScore: typeof f.globalScore === 'number' && Number.isFinite(f.globalScore)
      ? clamp(f.globalScore, 0, 100) : undefined,
    structure: f.structure === 'loop' ? 'loop' : 'song',
    worldBlueprintId: typeof f.worldBlueprintId === 'string' && f.worldBlueprintId.length <= 80
      ? f.worldBlueprintId : undefined,
  };
}

/**
 * Frontière de confiance pour un profil de goût relu du stockage ou reçu
 * d'une autre app CrewOS : seuls les champs connus survivent, les compteurs
 * et scores sont bornés, et aucun champ arbitraire (secret compris) ne passe.
 */
export function normalizeTaste(raw: unknown): Taste {
  const rec = (x: unknown): Record<string, unknown> | null =>
    typeof x === 'object' && x !== null && !Array.isArray(x)
      ? x as Record<string, unknown> : null;
  const root = rec(raw);
  if (!root) return emptyTaste();
  const source = rec(root.genres);
  if (!source) return emptyTaste();
  const genres: Record<string, GenreTaste> = {};
  for (const [genre, value] of Object.entries(source)) {
    if (Object.keys(genres).length >= MAX_TASTE_GENRES) break;
    if (genre.length > 80 || badTasteKey(genre)) continue;
    const g = rec(value);
    if (!g) continue;
    const count = (v: unknown): number =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100000, Math.round(v))) : 0;
    const rawLeans = rec(g.leans);
    const leanScore = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? clamp(Math.round(v * 2) / 2, -6, 6) : 0; // demi-pas sombre/lumineux préservés (avant : -0,5 arrondi à 0, perdu à la relecture)
    const rawFx = rec(g.fx);
    const fxValue = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 1) : undefined;
    const moods = cleanScores(g.moods, -6, 12);
    const subgenres = cleanScores(g.subgenres);
    const bandit = cleanBandit(g.bandit);
    genres[genre] = {
      likes: count(g.likes),
      dislikes: count(g.dislikes),
      lanes: cleanScores(g.lanes),
      presets: cleanScores(g.presets),
      bpm: typeof g.bpm === 'number' && Number.isFinite(g.bpm) ? Math.max(20, Math.min(400, Math.round(g.bpm))) : null,
      ...(rawLeans && (leanScore(rawLeans.energy) !== 0 || leanScore(rawLeans.complexity) !== 0)
        ? { leans: { energy: leanScore(rawLeans.energy), complexity: leanScore(rawLeans.complexity) } } : {}),
      ...(rawFx && count(rawFx.samples) > 0
        ? { fx: { reverb: fxValue(rawFx.reverb), delay: fxValue(rawFx.delay), samples: count(rawFx.samples) } } : {}),
      ...(Object.keys(moods).length
        ? { moods } : {}),
      ...(Object.keys(subgenres).length ? { subgenres } : {}),
      ...(bandit ? { bandit } : {}),
    };
  }
  const verdicts: Record<string, TasteVerdict> = {};
  const rawVerdicts = rec(root.verdicts);
  if (rawVerdicts) {
    // Plafond sur les PLUS RÉCENTS datés (inf15) : avant, les 500
    // premières entrées du fichier survivaient et un journal importé
    // de 600 verdicts perdait précisément les 100 plus récents.
    const entries = Object.entries(rawVerdicts)
      .sort((x, y) => {
        const at = (v: unknown) => {
          const r = rec(v);
          return r && typeof r.at === 'number' && Number.isFinite(r.at) ? r.at : 0;
        };
        return at(x[1]) - at(y[1]);
      })
      .slice(-MAX_TASTE_VERDICTS);
    for (const [key, value] of entries) {
      const v = rec(value);
      if (!key || key.length > 280 || !v) continue;
      if (typeof v.genre !== 'string' || !v.genre || v.genre.length > 80) continue;
      if (typeof v.liked !== 'boolean') continue;
      const features = cleanFeatures(v.features);
      verdicts[key] = {
        genre: v.genre,
        mood: typeof v.mood === 'string' && v.mood.length <= 40 ? v.mood : undefined,
        subgenre: typeof v.subgenre === 'string' && v.subgenre.length <= 60 ? v.subgenre : undefined,
        lane: typeof v.lane === 'string' && v.lane.length <= 120 ? v.lane : undefined,
        presets: Array.isArray(v.presets)
          ? v.presets.filter((x): x is string => typeof x === 'string' && x.length <= 120).slice(0, 16)
          : [],
        bpm: typeof v.bpm === 'number' && Number.isFinite(v.bpm) ? Math.max(20, Math.min(400, Math.round(v.bpm))) : 120,
        liked: v.liked,
        ...(typeof v.scale === 'string' && v.scale.length <= 40 ? { scale: v.scale } : {}),
        ...(typeof v.at === 'number' && Number.isFinite(v.at) && v.at > 0 ? { at: Math.min(v.at, 4102444800000) } : {}),
        ...(features ? { features } : {}),
        ...(Array.isArray(v.freeSources)
          ? {
              freeSources: v.freeSources
                .filter((x): x is string => typeof x === 'string' && x.length <= 80)
                .slice(0, 4),
            }
          : {}),
      };
    }
  }
  const cleanAffinities = (rawAff: unknown): Record<string, number> => {
    const aff = rec(rawAff);
    if (!aff) return {};
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(aff)) {
      if (Object.keys(out).length >= 64) break;
      if (key.length > 80 || badTasteKey(key)) continue;
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue;
      out[key] = Math.round(clamp(value, 0, 10) * 100) / 100;
    }
    return out;
  };
  const rawBlind = rec(root.blind);
  const blindNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? clamp(v, -6, 6) : 0;
  const rawDuels = rec(rawBlind?.duels);
  const duels: NonNullable<Taste['blind']>['duels'] = {};
  if (rawDuels) {
    // Même règle que le journal : les 32 duels les plus récents datés.
    const duelEntries = Object.entries(rawDuels)
      .sort((x, y) => {
        const at = (v: unknown) => {
          const r = rec(v);
          return r && typeof r.at === 'number' && Number.isFinite(r.at) ? r.at : 0;
        };
        return at(x[1]) - at(y[1]);
      })
      .slice(-32);
    for (const [key, value] of duelEntries) {
      const d = rec(value);
      if (!key || key.length > 600 || badTasteKey(key) || !d) continue;
      if (typeof d.winner !== 'string' || !d.winner || d.winner.length > 280) continue;
      const steps: Record<string, number> = {};
      const rawSteps = rec(d.steps);
      for (const dim of ['energy', 'complexity', 'density', 'swing', 'bpm']) {
        const v = rawSteps?.[dim];
        if (typeof v === 'number' && Number.isFinite(v) && v !== 0) steps[dim] = clamp(v, -1, 1);
      }
      duels[key] = { winner: d.winner, steps, ...(typeof d.at === 'number' && Number.isFinite(d.at) && d.at > 0 ? { at: Math.min(d.at, 4102444800000) } : {}) };
    }
  }
  const blind = rawBlind && typeof rawBlind.battles === 'number' && rawBlind.battles > 0
    ? {
        battles: Math.min(100000, Math.round(rawBlind.battles)),
        energy: blindNum(rawBlind.energy), complexity: blindNum(rawBlind.complexity),
        density: blindNum(rawBlind.density), swing: blindNum(rawBlind.swing), bpm: blindNum(rawBlind.bpm),
        ...(Object.keys(duels).length ? { duels } : {}),
      }
    : undefined;
  const affinities = cleanAffinities(root.affinities);
  const moodAffinities = cleanAffinities(root.moodAffinities);
  const signature = normalizeSignature(root.signature);
  return {
    version: 1, genres,
    ...(Object.keys(verdicts).length ? { verdicts } : {}),
    ...(Object.keys(affinities).length ? { affinities } : {}),
    ...(Object.keys(moodAffinities).length ? { moodAffinities } : {}),
    ...(typeof root.affinitySource === 'string' && root.affinitySource.length <= 120
      ? { affinitySource: root.affinitySource } : {}),
    ...(blind ? { blind } : {}),
    ...(signature ? { signature } : {}),
  };
}

/**
 * Fusion additive d'un goût importé. À appliquer une seule fois par bundle :
 * réimporter le même fichier ne doit pas compter les mêmes avis en double
 * (l'écran CrewOS mémorise le bundle déjà appliqué).
 */
export function mergeTaste(local: Taste, imported: Taste): Taste {
  const a = normalizeTaste(local);
  const b = normalizeTaste(imported);
  // Verdicts déjà présents des deux côtés (même clé de version, même
  // avis, inf16) : le journal fusionné les dédupliquait mais les
  // compteurs s'additionnaient — réimporter un goût déjà synchronisé
  // doublait les « gardés » du récap sans aucun verdict nouveau. La
  // part importée déjà comptée localement est retirée des compteurs
  // (et des duels A/B ci-dessous) ; le disjoint s'additionne comme
  // avant, l'historique hors journal reste additif (documenté).
  const overlap = new Map<string, { likes: number; dislikes: number }>();
  for (const [key, verdict] of Object.entries(b.verdicts ?? {})) {
    const existing = a.verdicts?.[key];
    if (!existing || existing.liked !== verdict.liked || existing.genre !== verdict.genre) continue;
    const o = overlap.get(verdict.genre) ?? { likes: 0, dislikes: 0 };
    if (verdict.liked) o.likes++; else o.dislikes++;
    overlap.set(verdict.genre, o);
  }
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
    const o = overlap.get(genre) ?? { likes: 0, dislikes: 0 };
    const importedLikes = Math.max(0, g.likes - o.likes);
    const likes = current.likes + importedLikes;
    const wA = Math.max(1, current.likes);
    const wB = Math.max(1, importedLikes);
    const bpm = current.bpm !== null && g.bpm !== null
      ? Math.round((current.bpm * wA + g.bpm * wB) / (wA + wB))
      : current.bpm ?? g.bpm;
    const mergeFx = (): GenreTaste['fx'] => {
      const a = current.fx; const b = g.fx;
      if (!a) return b ? { ...b } : undefined;
      if (!b) return { ...a };
      const avg = (x: number | undefined, y: number | undefined) =>
        x !== undefined && y !== undefined ? r3((x * a.samples + y * b.samples) / (a.samples + b.samples)) : x ?? y;
      return { reverb: avg(a.reverb, b.reverb), delay: avg(a.delay, b.delay), samples: a.samples + b.samples };
    };
    const mergeBandit = (): GenreTaste['bandit'] => {
      const out: NonNullable<GenreTaste['bandit']> = {};
      for (const source of [current.bandit ?? {}, g.bandit ?? {}]) {
        for (const [arm, v] of Object.entries(source)) {
          const cur = out[arm] ?? { pulls: 0, reward: 0 };
          out[arm] = {
            pulls: Math.min(10000, cur.pulls + v.pulls),
            reward: clamp(cur.reward + v.reward, -10000, 10000),
          };
        }
      }
      return Object.keys(out).length ? out : undefined;
    };
    const bandit = mergeBandit();
    genres[genre] = {
      likes,
      dislikes: current.dislikes + Math.max(0, g.dislikes - o.dislikes),
      lanes: mergeScores(current.lanes, g.lanes),
      presets: mergeScores(current.presets, g.presets),
      // ent-fiab : la fusion perdait humeurs et sous-genres appris
      // dès que le genre existait des deux côtés.
      ...(current.moods || g.moods
        ? { moods: mergeScores(current.moods ?? {}, g.moods ?? {}) } : {}),
      ...(current.subgenres || g.subgenres
        ? { subgenres: mergeScores(current.subgenres ?? {}, g.subgenres ?? {}) } : {}),
      ...(bandit ? { bandit } : {}),
      bpm,
      leans: {
        energy: clamp((current.leans?.energy ?? 0) + (g.leans?.energy ?? 0), -6, 6),
        complexity: clamp((current.leans?.complexity ?? 0) + (g.leans?.complexity ?? 0), -6, 6),
      },
      fx: mergeFx(),
    };
  }
  // Duels déjà tranchés des deux côtés (même paire) : compteur et pas
  // importés déjà comptés retirés, comme les verdicts ci-dessus.
  const duelOverlap = Object.entries(b.blind?.duels ?? {})
    .filter(([key]) => a.blind?.duels?.[key]);
  const blindSum = (key: 'energy' | 'complexity' | 'density' | 'swing' | 'bpm') =>
    clamp((a.blind?.[key] ?? 0) + (b.blind?.[key] ?? 0)
      - duelOverlap.reduce((sum, [, d]) => sum + (d.steps[key] ?? 0), 0), -6, 6);
  const duels = { ...(b.blind?.duels ?? {}), ...(a.blind?.duels ?? {}) };
  const blind = (a.blind || b.blind)
    ? {
        battles: (a.blind?.battles ?? 0)
          + Math.max(0, (b.blind?.battles ?? 0) - duelOverlap.length),
        energy: blindSum('energy'), complexity: blindSum('complexity'),
        density: blindSum('density'), swing: blindSum('swing'), bpm: blindSum('bpm'),
        ...(Object.keys(duels).length ? { duels } : {}),
      }
    : undefined;
  // Journal des verdicts fusionné (cerveau4) : avant, seul le local
  // survivait — les compteurs importés montaient mais le goût libre
  // (exemplaires, sources, humeurs du journal) n'apprenait rien de
  // l'import. Local prioritaire à clé égale, plafond sur les récents.
  // Plafond sur les plus récents DATÉS (inf15) : l'ordre d'insertion
  // mettait l'importé d'abord et évictiait ses verdicts les plus
  // récents au profit d'anciens verdicts locaux.
  const verdictEntries = Object.entries({ ...(b.verdicts ?? {}), ...(a.verdicts ?? {}) })
    .sort((x, y) => (x[1].at ?? 0) - (y[1].at ?? 0))
    .slice(-MAX_TASTE_VERDICTS);
  return normalizeTaste({
    version: 1, genres, verdicts: Object.fromEntries(verdictEntries),
    affinities: a.affinities, moodAffinities: a.moodAffinities,
    affinitySource: a.affinitySource,
    ...(blind ? { blind } : {}),
    // signature : le profil local prime, l'importé ne remplit qu'un vide
    ...(a.signature ?? b.signature ? { signature: a.signature ?? b.signature } : {}),
  });
}

/**
 * Récap visible de ce que les agents ont appris de Lorenzo :
 * verdicts garder/jeter/j'aime par style, directions et instruments
 * préférés/évités, tempo aimé, penchants des retouches. Faits du
 * Taste local uniquement, aucune invention ; vide = dit comme tel.
 */
export function tasteRecap(taste: Taste): string[] {
  const lines: string[] = [];
  const genres = Object.entries(taste.genres)
    .filter(([, g]) => g.likes + g.dislikes > 0
      || (g.leans && (g.leans.energy !== 0 || g.leans.complexity !== 0))
      || (g.fx && g.fx.samples > 0))
    .sort((a, b) => (b[1].likes + b[1].dislikes) - (a[1].likes + a[1].dislikes));
  // « Rien appris » seulement si vraiment rien (inf15) : une retouche
  // seule ou une affinité de départ seule affichait ce faux vide,
  // contredit par la ligne d'affinités juste en dessous.
  if (!genres.length && !taste.blind?.battles
    && !Object.keys(taste.affinities ?? {}).length
    && !Object.keys(taste.verdicts ?? {}).length) {
    lines.push('Rien appris pour l’instant : garde, jette ou note un morceau, les agents retiendront tes verdicts.');
  }
  for (const [genre, g] of genres.slice(0, 6)) {
    const top = (scores: Record<string, number>, sign: 1 | -1) =>
      Object.entries(scores)
        .filter(([, v]) => v * sign > 0)
        .sort((a, b) => (b[1] - a[1]) * sign)
        .slice(0, 3)
        .map(([name]) => name);
    const likedLanes = top(g.lanes, 1);
    const avoidedLanes = top(g.lanes, -1);
    const likedPresets = top(g.presets, 1);
    const plural = (n: number) => (n > 1 ? 's' : '');
    const parts = [
      g.likes + g.dislikes > 0
        ? `${genre} : ${g.likes} gardé${plural(g.likes)}/aimé${plural(g.likes)}, ${g.dislikes} jeté${plural(g.dislikes)}/refusé${plural(g.dislikes)}`
        : `${genre} : appris de tes retouches/verrous, pas encore de verdict garder/jeter`,
      g.bpm ? `tempo aimé ≈ ${Math.round(g.bpm)} BPM` : null,
      likedLanes.length ? `directions préférées : ${likedLanes.join(', ')}` : null,
      avoidedLanes.length ? `à éviter : ${avoidedLanes.join(', ')}` : null,
      likedPresets.length ? `instruments préférés : ${likedPresets.join(', ')}` : null,
      g.leans && (Math.abs(g.leans.energy) > 0.4 || Math.abs(g.leans.complexity) > 0.4)
        ? `retouches : ${[
            g.leans.energy > 0.4 ? 'plus d’énergie' : g.leans.energy < -0.4 ? 'plus calme' : '',
            g.leans.complexity > 0.4 ? 'plus chargé' : g.leans.complexity < -0.4 ? 'plus simple' : '',
          ].filter(Boolean).join(', ')}`
        : null,
    ].filter(Boolean);
    lines.push(parts.join(' · '));
  }
  if (taste.blind?.battles) {
    const b = taste.blind;
    const dims = [
      Math.abs(b.energy) > 0.4 ? (b.energy > 0 ? 'plus énergique' : 'plus calme') : null,
      Math.abs(b.complexity + b.density * 0.5) > 0.4 ? (b.complexity + b.density * 0.5 > 0 ? 'plus chargé/dense' : 'plus simple/aéré') : null,
      Math.abs(b.swing) > 0.4 ? (b.swing > 0 ? 'plus swingué' : 'plus droit') : null,
    ].filter(Boolean);
    lines.push(`A/B aveugle : ${b.battles} duel(s) tranché(s) à l'oreille${dims.length ? `, ton oreille penche ${dims.join(', ')}` : ''}.`);
  }
  if (taste.signature?.enabled) {
    lines.push(`Signature sonore ${taste.signature.locked ? 'verrouillée' : 'active'} à ${Math.round(taste.signature.amount * 100)} %.`);
  }
  if (taste.affinitySource) {
    lines.push(`Affinités de départ : ${taste.affinitySource} (tes verdicts priment).`);
  }
  return lines;
}
