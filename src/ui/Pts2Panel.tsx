// Surfaces points 1-4 (2026-12-17) : album automatique, fusion de genres
// au curseur, téléphone comme instrument, voix fredonnée / rythme tapé.
// Automatique partout : un geste lance, les agents décident du reste ;
// chaque réglage reste touchable. Mobile et PC : même grille responsive.
import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { errorFr, frNum } from '../core/util';
import { GENRES } from '../agents/genres';
import type { Brief } from '../agents/types';
import { engine } from '../audio/engine/engine';
import {
  applyHumToProject, applyTapToProject, humToMelody, tapsToBeat, type TapHit,
} from '../audio/hum-tap';
import { decodeAudioFile, MicRecorder } from '../audio/io';
import {
  sensorAvailability, SensorInstrument, tiltPitch, type TiltParams,
} from '../audio/sensors';
import { pickFile } from '../platform';
import { generateAlbum, generateBeat, openStoredProject, rateStoredProject, stopCrew } from '../state/session';
import { useStore } from '../state/store';
import { ALL_MUSIC_BLUEPRINTS } from '../unified/musicBlueprints';
import { formatClock } from '../core/project';
import './pts2.css';
import { Btn, Chip } from './Chip';

interface Props {
  genre: string;
  mood: string;
  energy: number;
  complexity: number;
}

function DosageSlider(props: {
  labelA: string; labelB: string; mix: number; onChange: (mix: number) => void;
}) {
  const pctB = Math.round(props.mix * 100);
  return (
    <div className="slider pts2-dosage">
      <span>{props.labelA} {100 - pctB} %</span>
      <input
        type="range" min={0} max={1} step={0.05} value={props.mix}
        onChange={(e) => props.onChange(+e.target.value)}
        aria-label={`Dosage ${props.labelA} / ${props.labelB}`}
        aria-valuetext={`${100 - pctB} % ${props.labelA}, ${pctB} % ${props.labelB}`}
      />
      <span className="val">{props.labelB} {pctB} %</span>
    </div>
  );
}

