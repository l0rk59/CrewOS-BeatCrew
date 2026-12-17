// Panneau packs de contenu : la crew propose, Lorenzo valide en
// 1 tap. Taille, licence et provenance affichées avant tout
// téléchargement ; progression par phase ; état installé dérivé des
// banques réelles (banks.list()), retrait réel. Les gros packs SFZ
// passent en import guidé (mur CORS GitHub, dit honnêtement).
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { banks } from '../audio/banks';
import { useBanks } from '../ui/hooks';
import { confirmAction, openExternal } from '../platform';
import { CONTENT_PACKS, TIER_LABELS, tierBytes, type ContentPack } from './catalog';
import {
  downloadAndInstallPack, importAnything, importPackFolder, importPackZip,
  recalibrateInstalledPack, storageEstimate, summarizeImport,
  type PackInstallResult, type PackProgress,
} from './download';

function fmt(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2).replace('.', ',')} Go`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(0)} Mo`;
  return `${Math.max(1, Math.round(bytes / 1e3))} ko`;
}

const PHASE_LABELS: Record<PackProgress['phase'], string> = {
  telechargement: 'téléchargement',
  extraction: 'extraction',
  indexation: 'indexation des instruments',
  verification: 'vérification des samples',
  calibration: 'calibration des niveaux (mesure des samples)',
  installation: 'installation',
  termine: 'terminé',
};

