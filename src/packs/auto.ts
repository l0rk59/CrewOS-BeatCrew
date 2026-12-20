// Téléchargement automatique zéro geste (demande de Lorenzo,
// 2026-12-17 : « Je dois tout télécharger par moi même ? Sa serait
// bien que ce soit fait en automatique non ? »).
//
// À l'ouverture de l'app, en arrière-plan et sans bloquer quoi que
// ce soit, dans l'ordre qui corrige le plus le « faux instrument »
// (voir planAutoDownloads) : SF3, piano Salamander, kit/basses/
// guitare Karoryfer, modèle e5, kits supplémentaires, VCSL, Qwen si
// l'appareil le peut. Les agents utilisent chaque contenu dès qu'il
// est installé (banks.registerSfzPack / état modèle revérifié).
//
// Garde-fous honnêtes :
// - jamais sur données mobiles détectées, économie de données ou
//   réseau lent détecté, sans feu vert explicite (« Continuer quand
//   même » dans la bannière) ; reprise automatique quand le Wi-Fi
//   revient (événement change de Network Information, quand dispo) ;
// - quota accordé à l'app vérifié sans jamais bloquer (persist +
//   ré-estimation + avertissement, voir store.ts (quota)) : le
//   quota WebView n'est pas l'espace réel de l'appareil ;
// - étape réelle dite après 100 % (installation/calibration) et
//   garde anti-pendaison 4 min branchée sur la reprise dlfix
//   (lot pcfix, capture PC Salamander figé à 100 %) ;
// - pause / reprise / annulation à tout moment, reprise par fichier
//   après coupure ou fermeture (cache OPFS, voir github.ts), et
//   reprise automatique sans geste après coupure en session
//   (backoff borné + réveil premier plan/réseau, lot dlfix) ;
// - licences libres vérifiées uniquement (catalogue + manifest
//   modèles, commits épinglés) ; ce qui n'a pas de source CORS fiable
//   reste en import guidé, dit comme tel, jamais présenté comme auto ;
// - Android (lot dlfg) : service de premier plan dataSync natif
//   pendant le transfert, l'attente de reprise et l'attente Wi-Fi
//   (notification de progression, actions Pause/Annuler, verrou
//   CPU relâché en attente Wi-Fi), arrêté en pause/fin ; état
//   honnête dans la bannière si le
//   système le refuse ou le tue, retenté au retour au premier plan
//   (voir foreground.ts et DownloadForegroundService.java) ;
// - aucun réglage ni verrou manuel écrasé (l'installeur préserve les
//   verrous de niveau, le gestionnaire ne touche à aucun réglage) ;
// - jamais pendant les tests e2e (build e2e ou webdriver) : la CI ne
//   doit pas télécharger des Go.

import { banks } from '../audio/banks';
import { CONTENT_PACKS, type ContentPack, type PackTier } from './catalog';
import { downloadAndInstallPack, type PackProgress } from './download';
import { downloadGithubPack } from './github';
import {
  autoDownloadState, describeAutoStep, setAutoDownloadState, subscribeAutoDownloads,
} from './auto-state';
import {
  downloadForeground, foregroundPayloadFromAutoState, isUninterruptibleStep,
} from './foreground';
import { errorFr } from '../core/util';

export interface NetworkLike {
  type?: string;
  effectiveType?: string;
  saveData?: boolean;
  addEventListener?: (type: 'change', fn: () => void) => void;
  removeEventListener?: (type: 'change', fn: () => void) => void;
}

export type NetworkVerdict =
  | { ok: true; reason: string }
  | { ok: false; reason: string };

/**
 * Politique réseau pure et testée. Inconnu (PC, navigateur sans
 * Network Information) = on avance, mais la bannière discrète dit
 * ce qui se télécharge et la pause est à un tap. Mobile / saveData /
 * 2g-3g détectés = on attend, on le dit, on reprend sur Wi-Fi.
 */
export function networkVerdict(conn: NetworkLike | null | undefined): NetworkVerdict {
  if (!conn) return { ok: true, reason: 'réseau non détectable : pause à un tap' };
  if (conn.saveData) return { ok: false, reason: 'économie de données activée sur l’appareil' };
  if (conn.type === 'cellular') return { ok: false, reason: 'données mobiles détectées' };
  if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g' || conn.effectiveType === '3g') {
    return { ok: false, reason: `réseau lent détecté (${conn.effectiveType})` };
  }
  return { ok: true, reason: conn.type === 'wifi' ? 'Wi-Fi' : 'réseau non mobile' };
}

/**
 * Kits/basses/guitare Karoryfer CC0 (dépôts sfzinstruments officiels),
 * commits ÉPINGLÉS vérifiés le 2026-12-17. Bug corrigé : les dépôts
 * anciens (Meatbass, Growlybass, Shinyguitar) sont sur la branche
 * `master`, pas `main` — l'ancien ref 'main' donnait un 404 éternel et
 * les basses enregistrées n'arrivaient jamais. Épingler le commit
 * verrouille aussi la licence CC0 (releases >= 2022-11-04) : une
 * branche mobile pourrait changer de contenu sans qu'on le voie.
 * Tailles = archives de release publiées (approchées, l'arbre GitHub
 * donne la taille exacte avant téléchargement).
 */
