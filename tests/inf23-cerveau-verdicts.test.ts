// Inf23 lot cerveau — harnais adverse NOUVEAU étiqueté synthétique
// (331 cas sondés avant correction, 270 ruptures avant, 0 après sur
// les cas sondés ; encodés ici en sous-ensemble représentatif) :
// français oral (sincèrement/clairement/nickel/banco/vendu/c'est
// décidé, séduit/emballé/coup de coeur, sauvegarde, va pour, c'est
// celui-là que je garde, futur garderai/jetterai, retire/écarte/
// refuse, passe mon tour, skip, oubliettes, pas mon truc/came/
// client, dit rien, accroche pas, jamais de la vie, de malade/
// sévère), rétractations (ah mais non/si, quoique, ou alors,
// réflexion faite, je me ravise, annule/oublie ça, remplissage
// euh entre verdict et si), choix aveugle (sans hésiter, v1/v2,
// option A, va pour, mon choix :), listes mémoire (point-virgule,
// surtout/particulièrement, vraiment pas écrit, pas/plus accro,
// craque pour, dingue/fou des, saoulent, c'est mon truc,
// topicalisation plus jamais, listes accro/faible aux), retouche
// (féminin chargée/agressive/dansante, noms d'axe douceur/
// luminosité/espace, refus en queue surtout pas/pas question,
// monte en complexité), garde Qwen (retiré/enlevé/effacé/viré/
// balancé/skippé, déçu/pas emballé/laisse froid/pas ton truc/dit
// rien/accroche pas/à jeter/oubliettes/passe ton tour, sauvegardé/
// favori/playlist/coup de coeur/séduit/emballé/signe pour/es pour/
// retiens, listes profil à virgule/point-virgule/slash jugées
// élément par élément, Exclusions au pluriel, genre tiret/égal et
// nu + adjectif, tonalité nue, tourne à, min et demie, score
// inversé, comptes étiquette d'abord, lance/prépare collectifs,
// paroles nominales, dingue/fou/penchant/ton truc, surtout fidèle
// non rejeté), anticipation (critère impossible présent invalide
// la prise forte au lieu d'être filtré). Ambigu toujours
// discussion : « si je le garde » conditionnel, peut-être, question,
// partiel, pas question de le jeter, gauche/droite du duel.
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

