package app.beatcrew.studio;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

/**
 * Service de premier plan (foreground service) des téléchargements
 * packs/modèles, lot dlfg (verdict terrain Lorenzo 2026-12-18 :
 * téléchargements automatiques qui se coupent sur Xiaomi, VCSL 2 %
 * puis rebascule à 0 %).
 *
 * Rôle exact, dit honnêtement : le transfert lui-même reste fait par
 * le JavaScript de la WebView (fetch -> OPFS, reprise par fichier,
 * voir src/packs/github.ts et download.ts). Ce service ne télécharge
 * aucun octet. Il fait ce qu'Android exige pour qu'un travail long
 * survive à l'écran éteint / à l'app en arrière-plan profond :
 *  - il élève l'importance du processus (foreground service type
 *    dataSync : « data upload or download », doc Android officielle
 *    des types de FGS) pour que le système ne gèle/tue pas le
 *    processus comme une app en cache ;
 *  - il tient un verrou d'éveil partiel (CPU) renouvelé, libéré dès
 *    l'arrêt/pause/annulation/timeout ;
 *  - il affiche la notification de progression obligatoire, avec
 *    actions Pause / Annuler relayées au JavaScript.
 *
 * Ce qu'il ne garantit pas (à valider sur le Xiaomi de Lorenzo) :
 * Chromium peut étrangler les minuteurs d'une page masquée, un
 * gestionnaire de batterie constructeur (MIUI/HyperOS) peut tuer le
 * processus malgré le service, et Android 15+ plafonne le type
 * dataSync à 6 h par 24 h pour les apps targetSdk >= 35 (la nôtre :
 * 37) — onTimeout ci-dessous arrête alors proprement, la reprise JS
 * (dlfix : backoff + réveil premier plan/réseau) prend le relais.
 * Si le processus est tué, START_NOT_STICKY : pas de redémarrage d'un
 * service vide sans file JS ; la reprise se fait à la réouverture,
 * progression conservée dans le cache OPFS.
 *
 * Aucune dépendance nouvelle : framework Android seul (pas
 * d'AndroidX, pas de NDK), minSdk 26 = startForegroundService et
 * canaux de notification disponibles partout où l'app tourne.
 */
public class DownloadForegroundService extends Service {

    static final String ACTION_START = "app.beatcrew.studio.dl.START";
    static final String ACTION_UPDATE = "app.beatcrew.studio.dl.UPDATE";
    static final String ACTION_PAUSE = "app.beatcrew.studio.dl.PAUSE";
    static final String ACTION_CANCEL = "app.beatcrew.studio.dl.CANCEL";

    static final String EXTRA_TITLE = "title";
    static final String EXTRA_DETAIL = "detail";
    static final String EXTRA_RECEIVED = "received";
    static final String EXTRA_RAW_RECEIVED = "rawReceived";
    static final String EXTRA_TOTAL = "total";
    static final String EXTRA_ACTIONS = "actions";
    static final String EXTRA_WAITING = "waitingNetwork";
    static final String EXTRA_EPOCH = "epoch";

    static final String CHANNEL_ID = "crewos-downloads";
    private static final int NOTIFICATION_ID = 4201;
    /** Verrou CPU renouvelé à chaque progression (plafond anti-fuite). */
    private static final long WAKE_LOCK_TIMEOUT_MS = 15 * 60_000L;
    private static final long WAKE_LOCK_RENEW_MS = 5 * 60_000L;
    /** Anti-spam notification côté natif (le JS throttle déjà à 2 s). */
    private static final long NOTIFY_MIN_INTERVAL_MS = 750L;

    /** Relais des événements natifs vers le plugin Capacitor. */
    interface Listener {
        void onAction(String action, long pauseRequestedAtMs);
        void onStateChanged();
    }

    static volatile Listener listener;

    static void setListener(Listener l) {
        listener = l;
    }

