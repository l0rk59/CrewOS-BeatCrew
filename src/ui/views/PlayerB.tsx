import { useRef, useState } from 'react';
import { GENRES } from '../../agents/genres';
import { formatClock, isEmptyProject, sectionSteps, stepPositionSeconds } from '../../core/project';
import type { Project } from '../../core/types';
import { keyLabel } from '../../core/theory';
import { exportMp3, exportWav } from '../../state/files';
import { toast, useStore } from '../../state/store';
import { usePlayhead } from '../hooks';
import { Icon } from '../Icon';
import { seekSong, stopPlayback, switchPlayMode, togglePlay } from '../Transport';
import './player-b.css';
import { coverBars, emptyPlayerLine, shortSectionLabel } from './player-b-helpers';
import { coverArt } from './cover-art';
import { banks } from '../../audio/banks';
import { useBanks } from '../hooks';
import { Btn, Tgl } from '../Chip';
import { clamp, errorFr, frNum } from '../../core/util';
import { requestUnifiedNavigate } from '../../unified/navigate-event';

/**
 * Lecteur musical direction B (premium, pièce centrale).
 * Branché sur le vrai moteur : lecture/pause réelle/reprise = togglePlay,
 * seek sections et scrub continu = seekSong (synchrone en lecture/pause,
 * cue à l'arrêt), position = usePlayhead, volume = master.volume du
 * projet, exports réels WAV/MP3. Aucun faux contrôle : pas de
 * précédent/suivant de titre (un seul morceau) — sections à la place.
 */
function fmt(project: Project, steps: number): string {
  return formatClock(stepPositionSeconds(project, steps));
}

