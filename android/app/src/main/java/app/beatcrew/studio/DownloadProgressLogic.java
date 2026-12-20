package app.beatcrew.studio;

/**
 * Logique pure de progression du service de premier plan des
 * téléchargements (lot inf15). Aucune dépendance Android : testable
 * en unitaire JVM (DownloadProgressLogicTest, tâche Gradle
 * testDebugUnitTest) sans émulateur ni appareil. Le service
 * (DownloadForegroundService) ne fait que l'appliquer.
 */
final class DownloadProgressLogic {

    private DownloadProgressLogic() {
    }

    /** Seuil du watchdog anti-gel : aucune progression reçue. */
    static final long STALL_THRESHOLD_MS = 10 * 60_000L;

    /**
     * Borne d'une pause/annulation notification non appliquée par
     * le JS (inf19) : si le JS est gelé, le service ne reste pas
     * indéfiniment en « Pause demandée » (notification figée,
     * budget dataSync brûlé). Le JS vivant applique en quelques
     * secondes (ou relance en START frais en fin d'étape) ; passé
     * ce délai, le service s'arrête proprement, l'action reste
     * conservée pour récupération au réveil du JS.
     */
    static final long PAUSE_UNAPPLIED_STOP_MS = 2 * 60_000L;

    /**
     * Pourcentage borné 0..100, ou -1 si le total est inconnu
     * (barre indéterminée : décompression/installation, où les
     * octets téléchargés ne mesurent plus l'avancement). Jamais
     * 100 % arrondi tant que received < total (inf19) : 999/1000
     * affichait « 100 % » pendant que ça téléchargeait encore.
     */
    static int percent(long received, long total) {
        if (total <= 0L) return -1;
        long clean = Math.max(0L, received);
        long pct = Math.round((double) clean * 100.0 / (double) total);
        long cap = clean < total ? 99L : 100L;
        return (int) Math.max(0L, Math.min(cap, pct));
    }

    /**
     * Base du watchdog après attente Wi-Fi (inf19) : l'attente peut
     * durer des heures, lastProgressAtMs date d'avant. À la sortie
     * d'attente, la base repart de maintenant — sinon le premier
     * contrôle déclarait un faux gel « sans progression depuis
     * X min » alors que le transfert venait de reprendre.
     */
    static long progressBaselineAfterWait(
            boolean wasWaitingNetwork, boolean isWaitingNetwork,
            long lastProgressAtMs, long nowMs) {
        if (wasWaitingNetwork && !isWaitingNetwork) return nowMs;
        return lastProgressAtMs;
    }

    /**
     * Décision sur un START dispatché (inf20) : deux START en file
     * puis un stop JS — le drapeau stopRequestedWhileStarting
     * n'était consommé que par le premier, le second ressuscitait
     * un service orphelin après l'arrêt. Chaque START porte son
     * époque, le stop annule toutes les époques dispatchées
     * jusque-là. 0 = procéder, 1 = promouvoir puis arrêter
     * proprement (l'obligation startForegroundService reste due),
     * 2 = START périmé livré après un plus récent déjà traité :
     * re-promouvoir sans rien arrêter. Époque 0 (ancien pont) =
     * procéder, compatibilité.
     */
    static int startDecision(long epoch, long cancelledEpoch, long lastProcessedEpoch) {
        if (epoch > 0L && epoch < lastProcessedEpoch) return 2;
        if (epoch > 0L && epoch <= cancelledEpoch) return 1;
        return 0;
    }

