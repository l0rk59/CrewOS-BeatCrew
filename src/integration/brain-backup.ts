// Sauvegarde TOTALE du cerveau (lot cerveau5) : verdicts garder/
// retoucher/jeter, goût libre + sous-genres, mémoire épisodique,
// profil déclaré, exclusions, choix aveugles et historique d'axes —
// tout ce qui apprend de Lorenzo et vivait seulement en localStorage
// de l'appareil (cerveau4 : « changer d'appareil sans autre transfert
// les perd »). Ce module est le snapshot versionné embarqué dans la
// sauvegarde totale chiffrée (sync/total-backup.ts v2) ; les anciennes
// sauvegardes v1 restent lisibles et disent que le cerveau y est absent.
//
// Fusion de restauration = UNION idempotente, jamais écrasement ni
// double comptage : restaurer deux fois le même fichier ne change
// rien la seconde fois. Règles par type de donnée (recherche
// offline-first, voir docs/CERVEAU-QI-MUSICAL.md) : journaux
// (verdicts, épisodes, duels) fusionnés par identité stable, conflit
// à clé égale = verdict le plus récent daté, sinon local conservé et
// conflit COMPTÉ dans le rapport (jamais silencieux) ; agrégats sans
// journal complet (compteurs au-delà des plafonds, penchants de
// retouche, habitudes) fusionnés en max conservateur + plancher
// journal — un historique disjoint au-delà des plafonds peut être
// sous-compté, jamais compté double. Restauration sur appareil neuf :
// exacte, rien n'est perdu.
//
// Aucun verdict n'est inventé ici : on transporte et fusionne les
// seuls signaux réels déjà enregistrés.

import {
  emptyTaste, normalizeTaste, type GenreTaste, type Taste, type TasteVerdict,
} from '../agents/taste';
import {
  BRAIN_MEMORY_KEY, emptyBrainMemory, isForgottenVerdict,
  normalizeBrainMemoryState, recordEpisode,
  type BrainEpisode, type BrainMemoryState,
} from './brain-memory';
import {
  BLIND_AXIS_HISTORY_KEY, EFFECTS_RACK_KEY, LEARNING_TASTE_KEY, TASTE_KEY,
  TASTE_SEED_KEY, THE_BRAIN_KEY,
} from './taste-keys';
import {
  emptyRackLearned, mergeRackLearned, mergeTheBrain, normalizeRackLearned,
  normalizeTheBrain, rackLearnedIsEmpty,
  type RackLearnedSnapshot, type TheBrainSnapshot,
} from './brain-backup-extras';

export type { RackLearnedSnapshot, TheBrainSnapshot };

export const BRAIN_SNAPSHOT_FORMAT = 'crewos-brain';
export const BRAIN_SNAPSHOT_VERSION = 1;

export interface BlindAxisRecord { axis: string; championWon: boolean }

export interface BrainSnapshot {
  format: typeof BRAIN_SNAPSHOT_FORMAT;
  version: typeof BRAIN_SNAPSHOT_VERSION;
  exportedAt: number;
  /** goût complet : journal des verdicts, genres/sous-genres, retouches,
   * A/B aveugle (duels), affinités, signature */
  taste: Taste;
  /** mémoire épisodique complète : épisodes, archive de calibration,
   * préférences déclarées, exclusions, habitudes */
  memory: BrainMemoryState;
  /** miroir learning.taste CrewOS (affinités Spotify/feedback) */
  learningTaste: Record<string, number>;
  /** seed de premier lancement déjà appliqué (ne pas le réappliquer) */
  tasteSeedApplied: boolean;
  /** historique d'axes des séries A/B (apprentissage par axe) */
  blindAxisHistory: BlindAxisRecord[][];
  /** rack d'effets appris : verrous de Lorenzo + corrections manuelles
   * apprises (cerveau6 ; absent/null sur les snapshots d'avant) */
  effectsRack?: RackLearnedSnapshot | null;
  /** mémoire THE Brain Studio OS (cerveau6 ; absent/null avant) */
  theBrain?: TheBrainSnapshot | null;
}

export interface BrainSalvage {
  /** entrées brutes écartées par la normalisation (corruption réparée
   * par sauvetage du reste, comptée — jamais une perte silencieuse) */
  droppedVerdicts: number;
  droppedGenres: number;
  droppedEpisodes: number;
  droppedPreferences: number;
  droppedExclusions: number;
  droppedDuels: number;
  droppedRackCorrections: number;
  droppedTheBrainEpisodes: number;
  /** version d'origine si migration (0 = snapshot sans version) */
  migratedFrom: number | null;
}

const emptySalvage = (): BrainSalvage => ({
  droppedVerdicts: 0, droppedGenres: 0, droppedEpisodes: 0,
  droppedPreferences: 0, droppedExclusions: 0, droppedDuels: 0,
  droppedRackCorrections: 0, droppedTheBrainEpisodes: 0,
  migratedFrom: null,
});

