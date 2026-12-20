// Mémoire épisodique + profil explicite de Lorenzo (lot cerveau).
//
// Ce que le goût (agents/taste.ts, lot libre2) ne porte pas : la trace
// DÉCISION → RÉSULTAT de chaque prise (hypothèse choisie, prédiction
// annoncée avant écoute, verdict réel ensuite), le profil explicite
// corrigeable (préférences déclarées, exclusions, habitudes) et la
// calibration des prédictions du cerveau contre les verdicts réels.
// Le goût reste maître des pondérations par caractéristiques ; cette
// mémoire-ci alimente la délibération (brain-deliberation.ts), la
// discussion Qwen (contexte borné) et l'anticipation, par interfaces.
//
// Architecture inspirée de la recherche agents (voir
// docs/CERVEAU-QI-MUSICAL.md) : flux de mémoire avec récupération
// pertinence + récence + importance et réflexion synthétisée
// (Generative Agents, Park et al. 2023), réflexions verbales stockées
// en mémoire épisodique pour les essais suivants (Reflexion, Shinn et
// al. 2023), contexte de travail borné paginé depuis un stock externe
// (MemGPT, Packer et al. 2023). Implémentation 100 % locale et
// déterministe : aucun modèle n'est requis pour se souvenir.

import { round3 } from '../core/util';
import { correctionLeans } from '../agents/taste';

export interface EpisodeFeatures {
  genre?: string;
  mood?: string;
  bpm?: number;
  energy?: number;
  complexity?: number;
  /** attaques/mesure mesurées sur les notes (candidateFeatures) :
   * c'est souvent la seule différence réelle d'un challenger A/B
   * refait à énergie/complexité de brief identiques */
  density?: number;
  /** sources du mélange libre / étiquettes internes, jamais imposées */
  sources?: string[];
  structure?: 'loop' | 'song';
}

export interface BrainEpisode {
  id: string;
  at: number;
  kind: 'decision' | 'verdict' | 'correction' | 'anticipation' | 'chat';
  /** projet concerné (clé de résolution décision → verdict) */
  projectId?: string;
  /** décision/hypothèse retenue, en français lisible par Lorenzo */
  decision: string;
  features: EpisodeFeatures;
  /** prédiction annoncée AVANT le résultat (calibration honnête) ;
   * at = instant d'annonce : une prédiction postérieure au verdict
   * (import/clock) est exclue de la calibration, jamais comptée */
  predicted?: { keepProb: number; reviewMean?: number; confidence: number; at?: number };
  /** snapshot de délibération (hypothèse retenue + votes) : permet
   * d'apprendre la fiabilité des rôles sur les verdicts réels,
   * borné et sans le texte des arguments (poids bundle/stockage) */
  deliberation?: {
    chosen: string;
    votes: Array<{ agent: string; hypothesisId: string; score: number; criterion?: string }>;
  };
  outcome?: {
    liked?: boolean;
    reviewMean?: number;
    veto?: boolean;
    at: number;
    note?: string;
  };
  /** leçon dérivée du résultat, réutilisée par la délibération */
  lesson?: string;
  /** retouche directionnelle de Lorenzo (« plus simple » = -complexité) :
   * signal de goût borné, jamais un verdict garder/jeter inventé */
  correction?: { energy: number; complexity: number };
  importance: number; // 0..1
}

export interface ExplicitPreference {
  id: string;
  label: string;
  /** -1 (éviter) .. +1 (chercher), 0 = neutralisé par correction */
  polarity: number;
  strength: number; // 0..1
  source: 'declaree' | 'inferee' | 'seed';
  updatedAt: number;
}

export interface BrainMemoryState {
  version: 1;
  episodes: BrainEpisode[];
  /** consolidation : agrégats de calibration des épisodes oubliés au
   * plafond (bins prédiction), pour que l'oubli ne réécrive pas
   * l'historique de calibration. La recalibration, elle, ne lit que
   * le vivant récent (dérive du goût). */
  archive?: {
    n: number; brierSum: number; logLossSum: number;
    bins: Array<{ p: number; y: number; n: number }>;
    /** ids des épisodes consolidés (bornés, récents) : restaurer une
     * vieille sauvegarde qui les contient encore ne les recompte pas
     * en plus de l'archive (double comptage calibration, inf15) */
    ids?: string[];
  };
  /** Oublis explicites de Lorenzo (« oublie le dernier/tout », inf15) :
   * sans cette trace, la réparation automatique au démarrage
   * réinjectait depuis le journal de goût le verdict qu'il venait de
   * demander d'oublier. `projectId: '*'` = oublie tout. Un verdict
   * daté APRÈS l'oubli n'est jamais bloqué (nouveau verdict réel). */
  forgotten?: Array<{ projectId: string; at: number }>;
  preferences: ExplicitPreference[];
  /** exclusions déclarées (« plus jamais de cloches »…) — corrigeables */
  exclusions: string[];
  habits: {
    sessions: number;
    keeps: number;
    discards: number;
    corrections: Record<string, number>;
    /** heure locale des verdicts (0..23), compte borné */
    verdictHours: number[];
  };
}

export const BRAIN_MEMORY_KEY = 'beatcrew.brain-memory.v1';
const MAX_EPISODES = 400;
const MAX_PREFERENCES = 64;
const MAX_EXCLUSIONS = 32;

export function emptyBrainMemory(): BrainMemoryState {
  return {
    version: 1, episodes: [], preferences: [], exclusions: [],
    habits: { sessions: 0, keeps: 0, discards: 0, corrections: {}, verdictHours: new Array(24).fill(0) },
  };
}

