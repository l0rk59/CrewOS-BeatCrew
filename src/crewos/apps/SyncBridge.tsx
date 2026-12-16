/** SyncBridge — fichiers partagés, bundle workspace, pont BeatCrew (CrewLink). */
import { useRef, useState } from 'react';
import { analyzeAudioFile } from '../core/audio';
import {
  BEATCREW_MAX_BYTES, CREWLINK_MAX_BYTES,
  exportCrewLink, mergeCrewLink, parseBeatcrewZip, validateCrewLink,
} from '../core/crewlink';
import { getBlob, putBlob } from '../core/idb';
import {
  BACKUP_MAX_CHARS,
  createFullBackup, parseFullBackup, restoreFullBackup, storageEstimate,
} from '../core/persistence';
import { useStore } from '../core/store';
import { BUNDLE_MAX_BYTES, exportBundle, newId, validateBundle } from '../core/workspace';
import type { Sample } from '../core/types';
import { EmptyState, downloadFile, formatBytes, formatDate } from './shared';
import { confirmAction } from '../../platform';

/**
 * Refuse un import trop gros AVANT de le lire en mémoire (vague 2) : les
 * validateurs bornent la taille du texte déjà lu, mais file.text() sur un
 * fichier de plusieurs Go épuiserait la mémoire du téléphone avant eux.
 * Retourne le message d'erreur, ou null si la taille est acceptable.
 */
function importTooLarge(file: File, maxBytes: number, what: string): string | null {
  if (file.size <= maxBytes) return null;
  return `Import refusé : « ${file.name} » pèse ${(file.size / 1024 / 1024).toFixed(1)} Mo, maximum ${(maxBytes / 1024 / 1024).toFixed(0)} Mo pour ${what}. Rien n’a été lu ni modifié.`;
}

