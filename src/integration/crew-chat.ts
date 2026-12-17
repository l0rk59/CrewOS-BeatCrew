// Discussion avec la crew : routage honnête des messages.
//
// - Demande de création ou de changement → vraie action des agents
//   (askCrew : producteur déterministe / Claude / gateway selon les
//   réglages), jamais une réponse texte qui fait semblant.
// - Avis / discussion → petit modèle local Qwen quand il est sur
//   l'appareil, avec le résumé réel du projet en contexte.
// - Modèle absent → repli dit comme tel : résumé factuel du projet
//   par les règles locales, étiqueté « pas le modèle », plus l'état
//   du téléchargement automatique. Aucune fausse réponse simulée
//   présentée comme le modèle.

import { formatClock, songDurationSeconds } from '../core/project';
import { keyLabel } from '../core/theory';
import type { Project } from '../core/types';

export type CrewChatIntent = 'create' | 'change' | 'opinion' | 'chat';

export interface CrewChatMessage {
  role: 'user' | 'crew';
  text: string;
  /** provenance affichée : jamais ambiguë */
  source?: 'agents' | 'qwen-local' | 'regles-locales';
  at: number;
}

const CREATE = /\b(cr[ée]e|cr[ée]er|fais|fait|compose|produis|g[ée]n[èe]re|nouveau morceau|nouveau beat|un morceau|un beat|une prod)\b/i;
const CHANGE = /\b(plus|moins|enl[èe]ve|ajoute|retire|change|refais|remplace|passe [àa]|monte|baisse|ralentis|acc[ée]l[èe]re|sombre|lumineux|rolls|batterie|basse|m[ée]lodie|mix|master|reverb|delay|808|hats?|kick|snare|tempo|bpm|swing|tonalit[ée])\b/i;
const OPINION = /\b(avis|penses|pense|critique|juges|trouves|comment (tu|c'est)|qu'est-ce que tu|pourquoi|explique|conseil|sugg[èe]re|id[ée]e)\b/i;

/** Intention pure et testée. Le doute va à la discussion, pas à l'action. */
export function crewChatIntent(text: string): CrewChatIntent {
  const t = text.trim();
  if (!t) return 'chat';
  if (OPINION.test(t) && !CREATE.test(t)) return 'opinion';
  if (CREATE.test(t)) return 'create';
  if (CHANGE.test(t)) return 'change';
  return 'chat';
}

/** Résumé factuel du projet en cours (données réelles, pas d'invention). */
export function projectSummary(project: Project): string {
  const parts = [
    `« ${project.name} »`,
    project.genre ? `genre ${project.genre}` : null,
    project.mood ? `ambiance ${project.mood}` : null,
    `${Math.round(project.bpm)} BPM`,
    `tonalité ${keyLabel(project.key)}`,
    `swing ${project.swing} %`,
    `${project.tracks.length} pistes (${project.tracks.map((t) => t.name).join(', ')})`,
    `${project.sections.length} sections (${project.sections.map((s) => s.name).join(' → ')})`,
    `durée ${formatClock(songDurationSeconds(project))}`,
  ].filter(Boolean);
  return parts.join(' · ');
}

/**
 * Repli honnête quand Qwen n'est pas encore sur l'appareil : faits
 * du projet + état du modèle, étiqueté règles locales.
 */
export function fallbackCrewReply(
  intent: CrewChatIntent,
  project: Project,
  modelStateLabel: string,
): string {
  const summary = projectSummary(project);
  if (intent === 'opinion') {
    return `Le modèle local de discussion n’est pas encore là (${modelStateLabel}), donc pas de faux avis simulé. Voici les faits du morceau en cours : ${summary}. Demande-moi un changement (« plus sombre », « refais la batterie ») et les agents l’appliquent pour de vrai ; l’avis rédigé arrivera avec Qwen.`;
  }
  return `Le modèle local de discussion n’est pas encore là (${modelStateLabel}). Je peux quand même agir : demande un morceau (« crée un afrobeat joyeux ») ou un changement (« plus sombre », « passe à 150 bpm »), les 12 agents s’en occupent tout de suite. Projet en cours : ${summary}.`;
}
