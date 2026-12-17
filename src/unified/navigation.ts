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
  | { kind: 'beatcrew'; view: View; anchor?: string }
  | { kind: 'crewos'; app: AppId; anchor?: string }
  | { kind: 'unified'; id: 'voice-lab' | 'plugin-suite' };

export interface Destination {
  id: string;
  /** Libellé d'usage en français, toujours en premier. */
  label: string;
  /** Nom technique / précision, en sous-titre discret. */
  sub: string;
  icon: string;
  surfaces: {
    label: string;
    sub: string;
    surface: Surface;
    /** Synonymes de recherche (mots que Lorenzo tape, pas du jargon). */
    keywords?: string;
  }[];
}

/**
 * Navigation unifiée : 10 destinations, sous-écrans réels des deux
 * codebases. Libellés FR d'usage d'abord (retour terrain PC : le jargon
 * AgentHub/AgentOS/ModelLab/Runtime en premier plan rendait l'app
 * illisible) ; le nom technique reste en sous-titre et dans la
 * recherche, aucune surface n'est renommée en profondeur.
 */
export const DESTINATIONS: Destination[] = [
  { id: 'accueil', label: 'Accueil', sub: 'Projet et vue d’ensemble', icon: '⌂', surfaces: [
    { label: 'Vue d’ensemble', sub: 'Hub CrewOS · modules et activité', surface: { kind: 'crewos', app: 'hub' } },
    { label: 'Projet et exports', sub: 'Projet BeatCrew · WAV, MIDI, sauvegarde', surface: { kind: 'beatcrew', view: 'project' } },
    { label: 'Mode studio pro', sub: 'Bundle DAW · stems, MIDI, partition MusicXML', surface: { kind: 'beatcrew', view: 'project', anchor: 'sortie-pro-projet' } },
    { label: 'Pont CrewOS', sub: 'Échanges BeatCrew ↔ CrewOS', surface: { kind: 'beatcrew', view: 'crewos' } },
  ] },
  { id: 'studio', label: 'Studio', sub: 'Composer et arranger', icon: '▦', surfaces: [
    { label: 'Séquenceur', sub: 'Steps et groove', surface: { kind: 'beatcrew', view: 'sequencer' } },
    { label: 'Piano roll', sub: 'Notes et accords', surface: { kind: 'beatcrew', view: 'pianoroll' } },
    { label: 'Pads', sub: 'Jouer au doigt', surface: { kind: 'beatcrew', view: 'pads' } },
    { label: 'Sampler', sub: 'Découper et rejouer un son', surface: { kind: 'beatcrew', view: 'sampler' } },
    { label: 'Morceau', sub: 'Sections et arrangement', surface: { kind: 'beatcrew', view: 'song' } },
    { label: 'Versions et Live', sub: 'A/B aveugle, signature, stems, remix, performance', surface: { kind: 'beatcrew', view: 'versions' } },
    { label: 'A/B aveugle + série', sub: 'Duel puis série', keywords: 'rounds', surface: { kind: 'beatcrew', view: 'versions', anchor: 'ab-aveugle' } },
    { label: 'Batterie', sub: 'DrumLab · Kicko programme le projet', surface: { kind: 'crewos', app: 'drumlab' } },
    { label: 'Basse', sub: 'BassLab · Subby écrit la basse du projet', surface: { kind: 'crewos', app: 'basslab' } },
    { label: 'Mélodie', sub: 'MelodyLab · Mélo compose sur tes accords', surface: { kind: 'crewos', app: 'melodylab' } },
    { label: 'Accords', sub: 'ChordForge · Harmo écrit grille et voicings', surface: { kind: 'crewos', app: 'chordforge' } },
    { label: 'Arrangement', sub: 'ArrangementMap · sections et énergie', surface: { kind: 'crewos', app: 'arrangementmap' } },
  ] },
  { id: 'bibliotheque', label: 'Bibliothèque', sub: 'Sons, voix et effets', icon: '▤', surfaces: [
    { label: 'Samples', sub: 'SampleVault · ta banque de sons', surface: { kind: 'crewos', app: 'samplevault' } },
    { label: 'Découper un sample', sub: 'SampleChopLab · slices, timestretch, pitch', surface: { kind: 'crewos', app: 'samplechoplab' } },
    { label: 'Recherche de sons', sub: 'SmartSearch · recherche locale', surface: { kind: 'crewos', app: 'smartsearch' } },
    { label: 'Presets', sub: 'PatchVault · réglages de synthé', surface: { kind: 'crewos', app: 'patchvault' } },
    { label: 'Pistes séparées', sub: 'StemVault · stems et versions', surface: { kind: 'crewos', app: 'stemvault' } },
    { label: 'Voix et tags', sub: 'Voice Sample Lab · voix originales', surface: { kind: 'unified', id: 'voice-lab' } },
    { label: 'Effets internes', sub: 'Plugins internes · suite maison', surface: { kind: 'unified', id: 'plugin-suite' } },
  ] },
  { id: 'idees', label: 'Idées', sub: 'Capturer et faire mûrir', icon: '✦', surfaces: [
    { label: 'Capturer une idée', sub: 'IdeaCatcher · idées brutes', surface: { kind: 'crewos', app: 'ideacatcher' } },
    { label: 'Notes liées', sub: 'MindCrew · second cerveau', surface: { kind: 'crewos', app: 'mindcrew' } },
    { label: 'Versions et snapshots', sub: 'TimeCapsule · revenir en arrière', surface: { kind: 'crewos', app: 'timecapsule' } },
  ] },
  { id: 'agents', label: 'Agents', sub: 'La crew et son cerveau', icon: '◎', surfaces: [
    { label: 'Créer avec la crew', sub: '12 agents', surface: { kind: 'beatcrew', view: 'agents' } },
    { label: 'Sous-genres et humeur', sub: 'Intensité et verrou', keywords: 'drill', surface: { kind: 'beatcrew', view: 'agents', anchor: 'panneau-sousgenres' } },
    { label: 'Album automatique', sub: 'Titres cohérents', surface: { kind: 'beatcrew', view: 'agents', anchor: 'panneau-album' } },
    { label: 'Fusion de genres', sub: 'Au curseur', surface: { kind: 'beatcrew', view: 'agents', anchor: 'panneau-fusion' } },
    { label: 'Radio personnelle', sub: 'Flux continu', surface: { kind: 'beatcrew', view: 'agents', anchor: 'panneau-radio' } },
    { label: 'Discussion avec la crew', sub: 'Actions réelles', keywords: 'chat', surface: { kind: 'beatcrew', view: 'agents', anchor: 'panneau-discussion' } },
    { label: 'Cours de la crew', sub: 'Leçons du journal', keywords: 'lecon', surface: { kind: 'beatcrew', view: 'agents', anchor: 'panneau-cours' } },
    { label: 'Consulter un agent', sub: 'AgentHub · questions ciblées', surface: { kind: 'crewos', app: 'agenthub' } },
    { label: 'Missions autonomes', sub: 'AgentOS · débat et mémoire', surface: { kind: 'crewos', app: 'agentos' } },
    { label: 'Cerveau et modèles', sub: 'ModelLab / THE Brain · routage local', surface: { kind: 'crewos', app: 'modellab' } },
    { label: 'IA gratuites', sub: 'AI Gateway · local et cloud consenti', surface: { kind: 'crewos', app: 'aigateway' } },
  ] },
  { id: 'mix', label: 'Mix et effets', sub: 'Sonorité, auto ou manuel', icon: '≋', surfaces: [
    { label: 'Mixeur', sub: 'Mixeur BeatCrew · niveaux et effets', surface: { kind: 'beatcrew', view: 'mixer' } },
    { label: 'Contrôle du mix', sub: 'MixCheck · analyse du projet et du rendu', surface: { kind: 'crewos', app: 'mixcheck' } },
    { label: 'Santé auditive', sub: 'Dose et pauses', keywords: 'oreilles', surface: { kind: 'crewos', app: 'hearingguard', anchor: 'panneau-sante' } },
    { label: 'Oreille', sub: 'EarLab · entraînement auditif', surface: { kind: 'crewos', app: 'earlab' } },
    { label: 'Signature sonore', sub: 'SignatureLab · calculée depuis ton projet (partiel)', surface: { kind: 'crewos', app: 'signaturelab' } },
  ] },
  { id: 'release', label: 'Sorties et droits', sub: 'Sortie pro et droits', icon: '↗', surfaces: [
    { label: 'Préparer une sortie', sub: 'ReleaseDeck · checklist de sortie', surface: { kind: 'crewos', app: 'releasedeck' } },
    { label: 'Sortie pro', sub: 'Livraison', keywords: 'distributeur', surface: { kind: 'crewos', app: 'releasedeck', anchor: 'panneau-sortie-pro' } },
    { label: 'Boutique de beats', sub: 'BeatStore · catalogue et licences', surface: { kind: 'crewos', app: 'beatstore' } },
    { label: 'Droits et licences', sub: 'RightsLedger · splits et clearance', surface: { kind: 'crewos', app: 'rightsledger' } },
    { label: 'Originalité', sub: 'Originality Guard · similarité locale (partiel)', surface: { kind: 'crewos', app: 'originalityguard' } },
  ] },
  { id: 'spotify', label: 'Spotify et ressources', sub: 'Goûts et sons gratuits', icon: '♫', surfaces: [
    { label: 'Ton goût Spotify', sub: 'TasteBridge · métadonnées autorisées', surface: { kind: 'crewos', app: 'tastebridge' } },
    { label: 'Ressources gratuites', sub: 'Resource Hunter · licences claires', surface: { kind: 'crewos', app: 'resourcehunter' } },
    { label: 'Styles du monde', sub: 'GenreAtlas · atlas des genres', surface: { kind: 'crewos', app: 'genreatlas' } },
  ] },
  { id: 'runtime', label: 'Modèles et appareils', sub: 'Local, relais, cluster', icon: '⬢', surfaces: [
    { label: 'Studio autonome', sub: 'Studio OS BeatCrew · runtime et cluster', surface: { kind: 'beatcrew', view: 'studio' } },
    { label: 'Modèles audio', sub: 'Modèles locaux sur l’appareil', surface: { kind: 'crewos', app: 'audiomodels' } },
    { label: 'Rendu partagé', sub: 'Rendu distribué · local, cluster si appairé (partiel)', surface: { kind: 'crewos', app: 'distributedrender' } },
    { label: 'Synchro et pont', sub: 'SyncBridge · fichiers et sauvegarde', surface: { kind: 'crewos', app: 'syncbridge' } },
    { label: 'Relais collab chiffré', sub: 'Xiaomi ↔ PC, invités', keywords: 'xiaomi', surface: { kind: 'crewos', app: 'syncbridge', anchor: 'panneau-relais' } },
  ] },
  { id: 'reglages', label: 'Réglages', sub: 'Audio, scellée, téléchargements', icon: '⚙', surfaces: [
    { label: 'Réglages de l’app', sub: 'Réglages BeatCrew · audio et clés', surface: { kind: 'beatcrew', view: 'settings' } },
    { label: 'Sauvegardes', sub: 'BackupMesh · copies chiffrées', surface: { kind: 'crewos', app: 'backupmesh' } },
    { label: 'Sauvegarde totale chiffrée', sub: 'Historique + samples + workspace, un fichier AES-GCM', surface: { kind: 'crewos', app: 'syncbridge', anchor: 'panneau-sauvegarde-totale' } },
    { label: 'Sauvegarde scellée', sub: 'Code de secours', surface: { kind: 'crewos', app: 'syncbridge', anchor: 'panneau-scellee' } },
    { label: 'Téléchargements automatiques', sub: 'Zéro geste', keywords: 'packs wifi', surface: { kind: 'beatcrew', view: 'settings', anchor: 'panneau-telechargements' } },
    { label: 'Appareil et diagnostics', sub: 'Natif / diagnostics · Android et Windows', surface: { kind: 'crewos', app: 'nativehub' } },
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
    push({ label: d.label, detail: `Destination · ${d.sub}`, surface: d.surfaces[0]!.surface }, `destination section ${d.sub}`);
    for (const s of d.surfaces) {
      push({ label: s.label, detail: `Écran · ${d.label} · ${s.sub}`, surface: s.surface }, `ecran ${d.label} ${d.sub} ${s.sub} ${s.keywords ?? ''}`);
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

