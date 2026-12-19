// Visio, the art director. Before anyone plays a note, Visio decides what the
// beat is about: the lane inside the style, the palette, the colour, the
// detail people will remember, how it grooves, and what each part of the song
// does. Every agent follows this direction: it is what makes the drums, the
// bass, the chords and the melody agree with each other.

import type { ArtDirection, PartKind, ProductionProfile, SectionFx, TrackRole } from '../../core/types';
import type { Rng } from '../../core/random';
import type { ChordRhythm, GenreId, GenreProfile, MelodyStyle } from '../genres';
import { grooveFamily, type Feel, type GrooveFamily } from './groove';
import type { TasteBias } from '../taste';
import { referenceFor, type StyleReference } from './references';
import { scorePresetChoices } from './sounds';
import { inspirationEnergyAt, referenceInspiration } from './reference-inspiration';

export interface Lane {
  name: string;
  /** moods it suits best (empty: any) */
  moods: string[];
  palette: { chords?: string[]; melody?: string[]; counter?: string[] };
  color: string[];
  signature: string;
  melodyStyle?: MelodyStyle;
  chordRhythm?: ChordRhythm;
  /** chords per bar in the hook (0.5 = one chord every two bars) */
  harmonicRhythm?: number;
  /** where the tempo sits in the style's range, -1 .. 1 */
  tempo?: number;
  /** chance of a counter-melody in the hook */
  counter?: number;
}

// ------------------------------------------------------------------ lanes

// PL(chords, melody, counter) : palette d'une lane (absent = undefined).
const PL = (chords?: string[], melody?: string[], counter?: string[]): Lane['palette'] => {
  const palette: Lane['palette'] = {};
  if (chords) palette.chords = chords;
  if (melody) palette.melody = melody;
  if (counter) palette.counter = counter;
  return palette;
};
// LN(name, moods, palette, color, signature, reste?) — fabrique
// positionnelle des lanes (lot E marge bundle), valeurs inchangées.
const LN = (name: string, moods: string[], palette: Lane['palette'], color: string[], signature: string, extra?: Partial<Lane>): Lane =>
  ({ name, moods, palette, color, signature, ...extra });

