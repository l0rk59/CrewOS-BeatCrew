// Moteur LIBRE PAR DÉFAUT (décision Lorenzo 2026-12-17) : sans demande,
// les agents font de la musique en piochant et mélangeant leurs
// grammaires internes — genres, sous-genres, blueprints monde, fusions
// dosées — sans étiquette de genre obligatoire ni choix forcé. Les
// genres restent une boîte à outils interne et une option de pilotage
// (1 tap, une phrase, réglages avancés, verrou) : ce module ne sert
// que quand rien n'est imposé. Plan déterministe par graine, résolu
// dans les variables existantes du producteur : tournoi et scorer
// jugent le profil EFFECTIF du mélange. Goût pondéré par les
// CARACTÉRISTIQUES des morceaux gardés/jetés, exploration et rotation
// bornées — le goût penche, il ne verrouille jamais.

import { Rng } from '../../core/random';
import { clamp } from '../../core/theory';
import { GENRES, genreById, type GenreId, type GenreProfile } from '../genres';
import { SUBGENRES, applySubgenre, familyOfGenre, type Subgenre } from '../subgenres';
import { WORLD_BLUEPRINTS_DEEP, type WorldBlueprint } from '../../crewos/core/worldMusic';
import { fuseGenreProfiles, type FusionSpec } from './fusion';
import { featureVector as vec, type TasteBias } from '../taste';

export interface FreeSource {
  kind: 'genre' | 'subgenre' | 'world';
  id: string;
  /** part du mélange, 0..1 (somme ≈ 1) */
  share: number;
}

export interface FreeSteer {
  mood?: string;
  tempo?: 'lent' | 'rapide';
  energy: number;
  complexity: number;
  taste?: TasteBias['free'];
}

export interface FreePlan {
  sources: FreeSource[];
  anchorGenre: GenreId;
  subgenre?: string;
  subgenreIntensity?: number;
  fusion?: FusionSpec;
  worldBlueprintId?: string;
  mood: string;
  energy: number;
  complexity: number;
  tempoBias: number;
  /** étiquette descriptive sans nom de genre (« libre — sombre, lent ») */
  label: string;
  detail: string;
  /** profil effectif (grammaire + fusion genre×genre) jugé par le scorer */
  profile: GenreProfile;
}

const mid = (r: [number, number]) => (r[0] + r[1]) / 2;
const r2 = (x: number) => Math.round(x * 100) / 100;
const CALM = new Set(['sombre', 'mélancolique', 'chill', 'planant', 'romantique']);

const CHORD_HITS: Record<string, number> = {
  sustain: 1, stabs: 4, arp: 8, comp: 4, strum: 8, pulse: 8, syncopated: 4,
};

/**
 * Densité proxy d'une source, calibrée sur la densité RÉELLE des
 * morceaux produits (candidateFeatures : attaques/mesure, lot fiab4).
 * Avant : 18 + 2·voix + 14·rolls classait afrobeats (71,8 mesuré),
 * jersey (61,6) et house (51,7) sous trap (35,4) — un goût « dense »
 * gardé visait les mauvaises sources, un goût « aéré » aussi.
 * Mesuré 15 genres × 4 graines, boucle, énergie/complexité neutres :
 * MAE de l'ancien proxy 15,0 attaques/mesure, celui-ci 3,3 (en
 * échantillon, coefficients arrondis et lisibles : frappes de
 * batterie des patterns du profil, notes d'accords par mesure,
 * mélodie, rolls, fills). Le goût par caractéristiques compare
 * enfin des pommes à des pommes.
 */
function genreDensity(g: GenreProfile): number {
  const drumHits = g.drums.reduce((a, d) => a + (d.presence ?? 1)
    * d.patterns.reduce((x, pat) => x
      + [...pat].filter((c) => c !== '.' && c !== '-' && c !== ' ').length, 0)
    / Math.max(1, d.patterns.length), 0);
  const chordNotes = g.chords
    ? (CHORD_HITS[g.chords.rhythm] ?? 4) * mid(g.chordSize) * g.chords.presence : 0;
  const melodyNotes = (g.melody?.density ?? 0) * 16 * (g.melody?.presence ?? 0);
  return 4 + drumHits * 0.8 + chordNotes * 1.15 + melodyNotes * 0.7
    + g.hatRolls * 10 + g.fills * 6;
}

function genreVector(g: GenreProfile): number[] {
  const density = genreDensity(g);
  return vec(
    0.18 + mid(g.bpm) / 320 + g.hatRolls * 0.18 + g.fills * 0.12,
    // Échelle recalée avec la densité calibrée (avant /85 saturait
    // la complexité proxy dès qu'une source est réellement dense).
    density / 140 + mid(g.chordSize) / 14 + (g.melody?.density ?? 0.3) * 0.25,
    mid(g.bpm), mid(g.swing), density,
  );
}

