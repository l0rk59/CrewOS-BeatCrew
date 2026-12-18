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
// - pause / reprise / annulation à tout moment, reprise par fichier
//   après coupure ou fermeture (cache OPFS, voir github.ts) ;
// - licences libres vérifiées uniquement (catalogue + manifest
//   modèles, commits épinglés) ; ce qui n'a pas de source CORS fiable
//   reste en import guidé, dit comme tel, jamais présenté comme auto ;
// - aucun réglage ni verrou manuel écrasé (l'installeur préserve les
//   verrous de niveau, le gestionnaire ne touche à aucun réglage) ;
// - jamais pendant les tests e2e (build e2e ou webdriver) : la CI ne
//   doit pas télécharger des Go.

import { banks } from '../audio/banks';
import { CONTENT_PACKS, type ContentPack, type PackTier } from './catalog';
import { downloadAndInstallPack } from './download';
import { downloadGithubPack } from './github';
import { setAutoDownloadState } from './auto-state';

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
  ['karoryfer-swirly-drums', 'Karoryfer Swirly Drums (kit CC0)', 'sfzinstruments/karoryfer.swirly-drums', 'c40dafe0011cb2e54c0c220ff0fa308a11fc60f5', 'complet', 0, -1, ''],
  ['karoryfer-frankensnare', 'Karoryfer Frankensnare (caisses CC0)', 'sfzinstruments/karoryfer.frankensnare', '9151c2d79fcbb73c65d63f78918d4ba7abc91a81', 'complet', 0, -1, ''],
  ['karoryfer-black-and-blue-basses', 'Karoryfer Black and Blue Basses (basses CC0)', 'sfzinstruments/karoryfer.black-and-blue-basses', '6e7d674cdb41be7a54dbccb15472401ad01099b9', 'complet', 0, 33, 'basses Black and Blue'],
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
  pack(byId('salamander-grand-piano'), 'pack-github');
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

let running = false;
let paused = false;
let cancelled = false;
let networkOverride = false;
let abort: AbortController | null = null;
const pauseWaiters: Array<() => void> = [];
let startedForTier: PackTier | null = null;

const wakePauseWaiters = () => pauseWaiters.splice(0).forEach((fn) => fn());

async function waitIfPaused(): Promise<void> {
  while (paused && !cancelled) {
    await new Promise<void>((resolve) => pauseWaiters.push(resolve));
  }
}

export function pauseAutoDownloads(): void {
  if (!running) return;
  paused = true;
  setAutoDownloadState({ phase: 'paused', message: 'En pause.' });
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
  abort?.abort();
}

