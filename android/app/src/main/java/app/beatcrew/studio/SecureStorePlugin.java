package app.beatcrew.studio;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Secrets of the app (the user's Anthropic and AI Gateway API keys) encrypted with a key that
 * never leaves the Android Keystore (in the phone's secure hardware when it
 * has one): AES-256-GCM. Only the ciphertext is stored, in the app's private
 * preferences, which backups and device transfers leave out.
 */
@CapacitorPlugin(name = "SecureStore")
public class SecureStorePlugin extends Plugin {

    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String ALIAS = "beatcrew.secrets";
    private static final String PREFS = "beatcrew.secure";
    // Allowlist stricte, miroir d'electron/app/guards.cjs : clés Claude, AI
    // Gateway et fournisseurs gratuits branchés (coffre unifié). Aucun nom libre.
    private static final java.util.Set<String> ALLOWED_NAMES =
        new java.util.HashSet<>(java.util.Arrays.asList(
            "anthropic-api-key",
            "ai-gateway-api-key",
            "free-provider-groq",
            "free-provider-openrouter-free",
            "free-provider-gemini",
            "free-provider-cloudflare",
            // refresh token Spotify personnel (PKCE, jamais exporté)
            "spotify-refresh-token"));

    private boolean allowed(String name) {
        return name != null && ALLOWED_NAMES.contains(name);
    }

    private SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE);
        ks.load(null);
        KeyStore.Entry entry = ks.getEntry(ALIAS, null);
        if (entry instanceof KeyStore.SecretKeyEntry) {
            return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
        }
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        gen.init(
            new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return gen.generateKey();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void available(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            key();
            ret.put("value", true);
        } catch (Exception e) {
            ret.put("value", false);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void get(PluginCall call) {
        String name = call.getString("name");
        if (!allowed(name)) {
            call.reject("secret name not allowed");
            return;
        }
        JSObject ret = new JSObject();
        String stored = prefs().getString(name, null);
        if (stored == null) {
            ret.put("value", JSObject.NULL);
            call.resolve(ret);
            return;
        }
        try {
            // [iv length][iv][ciphertext + tag]
            byte[] all = Base64.decode(stored, Base64.NO_WRAP);
            int ivLen = all[0];
            byte[] iv = Arrays.copyOfRange(all, 1, 1 + ivLen);
            byte[] data = Arrays.copyOfRange(all, 1 + ivLen, all.length);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, iv));
            ret.put("value", new String(c.doFinal(data), StandardCharsets.UTF_8));
        } catch (Exception e) {
            // the key was reset (new phone, cleared credentials): the secret is gone, ask again
            ret.put("value", JSObject.NULL);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String name = call.getString("name");
        String value = call.getString("value", "");
        if (!allowed(name) || (value != null && value.length() > 1024)) {
            call.reject("secret name or value not allowed");
            return;
        }
        JSObject ret = new JSObject();
        try {
            boolean committed;
            if (value == null || value.isEmpty()) {
                // commit() synchrone : l'effacement est durable avant le
                // readback de vérification côté renderer (apply() serait
                // seulement en mémoire et pourrait ressusciter au crash).
                committed = prefs().edit().remove(name).commit();
            } else {
                Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                c.init(Cipher.ENCRYPT_MODE, key());
                byte[] iv = c.getIV();
                byte[] data = c.doFinal(value.getBytes(StandardCharsets.UTF_8));
                byte[] all = new byte[1 + iv.length + data.length];
                all[0] = (byte) iv.length;
                System.arraycopy(iv, 0, all, 1, iv.length);
                System.arraycopy(data, 0, all, 1 + iv.length, data.length);
                committed = prefs().edit().putString(name, Base64.encodeToString(all, Base64.NO_WRAP)).commit();
            }
            ret.put("value", committed);
        } catch (Exception e) {
            ret.put("value", false);
        }
        call.resolve(ret);
    }
}