describe('inf23 verdict oral : formes neuves, futur, intensifieurs', () => {
  it('gardé dit autrement reconnu', () => {
    for (const s of [
      'sincèrement je le garde', 'clairement je le garde',
      "sans déconner je le garde", "c'est décidé, je le garde",
      "je le garde, c'est décidé", 'nickel je le garde',
      'je le garde, nickel', 'impeccable je le garde', 'top, je le garde',
      'va pour celui-là', 'va pour ce morceau', 'je suis séduit',
      "ça m'a séduit", 'je suis emballé', "ça m'emballe",
      "c'est mon coup de coeur", 'coup de coeur', 'je le sauvegarde',
      'sauvegarde-le', 'je sauvegarde ce morceau', 'celui-là on le garde',
      'je signe pour celui-là', 'banco, je le garde', 'vendu, je le garde',
      'je le garde, vendu', "c'est celui-là que je garde",
      'je veux celui-là', 'je tiens à le garder', "j'en suis fan",
      'elle est validée', 'je le mets en favoris', 'ajoute-le en favori',
      'je kiffe de malade ce morceau', 'je kiffe sévère ce morceau',
      'ça me plaît sévère', "j'aime de malade ce morceau",
      "j'aime beaucoup trop ce morceau", 'je le garde, désolé',
      'si, je le garde', 'si si je le garde', 'bah si je le garde',
      'mais si je le garde', 'ah si je le garde', 'oh que si je le garde',
      'je le garderai', 'je garderai ce morceau', 'on le gardera',
      'je le garde en boucle', "je l'écoute en boucle",
    ]) expect(crewChatIntent(s), s).toBe('verdict-kept');
  });

  it('jeté dit autrement reconnu', () => {
    for (const s of [
      'direct poubelle', 'je le mets aux oubliettes', 'aux oubliettes',
      'je passe mon tour', 'je le skip', 'je skip ce morceau',
      "c'est mort pour celui-là", 'je suis pas emballé',
      "ça m'emballe pas", 'je suis pas séduit', 'ça me laisse froid',
      'ça me laisse de marbre', 'je reste de marbre',
      'ça me fait ni chaud ni froid', 'je suis déçu',
      'je suis déçu par ce morceau', 'je le retire', 'retire-le',
      'retire ce morceau', "je l'écarte", 'écarte-le', 'je le refuse',
      "c'est refusé", 'je refuse ce morceau', 'non à celui-là',
      'je vote non', 'je suis contre celui-là',
      'je suis pas pour le garder', 'je le jette, désolé',
      'mais non je le jette', 'eh non je le jette',
      'oh que non je le jette', 'sans moi pour celui-là',
      'je lâche ce morceau', "c'est pas mon truc", 'pas mon truc',
      "c'est pas ma came", 'je suis pas client', 'ça me dit rien',
      'ça ne me dit rien', "j'accroche pas",
      "j'accroche pas à ce morceau", 'jamais de la vie je le garde',
      'je le garde jamais de la vie', 'je ne le validerai pas',
      'je validerai pas ce morceau', 'je suis pas pour',
      "ça m'inspire pas", 'je le jetterai', 'on le jettera',
    ]) expect(crewChatIntent(s), s).toBe('verdict-discarded');
  });

  it('ambigu toujours discussion, aucun verdict inventé', () => {
    for (const s of [
      'si je le garde', 'je sais pas si je le garde',
      'je le garde si tu veux', 'peut-être que je le garde',
      'je le garde ?', 'pas question de le jeter',
      'je vais jamais le jeter', 'je le garde, ou pas', 'bof',
      "c'est nul", 'excellent', 'je passe', 'suivant', 'je le laisse',
      "j'aime les cloches", 'je suis fan des cloches',
      'il est nul, je le garde',
    ]) expect(crewChatIntent(s), s).not.toMatch(/^verdict-/);
  });

  it('rétractations : quoique, réflexion, ravise, remplissage', () => {
    for (const [s, liked] of [
      ['je le garde, ah mais non', false],
      ['je le jette, ah mais si', true],
      ['je le garde, quoique non', false],
      ['je le garde, quoique je le jette', false],
      ['je le jette, quoique je le garde', true],
      ['je le garde, ou alors non', false],
      ['je le garde, ou alors je le jette', false],
      ['je le jette, euh, si', true],
      ['je le garde, réflexion faite je le jette', false],
      ['je le garde, après réflexion je le jette', false],
      ['je le garde, tout bien réfléchi je le jette', false],
      ['je le garde, à la réflexion non', false],
      ['je le garde, je me ravise je le jette', false],
      ['je le garde, je me ravise', false],
      ['je le garde, annule ça je le jette', false],
      ['je le garde, oublie ça je le jette', false],
      ['je le jette, oublie ça je le garde', true],
      ['je le garde, non attendez', false],
    ] as Array<[string, boolean]>) {
      expect(splitVerbalVerdict(s), s).toEqual({ liked, action: null });
    }
    expect(splitVerbalVerdict('plus sombre, non')).toBeNull();
    expect(verbalBlindChoice('la première, sans hésiter')).toBe(0);
    expect(verbalBlindChoice('sans hésiter la première')).toBe(0);
    expect(verbalBlindChoice('la v1')).toBe(0);
    expect(verbalBlindChoice('v2')).toBe(1);
    expect(verbalBlindChoice('option A')).toBe(0);
    expect(verbalBlindChoice('choix B')).toBe(1);
    expect(verbalBlindChoice('numéro B')).toBe(1);
    expect(verbalBlindChoice('je vais prendre la première')).toBe(0);
    expect(verbalBlindChoice('va pour la première')).toBe(0);
    expect(verbalBlindChoice('hop, la deuxième')).toBe(1);
    expect(verbalBlindChoice('bref la première')).toBe(0);
    expect(verbalBlindChoice('au final la première')).toBe(0);
    expect(verbalBlindChoice('en définitive la première')).toBe(0);
    expect(verbalBlindChoice('mon choix : la première')).toBe(0);
    expect(verbalBlindChoice("c'est la première que je prends")).toBe(0);
    expect(verbalBlindChoice("la première, c'est décidé")).toBe(0);
    expect(verbalBlindChoice('celle du haut')).toBeNull();
    expect(verbalBlindChoice('la première ou la deuxième')).toBeNull();
  });
});

