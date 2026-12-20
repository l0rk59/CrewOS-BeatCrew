// Pont JS du service de premier plan Android des téléchargements
// (lot dlfg, verdict terrain Lorenzo 2026-12-18 : téléchargements
// automatiques qui se coupent sur Xiaomi).
//
// Le transfert reste en JavaScript (fetch -> OPFS, reprise par
// fichier dlfix) ; le natif (DownloadForegroundService.java, type
// dataSync) élève l'importance du processus, tient le CPU éveillé et
// affiche la notification de progression obligatoire. Ce module
// décide quand le service doit vivre :
//  - file automatique en cours, en attente de reprise (backoff)
//    ou en attente Wi-Fi : service actif, actions Pause/Annuler ;
//    en attente Wi-Fi le verrou CPU est relâché côté natif mais le
//    service reste (inf18 : le redémarrer au retour du Wi-Fi écran
//    éteint serait refusé depuis l'arrière-plan, Android 12+) ;
//  - pause utilisateur, fin, échec, annulation : service arrêté
//    (budget dataSync plafonné à 6 h / 24 h, Android 15+) ;
//  - téléchargement manuel d'un pack : bail séparé, sans actions
//    Pause/Annuler (elles pilotent la file automatique, pas lui).
//
// Honnêteté : hors Android (PC/web) tout est no-op silencieux. Sur
// Android, un échec de démarrage (ancien APK sans le plugin, refus
// système depuis l'arrière-plan, timeout dataSync, app balayée)
// devient une étiquette visible dans la bannière/le panneau, jamais
// un crash ni un faux « arrière-plan actif » : le téléchargement
// continue app ouverte, la reprise dlfix prend le relais, et le
// service est retenté au retour au premier plan (reconcile) avec un
// cooldown anti-martèlement entre tentatives.

import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  describeAutoStep, downloadPercent,
  type AutoDownloadPhase, type AutoDownloadState,
} from './auto-state';

export interface DownloadForegroundPayload {
  title: string;
  detail: string;
  received: number;
  /** octets réels avant clamp monotone d'affichage (inf17) : le
   *  watchdog natif doit voir la progression brute, sinon une
   *  reprise qui re-télécharge sous le plancher affiché paraît
   *  gelée alors qu'elle avance. Absent = received. */
  rawReceived?: number;
  /** null = total inconnu, barre indéterminée côté notification */
  total: number | null;
  /** actions Pause/Annuler (file automatique uniquement) */
  actions: boolean;
  /** attente sans transfert (inf18) : 'network' = attente Wi-Fi,
   *  service gardé mais verrou CPU relâché côté natif, un manuel
   *  en cours prime à l'affichage ; 'retry' = backoff de reprise,
   *  verrou gardé (minuteur JS), manuel prime aussi. */
  waiting?: 'network' | 'retry';
}

export interface DownloadForegroundNativeState {
  available?: boolean;
  accepted?: boolean;
  running?: boolean;
  notificationsGranted?: boolean;
  notificationsEnabled?: boolean;
  /** canal de notification coupé par l'utilisateur (inf18) */
  notificationsChannelEnabled?: boolean;
  waitingNetwork?: boolean;
  /** époque de démarrage natif (inf18) : événements périmés ignorés */
  startEpoch?: number;
  ignoringBatteryOptimizations?: boolean | null;
  lastStopReason?: string | null;
  lastError?: string | null;
  /** watchdog natif (inf15) : aucune progression reçue depuis
   *  longtemps alors que le service vit — dit, pas caché */
  stalled?: boolean;
  lastProgressAtMs?: number;
  pauseRequested?: boolean;
  /** action notification en attente (inf16) : 'pause' | 'cancel',
   *  pour récupérer une action perdue si la WebView rechargeait */
  pauseAction?: string | null;
  /** horodatage du tap Pause/Annuler (inf17) : distingue une
   *  reprise rapide (même tap, déjà livré) d'un nouveau tap perdu */
  pauseRequestedAtMs?: number;
  sdkInt?: number;
  manufacturer?: string;
  model?: string;
  title?: string;
  detail?: string;
  received?: number;
  total?: number | null;
}

export type DownloadForegroundAction = 'pause' | 'cancel';

export interface DownloadForegroundNativePlugin {
  start(payload: DownloadForegroundPayload): Promise<DownloadForegroundNativeState>;
  update(payload: DownloadForegroundPayload): Promise<DownloadForegroundNativeState>;
  stop(): Promise<DownloadForegroundNativeState>;
  getState(): Promise<DownloadForegroundNativeState>;
  checkPermissions(): Promise<{ notifications?: string }>;
  requestPermissions(): Promise<{ notifications?: string }>;
  addListener(
    event: 'action',
    cb: (data: { action?: string; pauseRequestedAtMs?: number }) => void,
  ): Promise<{ remove(): Promise<void> }>;
  addListener(
    event: 'state',
    cb: (data: DownloadForegroundNativeState) => void,
  ): Promise<{ remove(): Promise<void> }>;
}

const NativeDownloadForeground =
  registerPlugin<DownloadForegroundNativePlugin>('DownloadForeground');

const onAndroid = () =>
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

/** Phases où le service doit vivre (transfert ou reprise imminente). */
export function shouldKeepDownloadForeground(phase: AutoDownloadPhase): boolean {
  // Attente Wi-Fi incluse (inf18) : arrêter le service puis le
  // redémarrer au retour du Wi-Fi écran éteint est refusé par
  // Android 12+ (démarrage FGS depuis l'arrière-plan). Le service
  // reste donc, verrou CPU relâché côté natif (mode waiting),
  // notification honnête « en attente » ; le budget dataSync
  // (6 h / 24 h) reste le plafond dit par onTimeout.
  return phase === 'running' || phase === 'retrying' || phase === 'waiting-network';
}

/** Étape non interruptible par la pause (inf17) : décompression/
 *  installation/calibration/préparation ne consultent pas
 *  waitIfPaused, elles vont au bout de l'étape. Pause demandée
 *  pendant ce temps = le travail continue, donc le service doit
 *  continuer aussi (écran éteint), en le disant — avant, le bail
 *  tombait, le service s'arrêtait et l'installation avançait sans
 *  protection pendant que l'UI disait « en pause ». */
export function isInstallingStep(step: string | null | undefined): boolean {
  return !!step && step !== 'Téléchargement' && step !== 'Terminé';
}

/**
 * Étape réellement non interruptible (inf20) : la Préparation
 * (liste officielle GitHub, scan du cache) consulte waitIfPaused
 * entre lots — la pause y est effective, le bail doit tomber
 * comme en téléchargement. Avant, elle comptait « installation » :
 * pause tapée en préparation = service et verrou CPU gardés
 * pendant toute l'attente, notification « fin de l'étape » alors
 * que rien n'avançait. L'affichage de l'étape (barre
 * indéterminée, détail) reste celui de isInstallingStep.
 */
