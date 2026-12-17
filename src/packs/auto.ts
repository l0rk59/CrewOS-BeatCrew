// Téléchargement automatique zéro geste (demande de Lorenzo,
// 2026-12-17 : « Je dois tout télécharger par moi même ? Sa serait
// bien que ce soit fait en automatique non ? »).
//
// À l'ouverture de l'app, en arrière-plan et sans bloquer quoi que
// ce soit : Essentiel d'abord (MuseScore General SF3, modèle e5),
// puis le palier Monde (VCSL CC0 fichier par fichier depuis le dépôt
// officiel), puis Complet (kits/basses Karoryfer CC0, modèle Qwen si
// l'appareil le peut). Les agents utilisent chaque contenu dès qu'il
// est installé (banks.registerSfzPack / état modèle revérifié).
//
// Garde-fous honnêtes :
// - jamais sur données mobiles détectées, économie de données ou
//   réseau lent détecté, sans feu vert explicite (« Continuer quand
//   même » dans la bannière) ; reprise automatique quand le Wi-Fi
//   revient (événement change de Network Information, quand dispo) ;
// - espace disque vérifié avant chaque gros élément ;
// - pause / reprise / annulation à tout moment, reprise par fichier
//   après coupure ou fermeture (cache OPFS, voir github.ts) ;
// - licences libres vérifiées uniquement (catalogue + manifest
//   modèles) ; ce qui n'a pas de source CORS fiable (Salamander SF2)
//   reste en import guidé, dit comme tel, jamais présenté comme auto ;
// - aucun réglage ni verrou manuel écrasé (l'installeur préserve les
//   verrous de niveau, le gestionnaire ne touche à aucun réglage) ;
// - jamais pendant les tests e2e (build e2e ou webdriver) : la CI ne
//   doit pas télécharger des Go.

import { banks } from '../audio/banks';
import { CONTENT_PACKS, type ContentPack, type PackTier } from './catalog';
import { downloadAndInstallPack, storageEstimate } from './download';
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
  if (!conn) return { ok: true, reason: 'réseau non détectable ici : téléchargement visible, pause à un tap' };
  if (conn.saveData) return { ok: false, reason: 'économie de données activée sur l’appareil' };
  if (conn.type === 'cellular') return { ok: false, reason: 'données mobiles détectées (pas de Wi-Fi)' };
  if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g' || conn.effectiveType === '3g') {
    return { ok: false, reason: `réseau lent détecté (${conn.effectiveType})` };
  }
  return { ok: true, reason: conn.type === 'wifi' ? 'Wi-Fi détecté' : 'réseau non mobile détecté' };
}

