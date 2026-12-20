/**
 * Navigation refonte A (2026-12-17, verdict Lorenzo « les menus
 * n'importe quoi ») : 5 onglets, listes groupées verticales, ZÉRO
 * chip de navigation. Les 96 surfaces (61 HEAD + 34 modules FR du
 * lot inf4-ux, couverture 68/68 AppId) vivent chacune dans UN groupe
 * d'UN onglet ; profondeur max 2 (onglet -> écran). Léger : chargé
 * dès l'accueil, aucun moteur lourd.
 */
import type { AppId, WorkspaceState } from '../crewos/core/types';
import type { Project } from '../core/types';
import type { View } from '../state/store';
import { foldSearchText } from './shortcuts';

export type Surface =
  | { kind: 'beatcrew'; view: View; anchor?: string }
  | { kind: 'crewos'; app: AppId; anchor?: string }
  | { kind: 'unified'; id: 'ecoute' | 'voice-lab' | 'plugin-suite' };

export interface NavEntry {
  label: string;
  sub: string;
  surface: Surface;
  keywords?: string;
}
export interface NavTab {
  id: string;
  label: string;
  sub: string;
  icon: string;
  /** Écran d'ouverture de l'onglet ; absent = la liste groupée. */
  home?: Surface;
  groups: { label: string; surfaces: NavEntry[] }[];
}

const bc = (view: View, anchor?: string): Surface => ({ kind: 'beatcrew', view, ...(anchor ? { anchor } : {}) });
const co = (app: AppId, anchor?: string): Surface => ({ kind: 'crewos', app, ...(anchor ? { anchor } : {}) });
const uni = (id: 'voice-lab' | 'plugin-suite'): Surface => ({ kind: 'unified', id });
const s = (label: string, sub: string, surface: Surface, keywords?: string): NavEntry =>
  ({ label, sub, surface, ...(keywords ? { keywords } : {}) });

// Fabriques positionnelles (lot fiab4, marge bundle entrée) : les
// clés id/label/sub/icon/home/groups/surfaces répétées par onglet et
// groupe sont factorisées, valeurs prouvées identiques par snapshot
// JSON avant/après. tab(id, label, sub, icon, home|null, groupes),
// grp(label, surfaces), s(label, sub, surface, keywords?).
const tab = (id: string, label: string, sub: string, icon: string,
  home: Surface | null, groups: NavTab['groups']): NavTab =>
  ({ id, label, sub, icon, ...(home ? { home } : {}), groups });
const grp = (label: string, surfaces: NavEntry[]): NavTab['groups'][number] =>
  ({ label, surfaces });

