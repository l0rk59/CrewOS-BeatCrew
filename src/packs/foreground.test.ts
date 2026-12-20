// Lot dlfg (verdict terrain Lorenzo 2026-12-18, Xiaomi : VCSL 2 %
// puis rebascule 0 %, téléchargements qui se coupent tout seuls).
// Le service de premier plan Android natif (dataSync) garde le
// processus pendant que le JS transfère ; ici on prouve le pont :
// quand le service vit/meurt, permission notification, throttle de
// progression, échecs dits honnêtement, reprise au premier plan,
// actions de notification, et le contrat manifest/Java.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AutoDownloadState } from './auto-state';
import {
  DownloadForegroundController,
  foregroundErrorFr,
  foregroundPayloadFromAutoState,
  manualPackForegroundPatch,
  sanitizeForegroundPayload,
  shouldKeepDownloadForeground,
  withDownloadForeground,
  type DownloadForegroundNativePlugin,
  type DownloadForegroundNativeState,
  type DownloadForegroundPayload,
} from './foreground';

const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

const payload = (patch: Partial<DownloadForegroundPayload> = {}): DownloadForegroundPayload => ({
  title: 'VCSL', detail: '2 %', received: 20, total: 1000, actions: true, ...patch,
});

class FakeNative implements DownloadForegroundNativePlugin {
  starts: DownloadForegroundPayload[] = [];
  updates: DownloadForegroundPayload[] = [];
  stops = 0;
  state: DownloadForegroundNativeState = {
    available: true, running: false, sdkInt: 35,
    notificationsGranted: true, notificationsEnabled: true,
    ignoringBatteryOptimizations: true,
  };
  startResult: DownloadForegroundNativeState = { accepted: true, running: true };
  startError: Error | null = null;
  permission = 'granted';
  requested = 0;
  private actionCb: ((d: { action?: string }) => void) | null = null;
  private stateCb: ((d: DownloadForegroundNativeState) => void) | null = null;

  async start(p: DownloadForegroundPayload) {
    this.starts.push(p);
    if (this.startError) throw this.startError;
    if (this.startResult.accepted !== false) this.state = { ...this.state, running: true };
    return { ...this.state, ...this.startResult };
  }
  async update(p: DownloadForegroundPayload) {
    this.updates.push(p);
    return { ...this.state };
  }
  async stop() {
    this.stops++;
    this.state = { ...this.state, running: false, lastStopReason: 'stopped-by-js' };
    return { ...this.state };
  }
  async getState() { return { ...this.state }; }
  async checkPermissions() { return { notifications: this.permission }; }
  async requestPermissions() {
    this.requested++;
    this.permission = this.permission === 'prompt' ? 'granted' : this.permission;
    if (this.permission === 'granted') {
      this.state = { ...this.state, notificationsGranted: true };
    }
    return { notifications: this.permission };
  }
  async addListener(event: 'action' | 'state', cb: never) {
    if (event === 'action') this.actionCb = cb;
    else this.stateCb = cb;
    return { remove: async () => undefined };
  }
  emitAction(action: string, pauseRequestedAtMs?: number) { this.actionCb?.({ action, pauseRequestedAtMs } as never); }
  emitState(state: DownloadForegroundNativeState) {
    this.state = { ...this.state, ...state };
    this.stateCb?.({ ...this.state });
  }
}

function harness(native = new FakeNative(), isAndroid = true) {
  let now = 1_000_000;
  const timers: Array<{ fn: () => void; at: number }> = [];
  const labels: Array<string | null> = [];
  const controller = new DownloadForegroundController({
    native,
    isAndroid: () => isAndroid,
    now: () => now,
    schedule: (fn, ms) => {
      const t = { fn, at: now + ms };
      timers.push(t);
      return t;
    },
    cancelSchedule: (handle) => {
      const i = timers.indexOf(handle as { fn: () => void; at: number });
      if (i >= 0) timers.splice(i, 1);
    },
  });
  controller.setLabelHandler((label) => labels.push(label));
  return {
    native, controller, labels,
    advance(ms: number) {
      now += ms;
      for (const t of timers.filter((x) => x.at <= now)) {
        timers.splice(timers.indexOf(t), 1);
        t.fn();
      }
    },
  };
}

const autoState = (patch: Partial<AutoDownloadState> = {}): AutoDownloadState => ({
  phase: 'running', current: 'VCSL', received: 120, total: 6000,
  queue: ['Qwen'], message: null, installed: [], failed: [], notice: null,
  step: 'Téléchargement', stepDetail: null, foreground: null, ...patch,
});

describe('dlfg : quand le service doit vivre', () => {
  it('running/retrying oui ; pause, attente Wi-Fi, fin, échec non (budget dataSync)', () => {
    expect(shouldKeepDownloadForeground('running')).toBe(true);
    expect(shouldKeepDownloadForeground('retrying')).toBe(true);
    // inf18 : attente Wi-Fi service gardé (verrou CPU relâché côté
    // natif) — sinon reprise Wi-Fi écran éteint = redémarrage FGS
    // refusé depuis l'arrière-plan (Android 12+).
    expect(shouldKeepDownloadForeground('waiting-network')).toBe(true);
    for (const phase of ['paused', 'done', 'error', 'idle', 'disabled'] as const) {
      expect(shouldKeepDownloadForeground(phase)).toBe(false);
      expect(foregroundPayloadFromAutoState(autoState({ phase }))).toBeNull();
    }
  });

  it('notification : pourcentage + file, étape installation prime sur 100 % figé', () => {
    const running = foregroundPayloadFromAutoState(autoState());
    expect(running?.title).toBe('VCSL');
    expect(running?.detail).toContain('2 %');
    expect(running?.detail).toContain('ensuite 1 élément');
    expect(running?.actions).toBe(true);
    const installing = foregroundPayloadFromAutoState(autoState({
      received: 6000, step: 'Décompression — copie des fichiers', stepDetail: 'fichier 10/700',
    }));
    expect(installing?.detail).toContain('Décompression — copie');
    expect(installing?.total).toBeNull(); // barre indéterminée, pas 100 % figé
    expect(installing?.detail).toContain('10/700');
    const retrying = foregroundPayloadFromAutoState(autoState({
      phase: 'retrying', message: 'Coupure : reprise automatique dans ~15 s',
    }));
    expect(retrying?.detail).toContain('reprise automatique');
    expect(retrying?.received).toBe(120); // progression conservée, jamais 0
  });

  it('payload borné avant le pont natif', () => {
    const p = sanitizeForegroundPayload({
      title: 'x'.repeat(500), detail: '  a\n b  ', received: -5, total: Number.NaN,
    });
    expect(p.title.length).toBeLessThanOrEqual(90);
    expect(p.detail).toBe('a b');
    expect(p.received).toBe(0);
    expect(p.total).toBeNull();
    expect(sanitizeForegroundPayload({ received: 50, total: 40 }).total).toBe(50);
  });
});

