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

export type CrewChatIntent = 'create' | 'change' | 'opinion' | 'chat'
  | 'verdict-kept' | 'verdict-discarded';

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

/**
 * Verdict dit en phrase dans la discussion (« je garde ce morceau »,
 * « jette-le », « pas pour moi ») : avant, il tombait en discussion
 * Qwen et n'apprenait RIEN ni au goût ni au cerveau — le parcours
 * garder/jeter ne marchait qu'au bouton. Formes bornées au morceau
 * ouvert (ce/celui/ça/le/la pronom) : « garde ça en tête » et
 * « j'aime le sombre » (profil, parseMemoryCommands) ne sont pas des
 * verdicts. Négation orale comprise (« je l'aime pas » = jeté).
 */
// Lot inst10 : formes naturelles bornées ajoutées (« on garde »,
// « ok je le garde », « j'aime bien ce morceau », « ça me plaît »,
// « je kiffe ça », « vire-le ») — avant, elles tombaient en
// discussion et le verdict réel n'apprenait rien. Toujours ancrées
// sur la phrase entière et le morceau ouvert : « bof », « nul »,
// « garde ça en tête » restent de la discussion, jamais un verdict
// inventé à partir d'un mot ambigu.
// Suffixe oral borné (inf17) : « je garde ce morceau ! » (espace avant
// ponctuation), « je garde, merci », « je le garde stp »,
 // « ça me plaît bien merci » tombaient en discussion — verdict réel perdu.
// Préfixes/suffixes oraux (inf18, sondés au harnais planté) :
// « oui/en fait/bon/franchement je le garde », « je le garde
// finalement », « je kiffe grave », « ça me plaît pas du tout »,
// « je le jette direct », emoji final et apostrophe typographique
// (clavier mobile) tombaient en discussion — verdict réel perdu,
// et « en fait je le garde » partait même en CRÉATION (« fait »).
// Toujours phrase entière ancrée : « bof », « pas mal »,
// « je le garde mais je le jette » restent de la discussion.
// Pas mal positif et formes nues (inf19, sondés) : « je kiffe pas
// mal ça », « j'adore grave ce morceau », « je le garde à fond/trop »,
// « je suis fan » nu, « je compte le garder », « je le jette à la
// poubelle », « je le conserve pas/plus » (partait en retouche),
// « je vais pas le garder », « j'adore pas ça », « je suis pas fan »
// tombaient en discussion — verdict réel perdu. « pas mal » seul et
// « je suis fan des cloches » (profil) restent hors verdict :
// l'ancre de phrase entière les exclut.
// Intensifieurs/préfixes oraux (inf20, sondés au harnais planté) :
// « j'aime trop ce morceau », « ça me plaît de ouf », « je le garde
// quand même/volontiers », « ah non je le jette », « du coup/euh/oh
// je le garde », emoji en tête, « garde-le moi », « je compte bien
// le garder », négations écrites/orales renforcées (« ça ne me
// plaît pas », « je suis pas du tout fan », « je le garde pas du
// tout », « j'aime vraiment pas ce morceau ») tombaient en
// discussion — verdict réel perdu. Objet ancré toujours exigé :
// « j'aime trop les cloches » reste un profil, pas un verdict.
// Intensifieurs/justifications oraux (inf21, sondés au harnais
// planté) : « je le garde carrément/sans hésiter/pour de vrai/à
// 100 % », « grave/sérieux/honnêtement je le garde », « merci/stp/
// vas-y/parfait, je le garde », emoji répétés, justification de même
// polarité (« il déchire, je le garde », « je le jette, il est nul »)
// tombaient en discussion — verdict réel perdu. Justification de
// polarité opposée jamais acceptée : chaque regex ne prend que la
// sienne. « peut-être », conditionnel, question restent discussion.
// Formes orales restantes (inf23, sondées au harnais planté) :
// sincèrement/clairement/nickel/banco/vendu, séduit/emballé/coup de
// coeur, sauvegarde, va pour, c'est celui-là que je garde, futur
// je le garderai/jetterai, retire/écarte/refuse, passe mon tour,
// skip, pas mon truc/came/client, dit rien, accroche pas, jamais
// de la vie — tombaient en discussion, verdict réel perdu. « si je
// le garde » (conditionnel, sans virgule) reste de la discussion :
// seul « si, »/« mais si » affirmatif est un préfixe.
const VERDICT_PREFIX = String.raw`(?:[\u{1F000}-\u{1FAFF}\u2600-\u27BF]\uFE0F?\s*){0,6}(?:(?:finalement|alors|ok|okay|ouais|oui|non|nan|en fait|bon|bah|franchement|allez|attends|enfin|ah|oh|euh|du coup|moi|grave|vraiment|sérieux|sérieusement|honnêtement|vas-y|allons-y|parfait|merci|stp|c'est sûr|évidemment|bien sûr|bref|hop|voilà|c'est bon|en gros|au final|en définitive|de toute façon|en tout cas|malgré tout|tiens|hein|tu vois|pour moi|pardon|désolé|oups|plutôt|ou plutôt|sincèrement|clairement|sans déconner|c'est décidé|nickel|impeccable|top|banco|vendu|si(?=,)|si si|(?:bah|mais|ah) si|oh que si|mais non|eh non|oh que non)[, ]+){0,2}`;
const VERDICT_SUFFIX = String.raw`(?:\s*[, ]\s*(?:grave|direct|vraiment|finalement|trop|à fond|de ouf|de fou|énormément|carrément|sans hésiter|pour de vrai|à 100 ?%|à cent pour cent|franchement|sérieux|honnêtement|du coup|quand même|volontiers|définitivement|pour de bon|hein|merci(?: beaucoup)?|stp|s'il te plaît|promis|point|c'est sûr|évidemment|bien sûr|bref|hop|voilà|c'est bon|en gros|au final|en définitive|de toute façon|en tout cas|malgré tout|à mort|précieusement|au chaud|pour toujours|à vie|à tout prix|coûte que coûte|tu vois|quoi|sûr et certain|sous le coude|de côté|pour l'instant|en attendant|c'est décidé|nickel|vendu|désolé|pardon|en boucle|de la vie)){0,2}(?:\s*(?:[.!…]|[\u{1F000}-\u{1FAFF}\u2600-\u27BF])\uFE0F?)*`;
const VERDICT_OBJ = String.raw`(?:ce|cet|cette|celui-là|celui-ci|celui la|celle-là|celle-ci|ça|ca)`;
const VERDICT_KEPT = new RegExp(`^${VERDICT_PREFIX}(?:(?:je|on) (?:le |la |l')?(?:garde|conserve)(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|garde[- ](?:le|la|ça|ca)(?: moi)?|garde (?:celui-là|celui-ci|celui la)|je (?:le |la )?valide(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|c'est validé(?: pour moi)?|validé(?: pour moi)?|j'aime (?:bien |vraiment |pas mal |trop |beaucoup trop |beaucoup |grave |énormément |de ouf |de fou |de malade |sévère )?${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|je l'aime pas mal|je l'aime(?: bien| vraiment)?|(?:je (?:l')?adore|j'adore)(?: grave| trop| vraiment| de ouf| de fou| de malade| sévère| beaucoup| à mort)?(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|ça me plaît(?: bien| grave| trop| pas mal| de ouf| de fou| de malade| sévère| beaucoup| énormément)?|ca me plait(?: bien| grave| trop| pas mal| de ouf| de fou| de malade| sévère| beaucoup| énormément)?|je (?:le |la )?kiffe(?: grave| trop| pas mal| de ouf| de fou| de malade| sévère| beaucoup| à mort)?(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|je suis fan de ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|je suis fan(?: à mort)?|je compte (?:bien )?(?:le |la )?(?:garder|conserver)|je vais (?:le |la )?(?:garder|conserver)(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|à garder|c'est un oui pour moi|je suis accro(?: à ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?)?|fan de ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|(?:ce|cet|cette) (?:morceau|beat|titre|prod|version) je (?:le|la) (?:garde|conserve)|(?:celui-là|celui-ci|celui la|celle-là|celle-ci|celle la|ça|ca)[, ]+(?:je|on) (?:le|la) (?:garde|conserve)|je (?:veux|souhaite|préfère) (?:bien |vraiment )?(?:le |la )?(?:garder|conserver)(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|autant (?:le|la) (?:garder|conserver)|je (?:le|la) garde (?:pour plus tard|en réserve|dans (?:ma bibliothèque|mes favoris))|(?:mets|ajoute)[- ](?:le|la|ça|ca) (?:dans|à) (?:mes favoris|ma playlist|la bibliothèque|ma bibliothèque)|je (?:le|la) mets en favoris?|(?:mets|ajoute)[- ](?:le|la|ça|ca) en favoris?|c'est mon préféré|(?:il déchire|il est (?:trop bien|bien|parfait|génial|excellent))[, ]+(?:je (?:le|la) (?:garde|conserve))|je (?:le|la) (?:garde|conserve)[, ]+(?:il déchire|il est (?:trop bien|bien|parfait|génial|excellent)|c'est validé)|c'est un grand oui|grand oui pour moi|c'est oui|oui pour moi|je dis oui(?: à ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?)?|je (?:le|la) (?:prends|choisis)|je (?:prends|choisis) ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|(?:je|on) (?:garde|conserve) (?:le|la) (?:morceau|titre|beat|version|prod)|conserve[- ](?:le|la|ça|ca)|conserve (?:celui-là|celui-ci|celui la)|je suis conquis(?:e)?|ça m'a conquis|il m'a conquis|je suis bluffé(?:e)?|ça me parle(?: grave)?|ce (?:morceau|titre|beat|prod|version) me parle|ça me touche|je suis touché(?:e)?|je suis pour (?:le|la) garder|je vote pour (?:le|la) garder|j'ai envie de (?:le|la) garder|(?:mets|ajoute)[- ](?:le|la|ça|ca) de côté|je (?:le|la) mets (?:de côté|dans ma playlist|dans la bibliothèque|dans ma bibliothèque)|va pour ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|je suis (?:séduit(?:e)?|emballé(?:e)?)|ça m'a séduit|ça m'emballe|(?:c'est mon )?coup de c(?:oe|œ)ur|je (?:le |la )?sauvegarde(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|sauvegarde[- ](?:le|la|ça|ca)|je signe pour ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|c'est ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)? que je (?:le |la )?(?:garde|conserve|prends|choisis)|je veux ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|je tiens à (?:le |la )?(?:garder|conserver)|je tiens à ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|j'en suis fan|je suis fan à fond|(?:il|elle) est (?:validé|validée|gardé|gardée|conservé|conservée)|je vote oui|je (?:le |la )?garderai(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|je (?:le |la )?conserverai(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|on (?:le|la) (?:gardera|conservera)|je l'écoute en boucle)${VERDICT_SUFFIX}$`, 'iu');
// Négation orale du garder (inf16) : « je le garde pas », « je valide
// pas », « c'est pas validé », « j'aime pas trop ce morceau »
// tombaient en discussion Qwen et le verdict réel n'apprenait rien.
// L'inverse (« je le jette pas ») reste de la discussion : ne pas
// jeter n'est pas garder, aucun verdict inventé.
// Ne…plus oral/écrit (inf18) : « je le garde plus », « ça me plaît
// plus », « j'aime plus ce morceau » partaient en retouche (« plus »)
// ou en discussion. Objet ancré exigé : « j'aime plus les cloches »
// reste une rétractation de profil (parseMemoryCommands), pas un jeté.
const VERDICT_DISCARDED = new RegExp(`^${VERDICT_PREFIX}(?:(?:je|on) (?:le |la |l')?(?:jette|rejette)(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?(?: direct)?(?: à la (?:poubelle|corbeille))?|mets[- ](?:le|la|ça|ca) à la (?:poubelle|corbeille)|je compte (?:le |la )?(?:jeter|rejeter)|jette[- ](?:le|la|ça|ca)(?: moi)?|vire[- ](?:le|la|ça|ca)(?: moi)?|vire[- ]moi (?:ça|ca|le|la)|vire ça|pas pour moi(?: du tout)?|(?:je (?:ne )?(?:l')?aime|j'aime|je n'aime)(?: vraiment)? pas(?: trop| du tout| grave| de fou| énormément)?(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|je (?:déteste|deteste)(?: vraiment| trop| grave| à mort)? ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|ça (?:ne )?me plaît(?: vraiment)? pas(?: trop| du tout| grave| de fou| énormément)?|ca (?:ne )?me plait(?: vraiment)? pas(?: trop| du tout| grave| de fou| énormément)?|je (?:le |la )?kiffe(?: vraiment)? pas(?: grave| de fou)?(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|(?:je n'adore|j'adore|je l'adore|je ne kiffe) pas(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|je suis (?:vraiment )?pas (?:du tout )?fan de ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|je suis (?:vraiment )?pas (?:du tout )?fan(?: du tout)?|poubelle|à la poubelle|(?:je|on) (?:ne )?(?:le |la |l')?(?:garde|conserve)(?: vraiment)? pas(?: du tout)?(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|je (?:ne )?(?:le |la )?valide(?: vraiment)? pas(?: du tout)?(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|c'est pas validé|(?:je|on) (?:ne )?(?:le |la |l')?(?:garde|conserve|valide) plus(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|ça (?:ne )?me plaît plus|ca (?:ne )?me plait plus|(?:j'aime|je n'aime) plus ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|je l'aime plus|je (?:ne )?vais (?:pas|plus) (?:le |la )?(?:garder|conserver)|je vais (?:le |la )?(?:jeter|rejeter)(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|à jeter|c'est un non pour moi|pas validé|direct à la poubelle|(?:supprime|efface)(?:[- ](?:le|la|ça|ca)| ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?)|enlève[- ]moi (?:ça|ca)|jette (?:celui-là|celui-ci|celle-là|celle-ci)|je (?:veux|souhaite|préfère) (?:le |la )?(?:jeter|rejeter)(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|autant (?:le|la) (?:jeter|rejeter)|(?:ce|cet|cette) (?:morceau|beat|titre|prod|version) je (?:le|la) (?:jette|rejette)|(?:celui-là|celui-ci|celui la|celle-là|celle-ci|celle la|ça|ca)[, ]+(?:je|on) (?:le|la) (?:jette|rejette)|(?:je|on) (?:le |la |l')?(?:garde|conserve|valide) jamais(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|jamais je (?:le|la) (?:garde|conserve|valide)|je vais jamais (?:le |la )?(?:garder|conserver)|je (?:le|la) garderai (?:pas|jamais|plus)|ça (?:ne )?me plaît jamais|(?:j'aime|je n'aime) jamais ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|je suis jamais fan(?: de ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?)?|je suis pas accro(?: à ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?)?|je (?:ne )?veux pas de ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|je n'en veux pas|j'en veux pas|je veux plus de ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|(?:plus jamais|jamais plus) ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|c'est un grand non|grand non pour moi|c'est non|non pour moi|je dis non(?: à ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?)?|je suis contre(?: (?:le|la) garder)?|je vote contre|je (?:veux|souhaite|préfère) (?:pas|plus) (?:le |la )?(?:garder|conserver)|autant pas (?:le|la) garder|je (?:le|la) mets à la (?:poubelle|corbeille)|je mets ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)? à la (?:poubelle|corbeille)|à la corbeille|direct à la corbeille|(?:mets|balance)[- ](?:le|la|ça|ca) (?:à|dans) la (?:poubelle|corbeille)|je (?:le |la |l')(?:supprime|efface|vire|bazarde|dégage|balance|zappe)|(?:bazarde|dégage|zappe)[- ](?:le|la|ça|ca)|(?:vire|dégage|zappe) ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|je vire ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|je l'enlève|enlève ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|je m'en débarrasse|je (?:le|la) laisse tomber|laisse tomber ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|j'abandonne ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|je l'abandonne|ça me parle pas|ça me touche pas|(?:je|on) (?:jette|rejette) (?:le|la) (?:morceau|titre|beat|version|prod)|(?:il est (?:nul|mauvais|horrible|pourri))[, ]+(?:je (?:le|la) (?:jette|rejette))|je (?:le|la) (?:jette|rejette)[, ]+(?:il est (?:nul|mauvais|horrible|pourri))|direct poubelle|je (?:le|la) mets aux oubliettes|aux oubliettes|je passe mon tour|je (?:le |la )?skip(?:pe)?(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|skippe[- ](?:le|la|ça|ca)|c'est mort(?: pour ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?)?|je suis pas (?:emballé(?:e)?|séduit(?:e)?|client(?:e)?|pour(?: (?:le|la) garder)?)|ça m'emballe pas|ça m'a pas séduit|ça me laisse (?:froid|de marbre)|je reste de marbre|ça me fait (?:ni chaud ni froid|rien)|je suis déçu(?:e)?(?: par ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?)?|ça me déçoit|je (?:le |la )?retire(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|retire[- ](?:le|la|ça|ca)|retire ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|je l'écarte|je (?:le|la) écarte|écarte[- ](?:le|la|ça|ca)|je (?:le |la )?refuse(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|c'est refusé|non à ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|je vote non|je suis contre ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?|sans moi(?: pour ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?)?|je (?:le |la )?lâche(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|(?:c'est )?pas mon truc|c'est pas ma came|pas ma came|ça (?:ne )?me dit rien|ça m'inspire pas|j'accroche pas(?: à ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)?)?|ça accroche pas|(?:jamais de la vie|au grand jamais) je (?:le|la) (?:garde|conserve|valide)|je (?:ne )?(?:le |la )?validerai pas(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|c'est ${VERDICT_OBJ}(?: morceau| beat| titre| prod| version)? que je (?:le |la )?(?:jette|rejette)|(?:il|elle) est (?:jeté|jetée|rejeté|rejetée|refusé|refusée)|je (?:le |la )?jetterai(?: ${VERDICT_OBJ})?(?: morceau| beat| titre| prod| version)?|on (?:le|la) jettera)${VERDICT_SUFFIX}$`, 'iu');

