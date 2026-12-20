package app.beatcrew.studio;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import org.json.JSONObject;

/**
 * Pont natif llama.cpp — palier Qwen3.5-4B Q4_K_M GGUF (3,03 Go).
 *
 * PRÉPARÉ, pas actif par défaut : la bibliothèque native
 * (libbeatcrew_llm.so, voir src/main/cpp) n'est compilée que si le
 * build Gradle reçoit -PbeatcrewNativeLlm=true (NDK requis). Sans
 * elle, state() dit nativeCompiled=false et le JS retombe sur les
 * paliers ONNX — aucun état « actif » mensonger, aucun téléchargement
 * de 3 Go pour un moteur absent.
 *
 * Stockage app-private (filesDir/localai-models), jamais OPFS ni
 * stockage partagé. Téléchargement reprenable (Range sur le .part),
 * taille exacte + sha256 vérifiés avant renommage : un fichier
 * partiel n'est jamais marqué prêt. Allowlist stricte : un seul
 * artefact épinglé, miroir de src/localai/manifest.ts.
 */
@CapacitorPlugin(name = "NativeLlm")
public class NativeLlmPlugin extends Plugin {

    private static final String FILE_NAME = "Qwen3.5-4B-Q4_K_M.gguf";
    private static final long SIZE_BYTES = 3032091584L;
    private static final String SHA256 =
        "217002fa8008ef4fc6d548353a3aebef055a96e6ff8e0e2c0953ef8254a89c14";
    private static final String URL_PINNED =
        "https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF/resolve/"
            + "8d43d974efc48399cb58957ad49c8b26bf5a109c/Qwen3.5-4B-Q4_K_M.gguf";

    private static final boolean NATIVE_COMPILED = loadNative();

