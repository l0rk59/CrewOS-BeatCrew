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
     * Pourcentage borné 0..100, ou -1 si le total est inconnu
     * (barre indéterminée : décompression/installation, où les
     * octets téléchargés ne mesurent plus l'avancement).
     */
    static int percent(long received, long total) {
        if (total <= 0L) return -1;
        long pct = Math.round((double) Math.max(0L, received) * 100.0 / (double) total);
        return (int) Math.max(0L, Math.min(100L, pct));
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
            boolean running, boolean pauseRequested,
            long lastProgressAtMs, long nowMs) {
        if (!running || pauseRequested || lastProgressAtMs <= 0L) return false;
        return nowMs - lastProgressAtMs >= STALL_THRESHOLD_MS;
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
