// Source unique de la crew (vague 5) : les 12 agents ont UN nom, UN rôle,
// UNE couleur partout. Avant, BeatCrew (Visio, Maestro, Kicko…) et CrewOS
// (Nova, Pulse, Kicks…) décrivaient la même équipe sous deux identités :
// Lorenzo voyait deux crews. Ici vivent les identités ; les conseils
// (tips CrewOS) et les compétences détaillées restent chez leurs
// consommateurs, rattachés par `crewosId` / `id`.
//
// Module léger sans import : chargé dès l'accueil, il ne doit tirer ni
// moteur, ni DSP, ni données entraînées.

export type CrewAgentId =
  | 'director' | 'producer' | 'sound' | 'harmony' | 'melody' | 'bass'
  | 'drums' | 'digger' | 'arranger' | 'mix' | 'master' | 'critic';

export interface CrewMember {
  /** id canonique BeatCrew (moteurs, journal, scores) */
  id: CrewAgentId;
  /** id historique CrewOS (modules, missions, workspace persisté) */
  crewosId: string;
  name: string;
  role: string;
  color: string;
  emoji: string;
  /** ce que l'agent fait, affiché sur sa carte BeatCrew */
  skills: string;
  /** spécialité courte affichée dans AgentHub CrewOS */
  specialty: string;
}

export const CREW_ROSTER: CrewMember[] = [
  { id: 'director', crewosId: 'direction', name: 'Visio', role: 'Directrice artistique', color: '#f4a6ff', emoji: '🧭',
    skills: 'Fixe la direction : couleur, palette, signature, groove, plan du morceau. Écoute la version finale comme une A&R.',
    specialty: 'Vision, références, cohérence du projet' },
  { id: 'producer', crewosId: 'production', name: 'Maestro', role: 'Producteur · chef de projet', color: '#ffd166', emoji: '🎛️',
    skills: 'Lit ta demande, planifie, répartit le travail, fait passer les contrôles qualité et renvoie ce qui ne tient pas.',
    specialty: 'Beat, structure, énergie' },
  { id: 'drums', crewosId: 'batterie', name: 'Kicko', role: 'Batteur', color: '#ff5d73', emoji: '🥁',
    skills: 'Grooves, rolls de hi-hats, ghost notes, fills.',
    specialty: 'Groove, swing, patterns' },
  { id: 'bass', crewosId: 'basse', name: 'Subby', role: 'Bassiste', color: '#ff7eb6', emoji: '🔊',
    skills: '808 glissées, lignes de basse, log drums.',
    specialty: 'Ligne de basse, 808, sub' },
  { id: 'harmony', crewosId: 'harmonie', name: 'Harmo', role: 'Harmoniste', color: '#8c9eff', emoji: '🎹',
    skills: 'Tonalité, grilles d’accords, voicings, rythme des accords.',
    specialty: 'Accords, progressions, voicings' },
  { id: 'melody', crewosId: 'melodie', name: 'Mélo', role: 'Mélodiste', color: '#64ffda', emoji: '🎵',
    skills: 'Motifs, mélodies, arpèges, contre-chants.',
    specialty: 'Thèmes, hooks, contre-chants instrumentaux' },
  { id: 'digger', crewosId: 'sampling', name: 'Crate', role: 'Digger / sampleur', color: '#ffab91', emoji: '💿',
    skills: 'Presse des disques vintage libres de droits, analyse, découpe et retourne les samples.',
    specialty: 'Chop, flip, texture' },
  { id: 'sound', crewosId: 'sounddesign', name: 'Sona', role: 'Sound designer', color: '#c3b1e1', emoji: '🌊',
    skills: 'Fabrique les kits de batterie, la 808 et choisit les synthés.',
    specialty: 'Synthèse, textures, FX' },
  { id: 'arranger', crewosId: 'arrangement', name: 'Archi', role: 'Arrangeur', color: '#9ad1d4', emoji: '🧩',
    skills: 'Structure du morceau, variations, transitions.',
    specialty: 'Structure, transitions, dynamique' },
  { id: 'mix', crewosId: 'mix', name: 'Mixo', role: 'Ingé mix', color: '#7bdff2', emoji: '🎚️',
    skills: 'Niveaux, EQ, panoramique, envois, sidechain.',
    specialty: 'Équilibre, EQ, compression, espace' },
  { id: 'master', crewosId: 'mastering', name: 'Masta', role: 'Ingé mastering', color: '#b8f2a6', emoji: '💎',
    skills: 'Volume final en LUFS, limiteur, couleur.',
    specialty: 'Loudness, limiteur, formats' },
  { id: 'critic', crewosId: 'critique', name: 'Critik', role: 'Critique', color: '#ff8a65', emoji: '🔍',
    skills: 'Écoute les versions, les note et garde la meilleure.',
    specialty: 'Écoute critique, points faibles' },
];

const byId = new Map(CREW_ROSTER.map((m) => [m.id, m]));
const byCrewosId = new Map(CREW_ROSTER.map((m) => [m.crewosId, m]));

/** Membre par id canonique ou id CrewOS historique ; undefined si inconnu. */
export function crewMember(id: string): CrewMember | undefined {
  return byId.get(id as CrewAgentId) ?? byCrewosId.get(id);
}

/** Libellé « Nom (rôle court) » pour les propositions de modules. */
export function crewLabel(id: string): string {
  const m = crewMember(id);
  return m ? `${m.name} (${m.role.toLowerCase()})` : 'La crew';
}