function subVector(s: Subgenre): number[] {
  const v = genreVector(genreById(s.genre));
  const g = s.grammar;
  [g.energy, g.complexity + g.melodyDensity * 0.4, g.tempoBias * 0.35, g.swing / 25]
    .forEach((d, i) => { v[i] = clamp(v[i] + d, -1, 1); });
  // Densité du sous-genre (lot fiab4) : rolls/fills/ghost/mélodie de
  // la grammaire déplacent aussi la dimension densité du goût —
  // avant, un sous-genre dense et son neutre avaient le même vecteur
  // de densité, le goût ne pouvait pas les distinguer.
  const base = genreById(s.genre);
  const density = genreDensity(base)
    + (g.rolls - 1) * base.hatRolls * 10 + g.fills * 6 + g.ghostSnares * 4
    + g.melodyDensity * 16 * 0.7;
  v[4] = clamp(density / 60) * 2 - 1;
  return v;
}

const worldVector = (b: WorldBlueprint) => vec(
  mid(b.energy), b.melody.density + b.rhythm.layers.length / 12, mid(b.bpm),
  b.rhythm.swing * 100,
  // Même calibration que les genres (lot fiab4) : le proxy brut des
  // couches (5–17) sous-estimait la densité réelle des projets monde
  // (12–36 mesurés sur 6 blueprints × 2 graines) d'environ moitié —
  // le goût « dense » ne choisissait jamais un monde, « aéré »
  // toujours. 4 + 1,5·couches + 8·densité mélodique : MAE ~3.
  4 + b.rhythm.layers.reduce((a, l) => a + l.steps.length * l.probability, 0)
    / Math.max(1, b.rhythm.cycleSteps / 16) * 1.5 + b.melody.density * 8,
);

/**
 * Score goût-caractéristiques (libre3) : proximité noyau aux
 * exemplaires gardés moins jetés quand ils existent — un goût
 * bimodal/milieu, invisible pour le centroïde (mesuré : plans
 * inchangés, centroïde au milieu rejeté), penche enfin vers ses
 * pôles. σ = 0,7 sur l'espace rewardVector ; force bornée par le
 * poids de récence total (1 verdict penche à peine, 6+ à pleine
 * dose). Sans exemplaires : centroïde historique en repli.
 */
function tasteScore(v: number[], t: NonNullable<FreeSteer['taste']>): number {
  const ex = t.exemplars;
  if (ex && (ex.liked.length || ex.disliked.length)) {
    const kernel = (pts: Array<{ x: number[]; w: number }>) => {
      const totalW = pts.reduce((a, p) => a + p.w, 0);
      if (!totalW) return 0;
      let sum = 0;
      for (const p of pts) {
        let d2 = 0;
        for (let i = 0; i < 5; i++) d2 += (v[i] - (p.x[i] ?? 0)) ** 2;
        sum += p.w * Math.exp(-d2 / 0.98);
      }
      return (sum / totalW) * Math.min(1, totalW / 6);
    };
    // Dose pleine (6+ verdicts) : ×2,6 borné ±1,15 (lot fiab4) —
    // avec la densité calibrée, ×1,9 ne déplaçait plus assez un
    // goût « milieu » (BPM > 140 : 23,3 % → 17,0 %, seuil du test
    // libre3) ; le ratio de poids max reste borné (e^2,3 ≈ 10).
    return clamp((kernel(ex.liked) - kernel(ex.disliked)) * 2.6, -1.15, 1.15);
  }
  let dot = 0;
  for (let i = 0; i < 6; i++) dot += v[i] * ((t.liked?.[i] ?? 0) - (t.disliked?.[i] ?? 0));
  return clamp(dot * 0.65, -0.9, 0.9);
}

