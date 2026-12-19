import { useEffect, useRef, useState } from 'react';
import { GENRES } from '../../agents/genres';
import { keyLabel } from '../../core/theory';
import { formatClock, songDurationSeconds } from '../../core/project';
import { toast, useStore } from '../../state/store';
import { db, type ProjectInfo } from '../../state/db';
import { assertImportSize, checkWatermark, exportLossless, exportMidi, exportMp3, exportOneTap, exportProRelease, exportProjectFile, exportStems, exportWav, exportDawBundle, exportMusicXml, importAudio, MAX_PROJECT_FILE_BYTES, STEMS_EXPORT_NOTE } from '../../state/files';
import { LOUDNESS_PRESETS, PLATFORM_PRESETS, type AnyLoudnessPresetId } from '../../audio/loudness-presets';
import { importMidiToProject } from '../../audio/midi-import';
import { deleteStoredProject, importProject, newEmptyProject, openStoredProject, recoverProjectConflict, saveNow } from '../../state/session';
import { pickFile, platform, confirmAction } from '../../platform';
import { Icon } from '../Icon';
import { StudioHero } from '../StudioHero';
import { formatBytesFr } from '../format';
import { clamp, errorFr } from '../../core/util';
import { Btn } from '../Chip';


export function ProjectView() {
  const project = useStore((s) => s.project);
  const playMode = useStore((s) => s.playMode);
  const patternId = useStore((s) => s.patternId);
  const [list, setList] = useState<ProjectInfo[] | null>(() => (db.available() ? null : []));
  const [listError, setListError] = useState(false);
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  // Un seul preset plateforme pour tous les exports morceau (WAV, MP3,
  // FLAC, Ogg, un tap, pro) : défaut Spotify cohérent partout.
  const [loudness, setLoudness] = useState<AnyLoudnessPresetId | ''>('spotify');
  const platformPreset: AnyLoudnessPresetId = loudness || 'spotify';
  const [oneTapReport, setOneTapReport] = useState<string[]>([]);
  const [midiReport, setMidiReport] = useState<string[]>([]);
  const onErr = (m: string) => toast(m, 'error');
  const onOk = (m: string) => toast(m);
  // Une seule action à la fois (lot fiab3) : exporter + importer en
  // parallèle écrasaient busy/progress et le premier finally éteignait
  // l'indicateur du second, encore en cours.
  const busyRef = useRef('');
  const refreshToken = useRef(0);

  const refresh = () => {
    // Vide ≠ erreur ≠ chargement (ent-fiab) : avant, un échec de
    // lecture affichait « Aucun projet enregistré », faux et alarmant.
    if (!db.available()) return;
    // Jeton anti-course : une lecture lente d'avant un changement de
    // projet ne doit pas réafficher l'ancienne liste par-dessus.
    const token = ++refreshToken.current;
    void db.listProjects()
      .then((l) => { if (refreshToken.current === token) { setList(l); setListError(false); } })
      .catch(() => { if (refreshToken.current === token) { setList([]); setListError(true); } });
  };
  useEffect(refresh, [project.id]);

  const run = async (label: string, fn: () => Promise<string | null | void>) => {
    if (busyRef.current) {
      toast(`Déjà en cours : ${busyRef.current} Attends sa fin, rien n’a été lancé en double.`, 'error');
      return;
    }
    busyRef.current = label;
    setBusy(label);
    try {
      const where = await fn();
      if (where) toast(`Fichier ${where}.`);
    } catch (e) {
      toast(errorFr(e), 'error');
    } finally {
      busyRef.current = '';
      setBusy('');
      setProgress(null);
    }
  };

  const seconds = songDurationSeconds(project);
  const genre = GENRES.find((g) => g.id === project.genre);

  return (
    <div className="view sb-view sb-project">
      <StudioHero eyebrow="Projet · Exporter et partager" title="Projet"
        guide="Le WAV du morceau est l’action principale ; MP3, stems, MIDI et fichier projet sont juste en dessous, rendus sur l’appareil." crew={['master', 'producer']}>
        <span className="sb-stats">{project.name} · {formatClock(seconds)} · {Math.round(project.bpm)} BPM</span>
      </StudioHero>
      <div className="grid2 sb-project-grid">
        <div className="card col sb-card sb-proj-info">
          <h2 className="h3">Ce projet</h2>
          <input className="input" value={project.name} onChange={(e) => useStore.getState().update((p) => { p.name = e.target.value; }, { coalesce: 'pname' })}
            onBlur={() => { if (!project.name.trim()) useStore.getState().update((p) => { p.name = 'Morceau sans titre'; }); }}
            aria-label="Nom du projet" />
          <dl className="kv">
            <dt>Style</dt><dd>{project.crew?.free?.label ?? genre?.name ?? 'libre'}{project.crew?.free ? '' : project.mood ? ` · ${project.mood}` : ''}</dd>
            {project.crew?.vision && <><dt>Direction</dt><dd>{project.crew.vision.lane} · {project.crew.vision.color.join(', ')}</dd></>}
            <dt>Tempo</dt><dd>{Math.round(project.bpm)} BPM · swing {Math.round(project.swing)} %{project.swingUnit === 2 ? ' (croches)' : ''}</dd>
            <dt>Tonalité</dt><dd>{keyLabel(project.key)}</dd>
            <dt>Pistes</dt><dd>{project.tracks.length} · {project.patterns.length} patterns · {project.sections.length} sections</dd>
            <dt>Durée</dt><dd>{formatClock(seconds)} · fichier exporté : {formatClock(seconds + 2)} (+ 2 s de queue d’effets)</dd>
            {project.crew?.review && <><dt>Écoute</dt><dd>{Object.entries(project.crew.review).map(([k, v]) => `${k} ${v}`).join(' · ')}</dd></>}
          </dl>
          {project.crew?.vision && <p className="small muted">Signature : {project.crew.vision.signature}.</p>}
          <div className="row wrap">
            <Btn cls="small" disabled={!!busy} onClick={() => void run('Nouveau projet…', async () => { await saveNow(); await newEmptyProject(); })}><Icon name="plus" /> Nouveau projet vide</Btn>
          </div>
        </div>

        <div className="card col sb-card sb-proj-export">
          <h2 className="h3">Exporter</h2>
          <p className="small muted">Le rendu se fait sur l’appareil{platform.isAndroid ? ', puis Android propose de l’enregistrer ou de l’envoyer' : ''}.</p>
          <div className="row wrap sb-export-grid" style={{ gap: 8 }}>
            <button id="sortie-pro-projet" className="btn primary" style={{ flex: '1 1 100%', minHeight: 56 }} disabled={!!busy} onClick={() => void run('Export un tap vérifié…', async () => {
              const { where, report } = await exportOneTap(project, platformPreset, onErr, onOk);
              setOneTapReport([
                report.message,
                report.sourceNote,
                ...report.files.map((f) => `${f.name} (${formatBytesFr(f.bytes)}) : ${f.checks.join(' · ')}`),
              ]);
              return where;
            })}><Icon name="download" /> Export un tap : WAV + MP3 + FLAC + pochette (vérifié)</button>
            <Btn cls="primary" style={{ flex: '1 1 100%', minHeight: 56 }} disabled={!!busy} onClick={() => void run('Sortie pro prête à publier…', async () => {
              const { where, bundle } = await exportProRelease(project, platformPreset, onErr, onOk);
              setOneTapReport([
                bundle.message,
                ...bundle.readiness.checks.map((c) => `${c.status === 'ok' ? '✅' : c.status === 'warning' ? '⚠️' : '⛔'} ${c.label} : ${c.detail}`),
              ]);
              return where;
            })}><Icon name="download" /> Sortie pro : prêt à publier (pochette 3000, promo, droits, checklist)</Btn>
            {/* Exports secondaires factorisés (lot fiab3, budget bundle) :
                même bouton, même garde busy, seules l'action et l'icône changent. */}
            {([
              ['WAV du morceau', 'Rendu du morceau…', 'download', () => exportWav(project, 'song', undefined, 24, onErr, onOk, { loudness: loudness || null })],
              ['MP3 du morceau', 'Rendu et encodage MP3…', 'download', () => exportMp3(project, 'song', undefined, onErr, onOk, { loudness: loudness || null })],
              ['WAV pattern ×2 + queue', 'Rendu du pattern (×2 + queue)…', 'download', () => exportWav(project, 'pattern', patternId, 24, onErr, onOk)],
              ['Stems (ZIP)', 'Rendu des stems…', 'layers', () => exportStems(project, playMode, patternId, (d, t) => setProgress(t ? d / t : 0), onErr)],
              ['MIDI', 'MIDI…', 'piano', () => exportMidi(project, playMode, patternId)],
              ['Partition (MusicXML)', 'Partition…', 'piano', () => exportMusicXml(project, playMode, patternId)],
              ['Mode studio pro : bundle DAW (stems + MIDI global/par piste + partition + projet)', 'Bundle DAW pro (stems + MIDI + partition)…', 'layers', () => exportDawBundle(project, playMode, patternId, (d, t) => setProgress(t ? d / t : 0), onErr), true],
              ['FLAC du morceau', 'Rendu et encodage FLAC…', 'download', () => exportLossless(project, 'song', 'flac', undefined, { loudness: loudness || null }, onErr, onOk)],
              ['Ogg (FLAC) du morceau', 'Rendu et encodage Ogg FLAC…', 'download', () => exportLossless(project, 'song', 'ogg', undefined, { loudness: loudness || null }, onErr, onOk)],
              ['Fichier projet (.beatcrew)', 'Projet…', 'folder', () => exportProjectFile(project)],
            ] as Array<[string, string, string, () => Promise<string | null | void>, boolean?]>).map(([label, busyLabel, icon, fn, primary]) => (
              <button key={label} className={primary ? 'btn primary' : 'btn'}
                style={primary ? { flex: '1 1 100%', minHeight: 52 } : { flex: '1 1 160px', minHeight: 48 }}
                disabled={!!busy} onClick={() => void run(busyLabel, fn)}>
                <Icon name={icon} /> {label}
              </button>
            ))}
          </div>
          <div className="field">
            <label htmlFor="loudness-preset">Niveau de destination (tous les exports du morceau)</label>
            <select id="loudness-preset" value={loudness} onChange={(e) => setLoudness(e.target.value as AnyLoudnessPresetId | '')}>
              <optgroup label="Plateformes">
                {PLATFORM_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label} — {preset.source}</option>)}
              </optgroup>
              <optgroup label="Destinations génériques">
                {LOUDNESS_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
              </optgroup>
              <option value="">Aucun preset (plafond master, fichiers simples seulement)</option>
            </select>
            <p className="tiny muted">
              Le même preset s’applique au WAV, MP3, FLAC, Ogg, à l’export un tap et à la sortie pro :
              même morceau, même niveau, quel que soit le bouton. Défaut Spotify (−14 LUFS).
              {loudness
                ? ` ${[...PLATFORM_PRESETS, ...LOUDNESS_PRESETS].find((preset) => preset.id === loudness)?.note ?? ''}`
                : ' Sans preset, le plafond du master est respecté pour les fichiers simples ; un tap et sortie pro gardent Spotify.'}
              {' '}Gain vers la cible plafonné true-peak, sans limiteur caché : le rapport dit le niveau réellement obtenu.
              Le fichier exporté dure {formatClock(seconds + 2)} : morceau {formatClock(seconds)} + 2 s de queue d’effets.
              Ogg = conteneur Ogg avec codec FLAC sans perte (pas Vorbis).
            </p>
            <p className="tiny muted">
              Un tap = WAV 24 bits, MP3 320, FLAC, pochette générée et manifeste, métadonnées embarquées, sans paroles.
              Chaque fichier est relu et mesuré avant livraison ; le rapport ci-dessous dit ce qui a été vérifié.
            </p>
            {oneTapReport.length > 0 && (
              <ul className="feed mono" aria-label="Rapport d’export un tap">
                {oneTapReport.map((line, i) => <li key={i}><div className="feed-item static"><span>{line}</span></div></li>)}
              </ul>
            )}
          </div>
          {busy && (
            <div className="col">
              <div className="row small"><span className="spinner" /> {busy}</div>
              {progress !== null && <div className="progress" role="progressbar" aria-label="Progression" aria-valuemin={0} aria-valuemax={100} aria-valuenow={clamp(Math.round(progress * 100), 0, 100)}><i style={{ width: `${clamp(Math.round(progress * 100), 0, 100)}%` }} /></div>}
            </div>
          )}
          <p className="tiny muted">Stems, MIDI, partition et bundle DAW suivent le mode de lecture choisi en haut ({playMode === 'song' ? 'morceau' : 'pattern'}). MP3 à 320 kbit/s (encodeur LAME). L’export pattern joue le pattern 2 fois puis laisse 2 s de queue d’effets : ce n’est pas une boucle seamless à reboucler telle quelle dans un DAW. {STEMS_EXPORT_NOTE}</p>
          <p className="tiny muted">
            Chaque fichier audio exporté porte un filigrane inaudible et ses métadonnées indiquent qu’il a été créé avec des agents d’IA (règlement européen sur l’IA, art. 50). Le filigrane résiste au MP3, aux coupes et au changement de volume.{' '}
            <button className="link" disabled={!!busy} onClick={() => void pickFile('audio/*,.wav,.mp3,.ogg,.flac,.m4a').then((f) => void (f[0] && run('Recherche du filigrane…', async () => {
              const r = await checkWatermark(f[0]);
              toast(r.found ? `« ${f[0].name} » porte le filigrane BeatCrew (score ${r.score}).` : r.frames === 0 ? `« ${f[0].name} » : trop court ou silencieux pour être lu.` : `Pas de filigrane BeatCrew dans « ${f[0].name} » (score ${r.score}, seuil 6).`);
            })))}>Vérifier un fichier</button>
          </p>
        </div>

        <div className="card col sb-card sb-proj-import">
          <h2 className="h3">Importer</h2>
          <div className="row wrap">
            <Btn cls="small" disabled={!!busy} onClick={() => void pickFile('.beatcrew,application/zip').then((f) => f[0] && run('Ouverture…', async () => {
              assertImportSize(f[0], MAX_PROJECT_FILE_BYTES, 'un projet');
              await saveNow();
              await importProject(new Uint8Array(await f[0].arrayBuffer()));
              toast('Projet ouvert.');
            }))}>
              <Icon name="upload" /> Ouvrir un .beatcrew
            </Btn>
            <Btn cls="small" disabled={!!busy} onClick={() => void pickFile('audio/*,.wav,.mp3,.ogg,.flac,.m4a', true).then((f) => void (f.length > 0 && run('Import…', async () => {
              const m = await importAudio(f);
              toast(`${m.length} son${m.length > 1 ? 's' : ''} ajouté${m.length > 1 ? 's' : ''} au sampler.`);
            })))}>
              <Icon name="wave" /> Importer des sons
            </Btn>
            <Btn cls="small" disabled={!!busy} onClick={() => void pickFile('.mid,.midi,audio/midi,audio/x-midi').then((f) => void (f[0] && run('Import MIDI…', async () => {
              assertImportSize(f[0], MAX_PROJECT_FILE_BYTES, 'un fichier MIDI');
              const { project: imported, report } = importMidiToProject(new Uint8Array(await f[0].arrayBuffer()), f[0].name);
              await saveNow();
              useStore.getState().replaceProject(imported);
              setMidiReport([
                `${report.tracks} piste(s), ${report.notes} notes, ${report.bpm} BPM, ${report.tempoPoints} point(s) tempo, ${report.timeSigPoints} point(s) signature.`,
                ...report.assignments,
                ...report.warnings,
              ]);
              toast('MIDI importé et assigné automatiquement (undo disponible).');
            })))}>
              <Icon name="piano" /> Importer un MIDI
            </Btn>
          </div>
          {midiReport.length > 0 && (
            <div className="col" role="status" aria-label="Rapport d’import MIDI">
              <h3 className="h3">Assignation MIDI automatique</h3>
              <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
                {midiReport.map((line, i) => <li key={i}>{line}</li>)}
              </ul>
            </div>
          )}
          <div className="row wrap">
          </div>
        </div>
      </div>

      <div className="card col sb-card">
        <div className="row">
          <h2 className="h3 grow">Mes projets</h2>
          <span className="small muted">enregistrés automatiquement sur cet appareil</span>
        </div>
        {list === null && <div className="empty small" role="status">Lecture des projets enregistrés…</div>}
        {list !== null && list.length === 0 && (!db.available()
          ? <div className="empty small" role="alert">Stockage local indisponible sur cet appareil/navigateur : les projets ne peuvent pas être listés ni sauvegardés ici. Ton projet en cours reste utilisable pour cette session.</div>
          : listError
            ? <div className="empty small" role="alert">Lecture des projets impossible pour l’instant — ils ne sont pas perdus. <Btn cls="small" onClick={refresh}>Réessayer</Btn></div>
            : <div className="empty small">Aucun projet enregistré pour l’instant : ton projet en cours est sauvegardé automatiquement sur cet appareil dès sa première modification, puis il apparaîtra ici.</div>)}
        {(list ?? []).map((p) => (
          <div key={p.id} className="lib-item" style={{ cursor: 'default' }}>
            <Icon name="folder" size={18} />
            <div className="meta">
              <b>{p.name}{p.id === project.id ? ' (ouvert)' : ''}</b>
              <span className="tiny muted">{p.freeLabel ?? GENRES.find((g) => g.id === p.genre)?.name ?? 'libre'} · {Number.isFinite(p.bpm) && p.bpm > 0 ? `${Math.round(p.bpm)} BPM · ` : ''} {Number.isFinite(p.updatedAt) && p.updatedAt > 0 ? new Date(p.updatedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : 'date inconnue'}</span>
              {p.conflict && (
                <span className="tiny" role="alert">
                  ⚠️ Version d’un autre onglet conservée en conflit ({Number.isFinite(p.conflict.savedAt) && p.conflict.savedAt > 0 ? new Date(p.conflict.savedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : 'date inconnue'})
                  {p.conflictOnly ? ' — le projet a été supprimé ailleurs, seule cette version subsiste.' : ' — la version la plus récente ci-dessus n’a pas été écrasée.'}
                </span>
              )}
            </div>
            {p.conflict && (
              <Btn cls="small" disabled={!!busy} aria-label={`Récupérer la version en conflit de ${p.name} en copie`}
                onClick={() => void run('Récupération…', async () => { await recoverProjectConflict(p.id); refresh(); })}>
                Récupérer la version en conflit
              </Btn>
            )}
            {p.id !== project.id && !p.conflictOnly && (
              <>
                <Btn cls="small" disabled={!!busy} aria-label={`Ouvrir le projet ${p.name}`} onClick={() => void run('Ouverture…', async () => { await openStoredProject(p.id); })}>Ouvrir</Btn>
                <Btn cls="icon small danger" disabled={!!busy} aria-label={`Supprimer le projet ${p.name}`} onClick={() => {
                  // Supprime le projet puis purge ses samples orphelins
                  // (audit R7) ; ceux partagés avec un autre projet survivent.
                  if (confirmAction(`Supprimer « ${p.name} » ?`)) {
                    void deleteStoredProject(p.id)
                      .then(refresh)
                      .catch((e: unknown) => toast(errorFr(e), 'error'));
                  }
                }}><Icon name="trash" /></Btn>
              </>
            )}
            {p.conflictOnly && p.id !== project.id && (
              <Btn cls="icon small danger" disabled={!!busy} aria-label={`Supprimer définitivement la version en conflit de ${p.name}`} onClick={() => {
                if (confirmAction(`Supprimer définitivement la version en conflit de « ${p.name} » ?`)) {
                  void deleteStoredProject(p.id)
                    .then(refresh)
                    .catch((e: unknown) => toast(errorFr(e), 'error'));
                }
              }}><Icon name="trash" /></Btn>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