export function brainSalvageTotal(s: BrainSalvage): number {
  return s.droppedVerdicts + s.droppedGenres + s.droppedEpisodes
    + s.droppedPreferences + s.droppedExclusions + s.droppedDuels
    + s.droppedRackCorrections + s.droppedTheBrainEpisodes;
}

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const AXES = ['batterie', 'mélodie', 'basse', 'harmonie', 'tout'];

function cleanLearningTaste(raw: unknown): Record<string, number> {
  const r = rec(raw);
  if (!r) return {};
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(r).slice(0, 512)) {
    // eslint-disable-next-line no-control-regex -- frontière d'import
    if (!key || key.length > 120 || /[\u0000-\u001f\u007f]/.test(key)) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue;
    out[key] = Math.round(clamp(value, 0, 100) * 100) / 100;
  }
  return out;
}

function cleanAxisHistory(raw: unknown): BlindAxisRecord[][] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(-12).map((records) => (Array.isArray(records) ? records : [])
    .filter((r): r is BlindAxisRecord => !!rec(r)
      && AXES.includes((r as BlindAxisRecord).axis)
      && typeof (r as BlindAxisRecord).championWon === 'boolean')
    .slice(0, 64)
    .map((r) => ({ axis: r.axis, championWon: r.championWon })))
    .filter((records) => records.length > 0);
}

const countKeys = (v: unknown): number => {
  const r = rec(v);
  return r ? Object.keys(r).length : 0;
};
const countArray = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

export type BrainSnapshotParse =
  | { ok: true; snapshot: BrainSnapshot; salvage: BrainSalvage }
  | { ok: false; error: string };

/**
 * Frontière de confiance + migration : un snapshot relu d'un fichier
 * (ou d'un stockage ancien) est normalisé champ par champ ; les
 * entrées illisibles sont écartées et COMPTÉES, le reste est sauvé.
 * Une version future inconnue est refusée franchement plutôt que
 * lue de travers.
 */
export function parseBrainSnapshot(raw: unknown): BrainSnapshotParse {
  const r = rec(raw);
  if (!r) return { ok: false, error: 'Snapshot cerveau illisible (pas un objet).' };
  if (r.format !== undefined && r.format !== BRAIN_SNAPSHOT_FORMAT) {
    return { ok: false, error: 'Format de snapshot cerveau non reconnu.' };
  }
  const version = typeof r.version === 'number' ? r.version : 0;
  if (version > BRAIN_SNAPSHOT_VERSION) {
    return {
      ok: false,
      error: `Snapshot cerveau version ${version} plus récente que cette app (max ${BRAIN_SNAPSHOT_VERSION}) : mets l'app à jour, rien n'a été appliqué.`,
    };
  }
  if (!rec(r.taste) || !rec(r.memory)) {
    return { ok: false, error: 'Snapshot cerveau incomplet (goût ou mémoire absent) : rien n’a été appliqué.' };
  }
  const taste = normalizeTaste(r.taste);
  const memory = normalizeBrainMemoryState(r.memory);
  const effectsRack = rec(r.effectsRack) ? normalizeRackLearned(r.effectsRack) : null;
  const theBrain = normalizeTheBrain(r.theBrain);
  const rawTaste = rec(r.taste)!;
  const rawMemory = rec(r.memory)!;
  const salvage: BrainSalvage = {
    droppedVerdicts: Math.max(0, countKeys(rawTaste.verdicts) - countKeys(taste.verdicts)),
    droppedGenres: Math.max(0, countKeys(rawTaste.genres) - countKeys(taste.genres)),
    droppedEpisodes: Math.max(0, countArray(rawMemory.episodes) - memory.episodes.length),
    droppedPreferences: Math.max(0, countArray(rawMemory.preferences) - memory.preferences.length),
    droppedExclusions: Math.max(0, countArray(rawMemory.exclusions) - memory.exclusions.length),
    droppedDuels: Math.max(0,
      countKeys(rec(rawTaste.blind)?.duels) - countKeys(taste.blind?.duels)),
    droppedRackCorrections: Math.max(0,
      countArray(rec(r.effectsRack)?.learnedCorrections) - (effectsRack?.learnedCorrections.length ?? 0)),
    droppedTheBrainEpisodes: Math.max(0,
      countArray(rec(r.theBrain)?.episodic) - (theBrain?.episodic.length ?? 0)),
    migratedFrom: version < BRAIN_SNAPSHOT_VERSION ? version : null,
  };
  return {
    ok: true,
    salvage,
    snapshot: {
      format: BRAIN_SNAPSHOT_FORMAT,
      version: BRAIN_SNAPSHOT_VERSION,
      exportedAt: typeof r.exportedAt === 'number' && Number.isFinite(r.exportedAt)
        ? clamp(r.exportedAt, 0, 4102444800000) : 0,
      taste,
      memory,
      learningTaste: cleanLearningTaste(r.learningTaste),
      tasteSeedApplied: r.tasteSeedApplied === true,
      blindAxisHistory: cleanAxisHistory(r.blindAxisHistory),
      effectsRack,
      theBrain,
    },
  };
}

