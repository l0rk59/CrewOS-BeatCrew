/**
 * CrewOS — modèle de données partagé.
 *
 * Principe : un seul workspace local-first, des objets typés avec IDs stables,
 * provenance (`sourceApp`) et timestamps. Chaque module (SampleVault,
 * IdeaCatcher, MindCrew, AgentHub, ReleaseDeck, EarLab, SyncBridge) lit et
 * écrit dans ce modèle commun : c'est ce qui rend les interconnexions
 * possibles aujourd'hui, et la séparation en applis autonomes possible demain
 * (même schéma, transport différent).
 */

export type AppId =
  | 'hub'
  | 'samplevault'
  | 'ideacatcher'
  | 'mindcrew'
  | 'agenthub'
  | 'releasedeck'
  | 'earlab'
  | 'syncbridge'
  | 'aigateway'
  | 'mixcheck'
  | 'groovedna'
  | 'fieldrecorder'
  | 'rightsledger'
  | 'livepad'
  | 'stemvault'
  | 'collabroom'
  | 'beatstore'
  | 'timecapsule'
  | 'drumlab'
  | 'chordforge'
  | 'samplechoplab'
  | 'midiforge'
  | 'promocliplab'
  | 'versionbattle'
  | 'patchvault'
  | 'referencedna'
  | 'hearingguard'
  | 'pluginvault'
  | 'jamroom'
  | 'basslab'
  | 'arrangementmap'
  | 'transitionlab'
  | 'smartsearch'
  | 'modellab'
  | 'backupmesh'
  | 'melodylab'
  | 'texturelab'
  | 'vinyllab'
  | 'repairlab'
  | 'coverforge'
  | 'metadataforge'
  | 'genreatlas'
  | 'agentos'
  | 'lansync'
  | 'dawbridge'
  | 'midicontrol'
  | 'nativehub'
  | 'audiomodels'
  | 'automationstudio'
  | 'realtimecollab'
  | 'synclicensing'
  | 'voiceassistant'
  | 'livemode'
  | 'sdk'
  | 'tastebridge'
  | 'resourcehunter'
  | 'signaturelab'
  | 'originalityguard'
  | 'xiaomicontrol'
  | 'careeros'
  | 'audiencelab'
  | 'visuallab'
  | 'distributedrender'
  | 'aibandmates'
  | 'listeningworlds'
  | 'legacyvault'
  | 'controllerlab'
  | 'opencrew';

export type EntityKind = 'sample' | 'idea' | 'note' | 'task' | 'release' | 'file' | 'module';

export interface EntityRef {
  kind: EntityKind;
  id: string;
  label: string;
}

interface BaseEntity {
  id: string;
  sourceApp: AppId;
  createdAt: number;
  updatedAt: number;
}

/** Recette de synthèse pour les samples de démo (jouables sans fichier). */
export type DemoRecipe = 'kick' | 'snare' | 'hat' | 'clap' | 'bass' | 'pad' | 'arp' | 'pluck';

export type SampleType =
  | 'kick' | 'snare' | 'hat' | 'percussion' | 'basse' | 'mélodie'
  | 'accord' | 'boucle' | 'voix' | 'fx' | 'autre';

export interface Sample extends BaseEntity {
  name: string;
  kind: 'demo' | 'file';
  /** Présent si kind === 'demo'. */
  demoRecipe?: DemoRecipe;
  /** Clé IndexedDB du blob audio si kind === 'file'. */
  blobKey?: string;
  mime?: string;
  sizeBytes: number;
  durationSec: number;
  /** Crêtes normalisées 0..1 (waveform). */
  peaks: number[];
  /** Niveau RMS en dBFS, si mesuré. */
  levelDb?: number;
  bpm?: number;
  /** true si le BPM vient de l'heuristique expérimentale (à confirmer). */
  bpmEstimated?: boolean;
  musicalKey?: string;
  type: SampleType;
  tags: string[];
  favorite: boolean;
}

export type IdeaStatus = 'brute' | 'en cours' | 'arrangée' | 'abandonnée';