const LANES: Record<GenreId, Lane[]> = {
  trap: [
    LN('Rap neutre', ['neutre'], PL(['epiano', 'piano', 'pad', 'guitar'], ['pluck', 'piano', 'guitar', 'flute', 'epiano'], ['pad', 'strings']), ['neutre', 'équilibré', 'direct'], 'le rap de base : 808 propre, mélodie claire, aucune couleur forcée', { harmonicRhythm: 1, counter: 0.45 }),
    LN('Cloud rap', ['planant'], PL(['glasspad', 'pad', 'epiano', 'nylon'], ['bells', 'pluck', 'celesta', 'flute', 'harp'], ['choiroo', 'pad', 'glasspad']), ['planant', 'aérien', 'brumeux'], 'arpèges de verre dans une reverb immense, batterie aérée loin derrière', { melodyStyle: 'arp', harmonicRhythm: 0.5, counter: 0.5 }),
    LN('Rap festif', ['énergique', 'joyeux'], PL(['pluck', 'synthkeys', 'organ', 'guitar'], ['marimba', 'pluck', 'brass', 'steelpan', 'flute'], ['pad', 'horns']), ['festif', 'lumineux', 'bounce'], 'plucks qui rebondissent, cuivres courts sur les temps, 808 qui saute', { tempo: 0.3, harmonicRhythm: 1, counter: 0.4 }),
    LN('Trap sombre', ['sombre', 'agressif'], PL(['strings', 'choir', 'darkpad', 'harpsichord', 'pad'], ['bells', 'piano', 'musicbox', 'koto', 'pizzicato', 'celesta'], ['choir', 'strings', 'cello', 'choiroo', 'tubular']), ['sombre', 'cinématique', 'pesant'], '808 longue qui glisse en fin de phrase, rolls de hi-hats en triolets', { harmonicRhythm: 1, counter: 0.6 }),
    LN('Trap mélodique', ['mélancolique', 'chill', 'romantique'], PL(['piano', 'pad', 'strings', 'nylon', 'glasspad'], ['piano', 'guitar', 'flute', 'pluck', 'nylon', 'eguitar', 'harp', 'oud'], ['strings', 'pad', 'cello', 'harp', 'choirmorph']), ['mélancolique', 'aérien', 'émotionnel'], 'une mélodie qui chante, et un contre-chant qui lui répond au refrain', { harmonicRhythm: 1, counter: 0.75 }),
    LN('Plugg', ['joyeux', 'planant', 'chill'], PL(['pad', 'synthkeys', 'glasspad'], ['musicbox', 'bells', 'pluck', 'celesta', 'squarelead'], ['pad', 'choiroo']), ['rêveur', 'brillant', 'insouciant'], 'boîte à musique très aiguë sur une 808 ronde', { tempo: 0.3, harmonicRhythm: 1, counter: 0.3 }),
    LN('Trap épique', ['épique', 'énergique'], PL(['strings', 'choir', 'horns', 'organfull', 'tubular'], ['brass', 'strings', 'bells', 'horns', 'pizzicato'], ['choir', 'strings', 'cello']), ['épique', 'orchestral', 'puissant'], 'cuivres sur les temps forts du refrain, chœurs en nappe', { harmonicRhythm: 1, counter: 0.7 }),
  ],
  drill: [
    LN('Drill UK', ['sombre', 'agressif'], PL(['strings', 'choir', 'darkpad'], ['piano', 'strings', 'bells', 'pizzicato', 'whistle', 'koto'], ['choir', 'strings', 'cello', 'choiroo']), ['froid', 'tendu', 'menaçant'], 'snares décalées, 808 qui glisse sans arrêt, cordes tendues', { melodyStyle: 'sparse', harmonicRhythm: 1, counter: 0.6 }),
    LN('Drill mélodique', ['mélancolique', 'épique'], PL(['piano', 'strings', 'nylon'], ['piano', 'flute', 'guitar', 'nylon', 'whistle', 'glockenspiel'], ['strings', 'choir', 'cello']), ['mélancolique', 'tendu', 'nocturne'], 'un piano triste qui répond aux glissés de la 808', { melodyStyle: 'hook', harmonicRhythm: 1, counter: 0.6 }),
  ],
  boombap: [
    LN('Boom bap soul', ['mélancolique', 'joyeux'], PL(['epiano', 'organ', 'wurli', 'jazzorgan', 'clav'], ['epiano', 'brass', 'flute', 'sax', 'vibraphone', 'harmonica'], ['strings', 'horns', 'harmonica']), ['chaleureux', 'granuleux', 'soulful'], 'kick et snare qui claquent, swing MPC sur les croches', { harmonicRhythm: 1, counter: 0.35 }),
    LN('Boom bap jazzy', ['chill', 'planant', 'romantique'], PL(['epiano', 'piano', 'wurli', 'vibraphone', 'jazzorgan', 'organfull'], ['flute', 'epiano', 'piano', 'sax', 'vibraphone', 'clarinet'], ['pad', 'strings']), ['feutré', 'jazzy', 'nocturne'], 'accords de neuvième au piano électrique, contrebasse qui marche', { harmonicRhythm: 1, counter: 0.3 }),
    LN('Boom bap sombre', ['sombre', 'agressif', 'épique'], PL(['piano', 'strings', 'harpsichord'], ['piano', 'strings', 'cello', 'horns'], ['strings', 'cello']), ['sombre', 'brut', 'new-yorkais'], 'boucle de piano mineur, batterie sèche et lourde', { harmonicRhythm: 1, counter: 0.3 }),
  ],
  lofi: [
    LN('Lo-fi neutre', ['neutre'], PL(['epiano', 'piano', 'wurli', 'nylon'], ['flute', 'epiano', 'guitar', 'kalimba', 'clarinet'], ['pad', 'strings']), ['feutré', 'équilibré', 'direct'], 'le lo-fi de base : accords jazzy feutrés, aucune couleur forcée', { harmonicRhythm: 1, counter: 0.35 }),
    LN('Lo-fi jazzy', ['chill', 'planant'], PL(['epiano', 'wurli', 'vibraphone', 'nylon'], ['flute', 'kalimba', 'musicbox', 'vibraphone', 'sax', 'celesta', 'harmonica', 'mbira'], ['pad', 'choiroo']), ['feutré', 'vinyle', 'nostalgique'], 'craquements de vinyle, accords de septième, batterie paresseuse derrière le temps', { harmonicRhythm: 1, counter: 0.35 }),
    LN('Lo-fi mélancolique', ['mélancolique', 'romantique'], PL(['piano', 'epiano', 'nylon', 'wurli', 'handpan', 'harp'], ['kalimba', 'guitar', 'flute', 'nylon', 'celesta', 'clarinet'], ['pad', 'strings']), ['pluvieux', 'intime', 'nostalgique'], 'piano feutré, mélodie simple qui revient comme un souvenir', { harmonicRhythm: 1, counter: 0.35 }),
  ],
  rnb: [
    LN('R&B neutre', ['neutre'], PL(['epiano', 'pad', 'wurli', 'synthkeys'], ['epiano', 'flute', 'pluck', 'eguitar'], ['pad', 'strings']), ['soyeux', 'équilibré', 'direct'], 'le R&B de base : accords riches, snaps, aucune couleur forcée', { harmonicRhythm: 1, counter: 0.45 }),
    LN('R&B nocturne', ['romantique', 'planant'], PL(['epiano', 'pad', 'wurli', 'glasspad', 'stringmachine', 'fmkeys'], ['epiano', 'bells', 'flute', 'eguitar', 'celesta', 'fmkeys'], ['pad', 'strings', 'choiroo']), ['sensuel', 'nocturne', 'soyeux'], 'accords de neuvième, snaps, 808 douce qui glisse', { harmonicRhythm: 1, counter: 0.5 }),
    LN('Trap soul', ['mélancolique', 'chill'], PL(['pad', 'epiano', 'guitar', 'nylon', 'glasspad'], ['guitar', 'pluck', 'flute', 'nylon', 'eguitar'], ['pad', 'choiroo']), ['mélancolique', 'enveloppant', 'moderne'], 'guitare réverbérée, hi-hats en triolets, basse qui respire', { harmonicRhythm: 1, counter: 0.4 }),
  ],
  afrobeats: [
    LN('Afrobeats solaire', ['joyeux', 'énergique'], PL(['guitar', 'pluck', 'eguitar', 'organ', 'kora'], ['marimba', 'kalimba', 'flute', 'steelpan', 'sax', 'brass', 'balafon', 'kora', 'ngoni'], ['pad', 'horns', 'balafon']), ['solaire', 'chaloupé', 'dansant'], 'guitare highlife, shakers et congas en 3-3-2', { harmonicRhythm: 1, counter: 0.35 }),
    LN('Afro-love', ['romantique', 'chill'], PL(['epiano', 'guitar', 'pad', 'eguitar', 'wurli'], ['flute', 'kalimba', 'guitar', 'sax', 'steelpan'], ['pad', 'strings']), ['doux', 'chaloupé', 'romantique'], 'piano électrique doux, flûte qui répond à la voix', { harmonicRhythm: 1, counter: 0.5 }),
  ],
  amapiano: [
    LN('Amapiano', ['énergique', 'joyeux'], PL(['piano', 'epiano', 'jazzorgan', 'handpan'], ['piano', 'flute', 'whistle', 'sax', 'handpan', 'mbira'], ['pad', 'choiroo']), ['rebondissant', 'jazzy', 'solaire'], 'log drum qui rebondit et glisse, piano jazzy, shakers serrés', { harmonicRhythm: 1, counter: 0.4 }),
    LN('Private school', ['planant', 'chill'], PL(['epiano', 'pad', 'wurli'], ['piano', 'flute', 'sax', 'vibraphone'], ['pad', 'strings']), ['raffiné', 'aérien', 'jazzy'], 'accords riches au piano électrique, log drum discret', { harmonicRhythm: 1, counter: 0.5 }),
  ],
  afrotrap: [
    LN('Afro-trap', [], PL(['pluck', 'guitar', 'synthkeys', 'eguitar'], ['marimba', 'pluck', 'flute', 'kalimba', 'steelpan', 'whistle', 'balafon', 'ngoni'], ['pad']), ['entraînant', 'solaire', 'urbain'], 'percussions africaines sur hi-hats trap, mélodie de marimba en boucle', { harmonicRhythm: 1, counter: 0.3 }),
  ],
  reggaeton: [
    LN('Reggaeton romántico', ['romantique', 'chill'], PL(['piano', 'pluck', 'nylon'], ['pluck', 'flute', 'guitar', 'nylon', 'accordion', 'harmonica'], ['pad', 'strings']), ['sensuel', 'chaud', 'mélodieux'], 'dembow souple, piano et guitare qui dialoguent', { harmonicRhythm: 1, counter: 0.4 }),
    LN('Perreo', ['énergique', 'agressif', 'joyeux', 'sombre'], PL(['synthkeys', 'pluck'], ['lead', 'pluck', 'marimba', 'brass', 'squarelead'], ['pad']), ['dansant', 'percutant', 'nocturne'], 'dembow serré, basse sur chaque kick, plucks qui claquent', { harmonicRhythm: 1, counter: 0.3 }),
  ],
  house: [
    LN('House classique', ['énergique', 'joyeux'], PL(['organ', 'piano', 'houseorgan', 'organfull', 'stringmachine'], ['pluck', 'synthkeys', 'piano', 'brass', 'xylophone'], ['pad', 'strings']), ['euphorique', 'dansant', 'chaleureux'], 'accords en stabs sur le contretemps, open hats qui tirent le groove', { chordRhythm: 'stabs', harmonicRhythm: 1, counter: 0.4 }),
    LN('Deep house', ['planant', 'chill', 'romantique'], PL(['epiano', 'pad', 'wurli', 'glasspad'], ['pluck', 'bells', 'vibraphone', 'sax'], ['pad', 'choiroo']), ['profond', 'feutré', 'nocturne'], 'accords de septième au piano électrique, basse ronde et chaude', { chordRhythm: 'stabs', harmonicRhythm: 1, counter: 0.5 }),
  ],
  ukg: [
    LN('UK garage 2-step', [], PL(['organ', 'epiano', 'synthkeys', 'houseorgan', 'organfull'], ['pluck', 'bells', 'choir', 'choiroo', 'steelpan'], ['pad']), ['sautillant', 'swingué', 'urbain'], '2-step qui saute, accords de neuvième en stabs, basse d’orgue', { harmonicRhythm: 1, counter: 0.4 }),
  ],
  dnb: [
    LN('Liquid', ['planant', 'mélancolique', 'chill'], PL(['pad', 'strings', 'glasspad', 'epiano', 'harp'], ['bells', 'pluck', 'celesta', 'flute', 'vibraphone', 'glockenspiel', 'gender', 'harp'], ['choir', 'choiroo']), ['aérien', 'fluide', 'lumineux'], 'breakbeat léger à 174, nappes qui flottent, basse ronde', { harmonicRhythm: 0.5, counter: 0.5 }),
    LN('Dark drum & bass', ['sombre', 'agressif', 'énergique', 'épique'], PL(['pad', 'strings', 'darkpad'], ['lead', 'bells', 'sawlead', 'cello'], ['choir', 'cello']), ['sombre', 'rapide', 'massif'], 'reese profonde qui gronde sous un breakbeat tranchant', { harmonicRhythm: 0.5, counter: 0.3 }),
  ],
  jerseyclub: [
    LN('Jersey club', [], PL(['synthkeys', 'pluck', 'pad'], ['pluck', 'bells', 'lead', 'squarelead', 'sawlead', 'xylophone'], ['choir', 'choiroo']), ['frénétique', 'rebondissant', 'festif'], 'kicks en rafale « 1, 2, 3-et, 4 », claps qui claquent', { harmonicRhythm: 1, counter: 0.3 }),
  ],
  phonk: [
    LN('Drift phonk', ['agressif', 'énergique'], PL(['strings', 'choir', 'darkpad'], ['drum:cowbell'], ['choir', 'choiroo']), ['saturé', 'agressif', 'nocturne'], 'cowbell en mélodie, 808 saturée, ambiance de course de nuit', { tempo: 0.4, harmonicRhythm: 1, counter: 0.3 }),
    LN('Memphis phonk', ['sombre'], PL(['choir', 'choirmorph', 'strings', 'harpsichord', 'tubular'], ['drum:cowbell', 'bells', 'celesta'], ['choir']), ['sombre', 'brumeux', 'cassette'], 'cowbell lugubre, chœurs, grain de cassette', { tempo: -0.4, harmonicRhythm: 1, counter: 0.4 }),
  ],
  rage: [
    LN('Rage', [], PL(['supersaw', 'supersawcurve', 'pad', 'darkpad'], ['supersaw', 'supersawcurve', 'lead', 'bells', 'sawlead', 'squarelead'], ['pad']), ['saturé', 'frénétique', 'futuriste'], 'leads supersaw saturés en arpèges, 808 énorme', { harmonicRhythm: 1, counter: 0.3 }),
  ],
};

