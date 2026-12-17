// Sous-genres réglables par Lorenzo (2026-12-17) : « rap mélancolique
// c'est de base ? Moi je veux juste rap et les sous domaines on devrait
// pouvoir les régler à notre guise dans l'App ».
//
// Le rap de base est NEUTRE : mélancolique, sombre, drill, cloud, boom
// bap, festif… sont des sous-domaines que Lorenzo règle à sa guise (1
// tap, intensité réglable, verrou possible), pas une couleur figée.
// Même principe décliné pour afro / club / latin quand c'est pertinent.
// Lot A « infinité » (2026-12-17) : extension aux genres restés sans
// sous-domaine — famille soul (R&B + lo-fi), jersey club, phonk, rage,
// private school amapiano, latin sombre. Les 15 genres du catalogue
// ont désormais au moins un sous-genre réglable et entraînable.
//
// Un sous-genre n'est pas un filtre d'humeur : c'est une GRAMMAIRE —
// batterie (rolls, ghost, fills, humanize, swing), basse (glide, sauts
// d'octave), harmonie (famille de gamme, taille d'accords, rythme
// harmonique), mélodie (densité, triolets, lane/palette), mix (reverb,
// delay, drive, glue, loudness) — appliquée au profil du genre de base,
// dosée par l'intensité (0 = genre de base presque nu, 1 = grammaire
// pleine), journalisée dans le projet (crew.subgenre) et respectée par
// tous les agents. Sans sous-genre dans le brief, rien ne change :
// l'ancien comportement (rotation/goût) reste la voie automatique.

import type { GenreId, GenreProfile } from './genres';
import type { SubgenreId } from './subgenre-ids';

export type FamilyId = 'rap' | 'afro' | 'club' | 'latin' | 'soul';

export interface Family {
  id: FamilyId;
  label: string;
  /** sous-genre par défaut de la famille (neutre, jamais mélancolique) */
  defaultSubgenre: string;
}

export const FAMILIES: Family[] = [
  { id: 'rap', label: 'Rap', defaultSubgenre: 'rap-neutre' },
  { id: 'afro', label: 'Afro', defaultSubgenre: 'afro-neutre' },
  { id: 'club', label: 'Club / électro', defaultSubgenre: 'club-neutre' },
  { id: 'latin', label: 'Latin', defaultSubgenre: 'latin-neutre' },
  { id: 'soul', label: 'Soul / lo-fi', defaultSubgenre: 'soul-neutre' },
];

/**
 * Grammaire d'un sous-genre, en écarts par rapport au genre de base.
 * Tous les écarts sont multipliés par l'intensité (0..1) avant usage.
 */
export interface SubgenreGrammar {
  /** position dans la plage BPM du genre, -1 (bas) .. 1 (haut) */
  tempoBias: number;
  /** écart d'énergie du brief (-0,3..0,3) */
  energy: number;
  /** écart de complexité du brief (-0,3..0,3) */
  complexity: number;
  /** écart de swing en points de % */
  swing: number;
  /** multiplicateur des rolls de hi-hat (1 = genre de base) */
  rolls: number;
  /** écart de probabilité de ghost snares / fills (0..1) */
  ghostSnares: number;
  fills: number;
  /** écart de humanize (en pas) */
  humanize: number;
  /** écart de glide de la basse 808 (0..1) */
  bassGlide: number;
  /** écart de sauts d'octave de la basse */
  bassOctaveJumps: number;
  /** écart de densité mélodique (0..1) */
  melodyDensity: number;
  /** écart de triolets mélodiques */
  melodyTriplets: number;
  /** écart de taille d'accords (notes par accord, arrondi) */
  chordSize: number;
  /** écart de probabilité de sampling auto */
  sampling: number;
  /** famille de gamme visée par l'harmonie */
  scaleFamily: 'minor' | 'major' | 'balanced';
  /** accords par mesure imposés (0,5 = un accord / 2 mesures) ; absent = lane */
  harmonicRhythm?: number;
  /** mix : écarts appliqués au profil de mix du genre */
  mix: {
    lufs: number;
    reverbSize: number;
    delaySteps: number;
    sidechain: number;
    drumDrive: number;
    bassDrive: number;
    glue: number;
    lofi: number;
  };
}