export function emptyBrainSnapshot(now = 0): BrainSnapshot {
  return {
    format: BRAIN_SNAPSHOT_FORMAT, version: BRAIN_SNAPSHOT_VERSION, exportedAt: now,
    taste: emptyTaste(), memory: emptyBrainMemory(),
    learningTaste: {}, tasteSeedApplied: false, blindAxisHistory: [],
    effectsRack: null, theBrain: null,
  };
}

export interface BrainCounts {
  verdicts: number;
  genres: number;
  blindBattles: number;
  episodes: number;
  judgedEpisodes: number;
  preferences: number;
  exclusions: number;
  rackLocks: number;
  rackCorrections: number;
  theBrainEpisodes: number;
}

export function brainCounts(snapshot: BrainSnapshot): BrainCounts {
  return {
    verdicts: countKeys(snapshot.taste.verdicts),
    genres: countKeys(snapshot.taste.genres),
    blindBattles: snapshot.taste.blind?.battles ?? 0,
    episodes: snapshot.memory.episodes.length,
    judgedEpisodes: snapshot.memory.episodes.filter((e) => e.outcome?.liked !== undefined).length,
    preferences: snapshot.memory.preferences.length,
    exclusions: snapshot.memory.exclusions.length,
    rackLocks: Object.keys(snapshot.effectsRack?.roleLocks ?? {}).length,
    rackCorrections: snapshot.effectsRack?.learnedCorrections.length ?? 0,
    theBrainEpisodes: snapshot.theBrain?.episodic.length ?? 0,
  };
}

export function brainSummary(snapshot: BrainSnapshot): string {
  const c = brainCounts(snapshot);
  return `cerveau : ${c.verdicts} verdict(s) garder/jeter, ${c.blindBattles} duel(s) A/B, `
    + `${c.episodes} épisode(s) de mémoire (${c.judgedEpisodes} jugé(s)), `
    + `${c.preferences} préférence(s) déclarée(s), ${c.exclusions} exclusion(s), `
    + `${c.rackLocks} verrou(s) d’effets, ${c.rackCorrections} correction(s) manuelle(s) apprise(s), `
    + `${c.theBrainEpisodes} épisode(s) THE Brain`;
}

// ---------------------------------------------------------- fusion

export interface BrainMergeReport {
  addedVerdicts: number;
  addedEpisodes: number;
  addedPreferences: number;
  addedExclusions: number;
  addedDuels: number;
  addedAxisSeries: number;
  addedRackLocks: number;
  addedRackCorrections: number;
  addedTheBrainEpisodes: number;
  /** même identité, avis différent : le plus récent daté a gagné, ou le
   * local conservé faute de date — compté, jamais silencieux */
  conflicts: number;
  /** entrées écartées par les plafonds de stockage pendant la fusion */
  droppedByCap: number;
}

const maxAbs = (a: number, b: number): number => (Math.abs(b) > Math.abs(a) ? b : a);

function mergeScores(
  a: Record<string, number> | undefined,
  b: Record<string, number> | undefined,
  journal: Record<string, number>,
  journalA: Record<string, number> = {},
  journalB: Record<string, number> = {},
): Record<string, number> | undefined {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {}), ...Object.keys(journal)]);
  if (!keys.size) return undefined;
  const out: Record<string, number> = {};
  for (const key of keys) {
    // Résidu = agrégat stocké moins ce que le journal explique (historique
    // au-delà du plafond). Fusion = journal union + résidu le plus fort :
    // idempotent, disjoint au-delà du plafond sous-compté mais jamais double.
    const residual = maxAbs((a?.[key] ?? 0) - (journalA[key] ?? 0), (b?.[key] ?? 0) - (journalB[key] ?? 0));
    const value = clamp((journal[key] ?? 0) + residual, -6, 12);
    if (value !== 0) out[key] = Math.round(value * 1000) / 1000;
  }
  return Object.keys(out).length ? out : undefined;
}

