// Inf19 lot cerveau « vrais verdicts » — ruptures nouvelles sondées
// en adverse au harnais planté (avant 14/68, après 68/68) et corrigées
// à la cause : « pas mal » positif, formes nues (fan, à fond, trop),
// conserve pas/plus, j'adore pas, rétractations mais/ah non, duel
// version une/deux, rétractations mémoire (plus trop, plus fan,
// supporte plus), retiens/note que, liste dans phrase composée,
// accents exclusions, retouche pas d'/jamais de/arrête, garde Qwen
// (passif nié le morceau, version/prod féminine, titre nu, verdict
// sans deux-points, comptes le jeter, ne l'aime pas, plaît/aimes/
// gardes plus, mis à la poubelle, fausse action féminine, BPM sans
// séparateur, exclusion deux-points, levée redeviennent possibles,
// profil inventé sous verdict jeté), nom d'album fractionnaire.
// Tous les verdicts ici sont SIMULÉS et étiquetés tests : aucun
// verdict de Lorenzo n'est inventé, aucun « QI » présenté comme un fait.
import { describe, expect, it } from 'vitest';
import { correctionLeans } from '../src/agents/taste';
import { anticipationBrief } from '../src/integration/brain-anticipation';
import {
  applyMemoryCorrection, emptyBrainMemory, parseMemoryCommands,
} from '../src/integration/brain-memory';
import {
  crewChatIntent, replyContradictsFacts, splitVerbalVerdict,
  verbalBlindChoice,
} from '../src/integration/crew-chat';
import type { Project } from '../src/core/types';

const NOW = 1766000000000;

describe('inf19 verdict oral : pas mal positif, formes nues, conserve', () => {
  it('gardé dit autrement reconnu, ambigu toujours discussion', () => {
    for (const s of [
      'je kiffe pas mal ça', "j'aime pas mal ce morceau",
      'ça me plaît pas mal', "j'adore grave ce morceau",
      'je le garde à fond', 'je le garde trop', 'je suis fan',
      'je compte le garder', "j'aime bien ce morceau",
    ]) expect(crewChatIntent(s), s).toBe('verdict-kept');
    for (const s of [
      'je le jette à la poubelle', 'mets-le à la poubelle',
      'je le conserve pas', 'je conserve plus ça',
      'je vais pas le garder', "je l'adore pas", "j'adore pas ça",
      'je suis pas fan', 'je compte le jeter',
    ]) expect(crewChatIntent(s), s).toBe('verdict-discarded');
    // Ambigu/profil : discussion, aucun verdict inventé.
    for (const s of ['pas mal', "c'est pas mal",
      'je le garde pas mal en tête', 'je suis fan des cloches']) {
      expect(crewChatIntent(s), s).toBe('chat');
    }
  });

  it('rétractation mais/ah non, duel version une/deux', () => {
    expect(splitVerbalVerdict('je le garde mais non'))
      .toEqual({ liked: false, action: null });
    expect(splitVerbalVerdict('je le garde, ah non'))
      .toEqual({ liked: false, action: null });
    expect(splitVerbalVerdict('plus sombre mais non')).toBeNull();
    expect(verbalBlindChoice('la version deux')).toBe(1);
    expect(verbalBlindChoice('je choisis la version une')).toBe(0);
  });
});

describe('inf19 commandes mémoire : rétractations, liste composée, accents', () => {
  it('plus trop/plus fan/supporte plus, retiens/note, oublie tout stp', () => {
    expect(parseMemoryCommands("j'aime plus trop les cloches"))
      .toEqual([{ op: 'unprefer', label: 'cloches' }]);
    expect(parseMemoryCommands('je suis plus fan des cloches'))
      .toEqual([{ op: 'unprefer', label: 'cloches' }]);
    expect(parseMemoryCommands('je supporte plus les cloches'))
      .toEqual([{ op: 'prefer', label: 'cloches', polarity: -1 }]);
    expect(parseMemoryCommands("retiens que j'aime les cloches"))
      .toEqual([{ op: 'prefer', label: 'cloches', polarity: 1 }]);
    expect(parseMemoryCommands('note que je déteste les cloches'))
      .toEqual([{ op: 'prefer', label: 'cloches', polarity: -1 }]);
    expect(parseMemoryCommands("oublie tout, s'il te plaît"))
      .toEqual([{ op: 'forget-all' }]);
    expect(parseMemoryCommands('oublie tout le reste')).toEqual([]);
  });

  it('liste dans une phrase composée : chaque étiquette apprise', () => {
    expect(parseMemoryCommands(
      "j'aime le calme et les cloches mais je déteste les violons"))
      .toEqual([
        { op: 'prefer', label: 'calme', polarity: 1 },
        { op: 'prefer', label: 'cloches', polarity: 1 },
        { op: 'prefer', label: 'violons', polarity: -1 },
      ]);
  });

  it('exclusion doublon/levée insensibles aux accents', () => {
    let memory = applyMemoryCorrection(emptyBrainMemory(),
      { op: 'exclude', label: 'cloches' }, NOW).state;
    memory = applyMemoryCorrection(memory,
      { op: 'exclude', label: 'Clôches' }, NOW + 1).state;
    expect(memory.exclusions).toHaveLength(1);
    memory = applyMemoryCorrection(memory,
      { op: 'unexclude', label: 'clôches' }, NOW + 2).state;
    expect(memory.exclusions).toEqual([]);
  });
});

