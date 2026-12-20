package app.beatcrew.studio;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.PowerManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

/**
 * Pont Capacitor du service de premier plan des téléchargements
 * (DownloadForegroundService, lot dlfg). Côté JS : src/packs/
 * foreground.ts — démarrage, progression, arrêt, état honnête.
 *
 * Permissions : FOREGROUND_SERVICE + FOREGROUND_SERVICE_DATA_SYNC +
 * WAKE_LOCK sont normales (accordées à l'installation, déclarées au
 * manifest). POST_NOTIFICATIONS est runtime depuis Android 13 :
 * déclarée ici en alias Capacitor « notifications » pour que
 * checkPermissions/requestPermissions fonctionnent (doc Capacitor
 * Android Plugin Guide). Sans elle, le service tourne quand même,
 * mais sa notification n'apparaît que dans le gestionnaire des
 * tâches Android, pas dans le tiroir — l'état le dit au JS.
 *
 * Le démarrage n'est tenté que depuis l'app au premier plan (le JS
 * démarre le service quand la file démarre, app ouverte) : Android
 * 12+ refuse un démarrage de FGS depuis l'arrière-plan hors
 * exemptions (ForegroundServiceStartNotAllowedException). Un refus
 * n'est jamais un crash : il est rendu dans l'état, le JS continue
 * app ouverte et retentera au retour au premier plan.
 */