export const KARORYFER_AUTO_KITS: ContentPack[] = ([
  // cœur de beat (palier Monde) : basse acoustique, basse électrique, guitare
  ['karoryfer-meatbass', 'Karoryfer Meatbass (contrebasse CC0)', 'sfzinstruments/karoryfer.meatbass', 'ac9e859564bda286ab5ec672d00ff1aa2fef2895', 'monde', 244_000_000, 32, 'contrebasse Meatbass'],
  ['karoryfer-growlybass', 'Karoryfer Growlybass (basse électrique CC0)', 'sfzinstruments/karoryfer.growlybass', '4f483268fc66b5a6d5781d421c0d11b8d08d3fc6', 'monde', 160_000_000, 33, 'basse électrique Growlybass'],
  ['karoryfer-shinyguitar', 'Karoryfer Shinyguitar (guitare archtop CC0)', 'sfzinstruments/karoryfer.shinyguitar', '57243cca85277dbcc120ce17c6178032f93c80f3', 'monde', 439_000_000, 25, 'guitare archtop Shinyguitar'],
  // familles exposées ajoutées au lot inst2 (dépôts, licences CC0-1.0,
  // commits HEAD et tailles d'arbre vérifiés via l'API GitHub le
  // 2026-12-17 ; aucun n'est prétendu installé avant téléchargement réel)
  ['karoryfer-bigcat-cello', 'Karoryfer × bigcat Cello (violoncelle CC0)', 'sfzinstruments/karoryfer-bigcat.cello', '6fd75fbfc1dbb3109bf26220ba1adea46188a18b', 'monde', 141_805_227, 42, 'violoncelle Karoryfer × bigcat'],
  ['karoryfer-weresax', 'Karoryfer Weresax (saxophone alto CC0)', 'sfzinstruments/karoryfer.weresax', 'a4d756b21d2a573aca0d840cce7e71ba5effd4c6', 'monde', 202_527_773, 65, 'saxophone alto Weresax'],
  ['karoryfer-emilyguitar', 'Karoryfer Emilyguitar (guitare électrique CC0)', 'sfzinstruments/karoryfer.emilyguitar', 'b4920dc662fd9cad6dcaccdeecffdd91c8725d8c', 'monde', 125_531_462, 27, 'guitare électrique Emilyguitar'],
  // compléments (palier Complet)
  ['karoryfer-swirly-drums', 'Karoryfer Swirly Drums (kit CC0)', 'sfzinstruments/karoryfer.swirly-drums', 'c40dafe0011cb2e54c0c220ff0fa308a11fc60f5', 'complet', 1_821_419_720, -1, ''],
  ['karoryfer-frankensnare', 'Karoryfer Frankensnare (caisses CC0)', 'sfzinstruments/karoryfer.frankensnare', '9151c2d79fcbb73c65d63f78918d4ba7abc91a81', 'complet', 359_077_429, -1, ''],
  ['karoryfer-black-and-blue-basses', 'Karoryfer Black and Blue Basses (basses CC0)', 'sfzinstruments/karoryfer.black-and-blue-basses', '6e7d674cdb41be7a54dbccb15472401ad01099b9', 'complet', 1_124_158_166, 33, 'basses Black and Blue'],
  ['karoryfer-bear-sax', 'Karoryfer Bear Sax (saxophone baryton 1926 CC0)', 'sfzinstruments/karoryfer.bear-sax', '7abb3c652525a15dfac80e1b5dfbba9964ee568f', 'complet', 143_837_243, 65, 'saxophone baryton Bear Sax'],
  ['karoryfer-sneakybass', 'Karoryfer Sneakybass (contrebasse pizz CC0)', 'sfzinstruments/karoryfer.sneakybass', 'cc1a67e5c913678b85eaad1a3b5cb180d3be3e2d', 'complet', 415_139_505, 32, 'contrebasse Sneakybass'],
  ['dsmolken-double-bass', 'D. Smolken Double Bass (contrebasse Rubner 1958 CC0)', 'sfzinstruments/dsmolken.double-bass', 'c2985eb647109d2a8f30a70071e3e163339d7396', 'complet', 288_886_149, 32, 'contrebasse Rubner 1958'],
  ['karoryfer-war-tuba', 'Karoryfer War Tuba (tuba CC0)', 'sfzinstruments/karoryfer.war-tuba', '5b62dd6ef6b00281bb734769e44a63f5e013018a', 'complet', 138_512_737, 58, 'tuba War Tuba'],
  ['virtuosity-drums', 'Virtuosity Drums (kit jazz CC0)', 'sfzinstruments/virtuosity_drums', '9f04cf9a734527edfbb0a4eee1f674e45bbf71bc', 'complet', 1_469_667_223, -2, 'kit jazz Virtuosity Drums'],
] as Array<[string, string, string, string, PackTier, number, number, string]>)
  .map(([id, name, repo, ref, tier, sizeBytes, gmProgram, gmLabel]) => ({
    id, name, tier, url: null,
    fileName: `${id}.zip`, format: 'sfz' as const,
    sizeBytes, sizeApprox: sizeBytes === 0,
    licence: 'CC0',
    attribution: 'Karoryfer Samples — CC0 (releases >= 2022-11-04, commit épinglé)',
    source: `github.com/${repo} (automatique fichier par fichier, commit épinglé)`,
    description: 'Instrument CC0 téléchargé automatiquement (sfzinstruments).',
    playableNow: true,
    autoGithub: { repo, ref },
    // programme -2 = kit (bank 128), -1 = pas de hint (nom explicite)
    ...(gmProgram >= 0
      ? { gmHint: { program: gmProgram, label: gmLabel } }
      : gmProgram === -2
        ? { gmHint: { program: 0, bank: 128, label: gmLabel } }
        : {}),
  }));

export interface AutoPlanItem {
  kind: 'pack-direct' | 'pack-github' | 'model';
  id: string;
  label: string;
  tier: PackTier;
  pack?: ContentPack;
  modelId?: string;
}

const TIER_ORDER: Record<PackTier, number> = { essentiel: 0, monde: 1, complet: 2 };

/**
 * Plan pur et testé, ordre = ce qui corrige le plus le « faux
 * instrument » perçu, par Mo téléchargé (verdict Lorenzo 2026-12-17) :
 * 1. MuseScore General SF3 (~40 Mo) : toutes les familles GM en
 *    enregistré d'un coup, la synthèse recule partout immédiatement ;
 * 2. piano Salamander (~707 Mio) : famille la plus exposée, 16 couches
 *    de vélocité — avant, il attendait un import guidé qui n'arrivait
 *    jamais, ou les ~6 Go de VCSL ;
 * 3. kit Big Rusty + basses Meatbass/Growlybass + guitare Shinyguitar :
 *    le cœur rythmique/harmonique d'un beat, round-robin et couches
 *    réels, ~1,5 Go au total ;
 * 4. modèle e5 (135 Mo) : utile aux agents, mais il ne fait aucun son,
 *    il ne retarde plus les instruments du cœur ;
 * 5. kits supplémentaires, puis VCSL (~5 875 Mio : cordes, vents,
 *    instruments du monde) — le plus gros, donc le dernier des packs ;
 * 6. Qwen et paliers modèles supérieurs.
 * VSCO2 n'est jamais planifié si VCSL l'est ou est installé (VCSL
 * inclut l'essentiel de VSCO2 : pas de double téléchargement).
 * Déjà installés/prêts retirés, Qwen seulement si la sonde dit qu'il
 * tournera.
 */