export interface Idea extends BaseEntity {
  title: string;
  description: string;
  /** Champ historique hors UI ; CrewLink ne le transporte plus (strip validate/merge/export). */
  lyrics?: string;
  chords: string;
  bpm?: number;
  musicalKey: string;
  mood: string;
  status: IdeaStatus;
  /** Samples rattachés (interconnexion SampleVault → IdeaCatcher). */
  sampleIds: string[];
  /** Clé IndexedDB d'un enregistrement micro, si présent. */
  audioBlobKey?: string;
  audioDurationSec?: number;
}

export interface Note extends BaseEntity {
  title: string;
  body: string;
  tags: string[];
}

export type TaskStatus = 'terminée' | 'en attente';

export interface AgentTask extends BaseEntity {
  agentId: string;
  prompt: string;
  /** Contexte partagé sélectionné (sample / idée / note / release). */
  context: EntityRef[];
  status: TaskStatus;
  output: string;
  /** Moteur ayant produit la réponse (affiché dans AgentHub). */
  engine: 'local' | 'openai-compatible' | 'claude' | 'llm-local';
  /** Détail du moteur, ex. « Groq · llama-3.3-70b » ou « règles locales ». */
  engineLabel?: string;
}

export type ReleaseStatus = 'idée' | 'production' | 'mix' | 'mastering' | 'prête' | 'publiée';

export interface ChecklistItem {
  id: string;
  label: string;
  done: boolean;
}

export interface Release extends BaseEntity {
  title: string;
  artist: string;
  status: ReleaseStatus;
  releaseDate: string; // YYYY-MM-DD ou ''
  platforms: string[];
  checklist: ChecklistItem[];
  ideaId?: string;
  /** Release commerciale/monétisée : déclenche le gate datasets NC/ND. */
  commercial?: boolean;
  /**
   * Datasets NC/ND déclarés validés juridiquement ou désactivés pour le
   * commercial (ids du registre datasetProvenance). Déclaration tracée,
   * non vérifiée par l'app ; sans elle, la revendication commerciale
   * reste bloquée par le gate.
   */
  datasetGateResolvedIds?: string[];
}

/** Registre des fichiers partagés entre modules / appareils (SyncBridge). */
export interface SharedFile extends BaseEntity {
  name: string;
  kind: 'audio' | 'enregistrement' | 'bundle' | 'autre';
  sizeBytes: number;
  refKind?: EntityKind;
  refId?: string;
}

/** Message cross-app affiché dans la boîte de réception du Hub. */
export interface InboxItem {
  id: string;
  fromApp: AppId;
  toApp: AppId;
  title: string;
  body: string;
  ref?: EntityRef;
  read: boolean;
  createdAt: number;
}

export interface ActivityEvent {
  id: string;
  appId: AppId;
  message: string;
  ref?: EntityRef;
  createdAt: number;
}

/** Relation explicite entre deux objets (visible dans les fiches et le graphe). */
export interface Relation {
  id: string;
  from: EntityRef;
  to: EntityRef;
  label: string;
  createdAt: number;
}

export interface EarStats {
  total: number;
  correct: number;
  streak: number;
  bestStreak: number;
}

/* ------------------------------------------------------------------ */
/* Couche d'apprentissage (honnête : pas de fine-tuning cloud)         */
/* ------------------------------------------------------------------ */

/** Retour utilisateur sur une sortie IA/agent ou une suggestion. */
export interface FeedbackEntry {
  id: string;
  targetKind: EntityKind | 'suggestion';
  targetId: string;
  useful: boolean;
  note?: string;
  createdAt: number;
}

/** Correction humaine (tag/BPM/tonalité…) qui alimente l'apprentissage. */
export interface CorrectionEntry {
  id: string;
  sampleId: string;
  field: 'tags' | 'bpm' | 'musicalKey' | 'type';
  from: string;
  to: string;
  createdAt: number;
}

export interface LearningState {
  feedback: FeedbackEntry[];
  corrections: CorrectionEntry[];
  /** Profil de goût : poids par tag/type, appris des favoris/corrections/feedback. */
  taste: Record<string, number>;
  /** Erreurs EarLab par intervalle (adaptatif). */
  earErrors: Record<string, number>;
  earAttempts: Record<string, number>;
  /** Exports CrewLink déjà fusionnés (idempotence du goût partagé). */
  importedCrewLinkExports?: string[];
}