/** Kits/basses Karoryfer CC0 supplémentaires (dépôts sfzinstruments officiels). */
export const KARORYFER_AUTO_KITS: ContentPack[] = [
  ['karoryfer-swirly-drums', 'Karoryfer Swirly Drums (kit CC0)', 'sfzinstruments/karoryfer.swirly-drums'],
  ['karoryfer-frankensnare', 'Karoryfer Frankensnare (caisses CC0)', 'sfzinstruments/karoryfer.frankensnare'],
  ['karoryfer-meatbass', 'Karoryfer Meatbass (basse CC0)', 'sfzinstruments/karoryfer.meatbass'],
  ['karoryfer-growlybass', 'Karoryfer Growlybass (basse CC0)', 'sfzinstruments/karoryfer.growlybass'],
  ['karoryfer-black-and-blue-basses', 'Karoryfer Black and Blue Basses (basses CC0)', 'sfzinstruments/karoryfer.black-and-blue-basses'],
].map(([id, name, repo]) => ({
  id, name, tier: 'complet' as PackTier, url: null,
  fileName: `${id}.zip`, format: 'sfz' as const,
  // taille réelle lue dans l'arbre GitHub avant téléchargement
  sizeBytes: 0, sizeApprox: true,
  licence: 'CC0',
  attribution: 'Karoryfer Samples — CC0 (releases à partir du 2022-11-04 uniquement)',
  source: `github.com/${repo} (automatique fichier par fichier)`,
  description: 'Kit enregistré CC0 téléchargé automatiquement depuis le dépôt officiel sfzinstruments.',
  playableNow: true,
  autoGithub: { repo, ref: 'main' },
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
 * Plan pur et testé : ordre intelligent (Essentiel → Monde →
 * Complet), déjà installés retirés, VSCO2 seulement en secours si
 * VCSL n'est ni installé ni planifié (VCSL inclut l'essentiel de
 * VSCO2 : pas de double téléchargement de ~3 Go), Qwen seulement si
 * la sonde dit qu'il tournera.
 */
export function planAutoDownloads(input: {
  tier: PackTier;
  installedPackIds: ReadonlySet<string>;
  readyModelIds: ReadonlySet<string>;
  qwenRunnable: boolean;
  e5Runnable: boolean;
}): AutoPlanItem[] {
  const max = TIER_ORDER[input.tier];
  const items: AutoPlanItem[] = [];
  const byId = (id: string) => CONTENT_PACKS.find((p) => p.id === id)!;

  const musescore = byId('musescore-general-sf3');
  if (!input.installedPackIds.has(musescore.id)) {
    items.push({ kind: 'pack-direct', id: musescore.id, label: musescore.name, tier: 'essentiel', pack: musescore });
  }
  if (input.e5Runnable && !input.readyModelIds.has('e5-small')) {
    items.push({ kind: 'model', id: 'e5-small', label: 'Modèle IA locale e5-small (135 Mo, MIT)', tier: 'essentiel', modelId: 'e5-small' });
  }
  if (max >= 1) {
    const vcsl = byId('vcsl');
    const vsco = byId('vsco2-ce');
    if (!input.installedPackIds.has(vcsl.id)) {
      items.push({ kind: 'pack-github', id: vcsl.id, label: vcsl.name, tier: 'monde', pack: vcsl });
    } else if (!input.installedPackIds.has(vsco.id)) {
      // VCSL déjà là : VSCO2 n'apporterait que des doublons, on ne
      // le télécharge pas tout seul (import guidé possible).
    }
  }
  if (max >= 2) {
    const rusty = byId('big-rusty-drums');
    if (!input.installedPackIds.has(rusty.id)) {
      items.push({ kind: 'pack-github', id: rusty.id, label: rusty.name, tier: 'complet', pack: rusty });
    }
    for (const kit of KARORYFER_AUTO_KITS) {
      if (!input.installedPackIds.has(kit.id)) {
        items.push({ kind: 'pack-github', id: kit.id, label: kit.name, tier: 'complet', pack: kit });
      }
    }
    if (input.qwenRunnable && !input.readyModelIds.has('qwen25-05b')) {
      items.push({ kind: 'model', id: 'qwen25-05b', label: 'Modèle IA locale Qwen2.5 0.5B (490 Mo, Apache-2.0)', tier: 'complet', modelId: 'qwen25-05b' });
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
let pauseWaiters: Array<() => void> = [];
let startedForTier: PackTier | null = null;

function wakePauseWaiters(): void {
  const waiters = pauseWaiters;
  pauseWaiters = [];
  for (const fn of waiters) fn();
}

async function waitIfPaused(): Promise<void> {
  while (paused && !cancelled) {
    await new Promise<void>((resolve) => pauseWaiters.push(resolve));
  }
}

export function pauseAutoDownloads(): void {
  if (!running) return;
  paused = true;
  setAutoDownloadState({ phase: 'paused', message: 'Téléchargements en pause. La reprise repartira des fichiers déjà reçus.' });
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
      message: `Téléchargement automatique en attente : ${verdict.reason}. Il reprendra tout seul sur Wi-Fi, ou touche « Continuer quand même ».`,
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
    setAutoDownloadState({ phase: 'disabled', message: 'Téléchargement automatique désactivé dans Réglages → Packs de contenu.' });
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
    const { LOCAL_MODELS, probeLocalAi, localModelBlockReason } = await import('../localai/manifest');
    const { verifyModel } = await import('../localai/store');
    const caps = await probeLocalAi().catch(() => null);
    const readyModelIds = new Set<string>();
    let e5Runnable = false;
    let qwenRunnable = false;
    if (caps) {
      for (const model of LOCAL_MODELS) {
        const runnable = localModelBlockReason(model, caps) === null;
        if (model.id === 'e5-small') e5Runnable = runnable;
        if (model.id === 'qwen25-05b') qwenRunnable = runnable;
        if (runnable && (await verifyModel(model).catch(() => ({ ok: false }))).ok) readyModelIds.add(model.id);
      }
    }

    const plan = planAutoDownloads({
      tier: deps.tier, installedPackIds, readyModelIds, e5Runnable, qwenRunnable,
    });
    if (!plan.length) {
      setAutoDownloadState({ phase: 'done', current: null, queue: [], message: 'Tout le contenu automatique est déjà sur l’appareil.' });
      return;
    }
    setAutoDownloadState({
      phase: 'running',
      queue: plan.map((i) => i.label),
      message: 'La crew télécharge le contenu en arrière-plan, sans rien te demander. Pause possible à tout moment.',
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
      try {
        const est = await storageEstimate().catch(() => null);
        const freeBytes = est ? Math.max(0, est.quota - est.usage) : null;
        if (item.kind === 'model' && item.modelId) {
          const { localModelById } = await import('../localai/manifest');
          const { downloadModel } = await import('../localai/store');
          const model = localModelById(item.modelId)!;
          if (freeBytes !== null && freeBytes < model.totalBytes * 1.1) {
            throw new Error(`espace insuffisant pour ${model.name} (${(freeBytes / 1e9).toFixed(1)} Go libres annoncés)`);
          }
          await downloadModel(model, (p) => {
            setAutoDownloadState({ received: p.received, total: p.total });
          }, abort.signal);
        } else if (item.kind === 'pack-direct' && item.pack) {
          if (freeBytes !== null && freeBytes < item.pack.sizeBytes * 1.2) {
            throw new Error(`espace insuffisant pour ${item.pack.name}`);
          }
          await downloadAndInstallPack(item.pack, (p) => {
            setAutoDownloadState({ received: p.received, total: p.total });
          }, abort.signal);
        } else if (item.kind === 'pack-github' && item.pack) {
          await downloadGithubPack(item.pack, {
            signal: abort.signal,
            freeBytes,
            waitIfPaused,
            onProgress: (p) => setAutoDownloadState({ received: p.received, total: p.total }),
          });
        }
        installed.push(item.label);
        setAutoDownloadState({ installed: [...installed] });
        deps.toast(`${item.label} installé automatiquement. Les agents s’en servent dès le prochain morceau.`);
      } catch (e) {
        if (cancelled || (e instanceof DOMException && e.name === 'AbortError')) break;
        // Un élément qui échoue ne bloque pas la file ; il sera
        // retenté à la prochaine ouverture (reprise par fichier).
        setAutoDownloadState({
          message: `${item.label} : ${e instanceof Error ? e.message : String(e)} La file continue ; reprise à la prochaine ouverture.`,
        });
      }
    }
    setAutoDownloadState({
      phase: cancelled ? 'idle' : 'done',
      current: null,
      queue: [],
      message: cancelled
        ? 'Téléchargements annulés pour cette session. Les fichiers déjà reçus sont gardés pour la reprise.'
        : installed.length
          ? `Contenu automatique à jour (${installed.length} élément${installed.length > 1 ? 's' : ''} installé${installed.length > 1 ? 's' : ''} cette session).`
          : 'Rien de nouveau à télécharger automatiquement.',
    });
  } catch (e) {
    setAutoDownloadState({
      phase: 'error',
      message: `Téléchargement automatique interrompu : ${e instanceof Error ? e.message : String(e)} Reprise à la prochaine ouverture.`,
    });
  } finally {
    running = false;
    abort = null;
  }
}