export function planAutoDownloads(input: {
  tier: PackTier;
  installedPackIds: ReadonlySet<string>;
  readyModelIds: ReadonlySet<string>;
  qwenRunnable: boolean;
  e5Runnable: boolean;
  /** Paliers supérieurs sélectionnés selon les capacités sondées
   *  (e5-base/large, Qwen 1.5B/3.5-4B, GGUF natif si compilé),
   *  dans l'ordre de téléchargement voulu. */
  extraModels?: string[];
}): AutoPlanItem[] {
  const max = TIER_ORDER[input.tier];
  const items: AutoPlanItem[] = [];
  const byId = (id: string) => CONTENT_PACKS.find((p) => p.id === id)!;
  const pack = (p: ContentPack, kind: AutoPlanItem['kind']) => {
    if (TIER_ORDER[p.tier] <= max && !input.installedPackIds.has(p.id)) {
      items.push({ kind, id: p.id, label: p.name, tier: p.tier, pack: p });
    }
  };
  const kit = (id: string) => {
    const p = KARORYFER_AUTO_KITS.find((k) => k.id === id)!;
    pack(p, 'pack-github');
  };

  pack(byId('musescore-general-sf3'), 'pack-direct');
  // nylon FreePats (~5 Mo, lot inst4) : quasi gratuit, avant tout
  pack(byId('freepats-spanish-nylon'), 'pack-github');
  // accordéon Hohner (~4,5 Mo, lot inst7) : quasi gratuit comme le nylon
  pack(byId('freepats-button-accordion-hn'), 'pack-github');
  // petits packs enregistrés à fort rapport anti-faux/Mo (lot inst3) :
  // ~58 Mo pour les familles epiano/wurli/steelpan, avant les 707 Mio
  // du piano — l'ordre suit le « faux » corrigé par Mo téléchargé
  pack(byId('greg-sullivan-epianos'), 'pack-github');
  pack(byId('jlearman-steeldrum'), 'pack-github');
  // lames/lamelles VCSL (~120 Mo, lot inst-suite) : marimba/kalimba/
  // xylophone/balafon enregistrés avant le piano — familles les plus
  // clones en synthèse, et VCSL complet (~6 Go) reste en dernier
  pack(byId('vcsl-lames'), 'pack-github');
  // suite lames (~266 Mo, lot inst4) : mbira/glock/vibra/tubular
  // enregistrés en Essentiel, toujours avant le piano
  pack(byId('vcsl-lames2'), 'pack-github');
  // piano droit Kawai (~33 Mo, lot inst7) : famille piano enregistrée
  // dès l'Essentiel, juste avant le Salamander (~707 Mio, Monde)
  pack(byId('freepats-upright-piano-kw'), 'pack-github');
  pack(byId('salamander-grand-piano'), 'pack-github');
  // harpe/clavecin VCSL (~174 Mo, lot inst8) : après le Salamander
  // en Monde/Complet (le piano d'abord), dès l'Essentiel sinon
  pack(byId('vcsl-harpe-clavecin'), 'pack-github');
  pack(byId('big-rusty-drums'), 'pack-github');
  kit('karoryfer-meatbass');
  kit('karoryfer-growlybass');
  kit('karoryfer-shinyguitar');
  kit('karoryfer-bigcat-cello');
  kit('karoryfer-weresax');
  kit('karoryfer-emilyguitar');
  if (input.e5Runnable && !input.readyModelIds.has('e5-small')) {
    items.push({ kind: 'model', id: 'e5-small', label: 'Modèle e5-small (135 Mo, MIT)', tier: 'essentiel', modelId: 'e5-small' });
  }
  kit('karoryfer-swirly-drums');
  kit('karoryfer-frankensnare');
  kit('karoryfer-black-and-blue-basses');
  kit('karoryfer-bear-sax');
  kit('karoryfer-sneakybass');
  kit('dsmolken-double-bass');
  kit('karoryfer-war-tuba');
  kit('virtuosity-drums');
  // VCSL seul : VSCO2 en doublon n'est pas téléchargé tout seul
  pack(byId('vcsl'), 'pack-github');
  if (max >= 2) {
    if (input.qwenRunnable && !input.readyModelIds.has('qwen25-05b')) {
      items.push({ kind: 'model', id: 'qwen25-05b', label: 'Modèle Qwen2.5 0.5B (490 Mo, Apache-2.0)', tier: 'complet', modelId: 'qwen25-05b' });
    }
    // Paliers supérieurs après les bases : le repli est déjà sur
    // l'appareil quand le gros modèle arrive.
    for (const id of input.extraModels ?? []) {
      if (!input.readyModelIds.has(id) && !items.some((i) => i.id === id)) {
        items.push({ kind: 'model', id, label: id, tier: 'complet', modelId: id });
      }
    }
  }
  return items;
}

/* ------------------------------------------------------------------ */
/* Gestionnaire (singleton, arrière-plan, non bloquant)               */
/* ------------------------------------------------------------------ */
//
// Lot dlfix (verdict terrain Lorenzo 2026-12-18 : téléchargements
// qui « se coupent tout seuls », VCSL 2 % puis rebascule VCSL Lames
// 0 %, Wi-Fi + en charge). Causes prouvées dans l'ancien
// gestionnaire : un élément en échec était sauté, son message
// écrasé par l'élément suivant (message: null) puis par le bilan
// « Contenu à jour », bannière invisible en phase done/error, et
// startedForTier interdisait toute reprise avant réouverture
// complète de l'app. Aucun écouteur visibilitychange/online.
// Maintenant : reprise automatique sans geste (backoff borné,
// autres éléments entre-temps), réveil au retour au premier plan
// et au retour du réseau, échecs visibles avec raison jusqu'au
// bout, progression par élément jamais remise à zéro, et même
// après épuisement des tentatives de session, reprise annoncée
// (premier plan / réseau / ~15 min app ouverte / bouton) — jamais
// de coupure silencieuse définitive.

/** Backoff borné entre tentatives d'un même élément (ms). */
export function retryDelayMs(attempt: number): number {
  const steps = [5_000, 15_000, 45_000, 120_000, 300_000];
  return steps[Math.min(Math.max(attempt, 1) - 1, steps.length - 1)];
}

/**
 * Retenter tout seul a-t-il un sens ? Coupure/gel/quota API
 * GitHub/5xx oui. Vrai plein, OPFS absent, source sans lien
 * direct : non — l'échec est dit et la reprise attend un
 * changement (premier plan, réseau, geste), pas un martèlement.
 */
export function isRetryableDownloadError(e: unknown): boolean {
  const message = e instanceof Error ? e.message : String(e);
  if (/quota API/.test(message)) return true; // GitHub : horizon annoncé
  if (/quota dépassé|Stockage accordé à l’app plein/.test(message)) return false;
  if (/OPFS indisponible|seek OPFS absent/.test(message)) return false;
  if (/pas de lien direct|non installable|import guidé|Dépôt trop gros/.test(message)) return false;
  return true;
}

export interface AutoQueueItemLike {
  id: string;
  label: string;
}

export type AutoQueueEvent<T extends AutoQueueItemLike = AutoQueueItemLike> =
  | { type: 'started'; item: T; attempt: number; queue: string[] }
  | { type: 'installed'; item: T }
  | { type: 'retry-scheduled'; item: T; attempt: number; delayMs: number; message: string; queue: string[] }
  | { type: 'waiting-retry'; item: T; delayMs: number; message: string; queue: string[] }
  | { type: 'failed'; item: T; attempts: number; message: string };

export interface AutoQueueResult<T extends AutoQueueItemLike = AutoQueueItemLike> {
  installed: string[];
  failed: Array<{ item: T; message: string; attempts: number }>;
  cancelled: boolean;
}

export interface AutoQueueHooks<T extends AutoQueueItemLike> {
  runItem: (item: T, attempt: number) => Promise<void>;
  onEvent: (event: AutoQueueEvent<T>) => void;
  /** Attente interruptible ; rend true si réveillée (premier plan/réseau/geste). */
  sleep: (ms: number) => Promise<boolean | void>;
  maxAttempts?: number;
  isCancelled?: () => boolean;
}

/**
 * File avec reprise, pure et testée : un élément qui échoue est
 * reprogrammé après backoff borné pendant que les autres avancent
 * (file stable, pas de rebascule sans raison : l'événement
 * retry-scheduled porte la raison en français). Échec final rendu
 * dans failed, jamais écrasé par les succès suivants.
 */
