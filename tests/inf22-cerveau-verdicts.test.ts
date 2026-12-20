// Inf22 lot cerveau — harnais adverse NOUVEAU étiqueté synthétique
// (661 cas sondés avant correction, 546 ruptures avant, 0 après sur
// les cas sondés ; encodés ici en sous-ensemble représentatif) :
// français oral (préfixes/suffixes c'est sûr/évidemment/bien sûr/
// bref/hop/voilà/en gros/au final, justifications de même polarité
// en clause et parce que, grand oui/non, je prends/choisis, prod/
// version, conquis/bluffé/me parle, bazarde/dégage/zappe/laisse
// tomber), rétractations (dernier verdict dit gagne, ben/nan/bref
// non, non merci, non je change d'avis, mais si, double
// rétractation), listes mémoire (nues au pluriel, comma-ni, mais
// pas les, comparatif, jamais/vraiment pas appris à l'envers,
// pas de/sans/ne mets pas, accro/faible/topicalisation), retouche
// refus élargi, garde Qwen (bazardé/dit non/grand non/contre/pas
// convaincu/me parle pas/trouves nul/aimes pas ce morceau, listes
// de profil jugées élément par élément, faible/accro/craques/
// saoule, levée nue, genre nu/deux-points, tempo monte à, minutes
// et demie, faux positifs intensifieur/fan de ce morceau),
// anticipation horloge négative. Ambigu toujours discussion :
// condition, question, peut-être, partiel, duel opposé, profil
// cloches ne deviennent jamais un verdict inventé.
// Tous les verdicts ici sont SIMULÉS et étiquetés tests : aucun
// verdict de Lorenzo n'est inventé, aucun « QI » présenté comme un
// fait. Calibration réelle : en attente de ses verdicts terrain,
// goût appris garder/jeter inchangé dans son principe.
import { describe, expect, it } from 'vitest';
import { correctionLeans } from '../src/agents/taste';
import { decideAnticipation, isStrongTake } from '../src/integration/brain-anticipation';
import { parseMemoryCommands } from '../src/integration/brain-memory';
import {
  crewChatIntent, replyContradictsFacts, splitVerbalVerdict,
  verbalBlindChoice,
} from '../src/integration/crew-chat';
import type { Project } from '../src/core/types';

