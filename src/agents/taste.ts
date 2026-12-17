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
  blind?: { battles: number; energy: number; complexity: number; density: number; swing: number; bpm: number };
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
}

export function emptyTaste(): Taste {
  return { version: 1, genres: {} };
}

const MAX_TASTE_VERDICTS = 500;

/** Records a like or a dislike of the project's direction. */
export function recordFeedback(taste: Taste, p: Project, liked: boolean): Taste {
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
          ...(current.moods ? { moods: { ...current.moods } } : {}), ...(current.subgenres ? { subgenres: { ...current.subgenres } } : {}),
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
      arm.pulls = Math.round(arm.pulls * 0.98 * 1000) / 1000;
      arm.reward = Math.round(arm.reward * 0.98 * 1000) / 1000;
    }
  }
  const apply = (verdict: TasteVerdict, sign: 1 | -1) => {
    const g = ensure(verdict.genre);
    const d = (verdict.liked ? 1 : -1) * sign;
    if (verdict.liked) g.likes = Math.max(0, g.likes + sign);
    else g.dislikes = Math.max(0, g.dislikes + sign);
    if (verdict.lane) g.lanes[verdict.lane] = clamp((g.lanes[verdict.lane] ?? 0) + d, -4, 6);
    if (verdict.subgenre) {
      g.subgenres = { ...(g.subgenres ?? {}), [verdict.subgenre]: clamp((g.subgenres?.[verdict.subgenre] ?? 0) + d, -4, 6) };
      if (!g.subgenres[verdict.subgenre]) delete g.subgenres[verdict.subgenre];
    }
    if (verdict.mood && verdict.liked) {
      g.moods = { ...(g.moods ?? {}), [verdict.mood]: clamp((g.moods?.[verdict.mood] ?? 0) + sign, 0, 12) };
      if (!g.moods[verdict.mood]) delete g.moods[verdict.mood];
    }
    for (const preset of verdict.presets) {
      g.presets[preset] = clamp((g.presets[preset] ?? 0) + d, -4, 6);
    }
    // Bras du bandit : lane, presets, buckets énergie/complexité,
    // structure et blueprint monde du candidat réellement jugé.
    g.bandit = g.bandit ?? {};
    for (const arm of banditArmsOf(verdict)) {
      const current = g.bandit[arm] ?? { pulls: 0, reward: 0 };
      current.pulls = Math.max(0, Math.round((current.pulls + sign) * 1000) / 1000);
      current.reward = Math.round((current.reward + d) * 1000) / 1000;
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
    features: candidateFeatures(p),
  };
  apply(verdict, 1);
  const verdicts: Record<string, TasteVerdict> = { ...(taste.verdicts ?? {}), [key]: verdict };
  const keys = Object.keys(verdicts);
  for (const stale of keys.slice(0, Math.max(0, keys.length - MAX_TASTE_VERDICTS))) {
    delete verdicts[stale];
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
export function biasFor(taste: Taste, genreId: string): TasteBias | undefined {
  const g = taste.genres[genreId];
  if (!g) {
    // A/B aveugle seul (aucun verdict sur ce style) : les penchants
    // d'oreille s'appliquent quand même, bornés comme les autres.
    if (!taste.blind?.battles) return undefined;
    const leanOnly = (score: number) => {
      const v = clamp(score * 0.03, -0.18, 0.18);
      return v !== 0 ? Math.round(v * 100) / 100 : undefined;
    };
    return {
      lanes: {}, presets: {},
      energyLean: leanOnly(taste.blind.energy),
      complexityLean: leanOnly(taste.blind.complexity + taste.blind.density * 0.5),
      swingLean: Math.round(clamp(taste.blind.swing * 0.6, -3, 3) * 10) / 10 || undefined,
    };
  }
  const hasSignal = g.likes + g.dislikes > 0
    || (g.leans && (g.leans.energy !== 0 || g.leans.complexity !== 0))
    || (g.fx && g.fx.samples > 0)
    || (g.bandit && Object.keys(g.bandit).length > 0);
  if (!hasSignal) return undefined;
  const map = (scores: Record<string, number>) => Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, Math.exp(v * 0.45)]));
  const lean = (score: number | undefined) => {
    const v = clamp((score ?? 0) * 0.04, -0.24, 0.24);
    return v !== 0 ? Math.round(v * 100) / 100 : undefined;
  };
  return {
    lanes: map(g.lanes),
    presets: map(g.presets),
    bpm: g.likes >= 2 && g.bpm !== null ? g.bpm : undefined,
    energyLean: (() => { const v = clamp((lean(g.leans?.energy) ?? 0) + clamp((taste.blind?.energy ?? 0) * 0.03, -0.18, 0.18), -0.24, 0.24); return v !== 0 ? Math.round(v * 100) / 100 : undefined; })(),
    complexityLean: (() => { const v = clamp((lean(g.leans?.complexity) ?? 0) + clamp(((taste.blind?.complexity ?? 0) + (taste.blind?.density ?? 0) * 0.5) * 0.03, -0.18, 0.18), -0.24, 0.24); return v !== 0 ? Math.round(v * 100) / 100 : undefined; })(),
    swingLean: taste.blind?.swing ? Math.round(clamp(taste.blind.swing * 0.6, -3, 3) * 10) / 10 : undefined,
    fx: g.fx && g.fx.samples > 0 ? { reverb: g.fx.reverb, delay: g.fx.delay } : undefined,
    explore: exploreArm(g),
    reward: rewardModelFor(taste, genreId),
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
  const bandit = g.bandit ?? {};
  const total = Object.values(bandit).reduce((a, arm) => a + arm.pulls, 0);
  if (g.likes + g.dislikes < 4 || total < 8) return undefined;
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

export interface RewardSample { x: number[]; y: 0 | 1 }
export interface RewardModel { weights: number[]; bias: number; samples: number }

/** Vecteur de features normalisé (échelles fixes documentées). */
export function rewardVector(f: CandidateFeatures): number[] {
  return [
    f.energy * 2 - 1,
    f.complexity * 2 - 1,
    clamp((f.bpm - 60) / 120) * 2 - 1,
    clamp((f.swing - 50) / 25) * 2 - 1,
    clamp(f.density / 60) * 2 - 1,
    f.globalScore !== undefined ? clamp((f.globalScore - 70) / 30) * 2 - 1 : 0,
  ];
}

export function trainRewardModel(samples: RewardSample[]): RewardModel | null {
  const positives = samples.filter((s) => s.y === 1).length;
  if (samples.length < 16 || positives < 4 || samples.length - positives < 4) return null;
  const dim = samples[0].x.length;
  const weights = new Array(dim).fill(0);
  let bias = 0;
  const lr = 0.4;
  const l2 = 0.02;
  for (let iter = 0; iter < 400; iter++) {
    const grad = new Array(dim).fill(0);
    let gradBias = 0;
    for (const s of samples) {
      const z = bias + s.x.reduce((a, v, i) => a + v * weights[i], 0);
      const p = 1 / (1 + Math.exp(-z));
      const err = p - s.y;
      for (let i = 0; i < dim; i++) grad[i] += err * s.x[i];
      gradBias += err;
    }
    for (let i = 0; i < dim; i++) weights[i] -= lr * (grad[i] / samples.length + l2 * weights[i]);
    bias -= lr * (gradBias / samples.length);
  }
  return {
    weights: weights.map((w) => Math.round(w * 10000) / 10000),
    bias: Math.round(bias * 10000) / 10000,
    samples: samples.length,
  };
}

export function predictReward(model: RewardModel, f: CandidateFeatures): number {
  const x = rewardVector(f);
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

function rewardModelFor(taste: Taste, genreId: string): TasteBias['reward'] {
  const samples: RewardSample[] = Object.values(taste.verdicts ?? {})
    .filter((v) => v.genre === genreId && v.features)
    .map((v) => ({ x: rewardVector(v.features!), y: v.liked ? 1 as const : 0 as const }));
  const model = trainRewardModel(samples);
  return model ?? undefined;
}

/**
 * Ce qu'une retouche demandée en français apprend au goût : des penchants
 * directionnels seulement, jamais une interprétation inventée. Renvoie les
 * décalages de score à appliquer (bornés par recordCorrection).
 */
export function correctionLeans(instruction: string): { energy: number; complexity: number; labels: string[] } {
  const t = instruction.toLowerCase();
  let energy = 0;
  let complexity = 0;
  const labels: string[] = [];
  if (/plus simple|minimal|[ée]pur|moins charg|all[ée]g|d[ée]pouill/.test(t)) { complexity -= 1; labels.push('plus simple'); }
  if (/plus charg|plus complexe|plus riche|plus technique|densifie|remplis/.test(t)) { complexity += 1; labels.push('plus chargé'); }
  if (/plus [ée]nerg|plus dansant|plus hype|plus de punch|plus fort|plus agressi/.test(t)) { energy += 1; labels.push('plus énergique'); }
  if (/plus calme|plus chill|plus doux|plus planant|apaise|adoucis/.test(t)) { energy -= 1; labels.push('plus calme'); }
  if (/plus de rolls|rolls/.test(t) && !/moins|sans/.test(t)) { complexity += 1; labels.push('plus de rolls'); }
  return { energy, complexity, labels };
}

/** Enregistre une retouche réussie comme signal de goût du style. */
export function recordCorrection(taste: Taste, genreId: string, instruction: string): { taste: Taste; labels: string[] } {
  const { energy, complexity, labels } = correctionLeans(instruction);
  if (!genreId || (!energy && !complexity)) return { taste, labels: [] };
  const current = taste.genres[genreId];
  const g: GenreTaste = current
    ? { ...current, lanes: { ...current.lanes }, presets: { ...current.presets }, ...(current.moods ? { moods: { ...current.moods } } : {}) }
    : { likes: 0, dislikes: 0, lanes: {}, presets: {}, bpm: null };
  g.leans = {
    energy: clamp((g.leans?.energy ?? 0) + energy, -6, 6),
    complexity: clamp((g.leans?.complexity ?? 0) + complexity, -6, 6),
  };
  return { taste: { ...taste, genres: { ...taste.genres, [genreId]: g } }, labels };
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
  const current = taste.genres[genreId];
  const g: GenreTaste = current
    ? { ...current, lanes: { ...current.lanes }, presets: { ...current.presets }, ...(current.moods ? { moods: { ...current.moods } } : {}) }
    : { likes: 0, dislikes: 0, lanes: {}, presets: {}, bpm: null };
  const fx = { ...(g.fx ?? { samples: 0 }) };
  const learned: string[] = [];
  for (const key of ['reverb', 'delay'] as const) {
    if (!values[key].length) continue;
    const mean = values[key].reduce((a, v) => a + v, 0) / values[key].length;
    fx[key] = fx[key] === undefined ? Math.round(mean * 1000) / 1000
      : Math.round((fx[key]! * 0.6 + mean * 0.4) * 1000) / 1000;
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
    'Application de musique du monde : ne centre pas les choix sur un seul genre ou une seule culture.',
    'Aucune fonction liée aux paroles.',
  ];
  if (lanes.length) parts.push(`Directions aimées par Lorenzo dans ce style : ${lanes.join(', ')}.`);
  const subs = top(g?.subgenres);
  if (subs.length) parts.push(`Sous-genres aimés par Lorenzo : ${subs.join(', ')} (le rap de base reste neutre, les couleurs se règlent).`);
  if (presets.length) parts.push(`Instruments aimés : ${presets.join(', ')}.`);
  if (g?.leans?.complexity) parts.push(g.leans.complexity < 0 ? 'Ses retouches demandent plus simple/épuré.' : 'Ses retouches demandent plus chargé/riche.');
  if (g?.leans?.energy) parts.push(g.leans.energy < 0 ? 'Ses retouches demandent plus calme.' : 'Ses retouches demandent plus énergique.');
  parts.push('Son écoute Spotify (rap français notamment) est une référence de goût parmi d’autres, pas un modèle à copier.');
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

function cleanBandit(raw: unknown): GenreTaste['bandit'] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const out: NonNullable<GenreTaste['bandit']> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= 96) break;
    // eslint-disable-next-line no-control-regex -- frontière d'import
    if (!key || key.length > 120 || /[\u0000-\u001f\u007f]/.test(key)) continue;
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
    ...(typeof f.globalScore === 'number' && Number.isFinite(f.globalScore)
      ? { globalScore: clamp(f.globalScore, 0, 100) } : {}),
    structure: f.structure === 'loop' ? 'loop' : 'song',
    ...(typeof f.worldBlueprintId === 'string' && f.worldBlueprintId.length <= 80
      ? { worldBlueprintId: f.worldBlueprintId } : {}),
  };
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
    const rawLeans = typeof g.leans === 'object' && g.leans !== null && !Array.isArray(g.leans)
      ? g.leans as Record<string, unknown> : null;
    const leanScore = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? clamp(Math.round(v), -6, 6) : 0;
    const rawFx = typeof g.fx === 'object' && g.fx !== null && !Array.isArray(g.fx)
      ? g.fx as Record<string, unknown> : null;
    const fxValue = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 1) : undefined;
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
      ...(typeof g.moods === 'object' && g.moods !== null && !Array.isArray(g.moods)
        && Object.keys(cleanScores(g.moods)).length
        ? { moods: Object.fromEntries(Object.entries(cleanScores(g.moods)).map(([k, v]) => [k, clamp(v, 0, 12)])) } : {}),
      ...(typeof g.subgenres === 'object' && g.subgenres !== null && !Array.isArray(g.subgenres)
        && Object.keys(cleanScores(g.subgenres)).length
        ? { subgenres: cleanScores(g.subgenres) } : {}),
      ...(cleanBandit(g.bandit) ? { bandit: cleanBandit(g.bandit) } : {}),
    };
  }
  const verdicts: Record<string, TasteVerdict> = {};
  const rawVerdicts = (raw as Record<string, unknown>).verdicts;
  if (typeof rawVerdicts === 'object' && rawVerdicts !== null && !Array.isArray(rawVerdicts)) {
    for (const [key, value] of Object.entries(rawVerdicts as Record<string, unknown>)) {
      if (Object.keys(verdicts).length >= MAX_TASTE_VERDICTS) break;
      if (!key || key.length > 200 || typeof value !== 'object' || value === null || Array.isArray(value)) continue;
      const v = value as Record<string, unknown>;
      if (typeof v.genre !== 'string' || !v.genre || v.genre.length > 80) continue;
      if (typeof v.liked !== 'boolean') continue;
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
        ...(cleanFeatures(v.features) ? { features: cleanFeatures(v.features) } : {}),
      };
    }
  }
  const cleanAffinities = (rawAff: unknown): Record<string, number> => {
    if (typeof rawAff !== 'object' || rawAff === null || Array.isArray(rawAff)) return {};
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(rawAff as Record<string, unknown>)) {
      if (Object.keys(out).length >= 64) break;
      // eslint-disable-next-line no-control-regex -- frontière d'import
      if (!key || key.length > 80 || /[\u0000-\u001f\u007f]/.test(key)) continue;
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue;
      out[key] = Math.round(clamp(value, 0, 10) * 100) / 100;
    }
    return out;
  };
  const root = raw as Record<string, unknown>;
  const rawBlind = typeof root.blind === 'object' && root.blind !== null && !Array.isArray(root.blind)
    ? root.blind as Record<string, unknown> : null;
  const blindNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? clamp(v, -6, 6) : 0;
  const blind = rawBlind && typeof rawBlind.battles === 'number' && rawBlind.battles > 0
    ? {
        battles: Math.min(100000, Math.round(rawBlind.battles)),
        energy: blindNum(rawBlind.energy), complexity: blindNum(rawBlind.complexity),
        density: blindNum(rawBlind.density), swing: blindNum(rawBlind.swing), bpm: blindNum(rawBlind.bpm),
      }
    : undefined;
  const affinities = cleanAffinities(root.affinities);
  const moodAffinities = cleanAffinities(root.moodAffinities);
  return {
    version: 1, genres,
    ...(Object.keys(verdicts).length ? { verdicts } : {}),
    ...(Object.keys(affinities).length ? { affinities } : {}),
    ...(Object.keys(moodAffinities).length ? { moodAffinities } : {}),
    ...(typeof root.affinitySource === 'string' && root.affinitySource.length <= 120
      ? { affinitySource: root.affinitySource } : {}),
    ...(blind ? { blind } : {}),
    ...(normalizeSignature(root.signature) ? { signature: normalizeSignature(root.signature) } : {}),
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
    const mergeFx = (): GenreTaste['fx'] => {
      const a = current.fx; const b = g.fx;
      if (!a) return b ? { ...b } : undefined;
      if (!b) return { ...a };
      const avg = (x: number | undefined, y: number | undefined) =>
        x !== undefined && y !== undefined ? Math.round(((x * a.samples + y * b.samples) / (a.samples + b.samples)) * 1000) / 1000 : x ?? y;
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
    genres[genre] = {
      likes,
      dislikes: current.dislikes + g.dislikes,
      lanes: mergeScores(current.lanes, g.lanes),
      presets: mergeScores(current.presets, g.presets),
      ...(mergeBandit() ? { bandit: mergeBandit() } : {}),
      bpm,
      leans: {
        energy: clamp((current.leans?.energy ?? 0) + (g.leans?.energy ?? 0), -6, 6),
        complexity: clamp((current.leans?.complexity ?? 0) + (g.leans?.complexity ?? 0), -6, 6),
      },
      fx: mergeFx(),
    };
  }
  const blind = (a.blind || b.blind)
    ? {
        battles: (a.blind?.battles ?? 0) + (b.blind?.battles ?? 0),
        energy: clamp((a.blind?.energy ?? 0) + (b.blind?.energy ?? 0), -6, 6),
        complexity: clamp((a.blind?.complexity ?? 0) + (b.blind?.complexity ?? 0), -6, 6),
        density: clamp((a.blind?.density ?? 0) + (b.blind?.density ?? 0), -6, 6),
        swing: clamp((a.blind?.swing ?? 0) + (b.blind?.swing ?? 0), -6, 6),
        bpm: clamp((a.blind?.bpm ?? 0) + (b.blind?.bpm ?? 0), -6, 6),
      }
    : undefined;
  return normalizeTaste({
    version: 1, genres, verdicts: a.verdicts,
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
    .filter(([, g]) => g.likes + g.dislikes > 0)
    .sort((a, b) => (b[1].likes + b[1].dislikes) - (a[1].likes + a[1].dislikes));
  if (!genres.length) {
    lines.push('Rien appris pour l’instant : garde, jette ou note un morceau et les agents retiendront tes verdicts, sur cet appareil uniquement.');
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
    const parts = [
      `${genre} : ${g.likes} gardé${g.likes > 1 ? 's' : ''}/aimé${g.likes > 1 ? 's' : ''}, ${g.dislikes} jeté${g.dislikes > 1 ? 's' : ''}/refusé${g.dislikes > 1 ? 's' : ''}`,
      g.bpm ? `tempo aimé ≈ ${Math.round(g.bpm)} BPM` : null,
      likedLanes.length ? `directions préférées : ${likedLanes.join(', ')}` : null,
      avoidedLanes.length ? `à éviter : ${avoidedLanes.join(', ')}` : null,
      likedPresets.length ? `instruments préférés : ${likedPresets.join(', ')}` : null,
      g.leans && (Math.abs(g.leans.energy) > 0.4 || Math.abs(g.leans.complexity) > 0.4)
        ? `retouches : ${g.leans.energy > 0.4 ? 'plus d’énergie' : g.leans.energy < -0.4 ? 'plus calme' : ''}${g.leans.complexity > 0.4 ? ' plus chargé' : g.leans.complexity < -0.4 ? ' plus simple' : ''}`.trim()
        : null,
    ].filter(Boolean);
    lines.push(parts.join(' · '));
  }
  if (taste.blind?.battles) {
    const b = taste.blind;
    const dims = [
      Math.abs(b.energy) > 0.4 ? (b.energy > 0 ? 'plus énergique' : 'plus calme') : null,
      Math.abs(b.complexity) > 0.4 ? (b.complexity > 0 ? 'plus chargé' : 'plus simple') : null,
      Math.abs(b.swing) > 0.4 ? (b.swing > 0 ? 'plus swingué' : 'plus droit') : null,
    ].filter(Boolean);
    lines.push(`A/B aveugle : ${b.battles} duel(s) tranché(s) à l'oreille${dims.length ? `, ton oreille penche ${dims.join(', ')}` : ''}.`);
  }
  if (taste.signature?.enabled) {
    lines.push(`Signature sonore ${taste.signature.locked ? 'verrouillée' : 'active'} à ${Math.round(taste.signature.amount * 100)} % : appliquée partout par les agents.`);
  }
  if (taste.affinitySource) {
    lines.push(`Affinités de départ : ${taste.affinitySource} (tes verdicts priment toujours).`);
  }
  return lines;
}
