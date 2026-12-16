// Pont CrewOS <-> BeatCrew : protocole CrewLink v1 (.crewlink.json).
//
// BeatCrew est le studio central de l'écosystème musical de Lorenzo :
// SampleVault y envoie des samples, IdeaCatcher des idées, MindCrew des
// notes, AgentHub des tâches, ReleaseDeck des sorties, et BeatCrew renvoie
// projet, bibliothèque (métadonnées), goût et feedback. Le MVP échange un
// fichier ; la synchro LAN et les deep links viendront après (voir
// docs/CREWOS_BRIDGE.md).
//
// Phase 2 : le format reste 1 et gagne des entités optionnelles
// (mixChecks, grooves, fieldRecordings, rights, stems, collab, listings,
// snapshots — métadonnées seulement). Un lecteur phase 1 ignore ces clés
// inconnues ; un lecteur phase 2 lit un bundle phase 1 en traitant les
// entités absentes comme des listes vides. Pas de format 2 : rien dans la
// phase 2 ne change le sens des champs existants, donc pas de rupture.
// Aucune fonction paroles : le champ historique ideas[].lyrics n'est plus
// lu ni réexporté (abandonné à la frontière comme tout champ inconnu).
//
// Phases 3 à 5 : toujours format 1, avec les collections génériques CrewOS
// (kits, progressions, chops, midiPatterns, promoClips, battles, patches,
// references, hearingSessions, plugins, jamSessions, basses, arrangements,
// transitions, searches, models, backups, melodies, textures, vinyl,
// repairs, covers, metadata, genres, agentMissions). Chaque entité suit la
// forme générique CrewOS {id,title,status,notes,tags,linkedIds,data,
// updatedAt} ; `data` est assaini en profondeur (quotas, secrets, paroles,
// chemins, e-mails et blobs retirés) avant d'entrer dans BeatCrew. À
// l'export, les dates partent en millisecondes epoch et les entités phase 2
// gagnent leur miroir générique, pour que le lecteur CrewOS (qui exige ces
// formes) accepte le bundle retour. Ni AcousticRoom ni ChallengeRoom
// n'existent ici : leurs collections éventuelles seraient ignorées comme
// toute clé inconnue.
//
// Frontière de confiance : tout bundle reçu est reconstruit champ par
// champ sous quotas. Aucun secret ne peut transiter : les champs inconnus
// sont abandonnés, et les clés de corrections au nom sensible sont
// retirées. Un format inconnu est refusé proprement, jamais deviné.

import { isGenreId } from '../agents/genres';
import { normalizeTaste, type Taste } from '../agents/taste';
import { decodeWav } from '../audio/dsp/wav';
import { newPattern, newProject, newSection } from '../core/project';
import { keyShort } from '../core/theory';
import type { AudioData, KeySignature, Note, Project, SampleMeta, ScaleName, TrackRole, Wave } from '../core/types';

export type CrewApp = 'CrewOS' | 'BeatCrew';

export interface CrewProject {
  id: string;
  title: string;
  bpm?: number;
  key?: string;
  genre?: string;
  status?: string;
  notes?: string;
  updatedAt: string;
}

export interface CrewSample {
  id: string;
  name: string;
  bpm?: number;
  key?: string;
  type?: string;
  tags: string[];
  duration?: number;
  sourceApp?: string;
  updatedAt: string;
  audio?: { mime: 'audio/wav'; base64: string };
}

export interface CrewIdea {
  id: string;
  title: string;
  description?: string;
  chords?: string;
  bpm?: number;
  key?: string;
  genre?: string;
  mood?: string;
  status?: string;
  sampleIds: string[];
  updatedAt: string;
}

export interface CrewNote {
  id: string;
  title: string;
  body: string;
  tags: string[];
  links: string[];
  updatedAt: string;
}

export interface CrewAgentTask {
  id: string;
  agentId: string;
  title: string;
  prompt: string;
  status: string;
  result?: string;
  contextRefs: string[];
  updatedAt: string;
}

export interface CrewRelease {
  id: string;
  title: string;
  status: string;
  releaseDate?: string;
  platforms: string[];
  updatedAt: string;
}

export type CrewCorrectionValue = string | number | boolean;

export interface CrewFeedback {
  id: string;
  targetType: string;
  targetId: string;
  liked?: boolean;
  corrections?: Record<string, CrewCorrectionValue>;
  createdAt: string;
}

export interface CrewActivity {
  id?: string;
  type?: string;
  text?: string;
  createdAt?: string;
}

/** MixCheck : mesures et checklist d'écoute, jamais d'audio. */
export interface CrewMixCheck {
  id: string;
  title: string;
  projectId?: string;
  status?: string;
  /** score global 0..100 quand l'outil source en fournit un */
  score?: number;
  loudnessLufs?: number;
  truePeakDb?: number;
  dynamicRangeLu?: number;
  stereoWidth?: number;
  /** points à corriger, affichés en checklist et transformables en brief */
  issues: string[];
  notes?: string;
  updatedAt: string;
}

/** GrooveDNA : empreinte rythmique applicable à un brief ou un projet. */
export interface CrewGroove {
  id: string;
  name: string;
  bpm?: number;
  /** swing MPC 50 (droit) .. 75, comme le projet BeatCrew */
  swing?: number;
  swingUnit?: 1 | 2;
  family?: string;
  pocket?: number;
  humanize?: number;
  kickDensity?: number;
  snareDensity?: number;
  hatDensity?: number;
  /** motif de pas, ex. « x..x....x..x.... » (donnée affichée, pas exécutée) */
  pattern?: string;
  tags: string[];
  notes?: string;
  updatedAt: string;
}

/** Enregistrement de terrain : métadonnées seulement, l'audio passe par samples. */
export interface CrewFieldRecording {
  id: string;
  name: string;
  location?: string;
  recordedAt?: string;
  duration?: number;
  sampleRate?: number;
  sampleId?: string;
  tags: string[];
  notes?: string;
  updatedAt: string;
}

export type CrewRightsStatus = 'cleared' | 'pending' | 'uncleared' | 'expired' | 'unknown';

/** RightsLedger : état des droits d'un sample, d'une composition, d'un master… */
export interface CrewRight {
  id: string;
  title: string;
  projectId?: string;
  sampleId?: string;
  kind?: string;
  /** tout statut illisible devient 'unknown' : on alerte, on ne suppose jamais cleared */
  status: CrewRightsStatus;
  rightsHolder?: string;
  license?: string;
  territory?: string;
  expiresAt?: string;
  notes?: string;
  updatedAt: string;
}

/** Stem : métadonnées d'une piste exportée, fichier référencé par son seul nom. */
export interface CrewStem {
  id: string;
  name: string;
  projectId?: string;
  role?: string;
  format?: string;
  sampleRate?: number;
  bitDepth?: number;
  channels?: number;
  duration?: number;
  fileRef?: string;
  status?: string;
  updatedAt: string;
}

export interface CrewPadMapping {
  pad: string;
  label: string;
}

/**
 * Collaboration : participants (noms seulement, jamais d'e-mail), statut, et
 * mapping LivePad reçu. Le mapping est affiché/documenté, jamais un contrôle
 * distant : aucune action n'est déclenchée depuis le bundle.
 */
export interface CrewCollab {
  id: string;
  title: string;
  projectId?: string;
  participants: string[];
  role?: string;
  status?: string;
  padMapping: CrewPadMapping[];
  notes?: string;
  updatedAt: string;
}

/** Listing : mise en vente / publication, lien https sans identifiants. */
export interface CrewListing {
  id: string;
  title: string;
  projectId?: string;
  platform?: string;
  status?: string;
  priceAmount?: number;
  currency?: string;
  url?: string;
  updatedAt: string;
}

