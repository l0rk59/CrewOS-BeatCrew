import type { AppId, ModuleCollection } from './types';

export interface ModuleDef {
  id: AppId; collection: ModuleCollection; emoji: string; family: string;
  tagline: string; phase: 2 | 3 | 4 | 5 | 6 | 7; defaultStatus: string; agentId: string;
}
const d = (id: AppId, collection: ModuleCollection, emoji: string, family: string, tagline: string, phase: 2|3|4|5|6|7, agentId='production'): ModuleDef =>
  ({ id, collection, emoji, family, tagline, phase, defaultStatus: 'en cours', agentId });

export const PHASE_MODULES: ModuleDef[] = [
  d('mixcheck','mixChecks','🎚️','Finition','Comparer mix et référence',2,'mix'),
  d('groovedna','grooves','🧬','Création','ADN rythmique et swing',2,'batterie'),
  d('fieldrecorder','fieldRecordings','🎙️','Capture','Enregistrer le monde réel',2,'sampling'),
  d('rightsledger','rights','⚖️','Business','Droits, splits et licences',2,'direction'),
  d('livepad','livePads','🥁','Performance','Pads et scènes locales',2,'batterie'),
  d('stemvault','stems','🎛️','Finition','Stems et versions',2,'mix'),
  d('collabroom','collab','👥','Collaboration','Retours asynchrones',2,'production'),
  d('beatstore','listings','🛒','Business','Catalogue et licences',2,'direction'),
  d('timecapsule','snapshots','⏳','Système','Snapshots et restauration',2,'critique'),
  d('drumlab','kits','🥁','Création','Kits et layering',3,'batterie'),
  d('chordforge','progressions','🎹','Création','Accords et voicings',3,'harmonie'),
  d('samplechoplab','chops','✂️','Capture','Découpe de samples',3,'sampling'),
  d('midiforge','midiPatterns','🎼','Création','Patterns MIDI',3,'production'),
  d('promocliplab','promoClips','📱','Business','Clips verticaux',3,'direction'),
  d('versionbattle','battles','⚔️','Finition','A/B aveugle',3,'critique'),
  d('patchvault','patches','🎛️','Création','Presets et patches',3,'sounddesign'),
  d('referencedna','references','🧬','Création','Structure de référence',3,'arrangement'),
  d('hearingguard','hearingSessions','🦻','Système','Pauses et fatigue auditive',3,'mix'),
  d('pluginvault','plugins','🧩','Système','Plugins et licences',3,'sounddesign'),
  d('jamroom','jamSessions','🎸','Performance','Improvisation avec agents',3,'production'),
  d('basslab','basses','🔊','Création','Basses et 808',4,'basse'),
  d('arrangementmap','arrangements','🗺️','Création','Sections et énergie',4,'arrangement'),
  d('transitionlab','transitions','🌊','Création','Risers et impacts',4,'sounddesign'),
  d('smartsearch','searches','🔎','Système','Recherche intelligente locale',4,'sampling'),
  d('modellab','models','🧪','Intelligence','Modèles gratuits et routage',4,'production'),
  d('backupmesh','backups','🕸️','Système','Sauvegardes chiffrées',4,'critique'),
  d('melodylab','melodies','🎵','Création','Motifs instrumentaux',4,'melodie'),
  d('texturelab','textures','🌫️','Création','Pads, drones et grains',4,'sounddesign'),
  d('vinyllab','vinyl','💿','Finition','Caractère vinyle',4,'mix'),
  d('repairlab','repairs','🩹','Finition','Réparation audio simple',4,'mix'),
  d('coverforge','covers','🎨','Business','Pochettes canvas',4,'direction'),
  d('metadataforge','metadata','🏷️','Business','Métadonnées de release',4,'direction'),
  d('genreatlas','genres','🌍','Création','Atlas des styles',4,'direction'),
  d('agentos','agentMissions','🛰️','Intelligence','Missions, débat et mémoire agents',5,'production'),
  d('lansync','lanSync','🌐','Système','Synchro LAN et deep links',6,'production'),
  d('dawbridge','dawExports','🎚️','Interop','Packs DAW et templates',6,'production'),
  d('midicontrol','midiMappings','🎹','Performance','Web MIDI et contrôleurs',6,'production'),
  d('nativehub','nativeProfiles','📱','Système','Natif Android et Windows',6,'production'),
  d('audiomodels','audioModels','🧠','Intelligence','Modèles audio locaux',6,'production'),
  d('automationstudio','automations','⚙️','Système','Règles et workflows',6,'production'),
  d('realtimecollab','realtimeRooms','👥','Collaboration','Collaboration temps réel',6,'production'),
  d('synclicensing','syncPitches','🎬','Business','Sync licensing',6,'production'),
  d('voiceassistant','voiceCommands','🎙️','Performance','Commandes vocales studio',6,'production'),
  d('livemode','liveSets','🎤','Performance','Mode live fiable',6,'production'),
  d('sdk','sdkModules','🧩','Système','SDK modules et agents',6,'production'),
  d('tastebridge','spotifyImports','🟢','Intelligence','Profil de goût Spotify autorisé',7,'direction'),
  d('resourcehunter','resourceHunts','🏹','Capture','Ressources gratuites légales',7,'sampling'),
  d('signaturelab','signatures','✒️','Création','Signature sonore',7,'production'),
  d('originalityguard','originalityChecks','🛡️','Finition','Similarité locale',7,'production'),
  d('xiaomicontrol','controlSurfaces','📱','Performance','Surface de contrôle Xiaomi',7,'production'),
  d('careeros','career','💼','Business','Carrière producteur',7,'production'),
  d('audiencelab','audience','📈','Business','Audience et imports',7,'production'),
  d('visuallab','visuals','🌈','Business','Visuels canvas/WebGL',7,'production'),
  d('distributedrender','renderJobs','🖥️','Système','Rendu distribué',7,'production'),
  d('aibandmates','bandmates','🎸','Performance','Bandmates temps réel local',7,'production'),
  d('listeningworlds','listeningWorlds','🎧','Finition','Simulations d’écoute',7,'production'),
  d('legacyvault','legacyArchives','🏛️','Système','Archive long terme',7,'production'),
  d('controllerlab','controllers','🎛️','Performance','Contrôleurs sur mesure',7,'production'),
  d('opencrew','openCrew','🌍','Système','Open source et contribution',7,'production'),
];
export const moduleById = (id: AppId) => PHASE_MODULES.find((m) => m.id === id);
export const moduleByCollection = (c: ModuleCollection) => PHASE_MODULES.find((m) => m.collection === c);
export const MODULE_COLLECTIONS = PHASE_MODULES.map((m) => m.collection);
