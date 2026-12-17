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
import java.util.concurrent.atomic.AtomicBoolean;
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
    private final AtomicBoolean downloadCancelled = new AtomicBoolean(false);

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
        ret.put("bytesOnDevice", ready ? file.length() : (part.isFile() ? part.length() : 0));
        ret.put("reason", !NATIVE_COMPILED
            ? "Bibliothèque llama.cpp non compilée dans cet APK (build -PbeatcrewNativeLlm=true requis)."
            : ready
                ? "Modèle GGUF complet en stockage app-private, moteur natif compilé."
                : "Moteur natif compilé, modèle GGUF pas encore téléchargé (automatique, Wi-Fi, reprenable).");
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        downloadCancelled.set(true);
        call.resolve();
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
        downloadCancelled.set(false);
        executor.execute(() -> {
            try {
                long bytes = downloadResumable();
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
    private long downloadResumable() throws Exception {
        File file = modelFile();
        if (file.isFile() && file.length() == SIZE_BYTES) return SIZE_BYTES;
        File part = new File(modelDir(), FILE_NAME + ".part");
        long have = part.isFile() ? part.length() : 0;
        if (have > SIZE_BYTES) {
            part.delete();
            have = 0;
        }
        if (have < SIZE_BYTES) {
            HttpURLConnection conn = (HttpURLConnection) new URL(URL_PINNED).openConnection();
            conn.setConnectTimeout(30_000);
            conn.setReadTimeout(60_000);
            if (have > 0) conn.setRequestProperty("Range", "bytes=" + have + "-");
            int code = conn.getResponseCode();
            boolean append = have > 0 && code == HttpURLConnection.HTTP_PARTIAL;
            if (code != HttpURLConnection.HTTP_OK && !append) {
                throw new IllegalStateException("HTTP " + code);
            }
            if (!append) have = 0;
            long received = have;
            long lastNotify = 0;
            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(part, append)) {
                byte[] buf = new byte[1 << 20];
                int n;
                while ((n = in.read(buf)) > 0) {
                    if (downloadCancelled.get()) throw new IllegalStateException("annulé");
                    out.write(buf, 0, n);
                    received += n;
                    if (received - lastNotify > (8 << 20)) {
                        lastNotify = received;
                        JSObject progress = new JSObject();
                        progress.put("received", received);
                        progress.put("total", SIZE_BYTES);
                        notifyListeners("downloadProgress", progress);
                    }
                }
            } finally {
                conn.disconnect();
            }
            if (received != SIZE_BYTES) {
                throw new IllegalStateException(received + " octets reçus, " + SIZE_BYTES + " attendus");
            }
        }
        if (!SHA256.equals(sha256Hex(part))) {
            part.delete();
            throw new IllegalStateException("sha256 différent du manifest épinglé : fichier jeté, rien n'est marqué prêt");
        }
        if (file.exists()) file.delete();
        if (!part.renameTo(file)) throw new IllegalStateException("renommage du modèle impossible");
        return SIZE_BYTES;
    }

    private static String sha256Hex(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[1 << 20];
            int n;
            while ((n = in.read(buf)) > 0) digest.update(buf, 0, n);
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
