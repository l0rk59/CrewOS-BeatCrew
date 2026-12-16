// Panneau packs de contenu : la crew propose, Lorenzo valide en
// 1 tap. Taille, licence et provenance affichées avant tout
// téléchargement ; progression réelle ; ce qui n'est pas jouable
// aujourd'hui le dit au lieu de se vendre.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { CONTENT_PACKS, TIER_LABELS, loadInstalledPacks, type ContentPack } from './catalog';
import { downloadAndInstallPack, storageEstimate, type PackProgress } from './download';

function fmt(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2).replace('.', ',')} Go`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(0)} Mo`;
  return `${Math.max(1, Math.round(bytes / 1e3))} ko`;
}

export function PacksPanel() {
  const [installed, setInstalled] = useState(loadInstalledPacks);
  const [progress, setProgress] = useState<Record<string, PackProgress>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const toast = (text: string, kind?: 'info' | 'error') => useStore.getState().toast(text, kind);

  useEffect(() => {
    void storageEstimate().then(setStorage);
  }, [installed]);

  const install = async (pack: ContentPack) => {
    setBusyId(pack.id);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const r = await downloadAndInstallPack(
        pack,
        (p) => setProgress((prev) => ({ ...prev, [pack.id]: p })),
        ctrl.signal,
      );
      setInstalled(loadInstalledPacks());
      toast(
        `${pack.name} installé : ${r.presets} instruments, les agents s’en servent dès le prochain morceau${r.stored ? '' : ' (session seulement : l’appareil n’a pas pu garder le fichier)'}.`,
      );
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === 'AbortError';
      toast(
        aborted
          ? `Téléchargement de ${pack.name} annulé. Rien n’a été installé.`
          : `Installation impossible : ${e instanceof Error ? e.message : String(e)}`,
        'error',
      );
    } finally {
      setBusyId(null);
      abortRef.current = null;
    }
  };

  return (
    <div className="card col" style={{ gap: 12 }} id="set-packs">
      <h2 className="h3">Packs de contenu (ton stockage, tes sons)</h2>
      <p className="small muted">
        L’app reste légère ; le contenu vit sur ton appareil. La crew propose les packs libres
        vérifiés, tu valides en 1 tap. Licences et provenance affichées avant téléchargement,
        attribution consignée. Palier Essentiel jouable tout de suite ; Monde/Complet
        (~9 à 17 Go d’instruments CC0) attendent le lecteur SFZ, c’est dit pack par pack.
        {storage && ` Espace estimé par l’appareil : ${fmt(storage.usage)} utilisés sur ${fmt(storage.quota)} accordés à l’app.`}
      </p>
      {CONTENT_PACKS.map((pack) => {
        const done = installed[pack.id];
        const p = progress[pack.id];
        const pct = p && p.total ? Math.min(100, Math.round((p.received / p.total) * 100)) : null;
        return (
          <div key={pack.id} className="col" style={{ gap: 4, borderTop: '1px solid var(--border, #333)', paddingTop: 8 }}>
            <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <strong>{pack.name}</strong>
              <span className="small muted">
                {TIER_LABELS[pack.tier].label} · {pack.sizeApprox ? '≈ ' : ''}{fmt(pack.sizeBytes)} · {pack.licence}
              </span>
            </div>
            <span className="small muted">{pack.description}</span>
            <span className="small muted">Source : {pack.source} · {pack.attribution}</span>
            {done ? (
              <span className="small">✅ Installé ({fmt(done.sizeBytes)}) — les agents s’en servent. Retrait dans « Banques de sons » ci-dessus.</span>
            ) : pack.url && pack.playableNow ? (
              <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn small accent"
                  disabled={busyId !== null}
                  onClick={() => void install(pack)}
                >
                  {busyId === pack.id ? `Téléchargement… ${pct ?? 0} %` : `Installer (${fmt(pack.sizeBytes)})`}
                </button>
                {busyId === pack.id && (
                  <button type="button" className="btn small ghost" onClick={() => abortRef.current?.abort()}>
                    Annuler
                  </button>
                )}
                {p && busyId === pack.id && (
                  <span className="small muted">{fmt(p.received)}{p.total ? ` / ${fmt(p.total)}` : ''} · {p.phase}</span>
                )}
              </div>
            ) : (
              <span className="small muted">⏳ {pack.blockedReason ?? 'Import guidé depuis la source officielle.'}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}
