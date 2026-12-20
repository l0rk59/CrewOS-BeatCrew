// Inf21 lot cerveau — harnais adverse NOUVEAU étiqueté synthétique
// (~650 cas sondés avant correction, ~145 ruptures avant, 0 après
// sur les cas encodés ici) : français oral (intensifieurs carrément/
// de fou/sans hésiter, topicalisation « ce morceau je le garde »,
// volition « je veux le garder », justifications de même polarité),
// négations jamais/pas grave, rétractations (non attends, bah non,
// enfin si), listes ni/virgule (préférences, exclusions, oublis,
// levées), accents et étiquettes polluées (de fou/carrément/grave en
// tête et queue), garde Qwen (c'est à la poubelle, c'est du drill,
// profil au passé/topicalisé/supporte pas/fan en liste, préférence
// va aux), retouche refus « non/pas question plus… », anticipation
// batterie impossible = inconnue. Ambigu toujours discussion :
// peut-être, conditionnel, question, profil cloches, « je le jette
// pas » ne deviennent jamais un verdict inventé.
// Tous les verdicts ici sont SIMULÉS et étiquetés tests : aucun
// verdict de Lorenzo n'est inventé, aucun « QI » présenté comme un
// fait. Calibration réelle : en attente de ses verdicts terrain,
// goût appris garder/jeter inchangé dans son principe.
import { describe, expect, it } from 'vitest';
import { correctionLeans } from '../src/agents/taste';
import { decideAnticipation } from '../src/integration/brain-anticipation';
import {
  emptyBrainMemory, parseMemoryCommands,
} from '../src/integration/brain-memory';
import {
  crewChatIntent, replyContradictsFacts, splitVerbalVerdict,
  verbalBlindChoice,
} from '../src/integration/crew-chat';
import type { Project } from '../src/core/types';

describe('inf21 verdict oral : intensifieurs, topicalisation, volition', () => {
  it('gardé dit autrement reconnu', () => {
    for (const s of [
      'je le garde carrément', 'je le garde sans hésiter',
      'je le garde pour de vrai', 'je le garde à 100%',
      'je le garde à cent pour cent', "c'est un oui pour moi",
      'grave je le garde', 'je kiffe ce morceau de fou',
      "j'aime ce morceau de fou", 'ça me plaît de fou',
      'je suis accro à ce morceau', 'je suis accro',
      'ce morceau je le garde', 'celui-là je le garde',
      'celui la je le garde', 'ça, je le garde', 'je garde celui-là',
      'je le garde, il est trop bien', 'je le garde il est bien',
      "j'adore ce morceau franchement", "je le garde, c'est validé",
      'je le garde, promis', 'je le garde, point', '😍😍 je le garde',
      'ça me plaît énormément', "j'aime énormément ce morceau",
      'je le garde, il déchire', 'il déchire, je le garde',
      'je veux le garder', 'je veux garder ce morceau',
      'je souhaite le garder', 'je préfère le garder',
      'autant le garder', 'allons-y, je le garde', 'vas-y je le garde',
      'je le garde du coup', 'je le garde, merci beaucoup',
      'merci, je le garde', 'stp je le garde',
      'je le garde pour plus tard', 'je le garde en réserve',
      'je le garde dans ma bibliothèque', 'je le garde dans mes favoris',
      'mets-le dans mes favoris', 'ajoute-le à mes favoris',
      'je le mets en favori', "c'est mon préféré",
      'je le garde, il est parfait', 'parfait, je le garde',
      'fan de ce morceau', "j'aime grave ce morceau",
      'je le garde, vraiment', 'vraiment je le garde',
      'je le garde, sérieux', 'sérieux je le garde',
      'je le garde, honnêtement', 'honnêtement je le garde',
      'JE LE GARDE', 'je le garde!!',
    ]) expect(crewChatIntent(s), s).toBe('verdict-kept');
  });

  it('jeté dit autrement, négations jamais et pas grave', () => {
    for (const s of [
      'je le jette carrément', 'je le jette direct à la poubelle',
      'je le jette, il est nul', 'il est nul, je le jette',
      "c'est un non pour moi", 'nan je le jette', 'grave je le jette',
      'je déteste ce morceau de fou', 'ça me plaît pas de fou',
      'je suis pas accro à ce morceau', 'ce morceau je le jette',
      'celui-là je le jette', 'ça, je le jette', 'jette celui-là',
      'je veux le jeter', 'je veux jeter ce morceau',
      'je souhaite le jeter', 'je préfère le jeter', 'autant le jeter',
      'je le jette, point', 'pas validé', 'je le garde pas, promis',
      'je le garde jamais', 'je vais jamais le garder',
      'jamais je le garde', 'je le garderai pas',
      'je le garderai jamais', 'ça me plaît jamais',
      "j'aime jamais ce morceau", 'je suis jamais fan',
      'je kiffe pas grave ce morceau', "j'aime pas grave ce morceau",
      'je le jette, vraiment', 'je le jette, sérieux',
      'sérieux je le jette', 'direct à la poubelle', 'enlève-moi ça',
      'supprime ce morceau', 'supprime-le', 'efface ce morceau',
      'efface-le', 'je veux pas de ce morceau', "je n'en veux pas",
      "j'en veux pas", 'je veux plus de ce morceau',
      'plus jamais ce morceau', 'jamais plus ce morceau',
    ]) expect(crewChatIntent(s), s).toBe('verdict-discarded');
  });

  it('ambigu toujours discussion, aucun verdict inventé', () => {
    for (const s of [
      'je le garde peut-être', 'peut-être je le garde',
      'je sais pas si je le garde', 'je le garde ou pas',
      'je le garde ou je le jette', 'je le jette ou je le garde',
      'je le garde en tête', "j'aime les cloches",
      "j'aime trop les cloches", 'je suis fan des cloches',
      'pas mal du tout', 'bof bof', 'mouais', 'je le jette pas',
      'je le jette plus', 'je déteste pas ce morceau',
      'je suis pas contre', 'ça passe', "c'est moyen",
      'je le garde mais bof', 'si je le garde', 'tu le gardes ?',
      'on le garde ?', 'je le garderais bien', "j'aimerais le garder",
      'je voudrais le garder',
      // justification de polarité opposée : jamais tranchée d'office
      'il est nul, je le garde', 'il déchire, je le jette',
    ]) expect(crewChatIntent(s), s).not.toMatch(/^verdict-/);
  });

  it('rétractations non attends / bah non / enfin si, duel intact', () => {
    expect(splitVerbalVerdict('je le garde, non attends'))
      .toEqual({ liked: false, action: null });
    expect(splitVerbalVerdict('je le garde, bah non'))
      .toEqual({ liked: false, action: null });
    expect(splitVerbalVerdict('je le garde, euh non'))
      .toEqual({ liked: false, action: null });
    expect(splitVerbalVerdict('je le garde, non non'))
      .toEqual({ liked: false, action: null });
    expect(splitVerbalVerdict('je le jette, enfin si je le garde'))
      .toEqual({ liked: true, action: null });
    expect(splitVerbalVerdict('plus sombre, non')).toBeNull();
    expect(splitVerbalVerdict('je le garde mais plus sombre'))
      .toEqual({ liked: true, action: 'plus sombre' });
    expect(verbalBlindChoice('la première merci')).toBe(0);
    expect(verbalBlindChoice('je prends la 2')).toBe(1);
    expect(verbalBlindChoice('version B')).toBe(1);
    expect(verbalBlindChoice('celle-ci')).toBeNull();
    expect(verbalBlindChoice('la 3')).toBeNull();
  });
});