// ------------------------------------------------------------------ feel
//
// priors (lot D) : seuls les styles joués par de vrais batteurs lisent
// les probabilités de placement Groove MIDI. Styles programmés
// (trap/drill/rage/jersey/phonk/afrotrap) et amapiano (log drum absent
// du corpus) restent à 0 : leur grille est une signature, pas un défaut.

const FEELS: Record<GenreId, Feel> = {
  trap: { family: 'hiphop', pocket: 0.12, loose: 0.08, dynamics: 0.55, realGrooves: 0, realFills: 0, swingUnit: 1 },
  drill: { family: 'hiphop', pocket: 0.15, loose: 0.1, dynamics: 0.5, realGrooves: 0, realFills: 0, swingUnit: 1 },
  boombap: { family: 'hiphop', pocket: 0.9, loose: 0.55, dynamics: 0.9, realGrooves: 0.5, realFills: 0.7, priors: 0.8, swingUnit: 2 },
  lofi: { family: 'soul', pocket: 1, loose: 0.6, dynamics: 0.9, realGrooves: 0.35, realFills: 0.5, priors: 0.8, swingUnit: 2 },
  rnb: { family: 'soul', pocket: 0.55, loose: 0.3, dynamics: 0.7, realGrooves: 0.1, realFills: 0.2, priors: 0.6, swingUnit: 1 },
  afrobeats: { family: 'afro', pocket: 0.7, loose: 0.35, dynamics: 0.8, realGrooves: 0.25, realFills: 0.5, priors: 0.45, swingUnit: 1 },
  amapiano: { family: 'afro', pocket: 0.45, loose: 0.25, dynamics: 0.65, realGrooves: 0, realFills: 0.2, swingUnit: 1 },
  afrotrap: { family: 'afro', pocket: 0.3, loose: 0.15, dynamics: 0.6, realGrooves: 0, realFills: 0.15, swingUnit: 1 },
  reggaeton: { family: 'latin', pocket: 0.25, loose: 0.12, dynamics: 0.55, realGrooves: 0, realFills: 0.1, priors: 0.3, swingUnit: 1 },
  house: { family: 'dance', pocket: 0.35, loose: 0.15, dynamics: 0.7, realGrooves: 0, realFills: 0.25, priors: 0.35, swingUnit: 1 },
  ukg: { family: 'dance', pocket: 0.45, loose: 0.2, dynamics: 0.7, realGrooves: 0, realFills: 0.2, priors: 0.5, swingUnit: 1 },
  dnb: { family: 'funk', pocket: 0.5, loose: 0.25, dynamics: 0.8, realGrooves: 0, realFills: 0.4, priors: 0.5, swingUnit: 1 },
  jerseyclub: { family: 'dance', pocket: 0.15, loose: 0.1, dynamics: 0.5, realGrooves: 0, realFills: 0, swingUnit: 1 },
  phonk: { family: 'hiphop', pocket: 0.3, loose: 0.15, dynamics: 0.6, realGrooves: 0, realFills: 0, swingUnit: 1 },
  rage: { family: 'hiphop', pocket: 0.05, loose: 0.05, dynamics: 0.45, realGrooves: 0, realFills: 0, swingUnit: 1 },
};