export function continueOnMobileData(): void {
  networkOverride = true;
  wakePauseWaiters();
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
      const timer = setTimeout(resolve, 60_000);
      conn?.addEventListener?.('change', () => {
        clearTimeout(timer);
        resolve();
      });
      pauseWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

export interface AutoDownloadDeps {
  enabled: boolean;
  tier: PackTier;
  toast: (text: string, kind?: 'info' | 'error') => void;
}

/**
 * Démarre (une fois par session et par palier) la file automatique.
 * Appelé au boot, jamais bloquant ; les échecs sont dits dans la
 * bannière et retentés à la prochaine ouverture, sans toast agressif.
 */
export async function startAutoDownloads(deps: AutoDownloadDeps): Promise<void> {
  if (running || startedForTier === deps.tier) return;
  if (!deps.enabled) {
    setAutoDownloadState({ phase: 'disabled', message: 'Téléchargement auto désactivé (Réglages → Packs).' });
    return;
  }
  // Jamais en e2e/CI : la suite ne doit pas télécharger des Go.
  const e2e = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_BEATCREW_E2E === '1'
    || (typeof navigator !== 'undefined' && navigator.webdriver === true);
  if (e2e) return;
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
      // Palier supérieur sélectionné par tâche (capacités sondées,
      // pauses après échec respectées) : téléchargé après les bases.
      const demoted = new Set(Object.keys(localTierDemotions()));
      const allIds = new Set(LOCAL_MODELS.map((m) => m.id));
      for (const model of [orderedLocalCandidates('feature-extraction', caps, allIds, demoted)[0],
        orderedLocalCandidates('text-generation', caps, allIds, demoted)[0]]) {
        if (model && model.tier > 0) extraModels.push(model.id);
      }
      // GGUF natif : seulement si llama.cpp est réellement compilé
      // dans cet APK, sinon pas de 3 Go téléchargés pour rien.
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
      setAutoDownloadState({ phase: 'done', current: null, queue: [], message: 'Contenu déjà sur l’appareil.' });
      return;
    }
    setAutoDownloadState({
      phase: 'running',
      queue: plan.map((i) => i.label),
      message: 'Téléchargement auto, pause possible.',
    });

    const installed: string[] = [];
    for (const item of plan) {
      if (cancelled) break;
      await waitIfPaused();
      if (!(await waitForNetwork())) break;
      setAutoDownloadState({
        phase: paused ? 'paused' : 'running',
        current: item.label,
        received: 0,
        total: item.pack?.sizeBytes || null,
        totalApprox: item.pack?.sizeApprox ?? false,
        queue: plan.slice(plan.indexOf(item) + 1).map((i) => i.label),
        message: null,
      });
      abort = new AbortController();
      // Avertissement quota bas : visible dans la bannière, jamais
      // bloquant, aucun geste demandé (store.ts (quota)).
      const warn = (message: string) => setAutoDownloadState({ message });
      const progress = (p: { received: number; total: number | null }) =>
        setAutoDownloadState({ received: p.received, total: p.total });
      try {
        if (item.kind === 'model' && item.modelId) {
          // Jamais de blocage sur le quota estimé pour les modèles :
          // l'estimation navigateur peut annoncer quelques centaines
          // de Mo sur un téléphone de 1 To. On tente, reprise par
          // fichier, avertissement non bloquant (warn), et un vrai
          // refus OPFS/disque est dit tel quel.
          const { localModelById, NATIVE_LLM_MODEL } = await import('../localai/manifest');
          if (item.modelId === NATIVE_LLM_MODEL.id) {
            const { downloadNativeLlm } = await import('../localai/runtime');
            await downloadNativeLlm((received, total) => {
              setAutoDownloadState({ received, total });
            }, abort.signal);
          } else {
            const { downloadModel } = await import('../localai/store');
            const model = localModelById(item.modelId)!;
            await downloadModel(model, progress, abort.signal, warn);
          }
        } else if (item.kind === 'pack-direct' && item.pack) {
          await downloadAndInstallPack(item.pack, progress, abort.signal, warn);
        } else if (item.kind === 'pack-github' && item.pack) {
          await downloadGithubPack(item.pack, {
            signal: abort.signal,
            onWarning: warn,
            waitIfPaused,
            onProgress: progress,
          });
        }
        installed.push(item.label);
        setAutoDownloadState({ installed: [...installed] });
      } catch (e) {
        if (cancelled || (e instanceof DOMException && e.name === 'AbortError')) break;
        // Un élément qui échoue ne bloque pas la file ; il sera
        // retenté à la prochaine ouverture (reprise par fichier).
        setAutoDownloadState({
          message: `${item.label} : ${e instanceof Error ? e.message : String(e)} Reprise à la prochaine ouverture.`,
        });
      }
    }
    setAutoDownloadState({
      phase: cancelled ? 'idle' : 'done',
      current: null,
      queue: [],
      message: cancelled
        ? 'Annulés pour cette session, fichiers reçus gardés.'
        : installed.length
          ? `Contenu à jour (${installed.length} installé(s) cette session).`
          : 'Rien de nouveau à télécharger.',
    });
  } catch (e) {
    setAutoDownloadState({
      phase: 'error',
      message: `Téléchargement interrompu : ${e instanceof Error ? e.message : String(e)} Reprise à la prochaine ouverture.`,
    });
  } finally {
    running = false;
    abort = null;
  }
}