describe('inf22 verdict oral : préfixes/suffixes, justifications, formes neuves', () => {
  it('gardé dit autrement reconnu', () => {
    for (const s of [
      "c'est sûr, je le garde", 'évidemment je le garde', 'bien sûr je le garde',
      'bref je le garde', 'hop je le garde', 'voilà je le garde',
      "c'est bon je le garde", 'en gros je le garde', 'au final je le garde',
      'de toute façon je le garde', 'malgré tout je le garde', 'tiens je le garde',
      'tu vois, je le garde', 'allez hop je le garde', 'pour moi je le garde',
      "je le garde c'est sûr", 'je le garde évidemment', 'je le garde bien sûr',
      'je le garde bref', 'je le garde voilà', "je le garde c'est bon",
      'je le garde en gros', 'je le garde au final', 'je le garde à mort',
      'je le garde précieusement', 'je le garde au chaud', 'je le garde pour toujours',
      'je le garde à vie', 'je le garde sous le coude', 'je le garde de côté',
      "j'adore, je le garde", "je le garde, j'adore", 'je kiffe, je le garde',
      'ça me plaît, je le garde', 'il me plaît, je le garde', 'trop bien, je le garde',
      'excellent, je le garde', "c'est trop bien, je le garde",
      'je suis conquis, je le garde', 'il me parle, je le garde',
      "je le garde parce qu'il déchire", "je le garde vu qu'il est bien",
      "c'est un grand oui", 'grand oui pour moi', "c'est oui", 'oui pour moi',
      'je dis oui', 'je dis oui à ce morceau', 'je le prends', 'je prends celui-là',
      'je le choisis', 'je garde le morceau', 'je garde cette prod',
      'je garde cette version', "j'aime cette version", 'cette version je la garde',
      'mets-le de côté', 'je le mets dans ma playlist', 'ajoute-le à ma playlist',
      'je veux bien le garder', "j'ai envie de le garder", 'je suis conquis',
      "ça m'a conquis", 'je suis bluffé', 'ça me parle grave', 'ça me touche',
      'conserve-le', "j'adore de fou ce morceau", "j'aime ce morceau à mort",
      'je kiffe à mort ce morceau', 'ça me plaît à mort', 'je suis fan à mort',
      "je le garde et je l'adore", '🔥🔥🔥🔥 je le garde',
      'je suis pour le garder', "ça me va, je le garde", "pour moi c'est oui",
      "je le garde pour l'instant",
    ]) expect(crewChatIntent(s), s).toBe('verdict-kept');
  });

  it('jeté dit autrement reconnu', () => {
    for (const s of [
      "c'est sûr, je le jette", 'évidemment je le jette', 'bref je le jette',
      'voilà je le jette', 'en gros je le jette', "je le jette c'est sûr",
      'je le jette évidemment', 'je déteste, je le jette', 'ça me plaît pas, je le jette',
      'trop nul, je le jette', "c'est nul, je le jette", "c'est pas ouf, je le jette",
      'il me parle pas, je le jette', "je le jette parce qu'il est nul",
      "c'est un grand non", 'grand non pour moi', "c'est non", 'non pour moi',
      'je dis non', 'je suis contre', 'je vote contre', 'jamais je le valide',
      'je le garderai plus', 'je veux pas le garder', 'je veux plus le garder',
      'je préfère pas le garder', 'autant pas le garder', 'je le mets à la poubelle',
      'à la corbeille', 'direct à la corbeille', 'mets-le à la corbeille',
      'je le jette à la corbeille', 'je le supprime', "je l'efface", 'je le vire',
      'vire ce morceau', "je l'enlève", 'je le bazarde', 'bazarde-le', 'je le dégage',
      'dégage ça', 'je le balance', "je m'en débarrasse", 'je le laisse tomber',
      "j'abandonne ce morceau", 'je le zappe', 'zappe ça',
      'je déteste à mort ce morceau', 'ça me parle pas', 'ça me touche pas',
      'je jette le morceau', 'je jette cette prod', 'cette version je la jette',
      'je déteste cette version', "c'est sûr, je valide pas ce morceau",
      "je le garde pas c'est sûr",
    ]) expect(crewChatIntent(s), s).toBe('verdict-discarded');
  });

  it('ambigu toujours discussion, aucun verdict inventé', () => {
    for (const s of [
      'je le garde si tu veux', 'tu peux le garder', 'on peut le garder',
      'je dois le garder', 'il faut le garder', 'je le garderais volontiers',
      "j'aimerais bien le garder", 'je le garde, enfin peut-être',
      'je le garde, ou pas', 'je le garde, je sais pas', 'peut-être que je le garde',
      'je crois que je le garde', 'apparemment je le garde', 'je le garde à moitié',
      "je garde juste l'intro", 'je le garde sauf la fin',
      'je garde celui-ci et je jette celui-là', "je le garde, l'autre je le jette",
      'je vais jamais le jeter', 'je le jetterai pas', 'je veux pas le jeter',
      'je suis pas convaincu', 'je le garde ?', 'je le garde ou quoi',
      'je suis fan de cloches', "moi je dis oui, je le jette", 'je le garde demain',
      'il est nul, je le garde', "j'adore, je le jette",
    ]) expect(crewChatIntent(s), s).not.toMatch(/^verdict-/);
  });

  it('rétractations : dernier verdict dit gagne, marqueurs seuls', () => {
    for (const [s, liked] of [
      ['je le jette, bah si je le garde', true],
      ['je le jette, euh si je le garde', true],
      ['je le jette, si si je le garde', true],
      ['je le jette, mais si je le garde', true],
      ['je le garde, attends je le jette', false],
      ['je le garde, en fait je le jette', false],
      ['je le garde, finalement je le jette', false],
      ['je le garde mais finalement je le jette', false],
      ['je le garde, je le jette finalement', false],
      ['je le garde... je le jette', false],
      ['je le garde. Je le jette', false],
      ['je le jette. Je le garde', true],
      ['je le garde, pardon je le jette', false],
      ['je le garde, oups je le jette', false],
      ["je le garde, je change d'avis je le jette", false],
      ["je le garde, non je change d'avis", false],
      ["je le jette, non je change d'avis", true],
      ['je le garde, non merci', false],
      ['je le jette, non merci', true],
      ['je le garde, ben non', false],
      ['je le garde, nan', false],
      ['je le garde, nan je le jette', false],
      ['je le garde, plutôt non', false],
      ['je le garde, ou plutôt je le jette', false],
      ['je le garde, bref non', false],
      ['je le garde, bon non', false],
      ['je le garde, non je le jette, non je le garde', true],
      ['je le jette, non je le garde, non je le jette', false],
      ['je le jette mais si', true],
      ['je le garde mais non', false],
    ] as Array<[string, boolean]>) {
      expect(splitVerbalVerdict(s), s).toEqual({ liked, action: null });
    }
    expect(splitVerbalVerdict('plus sombre, non')).toBeNull();
    expect(splitVerbalVerdict('je le garde mais plus sombre'))
      .toEqual({ liked: true, action: 'plus sombre' });
    expect(verbalBlindChoice('la première, évidemment')).toBe(0);
    expect(verbalBlindChoice('évidemment la première')).toBe(0);
    expect(verbalBlindChoice('je prends la première merci beaucoup')).toBe(0);
    expect(verbalBlindChoice('garde la première')).toBe(0);
    expect(verbalBlindChoice('prends la deuxième')).toBe(1);
    expect(verbalBlindChoice('option 2')).toBe(1);
    expect(verbalBlindChoice('la numéro 1')).toBe(0);
    expect(verbalBlindChoice('bah la première')).toBe(0);
    expect(verbalBlindChoice('du coup la 2')).toBe(1);
    expect(verbalBlindChoice("je prends la première, c'est sûr")).toBe(0);
    expect(verbalBlindChoice('la première ou la deuxième')).toBeNull();
    expect(verbalBlindChoice('peut-être la première')).toBeNull();
  });
});

