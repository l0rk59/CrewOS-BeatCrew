package app.beatcrew.studio;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Deep links entrants (beatcrew://, retour OAuth Spotify) et ouverture du
 * navigateur système. Avant : le manifest déclarait le schéma mais le
 * renderer Android ne recevait jamais l'URL (onNativeDeepLink ne lisait que
 * le pont Electron) et window.open risquait de naviguer la WebView.
 * Validation stricte ici ET revalidation côté renderer : seul
 * beatcrew://<action connue> entre, seules les pages d'autorisation
 * Spotify (https, hôte épinglé) sortent vers le navigateur.
 */
@CapacitorPlugin(name = "AppLinks")
public class AppLinksPlugin extends Plugin {

    private static final java.util.Set<String> ACTIONS =
        new java.util.HashSet<>(java.util.Arrays.asList(
            "open-crewos", "open-project", "open-studio", "brief", "control", "spotify-callback"));

    private static String allowedDeepLink(Uri uri) {
        if (uri == null || !"beatcrew".equals(uri.getScheme())) return null;
        String action = uri.getHost();
        if (action == null || !ACTIONS.contains(action)) return null;
        String url = uri.toString();
        return url.length() <= 4096 ? url : null;
    }

    private void deliver(Intent intent) {
        if (intent == null) return;
        String url = allowedDeepLink(intent.getData());
        if (url == null) return;
        JSObject data = new JSObject();
        data.put("url", url);
        // retainUntilConsumed : retour OAuth à froid, le renderer s'abonne après.
        notifyListeners("deepLink", data, true);
    }

    @Override
    public void load() {
        deliver(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        deliver(intent);
    }

    /** Ouvre le navigateur système (autorisation Spotify), hôtes épinglés. */
    @PluginMethod
    public void openExternal(PluginCall call) {
        String raw = call.getString("url", "");
        Uri uri;
        try {
            uri = Uri.parse(raw == null ? "" : raw);
        } catch (Exception e) {
            call.reject("url invalide");
            return;
        }
        String host = uri.getHost();
        boolean allowed = "https".equals(uri.getScheme())
            && ("accounts.spotify.com".equals(host) || "open.spotify.com".equals(host)
                || "console.anthropic.com".equals(host));
        if (!allowed) {
            call.reject("hôte externe non autorisé");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("aucun navigateur disponible");
        }
    }
}
