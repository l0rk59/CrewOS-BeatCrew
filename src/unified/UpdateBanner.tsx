/** Mise à jour automatique (point 8) : vérification quotidienne au
 * démarrage, proposition en un geste, SHA-256 vérifié avant installation.
 * Sans release publiée, elle ne montre rien (le dit seulement en réglages). */
import { useEffect, useState } from 'react';
import { APP_VERSION, openExternal } from '../platform';
import {
  checkForUpdate, detectUpdatePlatform, shouldAutoCheckUpdate, verifyArtifact,
  type UpdateCheck,
} from '../platform/update';

export function UpdateBanner() {
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!shouldAutoCheckUpdate() || APP_VERSION === 'dev') return;
    let alive = true;
    void checkForUpdate({ currentVersion: APP_VERSION }).then((result) => {
      if (alive && result.status === 'update-available' && result.artifact) setCheck(result);
    });
    return () => { alive = false; };
  }, []);

  if (!check?.artifact || dismissed) return null;
  const artifact = check.artifact;

  const install = async () => {
    setBusy(true);
    try {
      const native = window.beatcrewNative;
      if (native?.downloadAndInstallUpdate) {
        const result = await native.downloadAndInstallUpdate(
          artifact.url, artifact.sha256, artifact.size, artifact.fileName,
        );
        setMsg(result.ok ? (result.message ?? 'Installateur lancé.') : `Mise à jour refusée : ${result.error ?? 'erreur inconnue'}`);
        return;
      }
      if (detectUpdatePlatform() === 'android') {
        // Android : télécharger, vérifier le SHA-256 ici, puis ouvrir le
        // fichier — l'installation reste confirmée par Android (pas de
        // permission d'installation silencieuse, honnête et conforme Play).
        setMsg('Téléchargement de la mise à jour…');
        const res = await fetch(artifact.url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        const verdict = verifyArtifact(bytes, artifact);
        if (!verdict.ok) { setMsg(`Mise à jour refusée : ${verdict.reason}.`); return; }
        const { saveFile } = await import('../platform');
        await saveFile(artifact.fileName, bytes, 'application/vnd.android.package-archive');
        setMsg('APK de mise à jour vérifié (SHA-256) et enregistré : ouvre-le pour installer (Android demandera confirmation).');
        return;
      }
      openExternal(artifact.url);
      setMsg('Téléchargement ouvert dans le navigateur (vérifie le SHA-256 du manifeste avant d’installer).');
    } catch (e) {
      setMsg(`Mise à jour impossible : ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(false); }
  };

  return (
    <div role="status" style={{
      display: 'flex', gap: 12, alignItems: 'center', padding: '10px 14px',
      background: 'var(--panel, #171a21)', borderBottom: '1px solid var(--line, #2a2f3a)',
    }}>
      <span aria-hidden="true">⬆️</span>
      <span style={{ flex: 1 }}>
        {msg || `${check.message}${check.manifest?.notes ? ` ${check.manifest.notes}` : ''}`}
      </span>
      <button type="button" className="btn small primary" disabled={busy} onClick={() => void install()}>
        Mettre à jour
      </button>
      <button type="button" className="btn small ghost" onClick={() => setDismissed(true)}>Plus tard</button>
    </div>
  );
}
