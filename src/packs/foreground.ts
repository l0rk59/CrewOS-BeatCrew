// Pont JS du service de premier plan Android des téléchargements
// (lot dlfg, verdict terrain Lorenzo 2026-12-18 : téléchargements
// automatiques qui se coupent sur Xiaomi).
//
// Le transfert reste en JavaScript (fetch -> OPFS, reprise par
// fichier dlfix) ; le natif (DownloadForegroundService.java, type
// dataSync) élève l'importance du processus, tient le CPU éveillé et
// affiche la notification de progression obligatoire. Ce module
// décide quand le service doit vivre :
//  - file automatique en cours ou en attente de reprise (backoff) :
//    service actif, actions Pause/Annuler dans la notification ;
//  - pause utilisateur, attente Wi-Fi, fin, échec, annulation :
//    service arrêté (pas de verrou CPU ni de budget dataSync brûlés
//    pour rien — Android 15+ plafonne dataSync à 6 h / 24 h) ;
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
  describeAutoStep,
  type AutoDownloadPhase, type AutoDownloadState,
} from './auto-state';

export interface DownloadForegroundPayload {
  title: string;
  detail: string;
  received: number;
  /** null = total inconnu, barre indéterminée côté notification */
  total: number | null;
  /** actions Pause/Annuler (file automatique uniquement) */
  actions: boolean;
}