export function isUninterruptibleStep(step: string | null | undefined): boolean {
  return isInstallingStep(step) && step !== 'Préparation';
}

function cleanText(value: unknown, max: number, fallback: string): string {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return (text || fallback).slice(0, max);
}

function cleanBytes(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

/** Payload borné avant le pont natif (titres/détails tronqués, octets sains). */
export function sanitizeForegroundPayload(
  payload: Partial<DownloadForegroundPayload>,
): DownloadForegroundPayload {
  const received = cleanBytes(payload.received);
  const totalRaw = cleanBytes(payload.total);
  return {
    rawReceived: cleanBytes(payload.rawReceived ?? payload.received),
    title: cleanText(payload.title, 90, 'Téléchargements CrewOS BeatCrew'),
    detail: cleanText(payload.detail, 180, 'Téléchargement automatique en arrière-plan'),
    received,
    total: totalRaw > 0 ? Math.max(totalRaw, received) : null,
    actions: payload.actions === true,
    ...(payload.waiting === 'network' || payload.waiting === 'retry'
      ? { waiting: payload.waiting } : {}),
  };
}

/**
 * Traduit l'état de la file automatique en notification, ou null si
 * le service doit s'arrêter. L'étape d'installation (pcfix) prime sur
 * le pourcentage : après 100 % téléchargé, la notification dit
 * « Décompression — copie… », pas un 100 % figé.
 */
export function foregroundPayloadFromAutoState(
  state: AutoDownloadState,
): DownloadForegroundPayload | null {
  const installing = isInstallingStep(state.step);
  const pausedInstalling = state.phase === 'paused' && isUninterruptibleStep(state.step);
  if (!shouldKeepDownloadForeground(state.phase) && !pausedInstalling) return null;
  // Plafond 99 % (inf19) : total estimé, mais aussi arrondi —
  // 999/1000 ne doit pas afficher « 100 % » avant la fin.
  const pct = downloadPercent(state.received, state.total, {
    approxCap: state.totalApprox === true && !installing,
  });
  const queue = state.queue.length
    ? ` · ensuite ${state.queue.length} élément${state.queue.length > 1 ? 's' : ''}`
    : '';
  const detail = pausedInstalling
    ? `Pause demandée — fin de l’étape en cours · ${state.step}`
      + `${state.stepDetail ? ` · ${state.stepDetail}` : ''}${queue}`
    : state.phase === 'waiting-network'
      ? `${state.message ?? 'En attente du Wi-Fi : reprise automatique, progression conservée.'}${queue}`
      : state.phase === 'retrying'
        // Pas le message de bannière tel quel : son compte à
        // rebours (« dans ~300 s ») devient faux dans une
        // notification figée écran éteint (inf18).
        ? `Coupure — reprise automatique, progression conservée${queue}`
        : installing
        ? `${state.step}${state.stepDetail ? ` · ${state.stepDetail}` : ''}${queue}`
        : pct !== null
          ? `${pct} %${state.totalApprox ? ' (total estimé)' : ''}${queue}`
          : `Téléchargement automatique en arrière-plan${queue}`;
  return sanitizeForegroundPayload({
    title: state.current ?? 'Téléchargements CrewOS BeatCrew',
    detail,
    received: state.totalApprox && state.total && state.total > 0
      && !installing
      ? Math.min(state.received, Math.floor(state.total * 0.99))
      : state.received,
    rawReceived: state.received,
    // Décompression/installation (inf15) : les octets téléchargés
    // sont à 100 %, une barre déterminée figée mentirait sur
    // l'avancement réel. Barre indéterminée, le détail dit l'étape
    // (fichier x/y). En reprise (retrying), on garde le total :
    // la progression conservée doit rester visible.
    total: installing && state.phase !== 'retrying' ? null : state.total,
    actions: true,
    ...(state.phase === 'waiting-network' ? { waiting: 'network' as const }
      : state.phase === 'retrying' ? { waiting: 'retry' as const } : {}),
  });
}

/**
 * Progression manuelle d'un pack -> notification (inf16). Avant,
 * PacksPanel composait « décompression · 100 % » : le pourcentage
 * d'octets téléchargés restait affiché pendant la décompression /
 * l'installation, exactement le 100 % figé que inf15 avait retiré
 * de la file automatique. Ici une seule règle pour les deux :
 * pourcentage seulement en téléchargement, sinon étape distincte
 * (décompression/installation/indexation…) + fichier x/y, barre
 * indéterminée (total null).
 */
export function manualPackForegroundPatch(p: {
  phase: string;
  received: number;
  total: number | null;
  current?: string;
  filesDone?: number;
  filesTotal?: number;
  /** total catalogue estimé (inf18) : plafond 99 % comme la file auto */
  totalApprox?: boolean;
}): { detail: string; received: number; total: number | null } {
  const { step, detail } = describeAutoStep(p);
  const downloading = !p.phase || p.phase === 'telechargement';
  const pct = downloading
    ? downloadPercent(p.received, p.total, { approxCap: p.totalApprox === true })
    : null;
  const parts = [step];
  if (pct !== null) parts.push(`${pct} %${p.totalApprox ? ' (total estimé)' : ''}`);
  if (detail) parts.push(detail);
  return {
    detail: parts.join(' · '),
    received: downloading && p.totalApprox && p.total && p.total > 0
      ? Math.min(p.received, Math.floor(p.total * 0.99))
      : p.received,
    total: downloading && p.total && p.total > 0 ? p.total : null,
  };
}

/**
 * Traduit une erreur native brute en français affichable (inf15).
 * Avant, l'étiquette montrait l'exception Java telle quelle
 * (« ForegroundServiceStartNotAllowedException : ... ») dans la
 * bannière. Le brut reste dans l'état natif (diagnostic getState),
 * jamais dans le texte lu par Lorenzo. Pur et testé.
 */
export function foregroundErrorFr(raw: string | null | undefined): string {
  const text = (raw ?? '').trim();
  if (!text) return 'démarrage refusé par Android';
  if (/not implemented|unimplemented|not found|no such service/i.test(text)) {
    return 'ancien APK sans le service, mise à jour requise';
  }
  if (/ForegroundServiceStartNotAllowed|not allowed to start service|startForegroundService\(\) not allowed|app is in background|background.*\buid\b/i.test(text)) {
    return 'Android a refusé le démarrage depuis l’arrière-plan';
  }
  if (/SecurityException|permission|FOREGROUND_SERVICE|POST_NOTIFICATIONS/i.test(text)) {
    return 'permission Android manquante pour le service';
  }
  if (/ForegroundServiceDidNotStartInTime|RemoteServiceException|did not (?:call|start).*startForeground/i.test(text)) {
    return 'le service n’a pas démarré à temps, Android l’a arrêté';
  }
  if (/timeout|dataSync/i.test(text)) {
    return 'plafond Android dataSync atteint (6 h / 24 h)';
  }
  return 'Android a refusé le service';
}

const STOP_REASON_FR: Record<string, string> = {
  'timeout-datasync':
    'plafond Android dataSync atteint (6 h / 24 h) : service arrêté par le système',
  'task-removed': 'app balayée des récentes : service arrêté',
  'start-failed': 'démarrage refusé par Android',
  'pause-unapplied':
    'pause demandée depuis la notification non appliquée par l’app : service arrêté, reprise conservée',
};

export interface DownloadForegroundControllerOptions {
  native: DownloadForegroundNativePlugin;
  isAndroid: () => boolean;
  now?: () => number;
  schedule?: (fn: () => void, ms: number) => unknown;
  cancelSchedule?: (handle: unknown) => void;
  /** intervalle minimal entre mises à jour de notification */
  updateIntervalMs?: number;
  /** délai minimal entre deux tentatives de démarrage après échec */
  startCooldownMs?: number;
}

export class DownloadForegroundController {
  private readonly native: DownloadForegroundNativePlugin;
  private readonly isAndroid: () => boolean;
  private readonly now: () => number;
  private readonly schedule: (fn: () => void, ms: number) => unknown;
  private readonly cancelSchedule: (handle: unknown) => void;
  private readonly updateIntervalMs: number;
  private readonly startCooldownMs: number;

  /** baux actifs : 'auto' (file) + manuels ; 'auto' prime pour l'affichage */
  private readonly leases = new Map<string, DownloadForegroundPayload>();
  /** chaîne de sérialisation des syncLease (inf19) */
  private leaseChain: Promise<void> = Promise.resolve();
  private started = false;
  private starting: Promise<void> | null = null;
  private lastSentAt = 0;
  private lastSentKey = '';
  private trailing: unknown = null;
  /** retentative programmée après mort/refus (inf15) */
  private restartTimer: unknown = null;
  /** confirmation unique après démarrage accepté (inf16) */
  private confirmTimer: unknown = null;
  /** arrêt natif déjà confirmé : évite de marteler stop() à chaque
   *  émission d'état sans bail, tout en arrêtant un service orphelin
   *  (WebView rechargée, service survivant) au premier passage */
  private stopConfirmed = false;
  /** action notification déjà livrée pour cette pause (anti-doublon) */
  private pauseActionDelivered = false;
  /** pause/annulation en attente côté natif (inf17) : tant qu'elle
   *  n'est pas levée par un START frais, un simple update ne
   *  réveille ni le verrou CPU ni les actions de la notification */
  private pauseRequestedNative = false;
  private deliveredPauseEpoch: number | null = null;
  /** la file a appliqué la pause (bail auto tombé ou fin d'étape) :
   *  seul alors un START frais peut lever la pause native sans la
   *  voler à un gestionnaire qui ne l'a pas encore traitée */
  private pauseApplied = false;
  /** progression monotone par titre (inf18 : par élément, bornée —
   *  avant, un seul titre mémorisé, un autre élément affiché
   *  entre-temps réautorisait la rebascule du premier) */
  private readonly shownByTitle = new Map<string, number>();
  /** génération démarrage/arrêt (inf18) : une confirmation en vol
   *  d'un ancien démarrage ne doit pas déclarer mort le nouveau */
  private generation = 0;
  private knownStartEpoch = 0;
  private stalled = false;
  private lastStartAttemptAt = 0;
  private permissionAsked = false;
  private notificationsGranted: boolean | null = null;
  private ignoringBattery: boolean | null = null;
  private actionListenerAttached = false;
  private stateListenerAttached = false;
  private label: string | null = null;
  private labelHandler: ((label: string | null) => void) | null = null;
  private actionHandler: ((action: DownloadForegroundAction) => void) | null = null;

  constructor(options: DownloadForegroundControllerOptions) {
    this.native = options.native;
    this.isAndroid = options.isAndroid;
    this.now = options.now ?? (() => Date.now());
    this.schedule = options.schedule ?? ((fn, ms) => setTimeout(fn, ms));
    this.cancelSchedule = options.cancelSchedule
      ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.updateIntervalMs = options.updateIntervalMs ?? 2_000;
    this.startCooldownMs = options.startCooldownMs ?? 60_000;
  }

  setLabelHandler(handler: ((label: string | null) => void) | null): void {
    this.labelHandler = handler;
    if (handler && this.label) handler(this.label);
  }

  setActionHandler(handler: ((action: DownloadForegroundAction) => void) | null): void {
    this.actionHandler = handler;
    this.attachListeners();
    // Démarrage bloqué faute de gestionnaire (pause orpheline
    // récupérée avant l'installation des écouteurs, inf18) :
    // relire la vérité native maintenant, pas au prochain chunk.
    if (handler && this.leases.size && !this.started && this.pauseRequestedNative) {
      void this.reconcile();
    }
  }

  /** État natif brut (diagnostic), null hors Android ou pont absent. */
  async getState(): Promise<DownloadForegroundNativeState | null> {
    if (!this.isAndroid()) return null;
    try {
      return await this.native.getState();
    } catch {
      return null;
    }
  }

  /**
   * Pose/retire un bail. payload null = ce travail n'a plus besoin
   * du service ; le service s'arrête quand le dernier bail tombe.
   */
  syncLease(
    id: string,
    payload: DownloadForegroundPayload | null,
    opts: { force?: boolean } = {},
  ): Promise<void> {
    if (!this.isAndroid()) return Promise.resolve();
    // Mutation des baux SYNCHRONE, effets natifs sérialisés
    // (inf19) : avant, deux syncLease concurrents s'entrelacaient
    // sur leurs await natifs — un update/start parti avant un
    // stop pouvait atterrir après lui et ressusciter un service
    // arrêté. Ici l'état des baux est toujours le dernier émis
    // (un démarrage en vol voit le bail tombé et renonce, inf17),
    // et les effets natifs partent dans l'ordre, chacun relisant
    // l'état courant : l'état final est celui du dernier appel.
    if (payload) this.leases.set(id, sanitizeForegroundPayload(payload));
    else {
      const removedTitle = this.leases.get(id)?.title;
      this.leases.delete(id);
      // Bail tombé et plus aucun bail du même élément : le plancher
      // monotone tombe aussi (un vrai redémarrage du même pack
      // repart de sa vraie valeur, pas d'un 100 % hérité).
      if (removedTitle
        && ![...this.leases.values()].some((l) => l.title === removedTitle)) {
        this.shownByTitle.delete(removedTitle);
      }
    }
    if (this.pauseRequestedNative
      && ((id === 'auto' && !payload)
        || this.isFinEtapeDetail(payload?.detail))) {
      this.pauseApplied = true;
    }
    this.attachListeners();
    if (!this.leases.size) {
      // Dernier bail tombé : arrêt immédiat, jamais en file
      // derrière un démarrage/update en vol (pause/annulation
      // pendant le dialogue permission). Un effet en vol qui
      // atterrirait après relit les baux vides et ne ressuscite
      // rien (ensureStarted/sendUpdate gardés, update natif
      // ignoré service arrêté).
      return this.stopService();
    }
    return this.enqueueLease(() => this.syncLeaseEffect(opts));
  }

  private enqueueLease<T>(job: () => Promise<T>): Promise<T> {
    const run = this.leaseChain.then(job);
    this.leaseChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async syncLeaseEffect(
    opts: { force?: boolean } = {},
  ): Promise<void> {
    const effective = this.effectivePayload();
    if (!effective) {
      await this.stopService();
      return;
    }
    if (this.canClearNativePause(effective)) {
      // Pause appliquée / périmée (inf18) : reprise immédiate,
      // le cooldown d'une tentative bloquée par la pause ne doit
      // pas retarder le redémarrage d'une minute.
      // Bail restant après pause/annulation notification (manuel en
      // cours, fin d'étape d'installation, reprise rapide) : seul
      // un START frais lève pauseRequested natif (verrou CPU +
      // actions). Un update serait ignoré côté natif (inf17).
      this.started = false;
      await this.ensureStarted(effective, true);
      return;
    }
    if (!this.started) {
      await this.ensureStarted(effective, opts.force === true);
      return;
    }
    await this.sendUpdate(effective, opts.force === true);
  }

  /** Dernier état poussé avant passage en arrière-plan (flush). */
  flush(): Promise<void> {
    // Même file que syncLease (inf19) : un flush ne doit pas
    // atterrir après le stop qui le suit.
    return this.enqueueLease(async () => {
      const effective = this.effectivePayload();
      if (!this.isAndroid() || !effective || !this.started) return;
      await this.sendUpdate(effective, true);
    });
  }

  /**
   * Retour au premier plan : relit la vérité native. Service mort
   * pendant l'arrière-plan (timeout, kill constructeur…) alors que
   * la file tourne encore = redémarrage immédiat, app visible donc
   * autorisé par Android, sans attendre le cooldown.
   */
  reconcile(): Promise<DownloadForegroundNativeState | null> {
    // Même file que syncLease (inf19) : la relecture native et le
    // redémarrage éventuel ne s'entrelacent pas avec un stop/update.
    return this.enqueueLease(() => this.reconcileInner());
  }

  private async reconcileInner(): Promise<DownloadForegroundNativeState | null> {
    if (!this.isAndroid()) return null;
    const generation = this.generation;
    const state = await this.getState();
    if (!state) return null;
    if (generation !== this.generation) return state; // arrêt/redémarrage entre-temps
    this.absorbState(state);
    const effective = this.effectivePayload();
    if (!effective) {
      // Service orphelin (inf16) : WebView rechargée ou file finie
      // pendant que le JS ne regardait pas, le service natif vit
      // encore sans aucun bail. Avant, reconcile ne faisait rien et
      // stopService n'appelait pas le natif si started=false :
      // notification figée, verrou CPU renouvelé, budget dataSync
      // brûlé pour un téléchargement qui n'existe plus.
      if (state.running === true) await this.stopService(true);
      return state;
    }
    if (state.pauseRequested === true) {
      // Action perdue livrée ; si un bail protégé reste (manuel,
      // fin d'étape, reprise), on repart en START frais pour lever
      // la pause native au lieu de rester sans verrou CPU.
      this.handlePauseRequested(state);
      const remaining = this.effectivePayload();
      if (!remaining) {
        if (state.running === true) await this.stopService(true);
        return state;
      }
      if (this.canClearNativePause(remaining)) {
        this.started = false;
        await this.ensureStarted(remaining, true);
        return state;
      }
      // Pause pas encore appliquée : dite, et retentative bornée
      // plutôt qu'un blocage silencieux sans service (inf18).
      this.setLabel('Pause demandée depuis la notification : '
        + 'application à la file en cours, progression conservée.');
      this.scheduleRestart();
      return state; // pas de gestionnaire : ne pas voler la pause
    }
    if (state.running !== true) {
      this.started = false;
      await this.ensureStarted(effective, true);
    } else {
      this.started = true;
      this.stopConfirmed = false;
      this.cancelRestart();
      this.setLabel(this.activeLabel());
      await this.sendUpdate(effective, true);
    }
    return state;
  }

  private effectivePayload(): DownloadForegroundPayload | null {
    const auto = this.leases.get('auto');
    let manual: DownloadForegroundPayload | null = null;
    for (const [id, payload] of this.leases) {
      if (id !== 'auto') manual = payload;
    }
    // Auto en attente (Wi-Fi/backoff) + manuel qui avance (inf18) :
    // le manuel prime, sinon la notification figée sur l'attente
    // déclenche un watchdog « sans progression » mensonger pendant
    // que le manuel télécharge. Auto actif : il prime comme avant.
    let effective = auto && !auto.waiting ? auto : (manual ?? auto ?? null);
    if (!effective) return null;
    // Progression monotone par élément (inf15/18, verdict
    // « rebascule à 0 % ») : le pourcentage affiché d'un titre ne
    // recule jamais, même si un autre élément s'est affiché
    // entre-temps ou si le total change (estimé → exact plus
    // petit : avant, octets clampés > total = saut à 100 %).
    // Hors téléchargement (total null), pas de clamp.
    if (effective.total !== null && effective.total > 0) {
      // Plafond 99 % avant la fin (inf19) : le plancher monotone
      // ne doit pas non plus arrondir à 100 % sous le total.
      const pctReal = Math.min(
        effective.received < effective.total ? 99 : 100,
        (effective.received / effective.total) * 100,
      );
      const shownPct = Math.max(this.shownByTitle.get(effective.title) ?? 0, pctReal);
      this.shownByTitle.delete(effective.title);
      this.shownByTitle.set(effective.title, shownPct);
      while (this.shownByTitle.size > 32) {
        const oldest = this.shownByTitle.keys().next().value as string;
        this.shownByTitle.delete(oldest);
      }
      const shownReceived = Math.min(
        effective.received < effective.total && effective.total > 1
          ? effective.total - 1 : effective.total,
        Math.max(effective.received, Math.round((shownPct / 100) * effective.total)));
      if (shownReceived > effective.received) {
        const pct = Math.min(shownReceived >= effective.total ? 100 : 99,
          Math.round(shownPct));
        const detail = /\d+(?:[.,]\d+)?\s*%/.test(effective.detail)
          ? effective.detail.replace(/\d+(?:[.,]\d+)?\s*%/, `${pct} %`)
          : effective.detail;
        effective = {
          ...effective, received: shownReceived, detail,
          rawReceived: effective.rawReceived ?? effective.received,
        };
      }
    }
    return effective;
  }

  /**
   * Service mort ou refusé alors qu'un bail vit (inf15) : avant, il
   * fallait un retour au premier plan ou un tap Reprendre pour
   * retenter — app restée ouverte, le service restait mort en
   * silence. On programme une retentative à l'expiration du
   * cooldown (bornée par lui, annulée dès que le bail tombe ou que
   * le service repart). Depuis l'arrière-plan profond, Android peut
   * refuser : l'étiquette le dit et on réessaie au cooldown suivant,
   * sans marteler.
   */
  private scheduleRestart(): void {
    if (this.restartTimer !== null || !this.leases.size || this.started) return;
    const wait = Math.max(
      1_000,
      this.startCooldownMs - (this.now() - this.lastStartAttemptAt),
    );
    this.restartTimer = this.schedule(() => {
      this.restartTimer = null;
      const effective = this.effectivePayload();
      if (effective && !this.started) {
        void this.enqueueLease(() => this.ensureStarted(effective, false));
      }
    }, wait);
  }

  private cancelRestart(): void {
    if (this.restartTimer !== null) {
      this.cancelSchedule(this.restartTimer);
      this.restartTimer = null;
    }
  }

  /** Détail « fin d'étape » (pause ou annulation, inf22) : le
   *  travail non interruptible continue, le bail protégé doit
   *  lever pauseRequested natif par un START frais. Avant, seule
   *  la pause était reconnue : Annuler pendant l'installation
   *  laissait un simple update, ignoré côté natif — verrou CPU
   *  relâché et notification figée pendant toute la fin d'étape
   *  écran éteint. */
  private isFinEtapeDetail(detail: string | undefined): boolean {
    return !!detail && (detail.startsWith('Pause demandée — fin de l’étape')
      || detail.startsWith('Annulation demandée — fin de l’étape'));
  }

  private canClearNativePause(
    effective: DownloadForegroundPayload | null,
  ): boolean {
    if (!effective || !this.pauseRequestedNative) return false;
    // Plus de file auto dans cette session JS (pause orpheline
    // d'un rechargement, tap traité après l'arrêt JS, inf18) :
    // la pause ne vise aucun travail vivant, un manuel ou un
    // nouveau départ ne doivent pas rester bloqués sans service
    // ni étiquette. Avec file auto vivante, on ne lève la pause
    // qu'après livraison + application, comme avant.
    if (!this.leases.has('auto')) return true;
    return this.pauseActionDelivered
      && (this.pauseApplied || this.isFinEtapeDetail(effective.detail));
  }

  /**
   * Action Pause/Annuler perdue (inf16) : tapée pendant que la
   * WebView rechargeait, l'événement Capacitor n'a aucun écouteur
   * et disparaît ; le natif garde pauseRequested + pauseAction.
   * Sans récupération, le JS repartait en « actif » avec un service
   * sans verrou CPU ni actions, et la pause demandée était ignorée.
   * On livre l'action une seule fois au gestionnaire de la file
   * (pause/annulation idempotentes côté auto.ts), qui fera tomber
   * le bail et arrêter le service proprement.
   */
  private handlePauseRequested(state: DownloadForegroundNativeState): boolean {
    if (state.pauseRequested !== true || !this.leases.size) return false;
    const epoch = state.pauseRequestedAtMs ?? null;
    if (this.pauseActionDelivered && epoch === this.deliveredPauseEpoch) {
      return false; // même tap déjà livré (reprise rapide incluse)
    }
    if (!this.actionHandler) return false;
    this.pauseActionDelivered = true;
    this.deliveredPauseEpoch = epoch;
    this.pauseApplied = false;
    this.actionHandler(state.pauseAction === 'cancel' ? 'cancel' : 'pause');
    return true;
  }

  /**
   * Confirmation unique ~3 s après un démarrage accepté (inf16) :
   * « accepted » veut seulement dire demande partie, la promotion
   * peut échouer ensuite et l'événement d'état se perdre (écouteur
   * pas encore enregistré). Sans ce contrôle, l'étiquette restait
   * « actif » sur un service mort jusqu'à la prochaine progression.
   * Un seul getState borné par démarrage, jamais de polling.
   */
  private scheduleConfirmation(): void {
    if (this.confirmTimer !== null) return;
    const generation = this.generation;
    this.confirmTimer = this.schedule(() => {
      this.confirmTimer = null;
      void (async () => {
        if (!this.started || !this.leases.size) return;
        // Lecture hors file sérialisée (inf19) : un getState lent
        // ne bloque ni un stop ni un redémarrage ; seule la
        // décision ci-dessous rejoint la file.
        const state = await this.getState();
        await this.enqueueLease(async () => {
        // Arrêt + redémarrage pendant le getState (inf18) : cet
        // état décrit l'ancien service, pas le nouveau.
        if (generation !== this.generation) return;
        if (!state || !this.started || !this.leases.size) return;
        this.absorbState(state);
        if (state.pauseRequested === true) {
          this.handlePauseRequested(state);
          const remaining = this.effectivePayload();
          if (remaining && this.canClearNativePause(remaining)) {
            this.started = false;
            await this.ensureStarted(remaining, true);
          } else if (!remaining && state.running === true) {
            await this.stopService(true);
          } else if (remaining) {
            this.scheduleRestart(); // pause non appliquée : pas de blocage muet
          }
          return;
        }
        if (state.running === true) {
          this.stopConfirmed = false;
          this.setLabel(this.activeLabel());
          return;
        }
        this.started = false;
        this.stopConfirmed = true;
        this.lastStartAttemptAt = this.now();
        this.setLabel(this.degradedLabel(
          STOP_REASON_FR[state.lastStopReason ?? '']
            ?? (state.lastError
              ? foregroundErrorFr(state.lastError)
              : 'service arrêté par le système'),
        ));
        this.scheduleRestart();
        });
      })();
    }, 3_000);
  }

  private cancelConfirmation(): void {
    if (this.confirmTimer !== null) {
      this.cancelSchedule(this.confirmTimer);
      this.confirmTimer = null;
    }
  }

  private attachListeners(): void {
    if (!this.isAndroid()) return;
    // Écouteurs suivis séparément (inf18) : un échec d'enregistrement
    // ne doit pas condamner les deux à vie, ni doubler celui qui a
    // réussi au prochain syncLease.
    if (!this.actionListenerAttached) {
      this.actionListenerAttached = true;
      try {
        void this.native.addListener('action', (data) => {
          if (data?.action === 'pause' || data?.action === 'cancel') {
            this.pauseRequestedNative = true;
            this.pauseActionDelivered = true;
            this.deliveredPauseEpoch = data.pauseRequestedAtMs ?? null;
            // Tap traité après la chute du bail auto (inf18) :
            // rien à appliquer, il ne doit pas bloquer le départ
            // suivant. File auto vivante : application à venir.
            this.pauseApplied = !this.leases.has('auto');
            this.actionHandler?.(data.action);
          }
        }).catch(() => { this.actionListenerAttached = false; });
      } catch {
        this.actionListenerAttached = false;
      }
    }
    if (!this.stateListenerAttached) {
      this.stateListenerAttached = true;
      try {
        void this.native.addListener('state', (data) => this.onNativeState(data))
          .catch(() => { this.stateListenerAttached = false; });
      } catch {
        this.stateListenerAttached = false;
      }
    }
  }

  private onNativeState(state: DownloadForegroundNativeState): void {
    // Événement d'un ancien démarrage livré après le nouveau
    // (inf18) : il ne doit pas déclarer mort le service vivant.
    if (typeof state.startEpoch === 'number'
      && state.startEpoch < this.knownStartEpoch) return;
    this.absorbState(state);
    if (state.running === true) {
      this.started = true;
      this.stopConfirmed = false;
      this.cancelRestart();
      if (!this.leases.size) {
        // Orphelin (inf19) : le natif dit « running » mais aucun
        // bail JS ne le justifie (WebView rechargée, file finie
        // pendant un gel). Avant, seul reconcile demandait
        // l'arrêt ; l'événement d'état seul laissait notification
        // figée et budget dataSync brûlé indéfiniment.
        void this.enqueueLease(async () => {
          if (!this.leases.size) await this.stopService(true);
        });
        return;
      }
      if (this.handlePauseRequested(state)) return;
      this.setLabel(this.activeLabel());
      return;
    }
    this.stopConfirmed = true;
    this.cancelConfirmation();
    if (!this.leases.size) return;
    const reason = state.lastStopReason ?? '';
    if (reason === 'stopped-by-js' || reason === 'stopped') return;
    // Mort en pleine file : étiquette honnête en français (jamais
    // l'exception brute), retentative programmée au cooldown et
    // reprise immédiate au retour au premier plan (reconcile).
    this.started = false;
    this.lastStartAttemptAt = this.now();
    this.setLabel(this.degradedLabel(
      STOP_REASON_FR[reason]
        ?? (state.lastError ? foregroundErrorFr(state.lastError) : 'service arrêté par le système'),
    ));
    this.scheduleRestart();
  }

  private absorbState(state: DownloadForegroundNativeState): void {
    // Plancher monotone semé depuis le natif (inf20) : WebView
    // rechargée, shownByTitle est vide et le JS repart à 0 % avec
    // un total estimé différent du total exact natif — le clamp
    // natif (même titre + même total) ne retenait rien et la
    // notification rebascule 2 % -> 0 %, le verdict terrain
    // d'origine. Le service vivant dit la vérité : son pourcentage
    // devient le plancher de cet élément. Service arrêté = pas de
    // semence (un vrai redémarrage repart de sa vraie valeur).
    if (state.running === true && state.title
      && typeof state.received === 'number' && state.received > 0
      && typeof state.total === 'number' && state.total > 0) {
      const pct = Math.min(
        state.received < state.total ? 99 : 100,
        (state.received / state.total) * 100,
      );
      const prev = this.shownByTitle.get(state.title) ?? 0;
      if (pct > prev) this.shownByTitle.set(state.title, pct);
    }
    if (typeof state.notificationsGranted === 'boolean') {
      this.notificationsGranted = state.notificationsGranted
        && state.notificationsEnabled !== false
        && state.notificationsChannelEnabled !== false;
    }
    if (typeof state.ignoringBatteryOptimizations === 'boolean') {
      this.ignoringBattery = state.ignoringBatteryOptimizations;
    }
    if (typeof state.stalled === 'boolean') this.stalled = state.stalled;
    if (typeof state.startEpoch === 'number') {
      this.knownStartEpoch = Math.max(this.knownStartEpoch, state.startEpoch);
    }
    if (typeof state.pauseRequested === 'boolean') {
      this.pauseRequestedNative = state.pauseRequested;
      if (!state.pauseRequested) {
        this.pauseActionDelivered = false;
        this.pauseApplied = false;
        this.deliveredPauseEpoch = null;
      }
    }
  }

  private activeLabel(): string {
    // Watchdog natif : le service vit mais aucune progression ne lui
    // est parvenue depuis longtemps (JS gelé en arrière-plan). On le
    // dit au lieu d'afficher un « actif » rassurant et faux.
    if (this.stalled) {
      return 'Service arrière-plan Android actif, mais sans progression '
        + 'depuis un moment : rouvre l’app, la reprise est automatique '
        + 'et la progression est conservée.';
    }
    const battery = this.ignoringBattery === false
      ? ' Optimisation batterie active : le téléphone peut encore couper, reprise auto prévue.'
      : '';
    return this.notificationsGranted === false
      ? `Service arrière-plan Android actif, notifications refusées : progression visible ici seulement.${battery}`
      : `Service arrière-plan Android actif (notification de progression).${battery}`;
  }

  private degradedLabel(reason: string): string {
    return `Service arrière-plan Android indisponible (${reason}) : `
      + 'téléchargement continue app ouverte, reprise automatique au retour.';
  }

  private setLabel(label: string | null): void {
    if (this.label === label) return;
    this.label = label;
    this.labelHandler?.(label);
  }

  private async ensureStarted(
    payload: DownloadForegroundPayload,
    force: boolean,
  ): Promise<void> {
    if (this.starting) return this.starting;
    const now = this.now();
    if (!force && this.lastStartAttemptAt > 0
      && now - this.lastStartAttemptAt < this.startCooldownMs) {
      this.scheduleRestart();
      return;
    }
    this.lastStartAttemptAt = now;
    const generationAtEntry = this.generation;
    this.starting = (async () => {
      try {
        const before = await this.getState();
        // Course arrêt/démarrage (inf17) : pause/annulation/fin
        // pendant le getState ou le dialogue permission — le bail a
        // pu tomber, démarrer maintenant créerait un service
        // orphelin que plus personne n'arrête.
        if (!this.leases.size) return;
        if (before) {
          this.absorbState(before);
          await this.maybeRequestNotificationPermission(before);
          if (!this.leases.size) return;
          if (before.pauseRequested === true
            || this.canClearNativePause(this.effectivePayload())) {
            // Pause/annulation tapée pendant un rechargement, un
            // timeout ou un balayage et jamais livrée (inf16/17) :
            // on la livre avant tout, même service déjà mort — le
            // natif conserve l'action jusqu'au START qui la lève.
            this.handlePauseRequested(before);
            const remaining = this.effectivePayload();
            if (!remaining) {
              if (before.running === true) await this.stopService(true);
              return;
            }
            if (!this.canClearNativePause(remaining)) {
              this.setLabel('Pause demandée depuis la notification : '
                + 'application à la file en cours, progression conservée.');
              this.scheduleRestart();
              return; // pause non appliquée : ne pas la voler
            }
            // Bail protégé restant : START frais ci-dessous pour
            // lever pauseRequested (verrou CPU + actions), avec la
            // dernière valeur effective, pas le payload périmé.
            payload = remaining;
          } else if (before.running === true) {
            // Service déjà vivant (WebView rechargée) : on reprend
            // la main par une mise à jour, pas un second démarrage.
            // Sauf si un arrêt est intervenu pendant le getState
            // (inf20 : pause -> reprise rapide, stop natif en vol) :
            // adopter par un simple update laissait le stop atterrir
            // après et tuer le service que le JS croyait actif —
            // en attente Wi-Fi, aucun update ultérieur ne le voyait.
            // Un START frais, émis après le stop, repart proprement.
            if (generationAtEntry === this.generation) {
              this.started = true;
              this.generation++;
              this.stopConfirmed = false;
              this.cancelRestart();
              this.lastStartAttemptAt = 0; // succès : pas de cooldown hérité
              this.setLabel(this.activeLabel());
              await this.sendUpdate(this.effectivePayload() ?? payload, true);
              // Confirmation comme après un démarrage (inf20) : le
              // service adopté peut mourir juste après (timeout,
              // kill constructeur) sans update pour le révéler.
              this.scheduleConfirmation();
              return;
            }
            payload = this.effectivePayload() ?? payload;
          }
        }
        if (!this.leases.size) return;
        payload = this.effectivePayload() ?? payload;
        const result = await this.native.start(payload);
        this.absorbState(result);
        // Course démarrage (inf16) : la promotion peut échouer et
        // son événement arriver avant cette résolution ; le plugin
        // efface l'ancienne erreur avant de dispatcher, donc un
        // start-failed ici est frais, pas un reste de la tentative
        // précédente. Sans ce contrôle, « actif » écrasait l'échec.
        if (result.accepted === false || result.lastStopReason === 'start-failed') {
          this.started = false;
          this.stopConfirmed = true;
          if (this.leases.size) {
            this.setLabel(this.degradedLabel(foregroundErrorFr(result.lastError)));
            this.scheduleRestart();
          }
          return;
        }
        if (!this.leases.size) {
          // Bail tombé pendant le dispatch : arrêter tout de suite
          // plutôt que laisser un orphelin (inf17).
          this.started = false;
          await this.stopService(true);
          return;
        }
        this.started = true;
        this.generation++;
        this.stopConfirmed = false;
        this.cancelRestart();
        // Succès : le cooldown ne vaut qu'après échec/mort, sinon
        // pause→reprise (ou deux manuels) dans la minute attendait
        // le minuteur sans service (inf17).
        this.lastStartAttemptAt = 0;
        this.pauseRequestedNative = false;
        this.pauseActionDelivered = false;
        this.pauseApplied = false;
        this.deliveredPauseEpoch = null;
        this.lastSentAt = this.now();
        this.lastSentKey = this.payloadKey(payload);
        this.setLabel(this.activeLabel());
        this.scheduleConfirmation();
        // Progression reçue pendant le démarrage : la dernière
        // valeur part maintenant, pas seulement au prochain chunk.
        const latest = this.effectivePayload();
        if (latest && this.payloadKey(latest) !== this.lastSentKey) {
          await this.sendUpdate(latest, true);
        }
      } catch (e) {
        this.started = false;
        if (!this.leases.size) return;
        const message = e instanceof Error ? e.message : String(e);
        this.setLabel(this.degradedLabel(foregroundErrorFr(message)));
        // Ancien APK : retenter ne sert à rien tant que l'app n'est
        // pas mise à jour ; tout le reste retente au cooldown.
        if (!/not implemented|unimplemented/i.test(message)) this.scheduleRestart();
      } finally {
        this.starting = null;
      }
    })();
    return this.starting;
  }

  /**
   * POST_NOTIFICATIONS (Android 13+) : demandée une fois par
   * session, au premier vrai téléchargement, seulement si Android
   * peut encore afficher le dialogue (prompt). Refus = le service
   * tourne, l'étiquette dit que la notification est masquée.
   */
  private async maybeRequestNotificationPermission(
    state: DownloadForegroundNativeState,
  ): Promise<void> {
    if (this.permissionAsked) return;
    this.permissionAsked = true;
    if ((state.sdkInt ?? 0) < 33 || state.notificationsGranted === true) return;
    try {
      const checked = await this.native.checkPermissions();
      if (checked.notifications === 'granted') {
        this.notificationsGranted = true;
        return;
      }
      if (checked.notifications !== 'prompt'
        && checked.notifications !== 'prompt-with-rationale') {
        this.notificationsGranted = false;
        return;
      }
      const requested = await this.native.requestPermissions();
      this.notificationsGranted = requested.notifications === 'granted';
    } catch {
      // pont ancien/partiel : le démarrage dira la vérité
    }
  }

  private payloadKey(payload: DownloadForegroundPayload): string {
    const pct = payload.total
      ? Math.round((payload.received / payload.total) * 100)
      : -1;
    // Palier aussi pour le brut (inf22) : la clé portait
    // rawReceived exact, une reprise sous le plancher affiché
    // envoyait un update toutes les 2 s pendant des minutes.
    const raw = payload.rawReceived !== undefined
      && payload.rawReceived < payload.received
      ? `|raw${Math.floor(payload.rawReceived / 65_536)}` : '';
    // Palier d'octets (inf21) : sous 1 % d'un gros pack, le
    // pourcentage et le détail ne changent pas pendant des
    // minutes — la déduplication retenait la progression et le
    // watchdog natif déclarait un faux gel sur un transfert lent
    // mais réel. Un envoi par 64 Kio (throttle 2 s par-dessus).
    const bucket = Math.floor(payload.received / 65_536);
    return `${payload.title}|${payload.detail}|${pct}|${bucket}|${payload.actions}|${payload.waiting ?? ''}${raw}`;
  }

  private async sendUpdate(
    payload: DownloadForegroundPayload,
    force: boolean,
  ): Promise<void> {
    const key = this.payloadKey(payload);
    if (!force && key === this.lastSentKey) return;
    const wait = this.updateIntervalMs - (this.now() - this.lastSentAt);
    if (!force && wait > 0) {
      // Trailing : la dernière progression part toujours, coalescée.
      if (this.trailing === null) {
        this.trailing = this.schedule(() => {
          this.trailing = null;
          void this.enqueueLease(async () => {
            const effective = this.effectivePayload();
            if (effective && this.started) await this.sendUpdate(effective, true);
          });
        }, wait);
      }
      return;
    }
    this.lastSentAt = this.now();
    this.lastSentKey = key;
    const generation = this.generation;
    try {
      const result = await this.native.update(payload);
      if (generation !== this.generation) return; // arrêt/redémarrage entre-temps
      this.absorbState(result);
      if (result.pauseRequested === true && !this.starting) {
        // Action perdue révélée par cet update (inf22) : tapée
        // pendant un gel/rechargement JS, l'événement n'a jamais
        // été livré et l'état absorbé ne suffisait pas — le
        // téléchargement continuait sans verrou CPU (updates
        // ignorés côté natif) jusqu'à l'arrêt borné de 2 min.
        // Même traitement que la confirmation/reconcile : livrer,
        // puis START frais si un bail protégé reste.
        this.handlePauseRequested(result);
        const remaining = this.effectivePayload();
        if (remaining && this.canClearNativePause(remaining)) {
          this.started = false;
          await this.ensureStarted(remaining, true);
        } else if (!remaining && result.running === true) {
          await this.stopService(true);
        } else if (remaining) {
          this.setLabel('Pause demandée depuis la notification : '
            + 'application à la file en cours, progression conservée.');
          this.scheduleRestart();
        }
        return;
      }
      if (result.accepted === false && result.running === true && this.leases.size) {
        // Update refusé par Android alors que le service vit
        // (inf20 : startService depuis l'arrière-plan) : la
        // notification ne recevra plus la progression, le watchdog
        // natif finira par dire « sans progression ». On le dit
        // tout de suite ; la clé est libérée pour que la même
        // progression reparte au prochain envoi, et reconcile au
        // retour au premier plan reprendra la main.
        if (this.lastSentKey === key) this.lastSentKey = '';
        this.setLabel(this.degradedLabel(
          result.lastError
            ? foregroundErrorFr(result.lastError)
            : 'mise à jour de la notification refusée par Android',
        ));
      } else if (result.running === true && this.leases.size) {
        // Gel résolu / permission accordée vus ici (inf18) :
        // l'étiquette suit sans attendre un événement ou reconcile.
        this.setLabel(this.activeLabel());
      }
      if (result.running === false && this.leases.size) {
        this.started = false;
        this.stopConfirmed = true;
        this.cancelConfirmation();
        this.lastStartAttemptAt = this.now();
        this.setLabel(this.degradedLabel(
          STOP_REASON_FR[result.lastStopReason ?? '']
            ?? (result.lastError
              ? foregroundErrorFr(result.lastError)
              : 'service arrêté par le système'),
        ));
        this.scheduleRestart();
      }
    } catch {
      // Update perdu (inf18) : ne pas garder la clé comme envoyée,
      // sinon la même progression est dédupliquée à vie et la
      // notification reste périmée jusqu'au prochain changement.
      if (this.lastSentKey === key) this.lastSentKey = '';
    }
  }

  private async stopService(force = false): Promise<void> {
    this.generation++;
    this.cancelRestart();
    this.cancelConfirmation();
    this.stalled = false;
    // pauseActionDelivered/pauseApplied/epoch conservés (inf17) :
    // si l'arrêt natif n'est pas encore traité et que Lorenzo
    // reprend tout de suite, le même tap ne doit pas être
    // redélivré ni bloquer le redémarrage. Le prochain état natif
    // pauseRequested=false ou un START réussi les réinitialise.
    this.shownByTitle.clear();
    if (this.trailing !== null) {
      this.cancelSchedule(this.trailing);
      this.trailing = null;
    }
    this.lastSentKey = '';
    // Orphelin (inf16) : started=false ne prouve pas que le natif
    // est arrêté (WebView rechargée, service survivant). On appelle
    // stop() une fois tant que l'arrêt n'est pas confirmé, puis
    // plus jamais à vide : l'abonnement d'état émet souvent, le
    // pont natif ne doit pas être martelé à chaque émission.
    if (!this.started && !force && this.stopConfirmed) {
      this.setLabel(null);
      return;
    }
    this.started = false;
    this.stopConfirmed = true;
    this.setLabel(null);
    try {
      await this.native.stop();
    } catch {
      // déjà arrêté côté natif : rien à rattraper
    }
  }
}

let manualLeaseSeq = 0;

/** Singleton app (file automatique + téléchargements manuels). */
export const downloadForeground = new DownloadForegroundController({
  native: NativeDownloadForeground,
  isAndroid: onAndroid,
});

/**
 * Enveloppe un téléchargement/installation manuel d'un bail de
 * service : report() pousse la progression dans la notification,
 * le bail tombe à la fin, en erreur comme en succès.
 */
export async function withDownloadForeground<T>(
  id: string,
  title: string,
  job: (report: (patch: Partial<DownloadForegroundPayload>) => void) => Promise<T>,
  controller: DownloadForegroundController = downloadForeground,
): Promise<T> {
  // Bail unique par invocation (inf17) : deux jobs de même id
  // (recalibration + téléchargement, modèle relancé) ne se coupent
  // plus le service quand le premier se termine.
  const leaseId = `${id}#${++manualLeaseSeq}`;
  let current = sanitizeForegroundPayload({ title, actions: false });
  let active = true;
  await controller.syncLease(leaseId, current);
  try {
    return await job((patch) => {
      // Report après la fin du job (inf19) : un callback capturé
      // (progression tardive, nettoyage en arrière-plan) reposait
      // un bail que plus personne ne retirait — service orphelin.
      if (!active) return;
      current = sanitizeForegroundPayload({ ...current, ...patch, actions: false });
      void controller.syncLease(leaseId, current);
    });
  } finally {
    active = false;
    await controller.syncLease(leaseId, null);
  }
}