const FAMILY_FR: Record<GrooveFamily, string> = {
  hiphop: 'hip-hop', funk: 'funk', soul: 'soul / gospel', afro: 'afrobeat / highlife', latin: 'latin / afro-cubain', reggae: 'reggae', dance: 'dance', pop: 'pop',
};

// ------------------------------------------------------------------ forms

export type DrumMode = 'full' | 'light' | 'sparse' | 'build' | 'intro' | 'none';

/** What one part of the song does. */
export interface PartPlan {
  /** key of the part in the form (hook, verse, verse2...) */
  id: string;
  kind: PartKind;
  name: string;
  /** length of the pattern in bars */
  bars: number;
  energy: number;
  drums: DrumMode;
  bass: boolean;
  chords: 'full' | 'sustain' | 'none';
  melody: 'full' | 'thin' | 'variation' | 'none';
  counter: boolean;
  /** open hats, percussion, cymbals */
  extras: boolean;
  harmony: 'main' | 'contrast';
  /** last bar leads to the next part (dominant, fill, cut) */
  turnaround: boolean;
  /** drums switch up against the previous part of the same kind */
  switchUp?: boolean;
}

export interface SectionPlan {
  part: string;
  name: string;
  bars: number;
  fx: SectionFx;
}

export interface Form {
  id: string;
  parts: PartPlan[];
  sections: SectionPlan[];
}

type PartSeed = Omit<PartPlan, 'id' | 'counter'> & { counter?: boolean };

function part(id: string, p: PartSeed): PartPlan {
  return { id, counter: false, ...p };
}

const FULL = { drums: 'full', bass: true, chords: 'full', melody: 'full', extras: true, harmony: 'main', turnaround: false } as const;

function hiphopForm(): Form {
  return {
    id: 'hiphop',
    parts: [
      part('hook', { ...FULL, kind: 'hook', name: 'Refrain', bars: 8, energy: 0.9, counter: true }),
      part('verse', { ...FULL, kind: 'verse', name: 'Couplet', bars: 16, energy: 0.62, drums: 'light', melody: 'thin', extras: false, turnaround: true }),
      part('verse2', { ...FULL, kind: 'verse', name: 'Couplet 2', bars: 16, energy: 0.7, drums: 'light', melody: 'full', extras: false, turnaround: true, switchUp: true }),
      // A' : le refrain revient varié (batterie switch-up, contre-chant
      // différé), le refrain final rejoue A — identité, surprise, retour
      part('hook2', { ...FULL, kind: 'hook', name: 'Refrain 2', bars: 8, energy: 0.94, counter: true, switchUp: true }),
      part('intro', { ...FULL, kind: 'intro', name: 'Intro', bars: 8, energy: 0.3, drums: 'intro', bass: false, chords: 'sustain', melody: 'thin', extras: false, turnaround: true }),
      part('bridge', { ...FULL, kind: 'bridge', name: 'Pont', bars: 8, energy: 0.42, drums: 'sparse', bass: false, chords: 'sustain', melody: 'variation', counter: true, extras: false, harmony: 'contrast', turnaround: true }),
      part('outro', { ...FULL, kind: 'outro', name: 'Outro', bars: 8, energy: 0.25, drums: 'none', bass: false, chords: 'sustain', melody: 'thin', extras: false }),
    ],
    sections: [
      { part: 'intro', name: 'Intro', bars: 8, fx: { filterSweep: true, dropLastBeat: true } },
      { part: 'hook', name: 'Refrain', bars: 8, fx: { impact: true, swell: true } },
      { part: 'verse', name: 'Couplet 1', bars: 16, fx: { dropLastBeat: true } },
      { part: 'hook2', name: 'Refrain 2', bars: 8, fx: { impact: true, swell: true } },
      { part: 'verse2', name: 'Couplet 2', bars: 16, fx: { dropLastBeat: true } },
      { part: 'bridge', name: 'Pont', bars: 8, fx: { riser: true, dropLastBeat: true } },
      { part: 'hook', name: 'Refrain final', bars: 8, fx: { impact: true, swell: true } },
      { part: 'outro', name: 'Outro', bars: 8, fx: { fadeOut: true } },
    ],
  };
}