export type ModuleCollection = 'mixChecks' | 'grooves' | 'fieldRecordings' | 'rights' | 'livePads' | 'stems' | 'collab' | 'listings' | 'snapshots' | 'kits' | 'progressions' | 'chops' | 'midiPatterns' | 'promoClips' | 'battles' | 'patches' | 'references' | 'hearingSessions' | 'plugins' | 'jamSessions' | 'basses' | 'arrangements' | 'transitions' | 'searches' | 'models' | 'backups' | 'melodies' | 'textures' | 'vinyl' | 'repairs' | 'covers' | 'metadata' | 'genres' | 'agentMissions' | 'lanSync' | 'dawExports' | 'midiMappings' | 'nativeProfiles' | 'audioModels' | 'automations' | 'realtimeRooms' | 'syncPitches' | 'voiceCommands' | 'liveSets' | 'sdkModules' | 'spotifyImports' | 'resourceHunts' | 'signatures' | 'originalityChecks' | 'controlSurfaces' | 'career' | 'audience' | 'visuals' | 'renderJobs' | 'bandmates' | 'listeningWorlds' | 'legacyArchives' | 'controllers' | 'openCrew';
export interface ModuleRecord extends BaseEntity {
  collection: ModuleCollection;
  title: string;
  status: string;
  notes: string;
  tags: string[];
  linkedIds: string[];
  data: Record<string, unknown>;
}

export interface WorkspaceState {
  version: 1;
  samples: Sample[];
  ideas: Idea[];
  notes: Note[];
  tasks: AgentTask[];
  releases: Release[];
  files: SharedFile[];
  inbox: InboxItem[];
  activity: ActivityEvent[];
  relations: Relation[];
  ear: EarStats;
  learning: LearningState;
  mixChecks: ModuleRecord[];
  grooves: ModuleRecord[];
  fieldRecordings: ModuleRecord[];
  rights: ModuleRecord[];
  livePads: ModuleRecord[];
  stems: ModuleRecord[];
  collab: ModuleRecord[];
  listings: ModuleRecord[];
  snapshots: ModuleRecord[];
  kits: ModuleRecord[];
  progressions: ModuleRecord[];
  chops: ModuleRecord[];
  midiPatterns: ModuleRecord[];
  promoClips: ModuleRecord[];
  battles: ModuleRecord[];
  patches: ModuleRecord[];
  references: ModuleRecord[];
  hearingSessions: ModuleRecord[];
  plugins: ModuleRecord[];
  jamSessions: ModuleRecord[];
  basses: ModuleRecord[];
  arrangements: ModuleRecord[];
  transitions: ModuleRecord[];
  searches: ModuleRecord[];
  models: ModuleRecord[];
  backups: ModuleRecord[];
  melodies: ModuleRecord[];
  textures: ModuleRecord[];
  vinyl: ModuleRecord[];
  repairs: ModuleRecord[];
  covers: ModuleRecord[];
  metadata: ModuleRecord[];
  genres: ModuleRecord[];
  agentMissions: ModuleRecord[];
  lanSync: ModuleRecord[];
  dawExports: ModuleRecord[];
  midiMappings: ModuleRecord[];
  nativeProfiles: ModuleRecord[];
  audioModels: ModuleRecord[];
  automations: ModuleRecord[];
  realtimeRooms: ModuleRecord[];
  syncPitches: ModuleRecord[];
  voiceCommands: ModuleRecord[];
  liveSets: ModuleRecord[];
  sdkModules: ModuleRecord[];
  spotifyImports: ModuleRecord[];
  resourceHunts: ModuleRecord[];
  signatures: ModuleRecord[];
  originalityChecks: ModuleRecord[];
  controlSurfaces: ModuleRecord[];
  career: ModuleRecord[];
  audience: ModuleRecord[];
  visuals: ModuleRecord[];
  renderJobs: ModuleRecord[];
  bandmates: ModuleRecord[];
  listeningWorlds: ModuleRecord[];
  legacyArchives: ModuleRecord[];
  controllers: ModuleRecord[];
  openCrew: ModuleRecord[];
}