    // État partagé lu par le plugin (getState) : le service et le
    // plugin vivent dans le même processus, des champs volatiles
    // suffisent et survivent à un rechargement de la WebView.
    static volatile boolean running = false;
    static volatile String title = "";
    static volatile String detail = "";
    static volatile long received = 0L;
    static volatile long total = -1L;
    static volatile boolean actionsEnabled = false;
    static volatile long startedAtMs = 0L;
    static volatile String lastStopReason = null;
    static volatile String lastError = null;
    /** Watchdog anti-gel (inf15) : dernier changement réel de
     *  progression reçu du JS (octets, détail d'étape ou titre). */
    static volatile long lastProgressAtMs = 0L;
    static volatile boolean stalled = false;
    /** Pause/annulation demandée depuis la notification : un update
     *  JS tardif ne doit pas réveiller le CPU ni réafficher les
     *  actions tant que le JS n'a pas arrêté/relancé le service. */
    static volatile boolean pauseRequested = false;
    /** Action en attente ("pause"/"cancel", inf16) : si l'événement
     *  Capacitor est perdu (WebView en rechargement), le JS la
     *  récupère via getState/reconcile au lieu d'ignorer le tap. */
    static volatile String pauseAction = null;
    /** Horodatage du tap Pause/Annuler (inf17) : le JS distingue
     *  une reprise rapide (même tap déjà livré) d'un nouveau tap. */
    static volatile long pauseRequestedAtMs = 0L;
    /** Octets bruts avant clamp d'affichage (watchdog, inf17). */
    static volatile long lastRawReceived = 0L;
    /** Base du progrès significatif (inf21) : octets au dernier
     *  progrès réel reconnu par le watchdog. */
    static volatile long progressBaselineReceived = 0L;
    static volatile long progressBaselineRawReceived = 0L;
    /** Démarrage dispatché pas encore traité (inf17) : un stop JS
     *  pendant cette fenêtre ne doit pas empêcher startForeground
     *  (exception système « did not start in time »), le service
     *  promeut puis s'arrête proprement. */
    static volatile boolean startPending = false;
    /** Attente Wi-Fi (inf18) : service gardé pour reprendre écran
     *  éteint (un redémarrage FGS depuis l'arrière-plan serait
     *  refusé), mais verrou CPU relâché et watchdog en pause :
     *  l'immobilité est voulue et dite dans la notification. */
    static volatile boolean waitingNetwork = false;
    /** Époque de démarrage (inf18) : incrémentée à chaque START
     *  dispatché par le plugin, pour que le JS ignore un événement
     *  de mort de l'ancien service livré après le redémarrage. */
    static volatile long startEpoch = 0L;
    /** Époques de START annulées par un stop JS (inf20). */
    static volatile long cancelledStartEpoch = 0L;
    /** Dernier START réellement traité (inf20). */
    static volatile long lastProcessedStartEpoch = 0L;
    static volatile boolean stopRequestedWhileStarting = false;

    static void noteStartFailure(String message) {
        lastError = message;
        lastStopReason = "start-failed";
        notifyListenerState();
    }

    private static void notifyListenerState() {
        Listener l = listener;
        if (l != null) l.onStateChanged();
    }

    private PowerManager.WakeLock wakeLock;
    private long wakeLockRenewedAtMs = 0L;
    // Renouvellement autonome du verrou CPU (lot inst10) : avant, le
    // verrou (plafond 15 min) n'était renouvelé que par les mises à
    // jour JS de progression. Une longue phase sans evenement de
    // progression (décompression/installation d'un gros pack, JS
    // ralenti en arrière-plan) laissait expirer le verrou alors que
    // le service vivait encore : le CPU pouvait s'endormir en pleine
    // installation. Le service se renouvelle lui-même toutes les
    // 5 min tant qu'il est au premier plan, et s'arrête net à tout
    // arrêt (pause/annulation/timeout/destruction).
    private final Handler wakeHandler = new Handler(Looper.getMainLooper());
    private final Runnable wakeRenewal = new Runnable() {
        @Override
        public void run() {
            wakeScheduled = false;
            if (!running || waitingNetwork || pauseRequested) return;
            acquireWakeLock();
            scheduleWakeRenewal();
        }
    };
    private long lastNotifyAtMs = 0L;
    private String lastNotifyKey = "";
    private boolean wakeScheduled = false;
    private boolean stallScheduled = false;
    private boolean notifyTrailingScheduled = false;
    // Trailing notification (inf17) : avant, une mise à jour dans
    // l'intervalle anti-spam était perdue — le flush JS avant
    // arrière-plan pouvait laisser une notification périmée écran
    // éteint. Elle part maintenant à l'expiration de l'intervalle.
    private final Runnable notifyTrailing = new Runnable() {
        @Override
        public void run() {
            notifyTrailingScheduled = false;
            if (running) showNotification(true);
        }
    };
    // Watchdog anti-gel (inf15) : avant, si le JS se gelait en
    // arrière-plan profond, la notification restait figée à x % en
    // prétendant que ça avançait, indéfiniment. Le service vérifie
    // chaque minute ; sans changement de progression depuis 10 min
    // (DownloadProgressLogic), la notification dit la vérité en
    // français et l'état le remonte au JS. Il ne tue rien : la
    // reprise dlfix/reconcile reste maîtresse, progression gardée.
    private static final long STALL_CHECK_MS = 60_000L;
    private final Runnable stallCheck = new Runnable() {
        @Override
        public void run() {
            stallScheduled = false;
            if (!running) return;
            boolean nowStalled = DownloadProgressLogic.isStalled(
                running, pauseRequested, waitingNetwork,
                lastProgressAtMs, System.currentTimeMillis());
            if (nowStalled != stalled) {
                stalled = nowStalled;
                showNotification(true);
                notifyListenerState();
            } else if (stalled) {
                // Rafraîchir « depuis X min » sans spammer : le
                // contrôle est déjà borné à 1/min.
                showNotification(true);
            }
            scheduleStallCheck();
        }
    };