function mergeTasteIdempotent(
  local: Taste, imported: Taste, report: BrainMergeReport,
): Taste {
  const a = normalizeTaste(local);
  const b = normalizeTaste(imported);
  // Journal des verdicts : union par clé de version. Conflit d'avis à
  // clé égale = le verdict daté le plus récent gagne ; sans date des
  // deux côtés, le local est conservé et le conflit est compté.
  const verdicts: Record<string, TasteVerdict> = { ...(a.verdicts ?? {}) };
  for (const [key, verdict] of Object.entries(b.verdicts ?? {})) {
    const existing = verdicts[key];
    if (!existing) { verdicts[key] = verdict; report.addedVerdicts++; continue; }
    if (existing.liked !== verdict.liked) {
      report.conflicts++;
      if ((verdict.at ?? 0) > (existing.at ?? 0)) verdicts[key] = verdict;
    } else if ((verdict.at ?? 0) > (existing.at ?? 0)) {
      verdicts[key] = verdict;
    }
  }
  const verdictEntries = Object.entries(verdicts)
    .sort((x, y) => (x[1].at ?? 0) - (y[1].at ?? 0));
  report.droppedByCap += Math.max(0, verdictEntries.length - 500);
  const keptVerdicts = Object.fromEntries(verdictEntries.slice(-500));

  // Scores expliqués par le journal union, par genre (plancher exact).
  const journalByGenre = new Map<string, {
    likes: number; dislikes: number;
    lanes: Record<string, number>; presets: Record<string, number>;
    moods: Record<string, number>; subgenres: Record<string, number>;
    likedBpms: number[];
  }>();
  for (const v of Object.values(keptVerdicts)) {
    const j = journalByGenre.get(v.genre) ?? {
      likes: 0, dislikes: 0, lanes: {}, presets: {}, moods: {}, subgenres: {}, likedBpms: [],
    };
    const d = v.liked ? 1 : -1;
    if (v.liked) { j.likes++; j.likedBpms.push(v.bpm); } else j.dislikes++;
    if (v.lane) j.lanes[v.lane] = clamp((j.lanes[v.lane] ?? 0) + d, -4, 6);
    if (v.mood) j.moods[v.mood] = clamp((j.moods[v.mood] ?? 0) + d, -6, 12);
    if (v.subgenre) j.subgenres[v.subgenre] = clamp((j.subgenres[v.subgenre] ?? 0) + d, -4, 6);
    for (const preset of v.presets) j.presets[preset] = clamp((j.presets[preset] ?? 0) + d, -4, 6);
    journalByGenre.set(v.genre, j);
  }

  const journalOfSide = (t: Taste) => {
    const map = new Map<string, typeof journalByGenre extends Map<string, infer V> ? V : never>();
    for (const v of Object.values(t.verdicts ?? {})) {
      const j = map.get(v.genre) ?? {
        likes: 0, dislikes: 0, lanes: {}, presets: {}, moods: {}, subgenres: {}, likedBpms: [],
      };
      const d = v.liked ? 1 : -1;
      if (v.liked) { j.likes++; j.likedBpms.push(v.bpm); } else j.dislikes++;
      if (v.lane) j.lanes[v.lane] = clamp((j.lanes[v.lane] ?? 0) + d, -4, 6);
      if (v.mood) j.moods[v.mood] = clamp((j.moods[v.mood] ?? 0) + d, -6, 12);
      if (v.subgenre) j.subgenres[v.subgenre] = clamp((j.subgenres[v.subgenre] ?? 0) + d, -4, 6);
      for (const preset of v.presets) j.presets[preset] = clamp((j.presets[preset] ?? 0) + d, -4, 6);
      map.set(v.genre, j);
    }
    return map;
  };
  const journalA = journalOfSide(a);
  const journalB = journalOfSide(b);
  const genres: Record<string, GenreTaste> = {};
  const genreIds = new Set([...Object.keys(a.genres), ...Object.keys(b.genres), ...journalByGenre.keys()]);
  for (const genre of genreIds) {
    const ga = a.genres[genre];
    const gb = b.genres[genre];
    const j = journalByGenre.get(genre);
    const likes = Math.max(ga?.likes ?? 0, gb?.likes ?? 0, j?.likes ?? 0);
    const dislikes = Math.max(ga?.dislikes ?? 0, gb?.dislikes ?? 0, j?.dislikes ?? 0);
    const bandit: NonNullable<GenreTaste['bandit']> = {};
    for (const arm of new Set([...Object.keys(ga?.bandit ?? {}), ...Object.keys(gb?.bandit ?? {})])) {
      const va = ga?.bandit?.[arm]; const vb = gb?.bandit?.[arm];
      bandit[arm] = (vb && (!va || vb.pulls > va.pulls)) ? { ...vb } : { ...va! };
    }
    const fxOf = (g?: GenreTaste) => g?.fx;
    const fx = (fxOf(ga)?.samples ?? 0) >= (fxOf(gb)?.samples ?? 0) ? fxOf(ga) : fxOf(gb);
    const leans = {
      energy: maxAbs(ga?.leans?.energy ?? 0, gb?.leans?.energy ?? 0),
      complexity: maxAbs(ga?.leans?.complexity ?? 0, gb?.leans?.complexity ?? 0),
    };
    const bpm = j?.likedBpms.length
      ? Math.round(j.likedBpms.reduce((x, y) => x + y, 0) / j.likedBpms.length)
      : (ga?.likes ?? 0) >= (gb?.likes ?? 0) ? (ga?.bpm ?? gb?.bpm ?? null) : (gb?.bpm ?? null);
    genres[genre] = {
      likes, dislikes,
      lanes: mergeScores(ga?.lanes, gb?.lanes, j?.lanes ?? {}, journalA.get(genre)?.lanes, journalB.get(genre)?.lanes) ?? {},
      presets: mergeScores(ga?.presets, gb?.presets, j?.presets ?? {}, journalA.get(genre)?.presets, journalB.get(genre)?.presets) ?? {},
      bpm,
      ...(leans.energy || leans.complexity ? { leans } : {}),
      ...(fx ? { fx: { ...fx } } : {}),
      ...(() => {
        const moods = mergeScores(ga?.moods, gb?.moods, j?.moods ?? {},
          journalA.get(genre)?.moods, journalB.get(genre)?.moods);
        return moods ? { moods } : {};
      })(),
      ...(() => {
        const subgenres = mergeScores(ga?.subgenres, gb?.subgenres, j?.subgenres ?? {},
          journalA.get(genre)?.subgenres, journalB.get(genre)?.subgenres);
        return subgenres ? { subgenres } : {};
      })(),
      ...(Object.keys(bandit).length ? { bandit } : {}),
    };
  }

  // A/B aveugle : duels union par paire (conflit = plus récent daté),
  // scores = pas du journal union + résidu le plus fort, compteur max.
  const duels: NonNullable<Taste['blind']>['duels'] = { ...(a.blind?.duels ?? {}) };
  for (const [key, duel] of Object.entries(b.blind?.duels ?? {})) {
    const existing = duels[key];
    if (!existing) { duels[key] = duel; report.addedDuels++; continue; }
    if (existing.winner !== duel.winner) {
      report.conflicts++;
      if ((duel.at ?? 0) > (existing.at ?? 0)) duels[key] = duel;
    }
  }
  const duelEntries = Object.entries(duels).sort((x, y) => (x[1].at ?? 0) - (y[1].at ?? 0));
  report.droppedByCap += Math.max(0, duelEntries.length - 32);
  const keptDuels = Object.fromEntries(duelEntries.slice(-32));
  const blindDims = ['energy', 'complexity', 'density', 'swing', 'bpm'] as const;
  const blind = (a.blind || b.blind || Object.keys(keptDuels).length)
    ? {
        battles: Math.max(a.blind?.battles ?? 0, b.blind?.battles ?? 0, Object.keys(keptDuels).length),
        ...Object.fromEntries(blindDims.map((dim) => {
          const journal = Object.values(keptDuels)
            .reduce((sum, d) => sum + (d.steps[dim] ?? 0), 0);
          const journalOf = (t: Taste) => Object.values(t.blind?.duels ?? {})
            .reduce((sum, d) => sum + (d.steps[dim] ?? 0), 0);
          const residual = maxAbs((a.blind?.[dim] ?? 0) - journalOf(a), (b.blind?.[dim] ?? 0) - journalOf(b));
          return [dim, clamp(Math.round((journal + residual) * 100) / 100, -6, 6)];
        })),
        ...(Object.keys(keptDuels).length ? { duels: keptDuels } : {}),
      }
    : undefined;

  const affinities: Record<string, number> = { ...(a.affinities ?? {}) };
  for (const [key, value] of Object.entries(b.affinities ?? {})) {
    affinities[key] = Math.max(affinities[key] ?? 0, value);
  }
  const moodAffinities: Record<string, number> = { ...(a.moodAffinities ?? {}) };
  for (const [key, value] of Object.entries(b.moodAffinities ?? {})) {
    moodAffinities[key] = Math.max(moodAffinities[key] ?? 0, value);
  }
  if (a.signature && b.signature
    && JSON.stringify(a.signature) !== JSON.stringify(b.signature)) report.conflicts++;
  return normalizeTaste({
    version: 1, genres, verdicts: keptVerdicts,
    ...(Object.keys(affinities).length ? { affinities } : {}),
    ...(Object.keys(moodAffinities).length ? { moodAffinities } : {}),
    affinitySource: a.affinitySource ?? b.affinitySource,
    ...(blind ? { blind } : {}),
    ...(a.signature ?? b.signature ? { signature: a.signature ?? b.signature } : {}),
  });
}