export const APP_LABELS: Record<AppId, string> = {
  hub: 'Hub',
  samplevault: 'SampleVault',
  ideacatcher: 'IdeaCatcher',
  mindcrew: 'MindCrew',
  agenthub: 'AgentHub',
  releasedeck: 'ReleaseDeck',
  earlab: 'EarLab',
  syncbridge: 'SyncBridge',
  aigateway: 'Intelligence (AI Gateway)',
  mixcheck: 'MixCheck',
  groovedna: 'GrooveDNA',
  fieldrecorder: 'FieldRecorder',
  rightsledger: 'RightsLedger',
  livepad: 'LivePad',
  stemvault: 'StemVault',
  collabroom: 'CollabRoom',
  beatstore: 'BeatStore',
  timecapsule: 'TimeCapsule',
  drumlab: 'DrumLab / KitBuilder',
  chordforge: 'ChordForge',
  samplechoplab: 'SampleChopLab',
  midiforge: 'MIDIForge',
  promocliplab: 'PromoClipLab',
  versionbattle: 'VersionBattle',
  patchvault: 'PatchVault',
  referencedna: 'ReferenceDNA',
  hearingguard: 'HearingGuard',
  pluginvault: 'PluginVault',
  jamroom: 'JamRoom',
  basslab: 'BassLab',
  arrangementmap: 'ArrangementMap',
  transitionlab: 'TransitionLab',
  smartsearch: 'SmartSearch',
  modellab: 'ModelLab',
  backupmesh: 'BackupMesh',
  melodylab: 'MelodyLab',
  texturelab: 'TextureLab',
  vinyllab: 'VinylLab',
  repairlab: 'RepairLab',
  coverforge: 'CoverForge',
  metadataforge: 'MetadataForge',
  genreatlas: 'GenreAtlas',
  agentos: 'AgentOS — missions',
  lansync: 'Sync LAN / Deep Links',
  dawbridge: 'DAW Bridge',
  midicontrol: 'Contrôleurs MIDI',
  nativehub: 'Natif Android/Windows',
  audiomodels: 'Modèles audio locaux',
  automationstudio: 'Automation Studio',
  realtimecollab: 'Collaboration temps réel',
  synclicensing: 'Sync Licensing',
  voiceassistant: 'Assistant vocal studio',
  livemode: 'Mode Live fiable',
  sdk: 'SDK modules/agents',
  tastebridge: 'TasteBridge Spotify',
  resourcehunter: 'Free Resource Hunter',
  signaturelab: 'Signature sonore',
  originalityguard: 'Similarité locale',
  xiaomicontrol: 'Surface de contrôle Xiaomi',
  careeros: 'Carrière producteur',
  audiencelab: 'Audience et imports',
  visuallab: 'Visuels canvas/WebGL',
  distributedrender: 'Rendu distribué',
  aibandmates: 'Bandmates temps réel local',
  listeningworlds: 'Simulations d’écoute',
  legacyvault: 'Archive long terme',
  controllerlab: 'Contrôleurs sur mesure',
  opencrew: 'Open source et contribution',
};

export const KIND_LABELS: Record<EntityKind, string> = {
  sample: 'Sample',
  idea: 'Idée',
  note: 'Note',
  task: 'Tâche agent',
  release: 'Release',
  file: 'Fichier',
  module: 'Module',
};

/** Module propriétaire d'un type d'objet (pour naviguer vers sa fiche). */
export const KIND_APP: Record<EntityKind, AppId> = {
  sample: 'samplevault',
  idea: 'ideacatcher',
  note: 'mindcrew',
  task: 'agenthub',
  release: 'releasedeck',
  file: 'syncbridge',
  module: 'hub',
};

export const MUSICAL_KEYS = [
  'Do', 'Do#', 'Ré', 'Ré#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si',
] as const;

export function keyOptions(): string[] {
  const out: string[] = [];
  for (const k of MUSICAL_KEYS) {
    out.push(`${k} majeur`, `${k} mineur`);
  }
  return out;
}
