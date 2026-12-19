package app.beatcrew.studio;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // the API key, encrypted by the Android Keystore
        registerPlugin(SecureStorePlugin.class);
        // deep links beatcrew:// (retour OAuth Spotify) + navigateur système
        registerPlugin(AppLinksPlugin.class);
        // pont natif llama.cpp (Qwen3.5-4B GGUF) : préparé, actif
        // seulement si la lib native est compilée dans l'APK
        registerPlugin(NativeLlmPlugin.class);
        // service de premier plan dataSync des téléchargements
        // packs/modèles (arrière-plan profond, notification de
        // progression) : Java framework seul, aucun NDK requis
        registerPlugin(DownloadForegroundPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
