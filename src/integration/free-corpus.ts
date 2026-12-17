// Corpus d'entraînement libre et traçable (demande de Lorenzo
// 2026-12-17 : entraîner les agents sur ce qui est libre de droits
// sur internet, « genre YouTube y a plein de beats »).
//
// Règle stricte, sans exception :
// - uniquement des sources dont la licence autorise réellement
//   l'usage, vérifiée et citée par ressource (CC0 / CC BY et
//   équivalents) ; le non-commercial (NC) et le share-alike (SA)
//   sont exclus du corpus automatique pour ne jamais contaminer
//   les morceaux de Lorenzo ;
// - YouTube : la plupart des beats n'y sont PAS libres. Aucun
//   téléchargement, aucun entraînement sur audio protégé, aucun
//   contournement des conditions de la plateforme. Seule une vidéo
//   explicitement sous licence Creative Commons (CC BY sur
//   YouTube), vérifiée au cas par cas ET récupérée par une voie
//   officielle/autorisée, peut entrer en quarantaine — sinon
//   métadonnées publiques seulement si les conditions le permettent ;
// - quarantaine avant usage : provenance + licence + attribution
//   obligatoires, sinon refus dit ;
// - on extrait des caractéristiques générales (grooves,
//   progressions, structures, densités, vélocités), jamais une
//   œuvre copiable ; garde anti-copie (MAXORDER) inchangée.

export type CorpusLicence = 'CC0' | 'CC-BY-4.0' | 'CC-BY-3.0' | 'MIT' | 'Apache-2.0';

export interface CorpusSource {
  id: string;
  name: string;
  licence: CorpusLicence | 'CC-BY-NC-SA-4.0' | 'par-item' | 'youtube-cc-a-verifier';
  attribution: string;
  source: string;
  /** utilisable dans le corpus automatique des agents */
  usable: boolean;
  /** pourquoi, en français honnête */
  note: string;
  kind: 'grooves-midi' | 'notes-timbres' | 'classique-midi' | 'banques-sfz' | 'audio-libre' | 'video';
}

export const FREE_CORPUS_SOURCES: CorpusSource[] = [
  {
    id: 'groove-midi',
    name: 'Groove MIDI Dataset (Google Magenta)',
    licence: 'CC-BY-4.0',
    attribution: 'Groove MIDI Dataset — Google LLC (Magenta), CC BY 4.0',
    source: 'magenta.tensorflow.org/datasets/groove',
    usable: true,
    note: '13,6 h de batterie humaine en MIDI : grooves, micro-timing et vélocités généraux pour l’agent batterie. Attribution conservée.',
    kind: 'grooves-midi',
  },
  {
    id: 'nsynth',
    name: 'NSynth (Google Magenta)',
    licence: 'CC-BY-4.0',
    attribution: 'NSynth — Google, CC BY 4.0',
    source: 'magenta.withgoogle.com/datasets/nsynth',
    usable: true,
    note: 'Notes instrumentales isolées : caractéristiques de timbres généraux pour le sound design, pas des mélodies.',
    kind: 'notes-timbres',
  },
  {
    id: 'musicnet',
    name: 'MusicNet',
    licence: 'CC-BY-4.0',
    attribution: 'MusicNet — CC BY 4.0 (provenance par enregistrement)',
    source: 'Zenodo (enregistrement officiel MusicNet)',
    usable: true,
    note: 'Classique annoté : progressions et structures générales. Provenance vérifiée par enregistrement avant usage.',
    kind: 'classique-midi',
  },
  {
    id: 'maestro',
    name: 'MAESTRO (piano)',
    licence: 'CC-BY-NC-SA-4.0',
    attribution: 'MAESTRO — CC BY-NC-SA 4.0',
    source: 'Magenta (MAESTRO v3)',
    usable: false,
    note: 'Exclu du corpus automatique : licence non commerciale + share-alike, incompatible avec des morceaux que Lorenzo peut vendre.',
    kind: 'classique-midi',
  },
  {
    id: 'fma',
    name: 'Free Music Archive (FMA)',
    licence: 'par-item',
    attribution: 'Selon la licence Creative Commons de chaque morceau',
    source: 'freemusicarchive.org',
    usable: false,
    note: 'Licences variables par morceau (beaucoup de NC/ND) : quarantaine au cas par cas uniquement, jamais en automatique.',
    kind: 'audio-libre',
  },
  {
    id: 'banques-cc0',
    name: 'Banques CC0 déjà cataloguées (VCSL, VSCO2, Karoryfer, FreePats)',
    licence: 'CC0',
    attribution: 'Versilian Studios / Karoryfer Samples / FreePats — CC0',
    source: 'dépôts officiels (voir packs de contenu)',
    usable: true,
    note: 'Instruments enregistrés libres, téléchargés automatiquement : timbres réels pour les agents, aucune œuvre copiée.',
    kind: 'banques-sfz',
  },
  {
    id: 'youtube',
    name: 'YouTube (beats)',
    licence: 'youtube-cc-a-verifier',
    attribution: 'Titre, auteur, source et licence (TASL) si CC BY vérifié',
    source: 'youtube.com',
    usable: false,
    note: 'La plupart des beats YouTube sont protégés : aucun téléchargement ni entraînement dessus, aucun contournement des conditions de la plateforme. Seule une vidéo explicitement Creative Commons (CC BY), vérifiée au cas par cas et récupérée par une voie officielle/autorisée, peut passer en quarantaine.',
    kind: 'video',
  },
];

