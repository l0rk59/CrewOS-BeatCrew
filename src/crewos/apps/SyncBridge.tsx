/** SyncBridge — fichiers partagés, bundle workspace, pont BeatCrew (CrewLink). */
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { errorFr } from '../../core/util';
import { analyzeAudioFile } from '../core/audio';
import { base64ToBytes } from '../../core/base64';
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
import { db, deviceId, type ProjectInfo } from '../../state/db';
import { SYNC_BUNDLE_MAX_CHARS, type SyncVersion } from '../../sync/engine';
import {
  buildTotalBackup, decryptTotalBackup, encryptTotalBackup, TOTAL_BACKUP_MAX_CHARS,
} from '../../sync/total-backup';
import {
  brainMergeLine, brainSalvageTotal, readBrainSnapshot, restoreBrainSnapshot,
} from '../../integration/brain-backup';
import CollabPanel from './CollabPanel';
// Panneaux relais/scellé en lazy : le premier écran ne les paie pas.
const RelayPanel = lazy(() => import('./RelayPanel'));
const SealedBackupPanel = lazy(() => import('./SealedBackupPanel'));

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
  return new Blob([base64ToBytes(base64)], { type: mime });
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
  const syncRef = useRef<HTMLInputElement>(null);
  const [syncProjects, setSyncProjects] = useState<ProjectInfo[]>([]);
  const [syncVersions, setSyncVersions] = useState<Record<string, SyncVersion[]>>({});
  const [openHistory, setOpenHistory] = useState('');
  const [totalPass, setTotalPass] = useState('');
  const totalRef = useRef<HTMLInputElement>(null);
  const [lastTotalBackup, setLastTotalBackup] = useState<string>(() => {
    try { return localStorage.getItem('crewos.last-total-backup') ?? ''; } catch { return ''; }
  });

  const refreshSync = async () => {
    if (!db.available()) return;
    try {
      const projects = await db.listProjects();
      setSyncProjects(projects);
      const map: Record<string, SyncVersion[]> = {};
      for (const proj of projects) map[proj.id] = await db.listProjectVersions(proj.id);
      setSyncVersions(map);
    } catch { /* historique indisponible : le reste de SyncBridge marche */ }
  };
  // Chargement initial de l'historique (système externe : IndexedDB).
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void refreshSync(); }, []);

  const exportSync = async () => {
    try {
      downloadFile('crewos-synchro.bundle.json', await db.exportSyncBundle());
      setMsg('Bundle de synchro exporté : historique complet des projets + samples. Importe-le sur l’autre appareil (Xiaomi ↔ PC) : fusion sans écrasement, conflits conservés.');
    } catch (e) {
      setMsg(`Export de synchro impossible : ${errorFr(e)}`);
    }
  };

  const importSync = async (file: File) => {
    const tooLarge = importTooLarge(file, SYNC_BUNDLE_MAX_CHARS, 'un bundle de synchro');
    if (tooLarge) { setMsg(tooLarge); return; }
    try {
      const result = await db.importSyncBundle(await file.text());
      const { report } = result;
      setMsg(
        `Synchro fusionnée depuis ${result.fromDevice} : ${report.added} version(s) ajoutée(s), `
        + `${report.duplicates} déjà connue(s), ${result.appliedProjects.length} projet(s) mis à jour, `
        + `${result.appliedSamples} sample(s), ${result.deletedProjects.length} suppression(s) propagée(s)`
        + (report.conflicts.length
          ? ` — ⚠️ ${report.conflicts.length} conflit(s) conservé(s) dans l’historique (rien perdu, tête déterministe affichée).`
          : ', aucun conflit.')
        + (report.rejected.length ? ` ${report.rejected.length} version(s) rejetée(s) à l’intégrité.` : ''),
      );
      await refreshSync();
    } catch (e) {
      setMsg(`Import de synchro refusé : ${errorFr(e)}`);
    }
  };

  const restoreVersion = async (projectId: string, version: SyncVersion) => {
    if (!confirmAction('Restaurer cette version ? Elle devient une nouvelle version (l’historique complet est conservé, rien n’est réécrit).')) return;
    try {
      const project = await db.restoreProjectVersion(projectId, version.id);
      setMsg(`Version restaurée pour « ${project.name} » (nouvelle version créée). Rouvre le projet dans BeatCrew pour l’écouter.`);
      await refreshSync();
    } catch (e) {
      setMsg(`Restauration impossible : ${errorFr(e)}`);
    }
  };


  // Sécurité totale (point 8 + cerveau5) : historique DAG + samples +
  // workspace + cerveau complet (verdicts/goût/mémoire épisodique),
  // un seul fichier chiffré AES-GCM. La passphrase n'est jamais stockée.
  const exportTotalBackup = async () => {
    if (totalPass.length < 8) { setMsg('Passphrase trop courte : 8 caractères minimum pour la sauvegarde totale chiffrée.'); return; }
    try {
      const syncBundle = await db.exportSyncBundle();
      const workspace = await createFullBackup(state, getBlob);
      const brainRead = readBrainSnapshot(localStorage);
      const backup = buildTotalBackup({
        syncBundle, workspaceBackup: workspace.json, deviceId: deviceId(),
        brain: brainRead.snapshot,
      });
      const encrypted = await encryptTotalBackup(backup, totalPass);
      downloadFile('crewos-sauvegarde-totale.encrypted.json', encrypted);
      const stamp = new Date().toISOString();
      try { localStorage.setItem('crewos.last-total-backup', stamp); } catch { /* confort */ }
      setLastTotalBackup(stamp);
      setMsg(
        `Sauvegarde totale chiffrée exportée : ${backup.manifest.projects} projet(s), `
        + `${backup.manifest.versions} version(s) d’historique, ${backup.manifest.samples} sample(s), `
        + `workspace + ${workspace.includedBlobKeys.length} fichier(s) audio, `
        + `cerveau complet (${backup.manifest.brainVerdicts ?? 0} verdict(s), ${backup.manifest.brainEpisodes ?? 0} épisode(s) de mémoire)`
        + (workspace.missingBlobKeys.length
          ? ` — ⚠️ ${workspace.missingBlobKeys.length} audio référencé(s) introuvable(s), listés dans la sauvegarde.`
          : '.')
        + (brainRead.corruptKeys.length
          ? ` ⚠️ Donnée cerveau illisible sur cet appareil (${brainRead.corruptKeys.join(', ')}) : exportée vide pour cette partie, l’original reste en quarantaine — vérifie avant de changer d’appareil.`
          : '')
        + (brainSalvageTotal(brainRead.salvage)
          ? ` ⚠️ ${brainSalvageTotal(brainRead.salvage)} entrée(s) cerveau illisible(s) écartée(s) à l’export, le reste est sauvé.`
          : '')
        + ' Garde la passphrase ailleurs : sans elle, le fichier est irrécupérable (elle n’est stockée nulle part).',
      );
    } catch (e) {
      setMsg(`Export de la sauvegarde totale impossible : ${errorFr(e)}`);
    }
  };

  const readTotalBackup = async (file: File) => {
    const tooLarge = importTooLarge(file, TOTAL_BACKUP_MAX_CHARS, 'une sauvegarde totale chiffrée');
    if (tooLarge) { setMsg(tooLarge); return null; }
    if (totalPass.length < 8) { setMsg('Entre d’abord la passphrase de la sauvegarde (8 caractères minimum).'); return null; }
    const parsed = await decryptTotalBackup(await file.text(), totalPass);
    if (!parsed.ok) { setMsg(`Sauvegarde totale refusée : ${parsed.error}`); return null; }
    // Workspace validé aussi AVANT toute écriture.
    if (parsed.backup.workspaceBackup !== null) {
      const ws = parseFullBackup(parsed.backup.workspaceBackup);
      if (!ws.ok) { setMsg(`Sauvegarde totale refusée : workspace invalide (${ws.error}) Rien n’a été appliqué.`); return null; }
    }
    return parsed;
  };

  const verifyTotalBackup = async (file: File) => {
    const parsed = await readTotalBackup(file);
    if (parsed) setMsg(`✓ Sauvegarde totale vérifiée sans rien restaurer : ${parsed.summary} Déchiffrement, hashes et historique valides.`);
  };

  const restoreTotalBackup = async (file: File) => {
    const parsed = await readTotalBackup(file);
    if (!parsed) return;
    if (!persistence && parsed.backup.workspaceBackup !== null) {
      setMsg('Persistance pas encore prête : restauration refusée plutôt que risquer une perte sans snapshot.');
      return;
    }
    if (!confirmAction(
      `Restaurer cette sauvegarde totale ?\nContenu : ${parsed.summary}\n`
      + 'L’historique des projets et le cerveau (verdicts/goût/mémoire) seront FUSIONNÉS '
      + '(union idempotente, rien écrasé, rien compté double, conflits d’avis dits) '
      + 'et un snapshot du workspace actuel sera conservé avant restauration.',
    )) return;
    try {
      // Cerveau d'abord, atomique avec rollback : si le stockage refuse,
      // on s'arrête avant l'historique/workspace (rien à moitié appliqué).
      let brainMsg = 'cerveau absent de cette sauvegarde (v1) : verdicts/goût/mémoire locaux inchangés';
      if (parsed.backup.brain) {
        const restored = restoreBrainSnapshot(localStorage, parsed.backup.brain);
        if (!restored.ok) {
          setMsg(`Restauration arrêtée avant toute écriture d’historique : ${restored.error}`);
          return;
        }
        brainMsg = brainMergeLine(restored.report)
          + (parsed.brainSalvage && brainSalvageTotal(parsed.brainSalvage)
            ? ` ; ${brainSalvageTotal(parsed.brainSalvage)} entrée(s) illisible(s) du fichier écartée(s), le reste restauré`
            : '');
      }
      const result = await db.importSyncBundle(parsed.backup.syncBundle);
      let workspaceMsg = 'workspace absent de la sauvegarde (historique seul restauré)';
      if (parsed.backup.workspaceBackup !== null && persistence) {
        const out = await restoreFullBackup(parsed.backup.workspaceBackup, {
          currentState: state, persistence, putBlobFn: putBlob,
        });
        if (!out.ok) {
          setMsg(`Historique fusionné (${result.report.added} version(s) ajoutée(s)), ${brainMsg}, mais workspace non restauré : ${out.error}`);
          await refreshSync();
          return;
        }
        dispatch({ type: 'workspace/replace', state: out.state, message: 'Sauvegarde totale restaurée.' });
        workspaceMsg = `workspace restauré (${out.summary})`;
      }
      setMsg(
        `Sauvegarde totale restaurée : ${result.report.added} version(s) d’historique ajoutée(s), `
        + `${result.report.duplicates} déjà connue(s), ${result.appliedProjects.length} projet(s) mis à jour, `
        + `${result.appliedSamples} sample(s), ${workspaceMsg}, ${brainMsg}`
        + (result.report.conflicts.length
          ? ` — ⚠️ ${result.report.conflicts.length} conflit(s) conservé(s) dans l’historique (rien perdu).`
          : ', aucun conflit.')
        + (result.report.rejected.length ? ` ${result.report.rejected.length} version(s) rejetée(s) à l’intégrité.` : ''),
      );
      await refreshSync();
    } catch (e) {
      setMsg(`Restauration de la sauvegarde totale interrompue : ${errorFr(e)}`);
    }
  };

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
      setMsg(`Export du backup impossible : ${errorFr(e)}`);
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
      setMsg(`Snapshot préalable impossible, opération annulée : ${errorFr(e)}`);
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
      setMsg(errorFr(e));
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
      setMsg(`Export de l’état en conflit impossible : ${errorFr(e)}`);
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
          Le pont entre tes applis et tes appareils. L’historique de versions est
          automatique et la fusion Xiaomi ↔ PC ne perd rien (conflits conservés) ;
          le transport d’aujourd’hui est le bundle fichier ci-dessous — la synchro
          LAN sans geste branchera le même moteur, elle n’est pas encore active.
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
          <button className="btn primary" onClick={exportToBeatCrew}>
            ⬆ Exporter vers BeatCrew (.crewlink.json)
          </button>
          <button className="btn" onClick={() => crewlinkRef.current?.click()}>
            ⬇ Importer un .crewlink.json
          </button>
          <button className="btn" onClick={() => beatcrewRef.current?.click()}>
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

      <section className="panel" aria-label="Synchro appareils et historique de versions">
        <h2>📱💻 Synchro Xiaomi ↔ PC + historique de versions</h2>
        <p>
          Chaque sauvegarde enregistre automatiquement une version (au plus une
          toutes les 30 s, conflits et snapshots toujours). Exporter le bundle sur
          un appareil et l’importer sur l’autre fusionne les historiques : union
          vérifiée SHA-256, suppressions propagées sans résurrection, conflits
          conservés des deux côtés avec tête déterministe identique partout.
        </p>
        <div className="card-actions">
          <button className="btn primary" onClick={() => void exportSync()}>
            ⬆ Exporter le bundle de synchro
          </button>
          <button className="btn" onClick={() => syncRef.current?.click()}>
            ⬇ Importer / fusionner un bundle
          </button>
          <button className="btn" onClick={() => void refreshSync()}>⟳ Historique</button>
          <input
            ref={syncRef} type="file" accept=".json,.bundle.json,application/json" className="sr-only"
            aria-label="Choisir un bundle de synchro à fusionner"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void importSync(f); e.target.value = ''; }}
          />
        </div>
        {syncProjects.length === 0 && <p className="muted small">Aucun projet BeatCrew sur cet appareil pour le moment.</p>}
        <ul className="feed">
          {syncProjects.map((proj) => {
            const versions = syncVersions[proj.id] ?? [];
            const heads = versions.filter((v) => !versions.some((o) => o.parents.includes(v.id)));
            return (
              <li key={proj.id}>
                <div className="feed-item static">
                  <strong>{proj.name}</strong>
                  <span className="muted">
                    {versions.length} version(s) d’historique
                    {heads.length > 1 ? ` · ⚠️ ${heads.length} têtes en conflit (conservées)` : ''}
                  </span>
                  <span className="card-actions">
                    <button className="btn small ghost"
                      onClick={() => setOpenHistory(openHistory === proj.id ? '' : proj.id)}>
                      {openHistory === proj.id ? 'Masquer' : 'Versions'}
                    </button>
                  </span>
                  {openHistory === proj.id && (
                    <ul className="feed mono">
                      {[...versions].reverse().slice(0, 12).map((v) => (
                        <li key={v.id}>
                          <div className="feed-item static">
                            <span>
                              {new Date(v.createdAt).toLocaleString('fr-FR')} · {v.deviceId}
                              {v.deleted ? ' · suppression' : ''}
                              {v.meta?.conflict ? ' · branche conflit' : ''}
                              {v.meta?.restoredFrom ? ` · restaurée de ${String(v.meta.restoredFrom)}` : ''}
                              {' · '}{v.id.slice(0, 8)}
                            </span>
                            {!v.deleted && (
                              <button className="btn small"
                                onClick={() => void restoreVersion(proj.id, v)}>
                                Restaurer
                              </button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>


      <section className="panel" id="panneau-sauvegarde-totale" tabIndex={-1} aria-label="Sécurité totale : sauvegarde chiffrée complète">
        <h2>🛡️ Sécurité totale — sauvegarde chiffrée complète</h2>
        <p>
          Un seul fichier chiffré (AES-256-GCM, passphrase PBKDF2) pour tout :
          historique complet des projets BeatCrew (toutes les versions, conflits
          compris), samples, workspace CrewOS avec audio, ET le cerveau complet :
          tes verdicts garder/retoucher/jeter, ton goût appris, la mémoire
          épisodique, tes préférences déclarées et exclusions. La restauration
          fusionne historique et cerveau en union idempotente (rien écrasé,
          rien compté double, restaurer deux fois ne change rien) et conserve
          un snapshot du workspace actuel. Les anciennes sauvegardes sans
          cerveau restent lisibles et le disent. La passphrase n’est stockée
          nulle part : perdue, le fichier est irrécupérable.
        </p>
        <p className="muted small" role="status">
          {lastTotalBackup
            ? `Dernière sauvegarde totale exportée depuis cet appareil : ${new Date(lastTotalBackup).toLocaleString('fr-FR')}.`
            : 'Aucune sauvegarde totale exportée depuis cet appareil pour le moment.'}
          {' '}L’export ne peut pas être automatique : il lui faut ta passphrase et un endroit où ranger le fichier.
        </p>
        <label>
          Passphrase de la sauvegarde (8+ caractères)
          <input
            type="password" value={totalPass} autoComplete="new-password"
            onChange={(e) => setTotalPass(e.target.value)}
            aria-label="Passphrase de la sauvegarde totale"
          />
        </label>
        <div className="card-actions">
          <button className="btn primary" disabled={totalPass.length < 8} onClick={() => void exportTotalBackup()}>
            ⬆ Exporter la sauvegarde totale chiffrée
          </button>
          <button className="btn" disabled={totalPass.length < 8} onClick={() => totalRef.current?.click()}>
            ⬇ Restaurer une sauvegarde totale
          </button>
          <input
            ref={totalRef} type="file" accept=".json,.encrypted.json,application/json" className="sr-only"
            aria-label="Choisir une sauvegarde totale chiffrée à restaurer"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void restoreTotalBackup(f); e.target.value = ''; }}
          />
          <label className="btn">
            ✓ Vérifier sans restaurer
            <input
              type="file" accept=".json,.encrypted.json,application/json" className="sr-only"
              aria-label="Choisir une sauvegarde totale chiffrée à vérifier"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void verifyTotalBackup(f); e.target.value = ''; }}
            />
          </label>
        </div>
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
          <button className="btn primary" onClick={() => void exportFullBackup()}>
            ⬆ Exporter le backup complet
          </button>
          <button className="btn" onClick={() => backupRef.current?.click()}>
            ⬇ Restaurer un backup
          </button>
          <input
            ref={backupRef} type="file" accept=".json,application/json" className="sr-only"
            aria-label="Choisir un backup complet à restaurer"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFullBackup(f); e.target.value = ''; }}
          />
          <button className="btn" onClick={() => void showQuota()}>Quota de stockage</button>
          <button className="btn" onClick={() => void restorePreRestoreSnapshot()}>
            ↩ Restaurer le snapshot pré-restauration
          </button>
          <button className="btn" onClick={() => void reloadFromStorage()}>
            ⟳ Recharger depuis le stockage
          </button>
          {persistenceStatus?.phase === 'conflict' && (
            <button className="btn" onClick={() => void exportConflictState()}>
              ⬆ Exporter l’état en conflit
            </button>
          )}
          {(persistenceStatus?.quarantineCount ?? 0) > 0 && (
            <>
              <button className="btn" onClick={() => void exportQuarantine()}>Exporter la quarantaine</button>
              <button className="btn danger" onClick={() => void purgeQuarantine()}>Purger la quarantaine</button>
            </>
          )}
          {persistenceStatus?.phase === 'readonly-future' && (
            <button
              className="btn danger"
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

      <CollabPanel projects={syncProjects} onImported={refreshSync} />

      <Suspense fallback={<p className="muted">Chargement du relais chiffré…</p>}>
        <RelayPanel projects={syncProjects} onSynced={refreshSync} />
      </Suspense>

      <Suspense fallback={<p className="muted">Chargement de la sauvegarde scellée…</p>}>
        <SealedBackupPanel onRestored={refreshSync} />
      </Suspense>

      <section className="panel" aria-label="Bundle du workspace">
        <h2>📦 Bundle du workspace CrewOS</h2>
        <p>
          Sauvegarde/restauration complète des métadonnées (samples, idées, notes,
          tâches, releases, apprentissage). Les blobs audio restent sur l’appareil
          d’origine ; les clés API ne sont jamais incluses.
        </p>
        <div className="card-actions">
          <button className="btn primary" onClick={exportWorkspace}>⬆ Exporter le bundle</button>
          <button className="btn" onClick={() => bundleRef.current?.click()}>⬇ Importer un bundle</button>
          <input
            ref={bundleRef} type="file" accept=".json,application/json" className="sr-only"
            aria-label="Choisir un bundle CrewOS à importer"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void importWorkspace(f); e.target.value = ''; }}
          />
          <button
            className="btn danger"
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
                    <button className="btn small ghost" onClick={() => navigate('samplevault', f.refId)}>
                      Voir le sample
                    </button>
                  )}
                  <button
                    className="btn small danger"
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