function mergeMemoryIdempotent(
  local: BrainMemoryState, imported: BrainMemoryState, report: BrainMergeReport,
): BrainMemoryState {
  const a = normalizeBrainMemoryState(local);
  const b = normalizeBrainMemoryState(imported);
  // Archive de calibration : agrégat d'oubli sans journal — la plus
  // grosse gagne (idempotent ; disjoint sous-compté, jamais double).
  const archive = (b.archive?.n ?? 0) > (a.archive?.n ?? 0) ? b.archive : a.archive;
  // Oublis explicites (inf15) : union des tombstones, et un épisode
  // jugé couvert par un oubli (local ou importé) n'est pas ressuscité
  // par la restauration d'une vieille sauvegarde. Un verdict daté
  // après l'oubli repasse normalement.
  const forgottenByKey = new Map<string, { projectId: string; at: number }>();
  for (const f of [...(a.forgotten ?? []), ...(b.forgotten ?? [])]) {
    const existing = forgottenByKey.get(f.projectId);
    if (!existing || f.at > existing.at) forgottenByKey.set(f.projectId, f);
  }
  const forgotten = [...forgottenByKey.values()]
    .sort((x, y) => x.at - y.at).slice(-128);
  let state: BrainMemoryState = {
    ...a, ...(archive ? { archive } : {}),
    ...(forgotten.length ? { forgotten } : { forgotten: undefined }),
  };
  // Oubli venu de l'autre appareil : l'épisode local couvert est
  // retiré aussi (propagation de l'oubli explicite, conflit compté).
  const beforeForget = state.episodes.length;
  state = {
    ...state,
    episodes: state.episodes.filter((e) => !(e.projectId
      && e.outcome?.liked !== undefined
      && isForgottenVerdict(state, e.projectId, e.outcome.at))),
  };
  report.conflicts += beforeForget - state.episodes.length;
  const archivedIds = new Set(archive?.ids ?? []);
  const byId = new Map(state.episodes.map((e) => [e.id, e]));
  const incoming: BrainEpisode[] = [];
  for (const episode of [...b.episodes].sort((x, y) => x.at - y.at)) {
    // Déjà consolidé dans l'archive retenue : le ré-ajouter compterait
    // la même prédiction jugée deux fois dans la calibration.
    if (!byId.has(episode.id) && archivedIds.has(episode.id)) continue;
    if (!byId.has(episode.id) && episode.projectId
      && episode.outcome?.liked !== undefined
      && isForgottenVerdict(state, episode.projectId, episode.outcome.at)) {
      report.conflicts++;
      continue;
    }
    const existing = byId.get(episode.id);
    if (!existing) { incoming.push(episode); report.addedEpisodes++; continue; }
    const existingLiked = existing.outcome?.liked;
    const incomingLiked = episode.outcome?.liked;
    if (existingLiked !== incomingLiked) {
      // Un épisode jugé d'un côté, en attente de l'autre : le verdict
      // réel gagne (ce n'est pas un conflit d'avis, c'est la résolution).
      // Deux verdicts opposés : le plus récent daté gagne, conflit compté.
      if (existingLiked !== undefined && incomingLiked !== undefined) report.conflicts++;
      if (incomingLiked !== undefined
        && (existingLiked === undefined || (episode.outcome?.at ?? 0) > (existing.outcome?.at ?? 0))) {
        incoming.push(episode);
      }
    }
  }
  for (const episode of incoming) state = recordEpisode(state, episode);
  report.droppedByCap += Math.max(0,
    a.episodes.length + report.addedEpisodes - state.episodes.length);

  const preferences = new Map(state.preferences.map((p) => [p.id, p]));
  for (const pref of b.preferences) {
    const existing = preferences.get(pref.id);
    if (!existing) { preferences.set(pref.id, pref); report.addedPreferences++; continue; }
    if (existing.polarity !== pref.polarity) report.conflicts++;
    if (pref.updatedAt > existing.updatedAt) preferences.set(pref.id, pref);
  }
  const sortedPrefs = [...preferences.values()].sort((x, y) => x.updatedAt - y.updatedAt);
  report.droppedByCap += Math.max(0, sortedPrefs.length - 64);

  const exclusions = [...state.exclusions];
  for (const exclusion of b.exclusions) {
    if (!exclusions.some((x) => x.toLowerCase() === exclusion.toLowerCase())) {
      exclusions.push(exclusion);
      report.addedExclusions++;
    }
  }
  report.droppedByCap += Math.max(0, exclusions.length - 32);

  const judged = state.episodes.filter((e) => e.outcome?.liked !== undefined);
  const corrections: Record<string, number> = { ...a.habits.corrections };
  for (const [theme, count] of Object.entries(b.habits.corrections)) {
    corrections[theme] = Math.max(corrections[theme] ?? 0, count);
  }
  const blindEpisodes = state.episodes.filter((e) => e.id.startsWith('blind-')).length;
  if (blindEpisodes) {
    corrections['choix aveugle'] = Math.max(corrections['choix aveugle'] ?? 0, blindEpisodes);
  }
  return normalizeBrainMemoryState({
    ...state,
    preferences: sortedPrefs.slice(-64),
    exclusions: exclusions.slice(-32),
    habits: {
      sessions: Math.max(a.habits.sessions, b.habits.sessions),
      // Avec un oubli explicite, le max ressusciterait le compte du
      // verdict oublié dans le total historique : plancher jugé +
      // plus petit des deux historiques (sous-compte disjoint assumé,
      // jamais un fantôme contre l'oubli demandé).
      keeps: forgotten.length
        ? Math.max(judged.filter((e) => e.outcome!.liked).length,
            Math.min(a.habits.keeps, b.habits.keeps))
        : Math.max(a.habits.keeps, b.habits.keeps, judged.filter((e) => e.outcome!.liked).length),
      discards: forgotten.length
        ? Math.max(judged.filter((e) => !e.outcome!.liked).length,
            Math.min(a.habits.discards, b.habits.discards))
        : Math.max(a.habits.discards, b.habits.discards, judged.filter((e) => !e.outcome!.liked).length),
      corrections,
      verdictHours: Array.from({ length: 24 }, (_, i) =>
        Math.max(a.habits.verdictHours[i] ?? 0, b.habits.verdictHours[i] ?? 0)),
    },
  });
}