export interface Subgenre {
  /** typé depuis subgenre-ids.ts : tout id du catalogue y figure (budget bundle) */
  id: SubgenreId;
  family: FamilyId;
  label: string;
  /** une ligne pour l'UI : ce que ça change vraiment */
  description: string;
  /** genre de base dont la grammaire hérite */
  genre: GenreId;
  /** ambiance portée par le sous-genre ('neutre' = aucune couleur forcée) */
  mood: string;
  /** lane de direction verrouillée (palette/couleur/signature) */
  lane?: string;
  grammar: SubgenreGrammar;
}

const G = (g: Partial<Omit<SubgenreGrammar, 'mix'>> & { mix?: Partial<SubgenreGrammar['mix']> }): SubgenreGrammar => ({
  tempoBias: 0, energy: 0, complexity: 0, swing: 0, rolls: 1,
  ghostSnares: 0, fills: 0, humanize: 0, bassGlide: 0, bassOctaveJumps: 0,
  melodyDensity: 0, melodyTriplets: 0, chordSize: 0, sampling: 0,
  scaleFamily: 'balanced',
  ...g,
  mix: {
    lufs: 0, reverbSize: 0, delaySteps: 0, sidechain: 0,
    drumDrive: 0, bassDrive: 0, glue: 0, lofi: 0, ...(g.mix ?? {}),
  },
});