export async function runAutoQueue<T extends AutoQueueItemLike>(
  items: T[],
  hooks: AutoQueueHooks<T>,
): Promise<AutoQueueResult<T>> {
  const maxAttempts = hooks.maxAttempts ?? 5;
  const pending = items.map((item) => ({ item, attempts: 0, dueAt: 0, lastMessage: '' }));
  const installed: string[] = [];
  const failed: AutoQueueResult<T>['failed'] = [];
  const queueLabels = (except?: T) => pending
    .filter((p) => p.item !== except)
    .map((p) => p.item.label);

  while (pending.length) {
    if (hooks.isCancelled?.()) return { installed, failed, cancelled: true };
    const now = Date.now();
    const next = pending.find((p) => p.dueAt <= now);
    if (!next) {
      const earliest = pending.reduce((a, b) => (a.dueAt <= b.dueAt ? a : b));
      const delayMs = Math.max(0, earliest.dueAt - now);
      hooks.onEvent({
        type: 'waiting-retry', item: earliest.item, delayMs,
        message: earliest.lastMessage, queue: queueLabels(earliest.item),
      });
      await hooks.sleep(delayMs);
      if (hooks.isCancelled?.()) return { installed, failed, cancelled: true };
      // délai écoulé ou réveil (premier plan/réseau/geste) : on retente
      earliest.dueAt = 0;
      continue;
    }
    pending.splice(pending.indexOf(next), 1);
    next.attempts++;
    hooks.onEvent({
      type: 'started', item: next.item, attempt: next.attempts,
      queue: queueLabels(next.item),
    });
    try {
      await hooks.runItem(next.item, next.attempts);
      installed.push(next.item.label);
      hooks.onEvent({ type: 'installed', item: next.item });
    } catch (e) {
      // Message affiché en bannière : français, jamais l'exception
      // brute (« fetch is not defined », audit vécu).
      const message = errorFr(e);
      if (hooks.isCancelled?.()
        || (e instanceof DOMException && e.name === 'AbortError' && hooks.isCancelled?.())) {
        return { installed, failed, cancelled: true };
      }
      if (isRetryableDownloadError(e) && next.attempts < maxAttempts) {
        const delayMs = retryDelayMs(next.attempts);
        next.dueAt = Date.now() + delayMs;
        next.lastMessage = `Coupure pendant « ${next.item.label} » : ${message} `
          + `Reprise automatique dans ~${Math.round(delayMs / 1000)} s `
          + '(ou dès le retour au premier plan / du réseau), progression conservée.';
        pending.push(next);
        hooks.onEvent({
          type: 'retry-scheduled', item: next.item, attempt: next.attempts,
          delayMs, message: next.lastMessage, queue: queueLabels(next.item),
        });
      } else {
        failed.push({ item: next.item, message, attempts: next.attempts });
        hooks.onEvent({
          type: 'failed', item: next.item, attempts: next.attempts, message,
        });
      }
    }
  }
  return { installed, failed, cancelled: false };
}

let running = false;
let paused = false;
let cancelled = false;
let networkOverride = false;
let abort: AbortController | null = null;
const pauseWaiters: Array<() => void> = [];
const wakeWaiters = new Set<() => void>();
let startedForTier: PackTier | null = null;
/** attentes en cours (inf17) : la reprise après pause doit redire
 *  l'attente réelle (Wi-Fi/backoff), pas « running » mensonger qui
 *  rallumait le service pendant une attente réseau. */
let waitingNetwork = false;
let waitingRetry = false;
let lastDeps: AutoDownloadDeps | null = null;
let pendingFailures = false;
let listenersInstalled = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
/** progression par élément, conservée entre tentatives (jamais 0 %) */
export interface AutoProgressRecord {
  received: number;
  total: number | null;
  totalApprox?: boolean;
  /** dernière phase vue (inf20) : distingue un retour en
   *  téléchargement après installation échouée d'une reprise */
  phase?: string;
}
const progressByItem = new Map<string, AutoProgressRecord>();

/**
 * Fusion de progression par élément, pure et testée (inf20).
 * Avant, un simple max(received) : (1) la préparation d'une
 * reprise réémettait total estimé > total exact connu, le
 * pourcentage reculait ; (2) après une installation échouée à
 * 100 %, la reprise en téléchargement affichait « Téléchargement
 * 100 % » figé jusqu'à dépasser l'ancien total ; (3) les octets
 * extraits (> total zip) restaient comme plancher.
 */
export function mergeAutoProgress(
  prev: AutoProgressRecord | undefined,
  p: { received: number; total: number | null; totalApprox?: boolean; phase?: string },
): AutoProgressRecord {
  const phase = p.phase ?? 'telechargement';
  if (phase === 'preparation' && prev) return prev;
  if (phase === 'telechargement') {
    const backFromInstall = !!prev?.phase
      && prev.phase !== 'telechargement' && prev.phase !== 'preparation';
    const keepExactTotal = p.totalApprox === true
      && prev?.totalApprox === false && !!prev.total;
    return {
      received: backFromInstall ? p.received : Math.max(prev?.received ?? 0, p.received),
      total: keepExactTotal ? prev!.total : (p.total ?? prev?.total ?? null),
      totalApprox: keepExactTotal ? false : (p.totalApprox ?? prev?.totalApprox ?? false),
      phase,
    };
  }
  return {
    received: p.received,
    total: p.total ?? prev?.total ?? null,
    totalApprox: p.totalApprox ?? prev?.totalApprox ?? false,
    phase,
  };
}

/**
 * Progrès significatif pour la garde anti-gel (inf21) : avant,
 * n'importe quel appel de progression réarmait le délai de 4 min
 * — un serveur/captive-portal en goutte-à-goutte (1 octet toutes
 * les 59 s, sous le seuil de gel par lecture) gardait l'élément
 * « vivant » des heures sans avancer. Significatif = étape/détail
 * qui change, ou au moins 64 Kio d'écart depuis la base (avancée
 * réelle, ou reprise repartie plus bas après Range ignoré).
 */
export const MEANINGFUL_PROGRESS_BYTES = 65_536;
export function isMeaningfulAutoProgress(
  base: { received: number; stepKey: string },
  next: { received: number; stepKey: string },
): boolean {
  return next.stepKey !== base.stepKey
    || Math.abs(next.received - base.received) >= MEANINGFUL_PROGRESS_BYTES;
}

/** Reprendre tapé pendant la fin d'une annulation (inf18) :
 *  startAutoDownloads voyait running=true et perdait le geste. */
let restartRequested = false;
/** annulation pendant décompression/installation (inf19) : l'étape
 *  va au bout, le bail foreground est gardé jusqu'à sa fin réelle */
let cancellingInstalling = false;
let autoEnabled = true;
let networkWaitPromise: Promise<boolean> | null = null;

const wakePauseWaiters = () => pauseWaiters.splice(0).forEach((fn) => fn());
const wakeAll = () => {
  const waiters = [...wakeWaiters];
  wakeWaiters.clear();
  waiters.forEach((fn) => fn());
};

async function waitIfPaused(): Promise<void> {
  while (paused && !cancelled) {
    await new Promise<void>((resolve) => pauseWaiters.push(resolve));
  }
}

/** Attente de backoff réveillable (premier plan, réseau, geste). */
function sleepWakeable(ms: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (woke: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      wakeWaiters.delete(onWake);
      resolve(woke);
    };
    const onWake = () => finish(true);
    const timer = setTimeout(() => finish(false), ms);
    wakeWaiters.add(onWake);
  });
}

export function pauseAutoDownloads(): void {
  if (!running || cancelled) return; // pas de « pause » après annulation (inf18)
  paused = true;
  // Pause pendant l'attente de reprise (inf19, bannière) : le
  // backoff est réveillé pour que la file atteigne l'attente
  // pause (bail foreground tombé, phase paused vraie) au lieu de
  // dormir jusqu'à l'échéance en affichant « retrying ». La
  // reprise explicite retentera l'élément, progression conservée.
  wakeAll();
  setAutoDownloadState({
    phase: 'paused',
    retryAt: null,
    message: 'En pause — progression conservée, reprise au tap Reprendre.',
  });
}

/** Phase pendant l'attente de reprise (inf22) : une erreur
 *  survenue après le tap Pause (chunk en vol) réémettait
 *  « retrying » — bail foreground rallumé et bannière sans
 *  Reprendre pendant que l'utilisateur avait mis en pause. */