function sampleForm(): Form {
  return {
    id: 'sample',
    parts: [
      part('hook', { ...FULL, kind: 'hook', name: 'Refrain', bars: 8, energy: 0.88, counter: true }),
      part('verse', { ...FULL, kind: 'verse', name: 'Couplet', bars: 16, energy: 0.7, melody: 'thin', extras: false, turnaround: true }),
      part('verse2', { ...FULL, kind: 'verse', name: 'Couplet 2', bars: 16, energy: 0.74, melody: 'thin', extras: true, turnaround: true, switchUp: true }),
      part('hook2', { ...FULL, kind: 'hook', name: 'Refrain 2', bars: 8, energy: 0.92, counter: true, switchUp: true }),
      part('intro', { ...FULL, kind: 'intro', name: 'Intro', bars: 4, energy: 0.3, drums: 'none', bass: false, chords: 'sustain', melody: 'thin', extras: false, turnaround: true }),
      part('bridge', { ...FULL, kind: 'bridge', name: 'Pont', bars: 4, energy: 0.45, drums: 'sparse', bass: false, chords: 'sustain', melody: 'variation', extras: false, harmony: 'contrast', turnaround: true }),
      part('outro', { ...FULL, kind: 'outro', name: 'Outro', bars: 4, energy: 0.25, drums: 'none', bass: false, chords: 'sustain', melody: 'thin', extras: false }),
    ],
    sections: [
      { part: 'intro', name: 'Intro', bars: 4, fx: { dropLastBeat: true } },
      { part: 'verse', name: 'Couplet 1', bars: 16, fx: { impact: true, dropLastBeat: true } },
      { part: 'hook', name: 'Refrain', bars: 8, fx: { swell: true } },
      { part: 'verse2', name: 'Couplet 2', bars: 16, fx: { dropLastBeat: true } },
      { part: 'hook2', name: 'Refrain 2', bars: 8, fx: { swell: true } },
      { part: 'bridge', name: 'Pont', bars: 4, fx: { dropLastBeat: true } },
      { part: 'hook', name: 'Refrain final', bars: 8, fx: { impact: true } },
      { part: 'outro', name: 'Outro', bars: 4, fx: { fadeOut: true } },
    ],
  };
}

function popForm(): Form {
  return {
    id: 'pop',
    parts: [
      part('hook', { ...FULL, kind: 'hook', name: 'Refrain', bars: 8, energy: 0.9, counter: true }),
      part('verse', { ...FULL, kind: 'verse', name: 'Couplet', bars: 16, energy: 0.6, drums: 'light', melody: 'thin', extras: false, turnaround: true }),
      part('verse2', { ...FULL, kind: 'verse', name: 'Couplet 2', bars: 16, energy: 0.66, drums: 'light', melody: 'thin', extras: true, turnaround: true, switchUp: true }),
      part('hook2', { ...FULL, kind: 'hook', name: 'Refrain 2', bars: 8, energy: 0.94, counter: true, switchUp: true }),
      part('intro', { ...FULL, kind: 'intro', name: 'Intro', bars: 8, energy: 0.35, drums: 'intro', bass: false, chords: 'sustain', melody: 'thin', extras: false, turnaround: true }),
      part('bridge', { ...FULL, kind: 'bridge', name: 'Pont', bars: 8, energy: 0.45, drums: 'sparse', bass: true, chords: 'sustain', melody: 'variation', counter: true, extras: false, harmony: 'contrast', turnaround: true }),
      part('outro', { ...FULL, kind: 'outro', name: 'Outro', bars: 8, energy: 0.3, drums: 'none', bass: false, chords: 'sustain', melody: 'thin', extras: false }),
    ],
    sections: [
      { part: 'intro', name: 'Intro', bars: 8, fx: { filterSweep: true, dropLastBeat: true } },
      { part: 'verse', name: 'Couplet 1', bars: 16, fx: { dropLastBeat: true } },
      { part: 'hook', name: 'Refrain', bars: 8, fx: { impact: true, swell: true } },
      { part: 'verse2', name: 'Couplet 2', bars: 16, fx: { dropLastBeat: true } },
      { part: 'hook2', name: 'Refrain 2', bars: 8, fx: { impact: true, swell: true } },
      { part: 'bridge', name: 'Pont', bars: 8, fx: { riser: true, dropLastBeat: true } },
      { part: 'hook', name: 'Refrain final', bars: 8, fx: { impact: true, swell: true } },
      { part: 'outro', name: 'Outro', bars: 8, fx: { fadeOut: true } },
    ],
  };
}

function clubForm(short: boolean): Form {
  const parts = [
    part('drop', { ...FULL, kind: 'drop', name: 'Drop', bars: 8, energy: 1, counter: true }),
    part('drop2', { ...FULL, kind: 'drop', name: 'Drop 2', bars: 8, energy: 1, counter: true, switchUp: true }),
    part('intro', { ...FULL, kind: 'intro', name: 'Intro', bars: 8, energy: 0.4, drums: 'intro', bass: false, chords: 'none', melody: 'none', extras: false, turnaround: true }),
    part('build', { ...FULL, kind: 'build', name: 'Montée', bars: 8, energy: 0.6, drums: 'build', bass: false, chords: 'sustain', melody: 'variation', extras: false, turnaround: true }),
    // Break club : groove dépouillé + basse ronde, pas un vide
    // harmonique — mesuré inf4 : lift drop/break 2,6-6,2 (arranger
    // 72-75 sur tout le club/dnb) parce que le break coupait
    // batterie ET basse pendant 8 mesures.
    part('break', { ...FULL, kind: 'break', name: 'Break', bars: 8, energy: 0.42, drums: 'sparse', bass: true, chords: 'sustain', melody: 'variation', counter: true, extras: false, harmony: 'contrast', turnaround: true }),
    part('outro', { ...FULL, kind: 'outro', name: 'Outro', bars: 8, energy: 0.4, drums: 'light', bass: true, chords: 'none', melody: 'none', extras: false }),
  ];
  const sections: SectionPlan[] = short
    ? [
        { part: 'intro', name: 'Intro', bars: 8, fx: { filterSweep: true, dropLastBeat: true } },
        { part: 'drop', name: 'Drop', bars: 16, fx: { impact: true, swell: true } },
        { part: 'break', name: 'Break', bars: 8, fx: { riser: true, dropLastBeat: true } },
        { part: 'drop2', name: 'Drop 2', bars: 16, fx: { impact: true, swell: true } },
        { part: 'outro', name: 'Outro', bars: 8, fx: { fadeOut: true } },
      ]
    : [
        { part: 'intro', name: 'Intro', bars: 16, fx: { filterSweep: true, dropLastBeat: true } },
        { part: 'build', name: 'Montée', bars: 8, fx: { riser: true, filterSweep: true, dropLastBeat: true } },
        { part: 'drop', name: 'Drop', bars: 16, fx: { impact: true, swell: true } },
        { part: 'break', name: 'Break', bars: 8, fx: { dropLastBeat: true } },
        { part: 'build', name: 'Montée 2', bars: 8, fx: { riser: true, dropLastBeat: true } },
        { part: 'drop2', name: 'Drop 2', bars: 16, fx: { impact: true, swell: true } },
        { part: 'outro', name: 'Outro', bars: 16, fx: { fadeOut: true } },
      ];
  return { id: short ? 'clubShort' : 'club', parts: short ? parts.filter((p) => p.id !== 'build') : parts, sections };
}