export const TABS: NavTab[] = [
  tab('ecouter', 'Écouter', 'Ton morceau, garder ou jeter', '▶', { kind: 'unified', id: 'ecoute' }, [
    grp('Ton projet', [
      s('Projet et exports', 'Projet BeatCrew · WAV, MIDI, sauvegarde', bc('project')),
      s('Mode studio pro', 'Export pro · pistes séparées, MIDI, partition', bc('project', 'sortie-pro-projet')),
      s('Vue d’ensemble', 'Tous les modules et l’activité', co('hub')),
      s('Pont CrewOS', 'Échanges BeatCrew ↔ CrewOS', bc('crewos')),
    ]),
  ]),
  tab('creer', 'Créer', 'Brief, crew et discussion', '✦', bc('agents'), [
    grp('Créer avec la crew', [
      s('Créer avec la crew', '12 agents', bc('agents')),
      s('Discussion avec la crew', 'Parler à la crew, actions réelles', bc('agents', 'panneau-discussion'), 'chat'),
      s('Genre et sous-genre (avancé)', 'Optionnel · 33 sous-genres, intensité et verrou', bc('agents', 'panneau-sousgenres'), 'sous-genres drill humeur'),
      s('Styles et modèles (avancé)', 'Optionnel · styles du monde prêts en 1 tap', bc('agents', 'panneau-catalogue'), 'templates styles monde catalogue'),
      s('Album automatique', 'Titres cohérents', bc('agents', 'panneau-album')),
      s('Fusion de genres (avancé)', 'Optionnel · au curseur', bc('agents', 'panneau-fusion'), 'fusion genres'),
      s('Radio personnelle', 'Flux continu', bc('agents', 'panneau-radio')),
      s('Cours de la crew', 'Leçons du journal', bc('agents', 'panneau-cours'), 'lecon'),
    ]),
    grp('Agents et cerveau', [
      s('Consulter un agent', 'AgentHub · questions ciblées', co('agenthub')),
      s('Missions autonomes', 'AgentOS · débat et mémoire', co('agentos')),
      s('Cerveau et modèles', 'ModelLab / THE Brain · modèles sur l’appareil', co('modellab')),
      s('IA gratuites', 'AI Gateway · gratuit, seulement avec ton accord', co('aigateway')),
      s('Assistant vocal studio', 'VoiceAssistant · commander à la voix', co('voiceassistant')),
      s('Musiciens agents', 'AIBandmates · contre-chant', co('aibandmates'), 'bandmates'),
    ]),
    grp('Idées', [
      s('Capturer une idée', 'IdeaCatcher · idées brutes', co('ideacatcher')),
      s('Notes liées', 'MindCrew · notes reliées entre elles', co('mindcrew')),
      s('Versions et instantanés', 'TimeCapsule · revenir en arrière', co('timecapsule'), 'snapshots'),
      s('Retours de collaboration', 'CollabRoom · avis à distance', co('collabroom'), 'collab'),
      s('Collaboration à distance', 'RealtimeCollab · à distance (partiel)', co('realtimecollab')),
    ]),
  ]),
  tab('studio', 'Studio', 'Composer, mixer, jouer', '▦', null, [
    grp('Composer', [
      s('Séquenceur', 'Pas à pas et groove', bc('sequencer')),
      s('Piano roll', 'Notes et accords', bc('pianoroll')),
      s('Pads', 'Jouer au doigt', bc('pads')),
      s('Sampler', 'Découper et rejouer un son', bc('sampler')),
      s('Morceau', 'Sections et arrangement', bc('song')),
    ]),
    grp('Instruments des agents', [
      s('Batterie', 'DrumLab · Kicko programme le projet', co('drumlab')),
      s('Basse', 'BassLab · Subby écrit la basse du projet', co('basslab')),
      s('Mélodie', 'MelodyLab · Mélo compose sur tes accords', co('melodylab')),
      s('Accords', 'ChordForge · Harmo écrit la grille d’accords', co('chordforge')),
      s('Arrangement', 'ArrangementMap · sections et énergie', co('arrangementmap')),
      s('Groove et swing', 'GrooveDNA · balancement rythmique', co('groovedna')),
    ]),
    grp('Mix et finition', [
      s('Mixeur', 'Mixeur BeatCrew · niveaux et effets', bc('mixer')),
      s('Contrôle du mix', 'MixCheck · analyse du projet et du rendu', co('mixcheck')),
      s('Santé auditive', 'Dose et pauses', co('hearingguard', 'panneau-sante'), 'oreilles'),
      s('Oreille', 'EarLab · entraînement auditif', co('earlab')),
      s('Signature sonore', 'SignatureLab · calculée depuis ton projet (partiel)', co('signaturelab')),
      s('Caractère vinyle', 'VinylLab · grain vinyle', co('vinyllab')),
      s('Écoutes simulées', 'ListeningWorlds · simulations', co('listeningworlds')),
    ]),
    grp('Versions et live', [
      s('Versions et concert', 'Comparer, pistes séparées, remix, scène', bc('versions'), 'live stems'),
      s('A/B aveugle + série', 'Duel puis série', bc('versions', 'ab-aveugle'), 'rounds'),
      s('Pads live et scènes', 'LivePad · scènes, prise calée au tempo', co('livepad'), 'pads scenes performance'),
      s('Jam avec les agents', 'JamRoom · improvisation', co('jamroom'), 'jam improvisation'),
      s('Duel de versions', 'VersionBattle · comparer deux versions', co('versionbattle')),
      s('Mode live', 'LiveMode · liste de morceaux verrouillée', co('livemode')),
    ]),
    grp('Outils', [
      s('Outils MIDI', 'MIDIForge · motifs MIDI', co('midiforge')),
      s('Transitions', 'TransitionLab · montées et impacts', co('transitionlab')),
      s('Textures et drones', 'TextureLab · grains', co('texturelab')),
      s('Référence de structure', 'ReferenceDNA · structure', co('referencedna')),
    ]),
  ]),
  tab('bibliotheque', 'Bibliothèque', 'Sons, voix, effets, ressources', '▤', null, [
    grp('Sons', [
      s('Samples', 'SampleVault · ta banque de sons', co('samplevault')),
      s('Découper un sample', 'SampleChopLab · tranches, tempo et hauteur', co('samplechoplab')),
      s('Recherche de sons', 'SmartSearch · recherche locale', co('smartsearch')),
      s('Presets', 'PatchVault · réglages de synthé', co('patchvault')),
      s('Pistes séparées', 'StemVault · pistes et versions', co('stemvault')),
      s('Enregistrer le monde', 'FieldRecorder · micro local', co('fieldrecorder')),
      s('Réparer un son', 'RepairLab · niveau et réparation', co('repairlab')),
      s('Archive long terme', 'LegacyVault · archive', co('legacyvault')),
    ]),
    grp('Voix et effets', [
      s('Voix et tags', 'Voice Sample Lab · voix originales', uni('voice-lab')),
      s('Effets internes', 'Plugins internes · suite maison', uni('plugin-suite')),
      s('Registre de plugins', 'PluginVault · licences', co('pluginvault')),
    ]),
    grp('Goûts et ressources', [
      s('Ton goût Spotify', 'TasteBridge · tes écoutes, avec ton accord', co('tastebridge')),
      s('Ressources gratuites', 'Resource Hunter · licences claires', co('resourcehunter')),
      s('Styles du monde', 'GenreAtlas · atlas des genres', co('genreatlas')),
    ]),
  ]),
  tab('plus', 'Plus', 'Sortir, appareils, réglages', '⋯', null, [
    grp('Sortir', [
      s('Préparer une sortie', 'ReleaseDeck · étapes de sortie', co('releasedeck')),
      s('Sortie pro', 'Livraison', co('releasedeck', 'panneau-sortie-pro'), 'distributeur'),
      s('Boutique de beats', 'BeatStore · catalogue et licences', co('beatstore')),
      s('Droits et licences', 'RightsLedger · partages et autorisations', co('rightsledger')),
      s('Originalité', 'Originality Guard · comparaison sur l’appareil (partiel)', co('originalityguard')),
      s('Clip promo', 'PromoClipLab · clip du morceau', co('promocliplab'), 'promo clip video vertical'),
      s('Visuels du morceau', 'VisualLab · visuels animés du morceau', co('visuallab'), 'visuel pochette animee'),
      s('Pochette', 'CoverForge · créer ta pochette', co('coverforge')),
      s('Métadonnées de sortie', 'MetadataForge · infos pour les plateformes', co('metadataforge')),
      s('Licences film et pub', 'SyncLicensing · proposer ton morceau', co('synclicensing'), 'sync licensing pitch'),
      s('Carrière producteur', 'CareerOS · suivi de ta carrière', co('careeros')),
      s('Audience', 'AudienceLab · chiffres d’audience', co('audiencelab')),
    ]),
    grp('Appareils et modèles', [
      s('Studio autonome', 'Studio OS BeatCrew · appareils reliés et modèles', bc('studio')),
      s('Modèles audio', 'Modèles locaux sur l’appareil', co('audiomodels')),
      s('Rendu partagé', 'Sur tes appareils reliés (partiel)', co('distributedrender')),
      s('Synchro et pont', 'SyncBridge · fichiers et sauvegarde', co('syncbridge')),
      s('Relais collab chiffré', 'Xiaomi ↔ PC, invités', co('syncbridge', 'panneau-relais'), 'xiaomi'),
      s('Synchro LAN', 'LanSync · liens directs entre appareils', co('lansync')),
      s('Pont DAW', 'DAWBridge · vers ton logiciel de musique', co('dawbridge')),
      s('Contrôleurs MIDI', 'MidiControl · contrôleurs branchés, si disponibles', co('midicontrol')),
      s('Automations', 'AutomationStudio · règles', co('automationstudio')),
      s('Modules externes', 'SDK · vérifier un module', co('sdk'), 'sdk manifeste'),
      s('Contrôle Xiaomi', 'XiaomiControl · pads locaux', co('xiaomicontrol')),
      s('Contrôleurs sur mesure', 'ControllerLab · assigner les boutons', co('controllerlab')),
      s('Open source', 'OpenCrew · code ouvert et principes', co('opencrew')),
    ]),
    grp('Réglages et sauvegardes', [
      s('Réglages de l’app', 'Réglages BeatCrew · audio et clés', bc('settings')),
      s('Téléchargements automatiques', 'Zéro geste', bc('settings', 'panneau-telechargements'), 'packs wifi'),
      s('Sauvegardes', 'BackupMesh · copies chiffrées', co('backupmesh')),
      s('Sauvegarde totale chiffrée', 'Tout, chiffré, en un seul fichier', co('syncbridge', 'panneau-sauvegarde-totale')),
      s('Sauvegarde scellée', 'Code de secours', co('syncbridge', 'panneau-scellee')),
      s('Appareil et diagnostics', 'Android et Windows, état de l’appareil', co('nativehub')),
    ]),
  ]),
];