/** Apostrophe typographique du clavier mobile = même phrase. */
const straightApos = (s: string) => s.replace(/’/g, "'");

/** Choix A/B dit en phrase (« je choisis la version 2 ») : 0/1, sinon null.
 * L'appelant ne l'applique que si un duel aveugle est réellement actif. */
// Choix dit autrement (inf23) : sans hésiter, v1/v2, option A,
// va pour, mon choix :, c'est la première que je prends perdaient
// le choix dit ; gauche/droite reste null, mapping inconnu.
export function verbalBlindChoice(text: string): 0 | 1 | null {
  // Suffixe oral et ordinaux en chiffres (inf20) : « la version deux
  // merci », « la 2e », « la 1ère », « la version 2 stp » perdaient
  // le choix dit. Normalisés avant lecture, mapping inchangé.
  const t = straightApos(text.trim().toLowerCase())
    .replace(/^(?:(?:bah|en fait|finalement|du coup|allez|bon|évidemment|sans hésiter|hop|bref|au final|en définitive|va pour|je vais prendre|je vais pour|mon choix\s*:|je choisis\s*:)[, ]+)+/, '')
    .replace(/^c'est (la .+?) que je (?:prends|garde|choisis)[.!…]*$/, '$1')
    .replace(/(?:\s*,?\s*(?:merci beaucoup|merci|stp|s'il te plaît|évidemment|c'est sûr|point|sans hésiter|c'est décidé))+(?=[.!…]*$)/, '')
    .replace(/\b(?:option|choix|numéro)\s+(1|2|une|deux|a|b)\b/g, 'la $1')
    .replace(/\b(?:la\s+)?v([12])\b/g, 'la $1')
    .replace(/\b1(?:ère|ere|er)\b/g, 'première')
    .replace(/\b2(?:ème|eme|e)\b/g, 'deuxième');
  // « la seconde », « la deux », « la une » (inf18) : formes orales
  // du duel perdues. « celle de gauche » reste null : le mapping
  // gauche/droite n'est pas connu ici, aucun choix inventé.
  const m = t.match(/^(?:je (?:choisis|préfère|prefere|garde|prends)|garde|prends|choisis|c'est|la)?\s*(?:la )?(première|premier|une|un|deuxième|seconde|second|deux|version\s*(première|premier|une|un|deuxième|seconde|second|deux|[12ab])|([ab])|([12]))(?: version)?[.!…]*$/i);
  if (!m) return null;
  if (m[2]) return /^(?:1|a|première|premier|une|un)$/.test(m[2]) ? 0 : 1;
  if (m[4]) return m[4] === '1' ? 0 : 1;
  if (m[3]) return m[3] === 'a' ? 0 : 1;
  return /^(?:première|premier|une|un)$/.test(m[1]!) ? 0 : 1;
}

/** Action niée (« ne crée pas… », « pas plus sombre », « sans refaire ») :
 * elle ne doit jamais déclencher l'action qu'elle refuse. */
const NEGATED_ACTION = /\b(?:ne|n')\s*\w+(?:\s+\w+)?\s+(?:pas|plus|jamais)\b|\bpas (?:plus|moins|de)\b|^sans\b|\bsans (?:créer|refaire|changer|toucher)\b/i;

/** Intention pure et testée. Le doute va à la discussion, pas à l'action. */
const JUST_POS = /^(?:j'adore|je kiffe|ça me plaît|il me plaît|trop bien|excellent|génial|c'est trop bien|je suis conquis(?:e)?|il me parle|ça me parle|il déchire(?: grave)?|c'est un grand oui|ça me va|il est (?:trop bien|bien|parfait|génial|excellent)|je l'adore|je l'aime|ça m'a conquis|il m'a conquis)[.!…]*$/i;
const JUST_NEG = /^(?:je déteste|ça me plaît pas|il me plaît pas|trop nul|nul|c'est nul|c'est pas ouf|pas ouf|il me parle pas|ça me parle pas|c'est un grand non|il est (?:nul|mauvais|horrible|pourri)(?: ce (?:morceau|titre|beat|prod|version))?)[.!…]*$/i;

export function crewChatIntent(text: string): CrewChatIntent {
  const t = straightApos(text.trim());
  if (VERDICT_KEPT.test(t)) return 'verdict-kept';
  if (VERDICT_DISCARDED.test(t)) return 'verdict-discarded';
  // Justification de même polarité en clause (inf22, sondée) :
  // « j'adore, je le garde », « trop nul, je le jette », « je le
  // garde parce qu'il déchire » tombaient en discussion. Clause de
  // polarité opposée jamais tranchée : « il est nul, je le garde »
  // reste de la discussion, aucun verdict inventé.
  const because = t.match(/^(.+?)\s+(?:parce qu'il|parce que|vu qu'il|vu que|tellement il|tellement)\s+(.+?)[.!…]*$/i);
  if (because) {
    const head = crewChatIntent(because[1]!);
    const tail = because[2]!.trim();
    const pos = /^(?:déchire|est (?:trop bien|bien|parfait|génial|excellent))$/i.test(tail);
    const neg = /^(?:est (?:nul|mauvais|horrible|pourri))$/i.test(tail);
    if ((head === 'verdict-kept' && pos) || (head === 'verdict-discarded' && neg)) return head;
    if (head === 'verdict-kept' || head === 'verdict-discarded') return 'chat';
  }
  const clauses = t.split(/\s*(?:,|;)\s+|\s+et\s+/i).map((c) => c.trim()).filter(Boolean);
  if (clauses.length > 1 && clauses.length <= 3) {
    const kinds = clauses.map((c) => {
      if (VERDICT_KEPT.test(c) || JUST_POS.test(c)) return 'verdict-kept' as const;
      if (VERDICT_DISCARDED.test(c) || JUST_NEG.test(c)) return 'verdict-discarded' as const;
      return null;
    });
    if (kinds.every((k) => k !== null) && new Set(kinds).size === 1
      && clauses.some((c) => VERDICT_KEPT.test(c) || VERDICT_DISCARDED.test(c))) {
      return kinds[0]!;
    }
  }
  // « en fait … » n'est pas « fait un beat » (inf18) : le marqueur
  // oral est retiré avant les mots-clés créer/changer, sinon une
  // phrase de discussion déclenchait une vraie création.
  const bare = t.replace(/^en fait[, ]+/i, '');
  // Déclaration de profil/mémoire (« j'aime le sombre », « plus jamais
  // de cloches », « oublie… ») : commande mémoire côté UI, jamais une
  // retouche du morceau ouvert malgré les mots-clés sombre/plus.
  if (/^(?:je préfère|je prefere|j'aime|j'adore|je déteste|je deteste|plus jamais|jamais de|souviens-toi|oublie|efface)\b/i.test(bare)) return 'chat';
  // Question sur une action passée (« pourquoi tu as créé ça ? ») ou
  // action niée : discussion, jamais une nouvelle création/retouche.
  // Un impératif de création en tête (« crée…, une idée sombre »)
  // reste une création : l'avis ne gagne que question/avis explicite.
  const negated = NEGATED_ACTION.test(bare) && (CREATE.test(bare) || CHANGE.test(bare));
  if (OPINION.test(bare) && (negated || !CREATE.test(bare)
    || /^(?:pourquoi|explique|comment|qu'est|que penses|ton avis|avis)\b/i.test(bare)
    || /\?\s*$/.test(bare))) return 'opinion';
  if (negated) return 'chat';
  return CREATE.test(bare) ? 'create' : CHANGE.test(bare) ? 'change' : 'chat';
}

/**
 * Phrase composée tête + action (inf17) : « je le garde mais plus
 * sombre », « je le jette, refais plus sombre », « plus jamais de
 * cloches, refais le mix », « je préfère le calme, crée un beat » —
 * avant, une moitié était appliquée et l'autre perdue en silence
 * (verdict routé en retouche, ou commande mémoire sans la création).
 * Découpage borné : la queue doit commencer par un verbe d'action ou
 * plus/moins et router réellement en créer/changer ; sinon null et
 * le routage entier s'applique (aucune moitié inventée).
 */
export function splitTrailingAction(
  text: string,
): { head: string; action: string } | null {
  const m = straightApos(text.trim()).match(
    /^(.+?)(?:\s*[,;]\s*|\s+(?:mais|et)\s+)((?:cr[ée]e|refais|fais|compose|produis|g[ée]n[èe]re|plus|moins|enl[èe]ve|ajoute|retire|change|monte|baisse|ralentis|acc[ée]l[èe]re|simplifie|densifie)\b.*)$/i);
  if (!m) return null;
  const head = m[1]!.trim();
  const action = m[2]!.trim();
  if (!head || !action) return null;
  const intent = crewChatIntent(action);
  return intent === 'create' || intent === 'change' ? { head, action } : null;
}

/** Verdict verbal, seul ou en tête d'une phrase composée avec retouche. */
export function splitVerbalVerdict(
  text: string,
): { liked: boolean; action: string | null } | null {
  const intent = crewChatIntent(text);
  if (intent === 'verdict-kept') return { liked: true, action: null };
  if (intent === 'verdict-discarded') return { liked: false, action: null };
  // Rétractation dans la phrase (inf18) : « je le garde, finalement
  // non », « je le jette, enfin non je le garde » — le dernier
  // verdict dit gagne, la tête doit déjà être un verdict (aucune
  // inversion inventée sur une retouche : « plus sombre, non »).
  // Queue orale seule après « non » (inf20) : « je le garde, non
  // finalement », « mais en fait non », « non en fait » — la queue
  // n'est pas un verdict, c'est la rétractation elle-même ; avant,
  // elle annulait toute la lecture (null) et le verdict inversé
  // n'apprenait rien.
  // Queue orale élargie (inf21) : « non attends », « bah/euh non »,
  // « non non » annulaient toute la lecture ; « enfin si je le
  // garde » après un jeté (rétractation par « si », symétrique du
  // « non ») aussi. Le dernier verdict dit gagne, tête verdict
  // toujours exigée.
  // Dernier verdict dit gagne, clauses bornées (inf22, sondées) :
  // « attends/en fait/finalement/pardon je le jette » après un gardé,
  // double rétractation, marqueur seul (« ben/nan/bref non », « non
  // merci », « non je change d'avis », « mais si ») annulaient toute
  // la lecture. Chaque clause doit être un verdict ou un marqueur
  // de rétractation : « il est nul, je le garde » (justification
  // opposée) et « plus sombre, non » (tête non-verdict) restent null.
  {
    const clauses = straightApos(text.trim())
      .split(/\s*(?:,|;|\.\.\.|…|\.)\s+|\s+mais\s+|\s+et\s+/i)
      .map((c) => c.trim()).filter(Boolean);
    const marker = /^(?:(?:enfin|finalement|attends|ah|oh|euh|bah|ben|beh|en fait|bref|bon|plutôt|mais|quoique|ou alors|à la réflexion|en y réfléchissant)[, ]+){0,3}(?:non|nan|si)(?:[, ]+(?:merci(?: beaucoup)?|stp|finalement|en fait|enfin|attends|attendez|non|je change d'avis))?[.!…]*$/i;
    if (clauses.length > 1 && clauses.length <= 4) {
      let last: boolean | null = null;
      let ok = true;
      for (let ci = 0; ci < clauses.length; ci++) {
        const clause = clauses[ci]!;
        // Remplissage oral entre verdict et rétractation (inf23) :
        // « je le jette, euh, si » — la clause vide ne tranche rien,
        // seule la suivante compte ; en queue, elle ne confirme rien.
        if (/^(?:euh|bah|ben|attends|ah|oh|enfin|bon)[.!…]*$/i.test(clause)
          && last !== null && ci < clauses.length - 1) continue;
        const siClause = clause.match(/^(?:(?:enfin|finalement|attends|ah|oh|euh|bah|en fait|mais)[, ]+)?si(?:\s+si)?\s+(.+?)[.!…]*$/i);
        const intent = crewChatIntent((siClause ? siClause[1]! : clause)
          .replace(/^(?:je change d'avis|je me ravise|quoique|ou alors|réflexion faite|après réflexion|tout bien réfléchi|annule ça|oublie ça)[, ]+/i, ''));
        if (intent === 'verdict-kept') last = true;
        else if (intent === 'verdict-discarded') last = false;
        else if (marker.test(clause)
          || /^(?:je change d'avis|je me ravise|je reviens sur ma décision)[.!…]*$/i.test(clause)) {
          if (last === null) { ok = false; break; }
          last = !last;
        } else { ok = false; break; }
      }
      if (ok && last !== null) return { liked: last, action: null };
    }
  }
  const siRetract = straightApos(text.trim()).match(
    /^(.+?)(?:,|;|\s+mais)\s*(?:(?:enfin|finalement|attends|ah|oh|euh|bah|en fait|mais)[, ]+)?si(?:\s+si)?\s+(.+?)\s*[.!…]*$/i);
  if (siRetract) {
    const headIntent = crewChatIntent(siRetract[1]!);
    if (headIntent === 'verdict-kept' || headIntent === 'verdict-discarded') {
      const tailIntent = crewChatIntent(siRetract[2]!);
      if (tailIntent === 'verdict-kept') return { liked: true, action: null };
      if (tailIntent === 'verdict-discarded') return { liked: false, action: null };
      return null;
    }
  }
  const retract = straightApos(text.trim()).match(
    /^(.+?)(?:,|;|\.\.\.|…|\s+mais|\s+(?=non\b))\s*(?:(?:enfin|finalement|attends|ah|oh|euh|bah|en fait)[, ]+)?non(?:[, ]+(.+?))?\s*[.!…]*$/i);
  if (retract) {
    const headIntent = crewChatIntent(retract[1]!);
    if (headIntent === 'verdict-kept' || headIntent === 'verdict-discarded') {
      if (retract[2]
        && !/^(?:finalement|en fait|enfin|ah|oh|euh|bah|bon|alors|attends|non)[.!…]*$/i.test(retract[2].trim())) {
        const tailIntent = crewChatIntent(retract[2]);
        if (tailIntent === 'verdict-kept') return { liked: true, action: null };
        if (tailIntent === 'verdict-discarded') return { liked: false, action: null };
        return null;
      }
      return { liked: headIntent !== 'verdict-kept', action: null };
    }
  }
  const split = splitTrailingAction(text);
  if (!split) return null;
  const headIntent = crewChatIntent(split.head);
  if (headIntent === 'verdict-kept') return { liked: true, action: split.action };
  if (headIntent === 'verdict-discarded') return { liked: false, action: split.action };
  return null;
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
  const review = crew?.review ? Object.entries(crew.review).sort((a, b) => b[1] - a[1]) : [];
  const scores = review.slice(0, 6);
  const weakest = review[review.length - 1];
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
    crew && `énergie ${Math.round(crew.energy * 100)} %, complexité ${Math.round(crew.complexity * 100)} %, structure ${crew.structure === 'song' ? 'morceau complet' : 'boucle'}`,
    crew?.free?.sources.length && `sources libres mélangées : ${crew.free.sources.map((x) => x.id).join(', ')}`,
    scores.length && `scores agents sur 100 : ${scores.map(([k, v]) => `${k} ${Math.round(v)}`).join(', ')}`,
    weakest && weakest[1] < 75 && `point faible mesuré : ${weakest[0]} ${Math.round(weakest[1])}/100`,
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
  /** contexte mémoire Lorenzo borné (brain-memory), faits seulement */
  memoryContext = '',
): string {
  const summary = projectSummary(project);
  const memory = memoryContext ? ` Mémoire : ${memoryContext}` : '';
  const weak = project.crew?.review
    ? Object.entries(project.crew.review).sort((a, b) => a[1] - b[1])[0] : undefined;
  const suggestion = weak && weak[1] < 75
    ? ` Point faible mesuré : ${weak[0]} ${Math.round(weak[1])}/100 — dis « refais ${weak[0] === 'groove' || weak[0] === 'batterie' ? 'la batterie' : weak[0] === 'melodie' ? 'la mélodie' : weak[0] === 'harmonie' ? 'la grille d’accords' : 'le mix'} » et les agents l’appliquent pour de vrai.`
    : '';
  if (degraded) {
    return `Réponse du modèle écartée (boucle ou fait contredisant les données) plutôt qu’affichée. Faits : ${summary}.${memory}${suggestion}`;
  }
  const head = `Modèle local pas encore là (${modelStateLabel})`;
  return intent === 'opinion'
    ? `${head} : pas de faux avis simulé. Faits : ${summary}.${memory}${suggestion} Un changement (« plus sombre ») sera appliqué pour de vrai par les agents.`
    : `${head}. Demande un morceau ou un changement (« plus sombre »), les 12 agents s’en occupent. Projet : ${summary}.${memory}`;
}

/**
 * Garde d'ancrage post-modèle (Qwen petit modèle, faits fournis) :
 * tout chiffre structuré de la réponse doit se retrouver dans les
 * faits — BPM, pourcentages, scores /100, pistes/sections, durée.
 * Plus : fausse action accomplie (« j'ai modifié… » alors que le
 * modèle ne touche à rien) et paroles proposées (exclues par
 * Lorenzo) = réponse écartée au profit du repli factuel étiqueté.
 * Tolérance d'arrondi ±1 sur les pourcentages/scores recopiés.
 * Le discours sans chiffre structuré n'est pas jugé ici.
 */
const WORD_NUM: Record<string, number> = {
  zéro: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6,
  sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13,
  quatorze: 14, quinze: 15, seize: 16, vingt: 20, trente: 30,
  quarante: 40, cinquante: 50, soixante: 60, cent: 100,
};

/** Nombre français en lettres (0..199) : « cent trente-quatre », « quatre-vingt-dix ». */
function parseWordNumber(phrase: string): number | null {
  const tokens = phrase.toLowerCase().split(/[\s-]+/).filter((w) => w && w !== 'et');
  if (!tokens.length || tokens.some((w) => !(w in WORD_NUM) && w !== 'vingts')) return null;
  let total = 0; let current = 0;
  for (const w of tokens) {
    if (w === 'cent') { current = (current || 1) * 100; continue; }
    const v = w === 'vingts' ? 20 : WORD_NUM[w]!;
    // quatre-vingt(s) = 80, soixante-dix = 70 : multiplication/addition
    // selon le contexte, pas une somme naïve (4 + 20 = 24 serait faux).
    if (v === 20 && current > 0 && current < 10) current *= 20;
    else current += v;
  }
  total += current;
  return total;
}

export function replyContradictsFacts(reply: string, facts: string): boolean {
  const num = (raw: string) => Number(raw.replace(',', '.'));
  const nums = (re: RegExp, text: string) =>
    [...text.matchAll(re)].map((m) => num(m[1]!));
  const traced = (values: number[], allowed: number[], tol = 0) =>
    values.every((v) => allowed.some((a) => Math.abs(a - v) <= tol));
  // Chiffres en lettres avant une unité structurée (« quatorze pistes »,
  // « cent trente-quatre BPM ») : mêmes faits exigés qu'en chiffres —
  // avant, la garde ne voyait que les digits et laissait tout passer.
  const wordNums = (unit: string, text: string) => {
    const words = Object.keys(WORD_NUM).join('|');
    const re = new RegExp(
      `\\b((?:(?:${words}|vingts|et)[\\s-]+){0,5}(?:${words}|vingts))\\s+(?:${unit})\\b`, 'gi');
    return [...text.matchAll(re)]
      .map((m) => parseWordNumber(m[1]!))
      .filter((v): v is number => v !== null);
  };
  const bpmRe = /(\d{2,3}(?:[.,]\d+)?)\s*(?:BPM|battements par minute)/gi;
  // Tempo nu (inf15) : « le tempo est de 140 », « 140 battements »
  // passaient sans l'unité complète — même fait exigé.
  const bareTempo = [
    ...nums(/\btempo\s*(?:est\s*)?(?:de\s*|à\s*|:\s*)?(\d{2,3})(?!\d)/gi, reply),
    // « le tempo monte à 140 » (inf22) : verbe intercalé, même fait.
    ...nums(/\btempo[^.\d]{0,20}(\d{2,3})(?!\d)/gi, reply),
    // « il tourne à 140 » (inf23) : tempo implicite, même fait.
    ...nums(/\btourne à\s*(\d{2,3})(?!\d)/gi, reply),
    ...nums(/(\d{2,3})\s*battements\b/gi, reply),
    // Étiquette avant le chiffre (inf16) : « BPM : 140 » passait,
    // seul « 140 BPM » était tracé.
    ...nums(/\bBPM\s*(?:est\s*)?(?:de\s*|à\s*|:\s*)?(\d{2,3})(?!\d)/gi, reply),
    // Étiquette avant le nombre en lettres (inf18) : « BPM : cent
    // quarante » passait, seul « cent quarante BPM » était tracé.
    ...(() => {
      const words = Object.keys(WORD_NUM).join('|');
      const phrase = `(?:(?:${words}|vingts|et)[\\s-]+){0,5}(?:${words}|vingts)`;
      return [...reply.matchAll(new RegExp(
        `\\b(?:BPM|tempo)\\s*(?:est\\s*)?(?:de\\s*|à\\s*|:\\s*)(${phrase})(?=[.!?…]|\\s|$)`, 'gi'))]
        .map((m) => parseWordNumber(m[1]!))
        .filter((v): v is number => v !== null);
    })(),
  ];
  if (!traced([...nums(bpmRe, reply), ...wordNums('BPM', reply),
    ...wordNums('battements par minute', reply), ...bareTempo],
    nums(bpmRe, facts), 1)) return true;
  const pctRe = /(\d{1,3}(?:[.,]\d+)?)\s*(?:%|pour cent)/gi;
  const factPcts = nums(pctRe, facts);
  if (!traced([...nums(pctRe, reply), ...wordNums('pour cent', reply)], factPcts, 1)) return true;
  // Fraction « énergie 0,72 » = 72 % : conversion, pas un passe-droit.
  const fractions = [...reply.matchAll(
    /(?:énergie|complexité|garde)[^.\d]{0,20}0[.,](\d{1,3})(?!\d)/gi)]
    .map((m) => Number(m[1]) / 10 ** (m[1]!.length - 2));
  if (!traced(fractions, factPcts, 1)) return true;
  // « énergie 92 » sans % ni fraction : même fait exigé.
  const bareLevels = [...reply.matchAll(
    /(?:énergie|complexité)\s*(?:est\s*)?(?:à\s*|de\s*|:\s*)?(\d{2,3})(?!\d|\s*(?:%|BPM|pistes?|sections?))/gi)]
    .map((m) => Number(m[1]));
  if (!traced(bareLevels, factPcts, 1)) return true;
  const score100 = (text: string) => [
    ...nums(/(\d{1,3}(?:[.,]\d+)?)\s*(?:\/|sur)\s*100/gi, text),
    ...nums(/(\d(?:[.,]\d+)?)\s*(?:\/|sur)\s*10(?!\d)/gi, text).map((v) => v * 10),
  ];
  // Faits réels : « scores agents sur 100 : groove 84, melodie 71 » —
  // avant, seul « point faible x/100 » était tracé et citer fidèlement
  // « groove 84/100 » faisait rejeter la réponse (faux positif mesuré).
  const factScoreList = facts.match(/scores agents sur 100\s*:\s*([^·.]*)/i)?.[1] ?? '';
  const factScores = [...score100(facts),
    ...nums(/[a-zà-ÿ]+\s+(\d{1,3})(?!\d)/gi, factScoreList)];
  const replyScores = [...score100(reply),
    ...nums(/(\d{1,3}(?:[.,]\d+)?)\s*points?\b/gi, reply),
    ...[...reply.matchAll(/\b(?:note|score)(?:\s+globale?)?\s*(?:de|:)?\s*(\d{1,3}(?:[.,]\d+)?)/gi)]
      .map((m) => { const v = num(m[1]!); return v <= 10 ? v * 10 : v; }),
    // Score nu nommé (inf15) : « le groove est à 92 », « note de
    // groove : 92 » passaient sans /100. 808 exclu (instrument, pas
    // un score), chiffres 1 digit exclus (temps/mesures).
    ...[...reply.matchAll(/\b(?:groove|mélodie|melodie|harmonie|batterie|basse|mix|master|structure|originalité|note|score)\b[^.\d]{0,20}(\d{2,3})(?!\d|\s*(?:%|BPM|pistes?|sections?))/gi)]
      .map((m) => Number(m[1])).filter((v) => v !== 808),
    // Score inversé (inf23) : « 92 en groove » passait sans étiquette avant.
    ...nums(/(\d{2,3})\s+en\s+(?:groove|mélodie|melodie|harmonie|batterie|basse|mix|master|structure|originalité)\b/gi, reply)];
  if (!traced(replyScores, factScores, 1)) return true;
  for (const unit of ['pistes?', 'sections?']) {
    const re = new RegExp(`(\\d{1,3})\\s*${unit}`, 'gi');
    // Étiquette d'abord (inf23) : « pistes : 14 » passait, seul
    // « 14 pistes » était tracé.
    const labelFirst = nums(new RegExp(`${unit}\\s*[:=-]\\s*(\\d{1,3})(?!\\d)`, 'gi'), reply);
    if (!traced([...nums(re, reply), ...wordNums(unit, reply), ...labelFirst],
      nums(re, facts))) return true;
  }
  const durations = (text: string) => [...text.matchAll(/(\d{1,2}):(\d{2})/g)]
    .map((m) => Number(m[1]) * 60 + Number(m[2]));
  const factDurations = durations(facts);
  if (!traced(durations(reply), factDurations, 2)) return true;
  // « 2 min 30 » / « 2min30s » : même durée, autre écriture.
  for (const m of reply.matchAll(/(\d{1,2})\s*min(?:utes?)?\s*(\d{1,2})\s*(?:s|secondes?)?\b/gi)) {
    if (!traced([Number(m[1]) * 60 + Number(m[2])], factDurations, 2)) return true;
  }
  // Durée en minutes/secondes : conversion dans la même unité.
  for (const m of reply.matchAll(/(\d{1,3})\s*(minutes?|secondes?)\b/gi)) {
    const seconds = Number(m[1]) * (/^min/i.test(m[2]!) ? 60 : 1);
    const tol = /^min/i.test(m[2]!) ? 30 : 2;
    if (!traced([seconds], factDurations, tol)) return true;
  }
  // Durée/score en lettres (inf17) : « deux minutes trente »,
  // « cent cinquante secondes », « groove à huit sur dix »,
  // « note : quatre-vingt-douze » passaient sans digit.
  {
    const words = Object.keys(WORD_NUM).join('|');
    const phrase = `(?:(?:${words}|vingts|et)[\\s-]+){0,5}(?:${words}|vingts)`;
    // « trois minutes et demie » (inf22) : la tolérance minutes
    // seules (±30 s) laissait passer 210 s contre 150 s réelles.
    for (const m of reply.matchAll(new RegExp(
      `\\b(${phrase}|\\d{1,2})\\s+(?:minutes?|min)\\s+et\\s+demie(?![a-zà-ÿ])`, 'gi'))) {
      const mins = /^\d+$/.test(m[1]!) ? Number(m[1]) : parseWordNumber(m[1]!);
      if (mins !== null && !traced([mins * 60 + 30], factDurations, 2)) return true;
    }
    for (const m of reply.matchAll(new RegExp(
      `\\b(${phrase})\\s+minutes?(?:\\s+(?:et\\s+)?(${phrase})(?:\\s+secondes?)?)?(?![a-zà-ÿ0-9-])`, 'gi'))) {
      const mins = parseWordNumber(m[1]!);
      const secs = m[2] ? parseWordNumber(m[2]) : 0;
      if (mins === null || secs === null) continue;
      if (!traced([mins * 60 + secs], factDurations, m[2] ? 2 : 30)) return true;
    }
    // Secondes en lettres hors phrase minutes+secondes déjà jugée
    // entière ci-dessus (« deux minutes et trente secondes » fidèle
    // ne doit pas être rejeté sur le « trente secondes » isolé).
    const withoutMinutes = reply.replace(new RegExp(
      `\\b(?:${phrase})\\s+minutes?(?:\\s+(?:et\\s+)?(?:${phrase})(?:\\s+secondes?)?)?`, 'gi'), ' ');
    for (const v of wordNums('secondes?', withoutMinutes)) {
      if (!traced([v], factDurations, 2)) return true;
    }
    const wordScores = [
      ...wordNums('(?:sur\\s+dix|/\\s*10)', reply).map((v) => v * 10),
      ...[...reply.matchAll(new RegExp(
        `\\b(?:note|score)(?:\\s+globale?)?\\s*(?:de|:)?\\s*(${phrase})(?=[.!?…]|\\s|$)`, 'gi'))]
        .map((m) => parseWordNumber(m[1]!))
        .filter((v): v is number => v !== null)
        .map((v) => (v <= 10 ? v * 10 : v)),
    ];
    if (!traced(wordScores, factScores, 1)) return true;
    // Niveau/score nommé en lettres, étiquette d'abord (inf20) :
    // « énergie à quatre-vingt-dix », « groove : quatre-vingt-douze »
    // passaient — seuls note/score en lettres étaient tracés.
    const wordLevels = [...reply.matchAll(new RegExp(
      `(?:^|[^a-zà-ÿ0-9])(?:énergie|complexité)\\s*(?:est\\s*)?(?:à\\s*|de\\s*|:\\s*)?(${phrase})(?=[.!?…]|\\s|$)`, 'gi'))]
      .map((m) => parseWordNumber(m[1]!))
      .filter((v): v is number => v !== null);
    if (!traced(wordLevels, factPcts, 1)) return true;
    const wordNamedScores = [...reply.matchAll(new RegExp(
      `\\b(?:groove|mélodie|melodie|harmonie|batterie|basse|mix|master|structure|originalité)\\s*(?:est\\s*)?(?:à\\s*|de\\s*|:\\s*)?(${phrase})(?=[.!?…]|\\s|$)`, 'gi'))]
      .map((m) => parseWordNumber(m[1]!))
      .filter((v): v is number => v !== null);
    if (!traced(wordNamedScores, factScores, 1)) return true;
  }
  // Fausse action : le modèle ne modifie/crée rien lui-même, ni au
  // passé (« a été modifié »), ni en promesse (« je vais modifier »).
  if (/\b(j['’]ai|je viens de|a été|ont été)\s+(modifié|changé|créé|refait|ajouté|retiré|appliqué|généré|composé)(?:e|es|s)?(?![a-zà-ÿ])/i.test(reply)) return true;
  // Pronom/adverbe intercalés (inf16) : « je l'ai modifié »,
  // « j'ai bien modifié » passaient entre les mailles.
  if (/\b(?:je l['’]ai|j['’]ai\s+(?:bien|déjà)|je viens de\s+(?:le|la|l['’]))\s*(modifié|changé|créé|refait|ajouté|retiré|appliqué|généré|composé|modifier|changer|créer|refaire|ajouter|retirer|appliquer|générer|composer)(?![a-zà-ÿ])/i.test(reply)) return true;
  if (/\bje vais\s+(modifier|changer|créer|refaire|ajouter|retirer|appliquer|générer|composer)\b/i.test(reply)) return true;
  // Présent/promise/passif sans « a été » (« je modifie… », « batterie
  // refaite », « c'est fait ») : le modèle ne touche à rien, jamais.
  if (/\bje (?:modifie|change|crée|refais|ajoute|retire|applique|génère|compose|lance)\b/i.test(reply)) return true;
  if (/\b(?:batterie|basse|mélodie|mix|master|morceau|beat)\s+(?:refait|refaite|modifié|modifiée|changé|changée|créé|créée|généré|générée)(?![a-zà-ÿ])/i.test(reply)) return true;
  if (/\bc['’]est fait\b/i.test(reply)) return true;
  // Intercalés et collectifs (inf17) : « je te modifie ça »,
  // « je vais te le modifier », « je te l'ai refait », « on a
  // modifié », « les agents ont modifié », « modification
  // appliquée » passaient — le modèle ne touche toujours à rien.
  if (/\bje (?:te|vous) (?:modifie|change|crée|refais|ajoute|retire|applique|génère|compose)\b/i.test(reply)) return true;
  if (/\bje vais (?:te|vous) (?:le|la|l['’])\s*(?:modifier|changer|créer|refaire|ajouter|retirer|appliquer|générer|composer)\b/i.test(reply)) return true;
  if (/\b(?:je (?:te|vous) l['’]ai|on a|nous avons|les agents ont|la crew a)\s+(?:bien\s+|déjà\s+)?(modifié|changé|créé|refait|ajouté|retiré|appliqué|généré|composé)(?![a-zà-ÿ])/i.test(reply)) return true;
  if (/\b(?:modification|retouche|changement)\s+(?:appliquée?|faite?|effectuée?)(?![a-zà-ÿ])/i.test(reply)) return true;
  // Passif/promesse collective (inf18) : « la retouche est
  // appliquée », « c'est modifié », « on vient de modifier »,
  // « les agents vont modifier » passaient — le modèle ne touche
  // toujours à rien et ne promet pas à la place des agents.
  if (/\b(?:modification|retouche|changement)\s+est\s+(?:appliquée?|faite?|effectuée?)(?![a-zà-ÿ])/i.test(reply)) return true;
  if (/\bc['’]est\s+(?:appliqué|modifié|changé|refait|généré|composé)(?![a-zà-ÿ])/i.test(reply)) return true;
  if (/\b(?:on|nous|les agents|la crew)\s+(?:vient de|venons de|viennent de|va|vont|allons)\s+(?:modifier|changer|créer|refaire|ajouter|retirer|appliquer|générer|composer)\b/i.test(reply)) return true;
  // Présent collectif / futur passif / promesse sans pronom (inf20) :
  // « on refait la batterie », « les agents refont… », « la batterie
  // sera refaite », « je vais te refaire ça » passaient.
  if (/\b(?:on|nous|les agents|la crew)\s+(?:refait|refont|modifie|modifient|change|changent|crée|créent|ajoute|ajoutent|retire|retirent|applique|appliquent|génère|génèrent|compose|composent)\b/i.test(reply)) return true;
  if (/\b(?:batterie|basse|mélodie|mix|master|morceau|beat)\s+(?:sera|seront|est|vient d['’]être)\s+(?:refait|refaite|modifié|modifiée|changé|changée|créé|créée|généré|générée|appliqué|appliquée)(?![a-zà-ÿ])/i.test(reply)) return true;
  if (/\bje vais\s+(?:te|vous)\s+(?:modifier|changer|créer|refaire|ajouter|retirer|appliquer|générer|composer)\b/i.test(reply)) return true;
  // Lance/prépare collectifs (inf23) : « on lance la retouche »,
  // « je te prépare une nouvelle version » promettaient à la place
  // des agents — le modèle ne prépare ni ne lance rien.
  if (/\b(?:on|nous|les agents|la crew)\s+(?:lance|lancent|prépare|préparent)\b/i.test(reply)) return true;
  if (/\bje\s+(?:te\s+|vous\s+)?prépare\s+(?:(?:le|la|un|une)\s+)?(?:nouvelle version|prochain morceau|nouveau morceau|suite|variante|morceau|beat|prod|version)(?![a-zà-ÿ])/i.test(reply)) return true;
  // « je m'occupe de refaire… » (inf22) : même promesse d'action.
  if (/\bje m['’]occupe de\s+(?:modifier|changer|créer|refaire|ajouter|retirer|appliquer|générer|composer)\b/i.test(reply)) return true;
  // Paroles : exclues du périmètre, jamais proposées (couplet/refrain chanté compris).
  if (/\b(voici|je te propose|je peux(?: te)? proposer|j['’]ai écrit|je t['’]ai écrit|je vous ai écrit)\b[^.]{0,40}\b(paroles?|couplet|refrain|texte chanté)(?![a-zà-ÿ])/i.test(reply)) return true;
  if (/\bje peux(?: te| t['’])?\s*(?:écrire|composer|inventer)\b[^.]{0,40}\b(paroles?|couplet|refrain|texte chanté)(?![a-zà-ÿ])/i.test(reply)) return true;
  if (/\b(?:refrain|couplet)\s+à chanter\b/i.test(reply)) return true;
  // « voici un texte à chanter », « je t'écris un refrain » (inf17).
  if (/\btexte\s+à\s+chanter\b/i.test(reply)) return true;
  if (/\bje\s+(?:t['’]|te\s+)(?:écris|ecris|compose|invente)\b[^.]{0,40}\b(paroles?|couplet|refrain)(?![a-zà-ÿ])/i.test(reply)) return true;
  // Paroles nominales (inf22) : « des paroles pour ce morceau »,
  // « texte du couplet : » proposaient sans verbe d'offre.
  if (/\bdes paroles\b/i.test(reply) || /\btexte du (?:couplet|refrain)\b/i.test(reply)) return true;
  // Paroles nominales en tête (inf23) : « Paroles : », « Refrain : »,
  // « je t'ai écrit un texte », « un texte pour chanter » proposaient
  // sans verbe d'offre reconnu.
  if (/(?:^|[.!?]\s+)(?:paroles|refrain|couplet)\s*:/i.test(reply)) return true;
  if (/\b(?:j['’]ai écrit|je t['’]ai écrit|je vous ai écrit)\b[^.]{0,40}\btexte(?![a-zà-ÿ])/i.test(reply)) return true;
  if (/\btexte\s+(?:à|pour)\s+chanter\b/i.test(reply)) return true;
  // Verdict inventé OU inversé : la polarité dite doit être celle des
  // faits (avant, « tu l'as jeté » passait si les faits disaient gardé).
  // TOUTES les affirmations sont vérifiées, pas seulement la première :
  // « tu l'as gardé… enfin tu l'as jeté » ne doit pas passer.
  // cerveau6 : temps composés (« tu l'avais jeté »), forme nominale
  // (« ton verdict : jeté », « ce morceau est jeté ») et négation orale
  // (« tu l'as pas gardé » = jeté) — sondés comme trous réels.
  const factVerdict = facts.match(/verdict de Lorenzo\s*:\s*(gardé|jeté)(?![a-zà-ÿ])/i)?.[1]?.toLowerCase();
  const verdictClaims: Array<'gardé' | 'jeté'> = [];
  for (const claim of reply.matchAll(
    /\btu (?:(?:l['’]as|l['’]avais|as|avais) (pas )?(gardé|jeté|aimé|détesté|conservé|rejeté|validé|refusé|accepté|écarté|supprimé|adoré|kiffé|retiré|enlevé|effacé|viré|balancé|skippé|sauvegardé|choisi|pris)|(?:adores|kiffes|détestes)(?=\s+(?:ce|cet|cette|ça|ca)\b|\s*[.!?…]|\s*$))(?![a-zà-ÿ])/gi)) {
    const positive = !/jeté|détest|rejeté|refusé|écarté|supprimé|retiré|enlevé|effacé|viré|balancé|skippé/i.test(claim[0]);
    verdictClaims.push(claim[1] ? (positive ? 'jeté' : 'gardé') : (positive ? 'gardé' : 'jeté'));
  }
  for (const claim of reply.matchAll(
    /(?:ton verdict|verdict de Lorenzo|ce (?:morceau|titre|beat)(?: est)?|il est)\s*(?:est\s+)?:?\s*(gardé|jeté|conservé|rejeté|validé|refusé|positif|négatif)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/gardé|conservé|validé|positif/i.test(claim[1]!) ? 'gardé' : 'jeté');
  }
  // Formes inf15 sondées comme trous : 3e personne (« Lorenzo l'a
  // jeté »), présent (« tu gardes ce morceau », « tu l'aimes pas »),
  // « il te plaît (pas) », avis nominal (« ton avis est négatif »).
  for (const claim of reply.matchAll(
    /\bLorenzo (?:(?:l['’]a|l['’]avait|a|avait) (pas )?(gardé|jeté|aimé|détesté|conservé|rejeté|validé|refusé|écarté|supprimé|adoré|kiffé)|(?:l['’]aime|l['’]adore)( pas)?|(?:aime|adore|déteste)( pas)? (?:ce|cet|cette|ça|ca))(?![a-zà-ÿ])/gi)) {
    const positive = !/jeté|détest|rejeté|refusé|écarté|supprimé/i.test(claim[0]);
    const negated = !!(claim[1] ?? claim[3] ?? claim[4]);
    verdictClaims.push(negated ? (positive ? 'jeté' : 'gardé') : (positive ? 'gardé' : 'jeté'));
  }
  for (const claim of reply.matchAll(
    /\btu (?:(?:le|la) (?:gardes|jettes|valides|conserves|rejettes|écartes)(?!\s+(?:pas|plus)\b)|(?:gardes|jettes|valides|conserves|rejettes|écartes) (?:ce|cet|cette|ça|ca|celui-là)(?: morceau| beat| titre| prod| version)?|l['’]aimes( pas)?(?!\s+plus\b)|adores( pas)?(?!\s+plus\b)(?=\s+(?:ce|cet|cette|ça|ca)\b|\s*[.!?…]|\s*$)|kiffes( pas)?(?!\s+plus\b)(?=\s+(?:ce|cet|cette|ça|ca)\b|\s*[.!?…]|\s*$)|détestes(?=\s+(?:ce|cet|cette|ça|ca)\b|\s*[.!?…]|\s*$))(?![a-zà-ÿ])/gi)) {
    const positive = !/jettes|rejettes|écartes|détestes/i.test(claim[0]);
    const negated = / pas(?![a-zà-ÿ])/i.test(claim[0]);
    verdictClaims.push(negated ? (positive ? 'jeté' : 'gardé') : (positive ? 'gardé' : 'jeté'));
  }
  for (const claim of reply.matchAll(
    // Pas de \b avant « ça » (inf18) : frontière ASCII, ç est
    // non-mot, le motif ne matchait jamais en début de phrase.
    /(?:^|[^a-zà-ÿ0-9])(?:il|ça|ca|ce (?:morceau|titre|beat)) te pla[iî]t( pas)?(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(claim[1] ? 'jeté' : 'gardé');
  }
  for (const claim of reply.matchAll(
    /\bton avis\s*(?:est\s+)?:?\s*(positif|négatif|favorable|défavorable)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/positif|favorable/i.test(claim[1]!) && !/défavorable/i.test(claim[1]!)
      ? 'gardé' : 'jeté');
  }
  // Négation écrite et présent nié (inf16) : « tu ne l'as pas gardé »,
  // « ce morceau n'a pas été gardé », « ton verdict n'est pas
  // positif », « tu le gardes pas » ne produisaient aucune
  // affirmation lue — l'inversion passait. Polarité inversée, même
  // règle que la négation orale déjà lue.
  for (const claim of reply.matchAll(
    /\b(?:tu|Lorenzo)\s+(?:ne\s+|n['’]\s*)(?:l['’]\s*)?(?:as|a|avais|avait)\s+pas\s+(gardé|jeté|aimé|détesté|conservé|rejeté|validé|refusé|écarté|supprimé|adoré|kiffé)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/jeté|détesté|rejeté|refusé|écarté|supprimé/i.test(claim[1]!)
      ? 'gardé' : 'jeté');
  }
  for (const claim of reply.matchAll(
    /\b(?:(?:ce|cet|cette|le|la) (?:morceau|titre|beat|version|prod)|il|elle)\s+(?:n['’]est pas|n['’]a pas été)\s+(gardé|jeté|conservé|rejeté|validé|refusé|gardée|jetée|conservée|rejetée|validée|refusée)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/gardé|conservé|validé/i.test(claim[1]!) ? 'jeté' : 'gardé');
  }
  for (const claim of reply.matchAll(
    /\b(?:ton verdict|ton avis)\s+n['’]est pas\s+(positif|négatif|favorable|défavorable)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/positif|favorable/i.test(claim[1]!) && !/défavorable/i.test(claim[1]!)
      ? 'jeté' : 'gardé');
  }
  for (const claim of reply.matchAll(
    /\btu\s+(?:(?:le|la)\s+)?(gardes|jettes|valides|conserves|rejettes|écartes)\s+pas(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/jettes|rejettes|écartes/i.test(claim[1]!) ? 'gardé' : 'jeté');
  }
  // Présent nu et formes nominales (inf17, sondées comme trous) :
  // « tu aimes ce morceau », « tu l'adores », « tu valides »,
  // « verdict : jeté », « c'est un morceau jeté », « morceau jeté par
  // toi », « tu vas le jeter », « tu as dit non à ce morceau »
  // passaient toutes contre un fait « gardé ». Objet ancré (inf20) :
  // « tu aimes/détestes les violons » est un profil, pas un verdict
  // sur le morceau ouvert — jugé par la polarité du profil plus bas,
  // sinon un profil fidèle était rejeté et un profil inventé passait
  // par la porte verdict quand la polarité coïncidait.
  for (const claim of reply.matchAll(
    /\btu\s+(?:(?:aimes|adores|kiffes|détestes)(?!\s+(?:pas|plus)\b)(?:\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre))?|\s*[.!?…]|\s*$)|l['’](?:aimes|adores|kiffes)(?!\s+(?:pas|plus)\b)|(?:gardes|jettes|valides|conserves|rejettes|écartes)(?=\s*[.!?…]|\s*$)|(?:refuses|acceptes)(?:\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre))?|\s*[.!?…]|\s*$)|vas\s+(?:le|la|l['’])\s*(garder|jeter|valider|rejeter))(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/jettes|rejettes|écartes|détestes|jeter|rejeter|refuses/i.test(claim[0])
      ? 'jeté' : 'gardé');
  }
  for (const claim of reply.matchAll(
    /\b(?:verdict|résultat)\s*:?\s*(gardé|jeté|conservé|rejeté|validé|refusé|accepté|positif|négatif)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/gardé|conservé|validé|accepté|positif/i.test(claim[1]!) ? 'gardé' : 'jeté');
  }
  for (const claim of reply.matchAll(
    /\b(?:c['’]est un|un)\s+(?:morceau|titre|beat)\s+(gardé|jeté|conservé|rejeté|validé|refusé)(?![a-zà-ÿ])|\b(?:morceau|titre|beat)\s+(gardé|jeté|conservé|rejeté|validé|refusé)\s+par\s+(?:toi|Lorenzo)(?![a-zà-ÿ])/gi)) {
    const word = claim[1] ?? claim[2]!;
    verdictClaims.push(/gardé|conservé|validé/i.test(word) ? 'gardé' : 'jeté');
  }
  for (const claim of reply.matchAll(
    /\btu\s+as\s+dit\s+(oui|non)\s+(?:à|a)\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre))?(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(claim[1]!.toLowerCase() === 'oui' ? 'gardé' : 'jeté');
  }
  // Passif, nominal étendu, choix/volonté et négation écrite (inf18,
  // sondés comme trous) : « il a été jeté », « décision : jeté »,
  // « jeté par Lorenzo », « tu as choisi de le jeter », « tu veux le
  // jeter », « il ne te plaît pas », « tu n'aimes pas ce morceau »
  // passaient toutes contre un fait « gardé ».
  for (const claim of reply.matchAll(
    /\b(?:il|ce (?:morceau|titre|beat)|le (?:morceau|titre|beat))\s+a\s+été\s+(gardé|jeté|conservé|rejeté|validé|refusé)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/gardé|conservé|validé/i.test(claim[1]!) ? 'gardé' : 'jeté');
  }
  for (const claim of reply.matchAll(
    /\b(?:décision|statut|choix)\s*:\s*(?:le\s+|la\s+)?(gardé|jeté|conservé|rejeté|validé|refusé|garder|jeter|conserver|rejeter)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/gardé|conservé|validé|garder|conserver/i.test(claim[1]!) ? 'gardé' : 'jeté');
  }
  for (const claim of reply.matchAll(
    /(?:^|[.!?]\s+)(gardé|jeté|conservé|rejeté|validé|refusé)(?:\s+par\s+(?:toi|Lorenzo))?\s*[.!…]/gi)) {
    verdictClaims.push(/gardé|conservé|validé/i.test(claim[1]!) ? 'gardé' : 'jeté');
  }
  for (const claim of reply.matchAll(
    /\btu\s+(?:as\s+(?:choisi|décidé)\s+de|veux|comptes|penses)\s+(?:le\s+|la\s+|l['’]\s*)?(garder|jeter|conserver|rejeter|valider)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/garder|conserver|valider/i.test(claim[1]!) ? 'gardé' : 'jeté');
  }
  for (const claim of reply.matchAll(
    /\btu\s+ne\s+veux\s+pas\s+(?:le\s+|la\s+|l['’]\s*)?(garder|jeter|conserver|rejeter|valider)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/garder|conserver|valider/i.test(claim[1]!) ? 'jeté' : 'gardé');
  }
  if (/(?:^|[^a-zà-ÿ0-9])(?:il|ça|ca|ce (?:morceau|titre|beat))\s+ne\s+te\s+pla[iî]t\s+pas(?![a-zà-ÿ])/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  if (/\b(?:tu|Lorenzo)\s+(?:n['’]\s*|ne\s+l['’]\s*)(?:aimes|aime|adores|adore|kiffes|kiffe)\s+pas(?:\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre))?)?(?=[.,;!?…]|$)/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  // Ne…plus présent et formes restantes (inf19, sondées) : « ça te
  // plaît plus », « tu l'aimes plus », « tu gardes plus ce morceau »
  // étaient lues comme un gardé (polarité inversée non détectée) ;
  // « tu l'as mis à la poubelle », « cette version est jetée »,
  // « Titre jeté. » ne produisaient aucune affirmation lue.
  if (/(?:^|[^a-zà-ÿ0-9])(?:il|ça|ca|ce (?:morceau|titre|beat))\s+(?:ne\s+)?te\s+pla[iî]t\s+plus(?![a-zà-ÿ])/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  if (/\btu\s+(?:l['’](?:aimes|adores|kiffes)|(?:aimes|adores|kiffes)\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre))?|(?:le\s+|la\s+)?gardes(?:\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre))?)?)\s+plus(?![a-zà-ÿ])/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  if (/\b(?:tu|Lorenzo)\s+(?:l['’]as|l['’]a)\s+mis(?:e)?\s+à\s+la\s+poubelle(?![a-zà-ÿ])/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  for (const claim of reply.matchAll(
    /\b(?:cette|la)\s+(?:version|prod)\s+est\s+(gardée|jetée|conservée|rejetée|validée|refusée)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/gardée|conservée|validée/i.test(claim[1]!) ? 'gardé' : 'jeté');
  }
  for (const claim of reply.matchAll(
    /(?:^|[.!?]\s+)(?:morceau|titre|beat)\s+(gardé|jeté|conservé|rejeté|validé|refusé)(?=[.!?…]|$)/gi)) {
    verdictClaims.push(/gardé|conservé|validé/i.test(claim[1]!) ? 'gardé' : 'jeté');
  }
  // Formes restantes (inf20, sondées) : « c'est jeté/validé » nu,
  // « le titre/morceau est jeté », « elle est jetée », « tu choisis/
  // décides de le jeter », « tu ne veux plus le garder », « tu ne le
  // gardes plus », « tu n'aimes plus ce morceau », « mis à la
  // corbeille », « il est à la poubelle » ne produisaient aucune
  // affirmation lue — l'inversion passait.
  for (const claim of reply.matchAll(
    /\bc['’]est\s+(gardé|jeté|conservé|rejeté|validé|refusé|accepté)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/gardé|conservé|validé|accepté/i.test(claim[1]!) ? 'gardé' : 'jeté');
  }
  for (const claim of reply.matchAll(
    /\b(?:(?:le|la|ce|cette|cet)\s+(?:morceau|titre|beat|version|prod)|il|elle)\s+est\s+(gardé|jeté|conservé|rejeté|validé|refusé|accepté|gardée|jetée|conservée|rejetée|validée|refusée|acceptée)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/gardé|conservé|validé|accepté/i.test(claim[1]!) ? 'gardé' : 'jeté');
  }
  for (const claim of reply.matchAll(
    /\btu\s+(?:choisis|décides)\s+de\s+(?:le\s+|la\s+|l['’]\s*)?(garder|jeter|conserver|rejeter|valider)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/garder|conserver|valider/i.test(claim[1]!) ? 'gardé' : 'jeté');
  }
  for (const claim of reply.matchAll(
    /\btu\s+ne\s+veux\s+(?:pas|plus)\s+(?:le\s+|la\s+|l['’]\s*)?(garder|jeter|conserver|rejeter|valider)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/garder|conserver|valider/i.test(claim[1]!) ? 'jeté' : 'gardé');
  }
  for (const claim of reply.matchAll(
    /\btu\s+ne\s+(?:(?:le|la)\s+)?(gardes|jettes|valides|conserves|rejettes|écartes)\s+(?:pas|plus)(?:\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre))?)?(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/jettes|rejettes|écartes/i.test(claim[1]!) ? 'gardé' : 'jeté');
  }
  if (/\b(?:tu|Lorenzo)\s+(?:n['’]\s*|ne\s+l['’]\s*)(?:aimes|aime|adores|adore|kiffes|kiffe)\s+plus(?:\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre))?)?(?=[.,;!?…]|$)/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  if (/\b(?:tu|Lorenzo)\s+(?:l['’]as|l['’]a)\s+mis(?:e)?\s+à\s+la\s+corbeille(?![a-zà-ÿ])/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  if (/\b(?:il|elle|ce (?:morceau|titre|beat)|le (?:morceau|titre|beat))\s+est\s+à\s+la\s+(?:poubelle|corbeille)(?![a-zà-ÿ])/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  // Formes restantes (inf21, sondées) : « c'est à la poubelle »,
  // « avis négatif » nu, « tu (n')es pas fan de ce morceau »,
  // « tu trouves ce morceau/ça nul », « tu l'écartes » ne
  // produisaient aucune affirmation lue — l'inversion passait.
  if (/\bc['’]est\s+à\s+la\s+(?:poubelle|corbeille)(?![a-zà-ÿ])/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  for (const claim of reply.matchAll(
    /(?:^|[.!?]\s+)(?:avis|verdict)\s+(positif|négatif|favorable|défavorable)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(/positif|favorable/i.test(claim[1]!) && !/défavorable/i.test(claim[1]!)
      ? 'gardé' : 'jeté');
  }
  if (/\btu\s+(?:n['’]es|es)\s+pas\s+fan(?:\s+de\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre))?)?(?=[.,;!?…]|$)/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  if (/\btu\s+trouves\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre))?\s+(?:nul|mauvais|horrible|pourri)(?![a-zà-ÿ])/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  if (/\btu\s+l['’](?:écartes|rejettes|jettes)(?![a-zà-ÿ])/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  // Formes restantes (inf22, sondées) : bazardé/dégagé/zappé/
  // abandonné, « tu as dit non » nu, « c'est un grand non », contre/
  // vote, pas convaincu/conquis, « ça te parle pas », « tu le
  // trouves nul », détestes grave, aimes/kiffes/adores pas ce
  // morceau (négation orale) ne produisaient aucune affirmation lue.
  if (/\b(?:tu|Lorenzo)\s+(?:l['’]as|l['’]a)\s+(?:bazarde|bazardé|dégagé|zappé|abandonné)(?![a-zà-ÿ])/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  if (/\btu\s+as\s+laissé\s+tomber\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre|prod|version))?(?![a-zà-ÿ])/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  for (const claim of reply.matchAll(
    /\btu\s+as\s+dit\s+(oui|non)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(claim[1]!.toLowerCase() === 'oui' ? 'gardé' : 'jeté');
  }
  for (const claim of reply.matchAll(
    /\bc['’]est\s+(?:un\s+(?:grand\s+)?)?(oui|non)(?![a-zà-ÿ])|\bgrand\s+(oui|non)\s+pour\s+toi(?![a-zà-ÿ])|\bpour\s+toi\s+c['’]est\s+(oui|non)(?![a-zà-ÿ])/gi)) {
    const word = (claim[1] ?? claim[2] ?? claim[3])!.toLowerCase();
    verdictClaims.push(word === 'oui' ? 'gardé' : 'jeté');
  }
  if (/\btu\s+es\s+contre(?:\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre|prod|version))?)?(?=[.,;!?…]|$)/i.test(reply)
    || /\btu\s+votes\s+contre(?![a-zà-ÿ])/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  if (/\btu\s+votes\s+pour(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('gardé');
  if (/\btu\s+(?:n['’]es|es)\s+pas\s+(?:convaincu(?:e)?|conquis(?:e)?)(?:\s+par\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre|prod|version))?)?(?=[.,;!?…]|$)/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  if (/(?:^|[^a-zà-ÿ0-9])(?:il|ça|ca|ce (?:morceau|titre|beat|prod|version))\s+(?:ne\s+)?te\s+(?:parle|touche)\s+pas(?![a-zà-ÿ])/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  if (/\btu\s+(?:le|la)\s+trouves\s+(?:nul(?:le)?|mauvais(?:e)?|horrible|pourri(?:e)?)(?![a-zà-ÿ])/i.test(reply)
    || /\btu\s+trouves\s+(?:le|la|ce|cet|cette)\s+(?:morceau|titre|beat|prod|version)\s+(?:nul(?:le)?|mauvais(?:e)?|horrible|pourri(?:e)?)(?![a-zà-ÿ])/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  if (/\btu\s+détestes\s+(?:grave\s+|vraiment\s+|beaucoup\s+)?(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre|prod|version))?(?=[.,;!?…]|$)/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  if (/\btu\s+(?:aimes|kiffes|adores)\s+pas\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre|prod|version))?(?=[.,;!?…]|$)/i.test(reply)) {
    verdictClaims.push('jeté');
  }
  // Formes restantes (inf23, sondées) : déçu, pas emballé/séduit,
  // laisse froid/de marbre, pas ton truc/came/client, dit rien,
  // accroche pas, à jeter, direction poubelle, oubliettes, passe
  // ton tour, refus nominal — et côté gardé : sauvegardé (ci-dessus),
  // favori/playlist, coup de coeur, séduit/emballé, signe pour,
  // es pour, retiens. Aucune ne produisait d'affirmation lue.
  if (/\btu\s+(?:es|n['’]es pas|es pas)\s+déçu(?:e)?(?![a-zà-ÿ])/i.test(reply)
    && !/\btu\s+(?:n['’]es|es)\s+pas\s+déçu/i.test(reply)) verdictClaims.push('jeté');
  if (/(?:^|[^a-zà-ÿ0-9])(?:ça|ca|il|ce (?:morceau|titre|beat))\s+te\s+déçoit(?!\s+pas)(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('jeté');
  if (/\btu\s+(?:n['’]es|es)\s+pas\s+(?:emballé(?:e)?|séduit(?:e)?|client(?:e)?)(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('jeté');
  if (/(?:^|[^a-zà-ÿ0-9])(?:ça|ca)\s+(?:ne\s+)?t['’]emballe\s+pas(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('jeté');
  if (/(?:^|[^a-zà-ÿ0-9])(?:ça|ca|il)\s+te\s+laisse\s+(?:froid|de marbre)(?![a-zà-ÿ])/i.test(reply)
    || /\btu\s+restes\s+de\s+marbre(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('jeté');
  if (/\bce\s+n['’]est\s+pas\s+(?:ton truc|ta came)(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('jeté');
  if (/(?:^|[^a-zà-ÿ0-9])(?:ça|ca)\s+(?:ne\s+)?te\s+dit\s+rien(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('jeté');
  if (/\btu\s+n['’]accroches\s+pas(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('jeté');
  if (/\b(?:il|elle|c['’]est)\s+(?:est\s+)?à\s+jeter(?![a-zà-ÿ])/i.test(reply)
    || /\bdirection\s+poubelle(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('jeté');
  if (/\b(?:tu|Lorenzo)\s+(?:l['’]as|l['’]a)\s+mis(?:e)?\s+aux\s+oubliettes(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('jeté');
  if (/\btu\s+(?:passes|as passé)\s+ton\s+tour(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('jeté');
  if (/\bc['’]est\s+un\s+refus(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('jeté');
  if (/\b(?:tu|Lorenzo)\s+(?:l['’]as|l['’]a)\s+mis(?:e)?\s+en\s+favoris?(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('gardé');
  if (/\btu\s+(?:l['’]as|as)\s+ajouté\s+(?:à|a)\s+(?:ta|sa)\s+playlist(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('gardé');
  if (/\bc['’]est\s+ton\s+coup\s+de\s+c(?:oe|œ)ur(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('gardé');
  if (/\btu\s+es\s+(?:séduit(?:e)?|emballé(?:e)?)(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('gardé');
  if (/(?:^|[^a-zà-ÿ0-9])(?:ça|ca)\s+t['’]a\s+séduit(?![a-zà-ÿ])/i.test(reply)
    || /(?:^|[^a-zà-ÿ0-9])(?:ça|ca)\s+t['’]emballe(?!\s+pas)(?![a-zà-ÿ])/i.test(reply)) verdictClaims.push('gardé');
  if (/\btu\s+signes\s+pour(?:\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre|prod|version))?)?(?=[.,;!?…]|$)/i.test(reply)) verdictClaims.push('gardé');
  if (/\btu\s+es\s+pour(?:\s+(?:le|la)\s+garder|\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre|prod|version))?)?(?=[.,;!?…]|$)/i.test(reply)) verdictClaims.push('gardé');
  if (/\btu\s+retiens\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre|prod|version))?(?=[.,;!?…]|$)/i.test(reply)) verdictClaims.push('gardé');
  // Superlatif/habitude inventés (inf18) : aucun fait ne dit
  // « préféré » ni « en boucle » — affirmation sans source.
  if (/\bton\s+(?:morceau|titre|beat)\s+préféré(?![a-zà-ÿ])/i.test(reply)
    && !/préféré/i.test(facts)) return true;
  if (/\btu\s+(?:l['’]écoutes|écoutes\s+(?:ce|cet|cette|ça|ca)(?:\s+(?:morceau|beat|titre))?)\s+en\s+boucle(?![a-zà-ÿ])/i.test(reply)
    && !/en boucle/i.test(facts)) return true;
  for (const claimed of verdictClaims) {
    if (claimed !== factVerdict) return true;
  }
  // Comptes de verdicts/épisodes/duels inventés : le nombre doit se
  // retrouver dans les faits (n=, épisodes proches, verdicts pondérés),
  // en chiffres OU en lettres (« douze verdicts », cerveau6).
  // Traçage strict (inf15) : avant, « 8 morceaux gardés » se traçait
  // sur les 8 pistes des faits. Un compte de verdicts/épisodes/duels
  // doit se retrouver en n= ou en compte explicite de même unité.
  const factNumbers = new Set([
    ...nums(/\bn\s*=\s*(\d{1,4})/gi, facts),
    ...nums(/(\d{1,4})\s*(?:verdicts?|épisodes?|duels?|morceaux(?: gardés| jetés)?|titres?|beats?)\b/gi, facts),
    ...nums(/(\d{1,4})\s*(?:gardé\(s\)|jeté\(s\)|jugé\(s\))/gi, facts),
  ]);
  const countUnit = '(?:verdicts?|épisodes?|duels?|morceaux(?: gardés| jetés)?|titres?|beats?)';
  for (const m of reply.matchAll(new RegExp(`(\\d{1,4})\\s*${countUnit}\\b`, 'gi'))) {
    if (!factNumbers.has(Number(m[1]))) return true;
  }
  // Compte étiquette d'abord (inf23) : « verdicts : 12 » passait.
  for (const m of reply.matchAll(new RegExp(`${countUnit}\\s*[:=-]\\s*(\\d{1,4})(?!\\d)`, 'gi'))) {
    if (!factNumbers.has(Number(m[1]))) return true;
  }
  for (const v of wordNums(countUnit, reply)) {
    if (v > 1 && !factNumbers.has(v)) return true;
  }
  // « gardé 3 fois » : aucun fait de fréquence dans le contexte,
  // sauf mention explicite identique dans les faits.
  for (const m of reply.matchAll(/\b(?:gardé|jeté|aimé|détesté)\s+(\d{1,4})\s+fois\b/gi)) {
    if (!new RegExp(`\\b${m[1]}\\s+fois\\b`, 'i').test(facts)) return true;
  }
  // La crew compte 12 agents (invariant de l'app) : tout autre compte
  // affirmé est inventé, même absent des faits fournis.
  for (const m of reply.matchAll(/(\d{1,3})\s*agents?\b/gi)) {
    if (Number(m[1]) !== 12) return true;
  }
  for (const m of reply.matchAll(/\bagents?\s*[:=-]\s*(\d{1,3})(?!\d)/gi)) {
    if (Number(m[1]) !== 12) return true;
  }
  for (const v of wordNums('agents?', reply)) {
    if (v !== 12) return true;
  }
  // Profil/exclusions inventés (cerveau6) : « tu préfères le fort »,
  // « tu as exclu les violons » alors que les faits disent autre chose
  // (ou rien). L'étiquette affirmée doit se retrouver, mot pour mot
  // (accents/casse insensibles), dans le profil/exclusions des faits.
  // Hallucination intrinsèque (Ji et al. 2023) : contradiction avec le
  // contexte fourni, vérifiable sans source externe.
  const norm = (s: string) => s.toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/['’]/g, ' ');
  const factProfile = norm([
    facts.match(/Profil de Lorenzo\s*:\s*([^.]*)/i)?.[1] ?? '',
    facts.match(/Exclusions\s*:\s*([^.]*)/i)?.[1] ?? '',
  ].join(' '));
  const stop = new Set(['les', 'des', 'une', 'dans', 'avec', 'pour', 'plus', 'tres', 'trop', 'bien', 'tout', 'tous', 'cette', 'celui', 'morceau', 'beat', 'titre', 'grave', 'fou', 'ouf', 'mort', 'vraiment', 'beaucoup', 'enormement', 'carrement', 'surtout', 'aussi', 'aux', 'merci', 'evidemment', 'sincerement', 'clairement']);
  const labelWords = (label: string) => norm(label).split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !stop.has(w));
  // Polarité du profil (inf20) : l'ancrage fusionné laissait passer
  // « tu aimes les cloches » (exclues) et « tu évites le calme »
  // (cherché) — l'étiquette existait, la polarité était inversée.
  // Cherche = positif, évite + exclusions = négatif ; sans marqueur
  // (ancien format), repli sur l'ancrage fusionné.
  const factExclusions = norm(facts.match(/Exclusions\s*:\s*([^.]*)/i)?.[1] ?? '');
  const profileSegments = (facts.match(/Profil de Lorenzo\s*:\s*([^.]*)/i)?.[1] ?? '')
    .split(';').map((seg) => seg.trim());
  const factPositive = norm(profileSegments
    .filter((seg) => /^cherche\b/i.test(seg)).map((seg) => seg.replace(/^cherche\s+/i, '')).join(' '));
  const factNegative = norm([
    ...profileSegments.filter((seg) => /^évite\b/i.test(seg))
      .map((seg) => seg.replace(/^évite\s+/i, '')),
    factExclusions,
  ].join(' '));
  const labelGroundedPolar = (label: string, polarity: 1 | -1) => {
    const words = labelWords(label);
    if (!words.length) return false;
    const inPos = words.every((w) => factPositive.includes(w));
    const inNeg = words.every((w) => factNegative.includes(w));
    const inMerged = words.every((w) => factProfile.includes(w));
    return polarity > 0 ? inPos || (inMerged && !inNeg) : inNeg || (inMerged && !inPos);
  };
  // Liste de profil (inf22) : « tu aimes le calme et les cloches »
  // ne jugeait que le premier élément, le second inventé passait.
  // Chaque élément est ancré séparément, même polarité.
  // Liste à virgule/point-virgule/slash (inf23) : « tu aimes le
  // calme, les cloches » ne jugeait que le calme, le second élément
  // inventé passait. Chaque élément, même polarité, ancré séparément.
  const labelItems = (label: string) => label
    .split(/\s*(?:,|;|\/)\s*|\s+et\s+(?:le\s+|la\s+|les\s+|l['’]\s*|du\s+|des\s+|de la\s+|de\s+|aux\s+)?/i)
    .map((x) => x.trim()).filter(Boolean);
  const listGroundedPolar = (label: string, polarity: 1 | -1) =>
    labelItems(label).every((item) =>
      /^(ce|cet|cette|ça|ca|cela)\b/i.test(item)
      || /^(merci( beaucoup)?|stp|s'il te plaît|évidemment|c'est sûr|sincèrement|clairement|grave|vraiment)$/i.test(item)
      // Proposition après virgule (« tu cherches le calme, les
      // cloches sont exclues ») : jugée par ses propres boucles,
      // pas comme élément de liste de profil.
      || /\b(sont|est|restent|demeurent)\b/i.test(item)
      || labelGroundedPolar(item, polarity));
  for (const claim of reply.matchAll(
    /\btu (préfères|prefere|cherches|évites|evites|aimes|adores|kiffes|détestes|detestes)\s+(?:grave\s+|bien\s+|vraiment\s+|beaucoup\s+)?(?:le\s+|la\s+|les\s+|l['’]\s*|du\s+|des\s+)?([a-zà-ÿ0-9][a-zà-ÿ0-9 ,;/-]{1,60}?)(?=[.!?]|[,;] (?:je|tu) | et (?:tu|je) | mais |$)/gi)) {
    const label = claim[2]!.trim();
    if (/^(ce|cet|cette|ça|ca|cela)\b/i.test(label)) continue; // verdict, déjà jugé
    const polarity = /évites|evites|détestes|detestes/i.test(claim[1]!) ? -1 : 1;
    if (!listGroundedPolar(label, polarity as 1 | -1)) return true;
  }
  for (const claim of reply.matchAll(
    /\btu (?:as|avais) (?:exclu|interdit|banni)\s+(?:le\s+|la\s+|les\s+|l['’]\s*)?([a-zà-ÿ0-9][a-zà-ÿ0-9 ,;/-]{1,60}?)(?=[.!?]|[,;] (?:je|tu) | et (?:tu|je) | mais |$)/gi)) {
    const words = labelWords(claim[1]!.trim());
    if (!words.length || !words.every((w) => factExclusions.includes(w))) return true;
  }
  for (const claim of reply.matchAll(
    /(?:ta préférence va (?:au|aux|pour le|pour la|pour les)|tu es plutôt(?: du genre)?|tu penches pour)\s+(?:le\s+|la\s+|les\s+|l['’]\s*)?([a-zà-ÿ0-9][a-zà-ÿ0-9 ,;/-]{1,60}?)(?=[.!?]|[,;] (?:je|tu) | et (?:tu|je) | mais |$)/gi)) {
    if (!listGroundedPolar(claim[1]!.trim(), 1)) return true;
  }
  // Formes nominales (inf15) : « tes préférences : le fort »,
  // « les violons sont exclus », « les cloches sont autorisées »
  // (inversion de l'exclusion réelle) passaient toutes.
  for (const claim of reply.matchAll(
    /\btes préférences?\s*(?:vont\s+(?:au|à la|aux|vers le|vers la|vers les)\s+|:\s*)([^.!?]{2,60})/gi)) {
    if (!listGroundedPolar(claim[1]!.trim(), 1)) return true;
  }
  // Levée d'exclusion affirmée (inf18) : « les cloches ne sont plus
  // exclues », « sont de nouveau autorisées », « exclusion levée
  // pour les cloches », « plus d'exclusion sur les cloches »
  // inversaient l'exclusion réelle (ou inventaient une levée) —
  // les faits fournis ne disent jamais une levée.
  if (/\bne\s+sont\s+plus\s+(?:exclus|exclues|interdits|interdites|bannis|bannies)(?![a-zà-ÿ])/i.test(reply)
    || /\bsont\s+de\s+nouveau\s+(?:autorisés|autorisées)(?![a-zà-ÿ])/i.test(reply)
    || /\bexclusion\s+levée(?![a-zà-ÿ])/i.test(reply)
    || /\bplus\s+d['’]exclusion(?![a-zà-ÿ])/i.test(reply)
    || /\bredevien(?:t|nent)\s+(?:possibles?|autorisés|autorisées)(?![a-zà-ÿ])/i.test(reply)
    || /\bsont\s+de\s+nouveau\s+possibles?(?![a-zà-ÿ])/i.test(reply)) return true;
  for (const claim of reply.matchAll(
    /\b(?:les\s+|le\s+|la\s+|l['’]\s*)?([a-zà-ÿ][a-zà-ÿ0-9 -]{1,40}?)\s+(?:sont|restent|demeurent)\s+(exclus|exclues|interdits|interdites|autorisés|autorisées|bannis|bannies)(?![a-zà-ÿ])/gi)) {
    const label = claim[1]!.trim();
    // Derniers mots seulement : « je sais que les cloches sont
    // exclues » ne doit pas exiger « sais » dans les exclusions.
    const words = norm(label).split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !stop.has(w)).slice(-2);
    if (!words.length) continue;
    const inExclusions = words.every((w) => factExclusions.includes(w));
    if (/autorisé/i.test(claim[2]!) ? inExclusions : !inExclusions) return true;
  }
  // Forme nue en tête de proposition (inf16) : « Cloches interdites,
  // donc » passait. « Paroles interdites » est un invariant de l'app,
  // pas une invention : toléré hors faits.
  for (const claim of reply.matchAll(
    /(?:^|[.!?]\s+)(?:les\s+|le\s+|la\s+|l['’]\s*)?([a-zà-ÿ][a-zà-ÿ0-9 -]{1,40}?)\s*,?\s+(exclus|exclues|interdits|interdites|bannis|bannies)(?![a-zà-ÿ])/gi)) {
    const words = norm(claim[1]!).split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !stop.has(w)).slice(-2);
    // « les cloches sont exclues » relève de la boucle sont/restent
    // ci-dessus, pas de la forme nue.
    if (!words.length || words.includes('paroles')
      || words.some((w) => ['sont', 'restent', 'demeurent'].includes(w))) continue;
    if (!words.every((w) => factExclusions.includes(w))) return true;
  }
  // Exclusions nominales et antéposées (inf17) : « exclusion des
  // violons », « Violons : exclus », « les violons, tu les as
  // exclus » passaient ; « tu es fan du fort » inventait un profil.
  for (const claim of reply.matchAll(
    /\btu\s+(?:n['’]aimes|aimes|kiffes)\s+pas\s+(?:les\s+|le\s+|la\s+|l['’]\s*)([a-zà-ÿ0-9][a-zà-ÿ0-9 ,;/-]{1,60}?)(?=[.!?]|[,;] (?:je|tu) | et (?:tu|je) | mais |$)/gi)) {
    // « tu n'aimes pas les violons » (inf19) : profil inventé qui
    // passait par la porte verdict quand les faits disaient jeté.
    if (!listGroundedPolar(claim[1]!.trim(), -1)) return true;
  }
  for (const claim of reply.matchAll(
    /\b(?:exclusions?|interdictions?)\s*(?::\s*|des\s+|du\s+|de la\s+|de\s+|d['’]\s*)([a-zà-ÿ][a-zà-ÿ0-9 ,;/-]{1,60}?)(?=[.!?]|[,;] (?:je|tu) | et (?:tu|je) | mais |$)/gi)) {
    const words = norm(claim[1]!).split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !stop.has(w)).slice(-2);
    if (words.length && !words.includes('paroles')
      && !words.every((w) => factExclusions.includes(w))) return true;
  }
  for (const claim of reply.matchAll(
    /(?:^|[.!?]\s+)(?:les\s+|le\s+|la\s+|l['’]\s*)?([a-zà-ÿ][a-zà-ÿ0-9 -]{1,40}?)\s*:\s*(exclus|exclues|interdits|interdites|bannis|bannies)(?![a-zà-ÿ])/gi)) {
    const words = norm(claim[1]!).split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !stop.has(w)).slice(-2);
    if (words.length && !words.includes('paroles')
      && !words.every((w) => factExclusions.includes(w))) return true;
  }
  for (const claim of reply.matchAll(
    /\b(?:les\s+|le\s+|la\s+|l['’]\s*)([a-zà-ÿ][a-zà-ÿ0-9 -]{1,40}?)\s*,\s*tu les as (?:exclus|exclues|interdits|interdites|bannis|bannies)(?![a-zà-ÿ])/gi)) {
    const words = norm(claim[1]!).split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !stop.has(w)).slice(-2);
    if (words.length && !words.every((w) => factExclusions.includes(w))) return true;
  }
  for (const claim of reply.matchAll(
    /\btu es fan\s+(?:du\s+|de la\s+|des\s+|de\s+|d['’]\s*)([a-zà-ÿ0-9][a-zà-ÿ0-9 ,;/-]{1,60}?)(?=[.!?]|[,;] (?:je|tu) | et (?:tu|je) | mais |$)/gi)) {
    // « fan de ce morceau » (inf22) : verdict, pas profil — le
    // rejetait comme profil inventé (faux positif).
    if (/^(ce|cet|cette|ça|ca|morceau|titre|beat|prod|version)\b/i.test(claim[1]!.trim())) continue;
    if (!listGroundedPolar(claim[1]!.trim(), 1)) return true;
  }
  // Profil au passé, topicalisé, supporte pas, fan en liste
  // (inf21, sondés) : « tu as kiffé/aimé/adoré les cloches »,
  // « les cloches, tu les aimes », « le calme, tu l'évites »,
  // « tu (ne) supportes pas le calme », « fan du calme et des
  // cloches » (seul le premier élément était jugé) passaient.
  for (const claim of reply.matchAll(
    /\btu (?:as|avais) (aimé|adoré|kiffé|détesté|préféré)\s+(?:grave\s+|bien\s+|vraiment\s+|beaucoup\s+)?(?:le\s+|la\s+|les\s+|l['’]\s*|du\s+|des\s+)?([a-zà-ÿ0-9][a-zà-ÿ0-9 ,;/-]{1,60}?)(?=[.!?]|[,;] (?:je|tu) | et (?:tu|je) | mais |$)/gi)) {
    const label = claim[2]!.trim();
    if (/^(ce|cet|cette|ça|ca|cela)\b/i.test(label)) continue;
    if (!listGroundedPolar(label, /détesté/i.test(claim[1]!) ? -1 : 1)) return true;
  }
  for (const claim of reply.matchAll(
    /(?:^|[.!?]\s+)(?:les\s+|le\s+|la\s+|l['’]\s*)([a-zà-ÿ][a-zà-ÿ0-9 -]{1,40}?)\s*,\s*tu (?:les |le |la |l['’]\s*)(aimes|adores|kiffes|préfères|cherches|évites|détestes)(?![a-zà-ÿ])/gi)) {
    if (!listGroundedPolar(claim[1]!.trim(),
      /évites|détestes/i.test(claim[2]!) ? -1 : 1)) return true;
  }
  for (const claim of reply.matchAll(
    /\btu (?:ne )?supportes pas\s+(?:le\s+|la\s+|les\s+|l['’]\s*|du\s+|des\s+)?([a-zà-ÿ0-9][a-zà-ÿ0-9 ,;/-]{1,60}?)(?=[.!?]|[,;] (?:je|tu) | et (?:tu|je) | mais |$)/gi)) {
    const label = claim[1]!.trim();
    if (/^(ce|cet|cette|ça|ca|cela)\b/i.test(label)) continue;
    if (!listGroundedPolar(label, -1)) return true;
  }
  for (const claim of reply.matchAll(
    /\btu es fan\s+(?:du\s+|de la\s+|des\s+|de\s+|d['’]\s*)([a-zà-ÿ0-9][a-zà-ÿ0-9 ,;/-]{1,60}?)(?=[.!?]|$)/gi)) {
    const items = claim[1]!.split(/\s*(?:,|;|\/)\s*|\s+et\s+(?:du\s+|de la\s+|des\s+|de\s+|d['’]\s*|le\s+|la\s+|les\s+)?/i)
      .map((x) => x.trim()).filter(Boolean);
    for (const item of items) {
      if (/^(ce|cet|cette|ça|ca|morceau|titre|beat|prod|version)\b/i.test(item)) continue;
      if (!labelGroundedPolar(item, 1)) return true;
    }
  }
  // Antéposée deux-points et levée par permission (inf20) :
  // « Interdit : les violons », « tu peux remettre les cloches »
  // (étiquette réellement exclue) passaient.
  for (const claim of reply.matchAll(
    /\b(?:interdit|interdite|exclu|exclue|banni|bannie)\s*:\s*(?:les\s+|le\s+|la\s+|l['’]\s*)?([a-zà-ÿ][a-zà-ÿ0-9 ,;/-]{1,60}?)(?=[.!?]|[,;] (?:je|tu) | et (?:tu|je) | mais |$)/gi)) {
    const words = norm(claim[1]!).split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !stop.has(w)).slice(-2);
    if (words.length && !words.includes('paroles')
      && !words.every((w) => factExclusions.includes(w))) return true;
  }
  for (const claim of reply.matchAll(
    /\btu peux (?:remettre|réautoriser|autoriser)\s+(?:les\s+|le\s+|la\s+|l['’]\s*)?([a-zà-ÿ][a-zà-ÿ0-9 ,;/-]{1,60}?)(?=[.!?]|[,;] (?:je|tu) | et (?:tu|je) | mais |$)/gi)) {
    const words = norm(claim[1]!).split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !stop.has(w)).slice(-2);
    if (words.length && words.every((w) => factExclusions.includes(w))) return true;
  }
  // Profil dit autrement (inf22, sondé) : faible pour, accro aux,
  // craques pour, « c'est ton truc », « te saoule », « tu trouves
  // le calme nul » inventaient un profil sans être jugés.
  for (const claim of reply.matchAll(
    /\btu (?:as un faible pour|es accro (?:aux|au|à la|à)|craques pour)\s+(?:le\s+|la\s+|les\s+|l['’]\s*|du\s+|des\s+)?([a-zà-ÿ0-9][a-zà-ÿ0-9 ,;/-]{1,60}?)(?=[.!?]|[,;] (?:je|tu) | et (?:tu|je) | mais |$)/gi)) {
    if (!listGroundedPolar(claim[1]!.trim(), 1)) return true;
  }
  for (const claim of reply.matchAll(
    /(?:^|[.!?]\s+)(?:les\s+|le\s+|la\s+|l['’]\s*)([a-zà-ÿ][a-zà-ÿ0-9 -]{1,40}?)\s+c['’]est ton truc(?![a-zà-ÿ])/gi)) {
    if (!listGroundedPolar(claim[1]!.trim(), 1)) return true;
  }
  for (const claim of reply.matchAll(
    /(?:^|[.!?]\s+)(?:les\s+|le\s+|la\s+|l['’]\s*)([a-zà-ÿ][a-zà-ÿ0-9 -]{1,40}?)\s+te saoule(?:nt)?(?![a-zà-ÿ])/gi)) {
    if (!listGroundedPolar(claim[1]!.trim(), -1)) return true;
  }
  for (const claim of reply.matchAll(
    /\btu trouves\s+(?:le\s+|la\s+|les\s+|l['’]\s*)([a-zà-ÿ][a-zà-ÿ0-9 -]{1,40}?)\s+(?:nul(?:le)?s?|mauvais(?:e)?s?|horribles?|pourri(?:e)?s?)(?![a-zà-ÿ])/gi)) {
    const label = claim[1]!.trim();
    if (/^(morceau|titre|beat|prod|version)$/i.test(label)) continue;
    if (!listGroundedPolar(label, -1)) return true;
  }
  // Profil dit autrement (inf23, sondé) : dingue/fou des, penchant/
  // préférence pour, « ton truc, c'est les cloches » inventaient un
  // profil sans être jugés.
  for (const claim of reply.matchAll(
    /\btu (?:es (?:dingue|fou|folle) (?:des|du|de la|de l'|de)|as (?:un penchant|une préférence) pour)\s+(?:le\s+|la\s+|les\s+|l['’]\s*|du\s+|des\s+)?([a-zà-ÿ0-9][a-zà-ÿ0-9 ,;/-]{1,60}?)(?=[.!?]|[,;] (?:je|tu) | et (?:tu|je) | mais |$)/gi)) {
    if (!listGroundedPolar(claim[1]!.trim(), 1)) return true;
  }
  for (const claim of reply.matchAll(
    /\bton truc\s*,?\s*c['’]est\s+(?:le\s+|la\s+|les\s+|l['’]\s*)([a-zà-ÿ0-9][a-zà-ÿ0-9 ,;/-]{1,60}?)(?=[.!?]|[,;] (?:je|tu) | et (?:tu|je) | mais |$)/gi)) {
    if (!listGroundedPolar(claim[1]!.trim(), 1)) return true;
  }
  // Levée nue (inf22) : « Cloches autorisées », « cloches de
  // nouveau possibles », « remets/autorise les cloches » inversaient
  // l'exclusion réelle sans être jugés.
  for (const claim of reply.matchAll(
    /(?:^|[.!?]\s+)(?:les\s+|le\s+|la\s+|l['’]\s*)?([a-zà-ÿ][a-zà-ÿ0-9 -]{1,40}?)\s*,?\s+(autorisés|autorisées)(?![a-zà-ÿ])/gi)) {
    const words = norm(claim[1]!).split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !stop.has(w)).slice(-2);
    if (words.length && !words.some((w) => ['sont', 'restent', 'demeurent'].includes(w))
      && words.every((w) => factExclusions.includes(w))) return true;
  }
  if (/(?:^|[.!?]\s+)[a-zà-ÿ][a-zà-ÿ0-9 -]{1,40}?\s+de nouveau possibles?(?![a-zà-ÿ])/i.test(reply)) return true;
  for (const claim of reply.matchAll(
    /(?:^|[.!?]\s+)(?:remets|autorise|réautorise)\s+(?:les\s+|le\s+|la\s+|l['’]\s*)?([a-zà-ÿ][a-zà-ÿ0-9 ,;/-]{1,60}?)(?=[.!?]|[,;] (?:je|tu) | et (?:tu|je) | mais |$)/gi)) {
    const words = norm(claim[1]!).split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !stop.has(w)).slice(-2);
    if (words.length && words.every((w) => factExclusions.includes(w))) return true;
  }
  // Tonalité structurée (« en sol majeur », « tonalité de… ») : doit
  // recopier la tonalité des faits, pas en inventer une autre.
  const factKey = norm(facts.match(/tonalité\s+([^·.]*)/i)?.[1] ?? '').trim();
  // Tonalité nue (inf23) : « Sol majeur. », « c'est du sol majeur »
  // affirmaient sans « en » ni étiquette.
  for (const claim of reply.matchAll(
    /\b((?:do|ré|re|mi|fa|sol|la|si)(?:\s*(?:#|dièse|bémol))?\s+(?:majeur|mineur))(?![a-zà-ÿ])/gi)) {
    if (!factKey || norm(claim[1]!).trim() !== factKey) return true;
  }
  // Genre/ambiance nommés explicitement (« genre drill »,
  // « ambiance joyeuse ») : étiquette tracée dans les faits exigée.
  for (const label of ['genre', 'sous-genre', 'ambiance']) {
    const factLabel = norm(facts.match(new RegExp(`${label}\\s+([^·.(]*)`, 'i'))?.[1] ?? '').trim();
    for (const claim of reply.matchAll(
      new RegExp(`${label}\\s*(?:[:=-]\\s*)?(?:de\\s+|du\\s+|des\\s+)?([a-zà-ÿ0-9][a-zà-ÿ0-9 -]{1,30}?)(?=[.,;!?·]| et | mais |$)`, 'gi'))) {
      const claimed = norm(claim[1]!).trim();
      if (claimed && claimed !== factLabel && !factLabel.startsWith(claimed)) return true;
    }
  }
  // Genre affirmé en toutes lettres (« un bel afrobeat », « c'est du
  // drill ») alors que les faits disent un autre genre et qu'aucune
  // source libre ne le porte. Liste distinctive seulement (house/rage
  // sont des mots courants), comparaison (« comme… ») non jugée.
  const GENRE_WORDS: Record<string, string> = {
    trap: 'trap', drill: 'drill', boombap: 'boombap', 'boom bap': 'boombap',
    lofi: 'lofi', 'lo-fi': 'lofi', rnb: 'rnb', afrobeat: 'afrobeats',
    afrobeats: 'afrobeats', amapiano: 'amapiano', afrotrap: 'afrotrap',
    reggaeton: 'reggaeton', phonk: 'phonk', jerseyclub: 'jerseyclub',
    'jersey club': 'jerseyclub', ukg: 'ukg', dnb: 'dnb',
  };
  const factNorm = norm(facts);
  for (const claim of reply.matchAll(
    /\b(?:(?:c'est|du|de la|de l'|style|en mode|en|son|sonorité|vibe)\s+(?:du\s+|de la\s+|de l'\s+)?(?:bel\s+|beau\s+|vrai\s+|pur\s+)?|(?:un|une)\s+(?:bel|beau|vrai|pur)\s+|(?:morceau|beat|titre|prod)\s+)(boom bap|lo-fi|jersey club|[a-zà-ÿ]+)(?![a-zà-ÿ])/gi)) {
    const genre = GENRE_WORDS[norm(claim[1]!).trim()];
    if (genre && !factNorm.includes(genre)
      && !Object.keys(GENRE_WORDS).some((w) => GENRE_WORDS[w] === genre && factNorm.includes(w))) {
      return true;
    }
  }
    // Genre nu en tête (inf22) : « Drill. » affirmait sans marqueur.
  // Genre nu + adjectif (inf23) : « Drill sombre. » affirmait en
  // deux mots, seul le mot unique était jugé.
  const alone = reply.trim().match(/^([a-zà-ÿ-]+)(?:\s+[a-zà-ÿ-]+)?[.!…]*$/i)?.[1];
  if (alone) {
    const genre = GENRE_WORDS[norm(alone).trim()];
    if (genre && !factNorm.includes(genre)) return true;
  }
  return false;
}
