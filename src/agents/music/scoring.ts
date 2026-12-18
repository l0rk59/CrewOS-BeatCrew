// ScoreCard v1 — notation discriminante des 12 agents, mesurée sur les notes
// réelles du projet (et sur l'audio seulement quand un rapport mesuré est
// fourni). Réponse à l'audit « scores Critik saturés » (médianes à 100,
// veto 0/138, aucun score global ni par rôle) :
//
// - chaque métrique est notée par DISTANCE À UNE BANDE CIBLE : au centre de
//   la bande on approche 100, au bord on est vers 92, hors bande ça décroît
//   de façon continue. Rien ne sature à 100 par construction, et « plus »
//   n'est pas toujours « mieux » (densité, répétition, lock, tension…) ;
// - une métrique non mesurable (pas de rapport audio, pas d'accords pour
//   juger un fit, pas de kick pour un lock) vaut null et réduit la
//   COUVERTURE — jamais un 0 ni un 100 inventé. En revanche une partie
//   ATTENDUE mais vide (basse retirée, densité effondrée) est une mesure :
//   sa présence vaut 0 et le rôle perd ses points ;
// - un rôle non applicable (digger sans sample) est exclu de la couverture,
//   pas compté comme manquant ;
// - la musique du monde est jugée sur SON blueprint (fidélité au cycle,
//   clave/compás/tala, échelle en cents microtons inclus, registre et
//   densité du blueprint), jamais sur les critères hip-hop du genre de base ;
// - mix/master/effets ne sont notés que depuis un rapport audio mesuré
//   (mixing.ts / dsp/analysis.ts / dsp/listen.ts) passé en évidence. Sans
//   rapport : null honnête, couverture réduite, confiance plafonnée.
//
// Le score global est la moyenne pondérée des rôles notés ; couverture et
// confiance disent quelle part du jugement est réellement mesurée. Les
// hard gates sont des motifs durs (notes invalides, partie attendue absente,
// harmonie effondrée, cycle cassé, clipping mesuré), pas des goûts.

import type { Note, Pattern, Project, Track, TrackRole } from '../../core/types';
import { mod } from '../../core/theory';
import { genreById, isGenreId, type GenreProfile } from '../genres';
import { CREW, type AgentId } from '../types';
import { blueprintById, type WorldBlueprint } from '../../crewos/core/worldMusic';
import {
  critiqueVeto, metricWeight, perBar, reviewProject, rhythmRepetition,
  scoreMelody, syncopation,
} from './critic';
import { drumReference } from './drums';
import { expectedPocketOf } from './groove';
import { feelOf } from './direction';
import { earTarget, earTargetBlend, musicalEar, type EarReport } from './ear';
import { applySubgenre, subgenreById } from '../subgenres';
import { clampMix, fuseGenreProfiles } from './fusion';
import { chordAtStep } from './harmony';
import type { MasterReport } from './mixing';
import { analyzeInstrumentRealism } from './instrument';
import { clamp } from '../../core/util';

// v2 (libre2) : métrique accents-temps (batterie non-monde) —
// le mutant dynamique-inversée ne coûtait rien en v1.
export const SCORING_VERSION = 'scorecard-v2';

/** Les 12 rôles, dans l'ordre de l'équipe. */
export const AGENT_IDS: AgentId[] = [
  'director', 'producer', 'sound', 'harmony', 'melody', 'bass',
  'drums', 'digger', 'arranger', 'mix', 'master', 'critic',
];

/** Poids de chaque rôle dans le score global (somme libre, normalisée). */
export const ROLE_WEIGHTS: Record<AgentId, number> = {
  director: 0.7, producer: 0.8, sound: 0.9, harmony: 1.1, melody: 1.2,
  bass: 1.1, drums: 1.1, digger: 0.5, arranger: 1.1, mix: 0.9,
  master: 0.8, critic: 0.4,
};

export interface MetricScore {
  id: string;
  label: string;
  /** valeur mesurée brute (null = non mesurable, jamais inventée) */
  value: number | null;
  /** note 0..100 par distance à la bande cible (null si value est null) */
  score: number | null;
  weight: number;
  unit?: string;
  /** bande cible [bas, haut] quand elle a un sens lisible */
  target?: [number, number];
  /** false = rôle/métrique non applicable ici (exclu de la couverture) */
  applicable: boolean;
  /** d'où vient la mesure (notes, ear, review, rapport audio…) */
  source: string;
  detail?: string;
}

export type RoleStatus = 'scored' | 'missing' | 'not-applicable';

export interface RoleScore {
  agent: AgentId;
  label: string;
  /** 0..100, null si rien de mesurable ou rôle non applicable */
  score: number | null;
  status: RoleStatus;
  /** part pondérée des métriques applicables réellement mesurées, 0..1 */
  coverage: number;
  /** confiance dans ce score de rôle, 0..1 (couverture × évidence) */
  confidence: number;
  metrics: MetricScore[];
  notes: string[];
}

export interface HardGate {
  id: string;
  label: string;
  /** null = non mesurable ici (pas un échec déguisé) */
  passed: boolean | null;
  detail: string;
}

export interface ScoreCard {
  version: typeof SCORING_VERSION;
  /** moyenne pondérée des rôles notés, 0..100 ; null si aucun rôle noté */
  global: number | null;
  roles: Record<AgentId, RoleScore>;
  /** couverture pondérée globale (métriques applicables mesurées), 0..1 */
  coverage: number;
  /** confiance globale 0..1 : couverture × évidence (audio ou notes seules) */
  confidence: number;
  hardGates: HardGate[];
  provenance: {
    /** 'notes' = symbolique seul ; 'notes+audio' = rapport mesuré fourni */
    evidence: 'notes' | 'notes+audio';
    genreId: string | null;
    worldBlueprintId: string | null;
    mood: string | null;
    patternsUsed: number;
    notesCounted: number;
    sources: string[];
  };
  /** résumé lisible, en français */
  lines: string[];
}

/**
 * Évidence audio mesurée (rendu réel), telle que la produisent mixing.ts
 * (MasterReport, toneGaps), dsp/analysis.ts (measureLoudness) et
 * dsp/listen.ts (stereoWidth, tonalBalance). Tout champ absent reste null
 * dans la ScoreCard : on ne déduit pas un LUFS des réglages symboliques.
 */
export interface AudioEvidence {
  /** provenance lisible du rapport (obligatoire : qui a mesuré quoi) */
  source: string;
  lufs?: number;
  targetLufs?: number;
  truePeakDb?: number;
  /** punch : crête vraie moins LUFS des 3 s les plus fortes, dB */
  psrDb?: number;
  lra?: number;
  /** largeur stéréo 0..1 (listen.stereoWidth) */
  width?: number;
  /** largeur dans le grave 0..1 : doit rester quasi mono */
  lowWidth?: number;
  /** écarts tonaux vs références du style, dB (mixing.toneGaps) */
  tonalGapsDb?: { sub: number; lowMid: number; presence: number; high: number };
  /** niveau mesuré par rôle de piste, LUFS seul (autoMix) */
  trackLufs?: Partial<Record<TrackRole, number>>;
}

export interface ScoringOptions {
  /** profil de genre (défaut : project.genre) */
  genre?: GenreProfile;
  mood?: string;
  /** énergie/complexité du brief, 0..1 (défaut : project.crew) */
  energy?: number;
  complexity?: number;
  /** rapport audio mesuré ; absent = mix/master/effets à null */
  audio?: AudioEvidence;
}

/** Adapte un MasterReport de mixing.ts (+ mesures éventuelles) en évidence. */
export function audioEvidenceFromMaster(
  report: MasterReport,
  measured: Omit<AudioEvidence, 'source' | 'lufs' | 'targetLufs'> = {},
  source = 'mixing.autoMaster (rendu mesuré)',
): AudioEvidence {
  return {
    source,
    ...(report.lufs !== undefined ? { lufs: report.lufs } : {}),
    ...(report.target !== undefined ? { targetLufs: report.target } : {}),
    ...measured,
  };
}

/**
 * Profil effectif d'un projet livré, reconstruit depuis crew.subgenre
 * + crew.fusion (même ordre que producer.ts) : scorer autonome et
 * challengers A/B jugent/refont sur la grammaire réellement appliquée,
 * pas le genre pur A. Monde×genre : profil du genre de base.
 */
export function effectiveGenreProfile(project: Project): GenreProfile {
  const fusion = project.crew?.fusion;
  const sub = subgenreById(project.crew?.subgenre?.id);
  const base: GenreProfile = sub
    ? applySubgenre(genreById(sub.genre), sub, project.crew?.subgenre?.intensity ?? 0.7).profile
    : genreById(fusion && isGenreId(fusion.genreA) ? fusion.genreA : project.genre);
  return fusion?.genreB && !fusion.worldBlueprintId && isGenreId(fusion.genreB)
    ? fuseGenreProfiles(base, genreById(fusion.genreB), clampMix(fusion.mix))
    : base;
}

// ------------------------------------------------------------------ notation