describe('inf23 commandes mémoire : listes, surtout, profil autrement', () => {
  const pref = (label: string, polarity = 1) => ({ op: 'prefer', label, polarity });
  it('listes point-virgule et têtes accro/faible', () => {
    expect(parseMemoryCommands("j'aime les cloches ; les violons ; les pianos"))
      .toEqual([pref('cloches'), pref('violons'), pref('pianos')]);
    expect(parseMemoryCommands('je suis accro aux cloches et aux violons'))
      .toEqual([pref('cloches'), pref('violons')]);
    expect(parseMemoryCommands("j'ai un faible pour les cloches et les violons"))
      .toEqual([pref('cloches'), pref('violons')]);
    expect(parseMemoryCommands("j'aime le rock et roll")).toEqual([pref('rock et roll')]);
    expect(parseMemoryCommands('plus de cloches')).toEqual([]);
  });

  it('surtout, vraiment pas écrit, préfixes oraux', () => {
    expect(parseMemoryCommands("j'aime surtout les cloches")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("j'aime particulièrement les cloches"))
      .toEqual([pref('cloches')]);
    expect(parseMemoryCommands('je préfère surtout le calme')).toEqual([pref('calme')]);
    expect(parseMemoryCommands('je déteste surtout les cloches'))
      .toEqual([pref('cloches', -1)]);
    expect(parseMemoryCommands("j'aime avant tout les cloches")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands('je suis surtout fan des cloches')).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("je n'aime vraiment pas les cloches"))
      .toEqual([pref('cloches', -1)]);
    expect(parseMemoryCommands('je ne préfère vraiment pas les cloches'))
      .toEqual([pref('cloches', -1)]);
    expect(parseMemoryCommands("ah non j'aime pas les cloches"))
      .toEqual([pref('cloches', -1)]);
    expect(parseMemoryCommands("non, j'aime les cloches")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("si, j'aime les cloches")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("mais si j'aime les cloches")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("sincèrement j'aime les cloches")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("voilà, j'aime les cloches")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("j'aime les cloches, c'est sûr")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("j'aime que les cloches")).toEqual([pref('cloches')]);
  });

  it('profil dit autrement, jamais appris à l\'envers', () => {
    expect(parseMemoryCommands('je suis pas accro aux cloches'))
      .toEqual([pref('cloches', -1)]);
    expect(parseMemoryCommands('je suis plus accro aux cloches'))
      .toEqual([{ op: 'unprefer', label: 'cloches' }]);
    expect(parseMemoryCommands('je craque pour les cloches')).toEqual([pref('cloches')]);
    expect(parseMemoryCommands('je craque pas pour les cloches'))
      .toEqual([pref('cloches', -1)]);
    expect(parseMemoryCommands('les cloches me saoulent')).toEqual([pref('cloches', -1)]);
    expect(parseMemoryCommands('les cloches, ça me saoule')).toEqual([pref('cloches', -1)]);
    expect(parseMemoryCommands('je suis dingue des cloches')).toEqual([pref('cloches')]);
    expect(parseMemoryCommands('je suis fou des cloches')).toEqual([pref('cloches')]);
    expect(parseMemoryCommands("les cloches, c'est mon truc")).toEqual([pref('cloches')]);
    expect(parseMemoryCommands('les cloches, plus jamais'))
      .toEqual([{ op: 'exclude', label: 'cloches' }]);
  });
});

