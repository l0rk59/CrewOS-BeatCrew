// Panneau packs de contenu : téléchargement automatique à
// l'ouverture (réglage ci-dessous, activé par défaut), progression
// par phase, état installé dérivé des banques réelles
// (banks.list()), retrait réel. Les banques SFZ arrivent fichier par
// fichier depuis leurs dépôts GitHub officiels (CORS-ok) ; l'import
// guidé reste en secours pour ce qui n'a pas de source automatique.
import { useEffect, useRef, useState } from 'react';
import { errorFr } from '../core/util';
import { useStore } from '../state/store';
import { banks } from '../audio/banks';
import { useBanks } from '../ui/hooks';
import { formatBytesFr } from '../ui/format';
import { confirmAction, openExternal } from '../platform';
import { CONTENT_PACKS, TIER_LABELS, tierBytes, type ContentPack } from './catalog';
import {
  downloadAndInstallPack, importAnything, importPackFolder, importPackZip,
  recalibrateInstalledPack, summarizeImport,
  type PackInstallResult, type PackProgress,
} from './download';
import { quotaText, storageEstimate } from './store';
import { downloadGithubPack } from './github';
import { FREE_CORPUS_SOURCES } from '../integration/free-corpus';
import {
  autoDownloadState, packProgressPercent, subscribeAutoDownloads, type AutoDownloadState,
} from './auto-state';
import {
  manualPackForegroundPatch, withDownloadForeground,
  type DownloadForegroundPayload,
} from './foreground';

const fmt = formatBytesFr;

const PHASE_LABELS: Record<PackProgress['phase'], string> = {
  telechargement: 'téléchargement',
  preparation: 'préparation (liste officielle)',
  extraction: 'décompression',
  indexation: 'indexation des instruments',
  verification: 'vérification des samples',
  calibration: 'calibration des niveaux (mesure des samples)',
  installation: 'installation',
  termine: 'terminé',
};

