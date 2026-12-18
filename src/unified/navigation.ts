/**
 * Navigation refonte A (2026-12-17, verdict Lorenzo « les menus
 * n'importe quoi ») : 5 onglets, listes groupées verticales, ZÉRO
 * chip de navigation. Les 95 surfaces (61 HEAD + 34 modules FR du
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

export const TABS: NavTab[] = [
  { id: 'ecouter', label: 'Écouter', sub: 'Ton morceau, garder ou jeter', icon: '▶', home: { kind: 'unified', id: 'ecoute' }, groups: [
    { label: 'Ton projet', surfaces: [
      s('Projet et exports', 'Projet BeatCrew · WAV, MIDI, sauvegarde', bc('project')),
      s('Mode studio pro', 'Bundle DAW · stems, MIDI, partition MusicXML', bc('project', 'sortie-pro-projet')),
      s('Vue d’ensemble', 'Hub CrewOS · modules et activité', co('hub')),
      s('Pont CrewOS', 'Échanges BeatCrew ↔ CrewOS', bc('crewos')),
    ] },
  ] },
  { id: 'creer', label: 'Créer', sub: 'Brief, crew et discussion', icon: '✦', home: bc('agents'), groups: [
    { label: 'Créer avec la crew', surfaces: [
      s('Créer avec la crew', '12 agents', bc('agents')),
      s('Discussion avec la crew', 'Actions réelles', bc('agents', 'panneau-discussion'), 'chat'),
      s('Genre et sous-genre (avancé)', 'Optionnel · 33 sous-genres, intensité et verrou', bc('agents', 'panneau-sousgenres'), 'sous-genres drill humeur'),
      s('Album automatique', 'Titres cohérents', bc('agents', 'panneau-album')),
      s('Fusion de genres (avancé)', 'Optionnel · au curseur', bc('agents', 'panneau-fusion'), 'fusion genres'),
      s('Radio personnelle', 'Flux continu', bc('agents', 'panneau-radio')),
      s('Cours de la crew', 'Leçons du journal', bc('agents', 'panneau-cours'), 'lecon'),
    ] },
    { label: 'Agents et cerveau', surfaces: [
      s('Consulter un agent', 'AgentHub · questions ciblées', co('agenthub')),
      s('Missions autonomes', 'AgentOS · débat et mémoire', co('agentos')),
      s('Cerveau et modèles', 'ModelLab / THE Brain · routage local', co('modellab')),
      s('IA gratuites', 'AI Gateway · local et cloud consenti', co('aigateway')),
      s('Assistant vocal studio', 'VoiceAssistant · commandes', co('voiceassistant')),
      s('Bandmates agents', 'AIBandmates · contre-chant', co('aibandmates')),
    ] },
    { label: 'Idées', surfaces: [
      s('Capturer une idée', 'IdeaCatcher · idées brutes', co('ideacatcher')),
      s('Notes liées', 'MindCrew · second cerveau', co('mindcrew')),
      s('Versions et snapshots', 'TimeCapsule · revenir en arrière', co('timecapsule')),
      s('Retours collab', 'CollabRoom · retours async', co('collabroom')),
      s('Collaboration à distance', 'RealtimeCollab · async (partiel)', co('realtimecollab')),
    ] },
  ] },
  { id: 'studio', label: 'Studio', sub: 'Composer, mixer, jouer', icon: '▦', groups: [
    { label: 'Composer', surfaces: [
      s('Séquenceur', 'Steps et groove', bc('sequencer')),
      s('Piano roll', 'Notes et accords', bc('pianoroll')),
      s('Pads', 'Jouer au doigt', bc('pads')),
      s('Sampler', 'Découper et rejouer un son', bc('sampler')),
      s('Morceau', 'Sections et arrangement', bc('song')),
    ] },
    { label: 'Instruments des agents', surfaces: [
      s('Batterie', 'DrumLab · Kicko programme le projet', co('drumlab')),
      s('Basse', 'BassLab · Subby écrit la basse du projet', co('basslab')),
      s('Mélodie', 'MelodyLab · Mélo compose sur tes accords', co('melodylab')),
      s('Accords', 'ChordForge · Harmo écrit grille et voicings', co('chordforge')),
      s('Arrangement', 'ArrangementMap · sections et énergie', co('arrangementmap')),
      s('Groove et swing', 'GrooveDNA · swing', co('groovedna')),
    ] },
    { label: 'Mix et finition', surfaces: [
      s('Mixeur', 'Mixeur BeatCrew · niveaux et effets', bc('mixer')),
      s('Contrôle du mix', 'MixCheck · analyse du projet et du rendu', co('mixcheck')),
      s('Santé auditive', 'Dose et pauses', co('hearingguard', 'panneau-sante'), 'oreilles'),
      s('Oreille', 'EarLab · entraînement auditif', co('earlab')),
      s('Signature sonore', 'SignatureLab · calculée depuis ton projet (partiel)', co('signaturelab')),
      s('Caractère vinyle', 'VinylLab · DSP vinyle', co('vinyllab')),
      s('Écoutes simulées', 'ListeningWorlds · simulations', co('listeningworlds')),
    ] },
    { label: 'Versions et live', surfaces: [
      s('Versions et Live', 'A/B aveugle, signature, stems, remix, performance', bc('versions')),
      s('A/B aveugle + série', 'Duel puis série', bc('versions', 'ab-aveugle'), 'rounds'),
      s('Pads live et scènes', 'LivePad · scènes, prise quantifiée', co('livepad'), 'pads scenes performance'),
      s('Jam avec les agents', 'JamRoom · improvisation', co('jamroom'), 'jam improvisation'),
      s('Duel de versions', 'VersionBattle · A/B de versions', co('versionbattle')),
      s('Mode live', 'LiveMode · setlist verrouillée', co('livemode')),
    ] },
    { label: 'Outils', surfaces: [
      s('Outils MIDI', 'MIDIForge · patterns MIDI', co('midiforge')),
      s('Transitions', 'TransitionLab · risers et impacts', co('transitionlab')),
      s('Textures et drones', 'TextureLab · grains', co('texturelab')),
      s('Référence de structure', 'ReferenceDNA · structure', co('referencedna')),
    ] },
  ] },
  { id: 'bibliotheque', label: 'Bibliothèque', sub: 'Sons, voix, effets, ressources', icon: '▤', groups: [
    { label: 'Sons', surfaces: [
      s('Samples', 'SampleVault · ta banque de sons', co('samplevault')),
      s('Découper un sample', 'SampleChopLab · slices, timestretch, pitch', co('samplechoplab')),
      s('Recherche de sons', 'SmartSearch · recherche locale', co('smartsearch')),
      s('Presets', 'PatchVault · réglages de synthé', co('patchvault')),
      s('Pistes séparées', 'StemVault · stems et versions', co('stemvault')),
      s('Enregistrer le monde', 'FieldRecorder · micro local', co('fieldrecorder')),
      s('Réparer un son', 'RepairLab · normalisation', co('repairlab')),
      s('Archive long terme', 'LegacyVault · archive', co('legacyvault')),
    ] },
    { label: 'Voix et effets', surfaces: [
      s('Voix et tags', 'Voice Sample Lab · voix originales', uni('voice-lab')),
      s('Effets internes', 'Plugins internes · suite maison', uni('plugin-suite')),
      s('Registre de plugins', 'PluginVault · licences', co('pluginvault')),
    ] },
    { label: 'Goûts et ressources', surfaces: [
      s('Ton goût Spotify', 'TasteBridge · métadonnées autorisées', co('tastebridge')),
      s('Ressources gratuites', 'Resource Hunter · licences claires', co('resourcehunter')),
      s('Styles du monde', 'GenreAtlas · atlas des genres', co('genreatlas')),
    ] },
  ] },
  { id: 'plus', label: 'Plus', sub: 'Sortir, appareils, réglages', icon: '⋯', groups: [
    { label: 'Sortir', surfaces: [
      s('Préparer une sortie', 'ReleaseDeck · checklist de sortie', co('releasedeck')),
      s('Sortie pro', 'Livraison', co('releasedeck', 'panneau-sortie-pro'), 'distributeur'),
      s('Boutique de beats', 'BeatStore · catalogue et licences', co('beatstore')),
      s('Droits et licences', 'RightsLedger · splits et clearance', co('rightsledger')),
      s('Originalité', 'Originality Guard · similarité locale (partiel)', co('originalityguard')),
      s('Clip promo', 'PromoClipLab · clip du morceau', co('promocliplab'), 'promo clip video vertical'),
      s('Visuels du morceau', 'VisualLab · canvas et WebM', co('visuallab'), 'visuel pochette animee'),
      s('Pochette', 'CoverForge · pochettes canvas', co('coverforge')),
      s('Métadonnées de sortie', 'MetadataForge · métadonnées', co('metadataforge')),
      s('Sync licensing', 'SyncLicensing · pitch local', co('synclicensing')),
      s('Carrière producteur', 'CareerOS · compteurs', co('careeros')),
      s('Audience', 'AudienceLab · stats CSV', co('audiencelab')),
    ] },
    { label: 'Appareils et modèles', surfaces: [
      s('Studio autonome', 'Studio OS BeatCrew · runtime et cluster', bc('studio')),
      s('Modèles audio', 'Modèles locaux sur l’appareil', co('audiomodels')),
      s('Rendu partagé', 'Rendu distribué · local, cluster si appairé (partiel)', co('distributedrender')),
      s('Synchro et pont', 'SyncBridge · fichiers et sauvegarde', co('syncbridge')),
      s('Relais collab chiffré', 'Xiaomi ↔ PC, invités', co('syncbridge', 'panneau-relais'), 'xiaomi'),
      s('Synchro LAN', 'LanSync · deep links', co('lansync')),
      s('Pont DAW', 'DAWBridge · packs et guides', co('dawbridge')),
      s('Contrôleurs MIDI', 'MidiControl · Web MIDI si disponible', co('midicontrol')),
      s('Automations', 'AutomationStudio · règles', co('automationstudio')),
      s('SDK modules', 'SDK · validation de manifeste', co('sdk')),
      s('Contrôle Xiaomi', 'XiaomiControl · pads locaux', co('xiaomicontrol')),
      s('Contrôleurs sur mesure', 'ControllerLab · MIDI Learn', co('controllerlab')),
      s('Open source', 'OpenCrew · manifeste', co('opencrew')),
    ] },
    { label: 'Réglages et sauvegardes', surfaces: [
      s('Réglages de l’app', 'Réglages BeatCrew · audio et clés', bc('settings')),
      s('Téléchargements automatiques', 'Zéro geste', bc('settings', 'panneau-telechargements'), 'packs wifi'),
      s('Sauvegardes', 'BackupMesh · copies chiffrées', co('backupmesh')),
      s('Sauvegarde totale chiffrée', 'Historique + samples + workspace, un fichier AES-GCM', co('syncbridge', 'panneau-sauvegarde-totale')),
      s('Sauvegarde scellée', 'Code de secours', co('syncbridge', 'panneau-scellee')),
      s('Appareil et diagnostics', 'Natif / diagnostics · Android et Windows', co('nativehub')),
    ] },
  ] },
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
  for (const s of workspace.samples) {
    push({ label: s.name, detail: `Sample · ${s.type}${s.bpm ? ` · ${Math.round(s.bpm)} BPM` : ''}`, surface: co('samplevault'), focusId: s.id },
      `${s.type} ${s.tags.join(' ')} ${s.musicalKey ?? ''} sample`);
  }
  for (const i of workspace.ideas) {
    push({ label: i.title, detail: `Idée · ${i.status}${i.mood ? ` · ${i.mood}` : ''}`, surface: co('ideacatcher'), focusId: i.id },
      `${i.description} ${i.mood} ${i.chords} ${i.musicalKey} ${i.status} idee`);
  }
  for (const n of workspace.notes) {
    push({ label: n.title, detail: 'Note MindCrew', surface: co('mindcrew'), focusId: n.id },
      `${n.body} ${n.tags.join(' ')} note`);
  }
  for (const r of workspace.releases) {
    push({ label: r.title, detail: `Release · ${r.status}`, surface: co('releasedeck'), focusId: r.id },
      `${r.artist} ${r.status} release`);
  }
  for (const t of project.tracks) {
    push({ label: t.name, detail: `Piste BeatCrew · ${project.name}`, surface: bc('sequencer'), trackId: t.id },
      `piste ${project.name}`);
  }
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
