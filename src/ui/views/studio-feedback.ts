// Contributions réelles pour le feedback attribué de StudioOS (vague 2).
//
// Avant : un cycle terminé donnait un « liked » à chaque agent de
// mission (l'équipe se notait elle-même) et « J'aime » créditait
// producer+critic en dur. Maintenant :
// - cycle terminé = source 'mission-completed' (compte la mission,
//   aucun vote), eventId unique par entrée de journal ;
// - vote utilisateur = réparti selon ce qui existe vraiment dans le
//   projet (notes par rôle de piste, direction/critique enregistrées,
//   plugins branchés, sections) et les missions réellement terminées
//   au journal. Aucune contribution inventée : si rien n'est
//   attribuable, la liste est vide et l'UI le dit.

import type { AgentId } from '../../agents/types';
import type { Project, TrackRole } from '../../core/types';
import type { AutonomousJournalEntry, AutonomousMission } from '../../integration/autonomous';

export interface Contribution { agent: AgentId; share: number; why: string }

const ROLE_AGENT: Record<TrackRole, AgentId> = {
  kick: 'drums', snare: 'drums', clap: 'drums', hat: 'drums', openhat: 'drums',
  perc: 'drums', cymbal: 'drums', fx: 'sound', bass: 'bass', chords: 'harmony',
  melody: 'melody', counter: 'melody', pad: 'harmony', arp: 'melody',
  sample: 'digger', chops: 'digger', voice: 'sound', audio: 'sound',
};

/**
 * Qui a réellement contribué au projet ouvert, avec parts relatives.
 * Notes écrites = signal principal ; piste sans note = présence faible ;
 * direction artistique / critique seulement si enregistrées dans le
 * projet (crew.vision / crew.review), jamais supposées.
 */
export function projectContributions(project: Project): Contribution[] {
  const shares = new Map<AgentId, { share: number; why: string[] }>();
  const add = (agent: AgentId, share: number, why: string) => {
    if (!(share > 0)) return;
    const cur = shares.get(agent) ?? { share: 0, why: [] };
    cur.share += share;
    if (!cur.why.includes(why)) cur.why.push(why);
    shares.set(agent, cur);
  };

  const notesByTrack = new Map<string, number>();
  for (const pattern of project.patterns) {
    for (const [trackId, notes] of Object.entries(pattern.notes)) {
      notesByTrack.set(trackId, (notesByTrack.get(trackId) ?? 0) + notes.length);
    }
  }
  for (const track of project.tracks) {
    const notes = notesByTrack.get(track.id) ?? 0;
    const agent = ROLE_AGENT[track.role] ?? 'producer';
    if (notes > 0) add(agent, Math.sqrt(notes), `${notes} note(s) sur « ${track.name} »`);
    else add(agent, 0.2, `piste « ${track.name} » sans note`);
    if (track.plugins?.some((p) => !p.bypass)) add('mix', 0.3, `plugins branchés sur « ${track.name} »`);
  }
  if (project.sections.length > 1) add('arranger', 0.5, `${project.sections.length} sections arrangées`);
  if (project.masterPlugins?.some((p) => !p.bypass)) add('master', 0.5, 'chaîne mastering branchée');
  if (project.crew?.vision) add('director', 0.8, 'direction artistique enregistrée');
  if (project.crew?.review) add('critic', 0.4, 'critique d’écoute enregistrée');
  if (project.crew) add('producer', 0.5, 'production encadrée par l’équipe');

  return [...shares.entries()]
    .map(([agent, v]) => ({ agent, share: Math.round(v.share * 1000) / 1000, why: v.why.join(' ; ') }))
    .sort((a, b) => b.share - a.share);
}

/** Missions réellement terminées au journal (jamais les bloquées). */
export function journalContributions(journal: AutonomousJournalEntry[]): Contribution[] {
  const counts = new Map<AgentId, number>();
  for (const entry of journal) {
    if (entry.outcome !== 'done') continue;
    counts.set(entry.agent, (counts.get(entry.agent) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([agent, n]) => ({ agent, share: n, why: `${n} mission(s) terminée(s) au journal` }))
    .sort((a, b) => b.share - a.share);
}

/** Fusion projet + journal pour un vote utilisateur (journal pondéré ×1). */
export function userFeedbackContributions(
  project: Project,
  journal: AutonomousJournalEntry[],
): Contribution[] {
  const merged = new Map<AgentId, { share: number; why: string[] }>();
  for (const c of [...projectContributions(project), ...journalContributions(journal)]) {
    const cur = merged.get(c.agent) ?? { share: 0, why: [] };
    cur.share += c.share;
    cur.why.push(c.why);
    merged.set(c.agent, cur);
  }
  return [...merged.entries()]
    .map(([agent, v]) => ({ agent, share: Math.round(v.share * 1000) / 1000, why: v.why.join(' ; ') }))
    .sort((a, b) => b.share - a.share);
}

/** eventId stable d'un vote sur cette version précise du projet. */
export function userFeedbackEventId(project: Project): string {
  return `beat:${project.id}:${project.updatedAt}`;
}

/**
 * Événements 'mission-completed' d'un cycle : un par mission terminée,
 * eventId tiré de l'entrée de journal réelle (id + horodatage) pour
 * dédupliquer un rejeu sans bloquer le même titre au cycle suivant.
 */
export function missionCompletedEvents(
  completed: AutonomousMission[],
  journal: AutonomousJournalEntry[],
): Array<{ eventId: string; contributions: Contribution[] }> {
  return completed.map((mission) => {
    const entry = journal.find((j) => j.agent === mission.agent && j.mission === mission.title && j.outcome === 'done');
    return {
      eventId: entry ? `mission:${entry.id}:${entry.at}` : `mission:${mission.id}:${mission.title}`,
      contributions: [{ agent: mission.agent, share: 1, why: `mission « ${mission.title} » terminée` }],
    };
  });
}