export const SUBGENRES: Subgenre[] = [
  // ------------------------------------------------------------- rap
  {
    id: 'rap-neutre', family: 'rap', label: 'Rap neutre',
    description: 'Le rap de base, sans couleur forcée : ni mélancolique ni sombre, les agents équilibrent.',
    genre: 'trap', mood: 'neutre', lane: 'Rap neutre',
    grammar: G({
      tempoBias: -0.35, rolls: 0.8, bassGlide: -0.1, melodyDensity: -0.05,
      scaleFamily: 'balanced',
      mix: { lufs: -0.5, reverbSize: -0.4, drumDrive: -0.05, bassDrive: -0.1, glue: -0.05 },
    }),
  },
  {
    id: 'rap-melancolique', family: 'rap', label: 'Mélancolique',
    description: 'Piano/guitare qui chante, accords qui respirent 2 mesures, 808 douce, reverb longue.',
    genre: 'trap', mood: 'mélancolique', lane: 'Trap mélodique',
    grammar: G({
      tempoBias: -0.45, energy: -0.12, complexity: 0.05, rolls: 0.7,
      bassGlide: 0.1, bassOctaveJumps: -0.1, melodyDensity: -0.12, chordSize: 1,
      scaleFamily: 'minor', harmonicRhythm: 0.5,
      mix: { lufs: -1.5, reverbSize: 0.9, delaySteps: 3, drumDrive: -0.05, bassDrive: -0.1 },
    }),
  },
  {
    id: 'rap-sombre', family: 'rap', label: 'Sombre',
    description: 'Cordes et chœurs tendus, phrygien, 808 longue, batterie sèche et lourde.',
    genre: 'trap', mood: 'sombre', lane: 'Trap sombre',
    grammar: G({
      tempoBias: -0.15, energy: 0.05, rolls: 1.1, ghostSnares: 0.05,
      bassGlide: 0.15, melodyDensity: -0.1, scaleFamily: 'minor',
      mix: { lufs: 0.5, reverbSize: 0.5, drumDrive: 0.1, bassDrive: 0.15, glue: 0.05 },
    }),
  },
  {
    id: 'rap-drill', family: 'rap', label: 'Drill',
    description: '808 qui glisse sans arrêt, hats en triolets, snares décalées, cordes froides.',
    genre: 'drill', mood: 'sombre', lane: 'Drill UK',
    grammar: G({
      tempoBias: 0.1, energy: 0.1, rolls: 1.15, ghostSnares: 0.1,
      bassGlide: 0.2, melodyDensity: -0.08, melodyTriplets: 0.1,
      scaleFamily: 'minor',
      mix: { lufs: 0.5, reverbSize: 0.3, drumDrive: 0.1, bassDrive: 0.1 },
    }),
  },
  {
    id: 'rap-cloud', family: 'rap', label: 'Cloud',
    description: 'Nappes de verre, arpèges planants, batterie aérée, beaucoup d’air et de delay.',
    genre: 'trap', mood: 'planant', lane: 'Cloud rap',
    grammar: G({
      tempoBias: -0.5, energy: -0.18, complexity: 0.1, swing: 2, rolls: 0.5,
      ghostSnares: -0.05, fills: -0.2, humanize: 0.02, bassGlide: 0.05,
      bassOctaveJumps: -0.15, melodyDensity: -0.3, chordSize: 1,
      scaleFamily: 'balanced', harmonicRhythm: 0.5,
      mix: { lufs: -2, reverbSize: 1.6, delaySteps: 6, sidechain: 0.1, drumDrive: -0.1, bassDrive: -0.15, glue: -0.1 },
    }),
  },
  {
    id: 'rap-boombap', family: 'rap', label: 'Boom bap',
    description: 'Swing MPC, sample soul/jazz découpé, contrebasse qui marche, grain vinyle léger.',
    genre: 'boombap', mood: 'neutre', lane: 'Boom bap soul',
    grammar: G({
      tempoBias: 0, energy: -0.02, complexity: 0.08, swing: 2, rolls: 1,
      ghostSnares: 0.1, humanize: 0.015, sampling: 0.15,
      scaleFamily: 'balanced',
      mix: { lufs: -0.5, reverbSize: -0.2, drumDrive: 0.05, lofi: 0.1, glue: 0.05 },
    }),
  },
  {
    id: 'rap-festif', family: 'rap', label: 'Festif',
    description: 'Bounce lumineux : majeur, plucks et cuivres, rolls en fête, mix qui claque.',
    genre: 'trap', mood: 'énergique', lane: 'Rap festif',
    grammar: G({
      tempoBias: 0.4, energy: 0.18, complexity: -0.05, swing: 1, rolls: 1.35,
      fills: 0.15, bassGlide: -0.15, bassOctaveJumps: 0.15,
      melodyDensity: 0.15, scaleFamily: 'major',
      mix: { lufs: 0.8, reverbSize: -0.6, sidechain: 0.1, drumDrive: 0.1, bassDrive: 0.1, glue: 0.1 },
    }),
  },
  {
    id: 'rap-epique', family: 'rap', label: 'Épique',
    description: 'Cuivres et chœurs de cinéma, harmonique mineur, refrain monumental.',
    genre: 'trap', mood: 'épique', lane: 'Trap épique',
    grammar: G({
      tempoBias: -0.05, energy: 0.12, complexity: 0.1, rolls: 0.9,
      bassGlide: 0.05, melodyDensity: -0.02, chordSize: 1,
      scaleFamily: 'minor',
      mix: { lufs: 0.5, reverbSize: 0.8, drumDrive: 0.08, bassDrive: 0.1, glue: 0.08 },
    }),
  },
  {
    id: 'rap-phonk-drift', family: 'rap', label: 'Phonk drift',
    description: 'Cowbell en mélodie, 808 saturée, tempo haut, course de nuit.',
    genre: 'phonk', mood: 'agressif', lane: 'Drift phonk',
    grammar: G({
      tempoBias: 0.45, energy: 0.15, rolls: 1.2, bassGlide: 0.05,
      bassOctaveJumps: 0.1, melodyDensity: 0.08, scaleFamily: 'minor',
      mix: { lufs: 0.5, reverbSize: -0.3, drumDrive: 0.1, bassDrive: 0.1 },
    }),
  },
  {
    id: 'rap-phonk-memphis', family: 'rap', label: 'Phonk Memphis',
    description: 'Cowbell lugubre, chœurs de cassette, tempo bas, grain lo-fi.',
    genre: 'phonk', mood: 'sombre', lane: 'Memphis phonk',
    grammar: G({
      tempoBias: -0.45, energy: -0.05, rolls: 0.8, humanize: 0.02,
      melodyDensity: -0.08, sampling: 0.1, scaleFamily: 'minor',
      mix: { lufs: -1, reverbSize: 0.7, delaySteps: 3, lofi: 0.2, drumDrive: 0.05 },
    }),
  },
  {
    id: 'rap-rage', family: 'rap', label: 'Rage',
    description: 'Supersaw saturée en arpèges, 808 énorme, rolls frénétiques.',
    genre: 'rage', mood: 'agressif', lane: 'Rage',
    grammar: G({
      tempoBias: 0.3, energy: 0.18, complexity: 0.05, rolls: 1.25,
      fills: 0.1, bassGlide: 0.05, melodyDensity: 0.08, scaleFamily: 'minor',
      mix: { lufs: 0.5, reverbSize: -0.2, drumDrive: 0.08, bassDrive: 0.1, glue: 0.05 },
    }),
  },
  // ------------------------------------------------------------ afro
  {
    id: 'afro-neutre', family: 'afro', label: 'Afro neutre',
    description: 'Groove chaloupé de base, sans couleur forcée.',
    genre: 'afrobeats', mood: 'neutre', lane: 'Afrobeats solaire',
    grammar: G({ tempoBias: -0.1, melodyDensity: -0.03, scaleFamily: 'balanced', mix: { reverbSize: -0.2, lufs: -0.3 } }),
  },
  {
    id: 'afro-solaire', family: 'afro', label: 'Solaire',
    description: 'Guitare highlife, marimba, majeur lumineux, dansant.',
    genre: 'afrobeats', mood: 'joyeux', lane: 'Afrobeats solaire',
    grammar: G({
      tempoBias: 0.25, energy: 0.12, melodyDensity: 0.1, scaleFamily: 'major',
      mix: { lufs: 0.5, reverbSize: -0.3, sidechain: 0.05 },
    }),
  },
  {
    id: 'afro-love', family: 'afro', label: 'Afro-love',
    description: 'Piano électrique doux, flûte qui répond, romantique.',
    genre: 'afrobeats', mood: 'romantique', lane: 'Afro-love',
    grammar: G({
      tempoBias: -0.3, energy: -0.1, melodyDensity: -0.05, chordSize: 1,
      scaleFamily: 'balanced', mix: { lufs: -1, reverbSize: 0.6, delaySteps: 3 },
    }),
  },
  {
    id: 'afro-amapiano', family: 'afro', label: 'Amapiano',
    description: 'Log drum qui rebondit, piano jazzy, shakers serrés.',
    genre: 'amapiano', mood: 'neutre', lane: 'Amapiano',
    grammar: G({ energy: 0.05, bassGlide: 0.08, scaleFamily: 'balanced', mix: { sidechain: 0.05, reverbSize: -0.2 } }),
  },
  {
    id: 'afro-trap', family: 'afro', label: 'Afro-trap',
    description: 'Percussions africaines sur hats trap, 808, marimba en boucle.',
    genre: 'afrotrap', mood: 'énergique', lane: 'Afro-trap',
    grammar: G({
      tempoBias: 0.15, energy: 0.1, rolls: 1.2, bassGlide: 0.1,
      scaleFamily: 'minor', mix: { lufs: 0.5, bassDrive: 0.1 },
    }),
  },
  {
    id: 'afro-private', family: 'afro', label: 'Private school',
    description: 'Amapiano raffiné : accords riches au piano électrique, log drum discret, aérien.',
    genre: 'amapiano', mood: 'planant', lane: 'Private school',
    grammar: G({
      tempoBias: -0.25, energy: -0.12, complexity: 0.08, bassGlide: -0.08,
      melodyDensity: -0.08, chordSize: 1, harmonicRhythm: 0.5,
      scaleFamily: 'balanced',
      mix: { lufs: -1.2, reverbSize: 0.8, delaySteps: 3, sidechain: -0.05, glue: -0.05 },
    }),
  },
  // ------------------------------------------------------------ club
  {
    id: 'club-neutre', family: 'club', label: 'Club neutre',
    description: 'House de base, kick régulier, sans couleur forcée.',
    genre: 'house', mood: 'neutre', lane: 'House classique',
    grammar: G({ tempoBias: -0.1, melodyDensity: -0.03, scaleFamily: 'balanced', mix: { reverbSize: -0.2, lufs: -0.3 } }),
  },
  {
    id: 'club-deep', family: 'club', label: 'Deep house',
    description: 'Accords de septième feutrés, basse ronde, nocturne.',
    genre: 'house', mood: 'planant', lane: 'Deep house',
    grammar: G({
      tempoBias: -0.3, energy: -0.1, chordSize: 1, melodyDensity: -0.08,
      scaleFamily: 'balanced', mix: { lufs: -1, reverbSize: 0.7, glue: -0.05 },
    }),
  },
  {
    id: 'club-garage', family: 'club', label: 'UK garage',
    description: '2-step sautillant et swingué, stabs de neuvième.',
    genre: 'ukg', mood: 'énergique', lane: 'UK garage 2-step',
    grammar: G({ swing: 2, energy: 0.08, scaleFamily: 'minor', mix: { sidechain: 0.05 } }),
  },
  {
    id: 'club-liquid', family: 'club', label: 'Liquid DnB',
    description: 'Breakbeat léger à 174, nappes qui flottent, basse ronde.',
    genre: 'dnb', mood: 'planant', lane: 'Liquid',
    // v7 entraînement : condition la plus faible mesurée (84,5) —
    // mélodie trop éparse (contour 0), reverb 3,7 s qui noie, accords
    // de 2 mesures immobiles. Densité mélodique et rythme harmonique
    // relevés, reverb ramenée à une pièce liquid lisible.
    grammar: G({
      energy: -0.02, melodyDensity: 0.14, chordSize: 1, harmonicRhythm: 1,
      scaleFamily: 'balanced', mix: { lufs: -1, reverbSize: 0.45, bassDrive: -0.1 },
    }),
  },
  {
    id: 'club-dark-dnb', family: 'club', label: 'Dark DnB',
    description: 'Reese profonde qui gronde, breakbeat tranchant.',
    genre: 'dnb', mood: 'sombre', lane: 'Dark drum & bass',
    grammar: G({
      energy: 0.12, ghostSnares: 0.1, scaleFamily: 'minor',
      mix: { lufs: 0.5, drumDrive: 0.1, bassDrive: 0.15 },
    }),
  },
  {
    id: 'club-jersey', family: 'club', label: 'Jersey club',
    description: 'Kicks en rafale « 1, 2, 3-et, 4 », claps qui claquent, énergie de club.',
    genre: 'jerseyclub', mood: 'neutre', lane: 'Jersey club',
    grammar: G({
      tempoBias: 0.1, energy: 0.08, rolls: 1.15, fills: 0.1,
      bassGlide: -0.05, melodyDensity: 0.05, scaleFamily: 'balanced',
      mix: { lufs: 0.3, reverbSize: -0.3, sidechain: 0.05, drumDrive: 0.05 },
    }),
  },
  // ----------------------------------------------------------- latin
  {
    id: 'latin-neutre', family: 'latin', label: 'Latin neutre',
    description: 'Dembow de base, sans couleur forcée.',
    genre: 'reggaeton', mood: 'neutre', lane: 'Reggaeton romántico',
    grammar: G({ tempoBias: -0.1, melodyDensity: -0.03, scaleFamily: 'balanced', mix: { reverbSize: -0.2, lufs: -0.3 } }),
  },
  {
    id: 'latin-romantico', family: 'latin', label: 'Romántico',
    description: 'Dembow souple, piano et guitare qui dialoguent.',
    genre: 'reggaeton', mood: 'romantique', lane: 'Reggaeton romántico',
    grammar: G({
      tempoBias: -0.3, energy: -0.1, chordSize: 1, scaleFamily: 'balanced',
      mix: { lufs: -1, reverbSize: 0.6, delaySteps: 3 },
    }),
  },
  {
    id: 'latin-perreo', family: 'latin', label: 'Perreo',
    description: 'Dembow serré, basse sur chaque kick, plucks qui claquent.',
    genre: 'reggaeton', mood: 'énergique', lane: 'Perreo',
    grammar: G({
      tempoBias: 0.35, energy: 0.18, melodyDensity: 0.1, scaleFamily: 'minor',
      mix: { lufs: 0.8, reverbSize: -0.4, drumDrive: 0.1, bassDrive: 0.1 },
    }),
  },
  {
    id: 'latin-sombre', family: 'latin', label: 'Dembow sombre',
    description: 'Dembow nocturne et tendu, mineur harmonique, basse lourde, peu de lumière.',
    genre: 'reggaeton', mood: 'sombre', lane: 'Perreo',
    grammar: G({
      tempoBias: -0.1, energy: 0.05, melodyDensity: -0.1, bassGlide: 0.1,
      scaleFamily: 'minor',
      mix: { lufs: 0.3, reverbSize: 0.5, drumDrive: 0.08, bassDrive: 0.15 },
    }),
  },
  // ------------------------------------------------------------ soul
  {
    id: 'soul-neutre', family: 'soul', label: 'R&B neutre',
    description: 'Le R&B de base, sans couleur forcée : accords riches, snaps, 808 douce.',
    genre: 'rnb', mood: 'neutre', lane: 'R&B neutre',
    grammar: G({
      tempoBias: -0.15, rolls: 0.85, bassGlide: -0.05, melodyDensity: -0.03,
      scaleFamily: 'balanced',
      mix: { lufs: -0.5, reverbSize: -0.4, drumDrive: -0.03, bassDrive: -0.05 },
    }),
  },
  {
    id: 'soul-nocturne', family: 'soul', label: 'R&B nocturne',
    description: 'Accords de neuvième soyeux, snaps, reverb longue, ambiance de nuit.',
    genre: 'rnb', mood: 'romantique', lane: 'R&B nocturne',
    grammar: G({
      tempoBias: -0.35, energy: -0.12, complexity: 0.08, rolls: 0.7,
      bassGlide: 0.1, melodyDensity: -0.1, chordSize: 1, harmonicRhythm: 0.5,
      scaleFamily: 'balanced',
      mix: { lufs: -1.5, reverbSize: 1, delaySteps: 3, drumDrive: -0.05, bassDrive: -0.08 },
    }),
  },
  {
    id: 'soul-trap-soul', family: 'soul', label: 'Trap soul',
    description: 'Guitare réverbérée, hi-hats en triolets, 808 qui respire, mélancolique.',
    genre: 'rnb', mood: 'mélancolique', lane: 'Trap soul',
    grammar: G({
      tempoBias: 0.05, energy: -0.02, rolls: 1.25, melodyTriplets: 0.12,
      bassGlide: 0.12, melodyDensity: -0.05, scaleFamily: 'minor',
      mix: { lufs: -0.3, reverbSize: 0.6, delaySteps: 3, bassDrive: 0.05 },
    }),
  },
  {
    id: 'soul-lofi-neutre', family: 'soul', label: 'Lo-fi neutre',
    description: 'Le lo-fi de base, sans couleur forcée : accords jazzy feutrés, batterie paresseuse.',
    genre: 'lofi', mood: 'neutre', lane: 'Lo-fi neutre',
    grammar: G({
      tempoBias: -0.1, swing: 1, humanize: 0.01, melodyDensity: -0.03,
      scaleFamily: 'balanced',
      mix: { lufs: -0.5, reverbSize: -0.3, lofi: -0.05, drumDrive: -0.03 },
    }),
  },
  {
    id: 'soul-lofi-jazzy', family: 'soul', label: 'Lo-fi jazzy',
    description: 'Accords de neuvième au piano électrique, swing appuyé, craquements de vinyle.',
    genre: 'lofi', mood: 'chill', lane: 'Lo-fi jazzy',
    grammar: G({
      tempoBias: 0.05, energy: -0.05, complexity: 0.12, swing: 2,
      ghostSnares: 0.08, humanize: 0.02, chordSize: 1, sampling: 0.1,
      scaleFamily: 'balanced',
      mix: { lufs: -0.8, reverbSize: 0.3, lofi: 0.1, glue: 0.05 },
    }),
  },
  {
    id: 'soul-lofi-pluie', family: 'soul', label: 'Lo-fi pluie',
    description: 'Piano feutré sous la pluie, mélodie simple qui revient comme un souvenir.',
    genre: 'lofi', mood: 'mélancolique', lane: 'Lo-fi mélancolique',
    grammar: G({
      tempoBias: -0.4, energy: -0.15, swing: 1, humanize: 0.02,
      melodyDensity: -0.15, chordSize: 1, harmonicRhythm: 0.5,
      scaleFamily: 'minor',
      mix: { lufs: -1.8, reverbSize: 0.9, delaySteps: 3, lofi: 0.15, drumDrive: -0.05 },
    }),
  },
];

