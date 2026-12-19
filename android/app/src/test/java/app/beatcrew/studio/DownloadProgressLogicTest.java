package app.beatcrew.studio;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * Tests unitaires JVM de la logique pure de progression (lot
 * inf15) : pourcentage, monotonie anti-rebascule, watchdog anti-gel
 * et texte FR de la notification. Lancés par
 * {@code ./gradlew :app:testDebugUnitTest} (voir
 * docs/TELECHARGEMENTS-ARRIERE-PLAN-ANDROID.md, étape CI).
 */
public class DownloadProgressLogicTest {

    @Test
    public void percent_borneEtTotalInconnu() {
        assertEquals(2, DownloadProgressLogic.percent(20L, 1000L));
        assertEquals(0, DownloadProgressLogic.percent(0L, 1000L));
        assertEquals(100, DownloadProgressLogic.percent(1500L, 1000L));
        assertEquals(0, DownloadProgressLogic.percent(-5L, 1000L));
        // Total inconnu (décompression/installation) : indéterminé.
        assertEquals(-1, DownloadProgressLogic.percent(1000L, -1L));
        assertEquals(-1, DownloadProgressLogic.percent(1000L, 0L));
    }

    @Test
    public void clampReceived_neReculeJamaisPourLeMemeElement() {
        // Verdict terrain : VCSL 2 % puis rebascule à 0 %.
        assertEquals(120L, DownloadProgressLogic.clampReceived(
            "VCSL", 120L, 6000L, "VCSL", 0L, 6000L));
        assertEquals(200L, DownloadProgressLogic.clampReceived(
            "VCSL", 120L, 6000L, "VCSL", 200L, 6000L));
        // Nouvel élément : vraie valeur, pas de clamp hérité.
        assertEquals(0L, DownloadProgressLogic.clampReceived(
            "VCSL", 120L, 6000L, "Salamander", 0L, 700_000_000L));
        // Nouveau total (autre phase) : vraie valeur.
        assertEquals(0L, DownloadProgressLogic.clampReceived(
            "VCSL", 120L, 6000L, "VCSL", 0L, -1L));
        assertEquals(0L, DownloadProgressLogic.clampReceived(
            null, 0L, -1L, "VCSL", -3L, 6000L));
    }

    @Test
    public void reconcilePercentText_texteSuitLaBarre() {
        // Barre clampée à 2 %, détail JS reparti à 0 % : le texte
        // affiché suit la barre, la rebascule n'est plus visible.
        assertEquals("2 % · ensuite 1 élément",
            DownloadProgressLogic.reconcilePercentText("0 % · ensuite 1 élément", 2));
        assertEquals("Téléchargement · 50 % · fichier.flac",
            DownloadProgressLogic.reconcilePercentText(
                "Téléchargement · 0 % · fichier.flac", 50));
        // Hors téléchargement (indéterminé) : étape inchangée.
        assertEquals("Décompression — copie des fichiers · fichier 10/700",
            DownloadProgressLogic.reconcilePercentText(
                "Décompression — copie des fichiers · fichier 10/700", -1));
        // Pas de pourcentage dans le détail : rien à réconcilier.
        assertEquals("Coupure : reprise automatique",
            DownloadProgressLogic.reconcilePercentText(
                "Coupure : reprise automatique", 2));
        assertEquals(null, DownloadProgressLogic.reconcilePercentText(null, 2));
    }

    @Test
    public void isStalled_seuilPauseEtArret() {
        long start = 1_000_000L;
        long seuil = DownloadProgressLogic.STALL_THRESHOLD_MS;
        assertFalse(DownloadProgressLogic.isStalled(true, false, start, start + seuil - 1L));
        assertTrue(DownloadProgressLogic.isStalled(true, false, start, start + seuil));
        // Pause demandée : l'immobilité est voulue, pas un gel.
        assertFalse(DownloadProgressLogic.isStalled(true, true, start, start + seuil * 3L));
        // Service arrêté : rien à signaler.
        assertFalse(DownloadProgressLogic.isStalled(false, false, start, start + seuil * 3L));
        assertFalse(DownloadProgressLogic.isStalled(true, false, 0L, start + seuil * 3L));
    }

    @Test
    public void displayDetail_gelDitEnFrancaisSansPerdreLEtape() {
        long start = 1_000_000L;
        long now = start + 12 * 60_000L;
        assertEquals("Décompression — copie des fichiers · fichier 10/700",
            DownloadProgressLogic.displayDetail(
                "Décompression — copie des fichiers · fichier 10/700", false, start, now));
        String stalled = DownloadProgressLogic.displayDetail("2 %", true, start, now);
        assertTrue(stalled.contains("Sans progression depuis 12 min"));
        assertTrue(stalled.contains("reprise automatique"));
        assertTrue(stalled.contains("progression conservée"));
        assertTrue(stalled.endsWith("2 %"));
        assertEquals("Téléchargement automatique en arrière-plan",
            DownloadProgressLogic.displayDetail("", false, start, now));
        assertEquals(12L, DownloadProgressLogic.stalledMinutes(start, now));
        assertEquals(0L, DownloadProgressLogic.stalledMinutes(0L, now));
    }
}