    /**
     * Content-Range d'une réponse 206 (inf20, modèle natif GGUF) :
     * « bytes début-fin/total », total peut valoir *. Rend
     * {début, fin, total ou -1}, ou null si illisible. Une reprise
     * non prouvée n'est jamais crue : avant, le téléchargeur natif
     * appendait le corps d'un 206 sans vérifier son début, un
     * contenu décalé corrompait le .part jusqu'au sha256 final qui
     * jetait 3 Go.
     */
    static long[] parseContentRange(String header) {
        if (header == null) return null;
        java.util.regex.Matcher m = java.util.regex.Pattern
            .compile("^bytes (\\d+)-(\\d+)/(\\d+|\\*)$")
            .matcher(header.trim());
        if (!m.matches()) return null;
        try {
            long start = Long.parseLong(m.group(1));
            long end = Long.parseLong(m.group(2));
            long total = "*".equals(m.group(3)) ? -1L : Long.parseLong(m.group(3));
            if (end < start) return null;
            // Fenêtre incohérente (inf21) : fin au-delà du total
            // annoncé = preuve invalide, jamais crue.
            if (total > 0L && end >= total) return null;
            return new long[] {start, end, total};
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /**
     * Annulation du téléchargement natif GGUF par époque (inf22) :
     * un seul drapeau booléen remis à false par le download()
     * suivant dé-annulait la tâche encore en file sur l'exécuteur
     * partagé (derrière une inférence) — 3 Go téléchargés malgré
     * Annuler. Chaque download porte son époque, cancelDownload
     * annule toutes les époques dispatchées jusque-là, la reprise
     * (époque supérieure) procède.
     */
    static boolean isDownloadEpochCancelled(long epoch, long cancelledEpoch) {
        return epoch > 0L && epoch <= cancelledEpoch;
    }

    /** Pause/annulation notification jamais appliquée : arrêt borné. */
    static boolean shouldStopUnappliedPause(
            boolean running, boolean pauseRequested,
            long pauseRequestedAtMs, long nowMs) {
        if (!running || !pauseRequested || pauseRequestedAtMs <= 0L) return false;
        return nowMs - pauseRequestedAtMs >= PAUSE_UNAPPLIED_STOP_MS;
    }

    /**
     * Progression monotone pour un même élément (verdict Lorenzo
     * 2026-12-18 : « VCSL 2 % puis rebascule à 0 % »). Si le titre
     * (élément) et le total sont inchangés, la valeur affichée ne
     * recule jamais, même si une tentative JS repart plus bas.
     * Nouvel élément ou nouveau total = vraie valeur, pas de clamp
     * qui mentirait sur l'élément suivant.
     */
    static long clampReceived(
            String previousTitle, long previousReceived, long previousTotal,
            String title, long received, long total) {
        long clean = Math.max(0L, received);
        if (title != null && title.equals(previousTitle)
                && total > 0L && total == previousTotal) {
            return Math.max(previousReceived, clean);
        }
        return clean;
    }

    /**
     * Texte de pourcentage réconcilié avec la barre (inf16) : la
     * monotonie clampait les octets mais le détail JS pouvait encore
     * dire « 0 % » sous une barre à 2 % — la rebascule restait
     * visible. Si un pourcentage est présent dans le détail et que
     * la barre est déterminée, le premier pourcentage affiché est
     * celui de la barre. Hors téléchargement (pct = -1), le détail
     * d'étape (décompression/installation) est inchangé.
     */
    static String reconcilePercentText(String detail, int pct) {
        if (detail == null || pct < 0) return detail;
        return detail.replaceFirst("\\d+(?:[.,]\\d+)?\\s*%", pct + " %");
    }

    /**
     * Gel détecté : le service vit, aucune progression (octets,
     * détail d'étape ou titre) n'a changé depuis le seuil, et
     * aucune pause n'a été demandée (en pause, l'immobilité est
     * voulue). La notification le dit au lieu de rester figée en
     * prétendant que ça avance.
     */
    static boolean isStalled(
            boolean running, boolean pauseRequested, boolean waitingNetwork,
            long lastProgressAtMs, long nowMs) {
        // Attente Wi-Fi (inf18) : immobilité voulue et dite dans la
        // notification, pas un gel — service gardé pour reprendre
        // écran éteint sans redémarrage FGS refusé.
        if (!running || pauseRequested || waitingNetwork || lastProgressAtMs <= 0L) return false;
        return nowMs - lastProgressAtMs >= STALL_THRESHOLD_MS;
    }

    /**
     * Changement réel de progression pour le watchdog (inf17) :
     * les octets bruts comptent, pas seulement l'affichage clampé
     * monotone — une reprise qui re-télécharge sous le plancher
     * affiché avance vraiment et ne doit pas paraître gelée.
     */
    static boolean isProgressChange(
            String previousTitle, String title,
            String previousDetail, String detail,
            long previousReceived, long received,
            long previousRawReceived, long rawReceived,
            long previousTotal, long total) {
        return !java.util.Objects.equals(previousTitle, title)
            || !java.util.Objects.equals(previousDetail, detail)
            || previousReceived != received
            || previousRawReceived != rawReceived
            || previousTotal != total;
    }

    /** Seuil de progrès significatif du watchdog (inf21). */
    static final long MEANINGFUL_PROGRESS_BYTES = 65_536L;

    /**
     * Progrès significatif depuis la base du watchdog (inf21) :
     * avant, n'importe quel changement d'octets réarmait le délai
     * de 10 min — un goutte-à-goutte (1 octet/min) gardait la
     * notification « en cours » des heures sans avancer. Titre,
     * détail d'étape ou total qui changent comptent ; les octets
     * doivent bouger d'au moins 64 Kio depuis la base (avancée
     * réelle ou reprise repartie plus bas), pas depuis le dernier
     * update — sinon un transfert lent mais réel, découpé en
     * petits updates, ne franchirait jamais le seuil.
     */
    static boolean isMeaningfulProgress(
            String previousTitle, String title,
            String previousDetail, String detail,
            long baselineReceived, long received,
            long baselineRawReceived, long rawReceived,
            long previousTotal, long total) {
        if (!java.util.Objects.equals(previousTitle, title)
                || !java.util.Objects.equals(previousDetail, detail)
                || previousTotal != total) {
            return true;
        }
        return Math.abs(received - baselineReceived) >= MEANINGFUL_PROGRESS_BYTES
            || Math.abs(rawReceived - baselineRawReceived) >= MEANINGFUL_PROGRESS_BYTES;
    }

    /**
     * Délai avant notification trailing (inf17) : une mise à jour
     * throttlée n'est pas perdue, elle part à l'expiration de
     * l'intervalle minimal. 0 = partir tout de suite.
     */
    static long notifyDelayMs(long lastNotifyAtMs, long nowMs, long minIntervalMs) {
        if (lastNotifyAtMs <= 0L) return 0L;
        long elapsed = nowMs - lastNotifyAtMs;
        if (elapsed >= minIntervalMs) return 0L;
        return minIntervalMs - elapsed;
    }

    /** Minutes entières sans progression, pour le texte FR. */
    static long stalledMinutes(long lastProgressAtMs, long nowMs) {
        if (lastProgressAtMs <= 0L || nowMs <= lastProgressAtMs) return 0L;
        return (nowMs - lastProgressAtMs) / 60_000L;
    }

    /**
     * Détail affiché dans la notification : en gel, on préfixe la
     * vérité (sans progression, rouvrir l'app, reprise automatique,
     * progression conservée) sans perdre l'étape d'origine.
     */
    static String displayDetail(
            String detail, boolean stalled, long lastProgressAtMs, long nowMs) {
        String base = detail == null || detail.isEmpty()
            ? "Téléchargement automatique en arrière-plan" : detail;
        if (!stalled) return base;
        return "Sans progression depuis " + stalledMinutes(lastProgressAtMs, nowMs)
            + " min — rouvre l’app, reprise automatique, progression conservée · " + base;
    }
}