    // Programmation non repoussée par les updates (inf17) : avant,
    // chaque update JS décalait le watchdog d'une minute — des
    // updates identiques répétés pouvaient masquer un gel.
    private void scheduleWakeRenewal() {
        if (wakeScheduled) return;
        wakeScheduled = true;
        wakeHandler.postDelayed(wakeRenewal, WAKE_LOCK_RENEW_MS);
    }

    private void scheduleStallCheck() {
        if (stallScheduled) return;
        stallScheduled = true;
        wakeHandler.postDelayed(stallCheck, STALL_CHECK_MS);
    }

    private void cancelWakeAndStall() {
        wakeHandler.removeCallbacks(wakeRenewal);
        wakeHandler.removeCallbacks(stallCheck);
        wakeScheduled = false;
        stallScheduled = false;
    }

    // Pause/annulation non appliquée bornée (inf19) : JS gelé après
    // le tap notification, le service s'arrête passé le délai au
    // lieu de rester indéfiniment en « Pause demandée » (budget
    // dataSync brûlé, notification figée). stopCleanly conserve
    // pauseRequested/pauseAction : le JS récupère le tap au réveil.
    private final Runnable pauseUnappliedStop = new Runnable() {
        @Override
        public void run() {
            if (DownloadProgressLogic.shouldStopUnappliedPause(
                    running, pauseRequested, pauseRequestedAtMs,
                    System.currentTimeMillis())) {
                // START dispatché pas encore traité (inf23) :
                // annulé par époque, il promouvra puis s'arrêtera
                // proprement au lieu d'être tué par stopSelf().
                cancelledStartEpoch = startEpoch;
                startPending = false;
                stopCleanly("pause-unapplied");
            }
        }
    };

    private void cancelHandlers() {
        wakeHandler.removeCallbacks(wakeRenewal);
        wakeHandler.removeCallbacks(stallCheck);
        wakeHandler.removeCallbacks(notifyTrailing);
        wakeHandler.removeCallbacks(pauseUnappliedStop);
        wakeScheduled = false;
        stallScheduled = false;
        notifyTrailingScheduled = false;
    }

