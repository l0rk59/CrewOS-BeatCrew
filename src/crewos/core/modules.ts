import type { AppId, ModuleCollection } from './types';

export type ModuleReality = 'réel' | 'partiel' | 'aperçu';

export interface ModuleDef {
  id: AppId; collection: ModuleCollection; emoji: string; family: string;
  tagline: string; phase: 2 | 3 | 4 | 5 | 6 | 7; defaultStatus: string; agentId: string;
  /**
   * Honnêteté du module (vague 5), affichée dans l'en-tête :
   * réel = moteur branché sur le projet/les données ; partiel = réel
   * mais borné (matériel, compte, transport absent…) ; aperçu =
   * approximation étiquetée. Aucun module ne simule une mesure.
   */
  reality: ModuleReality;
  realityNote: string;
}
const PARTIAL: Partial<Record<AppId, string>> = {
  stemvault: 'versions et import réels ; séparation de stems par modèle non embarquée',
  collabroom: 'retours asynchrones locaux ; pas de temps réel sans relais',
  beatstore: 'catalogue et licences réels ; aucun paiement dans l’app',
  referencedna: 'structure de référence déclarée, jamais copiée',
  pluginvault: 'registre et licences ; plugins externes non hébergés (suite interne à la place)',
  repairlab: 'normalisation/gate réels ; pas de restauration professionnelle',
  metadataforge: 'métadonnées depuis la release réelle',
  agentos: 'missions locales bornées ; pas un LLM frontière',
  lansync: 'deep links et file offline réels ; transport LAN à valider sur appareils',
  dawbridge: 'packs et guides réels ; VST3/CLAP spécification seulement',
  midicontrol: 'Web MIDI réel si le navigateur et le contrôleur le permettent',
  nativehub: 'capacités détectées sur cet appareil ; natif à valider Xiaomi/PC',
  audiomodels: 'registre et routage ; modèles seulement si configurés et consentis',
  automationstudio: 'règles et dry-run réels ; exécution bornée aux actions locales',
  realtimecollab: 'asynchrone réel ; relais temps réel non déployé',
  synclicensing: 'catalogue pitch local ; aucun placement automatique',
  voiceassistant: 'commandes texte et Web Speech si disponible',
  livemode: 'setlist verrouillée locale ; live à valider sur scène',
  sdk: 'validation de manifeste réelle ; modules tiers non exécutés',
  tastebridge: 'OAuth PKCE réel avec ton Client ID ; seed corrigeable sans compte',
  signaturelab: 'signature calculée depuis le projet ouvert',
  originalityguard: 'similarité locale à ton catalogue ; pas un avis juridique',
  xiaomicontrol: 'capacités et pads de cet appareil ; surface distante à valider sur Xiaomi',
  careeros: 'compteurs du workspace ; aucun revenu inventé',
  audiencelab: 'stats importées par CSV ; aucune audience inventée',
  distributedrender: 'stems réels en local ; cluster seulement si appairé (Studio OS)',
  legacyvault: 'archive ouverte exportable ; chiffrement via BackupMesh',
  controllerlab: 'MIDI Learn réel si Web MIDI disponible',
  opencrew: 'manifeste et checklist ; aucune contribution envoyée automatiquement',
  modellab: 'routage et benchmarks mesurés ; modèles externes opt-in seulement',
  vinyllab: 'DSP vinyle réel sur le rendu, WAV ; approché étiqueté',
  listeningworlds: 'rendu filtré + mesures ; approximation étiquetée',
  aibandmates: 'contre-chant réel en réponse à ta mélodie ; pas de jam temps réel',
  livepad: 'scènes dérivées de ta grille et prise quantifiée réelles sur cet appareil ; contrôle distant à valider Xiaomi/PC',
  jamroom: 'réponse agents en tonalité générée en direct, rounds densifiants ; jam multi-appareils non branchée',
  promocliplab: 'clip depuis l’extrait réel du morceau, WebM avec audio si l’appareil le supporte, GIF animé sinon',
};
const PREVIEW: Partial<Record<AppId, string>> = {
  // Fiches/aperçus génériques : le dire, pas les vendre comme moteurs.
  // (LivePad/JamRoom/PromoClipLab/VisualLab ont gagné leur moteur réel
  // au lot modules vague infinité : étiquettes montées en conséquence.)
};
// Réel = prouvé branché sur le projet/les données. Tout le reste est
// partiel/aperçu par défaut : une étiquette se gagne, elle ne se suppose pas.
const REAL: Partial<Record<AppId, string>> = {
  mixcheck: 'mesure un rendu réel du projet et refuse d’inventer',
  fieldrecorder: 'enregistrement micro réel, stocké localement',
  rightsledger: 'splits et licences éditables, exportables',
  timecapsule: 'snapshots et restauration réels du workspace',
  drumlab: 'kits modifiés réellement dans le projet',
  chordforge: 'progressions appliquées réellement au projet',
  samplechoplab: 'découpe et timestretch réels des samples',
  hearingguard: 'dose et pauses mesurées sur l’écoute réelle (non calibré médical)',
  basslab: 'basses/808 modifiées réellement dans le projet',
  arrangementmap: 'sections et énergie du projet réel',
  backupmesh: 'sauvegarde chiffrée et restauration réelles',
  melodylab: 'motifs appliqués réellement au projet',
  resourcehunter: 'recherche Openverse/Wikimedia CC0/CC-BY, quarantaine puis approbation',
  groovedna: 'pocket mesuré + priors Groove MIDI applicables au pattern',
  midiforge: 'import .mid réel, transformations, export MIDI du pattern',
  transitionlab: 'transitions en notes FX + automation filtre',
  patchvault: 'presets applicables, patch capturable/réapplicable',
  smartsearch: 'recherche locale classée workspace + projet, doublons détectés',
  genreatlas: 'atlas des 15 genres, direction applicable au projet',
  coverforge: 'pochette déterministe dérivée du projet, export PNG carré',
  texturelab: 'textures pad/drone/grain écrites en notes réelles sur les accords',
  visuallab: 'partition visuelle comptée sur les notes réelles, export PNG 1080 et WebM animé',
  versionbattle: 'A/B aveugle réel sur extraits rendus + série multi-rounds champion-challenger (Versions & Live)',
};
const d = (id: AppId, collection: ModuleCollection, emoji: string, family: string, tagline: string, phase: 2|3|4|5|6|7, agentId='production'): ModuleDef =>
  ({
    id, collection, emoji, family, tagline, phase, defaultStatus: 'en cours', agentId,
    reality: PREVIEW[id] ? 'aperçu' : PARTIAL[id] ? 'partiel' : REAL[id] ? 'réel' : 'partiel',
    realityNote: PREVIEW[id] ?? PARTIAL[id] ?? REAL[id] ?? 'partiellement branché : voir la note du module avant de compter dessus',
  });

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
// Liste légère partagée avec le reducer d'entrée (module-collections.ts,
// égalité avec PHASE_MODULES vérifiée par test) : ne pas redériver ici,
// sinon le catalogue UI regrossirait le premier écran via workspace.ts.
export { MODULE_COLLECTIONS } from './module-collections';