export function subgenreById(id: string | undefined): Subgenre | undefined {
  return id ? SUBGENRES.find((s) => s.id === id) : undefined;
}

export function subgenresOf(family: FamilyId): Subgenre[] {
  return SUBGENRES.filter((s) => s.family === family);
}

export function familyOfGenre(genreId: string): FamilyId {
  const hit = SUBGENRES.find((s) => s.genre === genreId);
  return hit?.family ?? 'rap';
}

/** Sous-genre qui correspond à un couple genre+ambiance (rotation auto). */
export function subgenreFor(genreId: string, mood: string): Subgenre | undefined {
  return SUBGENRES.find((s) => s.genre === genreId && s.mood === mood)
    ?? SUBGENRES.find((s) => s.genre === genreId && s.mood === 'neutre');
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

export interface AppliedSubgenre {
  subgenre: Subgenre;
  intensity: number;
  /** profil de genre effectif (grammaire appliquée, id inchangé) */
  profile: GenreProfile;
  energyOffset: number;
  complexityOffset: number;
  tempoBias: number;
  rollsMultiplier: number;
  /** résumé journalisable des écarts réellement appliqués */
  summary: string[];
}

/**
 * Applique la grammaire d'un sous-genre au profil de son genre de base,
 * dosée par l'intensité. Pur et déterministe : même entrée, même profil.
 */
export function applySubgenre(base: GenreProfile, sub: Subgenre, intensityRaw: number): AppliedSubgenre {
  const intensity = clamp01(Number.isFinite(intensityRaw) ? intensityRaw : 0.7);
  const g = sub.grammar;
  const d = (x: number) => x * intensity;
  const summary: string[] = [];
  const note = (label: string, value: number, fmt: (v: number) => string) => {
    if (Math.abs(value) >= 0.005) summary.push(`${label} ${fmt(value)}`);
  };
  const profile: GenreProfile = {
    ...base,
    swing: [
      Math.round(Math.max(50, Math.min(68, base.swing[0] + d(g.swing)))),
      Math.round(Math.max(50, Math.min(68, base.swing[1] + d(g.swing)))),
    ],
    chordSize: [
      Math.max(3, Math.min(5, base.chordSize[0] + Math.round(d(g.chordSize)))),
      Math.max(3, Math.min(5, base.chordSize[1] + Math.round(d(g.chordSize)))),
    ],
    hatRolls: clamp01(base.hatRolls * (1 + d(g.rolls - 1))),
    ghostSnares: clamp01(base.ghostSnares + d(g.ghostSnares)),
    fills: clamp01(base.fills + d(g.fills)),
    humanize: Math.max(0, base.humanize + d(g.humanize)),
    bass: {
      ...base.bass,
      glide: clamp01(base.bass.glide + d(g.bassGlide)),
      octaveJumps: clamp01(base.bass.octaveJumps + d(g.bassOctaveJumps)),
    },
    melody: base.melody ? {
      ...base.melody,
      density: clamp01(base.melody.density + d(g.melodyDensity)),
      triplets: clamp01(base.melody.triplets + d(g.melodyTriplets)),
    } : base.melody,
    sampling: clamp01(base.sampling + d(g.sampling)),
    mix: {
      lufs: Math.max(-16, Math.min(-6, base.mix.lufs + d(g.mix.lufs))),
      lofi: clamp01(base.mix.lofi + d(g.mix.lofi)),
      reverbSize: Math.max(0.4, Math.min(5, base.mix.reverbSize + d(g.mix.reverbSize))),
      delaySteps: Math.max(1, Math.min(12, Math.round(base.mix.delaySteps + d(g.mix.delaySteps)))),
      sidechain: clamp01(base.mix.sidechain + d(g.mix.sidechain)),
      drumDrive: clamp01(base.mix.drumDrive + d(g.mix.drumDrive)),
      bassDrive: clamp01(base.mix.bassDrive + d(g.mix.bassDrive)),
      glue: clamp01(base.mix.glue + d(g.mix.glue)),
    },
  };
  note('tempo', d(g.tempoBias), (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)} % de la plage`);
  note('énergie', d(g.energy), (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)} %`);
  note('rolls hats', d(g.rolls - 1), (v) => `×${(1 + v).toFixed(2)}`);
  note('glide 808', d(g.bassGlide), (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`);
  note('densité mélodie', d(g.melodyDensity), (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`);
  note('reverb', d(g.mix.reverbSize), (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`);
  note('loudness cible', d(g.mix.lufs), (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} LUFS`);
  if (g.scaleFamily !== 'balanced') summary.push(`harmonie ${g.scaleFamily === 'minor' ? 'mineure' : 'majeure'}`);
  if (g.harmonicRhythm !== undefined) summary.push(`1 accord / ${g.harmonicRhythm < 1 ? '2 mesures' : 'mesure'}`);
  return {
    subgenre: sub,
    intensity,
    profile,
    energyOffset: d(g.energy),
    complexityOffset: d(g.complexity),
    tempoBias: d(g.tempoBias),
    rollsMultiplier: 1 + d(g.rolls - 1),
    summary,
  };
}

/**
 * Sous-genre nommé dans une demande libre : « rap » seul = rap neutre
 * (la base, jamais mélancolique figé), les couleurs nommées donnent
 * leur sous-domaine. Source unique pour le producteur et
 * l'intelligence locale.
 */
const SUBGENRE_WORDS: Array<[RegExp, string]> = [
  // lot A : familles soul/club/rap étendues — mots sans ambiguïté
  // seulement (afro/house génériques restent sans sous-genre forcé)
  [/lo.?fi[^.,;]{0,24}(pluie|m[ée]lancol|triste|nostalg)|(pluie|m[ée]lancol)[^.,;]{0,24}lo.?fi/, 'soul-lofi-pluie'],
  [/lo.?fi[^.,;]{0,24}jazz|jazz[^.,;]{0,24}lo.?fi/, 'soul-lofi-jazzy'],
  [/lo.?fi|lofi/, 'soul-lofi-neutre'],
  [/trap ?soul/, 'soul-trap-soul'],
  [/(r\s*&\s*b|r'?n'?b|rnb)[^.,;]{0,24}(nocturne|nuit|romantiq|slow)|(nocturne|romantiq)[^.,;]{0,24}(r\s*&\s*b|r'?n'?b|rnb)/, 'soul-nocturne'],
  [/r\s*&\s*b|r'?n'?b|rnb/, 'soul-neutre'],
  [/memphis/, 'rap-phonk-memphis'],
  [/phonk|drift/, 'rap-phonk-drift'],
  [/\brage\b/, 'rap-rage'],
  [/jersey/, 'club-jersey'],
  [/private ?school/, 'afro-private'],
  [/cloud/, 'rap-cloud'],
  [/boom ?bap|old ?school/, 'rap-boombap'],
  [/drill/, 'rap-drill'],
  [/(rap|trap)[^.,;]{0,24}(festif|bounce|dansant|de f[êe]te)|(festif|bounce)[^.,;]{0,24}(rap|trap)/, 'rap-festif'],
  [/(rap|trap)[^.,;]{0,24}(m[ée]lancol|triste|nostalg)|(m[ée]lancol|triste)[^.,;]{0,24}(rap|trap)/, 'rap-melancolique'],
  [/(rap|trap)[^.,;]{0,24}(sombre|dark|noir)|(sombre|dark)[^.,;]{0,24}(rap|trap)/, 'rap-sombre'],
  [/(rap|trap)[^.,;]{0,24}([ée]pique|cin[ée]ma)|([ée]pique|cin[ée]ma)[^.,;]{0,24}(rap|trap)/, 'rap-epique'],
  [/\brap\b|hip.?hop/, 'rap-neutre'],
];

export function detectSubgenre(text: string): string | undefined {
  const t = text.toLowerCase();
  for (const [re, id] of SUBGENRE_WORDS) if (re.test(t)) return id;
  return undefined;
}
