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
  return OPINION.test(t) && !CREATE.test(t) ? 'opinion'
    : CREATE.test(t) ? 'create' : CHANGE.test(t) ? 'change' : 'chat';
}

/** Garde anti-boucle (copie feuille de localai/degenerate.ts, voir
 *  là-bas pourquoi : budget bundle). Phrase répétée ≥ 3 fois =
 *  4-gramme répété ≥ 3 fois ; ratio de mots uniques < 0,38 sur
 *  ≥ 40 mots = vocabulaire effondré. < 16 mots : rien à juger. */
export function isDegenerateText(text: string): boolean {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length < 16) return false;
  const seen: Record<string, number> = {};
  const looped = words.slice(0, -3)
    .some((_, i) => {
      const gram = words.slice(i, i + 4).join();
      return (seen[gram] = (seen[gram] ?? 0) + 1) >= 3;
    });
  return looped || (words.length >= 40 && new Set(words).size / words.length < 0.38);
}

/**
 * Garde-fou d'affichage (capture 2026-12-17 : réponse dégénérée
 * « de entrée de entrée… » sur 25 lignes) : une boucle de répétition
 * ou un mur de texte devient un repli lisible, jamais un écran plein.
 */
export function sanitizeCrewReply(text: string): string {
  const clean = text.trim();
  if (!clean) return 'Réponse vide du modèle local — réessaie, ou demande une action (« crée… », « plus sombre »).';
  if (isDegenerateText(clean)) {
    return 'Réponse illisible du modèle local (répétitions) — je ne te l’affiche pas en mur de texte. Réessaie, ou demande une action : « crée un morceau », « plus sombre », « refais le mix ».';
  }
  return clean.length > 1600 ? `${clean.slice(0, 1600)}… (réponse tronquée)` : clean;
}

/** Résumé factuel du projet en cours (données réelles, pas d'invention). */
export function projectSummary(project: Project): string {
  const crew = project.crew;
  const sub = crew?.subgenre;
  const veto = crew?.veto;
  const names = (xs: Array<{ name: string }>, sep = ', ') => xs.map((x) => x.name).join(sep);
  const scores = crew?.review
    ? Object.entries(crew.review).sort((a, b) => b[1] - a[1]).slice(0, 6)
    : [];
  return [
    `« ${project.name} »`,
    project.genre && `genre ${project.genre}`,
    sub && `sous-genre ${sub.label} (${sub.family}, intensité ${Math.round(sub.intensity * 100)} %)`,
    project.mood && `ambiance ${project.mood}`,
    `${Math.round(project.bpm)} BPM`,
    `tonalité ${keyLabel(project.key)}`,
    `${project.tracks.length} pistes (${names(project.tracks)})`,
    `${project.sections.length} sections (${names(project.sections, ' → ')})`,
    `durée ${formatClock(songDurationSeconds(project))}`,
    scores.length && `scores agents sur 100 : ${scores.map(([k, v]) => `${k} ${Math.round(v)}`).join(', ')}`,
    veto && (veto.active
      ? `veto critique actif : ${veto.reasons.join(' ; ')}`
      : veto.outcome !== 'none' && `verdict critique : ${veto.outcome}`),
  ].filter(Boolean).join(' · ');
}

/**
 * Repli honnête quand Qwen n'est pas encore sur l'appareil : faits
 * du projet + état du modèle, étiqueté règles locales.
 */
export function fallbackCrewReply(
  intent: CrewChatIntent,
  project: Project,
  modelStateLabel: string,
  /** true : Qwen présent mais sortie bouclée écartée par la garde. */
  degraded = false,
): string {
  const summary = projectSummary(project);
  if (degraded) {
    return `Qwen a bouclé : réponse écartée plutôt qu’affichée. Faits : ${summary}.`;
  }
  const head = `Modèle local pas encore là (${modelStateLabel})`;
  return intent === 'opinion'
    ? `${head} : pas de faux avis simulé. Faits : ${summary}. Un changement (« plus sombre ») sera appliqué pour de vrai par les agents.`
    : `${head}. Demande un morceau ou un changement (« plus sombre »), les 12 agents s’en occupent. Projet : ${summary}.`;
}
