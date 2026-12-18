// Discussion crew : routage intention, résumé factuel, repli honnête
// sans modèle (jamais de fausse réponse simulée).
import { describe, expect, it } from 'vitest';
import { newProject, newSection } from '../src/core/project';
import {
  crewChatIntent, fallbackCrewReply, isDegenerateText, projectSummary, replyContradictsFacts,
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
    expect(reply).toContain('Réponse du modèle écartée');
    expect(reply).toContain('plutôt qu’affichée');
    expect(reply).toContain('Orage des bas-fonds');
    expect(isDegenerateText(reply)).toBe(false);
  });
});

describe('ancrage Qwen', () => {
  it('BPM inventé contredisant les faits = écarté ; BPM conforme = gardé', () => {
    const facts = '« Orage » · trap · 134 BPM · tonalité Ré mineur';
    expect(replyContradictsFacts('Ton morceau à 92 BPM respire bien.', facts)).toBe(true);
    expect(replyContradictsFacts('Ton morceau à 134 BPM respire bien.', facts)).toBe(false);
    expect(replyContradictsFacts('Belle tension sur les sections.', facts)).toBe(false);
  });
  it('résumé : énergie/complexité/structure et point faible mesuré', () => {
    const project = newProject('Test');
    project.crew = {
      energy: 0.35, complexity: 0.8, seed: 1, structure: 'loop',
      review: { groove: 88, melodie: 61 },
    };
    const summary = projectSummary(project);
    expect(summary).toContain('énergie 35 %, complexité 80 %, structure boucle');
    expect(summary).toContain('point faible mesuré : melodie 61/100');
    const reply = fallbackCrewReply('opinion', project, 'Qwen absent');
    expect(reply).toContain('refais la mélodie');
  });
});

describe('ancrage Qwen suite : chiffres tracés, fausse action, verdict inventé', () => {
  const facts = '« Orage » · 134 BPM · énergie 35 %, complexité 80 % · 9 pistes · 6 sections · durée 2:41 · scores : groove 88/100';
  it('chiffres conformes gardés, chiffres inventés écartés', () => {
    expect(replyContradictsFacts('Énergie 35 %, groove 88/100, 9 pistes : ça tient.', facts)).toBe(false);
    expect(replyContradictsFacts('Énergie 72 %, ça pousse fort.', facts)).toBe(true);
    expect(replyContradictsFacts('Groove 97/100, excellent.', facts)).toBe(true);
    expect(replyContradictsFacts('Tes 14 pistes respirent.', facts)).toBe(true);
    expect(replyContradictsFacts('En 3:58, la tension monte.', facts)).toBe(true);
    expect(replyContradictsFacts('Belle tension, aucun chiffre.', facts)).toBe(false);
  });
  it('fausse action, paroles et verdict inventé écartés', () => {
    expect(replyContradictsFacts("J'ai modifié le mix pour toi.", facts)).toBe(true);
    expect(replyContradictsFacts('Voici des paroles pour le refrain.', facts)).toBe(true);
    expect(replyContradictsFacts("Tu l'as gardé, donc on continue dans ce sens.", facts)).toBe(true);
    expect(replyContradictsFacts("Tu l'as gardé, on continue.",
      `${facts} · verdict de Lorenzo : gardé`)).toBe(false);
  });
});

describe('ancrage Qwen suite 3 : lettres, décimales, conversions, polarité', () => {
  const facts = '« Orage » · 134 BPM · énergie 35 % · 9 pistes · 6 sections · durée 2:41 · groove 88/100';
  it('chiffres en lettres et décimales tracés comme les digits', () => {
    expect(replyContradictsFacts('Neuf pistes, six sections.', facts)).toBe(false);
    expect(replyContradictsFacts('Quatorze pistes, ça respire.', facts)).toBe(true);
    expect(replyContradictsFacts('À cent trente-quatre BPM.', facts)).toBe(false);
    expect(replyContradictsFacts('À quatre-vingt-douze BPM.', facts)).toBe(true);
    expect(replyContradictsFacts('À 92,5 BPM.', facts)).toBe(true);
    expect(replyContradictsFacts('Énergie 0,35, groove 8,8/10.', facts)).toBe(false);
    expect(replyContradictsFacts('Énergie 0,72, groove 97 sur 100.', facts)).toBe(true);
    expect(replyContradictsFacts('Durée 161 secondes.', facts)).toBe(false);
    expect(replyContradictsFacts('Durée 4 minutes.', facts)).toBe(true);
  });
  it('verdict inversé, fausse action passive/promesse, couplet écartés', () => {
    expect(replyContradictsFacts("Tu l'as jeté, on repart.",
      `${facts} · verdict de Lorenzo : gardé`)).toBe(true);
    expect(replyContradictsFacts('Tu détestes ce morceau.', facts)).toBe(true);
    expect(replyContradictsFacts('Le mix a été modifié.', facts)).toBe(true);
    expect(replyContradictsFacts('Je vais modifier le mix.', facts)).toBe(true);
    expect(replyContradictsFacts('Je te propose un couplet.', facts)).toBe(true);
    expect(replyContradictsFacts('Tu peux demander « plus simple » aux agents.', facts)).toBe(false);
  });
});
