/** Mise à jour automatique (point 8) : vérification quotidienne au
 * démarrage, proposition en un geste, SHA-256 vérifié avant installation.
 * Sans release publiée, elle ne montre rien (le dit seulement en réglages). */
import { useEffect, useState } from 'react';
import { errorFr } from '../core/util';
import { APP_VERSION, openExternal } from '../platform';
import {
  checkForUpdate, detectUpdatePlatform, shouldAutoCheckUpdate, verifyArtifact,
  type UpdateCheck,
} from '../platform/update';
import { Btn } from '../ui/Chip';
import { Icon } from '../ui/Icon';

const DISMISS_KEY = 'crewos-beatcrew:update-dismissed-version';

export function UpdateBanner() {
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!shouldAutoCheckUpdate() || APP_VERSION === 'dev') return;
    let alive = true;
    void checkForUpdate({ currentVersion: APP_VERSION }).then((result) => {
      if (!alive || result.status !== 'update-available' || !result.artifact) return;
      // « Plus tard » mémorisé PAR VERSION (ux3) : la même version ne
      // re-harcèle pas à chaque ouverture, une plus récente réaffiche.
      let seen = '';
      try { seen = localStorage.getItem(DISMISS_KEY) ?? ''; } catch { /* session seulement */ }
      if (seen !== result.manifest?.version) setCheck(result);
    }).catch(() => { /* vérification auto muette : aucun bandeau, réessai demain */ });
    return () => { alive = false; };
  }, []);

  if (!check?.artifact || dismissed) return null;
  const artifact = check.artifact;

  const install = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const native = window.beatcrewNative;
      if (native?.downloadAndInstallUpdate) {
        const result = await native.downloadAndInstallUpdate(
          artifact.url, artifact.sha256, artifact.size, artifact.fileName,
        );
        // Erreur du pont natif (Electron/Android) : jamais brute en
        // anglais dans l'UI, errorFr traduit ou généralise (inf14).
        setMsg(result.ok ? (result.message ?? 'Installateur lancé.') : `Mise à jour refusée : ${errorFr(result.error ?? 'erreur inconnue')}`);
        if (result.ok) setDone(true);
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
        setDone(true);
        return;
      }
      openExternal(artifact.url);
      setMsg('Téléchargement ouvert dans le navigateur (vérifie le SHA-256 du manifeste avant d’installer).');
      setDone(true);
    } catch (e) {
      setMsg(`Mise à jour impossible : ${errorFr(e)}`);
    } finally { setBusy(false); }
  };

  return (
    <div role="region" aria-label="Mise à jour" className="unified-update-banner" style={{
      display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', padding: '10px 14px',
      background: 'var(--panel, #171a21)', borderBottom: '1px solid var(--line, #2a2f3a)',
    }}>
      <Icon name="upload" size={18} />
      {/* inf23 : annonce du résultat (msg), pas des boutons avec. */}
      <span role="status" style={{ flex: '1 1 220px', minWidth: 0 }}>
        {msg || `${check.message}${check.manifest?.notes ? ` ${check.manifest.notes}` : ''}`}
      </span>
      {!done && (
        <Btn cls="small primary" disabled={busy} onClick={() => void install()}>
          {busy ? 'Mise à jour en cours…' : 'Mettre à jour'}
        </Btn>
      )}
      <Btn cls="small ghost" disabled={busy} onClick={() => {
        // « Fermer » après installation ne doit pas enterrer la version
        // (lot fiab3) : si l'installateur n'a pas été confirmé, la
        // proposition doit revenir à la prochaine ouverture. Seul
        // « Plus tard » mémorise le report.
        if (!done) {
          try { localStorage.setItem(DISMISS_KEY, check.manifest?.version ?? ''); } catch { /* session seulement */ }
        }
        setDismissed(true);
        requestAnimationFrame(() => {
          if (!document.activeElement || document.activeElement === document.body) {
            document.getElementById('unified-main')?.focus({ preventScroll: true });
          }
        });
      }}>{done ? 'Fermer' : 'Plus tard'}</Btn>
    </div>
  );
}