export function PacksPanel() {
  const bankList = useBanks();
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const [autoState, setAutoState] = useState<AutoDownloadState>(autoDownloadState);
  useEffect(() => subscribeAutoDownloads(() => setAutoState(autoDownloadState())), []);
  const [progress, setProgress] = useState<Record<string, PackProgress>>({});
  const [reports, setReports] = useState<Record<string, PackInstallResult>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const pendingPack = useRef<ContentPack | null>(null);
  // Garde de concurrence réelle (inf18) : les boutons désactivés
  // ne suffisaient pas, le glisser-déposer lançait un second job
  // qui écrasait abortRef (Annuler du premier mort) et la
  // progression partagée. Un seul job manuel du panneau à la fois.
  const jobBusyRef = useRef(false);
  const acquireJob = (): boolean => {
    if (jobBusyRef.current) {
      toast('Un téléchargement ou import manuel est déjà en cours : laisse-le finir ou annule-le d’abord.', 'error');
      return false;
    }
    jobBusyRef.current = true;
    return true;
  };
  const toast = (text: string, kind?: 'info' | 'error') => useStore.getState().toast(text, kind);

  useEffect(() => {
    void storageEstimate().then(setStorage);
  }, [bankList]);

  const run = async (
    pack: ContentPack,
    job: (signal: AbortSignal,
      report: (patch: Partial<DownloadForegroundPayload>) => void) => Promise<PackInstallResult>,
  ) => {
    if (!acquireJob()) return;
    setBusyId(pack.id);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      // Bail de service de premier plan Android (lot dlfg) : un
      // téléchargement/installation manuel long survit aussi à
      // l'écran éteint, notification de progression à l'appui.
      // No-op sur PC/web, actions Pause/Annuler réservées à la
      // file automatique.
      // Report propre à ce job (inf18) : plus de ref partagée
      // qu'un second job pouvait détourner vers son titre.
      const r = await withDownloadForeground(`manual:${pack.id}`, pack.name,
        async (report) => job(ctrl.signal, report));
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
          : `Installation impossible : ${quotaText(e, pack.name)}`,
        'error',
      );
    } finally {
      jobBusyRef.current = false;
      setBusyId(null);
      if (abortRef.current === ctrl) abortRef.current = null;
    }
  };

  const onProgress = (
    pack: ContentPack,
    report?: (patch: Partial<DownloadForegroundPayload>) => void,
  ) => (p: PackProgress) => {
    setProgress((prev) => ({ ...prev, [pack.id]: p }));
    // Notification Android (inf16) : pourcentage seulement en
    // téléchargement ; décompression/installation disent leur étape
    // + fichier x/y, barre indéterminée — plus de « décompression
    // · 100 % » figé. Même règle que la file automatique.
    report?.(manualPackForegroundPatch(p));
  };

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
    if (!files.length || !acquireJob()) return;
    setAnyBusy(true);
    setAnyProgress(null);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      // Bail premier plan (inf16) : un import manuel long
      // (décompression/installation) survit aussi à l'écran éteint,
      // comme le téléchargement manuel de pack. No-op hors Android.
      const result = await withDownloadForeground('manual:import', 'Import de contenu', async (report) =>
        importAnything(files, (p) => {
          setAnyProgress(p);
          report(manualPackForegroundPatch(p));
        }, ctrl.signal));
      toast(summarizeImport(result), result.errors.length && !result.installed.length ? 'error' : undefined);
      setRetryFiles(result.errors.length ? files : null);
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === 'AbortError';
      toast(
        aborted
          ? 'Import annulé. Rien de partiel n’a été installé ; réimporter le même fichier reprend proprement.'
          : `Import impossible : ${errorFr(e)}`,
        'error',
      );
      setRetryFiles(aborted ? null : files);
    } finally {
      jobBusyRef.current = false;
      setAnyBusy(false);
      if (abortRef.current === ctrl) abortRef.current = null;
    }
  };

  const recalibrate = async (pack: ContentPack) => {
    if (!acquireJob()) return;
    setBusyId(pack.id);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      // Bail premier plan (inf16) : la recalibration mesure les
      // samples un par un, elle aussi doit survivre à l'écran éteint.
      const r = await withDownloadForeground(`manual:${pack.id}`, pack.name,
        async (report) => recalibrateInstalledPack(pack.id, onProgress(pack, report), ctrl.signal));
      setReports((prev) => ({ ...prev, [pack.id]: r }));
      toast(
        `${pack.name} : niveaux re-mesurés sur les samples installés, ${r.calibrated ?? 0} instruments calibrés` +
        `${r.unmeasured ? `, ${r.unmeasured} non mesurables en WAV (niveau générique)` : ''}. ` +
        'Les verrous manuels éventuels sont respectés.',
      );
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === 'AbortError';
      toast(aborted ? 'Recalibration annulée, niveaux inchangés.' : `Recalibration impossible : ${errorFr(e)}`, 'error');
    } finally {
      jobBusyRef.current = false;
      setBusyId(null);
      if (abortRef.current === ctrl) abortRef.current = null;
    }
  };

  const remove = async (pack: ContentPack, bankId: string) => {
    if (!confirmAction(`Retirer « ${pack.name} » de cet appareil ? Les fichiers du pack sont supprimés, les pistes qui l’utilisent reprendront leur son BeatCrew.`)) return;
    if (!acquireJob()) return;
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
      toast(`Retrait impossible : ${errorFr(e)}`, 'error');
    } finally {
      jobBusyRef.current = false;
      setBusyId(null);
    }
  };

  return (
    <div className="card col" style={{ gap: 12 }} id="panneau-telechargements" tabIndex={-1} role="group" aria-label="Téléchargements automatiques et packs de contenu">
      <h2 className="h3">Packs de contenu (ton stockage, tes sons)</h2>
      <p className="small muted">
        L’app reste légère ; le contenu vit sur ton appareil et se télécharge tout seul en
        arrière-plan à l’ouverture, sans geste de ta part, dans l’ordre qui corrige le plus
        le « faux instrument » : d’abord le SF3 (toutes les familles enregistrées), puis le
        piano Salamander, le kit, les basses et la guitare Karoryfer, et seulement ensuite
        les ~6 Go de VCSL (cordes, vents, monde). Les agents préfèrent l’enregistré à la
        synthèse dès qu’un pack est installé. Jamais sur données mobiles détectées sans ton
        feu vert ; pause et annulation dans la bannière. Paliers installés : Essentiel ≈ {fmt(tierBytes('essentiel'))},
        Monde ≈ {fmt(tierBytes('monde'))} (cœur de beat enregistré), Complet ≈ {fmt(tierBytes('complet'))}
        (VCSL inclut l’essentiel de VSCO2, pas de double comptage).
        {storage && ` Quota accordé à l’app : ${fmt(storage.usage)} / ${fmt(storage.quota)} — pas l’espace libre réel de ton appareil (non lisible ici) ; quota bas = avertissement, pas blocage.`}
      </p>
      <div className="col" style={{ gap: 6, border: '1px solid var(--border, #444)', borderRadius: 8, padding: 10 }}>
        <label className="row" style={{ gap: 8, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={settings.autoDownloads}
            onChange={(e) => {
              const enabled = e.target.checked;
              setSettings({ autoDownloads: enabled });
              // Effet immédiat (inf18), pas à la prochaine ouverture.
              void import('./auto').then((m) => m.setAutoDownloadsEnabled(enabled, {
                enabled, tier: settings.autoDownloadTier, toast,
              })).catch(() => undefined);
            }}
          />
          <strong>Téléchargement automatique (packs + modèles IA locale)</strong>
        </label>
        <span className="small muted">
          Activé par défaut : à l’ouverture, la crew télécharge en arrière-plan le palier choisi
          (modèle e5 compris, Qwen si l’appareil le peut), avec reprise après coupure ; quota
          vérifié sans jamais bloquer (avertissement seulement). Sur données mobiles détectées ou économie de données, elle attend le
          Wi-Fi et le dit dans la bannière. Piano Salamander compris : il arrive
          automatiquement en SFZ+FLAC depuis son dépôt officiel épinglé (CC BY 3.0).
        </span>
        <label className="row" style={{ gap: 8, alignItems: 'center' }}>
          <span className="small">Palier automatique</span>
          <select
            value={settings.autoDownloadTier}
            disabled={!settings.autoDownloads}
            onChange={(e) => {
              const tier = e.target.value as typeof settings.autoDownloadTier;
              setSettings({ autoDownloadTier: tier });
              // Effet immédiat (inf20), pas à la prochaine ouverture :
              // file en cours = nouveau palier enchaîné après le plan
              // courant ; file arrêtée = démarrage tout de suite.
              void import('./auto').then((m) => m.startAutoDownloads({
                enabled: settings.autoDownloads, tier, toast,
              }, { force: true })).catch(() => undefined);
            }}
            aria-label="Palier de contenu téléchargé automatiquement"
          >
            <option value="essentiel">Essentiel (≈ {fmt(tierBytes('essentiel'))} + modèle e5)</option>
            <option value="monde">Monde (≈ {fmt(tierBytes('monde'))})</option>
            <option value="complet">Complet (≈ {fmt(tierBytes('complet'))} et plus, kits Karoryfer)</option>
          </select>
        </label>
        <span className="small muted" role="status">
          État : {autoState.phase === 'running' && autoState.current
            ? `téléchargement de ${autoState.current}${autoState.total ? ` (${fmt(autoState.received)} / ${fmt(autoState.total)})` : ''}${autoState.notice ? ` — ${autoState.notice}` : ''}`
            : autoState.message ?? 'en attente de la prochaine ouverture.'}
          {autoState.foreground ? ` ${autoState.foreground}` : ''}
          {autoState.failed?.length
            ? ` Échec(s) avec raison, progression conservée : ${autoState.failed.join(' · ')}`
            : ''}
        </span>
        <div className="row wrap" style={{ gap: 8 }}>
          {(autoState.phase === 'running' || autoState.phase === 'waiting-network' || autoState.phase === 'retrying') && (
            <button className="btn small ghost" onClick={() => void import('./auto').then((m) => m.pauseAutoDownloads())}>Pause</button>
          )}
          {autoState.phase === 'paused' && (
            <button className="btn small accent" onClick={() => void import('./auto').then((m) => m.resumeAutoDownloads())}>Reprendre</button>
          )}
          {autoState.phase === 'waiting-network' && (
            <button className="btn small accent" onClick={() => void import('./auto').then((m) => m.continueOnMobileData())}>Continuer quand même (données mobiles)</button>
          )}
          {(autoState.phase === 'retrying' || autoState.phase === 'error' || autoState.phase === 'idle') && (
            <button className="btn small accent" onClick={() => void import('./auto').then((m) => m.retryAutoDownloads())}>Reprendre maintenant</button>
          )}
        </div>
      </div>
      <input
        ref={zipInput} type="file" accept=".zip,.sf2,.sf3" hidden aria-label="Fichier du pack"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const pack = pendingPack.current;
          e.target.value = '';
          if (file && pack) void run(pack, (signal, report) => importPackZip(pack, file, onProgress(pack, report), signal));
        }}
      />
      <input
        ref={folderInput} type="file" hidden aria-label="Dossier du pack"
        {...({ webkitdirectory: '' } as Record<string, string>)}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          const pack = pendingPack.current;
          e.target.value = '';
          if (files.length && pack) void run(pack, (signal, report) => importPackFolder(pack, files, onProgress(pack, report), signal));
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
          <button className="btn small accent" disabled={anyBusy || busyId !== null} onClick={() => anyInput.current?.click()}>
            {anyBusy ? `${PHASE_LABELS[anyProgress?.phase ?? 'indexation']}…` : 'Importer (détection automatique)'}
          </button>
          <button className="btn small ghost" disabled={anyBusy || busyId !== null} onClick={() => anyFolderInput.current?.click()}>
            Importer un dossier
          </button>
          {anyBusy && (
            <button className="btn small ghost" onClick={() => abortRef.current?.abort()}>
              Annuler
            </button>
          )}
          {!anyBusy && retryFiles && (
            <button className="btn small ghost" onClick={() => void runUniversal(retryFiles)}>
              Réessayer la même sélection
            </button>
          )}
          {anyBusy && anyProgress?.current && (
            <span className="small muted">{anyProgress.current.split('/').pop()}</span>
          )}
        </div>
      </div>
      <div className="col" style={{ gap: 6, borderTop: '1px solid var(--border, #333)', paddingTop: 10 }}>
        <strong>Corpus libre pour entraîner les agents</strong>
        <span className="small muted">
          Uniquement des sources dont la licence autorise réellement l’usage, vérifiée par
          ressource, quarantaine avant usage, caractéristiques générales (grooves,
          progressions, timbres) sans copier d’œuvre. YouTube : la plupart des beats sont
          protégés — aucun téléchargement ni entraînement dessus ; seule une vidéo
          explicitement Creative Commons, vérifiée au cas par cas par une voie officielle,
          peut passer en quarantaine.
        </span>
        {FREE_CORPUS_SOURCES.map((source) => (
          <span key={source.id} className="small muted">
            {source.usable ? '✅' : '⛔'} <strong>{source.name}</strong> · {source.licence} · {source.note}
          </span>
        ))}
      </div>
      {CONTENT_PACKS.map((pack) => {
        const installedBank = bankList.find((b) => b.packId === pack.id);
        const p = progress[pack.id];
        const report = reports[pack.id];
        // Pourcentage seulement là où les octets mesurent l'avancement
        // (inf21) : indexation/calibration disent leur étape, pas 100 %.
        const pct = p ? packProgressPercent(p) : null;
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
                  <button className="btn small ghost" disabled={busyId !== null} onClick={() => void recalibrate(pack)}>
                    {busy ? `${PHASE_LABELS[p?.phase ?? 'calibration']}…` : 'Recalibrer les niveaux'}
                  </button>
                )}
                <button className="btn small ghost" disabled={busyId !== null} onClick={() => void remove(pack, installedBank.id)}>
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
                      className="btn small accent" disabled={busyId !== null}
                      onClick={() => void run(pack, (signal, report) => downloadAndInstallPack(pack, onProgress(pack, report), signal, toast))}
                    >
                      {busy ? `${PHASE_LABELS[p?.phase ?? 'telechargement']}… ${pct !== null ? ` ${pct} %` : ''}` : `Installer (${fmt(pack.sizeBytes)})`}
                    </button>
                  ) : pack.autoGithub ? (
                    <>
                      <button
                        className="btn small accent" disabled={busyId !== null}
                        onClick={() => void run(pack, (signal, report) => downloadGithubPack(pack, {
                          signal,
                          onWarning: toast,
                          onProgress: onProgress(pack, report),
                        }))}
                      >
                        {busy ? `${PHASE_LABELS[p?.phase ?? 'telechargement']}… ${pct !== null ? ` ${pct} %` : ''}` : 'Télécharger maintenant (auto à l’ouverture sinon)'}
                      </button>
                      <button
                        className="btn small ghost" disabled={busyId !== null}
                        onClick={() => { pendingPack.current = pack; zipInput.current?.click(); }}
                      >
                        Importer le zip (secours)
                      </button>
                    </>
                  ) : (
                    <>
                      {pack.sourceUrl && (
                        <button className="btn small ghost" disabled={busyId !== null} onClick={() => openExternal(pack.sourceUrl!)}>
                          Télécharger depuis la source
                        </button>
                      )}
                      <button
                        className="btn small accent" disabled={busyId !== null}
                        onClick={() => { pendingPack.current = pack; zipInput.current?.click(); }}
                      >
                        {busy ? `${PHASE_LABELS[p?.phase ?? 'extraction']}… ${pct !== null ? ` ${pct} %` : ''}` : `Importer le ${pack.format === 'sfz' ? 'zip' : 'fichier'} téléchargé`}
                      </button>
                      {pack.format === 'sfz' && (
                        <button
                          className="btn small ghost" disabled={busyId !== null}
                          onClick={() => { pendingPack.current = pack; folderInput.current?.click(); }}
                        >
                          Importer le dossier dézippé
                        </button>
                      )}
                    </>
                  )}
                  {busy && (
                    <button className="btn small ghost" onClick={() => abortRef.current?.abort()}>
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