/** Options d'accessibilité de la coquille (source unique : barre PC + menu mobile). */
export const A11Y_OPTIONS = [
  ['large', 'Texte agrandi'], ['motion', 'Réduire animations'], ['contrast', 'Contraste renforcé'],
] as const;

export const tabSurfaces = (t: NavTab): NavEntry[] => t.groups.flatMap((g) => g.surfaces);
export const ALL_SURFACES: NavEntry[] = TABS.flatMap(tabSurfaces);
export const sameSurface = (a: Surface, b: Surface): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Onglet + entrée qui hébergent une surface (recherche, liens internes). */
export function locateSurface(surface: Surface): { tab: NavTab; entry?: NavEntry } {
  for (const tab of TABS) {
    const entry = tabSurfaces(tab).find((e) => sameSurface(e.surface, surface))
      // Navigation interne CrewOS : route sans ancre vers un module
      // dont l'entrée porte une ancre (santé auditive…) — même onglet.
      ?? tabSurfaces(tab).find((e) => e.surface.kind === surface.kind
        && (e.surface.kind === 'crewos' && surface.kind === 'crewos' ? e.surface.app === surface.app
          : e.surface.kind === 'beatcrew' && surface.kind === 'beatcrew' ? e.surface.view === surface.view
          : false));
    if (entry) return { tab, entry };
    if (tab.home && sameSurface(tab.home, surface)) return { tab };
  }
  return { tab: TABS[0]! };
}

