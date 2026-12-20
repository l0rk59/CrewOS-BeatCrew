// Maestro, the producer: reads the brief, plans the beat and runs the crew
// in order (sound design, sampling, harmony, drums, bass, melody, arrangement,
// mix, mastering), then the critic. Also understands change requests in
// plain French without any connection (keywords), for the offline mode.

import type { ChordInfo, DrumType, KeySignature, Note, PartKind, Pattern, Project, ScaleName, Track } from '../core/types';
import { Rng } from '../core/random';
import { errorFr, hash32 } from '../core/util';
import { DEFAULT_FX, DEFAULT_MASTER, SYNTH_PRESETS } from '../core/presets';
import { makeSamplerTrack, newSection } from '../core/project';
import { NOTE_NAMES_FR, chordName, clamp, keyLabel, mod, transposeInterval } from '../core/theory';
import { GENRES, genreById, isGenreId, type GenreId, type GenreProfile } from './genres';
import { planFree, type FreePlan } from './music/free';
import { applySubgenre, detectSubgenre, subgenreById, type AppliedSubgenre } from './subgenres';
import { buildKit, makeBass, makeInstrument, recordedBass, recordedInstrument, recordedKit, tuneKit, type InstrumentTrack } from './music/sounds';
import { chordPart, chordRhythmFor, chooseKey, contrastProgression, generateProgression, isMinorish, padPart, tileProgression, withTurnaround } from './music/harmony';
import { generateDrums } from './music/drums';
import { generateBass } from './music/bass';
import { counterRange, fitMelody, generateCounter, generateMelody, thinMelody } from './music/melody';
import { describeSections } from './music/arrange';
import { autoMaster, measuredMix, ruleMix } from './music/mixing';
import { digRecord, flipBreak, flipRecord, type DigResult } from './music/digger';
import { feelOf, formFor, lanesOf, planDirection, type Direction, type PartPlan } from './music/direction';
import { composeSong } from './music/compose';
import { applyPerformance } from './music/performance';
import { applyRegisterCap, melodicCapFor } from './music/register';
import { critiqueVeto, reviewProject } from './music/critic';
import { scoreProject } from './music/scoring';
import { runTournament } from './music/tournament';
import { pruneDeadAndDuplicateTracks } from './music/delivery-guard';
import type { AgentId } from './types';
import { candidateFeatures, predictReward } from './taste';
import { applySignature, type SignatureProfile } from './signature';
import { expectedPocketOf, type Feel } from './music/groove';
import { yieldAndCheckAborted, type AgentContext, type Brief } from './types';
import { ensureTrainedData } from './trained-data';
import {
  applyAutoEffectsRack, defaultEffectsRackState, isParamLocked,
  type EffectsRackState,
} from '../integration/effects-rack';
import { applyWorldDeep, explicitWorldBlueprint } from './music/worldDeep';
import { applyFusionDosage, clampMix, fuseGenreProfiles, type FusionSpec } from './music/fusion';
import { generateWorldCandidate, type WorldExternalEvidence } from '../crewos/core/worldMusic';
import {
  buildExternalEvidence, chordRootFingerprint, chordRootsFromNames,
  feedbackScoreFromTasteWeights, feedbackScoreFromVerdicts,
  maxJaccardSimilarity, qcScoreFromScores,
} from '../crewos/core/externalEvidence';

export interface PromptHints {
  genre?: string;
  mood?: string;
  /** sous-genre nommé dans la demande (« cloud », « rap festif »…) */
  subgenre?: string;
  bpm?: number;
  key?: KeySignature;
  sample?: boolean;
  noBass?: boolean;
  melodyPreset?: string;
  energy?: number;
  complexity?: number;
  rolls?: number;
  /** « flamenco × trap », « raga + drill »… : fusion au curseur (mix 0,5 ou % du prompt) */
  fusion?: FusionSpec;
  /** pilotage tempo en phrase (« lent », « rapide ») : oriente le libre */
  tempo?: 'lent' | 'rapide';
}

const WORLD_WORDS: Array<[RegExp, string]> = [
  [/flamenco|compas|palmas/, 'flamenco-celtique-balkan'],
  [/raga|tala|tabla|sitar|hindoustani/, 'inde'],
  [/maqam|bayati|hijaz|oud|darbuka/, 'maghreb-levant'],
  [/gamelan|pelog|slendro/, 'gamelan'],
  [/salsa|clave|montuno/, 'latin-caraibes'],
  [/celtique|reel|jig|bodhran/, 'celtique'],
  [/balkan|aksak/, 'balkan-aksak'],
  [/cinematique|orchestral/, 'cinematique'],
];

const firstMatch = <T extends string>(words: Array<[RegExp, T]>, t: string) =>
  words.find(([re]) => re.test(t))?.[1];

/** Un côté d'une fusion écrite : genre connu ou blueprint monde, sinon rien. */
function fusionSide(word: string): { genre?: GenreId; worldBlueprintId?: string } | null {
  const w = word.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const worldBlueprintId = firstMatch(WORLD_WORDS, w);
  if (worldBlueprintId) return { worldBlueprintId };
  const genre = firstMatch(GENRE_WORDS, w);
  return genre ? { genre } : null;
}

