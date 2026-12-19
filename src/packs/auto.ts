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
//   pendant le transfert et l'attente de reprise (notification de
//   progression, actions Pause/Annuler, verrou CPU), arrêté en
//   pause/attente Wi-Fi/fin ; état honnête dans la bannière si le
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
import { downloadForeground, foregroundPayloadFromAutoState } from './foreground';
import { errorFr } from '../core/util';

export interface NetworkLike {
  type?: string;
  effectiveType?: string;
  saveData?: boolean;
  addEventListener?: (type: 'change', fn: () => void) => void;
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
let lastDeps: AutoDownloadDeps | null = null;
let pendingFailures = false;
let listenersInstalled = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
/** progression par élément, conservée entre tentatives (jamais 0 %) */
const progressByItem = new Map<string, { received: number; total: number | null }>();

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
  if (!running) return;
  paused = true;
  setAutoDownloadState({
    phase: 'paused',
    message: 'En pause — progression conservée, reprise au tap Reprendre.',
  });
}

export function resumeAutoDownloads(): void {
  paused = false;
  wakePauseWaiters();
  if (running) setAutoDownloadState({ phase: 'running', message: null });
}

export function cancelAutoDownloads(): void {
  cancelled = true;
  paused = false;
  wakePauseWaiters();
  wakeAll();
  abort?.abort();
  // Arrêt immédiat du service Android, sans attendre la fin de file
  // (l'abonnement d'état garde le bail tombé tant que cancelled).
  void downloadForeground.syncLease('auto', null);
}

export function continueOnMobileData(): void {
  networkOverride = true;
  wakePauseWaiters();
  wakeAll();
}

/**
 * Réveil sans geste : retour au premier plan, retour du réseau,
 * changement de connexion. Si la file attendait un backoff, elle
 * retente tout de suite ; si elle s'était arrêtée sur échecs,
 * elle repart toute seule (sauf annulation explicite de Lorenzo).
 */
export function wakeAutoDownloads(): void {
  wakeAll();
  if (!running && lastDeps && pendingFailures && !cancelled) {
    void startAutoDownloads(lastDeps, { force: true });
  }
}

/** Bouton « Reprendre » (bannière / panneau) : geste explicite. */
export function retryAutoDownloads(): void {
  cancelled = false;
  wakeAll();
  // Geste utilisateur, app au premier plan : moment autorisé pour
  // (re)démarrer le service Android s'il était mort/refusé.
  void downloadForeground.reconcile();
  if (!running && lastDeps) {
    void startAutoDownloads(lastDeps, { force: true });
  }
}