function base64ToBlob(base64: string, mime: string): Blob {
  const binary = atob(base64.replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export default function SyncBridge() {
  const { state, dispatch, navigate, persistence, persistenceStatus } = useStore();
  const [msg, setMsg] = useState('');
  const [report, setReport] = useState<string[]>([]);
  const bundleRef = useRef<HTMLInputElement>(null);
  const crewlinkRef = useRef<HTMLInputElement>(null);
  const beatcrewRef = useRef<HTMLInputElement>(null);
  const backupRef = useRef<HTMLInputElement>(null);
  const [quotaInfo, setQuotaInfo] = useState('');

  const exportFullBackup = async () => {
    try {
      const backup = await createFullBackup(state, getBlob);
      downloadFile('crewos-backup-complet.json', backup.json);
      dispatch({
        type: 'file/register',
        file: {
          id: newId('file'), name: 'crewos-backup-complet.json', kind: 'bundle',
          sizeBytes: backup.chars, sourceApp: 'syncbridge',
          createdAt: Date.now(), updatedAt: Date.now(),
        },
      });
      setMsg(
        `Backup complet exporté : workspace + ${backup.includedBlobKeys.length} fichier(s) audio` +
          (backup.missingBlobKeys.length
            ? ` — ⚠️ ${backup.missingBlobKeys.length} fichier(s) référencé(s) introuvable(s) sur l’appareil, listés dans le backup.`
            : '.'),
      );
    } catch (e) {
      setMsg(`Export du backup impossible : ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const importFullBackup = async (file: File) => {
    if (!persistence) { setMsg('Persistance pas encore prête, réessaie dans un instant.'); return; }
    const tooLarge = importTooLarge(file, BACKUP_MAX_CHARS, 'un backup complet');
    if (tooLarge) { setMsg(tooLarge); return; }
    const text = await file.text();
    // Validation totale avant confirmation et avant la moindre écriture.
    const parsed = parseFullBackup(text);
    if (!parsed.ok) { setMsg(`Restauration refusée : ${parsed.error}`); return; }
    if (!confirmAction(
      `Restaurer ce backup ?\nContenu : ${parsed.summary}\n` +
        'Un snapshot de l’état actuel sera conservé avant restauration.',
    )) return;
    const result = await restoreFullBackup(text, {
      currentState: state, persistence, putBlobFn: putBlob,
    });
    if (!result.ok) { setMsg(`Restauration interrompue : ${result.error}`); return; }
    dispatch({ type: 'workspace/replace', state: result.state, message: 'Backup complet restauré.' });
    setMsg(
      `Backup restauré : ${result.summary}` +
        (result.legacyWithoutAudio
          ? ' ⚠️ Ancien format : les fichiers audio n’étaient pas dans le fichier.'
          : ''),
    );
  };

  const showQuota = async () => {
    const estimate = await storageEstimate();
    setQuotaInfo(
      estimate
        ? `Stockage de l’app : ${formatBytes(estimate.usageBytes)} / ${formatBytes(estimate.quotaBytes)} ` +
            `(${Math.round(estimate.ratio * 100)} %)${estimate.persisted ? ', persistant ✓' : ', non persistant (le navigateur peut évincer)'}. ` +
            `Backend workspace : ${persistenceStatus?.backend ?? '?'}.`
        : 'Estimation de quota non disponible sur cette plateforme.',
    );
  };

  const exportQuarantine = async () => {
    if (!persistence) return;
    downloadFile('crewos-quarantaine.json', await persistence.exportQuarantine());
    setMsg('Quarantaine exportée : contenus illisibles mis de côté, rien n’a été jeté.');
  };

  const purgeQuarantine = async () => {
    if (!persistence) return;
    if (!confirmAction('Purger définitivement la quarantaine ? Exporte-la d’abord si tu veux garder une trace.')) return;
    const removed = await persistence.pruneQuarantine(0);
    setMsg(`Quarantaine purgée (${removed} entrée(s)).`);
  };

  const exportWorkspace = () => {
    const bundle = exportBundle(state);
    const bundleJson = JSON.stringify(bundle, null, 2);
    downloadFile('crewos-workspace.bundle.json', bundleJson);
    dispatch({
      type: 'file/register',
      file: {
        id: newId('file'), name: 'crewos-workspace.bundle.json', kind: 'bundle',
        sizeBytes: bundleJson.length,
        sourceApp: 'syncbridge', createdAt: Date.now(), updatedAt: Date.now(),
      },
    });
    setMsg(
      bundleJson.length > BUNDLE_MAX_BYTES
        ? `⚠️ Bundle exporté (${(bundleJson.length / 1024 / 1024).toFixed(1)} Mo) : il dépasse le plafond d’import externe de 5 Mo et ne pourra pas être réimporté tel quel. Pour un workspace de cette taille, utilise le backup complet ci-dessus (workspace + audio, plafond 256 Mo).`
        : 'Bundle exporté : métadonnées et structure du workspace (sans blobs audio, sans clés API — elles ne quittent jamais l’appareil).',
    );
  };

  /** Snapshot pré-restauration dans son slot dédié : survit au replace qui suit. */
  const snapshotBeforeReplace = async (): Promise<boolean> => {
    if (!persistence) {
      setMsg('Persistance pas encore prête : opération refusée plutôt que risquer une perte sans snapshot.');
      return false;
    }
    try {
      await persistence.snapshotPreRestore(state);
      return true;
    } catch (e) {
      setMsg(`Snapshot préalable impossible, opération annulée : ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  };

  const restorePreRestoreSnapshot = async () => {
    if (!persistence) return;
    const snapshot = await persistence.loadPreRestore();
    if (!snapshot) { setMsg('Aucun snapshot pré-restauration conservé pour le moment.'); return; }
    if (!confirmAction(
      'Restaurer le snapshot pré-restauration ? L’état actuel deviendra le nouveau snapshot (un second clic annulera donc celui-ci).',
    )) return;
    let restored;
    try {
      restored = await persistence.restorePreRestore(state);
    } catch (e) {
      // Conflit multi-onglet détecté sous verrou : rien n'a été écrasé.
      setMsg(e instanceof Error ? e.message : 'Restauration du snapshot refusée.');
      return;
    }
    if (!restored) { setMsg('Snapshot pré-restauration introuvable.'); return; }
    dispatch({ type: 'workspace/replace', state: restored, message: 'Snapshot pré-restauration restauré.' });
    setMsg('Snapshot pré-restauration restauré. L’état précédent est conservé comme nouveau snapshot.');
  };

  const reloadFromStorage = async () => {
    if (!persistence) return;
    await persistence.flush();
    const outcome = await persistence.load();
    if (!outcome.state) { setMsg(`Rechargement impossible : ${outcome.message}`); return; }
    dispatch({ type: 'workspace/sync', state: outcome.state });
    setMsg('Workspace rechargé depuis le stockage (version la plus récente, autre onglet inclus).');
  };

  const exportConflictState = async () => {
    if (!persistence) return;
    const conflict = await persistence.loadConflict();
    if (!conflict) { setMsg('Aucun état en conflit conservé.'); return; }
    try {
      const backup = await createFullBackup(conflict, getBlob);
      downloadFile('crewos-conflit-multi-onglet-backup.json', backup.json);
      setMsg('État en conflit exporté en backup complet : tu pourras le restaurer ou le comparer sans rien perdre.');
    } catch (e) {
      setMsg(`Export de l’état en conflit impossible : ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const importWorkspace = async (file: File) => {
    const tooLarge = importTooLarge(file, BUNDLE_MAX_BYTES, 'un bundle workspace');
    if (tooLarge) { setMsg(tooLarge); return; }
    const text = await file.text();
    const result = validateBundle(text);
    if (!result.ok) { setMsg(`Import refusé : ${result.error}`); return; }
    if (!confirmAction(
      `Remplacer le workspace actuel par ce bundle ?\nContenu : ${result.summary}\n` +
      'Un snapshot de l’état actuel sera conservé avant remplacement (restaurable ci-dessus).',
    )) return;
    if (!(await snapshotBeforeReplace())) return;
    dispatch({ type: 'workspace/import', state: result.state });
    setMsg(`Workspace importé : ${result.summary} Snapshot de l’état précédent conservé.`);
  };

  const exportToBeatCrew = () => {
    const doc = exportCrewLink(state);
    downloadFile('crewos-vers-beatcrew.crewlink.json', JSON.stringify(doc, null, 2));
    setMsg(
      'Fichier CrewLink exporté (métadonnées, idées, notes, tâches, releases, goût/feedback — sans audio brut ni secret). ' +
      'Importe-le dans BeatCrew pour synchroniser les deux applis.',
    );
  };

  const importCrewLink = async (file: File) => {
    const tooLarge = importTooLarge(file, CREWLINK_MAX_BYTES, 'un fichier CrewLink');
    if (tooLarge) { setMsg(tooLarge); setReport([]); return; }
    const text = await file.text();
    const result = validateCrewLink(text);
    if (!result.ok) { setMsg(`Import CrewLink refusé : ${result.error}`); setReport([]); return; }
    const outcome = mergeCrewLink(state, result.doc);
    for (const blob of outcome.blobs) {
      await putBlob(blob.key, base64ToBlob(blob.base64, blob.mime));
    }
    const summary = `CrewLink ${result.doc.app} fusionné : ${outcome.report.added} ajout(s), ` +
      `${outcome.report.updated} mise(s) à jour, ${outcome.report.skippedOlder} ignoré(s) (version locale plus récente).`;
    dispatch({ type: 'workspace/replace', state: outcome.state, message: summary });
    setMsg(summary);
    setReport(outcome.report.details.slice(0, 40));
  };

  const importBeatcrew = async (file: File) => {
    const tooLarge = importTooLarge(file, BEATCREW_MAX_BYTES, 'un projet .beatcrew');
    if (tooLarge) { setMsg(tooLarge); return; }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = parseBeatcrewZip(bytes);
    if (!result.ok) { setMsg(`Import .beatcrew refusé : ${result.error}`); return; }
    const { data } = result;
    const t = Date.now();
    const releaseId = newId('release');
    const noteId = newId('note');
    let samplesAdded = 0;
    const newSamples: Sample[] = [];
    for (const sf of data.sampleFiles) {
      const blobKey = newId('blob');
      const blob = new Blob([sf.bytes.slice()], { type: 'audio/wav' });
      await putBlob(blobKey, blob);
      let durationSec = 0;
      let peaks: number[] = [];
      let levelDb: number | undefined;
      try {
        const analysis = await analyzeAudioFile(
          new File([blob], sf.name, { type: 'audio/wav' }),
        );
        durationSec = analysis.durationSec;
        peaks = analysis.peaks;
        levelDb = analysis.levelDb;
      } catch { /* métadonnées seules si non décodable */ }
      newSamples.push({
        id: newId('sample'), name: sf.name.replace(/\.[^.]+$/, ''),
        kind: 'file', blobKey, mime: 'audio/wav', sizeBytes: sf.bytes.length,
        durationSec, peaks, levelDb, bpm: data.bpm, musicalKey: data.musicalKey,
        type: 'autre', tags: ['beatcrew', data.projectTitle], favorite: false,
        sourceApp: 'syncbridge', createdAt: t, updatedAt: t,
      });
      samplesAdded += 1;
    }
    dispatch({
      type: 'workspace/replace',
      message: `Projet BeatCrew « ${data.projectTitle} » importé : release + note + ${samplesAdded} sample(s).`,
      state: {
        ...state,
        samples: [...newSamples, ...state.samples],
        releases: [{
          id: releaseId, title: data.projectTitle, artist: 'Lorenzo',
          status: 'production', releaseDate: '', platforms: [],
          checklist: [
            'Composition terminée', 'Arrangement validé', 'Mix terminé', 'Mastering terminé',
            'Pochette prête', 'Métadonnées (titre, crédits, ISRC)', 'Distribution programmée',
            'Annonce réseaux sociaux',
          ].map((label) => ({ id: newId('chk'), label, done: false })),
          sourceApp: 'syncbridge', createdAt: t, updatedAt: t,
        }, ...state.releases],
        notes: [{
          id: noteId, title: `Projet BeatCrew : ${data.projectTitle}`,
          body: data.summary, tags: ['beatcrew', 'projet'],
          sourceApp: 'syncbridge', createdAt: t, updatedAt: t,
        }, ...state.notes],
      },
    });
    setMsg(`Projet « ${data.projectTitle} » importé : 1 release, 1 note, ${samplesAdded} sample(s) dans SampleVault.`);
    setReport([]);
  };

  return (
    <div className="page">
      <header className="page-head">
        <h1>🔗 SyncBridge</h1>
        <p className="subtitle">
          Le pont entre tes applis et tes appareils. Aujourd’hui : transfert par fichier
          validé. Demain : synchro LAN chiffrée PC ↔ Android (voir la roadmap) — elle
          n’est pas encore active, et on ne prétendra pas le contraire.
        </p>
      </header>

      {msg && <p className="notice" role="status">{msg}</p>}
      {report.length > 0 && (
        <section className="panel" aria-label="Rapport d’import">
          <h2>Rapport d’import (fusion sans écrasement silencieux)</h2>
          <ul className="feed mono">
            {report.map((line, i) => <li key={i}><div className="feed-item static"><span>{line}</span></div></li>)}
          </ul>
        </section>
      )}

      <section className="panel" aria-label="Pont BeatCrew">
        <h2>🎧 BeatCrew Bridge — CrewLink v1</h2>
        <p>
          CrewOS et BeatCrew partagent le même protocole <code>.crewlink.json</code> :
          mêmes IDs, fusion par date de mise à jour, aucun secret, audio seulement si
          explicite et léger.
        </p>
        <ul className="flow-list">
          <li><strong>SampleVault → sampler BeatCrew</strong> : tes samples tagués (BPM, tonalité) alimentent le sampler.</li>
          <li><strong>IdeaCatcher → nouveau projet / brief BeatCrew</strong> : accords, BPM et mood deviennent le point de départ.</li>
          <li><strong>MindCrew → contexte des agents BeatCrew</strong> : tes notes et références nourrissent les 12 agents.</li>
          <li><strong>AgentHub ↔ 12 agents BeatCrew</strong> : tâches et réponses circulent dans les deux sens.</li>
          <li><strong>ReleaseDeck ← projets BeatCrew</strong> : chaque projet devient une sortie à piloter.</li>
          <li><strong>Goût & feedback partagés</strong> : ce que tu aimes dans une appli apprend à l’autre.</li>
          <li><strong>AI Gateway hybride commun</strong> : même politique local/cloud des deux côtés.</li>
        </ul>
        <div className="card-actions">
          <button type="button" className="btn primary" onClick={exportToBeatCrew}>
            ⬆ Exporter vers BeatCrew (.crewlink.json)
          </button>
          <button type="button" className="btn" onClick={() => crewlinkRef.current?.click()}>
            ⬇ Importer un .crewlink.json
          </button>
          <button type="button" className="btn" onClick={() => beatcrewRef.current?.click()}>
            ⬇ Importer un projet .beatcrew
          </button>
          <input
            ref={crewlinkRef} type="file" accept=".json,.crewlink.json,application/json" className="sr-only"
            aria-label="Choisir un fichier CrewLink à importer"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void importCrewLink(f); e.target.value = ''; }}
          />
          <input
            ref={beatcrewRef} type="file" accept=".beatcrew,.zip" className="sr-only"
            aria-label="Choisir un projet BeatCrew à importer"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void importBeatcrew(f); e.target.value = ''; }}
          />
        </div>
        <p className="muted small">
          Chaque fiche (sample, idée, note, tâche, release) a aussi son bouton
          « Envoyer à BeatCrew » pour un export ciblé.
        </p>
      </section>

      <section className="panel" aria-label="Backup complet et stockage">
        <h2>💾 Backup complet (workspace + audio)</h2>
        <p>
          Le workspace vit dans IndexedDB avec sauvegarde précédente et
          quarantaine des données corrompues — plus d’échec quota silencieux
          en localStorage. Le backup complet embarque aussi les fichiers
          audio ; sa restauration est validée (checksum) avant toute écriture
          et conserve un snapshot de l’état actuel.
        </p>
        {persistenceStatus && (
          <p className="muted small" role="status">
            État du stockage : {persistenceStatus.message}
            {persistenceStatus.dirty ? ' (modifications en attente de sauvegarde)' : ''}
            {persistenceStatus.quarantineCount > 0
              ? ` — ${persistenceStatus.quarantineCount} entrée(s) en quarantaine.`
              : ''}
          </p>
        )}
        {quotaInfo && <p className="muted small">{quotaInfo}</p>}
        <div className="card-actions">
          <button type="button" className="btn primary" onClick={() => void exportFullBackup()}>
            ⬆ Exporter le backup complet
          </button>
          <button type="button" className="btn" onClick={() => backupRef.current?.click()}>
            ⬇ Restaurer un backup
          </button>
          <input
            ref={backupRef} type="file" accept=".json,application/json" className="sr-only"
            aria-label="Choisir un backup complet à restaurer"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFullBackup(f); e.target.value = ''; }}
          />
          <button type="button" className="btn" onClick={() => void showQuota()}>Quota de stockage</button>
          <button type="button" className="btn" onClick={() => void restorePreRestoreSnapshot()}>
            ↩ Restaurer le snapshot pré-restauration
          </button>
          <button type="button" className="btn" onClick={() => void reloadFromStorage()}>
            ⟳ Recharger depuis le stockage
          </button>
          {persistenceStatus?.phase === 'conflict' && (
            <button type="button" className="btn" onClick={() => void exportConflictState()}>
              ⬆ Exporter l’état en conflit
            </button>
          )}
          {(persistenceStatus?.quarantineCount ?? 0) > 0 && (
            <>
              <button type="button" className="btn" onClick={() => void exportQuarantine()}>Exporter la quarantaine</button>
              <button type="button" className="btn danger" onClick={() => void purgeQuarantine()}>Purger la quarantaine</button>
            </>
          )}
          {persistenceStatus?.phase === 'readonly-future' && (
            <button
              type="button" className="btn danger"
              onClick={async () => {
                if (!persistence) return;
                if (!confirmAction('Les données stockées viennent d’une version plus récente. Les écraser définitivement (copie en quarantaine d’abord) ?')) return;
                await persistence.forceOverwriteFuture();
                setMsg('Écrasement autorisé : la prochaine modification sauvegardera le workspace actuel.');
              }}
            >
              Forcer l’écrasement (version future)
            </button>
          )}
        </div>
      </section>

      <section className="panel" aria-label="Bundle du workspace">
        <h2>📦 Bundle du workspace CrewOS</h2>
        <p>
          Sauvegarde/restauration complète des métadonnées (samples, idées, notes,
          tâches, releases, apprentissage). Les blobs audio restent sur l’appareil
          d’origine ; les clés API ne sont jamais incluses.
        </p>
        <div className="card-actions">
          <button type="button" className="btn primary" onClick={exportWorkspace}>⬆ Exporter le bundle</button>
          <button type="button" className="btn" onClick={() => bundleRef.current?.click()}>⬇ Importer un bundle</button>
          <input
            ref={bundleRef} type="file" accept=".json,application/json" className="sr-only"
            aria-label="Choisir un bundle CrewOS à importer"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void importWorkspace(f); e.target.value = ''; }}
          />
          <button
            type="button" className="btn danger"
            onClick={async () => {
              if (confirmAction('Réinitialiser le workspace avec les données de démo ? Un snapshot de tes données actuelles sera conservé avant (restaurable depuis le backup ci-dessus).')) {
                if (!(await snapshotBeforeReplace())) return;
                dispatch({ type: 'workspace/reset' });
                setMsg('Workspace réinitialisé avec la démo. Snapshot de l’état précédent conservé.');
              }
            }}
          >
            Réinitialiser la démo
          </button>
        </div>
      </section>

      <section className="panel" aria-label="Registre des fichiers partagés">
        <h2>🗂️ Fichiers partagés ({state.files.length})</h2>
        {state.files.length === 0 && (
          <EmptyState>
            Aucun fichier enregistré. Importe un sample dans SampleVault ou exporte un bundle.
          </EmptyState>
        )}
        <ul className="feed">
          {state.files.map((f) => (
            <li key={f.id}>
              <div className="feed-item static">
                <strong>{f.name}</strong>
                <span className="muted">
                  {f.kind} · {formatBytes(f.sizeBytes)} · depuis {f.sourceApp} · {formatDate(f.createdAt)}
                </span>
                <span className="card-actions">
                  {f.refKind === 'sample' && f.refId && (
                    <button type="button" className="btn small ghost" onClick={() => navigate('samplevault', f.refId)}>
                      Voir le sample
                    </button>
                  )}
                  <button
                    type="button" className="btn small danger"
                    onClick={() => dispatch({ type: 'file/delete', id: f.id })}
                  >
                    Retirer du registre
                  </button>
                </span>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