describe('inf19 retouche : pas d’, jamais de, arrête/évite de mettre', () => {
  it('directions apprises, refus toujours rien', () => {
    expect(correctionLeans("pas d'énergie").energy).toBe(-1);
    expect(correctionLeans('jamais de rolls').complexity).toBe(-1);
    expect(correctionLeans('arrête les rolls').complexity).toBe(-1);
    expect(correctionLeans('évite de mettre des rolls').complexity).toBe(-1);
    expect(correctionLeans('pas plus sombre').labels).toEqual([]);
  });
});

describe('inf19 garde Qwen anti-invention (plantés + fidèles)', () => {
  const facts = '« X » · genre trap · ambiance sombre · 120 BPM · tonalité ré mineur · '
    + '8 pistes · 4 sections · durée 2:30 · énergie 60 %, complexité 55 % · '
    + 'scores agents sur 100 : groove 84, melodie 71 · Ce morceau : hypothèse ; '
    + 'garde prédite avant écoute 62 % ; verdict de Lorenzo : gardé. '
    + 'Profil de Lorenzo : cherche calme. Exclusions : cloches.';

  it('passif nié, féminin, nominal, ne…plus, fausse action, BPM nu', () => {
    for (const reply of [
      "Le morceau n'a pas été gardé.", 'Tu comptes le jeter.',
      'Verdict négatif.', 'Titre jeté.', 'Cette version est jetée.',
      'La prod est jetée.', "Tu l'as mis à la poubelle.",
      'Tu refuses ce morceau.', "Lorenzo ne l'aime pas.",
      "Tu ne l'aimes pas.", 'Il ne te plaît plus.',
      'Ça te plaît plus.', "Tu l'aimes plus.",
      'Tu aimes plus ce morceau.', 'Tu gardes plus ce morceau.',
      'La batterie a été refaite.', 'BPM 140.',
      'Exclusion : violons.', 'Les cloches redeviennent possibles.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(true);
  });

  it('fidèles laissées passer', () => {
    for (const reply of [
      "Tu l'as gardé.", "Tu ne l'as pas jeté.",
      "Ce morceau n'est pas jeté.", 'BPM 120.',
      'Tu acceptes ce morceau.', 'Cette version est gardée.',
      'Verdict positif.', 'Titre gardé.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(false);
  });

  it('profil inventé ne passe plus par la porte verdict jeté', () => {
    const factsJete = facts.replace(
      'verdict de Lorenzo : gardé', 'verdict de Lorenzo : jeté');
    expect(replyContradictsFacts(
      "Tu n'aimes pas les violons.", factsJete)).toBe(true);
    expect(replyContradictsFacts(
      "Tu n'aimes pas les cloches.", factsJete)).toBe(false);
  });
});

describe('inf19 anticipation : nom d’album fractionnaire jamais inventé', () => {
  it('index 1.5 : brief sans nom « 2.5 »', () => {
    const proj = {
      id: 'a', name: 'A simulé', genre: 'trap', mood: 'sombre', bpm: 120,
      key: { root: 2, scale: 'minor' },
      crew: { energy: 0.6, complexity: 0.5,
        album: { title: 'Alb', index: 1.5, total: 3 } },
    } as unknown as Project;
    const { brief } = anticipationBrief(
      'suite-album', proj, emptyBrainMemory(), NOW);
    expect((brief as { name?: string }).name).toBeUndefined();
  });
});