export interface CorpusItem {
  sourceId: string;
  title: string;
  licence: string;
  attribution: string;
  provenanceUrl: string;
  /** licence relue et vérifiée pour CET item (pas supposée) */
  licenceVerified: boolean;
  /** voie d'accès officielle/autorisée (pas de contournement) */
  officialAccess: boolean;
}

export type QuarantineVerdict =
  | { accepted: true; reason: string }
  | { accepted: false; reason: string };

const USABLE_LICENCES = new Set(['CC0', 'CC0-1.0', 'CC-BY-4.0', 'CC-BY-3.0', 'CC-BY', 'MIT', 'Apache-2.0']);

/**
 * Porte de quarantaine pure et testée : sans provenance, licence
 * vérifiée utilisable et accès officiel, rien n'entre dans le
 * corpus des agents.
 */
export function quarantineVerdict(item: CorpusItem): QuarantineVerdict {
  const source = FREE_CORPUS_SOURCES.find((s) => s.id === item.sourceId);
  if (!item.provenanceUrl.trim()) return { accepted: false, reason: 'Provenance absente : refusé.' };
  if (!item.attribution.trim()) return { accepted: false, reason: 'Attribution absente : refusé.' };
  if (!item.licenceVerified) return { accepted: false, reason: 'Licence non vérifiée pour cet item : quarantaine, pas d’usage.' };
  if (!USABLE_LICENCES.has(item.licence.trim())) {
    return { accepted: false, reason: `Licence « ${item.licence} » non utilisable dans le corpus automatique (NC/SA/ND/propriétaire exclus).` };
  }
  if (!item.officialAccess) {
    return { accepted: false, reason: 'Accès non officiel : aucun contournement des conditions de la plateforme.' };
  }
  if (source && !source.usable && source.id !== 'youtube' && source.id !== 'fma') {
    return { accepted: false, reason: `${source.name} : ${source.note}` };
  }
  return { accepted: true, reason: 'Provenance, licence vérifiée et accès officiel : caractéristiques générales utilisables, attribution conservée.' };
}

/* ------------------------------------------------------------------ */
/* Caractéristiques générales extraites (jamais une œuvre copiable)   */
/* ------------------------------------------------------------------ */

export interface GrooveFeatures {
  /** attaques par mesure, moyenne */
  densityPerBar: number;
  /** écart moyen au pas le plus proche, en pas (micro-timing humain) */
  meanTimingOffsetSteps: number;
  /** part des attaques sur les temps faibles (syncopes) */
  offbeatShare: number;
  /** vélocité moyenne et écart-type (dynamique humaine) */
  velocityMean: number;
  velocitySpread: number;
  /** notes par rôle GM (36 kick, 38 snare, 42 hat…) en part du total */
  roleShares: Record<number, number>;
}

/**
 * Statistiques générales d'un groove MIDI (positions en pas,
 * vélocités 0..1) : ce que l'agent batterie peut apprendre sans
 * copier le pattern d'origine.
 */
export function grooveFeatures(
  notes: Array<{ step: number; velocity: number; pitch: number }>,
  bars: number,
): GrooveFeatures {
  const safeBars = Math.max(1, bars);
  if (!notes.length) {
    return {
      densityPerBar: 0, meanTimingOffsetSteps: 0, offbeatShare: 0,
      velocityMean: 0, velocitySpread: 0, roleShares: {},
    };
  }
  const offsets = notes.map((n) => Math.abs(n.step - Math.round(n.step)));
  const velocities = notes.map((n) => Math.max(0, Math.min(1, n.velocity)));
  const mean = velocities.reduce((a, v) => a + v, 0) / velocities.length;
  const spread = Math.sqrt(
    velocities.reduce((a, v) => a + (v - mean) ** 2, 0) / velocities.length,
  );
  const roleShares: Record<number, number> = {};
  for (const n of notes) roleShares[n.pitch] = Math.round(((roleShares[n.pitch] ?? 0) + 1 / notes.length) * 1000) / 1000;
  return {
    densityPerBar: Math.round((notes.length / safeBars) * 10) / 10,
    meanTimingOffsetSteps: Math.round((offsets.reduce((a, v) => a + v, 0) / offsets.length) * 1000) / 1000,
    offbeatShare: Math.round((notes.filter((n) => Math.round(n.step) % 4 !== 0).length / notes.length) * 1000) / 1000,
    velocityMean: Math.round(mean * 1000) / 1000,
    velocitySpread: Math.round(spread * 1000) / 1000,
    roleShares,
  };
}