/** Poids borné : humeur pilotée, goût-caractéristiques, exploration, rotation. */
function weight(
  kind: FreeSource['kind'], id: string, v: number[], moods: string[],
  energy01: number, steer: FreeSteer,
): number {
  let w = 1;
  if (steer.mood) {
    w *= moods.includes(steer.mood) ? 2.2
      : moods.includes('neutre') ? 1.1
        : moods.length ? 0.55
          : 1.7 - Math.abs(energy01 - (CALM.has(steer.mood) ? 0.35 : 0.75));
  }
  const t = steer.taste;
  if (t) {
    // Lookup namespacé par type (libre3 : amapiano genre ≠ monde),
    // repli id nu pour les anciens verdicts/affinités/étiquettes.
    const key = `${kind}:${id}`;
    const look = (rec?: Record<string, number>) => rec?.[key] ?? rec?.[id] ?? 0;
    const listed = (xs?: string[]) => !!xs && (xs.includes(key) || xs.includes(id));
    // Caractéristiques devant, étiquette secondaire (libre2 : avant,
    // l'étiquette ±1,1 écrasait le centroïde ±0,7 — l'inverse du cap
    // « ce sont les caractéristiques qui pèsent »).
    // Humeur apprise (ent-fiab) : les sources qui PEUVENT porter une
    // humeur gardée montent, celles limitées aux humeurs jetées
    // descendent — moyenne softmax des scores, bornée. Avant, le
    // goût d'humeur ne pesait que sur le tirage final de l'humeur,
    // jamais sur le choix des sources. Sans humeur déclarée (monde),
    // neutre : on n'invente pas.
    if (moods.length && t.moods) {
      w *= moods.reduce((acc, m) => acc
        + Math.exp(clamp((t.moods?.[m] ?? 0) * 0.3, -1.2, 1.2)), 0) / moods.length;
    }
    w *= Math.exp(tasteScore(v, t)
      + clamp(look(t.labels) * 0.22, -0.65, 0.65))
      * (1 + Math.min(10, look(t.affinities)) * 0.04)
      * (1 + 0.35 / Math.sqrt(1 + look(t.seen)))
      * (listed(t.avoid) ? 0.08 : listed(t.recent) ? 0.55 : 1);
  }
  return Math.max(0.02, w);
}

