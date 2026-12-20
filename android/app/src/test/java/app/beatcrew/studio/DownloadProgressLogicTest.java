package app.beatcrew.studio;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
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
    public void percent_jamais100AvantLaFin() {
        // inf19 : arrondi 999/1000 = 99 %, pas 100 % avant la fin.
        assertEquals(99, DownloadProgressLogic.percent(999L, 1000L));
        assertEquals(99, DownloadProgressLogic.percent(995L, 1000L));
        assertEquals(100, DownloadProgressLogic.percent(1000L, 1000L));
    }

    @Test
    public void progressBaselineAfterWait_sortieAttenteWifiPasDeFauxGel() {
        long avant = 1_000_000L;
        long reprise = avant + 3 * 60 * 60_000L; // 3 h d'attente Wi-Fi
        assertEquals(reprise, DownloadProgressLogic.progressBaselineAfterWait(
            true, false, avant, reprise));
        // Pas de transition : base inchangée.
        assertEquals(avant, DownloadProgressLogic.progressBaselineAfterWait(
            false, false, avant, reprise));
        assertEquals(avant, DownloadProgressLogic.progressBaselineAfterWait(
            true, true, avant, reprise));
        assertEquals(avant, DownloadProgressLogic.progressBaselineAfterWait(
            false, true, avant, reprise));
        // Et le watchdog ne déclare pas de gel juste après la reprise.
        assertFalse(DownloadProgressLogic.isStalled(
            true, false, false, reprise, reprise + 60_000L));
    }

    @Test
    public void shouldStopUnappliedPause_serviceBorneSiJsGele() {
        long tap = 1_000_000L;
        long borne = DownloadProgressLogic.PAUSE_UNAPPLIED_STOP_MS;
        assertFalse(DownloadProgressLogic.shouldStopUnappliedPause(
            true, true, tap, tap + borne - 1L));
        assertTrue(DownloadProgressLogic.shouldStopUnappliedPause(
            true, true, tap, tap + borne));
        // Pause levée/appliquée ou service arrêté : rien à borner.
        assertFalse(DownloadProgressLogic.shouldStopUnappliedPause(
            true, false, tap, tap + borne * 3L));
        assertFalse(DownloadProgressLogic.shouldStopUnappliedPause(
            false, true, tap, tap + borne * 3L));
        assertFalse(DownloadProgressLogic.shouldStopUnappliedPause(
            true, true, 0L, tap + borne * 3L));
    }

    @Test
    public void startDecision_doubleStartPuisStopPasDeResurrection() {
        // inf20 : START 1 et 2 dispatchés, stop JS annule jusqu'à 2.
        // Le premier traité promeut puis s'arrête (1), le second
        // aussi — aucun ne ressuscite un orphelin.
        assertEquals(1, DownloadProgressLogic.startDecision(1L, 2L, 0L));
        assertEquals(1, DownloadProgressLogic.startDecision(2L, 2L, 0L));
        // Reprise après stop : époque 3 > annulée, on procède.
        assertEquals(0, DownloadProgressLogic.startDecision(3L, 2L, 2L));
        // START périmé livré après un plus récent déjà traité :
        // re-promotion seule, on n'arrête pas le service vivant.
        assertEquals(2, DownloadProgressLogic.startDecision(2L, 2L, 3L));
        // Ancien pont sans époque : compatibilité, on procède.
        assertEquals(0, DownloadProgressLogic.startDecision(0L, 5L, 5L));
        // Aucun stop : on procède.
        assertEquals(0, DownloadProgressLogic.startDecision(1L, 0L, 0L));
    }

    @Test
    public void isDownloadEpochCancelled_annulationEnFilePasRessuscitee() {
        // inf22 : download 1 en file derrière une inférence, Annuler,
        // puis reprise download 2 — le 1 reste annulé, le 2 procède.
        assertTrue(DownloadProgressLogic.isDownloadEpochCancelled(1L, 1L));
        assertFalse(DownloadProgressLogic.isDownloadEpochCancelled(2L, 1L));
        assertFalse(DownloadProgressLogic.isDownloadEpochCancelled(1L, 0L));
        assertFalse(DownloadProgressLogic.isDownloadEpochCancelled(0L, 5L));
    }

    @Test
    public void parseContentRange_repriseProuveeOuRefusee() {
        // inf20 : le téléchargeur natif GGUF ne croit plus un 206
        // sans preuve de début/total.
        assertArrayEquals(new long[] {40L, 99L, 100L},
            DownloadProgressLogic.parseContentRange("bytes 40-99/100"));
        assertArrayEquals(new long[] {40L, 99L, -1L},
            DownloadProgressLogic.parseContentRange("bytes 40-99/*"));
        assertNull(DownloadProgressLogic.parseContentRange(null));
        assertNull(DownloadProgressLogic.parseContentRange(""));
        assertNull(DownloadProgressLogic.parseContentRange("bytes 99-40/100"));
        // inf21 : fin au-delà du total annoncé = preuve invalide.
        assertNull(DownloadProgressLogic.parseContentRange("bytes 40-100/100"));
        assertNull(DownloadProgressLogic.parseContentRange("bytes 0-100/100"));
        assertNull(DownloadProgressLogic.parseContentRange("octets 40-99/100"));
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
        assertFalse(DownloadProgressLogic.isStalled(true, false, false, start, start + seuil - 1L));
        assertTrue(DownloadProgressLogic.isStalled(true, false, false, start, start + seuil));
        // Pause demandée : l'immobilité est voulue, pas un gel.
        assertFalse(DownloadProgressLogic.isStalled(true, true, false, start, start + seuil * 3L));
        // Attente Wi-Fi (inf18) : immobilité voulue, pas un gel.
        assertFalse(DownloadProgressLogic.isStalled(true, false, true, start, start + seuil * 3L));
        // Service arrêté : rien à signaler.
        assertFalse(DownloadProgressLogic.isStalled(false, false, false, start, start + seuil * 3L));
        assertFalse(DownloadProgressLogic.isStalled(true, false, false, 0L, start + seuil * 3L));
    }

    @Test
    public void isProgressChange_brutSousPlancherCompte() {
        // Reprise sous le plancher monotone : affichage figé à
        // 120/6000 mais brut qui avance = progression réelle.
        assertTrue(DownloadProgressLogic.isProgressChange(
            "VCSL", "VCSL", "2 %", "2 %", 120L, 120L, 30L, 60L, 6000L, 6000L));
        // Update identique répété : pas de progression, gel visible.
        assertFalse(DownloadProgressLogic.isProgressChange(
            "VCSL", "VCSL", "2 %", "2 %", 120L, 120L, 60L, 60L, 6000L, 6000L));
        // Étape qui change (décompression x/y) : progression.
        assertTrue(DownloadProgressLogic.isProgressChange(
            "VCSL", "VCSL", "fichier 1/700", "fichier 2/700",
            6000L, 6000L, 6000L, 6000L, -1L, -1L));
    }

    @Test
    public void isMeaningfulProgress_goutteAGoutteNeRearmePasLeWatchdog() {
        // inf21 : +100 octets même étape = pas un progrès, le gel
        // finit par se dire au lieu d'être masqué des heures.
        assertFalse(DownloadProgressLogic.isMeaningfulProgress(
            "VCSL", "VCSL", "2 %", "2 %",
            1_000_000L, 1_000_100L, 1_000_000L, 1_000_100L, 6_000_000L, 6_000_000L));
        // Accumulation depuis la base : transfert lent mais réel.
        assertTrue(DownloadProgressLogic.isMeaningfulProgress(
            "VCSL", "VCSL", "2 %", "2 %",
            1_000_000L, 1_000_000L + 65_536L,
            1_000_000L, 1_000_000L + 65_536L, 6_000_000L, 6_000_000L));
        // Étape qui change (décompression x/y) : progrès.
        assertTrue(DownloadProgressLogic.isMeaningfulProgress(
            "VCSL", "VCSL", "fichier 1/700", "fichier 2/700",
            6_000_000L, 6_000_000L, 6_000_000L, 6_000_000L, -1L, -1L));
        // Reprise repartie plus bas (Range ignoré) : activité réelle.
        assertTrue(DownloadProgressLogic.isMeaningfulProgress(
            "VCSL", "VCSL", "2 %", "2 %",
            1_000_000L, 0L, 1_000_000L, 0L, 6_000_000L, 6_000_000L));
    }

    @Test
    public void notifyDelayMs_trailingPasPerdu() {
        assertEquals(0L, DownloadProgressLogic.notifyDelayMs(0L, 1000L, 750L));
        assertEquals(650L, DownloadProgressLogic.notifyDelayMs(1000L, 1100L, 750L));
        assertEquals(0L, DownloadProgressLogic.notifyDelayMs(1000L, 1750L, 750L));
        assertEquals(0L, DownloadProgressLogic.notifyDelayMs(1000L, 5000L, 750L));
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