    private static boolean loadNative() {
        try {
            System.loadLibrary("beatcrew_llm");
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    /** Époques de téléchargement (inf22, voir DownloadProgressLogic). */
    private final AtomicLong downloadEpoch = new AtomicLong(0L);
    private final AtomicLong cancelledDownloadEpoch = new AtomicLong(0L);
    private static final int HTTP_RANGE_NOT_SATISFIABLE = 416;

    private File modelDir() {
        File dir = new File(getContext().getFilesDir(), "localai-models");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private File modelFile() {
        return new File(modelDir(), FILE_NAME);
    }

    private boolean allowed(PluginCall call) {
        return FILE_NAME.equals(call.getString("fileName"));
    }

    @PluginMethod
    public void state(PluginCall call) {
        JSObject ret = new JSObject();
        File file = modelFile();
        File part = new File(modelDir(), FILE_NAME + ".part");
        boolean ready = file.isFile() && file.length() == SIZE_BYTES;
        ret.put("nativeCompiled", NATIVE_COMPILED);
        ret.put("modelReady", ready);
        ret.put("bytesOnDevice", ready ? file.length()
            : (part.isFile() ? Math.min(part.length(), SIZE_BYTES) : 0));
        ret.put("reason", !NATIVE_COMPILED
            ? "Bibliothèque llama.cpp non compilée dans cet APK (build -PbeatcrewNativeLlm=true requis)."
            : ready
                ? "Modèle GGUF complet en stockage app-private, moteur natif compilé."
                : "Moteur natif compilé, modèle GGUF pas encore téléchargé (automatique, Wi-Fi, reprenable).");
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        // Annule le téléchargement en cours ET celui encore en file
        // sur l'exécuteur (inf22) ; une reprise ultérieure porte
        // une époque supérieure et n'est pas affectée.
        cancelledDownloadEpoch.set(downloadEpoch.get());
        call.resolve();
    }

    private boolean isCancelled(long epoch) {
        return DownloadProgressLogic.isDownloadEpochCancelled(
            epoch, cancelledDownloadEpoch.get());
    }

    @PluginMethod
    public void download(PluginCall call) {
        if (!NATIVE_COMPILED) {
            call.reject("Pont natif non compilé dans cet APK : téléchargement GGUF refusé, paliers ONNX utilisés.");
            return;
        }
        if (!allowed(call) || !URL_PINNED.equals(call.getString("url"))
                || !SHA256.equals(call.getString("sha256"))) {
            call.reject("Artefact GGUF hors allowlist épinglée : refusé.");
            return;
        }
        long epoch = downloadEpoch.incrementAndGet();
        executor.execute(() -> {
            try {
                long bytes = downloadResumable(epoch);
                JSObject ret = new JSObject();
                ret.put("bytes", bytes);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Téléchargement GGUF interrompu (reprise au prochain lancement) : " + e.getMessage());
            }
        });
    }

    /** Reprise par Range sur le .part ; aucun blocage sur un quota
     *  estimé : seul un vrai refus disque/réseau arrête, et il est dit. */
    private long downloadResumable(long epoch) throws Exception {
        // Annulé pendant l'attente en file (inf22) : ne pas ouvrir
        // la moindre connexion pour un téléchargement annulé.
        if (isCancelled(epoch)) throw new IllegalStateException("annulé");
        File file = modelFile();
        if (file.isFile() && file.length() == SIZE_BYTES) return SIZE_BYTES;
        File part = new File(modelDir(), FILE_NAME + ".part");
        long have = part.isFile() ? part.length() : 0;
        if (have > SIZE_BYTES) {
            part.delete();
            have = 0;
        }
        // Passages bornés (inf20/inf21) : reprise 206 non prouvée
        // (Content-Range absent/décalé) = repart de zéro proprement
        // dans le même appel, jamais d'append sur parole. Fenêtre
        // 206 partielle prouvée = poursuivie dans le même appel
        // (avant, chaque fenêtre coûtait une tentative de la file
        // automatique, 3 Go en fenêtres de 10 Mio n'aboutissaient
        // jamais). Sans aucun progrès, on s'arrête : pas de boucle.
        int unprovenRestarts = 0;
        for (int restart = 0; have < SIZE_BYTES && restart < 64; restart++) {
            if (isCancelled(epoch)) throw new IllegalStateException("annulé");
            long haveAtStart = have;
            HttpURLConnection conn = (HttpURLConnection) new URL(URL_PINNED).openConnection();
            conn.setConnectTimeout(30_000);
            conn.setReadTimeout(60_000);
            if (have > 0) conn.setRequestProperty("Range", "bytes=" + have + "-");
            int code = conn.getResponseCode();
            boolean append = have > 0 && code == HttpURLConnection.HTTP_PARTIAL;
            // Plafond d'écriture prouvé (inf23) : fin de la fenêtre
            // 206, pas seulement la taille épinglée — un corps plus
            // long que sa fenêtre remplissait le .part d'octets non
            // prouvés, puis le sha256 jetait tout le fichier.
            long windowLimit = SIZE_BYTES;
            if (append) {
                long[] range = DownloadProgressLogic.parseContentRange(
                    conn.getHeaderField("Content-Range"));
                if (range == null || range[0] != have
                        || (range[2] > 0 && range[2] != SIZE_BYTES)
                        || range[1] >= SIZE_BYTES) {
                    conn.disconnect();
                    have = 0;
                    // Reprise non prouvée répétée : bornée comme
                    // avant (inf20), pas 64 requêtes en boucle.
                    if (++unprovenRestarts > 2) break;
                    continue;
                }
                windowLimit = Math.min(SIZE_BYTES, range[1] + 1L);
            }
            if (code == HTTP_RANGE_NOT_SATISFIABLE && have > 0 && have < SIZE_BYTES) {
                // 416 avec partiel plus petit que la taille épinglée
                // (inf22) : le partiel ne correspond plus à la
                // source, le garder bloquait chaque tentative sur
                // le même HTTP 416 pour toujours. Jeté, reprise
                // propre bornée comme une reprise non prouvée.
                conn.disconnect();
                part.delete();
                have = 0;
                if (++unprovenRestarts > 2) break;
                continue;
            }
            if (code != HttpURLConnection.HTTP_OK && !append) {
                conn.disconnect();
                throw new IllegalStateException("HTTP " + code);
            }
            if (!append) have = 0;
            long received = have;
            long lastNotify = received;
            long lastNotifyAtMs = System.currentTimeMillis();
            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(part, append)) {
                byte[] buf = new byte[1 << 20];
                int n;
                while ((n = in.read(buf)) > 0) {
                    if (isCancelled(epoch)) throw new IllegalStateException("annulé");
                    // Excédent au-delà de la taille épinglée (inf21) :
                    // tronqué, jamais écrit — un partiel
                    // surdimensionné était jeté en entier à la
                    // reprise suivante. Le sha256 tranche ensuite.
                    int keep = (int) Math.min((long) n, windowLimit - received);
                    if (keep > 0) {
                        out.write(buf, 0, keep);
                        received += keep;
                    }
                    if (received >= windowLimit) break;
                    // Progrès borné en temps aussi (inf21) : sur
                    // liaison lente, 8 Mio sans événement dépassait
                    // la garde anti-gel JS (4 min) qui tuait un
                    // transfert réel en boucle.
                    long nowMs = System.currentTimeMillis();
                    if (received - lastNotify > (8 << 20)
                            || nowMs - lastNotifyAtMs > 10_000L) {
                        lastNotify = received;
                        lastNotifyAtMs = nowMs;
                        JSObject progress = new JSObject();
                        progress.put("received", received);
                        progress.put("total", SIZE_BYTES);
                        notifyListeners("downloadProgress", progress);
                    }
                }
                // Durabilité (inf21) : sans fsync, une coupure après
                // le renommage laissait un fichier de la bonne
                // taille au contenu non commise, marqué prêt sur sa
                // seule longueur.
                out.flush();
                out.getFD().sync();
            } finally {
                conn.disconnect();
            }
            have = received;
            if (received != SIZE_BYTES && received <= haveAtStart) {
                throw new IllegalStateException(received + " octets reçus, " + SIZE_BYTES + " attendus");
            }
            // Fenêtre partielle avec progrès : la boucle reprend
            // en Range depuis have, dans le même appel.
        }
        if (!part.isFile() || part.length() != SIZE_BYTES) {
            throw new IllegalStateException(
                "reprise non prouvée par la source : partiel gardé, reprise au prochain lancement");
        }
        // Annulation pendant la vérification (inf20) : hacher 3 Go
        // puis renommer malgré l'annulation commettait le modèle.
        if (isCancelled(epoch)) throw new IllegalStateException("annulé");
        if (!SHA256.equals(sha256Hex(part, epoch))) {
            part.delete();
            throw new IllegalStateException("sha256 différent du manifest épinglé : fichier jeté, rien n'est marqué prêt");
        }
        if (isCancelled(epoch)) throw new IllegalStateException("annulé");
        if (file.exists()) file.delete();
        if (!part.renameTo(file)) throw new IllegalStateException("renommage du modèle impossible");
        return SIZE_BYTES;
    }

    private String sha256Hex(File file, long epoch) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[1 << 20];
            int n;
            while ((n = in.read(buf)) > 0) {
                if (isCancelled(epoch)) throw new IllegalStateException("annulé");
                digest.update(buf, 0, n);
            }
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : digest.digest()) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    @PluginMethod
    public void generate(PluginCall call) {
        if (!NATIVE_COMPILED) {
            call.reject("Pont natif non compilé dans cet APK.");
            return;
        }
        if (!allowed(call)) {
            call.reject("Modèle hors allowlist épinglée : refusé.");
            return;
        }
        File file = modelFile();
        if (!file.isFile() || file.length() != SIZE_BYTES) {
            call.reject("Modèle GGUF absent ou incomplet sur l'appareil.");
            return;
        }
        JSArray messages = call.getArray("messages");
        int maxTokens = Math.max(8, Math.min(256, call.getInt("maxNewTokens", 160)));
        float temperature = (float) Math.max(0.0, Math.min(1.0, call.getDouble("temperature", 0.3)));
        executor.execute(() -> {
            try {
                int count = messages == null ? 0 : messages.length();
                String[] roles = new String[count];
                String[] contents = new String[count];
                for (int i = 0; i < count; i++) {
                    JSONObject m = messages.getJSONObject(i);
                    roles[i] = m.optString("role", "user");
                    contents[i] = m.optString("content", "");
                }
                long started = System.currentTimeMillis();
                String text = nativeGenerate(file.getAbsolutePath(), roles, contents, maxTokens, temperature);
                if (text == null || text.trim().isEmpty()) {
                    call.reject("Inférence native sans texte utilisable : " + nativeLastError());
                    return;
                }
                JSObject ret = new JSObject();
                ret.put("text", text.trim());
                ret.put("loadMs", nativeLastLoadMs());
                ret.put("totalMs", System.currentTimeMillis() - started);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Inférence native en échec : " + e.getMessage());
            }
        });
    }

    private native String nativeGenerate(String path, String[] roles, String[] contents,
                                         int maxTokens, float temperature);
    private native String nativeLastError();
    private native long nativeLastLoadMs();
}