const num = (v: unknown, fallback: number, lo: number, hi: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;
const str = (v: unknown, max: number): string =>
  // eslint-disable-next-line no-control-regex -- frontière d'import
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null;
/** Champ optionnel : présent seulement si la valeur nettoyée est non vide. */
const opt = <K extends string, V>(k: K, v: V): Partial<Record<K, V>> =>
  (v ? { [k]: v } as Record<K, V> : {});

/** Frontière de confiance : mémoire relue du stockage/import, tout est borné. */
export function normalizeBrainMemoryState(raw: unknown): BrainMemoryState {
  const base = emptyBrainMemory();
  const r = rec(raw);
  if (!r) return base;
  const episodes: BrainEpisode[] = [];
  if (Array.isArray(r.episodes)) {
    for (const item of r.episodes.slice(-MAX_EPISODES)) {
      const e = rec(item);
      if (!e || !str(e.id, 600) || !str(e.decision, 400)) continue;
      const f = rec(e.features) ?? {};
      const p = rec(e.predicted);
      const o = rec(e.outcome);
      episodes.push({
        id: str(e.id, 600),
        at: num(e.at, 0, 0, 4102444800000),
        kind: (['decision', 'verdict', 'correction', 'anticipation', 'chat'] as const)
          .includes(e.kind as BrainEpisode['kind']) ? e.kind as BrainEpisode['kind'] : 'decision',
        ...opt('projectId', str(e.projectId, 280)),
        decision: str(e.decision, 400),
        features: {
          ...opt('genre', str(f.genre, 60)),
          ...opt('mood', str(f.mood, 60)),
          ...(typeof f.bpm === 'number' ? { bpm: num(f.bpm, 120, 30, 300) } : {}),
          ...(typeof f.energy === 'number' ? { energy: num(f.energy, 0.5, 0, 1) } : {}),
          ...(typeof f.complexity === 'number' ? { complexity: num(f.complexity, 0.5, 0, 1) } : {}),
          ...(typeof f.density === 'number' ? { density: num(f.density, 0, 0, 500) } : {}),
          ...(Array.isArray(f.sources)
            ? { sources: [...new Set(f.sources.map((s) => str(s, 80)).filter(Boolean))].slice(0, 8) }
            : {}),
          ...(f.structure === 'loop' || f.structure === 'song' ? { structure: f.structure } : {}),
        },
        ...(p ? {
          predicted: {
            keepProb: num(p.keepProb, 0.5, 0.02, 0.98),
            ...(typeof p.reviewMean === 'number' ? { reviewMean: num(p.reviewMean, 70, 0, 100) } : {}),
            confidence: num(p.confidence, 0.3, 0, 1),
            ...(typeof p.at === 'number' ? { at: num(p.at, 0, 0, 4102444800000) } : {}),
          },
        } : {}),
        ...(o ? {
          outcome: {
            ...(typeof o.liked === 'boolean' ? { liked: o.liked } : {}),
            ...(typeof o.reviewMean === 'number' ? { reviewMean: num(o.reviewMean, 70, 0, 100) } : {}),
            ...(typeof o.veto === 'boolean' ? { veto: o.veto } : {}),
            at: num(o.at, 0, 0, 4102444800000),
            ...opt('note', str(o.note, 240)),
          },
        } : {}),
        ...(rec(e.deliberation) && str(rec(e.deliberation)!.chosen, 40) ? {
          deliberation: {
            chosen: str(rec(e.deliberation)!.chosen, 40),
            votes: (Array.isArray(rec(e.deliberation)!.votes) ? rec(e.deliberation)!.votes as unknown[] : [])
              .slice(0, 60).flatMap((v) => {
                const vote = rec(v);
                return vote && str(vote.agent, 40) && str(vote.hypothesisId, 40)
                  ? [{ agent: str(vote.agent, 40), hypothesisId: str(vote.hypothesisId, 40),
                      score: num(vote.score, 0, -1, 1), ...opt('criterion', str(vote.criterion, 60)) }]
                  : [];
              }),
          },
        } : {}),
        ...opt('lesson', str(e.lesson, 300)),
        ...(rec(e.correction) ? { correction: {
          energy: num(rec(e.correction)!.energy, 0, -1, 1),
          complexity: num(rec(e.correction)!.complexity, 0, -1, 1),
        } } : {}),
        importance: num(e.importance, 0.5, 0, 1),
      });
    }
  }
  const preferences: ExplicitPreference[] = [];
  if (Array.isArray(r.preferences)) {
    for (const item of r.preferences.slice(-MAX_PREFERENCES)) {
      const p = rec(item);
      if (!p || !str(p.label, 120)) continue;
      preferences.push({
        id: str(p.id, 80) || `pref-${preferences.length + 1}`,
        label: str(p.label, 120),
        polarity: num(p.polarity, 0, -1, 1),
        strength: num(p.strength, 0.5, 0, 1),
        source: p.source === 'declaree' || p.source === 'seed' ? p.source : 'inferee',
        updatedAt: num(p.updatedAt, 0, 0, 4102444800000),
      });
    }
  }
  // Doublons d'import (inf20) : « cloches » +1 et « Clôches » −1
  // coexistaient au profil (récap et contexte Qwen contradictoires,
  // délibération penchée des deux côtés). Même étiquette
  // casse/accents insensible = une seule préférence, la plus
  // récemment mise à jour gagne (égalité : la dernière importée).
  const labelKey = (label: string) => label.toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-');
  const dedupedPrefs: ExplicitPreference[] = [];
  for (const pref of preferences) {
    const idx = dedupedPrefs.findIndex((p) => labelKey(p.label) === labelKey(pref.label));
    if (idx < 0) dedupedPrefs.push(pref);
    else if (pref.updatedAt >= dedupedPrefs[idx]!.updatedAt) dedupedPrefs[idx] = pref;
  }
  const h = rec(r.habits) ?? {};
  const corrections: Record<string, number> = {};
  const corrRaw = rec(h.corrections);
  if (corrRaw) {
    for (const [k, v] of Object.entries(corrRaw).slice(0, 64)) {
      const key = str(k, 60);
      if (key && typeof v === 'number' && Number.isFinite(v)) corrections[key] = num(v, 0, 0, 100000);
    }
  }
  const deduped = [...new Map(episodes.map((e) => [e.id, e])).values()];
  const archRaw = rec(r.archive);
  // Cohérence d'archive à la frontière d'import (inf17) : une archive
  // n=1 avec un bin n=1000/p=100 donnait ECE 100 et biais 100 au
  // récap — chiffres impossibles présentés comme mesurés. Chaque
  // somme est bornée par n (p,y ≤ n par bin, Brier ≤ n, log-loss
  // ≤ n·ln(50) avec le plancher 0,02). Plafond CUMULÉ (inf20) :
  // chaque bin borné par n ne suffisait pas — 5 bins n=10 pour une
  // archive n=10 donnaient un taux de base de 5 au récap. La somme
  // des bins ne dépasse jamais n.
  const archN = archRaw && typeof archRaw.n === 'number'
    ? Math.floor(num(archRaw.n, 0, 0, 1000000)) : 0;
  let binsLeft = archN;
  const archive = archRaw && archN > 0 ? {
    n: archN,
    brierSum: num(archRaw.brierSum, 0, 0, archN),
    logLossSum: num(archRaw.logLossSum, 0, 0, archN * 3.912),
    bins: Array.from({ length: 5 }, (_, i) => {
      const b = rec(Array.isArray(archRaw.bins) ? archRaw.bins[i] : null) ?? {};
      const binN = Math.min(binsLeft, Math.floor(num(b.n, 0, 0, archN)));
      binsLeft -= binN;
      return { p: num(b.p, 0, 0, binN), y: num(b.y, 0, 0, binN), n: binN };
    }),
    ...(Array.isArray(archRaw.ids)
      ? { ids: [...new Set(archRaw.ids.map((x) => str(x, 600)).filter(Boolean))].slice(-1000) }
      : {}),
  } : undefined;
  const forgotten = (Array.isArray(r.forgotten) ? r.forgotten : [])
    .flatMap((item) => {
      const f = rec(item);
      const projectId = f ? str(f.projectId, 280) : '';
      return f && projectId && typeof f.at === 'number' && Number.isFinite(f.at)
        ? [{ projectId, at: num(f.at, 0, 0, 4102444800000) }] : [];
    })
    .slice(-128);
  return {
    version: 1,
    episodes: deduped,
    ...(archive ? { archive } : {}),
    ...(forgotten.length ? { forgotten } : {}),
    preferences: dedupedPrefs,
    // Exclusions doublons accents/casse (inf20) : « cloches »,
    // « Clôches », « CLOCHES » importées comptaient trois fois au
    // récap et au contexte, alors que l'ajout en phrase déduplique.
    exclusions: Array.isArray(r.exclusions)
      ? [...r.exclusions.map((x) => str(x, 80)).filter(Boolean)
          .reduce((acc, x) => (acc.has(labelKey(x)) ? acc : acc.set(labelKey(x), x)),
            new Map<string, string>()).values()].slice(-MAX_EXCLUSIONS)
      : [],
    habits: {
      sessions: Math.floor(num(h.sessions, 0, 0, 100000)),
      keeps: Math.floor(num(h.keeps, 0, 0, 100000)),
      discards: Math.floor(num(h.discards, 0, 0, 100000)),
      corrections,
      verdictHours: Array.from({ length: 24 }, (_, i) =>
        Math.floor(num(Array.isArray(h.verdictHours) ? h.verdictHours[i] : 0, 0, 0, 100000))),
    },
  };
}

/**
 * Ce verdict a-t-il été explicitement oublié par Lorenzo (inf15) ?
 * Vrai seulement si l'oubli est postérieur ou égal au verdict : un
 * nouveau verdict daté après l'oubli repasse toujours.
 */
export function isForgottenVerdict(
  state: BrainMemoryState, projectId: string, verdictAt: number,
): boolean {
  return (state.forgotten ?? []).some((f) =>
    (f.projectId === '*' || f.projectId === projectId) && verdictAt <= f.at);
}

/** Éligible calibration : prédiction annoncée AVANT le verdict réel.
 * Une prédiction datée après le verdict (import, horloge, bug) est une
 * fuite d'information : exclue partout (stats, recalibration, archive). */
export function calibrationEligible(e: BrainEpisode): boolean {
  return !!e.predicted && e.outcome?.liked !== undefined
    && e.at <= e.outcome.at && (e.predicted.at === undefined || e.predicted.at <= e.outcome.at);
}

/** Ajoute un épisode (dédupliqué par id, plafond FIFO sur les moins importants anciens). */
export function recordEpisode(state: BrainMemoryState, episode: BrainEpisode): BrainMemoryState {
  const clean = normalizeBrainMemoryState({ ...state, episodes: [episode] }).episodes[0];
  if (!clean) return state;
  const rest = state.episodes.filter((e) => e.id !== clean.id);
  let episodes = [...rest, clean];
  if (episodes.length > MAX_EPISODES) {
    // On oublie d'abord les vieux épisodes sans verdict et peu importants :
    // une décision résolue par un verdict réel vaut plus qu'un brouillon.
    // Valeur = rang de récence d'abord (jugé = +20 rangs, importance
    // +5 max) : sinon, au plafond, la NOUVELLE décision non jugée
    // serait jetée et la mémoire se figerait sur les 400 premiers,
    // surtout en rafale de productions le même jour.
    const rank = new Map([...episodes].sort((a, b) => a.at - b.at)
      .map((e, i) => [e.id, i]));
    const value = (e: BrainEpisode) => (rank.get(e.id) ?? 0)
      + (e.outcome?.liked !== undefined ? 20 : 0) + e.importance * 5;
    const ranked = [...episodes].sort((a, b) => value(a) - value(b));
    const drop = new Set(ranked.slice(0, episodes.length - MAX_EPISODES).map((e) => e.id));
    const dropped = episodes.filter((e) => drop.has(e.id));
    episodes = episodes.filter((e) => !drop.has(e.id));
    // Consolidation avant oubli : les prédictions jugées oubliées
    // restent dans les agrégats de calibration (bins), pas dans le vivant.
    const rows = dropped.filter(calibrationEligible);
    if (rows.length) {
      const archive = state.archive
        ? { ...state.archive, bins: state.archive.bins.map((b) => ({ ...b })),
            ids: [...(state.archive.ids ?? [])] }
        : { n: 0, brierSum: 0, logLossSum: 0,
            bins: Array.from({ length: 5 }, () => ({ p: 0, y: 0, n: 0 })), ids: [] as string[] };
      for (const e of rows) {
        // Déjà consolidé (inf17) : un épisode archivé ré-ajouté puis
        // re-tombé au plafond gonflait n une seconde fois (ids
        // dédupliqués, pas les sommes).
        if (archive.ids.includes(e.id)) continue;
        const p = e.predicted!.keepProb; const y = e.outcome!.liked! ? 1 : 0;
        archive.n += 1; archive.brierSum += (p - y) ** 2;
        archive.logLossSum += -(y ? Math.log(Math.max(0.02, p)) : Math.log(Math.max(0.02, 1 - p)));
        const bin = archive.bins[Math.min(4, Math.floor(p * 5))]!;
        bin.p += p; bin.y += y; bin.n += 1;
        archive.ids.push(e.id);
      }
      archive.ids = [...new Set(archive.ids)].slice(-1000);
      return { ...state, episodes, archive };
    }
  }
  return { ...state, episodes };
}

function lessonFor(episode: BrainEpisode, liked: boolean): string {
  const f = episode.features;
  const bits = [
    f.mood ? `ambiance ${f.mood}` : '',
    f.energy !== undefined ? `énergie ${Math.round(f.energy * 100)} %` : '',
    f.complexity !== undefined ? `complexité ${Math.round(f.complexity * 100)} %` : '',
    f.bpm ? `${Math.round(f.bpm)} BPM` : '',
  ].filter(Boolean).join(', ');
  const surprise = episode.predicted
    && ((episode.predicted.keepProb >= 0.65 && !liked) || (episode.predicted.keepProb <= 0.35 && liked));
  return `${liked ? 'Gardé' : 'Jeté'}${bits ? ` (${bits})` : ''}`
    + `${surprise ? ' — contraire à ma prédiction, je recalibre' : ''}.`;
}

/**
 * Résout la décision en attente d'un projet par le verdict réel de
 * Lorenzo (garder/jeter/j'aime). Sans décision préalable, crée
 * l'épisode de verdict : aucun résultat n'est perdu, aucune prédiction
 * n'est inventée après coup (calibration seulement sur prédictions
 * annoncées avant).
 */
export function resolveOutcome(
  state: BrainMemoryState,
  input: { projectId: string; liked: boolean; at: number; decision?: string;
    features?: EpisodeFeatures;
    /** version jugée (project.updatedAt) : le goût distingue les versions
     * par `id@updatedAt`, le cerveau doit aussi — sinon un verdict changé
     * sur une ANCIENNE version résolvait la décision de la NOUVELLE
     * (prédiction calibrée contre le mauvais morceau, traits écrasés,
     * habitudes des deux versions comptées). Mesuré inf12. */
    versionAt?: number },
): BrainMemoryState {
  // Oubli explicite respecté à la source (inf18) : un vieux verdict
  // (réparation, import) daté avant l'oubli demandé recréait
  // l'épisode et re-comptait les habitudes malgré le tombstone —
  // seul le chemin réparation session le consultait. Un verdict
  // daté après l'oubli repasse (nouveau verdict réel, levée ciblée
  // plus bas).
  if (isForgottenVerdict(state, input.projectId, input.at)) return state;
  // Décision OU verdict antérieur du même projet : un changement d'avis
  // remplace l'ancien (habitudes décomptées), jamais un second épisode
  // qui compterait le même morceau deux fois dans goût et calibration.
  // Ciblage par version : épisode de décision exact d'abord ; sinon la
  // décision non jugée la plus récente qui précède le verdict et dont la
  // version ne dépasse pas la version jugée (retouche : la version jugée
  // est plus récente que la décision, même lignée) ; sinon le dernier
  // épisode jugé antérieur au verdict (changement d'avis après retouche).
  // Une décision postérieure au verdict (réparation d'un vieux verdict
  // de goût) n'est jamais résolue par lui.
  const decisionVersion = (e: BrainEpisode): number | undefined => {
    if (e.kind !== 'decision') return undefined;
    const at = e.id.lastIndexOf('@');
    const v = at > 0 ? Number(e.id.slice(at + 1)) : NaN;
    return Number.isFinite(v) ? v : undefined;
  };
  const candidates = state.episodes
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.projectId === input.projectId
      && (e.kind === 'decision' || e.kind === 'verdict'));
  // Exact seulement si la décision précède le verdict (inf17) : une
  // réparation de vieux verdict résolvait une décision DATÉE APRÈS lui
  // (même version) — prédiction future « calibrée » contre un passé,
  // traits écrasés. Sinon épisode verdict séparé, sans prédiction.
  const exact = input.versionAt !== undefined
    ? candidates.filter(({ e }) => decisionVersion(e) === input.versionAt
      && (input.at === 0 || e.at <= input.at)).pop()
    : undefined;
  const eligible = candidates.filter(({ e }) => (input.at === 0 || e.at <= input.at)
    && (input.versionAt === undefined
      || decisionVersion(e) === undefined
      || decisionVersion(e)! <= input.versionAt));
  const latestOf = (xs: typeof candidates) =>
    xs.sort((a, b) => (a.e.at - b.e.at) || (a.i - b.i)).pop();
  const target = exact
    ?? latestOf(eligible.filter(({ e }) => e.outcome?.liked === undefined))
    ?? latestOf(eligible.filter(({ e }) => e.outcome?.liked !== undefined));
  const idx = target ? state.episodes.length - 1 - target.i : -1;
  let episodes: BrainEpisode[];
  let previous: boolean | undefined;
  let previousAt: number | undefined;
  if (idx >= 0) {
    const at = state.episodes.length - 1 - idx;
    const ep = state.episodes[at]!;
    previous = ep.outcome?.liked;
    previousAt = ep.outcome?.at;
    if (previous === input.liked) {
      // Même avis, jamais recompté — mais re-tapé après retouche, les
      // traits jugés et la date sont rafraîchis (inf17 : sinon le
      // penchant apprenait l'ancienne version du morceau gardé).
      // Rien de nouveau daté ni de traits : état inchangé (idempotent,
      // aucune anticipation relancée côté session).
      const fresher = input.at > (previousAt ?? 0);
      if (!fresher && !input.features) return state;
      const judgedFeatures = input.features ? { ...ep.features, ...input.features } : ep.features;
      const sameFeatures = JSON.stringify(judgedFeatures) === JSON.stringify(ep.features);
      if (!fresher && sameFeatures) return state;
      const hours = [...state.habits.verdictHours];
      if (fresher && previousAt) {
        const hOld = new Date(previousAt).getHours();
        const hNew = new Date(input.at).getHours();
        if (hOld !== hNew) {
          hours[hOld] = Math.max(0, (hours[hOld] ?? 0) - 1);
          hours[hNew] = (hours[hNew] ?? 0) + 1;
        }
      }
      return {
        ...state,
        episodes: state.episodes.map((e, i) => i === at ? {
          ...e, features: judgedFeatures,
          outcome: { ...e.outcome, liked: input.liked, at: Math.max(previousAt ?? 0, input.at) },
          lesson: lessonFor({ ...e, features: judgedFeatures }, input.liked),
        } : e),
        habits: { ...state.habits, verdictHours: hours },
      };
    }
    // Traits de la version réellement jugée (après retouche éventuelle)
    // par-dessus ceux de la décision : avant, un verdict après
    // « plus lent / plus simple » était attribué aux anciens traits.
    const judgedFeatures = input.features ? { ...ep.features, ...input.features } : ep.features;
    episodes = state.episodes.map((e, i) => i === at ? {
      ...e, features: judgedFeatures,
      outcome: { ...e.outcome, liked: input.liked, at: input.at },
      lesson: lessonFor({ ...e, features: judgedFeatures }, input.liked),
      importance: Math.min(1, e.importance + (previous === undefined ? 0.25 : 0)),
    } : e);
  } else {
    const ep: BrainEpisode = {
      id: `verdict-${input.projectId}-${input.at}`,
      at: input.at, kind: 'verdict', projectId: input.projectId,
      decision: input.decision ?? 'Verdict sans décision préalable enregistrée',
      features: input.features ?? {},
      outcome: { liked: input.liked, at: input.at },
      importance: 0.7,
    };
    ep.lesson = lessonFor(ep, input.liked);
    episodes = recordEpisode(state, ep).episodes;
  }
  const hours = [...state.habits.verdictHours];
  const bumpHour = (at: number, d: number) => {
    const h = new Date(at).getHours();
    hours[h] = Math.max(0, (hours[h] ?? 0) + d);
  };
  if (previous !== undefined && previousAt) bumpHour(previousAt, -1);
  bumpHour(input.at, 1);
  // Verdict réel postérieur à un oubli explicite sur ce projet
  // (re-taper garder/jeter après « oublie le dernier », inf15) :
  // l'oubli ciblé est levé, le wildcard « oublie tout » reste pour
  // les autres verdicts anciens.
  const forgotten = (state.forgotten ?? []).filter((f) =>
    !(f.projectId === input.projectId && input.at > f.at));
  return {
    ...state, episodes,
    ...(state.forgotten
      ? { forgotten: forgotten.length ? forgotten : undefined } : {}),
    habits: {
      ...state.habits,
      keeps: Math.max(0, state.habits.keeps + (input.liked ? 1 : 0) - (previous ? 1 : 0)),
      discards: Math.max(0, state.habits.discards + (input.liked ? 0 : 1) - (previous === false ? 1 : 0)),
      verdictHours: hours,
    },
  };
}