export function planFree(seed: number, rawSteer: FreeSteer): FreePlan {
  // Steer assaini (lot fiab4) : énergie/complexité NaN ou infinies
  // (brief importé, réglage corrompu) traversaient clamp() — qui
  // laisse passer NaN — et finissaient dans le brief du producteur.
  const steer: FreeSteer = {
    ...rawSteer,
    energy: Number.isFinite(rawSteer.energy) ? clamp(rawSteer.energy) : 0.6,
    complexity: Number.isFinite(rawSteer.complexity) ? clamp(rawSteer.complexity) : 0.55,
  };
  const rng = new Rng((seed ^ 0x1b873593) >>> 0);
  const pick = <T,>(items: T[], w: (x: T) => number) =>
    rng.weighted(items.map((x) => [x, w(x)] as const));
  const genreW = (g: GenreProfile) =>
    weight('genre', g.id, genreVector(g), g.moods, clamp(mid(g.bpm) / 180), steer);
  // Cohérence du mélange (libre2) : diversité de famille conservée,
  // mais un partenaire à 90 BPM / swing opposé de l'ancre produit un
  // profil effectif incohérent (mesuré avant : 12,5 % des fusions à
  // écart BPM > 60, p90 = 61). Pénalité douce bornée : les fusions
  // lointaines restent possibles, juste moins probables.
  const coherence = (aBpm: number, aSwing: number, g: GenreProfile) => Math.max(0.18,
    Math.exp(-(((mid(g.bpm) - aBpm) / 55) ** 2) * 0.9
      - (((mid(g.swing) - aSwing) / 14) ** 2) * 0.5));
  const pickGenre = (exclude?: GenreId, near?: { bpm: number; swing: number }) =>
    pick(GENRES.filter((g) => g.id !== exclude), (g) => genreW(g)
      * (exclude ? familyOfGenre(g.id) !== familyOfGenre(exclude) ? 1.5 : 0.7 : 1)
      * (exclude
        ? coherence(mid(genreById(exclude).bpm), mid(genreById(exclude).swing), g)
        : near ? coherence(near.bpm, near.swing, g) : 1));
  const pickSub = (ofGenre?: GenreId) =>
    pick(SUBGENRES.filter((s) => !ofGenre || s.genre === ofGenre), (s) =>
      weight('subgenre', s.id, subVector(s), [s.mood], clamp(mid(genreById(s.genre).bpm) / 180), steer));

  // Modes : 0 fusion genre×genre, 1 monde×genre, 2 sous-genre, 3 pur.
  const mode = rng.weighted([[0, 0.42], [1, 0.26], [2, 0.2], [3, 0.12]] as const);
  let anchor: GenreProfile;
  let sub: Subgenre | undefined;
  let intensity = 0;
  let fusion: FusionSpec | undefined;
  let blueprint: WorldBlueprint | undefined;
  const sources: FreeSource[] = [];
  const add = (kind: FreeSource['kind'], id: string, share: number) =>
    sources.push({ kind, id, share: r2(share) });
  const overlay = (chance: number) => {
    const picked = pickSub(anchor.id);
    // Sous-genre rejeté seul de son genre d'ancre (drill, boom bap…) :
    // l'acceptation de la surcouche suit son score appris, borné.
    const label = steer.taste?.labels?.[picked.id] ?? 0;
    if (!rng.chance(chance * Math.min(1.6, Math.exp(clamp(label * 0.35, -1.1, 1.1))))) return;
    sub = picked;
    intensity = r2(rng.float(0.45, 0.85));
  };

  const mixed = (kind: FreeSource['kind'], id: string, mix: number) => {
    const rest = sub ? 0.85 : 1;
    add('genre', anchor.id, (1 - mix) * rest);
    add(kind, id, mix * rest);
    if (sub) add('subgenre', sub.id, 0.15);
  };
  if (mode === 2) {
    sub = pickSub();
    anchor = genreById(sub.genre);
    intensity = r2(rng.float(0.6, 0.95));
    add('subgenre', sub.id, 0.7);
    add('genre', anchor.id, 0.3);
  } else if (mode === 1) {
    blueprint = pick(WORLD_BLUEPRINTS_DEEP, (b) =>
      weight('world', b.id, worldVector(b), [], mid(b.energy), steer));
    anchor = pickGenre(undefined,
      { bpm: mid(blueprint.bpm), swing: blueprint.rhythm.swing * 100 });
    overlay(0.35);
    const mix = r2(rng.float(0.45, 0.85));
    fusion = { worldBlueprintId: blueprint.id, mix };
    mixed('world', blueprint.id, mix);
  } else if (mode === 0) {
    anchor = pickGenre();
    const other = pickGenre(anchor.id);
    overlay(0.55);
    const mix = r2(rng.float(0.3, 0.7));
    fusion = { genreB: other.id, mix };
    mixed('genre', other.id, mix);
  } else {
    anchor = pickGenre();
    add('genre', anchor.id, 1);
  }

  const base = sub ? applySubgenre(anchor, sub, intensity).profile : anchor;
  const profile = fusion?.genreB
    ? fuseGenreProfiles(base, genreById(fusion.genreB), fusion.mix) : base;
  // Humeur dosée par le mélange (lot fiab4) : profile.moods vient de
  // dosedPool (copies pondérées par le dosage de fusion) — le Set
  // d'avant les dédupliquait en tirage uniforme, une fusion 85/15
  // tirait son humeur comme un 50/50. Les doublons SONT le poids ;
  // l'humeur du sous-genre garde une voix propre en plus.
  const mood = steer.mood ?? pick(
    [...(sub ? [sub.mood] : []), ...profile.moods],
    (m) => Math.exp(clamp((steer.taste?.moods?.[m] ?? 0) * 0.45, -1.4, 1.4)),
  );
  const moodShift = CALM.has(mood) ? -1 : mood === 'neutre' ? 0 : 1;
  // Jitter élargi (libre2) : la complexité des plans avait un écart-
  // type de 0,076 seulement — diversité d'étiquettes, pas de matière.
  const energy = clamp(steer.energy + rng.float(-0.16, 0.16) + moodShift * 0.08, 0.22, 0.92);
  const complexity = clamp(steer.complexity + rng.float(-0.18, 0.18), 0.22, 0.92);
  const tempoBias = clamp(
    (steer.tempo === 'lent' ? -0.85 : steer.tempo === 'rapide' ? 0.85 : rng.float(-0.45, 0.45))
    + moodShift * 0.15, -1, 1);
  const bpmFeel = blueprint ? mid(blueprint.bpm) : mid(profile.bpm) * (1 + tempoBias * 0.12);
  const tempoWord = ['lent', 'posé', 'vif', 'rapide'][bpmFeel < 85 ? 0 : bpmFeel < 112 ? 1 : bpmFeel < 140 ? 2 : 3];
  // Parts affichées/stockées = 100 % exactement (arrondis r2 par
  // source : somme mesurée jusqu'à 1,01 — un chiffre faux de plus).
  const residual = r2(1 - sources.reduce((a, s) => a + s.share, 0));
  if (residual && sources.length) {
    const biggest = sources.reduce((a, s) => (s.share > a.share ? s : a), sources[0]);
    biggest.share = r2(biggest.share + residual);
  }
  return {
    sources, anchorGenre: anchor.id,
    subgenre: sub?.id, subgenreIntensity: sub ? intensity : undefined,
    fusion, worldBlueprintId: blueprint?.id,
    mood, energy: r2(energy), complexity: r2(complexity), tempoBias: r2(tempoBias),
    label: `libre — ${mood}, ${tempoWord}`,
    detail: `Mélange interne : ${sources.map((s) => `${s.id}${s.kind === 'world' ? ' (monde)' : ''} ${Math.round(s.share * 100)} %`).join(' · ')}`
      + `${steer.mood || steer.tempo ? ` — piloté (${[steer.mood, steer.tempo].filter(Boolean).join(', ')})` : ' — aucun genre imposé'}.`,
    profile,
  };
}