function loopForm(): Form {
  return {
    id: 'loop',
    parts: [part('loop', { ...FULL, kind: 'loop', name: 'Boucle', bars: 8, energy: 0.85, counter: true })],
    sections: [{ part: 'loop', name: 'Boucle', bars: 8, fx: {} }],
  };
}

const FORM_OF: Record<GenreId, () => Form> = {
  trap: hiphopForm, drill: hiphopForm, afrotrap: hiphopForm, phonk: hiphopForm, rage: hiphopForm,
  boombap: sampleForm, lofi: sampleForm,
  rnb: popForm, afrobeats: popForm, reggaeton: popForm,
  house: () => clubForm(false), ukg: () => clubForm(false), amapiano: () => clubForm(false), dnb: () => clubForm(false),
  jerseyclub: () => clubForm(true),
};

// ------------------------------------------------------------------ plan

export interface Direction {
  lane: Lane;
  palette: { chords?: string; melody?: string; counter?: string };
  feel: Feel;
  harmonicRhythm: number;
  melodyStyle: MelodyStyle;
  chordRhythm: ChordRhythm;
  /** the hook gets a counter-melody */
  counter: boolean;
  form: Form;
  art: ArtDirection;
}

export interface DirectionOptions {
  energy: number;
  complexity: number;
  structure: 'loop' | 'song';
  /** instrument asked for in the prompt */
  melodyPreset?: string;
  /** the beat is built around a melodic sample */
  melodicSample?: boolean;
  /** what the user liked before */
  taste?: TasteBias;
  /** morceau de référence mesuré : structure/énergie inspirent la forme */
  referenceProfile?: ProductionProfile;
  /** sous-genre réglé par Lorenzo : lane imposée (palette/couleur/signature) */
  laneName?: string;
  /** sous-genre : rythme harmonique imposé (accords par mesure) */
  harmonicRhythm?: number;
}

/** The song form of a style (or the 8-bar loop). */
export function formFor(genreId: GenreId, structure: 'loop' | 'song'): Form {
  return structure === 'song' ? (FORM_OF[genreId] ?? hiphopForm)() : loopForm();
}

export function lanesOf(genreId: GenreId): Lane[] {
  return LANES[genreId] ?? [];
}

export function feelOf(genreId: GenreId): Feel {
  return FEELS[genreId] ?? FEELS.trap;
}

function pickLane(genre: GenreProfile, mood: string, rng: Rng, taste?: TasteBias): Lane {
  const lanes = LANES[genre.id] ?? [];
  if (lanes.length === 0) {
    return LN(genre.name, [], {}, [mood], genre.description);
  }
  return rng.weighted(lanes.map((l) => [l, (l.moods.length === 0 ? 1
    : l.moods.includes(mood) ? 4
    // la lane neutre est la base sans couleur : elle ne fuit pas dans
    // les ambiances colorées (sinon « mélancolique » sonne neutre)
    : l.moods.length === 1 && l.moods[0] === 'neutre' ? 0.05 : 0.5) * (taste?.lanes[l.name] ?? 1)] as const));
}

/**
 * Timbres that smile whatever the notes (music box, kalimba, steel pan,
 * marimba, whistle): a dark or melancholic beat rarely takes them, a joyful
 * one more often.
 */
const BRIGHT_TIMBRES = new Set(['musicbox', 'kalimba', 'steelpan', 'marimba', 'whistle']);
const DARK = new Set(['sombre', 'agressif', 'mélancolique', 'épique']);

function pickFrom(
  list: string[] | undefined, fallback: string[] | undefined, rng: Rng,
  taste?: TasteBias, mood = '', role: TrackRole = 'melody', chosen: string[] = [],
  genreId?: GenreId,
): string | undefined {
  const pool = list && list.length ? list : fallback;
  if (!pool || pool.length === 0) return undefined;
  // choix scoré vague 4 : registre/masquage/diversité/goût/ambiance,
  // tirage pondéré par le score (variété gardée, raisons journalisées)
  const scored = scorePresetChoices(pool, { role, mood, chosen, tasteWeights: taste?.presets, genreId });
  const moodWeight = (x: string) => (BRIGHT_TIMBRES.has(x) ? (DARK.has(mood) ? 0.2 : mood === 'joyeux' ? 1.6 : 1) : 1);
  return rng.weighted(scored.map((sc) => [
    sc.preset,
    Math.exp(Math.max(-1.6, Math.min(1.6, sc.total)) * 0.55) * moodWeight(sc.preset),
  ] as const));
}