/** Direction d'une retouche en français : même lecture que le goût
 * (source unique agents/taste, négations/antonymes compris — avant,
 * deux lectures divergentes et « pas plus simple » apprise à l'envers
 * des deux côtés). Aucun import circulaire : taste ne lit pas le cerveau. */
export function correctionDirection(instruction: string): { energy: number; complexity: number; label: string } | null {
  const { energy, complexity, labels } = correctionLeans(instruction);
  if (!labels.length) return null;
  const cap = (v: number) => Math.max(-1, Math.min(1, v));
  return { energy: cap(energy), complexity: cap(complexity), label: labels.join(', ') };
}

/**
 * Retouche de Lorenzo = signal directionnel borné dans la mémoire
 * épisodique (le goût par genre apprend en parallèle, plafonds des deux
 * côtés). Anti double comptage : même projet + même direction = un seul
 * épisode (id déterministe, recordEpisode déduplique) ; des projets
 * différents qui demandent la même retouche comptent chacun.
 */
export function recordCorrectionEpisode(
  state: BrainMemoryState,
  input: { projectId: string; instruction: string; at: number; features?: EpisodeFeatures },
): BrainMemoryState {
  const dir = correctionDirection(input.instruction);
  if (!dir) return state;
  const next = recordEpisode(state, {
    id: `correction-${input.projectId}-${dir.label}`,
    at: input.at, kind: 'correction', projectId: input.projectId,
    decision: `Retouche demandée : ${dir.label}`,
    features: input.features ?? {},
    correction: { energy: dir.energy, complexity: dir.complexity },
    lesson: `Retouche « ${dir.label} » : pencher les prochains morceaux dans ce sens, borné.`,
    importance: 0.75,
  });
  const theme = dir.label.split(', ')[0]!;
  const already = state.episodes.some((e) => e.id === `correction-${input.projectId}-${dir.label}`);
  if (already) return next;
  return {
    ...next,
    habits: {
      ...next.habits,
      corrections: { ...next.habits.corrections, [theme]: (next.habits.corrections[theme] ?? 0) + 1 },
    },
  };
}

/**
 * Choix A/B aveugle de Lorenzo = signal comparatif borné dans la
 * mémoire (avant : le goût apprenait, le cerveau n'en savait rien).
 * Direction = gagnante − perdante en énergie/complexité, plafonnée
 * comme une retouche ; aucun verdict garder/jeter inventé (les deux
 * versions restent jugeables), dédoublonné par id de duel.
 */
export function recordBlindChoiceEpisode(
  state: BrainMemoryState,
  input: { id: string; at: number; winner: EpisodeFeatures; loser: EpisodeFeatures },
): BrainMemoryState {
  const dE = (input.winner.energy ?? 0.5) - (input.loser.energy ?? 0.5);
  const dC = (input.winner.complexity ?? 0.5) - (input.loser.complexity ?? 0.5);
  // Densité mesurée : un challenger refait (batterie/mélodie/basse)
  // partage l'énergie/complexité de brief du champion — sans la
  // densité, le cerveau n'apprenait RIEN de la plupart des duels
  // (mesuré cerveau4 : 0 épisode). Densité → axe complexité, étiqueté.
  const dDensity = input.winner.density !== undefined && input.loser.density !== undefined
    ? (input.winner.density - input.loser.density) / 40 : 0;
  if (Math.abs(dE) < 0.03 && Math.abs(dC) < 0.03 && Math.abs(dDensity) < 0.03) return state;
  const cap = (v: number) => Math.max(-1, Math.min(1, Math.round(v * 200) / 100));
  const id = `blind-${input.id}`;
  const already = state.episodes.some((e) => e.id === id);
  const densityOnly = Math.abs(dE) < 0.03 && Math.abs(dC) < 0.03;
  const next = recordEpisode(state, {
    id, at: input.at, kind: 'correction',
    decision: densityOnly
      ? `Choix aveugle : version ${dDensity > 0 ? 'plus dense' : 'plus aérée'}`
        + ` (${Math.round(input.winner.density!)} attaques/mesure contre ${Math.round(input.loser.density!)}) préférée à l’oreille`
      : `Choix aveugle : version énergie ${Math.round((input.winner.energy ?? 0.5) * 100)} %`
        + ` préférée à ${Math.round((input.loser.energy ?? 0.5) * 100)} % à l’oreille`,
    features: input.winner,
    correction: { energy: cap(dE), complexity: cap(dC + dDensity) },
    lesson: 'Choix aveugle appris : pencher borné vers la version préférée.',
    importance: 0.75,
  });
  if (already) return next;
  return {
    ...next,
    habits: {
      ...next.habits,
      corrections: {
        ...next.habits.corrections,
        'choix aveugle': (next.habits.corrections['choix aveugle'] ?? 0) + 1,
      },
    },
  };
}

/** Pertinence d'un épisode pour une situation (0..1), traits partagés. */
export function episodeRelevance(ep: BrainEpisode, q: EpisodeFeatures): number {
  const f = ep.features;
  let score = 0; let weight = 0;
  const add = (w: number, v: number) => { score += w * v; weight += w; };
  if (q.genre && f.genre) add(2, q.genre === f.genre ? 1 : 0);
  if (q.mood && f.mood) add(2, q.mood === f.mood ? 1 : 0);
  if (q.energy !== undefined && f.energy !== undefined) add(1.5, 1 - Math.abs(q.energy - f.energy));
  if (q.complexity !== undefined && f.complexity !== undefined) {
    add(1.5, 1 - Math.abs(q.complexity - f.complexity));
  }
  if (q.bpm && f.bpm) add(1, Math.max(0, 1 - Math.abs(Math.log2(q.bpm / f.bpm))));
  if (q.density !== undefined && f.density !== undefined) {
    add(1, Math.max(0, 1 - Math.abs(q.density - f.density) / 60));
  }
  if (q.structure && f.structure) add(1, q.structure === f.structure ? 1 : 0);
  if (q.sources?.length && f.sources?.length) {
    const shared = q.sources.filter((s) => f.sources!.includes(s)).length;
    add(2, shared / Math.max(q.sources.length, f.sources.length));
  }
  return weight ? score / weight : 0.3;
}

/**
 * Récupération mémoire (Generative Agents) : pertinence + récence
 * (demi-vie 14 jours) + importance, normalisés. Seuls les épisodes
 * résolus par un verdict ou porteurs d'une leçon pèsent dans la
 * délibération ; les brouillons non jugés ne font pas semblant.
 */
export function retrieveEpisodes(
  state: BrainMemoryState, query: EpisodeFeatures, now: number, k = 8,
  opts: { diverse?: boolean } = {},
): Array<{ episode: BrainEpisode; score: number }> {
  const ranked = state.episodes
    .filter((e) => e.outcome?.liked !== undefined || e.lesson)
    .map((episode) => {
      const ageDays = Number.isFinite(now) ? Math.max(0, (now - episode.at) / 86400000) : 0; // horloge illisible (inf17) : récence neutre, pas un score NaN
      const recency = Math.pow(0.5, ageDays / 14);
      const score = 0.5 * episodeRelevance(episode, query)
        + 0.25 * recency + 0.25 * episode.importance;
      return { episode, score: Math.round(score * 1000) / 1000 };
    })
    .sort((a, b) => b.score - a.score);
  if (!opts.diverse) return ranked.slice(0, Math.max(0, k));
  // MMR (contexte Qwen) : pertinence - redondance avec déjà retenus,
  // pour ne pas remplir la page de 4 fois le même épisode. La
  // prédiction, elle, garde le classement brut (les doublons y sont
  // de l'évidence, pas du bruit).
  const picked: typeof ranked = [];
  const pool = ranked.slice(0, 24);
  while (picked.length < Math.max(0, k) && pool.length) {
    let best = 0; let bestScore = -Infinity;
    pool.forEach((cand, i) => {
      const redundancy = picked.length
        ? Math.max(...picked.map(({ episode }) =>
            episodeRelevance(cand.episode, episode.features)))
        : 0;
      const mmr = cand.score - 0.35 * redundancy;
      if (mmr > bestScore) { bestScore = mmr; best = i; }
    });
    picked.push(pool.splice(best, 1)[0]!);
  }
  return picked;
}

/** Poids de récence d'un verdict (demi-vie 45 j) : le goût dérive, un
 * verdict ancien informe encore mais ne verrouille pas le présent.
 * Référence = verdict le plus récent par défaut (déterministe en test). */
export function verdictWeight(ep: BrainEpisode, reference: number): number {
  const at = ep.outcome?.at ?? ep.at;
  return Math.pow(0.5, Math.max(0, reference - at) / (45 * 86400000));
}
const latestAt = (state: BrainMemoryState) =>
  state.episodes.reduce((a, e) => Math.max(a, e.outcome?.at ?? e.at), 0);

export interface MemoryInsight {
  label: string;
  /** taux de garde observé sur le segment, 0..1 */
  keepRate: number;
  n: number;
  confidence: number;
}

/**
 * Réflexion synthétisée (règles, pas de modèle) : segments où Lorenzo
 * garde/jette nettement, seulement avec évidence suffisante (n ≥ 3) et
 * confiance croissante avec n — jamais une conclusion sur un cas.
 */
export function reflectMemory(state: BrainMemoryState, now?: number): MemoryInsight[] {
  const judged = state.episodes.filter((e) => e.outcome?.liked !== undefined);
  const reference = now !== undefined && Number.isFinite(now) ? now : latestAt(state); // horloge illisible (inf17) : référence = dernier verdict daté, jamais NaN
  const segments = new Map<string, { kept: number; w: number; n: number }>();
  const add = (label: string, liked: boolean, w: number) => {
    const seg = segments.get(label) ?? { kept: 0, w: 0, n: 0 };
    seg.n += 1; seg.w += w; if (liked) seg.kept += w;
    segments.set(label, seg);
  };
  for (const e of judged) {
    const liked = e.outcome!.liked!;
    const f = e.features;
    const w = verdictWeight(e, reference);
    if (f.mood) add(`ambiance ${f.mood}`, liked, w);
    if (f.energy !== undefined) add(f.energy < 0.45 ? 'énergie calme' : f.energy > 0.7 ? 'énergie forte' : 'énergie moyenne', liked, w);
    if (f.complexity !== undefined) add(f.complexity < 0.45 ? 'simple/épuré' : f.complexity > 0.7 ? 'chargé/complexe' : 'complexité moyenne', liked, w);
    if (f.bpm) add(f.bpm < 95 ? 'tempo lent' : f.bpm > 135 ? 'tempo rapide' : 'tempo moyen', liked, w);
    if (f.density !== undefined) add(f.density < 22 ? 'texture aérée' : f.density > 42 ? 'texture dense' : 'texture moyenne', liked, w);
    for (const src of f.sources ?? []) {
      const [kind, ...rest] = src.split(':');
      add(rest.length ? `source ${rest.join(':')} (${kind})` : `source ${src}`, liked, w);
    }
  }
  return [...segments.entries()]
    .filter(([, seg]) => seg.n >= 3)
    .map(([label, seg]) => ({
      label,
      keepRate: Math.round((seg.kept / seg.w) * 100) / 100,
      n: seg.n,
      // Confiance sur l'effectif pondéré récence, pas le compte brut :
      // 3 verdicts vieux de 6 mois ne valent pas 3 verdicts d'hier.
      confidence: Math.round(Math.min(0.95, seg.w / (seg.w + 4)) * 100) / 100,
    }))
    .filter((i) => Math.abs(i.keepRate - 0.5) >= 0.18)
    .sort((a, b) => Math.abs(b.keepRate - 0.5) * b.confidence - Math.abs(a.keepRate - 0.5) * a.confidence)
    .slice(0, 8);
}