export function phaseWhileWaitingRetry(
  isPaused: boolean,
): 'paused' | 'retrying' {
  return isPaused ? 'paused' : 'retrying';
}

export function phaseAfterResume(): 'running' | 'waiting-network' | 'retrying' {
  if (waitingNetwork) return 'waiting-network';
  if (waitingRetry) return 'retrying';
  return 'running';
}

export function resumeAutoDownloads(): void {
  if (cancelled) return; // reprise après annulation = retryAutoDownloads
  paused = false;
  wakePauseWaiters();
  if (running) {
    const phase = phaseAfterResume();
    // Message d'attente conservé en attente réseau/reprise.
    setAutoDownloadState(phase === 'running' ? { phase, message: null } : { phase });
  }
}

/**
 * Pause + réseau (inf17), pur et testé : avant, pause pendant
 * l'attente Wi-Fi était écrasée par la boucle réseau puis ignorée
 * dès le retour du réseau (téléchargement en « pause », sans
 * service). On boucle jusqu'à pause levée ET réseau prêt.
 */
export async function waitPauseThenNetwork(deps: {
  isPaused: () => boolean;
  isCancelled: () => boolean;
  waitIfPaused: () => Promise<void>;
  waitForNetwork: () => Promise<boolean>;
}): Promise<boolean> {
  for (;;) {
    await deps.waitIfPaused();
    if (deps.isCancelled()) return false;
    if (!(await deps.waitForNetwork())) return false;
    if (!deps.isPaused()) return true;
  }
}

/**
 * Attente pause+réseau EN COURS de transfert (inf18), pure et
 * testée : avant, le verdict réseau n'était vérifié qu'au départ
 * de l'élément — Wi-Fi perdu en plein pack = la suite partait en
 * données mobiles sans feu vert, contre la promesse affichée.
 * Maintenant chaque chunk/fichier repasse ici : chemin rapide
 * sans attente si tout va bien, sinon attente dite (phase
 * waiting-network, service gardé verrou relâché) puis reprise.
 */
export async function waitPauseAndNetworkDuringTransfer(deps: {
  isPaused: () => boolean;
  isCancelled: () => boolean;
  networkOk: () => boolean;
  waitPauseThenNetwork: () => Promise<boolean>;
  onWaitStart?: () => void;
  onWaitEnd?: () => void;
}): Promise<boolean> {
  if (deps.isCancelled()) return false;
  if (!deps.isPaused() && deps.networkOk()) return true;
  deps.onWaitStart?.();
  try {
    return await deps.waitPauseThenNetwork();
  } finally {
    deps.onWaitEnd?.();
  }
}

/** Reprendre pendant la fin d'annulation : à rejouer après (inf18). */
export function shouldQueueAutoRestart(
  isRunning: boolean, isCancelled: boolean, force: boolean,
): boolean {
  return isRunning && isCancelled && force;
}

/**
 * Changement de palier en pleine file (inf20) : avant, choisir
 * Complet dans le panneau ne faisait rien avant la prochaine
 * ouverture de l'app. Le plan courant se termine, puis la file
 * repart sur le nouveau palier (installés exclus du nouveau plan).
 */
export function shouldQueueTierRestart(
  isRunning: boolean, currentTier: PackTier | null, newTier: PackTier, force: boolean,
): boolean {
  return isRunning && force && currentTier !== null && currentTier !== newTier;
}

/** Annulation pendant une étape non interruptible (inf19) :
 *  décompression/installation/calibration vont au bout malgré
 *  l'abort ; retirer le bail tout de suite laissait ce travail
 *  sans protection écran éteint. Le bail tombe à la fin réelle
 *  de la file (finally de startAutoDownloads). */
export function shouldKeepLeaseWhileCancelling(
  isRunning: boolean, step: string | null | undefined,
): boolean {
  return isRunning && isUninterruptibleStep(step);
}

export function cancelAutoDownloads(): void {
  // Une reprise en file (réveil, changement de palier) ne doit pas
  // survivre à une annulation explicite tapée après (inf20).
  restartRequested = false;
  cancelled = true;
  paused = false;
  wakePauseWaiters();
  wakeAll();
  abort?.abort();
  if (shouldKeepLeaseWhileCancelling(running, autoDownloadState().step)) {
    cancellingInstalling = true;
    setAutoDownloadState({
      retryAt: null,
      notice: 'Annulation demandée — fin de l’étape en cours, '
        + 'le service reste actif jusque-là, progression conservée.',
    });
    return;
  }
  cancellingInstalling = false;
  // Arrêt immédiat du service Android, sans attendre la fin de file
  // (l'abonnement d'état garde le bail tombé tant que cancelled).
  void downloadForeground.syncLease('auto', null);
}

export function continueOnMobileData(): void {
  networkOverride = true;
  wakeAll();
}

/** Réseau prêt ? Le feu vert données mobiles est consommé dès le
 *  retour naturel du Wi-Fi (inf18) : un consentement donné une
 *  fois ne vaut pas pour toutes les coupures de la session. */
function networkReady(): boolean {
  if (networkVerdict(connection()).ok) {
    networkOverride = false;
    return true;
  }
  return networkOverride;
}

/** Pause + réseau en cours de transfert, état restauré après. */
async function waitPauseAndNetwork(): Promise<void> {
  await waitPauseAndNetworkDuringTransfer({
    isPaused: () => paused,
    isCancelled: () => cancelled,
    networkOk: networkReady,
    waitPauseThenNetwork: () => waitPauseThenNetwork({
      isPaused: () => paused,
      isCancelled: () => cancelled,
      waitIfPaused,
      waitForNetwork,
    }),
    onWaitEnd: () => {
      // Sortie d'attente : redire la vérité (avant, la phase
      // restait waiting-network pendant la reprise du transfert,
      // bail foreground tombé alors que ça téléchargeait).
      if (!cancelled && !paused
        && (autoDownloadState().phase === 'waiting-network'
          || autoDownloadState().phase === 'paused')) {
        setAutoDownloadState({ phase: 'running', message: null });
      }
    },
  });
}

/**
 * Réveil = redémarrage seulement si l'auto est toujours activé
 * (inf23) : avant, décocher l'interrupteur hors file laissait
 * lastDeps.enabled=true et pendingFailures armé — le timer de
 * reprise (~15 min), un retour au premier plan ou du réseau
 * relançait des Go malgré le choix explicite de Lorenzo.
 */
export function shouldWakeAutoRestart(
  pendingFailures: boolean, cancelled: boolean, autoEnabled: boolean,
): boolean {
  return pendingFailures && !cancelled && autoEnabled;
}

/**
 * Réveil sans geste : retour au premier plan, retour du réseau,
 * changement de connexion. Si la file attendait un backoff, elle
 * retente tout de suite ; si elle s'était arrêtée sur échecs,
 * elle repart toute seule (sauf annulation explicite de Lorenzo
 * ou interrupteur auto coupé, inf23).
 */
export function wakeAutoDownloads(): void {
  wakeAll();
  if (!shouldWakeAutoRestart(pendingFailures, cancelled, autoEnabled)) return;
  if (running) restartRequested = true;
  else if (lastDeps) void startAutoDownloads(lastDeps, { force: true });
}

export type RetryAutoAction = 'queue-restart' | 'start-now' | 'wake-only';