/**
 * Fusionne un snapshot importé dans le snapshot local (restauration).
 * Idempotente : fusionner deux fois le même snapshot donne le même
 * résultat, rapport à zéro la seconde fois (hors conflits persistants
 * d'avis opposés non datés, re-comptés mais sans effet).
 */
export function mergeBrainSnapshot(
  local: BrainSnapshot, imported: BrainSnapshot, now = Date.now(),
): { snapshot: BrainSnapshot; report: BrainMergeReport } {
  const report: BrainMergeReport = {
    addedVerdicts: 0, addedEpisodes: 0, addedPreferences: 0, addedExclusions: 0,
    addedDuels: 0, addedAxisSeries: 0, addedRackLocks: 0,
    addedRackCorrections: 0, addedTheBrainEpisodes: 0,
    conflicts: 0, droppedByCap: 0,
  };
  const taste = mergeTasteIdempotent(local.taste, imported.taste, report);
  const memory = mergeMemoryIdempotent(local.memory, imported.memory, report);
  const learningTaste = { ...local.learningTaste };
  for (const [key, value] of Object.entries(imported.learningTaste)) {
    learningTaste[key] = Math.max(learningTaste[key] ?? 0, value);
  }
  const axisSeen = new Set(local.blindAxisHistory.map((s) => JSON.stringify(s)));
  const blindAxisHistory = [...local.blindAxisHistory];
  for (const series of imported.blindAxisHistory) {
    const key = JSON.stringify(series);
    if (!axisSeen.has(key)) {
      axisSeen.add(key);
      blindAxisHistory.push(series);
      report.addedAxisSeries++;
    }
  }
  report.droppedByCap += Math.max(0, blindAxisHistory.length - 12);
  // Rack appris + THE Brain (cerveau6) : union idempotente, conflits
  // comptés dans le même rapport. Snapshot ancien sans ces champs =
  // local conservé tel quel.
  const rackMerge = mergeRackLearned(
    local.effectsRack ?? emptyRackLearned(), imported.effectsRack ?? emptyRackLearned());
  report.addedRackLocks += rackMerge.report.addedLocks;
  report.addedRackCorrections += rackMerge.report.addedCorrections;
  report.conflicts += rackMerge.report.conflicts;
  const brainMerge = mergeTheBrain(local.theBrain ?? null, imported.theBrain ?? null);
  report.addedTheBrainEpisodes += brainMerge.report.addedEpisodes;
  report.conflicts += brainMerge.report.conflicts;
  return {
    report,
    snapshot: {
      format: BRAIN_SNAPSHOT_FORMAT, version: BRAIN_SNAPSHOT_VERSION, exportedAt: now,
      taste, memory, learningTaste,
      tasteSeedApplied: local.tasteSeedApplied || imported.tasteSeedApplied,
      blindAxisHistory: blindAxisHistory.slice(-12),
      effectsRack: rackLearnedIsEmpty(rackMerge.rack) ? null : rackMerge.rack,
      theBrain: brainMerge.brain,
    },
  };
}