describe('dlfg : pont démarrage / progression / arrêt', () => {
  it('démarre, étiquette active, progression throttlée avec trailing, arrêt au dernier bail', async () => {
    const h = harness();
    await h.controller.syncLease('auto', payload());
    expect(h.native.starts).toHaveLength(1);
    expect(h.labels.at(-1)).toMatch(/Service arrière-plan Android actif/);

    await h.controller.syncLease('auto', payload({ detail: '3 %', received: 30 }));
    await h.controller.syncLease('auto', payload({ detail: '4 %', received: 40 }));
    expect(h.native.updates).toHaveLength(0); // coalescé, pas de spam notification
    h.advance(2_000);
    await Promise.resolve();
    expect(h.native.updates).toHaveLength(1);
    expect(h.native.updates[0].detail).toBe('4 %'); // la dernière valeur part

    await h.controller.syncLease('auto', null);
    expect(h.native.stops).toBe(1);
    expect(h.labels.at(-1)).toBeNull();
  });

  it('hors Android (PC/web) : no-op silencieux, aucun appel natif', async () => {
    const h = harness(new FakeNative(), false);
    await h.controller.syncLease('auto', payload());
    await h.controller.reconcile();
    expect(h.native.starts).toHaveLength(0);
    expect(h.labels).toEqual([]);
  });

  it('permission notification demandée une fois si prompt, refus dit mais service actif', async () => {
    const native = new FakeNative();
    native.permission = 'prompt';
    native.state = { ...native.state, notificationsGranted: false };
    const h = harness(native);
    await h.controller.syncLease('auto', payload());
    expect(native.requested).toBe(1);
    expect(h.labels.at(-1)).toMatch(/actif \(notification/);

    const denied = new FakeNative();
    denied.permission = 'denied';
    denied.state = { ...denied.state, notificationsGranted: false };
    const h2 = harness(denied);
    await h2.controller.syncLease('auto', payload());
    expect(denied.requested).toBe(0); // pas de dialogue impossible martelé
    expect(denied.starts).toHaveLength(1); // le service tourne quand même
    expect(h2.labels.at(-1)).toMatch(/notifications refusées/);
  });

  it('optimisation batterie active : dite dans l’étiquette, pas cachée', async () => {
    const native = new FakeNative();
    native.state = { ...native.state, ignoringBatteryOptimizations: false };
    const h = harness(native);
    await h.controller.syncLease('auto', payload());
    expect(h.labels.at(-1)).toMatch(/Optimisation batterie active/);
  });

  it('service déjà vivant (WebView rechargée) : reprise par update, pas de double démarrage', async () => {
    const native = new FakeNative();
    native.state = { ...native.state, running: true };
    const h = harness(native);
    await h.controller.syncLease('auto', payload());
    expect(native.starts).toHaveLength(0);
    expect(native.updates).toHaveLength(1);
  });
});

describe('dlfg : échecs honnêtes et reprise', () => {
  it('démarrage refusé : étiquette dégradée, cooldown anti-martèlement, force au premier plan', async () => {
    const native = new FakeNative();
    native.startResult = {
      accepted: false, running: false,
      lastError: 'ForegroundServiceStartNotAllowedException',
    };
    const h = harness(native);
    await h.controller.syncLease('auto', payload());
    expect(h.labels.at(-1)).toMatch(/indisponible/);
    expect(h.labels.at(-1)).toMatch(/continue app ouverte/);
    await h.controller.syncLease('auto', payload({ detail: '3 %' }));
    expect(native.starts).toHaveLength(1); // cooldown
    native.startResult = { accepted: true, running: true };
    await h.controller.reconcile(); // retour premier plan : force
    expect(native.starts).toHaveLength(2);
    expect(h.labels.at(-1)).toMatch(/actif/);
  });

  it('ancien APK sans le plugin : dit comme tel, jamais de faux actif', async () => {
    const native = new FakeNative();
    native.startError = new Error('DownloadForeground not implemented on android');
    const h = harness(native);
    await h.controller.syncLease('auto', payload());
    expect(h.labels.at(-1)).toMatch(/ancien APK sans le service/);
  });

  it('timeout dataSync en pleine file : étiquette 6 h, reconcile redémarre', async () => {
    const h = harness();
    await h.controller.syncLease('auto', payload());
    h.native.emitState({ running: false, lastStopReason: 'timeout-datasync' });
    expect(h.labels.at(-1)).toMatch(/plafond Android dataSync/);
    await h.controller.reconcile();
    expect(h.native.starts).toHaveLength(2);
    expect(h.labels.at(-1)).toMatch(/actif/);
  });

  it('actions de notification relayées, actions inconnues ignorées', async () => {
    const h = harness();
    const actions: string[] = [];
    h.controller.setActionHandler((a) => actions.push(a));
    await h.controller.syncLease('auto', payload());
    h.native.emitAction('pause');
    h.native.emitAction('cancel');
    h.native.emitAction('destroy-everything');
    expect(actions).toEqual(['pause', 'cancel']);
  });
});

describe('dlfg : baux auto + manuel', () => {
  it('auto prime, manuel sans actions, libération croisée sans arrêt prématuré', async () => {
    const h = harness();
    await h.controller.syncLease('manual:vcsl', payload({ title: 'Manuel', actions: false }));
    expect(h.native.starts[0].actions).toBe(false);
    h.advance(2_000);
    await h.controller.syncLease('auto', payload({ title: 'Auto' }));
    expect(h.native.updates.at(-1)?.title).toBe('Auto');
    h.advance(2_000);
    await h.controller.syncLease('auto', null);
    expect(h.native.stops).toBe(0); // le manuel tient encore le service
    expect(h.native.updates.at(-1)?.title).toBe('Manuel');
    await h.controller.syncLease('manual:vcsl', null);
    expect(h.native.stops).toBe(1);
  });

  it('withDownloadForeground : progression rapportée, bail libéré même en erreur', async () => {
    const h = harness();
    await expect(withDownloadForeground('manual:x', 'Pack X', async (report) => {
      report({ detail: '50 %', received: 50, total: 100 });
      throw new Error('coupure');
    }, h.controller)).rejects.toThrow('coupure');
    expect(h.native.starts).toHaveLength(1);
    expect(h.native.stops).toBe(1);
  });
});

describe('dlfg : contrat natif (manifest, service, plugin)', () => {
  it('manifest : service dataSync non exporté + permissions FGS/WAKE_LOCK/notifications', () => {
    const manifest = src('android/app/src/main/AndroidManifest.xml');
    expect(manifest).toContain('.DownloadForegroundService');
    expect(manifest).toContain('android:foregroundServiceType="dataSync"');
    expect(manifest).toContain('android:exported="false"');
    for (const perm of [
      'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_DATA_SYNC',
      'WAKE_LOCK', 'POST_NOTIFICATIONS',
    ]) {
      expect(manifest).toContain(`android.permission.${perm}`);
    }
  });

  it('service : promotion typée, timeout 6 h, balayage, pas de sticky vide, verrou borné', () => {
    const service = src(
      'android/app/src/main/java/app/beatcrew/studio/DownloadForegroundService.java');
    expect(service).toContain('FOREGROUND_SERVICE_TYPE_DATA_SYNC');
    expect(service).toContain('onTimeout(int startId, int fgsType)');
    expect(service).toContain('onTaskRemoved');
    expect(service).toContain('START_NOT_STICKY');
    expect(service).toContain('PARTIAL_WAKE_LOCK');
    expect(service).toContain('WAKE_LOCK_TIMEOUT_MS');
    expect(service).toContain('ACTION_PAUSE');
    expect(service).toContain('ACTION_CANCEL');
  });

  it('plugin enregistré, alias notifications, update ne démarre jamais le service', () => {
    const main = src('android/app/src/main/java/app/beatcrew/studio/MainActivity.java');
    expect(main).toContain('registerPlugin(DownloadForegroundPlugin.class)');
    const plugin = src(
      'android/app/src/main/java/app/beatcrew/studio/DownloadForegroundPlugin.java');
    expect(plugin).toContain('@CapacitorPlugin(');
    expect(plugin).toContain('alias = "notifications"');
    expect(plugin).toContain('Manifest.permission.POST_NOTIFICATIONS');
    expect(plugin).toContain('startForegroundService');
    expect(plugin).toContain('isIgnoringBatteryOptimizations');
  });

  it('auto.ts pilote le bail depuis l’état, flush en arrière-plan, reconcile au réveil', () => {
    const auto = src('src/packs/auto.ts');
    expect(auto).toContain('foregroundPayloadFromAutoState');
    expect(auto).toContain("syncLease('auto'");
    expect(auto).toContain('downloadForeground.flush()');
    expect(auto).toContain('downloadForeground.reconcile()');
    expect(auto).toContain('setActionHandler');
    const banner = src('src/unified/AutoDownloadBanner.tsx');
    expect(banner).toContain('state.foreground');
  });
});

describe('inf15 : erreurs FR, retentative, monotonie, anti-gel', () => {
  it('foregroundErrorFr : jamais l’exception Java brute dans l’étiquette', () => {
    expect(foregroundErrorFr('ForegroundServiceStartNotAllowedException : '
      + 'startForegroundService() not allowed due to mAllowStartForeground false'))
      .toMatch(/refusé le démarrage depuis l’arrière-plan/);
    expect(foregroundErrorFr('SecurityException : permission denied'))
      .toMatch(/permission Android manquante/);
    expect(foregroundErrorFr('DownloadForeground not implemented on android'))
      .toMatch(/ancien APK/);
    expect(foregroundErrorFr('java.lang.IllegalStateException: boom'))
      .toBe('Android a refusé le service');
    expect(foregroundErrorFr(null)).toMatch(/démarrage refusé/);
    expect(foregroundErrorFr('ForegroundServiceStartNotAllowedException'))
      .not.toContain('Exception');
  });

  it('démarrage refusé : étiquette FR sans brut, retentative auto au cooldown', async () => {
    const native = new FakeNative();
    native.startResult = {
      accepted: false, running: false,
      lastError: 'ForegroundServiceStartNotAllowedException : not allowed',
    };
    const h = harness(native);
    await h.controller.syncLease('auto', payload());
    expect(h.labels.at(-1)).toMatch(/refusé le démarrage depuis l’arrière-plan/);
    expect(h.labels.at(-1)).not.toContain('Exception');
    expect(native.starts).toHaveLength(1);
    native.startResult = { accepted: true, running: true };
    h.advance(60_000); // cooldown écoulé : retente tout seul, sans geste
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(native.starts).toHaveLength(2);
    expect(h.labels.at(-1)).toMatch(/actif/);
  });

  it('service tué en pleine file, app restée ouverte : redémarre au cooldown', async () => {
    const h = harness();
    await h.controller.syncLease('auto', payload());
    h.native.emitState({ running: false, lastStopReason: 'timeout-datasync' });
    expect(h.labels.at(-1)).toMatch(/plafond Android dataSync/);
    h.advance(59_000);
    await Promise.resolve();
    expect(h.native.starts).toHaveLength(1); // pas de martèlement
    h.advance(2_000);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(h.native.starts).toHaveLength(2);
  });

  it('retentative annulée si le bail tombe (pause/fin) avant le cooldown', async () => {
    const h = harness();
    await h.controller.syncLease('auto', payload());
    h.native.emitState({ running: false, lastStopReason: 'task-removed' });
    await h.controller.syncLease('auto', null);
    h.advance(120_000);
    await Promise.resolve(); await Promise.resolve();
    expect(h.native.starts).toHaveLength(1);
  });

  it('ancien APK : pas de retentative programmée (mise à jour requise)', async () => {
    const native = new FakeNative();
    native.startError = new Error('DownloadForeground not implemented on android');
    const h = harness(native);
    await h.controller.syncLease('auto', payload());
    h.advance(180_000);
    await Promise.resolve(); await Promise.resolve();
    expect(native.starts).toHaveLength(1);
  });

  it('progression monotone : même élément, jamais de rebascule à 0 %', async () => {
    const h = harness();
    await h.controller.syncLease('auto', payload({ received: 120, total: 6000, detail: '2 %' }));
    h.advance(2_000);
    await h.controller.syncLease('auto', payload({ received: 0, total: 6000, detail: '0 %' }));
    // inf16 : détail normalisé à 2 % = déjà affiché, dédupliqué —
    // aucune rebascule (0 octet / 0 %) n'est envoyée au natif.
    expect(h.native.updates.every((u) => u.received >= 120)).toBe(true);
    expect(h.native.updates.every((u) => !u.detail.includes('0 %'))).toBe(true);
    h.advance(2_000);
    await h.controller.syncLease('auto',
      payload({ title: 'Salamander', received: 0, total: 700, detail: '0 %' }));
    expect(h.native.updates.at(-1)?.received).toBe(0); // nouvel élément : vraie valeur
  });

  it('décompression : barre indéterminée ; reprise : total conservé visible', () => {
    const decompressing = foregroundPayloadFromAutoState(autoState({
      received: 6000, step: 'Décompression — copie des fichiers',
      stepDetail: 'fichier 10/700',
    }));
    expect(decompressing?.total).toBeNull();
    expect(decompressing?.detail).toContain('Décompression');
    const retrying = foregroundPayloadFromAutoState(autoState({
      phase: 'retrying', received: 120, message: 'Coupure : reprise automatique',
    }));
    expect(retrying?.total).toBe(6000);
    expect(retrying?.received).toBe(120);
  });

  it('watchdog natif gelé : étiquette honnête, pas un « actif » rassurant', async () => {
    const h = harness();
    await h.controller.syncLease('auto', payload());
    h.native.emitState({ running: true, stalled: true });
    expect(h.labels.at(-1)).toMatch(/sans progression/);
    expect(h.labels.at(-1)).toMatch(/progression est conservée/);
    h.native.emitState({ running: true, stalled: false });
    expect(h.labels.at(-1)).toMatch(/actif \(notification/);
  });

  it('contrat natif inf15 : logique pure, watchdog, pause non annulable, tests JVM', () => {
    const logic = src(
      'android/app/src/main/java/app/beatcrew/studio/DownloadProgressLogic.java');
    expect(logic).toContain('clampReceived');
    expect(logic).toContain('isStalled');
    expect(logic).toContain('Sans progression depuis');
    expect(logic).not.toContain('import android');
    const service = src(
      'android/app/src/main/java/app/beatcrew/studio/DownloadForegroundService.java');
    expect(service).toContain('stallCheck');
    expect(service).toContain('pauseRequested');
    expect(service).toContain('DownloadProgressLogic.clampReceived');
    expect(service).toContain('actionsEnabled && !pauseRequested');
    const plugin = src(
      'android/app/src/main/java/app/beatcrew/studio/DownloadForegroundPlugin.java');
    expect(plugin).toContain('ret.put("stalled"');
    expect(plugin).toContain('ret.put("lastProgressAtMs"');
    const javaTest = src(
      'android/app/src/test/java/app/beatcrew/studio/DownloadProgressLogicTest.java');
    expect(javaTest).toContain('clampReceived_neReculeJamais');
    expect(javaTest).toContain('isStalled_seuilPauseEtArret');
  });
});

describe('inf16 : orphelin, course démarrage, action perdue, texte monotone', () => {
  it('service orphelin (WebView rechargée) : arrêté une fois, pas martelé', async () => {
    const native = new FakeNative();
    native.state = { ...native.state, running: true };
    const h = harness(native);
    await h.controller.syncLease('auto', null);
    expect(native.stops).toBe(1);
    await h.controller.syncLease('auto', null);
    await h.controller.syncLease('auto', null);
    expect(native.stops).toBe(1); // arrêt confirmé : plus d'appel à vide
  });

  it('reconcile sans bail mais service vivant : arrêt de l’orphelin', async () => {
    const native = new FakeNative();
    native.state = { ...native.state, running: true };
    const h = harness(native);
    await h.controller.reconcile();
    expect(native.stops).toBe(1);
  });

  it('échec de promotion avant résolution du start : pas de faux « actif »', async () => {
    const native = new FakeNative();
    native.startResult = {
      accepted: true, running: false, lastStopReason: 'start-failed',
      lastError: 'ForegroundServiceStartNotAllowedException : not allowed',
    };
    const h = harness(native);
    await h.controller.syncLease('auto', payload());
    expect(h.labels.at(-1)).toMatch(/indisponible/);
    expect(h.labels.at(-1)).toMatch(/refusé le démarrage depuis l’arrière-plan/);
    expect(h.labels.at(-1)).not.toContain('Exception');
    native.startResult = { accepted: true, running: true };
    native.state = { ...native.state, running: false, lastStopReason: null };
    h.advance(60_000);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(native.starts).toHaveLength(2); // retentative au cooldown
  });

  it('mort silencieuse après acceptation : confirmation unique, étiquette + retentative', async () => {
    const h = harness();
    await h.controller.syncLease('auto', payload());
    expect(h.labels.at(-1)).toMatch(/actif/);
    // Le service meurt sans événement (écouteur perdu / kill) :
    h.native.state = {
      ...h.native.state, running: false, lastStopReason: 'timeout-datasync',
    };
    h.advance(3_000);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(h.labels.at(-1)).toMatch(/plafond Android dataSync/);
    h.advance(60_000);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(h.native.starts).toHaveLength(2);
  });

  it('action Annuler perdue pendant rechargement : récupérée au reconcile, une fois', async () => {
    const h = harness();
    const actions: string[] = [];
    h.controller.setActionHandler((a) => actions.push(a));
    await h.controller.syncLease('auto', payload());
    h.native.state = {
      ...h.native.state, running: true,
      pauseRequested: true, pauseAction: 'cancel',
    };
    await h.controller.reconcile();
    expect(actions).toEqual(['cancel']);
    expect(h.native.updates).toHaveLength(0); // pas d'écrasement par-dessus la pause
    await h.controller.reconcile();
    expect(actions).toEqual(['cancel']); // anti-doublon
  });

  it('monotonie : le texte suit la barre, plus de « 0 % » sous 2 %', async () => {
    const h = harness();
    await h.controller.syncLease('auto',
      payload({ received: 120, total: 6000, detail: '2 % · ensuite 1 élément' }));
    h.advance(2_000);
    await h.controller.syncLease('auto',
      payload({ received: 0, total: 6000, detail: '0 % · ensuite 1 élément' }));
    // Normalisé à l'identique de l'affiché : dédupliqué, rien de
    // faux n'atteint la notification ; la vraie progression repart.
    expect(h.native.updates.every((u) => u.received >= 120)).toBe(true);
    expect(h.native.updates.every((u) => !u.detail.includes('0 %'))).toBe(true);
    h.advance(2_000);
    await h.controller.syncLease('auto',
      payload({ received: 180, total: 6000, detail: '3 % · ensuite 1 élément' }));
    expect(h.native.updates.at(-1)?.received).toBe(180);
    expect(h.native.updates.at(-1)?.detail).toContain('3 %');
  });

  it('manuel : étapes distinctes, pourcentage seulement en téléchargement', () => {
    const dl = manualPackForegroundPatch({
      phase: 'telechargement', received: 50, total: 100,
    });
    expect(dl.detail).toContain('Téléchargement');
    expect(dl.detail).toContain('50 %');
    expect(dl.total).toBe(100);
    const unzip = manualPackForegroundPatch({
      phase: 'extraction', received: 100, total: 100,
      filesDone: 10, filesTotal: 700,
    });
    expect(unzip.detail).toContain('Décompression — copie des fichiers');
    expect(unzip.detail).toContain('fichier 10/700');
    expect(unzip.detail).not.toContain('%'); // fini le « décompression · 100 % »
    expect(unzip.total).toBeNull();
    for (const [phase, label] of [
      ['indexation', 'indexation'], ['verification', 'vérification'],
      ['calibration', 'calibration'], ['installation', 'Installation'],
    ] as const) {
      const patch = manualPackForegroundPatch({ phase, received: 100, total: 100 });
      expect(patch.detail).toContain(label);
      expect(patch.detail).not.toContain('%');
      expect(patch.total).toBeNull();
    }
  });

  it('erreurs FR inf16 : arrière-plan uid, service absent, démarrage tardif', () => {
    expect(foregroundErrorFr('IllegalStateException: app is in background uid 10234'))
      .toMatch(/refusé le démarrage depuis l’arrière-plan/);
    expect(foregroundErrorFr('Unable to start service: not found'))
      .toMatch(/ancien APK/);
    expect(foregroundErrorFr('RemoteServiceException: Context.startForegroundService() did not then call Service.startForeground()'))
      .toMatch(/pas démarré à temps/);
    for (const raw of ['IllegalStateException: boom', 'SecurityException: x']) {
      expect(foregroundErrorFr(raw)).not.toContain('Exception');
    }
  });

  it('contrat natif inf16 : pauseAction, erreur fraîche, texte réconcilié, panneau manuel', () => {
    const plugin = src(
      'android/app/src/main/java/app/beatcrew/studio/DownloadForegroundPlugin.java');
    expect(plugin).toContain('ret.put("pauseAction"');
    expect(plugin).toContain('DownloadForegroundService.lastStopReason = null');
    const service = src(
      'android/app/src/main/java/app/beatcrew/studio/DownloadForegroundService.java');
    expect(service).toContain('pauseAction = ACTION_PAUSE.equals(action)');
    expect(service).toContain('reconcilePercentText(detail, pct)');
    const logic = src(
      'android/app/src/main/java/app/beatcrew/studio/DownloadProgressLogic.java');
    expect(logic).toContain('reconcilePercentText');
    expect(logic).not.toContain('import android');
    const panel = src('src/packs/PacksPanel.tsx');
    expect(panel).toContain('manualPackForegroundPatch(p)');
    expect(panel).toContain("'manual:import'");
    const javaTest = src(
      'android/app/src/test/java/app/beatcrew/studio/DownloadProgressLogicTest.java');
    expect(javaTest).toContain('reconcilePercentText_texteSuitLaBarre');
  });
});

describe('inf17 : pause/installation, courses démarrage/arrêt, reprise', () => {
  it('pause pendant décompression : service gardé, étape dite, pas de faux arrêt', () => {
    const pausedInstalling = foregroundPayloadFromAutoState(autoState({
      phase: 'paused', received: 6000,
      step: 'Décompression — copie des fichiers', stepDetail: 'fichier 10/700',
    }));
    expect(pausedInstalling).not.toBeNull();
    expect(pausedInstalling?.detail).toMatch(/Pause demandée/);
    expect(pausedInstalling?.detail).toContain('Décompression');
    expect(pausedInstalling?.detail).toContain('10/700');
    expect(pausedInstalling?.total).toBeNull();
    // Pause pendant le transfert : le service s'arrête (budget dataSync).
    expect(foregroundPayloadFromAutoState(autoState({ phase: 'paused' }))).toBeNull();
  });

  it('total estimé : jamais 100 % affiché avant la fin réelle', () => {
    const p = foregroundPayloadFromAutoState(autoState({
      received: 6000, total: 6000, totalApprox: true,
    }));
    expect(p?.detail).toContain('99 %');
    expect(p?.detail).not.toContain('100 %');
    expect(p!.received).toBeLessThan(6000);
  });

  it('préparation (liste officielle GitHub) : étape distincte, pas « installation »', () => {
    const patch = manualPackForegroundPatch({
      phase: 'preparation', received: 0, total: 6000,
      current: 'liste officielle sfzinstruments/karoryfer.meatbass',
    });
    expect(patch.detail).toContain('Préparation');
    expect(patch.detail).not.toContain('Installation');
    expect(patch.detail).not.toContain('%');
    expect(patch.total).toBeNull();
  });

  it('arrêt pendant le démarrage (permission/état en vol) : aucun service orphelin', async () => {
    const native = new FakeNative();
    let releaseState!: () => void;
    const gate = new Promise<void>((r) => { releaseState = r; });
    const realGetState = native.getState.bind(native);
    let first = true;
    native.getState = async () => {
      if (first) { first = false; await gate; }
      return realGetState();
    };
    const h = harness(native);
    const starting = h.controller.syncLease('auto', payload());
    await h.controller.syncLease('auto', null); // pause/annulation immédiate
    releaseState();
    await starting;
    expect(native.starts).toHaveLength(0); // jamais démarré après l'arrêt
  });

  it('progression pendant le démarrage : la dernière valeur part, pas la première', async () => {
    const native = new FakeNative();
    let releaseState!: () => void;
    const gate = new Promise<void>((r) => { releaseState = r; });
    const realGetState = native.getState.bind(native);
    let first = true;
    native.getState = async () => {
      if (first) { first = false; await gate; }
      return realGetState();
    };
    const h = harness(native);
    const starting = h.controller.syncLease('auto', payload());
    const progress = h.controller.syncLease('auto',
      payload({ detail: '50 %', received: 500 }));
    releaseState();
    await starting; await progress;
    const sent = [...native.starts, ...native.updates];
    expect(sent.at(-1)?.received).toBe(500);
    expect(sent.at(-1)?.detail).toBe('50 %');
  });

  it('pause notification avec manuel en cours : le manuel repart protégé (verrou + actions)', async () => {
    const h = harness();
    h.controller.setActionHandler((a) => {
      if (a === 'pause') void h.controller.syncLease('auto', null);
    });
    await h.controller.syncLease('manual:vcsl',
      payload({ title: 'Manuel', actions: false }));
    h.advance(2_000);
    await h.controller.syncLease('auto', payload({ title: 'Auto' }));
    expect(h.native.starts).toHaveLength(1);
    h.native.emitAction('pause');
    for (let i = 0; i < 10; i++) await Promise.resolve();
    // Redémarrage frais du service pour le bail manuel restant :
    // un simple update laisserait pauseRequested natif (verrou CPU
    // libéré, actions masquées) pendant tout le manuel.
    expect(h.native.starts).toHaveLength(2);
    expect(h.native.starts.at(-1)?.title).toBe('Manuel');
    expect(h.native.starts.at(-1)?.actions).toBe(false);
    expect(h.native.stops).toBe(0);
  });

  it('reprise rapide après pause notification, arrêt natif pas encore traité : redémarre', async () => {
    const h = harness();
    h.controller.setActionHandler((a) => {
      if (a === 'pause') void h.controller.syncLease('auto', null);
    });
    await h.controller.syncLease('auto', payload());
    h.native.emitAction('pause');
    for (let i = 0; i < 10; i++) await Promise.resolve();
    // Le natif n'a pas encore traité le stop : il vit, pause en attente.
    h.native.state = {
      ...h.native.state, running: true,
      pauseRequested: true, pauseAction: 'pause',
    };
    await h.controller.syncLease('auto', payload({ detail: '3 %', received: 30 }));
    expect(h.native.starts).toHaveLength(2); // reprise réelle, pas un update ignoré
  });

  it('pause puis reprise dans la minute : pas de cooldown hérité du démarrage réussi', async () => {
    const h = harness();
    await h.controller.syncLease('auto', payload());
    await h.controller.syncLease('auto', null);
    h.advance(5_000);
    await h.controller.syncLease('auto', payload());
    expect(h.native.starts).toHaveLength(2); // immédiat, geste utilisateur
  });

  it('deux jobs manuels même id : le premier fini ne coupe pas le second', async () => {
    const h = harness();
    let finishFirst!: () => void;
    let finishSecond!: () => void;
    const first = withDownloadForeground('manual:x', 'Pack X',
      () => new Promise<void>((r) => { finishFirst = r; }), h.controller);
    const second = withDownloadForeground('manual:x', 'Pack X',
      () => new Promise<void>((r) => { finishSecond = r; }), h.controller);
    for (let i = 0; i < 20; i++) await Promise.resolve();
    finishFirst();
    await first;
    expect(h.native.stops).toBe(0);
    finishSecond();
    await second;
    expect(h.native.stops).toBe(1);
  });

  it('reprise sous le plancher monotone : le brut alimente le watchdog natif', async () => {
    const h = harness();
    await h.controller.syncLease('auto',
      payload({ received: 120, total: 6000, detail: '2 %' }));
    h.advance(2_000);
    await h.controller.syncLease('auto',
      payload({ received: 60, total: 6000, detail: '1 %' }));
    const last = h.native.updates.at(-1) as
      (DownloadForegroundPayload & { rawReceived?: number }) | undefined;
    expect(last?.received).toBe(120); // affiché monotone
    expect(last?.detail).toContain('2 %');
    expect(last?.rawReceived).toBe(60); // brut réel pour l'anti-gel
  });

  it('contrat natif inf17 : update ne ressuscite pas, pause survit au timeout, trailing', () => {
    const service = src(
      'android/app/src/main/java/app/beatcrew/studio/DownloadForegroundService.java');
    expect(service).toContain('ACTION_UPDATE.equals(action) && !running');
    expect(service).toContain('EXTRA_RAW_RECEIVED');
    expect(service).toContain('notifyTrailing');
    expect(service).toContain('startPending');
    const plugin = src(
      'android/app/src/main/java/app/beatcrew/studio/DownloadForegroundPlugin.java');
    expect(plugin).toContain('EXTRA_RAW_RECEIVED');
    expect(plugin).toContain('pauseRequested = false');
    const auto = src('src/packs/auto.ts');
    expect(auto).toContain('waitPauseThenNetwork');
    const banner = src('src/unified/AutoDownloadBanner.tsx');
    expect(banner).toContain('pause après l’étape en cours');
  });
});

describe('inf18 : attente Wi-Fi, pause périmée, monotonie par élément, courses', () => {
  it('attente Wi-Fi : payload waiting, progression conservée, reprise dite', () => {
    const p = foregroundPayloadFromAutoState(autoState({
      phase: 'waiting-network', received: 120,
      message: 'En attente : données mobiles détectées. Reprise sur Wi-Fi ou « Continuer quand même ».',
    }));
    expect(p).not.toBeNull();
    expect(p?.waiting).toBe('network');
    expect(p?.received).toBe(120);
    expect(p?.detail).toMatch(/données mobiles/);
    expect(p?.actions).toBe(true);
  });

  it('reprise (retrying) : pas de compte à rebours périmé dans la notification', () => {
    const p = foregroundPayloadFromAutoState(autoState({
      phase: 'retrying',
      message: 'Coupure pendant « VCSL » : réseau. Reprise automatique dans ~300 s (ou dès le retour au premier plan / du réseau), progression conservée.',
    }));
    expect(p?.waiting).toBe('retry');
    expect(p?.detail).toMatch(/reprise automatique/i);
    expect(p?.detail).not.toMatch(/300 s/);
    expect(p?.received).toBe(120);
  });

  it('manuel prime sur auto en attente (Wi-Fi/reprise) : le watchdog voit le vrai travail', async () => {
    const h = harness();
    await h.controller.syncLease('manual:x',
      payload({ title: 'Manuel', actions: false, detail: '50 %', received: 500 }));
    h.advance(2_000);
    await h.controller.syncLease('auto',
      payload({ title: 'Auto', detail: 'En attente Wi-Fi', waiting: 'network' }));
    // L'auto attend : la notification doit montrer le manuel qui
    // avance, sinon watchdog « sans progression » mensonger.
    await h.controller.syncLease('manual:x',
      payload({ title: 'Manuel', actions: false, detail: '60 %', received: 600 }));
    expect(h.native.updates.at(-1)?.title).toBe('Manuel');
    expect(h.native.updates.at(-1)?.detail).toBe('60 %');
    h.advance(2_000);
    await h.controller.syncLease('auto',
      payload({ title: 'Auto', detail: '10 %', received: 100 }));
    expect(h.native.updates.at(-1)?.title).toBe('Auto'); // auto reparti : il prime
  });

  it('pause notification traitée après l’arrêt JS : ne bloque pas le téléchargement suivant', async () => {
    const h = harness();
    const actions: string[] = [];
    h.controller.setActionHandler((a) => actions.push(a));
    await h.controller.syncLease('auto', payload());
    await h.controller.syncLease('auto', null); // arrêt JS (fin/annulation app)
    // L'intent Pause tapé avant est traité seulement maintenant,
    // service déjà arrêté, plus aucun bail auto : tap périmé.
    h.native.state = {
      ...h.native.state, running: false,
      pauseRequested: true, pauseAction: 'pause', pauseRequestedAtMs: 4242,
    };
    h.native.emitAction('pause', 4242);
    await h.controller.syncLease('auto', payload({ detail: '3 %', received: 30 }));
    expect(h.native.starts).toHaveLength(2); // pas de blocage silencieux sans service
    expect(h.labels.at(-1)).toMatch(/actif/);
  });

  it('pause orpheline sans file auto : un manuel n’est pas bloqué sans étiquette', async () => {
    const native = new FakeNative();
    native.state = {
      ...native.state, running: false,
      pauseRequested: true, pauseAction: 'cancel', pauseRequestedAtMs: 99,
    };
    const h = harness(native);
    // Aucun gestionnaire d'action (file auto jamais démarrée dans
    // cette session JS, service orphelin d'un rechargement).
    await h.controller.syncLease('manual:x',
      payload({ title: 'Manuel', actions: false }));
    expect(native.starts).toHaveLength(1);
    expect(h.labels.at(-1)).toMatch(/actif/);
  });

  it('gestionnaire d’action posé après un démarrage bloqué : action livrée, reprise possible', async () => {
    const native = new FakeNative();
    native.state = {
      ...native.state, running: true,
      pauseRequested: true, pauseAction: 'pause', pauseRequestedAtMs: 7,
    };
    const h = harness(native);
    await h.controller.syncLease('auto', payload());
    expect(native.starts).toHaveLength(0); // pause non livrable : on ne la vole pas
    const actions: string[] = [];
    h.controller.setActionHandler((a) => {
      actions.push(a);
      void h.controller.syncLease('auto', null);
    });
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(actions).toEqual(['pause']);
    native.state = {
      ...native.state, running: false,
      pauseRequested: true, pauseAction: 'pause', pauseRequestedAtMs: 7,
    };
    await h.controller.syncLease('auto', payload({ detail: '3 %', received: 30 }));
    expect(native.starts).toHaveLength(1);
  });

  it('monotonie par élément : un autre titre entre-temps ne réautorise pas la rebascule', async () => {
    const h = harness();
    await h.controller.syncLease('manual:a',
      payload({ title: 'Pack A', actions: false, detail: '50 %', received: 500, total: 1000 }));
    h.advance(2_000);
    await h.controller.syncLease('manual:b',
      payload({ title: 'Pack B', actions: false, detail: '1 %', received: 10, total: 1000 }));
    expect(h.native.updates.at(-1)?.title).toBe('Pack B');
    // A repart plus bas pendant que B est affiché, puis B finit :
    await h.controller.syncLease('manual:a',
      payload({ title: 'Pack A', actions: false, detail: '10 %', received: 100, total: 1000 }));
    h.advance(2_000);
    await h.controller.syncLease('manual:b', null);
    const last = h.native.updates.at(-1);
    expect(last?.title).toBe('Pack A');
    expect(last?.received).toBeGreaterThanOrEqual(500);
    expect(last?.detail).toContain('50 %');
  });

  it('total qui change (estimé → exact plus petit) : le pourcentage ne recule ni ne saute à 100', async () => {
    const h = harness();
    await h.controller.syncLease('auto',
      payload({ detail: '90 %', received: 900, total: 1000 }));
    h.advance(2_000);
    await h.controller.syncLease('auto',
      payload({ detail: '88 %', received: 700, total: 800 }));
    const last = h.native.updates.at(-1);
    expect(last?.received).toBeLessThanOrEqual(800);
    expect(last?.detail).toContain('90 %');
    expect(last?.detail).not.toContain('100 %');
  });

  it('confirmation périmée (arrêt + redémarrage entre-temps) : ne tue pas le nouveau service', async () => {
    const native = new FakeNative();
    let releaseConfirm!: () => void;
    const gate = new Promise<void>((r) => { releaseConfirm = r; });
    const realGetState = native.getState.bind(native);
    let calls = 0;
    native.getState = async () => {
      calls++;
      if (calls === 2) { // la confirmation ~3 s du premier démarrage
        await gate;
        return { ...native.state, running: false, lastStopReason: 'timeout-datasync' };
      }
      return realGetState();
    };
    const h = harness(native);
    await h.controller.syncLease('auto', payload());
    h.advance(3_000); // confirmation en vol, getState bloqué
    await Promise.resolve();
    await h.controller.syncLease('auto', null);
    await h.controller.syncLease('auto', payload({ detail: '5 %', received: 50 }));
    expect(native.starts).toHaveLength(2);
    releaseConfirm();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(h.labels.at(-1)).toMatch(/actif/); // pas d'étiquette dégradée périmée
    h.advance(2_000);
    await h.controller.syncLease('auto', payload({ detail: '6 %', received: 60 }));
    expect(native.updates.at(-1)?.detail).toBe('6 %'); // toujours démarré, pas un 3e start
    expect(native.starts).toHaveLength(2);
  });

  it('update perdu (pont en erreur) : la même progression est réémise, pas dédupliquée à vie', async () => {
    const native = new FakeNative();
    let failOnce = true;
    const realUpdate = native.update.bind(native);
    native.update = async (p) => {
      if (failOnce) { failOnce = false; native.updates.push(p); throw new Error('pont coupé'); }
      return realUpdate(p);
    };
    const h = harness(native);
    await h.controller.syncLease('auto', payload());
    h.advance(2_000);
    await h.controller.syncLease('auto', payload({ detail: '3 %', received: 30 }));
    expect(native.updates).toHaveLength(1);
    h.advance(2_000);
    await h.controller.syncLease('auto', payload({ detail: '3 %', received: 30 }));
    expect(native.updates).toHaveLength(2); // réémis après échec
  });

  it('gel résolu vu par un update : l’étiquette redevient active sans attendre le premier plan', async () => {
    const h = harness();
    await h.controller.syncLease('auto', payload());
    h.native.emitState({ running: true, stalled: true });
    expect(h.labels.at(-1)).toMatch(/sans progression/);
    h.native.state = { ...h.native.state, running: true, stalled: false };
    h.advance(2_000);
    await h.controller.syncLease('auto', payload({ detail: '3 %', received: 30 }));
    expect(h.labels.at(-1)).toMatch(/actif \(notification/);
  });

  it('canal de notification coupé par l’utilisateur : dit, pas « notification de progression »', async () => {
    const native = new FakeNative();
    native.state = {
      ...native.state, notificationsGranted: true, notificationsEnabled: true,
      notificationsChannelEnabled: false,
    } as DownloadForegroundNativeState;
    const h = harness(native);
    await h.controller.syncLease('auto', payload());
    expect(h.labels.at(-1)).toMatch(/notifications refusées|notification masquée/);
  });

  it('manuel total estimé : 99 % (total estimé), jamais 100 % avant la fin', () => {
    const patch = manualPackForegroundPatch({
      phase: 'telechargement', received: 100, total: 100, totalApprox: true,
    } as Parameters<typeof manualPackForegroundPatch>[0]);
    expect(patch.detail).toContain('99 %');
    expect(patch.detail).toContain('total estimé');
    expect(patch.received).toBeLessThan(100);
    const exact = manualPackForegroundPatch({
      phase: 'telechargement', received: 100, total: 100, totalApprox: false,
    } as Parameters<typeof manualPackForegroundPatch>[0]);
    expect(exact.detail).toContain('100 %');
  });

  it('contrat inf18 : attente native, listener identité, canal, Wi-Fi en cours, panneau sans ref partagée', () => {
    const service = src(
      'android/app/src/main/java/app/beatcrew/studio/DownloadForegroundService.java');
    expect(service).toContain('EXTRA_WAITING');
    expect(service).toContain('waitingNetwork');
    const plugin = src(
      'android/app/src/main/java/app/beatcrew/studio/DownloadForegroundPlugin.java');
    expect(plugin).toContain('EXTRA_WAITING');
    expect(plugin).toContain('notificationsChannelEnabled');
    expect(plugin).toContain('ownListener');
    const logic = src(
      'android/app/src/main/java/app/beatcrew/studio/DownloadProgressLogic.java');
    expect(logic).toContain('waitingNetwork');
    const auto = src('src/packs/auto.ts');
    expect(auto).toContain('waitPauseAndNetworkDuringTransfer');
    // Orphelin auto désactivé : écouteurs installés avant le retour
    // « disabled », sinon un service survivant n'est jamais arrêté.
    expect(auto.indexOf('installWakeListeners();'))
      .toBeLessThan(auto.indexOf("phase: 'disabled'"));
    const panel = src('src/packs/PacksPanel.tsx');
    expect(panel).not.toContain('foregroundReportRef');
    const banner = src('src/unified/AutoDownloadBanner.tsx');
    expect(banner).toContain("'waiting-network'");
    const github = src('src/packs/github.ts');
    expect(github).toContain('totalApprox');
  });
});

describe('inf18 : événement natif périmé', () => {
  it('mort de l’ancien service livrée après redémarrage : ignorée (époque)', async () => {
    const native = new FakeNative();
    native.startResult = { accepted: true, running: true, startEpoch: 2 } as never;
    const h = harness(native);
    await h.controller.syncLease('auto', payload());
    expect(h.labels.at(-1)).toMatch(/actif/);
    native.emitState({
      running: false, lastStopReason: 'timeout-datasync', startEpoch: 1,
    } as never);
    expect(h.labels.at(-1)).toMatch(/actif/);
    native.emitState({
      running: false, lastStopReason: 'timeout-datasync', startEpoch: 2,
    } as never);
    expect(h.labels.at(-1)).toMatch(/plafond Android dataSync/);
  });
});