/**
 * Décision pure du bouton Reprendre (inf19) : avant, cancelled
 * était remis à false AVANT le test running && cancelled, donc
 * la branche « fin d'annulation » était impossible et le geste
 * tapé pendant la fin d'une annulation était perdu (en plus de
 * défaire l'annulation en cours dans la file qui se terminait).
 */
export function planRetryAutoDownloads(
  isRunning: boolean, isCancelled: boolean, hasDeps: boolean,
): RetryAutoAction {
  if (isRunning && isCancelled) return 'queue-restart';
  if (!isRunning && hasDeps) return 'start-now';
  return 'wake-only';
}

/** Bouton « Reprendre » (bannière / panneau) : geste explicite. */
export function retryAutoDownloads(): void {
  const action = planRetryAutoDownloads(running, cancelled, lastDeps !== null);
  if (action === 'queue-restart') {
    // Fin d'annulation en cours : cancelled reste vrai jusqu'au
    // finally de la file, qui rejouera le démarrage. Le geste
    // n'est ni perdu ni transformé en dé-annulation sauvage.
    restartRequested = true;
    return;
  }
  cancelled = false;
  wakeAll();
  // Geste utilisateur, app au premier plan : moment autorisé pour
  // (re)démarrer le service Android s'il était mort/refusé.
  void downloadForeground.reconcile();
  if (action === 'start-now' && lastDeps) {
    void startAutoDownloads(lastDeps, { force: true });
  }
}

function installWakeListeners(): void {
  if (listenersInstalled) return;
  listenersInstalled = true;
  // Service de premier plan Android (lot dlfg) : l'état de la file
  // pilote le bail du service (running/retrying/waiting-network =
  // actif avec notification, pause/fin/échec = arrêté), son
  // étiquette honnête remonte dans la bannière, et ses actions de
  // notification pilotent la file comme les boutons de la bannière.
  // No-op hors Android.
  downloadForeground.setLabelHandler((label) => {
    if (autoDownloadState().foreground !== label) {
      setAutoDownloadState({ foreground: label });
    }
  });
  downloadForeground.setActionHandler((action) => {
    if (action === 'pause') pauseAutoDownloads();
    else cancelAutoDownloads();
  });
  subscribeAutoDownloads(() => {
    const state = autoDownloadState();
    let payload = cancelled && !cancellingInstalling
      ? null
      : foregroundPayloadFromAutoState(state);
    if (payload && cancelled && cancellingInstalling) {
      payload = {
        ...payload,
        detail: `Annulation demandée — fin de l’étape en cours · ${state.step ?? 'Installation'}`
          + `${state.stepDetail ? ` · ${state.stepDetail}` : ''}`,
        total: null,
        actions: false,
      };
    }
    void downloadForeground.syncLease('auto', payload);
  });
  try {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        // Dernière progression poussée dans la notification avant
        // l'arrière-plan profond (le service, lui, continue).
        void downloadForeground.flush();
      } else {
        wakeAutoDownloads();
        // Vérité native relue au retour : service mort pendant
        // l'absence (timeout dataSync, kill constructeur) alors que
        // la file tourne = redémarrage immédiat, app visible.
        void downloadForeground.reconcile();
      }
    });
  } catch { /* pas de document (tests) */ }
  try {
    window.addEventListener('online', () => wakeAutoDownloads());
  } catch { /* pas de window (tests) */ }
  try {
    connection()?.addEventListener?.('change', () => wakeAutoDownloads());
  } catch { /* Network Information absent */ }
}

function scheduleLongRetry(): void {
  if (retryTimer) clearTimeout(retryTimer);
  // App restée ouverte : même après épuisement des tentatives de
  // session, on retente dans ~15 min sans geste (quota GitHub,
  // réseau revenu entre-temps…). Fermée : prochaine ouverture.
  retryTimer = setTimeout(() => wakeAutoDownloads(), 15 * 60_000);
}

function connection(): NetworkLike | null {
  try {
    return (navigator as unknown as { connection?: NetworkLike }).connection ?? null;
  } catch {
    return null;
  }
}

async function waitForNetwork(): Promise<boolean> {
  // Attente partagée (inf18) : 4 workers GitHub en plein transfert
  // attendent le même Wi-Fi, pas 4 boucles/écouteurs concurrents.
  if (networkWaitPromise) return networkWaitPromise;
  networkWaitPromise = (async () => {
    waitingNetwork = true;
    try {
      for (;;) {
        if (cancelled) return false;
        const verdict = networkVerdict(connection());
        if (verdict.ok) {
          networkOverride = false; // feu vert mobile consommé (inf18)
          return true;
        }
        if (networkOverride) return true;
        // Pause pendant l'attente : ne pas écraser « paused » (le
        // bouton Reprendre doit rester visible, inf17).
        if (!paused) setAutoDownloadState({
          phase: 'waiting-network',
          message: `En attente : ${verdict.reason}. Reprise sur Wi-Fi ou « Continuer quand même ».`,
        });
        await new Promise<void>((resolve) => {
          const conn = connection();
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            wakeWaiters.delete(finish);
            const i = pauseWaiters.indexOf(finish);
            if (i >= 0) pauseWaiters.splice(i, 1);
            // Écouteur retiré (inf18) : avant, un par minute
            // d'attente, jamais retiré, pendant des heures.
            try { conn?.removeEventListener?.('change', finish); } catch { /* absent */ }
            resolve();
          };
          const timer = setTimeout(finish, 60_000);
          conn?.addEventListener?.('change', finish);
          pauseWaiters.push(finish);
          wakeWaiters.add(finish);
        });
      }
    } finally {
      waitingNetwork = false;
      networkWaitPromise = null;
    }
  })();
  return networkWaitPromise;
}

export interface AutoDownloadDeps {
  enabled: boolean;
  tier: PackTier;
  toast: (text: string, kind?: 'info' | 'error') => void;
}

/**
 * Démarre la file automatique (boot, réveil premier plan/réseau,
 * ou bouton Reprendre). Jamais bloquant ; les échecs sont dits,
 * retentés tout seuls avec backoff borné, et la progression de
 * chaque élément est conservée entre tentatives.
 */