    static void ensureChannel(Context context) {
        NotificationManager nm =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Téléchargements CrewOS BeatCrew",
            NotificationManager.IMPORTANCE_LOW);
        channel.setDescription(
            "Progression des packs de sons et modèles téléchargés automatiquement. "
                + "Sans cette notification, Android peut couper les téléchargements en arrière-plan.");
        channel.setShowBadge(false);
        nm.createNotificationChannel(channel);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_PAUSE.equals(action) || ACTION_CANCEL.equals(action)) {
            // Action depuis la notification : on le dit tout de suite
            // dans la notification et on relâche le CPU, même si le
            // JavaScript (gelé) ne traite la demande qu'au réveil.
            // Le JS arrêtera le service quand il aura appliqué la
            // pause/annulation à la file (phase paused/idle).
            detail = ACTION_PAUSE.equals(action)
                ? "Pause demandée — reprise depuis l’app"
                : "Annulation demandée…";
            pauseRequested = true;
            waitingNetwork = false;
            pauseAction = ACTION_PAUSE.equals(action) ? "pause" : "cancel";
            pauseRequestedAtMs = System.currentTimeMillis();
            stalled = false;
            cancelHandlers();
            // Borne anti-service-éternel si le JS ne traite jamais
            // le tap (gelé) : arrêt propre passé le délai (inf19).
            if (running) {
                wakeHandler.postDelayed(pauseUnappliedStop,
                    DownloadProgressLogic.PAUSE_UNAPPLIED_STOP_MS);
            }
            releaseWakeLock();
            if (running) showNotification(true);
            Listener l = listener;
            if (l != null) {
                l.onAction(ACTION_PAUSE.equals(action) ? "pause" : "cancel",
                    pauseRequestedAtMs);
            }
            // Action orpheline (service déjà arrêté) : ne pas laisser
            // un service d'arrière-plan vide derrière. stopSelf borné
            // au startId (inf21) : un START plus récent déjà en file
            // ne doit pas être tué par cet arrêt périmé.
            if (!running) stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (intent == null || (!ACTION_START.equals(action) && !ACTION_UPDATE.equals(action))) {
            // Redémarrage système sans demande JS (processus tué) :
            // aucun service vide, la reprise JS se fera à l'ouverture.
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (ACTION_UPDATE.equals(action) && !running) {
            // Update tardif après mort du service (timeout, balayage,
            // arrêt JS en vol) : ne jamais ressusciter un foreground
            // service orphelin depuis un update d'arrière-plan (inf17).
            // Seul un START explicite du JS promeut.
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (ACTION_UPDATE.equals(action) && pauseRequested) {
            // Update en vol après Pause/Annuler : il ne doit ni
            // écraser le détail « Pause demandée », ni réveiller le
            // CPU, ni repousser le watchdog. Le JS lèvera la pause
            // par un START frais s'il reste un bail protégé.
            return START_NOT_STICKY;
        }
        boolean isStart = ACTION_START.equals(action);
        if (isStart) {
            long epoch = intent.getLongExtra(EXTRA_EPOCH, 0L);
            int decision = DownloadProgressLogic.startDecision(
                epoch, cancelledStartEpoch, lastProcessedStartEpoch);
            if (decision == 2) {
                // START périmé après un plus récent : re-promotion
                // idempotente (obligation des ~5 s), rien d'arrêté.
                // startPending levé (inf21) : il restait vrai et un
                // stop JS ultérieur attendait un START déjà traité.
                // Seulement si aucun START plus récent n'est en file.
                if (epoch >= startEpoch) startPending = false;
                if (running) {
                    try {
                        promoteToForeground();
                    } catch (RuntimeException ignored) {
                        showNotification(true);
                    }
                } else {
                    stopSelf(startId);
                }
                return START_NOT_STICKY;
            }
            if (decision == 1) {
                // START annulé par un stop JS pendant son dispatch
                // (inf20, double START) : promouvoir (obligation
                // système) puis arrêter proprement, jamais
                // ressusciter un orphelin.
                startPending = false;
                if (!running) {
                    try {
                        promoteToForeground();
                        running = true;
                    } catch (RuntimeException e) {
                        lastError = e.getClass().getSimpleName()
                            + (e.getMessage() != null ? " : " + e.getMessage() : "");
                        lastStopReason = "start-failed";
                        notifyListenerState();
                        stopSelf(startId);
                        return START_NOT_STICKY;
                    }
                }
                stopCleanly("stopped-by-js", startId);
                return START_NOT_STICKY;
            }
            if (epoch > lastProcessedStartEpoch) lastProcessedStartEpoch = epoch;
            startPending = false;
            // START frais = pause appliquée/levée par le JS : la
            // borne d'arrêt de la pause non appliquée tombe (inf19).
            wakeHandler.removeCallbacks(pauseUnappliedStop);
            // (Re)démarrage explicite du JS : la pause demandée depuis
            // la notification est levée, le watchdog repart de zéro.
            pauseRequested = false;
            pauseAction = null;
            pauseRequestedAtMs = 0L;
            stalled = false;
            lastProgressAtMs = System.currentTimeMillis();
            progressBaselineReceived = received;
            progressBaselineRawReceived = lastRawReceived;
        }
        readExtras(intent);
        if (!running) {
            // startForegroundService impose startForeground() sous
            // ~5 s : c'est la première chose faite ici.
            try {
                promoteToForeground();
            } catch (RuntimeException e) {
                // ForegroundServiceStartNotAllowedException (démarrage
                // depuis l'arrière-plan, Android 12+), SecurityException
                // (permission de type manquante)… : jamais de crash,
                // l'échec est dit au JS qui continue app ouverte.
                running = false;
                lastError = e.getClass().getSimpleName()
                    + (e.getMessage() != null ? " : " + e.getMessage() : "");
                lastStopReason = "start-failed";
                notifyListenerState();
                stopSelf(startId);
                return START_NOT_STICKY;
            }
            running = true;
            scheduleWakeRenewal();
            scheduleStallCheck();
            startedAtMs = System.currentTimeMillis();
            lastStopReason = null;
            lastError = null;
            lastNotifyAtMs = System.currentTimeMillis();
            lastNotifyKey = notifyKey();
            notifyListenerState();
        } else if (ACTION_START.equals(action)) {
            // startForegroundService rappelé service déjà actif :
            // re-promotion idempotente, l'obligation des ~5 s est
            // honorée dans tous les cas.
            try {
                promoteToForeground();
                lastNotifyAtMs = System.currentTimeMillis();
                lastNotifyKey = notifyKey();
            } catch (RuntimeException ignored) {
                showNotification(true);
            }
        } else {
            showNotification(false);
        }
        if (waitingNetwork && !pauseRequested) {
            // Attente Wi-Fi (inf18) : CPU relâché, watchdog en
            // pause, mais service et notification restent — la
            // reprise au retour du réseau écran éteint n'aura pas
            // à redémarrer un FGS depuis l'arrière-plan (refusé).
            cancelWakeAndStall();
            releaseWakeLock();
        } else if (!pauseRequested) {
            // Renouvellement du verrou CPU (idempotent si déjà
            // programmé). Après une pause demandée depuis la
            // notification, un update JS tardif ne réveille pas le
            // CPU : seul un START explicite (reprise) le relance.
            scheduleWakeRenewal();
            scheduleStallCheck();
            acquireWakeLock();
        }
        if (isStart && stopRequestedWhileStarting) {
            // Stop JS reçu pendant le dispatch : startForeground a
            // été honoré ci-dessus, arrêt propre immédiat (inf17),
            // borné à ce startId (inf23).
            stopRequestedWhileStarting = false;
            stopCleanly("stopped-by-js", startId);
        }
        return START_NOT_STICKY;
    }

    private void promoteToForeground() {
        ensureChannel(this);
        Notification notification = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void readExtras(Intent intent) {
        String previousTitle = title;
        long previousReceived = received;
        long previousTotal = total;
        String previousDetail = detail;
        String t = intent.getStringExtra(EXTRA_TITLE);
        if (t != null && !t.isEmpty()) title = t;
        String d = intent.getStringExtra(EXTRA_DETAIL);
        if (d != null) detail = d;
        long newTotal = intent.getLongExtra(EXTRA_TOTAL, total);
        if (newTotal <= 0L) newTotal = -1L;
        // Monotonie native (inf15) : même élément, même total, la
        // notification ne recule jamais (rebascule 2 % -> 0 % du
        // verdict terrain), même si le JS repart plus bas.
        received = DownloadProgressLogic.clampReceived(
            previousTitle, previousReceived, previousTotal,
            title, intent.getLongExtra(EXTRA_RECEIVED, received), newTotal);
        total = newTotal;
        actionsEnabled = intent.getBooleanExtra(EXTRA_ACTIONS, actionsEnabled);
        boolean wasWaitingNetwork = waitingNetwork;
        waitingNetwork = intent.getBooleanExtra(EXTRA_WAITING, false);
        if (waitingNetwork) stalled = false;
        // Sortie d'attente Wi-Fi (inf19) : la base du watchdog
        // repart de maintenant, sinon faux gel immédiat après une
        // longue attente (lastProgressAtMs d'avant l'attente).
        lastProgressAtMs = DownloadProgressLogic.progressBaselineAfterWait(
            wasWaitingNetwork, waitingNetwork, lastProgressAtMs,
            System.currentTimeMillis());
        if (wasWaitingNetwork && !waitingNetwork) {
            stalled = false;
            progressBaselineReceived = received;
            progressBaselineRawReceived = lastRawReceived;
        }
        long rawReceived = Math.max(0L,
            intent.getLongExtra(EXTRA_RAW_RECEIVED, received));
        lastRawReceived = rawReceived;
        // Watchdog (inf21) : seul un progrès significatif compte
        // (>= 64 Kio depuis la base, ou étape/titre/total qui
        // change) — un goutte-à-goutte d'octets ne réarme plus le
        // délai de gel, un transfert lent mais réel le franchit
        // par accumulation depuis la base.
        if (DownloadProgressLogic.isMeaningfulProgress(
                previousTitle, title, previousDetail, detail,
                progressBaselineReceived, received,
                progressBaselineRawReceived, rawReceived,
                previousTotal, total)) {
            lastProgressAtMs = System.currentTimeMillis();
            progressBaselineReceived = received;
            progressBaselineRawReceived = rawReceived;
            if (stalled) {
                stalled = false;
                notifyListenerState();
            }
        }
    }

    private int percent() {
        return DownloadProgressLogic.percent(received, total);
    }

    private String notifyKey() {
        return title + "|" + detail + "|" + percent() + "|" + actionsEnabled
            + "|" + stalled + "|" + pauseRequested;
    }

    private void showNotification(boolean force) {
        String key = notifyKey();
        long now = System.currentTimeMillis();
        if (!force && key.equals(lastNotifyKey)) return;
        long delay = force ? 0L : DownloadProgressLogic.notifyDelayMs(
            lastNotifyAtMs, now, NOTIFY_MIN_INTERVAL_MS);
        if (delay > 0L) {
            if (!notifyTrailingScheduled) {
                notifyTrailingScheduled = true;
                wakeHandler.postDelayed(notifyTrailing, delay + 10L);
            }
            return;
        }
        if (notifyTrailingScheduled) {
            wakeHandler.removeCallbacks(notifyTrailing);
            notifyTrailingScheduled = false;
        }
        lastNotifyKey = key;
        lastNotifyAtMs = now;
        NotificationManager nm =
            (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(NOTIFICATION_ID, buildNotification());
    }

    private PendingIntent openAppIntent() {
        Intent intent = new Intent(this, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this, 0, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private PendingIntent serviceActionIntent(String action, int requestCode) {
        Intent intent = new Intent(this, DownloadForegroundService.class);
        intent.setAction(action);
        // getService (pas getForegroundService) : le service tourne
        // déjà, une action ne doit jamais (re)démarrer un FGS depuis
        // l'arrière-plan, ce qu'Android 12+ refuserait.
        return PendingIntent.getService(this, requestCode, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification buildNotification() {
        int pct = percent();
        String text = DownloadProgressLogic.displayDetail(
            DownloadProgressLogic.reconcilePercentText(detail, pct),
            stalled, lastProgressAtMs, System.currentTimeMillis());
        Notification.Builder builder = new Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(title == null || title.isEmpty()
                ? "Téléchargements CrewOS BeatCrew" : title)
            .setContentText(text)
            .setStyle(new Notification.BigTextStyle().bigText(text))
            .setContentIntent(openAppIntent())
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_PROGRESS)
            .setVisibility(Notification.VISIBILITY_PUBLIC);
        if (pct >= 0) {
            builder.setProgress(100, pct, false);
            builder.setSubText(pct + " %");
        } else {
            builder.setProgress(0, 0, true);
        }
        if (actionsEnabled && !pauseRequested) {
            builder.addAction(new Notification.Action.Builder(
                Icon.createWithResource(this, android.R.drawable.ic_media_pause), "Pause",
                serviceActionIntent(ACTION_PAUSE, 1)).build());
            builder.addAction(new Notification.Action.Builder(
                Icon.createWithResource(this, android.R.drawable.ic_menu_close_clear_cancel), "Annuler",
                serviceActionIntent(ACTION_CANCEL, 2)).build());
        }
        return builder.build();
    }

    private void acquireWakeLock() {
        try {
            long now = System.currentTimeMillis();
            if (wakeLock != null && wakeLock.isHeld()
                && now - wakeLockRenewedAtMs < WAKE_LOCK_RENEW_MS) {
                return;
            }
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm == null) return;
                wakeLock = pm.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK, "CrewOSBeatCrew:downloads");
                wakeLock.setReferenceCounted(false);
            }
            // Plafond 15 min renouvelé par la progression : même si
            // tout le reste meurt, le verrou ne fuit pas indéfiniment.
            wakeLock.acquire(WAKE_LOCK_TIMEOUT_MS);
            wakeLockRenewedAtMs = now;
        } catch (RuntimeException ignored) {
            // Sans verrou, le service protège encore le processus ;
            // l'échec ne doit pas casser le téléchargement.
        }
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (RuntimeException ignored) {
            // déjà libéré par le système : rien à faire
        }
        wakeLockRenewedAtMs = 0L;
    }

    private void stopCleanly(String reason) {
        stopCleanly(reason, -1);
    }

    /**
     * Arrêt borné au startId (inf23) : stopSelf() sans borne tuait
     * aussi un START plus récent déjà en file (reprise rapide
     * après un stop JS) — son obligation startForeground sous ~5 s
     * était perdue avec le service. stopSelf(startId) ne stoppe
     * que si ce startId est le dernier reçu ; un START plus récent
     * sera traité et promouvra normalement. -1 = arrêt total
     * (timeout système, balayage : époques déjà annulées).
     */
    private void stopCleanly(String reason, int startId) {
        lastStopReason = reason;
        running = false;
        waitingNetwork = false;
        stalled = false;
        // pauseRequested/pauseAction conservés (inf17) : un timeout
        // dataSync ou un balayage avant traitement JS ne doit pas
        // perdre le tap Pause/Annuler. Seuls un START frais (reprise
        // JS) ou le stop explicite du plugin les effacent.
        cancelHandlers();
        releaseWakeLock();
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (RuntimeException ignored) {
            // service déjà arrêté par le système (timeout)
        }
        notifyListenerState();
        if (startId >= 0) stopSelf(startId);
        else stopSelf();
    }

    /**
     * Android 15+ (targetSdk >= 35, le nôtre : 37) : le type dataSync
     * est plafonné à 6 h par 24 h. Le système appelle onTimeout, le
     * service n'est déjà plus au premier plan et doit s'arrêter sous
     * quelques secondes, sinon exception système. On s'arrête
     * proprement, on le dit au JS ; la reprise dlfix (premier plan /
     * réseau / bouton) repartira, progression conservée.
     */
    @Override
    public void onTimeout(int startId) {
        // START encore en file (inf21) : annulé, sinon il
        // repromouvait un service que le système vient de plafonner.
        cancelledStartEpoch = startEpoch;
        startPending = false;
        stopCleanly("timeout-datasync", startId);
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        cancelledStartEpoch = startEpoch;
        startPending = false;
        stopCleanly("timeout-datasync", startId);
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // App balayée des récentes : la WebView (donc la file JS) est
        // détruite, garder le service serait mentir sur un
        // téléchargement qui n'avance plus. Arrêt net, reprise à la
        // réouverture depuis le cache OPFS. Les START encore en
        // file sont annulés (inf21) : dispatchés avant le balayage
        // et traités après, ils ressuscitaient un orphelin sans
        // file JS (verrou CPU renouvelé, budget dataSync brûlé).
        cancelledStartEpoch = startEpoch;
        startPending = false;
        stopCleanly("task-removed");
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        boolean wasRunning = running;
        running = false;
        waitingNetwork = false;
        stalled = false;
        // Pause conservée comme dans stopCleanly (inf17) : le JS la
        // récupérera au reconcile/prochain bail, ou le plugin l'a
        // déjà effacée si l'arrêt venait de lui.
        cancelHandlers();
        releaseWakeLock();
        if (wasRunning && lastStopReason == null) lastStopReason = "stopped";
        notifyListenerState();
        super.onDestroy();
    }
}