export function brainMergeLine(report: BrainMergeReport): string {
  const added = report.addedVerdicts + report.addedEpisodes + report.addedPreferences
    + report.addedExclusions + report.addedDuels + report.addedAxisSeries
    + report.addedRackLocks + report.addedRackCorrections + report.addedTheBrainEpisodes;
  const parts = [
    added
      ? `cerveau fusionné : +${report.addedVerdicts} verdict(s), +${report.addedEpisodes} épisode(s), `
        + `+${report.addedDuels} duel(s) A/B, +${report.addedPreferences} préférence(s), `
        + `+${report.addedExclusions} exclusion(s), +${report.addedRackLocks} verrou(s) d’effets, `
        + `+${report.addedRackCorrections} correction(s) manuelle(s), +${report.addedTheBrainEpisodes} épisode(s) THE Brain (union, rien écrasé, rien compté double)`
      : 'cerveau déjà à jour : aucun verdict ni épisode nouveau (restauration idempotente)',
  ];
  if (report.conflicts) {
    parts.push(`${report.conflicts} conflit(s) d’avis à identité égale tranché(s) au plus récent daté, sinon avis local conservé`);
  }
  if (report.droppedByCap) {
    parts.push(`${report.droppedByCap} entrée(s) ancienne(s) écartée(s) par les plafonds de stockage (journal borné)`);
  }
  return parts.join(' ; ');
}

// ---------------------------------------------------------- stockage

export interface BrainStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const BRAIN_KEYS = [
  TASTE_KEY, BRAIN_MEMORY_KEY, LEARNING_TASTE_KEY, TASTE_SEED_KEY,
  BLIND_AXIS_HISTORY_KEY, EFFECTS_RACK_KEY, THE_BRAIN_KEY,
];