export async function startAutoDownloads(
  deps: AutoDownloadDeps,
  opts: { force?: boolean } = {},
): Promise<void> {
  if (running) {
    if (shouldQueueAutoRestart(running, cancelled, opts.force === true)
      || shouldQueueTierRestart(running, startedForTier, deps.tier, opts.force === true)) {
      restartRequested = true;
      lastDeps = deps;
      autoEnabled = deps.enabled;
    }
    return;
  }
  if (startedForTier === deps.tier && !opts.force) return;
  // Jamais en e2e/CI : la suite ne doit pas télécharger des Go.
  const e2e = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_BEATCREW_E2E === '1'
    || (typeof navigator !== 'undefined' && navigator.webdriver === true);
  if (e2e) return;
  // Écouteurs avant le retour « désactivé » (inf18) : un service
  // orphelin survivant à un rechargement WebView doit être arrêté
  // même si l'auto est coupé, pas brûler le budget dataSync.
  installWakeListeners();
  autoEnabled = deps.enabled;
  lastDeps = deps;
  if (!deps.enabled) {
    setAutoDownloadState({ phase: 'disabled', message: 'Téléchargement auto désactivé (Réglages → Packs).' });
    return;
  }
  startedForTier = deps.tier;
  running = true;
  pendingFailures = false;
  cancelled = false;
  paused = false;

  try {
    await banks.init();
    const installedPackIds = new Set(banks.list().map((b) => b.packId).filter((x): x is string => !!x));

    // Sonde modèles : ne télécharger que ce qui tournera ici.
    const { LOCAL_MODELS, NATIVE_LLM_MODEL, probeLocalAi, localModelTierBlockReason, orderedLocalCandidates } = await import('../localai/manifest');
    const { verifyModel } = await import('../localai/store');
    const { localTierDemotions, nativeLlmState } = await import('../localai/runtime');
    const caps = await probeLocalAi().catch(() => null);
    const readyModelIds = new Set<string>();
    let e5Runnable = false;
    let qwenRunnable = false;
    const extraModels: string[] = [];
    if (caps) {
      for (const model of LOCAL_MODELS) {
        const runnable = localModelTierBlockReason(model, caps) === null;
        if (model.id === 'e5-small') e5Runnable = runnable;
        if (model.id === 'qwen25-05b') qwenRunnable = runnable;
        if ((await verifyModel(model).catch(() => ({ ok: false }))).ok) readyModelIds.add(model.id);
      }
      const demoted = new Set(Object.keys(localTierDemotions()));
      const allIds = new Set(LOCAL_MODELS.map((m) => m.id));
      for (const model of [orderedLocalCandidates('feature-extraction', caps, allIds, demoted)[0],
        orderedLocalCandidates('text-generation', caps, allIds, demoted)[0]]) {
        if (model && model.tier > 0) extraModels.push(model.id);
      }
      const native = await nativeLlmState().catch(() => null);
      if (native?.nativeCompiled) {
        if (native.modelReady) readyModelIds.add(NATIVE_LLM_MODEL.id);
        else extraModels.push(NATIVE_LLM_MODEL.id);
      }
    }

    const plan = planAutoDownloads({
      tier: deps.tier, installedPackIds, readyModelIds, e5Runnable, qwenRunnable, extraModels,
    });
    if (!plan.length) {
      pendingFailures = false;
      setAutoDownloadState({
        phase: 'done', current: null, queue: [], failed: [], notice: null, step: null, stepDetail: null, retryAt: null,
        message: 'Contenu déjà sur l’appareil.',
      });
      return;
    }
    const failedMessages: string[] = [];
    const installedLabels: string[] = [];
    setAutoDownloadState({
      // Pause tapée pendant la préparation du plan (inf22) : ne
      // pas réécrire « running » par-dessus, le bail foreground
      // resterait allumé pendant toute l'attente de reprise.
      phase: paused ? 'paused' : 'running',
      queue: plan.map((i) => i.label),
      failed: [],
      notice: null,
      message: 'Téléchargement auto, pause possible.',
    });

    const runItem = async (item: AutoPlanItem): Promise<void> => {
      if (!(await waitPauseThenNetwork({
        isPaused: () => paused,
        isCancelled: () => cancelled,
        waitIfPaused,
        waitForNetwork,
      }))) {
        throw new DOMException('Téléchargement annulé', 'AbortError');
      }
      // sortie d'attente réseau/pause : la phase doit redire la
      // vérité (avant, elle restait « waiting-network » pendant
      // tout le téléchargement, les patches de progression étant
      // purement numériques). Étape pcfix remise à Téléchargement :
      // une reprise ne doit pas hériter de l'étape figée précédente.
      setAutoDownloadState({
        phase: paused ? 'paused' : 'running', message: null,
        step: 'Téléchargement', stepDetail: null,
      });
      abort = new AbortController();
      const itemAbort = abort;
      // Tentative vivante (inf20) : après un gel détecté, le travail
      // interrompu peut continuer en zombie (étape qui ignore
      // l'abort) pendant que la file avance sur l'élément suivant ;
      // ses progrès/avertissements tardifs écrasaient l'état de
      // l'élément courant. Une tentative morte ne parle plus.
      let attemptAlive = true;
      const warn = (message: string) => {
        if (attemptAlive) setAutoDownloadState({ notice: message });
      };
      // Étape réelle transmise (lot pcfix) + progression monotone
      // conservée entre tentatives (lot dlfix) : avant pcfix, phase/
      // current étaient jetés et la bannière restait « Téléchargement
      // 100 % » pendant toute l'installation Salamander. L'étape
      // n'est émise que quand elle change (coalescence préservée).
      let lastStep = '';
      let lastProgressAt = Date.now();
      // Base du progrès significatif (inf21) : le goutte-à-goutte
      // ne réarme plus la garde anti-gel.
      let meaningfulBase = {
        received: progressByItem.get(item.id)?.received ?? 0, stepKey: '',
      };
      let lastSeen = { ...meaningfulBase };
      const progress = (p: Partial<PackProgress> & { received: number; total: number | null }) => {
        if (!attemptAlive) return;
        const merged = mergeAutoProgress(progressByItem.get(item.id), p);
        const { received, total } = merged;
        const totalApprox = merged.totalApprox ?? false;
        progressByItem.set(item.id, merged);
        const { step, detail } = describeAutoStep(p);
        const key = `${step}|${detail ?? ''}`;
        lastSeen = { received, stepKey: key };
        if (isMeaningfulAutoProgress(meaningfulBase, lastSeen)) {
          meaningfulBase = { ...lastSeen };
          lastProgressAt = Date.now();
        }
        if (key !== lastStep) {
          lastStep = key;
          setAutoDownloadState({ received, total, totalApprox, step, stepDetail: detail });
        } else {
          setAutoDownloadState({ received, total, totalApprox });
        }
      };
      // Garde anti-pendaison (lot pcfix) branchée sur runAutoQueue
      // (inf11) : aucun progrès pendant 4 min = étape figée
      // (OPFS/décodage muet). On avorte l'élément et on lève : la
      // file dlfix retente tout seule avec backoff borné,
      // progression conservée, échec dit dans failed/notice si les
      // tentatives s'épuisent — au lieu de rester à 100 % pour
      // toujours ou de sauter l'élément en silence. Les étapes
      // longues légitimes émettent leur progrès (copie x/y,
      // calibration) ; pause/annulation ne comptent pas.
      const STALL_MS = 240_000;
      let stallTimer: ReturnType<typeof setInterval> | null = null;
      const stallGuard = new Promise<never>((_, reject) => {
        stallTimer = setInterval(() => {
          if (paused || cancelled || waitingNetwork) {
            // Immobilité voulue : la base repart de la dernière
            // valeur vue, pas de faux gel à la reprise.
            lastProgressAt = Date.now();
            meaningfulBase = { ...lastSeen };
            return;
          }
          if (Date.now() - lastProgressAt > STALL_MS) {
            attemptAlive = false;
            itemAbort.abort();
            reject(new Error(
              'aucun progrès significatif depuis 4 minutes (étape figée ou connexion en goutte-à-goutte) : élément interrompu, fichiers reçus gardés, reprise automatique',
            ));
          }
        }, 15_000);
      });
      try {
        await Promise.race([stallGuard, (async () => {
          if (item.kind === 'model' && item.modelId) {
            const { localModelById, NATIVE_LLM_MODEL } = await import('../localai/manifest');
            if (item.modelId === NATIVE_LLM_MODEL.id) {
              const { downloadNativeLlm } = await import('../localai/runtime');
              await downloadNativeLlm((received, total) => {
                progress({ received, total });
              }, itemAbort.signal, {
                waitIfPaused: waitPauseAndNetwork,
                shouldPause: () => paused || !networkReady(),
              });
            } else {
              const { downloadModel } = await import('../localai/store');
              const model = localModelById(item.modelId)!;
              await downloadModel(model, progress, itemAbort.signal, warn, { waitIfPaused: waitPauseAndNetwork });
            }
          } else if (item.kind === 'pack-direct' && item.pack) {
            await downloadAndInstallPack(item.pack, progress, itemAbort.signal, warn, { waitIfPaused: waitPauseAndNetwork });
          } else if (item.kind === 'pack-github' && item.pack) {
            await downloadGithubPack(item.pack, {
              signal: itemAbort.signal,
              onWarning: warn,
              waitIfPaused: waitPauseAndNetwork,
              onProgress: progress,
            });
          }
        })()]);
      } finally {
        attemptAlive = false;
        if (stallTimer) clearInterval(stallTimer);
      }
      progressByItem.delete(item.id);
    };

    const result = await runAutoQueue(plan, {
      runItem,
      sleep: async (ms) => {
        waitingRetry = true;
        try { return await sleepWakeable(ms); }
        finally { waitingRetry = false; }
      },
      isCancelled: () => cancelled,
      maxAttempts: 5,
      onEvent: (event) => {
        if (event.type === 'started') {
          const stored = progressByItem.get(event.item.id);
          setAutoDownloadState({
            phase: paused ? 'paused' : 'running',
            current: event.item.label,
            received: Math.min(stored?.received ?? 0, stored?.total ?? stored?.received ?? 0),
            total: stored?.total ?? event.item.pack?.sizeBytes ?? null,
            totalApprox: stored?.totalApprox ?? event.item.pack?.sizeApprox ?? false,
            queue: event.queue,
            message: event.attempt > 1
              ? `Reprise automatique de « ${event.item.label} » (tentative ${event.attempt}) : progression conservée.`
              : null,
            step: 'Téléchargement',
            stepDetail: null,
            retryAt: null,
          });
        } else if (event.type === 'installed') {
          installedLabels.push(event.item.label);
          setAutoDownloadState({ installed: [...installedLabels], step: null, stepDetail: null });
        } else if (event.type === 'retry-scheduled') {
          // raison visible immédiatement et gardée en notice :
          // la rebascule sur l'élément suivant n'est plus muette
          setAutoDownloadState({ notice: event.message, message: event.message });
        } else if (event.type === 'waiting-retry') {
          const stored = progressByItem.get(event.item.id);
          setAutoDownloadState({
            phase: phaseWhileWaitingRetry(paused),
            current: event.item.label,
            received: Math.min(stored?.received ?? 0, stored?.total ?? stored?.received ?? 0),
            total: stored?.total ?? event.item.pack?.sizeBytes ?? null,
            totalApprox: stored?.totalApprox ?? event.item.pack?.sizeApprox ?? false,
            queue: event.queue,
            message: event.message,
            notice: event.message,
            step: null,
            stepDetail: null,
            // échéance réelle pour le compte à rebours vivant
            // de la bannière (inf19), pas le texte figé
            retryAt: Date.now() + event.delayMs,
          });
        } else if (event.type === 'failed') {
          failedMessages.push(`${event.item.label} : ${event.message}`);
          setAutoDownloadState({
            failed: [...failedMessages],
            notice: `Échec de « ${event.item.label} » après ${event.attempts} tentative(s) : ${event.message}`,
            step: null,
            stepDetail: null,
          });
        }
      },
    });

    if (result.cancelled) {
      pendingFailures = true;
      if (!autoEnabled) {
        setAutoDownloadState({
          phase: 'disabled', current: null, queue: [], step: null, stepDetail: null, retryAt: null,
          failed: failedMessages,
          message: 'Téléchargement auto désactivé (Réglages → Packs) : fichiers reçus gardés, reprise si tu le réactives.',
        });
        return;
      }
      setAutoDownloadState({
        phase: 'idle',
        current: null,
        queue: [],
        step: null,
        stepDetail: null,
        retryAt: null,
        failed: failedMessages,
        message: 'Annulés pour cette session, fichiers reçus gardés. '
          + 'Reprise à la prochaine ouverture ou bouton Reprendre (panneau Packs).',
      });
    } else if (result.failed.length) {
      pendingFailures = true;
      scheduleLongRetry();
      setAutoDownloadState({
        phase: 'error',
        current: null,
        queue: [],
        step: null,
        stepDetail: null,
        retryAt: null,
        failed: failedMessages,
        message: `Échec après reprises : ${result.failed.map((f) => f.item.label).join(', ')}. `
          + 'Progression conservée ; reprise automatique au retour au premier plan, '
          + 'au retour du réseau, dans ~15 min si l’app reste ouverte, ou bouton Reprendre.',
      });
    } else {
      pendingFailures = false;
      setAutoDownloadState({
        phase: 'done',
        current: null,
        queue: [],
        failed: [],
        notice: null,
        step: null,
        stepDetail: null,
        retryAt: null,
        message: installedLabels.length
          ? `Contenu à jour (${installedLabels.length} installé(s) cette session) : les agents s’en servent dès la prochaine génération.`
          : 'Rien de nouveau à télécharger.',
      });
    }
  } catch (e) {
    pendingFailures = true;
    scheduleLongRetry();
    setAutoDownloadState({
      phase: 'error',
      step: null,
      stepDetail: null,
      retryAt: null,
      message: `Téléchargement interrompu : ${errorFr(e)} `
        + 'Reprise automatique au retour au premier plan / du réseau, ou bouton Reprendre. '
        + 'Progression conservée.',
    });
  } finally {
    running = false;
    abort = null;
    if (cancellingInstalling) {
      // Fin réelle de l'étape d'installation annulée (inf19) :
      // le bail gardé pendant l'annulation tombe maintenant.
      cancellingInstalling = false;
      void downloadForeground.syncLease('auto', null);
    }
    if (restartRequested) {
      restartRequested = false;
      if (lastDeps) {
        // Reprise demandée pendant la fin d'annulation (inf19) :
        // cancelled est levé ici, pas pendant que l'ancienne
        // file se terminait.
        cancelled = false;
        void startAutoDownloads(lastDeps, { force: true });
      }
    }
  }
}

/**
 * Interrupteur auto du panneau (inf18) : avant, décocher pendant
 * un téléchargement ne changeait rien avant la prochaine
 * ouverture — l'écran disait désactivé, la file continuait.
 * Cocher relance tout de suite, progression conservée.
 */
export function setAutoDownloadsEnabled(
  enabled: boolean, deps?: AutoDownloadDeps,
): void {
  autoEnabled = enabled;
  if (!enabled) {
    // Désactivation durable (inf23) : timer de reprise annulé et
    // deps marquées désactivées, aucun réveil ne relance en douce.
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    if (lastDeps) lastDeps = { ...lastDeps, enabled: false };
    restartRequested = false;
    if (running) cancelAutoDownloads();
    else {
      void downloadForeground.syncLease('auto', null);
      setAutoDownloadState({
        phase: 'disabled',
        message: 'Téléchargement auto désactivé (Réglages → Packs).',
      });
    }
    return;
  }
  if (deps) lastDeps = deps;
  retryAutoDownloads();
}

/** État natif du service Android (diagnostic), null hors Android. */
export async function autoDownloadForegroundState() {
  return downloadForeground.getState();
}
