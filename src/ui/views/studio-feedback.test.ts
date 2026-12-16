import { describe, expect, it } from 'vitest';
import { newProject } from '../../core/project';
import {
  journalContributions, missionCompletedEvents, projectContributions,
  userFeedbackContributions, userFeedbackEventId,
} from './studio-feedback';
import type { AutonomousJournalEntry, AutonomousMission } from '../../integration/autonomous';

const entry = (agent: AutonomousJournalEntry['agent'], outcome: AutonomousJournalEntry['outcome'], id = 'j1'): AutonomousJournalEntry => ({
  id, at: '2026-12-16T10:00:00.000Z', agent, mission: 'Refaire la batterie', reason: 'r', outcome, detail: 'd',
});

describe('studio-feedback', () => {
  it('contributions projet : notes par rôle, rien d’inventé sans crew', () => {
    const project = newProject('Test');
    const drum = project.tracks.find((t) => t.role === 'kick') ?? project.tracks[0]!;
    project.patterns[0]!.notes[drum.id] = Array.from({ length: 16 }, (_, i) => ({
      step: i, len: 1, pitch: 60, vel: 0.8,
    }));
    const contributions = projectContributions(project);
    expect(contributions[0]?.agent).toBe('drums');
    expect(contributions.some((c) => c.agent === 'critic')).toBe(false);
    expect(contributions.some((c) => c.agent === 'director')).toBe(false);
  });

  it('journal : seules les missions terminées comptent', () => {
    const contributions = journalContributions([
      entry('drums', 'done'), entry('drums', 'done', 'j2'), entry('bass', 'blocked', 'j3'),
    ]);
    expect(contributions).toEqual([{ agent: 'drums', share: 2, why: '2 mission(s) terminée(s) au journal' }]);
  });

  it('vote utilisateur : fusion projet+journal, eventId par version', () => {
    const project = newProject('Test');
    const merged = userFeedbackContributions(project, [entry('mix', 'done')]);
    expect(merged.some((c) => c.agent === 'mix')).toBe(true);
    expect(userFeedbackEventId(project)).toBe(`beat:${project.id}:${project.updatedAt}`);
    expect(userFeedbackEventId({ ...project, updatedAt: project.updatedAt + 1 }))
      .not.toBe(userFeedbackEventId(project));
  });

  it('mission terminée : eventId de journal, agent réel de la mission', () => {
    const mission = {
      id: 'drums-refaire', agent: 'drums', title: 'Refaire la batterie', reason: 'r',
      instruction: 'i', priority: 1, iterations: 1, aiCalls: 0, action: 'create', needsApproval: false,
    } as AutonomousMission;
    const events = missionCompletedEvents([mission], [entry('drums', 'done', 'drums-refaire-1')]);
    expect(events[0]?.eventId).toBe('mission:drums-refaire-1:2026-12-16T10:00:00.000Z');
    expect(events[0]?.contributions[0]?.agent).toBe('drums');
  });
});
