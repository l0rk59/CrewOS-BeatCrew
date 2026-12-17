// Discussion crew : routage intention, résumé factuel, repli honnête
// sans modèle (jamais de fausse réponse simulée).
import { describe, expect, it } from 'vitest';
import { newProject, newSection } from '../src/core/project';
import {
  crewChatIntent, fallbackCrewReply, projectSummary,
} from '../src/integration/crew-chat';

describe('intention discussion crew', () => {
  it('création et changement = action agents', () => {
    expect(crewChatIntent('Crée un afrobeat joyeux')).toBe('create');
    expect(crewChatIntent('fais-moi un beat drill sombre')).toBe('create');
    expect(crewChatIntent('plus sombre, refais la batterie avec plus de rolls')).toBe('change');
    expect(crewChatIntent('passe à 150 bpm')).toBe('change');
  });
  it('avis et discussion = pas d’action silencieuse', () => {
    expect(crewChatIntent('que penses-tu du morceau ?')).toBe('opinion');
    expect(crewChatIntent('donne-moi ton avis sur le mix')).toBe('opinion');
    expect(crewChatIntent('salut la crew')).toBe('chat');
  });
});

describe('résumé et repli honnête', () => {
  const project = newProject('Orage des bas-fonds');
  project.bpm = 134;
  project.genre = 'trap';
  project.mood = 'sombre';
  project.patterns[0]!.length = 128;
  project.sections = Array.from({ length: 8 }, (_, i) =>
    newSection(`Section ${i + 1}`, project.patterns[0]!.id, 14));

  it('résumé = données réelles, durée réelle 3:21', () => {
    const summary = projectSummary(project);
    expect(summary).toContain('Orage des bas-fonds');
    expect(summary).toContain('134 BPM');
    expect(summary).toContain('durée 3:21');
    expect(summary).toContain('8 sections');
  });

  it('sans modèle : dit comme tel, faits seulement', () => {
    const reply = fallbackCrewReply('opinion', project, 'Qwen ⏳ pas encore là');
    expect(reply).toContain('pas de faux avis simulé');
    expect(reply).toContain('durée 3:21');
    expect(reply).toContain('Qwen');
  });
});