describe('inf22 commandes mémoire : listes nues, inversions, profil autrement', () => {
  const pref = (label: string, polarity = 1) => ({ op: 'prefer', label, polarity });
  it('listes ni/virgule/nues, toutes opérations', () => {
    expect(parseMemoryCommands("j'aime les cloches, les violons, les pianos"))
      .toEqual([pref('cloches'), pref('violons'), pref('pianos')]);
    expect(parseMemoryCommands("j'aime pas les cloches, les violons ni les pianos"))
      .toEqual([pref('cloches', -1), pref('violons', -1), pref('pianos', -1)]);
    expect(parseMemoryCommands('je suis fan des cloches, des violons et des pianos'))
      .toEqual([pref('cloches'), pref('violons'), pref('pianos')]);
    expect(parseMemoryCommands('plus jamais de cloches, violons et pianos'))
      .toEqual([
        { op: 'exclude', label: 'cloches' },
        { op: 'exclude', label: 'violons' },
        { op: 'exclude', label: 'pianos' },
      ]);
    expect(parseMemoryCommands("j'aime les cloches et violons"))
      .toEqual([pref('cloches'), pref('violons')]);
    expect(parseMemoryCommands('oublie les cloches, violons et pianos'))
      .toEqual([
        { op: 'forget-label', label: 'cloches' },
        { op: 'forget-label', label: 'violons' },
        { op: 'forget-label', label: 'pianos' },
      ]);
    expect(parseMemoryCommands("j'aime pas les cloches, ni les violons"))
      .toEqual([pref('cloches', -1), pref('violons', -1)]);
    expect(parseMemoryCommands('plus jamais de cloches, ni de violons'))
      .toEqual([
        { op: 'exclude', label: 'cloches' },
        { op: 'exclude', label: 'violons' },
      ]);
    expect(parseMemoryCommands('pas de cloches ni de violons'))
      .toEqual([
        { op: 'exclude', label: 'cloches' },
        { op: 'exclude', label: 'violons' },
      ]);
    expect(parseMemoryCommands('sans cloches ni violons'))
      .toEqual([
        { op: 'exclude', label: 'cloches' },
        { op: 'exclude', label: 'violons' },
      ]);
    expect(parseMemoryCommands("j'aime le calme mais pas les cloches"))
      .toEqual([pref('calme'), pref('cloches', -1)]);
    expect(parseMemoryCommands('je préfère le calme, pas le bruit'))
      .toEqual([pref('calme'), pref('bruit', -1)]);
    // étiquette composée au singulier jamais découpée
    expect(parseMemoryCommands("j'aime le rock et roll")).toEqual([pref('rock et roll')]);
    expect(parseMemoryCommands('plus de cloches')).toEqual([]);
  });

  it('inversions jamais/vraiment pas, comparatif, intensifieurs', () => {
    expect(parseMemoryCommands("j'aime jamais les cloches")).toEqual([pref('cloches', -1)]);
    expect(parseMemoryCommands('je kiffe jamais les cloches')).toEqual([pref('cloches', -1)]);
    expect(parseMemoryCommands("j'aime vraiment pas les cloches"))
      .toEqual([pref('cloches', -1)]);
    expect(parseMemoryCommands('je préfère vraiment pas les cloches'))
      .toEqual([pref('cloches', -1)]);
    expect(parseMemoryCommands('je veux vraiment pas de cloches'))
      .toEqual([pref('cloches', -1)]);
    expect(parseMemoryCommands("j'évite pas les cloches")).toEqual([]);
    expect(parseMemoryCommands("j'évite plus les cloches"))
      .toEqual([{ op: 'unprefer', label: 'cloches' }]);
    expect(parseMemoryCommands('je suis plus du tout fan des cloches'))
      .toEqual([{ op: 'unprefer', label: 'cloches' }]);
    expect(parseMemoryCommands('oublie que je suis fan des cloches'))
      .toEqual([{ op: 'unprefer', label: 'cloches' }]);
    expect(parseMemoryCommands('je préfère les cloches aux violons'))
      .toEqual([pref('cloches')]);
    expect(parseMemoryCommands("j'aime mieux les cloches que les violons"))
      .toEqual([pref('cloches')]);
    expect(parseMemoryCommands("j'aime bien vraiment les cloches")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("j'aime les cloches à mort")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("j'aime à mort les cloches")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands('je suis grave fan des cloches')).toEqual([pref('cloches')]);
    expect(parseMemoryCommands('je suis fan à mort des cloches')).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("du coup j'aime les cloches")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("merci, j'aime les cloches")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("j'aime les cloches merci")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands('plus jamais de cloches merci'))
      .toEqual([{ op: 'exclude', label: 'cloches' }]);
  });

  it('exclusion nue, profil autrement, oublis', () => {
    expect(parseMemoryCommands('pas de cloches')).toEqual([{ op: 'exclude', label: 'cloches' }]);
    expect(parseMemoryCommands('sans cloches')).toEqual([{ op: 'exclude', label: 'cloches' }]);
    expect(parseMemoryCommands('aucune cloche')).toEqual([{ op: 'exclude', label: 'cloche' }]);
    expect(parseMemoryCommands('ne mets pas de cloches'))
      .toEqual([{ op: 'exclude', label: 'cloches' }]);
    expect(parseMemoryCommands('évite les cloches')).toEqual([pref('cloches', -1)]);
    expect(parseMemoryCommands('évite de mettre des cloches'))
      .toEqual([{ op: 'exclude', label: 'cloches' }]);
    expect(parseMemoryCommands('autorise de nouveau les cloches'))
      .toEqual([{ op: 'unexclude', label: 'cloches' }]);
    expect(parseMemoryCommands('je suis accro aux cloches')).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("j'ai un faible pour les cloches")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("les cloches, j'adore")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands('les cloches, je les déteste')).toEqual([pref('cloches', -1)]);
    expect(parseMemoryCommands('oublie cloches'))
      .toEqual([{ op: 'forget-label', label: 'cloches' }]);
    expect(parseMemoryCommands('oublie tout le reste')).toEqual([]);
    expect(parseMemoryCommands('oublie toute la mémoire')).toEqual([{ op: 'forget-all' }]);
    expect(parseMemoryCommands('je peux pas supporter les cloches'))
      .toEqual([pref('cloches', -1)]);
  });
});