/**
 * Lit le snapshot complet depuis le stockage local. Un JSON corrompu
 * n'est pas exporté en silence comme « vide » : la clé est nommée
 * dans `corruptKeys` pour que l'export le dise (l'original reste en
 * quarantaine côté chargement, voir session.ts).
 */
export function readBrainSnapshot(
  storage: BrainStorage, now = Date.now(),
): { snapshot: BrainSnapshot; salvage: BrainSalvage; corruptKeys: string[] } {
  const corruptKeys: string[] = [];
  const readJson = (key: string): unknown => {
    const raw = storage.getItem(key);
    if (!raw) return undefined;
    try { return JSON.parse(raw) as unknown; } catch {
      corruptKeys.push(key);
      return undefined;
    }
  };
  const parsed = parseBrainSnapshot({
    format: BRAIN_SNAPSHOT_FORMAT, version: BRAIN_SNAPSHOT_VERSION, exportedAt: now,
    taste: readJson(TASTE_KEY) ?? emptyTaste(),
    memory: readJson(BRAIN_MEMORY_KEY) ?? emptyBrainMemory(),
    learningTaste: readJson(LEARNING_TASTE_KEY) ?? {},
    tasteSeedApplied: !!storage.getItem(TASTE_SEED_KEY),
    blindAxisHistory: readJson(BLIND_AXIS_HISTORY_KEY) ?? [],
    effectsRack: readJson(EFFECTS_RACK_KEY) ?? null,
    theBrain: readJson(THE_BRAIN_KEY) ?? null,
  });
  // parseBrainSnapshot ne refuse que sur structure absente, déjà
  // remplacée par du vide ci-dessus : repli défensif jamais atteint.
  if (!parsed.ok) return { snapshot: emptyBrainSnapshot(now), salvage: emptySalvage(), corruptKeys };
  return { snapshot: parsed.snapshot, salvage: parsed.salvage, corruptKeys };
}

/**
 * Restaure un snapshot importé par fusion union, de façon atomique
 * côté cerveau : toutes les écritures réussissent ou les anciennes
 * valeurs sont remises en place (quota plein = rien à moitié appliqué,
 * erreur dite). Le snapshot local actuel n'est jamais écrasé sans
 * fusion : verdicts/épisodes locaux absents du fichier survivent.
 */
export function restoreBrainSnapshot(
  storage: BrainStorage, imported: BrainSnapshot, now = Date.now(),
): { ok: true; report: BrainMergeReport; snapshot: BrainSnapshot }
  | { ok: false; error: string } {
  const { snapshot: local } = readBrainSnapshot(storage, now);
  const { snapshot: merged, report } = mergeBrainSnapshot(local, imported, now);
  const writes: Array<[string, string | null]> = [
    [TASTE_KEY, JSON.stringify(merged.taste)],
    [BRAIN_MEMORY_KEY, JSON.stringify(merged.memory)],
    [LEARNING_TASTE_KEY,
      Object.keys(merged.learningTaste).length ? JSON.stringify(merged.learningTaste) : null],
    [TASTE_SEED_KEY, merged.tasteSeedApplied ? new Date(now).toISOString() : null],
    [BLIND_AXIS_HISTORY_KEY,
      merged.blindAxisHistory.length ? JSON.stringify(merged.blindAxisHistory) : null],
    // Rack : les champs appris fusionnés par-dessus l'objet local brut
    // (snapshots A/B locaux et champs inconnus préservés). Snapshot
    // ancien sans rack + rack local vide = aucune écriture.
    [EFFECTS_RACK_KEY, (() => {
      if (!merged.effectsRack) return storage.getItem(EFFECTS_RACK_KEY);
      let rawLocal: Record<string, unknown> = {};
      try {
        const parsedLocal = JSON.parse(storage.getItem(EFFECTS_RACK_KEY) ?? 'null') as unknown;
        rawLocal = rec(parsedLocal) ?? {};
      } catch { /* corrompu : le fusionné remplace, l'original est en quarantaine côté chargement */ }
      return JSON.stringify({ ...rawLocal, ...merged.effectsRack });
    })()],
    [THE_BRAIN_KEY, merged.theBrain
      ? JSON.stringify(merged.theBrain) : storage.getItem(THE_BRAIN_KEY)],
  ];
  const previous = BRAIN_KEYS.map((key) => [key, storage.getItem(key)] as [string, string | null]);
  try {
    for (const [key, value] of writes) {
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
    }
  } catch (e) {
    // Rollback best-effort : remettre chaque clé à sa valeur d'avant.
    for (const [key, value] of previous) {
      try {
        if (value === null) storage.removeItem(key);
        else storage.setItem(key, value);
      } catch { /* stockage toujours plein : l'erreur d'origine est dite */ }
    }
    return {
      ok: false,
      error: `Restauration du cerveau refusée (stockage plein ou indisponible : ${e instanceof Error ? e.message : String(e)}) — anciennes valeurs remises en place, aucun verdict à moitié appliqué.`,
    };
  }
  return { ok: true, report, snapshot: merged };
}
