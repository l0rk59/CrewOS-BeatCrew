/**
 * Navigation et recherche légères de l'application fusionnée.
 * Ce module ne doit importer ni THE Brain, ni le DSP, ni les moteurs
 * lourds : il est chargé dès l'écran d'accueil sur Xiaomi et PC faible.
 */
import type { AppId, WorkspaceState } from '../crewos/core/types';
import { APP_LABELS } from '../crewos/core/types';
import type { Project } from '../core/types';
import type { View } from '../state/store';
import { foldSearchText } from './shortcuts';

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

/** Bottom nav mobile : 4 destinations primaires + « Plus » (le reste). */
export const PRIMARY_MOBILE: { id: string; label: string }[] = [
  { id: 'accueil', label: 'Accueil' },
  { id: 'agents', label: 'Agents' },
  { id: 'studio', label: 'Studio' },
  { id: 'mix', label: 'Mix' },
];

export interface SearchHit {
  label: string;
  detail: string;
  surface: Surface;
  /** Entité CrewOS à mettre en avant à l'arrivée (route.focusId). */
  focusId?: string;
  /** Piste BeatCrew à sélectionner à l'arrivée. */
  trackId?: string;
}

/**
 * Score d'un candidat pour des jetons déjà pliés (accents/casse).
 * Tous les jetons doivent matcher (ET logique) ; le libellé pèse plus
 * que le détail : exact > préfixe > début de mot > sous-chaîne.
 * -1 = pas de match.
 */
function scoreHit(label: string, haystack: string, tokens: string[]): number {
  const foldedLabel = foldSearchText(label);
  const foldedHay = foldSearchText(haystack);
  let score = 0;
  for (const token of tokens) {
    if (foldedLabel === token) score += 100;
    else if (foldedLabel.startsWith(token)) score += 60;
    else if (foldedLabel.split(/[^a-z0-9]+/).some((w) => w.startsWith(token))) score += 40;
    else if (foldedLabel.includes(token)) score += 25;
    else if (foldedHay.includes(token)) score += 8;
    else return -1;
  }
  return score;
}

/**
 * Recherche globale sur l'état partagé : workspace CrewOS + projet
 * BeatCrew + modules + écrans. Insensible aux accents (« idee » trouve
 * « Idée », « sequenceur » trouve « Séquenceur »), multi-jetons,
 * classée par pertinence (un module exact n'est plus noyé sous 30
 * samples), dédupliquée, et profonde : le résultat porte l'entité à
 * focaliser, pas seulement l'écran.
 */
export function unifiedSearch(query: string, workspace: WorkspaceState, project: Project): SearchHit[] {
  const tokens = foldSearchText(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const scored: { hit: SearchHit; score: number; order: number }[] = [];
  let order = 0;
  const push = (hit: SearchHit, haystack: string) => {
    const score = scoreHit(hit.label, haystack, tokens);
    if (score >= 0) scored.push({ hit, score, order: order++ });
  };
  for (const s of workspace.samples) {
    push(
      { label: s.name, detail: `Sample · ${s.type}${s.bpm ? ` · ${s.bpm} BPM` : ''}`, surface: { kind: 'crewos', app: 'samplevault' }, focusId: s.id },
      `${s.type} ${s.tags.join(' ')} ${s.musicalKey ?? ''} sample`,
    );
  }
  for (const i of workspace.ideas) {
    push(
      { label: i.title, detail: `Idée · ${i.status}${i.mood ? ` · ${i.mood}` : ''}`, surface: { kind: 'crewos', app: 'ideacatcher' }, focusId: i.id },
      `${i.description} ${i.mood} ${i.chords} ${i.musicalKey} ${i.status} idee`,
    );
  }
  for (const n of workspace.notes) {
    push(
      { label: n.title, detail: 'Note MindCrew', surface: { kind: 'crewos', app: 'mindcrew' }, focusId: n.id },
      `${n.body} ${n.tags.join(' ')} note`,
    );
  }
  for (const r of workspace.releases) {
    push(
      { label: r.title, detail: `Release · ${r.status}`, surface: { kind: 'crewos', app: 'releasedeck' }, focusId: r.id },
      `${r.artist} ${r.status} release`,
    );
  }
  for (const t of project.tracks) {
    push(
      { label: t.name, detail: `Piste BeatCrew · ${project.name}`, surface: { kind: 'beatcrew', view: 'sequencer' }, trackId: t.id },
      `piste ${project.name}`,
    );
  }
  for (const d of DESTINATIONS) {
    push({ label: d.label, detail: 'Destination', surface: d.surfaces[0]!.surface }, 'destination section');
    for (const s of d.surfaces) {
      push({ label: s.label, detail: `Écran · ${d.label}`, surface: s.surface }, `ecran ${d.label}`);
    }
  }
  for (const [id, label] of Object.entries(APP_LABELS)) {
    push({ label, detail: 'Module CrewOS', surface: { kind: 'crewos', app: id as AppId } }, 'module crewos');
  }
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  const seen = new Set<string>();
  const hits: SearchHit[] = [];
  for (const { hit } of scored) {
    const key = `${foldSearchText(hit.label)}|${JSON.stringify(hit.surface)}|${hit.focusId ?? hit.trackId ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push(hit);
    if (hits.length >= 12) break;
  }
  return hits;
}