const GENRE_WORDS: Array<[RegExp, GenreId]> = [
  [/afro.?trap/, 'afrotrap'],
  [/amapiano|log ?drum/, 'amapiano'],
  [/afro ?beat|afrobeats|afro\b/, 'afrobeats'],
  [/drill/, 'drill'],
  [/boom ?bap|old ?school|90'?s/, 'boombap'],
  [/lo.?fi|lofi/, 'lofi'],
  [/r\s*&\s*b|r'?n'?b|rnb|trap ?soul/, 'rnb'],
  [/reggaeton|dembow|latino/, 'reggaeton'],
  [/house/, 'house'],
  [/garage|ukg|2.?step/, 'ukg'],
  [/drum ?(and|&|n) ?bass|dnb|jungle/, 'dnb'],
  [/jersey/, 'jerseyclub'],
  [/phonk|memphis|drift/, 'phonk'],
  [/rage/, 'rage'],
  [/trap/, 'trap'],
];

const MOOD_WORDS: Array<[RegExp, string]> = [
  [/sombre|dark|noir|glauque|lugubre/, 'sombre'],
  [/triste|m[ée]lancol|nostalg|sad/, 'mélancolique'],
  [/[ée]nerg|hype|dansant|festif|bounce/, 'énergique'],
  [/chill|calme|d[ée]tente|relax|doux/, 'chill'],
  [/joyeu|heureu|happy|ensoleill|lumineu|gai/, 'joyeux'],
  [/[ée]pique|cin[ée]ma|film|grandiose|orchestr/, 'épique'],
  [/planant|r[êe]v|dreamy|a[ée]rien|atmosph/, 'planant'],
  [/agressi|violent|hard|[ée]nerv[ée]|brutal/, 'agressif'],
  [/romanti|love|amour|sensuel|sexy/, 'romantique'],
];

const INSTRUMENT_WORDS: Array<[RegExp, string]> = [
  [/piano [ée]lectrique|rhodes|e.?piano/, 'epiano'],
  [/piano/, 'piano'],
  [/guitar/, 'guitar'],
  [/fl[ûu]te/, 'flute'],
  [/cloche|bell/, 'bells'],
  [/corde|violon|string/, 'strings'],
  [/ch(œ|oe)ur|choir|voix/, 'choir'],
  [/orgue|organ/, 'organ'],
  [/marimba/, 'marimba'],
  [/kalimba/, 'kalimba'],
  [/bo[îi]te [àa] musique|music ?box/, 'musicbox'],
  [/supersaw/, 'supersaw'],
  [/cuivre|brass|trompette/, 'brass'],
  [/cowbell/, 'drum:cowbell'],
  [/pluck/, 'pluck'],
  [/synth|lead/, 'lead'],
];

const SOLFEGE: Record<string, number> = { do: 0, 'ré': 2, re: 2, mi: 4, fa: 5, sol: 7, la: 9, si: 11, c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

export function interpretPrompt(text: string): PromptHints {
  const t = text.toLowerCase();
  const h: PromptHints = {};
  if (!t.trim()) return h;
  h.subgenre = detectSubgenre(t);
  h.genre = firstMatch(GENRE_WORDS, t);
  h.mood = firstMatch(MOOD_WORDS, t);
  const bpm = /(\d{2,3})\s*bpm/.exec(t);
  if (bpm) h.bpm = Math.max(50, Math.min(220, parseInt(bpm[1], 10)));
  const key = /\b(do|ré|re|mi|fa|sol|la|si|[a-g])\s*(#|♯|dièse|b|♭|bémol)?\s*(mineur|majeur|minor|major|min|maj|m)\b/i.exec(text);
  if (key) {
    let root = SOLFEGE[key[1].toLowerCase()] ?? 0;
    const acc = (key[2] ?? '').toLowerCase();
    if (acc === '#' || acc === '♯' || acc === 'dièse') root += 1;
    if (acc === 'b' || acc === '♭' || acc === 'bémol') root -= 1;
    const minor = /^(mineur|minor|min|m)$/i.test(key[3]);
    h.key = { root: mod(root, 12), scale: minor ? 'minor' : 'major' };
  }
  if (/sans sample|pas de sample/.test(t)) h.sample = false;
  else if (/sample|chop|vinyle|disque|digg|flip/.test(t)) h.sample = true;
  if (/sans (808|basse)|pas de (808|basse)/.test(t)) h.noBass = true;
  h.melodyPreset = firstMatch(INSTRUMENT_WORDS, t);
  // Fusion écrite « A × B » / « A + B » : A = base, B dosé (mix = % du
  // prompt si présent, sinon moitié-moitié ; le curseur UI reste précis).
  const fusionMatch = /([a-zà-ÿ][a-zà-ÿ' -]{1,24}?)\s*(?:×|\bx\b|\+)\s*([a-zà-ÿ][a-zà-ÿ' -]{1,24})/i.exec(t);
  if (fusionMatch) {
    const sideA = fusionSide(fusionMatch[1]);
    const sideB = fusionSide(fusionMatch[2]);
    if (sideA && sideB && (sideA.genre || sideB.genre)) {
      const pct = /(\d{1,3})\s*%/.exec(t);
      const mix = pct ? clampMix(parseInt(pct[1], 10) / 100) : 0.5;
      if (sideB.worldBlueprintId) {
        h.fusion = { worldBlueprintId: sideB.worldBlueprintId, mix };
        if (sideA.genre) h.genre = sideA.genre;
      } else if (sideA.worldBlueprintId && sideB.genre) {
        // « flamenco × trap » écrit dans l'autre sens : le monde reste B,
        // le genre la base, dosage inversé pour garder le sens du %.
        h.fusion = { worldBlueprintId: sideA.worldBlueprintId, mix: clampMix(1 - mix) };
        h.genre = sideB.genre;
      } else if (sideA.genre && sideB.genre && sideA.genre !== sideB.genre) {
        h.fusion = { genreB: sideB.genre, mix };
        h.genre = sideA.genre;
      }
    }
  }
  if (/\blent|ralenti|posé|pose\b/.test(t)) h.tempo = 'lent';
  else if (/rapide|\bvite\b|speed/.test(t)) h.tempo = 'rapide';
  if (/simple|minimal|[ée]pur[ée]/.test(t)) { h.complexity = 0.2; h.energy = -0.25; }
  if (/complexe|technique|charg[ée]|riche/.test(t)) { h.complexity = 0.9; h.energy = 0.2; }
  if (/roll/.test(t)) h.rolls = 1.8;
  return h;
}

const NOUNS = ['Brume', 'Néon', 'Orage', 'Cendre', 'Velours', 'Béton', 'Comète', 'Mirage', 'Écho', 'Givre', 'Asphalte', 'Ombre', 'Vertige', 'Éclipse', 'Sirène', 'Rivière', 'Fumée', 'Satellite', 'Pluie', 'Lueur'];
const TAILS: Record<string, string[]> = {
  neutre: ['du quartier', 'en ligne droite', 'du quotidien', 'sans détour', 'de la ville'],
  sombre: ['de minuit', 'sans retour', 'du sous-sol', 'en noir', 'des bas-fonds'],
  'mélancolique': ['de novembre', 'sous la pluie', 'd’hier', 'en sourdine', 'du quai'],
  'énergique': ['en feu', 'à pleine vitesse', 'du dancefloor', 'sous tension', 'du stade'],
  chill: ['du dimanche', 'en douceur', 'du balcon', 'au ralenti', 'de la plage'],
  joyeux: ['d’été', 'en couleurs', 'du matin', 'sous le soleil', 'de fête'],
  'épique': ['des titans', 'de l’empire', 'du dernier acte', 'des sommets', 'de la légende'],
  planant: ['dans les nuages', 'en apesanteur', 'd’ailleurs', 'des étoiles', 'en suspens'],
  agressif: ['d’acier', 'sans pitié', 'du ring', 'en fusion', 'des tranchées'],
  romantique: ['de velours', 'à deux', 'de la nuit', 'au clair de lune', 'en secret'],
};

export function beatName(mood: string, rng: Rng): string {
  return `${rng.pick(NOUNS)} ${rng.pick(TAILS[mood] ?? TAILS.sombre)}`;
}

/** Ligne de scores Critik « rôle 82/100 · … » pour les journaux. */
const scoreLine = (scores: Record<string, number>) =>
  Object.entries(scores).map(([k, v]) => `${k} ${v}/100`).join(' · ');

function drumRefs(tracks: Track[]) {
  return tracks.filter((t) => t.kind === 'drum' && t.drum).map((t) => ({ id: t.id, role: t.role, type: t.drum!.type as DrumType }));
}

/** Pocket systématique attendu du style (0 = programmé droit, 1 = joué laid-back). */
function pocketExpected(feel: Feel, worldHumanizeMs?: number): number {
  if (worldHumanizeMs !== undefined) return Math.max(0.08, Math.min(0.85, worldHumanizeMs / 18));
  return expectedPocketOf(feel);
}


/**
 * Garde-fou livraison (audit 2026-12-18) : une piste morte au fader
 * le plus fort ou deux basses identiques ne se livrent plus — purge
 * avant ruleMix/mesure, production fraîche only. Partagé entre
 * mixMasterMeasured et le veto de produceBeat (inf14 : la review
 * veto doit porter sur le même projet purgé que celui mesuré).
 */
function pruneForDelivery(project: Project, ctx: AgentContext): Project {
  const pruned = pruneDeadAndDuplicateTracks(project);
  if (pruned.removed.length) {
    ctx.log('arranger', 'warn',
      `Garde-fou livraison : ${pruned.removed.map((r) => `« ${r.name} » (${r.role}, ${r.reason}, ${r.events} événement(s))`).join(', ')} retirée(s) avant le mix — pas de piste morte ni de doublon livrés.`);
  }
  return pruned.project;
}

/**
 * Ordre du pipeline (vague 2) : règles du genre → rack d'effets auto
 * (genre/blueprint, verrous de Lorenzo restaurés) → envois appris du
 * goût → mix MESURÉ → mastering MESURÉ. Le projet livré est exactement
 * celui qui a été mesuré : aucun paramètre ne change après le master
 * sans remesure. Avant, la session appliquait le rack après coup.
 */
export async function mixMasterMeasured(
  project: Project,
  genre: GenreProfile,
  ctx: AgentContext,
  opts: {
    patternId?: string;
    reference?: Brief['reference'];
    tasteFx?: { reverb?: number; delay?: number };
    signature?: SignatureProfile;
    /** production fraîche : purge pistes mortes/doublons avant mesure */
    pruneDelivery?: boolean;
  } = {},
): Promise<{ project: Project; mixLines: string[]; masterLines: string[]; lufs?: number; target?: number }> {
  const rack: EffectsRackState = ctx.effectsRack ?? defaultEffectsRackState();
  const delivered = opts.pruneDelivery ? pruneForDelivery(project, ctx) : project;
  let p = ruleMix(delivered, genre);
  const rackResult = applyAutoEffectsRack(p, rack);
  p = rackResult.project;
  if (rackResult.mode === 'auto') {
    ctx.log('mix', 'done',
      // Préfixe canonique « Effets réglés automatiquement » : c'est celui
      // que lisent la checklist AgentsView et l'e2e cœur. L'ancienne
      // formulation « Effets auto des agents » (vague 2) rendait l'étape
      // invisible après génération — run #23, effectsLogged faux alors
      // que le rack était bien appliqué et journalisé.
      `Effets réglés automatiquement par les agents (${rackResult.applied} réglage(s) piste(s) + retours reverb/delay${rackResult.skipped ? `, ${rackResult.skipped} ignoré(s) par verrou/bypass` : ''}), avant mix/mastering mesurés. Touche-les en manuel dans Mix quand tu veux : tes verrous ne seront jamais écrasés.`,
      rackResult.explanations.join('\n'));
  } else {
    ctx.log('mix', 'info',
      rackResult.explanations[0] ?? 'Effets non modifiés automatiquement.',
      rackResult.explanations.join('\n'));
  }
  // Envois appris des verrous manuels de Lorenzo : les parties mélodiques
  // tendent à mi-chemin vers ses valeurs (jamais kick/basse, jamais un
  // paramètre verrouillé, jamais un écrasement sec) — avant la mesure.
  const tasteFx = opts.tasteFx;
  if (tasteFx && (tasteFx.reverb !== undefined || tasteFx.delay !== undefined)) {
    const melodic = new Set(['melody', 'chords', 'counter', 'pad', 'arp', 'chops']);
    p = {
      ...p,
      tracks: p.tracks.map((t) => {
        if (!melodic.has(t.role)) return t;
        const mixer = { ...t.mixer };
        if (tasteFx.reverb !== undefined && !isParamLocked(rack, t, 'reverb', p)) {
          mixer.reverb = Math.round((mixer.reverb + tasteFx.reverb) / 2 * 1000) / 1000;
        }
        if (tasteFx.delay !== undefined && !isParamLocked(rack, t, 'delay', p)) {
          mixer.delay = Math.round((mixer.delay + tasteFx.delay) / 2 * 1000) / 1000;
        }
        return { ...t, mixer };
      }),
    };
    ctx.log('mix', 'info', `Envois tendus vers tes verrous manuels sur ce style (${[
      tasteFx.reverb !== undefined ? `reverb ≈ ${Math.round(tasteFx.reverb * 100)} %` : '',
      tasteFx.delay !== undefined ? `delay ≈ ${Math.round(tasteFx.delay * 100)} %` : '',
    ].filter(Boolean).join(', ')}) : appris de tes réglages verrouillés, à mi-chemin du mix auto, verrous exacts intacts.`);
  }
  // Signature sonore personnelle (point 2) : dosée par Lorenzo,
  // appliquée par les agents AVANT la mesure, verrous manuels épargnés.
  const signature = opts.signature ?? ctx.signature;
  if (signature?.enabled) {
    const signed = applySignature(p, signature);
    p = signed.project;
    if (signed.lines.length) ctx.log('mix', 'info', signed.lines[0]);
  }
  const lockedOf = (track: Track): ReadonlySet<string> => {
    const locked = new Set<string>(track.mixer.lockedFxParams ?? []);
    for (const param of ['volume', 'lowCut', 'eqLow', 'eqHigh', 'highCut', 'pan', 'width']) {
      if (isParamLocked(rack, track, param, p)) locked.add(param);
    }
    return locked;
  };
  const mixed = await measuredMix(p, genre, ctx, opts.patternId, opts.reference, lockedOf);
  p = mixed.project;
  await yieldAndCheckAborted(ctx.signal);
  ctx.log('master', 'start', 'Mastering…');
  const mastered = await autoMaster(p, genre, ctx, opts.reference, lockedOf);
  return {
    project: mastered.project,
    mixLines: ['EQ, panoramique, envois et sidechain réglés pour le style.', ...mixed.lines],
    masterLines: mastered.lines,
    lufs: mastered.lufs,
    target: mastered.target,
  };
}

/**
 * Palo flamenco automatique : le compás est le même, le palo change
 * tempo et position de guitare. Un pas moteur = double-croche, un
 * temps du compás = 2 pas : bpm moteur 52 ≈ 104 temps/min (soleá
 * lente et grave, por arriba en mi), 105 ≈ 210 (bulerías de fiesta,
 * por medio en la). Sans indice, soleá por bulerías intermédiaire.
 * Retourne null hors flamenco (tempo monde = milieu du blueprint).
 */
export function flamencoPalo(prompt: string, mood: string): { palo: string; bpm: number; root: number } {
  const t = `${prompt} ${mood}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (/buleria|alegria|fiesta|rapide|energique|joyeux|fete/.test(t)) {
    return { palo: 'bulerías', bpm: 105, root: 9 };
  }
  if (/solea|sombre|lent|grave|jondo|nuit|melancolique|triste/.test(t)) {
    return { palo: 'soleá', bpm: 52, root: 4 };
  }
  return { palo: 'soleá por bulerías', bpm: 75, root: 4 };
}

export async function produceBeat(rawBrief: Brief, ctx: AgentContext): Promise<Project> {
  // Brief incomplet (appelant interne, import, ancienne sauvegarde) :
  // défauts explicites plutôt qu'un crash opaque dans un tirage pondéré.
  const brief: Brief = {
    ...rawBrief,
    genre: rawBrief.genre || '',
    mood: rawBrief.mood || '',
    structure: rawBrief.structure === 'loop' ? 'loop' : 'song',
    sampling: rawBrief.sampling === 'on' || rawBrief.sampling === 'off' ? rawBrief.sampling : 'auto',
    complexity: Number.isFinite(rawBrief.complexity) ? clamp(rawBrief.complexity) : 0.55,
    energy: Number.isFinite(rawBrief.energy) ? clamp(rawBrief.energy) : 0.6,
  };
  // les modèles entraînés (grooves, progressions, références) sont un chunk
  // séparé, chargé au premier beat ; aucun tirage n'est consommé ici, donc
  // la même graine donne toujours le même beat
  await ensureTrainedData();
  const seed = brief.seed ?? Math.floor(Math.random() * 1e9);
  const rng = new Rng(seed);
  const hints = interpretPrompt(brief.prompt ?? '');
  // LIBRE PAR DÉFAUT : sans pilotage explicite (genre/sous-genre/
  // fusion/blueprint nommés ou réglés, verrou de Lorenzo), les agents
  // mélangent leurs grammaires internes par graine — aucun genre
  // imposé, aucune étiquette obligatoire. Une humeur ou un tempo dit
  // en phrase (« sombre et lent », « festif ») oriente le mélange ;
  // un genre nommé dans la phrase ou un verrou le remplace toujours.
  const explicit = [brief.styleLocked, brief.subgenre, brief.fusion,
    brief.worldBlueprintId, brief.worldDeep, hints.genre, hints.subgenre,
    hints.fusion].some(Boolean) || !!explicitWorldBlueprint(brief.prompt, {});
  const freePlan: FreePlan | null = !explicit && (brief.free || !isGenreId(brief.genre))
    ? planFree(seed, {
        mood: hints.mood ?? (brief.mood || undefined), tempo: hints.tempo,
        energy: brief.energy, complexity: brief.complexity, taste: brief.taste?.free,
      })
    : null;
  if (freePlan) {
    Object.assign(brief, {
      genre: freePlan.anchorGenre, mood: freePlan.mood,
      energy: freePlan.energy, complexity: freePlan.complexity,
      subgenre: freePlan.subgenre, subgenreIntensity: freePlan.subgenreIntensity,
      fusion: freePlan.fusion, worldBlueprintId: freePlan.worldBlueprintId,
      worldDeep: !!freePlan.worldBlueprintId,
    });
  } else if (!isGenreId(brief.genre)) {
    // Brief explicite incomplet : repli historique, jamais un crash.
    brief.genre = hints.genre ?? subgenreById(brief.subgenre)?.genre ?? 'trap';
  }
  const fusion: FusionSpec | undefined = brief.fusion ?? hints.fusion;
  const fusionMix = fusion ? clampMix(fusion.mix) : 0;
  const worldBp = explicitWorldBlueprint(brief.prompt, {
    worldBlueprintId: fusion?.worldBlueprintId ?? brief.worldBlueprintId,
    worldDeep: brief.worldDeep,
  });
  const palo = worldBp?.id === 'flamenco-celtique-balkan'
    ? flamencoPalo(brief.prompt ?? '', brief.mood) : null;
  const withWorldTempo = (p: Project): Project => ({
    ...p,
    ...(!brief.bpm && !hints.bpm && worldBp
      ? {
          // Fusion monde×genre : le tempo glisse du genre vers le
          // blueprint au dosage (flamenco×trap à 70 % monde ≈ palo).
          bpm: Math.round((fusion?.worldBlueprintId
            ? p.bpm + ((palo?.bpm ?? (worldBp.bpm[0] + worldBp.bpm[1]) / 2) - p.bpm) * fusionMix
            : palo?.bpm ?? (worldBp.bpm[0] + worldBp.bpm[1]) / 2)
            * (1 + (freePlan?.tempoBias ?? 0) * 0.1)),
        }
      : {}),
    ...(palo ? { key: { ...p.key, root: palo.root } } : {}),
  });
  // Sous-genre réglé par Lorenzo (ou nommé dans la demande) : sa
  // grammaire s'applique au genre de base et tous les agents la suivent.
  // Verrouillé = le brief prime sur le prompt ; sinon un genre nommé
  // dans le prompt qui contredit le sous-genre du brief le remplace.
  const locked = !!brief.styleLocked;
  let sub = subgenreById(brief.subgenre);
  let subSource: 'utilisateur' | 'prompt' | 'automatique' = freePlan ? 'automatique' : 'utilisateur';
  if (!locked && hints.subgenre && hints.subgenre !== brief.subgenre) {
    if (!sub || sub.id.endsWith('-neutre')) { sub = subgenreById(hints.subgenre); subSource = 'prompt'; }
  }
  if (!locked && sub && hints.genre && hints.genre !== sub.genre && !hints.subgenre) sub = undefined;
  const applied: AppliedSubgenre | null = sub
    ? applySubgenre(genreById(sub.genre), sub, brief.subgenreIntensity ?? 0.7)
    : null;
  const baseGenre = applied?.profile ?? genreById(fusion ? brief.genre : locked ? brief.genre : hints.genre ?? brief.genre);
  const genre = fusion?.genreB && !fusion.worldBlueprintId
    ? fuseGenreProfiles(baseGenre, genreById(fusion.genreB), fusionMix)
    : baseGenre;
  const mood = locked
    ? (brief.mood || sub?.mood || defaultMood(genre, rng))
    : hints.mood ?? (brief.mood || sub?.mood || defaultMood(genre, rng));
  // Penchants appris des retouches de Lorenzo sur ce style (« plus
  // simple », « plus calme »…) : décalage borné, jamais un brief écrasé.
  const energy = clamp(brief.energy + (applied?.energyOffset ?? 0) + (hints.energy ?? 0) + (brief.taste?.energyLean ?? 0)
    + (brief.taste?.explore?.energyOffset ?? 0));
  const complexity = clamp((hints.complexity ?? brief.complexity) + (applied?.complexityOffset ?? 0) + (brief.taste?.complexityLean ?? 0)
    + (brief.taste?.explore?.complexityOffset ?? 0));
  const log = ctx.log;
  const full = brief.structure === 'song';

  const promptSuffix = brief.prompt ? ` — « ${brief.prompt.slice(0, 140)} »` : '';
  log('producer', 'start',
    (freePlan
      ? `Musique libre : ${freePlan.label.slice(8)}`
      : `Brief reçu : ${applied ? `${applied.subgenre.label} (sous-genre ${subSource === 'prompt' ? 'nommé dans ta demande' : 'réglé par toi'}, intensité ${Math.round(applied.intensity * 100)} %${locked ? ', verrouillé' : ''})` : genre.name}, ambiance ${mood}`)
    + `${promptSuffix}. Je réunis l’équipe.`,
    freePlan
      ? freePlan.detail
      : applied ? `Grammaire du sous-genre appliquée au ${genre.name} de base : ${applied.summary.join(' · ') || 'équilibre de base'}. Batterie, basse, harmonie, mélodie et mix la suivent.` : undefined);
  // En libre, le détail est déjà journalisé sans étiquette de genre
  // en titre : pas de second message « fusion ».
  if (!freePlan && fusion?.genreB && !fusion.worldBlueprintId) {
    log('director', 'info', `Fusion au curseur : ${Math.round((1 - fusionMix) * 100)} % ${baseGenre.name} / ${Math.round(fusionMix * 100)} % ${genreById(fusion.genreB).name} — profil interpolé, pipeline mesuré.`);
  } else if (!freePlan && fusion?.worldBlueprintId && worldBp) {
    log('director', 'info', `Fusion au curseur : ${Math.round(fusionMix * 100)} % ${worldBp.name} / ${Math.round((1 - fusionMix) * 100)} % ${baseGenre.name} — système monde dominant, kit/basse ${baseGenre.name} dosés dessous.`);
  }

  // sampling is decided first: a melodic sample changes the whole direction
  const canSample = !!ctx.render;
  const wantSample = brief.sampling === 'on' || hints.sample === true || (brief.sampling === 'auto' && hints.sample !== false && rng.chance(genre.sampling));
  const useSample = wantSample && canSample;
  if (wantSample && !canSample) log('producer', 'warn', 'Pas de moteur audio : beat sans sample.');
  const digStyle = useSample ? (hints.sample && /break|batterie/.test((brief.prompt ?? '').toLowerCase()) ? 'break' as const : rng.pick(genre.digStyles)) : null;
  const melodicSample = !!digStyle && digStyle !== 'break';

  // 0. art direction
  log('director', 'start', 'Direction artistique…');
  const dir = planDirection(genre, mood, rng, {
    energy, complexity, structure: brief.structure, melodyPreset: hints.melodyPreset, melodicSample,
    taste: brief.taste, referenceProfile: brief.reference?.profile,
    laneName: applied && applied.intensity >= 0.2 ? applied.subgenre.lane : undefined,
    harmonicRhythm: applied && applied.intensity >= 0.35 ? applied.subgenre.grammar.harmonicRhythm : undefined,
  });
  // Univers monde validés (maqâm/raga/flamenco…) : les priors Groove MIDI
  // ne touchent pas à leurs cycles, la batterie du blueprint prime.
  if (worldBp) dir.feel.priors = 0;
  if (brief.taste && (Object.keys(brief.taste.lanes).length || Object.keys(brief.taste.presets).length)) {
    log('director', 'info', 'Je tiens compte de tes avis précédents.');
  }
  if (brief.taste?.explore) {
    log('director', 'info', `Exploration goût légère : ${brief.taste.explore.reason} (décalage borné).`);
  }
  if (brief.taste?.energyLean || brief.taste?.complexityLean) {
    const bits = [
      brief.taste.complexityLean ? `complexité ${brief.taste.complexityLean > 0 ? '+' : ''}${Math.round(brief.taste.complexityLean * 100)} %` : '',
      brief.taste.energyLean ? `énergie ${brief.taste.energyLean > 0 ? '+' : ''}${Math.round(brief.taste.energyLean * 100)} %` : '',
    ].filter(Boolean).join(', ');
    log('director', 'info', `${freePlan ? 'Tes verdicts garder/jeter penchent' : 'Tes retouches précédentes penchent'} ce beat : ${bits}.`);
  }
  // a reference track lends its tempo, key, swing and mix colour; nothing of it is copied
  const ref = brief.reference?.profile;
  const taken: string[] = [];
  let bpm = brief.bpm ?? hints.bpm;
  if (!bpm && ref && ref.bpmConfidence >= 0.08) {
    taken.push('le tempo');
    // its tempo, or the half / double that sits in the style
    const mid = (genre.bpm[0] + genre.bpm[1]) / 2;
    bpm = Math.round([ref.bpm / 2, ref.bpm, ref.bpm * 2].reduce((b, x) => (Math.abs(Math.log2(x / mid)) < Math.abs(Math.log2(b / mid)) ? x : b), ref.bpm));
  }
  if (!bpm) {
    const [lo, hi] = genre.bpm;
    const moodShift = mood === 'chill' || mood === 'planant' || mood === 'mélancolique' ? -0.15 : mood === 'énergique' || mood === 'agressif' ? 0.15 : 0;
    bpm = Math.round(lo + (hi - lo) * clamp(0.5 + (energy - 0.5) * 0.6 + moodShift + (dir.lane.tempo ?? 0) * 0.3 + (applied?.tempoBias ?? 0) * 0.45 + (freePlan?.tempoBias ?? 0) * 0.35 + rng.float(-0.2, 0.2)));
    // the tempo of the beats the user liked pulls halfway
    if (brief.taste?.bpm) bpm = Math.round(Math.max(lo, Math.min(hi, (bpm + brief.taste.bpm) / 2)));
  }
  const rolledSwing = Math.round(rng.float(genre.swing[0], genre.swing[1]));
  const refSwing = ref && ref.gridFit >= 0.5 ? (dir.feel.swingUnit === 2 ? ref.swing8 : ref.swing16) : undefined;
  if (refSwing !== undefined) taken.push('le swing');
  // Swing appris en A/B aveugle : décalage borné ±3, la référence prime.
  const swing = refSwing !== undefined ? Math.round(Math.max(50, Math.min(68, refSwing)))
    : Math.round(Math.max(50, Math.min(75, rolledSwing + (brief.taste?.swingLean ?? 0))));
  let keyWish = brief.key ?? hints.key;
  if (!keyWish && ref && ref.key.confidence >= 0.25) {
    // the reference's tonic and mode, in the scale of that mode the style prefers
    const scales = genre.scales.filter(([sc]) => isMinorish(sc) === ref.key.minor).sort((a, b) => b[1] - a[1]);
    keyWish = { root: ref.key.root, scale: scales[0]?.[0] ?? (ref.key.minor ? 'minor' : 'major') };
    taken.push('la tonalité');
  }
  const key = chooseKey(genre, mood, rng, keyWish,
    applied && applied.intensity >= 0.2 ? applied.subgenre.grammar.scaleFamily : undefined,
    freePlan && brief.taste?.free?.scales
      ? { scores: brief.taste.free.scales, seen: brief.taste.free.seenScales } : undefined);
  if (ref && brief.reference) {
    const keyName = ref.key.confidence >= 0.25 ? `${NOTE_NAMES_FR[ref.key.root]} ${ref.key.minor ? 'mineur' : 'majeur'}` : 'tonalité incertaine';
    log(
      'director',
      'info',
      `Morceau de référence « ${brief.reference.name} » : ${ref.bpm} BPM, ${keyName}, swing ${Math.max(ref.swing8, ref.swing16)} %, ${ref.loudness.lufs} LUFS, punch ${ref.loudness.psrDb} dB, largeur ${(ref.stereo.width * 100).toFixed(1)} %. J’en prends ${[...taken, 'la structure et l’énergie (respiration mesurée, longueurs arrondies)', 'la couleur du mix'].join(', ')} ; aucune note, aucun accord, aucune batterie ni aucun son n’en est copié.`,
    );
  }
  log('director', 'done', dir.art.notes[0], [...dir.art.notes.slice(1), '', 'Plan du morceau :', ...dir.art.plan.map((l) => `· ${l}`)].join('\n'));
  log('producer', 'info', `Plan : ${bpm} BPM, swing ${swing} %${dir.feel.swingUnit === 2 && swing > 51 ? ' (sur les croches)' : ''}, ${keyLabel(key)}, ${full ? `morceau de ${dir.form.sections.reduce((a, x) => a + x.bars, 0)} mesures en ${dir.form.sections.length} sections` : 'boucle de 8 mesures'}${useSample ? ', construit autour d’un sample' : ''}. Contrôle qualité par partie.`);

  await yieldAndCheckAborted(ctx.signal);

  // 1. sound design, from the palette
  log('sound', 'start', `Je monte la palette : ${Object.values(dir.palette).filter(Boolean).join(', ') || 'batterie et basse'}…`);
  const kit = buildKit(genre, mood, rng, { toms: dir.feel.realFills >= 0.4 });
  const tunedCount = tuneKit(kit, key);
  const tracks: Track[] = [...kit];
  let bass: Track | null = null;
  if (!hints.noBass) {
    bass = makeBass(genre, mood, rng);
    tracks.push(bass);
  }
  const chordsInst = dir.palette.chords && !melodicSample ? makeInstrument('chords', dir.palette.chords, mood, rng, ctx.samples) : undefined;
  const melodyInst = dir.palette.melody && (!melodicSample || rng.chance(0.4)) ? makeInstrument('melody', dir.palette.melody, mood, rng, ctx.samples) : undefined;
  const counterInst = dir.palette.counter ? makeInstrument('counter', dir.palette.counter, mood, rng, ctx.samples) : undefined;
  // a second instrument doubles the hook an octave away (bells over a piano, a piano under bells)
  // the production layers draw from their own dice, so adding them changes nothing else in the beat
  const layers = new Rng((seed ^ 0x9e3779b9) >>> 0);
  // doublure 25 % (avant 60 %) : un lift occasionnel, pas un réflexe cartoon
  const doubleInst = melodyInst && melodyInst.track.kind === 'synth' && DOUBLE_STYLES.has(genre.id) && layers.chance(0.25) ? makeDouble(melodyInst, mood, layers, ctx, genre.id) : undefined;
  // a quiet atmosphere pad under the beat (when the chords are not already a pad)
  const ambienceInst = chordsInst && !['pad', 'darkpad', 'glasspad', 'strings', 'choir', 'choiroo'].includes(dir.palette.chords ?? '') && layers.chance(0.55) ? makeAmbience(mood, layers, ctx) : undefined;
  if (counterInst) counterInst.track.name = `Contre-chant (${counterInst.track.name.toLowerCase()})`;
  // recorded instruments and kits from the user's banks, where a recording beats synthesis
  const kitName = recordedKit(kit, genre.id, ctx.banks);
  const recorded = [
    recordedBass(bass, ctx.banks, rng),
    recordedInstrument(chordsInst, dir.palette.chords, ctx.banks, rng),
    recordedInstrument(melodyInst, dir.palette.melody, ctx.banks, rng),
    recordedInstrument(counterInst, dir.palette.counter, ctx.banks, rng),
  ].filter((x): x is string => !!x);
  if (kitName || recorded.length) {
    log('sound', 'info', `Je prends dans tes banques de sons : ${[kitName ? `le kit « ${kitName} » pour la batterie acoustique` : '', ...recorded.map((r) => `« ${r} »`)].filter(Boolean).join(', ')}. Instruments enregistrés, nuances par note.`);
  }
  log('sound', 'done', `Kit prêt : ${kit.map((t) => t.name).join(', ')}${bass ? ` + ${bass.name}` : ''}.${tunedCount ? ` ${tunedCount} sons accordés en ${keyLabel(key)}.` : ''} Variantes à chaque coup.`);
  await yieldAndCheckAborted(ctx.signal);

  // 2. sampling
  let dig: DigResult | undefined;
  let chops: { track: Track; notes: Note[]; bars: number } | undefined;
  let sampleChords: ChordInfo[] | null = null;
  if (digStyle) {
    const shift = genre.id === 'boombap' && digStyle !== 'break' && rng.chance(0.5) ? rng.pick([3, 4, 5]) : 0;
    log('digger', 'start', `Je pars digger un disque ${digStyle === 'break' ? 'de batterie' : digStyle}${shift ? ` que je vais accélérer de ${shift} demi-tons (soul accélérée)` : ''}…`);
    try {
      dig = await digRecord({ style: digStyle, bpm, key, shift }, rng, ctx);
      const track = makeSamplerTrack(dig.sampleId, {
        name: digStyle === 'break' ? 'Break (chops)' : 'Sample (chops)',
        role: 'chops',
        sampler: { mode: 'slices', slices: dig.slices, pitch: dig.shift, choke: true, attack: 0.003, release: 0.02, sampleBpm: dig.bpm },
      });
      tracks.push(track);
      const provenance = 'Provenance : disque synthétisé localement par l’équipe (aucun enregistrement externe, aucun droit tiers) — libre d’usage, rien à déclarer.';
      if (digStyle === 'break') {
        const f = flipBreak(dig, 4, genre, rng);
        chops = { track, notes: f.notes, bars: 4 };
        log('digger', 'done', f.report, provenance);
      } else {
        const f = flipRecord(dig, 4, rng);
        chops = { track, notes: f.notes, bars: 4 };
        sampleChords = f.chords;
        log('digger', 'done', f.report, provenance);
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      log('digger', 'warn', `Le disque n’a pas pu être pressé (${errorFr(e)}). On continue sans sample.`);
    }
  }
  if (!digStyle) {
    log('digger', 'info', brief.sampling === 'off' || hints.sample === false
      ? 'Sampling désactivé : tout est composé et synthétisé sur l’appareil.'
      : wantSample && !canSample
        ? 'Sampling demandé sans moteur audio : pas de sample inventé.'
        : 'Pas de sample sur ce beat : la direction tient sans.');
  }
  await yieldAndCheckAborted(ctx.signal);
  for (const inst of [chordsInst, melodyInst, counterInst, doubleInst, ambienceInst]) if (inst) tracks.push(inst.track);

  // 3. composition, part by part, with quality gates
  log('arranger', 'start', full ? 'Je découpe le morceau en parties (entrée, montée, refrain, respiration).' : 'Boucle de 8 mesures : phrase, réponse, fill.');
  await yieldAndCheckAborted(ctx.signal);
  const rolls = (hints.rolls ?? 1) * (0.6 + energy * 0.8) * (applied?.rollsMultiplier ?? 1);
  const kick = tracks.find((t) => t.role === 'kick');
  const composed = composeSong({
    genre, dir, key, energy, complexity, rolls, log, rng: rng.fork(),
    sampleChords,
    mood,
    keyLocked: !!keyWish?.scale,
    avoid: brief.recentProgressions,
    tracks: { drums: drumRefs(tracks), kick, bass: bass ?? undefined, chords: chordsInst, melody: melodyInst, counter: counterInst, double: doubleInst, ambience: ambienceInst, chops },
  });
  for (const pt of composed.patterns) for (const t of tracks) pt.notes[t.id] = pt.notes[t.id] ?? [];
  await yieldAndCheckAborted(ctx.signal);
  log('arranger', 'done', full
    ? describeSections(composed.sections, bpm)
    : `Boucle de ${Math.round(composed.patterns[0].length / 16)} mesures tenue : phrase, réponse et fill de relance sont en place.`);
  log('producer', 'info', `Contrôles qualité passés sur ${composed.patterns.length} parties.`, composed.gates.join('\n'));

  const now = Date.now();
  let project: Project = {
    version: 1,
    id: `prj_${seed.toString(36)}`,
    name: brief.name || beatName(mood, rng),
    bpm,
    swing,
    ...(dir.feel.swingUnit === 2 ? { swingUnit: 2 as const } : {}),
    // the scale the harmony sings in (the key's root never changes)
    key: composed.key,
    genre: genre.id,
    mood,
    tracks,
    patterns: composed.patterns,
    sections: composed.sections,
    master: { ...DEFAULT_MASTER },
    fx: { ...DEFAULT_FX },
    chords: composed.chords,
    crew: {
      energy,
      complexity,
      seed,
      structure: brief.structure,
      dig: dig ? { sampleId: dig.sampleId, style: dig.style, bpm: dig.bpm, shift: dig.shift } : undefined,
      vision: dir.art,
      ...(brief.reference ? { reference: brief.reference } : {}),
      free: freePlan
        ? { sources: freePlan.sources, label: freePlan.label, mood: freePlan.mood }
        : undefined,
      ...(applied ? {
        subgenre: {
          id: applied.subgenre.id, family: applied.subgenre.family, label: applied.subgenre.label,
          intensity: applied.intensity, locked, source: subSource, grammar: applied.summary,
        },
      } : {}),
      ...(composed.numerals ? { progression: composed.numerals } : {}),
      ...(fusion ? {
        fusion: {
          genreA: baseGenre.id,
          ...(fusion.genreB && !fusion.worldBlueprintId ? { genreB: fusion.genreB } : {}),
          ...(fusion.worldBlueprintId ? { worldBlueprintId: fusion.worldBlueprintId, worldName: worldBp?.name } : {}),
          mix: fusionMix,
        },
      } : {}),
      ...(composed.ear ? { ear: { valence: composed.ear.valence, target: composed.ear.target.valence, tension: composed.ear.tension, color: composed.ear.color } } : {}),
    },
    createdAt: now,
    updatedAt: now,
  };

  // 3bis. musique du monde profonde : microtons/cycles dans les notes réelles
  const preWorldProject = project;
  // Évidence feedback réelle : verdicts enregistrés du style, sinon poids
  // de goût appris. Rien d'enregistré = aucune évidence fabriquée.
  const feedbackEvidence = ((): { score: number; source: string } | undefined => {
    if (brief.feedback) {
      const total = brief.feedback.likes + brief.feedback.dislikes;
      const score = feedbackScoreFromVerdicts(brief.feedback.likes, total);
      if (score !== undefined) {
        return { score, source: `${total} avis enregistré(s) sur ce style (${brief.feedback.likes} « J'aime », ${brief.feedback.dislikes} « Pas pour moi »)` };
      }
    }
    if (brief.taste) {
      const score = feedbackScoreFromTasteWeights([
        ...Object.values(brief.taste.lanes), ...Object.values(brief.taste.presets),
      ]);
      if (score !== undefined) return { score, source: 'poids de goût appris des avis précédents sur ce style' };
    }
    return undefined;
  })();
  const generationEvidence: WorldExternalEvidence = buildExternalEvidence(
    feedbackEvidence ? { feedback: feedbackEvidence } : {},
  );
  let worldSeed = `produceBeat|${seed}`;
  // Monde (+ dosage fusion éventuel) en un seul endroit : prise initiale,
  // variantes du tournoi et relance veto passent par le même chemin, donc
  // la fusion dosée est identique partout (déterministe par graine).
  const worldProject = (seedKey: string): { project: Project; deep: ReturnType<typeof applyWorldDeep>; dosageMessage?: string } => {
    const base = withWorldTempo(preWorldProject);
    const deep = applyWorldDeep(base, worldBp!, {
      seed: seedKey, energy, externalEvidence: generationEvidence,
    });
    if (!fusion?.worldBlueprintId) return { project: deep.project, deep };
    const dosed = applyFusionDosage(base, deep.project, fusionMix, seedKey, {
      genreName: baseGenre.name, worldName: worldBp!.name,
    });
    const p = dosed.project;
    return {
      deep,
      dosageMessage: dosed.report.message,
      project: {
        ...p,
        crew: p.crew ? {
          ...p.crew,
          fusion: {
            genreA: baseGenre.id,
            worldBlueprintId: fusion.worldBlueprintId,
            worldName: worldBp!.name,
            mix: fusionMix,
            injectedNotes: dosed.report.injectedNotes,
          },
        } : p.crew,
      },
    };
  };
  if (worldBp) {
    const { project: worldMade, deep, dosageMessage } = worldProject(worldSeed);
    project = worldMade;
    if (dosageMessage) log('harmony', 'info', dosageMessage);
    log(
      'harmony',
      'done',
      `Système monde profond « ${worldBp.name} » propagé dans le projet : ${worldBp.scale.name} (${worldBp.scale.cents.join('/')} cents), cycle ${worldBp.rhythm.name}, forme du blueprint (${project.sections.map((x) => x.name).join(' → ')}), ${deep.microtonalNotes} notes microtonales, instruments internes ${deep.instruments.map((a) => `${a.role}=${a.preset}`).join(', ')}${deep.silencedTracks.length ? `, pistes incompatibles retirées : ${deep.silencedTracks.join(', ')}` : ''}.`,
      [...deep.candidate.explanations, ...deep.candidate.risks].join('\n'),
    );
  }

  // 3ter. tournoi/itération automatique bornée au stade NOTES (vague 3) :
  // candidats par graines filles déterministes, ScoreCard, réparation
  // ciblée du rôle le plus faible, arrêt seuil/plateau/budget/rounds,
  // variante Pareto conservée pour A/B. Zéro geste de Lorenzo,
  // annulable entre candidats, un seul mix/master mesuré ensuite :
  // celui du gagnant. Les verrous de Lorenzo (rack) s'appliquent après,
  // dans le pipeline mesuré, inchangés.
  const lockExpected = ['808', 'dembow'].includes(genre.bass.style) && !worldBp;
  if (brief.tournament !== false) {
    const childRng = (seedKey: string) => new Rng(hash32(seedKey) || 1);
    const worldVariant = (seedKey: string): Project => worldProject(seedKey).project;
    const repairArrangement = (p: Project, rng: Rng): Project => ({
      ...p,
      patterns: p.patterns.map((pt) => {
        const calm = ['verse', 'break', 'bridge', 'intro', 'outro'].includes(pt.part ?? '');
        if (!calm) return pt;
        // Creux allégés : les couches légères respirent, le sommet lift.
        const notes = { ...pt.notes };
        for (const t of p.tracks) {
          if (!['hat', 'openhat', 'perc', 'counter', 'arp'].includes(t.role)) continue;
          notes[t.id] = (notes[t.id] ?? []).filter((n) => rng.chance(0.62) || n.vel >= 0.85);
        }
        return { ...pt, notes };
      }),
    });
    const repairSound = (p: Project): Project => {
      const melodic = p.tracks.filter((t) => ['melody', 'counter', 'chords', 'pad', 'arp'].includes(t.role));
      const pans = [-0.32, 0.28, -0.14, 0.38, -0.42];
      const panOf = new Map(melodic.map((t, i) => [t.id, pans[i % pans.length]]));
      const meanPitch = (role: string) => {
        const track = p.tracks.find((t) => t.role === role);
        const ns = track ? p.patterns.flatMap((pt) => pt.notes[track.id] ?? []) : [];
        return ns.length ? ns.reduce((a, n) => a + n.pitch, 0) / ns.length : null;
      };
      const melMean = meanPitch('melody');
      const counterMean = meanPitch('counter');
      const counterDown = melMean !== null && counterMean !== null && Math.abs(melMean - counterMean) < 6;
      const counterId = p.tracks.find((t) => t.role === 'counter')?.id;
      return {
        ...p,
        tracks: p.tracks.map((t) => panOf.has(t.id)
          ? { ...t, mixer: { ...t.mixer, pan: panOf.get(t.id)! } } : t),
        patterns: counterDown && counterId
          ? p.patterns.map((pt) => ({
              ...pt,
              notes: {
                ...pt.notes,
                [counterId]: (pt.notes[counterId] ?? []).map((n) => ({ ...n, pitch: Math.max(36, n.pitch - 12) })),
              },
            }))
          : p.patterns,
      };
    };
    const repairGenre = (p: Project, weakest: AgentId, seedKey: string): Project => {
      const rng = childRng(seedKey);
      switch (weakest) {
        case 'drums': return redoDrums(p, genre, rng, { complexity: clamp(complexity + 0.08) });
        case 'bass': return redoBass(p, genre, rng, {});
        case 'melody': return redoMelody(p, genre, rng, {});
        case 'harmony': return redoBass(redoMelody(redoHarmony(p, genre, rng), genre, rng, {}), genre, rng, {});
        case 'arranger': return repairArrangement(redoDrums(p, genre, rng, {}), rng);
        case 'sound': return repairSound(p);
        default: return redoMelody(p, genre, rng, {});
      }
    };
    const budgetMs = brief.tournament?.budgetMs ?? 3000;
    log('critic', 'start', 'Tournoi borné des candidats au stade notes : je compare et répare le rôle le plus faible…');
    await yieldAndCheckAborted(ctx.signal);
    const result = await runTournament<Project>({
      initial: { seed: worldBp ? worldSeed : `seed:${seed}`, value: project },
      generateVariant: (index, seedKey) => {
        if (worldBp) return worldVariant(seedKey);
        const rng = childRng(seedKey);
        return index === 1
          ? redoBass(redoMelody(project, genre, rng, {}), genre, rng, {})
          : redoBass(redoMelody(redoHarmony(redoDrums(project, genre, rng, {}), genre, rng), genre, rng, {}), genre, rng, {});
      },
      repair: (best, weakest, _round, seedKey) => worldBp
        ? worldVariant(seedKey)
        : repairGenre(best.value, weakest, seedKey),
      // Lot A : le tournoi note sur le profil EFFECTIF (grammaire du
      // sous-genre et/ou fusion dosée), pas le genre pur A — avant, une
      // fusion trap×afro à 75 % était jugée sur les cibles trap
      // (écart moyen mesuré 1,75 pt, jusqu'à 5,2 par condition).
      score: (value) => scoreProject(value, { genre }),
      // Bonus goût borné du modèle de récompense (verdicts réels ≥16,
      // deux classes) : ±0,8 pt au classement, jamais un veto de goût.
      tasteBonus: brief.taste?.reward
        ? (value) => (predictReward(brief.taste!.reward!, candidateFeatures(value)) - 0.5) * 1.6
        : undefined,
      // Descripteur musical pour la variante Pareto (libre2).
      descriptor: (value) => {
        const f = candidateFeatures(value);
        return [f.energy, f.complexity, f.bpm / 120, f.density / 60, (f.swing - 50) / 25];
      },
      // Motifs veto mesurés (review) : jamais échangés contre du global.
      penalty: (value) => {
        const review = reviewProject(value, {
          lockExpected, expectedPocket: pocketExpected(dir.feel, worldBp?.rhythm.humanizeMs),
        });
        const harmonie = review.scores.harmonie ?? 100;
        // Plancher harmonie 85 (robustesse mesurée) : 0,12 pt/pt laissait
        // un candidat globalement fort mais harmonie 78 gagner la prise
        // (reggaeton seed 1040, fusion inf5) ; pente 0,6 = veto réel.
        let p = harmonie < 50 ? 12 : Math.max(0, 85 - harmonie) * 0.6;
        // Plancher qualité tournoi (parité app, audit 2026-12-18) :
        // groove 54 / arrangement 55 / basse 66 livrés sans
        // réparation — les seuils durs 35 ne voyaient rien. Pente
        // bornée sous 70 sur les trois critères mesurés aux notes :
        // un candidat faible là ne gagne plus contre un global fort.
        for (const criterion of ['groove', 'arrangement', 'basse'] as const) {
          const score = review.scores[criterion];
          if (score !== undefined && score < 70) p += (70 - score) * 0.35;
        }
        // Pénalité jouet renforcée (audit v3) : un arpège/doublure en
        // cloches/célesta/boîte à musique au-dessus du plafond mélodique
        // coûte cher au tournoi — il ne doit plus gagner une prise.
        const cap = melodicCapFor(genre.id, mood);
        if (cap) {
          for (const t of value.tracks) {
            if (!['arp', 'melody', 'counter'].includes(t.role)) continue;
            const toy = ['bells', 'celesta', 'musicbox', 'glockenspiel', 'xylophone'].includes(t.synth?.preset ?? '');
            const notes = value.patterns.flatMap((pt) => pt.notes[t.id] ?? []);
            const over = notes.filter((n) => n.pitch > cap[1]).length;
            if (over > 0) p += Math.min(10, over * (toy ? 0.6 : 0.25));
          }
        }
        return p;
      },
      maxCandidates: brief.tournament?.maxCandidates ?? 3,
      maxRounds: brief.tournament?.maxRounds ?? 2,
      budgetMs,
      threshold: brief.tournament?.threshold ?? 91.5,
      checkAborted: () => yieldAndCheckAborted(ctx.signal),
    });
    project = result.winner.value;
    if (worldBp) worldSeed = result.winner.seed;
    const journalLines = result.journal.map((r) =>
      `round ${r.round} · ${r.seed} · global ${r.global ?? '—'} · ${r.action} · ${r.accepted ? 'accepté' : 'écarté'}${r.stopReason ? ` · arrêt ${r.stopReason}` : ''}`);
    project = {
      ...project,
      crew: project.crew ? {
        ...project.crew,
        tournament: {
          candidates: result.evaluated,
          winnerSeed: result.winner.seed,
          winnerGlobal: result.winner.card.global,
          stopReason: result.stopReason,
          budgetMs,
          elapsedMs: result.elapsedMs,
          rounds: result.journal,
          ...(result.pareto ? {
            pareto: {
              seed: result.pareto.seed,
              global: result.pareto.card.global,
              strengths: result.pareto.strengths,
              roleScores: Object.fromEntries(
                Object.entries(result.pareto.card.roles).map(([k, v]) => [k, v.score]),
              ),
            },
          } : {}),
        },
      } : project.crew,
    };
    if (result.pareto && ctx.onTournamentVariant) {
      ctx.onTournamentVariant(result.pareto.value, {
        seed: result.pareto.seed,
        global: result.pareto.card.global,
        strengths: result.pareto.strengths,
      });
    }
    log('critic', 'done',
      `Tournoi borné : ${result.evaluated} candidat(s) notes, gagnant global ${result.winner.card.global ?? '—'}/100 (arrêt ${result.stopReason}, ${result.elapsedMs} ms)${result.pareto ? `, variante Pareto ${result.pareto.card.global ?? '—'}/100 conservée pour A/B${result.pareto.strengths.length ? ` (${result.pareto.strengths.join(' ; ')})` : ''}` : ''}. À toi : écouter, garder, retoucher ou jeter.`,
      journalLines.join('\n'));
  }

  // 3quater. interprétation humaine : pocket par instrument, phrases
  // qui respirent, basse calée sur le kick — avant le mix mesuré,
  // pour que le mix entende la prise interprétée (vécu réel).
  {
    const perf = applyPerformance(project, rng.fork(), { energy });
    project = perf.project;
    log('melody', 'done', perf.lines[0]);
    // Cap registre en aval de tout (tournoi, doublure, arpège monde) :
    // dernier filet avant le mix, repli par octave.
    const capped = applyRegisterCap(project, genre.id, mood);
    project = capped.project;
    if (capped.folded > 0) {
      log('melody', 'info', `Registre borné : ${capped.folded} note(s) repliée(s) d’une octave.`);
    }
  }

  // 4. Écoute critique + veto borné AVANT mix/master (inf14 vitesse) :
  // la review ne lit que les notes (rôles, patterns, accords, pocket),
  // jamais le mixer/master — avant, la première prise était mixée et
  // masterisée en entier (14-29 rendus de mesure) puis jetée quand la
  // relance veto gagnait, et la relance héritait des corrections
  // mesurées sur les notes de la première prise (lowCut/highCut/
  // transient conservés par ruleMix). Maintenant : purge livraison
  // (même projet que celui mesuré ensuite), review, relance notes si
  // veto, et UN seul mix/master mesuré — celui de la prise gagnante,
  // mesurée sur ses propres notes. Motifs durs seulement, une relance
  // max, la meilleure gagne, Lorenzo peut toujours garder l'autre.
  project = pruneForDelivery(project, ctx);
  let mixPatternId = composed.patterns[0].id;
  let review = reviewProject(project, { lockExpected, expectedPocket: pocketExpected(dir.feel, worldBp?.rhythm.humanizeMs) });
  // Repli fiabilité : si le mix/master de la relance retenue échoue
  // (rendu), on masterise la première prise au lieu de perdre le beat
  // — l'ancien ordre la gardait déjà masterisée.
  let vetoFallback: { project: Project; mixPatternId: string; review: typeof review; worldSeed: string } | null = null;
  const veto = critiqueVeto(review.scores, { lockExpected });
  // Verdict veto persisté dans crew (voir CrewMeta.veto) : mis à jour selon
  // l'issue de la relance, jamais seulement journalisé.
  let vetoVerdict: NonNullable<Project['crew']>['veto'] = {
    active: veto.active, reasons: veto.reasons, maxIterations: 1,
    overridableBy: 'user', outcome: veto.active ? 'residual' : 'none',
    scores: review.scores, at: Date.now(),
  };
  if (veto.active) {
    log('critic', 'warn', `Veto critique borné (${veto.maxIterations} relance max, levable) : ${veto.reasons.join(' ; ')}. Je relance et garde la meilleure.`, review.lines.join('\n'));
    try {
      let retry: Project;
      if (worldBp) {
        retry = worldProject(`produceBeat|${seed}|veto1`).project;
      } else {
        const retryRng = new Rng((seed ^ 0x51ab3) >>> 0);
        retry = redoBass(redoMelody(redoHarmony(redoDrums(project, genre, retryRng, {}), genre, retryRng), genre, retryRng, {}), genre, retryRng, {});
      }
      retry = applyPerformance(retry, new Rng((seed ^ 0x77c1) >>> 0), { energy }).project;
      retry = applyRegisterCap(retry, genre.id, mood).project;
      retry = pruneForDelivery(retry, ctx);
      const retryReview = reviewProject(retry, { lockExpected, expectedPocket: pocketExpected(dir.feel, worldBp?.rhythm.humanizeMs) });
      const mean = (scores: Record<string, number>) => {
        const values = Object.values(scores);
        return values.length ? values.reduce((a, v) => a + v, 0) / values.length : 0;
      };
      const retryVeto = critiqueVeto(retryReview.scores, { lockExpected });
      if (!retryVeto.active || mean(retryReview.scores) > mean(review.scores)) {
        vetoFallback = { project, mixPatternId, review, worldSeed };
        project = retry;
        mixPatternId = retry.patterns[0].id;
        review = retryReview;
        if (worldBp) worldSeed = `produceBeat|${seed}|veto1`;
        vetoVerdict = {
          active: retryVeto.active, reasons: retryVeto.reasons, maxIterations: 1,
          overridableBy: 'user',
          outcome: retryVeto.active ? 'residual' : 'retry-kept',
          initialReasons: veto.reasons, scores: review.scores, at: Date.now(),
        };
        log('critic', 'done', `Relance veto retenue : ${scoreLine(review.scores)}${retryVeto.active ? ` (veto résiduel : ${retryVeto.reasons.join(' ; ')} — à toi de trancher)` : ', veto levé'}.`, review.lines.join('\n'));
      } else {
        vetoVerdict = {
          ...vetoVerdict, outcome: 'retry-discarded',
          initialReasons: veto.reasons, scores: review.scores, at: Date.now(),
        };
        log('critic', 'warn', `Relance veto écartée (pas meilleure : ${scoreLine(retryReview.scores)}) ; je garde la première prise, veto résiduel : ${veto.reasons.join(' ; ')}. À toi de trancher.`, review.lines.join('\n'));
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      vetoVerdict = {
        ...vetoVerdict, outcome: 'retry-failed',
        initialReasons: veto.reasons, scores: review.scores, at: Date.now(),
      };
      log('critic', 'warn', `Relance veto impossible (${errorFr(e)}) ; je garde la première prise. Veto : ${veto.reasons.join(' ; ')}.`);
    }
  }
  // 5. mix and master de la prise gagnante : rack auto AVANT
  // mix/master mesurés (vague 2), un seul passage mesuré (inf14).
  log('mix', 'start', ctx.render ? 'J’écoute chaque piste et je règle les niveaux…' : 'Je règle le mix selon le style…');
  const runMixMaster = () => mixMasterMeasured(project, genre, ctx, {
    pruneDelivery: true,
    patternId: mixPatternId,
    reference: brief.reference,
    tasteFx: brief.taste?.fx,
    signature: brief.signature ?? ctx.signature,
  });
  let finished: Awaited<ReturnType<typeof mixMasterMeasured>>;
  try {
    finished = await runMixMaster();
  } catch (e) {
    if ((e as Error).name === 'AbortError' || !vetoFallback) throw e;
    log('critic', 'warn', `Relance veto impossible (${errorFr(e)}) ; je garde la première prise. Veto : ${veto.reasons.join(' ; ')}.`);
    project = vetoFallback.project;
    mixPatternId = vetoFallback.mixPatternId;
    review = vetoFallback.review;
    worldSeed = vetoFallback.worldSeed;
    vetoVerdict = {
      active: veto.active, reasons: veto.reasons, maxIterations: 1,
      overridableBy: 'user', outcome: 'retry-failed',
      initialReasons: veto.reasons, scores: review.scores, at: Date.now(),
    };
    finished = await runMixMaster();
  }
  project = finished.project;
  log('mix', 'done', `Mix réglé (${project.tracks.length} pistes)${applied ? ` selon la grammaire ${applied.subgenre.label} (reverb ${genre.mix.reverbSize.toFixed(1)}, delay ${genre.mix.delaySteps} pas, cible ${genre.mix.lufs.toFixed(1)} LUFS)` : ''}.`, finished.mixLines.join('\n'));
  log('master', 'done', finished.lufs !== undefined ? `Volume final ${finished.lufs.toFixed(1)} LUFS (cible ${(finished.target ?? genre.mix.lufs).toFixed(1)}).` : 'Chaîne master réglée.', finished.masterLines.join('\n'));
  await yieldAndCheckAborted(ctx.signal);

  // Évidence complète une fois la prise finale mesurée : QC = review Critik
  // sur les notes réelles, similarité = accords du candidat comparés aux
  // accords mesurés du morceau de référence (si fourni). Le même seed est
  // rescoré : les notes ne changent pas, seuls scores/confiance montent
  // avec l'évidence réellement disponible.
  if (worldBp && project.crew?.worldDeep) {
    const qcScore = qcScoreFromScores(Object.values(review.scores));
    const draft = generateWorldCandidate(worldBp, {
      seed: worldSeed, bpm: project.bpm, rootMidi: 60 + project.key.root, energy,
    });
    const similarity = brief.reference
      ? maxJaccardSimilarity(
          chordRootFingerprint(draft.chords.map((c) => c.notes[0] ?? draft.rootMidi)),
          [chordRootFingerprint(chordRootsFromNames(brief.reference.profile.chords.join(' ')))],
        )
      : undefined;
    const externalEvidence = buildExternalEvidence({
      ...(feedbackEvidence ? { feedback: feedbackEvidence } : {}),
      ...(qcScore !== undefined ? {
        qc: {
          score: qcScore,
          source: `review Critik mesurée sur la prise finale (${scoreLine(review.scores)})`,
        },
      } : {}),
      ...(similarity ? {
        similarity: {
          score: similarity.similarity,
          source: `accords comparés au morceau de référence « ${brief.reference!.name} » (mesures locales)`,
        },
      } : {}),
    });
    const rescored = generateWorldCandidate(worldBp, {
      seed: worldSeed, bpm: project.bpm, rootMidi: 60 + project.key.root,
      energy, externalEvidence,
    });
    project = {
      ...project,
      crew: {
        ...project.crew,
        worldDeep: {
          ...project.crew.worldDeep,
          scores: { ...rescored.scores },
          explanations: rescored.explanations,
          risks: rescored.risks,
          evidence: rescored.evidence,
          scoreConfidence: rescored.scoreConfidence,
          externalEvidence,
        },
      },
    };
    if (rescored.evidence.length) {
      log('critic', 'info', `Évidence externe du système monde : ${rescored.evidence.join(' ; ')} (confiance score ${rescored.scoreConfidence}).`);
    }
  }
  project = { ...project, crew: { ...project.crew!, review: review.scores, veto: vetoVerdict } };
  log('critic', 'done', `Écoute : ${scoreLine(review.scores)}.`, review.lines.join('\n'));
  log('director', 'done', aAndR(review.scores, dir), review.lines.join('\n'));
  log('producer', 'done', `« ${project.name} » est prêt : ${dir.lane.name}, ${bpm} BPM, ${keyLabel(composed.key)}, ${tracks.length} pistes. Tout reste modifiable.`,
    'Moteur : équipe locale déterministe sur l’appareil (aucun modèle génératif, aucun envoi réseau, coût 0 €). Les notes ci-dessus sont les faits mesurés de cette prise.');
  return project;
}

/** Styles where producers double their hooks (melodic trap, drill, R&B, afro, club). */
const DOUBLE_STYLES = new Set<GenreId>(['trap', 'drill', 'rnb', 'afrobeats', 'amapiano', 'afrotrap', 'reggaeton', 'house', 'ukg', 'dnb', 'rage', 'jerseyclub']);

/** The doubling layer: a bright bell over a low lead, a soft piano under a high one. */
function makeDouble(melody: InstrumentTrack, mood: string, rng: Rng, ctx: AgentContext, genreId?: GenreId): InstrumentTrack {
  // en ambiance sombre, pas de cloches/célesta en doublure (comptine) :
  // piano/pluck/nappe de verre, une octave en dessous ou au niveau.
  // Afro/amapiano/trap-family non plus (arpège cloches aigu mesuré en
  // v3) : la matière y est piano/pluck/marimba, pas boîte à musique.
  const dark = ['sombre', 'mélancolique', 'agressif'].includes(mood);
  const noToy = dark || (genreId !== undefined
    && ['afrobeats', 'amapiano', 'trap', 'drill', 'phonk', 'rage', 'afrotrap'].includes(genreId));
  const preset = noToy
    ? rng.pick(['piano', 'pluck', 'glasspad', 'nylon'])
    : rng.pick(['bells', 'celesta', 'pluck', 'glasspad']);
  void melody;
  const inst = makeInstrument('arp', preset, mood, rng, ctx.samples);
  inst.track.name = `Doublure (${inst.track.name.toLowerCase()})`;
  // Enregistré aussi pour la doublure (lot pcfix) : piano/nylon/
  // cloches installés ne doivent pas rester en synthèse ici.
  recordedInstrument(inst, preset, ctx.banks, rng);
  return inst;
}

/** The atmosphere pad: dark and wide for dark moods, glassy for dreamy ones, choir or strings for epic ones. */
function makeAmbience(mood: string, rng: Rng, ctx: AgentContext): InstrumentTrack {
  const preset = ['sombre', 'agressif', 'mélancolique'].includes(mood)
    ? rng.pick(['darkpad', 'choiroo', 'darkpad'])
    : mood === 'épique'
      ? rng.pick(['strings', 'choir'])
      : rng.pick(['glasspad', 'pad', 'choiroo']);
  const inst = makeInstrument('pad', preset, mood, rng, ctx.samples);
  inst.track.name = `Ambiance (${inst.track.name.toLowerCase()})`;
  // Idem ambiance (lot pcfix) : cordes/chœur enregistrés si installés.
  recordedInstrument(inst, preset, ctx.banks, rng);
  return inst;
}

/**
 * The mood of a beat when the brief names none. Real productions of the urban
 * styles are mostly in minor (60 to 68 % in the corpus the ear measured):
 * the bright moods come up less often there; afro, amapiano, house and jersey
 * club take them as often as the others.
 */
const BRIGHT_MOODS = new Set(['joyeux', 'énergique']);
const SUNNY_STYLES = new Set(['afrobeats', 'amapiano', 'house', 'jerseyclub']);

function defaultMood(genre: GenreProfile, rng: Rng): string {
  return rng.weighted(genre.moods.map((m) => [m, BRIGHT_MOODS.has(m) && !SUNNY_STYLES.has(genre.id) ? 0.35 : 1] as const));
}

/** Visio's verdict, in the words of an A&R. */
function aAndR(scores: Record<string, number>, dir: Direction): string {
  const weak = Object.entries(scores).filter(([, v]) => v < 70).map(([k]) => k);
  const strong = Object.entries(scores).filter(([, v]) => v >= 85).map(([k]) => k);
  if (weak.length === 0) return `Validé. La direction « ${dir.lane.name} » est tenue de bout en bout${strong.length ? ` ; points forts : ${strong.join(', ')}` : ''}. Prêt à poser une voix dessus.`;
  return `Validé avec réserves : ${weak.join(', ')} à retravailler${strong.length ? ` (points forts : ${strong.join(', ')})` : ''}. Demande « refais la ${weak.includes('harmonie') ? 'mélodie' : weak.includes('basse') ? 'basse' : 'batterie'} » pour une autre prise.`;
}

// ---------------------------------------------------------------- revisions

/** What a part does, read from the pattern (its kind) and from what it actually contains. */
function partPlanOf(p: Project, pt: Pattern, index: number): PartPlan {
  const kind: PartKind = pt.part ?? (index === 0 ? 'hook' : index === 1 ? 'verse' : 'hook');
  const has = (role: Track['role']) => p.tracks.some((t) => t.role === role && (pt.notes[t.id]?.length ?? 0) > 0);
  const hasDrums = p.tracks.some((t) => t.kind === 'drum' && (pt.notes[t.id]?.length ?? 0) > 0);
  const lead = kind === 'verse' || kind === 'intro' || kind === 'bridge' || kind === 'build' || kind === 'break';
  const drums = !hasDrums ? 'none' : kind === 'verse' ? 'light' : kind === 'bridge' ? 'sparse' : kind === 'build' ? 'build' : kind === 'intro' ? 'intro' : 'full';
  return {
    id: pt.id,
    kind,
    name: pt.name,
    bars: Math.max(1, Math.round(pt.length / 16)),
    energy: pt.energy ?? (kind === 'hook' || kind === 'drop' || kind === 'loop' ? 0.9 : kind === 'verse' ? 0.62 : 0.4),
    drums,
    bass: has('bass'),
    chords: !has('chords') ? 'none' : kind === 'hook' || kind === 'verse' || kind === 'drop' || kind === 'loop' ? 'full' : 'sustain',
    melody: !has('melody') ? 'none' : kind === 'verse' ? 'thin' : kind === 'bridge' || kind === 'break' || kind === 'build' ? 'variation' : 'full',
    counter: has('counter'),
    extras: kind === 'hook' || kind === 'drop' || kind === 'loop',
    harmony: kind === 'bridge' || kind === 'break' ? 'contrast' : 'main',
    turnaround: lead,
  };
}

function hookPattern(p: Project): Pattern {
  return p.patterns.find((x) => x.part === 'hook' || x.part === 'drop' || x.part === 'loop') ?? p.patterns[0];
}

function trackByRole(p: Project, role: Track['role']): Track | undefined {
  return p.tracks.find((t) => t.role === role);
}

function rangeOf(t: Track | undefined, fallback: [number, number]): [number, number] {
  if (!t) return fallback;
  if (t.kind === 'sampler') return [64, 84];
  return SYNTH_PRESETS[t.synth?.preset ?? '']?.range ?? fallback;
}

function feelFor(p: Project, genre: GenreProfile): Feel {
  const base = feelOf(genre.id);
  const v = p.crew?.vision?.feel;
  return v ? { ...base, family: v.family as Feel['family'], pocket: v.pocket, loose: v.loose, dynamics: v.dynamics, realGrooves: v.realGrooves, realFills: v.realFills, priors: p.crew?.worldDeep ? 0 : base.priors } : base;
}

function laneFor(p: Project, genre: GenreProfile) {
  return lanesOf(genre.id).find((l) => l.name === p.crew?.vision?.lane);
}

const complexityOf = (p: Project) => p.crew?.complexity ?? 0.5;

function withPatterns(p: Project, map: (pt: Pattern, i: number) => Record<string, Note[]> | null): Project {
  return { ...p, patterns: p.patterns.map((pt, i) => { const n = map(pt, i); return n ? { ...pt, notes: { ...pt.notes, ...n } } : pt; }) };
}

export function redoDrums(p: Project, genre: GenreProfile, rng: Rng, opts: { rolls?: number; density?: number; complexity?: number }): Project {
  const refs = drumRefs(p.tracks);
  const energy = p.crew?.energy ?? 0.5;
  const complexity = opts.complexity ?? complexityOf(p);
  const feel = feelFor(p, genre);
  const club = ['house', 'ukg', 'amapiano', 'dnb', 'jerseyclub'].includes(genre.id);
  return withPatterns(p, (pt, i) => {
    const plan = partPlanOf(p, pt, i);
    if (plan.drums === 'none') return null;
    const d = generateDrums(genre, refs, {
      bars: plan.bars,
      density: opts.density ?? (plan.energy - 0.6) * 1.2 + (energy - 0.5) * 0.4,
      rolls: opts.rolls ?? (0.6 + energy * 0.8) * (0.6 + plan.energy * 0.6),
      complexity,
      variant: plan.kind === 'verse' ? 'B' : 'A',
      fill: plan.kind !== 'outro',
      mode: plan.drums,
      extras: plan.extras,
      feel,
      club,
      takes: 6,
    }, rng.fork());
    return d.notes;
  });
}

export function redoBass(p: Project, genre: GenreProfile, rng: Rng, opts: { glide?: number }): Project {
  const bass = trackByRole(p, 'bass');
  if (!bass) return p;
  const kick = trackByRole(p, 'kick');
  const complexity = complexityOf(p);
  return withPatterns(p, (pt, i) => {
    const plan = partPlanOf(p, pt, i);
    const chords = p.chords[pt.id] ?? p.chords[p.patterns[0].id];
    if (!chords || (!plan.bass && p.patterns.length > 1 && pt.part)) return null;
    const res = generateBass(p.key, chords, kick ? pt.notes[kick.id] ?? [] : [], {
      bars: plan.bars, style: genre.bass.style, glide: opts.glide ?? genre.bass.glide, octaveJumps: genre.bass.octaveJumps,
      low: genre.bass.low, high: genre.bass.high, complexity, density: plan.energy - 0.5,
      light: plan.kind === 'verse' && genre.bass.style !== 'walking', variation: plan.bars >= 8, turnaround: plan.turnaround && !!pt.part,
      sustain: plan.drums === 'sparse' || plan.drums === 'none' || plan.drums === 'intro',
    }, rng.fork());
    return { [bass.id]: res.notes };
  });
}

export function redoMelody(p: Project, genre: GenreProfile, rng: Rng, opts: { density?: number }): Project {
  const mel = trackByRole(p, 'melody');
  if (!mel || !genre.melody) return p;
  // Registre borné comme dans composeSong : avant, le tournoi relisait
  // le registre brut du preset (flûte 72-89, kalimba 67-92 mesurés v3).
  const cap = melodicCapFor(genre.id, p.mood ?? '');
  const [rawLow, rawHigh] = rangeOf(mel, [62, 88]);
  const high = cap ? Math.min(rawHigh, cap[1]) : rawHigh;
  const low = cap ? Math.min(Math.max(rawLow, cap[0]), high - 14) : rawLow;
  const hookPt = hookPattern(p);
  const hookChords = p.chords[hookPt.id] ?? p.chords[p.patterns[0].id];
  if (!hookChords) return p;
  const lane = laneFor(p, genre);
  const style = lane?.melodyStyle ?? genre.melody.style;
  const density = opts.density ?? genre.melody.density;
  const hookBars = Math.max(1, Math.round(hookPt.length / 16));
  const bars = Math.min(8, hookBars);
  const hook = generateMelody(p.key, tileProgression(hookChords, bars), { bars, style, density, low, high, triplets: genre.melody.triplets, complexity: complexityOf(p) }, rng.fork());
  const counter = trackByRole(p, 'counter');
  return withPatterns(p, (pt, i) => {
    const plan = partPlanOf(p, pt, i);
    const chords = p.chords[pt.id] ?? hookChords;
    const out: Record<string, Note[]> = {};
    if (plan.melody === 'none' && pt.part) return null;
    let notes: Note[];
    if (plan.melody === 'variation' || plan.harmony === 'contrast') {
      notes = generateMelody(p.key, chords, { bars: plan.bars, style, density: density * 0.7, low, high, triplets: 0, complexity: complexityOf(p), motif: hook.motif, variation: true, drafts: 12 }, rng.fork()).notes;
    } else {
      const fitted = fitMelody(p.key, chords, hook.notes, bars, plan.bars, low, high);
      notes = plan.melody === 'thin' ? thinMelody(fitted, plan.bars, chords) : fitted;
    }
    out[mel.id] = notes;
    if (counter && (pt.notes[counter.id]?.length ?? 0) > 0) {
      const [cl, ch0] = counterRange(notes, rangeOf(counter, [55, 79]));
      const ch = cap ? Math.min(ch0, cap[1]) : ch0;
      out[counter.id] = generateCounter(p.key, chords, notes, { bars: plan.bars, low: Math.min(cl, ch - 7), high: ch }, rng.fork());
    }
    return out;
  });
}

export function redoHarmony(p: Project, genre: GenreProfile, rng: Rng): Project {
  const lane = laneFor(p, genre);
  const progBars = (lane?.harmonicRhythm ?? 1) < 1 ? 8 : 4;
  const main = generateProgression(genre, p.key, { bars: progBars, complexity: complexityOf(p), richness: 0.2 }, rng);
  const contrast = contrastProgression(genre, p.key, main, rng);
  const chordTrack = trackByRole(p, 'chords');
  const counter = trackByRole(p, 'counter');
  const mel = trackByRole(p, 'melody');
  const chordsMap: Record<string, ChordInfo[]> = {};
  const patterns = p.patterns.map((pt, i) => {
    const plan = partPlanOf(p, pt, i);
    let chords = tileProgression(plan.harmony === 'contrast' && pt.part ? contrast : main, plan.bars);
    if (plan.turnaround && pt.part) chords = withTurnaround(chords, p.key, genre, plan.bars);
    chordsMap[pt.id] = chords;
    const notes = { ...pt.notes };
    if (chordTrack && genre.chords && (plan.chords !== 'none' || !pt.part)) {
      const [lo, hi] = rangeOf(chordTrack, [genre.chords.low, genre.chords.high]);
      const rhythm = plan.chords === 'sustain' ? 'sustain' : chordRhythmFor(chordTrack.synth?.preset, lane?.chordRhythm ?? genre.chords.rhythm);
      notes[chordTrack.id] = chordPart(chords, { rhythm, low: Math.max(lo, genre.chords.low), high: Math.min(hi + 4, genre.chords.high), bars: plan.bars, avoid: mel ? pt.notes[mel.id] : undefined }, rng);
    }
    if (counter && (pt.notes[counter.id]?.length ?? 0) > 0 && !mel) notes[counter.id] = padPart(chords, 57, 81);
    return { ...pt, notes };
  });
  return { ...p, patterns, chords: chordsMap };
}

function tileNotes(notes: Note[], fromBars: number, bars: number): Note[] {
  const out: Note[] = [];
  for (let o = 0; o < bars * 16; o += fromBars * 16) for (const n of notes) if (o + n.step < bars * 16) out.push({ ...n, step: o + n.step });
  return out;
}

/**
 * Archi builds a whole song around the parts that exist: each part of the
 * style's form is derived from the hook (drums rewritten for the part,
 * melody thinned or kept, bass and layers in or out), then the sections are
 * laid out with their transitions. Parts the project already has are kept.
 */
export function songFromLoop(p: Project, genre: GenreProfile, rng: Rng): Project {
  const form = formFor(genre.id, 'song');
  const hook = hookPattern(p);
  const hookBars = Math.max(1, Math.round(hook.length / 16));
  const hookChords = p.chords[hook.id] ?? p.chords[p.patterns[0].id] ?? [];
  const byKind = new Map<string, Pattern>();
  p.patterns.forEach((pt, i) => {
    const kind = pt.part ?? (i === 0 ? 'hook' : '');
    if (kind && !byKind.has(kind)) byKind.set(kind, pt);
  });
  const patterns = p.patterns.map((pt) => (pt.id === hook.id && !pt.part ? { ...pt, part: 'hook' as PartKind } : pt));
  const chordsMap: Record<string, ChordInfo[]> = { ...p.chords };
  const patternOf = new Map<string, string>();
  const feel = feelFor(p, genre);
  const refs = drumRefs(p.tracks);
  const club = form.id === 'club' || form.id === 'clubShort';
  const role = (r: Track['role']) => p.tracks.filter((t) => t.role === r).map((t) => t.id);
  for (const part of form.parts) {
    const existing = part.id === 'verse2' ? undefined : byKind.get(part.kind);
    if (existing) {
      patternOf.set(part.id, existing.id);
      continue;
    }
    if (part.kind === 'hook' || part.kind === 'drop') {
      patternOf.set(part.id, hook.id);
      continue;
    }
    const bars = part.bars;
    const pt: Pattern = { id: `pat_${rng.int(1e5, 1e9).toString(36)}`, name: part.name, length: bars * 16, notes: {}, part: part.kind, energy: part.energy };
    for (const t of p.tracks) pt.notes[t.id] = tileNotes(hook.notes[t.id] ?? [], hookBars, bars);
    let chords = tileProgression(hookChords, bars);
    if (part.turnaround) chords = withTurnaround(chords, p.key, genre, bars);
    chordsMap[pt.id] = chords;
    // drums written for the part
    const d = part.drums === 'none' ? null : generateDrums(genre, refs, { bars, density: (part.energy - 0.6) * 1.2, rolls: 0.6 + part.energy * 0.6, complexity: complexityOf(p), variant: part.kind === 'verse' ? 'B' : 'A', fill: part.kind !== 'outro', mode: part.drums, extras: part.extras, feel, club, switchUp: part.switchUp, takes: 4 }, rng.fork());
    for (const t of p.tracks.filter((x) => x.kind === 'drum')) pt.notes[t.id] = d ? d.notes[t.id] ?? [] : [];
    if (!part.bass) for (const id of role('bass')) pt.notes[id] = [];
    if (part.melody === 'none') for (const id of role('melody')) pt.notes[id] = [];
    else if (part.melody === 'thin') for (const id of role('melody')) pt.notes[id] = thinMelody(pt.notes[id], bars, chords);
    if (!part.counter) for (const id of role('counter')) pt.notes[id] = [];
    const chordTrack = trackByRole(p, 'chords');
    if (chordTrack && genre.chords) {
      const [lo, hi] = rangeOf(chordTrack, [genre.chords.low, genre.chords.high]);
      pt.notes[chordTrack.id] = part.chords === 'none' ? [] : chordPart(chords, { rhythm: part.chords === 'sustain' ? 'sustain' : chordRhythmFor(chordTrack.synth?.preset, genre.chords.rhythm), low: Math.max(lo, genre.chords.low), high: Math.min(hi + 4, genre.chords.high), bars, avoid: pt.notes[role('melody')[0] ?? ''] }, rng);
    }
    if (part.kind === 'build') for (const id of role('chops')) pt.notes[id] = [];
    patterns.push(pt);
    patternOf.set(part.id, pt.id);
  }
  const sections = form.sections.filter((s) => patternOf.has(s.part)).map((s) => {
    const sec = newSection(s.name, patternOf.get(s.part)!, s.bars);
    sec.fx = { ...s.fx };
    return sec;
  });
  return { ...p, patterns, chords: chordsMap, sections, crew: p.crew ? { ...p.crew, structure: 'song' } : p.crew };
}

/** Moves every pitched part to another key. */
export function transposeProject(p: Project, key: KeySignature): Project {
  const shift = transposeInterval(p.key.root, key.root);
  const pitched = new Set(p.tracks.filter((t) => t.kind === 'synth' || t.kind === 'bass' || (t.kind === 'sampler' && t.sampler?.mode === 'chromatic')).map((t) => t.id));
  const chopTracks = p.tracks.filter((t) => t.kind === 'sampler' && t.sampler?.mode === 'slices');
  const moved: Project = {
    ...p,
    key,
    tracks: p.tracks.map((t) => (chopTracks.includes(t) && t.sampler ? { ...t, sampler: { ...t.sampler, pitch: t.sampler.pitch + shift } } : t)),
    patterns: p.patterns.map((pt) => ({
      ...pt,
      notes: Object.fromEntries(Object.entries(pt.notes).map(([id, ns]) => [id, pitched.has(id) ? ns.map((n: Note) => ({ ...n, pitch: n.pitch + shift })) : ns])),
    })),
    chords: Object.fromEntries(Object.entries(p.chords).map(([id, cs]) => [id, cs.map((c) => {
      const tones = c.tones.map((x) => mod(x + shift, 12));
      return { ...c, tones, name: chordName(tones) };
    })])),
  };
  // une transposition vers le haut ne doit pas renvoyer la mélodie
  // dans le registre jouet : repli par octave sous le plafond du style
  return applyRegisterCap(moved, p.genre ?? 'trap', p.mood ?? '').project;
}

export interface Revision {
  project: Project;
  summary: string;
  /** a whole new beat was asked for */
  restart?: Brief;
}

/** Understands a change request in plain French (offline). */
export async function reviseBeat(project: Project, instruction: string, ctx: AgentContext, seed?: number): Promise<Revision> {
  return reviseBeatInner(project, instruction, ctx, seed, true);
}

async function reviseBeatInner(project: Project, instruction: string, ctx: AgentContext, seed: number | undefined, allowCritiqueRetry: boolean): Promise<Revision> {
  await ensureTrainedData();
  const t = instruction.toLowerCase();
  const genre = genreById(project.genre);
  const rng = new Rng(seed ?? Date.now());
  const done: string[] = [];
  let p = project;
  const log = ctx.log;
  const hints = interpretPrompt(instruction);
  log('producer', 'start', `Demande : « ${instruction} »`);

  const other = hints.genre && hints.genre !== project.genre;
  if (/nouveau beat|refais tout|recommence|autre beat/.test(t) || other) {
    const g = GENRES.find((x) => x.id === (hints.genre ?? project.genre))!;
    log('producer', 'info', `Je relance toute l’équipe sur un nouveau beat ${g.name}.`);
    return {
      project,
      summary: `Nouveau beat ${g.name}`,
      restart: {
        genre: g.id,
        mood: hints.mood ?? project.mood ?? g.moods[0],
        bpm: hints.bpm,
        key: hints.key,
        structure: p.crew?.structure ?? 'loop',
        sampling: hints.sample === true ? 'on' : hints.sample === false ? 'off' : 'auto',
        complexity: complexityOf(p),
        energy: p.crew?.energy ?? 0.5,
        prompt: instruction,
        seed,
      },
    };
  }

  // Écoute avant retouche : Critik mesure la prise actuelle, pour comparer
  // honnêtement après (mêmes critères mesurés que la génération).
  const lockExpected = ['808', 'dembow'].includes(genre.bass.style) && !project.crew?.worldDeep;
  const beforeReview = reviewProject(project, { lockExpected });
  const beforeVeto = critiqueVeto(beforeReview.scores, { lockExpected });
  log('critic', 'info', `J’écoute avant retouche : ${scoreLine(beforeReview.scores)}${beforeVeto.active ? ` (veto en cours : ${beforeVeto.reasons.join(' ; ')})` : ''}.`, beforeReview.lines.join('\n'));

  if (hints.bpm || /plus rapide|acc[ée]l[èe]re|faster|plus vite/.test(t) || /plus lent|ralen|slower|moins vite/.test(t)) {
    const bpm = hints.bpm ?? Math.round(p.bpm + (/plus rapide|acc[ée]l[èe]re|faster|plus vite/.test(t) ? 8 : -8));
    p = { ...p, bpm: Math.max(50, Math.min(220, bpm)) };
    done.push(`tempo à ${p.bpm} BPM`);
    log('producer', 'info', `Tempo réglé à ${p.bpm} BPM.`);
  }

  const darker = /plus sombre|dark|triste|mineur/.test(t);
  const brighter = /plus joyeu|lumineu|happy|majeur|positi/.test(t);
  await yieldAndCheckAborted(ctx.signal);
  if (hints.key || darker || brighter) {
    let key: KeySignature = hints.key ?? p.key;
    if (!hints.key) {
      const scale: ScaleName = darker ? (p.key.scale === 'minor' ? 'phrygian' : 'minor') : 'major';
      key = { root: p.key.root, scale };
    }
    p = transposeProject(p, key);
    p = { ...p, key };
    p = redoHarmony(p, genre, rng);
    p = redoMelody(p, genre, rng, {});
    p = redoBass(p, genre, rng, {});
    done.push(`passage en ${keyLabel(key)}`);
    log('harmony', 'done', `Nouvelle grille en ${keyLabel(key)} : ${(p.chords[p.patterns[0].id] ?? []).map((c) => c.name).join(' → ')}.`);
  } else if (/accord|chord|harmon|progression|grille/.test(t)) {
    p = redoHarmony(p, genre, rng);
    p = redoMelody(p, genre, rng, {});
    p = redoBass(p, genre, rng, {});
    done.push('nouvelle grille d’accords');
    log('harmony', 'done', `Grille : ${(p.chords[p.patterns[0].id] ?? []).map((c) => c.name).join(' → ')}. Mélo et Subby suivent.`);
  }

  await yieldAndCheckAborted(ctx.signal);
  if (/batterie|drum|groove|kick|snare|hi.?hat|charley|rythm|roll|caisse/.test(t)) {
    const more = /plus|davantage|beaucoup|charg|[ée]nerg/.test(t);
    const less = /moins|simple|calme|minimal|[ée]pur/.test(t);
    p = redoDrums(p, genre, rng, {
      rolls: /roll/.test(t) ? (less ? 0.3 : 1.9) : undefined,
      density: more ? 0.5 : less ? -0.5 : undefined,
      complexity: less ? 0.2 : more ? 0.8 : undefined,
    });
    done.push('nouvelle batterie');
    log('drums', 'done', `Nouvelle batterie${more ? ' plus chargée' : less ? ' plus simple' : ''}.`);
    if (genre.bass.style === '808' && !/808|basse/.test(t)) {
      p = redoBass(p, genre, rng, {});
      log('bass', 'info', 'La 808 suit le nouveau kick.');
    }
  }

  await yieldAndCheckAborted(ctx.signal);
  if (/808|basse|bass|sub/.test(t)) {
    const glide = /gliss|slide/.test(t) ? (/moins|sans/.test(t) ? 0.05 : 0.85) : undefined;
    p = redoBass(p, genre, rng, { glide });
    done.push('nouvelle basse');
    log('bass', 'done', `Nouvelle ligne de basse${glide && glide > 0.5 ? ' avec beaucoup de glissés' : ''}.`);
  }

  await yieldAndCheckAborted(ctx.signal);
  if (/m[ée]lodie|melody|lead|topline|hook/.test(t)) {
    const density = /simple|moins|calme|a[ée]r/.test(t) ? 0.25 : /plus|charg|rapide/.test(t) ? 0.75 : undefined;
    p = redoMelody(p, genre, rng, { density });
    done.push('nouvelle mélodie');
    log('melody', 'done', 'Nouvelle mélodie écrite.');
  }

  await yieldAndCheckAborted(ctx.signal);
  if (/palette|timbre|nouveaux sons|change les sons|sound design/.test(t)) {
    // Sona renouvelle les timbres : autre preset du style pour chaque
    // partie mélodique synthétisée, notes/mix/verrous intacts. Les
    // instruments de banque enregistrés ne sont pas remplacés en douce.
    const pools: Record<string, string[] | undefined> = {
      melody: genre.melody?.presets, chords: genre.chords?.presets,
      counter: genre.counter?.presets, pad: genre.chords?.presets, arp: genre.melody?.presets,
    };
    const changes: string[] = [];
    const tracks = p.tracks.map((track) => {
      const pool = pools[track.role];
      if (!pool?.length || track.kind !== 'synth' || !track.synth || track.synth.bank) return track;
      const alternatives = pool.filter((preset) => preset !== track.synth!.preset);
      if (!alternatives.length) return track;
      const preset = rng.pick(alternatives);
      changes.push(`${track.name} : ${track.synth.preset} → ${preset}`);
      return { ...track, synth: { ...track.synth, preset, model: undefined, timbre: undefined } };
    });
    if (changes.length) {
      p = { ...p, tracks };
      done.push('nouvelle palette de sons');
      log('sound', 'done', `Nouvelle palette : ${changes.join(' ; ')}. Notes, mix et verrous inchangés.`);
    } else {
      log('sound', 'warn', 'Aucun timbre remplaçable ici : je ne touche à rien.');
    }
  }

  await yieldAndCheckAborted(ctx.signal);
  let sampleRefused = false;
  if (/sample|chop|vinyle|disque|digg|flip/.test(t) && !ctx.render) {
    sampleRefused = true;
    log('digger', 'warn', 'Pas de moteur audio pour digger : pas de sample déguisé, le reste est traité.');
  }
  if (/sample|chop|vinyle|disque|digg|flip/.test(t) && ctx.render) {
    const style = rng.pick(genre.digStyles);
    log('digger', 'start', `Je repars digger (${style})…`);
    const dig = await digRecord({ style, bpm: p.bpm, key: p.key, shift: 0 }, rng, ctx);
    const old = p.tracks.find((x) => x.role === 'chops');
    const chops = makeSamplerTrack(dig.sampleId, {
      name: style === 'break' ? 'Break (chops)' : 'Sample (chops)',
      role: 'chops',
      sampler: { mode: 'slices', slices: dig.slices, pitch: 0, choke: true, attack: 0.003, release: 0.02, sampleBpm: dig.bpm },
    });
    if (old) chops.id = old.id;
    let flipNotes: Note[];
    let flipReport: string;
    let flipChords: ChordInfo[] | null = null;
    if (style === 'break') {
      const f = flipBreak(dig, 4, genre, rng);
      flipNotes = f.notes;
      flipReport = f.report;
    } else {
      const f = flipRecord(dig, 4, rng);
      flipNotes = f.notes;
      flipReport = f.report;
      flipChords = f.chords;
    }
    p = {
      ...p,
      tracks: old ? p.tracks.map((x) => (x.id === old.id ? { ...chops, mixer: old.mixer } : x)) : [...p.tracks, chops],
      patterns: p.patterns.map((pt) => ({ ...pt, notes: { ...pt.notes, [chops.id]: pt.part === 'build' ? [] : tileNotes(flipNotes, 4, Math.round(pt.length / 16)) } })),
    };
    if (flipChords) {
      const fc = flipChords;
      const cm: Record<string, ChordInfo[]> = {};
      for (const pt of p.patterns) cm[pt.id] = tileProgression(fc, Math.max(1, Math.round(pt.length / 16)));
      p = { ...p, chords: cm };
      p = redoBass(p, genre, rng, {});
    }
    done.push('nouveau sample');
    log('digger', 'done', flipReport);
  }

  await yieldAndCheckAborted(ctx.signal);
  if (/structure|arrang|morceau complet|refrain|couplet/.test(t)) {
    p = songFromLoop(p, genre, rng);
    done.push('structure complète');
    log('arranger', 'done', describeSections(p.sections, p.bpm));
  }

  await yieldAndCheckAborted(ctx.signal);
  const mixAsked = /mix|niveau|volume|[ée]quilibr/.test(t);
  const masterAsked = /master|fort|loud|puissan/.test(t);
  if (mixAsked || masterAsked || done.length > 0) {
    // Même ordre mesuré que la génération : rack auto (verrous restaurés)
    // avant mix mesuré et mastering — le projet livré est celui mesuré.
    const finished = await mixMasterMeasured(p, genre, ctx, {
      patternId: p.patterns[0].id,
      reference: p.crew?.reference,
    });
    p = finished.project;
    if (mixAsked) {
      done.push('mix refait');
      log('mix', 'done', 'Mix refait.', finished.mixLines.join('\n'));
    } else if (done.length > 0) {
      log('mix', 'info', 'Je rééquilibre le mix après la retouche (niveaux mesurés).', finished.mixLines.join('\n'));
    }
    if (masterAsked || mixAsked) done.push('master refait');
    log('master', 'done', finished.lufs !== undefined ? `Master à ${finished.lufs.toFixed(1)} LUFS.` : 'Master refait.', finished.masterLines.join('\n'));
  }

  await yieldAndCheckAborted(ctx.signal);
  if (done.length === 0 && sampleRefused) {
    done.push('sample impossible sans moteur audio');
  } else if (done.length === 0) {
    p = redoMelody(redoDrums(p, genre, rng, {}), genre, rng, {});
    done.push('variation de la batterie et de la mélodie');
    log('producer', 'info', 'Consigne imprécise : voici une variation.');
  }
  // Écoute après retouche : si la retouche fait apparaître un motif dur
  // mesuré (veto) qui n'existait pas avant, Critik impose UNE relance avec
  // une autre graine et garde la meilleure prise. Jamais de boucle, jamais
  // un veto de goût : Lorenzo peut toujours annuler (undo) ou redemander.
  const afterReview = reviewProject(p, { lockExpected });
  const afterVeto = critiqueVeto(afterReview.scores, { lockExpected });
  const mean = (scores: Record<string, number>) => {
    const values = Object.values(scores);
    return values.length ? values.reduce((a, v) => a + v, 0) / values.length : 0;
  };
  const scoreDelta = Object.keys(afterReview.scores)
    .map((k) => `${k} ${beforeReview.scores[k] ?? '—'} → ${afterReview.scores[k]}/100`).join(' · ');
  if (allowCritiqueRetry && afterVeto.active && !beforeVeto.active && done.length > 0 && !sampleRefused) {
    log('critic', 'warn', `La retouche dégrade la prise (${scoreDelta}) : veto mesuré — ${afterVeto.reasons.join(' ; ')}. Je relance une fois avec une autre graine et je garde la meilleure.`, afterReview.lines.join('\n'));
    try {
      const retry = await reviseBeatInner(project, instruction, ctx, ((seed ?? 0) ^ 0x51ab3) >>> 0, false);
      const retryReview = reviewProject(retry.project, { lockExpected });
      const retryVeto = critiqueVeto(retryReview.scores, { lockExpected });
      if (!retryVeto.active || mean(retryReview.scores) > mean(afterReview.scores)) {
        log('critic', 'done', `Relance retenue : ${scoreLine(retryReview.scores)}${retryVeto.active ? ` (veto résiduel : ${retryVeto.reasons.join(' ; ')})` : ', veto levé'}.`, retryReview.lines.join('\n'));
        return retry;
      }
      log('critic', 'warn', `Relance écartée (pas meilleure : ${scoreLine(retryReview.scores)}) ; je garde la première retouche, veto résiduel : ${afterVeto.reasons.join(' ; ')}. À toi de trancher (undo possible).`, afterReview.lines.join('\n'));
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      log('critic', 'warn', `Relance impossible (${errorFr(e)}) ; je garde la première retouche. Veto : ${afterVeto.reasons.join(' ; ')}.`);
    }
  } else if (mean(beforeReview.scores) - mean(afterReview.scores) >= 10) {
    // Pas de motif dur, mais une dégradation mesurée nette : Critik le dit,
    // la retouche demandée par Lorenzo reste (c'est son goût qui tranche).
    log('critic', 'warn', `Écoute après retouche : ${scoreDelta}. Dégradation mesurée nette, sans motif dur : je garde ta retouche, à toi de juger à l’oreille (undo possible).`, afterReview.lines.join('\n'));
  } else {
    log('critic', 'done', `Écoute après retouche : ${scoreDelta}${afterVeto.active ? ` (veto : ${afterVeto.reasons.join(' ; ')} — déjà présent avant, ou relance déjà faite)` : ''}.`, afterReview.lines.join('\n'));
  }
  p = { ...p, crew: p.crew ? { ...p.crew, review: afterReview.scores } : p.crew, updatedAt: Date.now() };
  const summary = done.join(', ');
  log('producer', 'done', `Fait : ${summary}.`);
  return { project: p, summary };
}