export interface DownloadForegroundNativeState {
  available?: boolean;
  accepted?: boolean;
  running?: boolean;
  notificationsGranted?: boolean;
  notificationsEnabled?: boolean;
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
    cb: (data: { action?: string }) => void,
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
  return phase === 'running' || phase === 'retrying';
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
    title: cleanText(payload.title, 90, 'Téléchargements CrewOS BeatCrew'),
    detail: cleanText(payload.detail, 180, 'Téléchargement automatique en arrière-plan'),
    received,
    total: totalRaw > 0 ? Math.max(totalRaw, received) : null,
    actions: payload.actions === true,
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
  if (!shouldKeepDownloadForeground(state.phase)) return null;
  const pct = state.total && state.total > 0
    ? Math.min(100, Math.max(0, Math.round((state.received / state.total) * 100)))
    : null;
  const installing = !!state.step && state.step !== 'Téléchargement';
  const queue = state.queue.length
    ? ` · ensuite ${state.queue.length} élément${state.queue.length > 1 ? 's' : ''}`
    : '';
  const detail = state.phase === 'retrying'
    ? (state.message ?? 'Coupure : reprise automatique, progression conservée.')
    : installing
      ? `${state.step}${state.stepDetail ? ` · ${state.stepDetail}` : ''}${queue}`
      : pct !== null
        ? `${pct} %${state.totalApprox ? ' (total estimé)' : ''}${queue}`
        : `Téléchargement automatique en arrière-plan${queue}`;
  return sanitizeForegroundPayload({
    title: state.current ?? 'Téléchargements CrewOS BeatCrew',
    detail,
    received: state.received,
    // Décompression/installation (inf15) : les octets téléchargés
    // sont à 100 %, une barre déterminée figée mentirait sur
    // l'avancement réel. Barre indéterminée, le détail dit l'étape
    // (fichier x/y). En reprise (retrying), on garde le total :
    // la progression conservée doit rester visible.
    total: installing && state.phase !== 'retrying' ? null : state.total,
    actions: true,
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
}): { detail: string; received: number; total: number | null } {
  const { step, detail } = describeAutoStep(p);
  const downloading = !p.phase || p.phase === 'telechargement';
  const pct = downloading && p.total && p.total > 0
    ? Math.min(100, Math.max(0, Math.round((p.received / p.total) * 100)))
    : null;
  const parts = [step];
  if (pct !== null) parts.push(`${pct} %`);
  if (detail) parts.push(detail);
  return {
    detail: parts.join(' · '),
    received: p.received,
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
  /** progression monotone par titre : jamais de rebascule à 0 % */
  private shownTitle = '';
  private shownReceived = 0;
  private stalled = false;
  private lastStartAttemptAt = 0;
  private permissionAsked = false;
  private notificationsGranted: boolean | null = null;
  private ignoringBattery: boolean | null = null;
  private listenersAttached = false;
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
  async syncLease(
    id: string,
    payload: DownloadForegroundPayload | null,
    opts: { force?: boolean } = {},
  ): Promise<void> {
    if (!this.isAndroid()) return;
    if (payload) this.leases.set(id, sanitizeForegroundPayload(payload));
    else this.leases.delete(id);
    this.attachListeners();
    const effective = this.effectivePayload();
    if (!effective) {
      await this.stopService();
      return;
    }
    if (!this.started) {
      await this.ensureStarted(effective, opts.force === true);
      return;
    }
    await this.sendUpdate(effective, opts.force === true);
  }

  /** Dernier état poussé avant passage en arrière-plan (flush). */
  async flush(): Promise<void> {
    const effective = this.effectivePayload();
    if (!this.isAndroid() || !effective || !this.started) return;
    await this.sendUpdate(effective, true);
  }

  /**
   * Retour au premier plan : relit la vérité native. Service mort
   * pendant l'arrière-plan (timeout, kill constructeur…) alors que
   * la file tourne encore = redémarrage immédiat, app visible donc
   * autorisé par Android, sans attendre le cooldown.
   */
  async reconcile(): Promise<DownloadForegroundNativeState | null> {
    if (!this.isAndroid()) return null;
    const state = await this.getState();
    if (!state) return null;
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
    if (this.handlePauseRequested(state)) return state;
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
    let effective = auto ?? null;
    if (!effective) {
      for (const payload of this.leases.values()) effective = payload;
    }
    if (!effective) return null;
    // Progression monotone (inf15, verdict « rebascule à 0 % ») :
    // pour un même élément, la notification ne recule jamais, même
    // si une tentative repart plus bas côté transfert. Nouveau
    // titre = nouvel élément, on repart de sa vraie valeur. Hors
    // téléchargement (total null, décompression), received ne pilote
    // pas la barre : pas de clamp, pas de mensonge.
    if (effective.title !== this.shownTitle) {
      this.shownTitle = effective.title;
      this.shownReceived = effective.received;
    } else if (effective.total !== null) {
      this.shownReceived = Math.max(this.shownReceived, effective.received);
      if (effective.received < this.shownReceived) {
        // Le texte suit la barre (inf16) : avant, received était
        // clampé mais le détail disait encore « 0 % » — la
        // rebascule restait visible dans la notification.
        const pct = Math.min(100, Math.round(
          (this.shownReceived / effective.total) * 100));
        const detail = /\d+(?:[.,]\d+)?\s*%/.test(effective.detail)
          ? effective.detail.replace(/\d+(?:[.,]\d+)?\s*%/, `${pct} %`)
          : effective.detail;
        return { ...effective, received: this.shownReceived, detail };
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
      if (effective && !this.started) void this.ensureStarted(effective, false);
    }, wait);
  }

  private cancelRestart(): void {
    if (this.restartTimer !== null) {
      this.cancelSchedule(this.restartTimer);
      this.restartTimer = null;
    }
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
    if (this.pauseActionDelivered || !this.actionHandler) return false;
    this.pauseActionDelivered = true;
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
    this.confirmTimer = this.schedule(() => {
      this.confirmTimer = null;
      void (async () => {
        if (!this.started || !this.leases.size) return;
        const state = await this.getState();
        if (!state || !this.started || !this.leases.size) return;
        this.absorbState(state);
        if (this.handlePauseRequested(state)) return;
        if (state.running === true) {
          this.stopConfirmed = false;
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
    if (this.listenersAttached || !this.isAndroid()) return;
    this.listenersAttached = true;
    try {
      void this.native.addListener('action', (data) => {
        if (data?.action === 'pause' || data?.action === 'cancel') {
          this.pauseActionDelivered = true;
          this.actionHandler?.(data.action);
        }
      }).catch(() => undefined);
      void this.native.addListener('state', (data) => this.onNativeState(data))
        .catch(() => undefined);
    } catch {
      // ancien APK sans le plugin : l'échec de start le dira
    }
  }

  private onNativeState(state: DownloadForegroundNativeState): void {
    this.absorbState(state);
    if (state.running === true) {
      this.started = true;
      this.stopConfirmed = false;
      this.cancelRestart();
      if (this.handlePauseRequested(state)) return;
      if (this.leases.size) this.setLabel(this.activeLabel());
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
    if (typeof state.notificationsGranted === 'boolean') {
      this.notificationsGranted = state.notificationsGranted
        && state.notificationsEnabled !== false;
    }
    if (typeof state.ignoringBatteryOptimizations === 'boolean') {
      this.ignoringBattery = state.ignoringBatteryOptimizations;
    }
    if (typeof state.stalled === 'boolean') this.stalled = state.stalled;
    if (state.pauseRequested === false) this.pauseActionDelivered = false;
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
    this.starting = (async () => {
      try {
        const before = await this.getState();
        if (before) {
          this.absorbState(before);
          await this.maybeRequestNotificationPermission(before);
          if (before.running === true) {
            // Pause/annulation tapée pendant le rechargement et
            // jamais livrée : on la livre au lieu de reprendre la
            // main par-dessus (inf16).
            if (this.handlePauseRequested(before)) return;
            // Service déjà vivant (WebView rechargée) : on reprend
            // la main par une mise à jour, pas un second démarrage.
            this.started = true;
            this.stopConfirmed = false;
            this.cancelRestart();
            this.setLabel(this.activeLabel());
            await this.sendUpdate(payload, true);
            return;
          }
        }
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
          this.setLabel(this.degradedLabel(foregroundErrorFr(result.lastError)));
          this.scheduleRestart();
          return;
        }
        this.started = true;
        this.stopConfirmed = false;
        this.cancelRestart();
        this.lastSentAt = this.now();
        this.lastSentKey = this.payloadKey(payload);
        this.setLabel(this.activeLabel());
        this.scheduleConfirmation();
      } catch (e) {
        this.started = false;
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
    return `${payload.title}|${payload.detail}|${pct}|${payload.actions}`;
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
          const effective = this.effectivePayload();
          if (effective && this.started) void this.sendUpdate(effective, true);
        }, wait);
      }
      return;
    }
    this.lastSentAt = this.now();
    this.lastSentKey = key;
    try {
      const result = await this.native.update(payload);
      this.absorbState(result);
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
      // update perdu : reconcile au premier plan dira la vérité
    }
  }

  private async stopService(force = false): Promise<void> {
    this.cancelRestart();
    this.cancelConfirmation();
    this.stalled = false;
    this.pauseActionDelivered = false;
    this.shownTitle = '';
    this.shownReceived = 0;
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
  let current = sanitizeForegroundPayload({ title, actions: false });
  await controller.syncLease(id, current);
  try {
    return await job((patch) => {
      current = sanitizeForegroundPayload({ ...current, ...patch, actions: false });
      void controller.syncLease(id, current);
    });
  } finally {
    await controller.syncLease(id, null);
  }
}