function installWakeListeners(): void {
  if (listenersInstalled) return;
  listenersInstalled = true;
  // Service de premier plan Android (lot dlfg) : l'état de la file
  // pilote le bail du service (running/retrying = actif avec
  // notification, pause/attente Wi-Fi/fin/échec = arrêté), son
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
    const payload = cancelled
      ? null
      : foregroundPayloadFromAutoState(autoDownloadState());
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
  for (;;) {
    if (cancelled) return false;
    const verdict = networkVerdict(connection());
    if (verdict.ok || networkOverride) return true;
    setAutoDownloadState({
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
        resolve();
      };
      const timer = setTimeout(finish, 60_000);
      conn?.addEventListener?.('change', finish);
      pauseWaiters.push(finish);
      wakeWaiters.add(finish);
    });
  }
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
  if (running) return;
  if (startedForTier === deps.tier && !opts.force) return;
  if (!deps.enabled) {
    setAutoDownloadState({ phase: 'disabled', message: 'Téléchargement auto désactivé (Réglages → Packs).' });
    return;
  }
  // Jamais en e2e/CI : la suite ne doit pas télécharger des Go.
  const e2e = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_BEATCREW_E2E === '1'
    || (typeof navigator !== 'undefined' && navigator.webdriver === true);
  if (e2e) return;
  lastDeps = deps;
  installWakeListeners();
  startedForTier = deps.tier;
  running = true;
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
        phase: 'done', current: null, queue: [], failed: [], notice: null, step: null, stepDetail: null,
        message: 'Contenu déjà sur l’appareil.',
      });
      return;
    }
    const failedMessages: string[] = [];
    const installedLabels: string[] = [];
    setAutoDownloadState({
      phase: 'running',
      queue: plan.map((i) => i.label),
      failed: [],
      notice: null,
      message: 'Téléchargement auto, pause possible.',
    });

    const runItem = async (item: AutoPlanItem): Promise<void> => {
      await waitIfPaused();
      if (cancelled) throw new DOMException('Téléchargement annulé', 'AbortError');
      if (!(await waitForNetwork())) {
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
      const warn = (message: string) => setAutoDownloadState({ notice: message });
      // Étape réelle transmise (lot pcfix) + progression monotone
      // conservée entre tentatives (lot dlfix) : avant pcfix, phase/
      // current étaient jetés et la bannière restait « Téléchargement
      // 100 % » pendant toute l'installation Salamander. L'étape
      // n'est émise que quand elle change (coalescence préservée).
      let lastStep = '';
      let lastProgressAt = Date.now();
      const progress = (p: Partial<PackProgress> & { received: number; total: number | null }) => {
        lastProgressAt = Date.now();
        const prev = progressByItem.get(item.id);
        const received = Math.max(prev?.received ?? 0, p.received);
        const total = p.total ?? prev?.total ?? null;
        progressByItem.set(item.id, { received, total });
        const { step, detail } = describeAutoStep(p);
        const key = `${step}|${detail ?? ''}`;
        if (key !== lastStep) {
          lastStep = key;
          setAutoDownloadState({ received, total, step, stepDetail: detail });
        } else {
          setAutoDownloadState({ received, total });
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
          if (paused || cancelled) { lastProgressAt = Date.now(); return; }
          if (Date.now() - lastProgressAt > STALL_MS) {
            itemAbort.abort();
            reject(new Error(
              'aucun progrès depuis 4 minutes (étape figée) : élément interrompu, fichiers reçus gardés, reprise automatique',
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
              }, itemAbort.signal);
            } else {
              const { downloadModel } = await import('../localai/store');
              const model = localModelById(item.modelId)!;
              await downloadModel(model, progress, itemAbort.signal, warn, { waitIfPaused });
            }
          } else if (item.kind === 'pack-direct' && item.pack) {
            await downloadAndInstallPack(item.pack, progress, itemAbort.signal, warn, { waitIfPaused });
          } else if (item.kind === 'pack-github' && item.pack) {
            await downloadGithubPack(item.pack, {
              signal: itemAbort.signal,
              onWarning: warn,
              waitIfPaused,
              onProgress: progress,
            });
          }
        })()]);
      } finally {
        if (stallTimer) clearInterval(stallTimer);
      }
      progressByItem.delete(item.id);
    };

    const result = await runAutoQueue(plan, {
      runItem,
      sleep: sleepWakeable,
      isCancelled: () => cancelled,
      maxAttempts: 5,
      onEvent: (event) => {
        if (event.type === 'started') {
          const stored = progressByItem.get(event.item.id);
          setAutoDownloadState({
            phase: paused ? 'paused' : 'running',
            current: event.item.label,
            received: stored?.received ?? 0,
            total: stored?.total ?? event.item.pack?.sizeBytes ?? null,
            totalApprox: event.item.pack?.sizeApprox ?? false,
            queue: event.queue,
            message: event.attempt > 1
              ? `Reprise automatique de « ${event.item.label} » (tentative ${event.attempt}) : progression conservée.`
              : null,
            step: 'Téléchargement',
            stepDetail: null,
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
            phase: 'retrying',
            current: event.item.label,
            received: stored?.received ?? 0,
            total: stored?.total ?? event.item.pack?.sizeBytes ?? null,
            totalApprox: event.item.pack?.sizeApprox ?? false,
            queue: event.queue,
            message: event.message,
            notice: event.message,
            step: null,
            stepDetail: null,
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
      setAutoDownloadState({
        phase: 'idle',
        current: null,
        queue: [],
        step: null,
        stepDetail: null,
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
      message: `Téléchargement interrompu : ${errorFr(e)} `
        + 'Reprise automatique au retour au premier plan / du réseau, ou bouton Reprendre. '
        + 'Progression conservée.',
    });
  } finally {
    running = false;
    abort = null;
  }
}

/** État natif du service Android (diagnostic), null hors Android. */
export async function autoDownloadForegroundState() {
  return downloadForeground.getState();
}