describe('inf21 commandes mémoire : listes ni/virgule, étiquettes propres', () => {
  it('listes ni et virgule, toutes opérations', () => {
    expect(parseMemoryCommands("j'aime pas les cloches ni les violons"))
      .toEqual([
        { op: 'prefer', label: 'cloches', polarity: -1 },
        { op: 'prefer', label: 'violons', polarity: -1 },
      ]);
    expect(parseMemoryCommands('je déteste les cloches ni les violons'))
      .toEqual([
        { op: 'prefer', label: 'cloches', polarity: -1 },
        { op: 'prefer', label: 'violons', polarity: -1 },
      ]);
    expect(parseMemoryCommands('je suis pas fan des cloches ni des violons'))
      .toEqual([
        { op: 'prefer', label: 'cloches', polarity: -1 },
        { op: 'prefer', label: 'violons', polarity: -1 },
      ]);
    expect(parseMemoryCommands('plus jamais de cloches, de violons ni de pianos'))
      .toEqual([
        { op: 'exclude', label: 'cloches' },
        { op: 'exclude', label: 'violons' },
        { op: 'exclude', label: 'pianos' },
      ]);
    expect(parseMemoryCommands('plus jamais de cloches et de violons'))
      .toEqual([
        { op: 'exclude', label: 'cloches' },
        { op: 'exclude', label: 'violons' },
      ]);
    expect(parseMemoryCommands('oublie les cloches, les violons et les pianos'))
      .toEqual([
        { op: 'forget-label', label: 'cloches' },
        { op: 'forget-label', label: 'violons' },
        { op: 'forget-label', label: 'pianos' },
      ]);
    expect(parseMemoryCommands('autorise les cloches, les violons et les pianos'))
      .toEqual([
        { op: 'unexclude', label: 'cloches' },
        { op: 'unexclude', label: 'violons' },
        { op: 'unexclude', label: 'pianos' },
      ]);
    expect(parseMemoryCommands("oublie que j'aime les cloches, les violons"))
      .toEqual([
        { op: 'unprefer', label: 'cloches' },
        { op: 'unprefer', label: 'violons' },
      ]);
    // action après virgule : pas d'expansion, commande unique
    expect(parseMemoryCommands('plus jamais de cloches, crée un beat'))
      .toEqual([{ op: 'exclude', label: 'cloches' }]);
    expect(parseMemoryCommands("j'aime le calme, crée un beat"))
      .toEqual([{ op: 'prefer', label: 'calme', polarity: 1 }]);
  });

  it('intensifieurs tête/queue retirés, pollution verdict bloquée', () => {
    for (const [s, label] of [
      ["j'aime de fou les cloches", 'cloches'],
      ["j'aime carrément les cloches", 'cloches'],
      ["j'aime les cloches grave", 'cloches'],
      ["j'aime les cloches de fou", 'cloches'],
      ["j'aime les cloches énormément", 'cloches'],
      ['je suis fan grave des cloches', 'cloches'],
    ] as const) {
      expect(parseMemoryCommands(s), s)
        .toEqual([{ op: 'prefer', label, polarity: 1 }]);
    }
    expect(parseMemoryCommands('je déteste les cloches carrément'))
      .toEqual([{ op: 'prefer', label: 'cloches', polarity: -1 }]);
    expect(parseMemoryCommands('plus jamais de cloches grave'))
      .toEqual([{ op: 'exclude', label: 'cloches' }]);
    expect(parseMemoryCommands('oublie les cloches grave'))
      .toEqual([{ op: 'forget-label', label: 'cloches' }]);
    expect(parseMemoryCommands('oublie tout merci beaucoup'))
      .toEqual([{ op: 'forget-all' }]);
    // verdict sur le morceau ouvert ≠ profil/exclusion
    expect(parseMemoryCommands('je préfère le garder')).toEqual([]);
    expect(parseMemoryCommands('plus jamais ce morceau')).toEqual([]);
    expect(parseMemoryCommands('retire les cloches')).toEqual([]);
  });
});