export function PacksPanel() {
  const bankList = useBanks();
  const [progress, setProgress] = useState<Record<string, PackProgress>>({});
  const [reports, setReports] = useState<Record<string, PackInstallResult>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const pendingPack = useRef<ContentPack | null>(null);
  const toast = (text: string, kind?: 'info' | 'error') => useStore.getState().toast(text, kind);

  useEffect(() => {
    void storageEstimate().then(setStorage);
  }, [bankList]);

  const run = async (pack: ContentPack, job: (signal: AbortSignal) => Promise<PackInstallResult>) => {
    setBusyId(pack.id);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const r = await job(ctrl.signal);
      setReports((prev) => ({ ...prev, [pack.id]: r }));
      toast(
        r.playable !== undefined
          ? `${pack.name} installé : ${r.playable} instruments jouables${r.missingSamples ? `, ${r.missingSamples} samples manquants dans le pack` : ''}. Les agents s’en servent dès le prochain morceau.`
          : `${pack.name} installé : ${r.presets} instruments, les agents s’en servent dès le prochain morceau${r.stored ? '' : ' (session seulement : l’appareil n’a pas pu garder le fichier)'}.`,
      );
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === 'AbortError';
      toast(
        aborted
          ? `Installation de ${pack.name} annulée. Rien n’a été installé.`
          : `Installation impossible : ${e instanceof Error ? e.message : String(e)}`,
        'error',
      );
    } finally {
      setBusyId(null);
      abortRef.current = null;
    }
  };

  const onProgress = (pack: ContentPack) => (p: PackProgress) =>
    setProgress((prev) => ({ ...prev, [pack.id]: p }));

  // Import universel 1 tap : zip, dossier, SFZ+WAV en vrac, samples
  // seuls, SF2/SF3 — détection automatique, zéro formulaire. En cas
  // d'échec, la sélection est gardée en mémoire : « Réessayer »
  // reprend sans re-choisir les fichiers (reprise après interruption).
  const anyInput = useRef<HTMLInputElement>(null);
  const anyFolderInput = useRef<HTMLInputElement>(null);
  const [anyProgress, setAnyProgress] = useState<PackProgress | null>(null);
  const [anyBusy, setAnyBusy] = useState(false);
  const [retryFiles, setRetryFiles] = useState<File[] | null>(null);

  const runUniversal = async (files: File[]) => {
    if (!files.length) return;
    setAnyBusy(true);
    setAnyProgress(null);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const result = await importAnything(files, setAnyProgress, ctrl.signal);
      toast(summarizeImport(result), result.errors.length && !result.installed.length ? 'error' : undefined);
      setRetryFiles(result.errors.length ? files : null);
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === 'AbortError';
      toast(
        aborted
          ? 'Import annulé. Rien de partiel n’a été installé ; réimporter le même fichier reprend proprement.'
          : `Import impossible : ${e instanceof Error ? e.message : String(e)}`,
        'error',
      );
      setRetryFiles(aborted ? null : files);
    } finally {
      setAnyBusy(false);
      abortRef.current = null;
    }
  };

  const recalibrate = async (pack: ContentPack) => {
    setBusyId(pack.id);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const r = await recalibrateInstalledPack(pack.id, onProgress(pack), ctrl.signal);
      setReports((prev) => ({ ...prev, [pack.id]: r }));
      toast(
        `${pack.name} : niveaux re-mesurés sur les samples installés, ${r.calibrated ?? 0} instruments calibrés` +
        `${r.unmeasured ? `, ${r.unmeasured} non mesurables en WAV (niveau générique)` : ''}. ` +
        'Les verrous manuels éventuels sont respectés.',
      );
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === 'AbortError';
      toast(aborted ? 'Recalibration annulée, niveaux inchangés.' : `Recalibration impossible : ${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setBusyId(null);
      abortRef.current = null;
    }
  };

  const remove = async (pack: ContentPack, bankId: string) => {
    if (!confirmAction(`Retirer « ${pack.name} » de cet appareil ? Les fichiers du pack sont supprimés, les pistes qui l’utilisent reprendront leur son BeatCrew.`)) return;
    setBusyId(pack.id);
    try {
      await banks.remove(bankId);
      setReports((prev) => {
        const next = { ...prev };
        delete next[pack.id];
        return next;
      });
      toast(`${pack.name} retiré de cet appareil.`);
    } catch (e) {
      toast(`Retrait impossible : ${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="card col" style={{ gap: 12 }} id="set-packs">
      <h2 className="h3">Packs de contenu (ton stockage, tes sons)</h2>
      <p className="small muted">
        L’app reste légère ; le contenu vit sur ton appareil. La crew propose les packs libres
        vérifiés, tu valides en 1 tap. Le lecteur SFZ est réel : VSCO2, VCSL et Karoryfer
        (instruments enregistrés CC0) jouent dès l’installation, articulations sustain par
        défaut. Seul mur : leurs zips GitHub ne sont pas téléchargeables depuis l’app
        (CORS, pas de proxy tiers) — tu les télécharges depuis la source officielle dans
        ton navigateur, puis tu importes le zip ici. Paliers installés : Essentiel ≈ {fmt(tierBytes('essentiel'))},
        Monde ≈ {fmt(tierBytes('monde'))} (VCSL inclut l’essentiel de VSCO2, pas de double
        comptage), Complet ≈ {fmt(tierBytes('complet'))} et jusqu’à ~17 Go avec tous les kits Karoryfer.
        {storage && ` Espace estimé par l’appareil : ${fmt(storage.usage)} utilisés sur ${fmt(storage.quota)} accordés à l’app.`}
      </p>
      <input
        ref={zipInput} type="file" accept=".zip,.sf2,.sf3" hidden aria-label="Fichier du pack"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const pack = pendingPack.current;
          e.target.value = '';
          if (file && pack) void run(pack, (signal) => importPackZip(pack, file, onProgress(pack), signal));
        }}
      />
      <input
        ref={folderInput} type="file" hidden aria-label="Dossier du pack"
        {...({ webkitdirectory: '' } as Record<string, string>)}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          const pack = pendingPack.current;
          e.target.value = '';
          if (files.length && pack) void run(pack, (signal) => importPackFolder(pack, files, onProgress(pack), signal));
        }}
      />
      <div
        className="col" style={{ gap: 6, border: '1px dashed var(--border, #444)', borderRadius: 8, padding: 10 }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void runUniversal([...e.dataTransfer.files]);
        }}
      >
        <strong>Importer en 1 tap, sans te poser de question</strong>
        <span className="small muted">
          Choisis ce que tu as téléchargé — zip VSCO2/VCSL/Karoryfer, dossier dézippé,
          fichiers .sfz + WAV en vrac, samples seuls ou banque .sf2/.sf3 — ou dépose-le ici.
          L’app détecte le contenu, reconnaît les instruments (confiance affichée), calibre
          les niveaux en mesurant les samples, et les agents s’en servent. Rien à régler.
        </span>
        <input
          ref={anyInput} type="file" multiple hidden aria-label="Importer un pack ou des samples"
          accept=".zip,.sfz,.sf2,.sf3,.wav,.flac,.ogg,.mp3,.aif,.aiff"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            void runUniversal(files);
          }}
        />
        <input
          ref={anyFolderInput} type="file" hidden aria-label="Importer un dossier de pack"
          {...({ webkitdirectory: '' } as Record<string, string>)}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            void runUniversal(files);
          }}
        />
        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
          <button type="button" className="btn small accent" disabled={anyBusy || busyId !== null} onClick={() => anyInput.current?.click()}>
            {anyBusy ? `${PHASE_LABELS[anyProgress?.phase ?? 'indexation']}…` : 'Importer (détection automatique)'}
          </button>
          <button type="button" className="btn small ghost" disabled={anyBusy || busyId !== null} onClick={() => anyFolderInput.current?.click()}>
            Importer un dossier
          </button>
          {anyBusy && (
            <button type="button" className="btn small ghost" onClick={() => abortRef.current?.abort()}>
              Annuler
            </button>
          )}
          {!anyBusy && retryFiles && (
            <button type="button" className="btn small ghost" onClick={() => void runUniversal(retryFiles)}>
              Réessayer la même sélection
            </button>
          )}
          {anyBusy && anyProgress?.current && (
            <span className="small muted">{anyProgress.current.split('/').pop()}</span>
          )}
        </div>
      </div>
      {CONTENT_PACKS.map((pack) => {
        const installedBank = bankList.find((b) => b.packId === pack.id);
        const p = progress[pack.id];
        const report = reports[pack.id];
        const pct = p && p.total ? Math.min(100, Math.round((p.received / p.total) * 100)) : null;
        const busy = busyId === pack.id;
        return (
          <div key={pack.id} className="col" style={{ gap: 4, borderTop: '1px solid var(--border, #333)', paddingTop: 8 }}>
            <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <strong>{pack.name}</strong>
              <span className="small muted">
                {TIER_LABELS[pack.tier].label} · {pack.sizeApprox ? '≈ ' : ''}{fmt(pack.sizeBytes)}
                {pack.installedBytes && pack.installedBytes !== pack.sizeBytes ? ` (${fmt(pack.installedBytes)} installé)` : ''} · {pack.licence}
              </span>
            </div>
            <span className="small muted">{pack.description}</span>
            <span className="small muted">Source : {pack.source} · {pack.attribution}</span>
            {installedBank ? (
              <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
                <span className="small">
                  ✅ Installé ({fmt(installedBank.size)}, {installedBank.presets.length} instruments) — les agents s’en servent en priorité.
                  {report?.missingSamples ? ` ${report.missingSamples} samples manquants signalés à l’installation.` : ''}
                  {report?.meanConfidence !== undefined ? ` Mapping reconnu à ${Math.round(report.meanConfidence * 100)} % en moyenne.` : ''}
                  {report?.calibrated !== undefined ? ` Niveaux calibrés par mesure : ${report.calibrated} instruments${report.unmeasured ? `, ${report.unmeasured} non mesurables en WAV` : ''}.` : ''}
                </span>
                {pack.format === 'sfz' && (
                  <button type="button" className="btn small ghost" disabled={busyId !== null} onClick={() => void recalibrate(pack)}>
                    {busy ? `${PHASE_LABELS[p?.phase ?? 'calibration']}…` : 'Recalibrer les niveaux'}
                  </button>
                )}
                <button type="button" className="btn small ghost" disabled={busyId !== null} onClick={() => void remove(pack, installedBank.id)}>
                  Retirer
                </button>
              </div>
            ) : !pack.playableNow ? (
              <span className="small muted">⏳ {pack.blockedReason ?? 'Pas encore branché.'}</span>
            ) : (
              <div className="col" style={{ gap: 4 }}>
                <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
                  {pack.url ? (
                    <button
                      type="button" className="btn small accent" disabled={busyId !== null}
                      onClick={() => void run(pack, (signal) => downloadAndInstallPack(pack, onProgress(pack), signal))}
                    >
                      {busy ? `${PHASE_LABELS[p?.phase ?? 'telechargement']}… ${pct ?? 0} %` : `Installer (${fmt(pack.sizeBytes)})`}
                    </button>
                  ) : (
                    <>
                      {pack.sourceUrl && (
                        <button type="button" className="btn small ghost" disabled={busyId !== null} onClick={() => openExternal(pack.sourceUrl!)}>
                          Télécharger depuis la source
                        </button>
                      )}
                      <button
                        type="button" className="btn small accent" disabled={busyId !== null}
                        onClick={() => { pendingPack.current = pack; zipInput.current?.click(); }}
                      >
                        {busy ? `${PHASE_LABELS[p?.phase ?? 'extraction']}… ${pct ?? 0} %` : `Importer le ${pack.format === 'sfz' ? 'zip' : 'fichier'} téléchargé`}
                      </button>
                      {pack.format === 'sfz' && (
                        <button
                          type="button" className="btn small ghost" disabled={busyId !== null}
                          onClick={() => { pendingPack.current = pack; folderInput.current?.click(); }}
                        >
                          Importer le dossier dézippé
                        </button>
                      )}
                    </>
                  )}
                  {busy && (
                    <button type="button" className="btn small ghost" onClick={() => abortRef.current?.abort()}>
                      Annuler
                    </button>
                  )}
                  {p && busy && (
                    <span className="small muted">
                      {fmt(p.received)}{p.total ? ` / ${fmt(p.total)}` : ''} · {PHASE_LABELS[p.phase]}
                      {p.current ? ` · ${p.current.split('/').pop()}` : ''}
                    </span>
                  )}
                </div>
                {pack.blockedReason && <span className="small muted">{pack.blockedReason}</span>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