export function PlayerB({ compact = false }: { compact?: boolean }) {
  const project = useStore((s) => s.project);
  const crewBusy = useStore((s) => s.busy);
  const playing = useStore((s) => s.playing);
  const paused = useStore((s) => s.paused);
  const starting = useStore((s) => s.starting);
  const cueStep = useStore((s) => s.cueStep);
  const cueMode = useStore((s) => s.cueMode);
  const playMode = useStore((s) => s.playMode);
  const pos = usePlayhead();
  const [busy, setBusy] = useState('');
  const [busyKind, setBusyKind] = useState('');
  // Ré-affiche l'étiquette source quand un pack finit de s'installer
  // pendant l'écoute (lot pcfix : installé ≠ en silence).
  useBanks();
  // Scrub en cours : la cible affichée prime sur le playhead jusqu'au relâcher.
  const [scrub, setScrub] = useState<number | null>(null);
  // Miroir synchrone : le commit (blur/relâcher) lit la dernière valeur,
  // pas la closure du rendu précédent — au clavier, keyup arrivait avant
  // le re-rendu et annulait le scrub (CI #12 : flèches sans effet).
  const scrubRef = useRef<number | null>(null);
  const lastLiveSeek = useRef(0);

  const starts: number[] = [];
  const total = project.sections.reduce((acc, s) => {
    starts.push(acc);
    return acc + sectionSteps(s, project.patterns.find((p) => p.id === s.patternId));
  }, 0);
  // Position affichée : scrub en cours, sinon playhead morceau, sinon cue.
  // Bornée au morceau (lot fiab3) : un cue posé sur un projet plus long
  // puis un morceau raccourci affichait « 3:12 sur 1:04 », curseur hors max.
  const shown = Math.min(Math.max(0, scrub ?? (playing && playMode === 'song' && pos >= 0
    ? pos
    : !playing && cueMode === 'song' && cueStep >= 0 ? cueStep : 0)), total);
  const curIdx = (playing && playMode === 'song') || scrub !== null || (!playing && cueMode === 'song')
    ? starts.reduce((acc, st, i) => (shown >= st ? i : acc), 0)
    : -1;
  const elapsed = shown;
  // Libre par défaut (ux3) : l'étiquette descriptive du mélange
  // remplace le nom de genre d'ancre — l'ancre est interne, pas une
  // étiquette imposée sur le lecteur d'Écouter.
  const genre = project.crew?.free?.label
    ?? GENRES.find((g) => g.id === project.genre)?.name ?? 'libre';

  const seek = (step: number) => seekSong(clamp(step, 0, Math.max(0, total - 1)), true);
  const scrubTo = (step: number) => {
    const v = clamp(step, 0, Math.max(0, total - 1));
    scrubRef.current = v;
    setScrub(v);
    // En lecture/pause morceau, le son suit le doigt (seek moteur throttlé) ;
    // à l'arrêt, le cue n'est posé qu'au relâcher.
    const now = performance.now();
    if (playing && playMode === 'song' && now - lastLiveSeek.current > 90) {
      lastLiveSeek.current = now;
      seekSong(v, false);
    }
  };
  const scrubCommit = () => {
    const v = scrubRef.current;
    if (v === null) return;
    scrubRef.current = null;
    seekSong(v, false);
    setScrub(null);
  };
  const jumpSection = (dir: -1 | 1) => {
    if (!project.sections.length) return;
    // À l'arrêt sans cue (curIdx -1), « suivante » va à la première
    // section, pas à la deuxième (lot inf12 : l'intro était sautée).
    const base = curIdx >= 0 ? curIdx : dir > 0 ? -1 : 0;
    const next = clamp(base + dir, 0, project.sections.length - 1);
    seek(starts[next]);
  };
  const run = async (kind: string, label: string, fn: () => Promise<string | null>) => {
    setBusyKind(kind);
    setBusy(label);
    try { const where = await fn(); if (where) toast(`Fichier ${where}.`); }
    catch (e) { toast(errorFr(e), 'error'); }
    finally { setBusy(''); setBusyKind(''); }
  };

  // Pochette générée des données réelles (inf11 = uxcap + pcfix) :
  // artwork du titre (initiales + fond plein déterministe, pcfix —
  // les barres seules lisaient comme un placeholder sur PC) ET
  // colonnes coverBars (uxcap : une par section, repli déterministe
  // coloré sans section, couleurs quasi noires remplacées — jamais
  // noire vide, capture Xiaomi). Hauteur définie dans player-b.css.
  // Volume unique borné (lot inf12) : le libellé affichait la valeur
  // brute (NaN possible, ou 12 dB pendant que le curseur plafonnait à 6).
  const volume = clamp(Number.isFinite(project.master.volume) ? project.master.volume : 0, -24, 6);
  const art = coverArt(project.name);
  const sourceSummary = banks.soundSourceSummary(project);
  const cover = coverBars(project.name, project.sections, project.tracks);

  // Premier lancement (audit vécu) : le projet de départ vide
  // (« Nouveau beat », 0:07 de silence) n'est pas un morceau. État
  // vide honnête et conscient de l'état (audit inf17) : pendant la
  // création, la bannière dit déjà le détail — le lecteur dit
  // seulement la conséquence (le morceau apparaîtra ici) et ne
  // propose pas « Créer un morceau » à une crew déjà au travail.
  // Crew au repos, un seul geste proposé : créer, sans affirmer
  // qu'elle crée à l'ouverture (faux en pause/erreur).
  if (isEmptyProject(project)) {
    return (
      <section className={`pb-player ${compact ? 'pb-compact' : ''}`} aria-label="Lecteur du morceau">
        <div className="pb-main">
          <span className="pb-eyebrow">Lecteur</span>
          <h2 className="pb-title">Aucun morceau pour l’instant</h2>
          <p className="pb-meta" role="status">{emptyPlayerLine(crewBusy)}</p>
          {!crewBusy && (
            <div className="pb-actions">
              <button className="btn" onClick={() => {
                useStore.getState().setView('agents');
                requestUnifiedNavigate({ beatView: 'agents' });
              }}>
                <Icon name="agents" /> Créer un morceau
              </button>
            </div>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className={`pb-player ${compact ? 'pb-compact' : ''}`} aria-label="Lecteur du morceau">
      <div className="pb-cover" aria-hidden="true" style={{ background: art.background }}>
        <span className="pb-cover-art">
          <b>{art.initials}</b>
          <small>{project.name}</small>
        </span>
        <span className="pb-cover-bars">
          {cover.map((c) => <i key={c.id} style={{ height: `${c.h}%`, background: c.color }} />)}
        </span>
      </div>
      <div className="pb-main">
        <span className="pb-eyebrow">Lecteur · {paused ? 'En pause' : playMode === 'song' ? 'Morceau entier' : 'Pattern en boucle'}</span>
        <h2 className="pb-title">{project.name}</h2>
        <p className="pb-meta">
          {[genre, project.crew?.free ? null : project.mood, `${Math.round(project.bpm)} BPM`, keyLabel(project.key), fmt(project, total), `${project.sections.length} section${project.sections.length > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}
        </p>
        {sourceSummary && <p className="pb-meta pb-source">{sourceSummary}</p>}

        {project.sections.length === 0 && (
          <p className="pb-meta" role="status">Aucune section à écouter pour l’instant : crée un morceau dans Créer, ou ajoute une section dans Studio → Morceau.</p>
        )}
        <div className="pb-progress" role="group" aria-label="Progression du morceau, touche une section pour y aller">
          {project.sections.map((s, i) => {
            const len = sectionSteps(s, project.patterns.find((p) => p.id === s.patternId));
            const fill = clamp((shown - starts[i]) / Math.max(1, len));
            return (
              <button key={s.id} className={`pb-seg ${i === curIdx ? 'on' : ''}`} style={{ flexGrow: len, flexShrink: len }}
                title={s.name}
                // WCAG 2.5.3 (label-in-name, run #24) : le nom accessible
                // commence par le libellé VISIBLE (« Refr. », « Cplt 1 »),
                // sinon axe label-content-name-mismatch ×5 (Agents/Morceau/
                // Mixeur) — l'abréviation DAW n'est pas dans « Refrain ».
                aria-label={`${shortSectionLabel(s.name)} — aller à la section ${s.name}, à ${fmt(project, starts[i])}`}
                onClick={() => seek(starts[i])}>
                <i style={{ width: `${fill * 100}%` }} />
                {/* Un seul libellé rendu (audit vécu : « BoucleBoucle »,
                    nom complet + abréviation dans le DOM). Abréviation
                    façon DAW, nom complet en title/aria-label. */}
                <span aria-hidden="true">{shortSectionLabel(s.name)}</span>
              </button>
            );
          })}
        </div>
        <input className="pb-scrub" type="range" min={0} max={Math.max(0, total - 1)} step={1} disabled={total === 0}
          value={Math.round(shown)}
          aria-label="Position dans le morceau"
          aria-valuetext={`${fmt(project, elapsed)} sur ${fmt(project, total)}${curIdx >= 0 ? `, section ${project.sections[curIdx].name}` : ''}`}
          style={{ background: `linear-gradient(to right, #2dd4bf ${total > 0 ? (shown / total) * 100 : 0}%, #0a0c11 ${total > 0 ? (shown / total) * 100 : 0}%)` }}
          onChange={(e) => scrubTo(+e.target.value)}
          onPointerUp={scrubCommit} onBlur={scrubCommit} />
        <div className="pb-times" aria-live="off">
          <span>{fmt(project, elapsed)}</span>
          <span>{paused ? 'En pause' : playing && playMode === 'pattern' ? 'Pattern en boucle' : curIdx >= 0 && (playing || scrub !== null || cueStep > 0) ? project.sections[curIdx].name : 'Prêt'}</span>
          <span>{total - elapsed > 0 ? `-${fmt(project, total - elapsed)}` : fmt(project, 0)}</span>
        </div>

        <div className="pb-controls">
          <button className="pb-skip" disabled={curIdx <= 0}
            aria-label={curIdx <= 0 ? 'Section précédente (déjà la première)' : 'Section précédente'}
            onClick={() => jumpSection(-1)}><Icon name="prev" size={26} /></button>
          <Tgl cls="pb-play" on={playing && !paused}
            aria-label={starting && !playing ? 'Préparation… Annuler le démarrage de la lecture' : paused ? 'Reprendre la lecture' : playing ? 'Mettre en pause' : cueStep > 0 && cueMode === 'song' ? `Écouter à partir de ${fmt(project, cueStep)}` : 'Écouter le morceau'} onClick={() => togglePlay()}>
            <Icon name={playing && !paused ? 'pause' : 'play'} size={34} />
            <span>{starting && !playing ? 'Préparation…' : paused ? 'Reprendre' : playing ? 'Pause' : 'Écouter'}</span>
          </Tgl>
          <button className="pb-skip" disabled={curIdx >= project.sections.length - 1}
            aria-label={curIdx >= project.sections.length - 1 ? 'Section suivante (déjà la dernière)' : 'Section suivante'}
            onClick={() => jumpSection(1)}><Icon name="next" size={26} /></button>
          {(playing || cueStep > 0) && (
            <button className="pb-skip pb-stop" aria-label="Arrêter et revenir au début" onClick={() => stopPlayback()}>
              <Icon name="stop" size={22} />
            </button>
          )}
        </div>

        <div className="pb-row">
          <div className="seg" role="group" aria-label="Mode de lecture du lecteur">
            <Tgl on={playMode === 'pattern'} onClick={() => switchPlayMode('pattern')}>Pattern</Tgl>
            <Tgl on={playMode === 'song'} onClick={() => switchPlayMode('song')}>Morceau</Tgl>
          </div>
          <label className="pb-vol">
            <Icon name="speaker" size={18} /> Volume
            <input type="range" min={-24} max={6} step={0.5} value={volume}
              aria-label="Volume du morceau"
              onChange={(e) => useStore.getState().update((p) => { p.master.volume = +e.target.value; }, { coalesce: 'master:vol' })} />
            <span>{frNum(volume, 1)} dB</span>
          </label>
        </div>

        <div className="pb-actions">
          <Btn disabled={!!busy || total === 0} title={total === 0 ? 'Aucune section à exporter pour l’instant' : undefined} onClick={() => void run('wav', 'Rendu du morceau…', () => exportWav(project, 'song', undefined, 24, (m) => toast(m, 'error'), (m) => toast(m)))}>
            <Icon name="download" /> {busyKind === 'wav' ? busy : 'Exporter WAV'}
          </Btn>
          <Btn disabled={!!busy || total === 0} title={total === 0 ? 'Aucune section à exporter pour l’instant' : undefined} onClick={() => void run('mp3', 'Rendu et encodage MP3…', () => exportMp3(project, 'song', undefined, (m) => toast(m, 'error'), (m) => toast(m)))}>
            <Icon name="download" /> {busyKind === 'mp3' ? busy : 'Exporter MP3'}
          </Btn>
          <Btn onClick={() => {
            // Écouter (coquille unifiée) : BeatCrewApp n'est pas monté,
            // setView seul = clic mort. La coquille change de surface ;
            // setView couvre le BeatCrew autonome sans coquille.
            useStore.getState().setView('project');
            requestUnifiedNavigate({ beatView: 'project' });
          }}>
            <Icon name="folder" /> Projet / exports
          </Btn>
        </div>
        {/* Niveau et durée du fichier dits avant le geste (audit vécu) :
            même preset plateforme que un tap/pro/FLAC, queue annoncée. */}
        <p className="pb-meta">
          Export WAV/MP3 au niveau Spotify (−14 LUFS, plafond −1 dBTP), comme l’export un tap.
          Le fichier dure {fmt(project, total)} + 2 s de queue d’effets.
        </p>
      </div>
    </section>
  );
}