/** Anciennes destinations (liens internes, raccourcis) -> onglets A. */
const LEGACY: Record<string, string> = {
  accueil: 'ecouter', agents: 'creer', idees: 'creer', mix: 'studio',
  bibliotheque: 'bibliotheque', spotify: 'bibliotheque',
  release: 'plus', runtime: 'plus', reglages: 'plus',
};
export const resolveTabId = (id?: string): string =>
  (id && (TABS.some((t) => t.id === id) ? id : LEGACY[id])) || 'ecouter';

/**
 * Compatibilité lecture (bridge, tests, parcours) : les 5 onglets
 * aplatis. La présentation ne passe plus par ici.
 */
export interface Destination {
  id: string; label: string; sub: string; icon: string; surfaces: NavEntry[];
}
export const DESTINATIONS: Destination[] = TABS.map((t) => ({
  id: t.id, label: t.label, sub: t.sub, icon: t.icon, surfaces: tabSurfaces(t),
}));

export interface SearchHit {
  label: string;
  detail: string;
  surface: Surface;
  focusId?: string;
  trackId?: string;
  /** Résultat « onglet » : ouvrir l'onglet (écran ou liste groupée),
   *  pas sa première surface (Studio ne doit pas sauter au Séquenceur). */
  destId?: string;
}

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

/** Recherche globale : données, écrans groupés, accents facultatifs. */
export function unifiedSearch(query: string, workspace: WorkspaceState, project: Project): SearchHit[] {
  const tokens = foldSearchText(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const scored: { hit: SearchHit; score: number; order: number }[] = [];
  let order = 0;
  const push = (hit: SearchHit, haystack: string) => {
    const score = scoreHit(hit.label, haystack, tokens);
    if (score >= 0) scored.push({ hit, score, order: order++ });
  };
  // Sources de données en table (lot fiab4, factorisation entrée) :
  // même ordre, mêmes libellés/détails qu'avant, une seule boucle.
  const dataHits: Array<[SearchHit, string]> = [
    ...workspace.samples.map((x): [SearchHit, string] => [
      { label: x.name, detail: `Sample · ${x.type}${x.bpm ? ` · ${Math.round(x.bpm)} BPM` : ''}`, surface: co('samplevault'), focusId: x.id },
      `${x.type} ${x.tags.join(' ')} ${x.musicalKey ?? ''} sample`]),
    ...workspace.ideas.map((x): [SearchHit, string] => [
      { label: x.title, detail: `Idée · ${x.status}${x.mood ? ` · ${x.mood}` : ''}`, surface: co('ideacatcher'), focusId: x.id },
      `${x.description} ${x.mood} ${x.chords} ${x.musicalKey} ${x.status} idee`]),
    ...workspace.notes.map((x): [SearchHit, string] => [
      { label: x.title, detail: 'Note MindCrew', surface: co('mindcrew'), focusId: x.id },
      `${x.body} ${x.tags.join(' ')} note`]),
    ...workspace.releases.map((x): [SearchHit, string] => [
      { label: x.title, detail: `Release · ${x.status}`, surface: co('releasedeck'), focusId: x.id },
      `${x.artist} ${x.status} release`]),
    ...project.tracks.map((x): [SearchHit, string] => [
      { label: x.name, detail: `Piste BeatCrew · ${project.name}`, surface: bc('sequencer'), trackId: x.id },
      `piste ${project.name}`]),
  ];
  for (const [hit, haystack] of dataHits) push(hit, haystack);
  for (const tab of TABS) {
    push({ label: tab.label, detail: `Onglet · ${tab.sub}`, surface: tab.home ?? tabSurfaces(tab)[0]!.surface, destId: tab.id },
      `onglet section ${tab.sub}`);
    for (const g of tab.groups) {
      for (const e of g.surfaces) {
        push({ label: e.label, detail: `${tab.label} · ${g.label} · ${e.sub}`, surface: e.surface },
          `ecran ${tab.label} ${g.label} ${e.sub} ${e.keywords ?? ''}`);
      }
    }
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
