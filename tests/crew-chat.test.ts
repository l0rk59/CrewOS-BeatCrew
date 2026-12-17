// Discussion crew : routage intention, résumé factuel, repli honnête
// sans modèle (jamais de fausse réponse simulée).
import { describe, expect, it } from 'vitest';
import { newProject, newSection } from '../src/core/project';
import {
  crewChatIntent, fallbackCrewReply, isDegenerateText, projectSummary,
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

describe('garde anti-boucle (bug terrain 2026-12-17)', () => {
  it('sortie bouclée type capture = dégénérée', () => {
    const loop = 'Le morceau est sombre et la batterie est lourde. '.repeat(8);
    expect(isDegenerateText(loop)).toBe(true);
    const tail = 'Ton beat a une vraie identité, le piano porte tout. '
      + 'la batterie tape fort sur le temps. '.repeat(5);
    expect(isDegenerateText(tail)).toBe(true);
    const collapsed = Array.from({ length: 60 }, (_, i) => ['sombre', 'lourd', 'beat', 'crew'][i % 4]).join(' ');
    expect(isDegenerateText(collapsed)).toBe(true);
  });

  it('sortie saine et réponse courte = conservées', () => {
    const healthy = 'Ton morceau tient bien : le piano sombre colle au BPM et les sections '
      + 'respirent avant le refrain. Le point faible, c’est la basse qui écrase un peu les hats '
      + 'sur les couplets. Je baisserais légèrement la 808 et je laisserais le swing faire le reste.';
    expect(isDegenerateText(healthy)).toBe(false);
    expect(isDegenerateText('Prêt, on y va.')).toBe(false);
    expect(isDegenerateText('')).toBe(false);
  });

  it('résumé enrichi : sous-genre, scores agents, verdict critique', () => {
    const project = newProject('Orage des bas-fonds');
    project.genre = 'rap';
    project.crew = {
      energy: 0.7, complexity: 0.5, seed: 1, structure: 'song',
      subgenre: {
        id: 'rap-drill', family: 'rap', label: 'Drill sombre',
        intensity: 0.8, locked: false, source: 'automatique', grammar: [],
      },
      review: { groove: 82, harmonie: 74 },
      veto: {
        active: true, reasons: ['basse trop présente'], maxIterations: 1,
        overridableBy: 'user', outcome: 'residual', scores: {}, at: 0,
      },
    };
    const summary = projectSummary(project);
    expect(summary).toContain('sous-genre Drill sombre (rap, intensité 80 %)');
    expect(summary).toContain('scores agents sur 100 : groove 82, harmonie 74');
    expect(summary).toContain('veto critique actif : basse trop présente');
  });

  it('repli après boucle : dit comme tel, faits seulement', () => {
    const project = newProject('Orage des bas-fonds');
    const reply = fallbackCrewReply('opinion', project, 'Qwen ✅', true);
    expect(reply).toContain('Qwen a bouclé');
    expect(reply).toContain('écartée plutôt qu’affichée');
    expect(reply).toContain('Orage des bas-fonds');
    expect(isDegenerateText(reply)).toBe(false);
  });
});