/** TimeCapsule : instantané de métadonnées d'un projet, sans audio ni contenu. */
export interface CrewSnapshot {
  id: string;
  title: string;
  projectId?: string;
  label?: string;
  bpm?: number;
  key?: string;
  genre?: string;
  swing?: number;
  trackCount?: number;
  patternCount?: number;
  sectionCount?: number;
  sampleCount?: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Collections génériques phases 3 à 7 envoyées par CrewOS. L'ordre suit les
 * phases : 3, 4, 5 (agentMissions), 6 plateforme/Spotify/ressources,
 * 7 identité/carrière/performance. Noms alignés sur CrewOS ModuleCollection.
 */
export const CREW_MODULE_COLLECTIONS = [
  'kits', 'progressions', 'chops', 'midiPatterns', 'promoClips', 'battles',
  'patches', 'references', 'hearingSessions', 'plugins', 'jamSessions',
  'basses', 'arrangements', 'transitions', 'searches', 'models', 'backups',
  'melodies', 'textures', 'vinyl', 'repairs', 'covers', 'metadata', 'genres',
  'agentMissions',
  'lanSync', 'dawExports', 'midiMappings', 'nativeProfiles', 'audioModels',
  'automations', 'realtimeRooms', 'syncPitches', 'voiceCommands', 'liveSets',
  'sdkModules', 'spotifyImports', 'resourceHunts',
  'signatures', 'originalityChecks', 'controlSurfaces', 'career', 'audience',
  'visuals', 'renderJobs', 'bandmates', 'listeningWorlds', 'legacyArchives',
  'controllers', 'openCrew',
  'realisticAudio', 'cloudMusic', 'modelRuntime', 'crewMesh', 'brainRoutes', 'completenessAudits',
] as const;

export type CrewModuleCollection = (typeof CREW_MODULE_COLLECTIONS)[number];

/** Valeur `data` assainie : JSON borné, sans secret ni blob. */
export type CrewDataValue =
  | string | number | boolean | null
  | CrewDataValue[]
  | { [key: string]: CrewDataValue };

/** Entité générique CrewOS (phases 3 à 7), métadonnées + `data` assaini. */
export interface CrewModuleEntity {
  id: string;
  title: string;
  status: string;
  notes: string;
  tags: string[];
  linkedIds: string[];
  data: Record<string, CrewDataValue>;
  updatedAt: string;
}

export type CrewModuleEntities = Record<CrewModuleCollection, CrewModuleEntity[]>;

/** Libellé affichable, phase et agent BeatCrew le plus concerné, par collection. */
export const CREW_MODULE_INFO: Record<CrewModuleCollection, { label: string; phase: 3 | 4 | 5 | 6 | 7 | 8; agent: string }> = {
  kits: { label: 'DrumLab / KitBuilder', phase: 3, agent: 'batterie' },
  progressions: { label: 'ChordForge', phase: 3, agent: 'harmonie' },
  chops: { label: 'SampleChopLab', phase: 3, agent: 'sampling' },
  midiPatterns: { label: 'MIDIForge', phase: 3, agent: 'production' },
  promoClips: { label: 'PromoClipLab', phase: 3, agent: 'direction' },
  battles: { label: 'VersionBattle', phase: 3, agent: 'critique' },
  patches: { label: 'PatchVault', phase: 3, agent: 'sound design' },
  references: { label: 'ReferenceDNA', phase: 3, agent: 'arrangement' },
  hearingSessions: { label: 'HearingGuard', phase: 3, agent: 'mix' },
  plugins: { label: 'PluginVault', phase: 3, agent: 'sound design' },
  jamSessions: { label: 'JamRoom', phase: 3, agent: 'production' },
  basses: { label: 'BassLab', phase: 4, agent: 'basse' },
  arrangements: { label: 'ArrangementMap', phase: 4, agent: 'arrangement' },
  transitions: { label: 'TransitionLab', phase: 4, agent: 'sound design' },
  searches: { label: 'SmartSearch', phase: 4, agent: 'sampling' },
  models: { label: 'ModelLab', phase: 4, agent: 'production' },
  backups: { label: 'BackupMesh', phase: 4, agent: 'critique' },
  melodies: { label: 'MelodyLab', phase: 4, agent: 'mélodie' },
  textures: { label: 'TextureLab', phase: 4, agent: 'sound design' },
  vinyl: { label: 'VinylLab', phase: 4, agent: 'mix' },
  repairs: { label: 'RepairLab', phase: 4, agent: 'mix' },
  covers: { label: 'CoverForge', phase: 4, agent: 'direction' },
  metadata: { label: 'MetadataForge', phase: 4, agent: 'direction' },
  genres: { label: 'GenreAtlas', phase: 4, agent: 'direction' },
  agentMissions: { label: 'AgentOS', phase: 5, agent: 'production' },
  lanSync: { label: 'Synchro LAN', phase: 6, agent: 'production' },
  dawExports: { label: 'DAW Bridge', phase: 6, agent: 'production' },
  midiMappings: { label: 'Contrôleurs MIDI', phase: 6, agent: 'batterie' },
  nativeProfiles: { label: 'Natif Android/Windows', phase: 6, agent: 'production' },
  audioModels: { label: 'Modèles audio locaux', phase: 6, agent: 'sound design' },
  automations: { label: 'Automation Studio', phase: 6, agent: 'production' },
  realtimeRooms: { label: 'Collaboration temps réel', phase: 6, agent: 'production' },
  syncPitches: { label: 'Sync Licensing', phase: 6, agent: 'direction' },
  voiceCommands: { label: 'Assistant vocal', phase: 6, agent: 'production' },
  liveSets: { label: 'Mode Live fiable', phase: 6, agent: 'arrangement' },
  sdkModules: { label: 'SDK modules/agents', phase: 6, agent: 'production' },
  spotifyImports: { label: 'Spotify TasteBridge', phase: 6, agent: 'direction' },
  resourceHunts: { label: 'Free Resource Hunter', phase: 6, agent: 'sampling' },
  signatures: { label: 'Signature Sound Lab', phase: 7, agent: 'direction' },
  originalityChecks: { label: 'Originality Guard', phase: 7, agent: 'critique' },
  controlSurfaces: { label: 'Xiaomi Control Surface', phase: 7, agent: 'production' },
  career: { label: 'Producer Career OS', phase: 7, agent: 'direction' },
  audience: { label: 'AudienceLab', phase: 7, agent: 'direction' },
  visuals: { label: 'VisualLab', phase: 7, agent: 'direction' },
  renderJobs: { label: 'Distributed Render', phase: 7, agent: 'production' },
  bandmates: { label: 'AI Bandmates', phase: 7, agent: 'production' },
  listeningWorlds: { label: 'Listening Worlds', phase: 7, agent: 'mix' },
  legacyArchives: { label: 'Legacy Vault', phase: 7, agent: 'critique' },
  controllers: { label: 'Custom Controller Lab', phase: 7, agent: 'sound design' },
  openCrew: { label: 'Open Crew', phase: 7, agent: 'production' },
  realisticAudio: { label: 'Realistic Audio Engine', phase: 8, agent: 'sound design' },
  cloudMusic: { label: 'Cloud musique gratuit', phase: 8, agent: 'production' },
  modelRuntime: { label: 'CrewModel Runtime', phase: 8, agent: 'production' },
  crewMesh: { label: 'CrewMesh Cluster', phase: 8, agent: 'production' },
  brainRoutes: { label: 'THE Brain v3 routage', phase: 8, agent: 'critique' },
  completenessAudits: { label: 'Audit de complétude', phase: 8, agent: 'critique' },
};

export interface CrewLinkBundle {
  app: CrewApp;
  kind: 'crewlink';
  format: 1;
  exportedAt: string;
  source: { app: string; version?: string };
  entities: {
    projects: CrewProject[];
    samples: CrewSample[];
    ideas: CrewIdea[];
    notes: CrewNote[];
    agentTasks: CrewAgentTask[];
    releases: CrewRelease[];
    feedback: CrewFeedback[];
    /** entités phase 2, optionnelles dans le fichier, toujours présentes après lecture */
    mixChecks: CrewMixCheck[];
    grooves: CrewGroove[];
    fieldRecordings: CrewFieldRecording[];
    rights: CrewRight[];
    stems: CrewStem[];
    collab: CrewCollab[];
    listings: CrewListing[];
    snapshots: CrewSnapshot[];
  } & CrewModuleEntities;
  taste?: Taste;
  activity?: CrewActivity[];
}

export function emptyCrewModules(): CrewModuleEntities {
  return Object.fromEntries(CREW_MODULE_COLLECTIONS.map((c) => [c, []])) as unknown as CrewModuleEntities;
}

export const CREWLINK_LIMITS = {
  fileBytes: 32 * 1024 * 1024,
  projects: 100,
  samples: 256,
  ideas: 500,
  notes: 500,
  agentTasks: 500,
  releases: 200,
  feedback: 1000,
  activity: 500,
  mixChecks: 200,
  grooves: 200,
  fieldRecordings: 500,
  rights: 500,
  stems: 500,
  collab: 200,
  listings: 200,
  snapshots: 200,
  issuesPerCheck: 32,
  padMappingsPerCollab: 64,
  tagsPerItem: 32,
  refsPerItem: 64,
  /** collections génériques phases 3 à 5, par collection */
  modulePerCollection: 200,
  agentMissions: 100,
  backups: 50,
  /** assainissement de `data` : profondeur, nœuds, clés, items, caractères */
  dataDepth: 6,
  dataNodes: 1500,
  dataKeysPerObject: 96,
  dataItemsPerArray: 256,
  dataStringChars: 2000,
  dataCharsPerEntity: 65536,
  /** audio WAV décodé, par sample puis au total du bundle */
  audioBytesPerSample: 16 * 1024 * 1024,
  audioBytesTotal: 24 * 1024 * 1024,
  sampleSeconds: 600,
  sampleFramesTimesChannels: 64_000_000,
} as const;

// « tokens »/« budgetTokens » (budget de mission) ne sont pas des secrets ;
// « token » seul ou en suffixe (accessToken…) l'est.
const SECRETISH_KEY = /(api[-_]?key|secret|token(?!s)|password|passwd|credential|authorization|private[-_]?key)/i;

function fail(message: string): never {
  throw new Error(message);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function cleanText(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex -- frontière d'import : les caractères de contrôle sont précisément ce qu'on refuse/retire
  const text = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim().slice(0, max);
  return text ? text : undefined;
}

function requiredText(v: unknown, max: number, what: string): string {
  const text = cleanText(v, max);
  if (!text) fail(`Bundle CrewLink refusé : ${what} manquant ou illisible.`);
  return text;
}

function cleanId(v: unknown, what: string): string {
  const id = requiredText(v, 128, what);
  // eslint-disable-next-line no-control-regex -- frontière d'import : les caractères de contrôle sont précisément ce qu'on refuse/retire
  if (/[\u0000-\u001f\u007f]/.test(id)) fail(`Bundle CrewLink refusé : ${what} contient des caractères interdits.`);
  return id;
}

function cleanNumber(v: unknown, lo: number, hi: number): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : undefined;
}

function cleanDate(v: unknown, fallback: string): string {
  if (typeof v === 'number' && Number.isFinite(v)) {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  if (typeof v === 'string' && v.length <= 64) {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return fallback;
}

function cleanList(v: unknown, maxItems: number, maxChars: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v.slice(0, maxItems * 2)) {
    const text = cleanText(item, maxChars);
    if (text && !out.includes(text)) out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

function entityArray<T>(v: unknown, max: number, what: string, clean: (raw: Record<string, unknown>) => T): T[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) fail(`Bundle CrewLink refusé : « ${what} » n’est pas une liste.`);
  if (v.length > max) fail(`Bundle CrewLink refusé : trop d’éléments dans « ${what} » (maximum ${max}).`);
  const seen = new Set<string>();
  const out: T[] = [];
  for (const raw of v) {
    if (!isRecord(raw)) fail(`Bundle CrewLink refusé : un élément de « ${what} » est illisible.`);
    const item = clean(raw);
    const id = (item as { id: string }).id;
    if (seen.has(id)) continue; // doublon : le premier gagne, pas d'écrasement silencieux
    seen.add(id);
    out.push(item);
  }
  return out;
}

function base64DecodedBytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

function cleanAudio(v: unknown, budget: { total: number }): CrewSample['audio'] {
  if (v === undefined) return undefined;
  if (!isRecord(v) || v.mime !== 'audio/wav' || typeof v.base64 !== 'string') {
    fail('Bundle CrewLink refusé : audio de sample illisible (WAV base64 attendu).');
  }
  const base64 = v.base64.replace(/\s+/g, '');
  if (!base64 || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    fail('Bundle CrewLink refusé : audio de sample en base64 invalide.');
  }
  const bytes = base64DecodedBytes(base64);
  if (bytes <= 0 || bytes > CREWLINK_LIMITS.audioBytesPerSample) {
    fail(`Bundle CrewLink refusé : un sample audio dépasse ${Math.round(CREWLINK_LIMITS.audioBytesPerSample / 1024 / 1024)} Mo.`);
  }
  budget.total += bytes;
  if (budget.total > CREWLINK_LIMITS.audioBytesTotal) {
    fail(`Bundle CrewLink refusé : l’audio embarqué dépasse ${Math.round(CREWLINK_LIMITS.audioBytesTotal / 1024 / 1024)} Mo au total.`);
  }
  return { mime: 'audio/wav', base64 };
}

function cleanCorrections(v: unknown): Record<string, CrewCorrectionValue> | undefined {
  if (!isRecord(v)) return undefined;
  const out: Record<string, CrewCorrectionValue> = {};
  for (const [key, value] of Object.entries(v)) {
    if (Object.keys(out).length >= 32) break;
    if (!key || key.length > 80 || SECRETISH_KEY.test(key)) continue;
    if (typeof value === 'string') {
      const text = cleanText(value, 500);
      if (text) out[key] = text;
    } else if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
    else if (typeof value === 'boolean') out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Clés jamais transportées dans `data` : secrets, paroles (aucune fonction
 * paroles dans l'écosystème), état complet d'un workspace (snapshots/
 * backups CrewOS embarquent tout l'état, réglages compris), blobs locaux
 * (audio/image en base64 ou clé IndexedDB : l'audio passe par `samples`),
 * et clés dangereuses pour les objets JS.
 */
const FORBIDDEN_DATA_KEY = /^(lyrics|paroles|state|statebefore|workspace|blobkey|base64|__proto__|constructor|prototype)$/i;
const EMAIL_IN_TEXT = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const LONG_BASE64 = /^[A-Za-z0-9+/=_-]{512,}$/;

function cleanDataString(v: string): string | undefined {
  const text = cleanText(v, CREWLINK_LIMITS.dataStringChars);
  if (!text) return undefined;
  // Blob base64 : une seule longue chaîne sans espace, pas de la prose.
  if (text.startsWith('data:') || (!/\s/.test(v.trim()) && LONG_BASE64.test(v.trim()))) return undefined;
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(text);
  if (scheme) {
    // Seule une URL https sans identifiants survit, comme les listings.
    return cleanHttpsUrl(text);
  }
  return text.replace(EMAIL_IN_TEXT, '[e-mail retiré]');
}

function cleanDataValue(v: unknown, depth: number, budget: { nodes: number; chars: number }): CrewDataValue | undefined {
  if (budget.nodes <= 0 || budget.chars <= 0) return undefined;
  budget.nodes -= 1;
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string') {
    const text = cleanDataString(v);
    if (text === undefined) return undefined;
    budget.chars -= text.length;
    return text;
  }
  if (depth >= CREWLINK_LIMITS.dataDepth) return undefined;
  if (Array.isArray(v)) {
    const out: CrewDataValue[] = [];
    for (const item of v.slice(0, CREWLINK_LIMITS.dataItemsPerArray)) {
      const cleaned = cleanDataValue(item, depth + 1, budget);
      if (cleaned !== undefined) out.push(cleaned);
      if (budget.nodes <= 0 || budget.chars <= 0) break;
    }
    return out;
  }
  if (isRecord(v)) {
    const out: Record<string, CrewDataValue> = {};
    for (const [key, value] of Object.entries(v)) {
      if (Object.keys(out).length >= CREWLINK_LIMITS.dataKeysPerObject) break;
      if (!key || key.length > 64 || SECRETISH_KEY.test(key) || FORBIDDEN_DATA_KEY.test(key)) continue;
      // Un chemin de fichier ne survit que comme nom de fichier seul.
      const raw = /^(filepath|path|filename|fileref)$/i.test(key) && typeof value === 'string'
        ? cleanFileRef(value)
        : value;
      if (raw === undefined) continue;
      const cleaned = cleanDataValue(raw, depth + 1, budget);
      if (cleaned !== undefined) out[key] = cleaned;
      if (budget.nodes <= 0 || budget.chars <= 0) break;
    }
    return out;
  }
  return undefined;
}

/** `data` générique reconstruit sous quotas ; tout le reste est abandonné. */
function cleanModuleData(v: unknown): Record<string, CrewDataValue> {
  if (!isRecord(v)) return {};
  const budget = { nodes: CREWLINK_LIMITS.dataNodes, chars: CREWLINK_LIMITS.dataCharsPerEntity };
  const cleaned = cleanDataValue(v, 0, budget);
  return isRecord(cleaned) ? cleaned as Record<string, CrewDataValue> : {};
}

function moduleQuota(collection: CrewModuleCollection): number {
  if (collection === 'agentMissions') return CREWLINK_LIMITS.agentMissions;
  if (collection === 'backups') return CREWLINK_LIMITS.backups;
  return CREWLINK_LIMITS.modulePerCollection;
}

const RIGHTS_STATUSES: Record<string, CrewRightsStatus> = {
  cleared: 'cleared', clear: 'cleared', ok: 'cleared', cleared_: 'cleared',
  pending: 'pending', 'en cours': 'pending', requested: 'pending',
  uncleared: 'uncleared', 'not cleared': 'uncleared', refused: 'uncleared', denied: 'uncleared',
  expired: 'expired', expiré: 'expired', expire: 'expired',
  unknown: 'unknown', inconnu: 'unknown',
};

/** Fail-safe : un statut de droits illisible vaut 'unknown', jamais 'cleared'. */
function cleanRightsStatus(v: unknown): CrewRightsStatus {
  const text = cleanText(v, 40)?.toLowerCase();
  return (text && RIGHTS_STATUSES[text]) || 'unknown';
}

/** Lien de listing : https uniquement, sans identifiants embarqués, sinon abandonné. */
function cleanHttpsUrl(v: unknown): string | undefined {
  const text = cleanText(v, 500);
  if (!text) return undefined;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

/** Référence de stem : nom de fichier seul, jamais un chemin. */
function cleanFileRef(v: unknown): string | undefined {
  const text = cleanText(v, 200);
  if (!text) return undefined;
  const base = text.split(/[\\/]/).filter(Boolean).pop();
  return base && base !== '.' && base !== '..' ? base.slice(0, 200) : undefined;
}

/** Participants : noms affichables seulement ; une adresse e-mail est abandonnée. */
function cleanParticipants(v: unknown): string[] {
  return cleanList(v, CREWLINK_LIMITS.refsPerItem, 80).filter((name) => !name.includes('@'));
}

function cleanPadMapping(v: unknown): CrewPadMapping[] {
  if (!Array.isArray(v)) return [];
  const out: CrewPadMapping[] = [];
  for (const raw of v.slice(0, CREWLINK_LIMITS.padMappingsPerCollab * 2)) {
    if (!isRecord(raw)) continue;
    const pad = cleanText(typeof raw.pad === 'number' ? String(raw.pad) : raw.pad, 40);
    const label = cleanText(raw.label ?? raw.action, 120);
    if (pad && label && !out.some((m) => m.pad === pad)) out.push({ pad, label });
    if (out.length >= CREWLINK_LIMITS.padMappingsPerCollab) break;
  }
  return out;
}

function cleanCount(v: unknown, max: number): number | undefined {
  const n = cleanNumber(v, 0, max);
  return n === undefined ? undefined : Math.round(n);
}

/**
 * CrewOS envoie aussi les entités phase 2 sous la forme générique
 * {title,status,notes,tags,linkedIds,data} : les champs typés BeatCrew sont
 * alors lus dans `data` quand ils sont absents au premier niveau. Le champ
 * typé explicite gagne toujours sur `data`.
 */
function dataOf(raw: Record<string, unknown>): Record<string, unknown> {
  return isRecord(raw.data) ? raw.data : {};
}

function pick(raw: Record<string, unknown>, key: string): unknown {
  return raw[key] !== undefined ? raw[key] : dataOf(raw)[key];
}

/**
 * Statut de droits : le statut générique CrewOS (« en cours ») est illisible
 * pour le ledger, on regarde alors data.clearance. Fail-safe inchangé :
 * sans mention explicite cleared, le résultat reste unknown (alerte).
 */
function cleanRightsStatusFrom(raw: Record<string, unknown>): CrewRightsStatus {
  const clearance = dataOf(raw).clearance;
  // Le statut générique CrewOS « en cours » ne dit rien des droits : si le
  // ledger précise data.clearance, c'est lui qui fait foi.
  if (clearance !== undefined && cleanText(raw.status, 40)?.toLowerCase() === 'en cours') {
    return cleanRightsStatus(clearance);
  }
  const direct = cleanRightsStatus(raw.status);
  if (direct !== 'unknown') return direct;
  return cleanRightsStatus(clearance);
}

/** Grille de pas CrewOS (booléens) -> motif affichable « x..x… ». */
function stepsToPattern(v: unknown): string | undefined {
  if (!Array.isArray(v) || !v.length || v.length > 64) return undefined;
  if (!v.every((s) => typeof s === 'boolean')) return undefined;
  return v.map((s) => (s ? 'x' : '.')).join('');
}

/**
 * Valide et normalise un bundle CrewLink reçu. Reconstruit chaque entité
 * avec ses seuls champs connus : un champ secret glissé dans le fichier
 * (clé API, token…) disparaît ici et ne peut pas ressortir à l'export.
 */
export function parseCrewLink(raw: unknown): CrewLinkBundle {
  if (!isRecord(raw)) fail('Ce fichier n’est pas un bundle CrewLink.');
  if (raw.kind !== 'crewlink' || raw.format !== 1) {
    fail('Ce fichier n’est pas un bundle CrewLink v1 (format inconnu ou version non prise en charge).');
  }
  if (raw.app !== 'CrewOS' && raw.app !== 'BeatCrew') {
    fail('Bundle CrewLink refusé : application source inconnue.');
  }
  const exportedAt = cleanDate(raw.exportedAt, new Date(0).toISOString());
  if (exportedAt === new Date(0).toISOString() && raw.exportedAt !== exportedAt) {
    fail('Bundle CrewLink refusé : date d’export illisible.');
  }
  const sourceRaw = isRecord(raw.source) ? raw.source : {};
  const entitiesRaw = isRecord(raw.entities) ? raw.entities : fail('Bundle CrewLink refusé : entités absentes.');
  const audioBudget = { total: 0 };

  const bundle: CrewLinkBundle = {
    app: raw.app,
    kind: 'crewlink',
    format: 1,
    exportedAt,
    source: {
      app: cleanText(sourceRaw.app, 80) ?? raw.app,
      ...(cleanText(sourceRaw.version, 40) ? { version: cleanText(sourceRaw.version, 40) } : {}),
    },
    entities: {
      projects: entityArray(entitiesRaw.projects, CREWLINK_LIMITS.projects, 'projects', (p) => ({
        id: cleanId(p.id, 'un identifiant de projet'),
        title: requiredText(p.title, 200, 'un titre de projet'),
        bpm: cleanNumber(p.bpm, 20, 400),
        key: cleanText(p.key, 40),
        genre: cleanText(p.genre, 80),
        status: cleanText(p.status, 80),
        notes: cleanText(p.notes, 4000),
        updatedAt: cleanDate(p.updatedAt, exportedAt),
      })),
      samples: entityArray(entitiesRaw.samples, CREWLINK_LIMITS.samples, 'samples', (s) => ({
        id: cleanId(s.id, 'un identifiant de sample'),
        name: requiredText(s.name, 200, 'un nom de sample'),
        bpm: cleanNumber(s.bpm, 20, 400),
        key: cleanText(s.key, 40),
        type: cleanText(s.type, 80),
        tags: cleanList(s.tags, CREWLINK_LIMITS.tagsPerItem, 80),
        duration: cleanNumber(s.duration, 0, CREWLINK_LIMITS.sampleSeconds),
        sourceApp: cleanText(s.sourceApp, 80),
        updatedAt: cleanDate(s.updatedAt, exportedAt),
        audio: cleanAudio(s.audio, audioBudget),
      })),
      ideas: entityArray(entitiesRaw.ideas, CREWLINK_LIMITS.ideas, 'ideas', (i) => ({
        id: cleanId(i.id, 'un identifiant d’idée'),
        title: requiredText(i.title, 200, 'un titre d’idée'),
        description: cleanText(i.description, 8000),
        chords: cleanText(i.chords, 1000),
        bpm: cleanNumber(i.bpm, 20, 400),
        key: cleanText(i.key, 40),
        genre: cleanText(i.genre, 80),
        mood: cleanText(i.mood, 80),
        status: cleanText(i.status, 80),
        sampleIds: cleanList(i.sampleIds, CREWLINK_LIMITS.refsPerItem, 128),
        updatedAt: cleanDate(i.updatedAt, exportedAt),
      })),
      notes: entityArray(entitiesRaw.notes, CREWLINK_LIMITS.notes, 'notes', (n) => ({
        id: cleanId(n.id, 'un identifiant de note'),
        title: requiredText(n.title, 200, 'un titre de note'),
        body: cleanText(n.body, 50000) ?? '',
        tags: cleanList(n.tags, CREWLINK_LIMITS.tagsPerItem, 80),
        links: cleanList(n.links, CREWLINK_LIMITS.refsPerItem, 200),
        updatedAt: cleanDate(n.updatedAt, exportedAt),
      })),
      agentTasks: entityArray(entitiesRaw.agentTasks, CREWLINK_LIMITS.agentTasks, 'agentTasks', (t) => ({
        id: cleanId(t.id, 'un identifiant de tâche agent'),
        agentId: cleanText(t.agentId, 80) ?? 'producer',
        title: requiredText(t.title, 200, 'un titre de tâche agent'),
        prompt: cleanText(t.prompt, 20000) ?? '',
        status: cleanText(t.status, 80) ?? 'todo',
        result: cleanText(t.result, 50000),
        contextRefs: cleanList(t.contextRefs, CREWLINK_LIMITS.refsPerItem, 200),
        updatedAt: cleanDate(t.updatedAt, exportedAt),
      })),
      releases: entityArray(entitiesRaw.releases, CREWLINK_LIMITS.releases, 'releases', (r) => ({
        id: cleanId(r.id, 'un identifiant de release'),
        title: requiredText(r.title, 200, 'un titre de release'),
        status: cleanText(r.status, 80) ?? 'draft',
        releaseDate: cleanText(r.releaseDate, 40),
        platforms: cleanList(r.platforms, CREWLINK_LIMITS.tagsPerItem, 80),
        updatedAt: cleanDate(r.updatedAt, exportedAt),
      })),
      feedback: entityArray(entitiesRaw.feedback, CREWLINK_LIMITS.feedback, 'feedback', (f) => ({
        id: cleanId(f.id, 'un identifiant de feedback'),
        targetType: cleanText(f.targetType, 80) ?? 'project',
        targetId: cleanId(f.targetId, 'une cible de feedback'),
        liked: typeof f.liked === 'boolean' ? f.liked : undefined,
        corrections: cleanCorrections(f.correctionsMap ?? f.corrections),
        createdAt: cleanDate(f.createdAt, exportedAt),
      })),
      mixChecks: entityArray(entitiesRaw.mixChecks, CREWLINK_LIMITS.mixChecks, 'mixChecks', (m) => ({
        id: cleanId(m.id, 'un identifiant de MixCheck'),
        title: requiredText(m.title ?? m.name, 200, 'un titre de MixCheck'),
        projectId: cleanText(m.projectId, 128),
        status: cleanText(m.status, 80),
        score: cleanNumber(pick(m, 'score'), 0, 100),
        loudnessLufs: cleanNumber(pick(m, 'loudnessLufs'), -70, 0),
        truePeakDb: cleanNumber(pick(m, 'truePeakDb'), -30, 3),
        dynamicRangeLu: cleanNumber(pick(m, 'dynamicRangeLu'), 0, 40),
        stereoWidth: cleanNumber(pick(m, 'stereoWidth'), 0, 2),
        issues: cleanList(pick(m, 'issues'), CREWLINK_LIMITS.issuesPerCheck, 300),
        notes: cleanText(m.notes, 4000),
        updatedAt: cleanDate(m.updatedAt ?? m.checkedAt, exportedAt),
      })),
      grooves: entityArray(entitiesRaw.grooves, CREWLINK_LIMITS.grooves, 'grooves', (g) => ({
        id: cleanId(g.id, 'un identifiant de groove'),
        name: requiredText(g.name ?? g.title, 200, 'un nom de groove'),
        bpm: cleanNumber(pick(g, 'bpm'), 20, 400),
        swing: cleanNumber(pick(g, 'swing'), 50, 75),
        swingUnit: g.swingUnit === 2 ? 2 as const : g.swingUnit === 1 ? 1 as const : undefined,
        family: cleanText(g.family ?? g.feel, 80),
        pocket: cleanNumber(g.pocket, 0, 1),
        humanize: cleanNumber(g.humanize, 0, 1),
        kickDensity: cleanNumber(g.kickDensity, 0, 1),
        snareDensity: cleanNumber(g.snareDensity, 0, 1),
        hatDensity: cleanNumber(g.hatDensity, 0, 1),
        pattern: cleanText(pick(g, 'pattern'), 256) ?? stepsToPattern(dataOf(g).steps),
        tags: cleanList(g.tags, CREWLINK_LIMITS.tagsPerItem, 80),
        notes: cleanText(g.notes, 4000),
        updatedAt: cleanDate(g.updatedAt, exportedAt),
      })),
      fieldRecordings: entityArray(entitiesRaw.fieldRecordings, CREWLINK_LIMITS.fieldRecordings, 'fieldRecordings', (r) => ({
        id: cleanId(r.id, 'un identifiant d’enregistrement de terrain'),
        name: requiredText(r.name ?? r.title, 200, 'un nom d’enregistrement de terrain'),
        location: cleanText(r.location, 200),
        recordedAt: r.recordedAt === undefined ? undefined : cleanDate(r.recordedAt, exportedAt),
        duration: cleanNumber(pick(r, 'duration') ?? dataOf(r).durationSec, 0, 86400),
        sampleRate: cleanCount(pick(r, 'sampleRate'), 768000),
        sampleId: cleanText(r.sampleId, 128),
        tags: cleanList(r.tags, CREWLINK_LIMITS.tagsPerItem, 80),
        notes: cleanText(r.notes, 4000),
        updatedAt: cleanDate(r.updatedAt, exportedAt),
      })),
      rights: entityArray(entitiesRaw.rights, CREWLINK_LIMITS.rights, 'rights', (r) => ({
        id: cleanId(r.id, 'un identifiant de droit'),
        title: requiredText(r.title ?? r.name, 200, 'un titre de droit'),
        projectId: cleanText(r.projectId, 128),
        sampleId: cleanText(r.sampleId, 128),
        kind: cleanText(r.kind ?? r.type, 80),
        status: cleanRightsStatusFrom(r),
        rightsHolder: cleanText(r.rightsHolder ?? r.owner, 200),
        license: cleanText(r.license, 200),
        territory: cleanText(r.territory, 80),
        expiresAt: cleanText(r.expiresAt, 40),
        notes: cleanText(r.notes, 4000),
        updatedAt: cleanDate(r.updatedAt, exportedAt),
      })),
      stems: entityArray(entitiesRaw.stems, CREWLINK_LIMITS.stems, 'stems', (s) => ({
        id: cleanId(s.id, 'un identifiant de stem'),
        name: requiredText(s.name ?? s.title, 200, 'un nom de stem'),
        projectId: cleanText(s.projectId, 128),
        role: cleanText(s.role, 80),
        format: cleanText(s.format, 40),
        sampleRate: cleanCount(s.sampleRate, 768000),
        bitDepth: cleanCount(s.bitDepth, 64),
        channels: cleanCount(s.channels, 64),
        duration: cleanNumber(s.duration, 0, 86400),
        fileRef: cleanFileRef(pick(s, 'fileRef') ?? pick(s, 'fileName')),
        status: cleanText(s.status, 80),
        updatedAt: cleanDate(s.updatedAt, exportedAt),
      })),
      collab: entityArray(entitiesRaw.collab, CREWLINK_LIMITS.collab, 'collab', (c) => ({
        id: cleanId(c.id, 'un identifiant de collaboration'),
        title: requiredText(c.title ?? c.name, 200, 'un titre de collaboration'),
        projectId: cleanText(c.projectId, 128),
        participants: cleanParticipants(c.participants ?? (Array.isArray(dataOf(c).collaborators) ? (dataOf(c).collaborators as unknown[]).map((x) => (isRecord(x) ? x.name : x)) : undefined)),
        role: cleanText(c.role, 80),
        status: cleanText(c.status, 80),
        padMapping: cleanPadMapping(c.padMapping),
        notes: cleanText(c.notes, 4000),
        updatedAt: cleanDate(c.updatedAt, exportedAt),
      })),
      listings: entityArray(entitiesRaw.listings, CREWLINK_LIMITS.listings, 'listings', (l) => ({
        id: cleanId(l.id, 'un identifiant de listing'),
        title: requiredText(l.title ?? l.name, 200, 'un titre de listing'),
        projectId: cleanText(l.projectId, 128),
        platform: cleanText(l.platform, 80),
        status: cleanText(l.status, 80),
        priceAmount: cleanNumber(pick(l, 'priceAmount') ?? dataOf(l).price, 0, 1000000),
        currency: cleanText(l.currency, 3)?.toUpperCase(),
        url: cleanHttpsUrl(l.url),
        updatedAt: cleanDate(l.updatedAt, exportedAt),
      })),
      snapshots: entityArray(entitiesRaw.snapshots, CREWLINK_LIMITS.snapshots, 'snapshots', (s) => ({
        id: cleanId(s.id, 'un identifiant de snapshot'),
        title: requiredText(s.title ?? s.name, 200, 'un titre de snapshot'),
        projectId: cleanText(s.projectId, 128),
        label: cleanText(s.label, 200),
        bpm: cleanNumber(pick(s, 'bpm'), 20, 400),
        key: cleanText(pick(s, 'key'), 40),
        genre: cleanText(pick(s, 'genre'), 80),
        swing: cleanNumber(pick(s, 'swing'), 50, 75),
        trackCount: cleanCount(s.trackCount, 10000),
        patternCount: cleanCount(s.patternCount, 10000),
        sectionCount: cleanCount(s.sectionCount, 10000),
        sampleCount: cleanCount(s.sampleCount ?? (isRecord(dataOf(s).counts) ? (dataOf(s).counts as Record<string, unknown>).samples : undefined), 100000),
        notes: cleanText(s.notes, 4000),
        createdAt: cleanDate(s.createdAt, exportedAt),
        updatedAt: cleanDate(s.updatedAt, exportedAt),
      })),
      // Collections génériques phases 3 à 5 : forme CrewOS stricte, `data`
      // assaini en profondeur. Absentes (bundle phase 1/2) = listes vides.
      ...Object.fromEntries(CREW_MODULE_COLLECTIONS.map((collection) => [
        collection,
        entityArray(entitiesRaw[collection], moduleQuota(collection), collection, (e) => ({
          id: cleanId(e.id, `un identifiant ${collection}`),
          title: requiredText(e.title ?? e.name, 200, `un titre ${collection}`),
          status: cleanText(e.status, 80) ?? 'en cours',
          notes: cleanText(e.notes, 4000) ?? '',
          tags: cleanList(e.tags, CREWLINK_LIMITS.tagsPerItem, 80),
          linkedIds: cleanList(e.linkedIds, CREWLINK_LIMITS.refsPerItem, 128),
          data: cleanModuleData(e.data),
          updatedAt: cleanDate(e.updatedAt, exportedAt),
        })),
      ])) as CrewModuleEntities,
    },
  };

  if (raw.taste !== undefined) {
    const taste = normalizeTaste(raw.taste);
    if (Object.keys(taste.genres).length) bundle.taste = taste;
  }
  if (Array.isArray(raw.activity)) {
    if (raw.activity.length > CREWLINK_LIMITS.activity) {
      fail(`Bundle CrewLink refusé : trop d’activité (maximum ${CREWLINK_LIMITS.activity}).`);
    }
    bundle.activity = raw.activity.filter(isRecord).map((a) => ({
      id: cleanText(a.id, 128),
      type: cleanText(a.type, 80),
      text: cleanText(a.text ?? a.message, 1000),
      createdAt: a.createdAt === undefined ? undefined : cleanDate(a.createdAt, exportedAt),
    }));
  }
  // Les champs optionnels undefined ne doivent pas polluer le JSON réexporté.
  return JSON.parse(JSON.stringify(bundle)) as CrewLinkBundle;
}

/** Lit un fichier .crewlink.json, taille contrôlée avant le parsing. */
export function parseCrewLinkText(text: string): CrewLinkBundle {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > CREWLINK_LIMITS.fileBytes) {
    fail(`Ce bundle CrewLink est trop lourd : ${Math.round(bytes / 1024 / 1024)} Mo (maximum ${Math.round(CREWLINK_LIMITS.fileBytes / 1024 / 1024)} Mo).`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    fail('Ce fichier CrewLink est corrompu (JSON illisible).');
  }
  return parseCrewLink(raw);
}

function epochMs(iso: string): number {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

/**
 * Forme sur le fil : le lecteur CrewOS exige des dates en millisecondes
 * epoch et, pour chaque collection module (phase 2 comprise), la forme
 * générique {title,status,notes,tags,linkedIds,data,updatedAt:number}.
 * Les champs typés phase 2 restent présents à côté du miroir générique :
 * un lecteur BeatCrew phase 2 les relit tels quels, CrewOS lit le miroir.
 * Le round-trip BeatCrew (parse ∘ serialize) est stable.
 */
function crewLinkWire(bundle: CrewLinkBundle): unknown {
  const e = bundle.entities;
  const dated = <T extends { updatedAt: string }>(items: T[]) =>
    items.map((item) => ({ ...item, updatedAt: epochMs(item.updatedAt) }));
  const mirror = (
    item: Record<string, unknown>,
    generic: { title: string; status?: string; notes?: string; tags?: string[]; linkedIds?: string[] },
  ) => ({
    ...item,
    title: generic.title,
    // '' plutôt qu'un statut inventé : CrewOS exige une chaîne, BeatCrew
    // relit '' comme absent (round-trip stable).
    status: generic.status ?? '',
    notes: generic.notes ?? '',
    tags: generic.tags ?? [],
    linkedIds: generic.linkedIds ?? [],
    data: cleanModuleData(item),
    updatedAt: epochMs(String(item.updatedAt)),
  });
  const entities: Record<string, unknown> = {
    projects: dated(e.projects),
    samples: dated(e.samples),
    ideas: dated(e.ideas),
    notes: dated(e.notes),
    agentTasks: dated(e.agentTasks),
    releases: dated(e.releases),
    // CrewOS attend corrections en texte ; la forme objet voyage à côté
    // (correctionsMap) pour le round-trip BeatCrew.
    feedback: e.feedback.map((f) => ({
      ...f,
      ...(f.corrections
        ? {
          corrections: Object.entries(f.corrections).map(([k, v]) => `${k}: ${v}`).join(' · '),
          correctionsMap: f.corrections,
        }
        : {}),
      createdAt: epochMs(f.createdAt),
    })),
    mixChecks: e.mixChecks.map((m) => mirror({ ...m }, {
      title: m.title, status: m.status, notes: m.notes,
      linkedIds: m.projectId ? [m.projectId] : [],
    })),
    grooves: e.grooves.map((g) => mirror({ ...g }, {
      title: g.name, notes: g.notes, tags: g.tags,
    })),
    fieldRecordings: e.fieldRecordings.map((r) => mirror({ ...r }, {
      title: r.name, notes: r.notes, tags: r.tags,
      linkedIds: r.sampleId ? [r.sampleId] : [],
    })),
    rights: e.rights.map((r) => mirror({ ...r }, {
      title: r.title, status: r.status, notes: r.notes,
      linkedIds: [r.projectId, r.sampleId].filter((x): x is string => !!x),
    })),
    stems: e.stems.map((s) => mirror({ ...s }, {
      title: s.name, status: s.status,
      linkedIds: s.projectId ? [s.projectId] : [],
    })),
    collab: e.collab.map((c) => mirror({ ...c }, {
      title: c.title, status: c.status, notes: c.notes,
      linkedIds: c.projectId ? [c.projectId] : [],
    })),
    listings: e.listings.map((l) => mirror({ ...l }, {
      title: l.title, status: l.status,
      linkedIds: l.projectId ? [l.projectId] : [],
    })),
    snapshots: e.snapshots.map((s) => ({
      ...mirror({ ...s }, {
        title: s.title, notes: s.notes,
        linkedIds: s.projectId ? [s.projectId] : [],
      }),
      createdAt: epochMs(s.createdAt),
    })),
  };
  for (const collection of CREW_MODULE_COLLECTIONS) {
    entities[collection] = dated(e[collection]);
  }
  return {
    ...bundle,
    entities,
    ...(bundle.activity
      ? {
        activity: bundle.activity.map((a) => ({
          ...a,
          message: a.text ?? a.type ?? '',
          ...(a.createdAt ? { createdAt: epochMs(a.createdAt) } : {}),
        })),
      }
      : {}),
  };
}

export function serializeCrewLink(bundle: CrewLinkBundle): string {
  // Revalider à la sortie : même un bundle construit en mémoire ne peut pas
  // embarquer un champ que le protocole ne connaît pas.
  return JSON.stringify(crewLinkWire(parseCrewLink(bundle)), null, 2);
}

export interface CrewLinkSummary {
  projects: number;
  samples: number;
  samplesWithAudio: number;
  sampleReferences: number;
  ideas: number;
  notes: number;
  agentTasks: number;
  releases: number;
  feedback: number;
  hasTaste: boolean;
  mixChecks: number;
  grooves: number;
  fieldRecordings: number;
  rights: number;
  /** droits non cleared (pending/uncleared/expired/unknown) : à alerter avant export/release */
  rightsAlerts: number;
  stems: number;
  collab: number;
  listings: number;
  snapshots: number;
  /** comptes par collection générique phases 3 à 7 */
  modules: Record<CrewModuleCollection, number>;
  moduleTotal: number;
  agentMissions: number;
}

export function summarizeCrewLink(bundle: CrewLinkBundle): CrewLinkSummary {
  const e = bundle.entities;
  const withAudio = e.samples.filter((s) => s.audio).length;
  return {
    projects: e.projects.length,
    samples: e.samples.length,
    samplesWithAudio: withAudio,
    sampleReferences: e.samples.length - withAudio,
    ideas: e.ideas.length,
    notes: e.notes.length,
    agentTasks: e.agentTasks.length,
    releases: e.releases.length,
    feedback: e.feedback.length,
    hasTaste: !!bundle.taste,
    mixChecks: e.mixChecks.length,
    grooves: e.grooves.length,
    fieldRecordings: e.fieldRecordings.length,
    rights: e.rights.length,
    rightsAlerts: rightsAlerts(bundle).length,
    stems: e.stems.length,
    collab: e.collab.length,
    listings: e.listings.length,
    snapshots: e.snapshots.length,
    modules: Object.fromEntries(
      CREW_MODULE_COLLECTIONS.map((c) => [c, e[c].length]),
    ) as Record<CrewModuleCollection, number>,
    moduleTotal: CREW_MODULE_COLLECTIONS.reduce((sum, c) => sum + e[c].length, 0),
    agentMissions: e.agentMissions.length,
  };
}

/**
 * Droits qui doivent alerter avant un export ou une release : tout ce qui
 * n'est pas explicitement cleared. Sans projectId, tout le ledger compte ;
 * avec, on garde les entrées du projet et celles sans projet rattaché.
 */
export function rightsAlerts(bundle: CrewLinkBundle, projectId?: string): CrewRight[] {
  return bundle.entities.rights.filter(
    (r) => r.status !== 'cleared' && (!projectId || !r.projectId || r.projectId === projectId),
  );
}

export function rightsAlertText(alerts: CrewRight[]): string {
  if (!alerts.length) return '';
  const detail = alerts.slice(0, 8).map((r) => `« ${r.title} » (${r.status})`).join(', ');
  return `Droits non cleared (${alerts.length}) : ${detail}${alerts.length > 8 ? `, +${alerts.length - 8}` : ''}. Vérifie le RightsLedger avant export ou release.`;
}

export interface CrewExportSample extends SampleMeta {
  /** WAV base64, seulement si l'utilisateur demande l'audio embarqué */
  audioBase64?: string;
}

/** Instantané TimeCapsule du projet courant : métadonnées seulement. */
export function snapshotFromProject(project: Project, now = new Date()): CrewSnapshot {
  return {
    id: `snapshot-${project.id}-${now.getTime()}`,
    title: project.name,
    projectId: project.id,
    label: `Snapshot du ${now.toISOString().slice(0, 10)}`,
    bpm: Math.round(project.bpm),
    key: keyShort(project.key),
    genre: project.genre,
    swing: Math.round(project.swing),
    trackCount: project.tracks.length,
    patternCount: project.patterns.length,
    sectionCount: project.sections.length,
    sampleCount: project.library?.length ?? 0,
    notes: project.crew?.vision?.lane ? `Direction : ${project.crew.vision.lane}` : undefined,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
}

/** GrooveDNA du projet courant : swing réel et famille de feel si les agents l'ont choisie. */
export function grooveFromProject(project: Project, now = new Date()): CrewGroove {
  const feel = project.crew?.vision?.feel;
  return {
    id: `groove-${project.id}`,
    name: `Groove de « ${project.name} »`,
    bpm: Math.round(project.bpm),
    swing: Math.round(project.swing),
    swingUnit: project.swingUnit ?? 1,
    family: feel?.family,
    pocket: feel ? Math.max(0, Math.min(1, feel.pocket)) : undefined,
    humanize: feel ? Math.max(0, Math.min(1, feel.loose)) : undefined,
    tags: project.genre ? [project.genre] : [],
    notes: project.crew?.vision?.signature,
    updatedAt: now.toISOString(),
  };
}

/**
 * MixCheck du projet quand des mesures existent déjà (scores d'écoute des
 * agents et/ou profil de la référence mesurée sur l'appareil). Sans mesure,
 * null : on n'invente pas un contrôle qui n'a pas eu lieu.
 */
export function mixCheckFromProject(project: Project, now = new Date()): CrewMixCheck | null {
  const review = project.crew?.review;
  const profile = project.crew?.reference?.profile;
  if (!review && !profile) return null;
  const scores = review ? Object.values(review).filter((v) => Number.isFinite(v)) : [];
  const issues = review
    ? Object.entries(review)
      .filter(([, v]) => Number.isFinite(v) && v < 60)
      .sort((a, b) => a[1] - b[1])
      .slice(0, CREWLINK_LIMITS.issuesPerCheck)
      .map(([criterion, v]) => `${criterion} : ${Math.round(v)}/100 à retravailler`)
    : [];
  return {
    id: `mixcheck-${project.id}`,
    title: `Écoute de « ${project.name} »`,
    projectId: project.id,
    status: issues.length ? 'à retravailler' : 'écouté',
    score: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : undefined,
    loudnessLufs: profile ? Math.round(profile.loudness.lufs * 10) / 10 : undefined,
    truePeakDb: profile ? Math.round(profile.loudness.truePeakDb * 10) / 10 : undefined,
    dynamicRangeLu: profile ? Math.round(profile.loudness.lra * 10) / 10 : undefined,
    stereoWidth: profile ? Math.round(profile.stereo.width * 100) / 100 : undefined,
    issues,
    notes: project.crew?.reference ? `Référence mesurée : ${project.crew.reference.name}` : undefined,
    updatedAt: now.toISOString(),
  };
}

/** ArrangementMap du projet courant : sections réelles, énergie si connue. */
export function arrangementFromProject(project: Project, now = new Date()): CrewModuleEntity {
  return {
    id: `arrangement-${project.id}`,
    title: `Structure de « ${project.name} »`,
    status: 'en cours',
    notes: project.crew?.vision?.lane ? `Direction : ${project.crew.vision.lane}` : '',
    tags: project.genre ? [project.genre] : [],
    linkedIds: [project.id],
    data: {
      bpm: Math.round(project.bpm),
      key: keyShort(project.key),
      sections: project.sections.slice(0, 64).map((section) => {
        const pattern = project.patterns.find((p) => p.id === section.patternId);
        return {
          name: section.name,
          bars: section.bars,
          ...(pattern?.part ? { part: pattern.part } : {}),
          ...(pattern?.energy !== undefined ? { energy: Math.round(pattern.energy * 10) } : {}),
        };
      }),
    },
    updatedAt: now.toISOString(),
  };
}

/** MetadataForge du projet : titre, tempo, tonalité, genre — rien d'inventé. */
export function metadataFromProject(project: Project, now = new Date()): CrewModuleEntity {
  return {
    id: `metadata-${project.id}`,
    title: project.name,
    status: 'en cours',
    notes: project.crew?.vision?.signature ?? '',
    tags: [project.genre, project.mood].filter((x): x is string => !!x),
    linkedIds: [project.id],
    data: {
      title: project.name,
      bpm: Math.round(project.bpm),
      key: keyShort(project.key),
      ...(project.genre ? { genre: project.genre } : {}),
      ...(project.mood ? { mood: project.mood } : {}),
      swing: Math.round(project.swing),
    },
    updatedAt: now.toISOString(),
  };
}

/** DrumLab du projet : pistes de batterie réelles (rôles et types synthétisés). */
export function kitFromProject(project: Project, now = new Date()): CrewModuleEntity {
  const drums = project.tracks.filter((t) => t.kind === 'drum');
  return {
    id: `kit-${project.id}`,
    title: `Kit de « ${project.name} »`,
    status: 'en cours',
    notes: 'Sons synthétisés/modélisés dans BeatCrew, aucun sample embarqué.',
    tags: project.genre ? [project.genre] : [],
    linkedIds: [project.id],
    data: {
      bpm: Math.round(project.bpm),
      swing: Math.round(project.swing),
      pads: drums.slice(0, 32).map((t) => ({
        name: t.name,
        role: t.role,
        ...(t.drum ? { type: t.drum.type } : {}),
        ...(t.sampleId ? { sampleId: t.sampleId } : {}),
      })),
    },
    updatedAt: now.toISOString(),
  };
}

/** Métriques projet renvoyées à CrewOS, notamment en retour de mission. */
export function projectMetricsData(project: Project): Record<string, CrewDataValue> {
  const review = project.crew?.review;
  const scores = review ? Object.values(review).filter((v) => Number.isFinite(v)) : [];
  return {
    projectId: project.id,
    title: project.name,
    bpm: Math.round(project.bpm),
    key: keyShort(project.key),
    ...(project.genre ? { genre: project.genre } : {}),
    swing: Math.round(project.swing),
    trackCount: project.tracks.length,
    patternCount: project.patterns.length,
    sectionCount: project.sections.length,
    sampleCount: project.library?.length ?? 0,
    ...(scores.length
      ? { reviewScore: Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) }
      : {}),
  };
}

/**
 * Retour BeatCrew sur les missions AgentOS reçues : une entité agentMissions
 * de rapport (métriques du projet courant) + un feedback par mission. On ne
 * prétend pas avoir exécuté la mission : c'est l'état réel du projet après
 * lecture du brief, à charge pour Lorenzo/AgentOS de juger.
 */
export function missionReturnEntity(
  project: Project,
  missions: CrewModuleEntity[],
  now = new Date(),
): CrewModuleEntity {
  return {
    id: `beatcrew-return-${project.id}`,
    title: `Retour BeatCrew : ${project.name}`,
    status: 'rapport',
    notes: `État du projet BeatCrew après réception de ${missions.length} mission(s) AgentOS. Aucune exécution automatique : briefs relus, projet inchangé sans action explicite.`,
    tags: ['beatcrew', 'rapport'],
    linkedIds: missions.map((m) => m.id).slice(0, CREWLINK_LIMITS.refsPerItem),
    data: {
      ...projectMetricsData(project),
      missionIds: missions.map((m) => m.id).slice(0, CREWLINK_LIMITS.refsPerItem),
    },
    updatedAt: now.toISOString(),
  };
}

/**
 * Bundle sortant BeatCrew -> CrewOS : projet courant, métadonnées de la
 * bibliothèque, goût partagé, et en phase 2 le snapshot TimeCapsule, le
 * groove du projet, son MixCheck si des mesures existent, plus les entités
 * phase 2 reçues qu'on choisit de renvoyer (droits, stems…) — revalidées
 * par parseCrewLink comme tout le reste. Phases 3 à 5 : arrangement,
 * métadonnées et kit du projet sont générés, les collections génériques
 * reçues repartent revalidées, et des missions reçues déclenchent un
 * retour rapport + feedback avec les métriques du projet. Aucun réglage,
 * aucune clé : la fonction ne reçoit même pas les settings.
 */
export function createCrewLinkBundle(input: {
  project: Project;
  samples: CrewExportSample[];
  taste?: Taste;
  feedback?: CrewFeedback[];
  activity?: CrewActivity[];
  /** entités phase 2 à renvoyer vers CrewOS (ex. ledger de droits reçu) */
  phase2?: Partial<Pick<CrewLinkBundle['entities'], 'mixChecks' | 'grooves' | 'fieldRecordings' | 'rights' | 'stems' | 'collab' | 'listings' | 'snapshots'>>;
  /** collections génériques phases 3 à 8 reçues, à renvoyer revalidées */
  modules?: Partial<CrewModuleEntities>;
  version?: string;
  now?: Date;
}): CrewLinkBundle {
  const now = input.now ?? new Date();
  const p = input.project;
  const receivedMissions = (input.modules?.agentMissions ?? [])
    .filter((m) => !m.id.startsWith('beatcrew-return-'));
  const generated: Partial<CrewModuleEntities> = {
    kits: [kitFromProject(p, now)],
    arrangements: [arrangementFromProject(p, now)],
    metadata: [metadataFromProject(p, now)],
    signatures: [{
      id: `signature-${p.id}`,
      title: 'Signature Lorenzo — rap FR mélancolique',
      status: 'actif',
      notes: 'Goût Spotify comme référence, sans copier un artiste ; centre solide, 808 lisible, mélodie mémorable.',
      tags: ['rap-fr', 'melancolique', 'signature'],
      linkedIds: [p.id],
      data: {
        artists: ['So La Lune', 'Bouss', 'Jul', 'SCH', 'Maes', 'PNL', 'Vald', 'Souffrance'],
        descriptors: ['mélodies mineures', '808 accordée', 'hats précis', 'espace pour la voix'],
        bpm: Math.round(p.bpm),
        genre: p.genre ?? 'trap',
      },
      updatedAt: now.toISOString(),
    }],
    dawExports: [{
      id: `daw-${p.id}-${now.getTime()}`,
      title: `Pack DAW ${p.name}`,
      status: 'prêt à exporter',
      notes: 'Stems WAV 24 bits, mix 32 float, MIDI, MusicXML et manifest ; vérifier les droits avant envoi.',
      tags: ['daw', 'stems', 'midi'],
      linkedIds: [p.id],
      data: { bpm: Math.round(p.bpm), tracks: p.tracks.length, formats: ['wav24', 'wav32f', 'midi', 'musicxml', 'json'] },
      updatedAt: now.toISOString(),
    }],
    spotifyImports: [{
      id: 'spotify-taste-seed-lorenzo',
      title: 'Profil de goût Spotify de Lorenzo',
      status: 'seed corrigeable',
      notes: 'Métadonnées autorisées uniquement ; aucun audio Spotify, aucune ingestion ML du contenu Spotify.',
      tags: ['spotify', 'gout', 'rap-fr'],
      linkedIds: [],
      data: {
        artists: ['So La Lune', 'Bouss', 'Jul', 'SCH', 'Maes', 'PNL', 'Vald', 'Souffrance'],
        genres: ['rap français', 'trap mélodique', 'cloud rap', 'drill'],
        moods: ['mélancolique', 'sombre', 'planant'],
      },
      updatedAt: now.toISOString(),
    }],
    resourceHunts: [{
      id: 'free-resource-hunter-registry',
      title: 'Registre ressources gratuites',
      status: 'licence + quarantaine',
      notes: 'Freesound, Internet Archive, Wikimedia, Openverse, Pianobook, VSCO2, Philharmonia, SampleRadar, Looperman, BandLab, 99Sounds et datasets MIDI ouverts ; licence vérifiée par item.',
      tags: ['samples', 'midi', 'licences'],
      linkedIds: [],
      data: { commercialOnlyDefault: true, quarantineAmbiguous: true },
      updatedAt: now.toISOString(),
    }],
    models: [{
      id: `the-brain-${p.id}`,
      title: 'THE Brain BeatCrew',
      status: 'intégré léger',
      notes: 'Perception, mémoires, modèle du monde studio, plan 12 agents, critique, apprentissage et méta-cognition. Aucun modèle externe requis.',
      tags: ['the-brain', 'memoire', 'gout', 'objectifs', 'missions', 'feedback'],
      linkedIds: [p.id],
      data: {
        externalModelRequired: false,
        storageDeviceGb: 1024,
        reserveFreeGb: 128,
        hotGb: 4,
        warmGb: 64,
        coldGb: 384,
        cpuSliceMs: 8,
        ramMb: 64,
        artists: ['So La Lune', 'Bouss', 'Jul', 'SCH', 'Maes', 'PNL', 'Vald', 'Souffrance'],
      },
      updatedAt: now.toISOString(),
    }],
    legacyArchives: [{
      id: `legacy-${p.id}-${now.getTime()}`,
      title: `Archive ${p.name}`,
      status: 'manifest prêt',
      notes: 'Formats ouverts .beatcrew/WAV/MIDI/MusicXML/CrewLink ; archive chiffrée et test de restauration recommandés.',
      tags: ['archive', 'backup'],
      linkedIds: [p.id],
      data: { formats: ['beatcrew', 'wav24', 'wav32f', 'midi', 'musicxml', 'crewlink'] },
      updatedAt: now.toISOString(),
    }],
    realisticAudio: [{
      id: `realistic-${p.id}`,
      title: 'Realistic Audio Engine BeatCrew',
      status: 'hybride local',
      notes: 'Cordes/membranes modélisées, multisamples round-robin licenciés, convolution IR, neural DSP léger, freeze réversible et QC A/B réalisme.',
      tags: ['realistic-audio', 'physical-modeling', 'multisample', 'convolution'],
      linkedIds: [p.id],
      data: { engines: ['physical-string', 'physical-membrane', 'multisample', 'synth', 'cloud-audio', 'cluster-render'], presets: ['piano-rap-fr-melancolique', 'guitare-cloud', 'drums-acoustiques-drill', 'texture-cinematique'] },
      updatedAt: now.toISOString(),
    }],
    cloudMusic: [{
      id: 'cloud-music-registry',
      title: 'Cloud musique gratuit/configurable',
      status: 'endpoint personnel + quarantaine',
      notes: 'ACE-Step/Stable Audio/ElevenLabs/HF endpoint personnel ; MusicGen non commercial bloqué en monétisé ; Suno/Udio import manuel seulement, aucun scraping.',
      tags: ['cloud-music', 'licences', 'quotas', 'rights-ledger'],
      linkedIds: [],
      data: { providers: ['ace-step', 'stable-audio', 'elevenlabs', 'hf-endpoint', 'musicgen-blocked-commercial', 'suno-manual', 'udio-manual'], quarantineRequired: true },
      updatedAt: now.toISOString(),
    }],
    modelRuntime: [{
      id: 'crewmodel-runtime-beatcrew',
      title: 'CrewModel Runtime BeatCrew',
      status: 'catalogue + adaptateurs',
      notes: 'GGUF/ONNX/LiteRT/ExecuTorch via WASM/WebGPU/pont natif ; aucun runtime externe obligatoire, socle intégré toujours disponible.',
      tags: ['gguf', 'onnx', 'litert', 'executorch', 'llama-cpp', 'webgpu', 'wasm'],
      linkedIds: [],
      data: { formats: ['gguf', 'onnx', 'litert', 'executorch', 'mlp-json', 'symbolic'], externalRuntimeRequired: false },
      updatedAt: now.toISOString(),
    }],
    crewMesh: [{
      id: 'crewmesh-cluster-lorenzo',
      title: 'CrewMesh PC + Android',
      status: 'appairage à valider sur appareils',
      notes: 'PC + Xiaomi 15T Pro + 2 téléphones Android : stems, rendus, candidats, embeddings, inférence, checkpoints/failover, batterie/thermique.',
      tags: ['cluster', 'pc', 'android', 'xiaomi', 'failover'],
      linkedIds: [],
      data: { maxAndroidNodes: 3, tasks: ['stems', 'render', 'candidates', 'embeddings', 'inference', 'audio-generation', 'qc'] },
      updatedAt: now.toISOString(),
    }],
    brainRoutes: [{
      id: `brain-v3-${p.id}`,
      title: 'THE Brain v3 — routage local/cluster/cloud',
      status: 'actif',
      notes: 'Choix selon qualité/coût/latence/licence/confidentialité/batterie ; effets manuels verrouillés intouchables.',
      tags: ['the-brain-v3', 'routing', 'local', 'cluster', 'cloud-free'],
      linkedIds: [p.id],
      data: { routes: ['local-integrated', 'local-model', 'crewmesh-cluster', 'cloud-free', 'manual-import'], lockedEffectsProtected: true },
      updatedAt: now.toISOString(),
    }],
    completenessAudits: [{
      id: 'completeness-audit-beatcrew',
      title: 'Audit de complétude BeatCrew',
      status: 'matrice docs/COMPLETENESS_AUDIT.md',
      notes: 'Onboarding, modèles/licences/hash/RAM, clés/quotas, file génération, offline, cluster, stockage, droits, DAW/MIDI/stems/WAV, presets/A/B/undo/freeze, effets verrous, MIDI Learn, accessibilité, diagnostics, backup/migrations/rollback, aide FR et tests parcours.',
      tags: ['completeness', 'onboarding', 'diagnostics', 'backup', 'offline'],
      linkedIds: [p.id],
      data: { areas: 41, excludedFeaturesRespected: true },
      updatedAt: now.toISOString(),
    }],
    ...(receivedMissions.length
      ? { agentMissions: [missionReturnEntity(p, receivedMissions, now)] }
      : {}),
  };
  const modules = Object.fromEntries(CREW_MODULE_COLLECTIONS.map((collection) => {
    const fresh = generated[collection] ?? [];
    const received = (input.modules?.[collection] ?? [])
      .filter((entity) => !fresh.some((g) => g.id === entity.id));
    // Les entités générées comptent dans le quota : on tronque le reçu,
    // jamais l'export entier en échec.
    return [collection, [...fresh, ...received].slice(0, moduleQuota(collection))];
  })) as CrewModuleEntities;
  const missionFeedback: CrewFeedback[] = receivedMissions
    .slice(0, CREWLINK_LIMITS.feedback)
    .map((mission) => ({
      id: `feedback-${mission.id}-${p.id}`,
      targetType: 'agentMission',
      targetId: mission.id,
      corrections: {
        project: p.name,
        bpm: Math.round(p.bpm),
        sections: p.sections.length,
        patterns: p.patterns.length,
        tracks: p.tracks.length,
      },
      createdAt: now.toISOString(),
    }));
  const notes = [
    p.crew?.vision?.lane ? `Direction : ${p.crew.vision.lane}` : '',
    p.crew?.vision?.signature ? `Signature : ${p.crew.vision.signature}` : '',
    p.crew?.progression ? `Progression : ${p.crew.progression}` : '',
  ].filter(Boolean).join('\n');
  const mixCheck = mixCheckFromProject(p, now);
  const bundle: CrewLinkBundle = {
    app: 'BeatCrew',
    kind: 'crewlink',
    format: 1,
    exportedAt: now.toISOString(),
    source: { app: 'BeatCrew', ...(input.version ? { version: input.version } : {}) },
    entities: {
      projects: [{
        id: p.id,
        title: p.name,
        bpm: Math.round(p.bpm),
        key: keyShort(p.key),
        genre: p.genre,
        status: 'en cours',
        notes: notes || undefined,
        updatedAt: new Date(p.updatedAt || now.getTime()).toISOString(),
      }],
      samples: input.samples.slice(0, CREWLINK_LIMITS.samples).map((s) => ({
        id: s.id,
        name: s.name,
        bpm: s.bpm,
        key: s.key,
        type: s.source,
        tags: [],
        duration: Math.round(s.duration * 1000) / 1000,
        sourceApp: 'BeatCrew',
        updatedAt: new Date(s.createdAt || now.getTime()).toISOString(),
        ...(s.audioBase64 ? { audio: { mime: 'audio/wav' as const, base64: s.audioBase64 } } : {}),
      })),
      ideas: [],
      notes: [],
      agentTasks: [],
      releases: [],
      feedback: [...(input.feedback ?? []), ...missionFeedback]
        .slice(0, CREWLINK_LIMITS.feedback),
      mixChecks: [...(mixCheck ? [mixCheck] : []), ...(input.phase2?.mixChecks ?? [])]
        .slice(0, CREWLINK_LIMITS.mixChecks),
      grooves: [grooveFromProject(p, now), ...(input.phase2?.grooves ?? [])]
        .slice(0, CREWLINK_LIMITS.grooves),
      fieldRecordings: (input.phase2?.fieldRecordings ?? []).slice(0, CREWLINK_LIMITS.fieldRecordings),
      rights: (input.phase2?.rights ?? []).slice(0, CREWLINK_LIMITS.rights),
      stems: (input.phase2?.stems ?? []).slice(0, CREWLINK_LIMITS.stems),
      collab: (input.phase2?.collab ?? []).slice(0, CREWLINK_LIMITS.collab),
      listings: (input.phase2?.listings ?? []).slice(0, CREWLINK_LIMITS.listings),
      snapshots: [snapshotFromProject(p, now), ...(input.phase2?.snapshots ?? [])]
        .slice(0, CREWLINK_LIMITS.snapshots),
      ...modules,
    },
    ...(input.taste && Object.keys(input.taste.genres).length ? { taste: normalizeTaste(input.taste) } : {}),
    ...(input.activity?.length ? { activity: input.activity } : {}),
  };
  return parseCrewLink(bundle);
}

const ROOT_NAMES: Record<string, number> = {
  c: 0, 'c#': 1, db: 1, d: 2, 'd#': 3, eb: 3, e: 4, f: 5, 'f#': 6, gb: 6,
  g: 7, 'g#': 8, ab: 8, a: 9, 'a#': 10, bb: 10, b: 11,
  do: 0, 'do#': 1, ré: 2, re: 2, 'ré#': 3, mi: 4, fa: 5, 'fa#': 6,
  sol: 7, 'sol#': 8, la: 9, 'la#': 10, si: 11,
};

const SCALE_WORDS: Array<[RegExp, ScaleName]> = [
  [/harmonic\s*minor|mineur\s*harmonique/i, 'harmonicMinor'],
  [/melodic\s*minor|mineur\s*m[ée]lodique/i, 'melodicMinor'],
  [/dorian|dorien/i, 'dorian'],
  [/phrygian|phrygien/i, 'phrygian'],
  [/lydian|lydien/i, 'lydian'],
  [/mixolydian|mixolydien/i, 'mixolydian'],
  [/minor\s*pent|penta.*mineur/i, 'minorPentatonic'],
  [/major\s*pent|penta.*majeur/i, 'majorPentatonic'],
  [/blues/i, 'blues'],
  [/minor|mineur|\bm\b/i, 'minor'],
  [/major|majeur/i, 'major'],
];

/** « F minor », « Fa mineur », « Am », « C# dorien » -> tonalité BeatCrew. */
export function parseCrewKey(text: string | undefined): KeySignature | null {
  if (!text) return null;
  const clean = text.trim().toLowerCase().replace(/♯/g, '#').replace(/♭/g, 'b');
  const m = /^(do|ré|re|mi|fa|sol|la|si|[a-g])(#|b)?\s*(.*)$/.exec(clean);
  if (!m) return null;
  const root = ROOT_NAMES[`${m[1]}${m[2] ?? ''}`];
  if (root === undefined) return null;
  const rest = m[3] ?? '';
  if (rest && !/^(m|minor|mineur|major|majeur|harmonic|melodic|dorian|dorien|phrygian|phrygien|lydian|lydien|mixolydian|mixolydien|pent|blues)/.test(rest)) {
    return null;
  }
  const scale = SCALE_WORDS.find(([re]) => re.test(rest))?.[1] ?? (rest === 'm' ? 'minor' : 'major');
  return { root, scale };
}

/**
 * Une idée CrewOS devient un nouveau projet BeatCrew de départ. Le projet
 * courant n'est jamais modifié ici : l'écran demande confirmation, sauvegarde
 * l'ancien, puis ouvre celui-ci.
 */
export function ideaToProject(idea: CrewIdea): Project {
  const project = newProject(idea.title.slice(0, 120) || 'Idée CrewOS');
  if (idea.bpm) project.bpm = Math.max(40, Math.min(240, Math.round(idea.bpm)));
  const key = parseCrewKey(idea.key);
  if (key) project.key = key;
  if (isGenreId(idea.genre)) project.genre = idea.genre;
  if (idea.mood) project.mood = idea.mood.slice(0, 80);
  project.library = [];
  return project;
}

export function ideaToBriefText(idea: CrewIdea): string {
  return [
    `Idée CrewOS : ${idea.title}`,
    idea.description,
    idea.genre ? `Style visé : ${idea.genre}` : '',
    idea.mood ? `Ambiance : ${idea.mood}` : '',
    idea.bpm ? `Tempo : ${Math.round(idea.bpm)} BPM` : '',
    idea.key ? `Tonalité : ${idea.key}` : '',
    idea.chords ? `Accords : ${idea.chords}` : '',
    idea.sampleIds.length ? `Samples associés (SampleVault) : ${idea.sampleIds.join(', ')}` : '',
  ].filter(Boolean).join('\n');
}

export function noteToBriefText(note: CrewNote): string {
  return [
    `Note MindCrew : ${note.title}`,
    note.body,
    note.tags.length ? `Tags : ${note.tags.join(', ')}` : '',
    note.links.length ? `Liens : ${note.links.join(', ')}` : '',
  ].filter(Boolean).join('\n');
}

export function agentTaskToBriefText(task: CrewAgentTask): string {
  return [
    `Tâche AgentHub (${task.agentId}) : ${task.title}`,
    task.prompt,
    task.result ? `Résultat déjà obtenu :\n${task.result}` : '',
    task.contextRefs.length ? `Contexte : ${task.contextRefs.join(', ')}` : '',
  ].filter(Boolean).join('\n');
}

/** MixCheck -> brief agents avec checklist visible des points à corriger. */
export function mixCheckToBriefText(check: CrewMixCheck): string {
  const measures = [
    check.score !== undefined ? `score ${Math.round(check.score)}/100` : '',
    check.loudnessLufs !== undefined ? `${check.loudnessLufs} LUFS` : '',
    check.truePeakDb !== undefined ? `true peak ${check.truePeakDb} dBTP` : '',
    check.dynamicRangeLu !== undefined ? `dynamique ${check.dynamicRangeLu} LU` : '',
    check.stereoWidth !== undefined ? `largeur stéréo ${check.stereoWidth}` : '',
  ].filter(Boolean).join(' · ');
  return [
    `MixCheck CrewOS : ${check.title}${check.status ? ` (${check.status})` : ''}`,
    measures ? `Mesures : ${measures}` : '',
    check.issues.length
      ? `Checklist à corriger :\n${check.issues.map((issue) => `- [ ] ${issue}`).join('\n')}`
      : 'Aucun point bloquant signalé : vérifier à l’écoute avant release.',
    check.notes,
    'Corrige ces points dans le mix/master sans changer la composition, puis réécoute.',
  ].filter(Boolean).join('\n');
}

export function grooveToBriefText(groove: CrewGroove): string {
  const densities = [
    groove.kickDensity !== undefined ? `kick ${Math.round(groove.kickDensity * 100)} %` : '',
    groove.snareDensity !== undefined ? `snare ${Math.round(groove.snareDensity * 100)} %` : '',
    groove.hatDensity !== undefined ? `hats ${Math.round(groove.hatDensity * 100)} %` : '',
  ].filter(Boolean).join(' · ');
  return [
    `GrooveDNA CrewOS : ${groove.name}`,
    groove.bpm ? `Tempo : ${Math.round(groove.bpm)} BPM` : '',
    groove.swing !== undefined ? `Swing : ${Math.round(groove.swing)}${groove.swingUnit === 2 ? ' (croches)' : ' (doubles-croches)'}` : '',
    groove.family ? `Famille de feel : ${groove.family}` : '',
    groove.pocket !== undefined ? `Pocket : ${Math.round(groove.pocket * 100)} %` : '',
    groove.humanize !== undefined ? `Humanisation : ${Math.round(groove.humanize * 100)} %` : '',
    densities ? `Densités : ${densities}` : '',
    groove.pattern ? `Motif de pas (référence) : ${groove.pattern}` : '',
    groove.tags.length ? `Tags : ${groove.tags.join(', ')}` : '',
    groove.notes,
  ].filter(Boolean).join('\n');
}

/** Ce qu'un groove peut appliquer tel quel au projet BeatCrew (tempo + swing). */
export function grooveProjectPatch(groove: CrewGroove): { bpm?: number; swing?: number; swingUnit?: 1 | 2 } {
  return {
    ...(groove.bpm ? { bpm: Math.max(40, Math.min(240, Math.round(groove.bpm))) } : {}),
    ...(groove.swing !== undefined ? { swing: Math.max(50, Math.min(75, Math.round(groove.swing))) } : {}),
    ...(groove.swingUnit ? { swingUnit: groove.swingUnit } : {}),
  };
}

/** Un groove devient un nouveau projet de départ, brief prérempli par l'écran. */
export function grooveToProject(groove: CrewGroove): Project {
  const project = newProject(groove.name.slice(0, 120) || 'Groove CrewOS');
  const patch = grooveProjectPatch(groove);
  if (patch.bpm) project.bpm = patch.bpm;
  if (patch.swing !== undefined) project.swing = patch.swing;
  if (patch.swingUnit) project.swingUnit = patch.swingUnit;
  project.library = [];
  return project;
}

export function snapshotToText(snapshot: CrewSnapshot): string {
  return [
    `TimeCapsule : ${snapshot.title}${snapshot.label ? ` — ${snapshot.label}` : ''}`,
    [
      snapshot.bpm ? `${Math.round(snapshot.bpm)} BPM` : '',
      snapshot.key,
      snapshot.genre,
      snapshot.swing !== undefined ? `swing ${Math.round(snapshot.swing)}` : '',
    ].filter(Boolean).join(' · '),
    [
      snapshot.trackCount !== undefined ? `${snapshot.trackCount} piste(s)` : '',
      snapshot.patternCount !== undefined ? `${snapshot.patternCount} pattern(s)` : '',
      snapshot.sectionCount !== undefined ? `${snapshot.sectionCount} section(s)` : '',
      snapshot.sampleCount !== undefined ? `${snapshot.sampleCount} sample(s)` : '',
    ].filter(Boolean).join(' · '),
    snapshot.notes,
    `Créé le ${snapshot.createdAt}`,
  ].filter(Boolean).join('\n');
}

/* ------------------------------------------------------------------ */
/* Phases 3 à 5 : lecture des entités génériques et actions sûres      */
/* ------------------------------------------------------------------ */

function dataNum(data: Record<string, CrewDataValue>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const v = data[key];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string') {
      // « 85–95 » (GenreAtlas) -> milieu de fourchette ; « 142 » -> 142.
      const range = /(\d+(?:[.,]\d+)?)\s*[–—-]\s*(\d+(?:[.,]\d+)?)/.exec(v);
      if (range) return (parseFloat(range[1].replace(',', '.')) + parseFloat(range[2].replace(',', '.'))) / 2;
      const single = /^(\d+(?:[.,]\d+)?)$/.exec(v.trim());
      if (single) return parseFloat(single[1].replace(',', '.'));
    }
  }
  return undefined;
}

function dataStr(data: Record<string, CrewDataValue>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const v = data[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return undefined;
}

function dataRecord(v: CrewDataValue | undefined): Record<string, CrewDataValue> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null;
}

function dataArray(v: CrewDataValue | undefined): CrewDataValue[] {
  return Array.isArray(v) ? v : [];
}

/** Accords lisibles d'une progression ChordForge, quelle que soit sa forme. */
export function progressionChords(entity: CrewModuleEntity): string[] {
  const direct = dataStr(entity.data, 'chords');
  if (direct) return direct.split(/[\s,–—-]+/).filter(Boolean).slice(0, 32);
  return dataArray(entity.data.progression)
    .map((chord) => {
      if (typeof chord === 'string') return chord;
      const rec = dataRecord(chord);
      return rec ? dataStr(rec, 'name', 'chord') : undefined;
    })
    .filter((x): x is string => !!x)
    .slice(0, 32);
}

export interface CrewArrangementSection {
  name: string;
  bars: number;
  energy?: number;
}

/** Sections d'un arrangement/référence, durées converties en mesures bornées. */
export function arrangementSections(entity: CrewModuleEntity): CrewArrangementSection[] {
  const bpm = dataNum(entity.data, 'bpm', 'tempo') ?? 120;
  return dataArray(entity.data.sections)
    .map((raw) => {
      const rec = dataRecord(raw);
      if (!rec) return null;
      const name = dataStr(rec, 'name', 'title');
      if (!name) return null;
      const bars = dataNum(rec, 'bars', 'measures');
      const start = dataNum(rec, 'start');
      const end = dataNum(rec, 'end');
      const fromSeconds = start !== undefined && end !== undefined && end > start
        ? Math.round(((end - start) * bpm) / 240)
        : undefined;
      const energy = dataNum(rec, 'energy');
      return {
        name: name.slice(0, 80),
        bars: Math.max(1, Math.min(64, Math.round(bars ?? fromSeconds ?? 4))),
        ...(energy !== undefined ? { energy: Math.max(0, Math.min(10, energy)) } : {}),
      };
    })
    .filter((x): x is CrewArrangementSection => !!x)
    .slice(0, 32);
}

/** Résumé court et honnête des données connues d'une entité générique. */
export function moduleDataSummary(collection: CrewModuleCollection, entity: CrewModuleEntity): string {
  const d = entity.data;
  const bpm = dataNum(d, 'bpm', 'tempo');
  const parts: string[] = [];
  if (bpm) parts.push(`${Math.round(bpm)} BPM`);
  const key = dataStr(d, 'key', 'musicalKey');
  if (key) parts.push(key);
  const swing = dataNum(d, 'swing');
  if (swing !== undefined) parts.push(`swing ${Math.round(swing)}`);
  if (collection === 'progressions') {
    const chords = progressionChords(entity);
    if (chords.length) parts.push(chords.join(' – '));
  }
  if (collection === 'arrangements' || collection === 'references') {
    const sections = arrangementSections(entity);
    if (sections.length) parts.push(sections.map((s) => `${s.name} (${s.bars})`).join(' → '));
  }
  if (collection === 'kits' || collection === 'midiPatterns' || collection === 'jamSessions') {
    const steps = dataArray(d.steps).filter((s) => s === true).length;
    if (steps) parts.push(`${steps} pas actifs`);
    const pads = dataArray(d.pads).length;
    if (pads) parts.push(`${pads} pad(s)`);
  }
  if (collection === 'patches' || collection === 'basses' || collection === 'textures') {
    const patch = dataRecord(d.patch) ?? d;
    const wave = dataStr(patch, 'wave', 'wave1', 'type');
    const cutoff = dataNum(patch, 'cutoff');
    if (wave) parts.push(wave);
    if (cutoff) parts.push(`cutoff ${Math.round(cutoff)} Hz`);
  }
  if (collection === 'transitions') {
    const kind = dataStr(d, 'kind', 'type');
    if (kind) parts.push(kind);
  }
  if (collection === 'battles') {
    const winner = dataStr(d, 'winner');
    if (winner) parts.push(`gagnant ${winner}`);
  }
  if (collection === 'genres') {
    const genre = dataStr(d, 'genre', 'name');
    if (genre) parts.push(genre);
  }
  if (collection === 'hearingSessions') {
    const minutes = dataNum(d, 'minutes');
    const dose = dataNum(d, 'dose');
    if (minutes) parts.push(`${Math.round(minutes)} min`);
    if (dose !== undefined) parts.push(`dose ${dose}`);
  }
  if (collection === 'chops') {
    const slices = dataArray(d.slices).length;
    if (slices) parts.push(`${slices} slice(s), audio via SampleVault`);
  }
  if (collection === 'metadata') {
    const title = dataStr(d, 'title');
    if (title && title !== entity.title) parts.push(title);
  }
  if (collection === 'spotifyImports' || collection === 'signatures') {
    const artists = dataArray(d.artists).filter((x): x is string => typeof x === 'string');
    if (artists.length) parts.push(artists.slice(0, 5).join(', '));
  }
  if (collection === 'dawExports' || collection === 'legacyArchives') {
    const formats = dataArray(d.formats).filter((x): x is string => typeof x === 'string');
    if (formats.length) parts.push(formats.join('/'));
  }
  if (collection === 'originalityChecks') {
    const score = dataNum(d, 'score', 'originalityScore');
    if (score !== undefined) parts.push(`originalité locale ${Math.round(score)}/100`);
  }
  if (collection === 'resourceHunts') parts.push('licence + quarantaine');
  if (collection === 'liveSets' || collection === 'controlSurfaces' || collection === 'bandmates') {
    const latency = dataNum(d, 'latencyMs');
    if (latency !== undefined) parts.push(`latence ${Math.round(latency)} ms à valider appareil`);
  }
  if (collection === 'agentMissions') {
    const view = missionView(entity);
    if (view.steps.length) parts.push(`${view.steps.length} étape(s)`);
    if (view.budgetTokens) parts.push(`budget ${view.budgetTokens} tokens`);
  }
  return parts.join(' · ');
}

/** Brief agents prérempli depuis n'importe quelle entité générique. */
export function moduleToBriefText(collection: CrewModuleCollection, entity: CrewModuleEntity): string {
  const info = CREW_MODULE_INFO[collection];
  if (collection === 'agentMissions') return missionToBriefText(entity);
  const summary = moduleDataSummary(collection, entity);
  return [
    `${info.label} CrewOS (phase ${info.phase}) : ${entity.title}${entity.status ? ` (${entity.status})` : ''}`,
    summary ? `Données : ${summary}` : '',
    entity.notes,
    entity.tags.length ? `Tags : ${entity.tags.join(', ')}` : '',
    entity.linkedIds.length ? `Éléments liés : ${entity.linkedIds.join(', ')}` : '',
    `À intégrer au projet en gardant la direction actuelle ; agent le plus concerné : ${info.agent}.`,
  ].filter(Boolean).join('\n');
}

/** Ce qu'une entité générique peut appliquer tel quel : tempo, swing, tonalité, genre connu. */
export function moduleProjectPatch(
  collection: CrewModuleCollection,
  entity: CrewModuleEntity,
): { bpm?: number; swing?: number; key?: KeySignature; genre?: string } {
  const bpm = dataNum(entity.data, 'bpm', 'tempo');
  const swing = dataNum(entity.data, 'swing');
  const key = parseCrewKey(dataStr(entity.data, 'key', 'musicalKey'));
  const genreRaw = dataStr(entity.data, 'genre');
  void collection;
  return {
    ...(bpm ? { bpm: Math.max(40, Math.min(240, Math.round(bpm))) } : {}),
    ...(swing !== undefined ? { swing: Math.max(50, Math.min(75, Math.round(swing))) } : {}),
    ...(key ? { key } : {}),
    ...(isGenreId(genreRaw) ? { genre: genreRaw } : {}),
  };
}

const MODULE_TARGET_ROLE: Partial<Record<CrewModuleCollection, TrackRole>> = {
  kits: 'kick',
  midiPatterns: 'kick',
  jamSessions: 'melody',
  progressions: 'chords',
  basses: 'bass',
  melodies: 'melody',
  textures: 'pad',
};

/**
 * Notes extractibles d'une entité (MIDIForge, MelodyLab, BassLab,
 * ChordForge, JamRoom, grille de pas DrumLab/MIDIForge), bornées et
 * normalisées au format pattern BeatCrew (pas = double-croche). Aucune
 * note inventée : sans données de notes, liste vide.
 */
export function moduleNotes(collection: CrewModuleCollection, entity: CrewModuleEntity): Note[] {
  const d = entity.data;
  const out: Note[] = [];
  const push = (step: number, len: number, pitch: number, vel: number) => {
    if (out.length >= 512) return;
    if (![step, len, pitch, vel].every(Number.isFinite)) return;
    out.push({
      step: Math.max(0, Math.min(1023, step)),
      len: Math.max(0.25, Math.min(64, len)),
      pitch: Math.max(0, Math.min(127, Math.round(pitch))),
      vel: Math.max(0.05, Math.min(1, vel)),
    });
  };
  for (const raw of dataArray(d.notes)) {
    const rec = dataRecord(raw);
    if (!rec) continue;
    const pitch = dataNum(rec, 'note', 'pitch');
    if (pitch === undefined) continue;
    // start/duration en temps (MIDIForge) ou step/len en doubles-croches.
    const step = dataNum(rec, 'step') ?? (dataNum(rec, 'start') ?? 0) * 4;
    const len = dataNum(rec, 'len') ?? (dataNum(rec, 'duration') ?? 0.25) * 4;
    const velocity = dataNum(rec, 'velocity', 'vel') ?? 0.8;
    push(step, len, pitch, velocity > 1 ? velocity / 127 : velocity);
  }
  if (!out.length && collection !== 'progressions') {
    const melody = dataArray(d.melody).filter((n): n is number => typeof n === 'number');
    melody.slice(0, 128).forEach((pitch, i) => push(i * 2, 2, pitch, 0.8));
  }
  if (!out.length && collection === 'jamSessions') {
    dataArray(d.response)
      .filter((n): n is number => typeof n === 'number')
      .slice(0, 128)
      .forEach((pitch, i) => push(i * 2, 2, pitch, 0.8));
  }
  if (!out.length && collection === 'progressions') {
    dataArray(d.progression).forEach((raw, i) => {
      const rec = dataRecord(raw);
      if (!rec) return;
      for (const pitch of dataArray(rec.notes)) {
        if (typeof pitch === 'number') push(i * 16, 16, pitch, 0.75);
      }
    });
  }
  if (!out.length && (collection === 'kits' || collection === 'midiPatterns')) {
    dataArray(d.steps).slice(0, 64).forEach((on, i) => {
      if (on === true) push(i, 1, 60, 0.9);
    });
  }
  return out.sort((a, b) => a.step - b.step || a.pitch - b.pitch);
}

export interface ModuleApplyResult {
  trackName: string;
  patternName: string;
  noteCount: number;
  bars: number;
}

/**
 * Applique les notes d'une entité comme NOUVEAU pattern + section en fin de
 * structure, sur la piste du rôle visé. Ne remplace rien d'existant ;
 * l'appelant confirme avant et l'historique permet d'annuler. Null si pas
 * de notes, pas de piste cible, ou projet déjà au plafond de patterns.
 */
export function applyModuleNotesToProject(
  project: Project,
  collection: CrewModuleCollection,
  entity: CrewModuleEntity,
): ModuleApplyResult | null {
  const notes = moduleNotes(collection, entity);
  if (!notes.length || project.patterns.length >= 128) return null;
  const role = MODULE_TARGET_ROLE[collection];
  const track = project.tracks.find((t) => t.role === role)
    ?? project.tracks.find((t) => t.kind === 'synth');
  if (!track) return null;
  const end = Math.max(...notes.map((n) => n.step + n.len));
  const bars = Math.max(1, Math.min(16, Math.ceil(end / 16)));
  const pattern = newPattern(entity.title.slice(0, 80) || CREW_MODULE_INFO[collection].label, bars * 16, project.tracks.map((t) => t.id));
  pattern.notes[track.id] = notes.filter((n) => n.step < bars * 16);
  project.patterns.push(pattern);
  project.sections.push(newSection(entity.title.slice(0, 80) || 'CrewOS', pattern.id, bars));
  return { trackName: track.name, patternName: pattern.name, noteCount: pattern.notes[track.id].length, bars };
}

/**
 * Applique une structure ArrangementMap/ReferenceDNA : remplace les
 * sections (patterns existants réutilisés, le premier par défaut).
 * L'appelant confirme avant ; annulable via l'historique.
 */
export function applyArrangementToProject(
  project: Project,
  entity: CrewModuleEntity,
): { sectionCount: number } | null {
  const sections = arrangementSections(entity);
  if (!sections.length || !project.patterns.length) return null;
  const fallback = project.patterns[0];
  project.sections = sections.map((section) => {
    const match = project.patterns.find(
      (p) => p.name.toLowerCase() === section.name.toLowerCase()
        || (p.part && section.name.toLowerCase().includes(p.part)),
    );
    return newSection(section.name, (match ?? fallback).id, section.bars);
  });
  return { sectionCount: sections.length };
}

const WAVES: Wave[] = ['sine', 'triangle', 'sawtooth', 'square'];

/**
 * Applique un patch PatchVault/TextureLab à la première piste synthé du
 * rôle visé, ou un patch BassLab à la piste basse (glide/saturation).
 * Champs bornés aux plages BeatCrew ; le reste du patch est intact.
 */
export function applyPatchToProject(
  project: Project,
  collection: CrewModuleCollection,
  entity: CrewModuleEntity,
): { trackName: string } | null {
  const patch = dataRecord(entity.data.patch) ?? entity.data;
  if (collection === 'basses') {
    const track = project.tracks.find((t) => t.kind === 'bass' && t.bass);
    if (!track?.bass) return null;
    const glide = dataNum(entity.data, 'glide') ?? dataNum(patch, 'glide');
    const saturation = dataNum(entity.data, 'saturation') ?? dataNum(patch, 'drive');
    const cutoff = dataNum(patch, 'cutoff');
    if (glide !== undefined) track.bass.glide = Math.max(0, Math.min(0.5, glide));
    if (saturation !== undefined) track.bass.drive = Math.max(0, Math.min(1, saturation));
    if (cutoff !== undefined) track.bass.tone = Math.max(0, Math.min(1, cutoff / 8000));
    track.bass.preset = entity.title.slice(0, 80) || track.bass.preset;
    return { trackName: track.name };
  }
  const role = MODULE_TARGET_ROLE[collection] ?? 'melody';
  const track = project.tracks.find((t) => t.kind === 'synth' && t.role === role && t.synth)
    ?? project.tracks.find((t) => t.kind === 'synth' && t.synth);
  if (!track?.synth) return null;
  const wave = dataStr(patch, 'wave', 'wave1');
  if (wave && WAVES.includes(wave as Wave)) track.synth.wave1 = wave as Wave;
  const cutoff = dataNum(patch, 'cutoff');
  if (cutoff !== undefined) track.synth.cutoff = Math.max(40, Math.min(18000, cutoff));
  const reso = dataNum(patch, 'resonance', 'reso');
  if (reso !== undefined) track.synth.reso = Math.max(0.1, Math.min(20, reso));
  const attack = dataNum(patch, 'attack');
  if (attack !== undefined) track.synth.attack = Math.max(0.001, Math.min(2, attack));
  const release = dataNum(patch, 'release');
  if (release !== undefined) track.synth.release = Math.max(0.01, Math.min(4, release));
  const detune = dataNum(patch, 'detune', 'detune2');
  if (detune !== undefined) track.synth.detune2 = Math.max(-100, Math.min(100, detune));
  track.synth.preset = entity.title.slice(0, 80) || track.synth.preset;
  return { trackName: track.name };
}

/** Applique une transition TransitionLab comme FX de la dernière section. */
export function applyTransitionToProject(
  project: Project,
  entity: CrewModuleEntity,
): { sectionName: string; fx: string } | null {
  const kind = (dataStr(entity.data, 'kind', 'type') ?? '').toLowerCase();
  const section = project.sections[project.sections.length - 1];
  if (!section || !kind) return null;
  const fx = kind.includes('riser') ? 'riser'
    : kind.includes('impact') ? 'impact'
      : kind.includes('reverse') || kind.includes('swell') ? 'swell'
        : kind.includes('sweep') || kind.includes('filter') ? 'filterSweep'
          : kind.includes('drop') ? 'dropLastBeat'
            : kind.includes('fade') ? 'fadeOut'
              : null;
  if (!fx) return null;
  section.fx = { ...section.fx, [fx]: true };
  return { sectionName: section.name, fx };
}

/** Titre MetadataForge applicable au projet, s'il diffère. */
export function moduleMetadataTitle(entity: CrewModuleEntity): string | undefined {
  return dataStr(entity.data, 'title')?.slice(0, 120);
}

/* ------------------------------------------------------------------ */
/* Phase 5 : missions AgentOS                                          */
/* ------------------------------------------------------------------ */

export interface CrewMissionStep {
  agentId: string;
  title: string;
  tool?: string;
  status: string;
  result?: string;
}

export interface CrewMissionView {
  brief?: string;
  status?: string;
  report?: string;
  iterations?: number;
  maxIterations?: number;
  budgetTokens?: number;
  budgetMinutes?: number;
  steps: CrewMissionStep[];
  audit: string[];
  debate?: {
    topic?: string;
    proposals: Array<{ agentId: string; proposal: string; confidence?: number; votes?: number }>;
    decision?: string;
    objections: string[];
  };
}

/** Vue structurée d'une mission AgentOS reçue, quelle que soit sa forme exacte. */
export function missionView(entity: CrewModuleEntity): CrewMissionView {
  const mission = dataRecord(entity.data.mission) ?? entity.data;
  const budget = dataRecord(mission.budget) ?? {};
  const steps = dataArray(mission.steps)
    .map((raw) => {
      const rec = dataRecord(raw);
      if (!rec) return null;
      const title = dataStr(rec, 'title');
      if (!title) return null;
      const tool = dataStr(rec, 'tool');
      const result = dataStr(rec, 'result')?.slice(0, 500);
      return {
        agentId: dataStr(rec, 'agentId', 'agent') ?? 'production',
        title: title.slice(0, 200),
        ...(tool ? { tool } : {}),
        status: dataStr(rec, 'status') ?? 'à faire',
        ...(result ? { result } : {}),
      } satisfies CrewMissionStep;
    })
    .filter((x): x is CrewMissionStep => !!x)
    .slice(0, 32);
  const auditCandidates = [dataArray(entity.data.audit), dataArray(mission.audit)];
  const auditRaw = auditCandidates.sort((a, b) => b.length - a.length)[0];
  const debateCandidates = [dataRecord(entity.data.debate), dataRecord(mission.debate)]
    .filter((x): x is Record<string, CrewDataValue> => !!x)
    .sort((a, b) => dataArray(b.proposals).length - dataArray(a.proposals).length);
  const debateRaw = debateCandidates[0] ?? null;
  return {
    brief: dataStr(mission, 'brief', 'objective') ?? (entity.title.startsWith('Mission :') ? entity.title.slice(9).trim() : undefined),
    status: dataStr(mission, 'status') ?? entity.status,
    report: dataStr(mission, 'report') ?? (entity.notes || undefined),
    iterations: dataNum(mission, 'iterations'),
    maxIterations: dataNum(mission, 'maxIterations'),
    budgetTokens: dataNum(budget, 'tokens') ?? dataNum(mission, 'budgetTokens'),
    budgetMinutes: dataNum(budget, 'minutes') ?? dataNum(mission, 'budgetMinutes'),
    steps,
    audit: auditRaw.filter((x): x is string => typeof x === 'string').slice(0, 64),
    ...(debateRaw
      ? {
        debate: {
          topic: dataStr(debateRaw, 'topic'),
          proposals: dataArray(debateRaw.proposals)
            .map((raw) => {
              const rec = dataRecord(raw);
              if (!rec) return null;
              const proposal = dataStr(rec, 'proposal', 'text');
              if (!proposal) return null;
              return {
                agentId: dataStr(rec, 'agentId', 'agent') ?? 'production',
                proposal: proposal.slice(0, 500),
                confidence: dataNum(rec, 'confidence'),
                votes: dataNum(rec, 'votes'),
              };
            })
            .filter((x): x is NonNullable<typeof x> => !!x)
            .slice(0, 16),
          decision: dataStr(debateRaw, 'decision'),
          objections: dataArray(debateRaw.objections)
            .filter((x): x is string => typeof x === 'string')
            .slice(0, 16),
        },
      }
      : {}),
  };
}

/** Mission AgentOS -> brief BeatCrew, plan/débat/audit/budget inclus. */
export function missionToBriefText(entity: CrewModuleEntity): string {
  const view = missionView(entity);
  return [
    `Mission AgentOS CrewOS : ${view.brief ?? entity.title}`,
    view.status ? `Statut : ${view.status}` : '',
    view.budgetTokens || view.budgetMinutes
      ? `Budget borné : ${view.budgetTokens ?? '?'} tokens · ${view.budgetMinutes ?? '?'} min${view.maxIterations ? ` · ${view.maxIterations} itération(s) max` : ''}`
      : '',
    view.steps.length
      ? `Plan :\n${view.steps.map((s, i) => `${i + 1}. [${s.agentId}${s.tool ? ` · ${s.tool}` : ''}] ${s.title} (${s.status})${s.result ? ` — ${s.result}` : ''}`).join('\n')}`
      : '',
    view.debate?.proposals.length
      ? `Débat :\n${view.debate.proposals.map((p) => `- ${p.agentId} : ${p.proposal}${p.votes !== undefined ? ` (${p.votes} voix)` : ''}`).join('\n')}${view.debate.decision ? `\nDécision : ${view.debate.decision}` : ''}${view.debate.objections.length ? `\nObjections : ${view.debate.objections.join(' · ')}` : ''}`
      : '',
    view.report ? `Rapport CrewOS : ${view.report}` : '',
    view.audit.length ? `Audit :\n${view.audit.map((line) => `- ${line}`).join('\n')}` : '',
    'Exécute ce brief dans BeatCrew avec l’équipe d’agents, dans le budget indiqué, puis renvoie feedback et métriques via l’export CrewLink.',
  ].filter(Boolean).join('\n');
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  if (!clean || clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
    fail('Audio CrewLink en base64 invalide.');
  }
  if (base64DecodedBytes(clean) > CREWLINK_LIMITS.audioBytesPerSample) {
    fail('Sample CrewLink trop lourd : import refusé avant décodage.');
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Décode l'audio WAV embarqué d'un sample CrewOS, sous les mêmes bornes que
 * l'import de fichiers. Un sample sans audio renvoie null : c'est une
 * référence SampleVault à transférer, jamais un faux sample silencieux.
 */
export function decodeCrewSampleAudio(sample: CrewSample): AudioData | null {
  if (!sample.audio) return null;
  const data = decodeWav(base64ToBytes(sample.audio.base64));
  if (!data || !data.channels.length || !data.channels[0]?.length) {
    fail(`« ${sample.name} » : audio WAV illisible dans le bundle CrewLink.`);
  }
  if (data.channels.length > 2) fail(`« ${sample.name} » : plus de 2 canaux, import refusé.`);
  const frames = data.channels[0].length;
  if (frames / data.sampleRate > CREWLINK_LIMITS.sampleSeconds) {
    fail(`« ${sample.name} » dure plus de ${CREWLINK_LIMITS.sampleSeconds / 60} minutes : import refusé.`);
  }
  if (frames * data.channels.length > CREWLINK_LIMITS.sampleFramesTimesChannels) {
    fail(`« ${sample.name} » est trop gros une fois décodé : import refusé.`);
  }
  return data;
}

/** Id sûr pour la bibliothèque BeatCrew (il devient un nom d'entrée zip). */
export function safeCrewSampleId(id: string): string | null {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id) ? id : null;
}