export interface CalibrationStats {
  n: number;
  /** Brier : erreur quadratique moyenne prédiction vs verdict (0 = parfait) */
  brier: number | null;
  /** ECE : écart moyen pondéré confiance annoncée vs fréquence réelle */
  ece: number | null;
  /** prédiction moyenne vs taux de garde réel (biais signé) */
  bias: number | null;
  /** log-loss (règle propre stricte, punit la surconfiance) */
  logLoss: number | null;
  /** taux de garde réel des prédictions jugées (base de comparaison) */
  baseRate: number | null;
  /** skill Brier vs prédire toujours le taux de base (>0 = mieux) */
  brierSkill: number | null;
  /** prédictions jugées consolidées en archive (épisodes oubliés) */
  archived: number;
}

/** Calibration mesurée sur les seules prédictions annoncées avant verdict. */
export function calibrationStats(state: BrainMemoryState): CalibrationStats {
  // Épisode déjà consolidé en archive puis ré-ajouté vivant (import,
  // restauration partielle, inf17) : compté dans l'archive ET en
  // ligne vivante, n doublait sur la même prédiction.
  const archivedIds = new Set(state.archive?.ids ?? []);
  const rows = state.episodes.filter(calibrationEligible)
    .filter((e) => !archivedIds.has(e.id))
    .map((e) => ({ p: e.predicted!.keepProb, y: e.outcome!.liked! ? 1 : 0 }));
  const arch = state.archive;
  const n = rows.length + (arch?.n ?? 0);
  if (!n) {
    return { n: 0, brier: null, ece: null, bias: null, logLoss: null,
      baseRate: null, brierSkill: null, archived: 0 };
  }
  const bins = Array.from({ length: 5 }, (_, i) =>
    arch ? { ...arch.bins[i]! } : { p: 0, y: 0, n: 0 });
  let brierSum = arch?.brierSum ?? 0; let logSum = arch?.logLossSum ?? 0;
  let pSum = bins.reduce((a, b) => a + b.p, 0); let ySum = bins.reduce((a, b) => a + b.y, 0);
  for (const r of rows) {
    brierSum += (r.p - r.y) ** 2;
    const p = Math.max(0.02, Math.min(0.98, r.p));
    logSum += -(r.y ? Math.log(p) : Math.log(1 - p));
    pSum += r.p; ySum += r.y;
    const bin = bins[Math.min(4, Math.floor(r.p * 5))]!;
    bin.p += r.p; bin.y += r.y; bin.n += 1;
  }
  // Bornes de sortie (inf20, défense en profondeur) : un état
  // construit hors normalize (fusion, ancien format) ne doit jamais
  // présenter un taux de base > 1 ou un biais > 1 comme mesuré.
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const baseRate = clamp01(ySum / n);
  const brier = clamp01(brierSum / n);
  const baseBrier = baseRate * (1 - baseRate);
  return {
    n, brier: round3(brier),
    ece: round3(clamp01(bins.filter((b) => b.n)
      .reduce((a, bin) => a + (bin.n / n) * Math.abs(bin.y / bin.n - bin.p / bin.n), 0))),
    bias: round3(Math.max(-1, Math.min(1, clamp01(pSum / n) - baseRate))),
    logLoss: round3(Math.max(0, logSum / n)),
    baseRate: round3(baseRate),
    brierSkill: baseBrier > 0.01 ? round3(1 - brier / baseBrier) : null,
    archived: arch?.n ?? 0,
  };
}

export interface SegmentCalibration {
  segment: string; n: number; bias: number; brier: number; keepRate: number;
}

/** Clé de segment d'une situation (le plus spécifique d'abord). */
export function calibrationSegmentKey(f: EpisodeFeatures): string | null {
  if (f.mood) return `ambiance ${f.mood}`;
  if (f.genre) return `genre ${f.genre}`;
  if (f.structure) return `forme ${f.structure}`;
  return null;
}

/**
 * Calibration par segment : un biais global nul peut cacher deux
 * biais opposés (sombre sous-confiant, joyeux sur-confiant — paradoxe
 * de Simpson). Segments n ≥ 6 seulement, triés par biais absolu.
 */
export function calibrationBySegment(state: BrainMemoryState): SegmentCalibration[] {
  const segs = new Map<string, { n: number; p: number; y: number; brier: number }>();
  // Même exclusion d'archive que calibrationStats (inf18) : un
  // épisode consolidé puis ré-ajouté vivant comptait double ici
  // (n de segment gonflé) alors que le total le comptait une fois.
  const archivedIds = new Set(state.archive?.ids ?? []);
  for (const e of state.episodes.filter(calibrationEligible)
    .filter((ep) => !archivedIds.has(ep.id))) {
    const key = calibrationSegmentKey(e.features);
    if (!key) continue;
    const seg = segs.get(key) ?? { n: 0, p: 0, y: 0, brier: 0 };
    const p = e.predicted!.keepProb; const y = e.outcome!.liked! ? 1 : 0;
    seg.n += 1; seg.p += p; seg.y += y; seg.brier += (p - y) ** 2;
    segs.set(key, seg);
  }
  return [...segs.entries()].filter(([, seg]) => seg.n >= 6)
    .map(([segment, seg]) => ({
      segment, n: seg.n, bias: round3(seg.p / seg.n - seg.y / seg.n),
      brier: round3(seg.brier / seg.n), keepRate: round3(seg.y / seg.n),
    }))
    .sort((a, b) => Math.abs(b.bias) - Math.abs(a.bias));
}

const logit = (p: number) => Math.log(p / (1 - p));
const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/**
 * Recalibration bornée des prédictions annoncées (type Platt : logistique
 * sur le logit, intercept + pente) ajustée sur les seules prédictions
 * passées déjà jugées, avec prior fort vers l'identité (petit n = presque
 * aucun effet, jamais d'isotonic qui surajuste à n<100). Caps durs :
 * intercept ±1,2, pente 0,4..2,2, sortie 0,05..0,95. Sous 8 verdicts
 * prédits : identité, on ne calibre pas sur du bruit.
 * Pondération récence (demi-vie 45 j, comme le penchant) : mesuré
 * inf12, 40 verdicts vieux de 180 j écrasaient 12 verdicts récents
 * contraires et la recalibration annonçait l'inverse du goût actuel
 * (0,8 → 0,35 alors que les 12 derniers à 0,8 étaient tous gardés).
 * Le goût dérive ; l'ancien informe, il ne verrouille pas.
 */
export function recalibrateKeepProb(
  state: BrainMemoryState, raw: number, segment?: EpisodeFeatures,
): number {
  // Probabilité illisible (inf17) : NaN traversait logit/sigmoid et
  // ressortait NaN jusqu'au brief — aucune information = 0,5 dit tel quel.
  if (!Number.isFinite(raw)) return 0.5;
  // Archive exclue comme partout (inf18) : la recalibration
  // ré-apprenait un épisode consolidé ré-ajouté vivant en plus de
  // son agrégat — double poids sur la même prédiction jugée.
  const archivedIds = new Set(state.archive?.ids ?? []);
  const eligible = state.episodes.filter(calibrationEligible)
    .filter((e) => !archivedIds.has(e.id));
  const reference = eligible.reduce((a, e) => Math.max(a, e.outcome!.at), 0);
  const rows = eligible
    .map((e) => ({ z: logit(Math.max(0.02, Math.min(0.98, e.predicted!.keepProb))),
      y: e.outcome!.liked! ? 1 : 0, w: verdictWeight(e, reference) }));
  // Identité bornée (inf20) : une probabilité brute hors [0,1]
  // (import, posterior illisible) ressortait telle quelle sous le
  // seuil de 8 — même plafond d'annonce que la sortie ajustée.
  if (rows.length < 8) return Math.max(0.05, Math.min(0.95, raw));
  let alpha = 0; let gamma = 1;
  // Newton pénalisé : prior alpha~0, gamma~1 (précision 2 chacun).
  for (let iter = 0; iter < 25; iter++) {
    let ga = 2 * alpha; let gg = 2 * (gamma - 1);
    let haa = 2; let hag = 0; let hgg = 2;
    for (const r of rows) {
      const p = sigmoid(alpha + gamma * r.z);
      const d = (p - r.y) * r.w; const w = Math.max(0.01, p * (1 - p)) * r.w;
      ga += d; gg += d * r.z; haa += w; hag += w * r.z; hgg += w * r.z * r.z;
    }
    const det = haa * hgg - hag * hag;
    if (Math.abs(det) < 1e-9) break;
    alpha -= (hgg * ga - hag * gg) / det;
    gamma -= (haa * gg - hag * ga) / det;
    alpha = Math.max(-1.2, Math.min(1.2, alpha));
    gamma = Math.max(0.4, Math.min(2.2, gamma));
  }
  const globalP = (p0: number) =>
    sigmoid(alpha + gamma * logit(Math.max(0.02, Math.min(0.98, p0))));
  let p = globalP(raw);
  // Résidu de segment (hiérarchique) : après la recalibration globale,
  // le segment de la situation (ambiance/genre/forme) peut encore être
  // biaisé en sens opposé au global. Correction = résidu moyen du
  // segment, rétréci n/(n+12), plafonné ±0,6 logit, n ≥ 6 exigé —
  // jamais un second Platt complet sur petit n.
  const key = segment ? calibrationSegmentKey(segment) : null;
  if (key) {
    const segRows = eligible.filter((e) => calibrationSegmentKey(e.features) === key);
    if (segRows.length >= 6) {
      const effN = segRows.reduce((a, e) => a + verdictWeight(e, reference), 0);
      const residual = segRows.reduce((a, e) =>
        a + verdictWeight(e, reference)
          * ((e.outcome!.liked! ? 1 : 0) - globalP(e.predicted!.keepProb)), 0)
        / Math.max(0.001, effN);
      const shift = Math.max(-0.6, Math.min(0.6,
        residual * 2.2 * (effN / (effN + 12))));
      p = sigmoid(logit(Math.max(0.02, Math.min(0.98, p))) + shift);
    }
  }
  return Math.round(Math.max(0.05, Math.min(0.95, p)) * 1000) / 1000;
}

/**
 * Penchant énergie/complexité déduit des verdicts + retouches (borné,
 * évidence-gated, pondéré récence demi-vie 45 j pour suivre la dérive du
 * goût sans oublier). Retouches : contribution directionnelle plafonnée
 * ±0,04 par axe au total — le goût par genre apprend en parallèle, le
 * plafond global de délibération (±0,14) borne la somme des deux.
 */