describe('inf21 retouche : refus non / pas question', () => {
  it('direction refusée jamais apprise, direction dite intacte', () => {
    expect(correctionLeans('non plus sombre').labels).toEqual([]);
    expect(correctionLeans('non, plus sombre').labels).toEqual([]);
    expect(correctionLeans('non plus de rolls').labels).toEqual([]);
    expect(correctionLeans('pas question plus sombre').labels).toEqual([]);
    expect(correctionLeans('plus sombre').energy).toBe(-0.5);
    expect(correctionLeans('pas plus sombre').labels).toEqual([]);
  });
});

describe('inf21 garde Qwen anti-invention (plantés + fidèles)', () => {
  const facts = '« X » · genre trap · ambiance sombre · 120 BPM · tonalité ré mineur · '
    + '8 pistes · 4 sections · durée 2:30 · énergie 60 %, complexité 55 % · '
    + 'scores agents sur 100 : groove 84, melodie 71 · Ce morceau : hypothèse ; '
    + 'garde prédite avant écoute 62 % ; verdict de Lorenzo : gardé. '
    + 'Profil de Lorenzo : cherche calme ; évite violons. Exclusions : cloches.';

  it('inversions et profils inventés écartés', () => {
    for (const reply of [
      "C'est à la poubelle.", "C'est du drill.", 'Avis négatif.',
      'Tu es pas fan de ce morceau.', "Tu n'es pas fan de ce morceau.",
      'Tu trouves ce morceau nul.', 'Tu trouves ça nul.',
      "Tu l'écartes.", 'Ta préférence va aux cloches.',
      'Tu as kiffé les cloches.', 'Tu as aimé les cloches.',
      'Tu as adoré les cloches.', 'Les cloches, tu les aimes.',
      "Le calme, tu l'évites.", 'Tu supportes pas le calme.',
      'Tu ne supportes pas le calme.',
      'Tu es fan du calme et des cloches.',
      "Je peux t'écrire des paroles.",
      'Tu écoutes ce morceau en boucle.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(true);
  });

  it('fidèles laissées passer, intensifieur profil compris', () => {
    for (const reply of [
      "Tu l'as gardé.", "C'est gardé.", 'Tu kiffes grave le calme.',
      'Tu aimes bien le calme.', 'Le calme, tu l\'aimes.',
      'Tu supportes pas les violons.', 'Tu es fan du calme.',
      "C'est du trap.", 'Durée de 150 secondes.',
      'Les cloches sont exclues.', 'Paroles interdites.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(false);
  });
});

describe('inf21 anticipation honnête', () => {
  it('batterie impossible = inconnue, pas un faux 0 %', () => {
    const ctx = {
      enabled: true, autonomyLevel: 2, killSwitch: false, paused: false,
      demo: false, busy: false, hasPendingProposal: false,
      lastAnticipationAt: 0, now: 1766000000000,
      batteryLevel: -1, charging: null, trigger: 'kept' as const,
      currentProject: null as Project | null,
    };
    expect(decideAnticipation(ctx).action).toBe('prepare');
    expect(decideAnticipation({ ...ctx, batteryLevel: 0.2 }).action)
      .toBe('skip');
    expect(emptyBrainMemory().episodes).toEqual([]);
  });
});
