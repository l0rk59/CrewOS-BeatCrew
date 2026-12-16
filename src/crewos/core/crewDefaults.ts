// Défauts intelligents de la crew — inversion de la charge.
//
// Lorenzo : « c'est à moi de tout faire, tout dire, tout paramétrer alors
// que c'est pas le but ». Pour chaque module, les agents décident seuls
// (goût appris, idées en cours, rotation musique du monde) et proposent un
// élément déjà paramétré : Lorenzo ne fait que garder (1 tap), demander une
// autre proposition, jeter, ou personnaliser s'il le souhaite. Aucune
// publication/vente/dépense/suppression/partage n'est jamais proposé en
// automatique : les propositions sont des brouillons locaux.

import type { ModuleDef } from './modules';
import { crewLabel } from '../../crew-roster';
import type { WorkspaceState } from './types';

export interface CrewProposal {
  title: string;
  notes: string;
  tags: string[];
  data: Record<string, unknown>;
  /** pourquoi la crew propose ça (affiché tel quel) */
  rationale: string;
  /** agent responsable, en français simple */
  agentLabel: string;
}

const WORLD_ROTATION = [
  { style: 'afrobeats solaire', bpm: 104, key: 'Fa majeur', mood: 'joyeux' },
  { style: 'amapiano profond', bpm: 112, key: 'Ré mineur', mood: 'planant' },
  { style: 'maqâm bayati / darbuka', bpm: 96, key: 'Ré bayati', mood: 'contemplatif' },
  { style: 'raga du soir / tala', bpm: 84, key: 'Sa–Pa drone', mood: 'méditatif' },
  { style: 'flamenco / palmas', bpm: 100, key: 'Mi phrygien', mood: 'intense' },
  { style: 'dembow / reggaeton', bpm: 94, key: 'Sol mineur', mood: 'énergique' },
  { style: 'jazz modal / contrebasse', bpm: 92, key: 'Ré dorien', mood: 'nocturne' },
  { style: 'boom bap mélancolique', bpm: 90, key: 'Do mineur', mood: 'mélancolique' },
] as const;


/** Idée la plus avancée du workspace, pour ancrer les propositions. */
function focusIdea(state: WorkspaceState) {
  return [...state.ideas]
    .filter((i) => i.status !== 'abandonnée')
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
}

function tasteTags(state: WorkspaceState): string[] {
  return Object.entries(state.learning?.taste ?? {})
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k]) => k);
}

/**
 * Proposition déjà paramétrée pour un module. `seed` permet « Autre
 * proposition » sans hasard invisible : même seed = même proposition.
 */