const r1 = (v: number) => Math.round(v * 10) / 10;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Note par distance à une bande cible. Dans la bande : 78 au bord
 * (acceptable, pas excellent — il faut de la marge pour entraîner),
 * 100 au centre (quadratique — pas de plateau à 100). Hors bande :
 * décroissance gaussienne depuis 78, `scale` = distance où il ne reste
 * qu'environ un
 * tiers des points. Asymétrique possible (tomber sous la bande coûte plus
 * cher que la dépasser, ou l'inverse selon la métrique).
 */
export function bandScore(
  value: number,
  lo: number,
  hi: number,
  scaleBelow: number,
  scaleAbove: number = scaleBelow,
): number {
  if (!Number.isFinite(value)) return 0;
  if (value >= lo && value <= hi) {
    const half = Math.max(1e-9, (hi - lo) / 2);
    const d = Math.abs(value - (lo + hi) / 2) / half;
    return r1(78 + 22 * (1 - d * d));
  }
  const dist = value < lo ? lo - value : value - hi;
  const scale = Math.max(1e-9, value < lo ? scaleBelow : scaleAbove);
  return r1(78 * Math.exp(-((dist / scale) ** 2)));
}

interface MetricOpts {
  unit?: string;
  target?: [number, number];
  detail?: string;
}

function metric(
  id: string, label: string, value: number, score: number,
  weight: number, source: string, opts: MetricOpts = {},
): MetricScore {
  return {
    id, label, value: r3(value), score: r1(clamp(score, 0, 100)), weight,
    applicable: true, source, ...opts,
  };
}

/** Métrique applicable mais non mesurable ici : null + couverture réduite. */
function missingMetric(
  id: string, label: string, weight: number, source: string, detail: string,
): MetricScore {
  return { id, label, value: null, score: null, weight, applicable: true, source, detail };
}

/** Métrique non applicable dans ce contexte : exclue de la couverture. */
function naMetric(id: string, label: string, weight: number, detail: string): MetricScore {
  return {
    id, label, value: null, score: null, weight,
    applicable: false, source: 'non applicable', detail,
  };
}

function buildRole(
  agent: AgentId, metrics: MetricScore[], notes: string[], evidenceFactor: number,
): RoleScore {
  const applicable = metrics.filter((m) => m.applicable);
  const scored = applicable.filter((m) => m.score !== null);
  const totalW = applicable.reduce((a, m) => a + m.weight, 0);
  const scoredW = scored.reduce((a, m) => a + m.weight, 0);
  const coverage = totalW > 0 ? scoredW / totalW : 0;
  const score = scoredW > 0
    ? r1(scored.reduce((a, m) => a + (m.score ?? 0) * m.weight, 0) / scoredW)
    : null;
  return {
    agent,
    label: CREW[agent].role,
    score,
    status: totalW === 0 ? 'not-applicable' : score === null ? 'missing' : 'scored',
    coverage: r3(coverage),
    confidence: r3(clamp(coverage * evidenceFactor)),
    metrics,
    notes,
  };
}

// ------------------------------------------------------------------ contexte

interface PatternUse {
  pattern: Pattern;
  /** mesures de sections qui jouent ce pattern (poids d'écoute) */
  bars: number;
}

interface Ctx {
  project: Project;
  genre: GenreProfile;
  mood: string;
  energy: number;
  complexity: number;
  world: Project['crew'] extends { worldDeep?: infer W } | undefined ? W | undefined : never;
  blueprint: WorldBlueprint | null;
  uses: PatternUse[];
  primary: Pattern;
  ear: EarReport | null;
  audio: AudioEvidence | undefined;
  notesCounted: number;
}

function patternUses(project: Project): PatternUse[] {
  const bars = new Map<string, number>();
  for (const s of project.sections) {
    bars.set(s.patternId, (bars.get(s.patternId) ?? 0) + Math.max(0, s.bars));
  }
  const used = project.patterns.filter((p) => (bars.get(p.id) ?? 0) > 0);
  const list = used.length ? used : project.patterns;
  return list.map((pattern) => ({
    pattern,
    bars: bars.get(pattern.id) ?? Math.max(1, pattern.length / 16),
  }));
}

function tracksOf(ctx: Ctx, roles: TrackRole[]): Track[] {
  return ctx.project.tracks.filter((t) => roles.includes(t.role));
}

/** Notes d'un rôle, par pattern utilisé, avec poids d'écoute. */
function roleNotes(
  ctx: Ctx, roles: TrackRole[],
): Array<{ pattern: Pattern; bars: number; track: Track; notes: Note[] }> {
  const out: Array<{ pattern: Pattern; bars: number; track: Track; notes: Note[] }> = [];
  for (const { pattern, bars } of ctx.uses) {
    for (const track of tracksOf(ctx, roles)) {
      out.push({ pattern, bars, track, notes: pattern.notes[track.id] ?? [] });
    }
  }
  return out;
}

function allNotes(ctx: Ctx, roles: TrackRole[]): Note[] {
  return roleNotes(ctx, roles).flatMap((x) => x.notes);
}

/** Moyenne pondérée par les mesures de section ; null si rien de mesurable. */
function weightedMean(pairs: Array<{ value: number | null; weight: number }>): number | null {
  let sum = 0;
  let w = 0;
  for (const p of pairs) {
    if (p.value === null || !Number.isFinite(p.value) || p.weight <= 0) continue;
    sum += p.value * p.weight;
    w += p.weight;
  }
  return w > 0 ? sum / w : null;
}

/** Densité d'attaques par mesure (4/4) ou par cycle monde, pondérée. */
function densityPerUnit(ctx: Ctx, roles: TrackRole[]): number {
  const values = ctx.uses.map(({ pattern, bars }) => {
    const unit = ctx.blueprint ? Math.max(4, pattern.cycle?.cycleSteps ?? ctx.blueprint.rhythm.cycleSteps) : 16;
    const units = Math.max(1, pattern.length / unit);
    const attacks = new Set<string>();
    for (const track of tracksOf(ctx, roles)) {
      for (const n of pattern.notes[track.id] ?? []) attacks.add(`${track.id}|${Math.round(n.step * 4)}`);
    }
    return { value: attacks.size / units, weight: bars };
  });
  return weightedMean(values) ?? 0;
}

const PITCHED: TrackRole[] = ['melody', 'counter', 'bass', 'chords', 'pad', 'arp'];
const DRUM_ROLES: TrackRole[] = ['kick', 'snare', 'clap', 'hat', 'openhat', 'perc', 'cymbal'];

/** Écart en cents à la note la plus proche du système du blueprint. */
function centsDeviation(ctx: Ctx, note: Note): number | null {
  const scale = ctx.world?.scaleCents;
  if (!scale?.length) return null;
  const cents = mod((note.pitch - ctx.project.key.root) * 100 + (note.cents ?? 0), 1200);
  let best = Infinity;
  for (const c of scale) {
    const d = Math.abs(mod(c, 1200) - cents);
    best = Math.min(best, d, 1200 - d);
  }
  return best;
}

/** Fidélité en cents d'un ensemble de notes : part dans le système (±40 c). */
function centsFidelity(ctx: Ctx, notes: Note[]): { share: number; meanDev: number } | null {
  if (!notes.length || !ctx.world?.scaleCents.length) return null;
  let inside = 0;
  let dev = 0;
  for (const n of notes) {
    const d = centsDeviation(ctx, n) ?? 0;
    dev += d;
    if (d <= 40) inside++;
  }
  return { share: inside / notes.length, meanDev: dev / notes.length };
}

// ------------------------------------------------------------------ rôles

/**
 * Bande de tempo effective quand une fusion dosée a été appliquée
 * (crew.fusion, inf3) : juger une fusion dnb×lofi à 75 % sur la seule
 * plage dnb donnait director 48,6 et le tournoi apprenait à fuir les
 * fusions demandées. La bande interpole les plages des deux sources
 * au dosage réel ; sans fusion, bande du genre/blueprint inchangée.
 */
function effectiveBpmBand(ctx: Ctx): { band: [number, number]; fused: boolean } {
  const fusion = ctx.project.crew?.fusion;
  const mix = fusion && Number.isFinite(fusion.mix) ? clamp(fusion.mix) : null;
  if (!fusion || mix === null || mix === 0) {
    return { band: ctx.blueprint ? ctx.blueprint.bpm : ctx.genre.bpm, fused: false };
  }
  const genreA = isGenreId(fusion.genreA) ? genreById(fusion.genreA) : ctx.genre;
  const lerpBand = (a: [number, number], b: [number, number]): [number, number] => [
    Math.round(a[0] + (b[0] - a[0]) * mix),
    Math.round(a[1] + (b[1] - a[1]) * mix),
  ];
  if (fusion.worldBlueprintId && ctx.blueprint) {
    return { band: lerpBand(genreA.bpm, ctx.blueprint.bpm), fused: true };
  }
  if (fusion.genreB && isGenreId(fusion.genreB)) {
    // ctx.genre est le profil effectif (sous-genre + fusion) : sa plage
    // est déjà interpolée au dosage, biais de tempo du sous-genre compris.
    return { band: ctx.genre.bpm, fused: true };
  }
  return { band: ctx.blueprint ? ctx.blueprint.bpm : ctx.genre.bpm, fused: false };
}

function scoreDirector(ctx: Ctx): MetricScore[] {
  const p = ctx.project;
  const out: MetricScore[] = [];
  const bpmBand = effectiveBpmBand(ctx);
  if (ctx.blueprint) {
    const [lo, hi] = bpmBand.band;
    out.push(metric('bpm-blueprint', bpmBand.fused ? 'Tempo dans la plage fusionnée (genre × blueprint dosés)' : 'Tempo dans la plage du blueprint', p.bpm,
      bandScore(p.bpm, lo, hi, 18), 1, bpmBand.fused ? 'crew.fusion + blueprint' : 'blueprint monde', { unit: 'BPM', target: [lo, hi] }));
    const [elo, ehi] = ctx.blueprint.energy;
    out.push(metric('energie-blueprint', 'Énergie du brief dans la plage du blueprint', ctx.energy,
      bandScore(ctx.energy, elo, ehi, 0.35), 0.7, 'blueprint monde', { target: [elo, ehi] }));
    // Pas de valence/tension « genre de base » pour le monde : ce serait
    // juger un maqâm ou un compás avec une grille hip-hop.
    out.push(naMetric('valence', 'Valence vs cible du style', 1,
      'monde : intention jugée sur le blueprint, pas sur la valence du genre de base'));
  } else {
    const [lo, hi] = bpmBand.band;
    out.push(metric('bpm-genre', bpmBand.fused ? 'Tempo dans la plage fusionnée des deux styles' : 'Tempo dans la plage du style', p.bpm,
      bandScore(p.bpm, lo, hi, 20), 1, bpmBand.fused ? 'crew.fusion + profils de genre' : 'profil de genre', { unit: 'BPM', target: [lo, hi] }));
    // Swing du profil effectif : déjà interpolé au dosage de fusion et
    // décalé par la grammaire du sous-genre (avant inf4, double
    // interpolation quand le tournoi passait le profil fusionné).
    const [slo, shi] = ctx.genre.swing;
    out.push(metric('swing-genre', 'Swing dans la plage du style', p.swing,
      bandScore(p.swing, slo, shi, 8), 0.7, 'profil de genre', { unit: '%', target: [slo, shi] }));
    if (ctx.ear) {
      const gap = Math.abs(ctx.ear.valence - ctx.ear.target.valence);
      out.push(metric('valence', 'Écart de valence à la cible (oreille musicale)', gap,
        bandScore(gap, -0.04, Math.min(0.18, ctx.ear.target.tolerance), 0.1, 0.4), 1.1, 'ear.musicalEar',
        { target: [0, ctx.ear.target.tolerance], detail: `valence ${ctx.ear.valence}, cible ${ctx.ear.target.valence}` }));
      out.push(metric('tension', 'Tension dans la bande du style', ctx.ear.tension,
        bandScore(ctx.ear.tension, ctx.ear.target.tension[0], ctx.ear.target.tension[1], 0.3),
        0.8, 'ear.musicalEar', { target: ctx.ear.target.tension }));
    } else {
      out.push(missingMetric('valence', 'Écart de valence à la cible (oreille musicale)', 1.1,
        'ear.musicalEar', 'pas d’accords/mélodie mesurables dans la partie principale'));
      out.push(missingMetric('tension', 'Tension dans la bande du style', 0.8,
        'ear.musicalEar', 'pas d’accords/mélodie mesurables dans la partie principale'));
    }
  }
  // La direction se lit aussi dans la forme livrée : entrée, sommet, sortie.
  const parts = new Set(ctx.uses.map((u) => u.pattern.part).filter(Boolean));
  const formPoints = (parts.has('intro') ? 1 : 0)
    + (parts.has('hook') || parts.has('drop') || parts.has('loop') ? 1 : 0)
    + (parts.has('outro') ? 1 : 0);
  const isSong = p.crew?.structure === 'song' || p.sections.length > 1;
  if (isSong) {
    out.push(metric('forme', 'Forme lisible (entrée / sommet / sortie)', formPoints / 3,
      bandScore(formPoints / 3, 0.6, 1.12, 0.4), 0.8, 'sections/patterns',
      { detail: `parties présentes : ${[...parts].join(', ') || 'aucune étiquette'}` }));
  } else {
    out.push(naMetric('forme', 'Forme lisible (entrée / sommet / sortie)', 0.8, 'boucle : pas de forme longue attendue'));
  }
  return out;
}

function invalidNotes(ctx: Ctx): { total: number; invalid: number } {
  let total = 0;
  let invalid = 0;
  for (const { pattern } of ctx.uses) {
    for (const notes of Object.values(pattern.notes)) {
      for (const n of notes) {
        total++;
        if (!Number.isFinite(n.step) || !Number.isFinite(n.len) || !Number.isFinite(n.pitch)
          || !Number.isFinite(n.vel) || n.step < 0 || n.step >= pattern.length
          || n.len <= 0 || n.vel <= 0 || n.vel > 1 || n.pitch < 12 || n.pitch > 110) invalid++;
      }
    }
  }
  return { total, invalid };
}

function scoreProducer(ctx: Ctx): MetricScore[] {
  const p = ctx.project;
  const out: MetricScore[] = [];
  const { total, invalid } = invalidNotes(ctx);
  out.push(metric('notes-valides', 'Part de notes valides', total ? 1 - invalid / total : 0,
    bandScore(total ? 1 - invalid / total : 0, 0.995, 1.006, 0.04, 0.01), 1.2, 'notes',
    { detail: `${invalid} note(s) invalide(s) sur ${total}` }));
  // Complétude : les couches attendues jouent-elles vraiment ?
  const expected: Array<[string, TrackRole[]]> = [
    ['batterie', DRUM_ROLES], ['basse', ['bass']],
    ['harmonie', ['chords', 'pad', 'arp']], ['mélodie', ['melody', 'counter']],
  ];
  const present = expected.filter(([, roles]) => allNotes(ctx, roles).length > 0).length;
  out.push(metric('completude', 'Couches attendues présentes et jouées', present / expected.length,
    bandScore(present / expected.length, 0.99, 1.08, 0.3), 1.2, 'notes',
    { detail: `${present}/${expected.length} couches (batterie, basse, harmonie, mélodie)` }));
  const patternIds = new Set(p.patterns.map((x) => x.id));
  const orphan = p.sections.filter((s) => !patternIds.has(s.patternId)).length;
  const emptySections = p.sections.filter((s) => {
    const pattern = p.patterns.find((x) => x.id === s.patternId);
    if (!pattern) return true;
    const muted = new Set(s.muted);
    return !p.tracks.some((t) => !muted.has(t.id) && (pattern.notes[t.id]?.length ?? 0) > 0);
  }).length;
  const sectionHealth = p.sections.length
    ? 1 - (orphan + emptySections) / p.sections.length : 0;
  out.push(metric('sections', 'Sections valides et non vides', sectionHealth,
    bandScore(sectionHealth, 0.99, 1.08, 0.3), 1, 'sections',
    { detail: `${p.sections.length} sections, ${orphan} orpheline(s), ${emptySections} vide(s)` }));
  const attacksPerBar = densityPerUnit(ctx, [...DRUM_ROLES, ...PITCHED, 'sample', 'chops']);
  out.push(metric('matiere', 'Matière livrée (attaques par mesure/cycle)', attacksPerBar,
    ctx.blueprint
      ? bandScore(attacksPerBar, 10, 60, 7, 45)
      : bandScore(attacksPerBar, 14, 55, 9, 40),
    0.9, 'notes', { unit: 'attaques/mesure', target: ctx.blueprint ? [10, 60] : [14, 55] }));
  const bars = p.sections.reduce((a, s) => a + Math.max(0, s.bars), 0);
  const minutes = p.bpm > 0 ? (bars * 4 * 60) / p.bpm / 60 : 0;
  const isSong = p.crew?.structure === 'song' || p.sections.length > 1;
  out.push(metric('duree', 'Durée livrée', minutes,
    isSong ? bandScore(minutes, 1.2, 4.5, 1.2, 2.5) : bandScore(minutes, 0.15, 1.2, 0.5, 1.5),
    0.6, 'sections/tempo', { unit: 'min', target: isSong ? [1.2, 4.5] : [0.15, 1.2] }));
  return out;
}

/** Registre moyen (MIDI) d'un rôle, pondéré par l'écoute ; null si muet. */
function meanPitch(ctx: Ctx, roles: TrackRole[]): number | null {
  const notes = allNotes(ctx, roles);
  if (!notes.length) return null;
  return notes.reduce((a, n) => a + n.pitch, 0) / notes.length;
}

/**
 * Pénalité « faux instrument » (lot D, verdict 2026-12-17) : ce qu'un
 * musicien ne pourrait pas jouer — polyphonie impossible, registre
 * injouable, voicing de piano sur guitare, vents sans respiration,
 * mitraillette, vélocités plates. Avant : le mutant sans-respiration
 * ne coûtait rien au scoring (+0,6 sur sound, mesuré), la polyphonie
 * impossible à peine −3,7. Bande calibrée sur les projets générés
 * (réalisme médian ~95-99 après interprétation, min ~73 avant lot D).
 */
function instrumentMetric(ctx: Ctx, roles: string[], weight: number): MetricScore {
  const realism = analyzeInstrumentRealism(ctx.project, {
    roles, patterns: ctx.uses.map((u) => u.pattern),
  });
  if (realism.score === null) {
    return missingMetric('instrument-jouable', 'Jeu instrumental jouable (pas de faux instrument)',
      weight, 'instrument.analyzeInstrumentRealism', 'aucune piste pitchée jugeable');
  }
  return metric('instrument-jouable', 'Jeu instrumental jouable (pas de faux instrument)',
    realism.score, bandScore(realism.score, 82, 99, 12, 6), weight,
    'instrument.analyzeInstrumentRealism',
    { target: [82, 99], detail: realism.lines.join(' ; ') });
}

function scoreSound(ctx: Ctx): MetricScore[] {
  const out: MetricScore[] = [];
  // Complémentarité de registre : mélodie, contre-chant/accords et basse
  // doivent occuper des étages distincts, sans trou ni empilement.
  const mel = meanPitch(ctx, ['melody']);
  const mid = meanPitch(ctx, ['counter', 'chords', 'pad']);
  const bass = meanPitch(ctx, ['bass']);
  const gaps: number[] = [];
  if (mel !== null && mid !== null) gaps.push(Math.abs(mel - mid));
  if (mid !== null && bass !== null) gaps.push(Math.abs(mid - bass));
  if (mel !== null && bass !== null && mid === null) gaps.push(Math.abs(mel - bass) / 2);
  if (gaps.length) {
    const gap = gaps.reduce((a, g) => a + g, 0) / gaps.length;
    out.push(metric('registres', 'Séparation moyenne des registres (demi-tons)', gap,
      bandScore(gap, 7, 19, 6, 10), 1.1, 'notes (symbolique)', { unit: 'demi-tons', target: [7, 16] }));
  } else {
    out.push(missingMetric('registres', 'Séparation moyenne des registres', 1.1,
      'notes (symbolique)', 'moins de deux étages pitchés joués'));
  }
  // Masquage symbolique : deux pistes pitchées qui sonnent ensemble dans le
  // même demi-ton (hors doublure arpège, qui double la mélodie à l'octave).
  let soundingPairs = 0;
  let masked = 0;
  for (const { pattern } of ctx.uses) {
    const layers = tracksOf(ctx, ['melody', 'counter', 'chords', 'pad', 'bass'])
      .map((t) => ({ id: t.id, notes: pattern.notes[t.id] ?? [] }))
      .filter((l) => l.notes.length);
    const stepUnit = ctx.blueprint ? 2 : 4;
    for (let step = 0; step < pattern.length; step += stepUnit) {
      const here: Array<{ id: string; pitch: number }> = [];
      for (const l of layers) {
        for (const n of l.notes) {
          if (n.step <= step + 0.05 && n.step + n.len > step + 0.05) here.push({ id: l.id, pitch: n.pitch });
        }
      }
      for (let i = 0; i < here.length; i++) {
        for (let j = i + 1; j < here.length; j++) {
          if (here[i].id === here[j].id) continue;
          soundingPairs++;
          // v7 : frottement = demi-ton exact. L'unisson (diff 0) est
          // une doublure d'épaississement, pas un frottement — le
          // compter écrasait la métrique à 6-21/100 pour presque tous
          // les genres (pad+accords en unisson par construction).
          if (Math.abs(here[i].pitch - here[j].pitch) === 1) masked++;
        }
      }
    }
  }
  if (soundingPairs > 0) {
    const rate = masked / soundingPairs;
    out.push(metric('masquage', 'Masquage symbolique (paires au même demi-ton)', rate,
      bandScore(rate, -0.012, 0.035, 0.01, 0.05), 1.1, 'notes (symbolique)',
      { target: [0, 0.03], detail: `${masked}/${soundingPairs} paires simultanées` }));
  } else {
    out.push(missingMetric('masquage', 'Masquage symbolique', 1.1,
      'notes (symbolique)', 'aucune simultanéité pitchée mesurable'));
  }
  // Diversité de palette : presets/modèles distincts parmi les pistes jouées.
  const played = ctx.project.tracks.filter((t) => allNotes(ctx, [t.role]).length > 0
    && ctx.uses.some(({ pattern }) => (pattern.notes[t.id]?.length ?? 0) > 0));
  const timbres = new Set<string>();
  for (const t of played) {
    if (t.synth) timbres.add(`synth:${t.synth.model ?? t.synth.timbre ?? t.synth.preset}`);
    else if (t.bass) timbres.add(`bass:${t.bass.type}`);
    else if (t.drum) timbres.add(`drum:${t.drum.type}:${t.drum.model ?? 'classic'}`);
    else if (t.sampler) timbres.add('sampler');
  }
  if (played.length) {
    const diversity = timbres.size / played.length;
    out.push(metric('palette', 'Diversité de timbres (timbres distincts / pistes jouées)', diversity,
      bandScore(diversity, 0.55, 1.12, 0.35, 0.15), 0.8, 'pistes (symbolique)',
      { detail: `${timbres.size} timbres pour ${played.length} pistes jouées` }));
  } else {
    out.push(missingMetric('palette', 'Diversité de timbres', 0.8, 'pistes (symbolique)', 'aucune piste jouée'));
  }
  // Kit : les trois piliers rythmiques du système (monde : couches du cycle).
  if (ctx.blueprint) {
    const layerRoles = new Set(ctx.primary.cycle?.layers.map((l) => l.role) ?? []);
    const drumTracks = tracksOf(ctx, DRUM_ROLES)
      .filter((t) => ctx.uses.some(({ pattern }) => (pattern.notes[t.id]?.length ?? 0) > 0));
    const coverage = layerRoles.size
      ? clamp(drumTracks.length / Math.max(1, layerRoles.size)) : 0;
    out.push(metric('kit', 'Couches de percussion du cycle couvertes', coverage,
      bandScore(coverage, 0.7, 1.05, 0.45), 0.9, 'cycle du blueprint',
      { detail: `${drumTracks.length} piste(s) de percussion jouée(s) pour ${layerRoles.size} couche(s) du cycle` }));
  } else {
    const pillars: TrackRole[][] = [['kick'], ['snare', 'clap'], ['hat', 'openhat']];
    const have = pillars.filter((roles) => allNotes(ctx, roles).length > 0).length;
    out.push(metric('kit', 'Piliers du kit joués (kick / snare-clap / hats)', have / 3,
      bandScore(have / 3, 0.99, 1.1, 0.4), 0.9, 'notes', { detail: `${have}/3 piliers` }));
  }
  // v7 entraînement : deux angles morts mesurés sur les preuves v6 —
  // pistes mortes portées par les univers monde (jusqu'à 7 en flamenco)
  // et collisions preset+pan (amapiano : 3 rôles piano au même pan).
  // Le tournoi ne pouvait pas les éviter : il ne les voyait pas.
  const deadShare = ctx.project.tracks.length
    ? ctx.project.tracks.filter((t) => !ctx.uses.some(({ pattern }) => (pattern.notes[t.id]?.length ?? 0) > 0)).length
      / ctx.project.tracks.length
    : 0;
  out.push(metric('pistes-mortes', 'Part de pistes sans aucune note jouée', deadShare,
    bandScore(deadShare, -0.02, 0.08, 0.06, 0.35), 0.8, 'pistes (symbolique)',
    { target: [0, 0.08], detail: `${Math.round(deadShare * ctx.project.tracks.length)}/${ctx.project.tracks.length} pistes mortes` }));
  const pitchedPlayed = played.filter((t) => ['melody', 'counter', 'chords', 'arp', 'pad'].includes(t.role) && t.synth);
  let collisions = 0;
  for (let i = 0; i < pitchedPlayed.length; i++) {
    for (let j = i + 1; j < pitchedPlayed.length; j++) {
      if (pitchedPlayed[i].synth?.preset === pitchedPlayed[j].synth?.preset
        && Math.abs(pitchedPlayed[i].mixer.pan - pitchedPlayed[j].mixer.pan) < 0.08) collisions++;
    }
  }
  out.push(metric('collisions', 'Collisions preset+pan entre rôles pitchés', collisions,
    bandScore(collisions, -0.4, 0.4, 0.7, 1.6), 0.8, 'pistes (symbolique)',
    { target: [0, 0], detail: collisions ? `${collisions} paire(s) même preset au même pan` : 'aucune' }));
  // v8 entraînement : empilement bas-médium et sommet actif, mesurés
  // sur les WAV v7 — maqâm 53,6 % d'énergie en 120-500 Hz (qanun/
  // ney/oud tous dans le même étage), afro/amapiano centroïdes
  // effondrés (343/195 Hz, arpège sommet 6-7 notes). Le scorer ne
  // voyait ni l'un ni l'autre. Blueprint hors flamenco seulement :
  // le registre de la guitare flamenca est sa nature (corps 60-500
  // documenté), et le rap sans blueprint n'est pas rejugé.
  if (ctx.blueprint && ctx.blueprint.id !== 'flamenco-celtique-balkan') {
    let totalDur = 0;
    let mudDur = 0;
    let topDur = 0;
    for (const { pattern, bars } of ctx.uses) {
      for (const track of tracksOf(ctx, ['melody', 'counter', 'chords', 'pad', 'arp'])) {
        for (const n of pattern.notes[track.id] ?? []) {
          const w = Math.max(0.25, n.len) * bars;
          totalDur += w;
          if (n.pitch >= 47 && n.pitch <= 71) mudDur += w;
          if (n.pitch >= 72) topDur += w;
        }
      }
    }
    if (totalDur > 0) {
      const mudShare = mudDur / totalDur;
      out.push(metric('empilement-bas-medium',
        'Part des harmoniques tenues dans le 120-500 Hz (pitch 47-71)',
        // bande recalée sur mesures v8 (0,82-0,86 sur les 4 univers à
        // risque : le pitch 47-71 est l'étage naturel des harmoniques,
        // viser 0,68 saturait la métrique sans discriminer)
        mudShare, bandScore(mudShare, 0.45, 0.78, 0.25, 0.18), 0.7,
        'notes (symbolique)', { target: [0.45, 0.78] }));
      const topShare = topDur / totalDur;
      out.push(metric('sommet-actif',
        'Part des harmoniques tenues au sommet (pitch ≥72)',
        topShare, bandScore(topShare, 0.08, 0.45, 0.09, 0.3), 0.7,
        'notes (symbolique)', { target: [0.08, 0.45] }));
    }
  }
  // Placement stéréo symbolique (réglages, pas audio) : centre pour le bas,
  // ouverture pour le reste — ni tout mono, ni tout aux extrêmes.
  const pans = played.map((t) => Math.abs(t.mixer.pan));
  if (pans.length >= 3) {
    const spread = pans.reduce((a, x) => a + x, 0) / pans.length;
    out.push(metric('placement', 'Ouverture stéréo des réglages (|pan| moyen)', spread,
      bandScore(spread, 0.08, 0.32, 0.12, 0.3), 0.6, 'réglages symboliques (pas audio)',
      { target: [0.08, 0.32] }));
  } else {
    out.push(missingMetric('placement', 'Ouverture stéréo des réglages', 0.6,
      'réglages symboliques (pas audio)', 'moins de trois pistes jouées'));
  }
  out.push(instrumentMetric(ctx, ['melody', 'counter', 'chords', 'pad', 'arp', 'bass'], 1.3));
  return out;
}

function scoreHarmony(ctx: Ctx): MetricScore[] {
  const out: MetricScore[] = [];
  const pitched = allNotes(ctx, PITCHED);
  if (ctx.blueprint) {
    const fid = centsFidelity(ctx, pitched);
    if (fid) {
      out.push(metric('cents', 'Notes pitchées dans le système en cents (±40 c)', fid.share,
        bandScore(fid.share, 0.9, 1.02, 0.3, 0.05), 1.4, 'blueprint monde (cents)',
        { detail: `écart moyen ${fid.meanDev.toFixed(0)} cents, échelle ${ctx.world?.scaleName ?? ''}` }));
    } else {
      out.push(metric('cents', 'Notes pitchées dans le système en cents (±40 c)', 0,
        bandScore(0, 0.9, 1, 0.3), 1.4, 'blueprint monde (cents)',
        { detail: 'aucune note pitchée : harmonie absente, mesurée' }));
    }
    // v7 : attaques distinctes (pas distincts), pas notes — un voicing
    // de 4 notes compé sur 4 accents vaut 4 attaques, pas 16 ; l'unité
    // annoncée était déjà « attaques/cycle », la mesure comptait les notes.
    const chordTracks = tracksOf(ctx, ['chords', 'pad', 'arp']);
    let attackSteps = 0;
    let chordLenSum = 0;
    let chordNoteCount = 0;
    let cycleUnits = 0;
    for (const { pattern, bars } of ctx.uses) {
      const steps = new Set<number>();
      for (const t of chordTracks) {
        for (const n of pattern.notes[t.id] ?? []) {
          steps.add(Math.round(n.step)); // étalement de voicing < 0,5 pas = une attaque
          chordLenSum += n.len;
          chordNoteCount++;
        }
      }
      const cycles = Math.max(1, pattern.length / Math.max(4, ctx.blueprint.rhythm.cycleSteps));
      attackSteps += (steps.size / cycles) * (bars / Math.max(1, pattern.length / 16));
      cycleUnits += bars / Math.max(1, pattern.length / 16);
    }
    const chordDensity = cycleUnits > 0 ? attackSteps / cycleUnits : 0;
    out.push(metric('bourdon', 'Présence harmonique par cycle (accords/bourdon)', chordDensity,
      bandScore(chordDensity, 1, 8, 1.2, 8), 0.9, 'attaques distinctes/cycle',
      { unit: 'attaques/cycle', target: [1, 8] }));
    if (chordNoteCount > 0) {
      // v7 : bloc tenu un cycle entier (26-28 pas mesurés afro/amapiano
      // v6) = nappe bas-médium ; un bourdon respiré reste admis.
      const meanLen = chordLenSum / chordNoteCount;
      out.push(metric('sustain-accords', 'Durée moyenne des notes d’accords (pas)', meanLen,
        bandScore(meanLen, 0.8, 10, 1.5, 14), 0.7, 'notes',
        { unit: 'pas', target: [1, 10] }));
    }
    return out;
  }
  // Fit des notes fortes à l'accord (même définition que critic.reviewNotes,
  // mais on garde le dénominateur pour ne pas inventer un 100 %).
  let strong = 0;
  let fits = 0;
  let clashes = 0;
  let bars = 0;
  const review = reviewProject(ctx.project, {});
  for (const { pattern, bars: useBars } of ctx.uses) {
    const chords = ctx.project.chords[pattern.id] ?? [];
    bars += useBars;
    const part = review.parts.find((r) => r.patternId === pattern.id);
    if (part) clashes += part.clashes * (useBars / Math.max(1, part.bars));
    if (!chords.length) continue;
    for (const track of tracksOf(ctx, ['melody', 'counter', 'bass', 'arp'])) {
      for (const n of pattern.notes[track.id] ?? []) {
        if (metricWeight(n.step) < 3 && n.len < 3) continue;
        const c = chordAtStep(chords, n.step);
        strong += useBars / Math.max(1, pattern.length / 16);
        if (c.tones.includes(mod(n.pitch, 12)) || c.bass === mod(n.pitch, 12)) {
          fits += useBars / Math.max(1, pattern.length / 16);
        }
      }
    }
  }
  if (strong > 0) {
    const fit = fits / strong;
    out.push(metric('fit', 'Notes fortes dans l’accord', fit,
      bandScore(fit, 0.88, 1.02, 0.3, 0.06), 1.3, 'critic.reviewProject + notes',
      { target: [0.88, 0.99], detail: 'au-delà de la bande : risque de rigidité, léger malus' }));
    const clashRate = bars > 0 ? clashes / bars : 0;
    out.push(metric('frottements', 'Frottements entre parties par mesure', clashRate,
      bandScore(clashRate, -0.05, 0.2, 0.05, 0.45), 0.9, 'critic.reviewProject',
      { unit: '/mesure', target: [0, 0.15] }));
  } else {
    out.push(missingMetric('fit', 'Notes fortes dans l’accord', 1.3,
      'critic.reviewProject + notes', 'aucune grille d’accords ou aucune note forte'));
    out.push(missingMetric('frottements', 'Frottements entre parties par mesure', 0.9,
      'critic.reviewProject', 'aucune grille d’accords mesurable'));
  }
  if (ctx.ear) {
    const colorGap = Math.abs(ctx.ear.color - ctx.ear.target.color);
    out.push(metric('couleur', 'Écart de couleur harmonique à la référence du style', colorGap,
      bandScore(colorGap, 0, 0.18, 0.4), 0.9, 'ear.musicalEar',
      { detail: `couleur ${ctx.ear.color}, référence ${ctx.ear.target.color}` }));
    if (ctx.ear.expectation) {
      const exp = 0.55 * ctx.ear.expectation.pleasure + 0.45 * ctx.ear.expectation.familiarity;
      out.push(metric('grille', 'Grille : surprise plaisante et familiarité du style', exp,
        bandScore(exp, 0.45, 0.8, 0.4, 0.3), 0.8, 'ear.expectation (appris)', { target: [0.45, 0.8] }));
    } else {
      out.push(missingMetric('grille', 'Grille : surprise plaisante et familiarité du style', 0.8,
        'ear.expectation (appris)', 'progression en chiffres romains non conservée'));
    }
  } else {
    out.push(missingMetric('couleur', 'Écart de couleur harmonique à la référence du style', 0.9,
      'ear.musicalEar', 'oreille non mesurable sur la partie principale'));
    out.push(missingMetric('grille', 'Grille : surprise plaisante et familiarité du style', 0.8,
      'ear.expectation (appris)', 'oreille non mesurable sur la partie principale'));
  }
  // Présence harmonique RÉELLE (inf3) : la grille seule ne suffit pas —
  // retirer la piste d'accords améliorait le rôle harmony (88 -> 91
  // mesuré) car fit/frottements ne lisent que mélodie/basse + grille.
  // Attaques distinctes accords/pad/arp par mesure, comme le bourdon
  // monde. Bande large mesurée sur les 15 genres (0,65 dnb soutenu à
  // 6,05 rage) : seule l'absence ou l'effondrement est punie.
  const chordDensity = densityPerUnit(ctx, ['chords', 'pad', 'arp']);
  out.push(metric('presence-accords', 'Présence harmonique jouée (attaques accords/pad/arp par mesure)', chordDensity,
    bandScore(chordDensity, 0.35, 7, 0.22, 3), 1.1, 'notes',
    { unit: 'attaques/mesure', target: [0.35, 7],
      detail: chordDensity === 0 ? 'aucune note d’accord jouée : absence mesurée, la grille seule ne sonne pas' : undefined }));
  // Rythme harmonique et variété de la grille principale.
  const chords = ctx.project.chords[ctx.primary.id] ?? [];
  if (chords.length) {
    const distinct = new Set(chords.map((c) => c.name)).size;
    const perBarChords = chords.length / Math.max(1, ctx.primary.length / 16);
    out.push(metric('variete', 'Accords distincts dans la partie principale', distinct,
      bandScore(distinct, 2.5, 5.5, 1.6, 4), 0.7, 'grille', { target: [2, 6] }));
    out.push(metric('rythme-harmonique', 'Changements d’accord par mesure', perBarChords,
      bandScore(perBarChords, 0.25, 1.25, 0.4, 1.2), 0.6, 'grille', { unit: '/mesure', target: [0.25, 1.25] }));
  } else {
    out.push(missingMetric('variete', 'Accords distincts dans la partie principale', 0.7, 'grille', 'aucune grille conservée'));
    out.push(missingMetric('rythme-harmonique', 'Changements d’accord par mesure', 0.6, 'grille', 'aucune grille conservée'));
  }
  return out;
}

/** Cible de densité mélodique par mesure (même formule que melody.ts). */
function melodyTargetPerBar(ctx: Ctx): number {
  const mel = ctx.genre.melody;
  if (!mel) return 4;
  const density = clamp(mel.density + (ctx.energy - 0.5) * 0.3);
  if (mel.style === 'sparse') return 1.5 + density * 2;
  if (mel.style === 'riff') return 4 + density * 3;
  if (mel.style === 'arp') return 5 + density * 4;
  return 3 + density * 4;
}


/**
 * Contour mélodique : retour des motifs d'intervalles (trigrammes répétés)
 * et changements de direction. Une mélodie mélangée garde densité, ambitus
 * et rythme, mais perd son motif de hauteurs — c'est ici que ça se voit.
 */
function contourMetrics(ctx: Ctx): { trigram: number; direction: number } | null {
  const track = tracksOf(ctx, ['melody'])[0];
  if (!track) return null;
  const trigram = weightedMean(ctx.uses.map(({ pattern, bars }) => {
    const notes = [...(pattern.notes[track.id] ?? [])].sort((a, b) => a.step - b.step);
    if (notes.length < 8) return { value: null, weight: bars };
    const intervals = notes.slice(1).map((n, i) => n.pitch - notes[i].pitch);
    const grams: string[] = [];
    for (let i = 0; i + 2 < intervals.length; i++) {
      grams.push(`${intervals[i]},${intervals[i + 1]},${intervals[i + 2]}`);
    }
    if (!grams.length) return { value: null, weight: bars };
    const counts = new Map<string, number>();
    for (const g of grams) counts.set(g, (counts.get(g) ?? 0) + 1);
    const repeated = grams.filter((g) => (counts.get(g) ?? 0) >= 2).length;
    return { value: repeated / grams.length, weight: bars };
  }));
  const direction = weightedMean(ctx.uses.map(({ pattern, bars }) => {
    const notes = [...(pattern.notes[track.id] ?? [])].sort((a, b) => a.step - b.step);
    const signs = notes.slice(1)
      .map((n, i) => Math.sign(n.pitch - notes[i].pitch))
      .filter((x) => x !== 0);
    if (signs.length < 6) return { value: null, weight: bars };
    let changes = 0;
    for (let i = 1; i < signs.length; i++) if (signs[i] !== signs[i - 1]) changes++;
    return { value: changes / (signs.length - 1), weight: bars };
  }));
  return trigram === null || direction === null ? null : { trigram, direction };
}

function contourMetricScores(ctx: Ctx): MetricScore[] {
  const contour = contourMetrics(ctx);
  if (!contour) {
    return [missingMetric('contour', 'Retour du motif de hauteurs (intervalles répétés)', 1,
      'notes', 'mélodie trop courte pour mesurer un motif de hauteurs')];
  }
  return [
    metric('contour', 'Retour du motif de hauteurs (trigrammes d’intervalles répétés)', contour.trigram,
      bandScore(contour.trigram, 0.25, 0.72, 0.17, 0.35), 1.6, 'notes', { target: [0.18, 0.68] }),
    metric('direction', 'Changements de direction mélodique', contour.direction,
      bandScore(contour.direction, 0.3, 0.75, 0.28, 0.28), 0.6, 'notes', { target: [0.18, 0.62] }),
  ];
}

function scoreMelodyRole(ctx: Ctx): MetricScore[] {
  const out: MetricScore[] = [];
  const melody = allNotes(ctx, ['melody']);
  const density = densityPerUnit(ctx, ['melody']);
  if (ctx.blueprint) {
    const fid = centsFidelity(ctx, melody);
    if (fid) {
      out.push(metric('cents', 'Mélodie dans le système en cents (±40 c)', fid.share,
        bandScore(fid.share, 0.9, 1.02, 0.3, 0.05), 1.3, 'blueprint monde (cents)',
        { detail: `écart moyen ${fid.meanDev.toFixed(0)} cents` }));
    } else {
      out.push(metric('cents', 'Mélodie dans le système en cents (±40 c)', 0,
        bandScore(0, 0.9, 1, 0.3), 1.3, 'blueprint monde (cents)',
        { detail: 'aucune note de mélodie : absence mesurée' }));
    }
    const cycleSteps = Math.max(4, ctx.blueprint.rhythm.cycleSteps);
    const target = ctx.blueprint.melody.density * cycleSteps * (0.65 + ctx.energy * 0.6) * 0.5;
    out.push(metric('densite', 'Densité mélodique par cycle vs blueprint', density,
      bandScore(density, target * 0.45, target * 1.7 + 1, Math.max(1, target * 0.55), Math.max(2, target)),
      1, 'blueprint monde', { unit: 'notes/cycle', detail: `cible ≈ ${target.toFixed(1)}/cycle` }));
    const [rlo, rhi] = ctx.blueprint.melody.register;
    const inRegister = melody.length
      ? melody.filter((n) => n.pitch >= rlo - 6 && n.pitch <= rhi + 6).length / melody.length : 0;
    out.push(metric('registre', 'Mélodie dans le registre du blueprint (±6)', inRegister,
      bandScore(inRegister, 0.85, 1.02, 0.4, 0.05), 0.8, 'blueprint monde',
      { target: [rlo - 6, rhi + 6], unit: 'MIDI' }));
    const ornaments = melody.length
      ? melody.filter((n) => n.ornament).length / melody.length : 0;
    const ornTarget = ctx.blueprint.melody.ornamentProbability;
    out.push(metric('ornements', 'Part d’ornements vs blueprint', ornaments,
      bandScore(ornaments, Math.max(0, ornTarget - 0.18), ornTarget + 0.22, 0.3, 0.35),
      0.6, 'blueprint monde', { detail: `probabilité du blueprint ${ornTarget}` }));
    const repetition = weightedMean(ctx.uses.map(({ pattern, bars }) => {
      const track = tracksOf(ctx, ['melody'])[0];
      const notes = track ? pattern.notes[track.id] ?? [] : [];
      return { value: notes.length >= 4 ? rhythmRepetition(notes, pattern.length) : null, weight: bars };
    }));
    if (repetition !== null) {
      out.push(metric('motif', 'Retour du motif rythmique', repetition,
        bandScore(repetition, 0.45, 1.0, 0.42, 0.2), 0.8, 'critic.rhythmRepetition', { target: [0.4, 0.85] }));
    } else {
      out.push(missingMetric('motif', 'Retour du motif rythmique', 0.8,
        'critic.rhythmRepetition', 'mélodie trop courte pour mesurer un motif'));
    }
    // Degrés d'ancrage sur les accents du cycle : la mélodie doit poser
    // ses notes fortes sur la tonique/le bourdon du système, pas au hasard.
    // (Un mélange des hauteurs préserve cents/densité/registre, pas ceci.)
    const accents = new Set(ctx.blueprint.rhythm.accents);
    const accentCycleSteps = Math.max(4, ctx.blueprint.rhythm.cycleSteps);
    const anchorCents = new Set(
      ctx.blueprint.scale.droneDegrees.map((d) => mod(ctx.blueprint!.scale.cents[d] ?? 0, 1200)),
    );
    anchorCents.add(0);
    const onAccent = melody.filter((n) => accents.has(mod(Math.round(n.step), accentCycleSteps)));
    if (onAccent.length >= 3) {
      const anchored = onAccent.filter((n) => {
        const cents = mod((n.pitch - ctx.project.key.root) * 100 + (n.cents ?? 0), 1200);
        return [...anchorCents].some((a) => {
          const d = Math.abs(a - cents);
          return Math.min(d, 1200 - d) <= 60;
        });
      }).length / onAccent.length;
      out.push(metric('ancrage', 'Mélodie ancrée (tonique/bourdon) sur les accents du cycle', anchored,
        bandScore(anchored, 0.28, 0.85, 0.3, 0.3), 1, 'blueprint monde (cycle + degrés)',
        { target: [0.28, 0.85], detail: `${onAccent.length} notes sur accents` }));
    } else {
      out.push(missingMetric('ancrage', 'Mélodie ancrée (tonique/bourdon) sur les accents du cycle', 1,
        'blueprint monde (cycle + degrés)', 'moins de trois notes de mélodie sur les accents'));
    }
    out.push(...contourMetricScores(ctx));
    out.push(instrumentMetric(ctx, ['melody', 'counter'], 1.1));
    return out;
  }
  // Hors monde : sous-métriques de critic.scoreMelody, re-notées par bande
  // (le composite historique sature ; ses ingrédients, eux, discriminent).
  const target = melodyTargetPerBar(ctx);
  const perPattern = ctx.uses.map(({ pattern, bars }) => {
    const track = tracksOf(ctx, ['melody'])[0];
    const notes = track ? pattern.notes[track.id] ?? [] : [];
    const chords = ctx.project.chords[pattern.id] ?? [];
    return { pattern, bars, notes, chords };
  });
  const scored = perPattern.filter((x) => x.notes.length >= 2 && x.chords.length);
  if (!melody.length) {
    out.push(metric('presence', 'Présence mélodique (notes par mesure)', 0,
      bandScore(0, target * 0.55, target * 1.55, Math.max(0.5, target * 0.28)), 1.4,
      'notes', { unit: 'notes/mesure', detail: 'aucune note de mélodie : absence mesurée' }));
    return out;
  }
  if (!scored.length) {
    out.push(missingMetric('accord', 'Notes fortes dans l’accord (mélodie)', 1.2,
      'critic.scoreMelody', 'aucune grille d’accords pour juger la mélodie'));
  } else {
    const agg = (f: (s: ReturnType<typeof scoreMelody>) => number) => weightedMean(
      scored.map((x) => ({
        value: f(scoreMelody(x.notes, x.chords, ctx.project.key, x.pattern.length, target)),
        weight: x.bars,
      })),
    ) ?? 0;
    const chordTones = agg((s) => s.chordTones);
    out.push(metric('accord', 'Notes fortes dans l’accord (mélodie)', chordTones,
      bandScore(chordTones, 0.92, 1.02, 0.18, 0.05), 1.5, 'critic.scoreMelody', { target: [0.85, 0.99] }));
    const clashesPerBar = weightedMean(scored.map((x) => ({
      value: scoreMelody(x.notes, x.chords, ctx.project.key, x.pattern.length, target).clashes
        / Math.max(1, x.pattern.length / 16),
      weight: x.bars,
    }))) ?? 0;
    out.push(metric('frottements', 'Frottements mélodiques par mesure', clashesPerBar,
      bandScore(clashesPerBar, -0.08, 0.18, 0.1, 0.4), 1.3, 'critic.scoreMelody',
      { unit: '/mesure', target: [0, 0.35] }));
    const stepwise = agg((s) => s.stepwise);
    out.push(metric('conjoint', 'Part de mouvements conjoints', stepwise,
      bandScore(stepwise, 0.42, 0.88, 0.35, 0.22), 0.5, 'critic.scoreMelody', { target: [0.4, 0.82] }));
    const span = agg((s) => s.span);
    out.push(metric('ambitus', 'Ambitus mélodique (demi-tons)', span,
      bandScore(span, 5, 16, 5, 10), 0.5, 'critic.scoreMelody', { unit: 'demi-tons', target: [5, 16] }));
    const repetition = agg((s) => s.repetition);
    out.push(metric('motif', 'Retour du motif rythmique', repetition,
      bandScore(repetition, 0.45, 1.0, 0.42, 0.2), 0.7, 'critic.scoreMelody', { target: [0.42, 0.85] }));
    const recovery = agg((s) => s.leapRecovery);
    out.push(metric('sauts', 'Grands sauts rattrapés par un pas contraire', recovery,
      bandScore(recovery, 0.5, 1.12, 0.5, 0.05), 0.5, 'critic.scoreMelody', { target: [0.45, 1] }));
  }
  out.push(metric('densite', 'Densité mélodique par mesure vs style', density,
    bandScore(density, target * 0.55, target * 1.55, Math.max(1, target * 0.6), Math.max(1.5, target * 0.8)),
    1, 'profil de genre', { unit: 'notes/mesure', detail: `cible ≈ ${target.toFixed(1)}/mesure` }));
  // Respiration rythmique (inf3) : quantifier la mélodie au temps
  // (pas % 4 == 0 partout) ne coûtait rien — aucune métrique ne lisait
  // le placement rythmique. Part des notes hors temps, bande très
  // basse mesurée (drill/dnb/rnb droits descendent à 0,04 légitimement) :
  // seul le zéro exact d'une mélodie entièrement carrée est puni.
  const offbeat = melody.filter((n) => mod(Math.round(n.step), 4) !== 0).length / melody.length;
  out.push(metric('hors-temps', 'Part de notes de mélodie hors temps (respiration rythmique)', offbeat,
    bandScore(offbeat, 0.02, 0.95, 0.015, 0.1), 0.7, 'notes',
    { target: [0.02, 0.95],
      detail: offbeat === 0 ? 'mélodie entièrement sur les temps : placement quantifié, aucune respiration' : undefined }));
  if (ctx.ear) {
    out.push(metric('interet', 'Intérêt mélodique (oreille musicale)', ctx.ear.interest,
      bandScore(ctx.ear.interest, 0.55, 0.95, 0.4, 0.25), 0.4, 'ear.musicalEar', { target: [0.45, 0.82] }));
    out.push(metric('coherence', 'Cohérence mélodique (oreille musicale)', ctx.ear.coherence,
      bandScore(ctx.ear.coherence, 0.68, 1.02, 0.3, 0.15), 1, 'ear.musicalEar', { target: [0.55, 0.9] }));
  } else {
    out.push(missingMetric('interet', 'Intérêt mélodique (oreille musicale)', 0.9,
      'ear.musicalEar', 'oreille non mesurable sur la partie principale'));
    out.push(missingMetric('coherence', 'Cohérence mélodique (oreille musicale)', 0.9,
      'ear.musicalEar', 'oreille non mesurable sur la partie principale'));
  }
  out.push(...contourMetricScores(ctx));
  out.push(instrumentMetric(ctx, ['melody', 'counter'], 1.1));
  return out;
}

/** Bandes de lock basse/kick selon le style de basse (pas « toujours plus »). */
const LOCK_BANDS: Record<string, [number, number]> = {
  // v7 : la 808 drill glisse ENTRE les kicks (lock mesuré 0,25-0,28
  // en rap-drill) — la bande [0,5-0,92] punissait le geste du style.
  '808': [0.62, 0.95], drill808: [0.2, 0.7], dembow: [0.6, 0.95],
  walking: [0.3, 0.8], offbeat: [0.05, 0.45], afro: [0.35, 0.85],
  log: [0.3, 0.8], reese: [0.4, 0.9], garage: [0.35, 0.85],
};

function scoreBass(ctx: Ctx): MetricScore[] {
  const out: MetricScore[] = [];
  const bass = allNotes(ctx, ['bass']);
  const density = densityPerUnit(ctx, ['bass']);
  if (!bass.length) {
    // Partie attendue mais vide : absence mesurée, pas un null.
    out.push(metric('presence', 'Présence de la basse (attaques par mesure/cycle)', 0,
      bandScore(0, 1.5, 6, 0.55), 1.6, 'notes',
      { detail: 'aucune note de basse : absence mesurée, le rôle perd ses points' }));
    return out;
  }
  if (ctx.blueprint) {
    const fid = centsFidelity(ctx, bass);
    if (fid) {
      out.push(metric('cents', 'Basse dans le système en cents (±40 c)', fid.share,
        bandScore(fid.share, 0.9, 1.02, 0.3, 0.05), 1.2, 'blueprint monde (cents)',
        { detail: `écart moyen ${fid.meanDev.toFixed(0)} cents` }));
    }
    // La basse suit le cycle (accents du compás/tala/clave), pas le kick.
    const accents = new Set(ctx.world?.accents ?? ctx.blueprint.rhythm.accents);
    const cycleSteps = Math.max(4, ctx.blueprint.rhythm.cycleSteps);
    const onAccent = bass.filter((n) => accents.has(mod(Math.round(n.step), cycleSteps))).length / bass.length;
    const expectedShare = clamp(accents.size / cycleSteps + 0.25);
    out.push(metric('cycle', 'Basse sur les accents du cycle', onAccent,
      bandScore(onAccent, Math.max(0.15, expectedShare - 0.3), 1.02, 0.35, 0.05),
      1.2, 'blueprint monde (cycle)',
      { detail: `accents ${[...accents].join('/')} sur ${cycleSteps} pas` }));
    const targetDensity = Math.max(1, ctx.blueprint.bass.patternSteps.length);
    out.push(metric('densite', 'Densité de basse par cycle vs blueprint', density,
      bandScore(density, targetDensity * 0.5, targetDensity * 1.5 + 0.5, Math.max(1, targetDensity * 0.6), Math.max(1.5, targetDensity)),
      0.9, 'blueprint monde', { unit: 'attaques/cycle', detail: `pattern du blueprint : ${targetDensity}/cycle` }));
    const rootShare = bass.filter((n) => [0, 7].includes(mod(n.pitch - ctx.project.key.root, 12))).length / bass.length;
    out.push(metric('racines', 'Basse sur tonique/quinte du système', rootShare,
      bandScore(rootShare, 0.3, 0.85, 0.4, 0.3), 0.5, 'blueprint monde', { target: [0.55, 0.98] }));
    // v7 : registre de la basse monde — angle mort mesuré (maqâm
    // médiane MIDI 59, log drum amapiano 60 en v6 : une « basse »
    // ténor que le scorer notait sans la voir).
    const sortedPitches = bass.map((n) => n.pitch).sort((a, b) => a - b);
    const medianPitch = sortedPitches[sortedPitches.length >> 1] ?? 0;
    out.push(metric('registre', 'Registre médian de la basse monde (MIDI)', medianPitch,
      bandScore(medianPitch, 36, 55, 7, 9), 0.9, 'notes',
      { unit: 'MIDI', target: [38, 54], detail: `médiane ${medianPitch}, plage ${sortedPitches[0]}-${sortedPitches[sortedPitches.length - 1]}` }));
    const glideShare = bass.filter((n) => n.slide).length / bass.length;
    const glideTarget = ctx.blueprint.bass.glideProbability;
    out.push(metric('glides', 'Part de glides vs blueprint', glideShare,
      bandScore(glideShare, Math.max(0, glideTarget - 0.2), glideTarget + 0.25, 0.35, 0.4),
      0.5, 'blueprint monde', { detail: `probabilité du blueprint ${glideTarget}` }));
    return out;
  }
  // Lock : part des notes de basse tombant avec un kick (± un demi-pas,
  // même tolérance que critic.reviewNotes), jugée sur la bande du style.
  const review = reviewProject(ctx.project, {});
  const lock = weightedMean(ctx.uses.map(({ pattern, bars }) => {
    const part = review.parts.find((r) => r.patternId === pattern.id);
    return { value: part?.lock ?? null, weight: bars };
  }));
  const [llo, lhi] = LOCK_BANDS[ctx.genre.bass.style] ?? [0.4, 0.9];
  if (lock !== null) {
    out.push(metric('lock', 'Lock basse/kick vs bande du style de basse', lock,
      bandScore(lock, llo, lhi, 0.4, 0.18), 1.3, 'critic.reviewProject',
      { target: [llo, lhi], detail: `style de basse ${ctx.genre.bass.style}` }));
  } else {
    out.push(missingMetric('lock', 'Lock basse/kick vs bande du style de basse', 1.3,
      'critic.reviewProject', 'pas de kick joué pour mesurer le lock'));
  }
  // Fit : notes de basse fortes sur la fondamentale (ou la basse de l'accord).
  let strong = 0;
  let fits = 0;
  for (const { pattern, bars } of ctx.uses) {
    const chords = ctx.project.chords[pattern.id] ?? [];
    if (!chords.length) continue;
    const w = bars / Math.max(1, pattern.length / 16);
    for (const track of tracksOf(ctx, ['bass'])) {
      for (const n of pattern.notes[track.id] ?? []) {
        if (metricWeight(n.step) < 3 && n.len < 3) continue;
        const c = chordAtStep(chords, n.step);
        strong += w;
        if (mod(n.pitch, 12) === c.tones[0] || mod(n.pitch, 12) === c.bass
          || c.tones.includes(mod(n.pitch, 12))) fits += w;
      }
    }
  }
  if (strong > 0) {
    const fit = fits / strong;
    out.push(metric('fit', 'Basse forte sur fondamentale/notes de l’accord', fit,
      bandScore(fit, 0.85, 1.02, 0.35, 0.05), 1.2, 'notes + grille', { target: [0.85, 0.99] }));
  } else {
    out.push(missingMetric('fit', 'Basse forte sur fondamentale/notes de l’accord', 1.2,
      'notes + grille', 'aucune grille ou aucune note de basse forte'));
  }
  const { low, high } = ctx.genre.bass;
  const inRegister = bass.filter((n) => n.pitch >= low - 2 && n.pitch <= high + 7).length / bass.length;
  out.push(metric('registre', 'Basse dans le registre du style', inRegister,
    bandScore(inRegister, 0.85, 1.02, 0.4, 0.05), 0.9, 'profil de genre',
    { target: [low, high], unit: 'MIDI', detail: `registre du style ${low}–${high} (tolérance +7)` }));
  const densityBand: Record<string, [number, number]> = {
    '808': [1.5, 5], drill808: [1.5, 5], walking: [3, 8], offbeat: [3, 6],
    dembow: [2, 5], afro: [3, 7], log: [2.5, 7], reese: [0.8, 3.5], garage: [2.5, 7],
  };
  const [dlo, dhi] = densityBand[ctx.genre.bass.style] ?? [1.5, 6];
  out.push(metric('densite', 'Densité de basse par mesure vs style', density,
    bandScore(density, dlo, dhi, Math.max(1, dlo * 0.7), Math.max(2, dhi * 0.7)),
    0.9, 'profil de genre', { unit: 'attaques/mesure', target: [dlo, dhi] }));
  const glideShare = bass.filter((n) => n.slide).length / bass.length;
  out.push(metric('glides', 'Part de glides vs style', glideShare,
    bandScore(glideShare, Math.max(0, ctx.genre.bass.glide - 0.25), ctx.genre.bass.glide + 0.3, 0.4, 0.4),
    0.5, 'profil de genre', { detail: `glide du style ${Math.round(ctx.genre.bass.glide * 100) / 100}` }));
  const distinct = new Set(bass.map((n) => mod(n.pitch, 12))).size;
  out.push(metric('mouvement', 'Classes de hauteur distinctes de la basse', distinct,
    bandScore(distinct, 2, 7, 1.8, 5), 0.6, 'notes', { target: [2, 7] }));
  return out;
}

/** Fidélité au cycle monde : précision des frappes sur les pas des couches,
 *  accents plus forts que le reste, périodicité d'un cycle à l'autre. */
function cycleFidelity(ctx: Ctx): { precision: number; accentLift: number | null; periodicity: number | null } | null {
  const cycle = ctx.primary.cycle;
  if (!ctx.blueprint || !cycle?.layers.length) return null;
  const allowed = new Set<number>();
  for (const layer of cycle.layers) for (const s of layer.steps) allowed.add(mod(s, cycle.cycleSteps));
  const accents = new Set(cycle.accents.map((a) => mod(a, cycle.cycleSteps)));
  let hits = 0;
  let onLayer = 0;
  let accentVel = 0;
  let accentN = 0;
  let offVel = 0;
  let offN = 0;
  const cycleSigs: string[] = [];
  for (const { pattern } of ctx.uses) {
    const steps = pattern.cycle?.cycleSteps ?? cycle.cycleSteps;
    const cycles = Math.max(1, Math.floor(pattern.length / steps));
    for (let c = 0; c < cycles; c++) {
      const sig: string[] = [];
      for (const track of tracksOf(ctx, DRUM_ROLES)) {
        for (const n of pattern.notes[track.id] ?? []) {
          if (Math.floor(Math.round(n.step) / steps) !== c) continue;
          sig.push(`${track.role}@${mod(Math.round(n.step), steps)}`);
        }
      }
      if (sig.length) cycleSigs.push(sig.sort().join(','));
    }
    for (const track of tracksOf(ctx, DRUM_ROLES)) {
      for (const n of pattern.notes[track.id] ?? []) {
        const pos = mod(Math.round(n.step), steps);
        hits++;
        // Densification 1:2:4 : une subdivision (pas + 0,5) d'un pas de
        // couche appartient à cette couche, elle ne casse pas le cycle.
        const base = mod(Math.floor(n.step + 0.001), steps);
        const frac = n.step - Math.floor(n.step);
        if (allowed.has(pos) || (frac > 0.34 && frac < 0.66 && allowed.has(base))) onLayer++;
        if (accents.has(pos)) { accentVel += n.vel; accentN++; }
        else { offVel += n.vel; offN++; }
      }
    }
  }
  if (!hits) return { precision: 0, accentLift: null, periodicity: null };
  let periodicity: number | null = null;
  if (cycleSigs.length >= 2) {
    const sets = cycleSigs.map((s) => new Set(s.split(',')));
    let sum = 0;
    let pairs = 0;
    for (let i = 1; i < sets.length; i++) {
      const a = sets[i - 1];
      const b = sets[i];
      let inter = 0;
      for (const x of b) if (a.has(x)) inter++;
      sum += inter / Math.max(1, a.size + b.size - inter);
      pairs++;
    }
    periodicity = pairs ? sum / pairs : null;
  }
  return {
    precision: onLayer / hits,
    accentLift: accentN && offN ? accentVel / accentN - offVel / offN : null,
    periodicity,
  };
}

function scoreDrumsRole(ctx: Ctx): MetricScore[] {
  const out: MetricScore[] = [];
  const drumNotes = allNotes(ctx, DRUM_ROLES);
  if (!drumNotes.length) {
    out.push(metric('presence', 'Présence rythmique (frappes par mesure/cycle)', 0,
      bandScore(0, 8, 40, 2.8), 1.6, 'notes',
      { detail: 'aucune frappe de batterie/percussion : absence mesurée' }));
    return out;
  }
  if (ctx.blueprint) {
    const fid = cycleFidelity(ctx);
    if (fid) {
      out.push(metric('cycle', 'Frappes sur les pas des couches du cycle', fid.precision,
        bandScore(fid.precision, 0.82, 1.02, 0.35, 0.05), 1.5, 'blueprint monde (cycle)',
        { target: [0.82, 1], detail: `${ctx.blueprint.rhythm.name}, ${ctx.blueprint.rhythm.cycleSteps} pas` }));
      if (fid.accentLift !== null) {
        out.push(metric('accents', 'Accents du cycle plus forts que le reste (vélocité)', fid.accentLift,
          // v7 : bande élargie — palmas claras/sordas et bols tabla
          // ont un lift d'accent idiomatique large (0,68 mesuré en
          // bulerías, noté 39 avant : le scorer punissait la tradition).
          bandScore(fid.accentLift, 0.02, 0.55, 0.18, 0.5), 0.9, 'blueprint monde (cycle)',
          { target: [0.02, 0.55] }));
      } else {
        out.push(missingMetric('accents', 'Accents du cycle plus forts que le reste', 0.9,
          'blueprint monde (cycle)', 'pas de frappe sur et hors accent à comparer'));
      }
      if (fid.periodicity !== null) {
        out.push(metric('periodicite', 'Retour du cycle d’une répétition à l’autre', fid.periodicity,
          bandScore(fid.periodicity, 0.5, 0.95, 0.45, 0.18), 1, 'notes/cycle', { target: [0.45, 0.92] }));
      } else {
        out.push(missingMetric('periodicite', 'Retour du cycle d’une répétition à l’autre', 1,
          'notes/cycle', 'un seul cycle joué'));
      }
    } else {
      out.push(missingMetric('cycle', 'Frappes sur les pas des couches du cycle', 1.5,
        'blueprint monde (cycle)', 'pattern sans couches de cycle conservées'));
    }
    const density = densityPerUnit(ctx, DRUM_ROLES);
    const layerHits = ctx.blueprint.rhythm.layers.reduce((a, l) => a + l.steps.length * l.probability, 0);
    out.push(metric('densite', 'Densité de frappes par cycle vs couches du blueprint', density,
      bandScore(density, layerHits * 0.5, layerHits * 1.45 + 2, Math.max(2, layerHits * 0.55), Math.max(3, layerHits * 0.8)),
      0.9, 'blueprint monde', { unit: 'frappes/cycle', detail: `couches ≈ ${layerHits.toFixed(1)}/cycle` }));
    const expectedPocket = Math.max(0.08, Math.min(0.85, ctx.blueprint.rhythm.humanizeMs / 18));
    const pocketReview = reviewProject(ctx.project, { expectedPocket });
    const pocket = weightedMean(ctx.uses.map(({ pattern, bars }) => {
      const part = pocketReview.parts.find((r) => r.patternId === pattern.id);
      return { value: part && part.pocket.hits > 0 ? part.pocket.score / 100 : null, weight: bars };
    }));
    if (pocket !== null) {
      out.push(metric('pocket', 'Pocket systématique borné du cycle (accents exacts)', pocket,
        bandScore(pocket, 0.55, 0.95, 0.3, 0.18), 0.7, 'groove.analyzePocket (résidu après swing)',
        { target: [0.55, 0.95], detail: `humanisation blueprint ${ctx.blueprint.rhythm.humanizeMs} ms, accents du cycle exacts` }));
    }
    return out;
  }
  const ref = drumReference(ctx.genre);
  const agg = (roles: TrackRole[], f: (notes: Note[], length: number) => number | null) =>
    weightedMean(ctx.uses.map(({ pattern, bars }) => {
      const notes = tracksOf(ctx, roles).flatMap((t) => pattern.notes[t.id] ?? []);
      return { value: notes.length ? f(notes, pattern.length) : null, weight: bars };
    }));
  const kickDensity = agg(['kick'], (n, len) => perBar(n, len));
  if (kickDensity !== null) {
    out.push(metric('kick-densite', 'Kick par mesure vs groove de référence du style', kickDensity,
      bandScore(kickDensity, ref.kickDensity * 0.65, ref.kickDensity * 1.5 + 0.5,
        Math.max(0.8, ref.kickDensity * 0.6), Math.max(1.2, ref.kickDensity * 0.8)),
      1, 'drums.drumReference', { unit: '/mesure', detail: `référence ${ref.kickDensity.toFixed(2)}/mesure` }));
  } else {
    out.push(metric('kick-densite', 'Kick par mesure vs groove de référence du style', 0,
      bandScore(0, ref.kickDensity * 0.65, ref.kickDensity * 1.5 + 0.5, Math.max(0.8, ref.kickDensity * 0.6)),
      1, 'drums.drumReference', { unit: '/mesure', detail: 'aucun kick joué : absence mesurée' }));
  }
  const kickSync = agg(['kick'], (n) => syncopation(n));
  if (kickSync !== null) {
    out.push(metric('kick-syncope', 'Syncope du kick vs référence du style', kickSync,
      bandScore(kickSync, Math.max(0, ref.kickSync - 0.16), ref.kickSync + 0.16, 0.3, 0.3),
      0.9, 'critic.syncopation + drums.drumReference',
      { detail: `référence ${ref.kickSync.toFixed(2)}` }));
  } else {
    out.push(missingMetric('kick-syncope', 'Syncope du kick vs référence du style', 0.9,
      'critic.syncopation', 'aucun kick joué'));
  }
  const hatDensity = agg(['hat'], (n, len) => perBar(n, len));
  if (hatDensity !== null) {
    out.push(metric('hat-densite', 'Hats par mesure vs référence du style', hatDensity,
      bandScore(hatDensity, ref.hatDensity * 0.55, ref.hatDensity * 1.6 + 2,
        Math.max(2, ref.hatDensity * 0.55), Math.max(3, ref.hatDensity * 0.8)),
      0.8, 'drums.drumReference', { unit: '/mesure', detail: `référence ${ref.hatDensity.toFixed(1)}/mesure` }));
  } else {
    out.push(missingMetric('hat-densite', 'Hats par mesure vs référence du style', 0.8,
      'drums.drumReference', 'aucun hat joué'));
  }
  const snareDensity = agg(['snare'], (n, len) => perBar(n, len))
    ?? agg(['clap'], (n, len) => perBar(n, len));
  if (snareDensity !== null) {
    out.push(metric('snare-densite', 'Snare/clap par mesure vs référence du style', snareDensity,
      bandScore(snareDensity, ref.snareDensity * 0.55, ref.snareDensity * 1.7 + 0.5,
        Math.max(0.7, ref.snareDensity * 0.6), Math.max(1, ref.snareDensity * 0.9)),
      0.8, 'drums.drumReference', { unit: '/mesure', detail: `référence ${ref.snareDensity.toFixed(2)}/mesure` }));
  } else {
    out.push(missingMetric('snare-densite', 'Snare/clap par mesure vs référence du style', 0.8,
      'drums.drumReference', 'aucun snare/clap joué'));
  }
  const review = reviewProject(ctx.project, {});
  const variation = weightedMean(ctx.uses.map(({ pattern, bars }) => {
    const part = review.parts.find((r) => r.patternId === pattern.id);
    return { value: part && part.bars >= 4 ? part.variation : null, weight: bars };
  }));
  if (variation !== null) {
    out.push(metric('variation', 'Variation du groove entre mesures', variation,
      bandScore(variation, 0.15, 0.7, 0.3, 0.32), 0.9, 'critic.reviewProject', { target: [0.15, 0.65] }));
  } else {
    out.push(missingMetric('variation', 'Variation du groove entre mesures', 0.9,
      'critic.reviewProject', 'parties trop courtes pour mesurer la variation'));
  }
  // Pocket systématique borné (vague 3) : remplace le % hors grille,
  // qu'un jitter aléatoire pouvait gonfler sans aucun feel.
  const pocketReview = reviewProject(ctx.project, { expectedPocket: expectedPocketOf(feelOf(ctx.genre.id)) });
  const pocket = weightedMean(ctx.uses.map(({ pattern, bars }) => {
    const part = pocketReview.parts.find((r) => r.patternId === pattern.id);
    return { value: part && part.pocket.hits > 0 ? part.pocket.score / 100 : null, weight: bars };
  }));
  if (pocket !== null) {
    const spread = weightedMean(pocketReview.parts.map((r) => ({ value: r.pocket.hits ? r.pocket.spread : null, weight: r.pocket.hits })));
    out.push(metric('pocket', 'Pocket systématique borné, cohérent avec le swing', pocket,
      bandScore(pocket, 0.55, 0.95, 0.3, 0.18),
      0.7, 'groove.analyzePocket (résidu après swing)',
      { target: [0.55, 0.95], detail: `pocket attendu du style ${expectedPocketOf(feelOf(ctx.genre.id)).toFixed(2)}, dispersion ±${(spread ?? 0).toFixed(3)} pas` }));
  }
  const vels = drumNotes.map((n) => n.vel);
  const velMean = vels.length ? vels.reduce((x, y) => x + y, 0) / vels.length : 0;
  const velSpread = vels.length
    ? Math.sqrt(vels.reduce((a, v) => a + (v - velMean) ** 2, 0) / vels.length)
    : 0;
  out.push(metric('dynamique', 'Dynamique des frappes (écart-type des vélocités)', velSpread,
    bandScore(velSpread, 0.08, 0.3, 0.12, 0.25), 0.6, 'notes', { target: [0.08, 0.3] }));
  // Accents sur les temps (libre2) : l'écart-type seul est invariant
  // par miroir des vélocités — le mutant dynamique-inversée (accents
  // sur les contretemps, ghost notes devenues frappes principales)
  // ne coûtait 0,0 pt médian. Lift mesuré sur morceaux réels du
  // pipeline : +0,03 à +0,29 (pas pairs vs impairs en doubles-croches).
  const onBeat = drumNotes.filter((n) => Math.round(n.step) % 2 === 0);
  const offBeat = drumNotes.filter((n) => Math.round(n.step) % 2 === 1);
  if (onBeat.length >= 4 && offBeat.length >= 4) {
    const meanVel = (ns: Note[]) => ns.reduce((a, n) => a + n.vel, 0) / ns.length;
    const lift = meanVel(onBeat) - meanVel(offBeat);
    out.push(metric('accents-temps', 'Accents plus forts sur les temps que sur les contretemps', lift,
      bandScore(lift, 0.01, 0.35, 0.09, 0.3), 0.8, 'notes',
      { target: [0.01, 0.35], detail: `${onBeat.length} frappes sur temps, ${offBeat.length} en contretemps` }));
  } else {
    out.push(missingMetric('accents-temps', 'Accents plus forts sur les temps que sur les contretemps', 0.8,
      'notes', 'pas assez de frappes sur et hors temps pour comparer'));
  }
  return out;
}

function scoreDigger(ctx: Ctx): MetricScore[] {
  const sampleNotes = allNotes(ctx, ['sample', 'chops']);
  const hasSampleTrack = tracksOf(ctx, ['sample', 'chops']).length > 0;
  if (!hasSampleTrack && !ctx.project.crew?.dig) {
    return [naMetric('sample', 'Sample diggé et retourné', 1,
      'aucun sample dans ce morceau : rôle non applicable, pas un échec')];
  }
  const out: MetricScore[] = [];
  const density = densityPerUnit(ctx, ['sample', 'chops']);
  out.push(metric('presence', 'Présence du sample (attaques par mesure/cycle)', density,
    bandScore(density, 0.5, 10, 0.8, 8), 1.2, 'notes',
    { detail: sampleNotes.length ? `${sampleNotes.length} attaques de sample` : 'piste sample présente mais muette : mesuré' }));
  const slices = new Set(sampleNotes.map((n) => n.pitch)).size;
  out.push(metric('decoupage', 'Slices/hauteurs distinctes du sample', slices,
    bandScore(slices, 2, 12, 2, 8), 0.8, 'notes', { target: [2, 12] }));
  return out;
}

function scoreArranger(ctx: Ctx): MetricScore[] {
  const p = ctx.project;
  const out: MetricScore[] = [];
  // Énergie mesurée par section : densité d'attaques (mutes respectés),
  // pas seulement l'énergie planifiée du pattern.
  const sectionDensity = p.sections.map((s) => {
    const pattern = p.patterns.find((x) => x.id === s.patternId);
    if (!pattern) return { section: s, density: 0, planned: 0 };
    const muted = new Set(s.muted);
    const unit = ctx.blueprint ? Math.max(4, pattern.cycle?.cycleSteps ?? 16) : 16;
    const attacks = new Set<string>();
    for (const t of p.tracks) {
      if (muted.has(t.id)) continue;
      for (const n of pattern.notes[t.id] ?? []) attacks.add(`${t.id}|${Math.round(n.step * 4)}`);
    }
    return {
      section: s,
      density: attacks.size / Math.max(1, pattern.length / unit),
      planned: pattern.energy ?? 0,
    };
  });
  const densities = sectionDensity.map((x) => x.density);
  const maxD = Math.max(0, ...densities);
  const minD = densities.length ? Math.min(...densities) : 0;
  const isSong = p.crew?.structure === 'song' || p.sections.length > 1;
  if (isSong && densities.length >= 3 && maxD > 0) {
    const contrast = (maxD - minD) / maxD;
    out.push(metric('arc', 'Arc d’énergie mesuré (contraste sections calmes/sommet)', contrast,
      bandScore(contrast, 0.35, 0.85, 0.4, 0.25), 1.2, 'notes par section', { target: [0.35, 0.85] }));
    const peakAt = densities.indexOf(maxD) / Math.max(1, densities.length - 1);
    out.push(metric('sommet', 'Position du sommet d’énergie dans le morceau', peakAt,
      bandScore(peakAt, 0.15, 0.85, 0.35, 0.35), 0.6, 'notes par section', { target: [0.15, 0.85] }));
  } else if (isSong) {
    out.push(metric('arc', 'Arc d’énergie mesuré (contraste sections calmes/sommet)', 0,
      bandScore(0, 0.35, 0.85, 0.4), 1.2, 'notes par section',
      { detail: 'densité effondrée ou sections insuffisantes : mesuré' }));
  } else {
    out.push(naMetric('arc', 'Arc d’énergie mesuré', 1.2, 'boucle : pas d’arc long attendu'));
  }
  // Densité absolue du sommet : un arc proportionnel sur une matière
  // effondrée reste un effondrement.
  out.push(metric('densite-sommet', 'Densité absolue de la section sommet', maxD,
    ctx.blueprint
      ? bandScore(maxD, 16, 70, 9, 50)
      : bandScore(maxD, 16, 60, 10, 45),
    1.3, 'notes par section',
    { unit: 'attaques/mesure', target: ctx.blueprint ? [12, 65] : [16, 60] }));
  // Lift : la partie sommet doit être plus dense que le couplet/break.
  const densityOfPart = (parts: string[]) => {
    const rows = sectionDensity.filter((x) => {
      const pattern = p.patterns.find((y) => y.id === x.section.patternId);
      return pattern?.part !== undefined && parts.includes(pattern.part);
    });
    return rows.length ? rows.reduce((a, x) => a + x.density, 0) / rows.length : null;
  };
  const peak = densityOfPart(['hook', 'drop']);
  const verse = densityOfPart(['verse', 'break', 'bridge']);
  if (peak !== null && verse !== null && verse > 0) {
    const lift = peak / verse - 1;
    out.push(metric('lift', 'Lift sommet vs couplet/break (densité)', lift,
      bandScore(lift, 0.05, 0.9, 0.45, 0.9), 1, 'notes par section', { target: [0.05, 0.9] }));
  } else if (isSong) {
    out.push(missingMetric('lift', 'Lift sommet vs couplet/break (densité)', 1,
      'notes par section', 'pas de couple sommet/couplet étiqueté et joué'));
  } else {
    out.push(naMetric('lift', 'Lift sommet vs couplet/break (densité)', 1, 'boucle : pas de lift attendu'));
  }
  // Transitions : part des frontières de section portant un geste (fx).
  if (p.sections.length >= 2) {
    const withFx = p.sections.filter((s) => Object.values(s.fx).some(Boolean)).length;
    const share = withFx / p.sections.length;
    out.push(metric('transitions', 'Sections avec geste de transition (impact, riser, coupure…)', share,
      bandScore(share, 0.35, 1.05, 0.4, 0.2), 0.8, 'sections', { target: [0.3, 0.9] }));
  } else {
    out.push(naMetric('transitions', 'Sections avec geste de transition', 0.8, 'une seule section'));
  }
  const review = reviewProject(p, {});
  const variation = weightedMean(ctx.uses.map(({ pattern, bars }) => {
    const part = review.parts.find((r) => r.patternId === pattern.id);
    return { value: part && part.bars >= 4 ? part.variation : null, weight: bars };
  }));
  if (variation !== null) {
    out.push(metric('mouvement', 'Mouvement interne des parties (variation du groove)', variation,
      bandScore(variation, 0.15, 0.7, 0.3, 0.32), 0.8, 'critic.reviewProject', { target: [0.15, 0.65] }));
  } else {
    out.push(missingMetric('mouvement', 'Mouvement interne des parties', 0.8,
      'critic.reviewProject', 'parties trop courtes'));
  }
  const distinctPatterns = new Set(p.sections.map((s) => s.patternId)).size;
  if (isSong) {
    out.push(metric('variete', 'Patterns distincts dans la forme', distinctPatterns,
      bandScore(distinctPatterns, 3, 8, 2, 5), 0.7, 'sections', { target: [3, 8] }));
  }
  if (ctx.blueprint) {
    const aligned = ctx.uses.filter(({ pattern }) =>
      pattern.cycle && pattern.length % Math.max(1, pattern.cycle.cycleSteps) === 0).length;
    const share = ctx.uses.length ? aligned / ctx.uses.length : 0;
    out.push(metric('cycles', 'Patterns alignés sur un nombre entier de cycles', share,
      bandScore(share, 0.99, 1.08, 0.4, 0.05), 1, 'blueprint monde (cycle)',
      { detail: `${aligned}/${ctx.uses.length} patterns alignés` }));
  }
  return out;
}

function scoreMix(ctx: Ctx): MetricScore[] {
  const a = ctx.audio;
  const src = a ? `rapport audio : ${a.source}` : 'rapport audio (mixing/analysis/listen)';
  const noReport = 'aucun rapport audio mesuré fourni : null honnête, pas déduit des réglages';
  const out: MetricScore[] = [];
  if (a?.tonalGapsDb) {
    const gaps = Object.values(a.tonalGapsDb);
    const meanAbs = gaps.reduce((x, g) => x + Math.abs(g), 0) / gaps.length;
    out.push(metric('tonal', 'Écart tonal moyen vs références du style', meanAbs,
      bandScore(meanAbs, 0, 1.6, 0.4, 2.2), 1.2, src, { unit: 'dB', target: [0, 1.6] }));
  } else {
    out.push(missingMetric('tonal', 'Écart tonal moyen vs références du style', 1.2, src, noReport));
  }
  if (a?.trackLufs && Object.keys(a.trackLufs).length >= 3) {
    const levels = Object.values(a.trackLufs).filter((v): v is number => v !== undefined);
    const spread = Math.max(...levels) - Math.min(...levels);
    out.push(metric('niveaux', 'Étalement des niveaux de pistes mesurés', spread,
      bandScore(spread, 6, 18, 5, 10), 0.9, src, { unit: 'LU', target: [6, 18] }));
  } else {
    out.push(missingMetric('niveaux', 'Étalement des niveaux de pistes mesurés', 0.9, src, noReport));
  }
  if (a?.width !== undefined) {
    out.push(metric('largeur', 'Largeur stéréo mesurée', a.width,
      bandScore(a.width, 0.025, 0.11, 0.03, 0.1), 0.8, src, { target: [0.025, 0.11] }));
  } else {
    out.push(missingMetric('largeur', 'Largeur stéréo mesurée', 0.8, src, noReport));
  }
  if (a?.lowWidth !== undefined) {
    out.push(metric('grave-mono', 'Largeur du grave mesurée (mono attendu)', a.lowWidth,
      bandScore(a.lowWidth, 0, 0.03, 0.01, 0.06), 0.8, src, { target: [0, 0.03] }));
  } else {
    out.push(missingMetric('grave-mono', 'Largeur du grave mesurée (mono attendu)', 0.8, src, noReport));
  }
  return out;
}

function scoreMaster(ctx: Ctx): MetricScore[] {
  const a = ctx.audio;
  const src = a ? `rapport audio : ${a.source}` : 'rapport audio (mixing/analysis)';
  const noReport = 'aucun rapport audio mesuré fourni : null honnête, pas déduit des réglages';
  const out: MetricScore[] = [];
  if (a?.lufs !== undefined) {
    const target = a.targetLufs ?? ctx.genre.mix.lufs;
    const gap = Math.abs(a.lufs - target);
    out.push(metric('lufs', 'Écart LUFS intégré à la cible', gap,
      bandScore(gap, 0, 1, 0.3, 3), 1.2, src,
      { unit: 'LU', detail: `${a.lufs.toFixed(1)} LUFS, cible ${target.toFixed(1)}` }));
  } else {
    out.push(missingMetric('lufs', 'Écart LUFS intégré à la cible', 1.2, src, noReport));
  }
  if (a?.truePeakDb !== undefined) {
    out.push(metric('crete', 'Crête vraie mesurée (plafond)', a.truePeakDb,
      bandScore(a.truePeakDb, -2.2, -0.8, 2.5, 0.7), 1, src,
      { unit: 'dBTP', target: [-2.2, -0.8] }));
  } else {
    out.push(missingMetric('crete', 'Crête vraie mesurée (plafond)', 1, src, noReport));
  }
  if (a?.psrDb !== undefined) {
    out.push(metric('punch', 'Punch mesuré (crête / 3 s les plus fortes)', a.psrDb,
      bandScore(a.psrDb, 6.5, 11.5, 3.5, 4), 1, src, { unit: 'dB', target: [6.5, 11.5] }));
  } else {
    out.push(missingMetric('punch', 'Punch mesuré (crête / 3 s les plus fortes)', 1, src, noReport));
  }
  if (a?.lra !== undefined) {
    out.push(metric('dynamique', 'Plage de loudness mesurée (LRA)', a.lra,
      bandScore(a.lra, 2, 9, 2, 6), 0.6, src, { unit: 'LU', target: [2, 9] }));
  } else {
    out.push(missingMetric('dynamique', 'Plage de loudness mesurée (LRA)', 0.6, src, noReport));
  }
  return out;
}

function scoreCritic(ctx: Ctx): MetricScore[] {
  const out: MetricScore[] = [];
  const review = ctx.project.crew?.review;
  if (!review || !Object.keys(review).length) {
    out.push(missingMetric('review', 'Session d’écoute du Critik conservée', 1,
      'crew.review', 'aucune review mesurée conservée avec le projet'));
    out.push(missingMetric('discrimination', 'Discrimination des scores du Critik', 1,
      'crew.review', 'aucune review mesurée conservée avec le projet'));
    return out;
  }
  const values = Object.values(review);
  out.push(metric('review', 'Critères mesurés par le Critik', values.length,
    bandScore(values.length, 2.5, 5, 1.8, 2.5), 0.8, 'crew.review', { target: [3, 6] }));
  // Un critique dont tout est à 100 ne discrimine rien : l'écart entre
  // critères et la distance au plafond sont mesurés, pas récompensés
  // aveuglément (une review basse mais plate ne gagne pas non plus).
  const spread = Math.max(...values) - Math.min(...values);
  const ceilingShare = values.filter((v) => v >= 99.5).length / values.length;
  out.push(metric('discrimination', 'Écart entre critères du Critik', spread,
    bandScore(spread, 5, 30, 5, 30), 1, 'crew.review',
    { unit: 'points', target: [4, 35], detail: `${Math.round(ceilingShare * 100)} % des critères au plafond (≥ 99,5)` }));
  const veto = ctx.project.crew?.veto;
  if (veto) {
    const recomputed = critiqueVeto(review, {
      lockExpected: ['808', 'dembow'].includes(ctx.genre.bass.style) && !ctx.blueprint,
    });
    const consistent = recomputed.active === veto.active
      || veto.outcome === 'retry-kept' || veto.outcome === 'retry-discarded';
    out.push(metric('veto', 'Verdict veto cohérent avec les scores conservés', consistent ? 1 : 0,
      bandScore(consistent ? 1 : 0, 0.99, 1.15, 0.55, 0.05), 0.8, 'crew.veto + critic.critiqueVeto',
      { detail: `issue ${veto.outcome}, actif ${veto.active}` }));
  } else {
    out.push(missingMetric('veto', 'Verdict veto cohérent avec les scores conservés', 0.8,
      'crew.veto', 'aucun verdict veto conservé'));
  }
  return out;
}

// ------------------------------------------------------------------ assemblage

function hardGates(ctx: Ctx, roles: Record<AgentId, RoleScore>): HardGate[] {
  const gates: HardGate[] = [];
  const { total, invalid } = invalidNotes(ctx);
  gates.push({
    id: 'notes-valides', label: 'Notes valides',
    passed: total > 0 ? invalid === 0 : false,
    detail: total ? `${invalid} invalide(s) sur ${total}` : 'aucune note dans les parties jouées',
  });
  const bassNotes = allNotes(ctx, ['bass']).length;
  gates.push({
    id: 'basse-presente', label: 'Basse présente',
    passed: bassNotes > 0,
    detail: bassNotes ? `${bassNotes} notes de basse` : 'aucune note de basse dans les parties jouées',
  });
  const drumNotes = allNotes(ctx, DRUM_ROLES).length;
  gates.push({
    id: 'rythme-present', label: 'Rythme présent',
    passed: drumNotes > 0,
    detail: drumNotes ? `${drumNotes} frappes` : 'aucune frappe de batterie/percussion',
  });
  const harmonyScore = roles.harmony.score;
  gates.push({
    id: 'harmonie-plancher', label: 'Harmonie au-dessus du plancher',
    passed: harmonyScore === null ? null : harmonyScore >= 35,
    detail: harmonyScore === null ? 'harmonie non mesurable' : `rôle harmonie ${harmonyScore}/100 (plancher 35)`,
  });
  if (ctx.blueprint) {
    const fid = cycleFidelity(ctx);
    gates.push({
      id: 'cycle-intact', label: 'Cycle monde intact',
      passed: fid === null ? null : fid.precision >= 0.45,
      detail: fid === null
        ? 'fidélité au cycle non mesurable'
        : `${Math.round(fid.precision * 100)} % des frappes sur les pas des couches (plancher 45 %)`,
    });
  }
  gates.push({
    id: 'clipping', label: 'Pas de clipping mesuré',
    passed: ctx.audio?.truePeakDb === undefined ? null : ctx.audio.truePeakDb <= -0.3,
    detail: ctx.audio?.truePeakDb === undefined
      ? 'crête vraie non mesurée (pas de rapport audio)'
      : `crête vraie ${ctx.audio.truePeakDb.toFixed(1)} dBTP (plafond −0,3)`,
  });
  const sectionOk = ctx.project.sections.length > 0
    && ctx.project.sections.every((s) => ctx.project.patterns.some((p) => p.id === s.patternId));
  gates.push({
    id: 'structure', label: 'Structure jouable',
    passed: sectionOk,
    detail: sectionOk ? `${ctx.project.sections.length} sections valides` : 'section orpheline ou aucune section',
  });
  return gates;
}

/**
 * Note un projet complet : score global, 12 rôles, sous-métriques,
 * couverture, hard gates, confiance et provenance. Déterministe : mêmes
 * notes + mêmes options = même ScoreCard.
 */
export function scoreProject(project: Project, opts: ScoringOptions = {}): ScoreCard {
  // Profil effectif reconstruit (sous-genre + fusion journalisés) :
  // même jugement que le tournoi, pas le genre pur A.
  const genre = opts.genre ?? effectiveGenreProfile(project);
  const world = project.crew?.worldDeep;
  const blueprint = world ? blueprintById(world.blueprintId) ?? null : null;
  const uses = patternUses(project);
  const primary = project.patterns.find((p) => p.part === 'hook' || p.part === 'drop' || p.part === 'loop')
    ?? uses[0]?.pattern ?? project.patterns[0];
  const ctx: Ctx = {
    project,
    genre,
    mood: opts.mood ?? project.mood ?? '',
    energy: clamp(opts.energy ?? project.crew?.energy ?? 0.6),
    complexity: clamp(opts.complexity ?? project.crew?.complexity ?? 0.6),
    world,
    blueprint,
    uses,
    primary,
    ear: null,
    audio: opts.audio,
    notesCounted: 0,
  };
  // L'oreille musicale n'est invoquée que si elle peut mesurer quelque
  // chose (grille + mélodie) et hors monde (jugé sur son blueprint).
  if (!blueprint && primary && (project.chords[primary.id]?.length ?? 0) > 0) {
    try {
      const fusion = project.crew?.fusion;
      ctx.ear = musicalEar(project, fusion?.genreB && !fusion.worldBlueprintId
        ? earTargetBlend(fusion.genreA, fusion.genreB, fusion.mix, ctx.mood)
        : earTarget(genre.id, ctx.mood));
    } catch {
      ctx.ear = null;
    }
  }
  ctx.notesCounted = uses.reduce((a, { pattern }) =>
    a + Object.values(pattern.notes).reduce((x, notes) => x + notes.length, 0), 0);

  // Confiance : les notes seules ne prouvent pas le son. Sans rapport
  // audio, le facteur d'évidence plafonne à 0,82 ; avec, il monte selon
  // la complétude du rapport. La taille d'échantillon joue aussi.
  const audioFields = opts.audio
    ? [opts.audio.lufs, opts.audio.truePeakDb, opts.audio.psrDb, opts.audio.width,
      opts.audio.tonalGapsDb, opts.audio.trackLufs].filter((v) => v !== undefined).length
    : 0;
  const evidenceFactor = opts.audio
    ? clamp(0.82 + 0.03 * audioFields, 0.82, 1)
    : 0.82;
  const sampleFactor = clamp(0.55 + ctx.notesCounted / 900, 0.55, 1);

  const scorers: Record<AgentId, (c: Ctx) => MetricScore[]> = {
    director: scoreDirector,
    producer: scoreProducer,
    sound: scoreSound,
    harmony: scoreHarmony,
    melody: scoreMelodyRole,
    bass: scoreBass,
    drums: scoreDrumsRole,
    digger: scoreDigger,
    arranger: scoreArranger,
    mix: scoreMix,
    master: scoreMaster,
    critic: scoreCritic,
  };
  const roleNotesText: Partial<Record<AgentId, string[]>> = {
    mix: opts.audio ? [] : ['Non noté sans rapport audio mesuré (null honnête).'],
    master: opts.audio ? [] : ['Non noté sans rapport audio mesuré (null honnête).'],
    digger: [],
  };
  const roles = {} as Record<AgentId, RoleScore>;
  for (const agent of AGENT_IDS) {
    const factor = agent === 'mix' || agent === 'master'
      ? (opts.audio ? evidenceFactor : 0)
      : evidenceFactor * sampleFactor;
    roles[agent] = buildRole(agent, scorers[agent](ctx), roleNotesText[agent] ?? [], factor);
  }

  // Global : moyenne pondérée des rôles notés. Un rôle manquant ne met pas
  // un zéro inventé dans la moyenne ; il baisse couverture et confiance,
  // et les hard gates signalent les absences dures.
  let globalSum = 0;
  let globalW = 0;
  let coverageSum = 0;
  let coverageW = 0;
  for (const agent of AGENT_IDS) {
    const role = roles[agent];
    if (role.status === 'not-applicable') continue;
    coverageSum += role.coverage * ROLE_WEIGHTS[agent];
    coverageW += ROLE_WEIGHTS[agent];
    if (role.score !== null) {
      globalSum += role.score * ROLE_WEIGHTS[agent];
      globalW += ROLE_WEIGHTS[agent];
    }
  }
  const global = globalW > 0 ? r1(globalSum / globalW) : null;
  const coverage = coverageW > 0 ? coverageSum / coverageW : 0;
  const confidence = clamp(coverage * evidenceFactor * sampleFactor);
  const gates = hardGates(ctx, roles);
  const failed = gates.filter((g) => g.passed === false);

  const lines: string[] = [
    global === null
      ? 'Score global non mesurable (aucun rôle noté).'
      : `Score global ${global}/100 — couverture ${Math.round(coverage * 100)} %, confiance ${Math.round(confidence * 100)} % (${opts.audio ? 'notes + rapport audio' : 'notes seules, mix/master à null'}).`,
    ...AGENT_IDS.map((agent) => {
      const r = roles[agent];
      return r.status === 'not-applicable'
        ? `${CREW[agent].name} (${r.label}) : non applicable ici.`
        : r.score === null
          ? `${CREW[agent].name} (${r.label}) : non mesurable (couverture ${Math.round(r.coverage * 100)} %).`
          : `${CREW[agent].name} (${r.label}) : ${r.score}/100 (couverture ${Math.round(r.coverage * 100)} %).`;
    }),
    failed.length
      ? `Hard gates en échec : ${failed.map((g) => `${g.label} (${g.detail})`).join(' ; ')}.`
      : 'Hard gates mesurables : tous passent.',
  ];

  return {
    version: SCORING_VERSION,
    global,
    roles,
    coverage: r3(coverage),
    confidence: r3(confidence),
    hardGates: gates,
    provenance: {
      evidence: opts.audio ? 'notes+audio' : 'notes',
      genreId: isGenreId(project.genre) ? project.genre : genre.id,
      worldBlueprintId: world?.blueprintId ?? null,
      mood: ctx.mood || null,
      patternsUsed: uses.length,
      notesCounted: ctx.notesCounted,
      sources: [
        'notes du projet (patterns joués, pondérés par les sections)',
        'critic.reviewProject / scoreMelody / syncopation / rhythmRepetition',
        ...(blueprint
          ? [`blueprint monde ${blueprint.id} (cycle, cents, registre, densité)`]
          : ['ear.musicalEar + earTarget', 'drums.drumReference', 'profil de genre']),
        ...(opts.audio ? [`rapport audio : ${opts.audio.source}`] : ['aucun rapport audio : mix/master/effets à null']),
      ],
    },
    lines,
  };
}
