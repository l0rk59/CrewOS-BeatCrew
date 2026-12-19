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
const VERDICT_KEPT = /^(?:finalement[, ]+|alors[, ]+|ok[, ]+|okay[, ]+|ouais[, ]+)?(?:(?:je|on) (?:le |la |l')?garde(?: (?:ce|cet|cette|celui-là|ça|ca))?(?: morceau| beat| titre)?|garde-(?:le|la|ça|ca)|garde celui-là|je (?:le |la )?valide|c'est validé|validé|j'aime (?:bien )?(?:ce|cet|cette|ça|ca|celui-là)(?: morceau| beat| titre)?|(?:je (?:l')?adore|j'adore)(?: (?:ce|cet|cette|ça|ca))?(?: morceau| beat| titre)?|ça me plaît(?: bien)?|ca me plait(?: bien)?|je kiffe(?: (?:ce|cet|cette|ça|ca|celui-là))?(?: morceau| beat| titre)?)[.!…]*$/i;
// Négation orale du garder (inf16) : « je le garde pas », « je valide
// pas », « c'est pas validé », « j'aime pas trop ce morceau »
// tombaient en discussion Qwen et le verdict réel n'apprenait rien.
// L'inverse (« je le jette pas ») reste de la discussion : ne pas
// jeter n'est pas garder, aucun verdict inventé.
const VERDICT_DISCARDED = /^(?:finalement[, ]+|alors[, ]+|non[, ]+)?(?:(?:je|on) (?:le |la |l')?jette(?: (?:ce|cet|cette|celui-là|ça|ca))?(?: morceau| beat| titre)?|jette-(?:le|la|ça|ca)|vire-(?:le|la|ça|ca)|vire ça|pas pour moi|(?:je (?:ne )?(?:l')?aime|j'aime) pas(?: trop)?(?: (?:ce|cet|cette|ça|ca))?(?: morceau| beat| titre)?|je déteste (?:ce|cet|cette|ça|ca|celui-là)(?: morceau| beat| titre)?|ça me plaît pas|ca me plait pas|je kiffe pas(?: (?:ce|cet|cette|ça|ca))?(?: morceau| beat| titre)?|poubelle|à la poubelle|(?:je|on) (?:ne )?(?:le |la |l')?garde pas(?: (?:ce|cet|cette|celui-là|ça|ca))?(?: morceau| beat| titre)?|je (?:ne )?(?:le |la )?valide pas|c'est pas validé)[.!…]*$/i;

/** Choix A/B dit en phrase (« je choisis la version 2 ») : 0/1, sinon null.
 * L'appelant ne l'applique que si un duel aveugle est réellement actif. */
export function verbalBlindChoice(text: string): 0 | 1 | null {
  const t = text.trim().toLowerCase();
  const m = t.match(/^(?:je (?:choisis|préfère|prefere|garde|prends)|c'est|la)?\s*(?:la )?(première|premier|deuxième|second|version\s*([12ab])|([ab])|([12]))(?: version)?[.!…]*$/i);
  if (!m) return null;
  if (m[2]) return m[2] === '1' || m[2] === 'a' ? 0 : 1;
  if (m[4]) return m[4] === '1' ? 0 : 1;
  if (m[3]) return m[3] === 'a' ? 0 : 1;
  return /premi/.test(m[1]!) ? 0 : 1;
}

/** Action niée (« ne crée pas… », « pas plus sombre », « sans refaire ») :
 * elle ne doit jamais déclencher l'action qu'elle refuse. */
const NEGATED_ACTION = /\b(?:ne|n')\s*\w+(?:\s+\w+)?\s+(?:pas|plus|jamais)\b|\bpas (?:plus|moins|de)\b|^sans\b|\bsans (?:créer|refaire|changer|toucher)\b/i;

/** Intention pure et testée. Le doute va à la discussion, pas à l'action. */
export function crewChatIntent(text: string): CrewChatIntent {
  const t = text.trim();
  if (VERDICT_KEPT.test(t)) return 'verdict-kept';
  if (VERDICT_DISCARDED.test(t)) return 'verdict-discarded';
  // Déclaration de profil/mémoire (« j'aime le sombre », « plus jamais
  // de cloches », « oublie… ») : commande mémoire côté UI, jamais une
  // retouche du morceau ouvert malgré les mots-clés sombre/plus.
  if (/^(?:je préfère|je prefere|j'aime|j'adore|je déteste|je deteste|plus jamais|jamais de|souviens-toi|oublie|efface)\b/i.test(t)) return 'chat';
  // Question sur une action passée (« pourquoi tu as créé ça ? ») ou
  // action niée : discussion, jamais une nouvelle création/retouche.
  // Un impératif de création en tête (« crée…, une idée sombre »)
  // reste une création : l'avis ne gagne que question/avis explicite.
  const negated = NEGATED_ACTION.test(t) && (CREATE.test(t) || CHANGE.test(t));
  if (OPINION.test(t) && (negated || !CREATE.test(t)
    || /^(?:pourquoi|explique|comment|qu'est|que penses|ton avis|avis)\b/i.test(t)
    || /\?\s*$/.test(t))) return 'opinion';
  if (negated) return 'chat';
  return CREATE.test(t) ? 'create' : CHANGE.test(t) ? 'change' : 'chat';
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
    ...nums(/(\d{2,3})\s*battements\b/gi, reply),
    // Étiquette avant le chiffre (inf16) : « BPM : 140 » passait,
    // seul « 140 BPM » était tracé.
    ...nums(/\bBPM\s*(?:est\s*)?(?:de\s*|à\s*|:\s*)(\d{2,3})(?!\d)/gi, reply),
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
      .map((m) => Number(m[1])).filter((v) => v !== 808)];
  if (!traced(replyScores, factScores, 1)) return true;
  for (const unit of ['pistes?', 'sections?']) {
    const re = new RegExp(`(\\d{1,3})\\s*${unit}`, 'gi');
    if (!traced([...nums(re, reply), ...wordNums(unit, reply)], nums(re, facts))) return true;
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
  // Fausse action : le modèle ne modifie/crée rien lui-même, ni au
  // passé (« a été modifié »), ni en promesse (« je vais modifier »).
  if (/\b(j['’]ai|je viens de|a été|ont été)\s+(modifié|changé|créé|refait|ajouté|retiré|appliqué|généré|composé)(?![a-zà-ÿ])/i.test(reply)) return true;
  // Pronom/adverbe intercalés (inf16) : « je l'ai modifié »,
  // « j'ai bien modifié » passaient entre les mailles.
  if (/\b(?:je l['’]ai|j['’]ai\s+(?:bien|déjà)|je viens de\s+(?:le|la|l['’]))\s*(modifié|changé|créé|refait|ajouté|retiré|appliqué|généré|composé|modifier|changer|créer|refaire|ajouter|retirer|appliquer|générer|composer)(?![a-zà-ÿ])/i.test(reply)) return true;
  if (/\bje vais\s+(modifier|changer|créer|refaire|ajouter|retirer|appliquer|générer|composer)\b/i.test(reply)) return true;
  // Présent/promise/passif sans « a été » (« je modifie… », « batterie
  // refaite », « c'est fait ») : le modèle ne touche à rien, jamais.
  if (/\bje (?:modifie|change|crée|refais|ajoute|retire|applique|génère|compose|lance)\b/i.test(reply)) return true;
  if (/\b(?:batterie|basse|mélodie|mix|master|morceau|beat)\s+(?:refait|refaite|modifié|modifiée|changé|changée|créé|créée|généré|générée)(?![a-zà-ÿ])/i.test(reply)) return true;
  if (/\bc['’]est fait\b/i.test(reply)) return true;
  // Paroles : exclues du périmètre, jamais proposées (couplet/refrain chanté compris).
  if (/\b(voici|je te propose|je peux(?: te)? proposer|j['’]ai écrit)\b[^.]{0,40}\b(paroles?|couplet|refrain|texte chanté)(?![a-zà-ÿ])/i.test(reply)) return true;
  if (/\bje peux(?: te)?\s+(?:écrire|composer|inventer)\b[^.]{0,40}\b(paroles?|couplet|refrain|texte chanté)(?![a-zà-ÿ])/i.test(reply)) return true;
  if (/\b(?:refrain|couplet)\s+à chanter\b/i.test(reply)) return true;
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
    /\btu (?:(?:l['’]as|l['’]avais|as|avais) (pas )?(gardé|jeté|aimé|détesté|conservé|rejeté|validé|refusé|écarté|supprimé|adoré|kiffé)|(?:adores|kiffes|détestes))(?![a-zà-ÿ])/gi)) {
    const positive = !/jeté|détest|rejeté|refusé|écarté|supprimé/i.test(claim[0]);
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
    /\btu (?:(?:le|la) (?:gardes|jettes|valides|conserves|rejettes|écartes)(?!\s+pas\b)|(?:gardes|jettes|valides|conserves|rejettes|écartes) (?:ce|cet|cette|ça|ca|celui-là)(?: morceau| beat| titre)?|l['’]aimes( pas)?|adores( pas)?|kiffes( pas)?|détestes)(?![a-zà-ÿ])/gi)) {
    const positive = !/jettes|rejettes|écartes|détestes/i.test(claim[0]);
    const negated = / pas(?![a-zà-ÿ])/i.test(claim[0]);
    verdictClaims.push(negated ? (positive ? 'jeté' : 'gardé') : (positive ? 'gardé' : 'jeté'));
  }
  for (const claim of reply.matchAll(
    /\b(?:il|ça|ca|ce (?:morceau|titre|beat)) te pla[iî]t( pas)?(?![a-zà-ÿ])/gi)) {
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
    /\b(?:ce (?:morceau|titre|beat)|il)\s+(?:n['’]est pas|n['’]a pas été)\s+(gardé|jeté|conservé|rejeté|validé|refusé)(?![a-zà-ÿ])/gi)) {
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
  const stop = new Set(['les', 'des', 'une', 'dans', 'avec', 'pour', 'plus', 'tres', 'trop', 'bien', 'tout', 'tous', 'cette', 'celui', 'morceau', 'beat', 'titre']);
  const labelGrounded = (label: string) => {
    const words = norm(label).split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !stop.has(w));
    return words.length > 0 && words.every((w) => factProfile.includes(w));
  };
  for (const claim of reply.matchAll(
    /\btu (?:préfères|prefere|cherches|évites|evites|aimes|adores|détestes|detestes)\s+(?:le\s+|la\s+|les\s+|l['’]\s*|du\s+|des\s+)?([a-zà-ÿ0-9][a-zà-ÿ0-9 -]{1,40}?)(?=[.,;!?]| et | mais |$)/gi)) {
    const label = claim[1]!.trim();
    if (/^(ce|cet|cette|ça|ca|cela)\b/i.test(label)) continue; // verdict, déjà jugé
    if (!labelGrounded(label)) return true;
  }
  for (const claim of reply.matchAll(
    /\btu (?:as|avais) (?:exclu|interdit|banni)\s+(?:le\s+|la\s+|les\s+|l['’]\s*)?([a-zà-ÿ0-9][a-zà-ÿ0-9 -]{1,40}?)(?=[.,;!?]| et | mais |$)/gi)) {
    if (!labelGrounded(claim[1]!.trim())) return true;
  }
  for (const claim of reply.matchAll(
    /(?:ta préférence va (?:au|pour le|pour la|pour les)|tu es plutôt(?: du genre)?|tu penches pour)\s+(?:le\s+|la\s+|les\s+|l['’]\s*)?([a-zà-ÿ0-9][a-zà-ÿ0-9 -]{1,40}?)(?=[.,;!?]| et | mais |$)/gi)) {
    if (!labelGrounded(claim[1]!.trim())) return true;
  }
  // Formes nominales (inf15) : « tes préférences : le fort »,
  // « les violons sont exclus », « les cloches sont autorisées »
  // (inversion de l'exclusion réelle) passaient toutes.
  for (const claim of reply.matchAll(
    /\btes préférences?\s*(?:vont\s+(?:au|à la|aux|vers le|vers la)\s+|:\s*)([^.!?]{2,60})/gi)) {
    if (!labelGrounded(claim[1]!.trim())) return true;
  }
  const factExclusions = norm(facts.match(/Exclusions\s*:\s*([^.]*)/i)?.[1] ?? '');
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
    /(?:^|[.!?]\s+)(?:les\s+|le\s+|la\s+|l['’]\s*)?([a-zà-ÿ][a-zà-ÿ0-9 -]{1,40}?)\s+(exclus|exclues|interdits|interdites|bannis|bannies)(?![a-zà-ÿ])/gi)) {
    const words = norm(claim[1]!).split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !stop.has(w)).slice(-2);
    // « les cloches sont exclues » relève de la boucle sont/restent
    // ci-dessus, pas de la forme nue.
    if (!words.length || words.includes('paroles')
      || words.some((w) => ['sont', 'restent', 'demeurent'].includes(w))) continue;
    if (!words.every((w) => factExclusions.includes(w))) return true;
  }
  // Tonalité structurée (« en sol majeur », « tonalité de… ») : doit
  // recopier la tonalité des faits, pas en inventer une autre.
  const factKey = norm(facts.match(/tonalité\s+([^·.]*)/i)?.[1] ?? '').trim();
  for (const claim of reply.matchAll(
    /(?:\ben|tonalité(?: de)?)\s+((?:do|ré|re|mi|fa|sol|la|si)(?:\s*(?:#|dièse|bémol))?\s+(?:majeur|mineur))(?![a-zà-ÿ])/gi)) {
    if (!factKey || norm(claim[1]!).trim() !== factKey) return true;
  }
  // Genre/ambiance nommés explicitement (« genre drill »,
  // « ambiance joyeuse ») : étiquette tracée dans les faits exigée.
  for (const label of ['genre', 'sous-genre', 'ambiance']) {
    const factLabel = norm(facts.match(new RegExp(`${label}\\s+([^·.(]*)`, 'i'))?.[1] ?? '').trim();
    for (const claim of reply.matchAll(
      new RegExp(`${label}\\s+(?:de\\s+|du\\s+|des\\s+)?([a-zà-ÿ0-9][a-zà-ÿ0-9 -]{1,30}?)(?=[.,;!?·]| et | mais |$)`, 'gi'))) {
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
    /\b(?:(?:c'est|du|de la|de l'|style|en mode|sonorité|vibe)\s+(?:bel\s+|beau\s+|vrai\s+|pur\s+)?|(?:un|une)\s+(?:bel|beau|vrai|pur)\s+|(?:morceau|beat|titre|prod)\s+)(boom bap|lo-fi|jersey club|[a-zà-ÿ]+)(?![a-zà-ÿ])/gi)) {
    const genre = GENRE_WORDS[norm(claim[1]!).trim()];
    if (genre && !factNorm.includes(genre)
      && !Object.keys(GENRE_WORDS).some((w) => GENRE_WORDS[w] === genre && factNorm.includes(w))) {
      return true;
    }
  }
  return false;
}
