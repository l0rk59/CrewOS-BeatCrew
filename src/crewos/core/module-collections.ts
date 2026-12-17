// Collections des modules CrewOS — module LÉGER (budget bundle) : le
// reducer du workspace (dans le chunk d'entrée via la coquille) n'a
// besoin que du mapping collection → app ; le catalogue complet
// (taglines, notes d'honnêteté, phases — modules.ts, ~9 Ko) ne sert
// qu'aux surfaces CrewOS paresseuses. Ne rien importer d'autre que des
// types ici. Un test vérifie l'égalité exacte avec PHASE_MODULES.
import type { AppId, ModuleCollection } from './types';

export const MODULE_COLLECTION_APPS: ReadonlyArray<readonly [ModuleCollection, AppId]> = [
  ['mixChecks', 'mixcheck'],
  ['grooves', 'groovedna'],
  ['fieldRecordings', 'fieldrecorder'],
  ['rights', 'rightsledger'],
  ['livePads', 'livepad'],
  ['stems', 'stemvault'],
  ['collab', 'collabroom'],
  ['listings', 'beatstore'],
  ['snapshots', 'timecapsule'],
  ['kits', 'drumlab'],
  ['progressions', 'chordforge'],
  ['chops', 'samplechoplab'],
  ['midiPatterns', 'midiforge'],
  ['promoClips', 'promocliplab'],
  ['battles', 'versionbattle'],
  ['patches', 'patchvault'],
  ['references', 'referencedna'],
  ['hearingSessions', 'hearingguard'],
  ['plugins', 'pluginvault'],
  ['jamSessions', 'jamroom'],
  ['basses', 'basslab'],
  ['arrangements', 'arrangementmap'],
  ['transitions', 'transitionlab'],
  ['searches', 'smartsearch'],
  ['models', 'modellab'],
  ['backups', 'backupmesh'],
  ['melodies', 'melodylab'],
  ['textures', 'texturelab'],
  ['vinyl', 'vinyllab'],
  ['repairs', 'repairlab'],
  ['covers', 'coverforge'],
  ['metadata', 'metadataforge'],
  ['genres', 'genreatlas'],
  ['agentMissions', 'agentos'],
  ['lanSync', 'lansync'],
  ['dawExports', 'dawbridge'],
  ['midiMappings', 'midicontrol'],
  ['nativeProfiles', 'nativehub'],
  ['audioModels', 'audiomodels'],
  ['automations', 'automationstudio'],
  ['realtimeRooms', 'realtimecollab'],
  ['syncPitches', 'synclicensing'],
  ['voiceCommands', 'voiceassistant'],
  ['liveSets', 'livemode'],
  ['sdkModules', 'sdk'],
  ['spotifyImports', 'tastebridge'],
  ['resourceHunts', 'resourcehunter'],
  ['signatures', 'signaturelab'],
  ['originalityChecks', 'originalityguard'],
  ['controlSurfaces', 'xiaomicontrol'],
  ['career', 'careeros'],
  ['audience', 'audiencelab'],
  ['visuals', 'visuallab'],
  ['renderJobs', 'distributedrender'],
  ['bandmates', 'aibandmates'],
  ['listeningWorlds', 'listeningworlds'],
  ['legacyArchives', 'legacyvault'],
  ['controllers', 'controllerlab'],
  ['openCrew', 'opencrew'],
];

export const MODULE_COLLECTIONS: ModuleCollection[] =
  MODULE_COLLECTION_APPS.map(([collection]) => collection);

/** App propriétaire d'une collection, undefined si inconnue. */
export function appIdForCollection(collection: ModuleCollection): AppId | undefined {
  return MODULE_COLLECTION_APPS.find(([c]) => c === collection)?.[1];
}
