import { useRef, useState } from 'react';
import { GENRES } from '../../agents/genres';
import { formatClock, sectionSteps, stepPositionSeconds } from '../../core/project';
import type { Project } from '../../core/types';
import { keyLabel } from '../../core/theory';
import { exportMp3, exportWav } from '../../state/files';
import { useStore } from '../../state/store';
import { usePlayhead } from '../hooks';
import { Icon } from '../Icon';
import { seekSong, stopPlayback, switchPlayMode, togglePlay } from '../Transport';
import './player-b.css';
import { coverBars, shortSectionLabel } from './player-b-helpers';
import { coverArt } from './cover-art';
import { banks } from '../../audio/banks';
import { useBanks } from '../hooks';
import { Tgl } from '../Chip';
import { errorFr, frNum } from '../../core/util';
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

  const seek = (step: number) => seekSong(Math.max(0, Math.min(step, Math.max(0, total - 1))), true);
  const scrubTo = (step: number) => {
    const v = Math.max(0, Math.min(step, Math.max(0, total - 1)));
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
    const base = curIdx >= 0 ? curIdx : 0;
    const next = Math.max(0, Math.min(project.sections.length - 1, base + dir));
    seek(starts[next]);
  };
  const run = async (kind: string, label: string, fn: () => Promise<string | null>) => {
    setBusyKind(kind);
    setBusy(label);
    try { const where = await fn(); if (where) useStore.getState().toast(`Fichier ${where}.`); }
    catch (e) { useStore.getState().toast(errorFr(e), 'error'); }
    finally { setBusy(''); setBusyKind(''); }
  };

  // Pochette générée des données réelles (inf11 = uxcap + pcfix) :
  // artwork du titre (initiales + fond plein déterministe, pcfix —
  // les barres seules lisaient comme un placeholder sur PC) ET
  // colonnes coverBars (uxcap : une par section, repli déterministe
  // coloré sans section, couleurs quasi noires remplacées — jamais
  // noire vide, capture Xiaomi). Hauteur définie dans player-b.css.
  const art = coverArt(project.name);
  const sourceSummary = banks.soundSourceSummary(project);
  const cover = coverBars(project.name, project.sections, project.tracks);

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
            const fill = Math.max(0, Math.min(1, (shown - starts[i]) / Math.max(1, len)));
            return (
              <button key={s.id} className={`pb-seg ${i === curIdx ? 'on' : ''}`} style={{ flexGrow: len, flexShrink: len }}
                title={s.name}
                aria-label={`Aller à la section ${s.name}, à ${fmt(project, starts[i])}`}
                onClick={() => seek(starts[i])}>
                <i style={{ width: `${fill * 100}%` }} />
                {/* Nom complet si le lecteur est large, abréviation sinon
                    (container query player-b.css) — jamais de mot cassé. */}
                <span className="pb-seg-full" aria-hidden="true">{s.name}</span>
                <span className="pb-seg-short" aria-hidden="true">{shortSectionLabel(s.name)}</span>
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
          <span>{paused ? 'En pause' : curIdx >= 0 && (playing || scrub !== null || cueStep > 0) ? project.sections[curIdx].name : 'Prêt'}</span>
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
            <input type="range" min={-24} max={6} step={0.5} value={Math.min(6, Math.max(-24, Number.isFinite(project.master.volume) ? project.master.volume : 0))}
              aria-label="Volume du morceau"
              onChange={(e) => useStore.getState().update((p) => { p.master.volume = +e.target.value; }, { coalesce: 'master:vol' })} />
            <span>{frNum(Math.min(6, Math.max(-24, project.master.volume)), 1)} dB</span>
          </label>
        </div>

        <div className="pb-actions">
          <button className="btn" disabled={!!busy || total === 0} title={total === 0 ? 'Aucune section à exporter pour l’instant' : undefined} onClick={() => void run('wav', 'Rendu du morceau…', () => exportWav(project, 'song', undefined, 24, (m) => useStore.getState().toast(m, 'error'), (m) => useStore.getState().toast(m)))}>
            <Icon name="download" /> {busyKind === 'wav' ? busy : 'Exporter WAV'}
          </button>
          <button className="btn" disabled={!!busy || total === 0} title={total === 0 ? 'Aucune section à exporter pour l’instant' : undefined} onClick={() => void run('mp3', 'Rendu et encodage MP3…', () => exportMp3(project, 'song', undefined, (m) => useStore.getState().toast(m, 'error'), (m) => useStore.getState().toast(m)))}>
            <Icon name="download" /> {busyKind === 'mp3' ? busy : 'Exporter MP3'}
          </button>
          <button className="btn" onClick={() => {
            // Écouter (coquille unifiée) : BeatCrewApp n'est pas monté,
            // setView seul = clic mort. La coquille change de surface ;
            // setView couvre le BeatCrew autonome sans coquille.
            useStore.getState().setView('project');
            requestUnifiedNavigate({ beatView: 'project' });
          }}>
            <Icon name="folder" /> Projet / exports
          </button>
        </div>
      </div>
    </section>
  );
}