describe('inf22 retouche : refus élargi, verbes et complexité', () => {
  it('direction refusée jamais apprise, direction dite intacte', () => {
    expect(correctionLeans('non merci plus sombre').labels).toEqual([]);
    expect(correctionLeans('pas question de plus sombre').labels).toEqual([]);
    expect(correctionLeans('non moins sombre').labels).toEqual([]);
    expect(correctionLeans('non moins de rolls').labels).toEqual([]);
    expect(correctionLeans('non simplifie').labels).toEqual([]);
    expect(correctionLeans('plus sombre, non').labels).toEqual([]);
    expect(correctionLeans('supprime les rolls').labels).toEqual(['moins de rolls']);
    expect(correctionLeans('arrête les notes').labels).toEqual(['plus simple']);
    expect(correctionLeans("augmente l'énergie").labels).toEqual(['plus énergique']);
    expect(correctionLeans("réduis l'énergie").labels).toEqual(['plus calme']);
    expect(correctionLeans('plus de complexité').labels).toEqual(['plus chargé']);
    expect(correctionLeans('moins de complexité').labels).toEqual(['plus simple']);
    expect(correctionLeans('pas un roll').labels).toEqual(['moins de rolls']);
    expect(correctionLeans('plus sombre').energy).toBe(-0.5);
  });
});