describe('inf23 retouche : féminin, noms d\'axe, refus en queue', () => {
  it('direction dite intacte, direction refusée jamais apprise', () => {
    expect(correctionLeans('plus sombre, surtout pas').labels).toEqual([]);
    expect(correctionLeans('plus sombre, pas question').labels).toEqual([]);
    expect(correctionLeans('calme-moi ça').labels).toEqual(['plus calme']);
    expect(correctionLeans('plus agressive').labels).toEqual(['plus énergique']);
    expect(correctionLeans('plus dansante').labels).toEqual(['plus énergique']);
    expect(correctionLeans('plus joyeuse').labels).toEqual(['plus lumineux']);
    expect(correctionLeans('plus lumineuse').labels).toEqual(['plus lumineux']);
    expect(correctionLeans('plus posée').labels).toEqual(['plus calme']);
    expect(correctionLeans('plus allégée').labels).toEqual(['plus simple']);
    expect(correctionLeans('plus épurée').labels).toEqual(['plus simple']);
    expect(correctionLeans('plus aérée').labels).toEqual(['plus simple']);
    expect(correctionLeans('plus chargée').labels).toEqual(['plus chargé']);
    expect(correctionLeans('plus forte').labels).toEqual(['plus énergique']);
    expect(correctionLeans('plus douce').labels).toEqual(['plus calme']);
    expect(correctionLeans('monte en complexité').labels).toEqual(['plus chargé']);
    expect(correctionLeans('baisse en complexité').labels).toEqual(['plus simple']);
    expect(correctionLeans("plus d'agressivité").labels).toEqual(['plus énergique']);
    expect(correctionLeans('plus de douceur').labels).toEqual(['plus calme']);
    expect(correctionLeans('plus de luminosité').labels).toEqual(['plus lumineux']);
    expect(correctionLeans("plus d'espace").labels).toEqual(['plus simple']);
    expect(correctionLeans('sans notes').labels).toEqual(['plus simple']);
    expect(correctionLeans('zéro note').labels).toEqual(['plus simple']);
    expect(correctionLeans('pas une note').labels).toEqual(['plus simple']);
  });
});