export function episodicLean(
  state: BrainMemoryState, now?: number,
): { energy: number; complexity: number; n: number; corrections: number;
  /** centroïde pondéré des morceaux gardés : cible à approcher sans dépasser */
  target?: { energy: number; complexity: number };
  /** deux zones gardées distinctes (goût bimodal) : le centroïde tombe
   * alors dans la zone rejetée — la cible devient le mode le plus proche */
  modes?: Array<{ energy: number; complexity: number; weight: number }> } {
  const judged = state.episodes.filter((e) => e.outcome?.liked !== undefined
    && e.features.energy !== undefined && e.features.complexity !== undefined);
  const corrections = state.episodes.filter((e) => e.kind === 'correction' && e.correction);
  const reference = now !== undefined && Number.isFinite(now) ? now : latestAt(state); // horloge illisible (inf17) : référence = dernier verdict daté, jamais NaN
  const corrLean = (axis: 'energy' | 'complexity') => {
    let sum = 0; let w = 0;
    for (const e of corrections) {
      const weight = verdictWeight(e, reference);
      sum += e.correction![axis] * weight; w += weight;
    }
    return w ? Math.max(-0.04, Math.min(0.04, (sum / Math.max(1, w)) * 0.04 * Math.min(1, w / 3))) : 0;
  };
  if (judged.length < 3) {
    return {
      energy: Math.round(corrLean('energy') * 1000) / 1000,
      complexity: Math.round(corrLean('complexity') * 1000) / 1000,
      n: judged.length, corrections: corrections.length,
    };
  }
  const mean = (xs: BrainEpisode[], pick: (e: BrainEpisode) => number) => {
    if (!xs.length) return null;
    let sum = 0; let w = 0;
    for (const e of xs) { const weight = verdictWeight(e, reference); sum += pick(e) * weight; w += weight; }
    return sum / w;
  };
  const kept = judged.filter((e) => e.outcome!.liked);
  const thrown = judged.filter((e) => !e.outcome!.liked);
  const effectiveN = judged.reduce((a, e) => a + verdictWeight(e, reference), 0);
  const lean = (pick: (e: BrainEpisode) => number, axis: 'energy' | 'complexity') => {
    const k = mean(kept, pick); const t = mean(thrown, pick);
    if (k === null) return corrLean(axis);
    const raw = t === null ? (k - 0.55) * 0.5 : (k - t) * 0.45;
    // Force croissante avec l'évidence effective (récence), plafond dur :
    // la mémoire penche, elle ne pilote jamais à la place de Lorenzo.
    const strength = Math.min(1, effectiveN / 10);
    return Math.round(Math.max(-0.12, Math.min(0.12, raw * strength + corrLean(axis))) * 1000) / 1000;
  };
  const targetE = mean(kept, (e) => e.features.energy!);
  const targetC = mean(kept, (e) => e.features.complexity!);
  // Goût bimodal (mesuré : gardé calme/simple ET fort/chargé, milieu
  // jeté) : lean ≈ 0 et centroïde = milieu rejeté, la délibération
  // poussait vers ce milieu. 2-moyennes déterministe pondérée récence
  // sur les gardés ; modes retenus seulement si séparés, peuplés des
  // deux côtés et vallée réelle autour du centroïde (pas un goût large
  // découpé en deux). Même leçon que les exemplaires libre3, côté cerveau.
  const modes = (() => {
    if (kept.length < 6 || targetE === null || targetC === null) return undefined;
    const pts = kept.map((e) => ({
      e: e.features.energy!, c: e.features.complexity!, w: verdictWeight(e, reference),
    }));
    const sorted = [...pts].sort((a, b) => (a.e + a.c) - (b.e + b.c));
    let centers = [sorted[0]!, sorted[sorted.length - 1]!].map((p) => ({ e: p.e, c: p.c }));
    let groups: typeof pts[] = [[], []];
    for (let iter = 0; iter < 8; iter++) {
      groups = [[], []];
      for (const pt of pts) {
        const d = centers.map((ct) => (pt.e - ct.e) ** 2 + (pt.c - ct.c) ** 2);
        groups[d[0]! <= d[1]! ? 0 : 1]!.push(pt);
      }
      centers = groups.map((g, i) => {
        const w = g.reduce((a, pt) => a + pt.w, 0);
        return w ? {
          e: g.reduce((a, pt) => a + pt.e * pt.w, 0) / w,
          c: g.reduce((a, pt) => a + pt.c * pt.w, 0) / w,
        } : centers[i]!;
      });
    }
    const weights = groups.map((g) => g.reduce((a, pt) => a + pt.w, 0));
    const separation = Math.hypot(centers[0]!.e - centers[1]!.e, centers[0]!.c - centers[1]!.c);
    const totalW = weights[0]! + weights[1]!;
    const valleyW = pts.filter((pt) =>
      Math.hypot(pt.e - targetE, pt.c - targetC) < 0.18).reduce((a, pt) => a + pt.w, 0);
    if (groups.some((g) => g.length < 2) || separation < 0.38
      || valleyW > totalW * 0.25) return undefined;
    return centers.map((ct, i) => ({
      energy: Math.round(ct.e * 1000) / 1000,
      complexity: Math.round(ct.c * 1000) / 1000,
      weight: Math.round(weights[i]! * 100) / 100,
    })).sort((a, b) => a.energy - b.energy);
  })();
  return {
    energy: lean((e) => e.features.energy!, 'energy'),
    complexity: lean((e) => e.features.complexity!, 'complexity'),
    n: judged.length, corrections: corrections.length,
    ...(targetE !== null && targetC !== null && kept.length >= 2
      ? { target: { energy: Math.round(targetE * 1000) / 1000, complexity: Math.round(targetC * 1000) / 1000 } }
      : {}),
    ...(modes ? { modes } : {}),
  };
}

// ---------------------------------------------------------- corrections

/** Penchant génération d'une préférence déclarée (mots-clés bornés,
 * casse/accents insensibles) : source unique délibération + récap —
 * une préférence hors mots-clés est notée au profil/discussion, elle
 * ne prétend pas piloter la génération. */
export function declaredPreferenceLean(
  label: string, polarity: number, strength = 0.9,
): { energy: number; complexity: number } {
  const t = label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const w = polarity * strength * 0.08;
  const lean = { energy: 0, complexity: 0 };
  if (/calme|doux|pose|lent|chill|sombre/.test(t)) lean.energy -= Math.abs(w) * Math.sign(polarity || 1);
  if (/energ|fort|hype|dansant|rapide|lumineux|joyeux/.test(t)) lean.energy += w;
  if (/simple|epure|minimal|aere/.test(t)) lean.complexity -= Math.abs(w) * Math.sign(polarity || 1);
  if (/charge|complexe|riche|dense|rolls/.test(t)) lean.complexity += w;
  return lean;
}

export type MemoryCorrection =
  | { op: 'prefer'; label: string; polarity: number }
  /** rétractation d'une préférence déclarée (« oublie que je préfère… ») :
   * retire la préférence, ne crée pas la préférence inverse */
  | { op: 'unprefer'; label: string }
  | { op: 'exclude'; label: string }
  | { op: 'unexclude'; label: string }
  /** « oublie les cloches » (inf18) : retire préférence ET exclusion
   * de l'étiquette — l'oubli dit ne choisit pas entre les deux, et
   * ne crée ni l'une ni l'autre. */
  | { op: 'forget-label'; label: string }
  /** verdictOnly : « oublie mon dernier verdict » cible le dernier
   * épisode JUGÉ, pas une retouche/choix aveugle plus récent (inf16) */
  | { op: 'forget-last'; verdictOnly?: boolean }
  | { op: 'forget-all' };

/** Même étiquette au sens du profil (casse/accents/articles insensibles). */
const sameLabel = (a: string, b: string): boolean => slug(a) === slug(b) && slug(a) !== '';

const slug = (label: string) => label.toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').slice(0, 60);

/** Correction explicite de Lorenzo : le profil obéit, l'historique de verdicts du goût n'est pas réécrit. */
export function applyMemoryCorrection(
  state: BrainMemoryState, correction: MemoryCorrection, now: number,
): { state: BrainMemoryState; line: string } {
  switch (correction.op) {
    case 'prefer': {
      const label = str(correction.label, 120);
      if (!label) return { state, line: 'Préférence vide : rien enregistré.' };
      const id = slug(label);
      // Même étiquette importée sous un autre id (inf20) : remplacée,
      // pas doublée en contradiction au profil.
      const keptPrefs = state.preferences
        .filter((p) => p.id !== id && !sameLabel(p.label, label));
      // Plafond dit honnêtement (inf20) : la préférence la plus
      // ancienne retirée au plafond était perdue en silence.
      const cappedPref = keptPrefs.length >= MAX_PREFERENCES
        ? keptPrefs[0]!.label : null;
      const preferences = [
        ...keptPrefs,
        {
          id, label, polarity: num(correction.polarity, 1, -1, 1),
          strength: 0.9, source: 'declaree' as const, updatedAt: now,
        },
      ].slice(-MAX_PREFERENCES);
      const lean = declaredPreferenceLean(label, correction.polarity);
      const steers = lean.energy !== 0 || lean.complexity !== 0;
      // Dernière instruction explicite gagne (cerveau6) : chercher une
      // étiquette exclue lève l'exclusion, sinon profil et exclusions
      // se contredisaient en silence dans le récap et la délibération.
      const lifted = correction.polarity > 0
        ? state.exclusions.filter((x) => sameLabel(x, label)) : [];
      const exclusions = lifted.length
        ? state.exclusions.filter((x) => !sameLabel(x, label)) : state.exclusions;
      return {
        state: { ...state, preferences, exclusions },
        line: `Noté dans ton profil : ${correction.polarity >= 0 ? 'tu cherches' : 'tu évites'} « ${label} »`
          + `${lifted.length ? ' — exclusion levée au passage (dernière instruction gagne)' : ''}`
          + `${steers ? ' — les prochaines générations pencheront dans ce sens, borné' : ' — noté pour la discussion et le profil, sans réglage automatique de génération'}`
          + `${cappedPref ? ` Plafond de profil atteint : ta préférence la plus ancienne « ${cappedPref} » a été retirée pour faire la place.` : ''}`
          + ' ; ça ne retouche pas le morceau ouvert (dis la retouche pour ça). Corrigeable en phrase.',
      };
    }
    case 'unprefer': {
      const label = str(correction.label, 120);
      if (!label) return { state, line: 'Préférence vide : rien retiré.' };
      const preferences = state.preferences.filter((p) => !sameLabel(p.label, label) && p.id !== slug(label));
      return {
        state: { ...state, preferences },
        line: preferences.length === state.preferences.length
          ? `« ${label} » n’était pas dans ton profil : rien à retirer.`
          : `Préférence retirée de ton profil : « ${label} » (sans créer la préférence inverse ; tes verdicts restent).`,
      };
    }
    case 'exclude': {
      const label = str(correction.label, 80);
      if (!label) return { state, line: 'Exclusion vide : rien enregistré.' };
      const alreadyExcluded = state.exclusions.some((x) => sameLabel(x, label));
      // Plafond dit honnêtement (inf20) : à 32 exclusions, la plus
      // ancienne redevenait possible en silence.
      const cappedExclusion = !alreadyExcluded
        && state.exclusions.length >= MAX_EXCLUSIONS
        ? state.exclusions[0]! : null;
      const exclusions = alreadyExcluded
        ? state.exclusions : [...state.exclusions, label].slice(-MAX_EXCLUSIONS);
      // Symétrique : exclure une étiquette cherchée retire la
      // préférence positive contradictoire (dernière instruction gagne).
      const dropped = state.preferences.filter((p) => p.polarity > 0 && sameLabel(p.label, label));
      const preferences = dropped.length
        ? state.preferences.filter((p) => !(p.polarity > 0 && sameLabel(p.label, label)))
        : state.preferences;
      return {
        state: { ...state, exclusions, preferences },
        line: `Exclusion notée : plus de « ${label} » sans que tu le redemandes.`
          + `${dropped.length ? ' Préférence contradictoire retirée du profil.' : ''}`
          + `${cappedExclusion ? ` Plafond d’exclusions atteint : la plus ancienne « ${cappedExclusion} » a été retirée et redevient possible — redis-la si tu la veux encore.` : ''}`,
      };
    }
    case 'unexclude': {
      const label = str(correction.label, 80);
      const exclusions = state.exclusions.filter((x) => !sameLabel(x, label));
      return {
        state: { ...state, exclusions },
        line: exclusions.length === state.exclusions.length
          ? `« ${correction.label} » n’était pas dans tes exclusions.`
          : `Exclusion levée : « ${correction.label} » redevient possible.`,
      };
    }
    case 'forget-label': {
      const label = str(correction.label, 120);
      if (!label) return { state, line: 'Étiquette vide : rien oublié.' };
      const preferences = state.preferences
        .filter((p) => !sameLabel(p.label, label) && p.id !== slug(label));
      const exclusions = state.exclusions.filter((x) => !sameLabel(x, label));
      const removed = preferences.length !== state.preferences.length
        || exclusions.length !== state.exclusions.length;
      return {
        state: { ...state, preferences, exclusions },
        line: removed
          ? `« ${label} » oublié du profil (préférence et exclusion retirées, sans créer l’inverse ; tes verdicts restent).`
          : `« ${label} » n’était ni dans ton profil ni dans tes exclusions : rien à oublier.`,
      };
    }
    case 'forget-last': {
      if (!state.episodes.length) return { state, line: 'Aucun épisode à oublier.' };
      // Le plus RÉCENT daté, pas le dernier du tableau (cerveau6) :
      // après une fusion/restauration, de vieux épisodes importés sont
      // ajoutés en fin de tableau et « oublie le dernier » oubliait un
      // vieux verdict au lieu du sien. Égalité de date : le plus tard
      // inséré gagne (ordre d'arrivée local).
      // verdictOnly (inf16) : « oublie mon dernier verdict » oubliait
      // la retouche plus récente et laissait le verdict en place.
      const pool = state.episodes
        .map((e, i) => ({ e, i }))
        .filter(({ e }) => !correction.verdictOnly || e.outcome?.liked !== undefined);
      if (!pool.length) {
        return { state, line: 'Aucun verdict jugé à oublier dans la mémoire du cerveau.' };
      }
      let lastIdx = pool[0]!.i;
      for (const { e, i } of pool) {
        const at = Math.max(e.at, e.outcome?.at ?? 0);
        const best = Math.max(state.episodes[lastIdx]!.at, state.episodes[lastIdx]!.outcome?.at ?? 0);
        if (at >= best) lastIdx = i;
      }
      const last = state.episodes[lastIdx]!;
      // Cohérence : oublier un épisode jugé décompte aussi habitudes
      // et heure de verdict (sinon le récap compterait un fantôme).
      const habits = { ...state.habits, corrections: { ...state.habits.corrections },
        verdictHours: [...state.habits.verdictHours] };
      if (last.outcome?.liked !== undefined) {
        if (last.outcome.liked) habits.keeps = Math.max(0, habits.keeps - 1);
        else habits.discards = Math.max(0, habits.discards - 1);
        const h = new Date(last.outcome.at).getHours();
        habits.verdictHours[h] = Math.max(0, (habits.verdictHours[h] ?? 0) - 1);
      }
      if (last.kind === 'correction' && last.correction) {
        const theme = last.id.startsWith('blind-') ? 'choix aveugle'
          : Object.keys(habits.corrections).find((k) => last.decision.includes(k));
        if (theme) habits.corrections[theme] = Math.max(0, habits.corrections[theme]! - 1);
      }
      // Tombstone (inf15) : sans lui, la réparation au démarrage
      // réinjectait ce verdict depuis le journal de goût dès le
      // prochain lancement — l'oubli demandé durait une session.
      const forgotten = last.outcome?.liked !== undefined && last.projectId
        ? [...(state.forgotten ?? []).filter((f) => f.projectId !== last.projectId),
            { projectId: last.projectId, at: now }].slice(-128)
        : state.forgotten;
      return {
        state: {
          ...state, episodes: state.episodes.filter((_, i) => i !== lastIdx), habits,
          ...(forgotten ? { forgotten } : {}),
        },
        line: `Épisode oublié : « ${last.decision.slice(0, 90)} ». Tes verdicts de goût restent inchangés`
          + `${last.outcome?.liked !== undefined ? ' (il ne sera pas réinjecté au démarrage ; re-taper le même garder/jeter le réapprendra, rien compté double)' : ''}.`,
      };
    }
    case 'forget-all':
      return {
        // Wildcard daté : les verdicts de goût antérieurs ne sont pas
        // réinjectés au démarrage, les nouveaux verdicts repassent.
        state: { ...emptyBrainMemory(), forgotten: [{ projectId: '*', at: now }] },
        line: 'Mémoire du cerveau effacée (épisodes, profil, exclusions) et non réinjectée au démarrage. Le goût appris par garder/jeter est conservé : réinitialise-le séparément si tu veux tout repartir.',
      };
  }
}