export function Pts2Panel({ genre, mood, energy, complexity }: Props) {
  const busy = useStore((s) => s.busy);
  const busyLabel = useStore((s) => s.busyLabel);
  const project = useStore((s) => s.project);
  const patternId = useStore((s) => s.patternId);
  const [message, setMessage] = useState('');
  // Audit inf14 : les 4 cartes vivaient dépliées en permanence sous
  // le brief (21 boutons visibles sur l'écran Créer froid, avant même
  // d'avoir un morceau). Repliées, résumé = état réel, contenu monté
  // seulement ouvert ; tout l'état (album, fusion, capteurs,
  // fredonnement) vit ici, fermer/rouvrir ne perd rien. Les ancres
  // panneau-album / panneau-fusion ouvrent le <details> (seek shell).
  const [openCards, setOpenCards] = useState<Record<string, boolean>>({});
  // inf23 a11y : lire `open` AVANT setState — l'updater peut tourner
  // après la fin du dispatch, currentTarget vaut alors null et
  // l'ouverture d'une carte (album/fusion…, ou ancre shell qui pose
  // el.open) crashait en console (« reading 'open' », mesuré harnais
  // details-ouverts aux 3 largeurs, jamais ouvert avant inf23).
  const cardToggle = (id: string) => (e: SyntheticEvent<HTMLDetailsElement>) => {
    const open = e.currentTarget.open;
    setOpenCards((o) => (o[id] === open ? o : { ...o, [id]: open }));
  };

  // ---- fusion
  const [fusionSource, setFusionSource] = useState('world:flamenco-celtique-balkan');
  const [fusionMix, setFusionMix] = useState(0.6);

  // ---- album
  const [albumCount, setAlbumCount] = useState(0); // 0 = auto (agents)
  const [albumFusion, setAlbumFusion] = useState(false);
  const [albumTracks, setAlbumTracks] = useState<Array<{ id: string; name: string; role: string; saved: boolean }>>([]);
  const [albumTitle, setAlbumTitle] = useState('');
  const [exporting, setExporting] = useState('');
  const [savedAlbums, setSavedAlbums] = useState<Array<{ title: string; trackIds: string[] }>>([]);
  const [albumVerdicts, setAlbumVerdicts] = useState<Record<string, boolean>>({});
  const verdictAlbumTrack = (id: string, liked: boolean) =>
    void rateStoredProject(id, liked).then((effective) => {
      if (effective !== undefined) setAlbumVerdicts((v) => ({ ...v, [id]: effective }));
    });
  useEffect(() => {
    let alive = true;
    void import('../state/album-export')
      .then((m) => m.discoverAlbums())
      .then((albums) => { if (alive) setSavedAlbums(albums); })
      .catch(() => { /* base indisponible : pas d'albums retrouvés, dit par l'absence */ });
    return () => { alive = false; };
  }, [albumTracks.length]);
  const exportAlbum = async (trackIds: string[], title?: string) => {
    setExporting('Préparation de l’export album…');
    try {
      const { exportAlbumZip } = await import('../state/album-export');
      const result = await exportAlbumZip(trackIds, {
        albumTitle: title,
        onProgress: (_done, _total, label) => setExporting(label),
      });
      setMessage(result.where
        ? `Album « ${result.albumTitle} » exporté en ZIP complet (${result.where}) : ${result.trackCount} titres WAV 24 bits, pochette, tracklist, playlist, crédits et manifeste. Durée totale ${formatClock(result.totalDurationSec)}${result.albumGainDb ? `, gain d’album commun ${result.albumGainDb} dB` : ''}.${result.warnings.length ? ` Notes : ${result.warnings.join(' ')}` : ''}`
        : 'Export album annulé.');
    } catch (e) {
      setMessage(`Export album impossible : ${errorFr(e)}`);
    } finally {
      setExporting('');
    }
  };
  // Si le style choisi devient la source de fusion (genre × même genre),
  // le select n'aurait plus d'option correspondante et la fusion serait
  // un non-sens : on retombe sur le monde par défaut, dit dans le libellé.
  const fusionEffective = fusionSource === genre ? 'world:flamenco-celtique-balkan' : fusionSource;
  const startAlbum = async () => {
    setAlbumTracks([]);
    try {
    const result = await generateAlbum({
      genre, mood, energy, complexity,
      ...(albumCount ? { trackCount: albumCount } : {}),
      // Extension récursive : l'album entier dans la fusion dosée ci-contre.
      ...(albumFusion ? {
        fusion: fusionEffective.startsWith('world:')
          ? { worldBlueprintId: fusionEffective.slice(6), mix: fusionMix }
          : { genreB: fusionEffective, mix: fusionMix },
      } : {}),
    });
    if (result) {
      setAlbumTitle(result.title);
      setAlbumTracks(result.tracks);
      setMessage(`Album « ${result.title} » prêt : ${result.tracks.length} titres dans Mes projets, le premier joue. Garde, retouche ou jette titre par titre.`);
    } else {
      setMessage('Album non fabriqué (équipe déjà au travail ou arrêt) : les titres déjà sauvegardés restent dans Mes projets, relance quand l’équipe est libre.');
    }
    } catch (e) {
      setMessage(`Album impossible : ${errorFr(e)} Les titres déjà sauvegardés restent dans Mes projets.`);
    }
  };

  const fusionLabelB = fusionEffective.startsWith('world:')
    ? ALL_MUSIC_BLUEPRINTS.find((b) => b.id === fusionEffective.slice(6))?.name ?? 'Monde'
    : GENRES.find((g) => g.id === fusionEffective)?.name ?? fusionEffective;
  const genreLabel = GENRES.find((g) => g.id === genre)?.name ?? genre;
  const startFusion = () => {
    const brief: Brief = {
      genre, mood, structure: 'song', sampling: 'auto', energy, complexity,
      fusion: fusionEffective.startsWith('world:')
        ? { worldBlueprintId: fusionEffective.slice(6), mix: fusionMix }
        : { genreB: fusionEffective, mix: fusionMix },
    };
    void generateBeat(brief);
  };

  // ---- téléphone-instrument
  const [sensorOn, setSensorOn] = useState(false);
  const [sensorMode, setSensorMode] = useState<'kit' | 'melodie'>('kit');
  const [tilt, setTilt] = useState<TiltParams | null>(null);
  const [hits, setHits] = useState(0);
  const [gestureRec, setGestureRec] = useState(false);
  const gestureTapsRef = useRef<TapHit[]>([]);
  const gestureRecRef = useRef(false);
  const sensorRef = useRef<SensorInstrument | null>(null);
  const modeRef = useRef(sensorMode);
  useEffect(() => { modeRef.current = sensorMode; }, [sensorMode]);
  const tiltRef = useRef<TiltParams | null>(null);

  const playShake = (velocity: number) => {
    const p = useStore.getState().project;
    if (gestureRecRef.current) {
      gestureTapsRef.current = [...gestureTapsRef.current.slice(-63), { t: performance.now(), velocity }];
    }
    if (modeRef.current === 'melodie') {
      const track = p.tracks.find((t) => t.role === 'melody') ?? p.tracks.find((t) => t.kind === 'synth');
      if (!track) { setMessage('Aucune piste mélodie/synthé dans ce projet : génère un morceau d’abord, la secousse n’a rien joué.'); return; }
      setHits((h) => h + 1);
      void engine.preview(track, tiltPitch(p.key, tiltRef.current?.degree ?? 3), velocity, 0.6);
    } else {
      const kit = p.tracks.filter((t) => t.kind === 'drum');
      const track = kit[hits % Math.max(1, kit.length)] ?? kit[0];
      if (!track) { setMessage('Aucune piste batterie dans ce projet : génère un morceau d’abord, la secousse n’a rien joué.'); return; }
      setHits((h) => h + 1);
      void engine.preview(track, 60, velocity, 0.4);
    }
  };
  const playShakeRef = useRef(playShake);
  useEffect(() => { playShakeRef.current = playShake; });

  const ensureSensor = (): SensorInstrument => {
    sensorRef.current ??= new SensorInstrument({
      onShake: (hit) => playShakeRef.current(hit.velocity),
      onTilt: (params) => {
        tiltRef.current = params;
        setTilt(params);
        engine.setLiveTilt(params.filter01, params.pan);
      },
      onError: (m) => setMessage(m),
    });
    return sensorRef.current;
  };

  const toggleSensors = async () => {
    const sensor = ensureSensor();
    if (sensorOn) {
      sensor.stop();
      engine.setLiveTilt(null);
      setSensorOn(false);
      setTilt(null);
      setMessage('Capteurs coupés, filtre/pan revenus au neutre.');
      return;
    }
    const ok = await sensor.start();
    setSensorOn(ok);
    if (ok) {
      setMessage('Téléphone-instrument actif : secoue pour frapper, penche en avant/arrière pour le filtre, gauche/droite pour le pan et la hauteur. À valider sur ton Xiaomi : seuils et latence réels.');
    }
  };

  useEffect(() => () => {
    sensorRef.current?.stop();
    engine.setLiveTilt(null);
  }, []);

  const availability = typeof window !== 'undefined' ? sensorAvailability() : null;

  // ---- fredonné / tapé
  const [recording, setRecording] = useState(false);
  const [humBusy, setHumBusy] = useState('');
  const recorderRef = useRef<MicRecorder | null>(null);
  const [taps, setTaps] = useState<TapHit[]>([]);
  const [tapMessage, setTapMessage] = useState('');
  const [humNotes, setHumNotes] = useState<import('../core/types').Note[]>([]);

  const applyHum = async (audio: Parameters<typeof humToMelody>[0]) => {
    const p = useStore.getState().project;
    const hum = humToMelody(audio, { bpm: p.bpm, key: p.key });
    if (!hum.notes.length) {
      setMessage(hum.message);
      return;
    }
    const applied = applyHumToProject(p, patternId, hum.notes);
    setHumNotes(hum.notes);
    useStore.getState().replaceProject(applied.project);
    setMessage(`${hum.message} Posée sur « ${applied.trackName} » du pattern courant (annulable). Lance la lecture pour l’entendre dans le beat.`);
  };

  const toggleHumRecord = async () => {
    if (recording) {
      const recorder = recorderRef.current;
      recorderRef.current = null;
      setRecording(false);
      if (!recorder) return;
      setHumBusy('Transcription du fredonnement…');
      try {
        await applyHum(await recorder.stop());
      } catch (e) {
        setMessage(errorFr(e));
      } finally {
        setHumBusy('');
      }
      return;
    }
    if (!MicRecorder.supported()) {
      setMessage('Micro non disponible ici : importe un fichier audio fredonné à la place.');
      return;
    }
    const recorder = new MicRecorder();
    recorder.maxDurationSec = 30;
    recorder.onMaxDuration = () => void toggleHumRecord();
    try {
      await recorder.start();
      recorderRef.current = recorder;
      setRecording(true);
      setMessage('Fredonne ta mélodie (une seule voix, sans paroles à transcrire : seule la hauteur est lue), puis appuie sur Arrêter.');
    } catch (e) {
      setMessage(errorFr(e));
    }
  };

  const importHum = async () => {
    const files = await pickFile('audio/*,.wav,.mp3,.ogg,.flac,.m4a');
    if (!files[0]) return;
    setHumBusy('Transcription du fichier…');
    try {
      await applyHum(await decodeAudioFile(files[0]));
    } catch (e) {
      setMessage(errorFr(e));
    } finally {
      setHumBusy('');
    }
  };

  const tapPad = (pressure?: number) => {
    const velocity = pressure !== undefined && pressure > 0 && pressure !== 0.5 ? pressure : undefined;
    setTaps((prev) => [...prev.slice(-63), { t: performance.now(), velocity }]);
  };

  const applyTaps = () => {
    const result = tapsToBeat(taps);
    if (!Object.keys(result.byRole).length) {
      setTapMessage(result.message);
      return;
    }
    const p = useStore.getState().project;
    const applied = applyTapToProject(p, patternId, result);
    useStore.getState().replaceProject(applied.project);
    setTapMessage(`${result.message}${applied.missingRoles.length ? ` Voix absentes du kit actuel : ${applied.missingRoles.join(', ')} (frappes non posées).` : ''} (annulable)`);
    setTaps([]);
  };

  return (
    <section className="pts2" aria-label="Album, fusion, téléphone-instrument, fredonné et tapé">
      <div className="pts2-grid">
        <details className="card pts2-card cv-fold" id="panneau-album" tabIndex={-1} aria-label="Album automatique"
          open={!!openCards.album} onToggle={cardToggle('album')}>
          <summary><span>Album complet automatique</span>
            <span className="cv-fold-value">{albumTracks.length ? `${albumTracks.length} titres prêts` : savedAlbums.length ? `${savedAlbums.length} album${savedAlbums.length > 1 ? 's' : ''} dans Mes projets` : '8 à 12 titres, les agents décident'}</span>
          </summary>
          {!!openCards.album && (<>
          <p className="tiny muted">
            8 à 12 titres cohérents décidés seuls : arc ouverture → sommets → interludes →
            clôture, même univers ({genreLabel}, {mood}), tonique commune, chaque titre
            produit puis sauvegardé dans Mes projets. Le premier s’ouvre et joue.
          </p>
          <div className="row wrap" role="group" aria-label="Nombre de titres">
            <Chip on={albumCount === 0} onClick={() => setAlbumCount(0)}>Auto (agents)</Chip>
            {[8, 10, 12].map((n) => (
              <Chip key={n} on={albumCount === n} onClick={() => setAlbumCount(n)}>{n} titres</Chip>
            ))}
            <Chip on={albumFusion} onClick={() => setAlbumFusion(!albumFusion)}>
              Album en fusion {genreLabel} × {fusionLabelB} ({Math.round(fusionMix * 100)} %)
            </Chip>
          </div>
          {busy ? (
            <Btn cls="danger" onClick={() => stopCrew()}>
              <span className="spinner" /> Arrêter — {busyLabel || 'équipe au travail'}
            </Btn>
          ) : (
            <Btn cls="primary" onClick={() => void startAlbum()}>Fabriquer l’album</Btn>
          )}
          <p className="tiny muted">Durée : un vrai morceau complet par titre, selon l’appareil. Les titres déjà faits restent sauvegardés si tu arrêtes.</p>
          {albumTracks.length > 0 && (
            <>
            <div className="row wrap">
              <Btn cls="primary" disabled={!!exporting || albumTracks.some((t) => !t.saved)}
                title={albumTracks.some((t) => !t.saved) ? 'Un titre non sauvegardé bloque l’export complet' : undefined}
                onClick={() => void exportAlbum(albumTracks.map((t) => t.id), albumTitle || undefined)}>
                💿 Exporter l’album complet (ZIP)
              </Btn>
              {exporting && <span className="tiny muted" role="status">{exporting}</span>}
            </div>
            <p className="tiny muted">
              ZIP complet : chaque titre en WAV 24 bits filigrané, gain d’album commun
              (l’arc et les interludes gardent leur dynamique), pochette, tracklist,
              playlist M3U, crédits/licence et manifeste avec empreintes.
              {albumTracks.some((t) => !t.saved) ? ' Un titre non sauvegardé bloque l’export : il serait absent du ZIP, on ne fait pas semblant.' : ''}
            </p>
            <ol className="pts2-tracklist">
              {albumTracks.map((t) => (
                <li key={t.id} className="pts2-track-row">
                  <button className="chip pts2-track-open" disabled={!t.saved} onClick={() => void openStoredProject(t.id)} title={t.saved ? 'Ouvrir ce titre' : 'Non sauvegardé'}>
                    {t.name.replace(/^.*— /, '')} · {t.role}{t.saved ? '' : ' (non sauvegardé)'}
                  </button>
                  {t.saved && (
                    <span className="pts2-verdicts">
                      {([[true, 'Garder'], [false, 'Pas pour moi']] as const).map(([liked, label]) => (
                        <Chip key={label} on={albumVerdicts[t.id] === liked}
                          onClick={() => verdictAlbumTrack(t.id, liked)}>{label}</Chip>
                      ))}
                    </span>
                  )}
                </li>
              ))}
            </ol>
            <p className="tiny muted">Rien n’est supprimé.</p>
            </>
          )}
          {albumTracks.length === 0 && savedAlbums.length === 0 && (
            <p className="tiny muted">Aucun album pour l’instant.</p>
          )}
          {savedAlbums.length > 0 && (
            <div className="row wrap" role="group" aria-label="Albums dans Mes projets">
              <span className="tiny muted">Albums déjà dans Mes projets :</span>
              {savedAlbums.map((a) => (
                <button key={a.title} className="chip" disabled={!!exporting}
                  onClick={() => void exportAlbum(a.trackIds, a.title)}>
                  💿 {a.title} ({a.trackIds.length} titres) — exporter
                </button>
              ))}
            </div>
          )}
        </>)}
        </details>

        <details className="card pts2-card cv-fold" id="panneau-fusion" tabIndex={-1} aria-label="Fusion de genres"
          open={!!openCards.fusion} onToggle={cardToggle('fusion')}>
          <summary><span>Fusion de genres au curseur</span>
            <span className="cv-fold-value">{genreLabel} × {fusionLabelB} ({Math.round(fusionMix * 100)} %)</span>
          </summary>
          {!!openCards.fusion && (<>
          <p className="tiny muted">
            {genreLabel} × une autre source, dosée. Genre × genre : profils interpolés
            (tempo, batterie, gammes, mix). Monde × genre (flamenco×trap, raga×drill) :
            le système monde porte échelle/cycle/forme, le kit {genreLabel} revient en
            densité dosée dessous.
          </p>
          <div className="field">
            <label htmlFor="pts2-fusion-source">Seconde source</label>
            <select id="pts2-fusion-source" value={fusionEffective} onChange={(e) => setFusionSource(e.target.value)}>
              <optgroup label="Musique du monde (blueprints profonds)">
                {ALL_MUSIC_BLUEPRINTS.map((b) => (
                  <option key={b.id} value={`world:${b.id}`}>{b.name}</option>
                ))}
              </optgroup>
              <optgroup label="Genres">
                {GENRES.filter((g) => g.id !== genre).map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </optgroup>
            </select>
          </div>
          <div className="row wrap" role="group" aria-label="Fusions toutes prêtes">
            {[
              { label: 'Flamenco', source: 'world:flamenco-celtique-balkan', mix: 0.6 },
              { label: 'Raga', source: 'world:inde', mix: 0.6 },
              { label: 'Maqâm', source: 'world:maghreb-levant', mix: 0.55 },
              { label: 'Afrobeats', source: 'afrobeats', mix: 0.5 },
            ].map((preset) => {
              // Le libellé suit le style réellement choisi (jamais « × trap »
              // quand le style est autre), et une source = style bascule.
              const source = preset.source === genre ? 'trap' : preset.source;
              const labelB = source === preset.source ? preset.label
                : GENRES.find((g) => g.id === source)?.name ?? source;
              return (
              <button key={preset.label} className="chip" onClick={() => { setFusionSource(source); setFusionMix(preset.mix); }}>
                {labelB} × {genreLabel}
              </button>
              );
            })}
          </div>
          <DosageSlider labelA={genreLabel} labelB={fusionLabelB} mix={fusionMix} onChange={setFusionMix} />
          <Btn cls="primary" disabled={busy} onClick={startFusion}
            title={busy ? 'Équipe déjà au travail' : undefined}>
            {busy ? 'Équipe au travail…' : `Générer la fusion ${genreLabel} × ${fusionLabelB}`}
          </Btn>
          <p className="tiny muted">Aussi au prompt : « flamenco × trap », « drill + raga 70 % ».</p>
        </>)}
        </details>

        <details className="card pts2-card cv-fold" aria-label="Téléphone comme instrument"
          open={!!openCards.capteurs} onToggle={cardToggle('capteurs')}>
          <summary><span>Téléphone comme instrument</span>
            <span className="cv-fold-value">{sensorOn ? 'Capteurs actifs' : gestureRec ? 'Enregistrement des secousses…' : 'Secousse = frappe, inclinaison = filtre'}</span>
          </summary>
          {!!openCards.capteurs && (<>
          <p className="tiny muted">
            Secousse = frappe, inclinaison avant/arrière = filtre master,
            gauche/droite = pan + hauteur dans la gamme du projet.
            {availability?.status === 'unavailable'
              ? ` Ici : ${availability.reason}`
              : ' Capteurs exposés ici ; seuils et latence à valider sur ton Xiaomi dans l’app installée.'}
          </p>
          <div className="row wrap" role="group" aria-label="Mode de frappe">
            <Chip on={sensorMode === 'kit'} onClick={() => setSensorMode('kit')}>Secousse = kit</Chip>
            <Chip on={sensorMode === 'melodie'} onClick={() => setSensorMode('melodie')}>Secousse = mélodie</Chip>
          </div>
          <div className="row wrap">
            <button className={`btn ${sensorOn ? 'danger' : 'primary'}`} onClick={() => void toggleSensors()}>
              {sensorOn ? 'Couper les capteurs' : 'Activer les capteurs'}
            </button>
            <Btn onClick={() => { ensureSensor().simulateShake(0.85); }}>
              Simuler une secousse (test PC)
            </Btn>
          </div>
          <div className="slider">
            <span>Simuler inclinaison</span>
            <input
              type="range" min={-60} max={60} step={1} defaultValue={0}
              aria-label="Simuler l’inclinaison gauche/droite"
              onChange={(e) => ensureSensor().simulateTilt(45 + (+e.target.value) / 2, +e.target.value)}
            />
            <span className="val">{tilt ? `filtre ${Math.round(tilt.filter01 * 100)} % · pan ${frNum(tilt.pan, 2)}` : 'neutre'}</span>
          </div>
          <div className="row wrap">
            <Chip
              on={gestureRec}
              onClick={() => {
                if (gestureRec) {
                  gestureRecRef.current = false;
                  setGestureRec(false);
                  const result = tapsToBeat(gestureTapsRef.current);
                  gestureTapsRef.current = [];
                  if (Object.keys(result.byRole).length) {
                    const p = useStore.getState().project;
                    const applied = applyTapToProject(p, patternId, result);
                    useStore.getState().replaceProject(applied.project);
                    setMessage(`Secousses enregistrées → pattern : ${result.message} (annulable)`);
                  } else {
                    setMessage(result.message);
                  }
                } else {
                  gestureTapsRef.current = [];
                  gestureRecRef.current = true;
                  setGestureRec(true);
                  setMessage(sensorOn ? 'Enregistrement des secousses : secoue ton rythme, puis appuie à nouveau pour l’orchestrer dans le pattern courant.' : 'Enregistrement armé, mais les capteurs sont coupés : active-les (ou utilise « Simuler une secousse » sur PC), secoue ton rythme, puis appuie à nouveau pour l’orchestrer.');
                }
              }}
            >
              {gestureRec ? 'Arrêter et orchestrer les secousses' : 'Enregistrer les secousses → pattern'}
            </Chip>
          </div>
          <p className="tiny muted">
            {hits} frappe{hits > 1 ? 's' : ''} jouée{hits > 1 ? 's' : ''}. Si une automation master dessinée joue, elle prime
            sur l’inclinaison pendant la lecture.
          </p>
        </>)}
        </details>

        <details className="card pts2-card cv-fold" aria-label="Fredonner ou taper"
          open={!!openCards.fredonner} onToggle={cardToggle('fredonner')}>
          <summary><span>Fredonner / taper → mélodie et beat</span>
            <span className="cv-fold-value">{recording ? 'Enregistrement du fredonnement…' : taps.length ? `${taps.length} frappe${taps.length > 1 ? 's' : ''} tapée${taps.length > 1 ? 's' : ''}` : 'Micro ou pad de rythme'}</span>
          </summary>
          {!!openCards.fredonner && (<>
          <p className="tiny muted">
            Fredonne une mélodie : transcrite, recalée sur la gamme de « {project.name} »,
            posée sur la piste mélodie du pattern courant. Ou tape un rythme : orchestré
            en kick/snare/hat automatiquement. Aucune parole lue, monophonique.
          </p>
          <div className="row wrap">
            <button className={`btn ${recording ? 'danger' : 'primary'}`} disabled={!!humBusy} onClick={() => void toggleHumRecord()}>
              {recording ? 'Arrêter et transcrire' : 'Fredonner au micro'}
            </button>
            <Btn disabled={!!humBusy || recording} onClick={() => void importHum()}>
              Importer un fredonnement…
            </Btn>
            {humBusy && <span className="tiny"><span className="spinner" /> {humBusy}</span>}
          </div>
          <button
            type="button"
            className="pts2-tappad"
            onPointerDown={(e) => tapPad(e.pressure)}
            onClick={(e) => { if (e.detail === 0) tapPad(); }}
            aria-label={`Tape ton rythme ici — pad de rythme, ${taps.length} frappe${taps.length > 1 ? 's' : ''}`}
          >
            Tape ton rythme ici
            <span>{taps.length} frappe{taps.length > 1 ? 's' : ''}</span>
          </button>
          <div className="row wrap">
            <Btn cls="primary" disabled={taps.length < 2} onClick={applyTaps}>
              Orchestrer ce rythme
            </Btn>
            <Btn cls="ghost" disabled={!taps.length} onClick={() => setTaps([])}>Effacer</Btn>
          </div>
          {humNotes.length > 0 && (
            <button
              className="btn"
              disabled={busy}
              onClick={async () => {
                // Extension récursive : la crew compose un morceau complet
                // dans la tonalité/tempo actuels, puis ta mélodie fredonnée
                // devient le hook du premier pattern.
                const before = useStore.getState().project;
                await generateBeat({
                  genre, mood, structure: 'song', sampling: 'auto', energy, complexity,
                  bpm: Math.round(before.bpm), key: before.key,
                }, false);
                const made = useStore.getState().project;
                if (made.id !== before.id) {
                  const applied = applyHumToProject(made, made.patterns[0]!.id, humNotes);
                  useStore.getState().replaceProject(applied.project);
                  setMessage('Morceau complet arrangé par la crew autour de ta mélodie fredonnée (hook du premier pattern, éditable).');
                }
              }}
            >
              La crew arrange un morceau complet autour
            </button>
          )}
          {tapMessage && <p className="tiny" role="status">{tapMessage}</p>}
        </>)}
        </details>
      </div>
      {message && <p className="tiny pts2-message" role="status">{message}</p>}
    </section>
  );
}
