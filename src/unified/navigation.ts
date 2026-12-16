/**
 * Navigation et recherche légères de l'application fusionnée.
 * Ce module ne doit importer ni THE Brain, ni le DSP, ni les moteurs
 * lourds : il est chargé dès l'écran d'accueil sur Xiaomi et PC faible.
 */
import type { AppId, WorkspaceState } from '../crewos/core/types';
import { APP_LABELS } from '../crewos/core/types';
import type { Project } from '../core/types';
import type { View } from '../state/store';

export type Surface =
  | { kind: 'beatcrew'; view: View }
  | { kind: 'crewos'; app: AppId }
  | { kind: 'unified'; id: 'voice-lab' | 'plugin-suite' };

export interface Destination {
  id: string;
  label: string;
  icon: string;
  surfaces: { label: string; surface: Surface }[];
}

/** Navigation unifiée demandée : 10 destinations, sous-écrans réels des deux codebases. */
export const DESTINATIONS: Destination[] = [
  { id: 'accueil', label: 'Accueil', icon: '⌂', surfaces: [
    { label: 'Hub', surface: { kind: 'crewos', app: 'hub' } },
    { label: 'Projet BeatCrew', surface: { kind: 'beatcrew', view: 'project' } },
  ] },
  { id: 'studio', label: 'Studio BeatCrew', icon: '▦', surfaces: [
    { label: 'Séquenceur', surface: { kind: 'beatcrew', view: 'sequencer' } },
    { label: 'Piano roll', surface: { kind: 'beatcrew', view: 'pianoroll' } },
    { label: 'Pads', surface: { kind: 'beatcrew', view: 'pads' } },
    { label: 'Sampler', surface: { kind: 'beatcrew', view: 'sampler' } },
    { label: 'Morceau', surface: { kind: 'beatcrew', view: 'song' } },
    { label: 'DrumLab', surface: { kind: 'crewos', app: 'drumlab' } },
    { label: 'ChordForge', surface: { kind: 'crewos', app: 'chordforge' } },
    { label: 'Arrangement', surface: { kind: 'crewos', app: 'arrangementmap' } },
  ] },
  { id: 'bibliotheque', label: 'Bibliothèque', icon: '▤', surfaces: [
    { label: 'SampleVault', surface: { kind: 'crewos', app: 'samplevault' } },
    { label: 'SmartSearch', surface: { kind: 'crewos', app: 'smartsearch' } },
    { label: 'PatchVault', surface: { kind: 'crewos', app: 'patchvault' } },
    { label: 'StemVault', surface: { kind: 'crewos', app: 'stemvault' } },
    { label: 'Voice Sample Lab', surface: { kind: 'unified', id: 'voice-lab' } },
    { label: 'Plugins internes', surface: { kind: 'unified', id: 'plugin-suite' } },
  ] },
  { id: 'idees', label: 'Idées', icon: '✦', surfaces: [
    { label: 'IdeaCatcher', surface: { kind: 'crewos', app: 'ideacatcher' } },
    { label: 'MindCrew', surface: { kind: 'crewos', app: 'mindcrew' } },
    { label: 'TimeCapsule', surface: { kind: 'crewos', app: 'timecapsule' } },
  ] },
  { id: 'agents', label: 'Agents / THE Brain', icon: '◎', surfaces: [
    { label: 'Agents BeatCrew', surface: { kind: 'beatcrew', view: 'agents' } },
    { label: 'AgentHub', surface: { kind: 'crewos', app: 'agenthub' } },
    { label: 'AgentOS', surface: { kind: 'crewos', app: 'agentos' } },
    { label: 'ModelLab / THE Brain', surface: { kind: 'crewos', app: 'modellab' } },
    { label: 'AI Gateway', surface: { kind: 'crewos', app: 'aigateway' } },
  ] },
  { id: 'mix', label: 'Mix / Effets', icon: '≋', surfaces: [
    { label: 'Mixeur BeatCrew', surface: { kind: 'beatcrew', view: 'mixer' } },
    { label: 'MixCheck', surface: { kind: 'crewos', app: 'mixcheck' } },
    { label: 'EarLab', surface: { kind: 'crewos', app: 'earlab' } },
    { label: 'Signature', surface: { kind: 'crewos', app: 'signaturelab' } },
  ] },
  { id: 'release', label: 'Release / Droits', icon: '↗', surfaces: [
    { label: 'ReleaseDeck', surface: { kind: 'crewos', app: 'releasedeck' } },
    { label: 'BeatStore', surface: { kind: 'crewos', app: 'beatstore' } },
    { label: 'RightsLedger', surface: { kind: 'crewos', app: 'rightsledger' } },
    { label: 'Originality Guard', surface: { kind: 'crewos', app: 'originalityguard' } },
  ] },
  { id: 'spotify', label: 'Spotify / Ressources', icon: '♫', surfaces: [
    { label: 'TasteBridge', surface: { kind: 'crewos', app: 'tastebridge' } },
    { label: 'Resource Hunter', surface: { kind: 'crewos', app: 'resourcehunter' } },
    { label: 'GenreAtlas', surface: { kind: 'crewos', app: 'genreatlas' } },
  ] },
  { id: 'runtime', label: 'Runtime / Cluster / Cloud', icon: '⬢', surfaces: [
    { label: 'Studio OS BeatCrew', surface: { kind: 'beatcrew', view: 'studio' } },
    { label: 'Modèles audio', surface: { kind: 'crewos', app: 'audiomodels' } },
    { label: 'Rendu distribué', surface: { kind: 'crewos', app: 'distributedrender' } },
    { label: 'SyncBridge', surface: { kind: 'crewos', app: 'syncbridge' } },
  ] },
  { id: 'reglages', label: 'Réglages', icon: '⚙', surfaces: [
    { label: 'Réglages BeatCrew', surface: { kind: 'beatcrew', view: 'settings' } },
    { label: 'BackupMesh', surface: { kind: 'crewos', app: 'backupmesh' } },
    { label: 'Natif / diagnostics', surface: { kind: 'crewos', app: 'nativehub' } },
  ] },
];

export interface SearchHit { label: string; detail: string; surface: Surface }

/** Recherche globale sur l'état partagé : workspace CrewOS + projet BeatCrew + modules. */
export function unifiedSearch(query: string, workspace: WorkspaceState, project: Project): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: SearchHit[] = [];
  const push = (label: string, detail: string, surface: Surface) => {
    if (label.toLowerCase().includes(q) || detail.toLowerCase().includes(q)) hits.push({ label, detail, surface });
  };
  for (const s of workspace.samples) push(s.name, `Sample · ${s.type}`, { kind: 'crewos', app: 'samplevault' });
  for (const i of workspace.ideas) push(i.title, `Idée · ${i.mood}`, { kind: 'crewos', app: 'ideacatcher' });
  for (const n of workspace.notes) push(n.title, 'Note MindCrew', { kind: 'crewos', app: 'mindcrew' });
  for (const r of workspace.releases) push(r.title, 'Release', { kind: 'crewos', app: 'releasedeck' });
  for (const t of project.tracks) push(t.name, `Piste BeatCrew · ${project.name}`, { kind: 'beatcrew', view: 'sequencer' });
  for (const [id, label] of Object.entries(APP_LABELS)) push(label, 'Module CrewOS', { kind: 'crewos', app: id as AppId });
  for (const d of DESTINATIONS) push(d.label, 'Destination', d.surfaces[0]!.surface);
  return hits.slice(0, 30);
}