/** Describes the song plan in one line: "Intro filtrée → Refrain (plein) → ..." */
function planLine(form: Form): string[] {
  const byId = new Map(form.parts.map((p) => [p.id, p]));
  return form.sections.map((s) => {
    const p = byId.get(s.part)!;
    const what: string[] = [];
    if (p.drums === 'none') what.push('sans batterie');
    else if (p.drums === 'intro') what.push('batterie en approche');
    else if (p.drums === 'sparse') what.push('batterie dépouillée');
    else if (p.drums === 'build') what.push('roulement qui accélère');
    else if (p.drums === 'light') what.push('batterie allégée');
    if (p.counter) what.push('contre-chant');
    if (p.harmony === 'contrast') what.push('nouvelle couleur harmonique');
    if (s.fx.filterSweep) what.push('filtre qui s’ouvre');
    if (s.fx.fadeOut) what.push('fondu');
    if (s.fx.dropLastBeat) what.push('coupure avant la suite');
    return `${s.name} (${s.bars})${what.length ? ` : ${what.join(', ')}` : ''}`;
  });
}

/**
 * How far the energy moves between the quiet and the loud bars, as heard in the
 * productions of the style: groove styles (afro, R&B, dancehall) keep the
 * drums and the bass almost everywhere; hip-hop verses breathe under the hook.
 */
function shapeContrast(form: Form, ref: StyleReference | null): string | null {
  if (!ref) return null;
  const range = ref.energyRangeDb.median;
  const parts = new Map(form.parts.map((p) => [p.id, p]));
  if (form.id === 'pop' && range < 7.5) {
    const intro = parts.get('intro');
    const bridge = parts.get('bridge');
    const outro = parts.get('outro');
    if (intro) {
      // a short intro that already grooves: four bars, the bass and a light kit
      intro.bars = Math.min(intro.bars, 4);
      intro.bass = true;
      if (intro.drums === 'none' || intro.drums === 'intro') intro.drums = 'sparse';
      for (const sec of form.sections) if (sec.part === 'intro') sec.bars = Math.min(sec.bars, intro.bars);
    }
    if (bridge) {
      bridge.bass = true;
      if (bridge.drums === 'none') bridge.drums = 'sparse';
    }
    if (outro) {
      outro.drums = 'sparse';
      outro.bass = true;
    }
    return `D’après ${ref.tracks} productions ${ref.style} écoutées, l’énergie ne bouge que d’environ ${Math.round(range)} dB d’un bout à l’autre : intro courte qui groove déjà, pont et outro qui gardent la basse et un peu de batterie.`;
  }
  if (form.id === 'sample' && range >= 6) {
    for (const p of form.parts) if (p.kind === 'verse' && p.drums === 'full') p.drums = 'light';
    return `D’après ${ref.tracks} productions ${ref.style} écoutées, les couplets respirent sous le refrain (environ ${Math.round(range)} dB d’écart) : batterie allégée dans les couplets.`;
  }
  return null;
}


/**
 * Forme inspirée par la référence (vague 2) : l'ordre et les rôles des
 * sections restent ceux du genre, mais leurs longueurs relatives et
 * l'énergie des parties suivent, en mélange borné, la respiration mesurée
 * du morceau donné (positions relatives, longueurs arrondies à 4 mesures).
 * Aucune longueur exacte, aucun accord, aucune batterie n'est copié.
 */
function shapeFromReference(form: Form, profile: ProductionProfile): string | null {
  const insp = referenceInspiration(profile);
  if (!insp.usable) return `Référence : ${insp.summary}.`;
  const total = form.sections.reduce((a, x) => a + x.bars, 0);
  if (form.sections.length > 1 && total > 0) {
    let cursor = 0;
    const spans = form.sections.map((sec) => {
      const at = cursor / total;
      cursor += sec.bars;
      return { sec, at, share: sec.bars / total };
    });
    // Part cible : densité de sections de la référence à cette position,
    // mélangée 50/50 avec la part du genre, puis renormalisée au total.
    const raw = spans.map(({ at, share }) => {
      const refShare = insp.sections
        .filter((r) => at >= r.at - 0.001 && at < r.at + r.share + 0.001)
        .reduce((a, r) => a + Math.min(r.share, 0.34), 0);
      const density = refShare > 0 ? share / Math.max(0.04, refShare) : 1;
      return share * (0.5 + 0.5 * Math.max(0.45, Math.min(2.2, density)));
    });
    const rawTotal = raw.reduce((a, v) => a + v, 0) || 1;
    spans.forEach(({ sec }, i) => {
      const bars = Math.round(((raw[i]! / rawTotal) * total) / 4) * 4;
      sec.bars = Math.max(4, Math.min(24, bars));
    });
    // Énergie des parties : courbe mesurée à la position de leur 1re section.
    const firstAt = new Map<string, number>();
    let pos = 0;
    const newTotal = form.sections.reduce((a, x) => a + x.bars, 0) || 1;
    for (const sec of form.sections) {
      if (!firstAt.has(sec.part)) firstAt.set(sec.part, (pos + sec.bars / 2) / newTotal);
      pos += sec.bars;
    }
    for (const part of form.parts) {
      const at = firstAt.get(part.id);
      if (at === undefined) continue;
      const target = 0.15 + 0.85 * inspirationEnergyAt(insp, at);
      part.energy = Math.round(Math.max(0.1, Math.min(1, part.energy * 0.45 + target * 0.55)) * 1000) / 1000;
    }
  } else {
    for (const part of form.parts) {
      const target = 0.15 + 0.85 * insp.meanEnergy01;
      part.energy = Math.round(Math.max(0.1, Math.min(1, part.energy * 0.6 + target * 0.4)) * 1000) / 1000;
    }
  }
  return `Référence : ${insp.summary} — longueurs de sections et énergies des parties inspirées de cette respiration (ordre du genre conservé, rien de copié).`;
}

/**
 * Pool de lane dosé fusion (lot A) : sans paletteBlend, la palette de
 * lane telle quelle ; en fusion genre×genre, les presets du genre B
 * entrent dans le pool en duplication pondérée par sa part — avant,
 * une fusion à 75 % gardait le timbre de la lane A.
 */
function blendedPool(
  lanePool: string[] | undefined,
  genre: GenreProfile,
  role: 'melody' | 'chords' | 'counter',
): string[] | undefined {
  const blend = genre.paletteBlend;
  if (!blend || !lanePool?.length) return lanePool;
  const copies = (share: number) => Math.round(4 * share);
  const expand = (xs: string[], n: number) =>
    Array.from({ length: n }, () => [...new Set(xs)]).flat();
  const pool = [
    ...expand(lanePool, copies(1 - blend.share)),
    ...expand(blend[role], copies(blend.share)),
  ];
  return pool.length ? pool : lanePool;
}