/**
 * Commande mémoire dite en phrase dans la discussion (« je préfère… »,
 * « plus jamais de… », « oublie… »). Pure et testée ; null = pas une
 * commande mémoire, le routage normal (créer/changer/avis) s'applique.
 */
function parseOneMemoryCommand(raw: string): MemoryCorrection | null {
  // Préfixe oral (« finalement j'aime les cloches ») : retiré avant lecture.
  // Préfixes oraux (inf20) : « moi/perso/en vrai j'aime les
  // cloches » tombaient en discussion, profil dit perdu.
  const t = raw.replace(/^(?:(?:finalement|alors|bon|bah|en fait|moi|perso|en vrai|franchement|du coup|bref|évidemment|bien sûr|au final|en gros|merci|sincèrement|clairement|voilà|hop|tiens|en définitive|de toute façon|ah non|mais si|si(?=,)|non(?=,))[, ]+)+/i, '')
    .replace(/^(?:retiens|note) que\s+/i, 'souviens-toi que ')
    // Comparatif (inf22) : « je préfère les cloches aux violons »
    // apprenait l'étiquette « cloches aux violons » ; le comparé
    // n'est ni cherché ni évité d'office, seule la tête est notée.
    .replace(/^(je (?:préfère|prefere) .+?)\s+(?:aux|au|à la|plutôt que)\s+.+$/i, '$1')
    .replace(/^j'aime mieux\s+(.+?)(?:\s+que\s+.+)?$/i, "j'aime $1");
  const clean = (s: string) => s.split(/\s+mais\s+/i)[0]!.split(',')[0]!
    .replace(/[.!?…]+$/, '').trim()
    // Intensifieurs oraux en tête (inf16) : « pas du tout les
    // cloches », « pas trop le fort » polluaient l'étiquette apprise.
    // « pas » nu aussi (inf17) : « oublie que j'aime pas les cloches »
    // cherchait l'étiquette « pas les cloches », jamais retirée.
    .replace(/^(?:(?:pas\s+)?(?:du tout|trop|vraiment|bien|beaucoup|grave|largement|énormément|carrément|de fou|de ouf|à mort)\s+)+/i, '')
    .replace(/^pas\s+/i, '')
    // Intensifieurs positifs (inf20) : « j'aime bien/beaucoup les
    // cloches », « je déteste grave… », « je préfère largement le
    // calme » apprenaient l'étiquette polluée « bien les cloches »
    // — et « oublie que j'aime bien les cloches » ne retirait rien.
    .replace(/^(?:bien|beaucoup|grave|largement|énormément|carrément|de fou|de ouf|surtout|particulièrement|avant tout|que)\s+/i, '')
    // Intensifieur en queue (inf21) : « j'aime les cloches grave/
    // de fou/énormément », « plus jamais de cloches grave »
    // apprenaient l'étiquette polluée, jamais retrouvée ensuite.
    .replace(/(?:\s+(?:grave|carrément|énormément|de fou|de ouf|vraiment|beaucoup|trop|à mort|merci(?: beaucoup)?|stp|évidemment|bien sûr|finalement|sincèrement|clairement|c'est sûr|voilà))+$/i, '')
    // Suffixe de levée (inf20) : « autorise les cloches à nouveau »
    // cherchait l'étiquette « cloches à nouveau », jamais levée.
    .replace(/\s+(?:à nouveau|de nouveau)$/i, '')
    // « je préfère quand c'est calme » (inf18) : étiquette « calme »,
    // pas « quand c'est calme » qui ne matchait rien au profil.
    .replace(/^quand c'est\s+/i, '')
    .replace(/^(?:de la|de l'|des|du|de|les|la|le|l')\s+/i, '').trim();
  // Étiquette générique seulement : « j'aime ce morceau / ça » est un
  // avis sur le titre ouvert (routage normal), pas un profil.
  const generic = (label: string) => label.length >= 2
    && !/^(ce|cet|cette|celui|ça|ca|cela|lui|elle|le morceau|le beat|le titre|ce morceau|ce beat|ce titre)\b/i.test(label)
    // Infinitif verdict nu (inf21) : « je préfère le garder »
    // apprenait la préférence « garder » au profil.
    && !/^(garder|jeter|conserver|rejeter|valider)$/i.test(label);
  // Forget-all ancré (inf18) : « oublie tout le reste » effaçait
  // toute la mémoire sur un « tout » en tête de phrase composée.
  let m = t.match(/^(?:oublie|efface)\s+(?:tout(?: ça| ca)?|toute (?:ta|la) mémoire|ta mémoire)(?:\s*,?\s*(?:merci(?: beaucoup)?|stp|s'il te plaît)(?:\s+(?:merci|stp))?)?\s*[.!…]*$/i);
  if (m) return { op: 'forget-all' };
  m = t.match(/^(?:oublie|efface|annule|retire)\s+(?:mon dernier verdict|le dernier verdict|mon verdict|ce verdict)\b/i);
  if (m) return { op: 'forget-last', verdictOnly: true };
  m = t.match(/^je veux oublier\s+(?:le dernier|ça|cela)\b/i);
  if (m) return { op: 'forget-last' };
  m = t.match(/^(?:oublie|efface|annule|retire)\s+(?:le dernier|ça|cela|ce souvenir)\b/i);
  if (m) return { op: 'forget-last' };
  // « oublie les cloches », « enlève les cloches de ma mémoire »
  // (inf18) : aucune commande reconnue, l'oubli dit tombait en
  // discussion. Article exigé : « oublie que… » reste la
  // rétractation ci-dessous. « retire les cloches » nu reste une
  // retouche du morceau, jamais une commande mémoire.
  m = t.match(/^(?:oublie|efface)\s+(?=(?:les|le|la|l'|des|du)\s)(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'forget-label', label: clean(m[1]!) };
  m = t.match(/^(?:enlève|retire|supprime)\s+(.+?)\s+de ma mémoire\s*[.!…]*$/i);
  if (m && generic(clean(m[1]!))) return { op: 'forget-label', label: clean(m[1]!) };
  // Rétractation (cerveau6) : « oublie que je préfère X », « je ne
  // préfère plus X » (sans « de » : avec « de », « je préfère plus de
  // basse » = davantage, oral ambigu tranché par la préposition).
  m = t.match(/^(?:oublie|efface|retire)(?: que)?\s+(?:ma préférence pour|je (?:préfère|prefere|déteste|deteste)|j'aime|j'adore)\s+(.+)$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'unprefer', label: clean(m[1]!) } : null;
  m = t.match(/^je (?:ne )?(?:préfère|prefere) plus\s+(?!de\s|des\s|du\s)(.+)$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'unprefer', label: clean(m[1]!) } : null;
  // « j'aime plus les cloches » (inf17) : ne…plus oral sans « ne »,
  // appris comme préférence +1 à l'étiquette « plus les cloches » —
  // l'inverse exact. Article exigé après « plus » : « plus de basse »
  // reste le davantage oral, tranché comme pour « je préfère plus de ».
  // « plus du tout » (inf20) : « j'aime plus du tout les cloches »
  // était appris +1 à l'étiquette « plus du tout les cloches » —
  // l'inverse exact. Objet générique (ce morceau/ça) : aucune
  // commande profil, jamais de retombée en préférence positive.
  m = t.match(/^(?:souviens-toi(?: que)?\s+)?(?:j'aime|j'adore|je kiffe|je (?:déteste|deteste)|je n'aime|je n'adore|je ne (?:déteste|deteste)) plus\s+(?:trop\s+|vraiment\s+|du tout\s+)?(?=(?:les|le|la|l'|des|ce|cet|cette|ça|ca)\s)(.+)$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'unprefer', label: clean(m[1]!) } : null;
  // « je suis plus fan des cloches » (inf19) : rétractation perdue.
  m = t.match(/^(?:oublie|efface)(?: que)?\s+je suis fan (?:des|du|de la|de l'|de)\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'unprefer', label: clean(m[1]!) };
  m = t.match(/^j'évite plus\s+(.+)$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'unprefer', label: clean(m[1]!) } : null;
  m = t.match(/^je suis plus (?:du tout )?fan (?:des|du|de la|de l'|de)\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'unprefer', label: clean(m[1]!) };
  m = t.match(/^(?:plus jamais de|plus jamais|jamais plus de|jamais plus|jamais de|interdis|interdit|exclus|bannis)\s+(.+)$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'exclude', label: clean(m[1]!) } : null;
  m = t.match(/^je (?:ne )?(?:veux|voudrais) plus jamais (?:entendre\s+)?(?:de\s+|des\s+|du\s+|les\s+|le\s+|la\s+)?(.+)$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'exclude', label: clean(m[1]!) } : null;
  // « je veux jamais de X », « je veux pas plus de X » (inf16) :
  // exclusion, pas une préférence négative à l'étiquette polluée
  // « plus de X ».
  m = t.match(/^je (?:ne )?(?:veux|voudrais) jamais (?:entendre\s+)?(?:de\s+|des\s+|du\s+|les\s+|le\s+|la\s+)?(.+)$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'exclude', label: clean(m[1]!) } : null;
  m = t.match(/^je (?:ne )?veux pas plus (?:de\s+|des\s+|du\s+)(.+)$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'exclude', label: clean(m[1]!) } : null;
  m = t.match(/^je ne (?:veux|voudrais) plus (?:entendre\s+)?(?:de\s+|des\s+|du\s+|les\s+|le\s+|la\s+)?(.+)$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'exclude', label: clean(m[1]!) } : null;
  // « je veux plus entendre de cloches » (inf20) : l'oral sans
  // « ne » tombait en discussion, l'écrit apprenait l'étiquette
  // « entendre les cloches ». « entendre » tranche l'ambiguïté
  // plus=davantage, comme « du tout ».
  m = t.match(/^je (?:ne )?veux plus entendre (?:de\s+|des\s+|du\s+|les\s+|le\s+|la\s+)?(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'exclude', label: clean(m[1]!) };
  // « je veux plus de X du tout » : le « du tout » tranche l'ambiguïté
  // orale plus=davantage / plus=ne…plus, en exclusion.
  m = t.match(/^je (?:ne )?veux plus (?:de\s+|des\s+|du\s+)?(.+?)\s+du tout$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'exclude', label: clean(m[1]!) } : null;
  // Exclusion orale nue (inf22, sondée) : « pas de cloches »,
  // « sans cloches ni violons », « ne mets pas de cloches »,
  // « évite de mettre des cloches » tombaient en discussion.
  // « plus de cloches » seul reste ambigu (davantage) : non lu.
  m = t.match(/^(?:pas de|pas des|sans|aucune?|zéro|zero)\s+(.+)$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'exclude', label: clean(m[1]!) } : null;
  m = t.match(/^(?:ne mets pas|mets pas|ne mets plus|tu peux pas mettre|arrête de mettre|évite de mettre)\s+(?:de\s+|des\s+|du\s+)?(.+)$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'exclude', label: clean(m[1]!) } : null;
  // Levée niée (inf17) : « autorise pas les cloches » levait
  // l'exclusion de l'étiquette « pas les cloches » (rien, dit comme
  // absent) — c'est une exclusion, pas une levée.
  m = t.match(/^(?:n'autorise pas|autorise pas|remets pas|ne remets pas)\s+(.+)$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'exclude', label: clean(m[1]!) } : null;
  m = t.match(/^(?:autorise à nouveau|autorise de nouveau|réautorise|autorise|tu peux remettre|remets|remettre)\s+(.+)$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'unexclude', label: clean(m[1]!) } : null;
  m = t.match(/^(?:lève|supprime|retire|enlève) l['’]exclusion (?:sur\s+|des\s+|du\s+|de la\s+|de\s+)?(.+)$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'unexclude', label: clean(m[1]!) } : null;
  // « retire les cloches de mes exclusions » (inf17) : aucune commande
  // reconnue, la levée demandée tombait en discussion Qwen.
  m = t.match(/^(?:retire|enlève|supprime)\s+(.+?)\s+(?:de|des|dans)\s+(?:mes\s+|tes\s+)?exclusions$/i);
  if (m) return generic(clean(m[1]!)) ? { op: 'unexclude', label: clean(m[1]!) } : null;
  m = t.match(/^souviens-toi(?: que)?\s+(?:je |j')?(?:n'aime pas|aime pas|déteste|deteste|veux moins de|évite|evite)\s+(.+)$/i);
  if (m) return { op: 'prefer', label: clean(m[1]!), polarity: -1 };
  m = t.match(/^souviens-toi(?: que)?\s+(?:je |j')?(?:préfère|prefere|aime|adore|kiffe|cherche)\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: 1 };
  // Jamais et intensifieur avant pas (inf22, sondés) : « j'aime
  // jamais les cloches », « j'aime vraiment/grave pas les cloches »
  // étaient appris À L'ENVERS (+1, étiquette nettoyée). « j'évite
  // pas » n'est pas une préférence : aucune commande.
  if (/^j'évite pas\b/i.test(t)) return null;
  m = t.match(/^(?:j'aime|j'adore|je kiffe|je (?:préfère|prefere)) jamais\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: -1 };
  m = t.match(/^(?:j'aime|je n'aime|j'adore|je n'adore|je kiffe|je ne kiffe|je (?:ne )?(?:préfère|prefere|veux)) (?:vraiment|grave) pas (?:de\s+|des\s+|du\s+)?(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: -1 };
  // Négation orale sans « ne » (cerveau6) : en français parlé, le
  // « ne » tombe dans la grande majorité des négations (Meisner,
  // C-ORAL-ROM : 71 % sans « ne », 89 % en conversation privée) —
  // « je préfère pas les cloches » était appris À L'ENVERS (+1).
  // Négation écrite (inf18) : « je ne veux pas de cloches »,
  // « je ne préfère pas les cloches », « je n'adore pas… »,
  // « je ne kiffe pas… » tombaient en discussion — seul l'oral
  // sans « ne » était lu.
  m = t.match(/^je (?:ne )?(?:préfère|prefere|veux) pas (?:de\s+|des\s+|du\s+)?(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: -1 };
  // « je déteste pas les cloches » (inf16) : double négation orale,
  // apprise à l'envers avec l'étiquette « pas les cloches ». Ne pas
  // détester n'est pas préférer : aucune commande, discussion.
  // « j'évite… », « je supporte pas… », « je suis pas fan de… »
  // (inf18) : profil négatif dit autrement, perdu en discussion.
  m = t.match(/^(?:je n'aime pas|j'aime pas|j'adore pas|je n'adore pas|je kiffe pas|je ne kiffe pas|j'évite|je (?:ne )?supporte (?:pas|plus)|je peux plus supporter|je peux pas supporter|je suis pas fan (?:des|du|de la|de l'|de)|je (?:déteste|deteste|veux moins de|évite|evite)(?! pas\b))\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: -1 };
  m = t.match(/^évite\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: -1 };
  m = t.match(/^pas\s+(?:les|le|la|l')\s*(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: -1 };
  m = t.match(/^je (?:préfère|prefere|cherche) plus de\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: 1 };
  m = t.match(/^je (?:préfère|prefere|veux plus de|cherche)\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: 1 };
  m = t.match(/^je suis (?:grave |trop |vraiment |surtout )?fan (?:à mort |grave )?(?:des|du|de la|de l'|de)\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: 1 };
  m = t.match(/^(?:j'aime|j'adore|je kiffe)\s+(?!pas\b)(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: 1 };
  // Profil dit autrement (inf22, sondé) : « accro aux cloches »,
  // « un faible pour les cloches », topicalisation « les cloches,
  // je les adore » tombaient en discussion. Objet générique
  // (ce morceau) exclu par generic() : verdict, pas profil.
  m = t.match(/^je suis accro (?:aux|au|à la|à l'|à|des|du|de la|de)\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: 1 };
  m = t.match(/^j'ai un faible pour\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: 1 };
  m = t.match(/^(?:les|le|la|l')\s*(.+?)[, ]+(?:j'adore|je les adore|je les aime|je l'aime|j'aime)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: 1 };
  m = t.match(/^(?:les|le|la|l')\s*(.+?)[, ]+(?:je les déteste|je le déteste|je la déteste)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: -1 };
  // Profil dit autrement (inf23, sondé) : craque pour, dingue/fou
  // des, pas/plus accro, saoulent, « c'est mon truc », topicalisation
  // plus jamais tombaient en discussion — profil dit perdu, ou
  // exclusion dite jamais appliquée.
  m = t.match(/^je suis plus (?:du tout )?accro (?:aux|au|à la|à l'|à|des|du|de la|de)\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'unprefer', label: clean(m[1]!) };
  m = t.match(/^je suis pas (?:du tout )?accro (?:aux|au|à la|à l'|à|des|du|de la|de)\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: -1 };
  m = t.match(/^je craque pas pour\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: -1 };
  m = t.match(/^je craque pour\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: 1 };
  m = t.match(/^je suis (?:dingue|fou|folle) (?:des|du|de la|de l'|de)\s+(.+)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: 1 };
  m = t.match(/^(?:les|le|la|l')\s*(.+?)\s+me saoule(?:nt)?$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: -1 };
  m = t.match(/^(?:les|le|la|l')\s*(.+?)[, ]+ça me saoule$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: -1 };
  m = t.match(/^(?:les|le|la|l')\s*(.+?)[, ]+c'est mon truc$/i);
  if (m && generic(clean(m[1]!))) return { op: 'prefer', label: clean(m[1]!), polarity: 1 };
  m = t.match(/^(?:les|le|la|l')\s*(.+?)[, ]+(?:plus jamais|jamais)$/i);
  if (m && generic(clean(m[1]!))) return { op: 'exclude', label: clean(m[1]!) };
  m = t.match(/^(?:oublie|efface)\s+(.+)$/i);
  if (m && generic(clean(m[1]!)) && !/\b(?:je|tu|que)\b/i.test(m[1]!)
    && !/^(?:tout|toute|tous|toutes)\b/i.test(m[1]!.trim())) {
    return { op: 'forget-label', label: clean(m[1]!) };
  }
  m = t.match(/^souviens-toi(?: que)?\s+(.+)$/i);
  if (m) return { op: 'prefer', label: clean(m[1]!), polarity: 1 };
  return null;
}

export function parseMemoryCommand(text: string): MemoryCorrection | null {
  return parseMemoryCommands(text)[0] ?? null;
}

/**
 * Phrase composée (cerveau6) : « je préfère le calme mais plus jamais
 * de cloches » = deux commandes appliquées dans l'ordre, au lieu d'une
 * étiquette polluée « calme mais plus jamais de cloches ». Découpage
 * seulement si CHAQUE morceau est une commande mémoire reconnue —
 * sinon la phrase entière garde le routage normal (aucun morceau
 * appliqué à moitié).
 */
export function parseMemoryCommands(text: string): MemoryCorrection[] {
  // Apostrophe typographique du clavier mobile = même commande.
  const t = text.trim().replace(/\s+/g, ' ').replace(/’/g, "'");
  // Virgule comprise (inf17) : « j'aime le calme, je déteste les
  // cloches » n'apprenait que le calme, la seconde moitié était
  // coupée par clean() en silence. Même garde : chaque morceau doit
  // être une commande reconnue, sinon routage entier inchangé.
  const parts = t.split(/(?:\s+(?:mais|et)\s+|,\s*)(?=(?:plus jamais|jamais (?:de|plus)|pas (?:les|le|la)|je |j'|oublie|efface|autorise|tu peux|souviens-toi|retiens que|note que|moi |perso )\b)/i);
  if (parts.length > 1) {
    const parsed = parts.map((part) => parseOneMemoryCommand(part.trim()));
    // Liste dans un morceau composé (inf19) : « j'aime le calme et
    // les cloches mais je déteste les violons » apprenait l'étiquette
    // unique « calme et les cloches » — l'expansion de liste ne
    // s'appliquait qu'à la phrase simple.
    if (parsed.every((cmd) => cmd !== null)) {
      return parts.flatMap((part, i) => expandPreferList(parsed[i]!, part.trim()));
    }
  }
  const single = parseOneMemoryCommand(t);
  if (!single) return [];
  return expandPreferList(single, t);
}

/** « je préfère le calme et les cloches » / liste à virgule : une
 * préférence par étiquette, même polarité, étiquettes courtes sans
 * verbe d'action — sinon la commande unique inchangée. */
function expandPreferList(single: MemoryCorrection, t: string): MemoryCorrection[] {
  // « je préfère le calme et les cloches » (inf17) : une étiquette
  // unique « calme et les cloches » ne matchait ni l'un ni l'autre
  // dans le profil/exclusions. Deux préférences de même polarité,
  // seulement si les deux étiquettes sont génériques et courtes.
  // Listes « ni » et têtes négatives (inf21) : « j'aime pas les
  // cloches ni les violons », « je déteste les cloches ni les
  // violons », « je suis pas fan des cloches ni des violons »
  // apprenaient l'étiquette unique « cloches ni les violons ».
  const splitLabels = (tail: string) => {
    const bare = tail.replace(/[.!?…]+$/, '');
    let parts = bare.split(/(?:,\s*|;\s*|\s+et\s+|\s+ni\s+)(?=(?:les|le|la|l'|des|du|de la|de|aux|au|à la|à)\s)/i);
    // Liste nue au pluriel (inf22) : « cloches, violons et pianos »,
    // « sans cloches ni violons » — second élément sans article.
    // Pluriel exigé des deux côtés : « rock et roll » reste une
    // seule étiquette composée, jamais découpée.
    if (parts.length === 1) {
      const plural = bare.split(/(?:,\s*|;\s*|\s+et\s+|\s+ni\s+)(?=[a-zà-ÿ]+[sx](?:\s|,|;|$))/i);
      if (plural.length > 1 && /[sx]$/i.test(plural[0]!.trim().split(/\s+/).pop()!.replace(/[,;]+$/, ''))) {
        parts = plural;
      }
    }
    return parts.map((x) => x.replace(/^(?:pas\s+)?(?:du tout\s+)?(?:bien|beaucoup|grave|largement|vraiment|trop|carrément|de fou|de ouf)?\s*/i, '')
      .replace(/^(?:les|le|la|l'|des|du|de la|de|aux|au|à la|à)\s+/i, '')
      .replace(/\s+(?:grave|carrément|énormément|de fou|de ouf)$/i, '')
      .replace(/[,;]+$/, '').trim());
  };
  const usable = (labels: string[]) => labels.length > 1
    && labels.every((l) => l.length >= 2 && l.length <= 40
      && !/\b(?:crée|refais|plus jamais|je|tu)\b/i.test(l));
  if (single.op === 'prefer') {
    // Liste à virgule (inf18) : « j'aime le calme, les cloches et la
    // douceur » n'apprenait que le calme, le reste coupé par clean()
    // en silence. Découpage seulement sur articles, étiquettes
    // courtes sans verbe d'action — « j'aime le calme, crée un
    // beat » reste une seule préférence + action composée côté UI.
    const list = t.match(/^(?:souviens-toi(?: que)?\s+(?:je |j')?(?:préfère|aime|adore|kiffe|cherche)|je (?:préfère|prefere|cherche)|j'aime|j'adore|je kiffe|j'aime pas|j'adore pas|je kiffe pas|je (?:déteste|deteste)|je suis (?:grave |trop |vraiment )?fan (?:à mort |grave )?(?:des|du|de la|de l'|de)|je suis pas fan (?:des|du|de la|de l'|de)|je (?:ne )?supporte (?:pas|plus)|j'évite|je (?:évite|evite)|je suis accro (?:aux|au|à la|à l'|à)|je suis pas accro (?:aux|au|à la|à l'|à)|j'ai un faible pour|je craque pour|je craque pas pour|je suis (?:dingue|fou|folle) (?:des|du|de la|de l'|de))\s+(.+)$/i);
    if (list) {
      const labels = splitLabels(list[1]!);
      if (usable(labels)) {
        return labels.map((label) => ({ op: 'prefer' as const, label, polarity: single.polarity }));
      }
    }
    const labels = splitLabels(single.label);
    if (usable(labels)) {
      return labels.map((label) => ({ op: 'prefer' as const, label, polarity: single.polarity }));
    }
  }
  // Listes d'exclusion/oubli/rétractation (inf20) : « plus jamais
  // de cloches ni de violons », « oublie les cloches et les
  // violons » apprenaient une étiquette unique polluée qui ne
  // matchait ni l'une ni l'autre. Même garde : connecteur de liste
  // explicite (ni de / et + article), étiquettes courtes.
  // Liste à virgule (inf21) : clean() coupait à la virgule avant
  // l'expansion — « plus jamais de cloches, de violons ni de
  // pianos », « oublie les cloches, les violons et les pianos »,
  // « autorise les cloches, les violons… » ne gardaient que la
  // première étiquette. Queue relue depuis la phrase entière,
  // même garde d'étiquettes (un verbe d'action après la virgule
  // bloque l'expansion, la commande unique inchangée s'applique).
  if (single.op === 'exclude' || single.op === 'forget-label'
    || single.op === 'unprefer' || single.op === 'unexclude') {
    const tail = t.match(/^(?:oublie|efface|retire)(?: que)?\s+(?:ma préférence pour|je (?:préfère|prefere|déteste|deteste)|j'aime|j'adore)\s+(.+)$/i)?.[1]
      ?? t.match(/^(?:plus jamais de|plus jamais|jamais plus de|jamais plus|jamais de|interdis|interdit|exclus|bannis|autorise à nouveau|autorise de nouveau|réautorise|autorise|tu peux remettre|remets|remettre|oublie|efface|pas de|pas des|sans|ne mets pas|mets pas|ne mets plus)\s+(.+)$/i)?.[1];
    for (const source of [tail, single.label]) {
      if (!source) continue;
      const labels = splitLabels(source);
      if (usable(labels)) return labels.map((label) => ({ ...single, label }));
    }
  }
  return [single];
}

/** Récap visible et corrigeable : faits de la mémoire, rien d'inventé. */
export function brainRecapLines(state: BrainMemoryState): string[] {
  const lines: string[] = [];
  const judgedEps = state.episodes.filter((e) => e.outcome?.liked !== undefined);
  const keptEps = judgedEps.filter((e) => e.outcome!.liked).length;
  // Comptes fidèles (cerveau4) : épisodes conservés d'un côté, total
  // historique des habitudes de l'autre — au plafond d'oubli ou après
  // import, les deux divergent et l'ancienne ligne les mélangeait.
  const habitTotal = state.habits.keeps + state.habits.discards;
  lines.push(state.episodes.length
    ? `Mémoire : ${state.episodes.length} épisode(s) conservé(s), dont ${judgedEps.length} jugé(s) par toi (${keptEps} gardé(s), ${judgedEps.length - keptEps} jeté(s))`
      + `${habitTotal !== judgedEps.length ? ` ; total historique de tes verdicts : ${state.habits.keeps} gardé(s), ${state.habits.discards} jeté(s) (épisodes anciens oubliés au plafond, calibration consolidée en archive)` : ''}.`
    : 'Mémoire : aucun épisode pour l’instant — chaque morceau créé puis gardé/jeté nourrira les suivants.');
  for (const insight of reflectMemory(state).slice(0, 4)) {
    lines.push(`Réflexion : ${insight.label} — gardé ${Math.round(insight.keepRate * 100)} % du temps (n=${insight.n}, confiance ${Math.round(insight.confidence * 100)} %).`);
  }
  const prefs = state.preferences.filter((p) => p.polarity !== 0);
  if (prefs.length) {
    lines.push(`Profil explicite : ${prefs.map((p) => `${p.polarity > 0 ? 'chercher' : 'éviter'} « ${p.label} »`).join(' · ')}.`);
  }
  if (state.exclusions.length) lines.push(`Exclusions : ${state.exclusions.join(', ')}.`);
  const lean = episodicLean(state);
  if (lean.n >= 3 || lean.corrections) {
    const dir = (v: number, lo: string, hi: string) =>
      Math.abs(v) < 0.015 ? 'neutre' : `${v < 0 ? lo : hi} (${v > 0 ? '+' : ''}${Math.round(v * 100)} pts, borné)`;
    lines.push(`Ce que tes verdicts m'ont appris : énergie ${dir(lean.energy, 'vers le calme', 'vers le fort')}, `
      + `complexité ${dir(lean.complexity, 'vers le simple', 'vers le chargé')} `
      + `(${lean.n} verdict(s) pondérés récence${lean.corrections ? `, ${lean.corrections} signal(s) directionnel(s) retouches/choix aveugles` : ''}).`);
  }
  if (lean.modes) {
    lines.push(`Deux zones gardées mesurées (énergie ${lean.modes.map((m) => `${Math.round(m.energy * 100)} %`).join(' et ')}) : je vise la plus proche, pas le milieu entre les deux.`);
  }
  // Plus récente datée, pas dernière du tableau (inf15 : après fusion,
  // un vieil épisode importé en fin de tableau passait pour la
  // dernière leçon alors que le dernier verdict disait autre chose).
  const lastLesson = state.episodes.filter((e) => e.lesson)
    .reduce<BrainEpisode | null>((best, e) =>
      !best || Math.max(e.at, e.outcome?.at ?? 0) >= Math.max(best.at, best.outcome?.at ?? 0)
        ? e : best, null);
  if (lastLesson) lines.push(`Dernière leçon : ${lastLesson.lesson}`);
  if (state.forgotten?.length) {
    lines.push(state.forgotten.some((f) => f.projectId === '*')
      ? 'Oubli explicite respecté : la mémoire effacée n’est pas réinjectée depuis tes verdicts de goût ; seuls tes nouveaux verdicts la nourrissent.'
      : `Oubli explicite respecté : ${state.forgotten.length} verdict(s) retiré(s) de la mémoire du cerveau à ta demande, non réinjecté(s) au démarrage (goût conservé).`);
  }
  // Dernier verdict réel daté (cerveau6) : Lorenzo peut vérifier d'un
  // coup d'œil que son garder/jeter de tout à l'heure est bien capturé,
  // sans fouiller. Le plus récent daté, pas le dernier du tableau.
  const lastJudged = judgedEps.reduce<BrainEpisode | null>((best, e) =>
    !best || (e.outcome!.at >= best.outcome!.at) ? e : best, null);
  if (lastJudged) {
    lines.push(`Dernier verdict capturé : ${lastJudged.outcome!.liked ? 'gardé' : 'jeté'}`
      + `${lastJudged.outcome!.at > 0 ? ` le ${new Date(lastJudged.outcome!.at).toLocaleString('fr-FR')}` : ' (date inconnue, import ancien)'}.`);
  }
  // Contradiction héritée (ancien état/import) : dite, jamais masquée.
  const contradictions = prefs.filter((p) => p.polarity > 0
    && state.exclusions.some((x) => sameLabel(x, p.label)));
  if (contradictions.length) {
    lines.push(`Contradiction dans ton profil : tu cherches et tu exclus « ${contradictions.map((p) => p.label).join(', ')} » — dis-moi laquelle garder (« je préfère… » ou « plus jamais de… », la dernière instruction gagne).`);
  }
  const cal = calibrationStats(state);
  if (cal.n >= 3) {
    lines.push(`Calibration : sur ${cal.n} prédictions annoncées avant ton verdict${cal.archived ? ` (dont ${cal.archived} consolidée(s) en archive)` : ''}, Brier ${cal.brier} (0 = parfait), log-loss ${cal.logLoss}, écart moyen ${cal.ece}, biais ${cal.bias! > 0 ? '+' : ''}${cal.bias}${cal.brierSkill !== null ? `, skill vs taux de base ${cal.brierSkill}` : ''}.`);
    const worstSeg = calibrationBySegment(state)[0];
    if (worstSeg && Math.abs(worstSeg.bias) >= 0.15) {
      lines.push(`Calibration par segment : je suis biaisé sur « ${worstSeg.segment} » (biais ${worstSeg.bias > 0 ? '+' : ''}${worstSeg.bias}, n=${worstSeg.n}) — correction segmentée bornée appliquée.`);
    }
  } else if (cal.n > 0) {
    lines.push(`Calibration : ${cal.n} prédiction(s) jugée(s) — trop peu pour un chiffre honnête, je continue de mesurer.`);
  }
  const topCorrection = Object.entries(state.habits.corrections).sort((a, b) => b[1] - a[1])[0];
  if (topCorrection && topCorrection[1] >= 3) {
    lines.push(`Habitude : tu demandes souvent « ${topCorrection[0]} » (${topCorrection[1]} fois) — j’en tiens compte avant de livrer.`);
  }
  lines.push('Corrige-moi en phrase : « je préfère… », « j’aime pas… », « plus jamais de… », « oublie que je préfère… », « oublie le dernier », « oublie tout ».');
  return lines;
}

/**
 * Contexte borné pour la discussion Qwen et les agents : page de
 * mémoire de travail (MemGPT) — profil, exclusions, réflexions et
 * épisodes pertinents seulement, jamais tout l'historique.
 */
export function brainContextSummary(
  state: BrainMemoryState, query: EpisodeFeatures, now: number, maxChars = 900,
  projectId?: string,
): string {
  const parts: string[] = [];
  // Morceau ouvert d'abord : prédiction annoncée et verdict réel de CE
  // titre — l'ancre factuelle la plus utile pour Qwen, avant le profil.
  // Plus récent DATÉ, pas dernier inséré (inf16, même cause que la
  // dernière leçon inf15) : un vieil épisode importé en fin de tableau
  // devenait « ce morceau » pour Qwen — verdict et prédiction faux,
  // et la garde validait ensuite contre ces faux faits.
  const own = projectId
    ? state.episodes
      .filter((e) => e.projectId === projectId
        && (e.kind === 'decision' || e.kind === 'verdict'))
      .reduce<BrainEpisode | undefined>((best, e) =>
        !best || Math.max(e.at, e.outcome?.at ?? 0) >= Math.max(best.at, best.outcome?.at ?? 0)
          ? e : best, undefined)
    : undefined;
  if (own) {
    parts.push(`Ce morceau : ${own.decision}`
      + `${own.predicted ? ` ; garde prédite avant écoute ${Math.round(own.predicted.keepProb * 100)} %` : ''}`
      + `${own.outcome?.liked !== undefined ? ` ; verdict de Lorenzo : ${own.outcome.liked ? 'gardé' : 'jeté'}` : ' ; pas encore jugé par Lorenzo'}`);
  }
  const prefs = state.preferences.filter((p) => p.polarity !== 0);
  if (prefs.length) {
    parts.push(`Profil de Lorenzo : ${prefs.slice(0, 6).map((p) => `${p.polarity > 0 ? 'cherche' : 'évite'} ${p.label}`).join(' ; ')}`);
  }
  if (state.exclusions.length) parts.push(`Exclusions : ${state.exclusions.slice(0, 8).join(', ')}`);
  // Contradiction héritée dite à Qwen aussi (inf20) : le récap la
  // signalait à Lorenzo, mais le contexte envoyait « cherche
  // cloches. Exclusions : cloches » sans un mot — le modèle pouvait
  // affirmer l'une ou l'autre comme un fait tranché.
  const contradictions = prefs.filter((p) => p.polarity > 0
    && state.exclusions.some((x) => sameLabel(x, p.label)));
  if (contradictions.length) {
    parts.push(`Contradiction dans son profil : cherche et exclut « ${contradictions.map((p) => p.label).join(', ')} », dernière instruction à confirmer`);
  }
  const lean = episodicLean(state, now);
  if (lean.n >= 3) {
    parts.push(`Penchant appris de ses verdicts (borné) : énergie ${lean.energy > 0 ? '+' : ''}${Math.round(lean.energy * 100)} pts, complexité ${lean.complexity > 0 ? '+' : ''}${Math.round(lean.complexity * 100)} pts (n=${lean.n})`);
  }
  const insights = reflectMemory(state, now).slice(0, 3);
  if (insights.length) {
    parts.push(`Réflexions mesurées : ${insights.map((i) => `${i.label} gardé ${Math.round(i.keepRate * 100)} % (n=${i.n})`).join(' ; ')}`);
  }
  const episodes = retrieveEpisodes(state, query, now, 4, { diverse: true })
    .filter(({ episode }) => episode.id !== own?.id);
  if (episodes.length) {
    parts.push(`Épisodes proches : ${episodes.map(({ episode }) =>
      `${episode.lesson ?? episode.decision}`).join(' ')}`);
  }
  if (!parts.length) return 'Mémoire de Lorenzo : rien appris encore, aucun goût inventé.';
  const joined = parts.join('. ');
  if (joined.length <= maxChars) return joined;
  // Tronquer à une frontière de phrase/mot : un contexte coupé en plein
  // mot peut faire dire à Qwen un fait déformé.
  const cut = joined.slice(0, maxChars);
  const boundary = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf(' ; '), cut.lastIndexOf(' '));
  return boundary > maxChars * 0.5 ? cut.slice(0, boundary) : cut;
}