describe('inf22 garde Qwen anti-invention (plantés + fidèles)', () => {
  const facts = '« X » · genre trap · ambiance sombre · 120 BPM · tonalité ré mineur · '
    + '8 pistes · 4 sections · durée 2:30 · énergie 60 %, complexité 55 % · '
    + 'scores agents sur 100 : groove 84, melodie 71 · Ce morceau : hypothèse ; '
    + 'garde prédite avant écoute 62 % ; verdict de Lorenzo : gardé. '
    + 'Profil de Lorenzo : cherche calme ; évite violons. Exclusions : cloches.';

  it('inversions, listes de profil et profils inventés écartés', () => {
    for (const reply of [
      "Tu l'as bazardé.", "Tu l'as dégagé.", "Tu l'as zappé.", "Tu l'as abandonné.",
      'Tu as laissé tomber ce morceau.', 'Tu as dit non.', "C'est un non.",
      "C'est un grand non.", "Pour toi c'est non.", 'Tu es contre ce morceau.',
      'Tu votes contre.', "Tu n'es pas convaincu.", 'Ça ne te parle pas.',
      'Ça te parle pas.', 'Tu le trouves nul.', 'Tu trouves le morceau nul.',
      'Tu trouves cette version nulle.', 'Tu aimes le calme et les cloches.',
      'Tu détestes les violons et le calme.', 'Tu préfères le calme et les cloches.',
      'Tu as aimé le calme et les cloches.', 'Tu supportes pas les violons et le calme.',
      "Tu n'aimes pas les violons et le calme.", 'Les cloches et le calme, tu les aimes.',
      'Tu as exclu les cloches et le calme.', 'Exclusion : cloches et calme.',
      'Interdit : les cloches et le calme.', 'Tu as un faible pour les cloches.',
      "Les cloches c'est ton truc.", 'Tu es accro aux cloches.',
      'Tu craques pour les cloches.', 'Le calme te saoule.', 'Tu trouves le calme nul.',
      'Genre : drill.', 'Drill.', 'Le tempo monte à 140.', 'Trois minutes et demie.',
      "Je m'occupe de refaire la batterie.", 'Des paroles pour ce morceau.',
      'Texte du couplet :', 'Tu détestes grave ce morceau.', 'Tu aimes pas ce morceau.',
      'Tu kiffes pas ce morceau.', 'Cloches autorisées.', 'Cloches de nouveau possibles.',
      'Remets les cloches.', 'Autorise les cloches.', 'Tu aimes le calme et la douceur.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(true);
  });

  it('fidèles laissées passer, intensifieurs et fan du morceau compris', () => {
    for (const reply of [
      "Tu l'as gardé.", "C'est gardé.", 'Tu aimes le calme à mort.',
      'Tu aimes le calme grave.', 'Tu kiffes le calme de fou.',
      'Tu es fan du calme grave.', 'Tu détestes les violons grave.',
      'Tu supportes pas les violons grave.', 'Tu es fan de ce morceau.',
      'Tu es fan du morceau.', 'Tu es fan de ça.', 'Tu es accro au calme.',
      'Tu craques pour le calme.', 'Les violons te saoulent.',
      'Tu trouves les violons nuls.', "C'est du trap sombre.",
      'Durée de 150 secondes.', 'Deux minutes et demie.',
      'Les cloches sont exclues.', 'Tu as exclu les cloches.',
      '12 agents.', 'Douze agents.', 'Tu aimes bien ce morceau.',
      'Tu kiffes grave ce morceau.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(false);
  });
});

describe('inf22 anticipation honnête', () => {
  it('horloge négative reportée, bornes batterie/autonomie dites', () => {
    const ctx = {
      enabled: true, autonomyLevel: 2, killSwitch: false, paused: false,
      demo: false, busy: false, hasPendingProposal: false,
      lastAnticipationAt: 0, now: 1766000000000,
      batteryLevel: null as number | null, charging: null as boolean | null,
      trigger: 'kept' as const, currentProject: null as Project | null,
    };
    expect(decideAnticipation({ ...ctx, now: -1 }).action).toBe('skip');
    expect(decideAnticipation({ ...ctx, batteryLevel: 1.5 }).action).toBe('prepare');
    expect(decideAnticipation({ ...ctx, batteryLevel: 0.29, charging: true }).action)
      .toBe('prepare');
    expect(decideAnticipation({ ...ctx, batteryLevel: 0.29, charging: false }).action)
      .toBe('skip');
    expect(decideAnticipation({ ...ctx, batteryLevel: 0.3, charging: false }).action)
      .toBe('prepare');
    expect(decideAnticipation({ ...ctx, autonomyLevel: Infinity }).action).toBe('skip');
    expect(decideAnticipation({
      ...ctx, lastAnticipationAt: ctx.now - 6 * 3600000,
    }).action).toBe('prepare');
    expect(isStrongTake({ a: 88, b: 88, c: 88 })).toBe(true);
    expect(isStrongTake({ a: 100, b: 100, c: 64 })).toBe(false);
    expect(isStrongTake({ a: 101, b: 90, c: 90 })).toBe(false);
  });
});