/** Visio writes the art direction of a new beat. */
export function planDirection(genre: GenreProfile, mood: string, rng: Rng, o: DirectionOptions): Direction {
  const lane = (o.laneName ? (LANES[genre.id] ?? []).find((l) => l.name === o.laneName) : undefined)
    ?? pickLane(genre, mood, rng, o.taste);
  const melodyPool = blendedPool(lane.palette.melody, genre, 'melody');
  const chordsPool = blendedPool(lane.palette.chords, genre, 'chords');
  const counterPool = blendedPool(lane.palette.counter, genre, 'counter');
  const melody = o.melodyPreset ?? pickFrom(melodyPool, genre.melody?.presets, rng, o.taste, mood, 'melody', [], genre.id);
  const chords = pickFrom(chordsPool, genre.chords?.presets, rng, o.taste, mood, 'chords', melody ? [melody] : [], genre.id);
  const counterPreset = pickFrom(counterPool, genre.counter?.presets, rng, o.taste, mood, 'counter',
    [melody, chords].filter((x): x is string => !!x), genre.id);
  const feel = { ...feelOf(genre.id) };
  // a busier, more adventurous brief loosens the drummer a little
  feel.loose = Math.min(1, feel.loose * (0.8 + o.complexity * 0.4));
  const counter = !!counterPreset && rng.chance(Math.min(0.95, (lane.counter ?? 0.4) + (o.complexity - 0.5) * 0.3));
  const form = o.structure === 'song' ? (FORM_OF[genre.id] ?? hiphopForm)() : loopForm();
  for (const p of form.parts) {
    p.energy = Math.max(0.1, Math.min(1, p.energy + (o.energy - 0.5) * 0.25));
    if (!counter) p.counter = false;
    // a melodic sample carries the music: no extra melody in the verses
    if (o.melodicSample && p.kind === 'verse') p.melody = 'none';
  }
  const contrastNote = o.structure === 'song' ? shapeContrast(form, referenceFor(genre.id)) : null;
  const referenceNote = o.referenceProfile ? shapeFromReference(form, o.referenceProfile) : null;
  const melodyStyle = lane.melodyStyle ?? genre.melody?.style ?? 'hook';
  const chordRhythm = lane.chordRhythm ?? genre.chords?.rhythm ?? 'sustain';
  // anti-cartoon : trap mélancolique et amapiano respirent sur un accord
  // toutes les deux mesures (rythme harmonique 0,5) quand la lane ne
  // l'impose pas déjà — moins de changements = moins d'agitation enfantine
  const laneHarmonicRhythm = (genre.id === 'amapiano' || (genre.id === 'trap' && mood === 'mélancolique'))
    ? Math.min(lane.harmonicRhythm ?? 1, 0.5)
    : lane.harmonicRhythm ?? 1;
  // Rythme harmonique mesuré sur la référence : mélange borné avec la lane.
  const refHarmonicRhythm = o.referenceProfile
    ? referenceInspiration(o.referenceProfile).harmonicRhythm : null;
  const harmonicRhythm = o.harmonicRhythm !== undefined
    ? o.harmonicRhythm
    : refHarmonicRhythm !== null
      ? Math.max(0.5, Math.min(2, Math.round(((laneHarmonicRhythm + refHarmonicRhythm) / 2) * 2) / 2))
      : laneHarmonicRhythm;
  const fam = grooveFamily(feel.family);

  const palette: Partial<Record<TrackRole, string>> = {};
  if (chords) palette.chords = chords;
  if (melody) palette.melody = melody;
  if (counter && counterPreset) palette.counter = counterPreset;

  const scoredNotes = ([
    ['mélodie', melody, melodyPool ?? genre.melody?.presets, 'melody', []],
    ['accords', chords, chordsPool ?? genre.chords?.presets, 'chords', melody ? [melody] : []],
    ['contre-chant', counterPreset, counterPool ?? genre.counter?.presets, 'counter',
      [melody, chords].filter((x): x is string => !!x)],
  ] as const).flatMap(([label, preset, pool, role, chosen]) => {
    if (!preset || !pool?.length) return [];
    const sc = scorePresetChoices(pool, { role, mood, chosen: [...chosen], tasteWeights: o.taste?.presets, genreId: genre.id })
      .find((x) => x.preset === preset);
    return sc ? [`Choix ${label} scoré : ${sc.reason} (total ${sc.total.toFixed(2)}).`] : [];
  });
  const notes = [
    `Direction : ${lane.name}. Couleur ${lane.color.join(', ')}.`,
    `Signature : ${lane.signature}.`,
    ...scoredNotes,
    `Groove appris sur ${fam.bars} mesures de vrais batteurs (${FAMILY_FR[feel.family]}) : ${Math.round(feel.pocket * 100)} % de leur placement, ${Math.round(feel.dynamics * 100)} % de leurs nuances${feel.swingUnit === 2 ? ', swing sur les croches' : ''}.`,
    ...(contrastNote ? [contrastNote] : []),
    ...(referenceNote ? [referenceNote] : []),
    'Règles pour l’équipe : tout le monde suit la même grille ; notes d’accord sur les temps forts ; la mélodie reste au-dessus des accords ; la basse tombe avec le kick ; une variation toutes les 4 mesures, un fill toutes les 8 ; le refrain est la partie la plus dense, il revient varié (A′) avant le retour final, et un silence dramatique précède chaque refrain/drop.',
  ];
  const art: ArtDirection = {
    lane: lane.name,
    color: lane.color,
    signature: lane.signature,
    palette,
    feel: { family: feel.family, pocket: feel.pocket, loose: Math.round(feel.loose * 100) / 100, dynamics: feel.dynamics, realGrooves: feel.realGrooves, realFills: feel.realFills },
    harmonicRhythm,
    plan: planLine(form),
    notes,
  };
  return { lane, palette: { chords, melody, counter: counter ? counterPreset : undefined }, feel, harmonicRhythm, melodyStyle, chordRhythm, counter, form, art };
}