export function crewProposalForModule(
  def: ModuleDef,
  state: WorkspaceState,
  seed = 0,
  now = Date.now(),
): CrewProposal {
  const day = Math.floor(now / 86400000);
  const world = WORLD_ROTATION[(day + seed) % WORLD_ROTATION.length]!;
  const idea = focusIdea(state);
  const anchor = idea ? `« ${idea.title} »` : 'ton prochain morceau';
  const bpm = idea?.bpm ?? world.bpm;
  const tags = [...new Set([world.style.split(' ')[0]!, world.mood, ...tasteTags(state)])].slice(0, 5);
  const agentLabel = crewLabel(def.agentId);
  const base = {
    tags,
    agentLabel,
    rationale: idea
      ? `Ancré sur ton idée ${anchor}, style ${world.style} (${bpm} BPM) choisi par la crew selon ton goût et la rotation musique du monde.`
      : `Style ${world.style} (${bpm} BPM, ${world.key}) choisi par la crew selon ton goût et la rotation musique du monde. Rien à paramétrer : garde, jette ou demande autre chose.`,
  };
  // Données spécifiques au module (vague 5) : la proposition porte
  // l'action réelle de l'exécuteur et ses paramètres décidés, pas
  // seulement un style/bpm générique de famille.
  const specific: Record<string, Record<string, unknown>> = {
    drumlab: { action: 'generate-drums', executor: 'Kicko programme le kit du genre dans le pattern ouvert' },
    basslab: { action: 'generate-bass', executor: 'Subby suit kick et accords du projet' },
    melodylab: { action: 'generate-melody', executor: 'Mélo compose sur la grille du projet' },
    chordforge: { action: 'generate-chords', executor: 'Harmo écrit grille et voicings du projet' },
    arrangementmap: { action: 'apply-arrangement', executor: 'Archi pose les sections du genre, énergies mesurées' },
    mixcheck: { action: 'analyse-project-render', checks: ['LUFS rendu', 'true-peak', 'balance spectrale', 'basse/kick', 'pistes vides'] },
    rightsledger: { action: 'edit-splits', splits: [{ name: 'Lorenzo', role: 'auteur-compositeur / producteur', percent: 100 }] },
    hearingguard: { action: 'hearing-session', plan: 'minuteur réel + niveau déclaré, dose cumulée journalisée' },
    samplechoplab: { action: 'chop-audio', slices: 16, timestretch: 'WSOLA vers BPM du projet', pitchSemitones: 0, reverse: false },
    resourcehunter: { action: 'search-free-resources', sources: ['Openverse', 'Wikimedia Commons'], licences: ['CC0', 'CC-BY'], query: `${world.style} loop` },
    signaturelab: { action: 'signature-from-project' },
    originalityguard: { action: 'originality-local', scope: 'catalogue local uniquement' },
    aibandmates: { action: 'counter-melody', executor: 'contre-chant dans les silences de la mélodie' },
    listeningworlds: { action: 'listening-preview', approximation: true },
    audiencelab: { action: 'import-audience-csv' },
    careeros: { action: 'career-counters', scope: 'workspace local' },
    visuallab: { action: 'visual-from-sections' },
    distributedrender: { action: 'render-plan', mode: 'local, cluster seulement si appairé' },
    legacyvault: { action: 'legacy-archive', format: 'JSON ouvert sans secrets' },
    xiaomicontrol: { action: 'device-capabilities', scope: 'cet appareil' },
    controllerlab: { action: 'midi-learn', requires: 'Web MIDI' },
    opencrew: { action: 'module-manifest', scope: 'aucun envoi automatique' },
  };
  const data = {
    ...(specific[def.id] ?? { action: `module-${def.id}` }),
    crewProposal: true,
    decidedBy: agentLabel,
    style: world.style,
    bpm,
    key: world.key,
    mood: world.mood,
    focusIdea: idea?.title ?? null,
    guardrails: 'Brouillon local : aucune publication, vente, dépense, suppression ou partage sans ta validation.',
  };

  switch (def.family) {
    case 'Création':
      return {
        ...base, data,
        title: `${def.tagline} — ${world.style}`,
        notes: `Proposition prête : ${def.tagline.toLowerCase()} en ${world.style}, ${bpm} BPM, ${world.key}, ambiance ${world.mood}. La crew a tout paramétré ; garde-la pour l’envoyer dans BeatCrew, ou demande une autre direction.`,
      };
    case 'Capture':
      return {
        ...base, data,
        title: `Capture ${world.style} — ${anchor}`,
        notes: `La crew a préparé la capture/découpe pour ${anchor} (${bpm} BPM, ${world.key}). Sources libres de droits uniquement, provenance et licence vérifiées avant tout import.`,
      };
    case 'Finition':
      return {
        ...base, data,
        title: `Finition auto — ${anchor}`,
        notes: `Contrôle préparé par la crew : niveaux, effets auto (reverb/delay/EQ), mastering/QC et comparaison A/B. Tes verrous manuels ne sont jamais écrasés.`,
      };
    case 'Business':
      return {
        ...base, data,
        title: `Brouillon ${def.tagline.toLowerCase()} — ${anchor}`,
        notes: `Brouillon déjà rempli par la crew (droits, métadonnées, checklist). Rien n’est publié, vendu ou partagé : tu valides chaque étape externe.`,
      };
    case 'Intelligence':
      return {
        ...base, data,
        title: `Mission crew — ${anchor}`,
        notes: `Mission déjà cadrée par les agents (objectif, budgets, garde-fous). Local d’abord, cloud gratuit seulement si configuré et consenti ; sans compte ni clé, tout continue en local.`,
      };
    case 'Performance':
      return {
        ...base, data,
        title: `Scène ${world.style} — ${bpm} BPM`,
        notes: `Scène/pads préparés par la crew pour jouer tout de suite (${world.style}, ${bpm} BPM). Personnalise seulement si tu veux.`,
      };
    case 'Collaboration':
      return {
        ...base, data,
        title: `Retours préparés — ${anchor}`,
        notes: `La crew a préparé le résumé et les demandes de retour. Aucun envoi ni partage sans ta validation explicite.`,
      };
    case 'Interop':
      return {
        ...base, data,
        title: `Pack DAW prêt — ${anchor}`,
        notes: `Export préparé par la crew (stems, MIDI, tempo map ${bpm} BPM, ${world.key}). Tu choisis seulement le moment de l’exporter.`,
      };
    default: // Système
      return {
        ...base, data,
        title: `${def.tagline} — réglé par la crew`,
        notes: `Réglages choisis par les agents avec des défauts sûrs (local, budgets bornés, sauvegarde avant action). Zéro configuration requise ; personnalise seulement si tu veux.`,
      };
  }
}

/** Idée complète proposée par la crew (IdeaCatcher zéro-geste). */
export function crewIdeaProposal(state: WorkspaceState, seed = 0, now = Date.now()) {
  const day = Math.floor(now / 86400000);
  const world = WORLD_ROTATION[(day + seed) % WORLD_ROTATION.length]!;
  const tags = tasteTags(state);
  return {
    title: `Idée crew — ${world.style}`,
    description: `Proposée par la crew : ${world.style}, ${world.bpm} BPM, ${world.key}, ambiance ${world.mood}${tags.length ? `, dans ton goût (${tags.join(', ')})` : ''}. Garde-la, envoie-la aux agents ou jette-la.`,
    bpm: world.bpm,
    musicalKey: world.key,
    mood: world.mood,
  };
}