@CapacitorPlugin(
    name = "DownloadForeground",
    permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class DownloadForegroundPlugin extends Plugin {

    /** Écouteur de CETTE instance (inf18) : un ancien plugin détruit
     *  après le chargement du nouveau ne doit pas effacer le sien,
     *  sinon Pause/Annuler écran éteint n'atteint plus le JS. */
    private DownloadForegroundService.Listener ownListener;

    @Override
    public void load() {
        ownListener = new DownloadForegroundService.Listener() {
            @Override
            public void onAction(String action, long pauseRequestedAtMs) {
                JSObject data = new JSObject();
                data.put("action", action);
                data.put("pauseRequestedAtMs", pauseRequestedAtMs);
                notifyListeners("action", data);
            }

            @Override
            public void onStateChanged() {
                notifyListeners("state", stateObject());
            }
        };
        DownloadForegroundService.setListener(ownListener);
    }

    @Override
    protected void handleOnDestroy() {
        if (DownloadForegroundService.listener == ownListener) {
            DownloadForegroundService.setListener(null);
        }
        super.handleOnDestroy();
    }

    private Intent serviceIntent(String action, PluginCall call, long epoch) {
        Intent intent = new Intent(getContext(), DownloadForegroundService.class);
        intent.setAction(action);
        String title = call.getString("title", "");
        String detail = call.getString("detail", "");
        Long received = call.getLong("received", 0L);
        Long rawReceived = call.getLong("rawReceived", received);
        Long total = call.getLong("total", -1L);
        Boolean actions = call.getBoolean("actions", false);
        intent.putExtra(DownloadForegroundService.EXTRA_TITLE,
            title == null ? "" : title.substring(0, Math.min(title.length(), 120)));
        intent.putExtra(DownloadForegroundService.EXTRA_DETAIL,
            detail == null ? "" : detail.substring(0, Math.min(detail.length(), 240)));
        intent.putExtra(DownloadForegroundService.EXTRA_RECEIVED,
            received == null ? 0L : Math.max(0L, received));
        intent.putExtra(DownloadForegroundService.EXTRA_RAW_RECEIVED,
            rawReceived == null ? 0L : Math.max(0L, rawReceived));
        intent.putExtra(DownloadForegroundService.EXTRA_TOTAL,
            total == null ? -1L : total);
        intent.putExtra(DownloadForegroundService.EXTRA_ACTIONS,
            actions != null && actions);
        String waiting = call.getString("waiting", "");
        intent.putExtra(DownloadForegroundService.EXTRA_WAITING,
            "network".equals(waiting));
        intent.putExtra(DownloadForegroundService.EXTRA_EPOCH, epoch);
        return intent;
    }

    /**
     * Démarre (ou met à jour si déjà actif) le service. Rend l'état :
     * accepted=true signifie seulement que la demande est partie, la
     * promotion réelle est confirmée par l'événement « state » ou
     * getState() — jamais vendue comme acquise avant.
     */
    @PluginMethod
    public void start(PluginCall call) {
        Context context = getContext();
        DownloadForegroundService.ensureChannel(context);
        if (!DownloadForegroundService.running) {
            // Erreur fraîche distinguable (inf16) : sans cet effacement,
            // l'état rendu juste après le dispatch peut porter le
            // start-failed de la tentative précédente, et le JS ne peut
            // pas distinguer un échec frais (promotion refusée avant
            // même la résolution) d'un reste ancien.
            DownloadForegroundService.lastError = null;
            DownloadForegroundService.lastStopReason = null;
        }
        DownloadForegroundService.startEpoch++;
        long epoch = DownloadForegroundService.startEpoch;
        DownloadForegroundService.startPending = true;
        DownloadForegroundService.stopRequestedWhileStarting = false;
        try {
            // minSdk 26 : startForegroundService existe partout ici.
            context.startForegroundService(
                serviceIntent(DownloadForegroundService.ACTION_START, call, epoch));
            JSObject ret = stateObject();
            ret.put("accepted", true);
            call.resolve(ret);
        } catch (RuntimeException e) {
            DownloadForegroundService.startPending = false;
            DownloadForegroundService.noteStartFailure(
                e.getClass().getSimpleName()
                    + (e.getMessage() != null ? " : " + e.getMessage() : ""));
            JSObject ret = stateObject();
            ret.put("accepted", false);
            call.resolve(ret);
        }
    }

    /**
     * Progression : ne démarre jamais le service (un update depuis
     * l'arrière-plan ne doit pas tenter un démarrage refusé). Si le
     * service ne tourne plus (timeout, balayage, kill), l'état rendu
     * le dit et le JS décidera au retour au premier plan.
     */
    @PluginMethod
    public void update(PluginCall call) {
        boolean accepted = DownloadForegroundService.running;
        if (accepted) {
            try {
                getContext().startService(
                    serviceIntent(DownloadForegroundService.ACTION_UPDATE, call, 0L));
            } catch (RuntimeException e) {
                // Update refusé (inf20 : startService depuis
                // l'arrière-plan) : dit au JS au lieu d'un faux
                // « accepté » qui laissait la notification périmée
                // jusqu'au watchdog.
                accepted = false;
                DownloadForegroundService.lastError = e.getClass().getSimpleName()
                    + (e.getMessage() != null ? " : " + e.getMessage() : "");
            }
        }
        JSObject ret = stateObject();
        ret.put("accepted", accepted);
        call.resolve(ret);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        // Tous les START dispatchés jusque-là sont annulés (inf20) :
        // un second START encore en file ne ressuscitera pas le
        // service après cet arrêt.
        DownloadForegroundService.cancelledStartEpoch =
            DownloadForegroundService.startEpoch;
        // Arrêt explicite du JS : la pause en attente est traitée
        // ou sans objet, on l'efface (un arrêt système, lui, la
        // conserve pour récupération, inf17).
        DownloadForegroundService.pauseRequested = false;
        DownloadForegroundService.pauseAction = null;
        DownloadForegroundService.pauseRequestedAtMs = 0L;
        // Ne pas écraser la vraie raison (timeout, balayage…) si le
        // service était déjà mort : l'état doit dire la vérité.
        if (DownloadForegroundService.running) {
            DownloadForegroundService.lastStopReason = "stopped-by-js";
        }
        if (DownloadForegroundService.startPending) {
            // Démarrage dispatché pas encore traité : stopService
            // ici risquerait l'exception « did not call
            // startForeground ». Le service promeut puis s'arrête
            // proprement dès le START traité (inf17).
            DownloadForegroundService.stopRequestedWhileStarting = true;
            call.resolve(stateObject());
            return;
        }
        try {
            getContext().stopService(
                new Intent(getContext(), DownloadForegroundService.class));
        } catch (RuntimeException ignored) {
            // déjà arrêté : l'état ci-dessous dit la vérité
        }
        call.resolve(stateObject());
    }

    @PluginMethod
    public void getState(PluginCall call) {
        call.resolve(stateObject());
    }

    private JSObject stateObject() {
        Context context = getContext();
        JSObject ret = new JSObject();
        ret.put("available", true);
        ret.put("running", DownloadForegroundService.running);
        ret.put("title", DownloadForegroundService.title);
        ret.put("detail", DownloadForegroundService.detail);
        ret.put("received", DownloadForegroundService.received);
        ret.put("total", DownloadForegroundService.total > 0
            ? DownloadForegroundService.total : JSObject.NULL);
        ret.put("startedAtMs", DownloadForegroundService.startedAtMs);
        ret.put("lastProgressAtMs", DownloadForegroundService.lastProgressAtMs);
        ret.put("stalled", DownloadForegroundService.stalled);
        ret.put("pauseRequested", DownloadForegroundService.pauseRequested);
        ret.put("waitingNetwork", DownloadForegroundService.waitingNetwork);
        ret.put("startEpoch", DownloadForegroundService.startEpoch);
        ret.put("pauseAction", DownloadForegroundService.pauseAction == null
            ? JSObject.NULL : DownloadForegroundService.pauseAction);
        ret.put("pauseRequestedAtMs",
            DownloadForegroundService.pauseRequestedAtMs);
        ret.put("lastStopReason", DownloadForegroundService.lastStopReason == null
            ? JSObject.NULL : DownloadForegroundService.lastStopReason);
        ret.put("lastError", DownloadForegroundService.lastError == null
            ? JSObject.NULL : DownloadForegroundService.lastError);
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("manufacturer", Build.MANUFACTURER);
        ret.put("model", Build.MODEL);

        boolean notificationsGranted = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            notificationsGranted = context.checkSelfPermission(
                Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        }
        ret.put("notificationsGranted", notificationsGranted);
        NotificationManager nm =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        ret.put("notificationsEnabled", nm != null && nm.areNotificationsEnabled());
        // Canal coupé par l'utilisateur (inf18) : permission accordée
        // mais notification masquée, l'étiquette doit le dire.
        boolean channelEnabled = true;
        if (nm != null) {
            android.app.NotificationChannel channel =
                nm.getNotificationChannel(DownloadForegroundService.CHANNEL_ID);
            channelEnabled = channel == null
                || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
        }
        ret.put("notificationsChannelEnabled", channelEnabled);

        // Optimisation batterie : si l'app n'est pas exemptée, un
        // constructeur agressif (Xiaomi…) peut quand même tuer le
        // processus. On le rapporte, on ne demande pas l'exemption
        // en douce (réglage système, choix de Lorenzo).
        Boolean ignoringBattery = null;
        try {
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                ignoringBattery = pm.isIgnoringBatteryOptimizations(context.getPackageName());
            }
        } catch (RuntimeException ignored) {
            ignoringBattery = null;
        }
        ret.put("ignoringBatteryOptimizations",
            ignoringBattery == null ? JSObject.NULL : ignoringBattery);
        return ret;
    }
}
