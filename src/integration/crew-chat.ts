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

export type CrewChatIntent = 'create' | 'change' | 'opinion' | 'chat';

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

/** Intention pure et testée. Le doute va à la discussion, pas à l'action. */
export function crewChatIntent(text: string): CrewChatIntent {
  const t = text.trim();
  return OPINION.test(t) && !CREATE.test(t) ? 'opinion'
    : CREATE.test(t) ? 'create' : CHANGE.test(t) ? 'change' : 'chat';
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
  const bpmRe = /(\d{2,3}(?:[.,]\d+)?)\s*BPM/gi;
  if (!traced([...nums(bpmRe, reply), ...wordNums('BPM', reply)],
    nums(bpmRe, facts), 1)) return true;
  const pctRe = /(\d{1,3}(?:[.,]\d+)?)\s*(?:%|pour cent)/gi;
  const factPcts = nums(pctRe, facts);
  if (!traced([...nums(pctRe, reply), ...wordNums('pour cent', reply)], factPcts, 1)) return true;
  // Fraction « énergie 0,72 » = 72 % : conversion, pas un passe-droit.
  const fractions = [...reply.matchAll(
    /(?:énergie|complexité|garde)[^.\d]{0,20}0[.,](\d{1,2})(?!\d)/gi)]
    .map((m) => Number(m[1]!.padEnd(2, '0')));
  if (!traced(fractions, factPcts, 1)) return true;
  const score100 = (text: string) => [
    ...nums(/(\d{1,3}(?:[.,]\d+)?)\s*(?:\/|sur)\s*100/gi, text),
    ...nums(/(\d(?:[.,]\d+)?)\s*(?:\/|sur)\s*10(?!\d)/gi, text).map((v) => v * 10),
  ];
  if (!traced(score100(reply), score100(facts), 1)) return true;
  for (const unit of ['pistes?', 'sections?']) {
    const re = new RegExp(`(\\d{1,3})\\s*${unit}`, 'gi');
    if (!traced([...nums(re, reply), ...wordNums(unit, reply)], nums(re, facts))) return true;
  }
  const durations = (text: string) => [...text.matchAll(/(\d{1,2}):(\d{2})/g)]
    .map((m) => Number(m[1]) * 60 + Number(m[2]));
  const factDurations = durations(facts);
  if (!traced(durations(reply), factDurations, 2)) return true;
  // Durée en minutes/secondes : conversion dans la même unité.
  for (const m of reply.matchAll(/(\d{1,3})\s*(minutes?|secondes?)\b/gi)) {
    const seconds = Number(m[1]) * (/^min/i.test(m[2]!) ? 60 : 1);
    const tol = /^min/i.test(m[2]!) ? 30 : 2;
    if (!traced([seconds], factDurations, tol)) return true;
  }
  // Fausse action : le modèle ne modifie/crée rien lui-même, ni au
  // passé (« a été modifié »), ni en promesse (« je vais modifier »).
  if (/\b(j['’]ai|je viens de|a été|ont été)\s+(modifié|changé|créé|refait|ajouté|retiré|appliqué|généré|composé)(?![a-zà-ÿ])/i.test(reply)) return true;
  if (/\bje vais\s+(modifier|changer|créer|refaire|ajouter|retirer|appliquer|générer|composer)\b/i.test(reply)) return true;
  // Paroles : exclues du périmètre, jamais proposées (couplet/refrain chanté compris).
  if (/\b(voici|je te propose|j['’]ai écrit)\b[^.]{0,40}\b(paroles?|couplet|refrain chanté|texte chanté)(?![a-zà-ÿ])/i.test(reply)) return true;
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
    /\btu (?:(?:l['’]as|l['’]avais|as|avais) (pas )?(gardé|jeté|aimé|détesté)|(?:adores|kiffes|détestes))(?![a-zà-ÿ])/gi)) {
    const positive = !/jeté|détest/i.test(claim[0]);
    verdictClaims.push(claim[1] ? (positive ? 'jeté' : 'gardé') : (positive ? 'gardé' : 'jeté'));
  }
  for (const claim of reply.matchAll(
    /(?:ton verdict|verdict de Lorenzo|ce (?:morceau|titre|beat)(?: est)?|il est)\s*:?\s*(gardé|jeté)(?![a-zà-ÿ])/gi)) {
    verdictClaims.push(claim[1]!.toLowerCase() as 'gardé' | 'jeté');
  }
  for (const claimed of verdictClaims) {
    if (claimed !== factVerdict) return true;
  }
  // Comptes de verdicts/épisodes/duels inventés : le nombre doit se
  // retrouver dans les faits (n=, épisodes proches, verdicts pondérés),
  // en chiffres OU en lettres (« douze verdicts », cerveau6).
  const factNumbers = new Set(nums(/(\d{1,4})/g, facts));
  const countUnit = '(?:verdicts?|épisodes?|duels?|morceaux gardés|morceaux jetés)';
  for (const m of reply.matchAll(new RegExp(`(\\d{1,4})\\s*${countUnit}\\b`, 'gi'))) {
    if (!factNumbers.has(Number(m[1]))) return true;
  }
  for (const v of wordNums(countUnit, reply)) {
    if (!factNumbers.has(v)) return true;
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
  return false;
}