describe('inf23 garde Qwen anti-invention (plantés + fidèles)', () => {
  const facts = '« X » · genre trap · ambiance sombre · 120 BPM · tonalité ré mineur · '
    + '8 pistes · 4 sections · durée 2:30 · énergie 60 %, complexité 55 % · '
    + 'scores agents sur 100 : groove 84, melodie 71 · Ce morceau : hypothèse ; '
    + 'garde prédite avant écoute 62 % ; verdict de Lorenzo : gardé. '
    + 'Profil de Lorenzo : cherche calme ; évite violons. Exclusions : cloches.';
  const factsJete = facts.replace('verdict de Lorenzo : gardé', 'verdict de Lorenzo : jeté');

  it('inversions et listes de profil écartées', () => {
    for (const reply of [
      "Tu l'as retiré.", "Tu l'as enlevé.", "Tu l'as effacé.",
      "Tu l'as viré.", "Tu l'as balancé.", 'Tu as passé ton tour.',
      "C'est un refus.", 'Tu es déçu.', 'Ça te déçoit.',
      "Tu n'es pas emballé.", "Tu n'es pas séduit.",
      "Ça ne t'emballe pas.", 'Ça te laisse froid.',
      'Tu restes de marbre.', "Ce n'est pas ton truc.",
      "Ce n'est pas ta came.", "Tu n'es pas client.",
      'Ça ne te dit rien.', "Tu n'accroches pas.",
      'Il est à jeter.', "C'est à jeter.", 'Direction poubelle.',
      "Tu l'as mis aux oubliettes.", 'Tu passes ton tour.',
      "Tu l'as skippé.", 'Tu aimes le calme, les cloches et la douceur.',
      'Tu détestes les violons, le calme et les cloches.',
      'Tu es fan du calme, des cloches.',
      'Tu as exclu les cloches, le calme.', 'Exclusions : cloches, calme.',
      'Interdit : les cloches, le calme.', 'Tu aimes le calme ; les cloches.',
      'Tu aimes le calme / les cloches.', 'Drill sombre.',
      'Il tourne à 140.', '3 min et demie.', '92 en groove.',
      'Pistes : 14.', 'Sections : 9.', 'Agents : 13.', 'Verdicts : 12.',
      'Sol majeur.', "C'est du sol majeur.", 'On lance la retouche.',
      'Les agents lancent la retouche.',
      'Je te prépare une nouvelle version.',
      'Je prépare le prochain morceau.', 'Paroles :', 'Refrain :',
      "Je t'ai écrit un texte.", 'Un texte pour chanter.',
      'Genre - drill.', 'Genre = drill.', 'Tu es dingue des cloches.',
      'Tu es fou des cloches.', 'Tu as un penchant pour les cloches.',
      'Tu as une préférence pour les cloches.',
      "Ton truc, c'est les cloches.",
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(true);
    for (const reply of [
      "Tu l'as sauvegardé.", "Tu l'as mis en favori.",
      "Tu l'as ajouté à ta playlist.", "C'est ton coup de coeur.",
      'Tu es séduit.', "Ça t'a séduit.", 'Tu es emballé.',
      "Ça t'emballe.", 'Tu signes pour ce morceau.', 'Tu es pour.',
      'Tu es pour le garder.', "Tu l'as choisi.", "Tu l'as pris.",
      'Tu retiens ce morceau.',
    ]) expect(replyContradictsFacts(reply, factsJete), reply).toBe(true);
  });

  it('fidèles laissées passer, surtout compris', () => {
    for (const reply of [
      "Tu l'as gardé.", 'Tu aimes surtout le calme.',
      'Tu préfères surtout le calme.', 'Trap sombre.',
      'Il tourne à 120.', '2 min et demie.', '84 en groove.',
      'Pistes : 8.', 'Sections : 4.', 'Agents : 12.', 'Ré mineur.',
      'Tu aimes le calme.', 'Les cloches sont exclues.',
      'Tu cherches le calme, les cloches sont exclues.',
      "C'est du trap sombre.",
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(false);
  });
});

describe('inf23 anticipation honnête', () => {
  it('critère impossible invalide la prise, bornes dites', () => {
    const ctx = {
      enabled: true, autonomyLevel: 2, killSwitch: false, paused: false,
      demo: false, busy: false, hasPendingProposal: false,
      lastAnticipationAt: 0, now: 1766000000000,
      batteryLevel: null as number | null, charging: null as boolean | null,
      trigger: 'kept' as const, currentProject: null as Project | null,
    };
    expect(decideAnticipation({ ...ctx, autonomyLevel: 1.999 }).action).toBe('skip');
    expect(decideAnticipation({ ...ctx, batteryLevel: NaN }).action).toBe('prepare');
    expect(isStrongTake({ a: 88, b: 88, c: 88 })).toBe(true);
    // 101/-5/NaN à côté de trois 88 : filtrés avant, la variante
    // partait sur une review corrompue.
    expect(isStrongTake({ a: 88, b: 88, c: 88, d: 101 })).toBe(false);
    expect(isStrongTake({ a: 88, b: 88, c: 88, d: -5 })).toBe(false);
    expect(isStrongTake({ a: 88, b: 88, c: 88, d: NaN })).toBe(false);
  });
});
