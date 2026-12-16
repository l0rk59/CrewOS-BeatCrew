import { useRef, useState } from 'react';
import { GENRES } from '../../agents/genres';
import { sectionSteps } from '../../core/project';
import { keyLabel } from '../../core/theory';
import { exportMp3, exportWav } from '../../state/files';
import { useStore } from '../../state/store';
import { usePlayhead } from '../hooks';
import { Icon } from '../Icon';
import { seekSong, stopPlayback, switchPlayMode, togglePlay } from '../Transport';
import './player-b.css';

/**
 * Lecteur musical direction B (premium, pièce centrale).
 * Branché sur le vrai moteur : lecture/pause réelle/reprise = togglePlay,
 * seek sections et scrub continu = seekSong (synchrone en lecture/pause,
 * cue à l'arrêt), position = usePlayhead, volume = master.volume du
 * projet, exports réels WAV/MP3. Aucun faux contrôle : pas de
 * précédent/suivant de titre (un seul morceau) — sections à la place.
 */
function fmt(steps: number, bpm: number): string {
  const s = Math.max(0, Math.round((steps / 4) * (60 / bpm)));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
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
  const shown = scrub ?? (playing && playMode === 'song' && pos >= 0
    ? Math.min(pos, total)
    : !playing && cueMode === 'song' && cueStep >= 0 ? cueStep : 0);
  const curIdx = (playing && playMode === 'song') || scrub !== null || (!playing && cueMode === 'song')
    ? starts.reduce((acc, st, i) => (shown >= st ? i : acc), 0)
    : -1;
  const elapsed = shown;
  const genre = GENRES.find((g) => g.id === project.genre)?.name ?? project.genre;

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
    const base = curIdx >= 0 ? curIdx : 0;
    const next = Math.max(0, Math.min(project.sections.length - 1, base + dir));
    seek(starts[next]);
  };
  const run = async (label: string, fn: () => Promise<string | null>) => {
    setBusy(label);
    try { const where = await fn(); if (where) useStore.getState().toast(`Fichier ${where}.`); }
    catch (e) { useStore.getState().toast((e as Error).message, 'error'); }
    finally { setBusy(''); }
  };

  // Pochette générée des données réelles : une colonne par section,
  // hauteur = densité de pistes jouées, couleurs = pistes du projet.
  const cover = project.sections.map((s, i) => {
    const played = project.tracks.filter((t) => !s.muted.includes(t.id));
    return { id: s.id, h: 25 + Math.round((played.length / Math.max(1, project.tracks.length)) * 75), color: played[i % Math.max(1, played.length)]?.color ?? '#8b6cff', name: s.name };
  });

  return (
    <section className={`pb-player ${compact ? 'pb-compact' : ''}`} aria-label="Lecteur du morceau">
      <div className="pb-cover" aria-hidden="true">
        {cover.map((c) => <i key={c.id} style={{ height: `${c.h}%`, background: c.color }} />)}
      </div>
      <div className="pb-main">
        <span className="pb-eyebrow">Lecteur · {paused ? 'En pause' : playMode === 'song' ? 'Morceau entier' : 'Pattern en boucle'}</span>
        <h2 className="pb-title">{project.name}</h2>
        <p className="pb-meta">
          {[genre, project.mood, `${Math.round(project.bpm)} BPM`, keyLabel(project.key), fmt(total, project.bpm), `${project.sections.length} sections`].filter(Boolean).join(' · ')}
        </p>

        <div className="pb-progress" role="group" aria-label="Progression du morceau, touche une section pour y aller">
          {project.sections.map((s, i) => {
            const len = sectionSteps(s, project.patterns.find((p) => p.id === s.patternId));
            const fill = Math.max(0, Math.min(1, (shown - starts[i]) / len));
            return (
              <button key={s.id} type="button" className={`pb-seg ${i === curIdx ? 'on' : ''}`} style={{ flexGrow: len }}
                aria-label={`Aller à la section ${s.name}, à ${fmt(starts[i], project.bpm)}`}
                onClick={() => seek(starts[i])}>
                <i style={{ width: `${fill * 100}%` }} />
                <span>{s.name}</span>
              </button>
            );
          })}
        </div>
        <input className="pb-scrub" type="range" min={0} max={Math.max(0, total - 1)} step={1}
          value={Math.round(shown)}
          aria-label="Position dans le morceau"
          aria-valuetext={`${fmt(elapsed, project.bpm)} sur ${fmt(total, project.bpm)}${curIdx >= 0 ? `, section ${project.sections[curIdx].name}` : ''}`}
          style={{ background: `linear-gradient(to right, #2dd4bf ${total > 0 ? (shown / total) * 100 : 0}%, #0a0c11 ${total > 0 ? (shown / total) * 100 : 0}%)` }}
          onChange={(e) => scrubTo(+e.target.value)}
          onPointerUp={scrubCommit} onBlur={scrubCommit} />
        <div className="pb-times" aria-live="off">
          <span>{fmt(elapsed, project.bpm)}</span>
          <span>{paused ? 'En pause' : curIdx >= 0 && (playing || scrub !== null || cueStep > 0) ? project.sections[curIdx].name : 'Prêt'}</span>
          <span>-{fmt(total - elapsed, project.bpm)}</span>
        </div>

        <div className="pb-controls">
          <button type="button" className="pb-skip" aria-label="Section précédente" onClick={() => jumpSection(-1)}><Icon name="prev" size={26} /></button>
          <button type="button" className={`pb-play ${playing && !paused ? 'on' : ''}`}
            aria-label={starting && !playing ? 'Annuler le démarrage de la lecture' : paused ? 'Reprendre la lecture' : playing ? 'Mettre en pause' : cueStep > 0 && cueMode === 'song' ? `Écouter à partir de ${fmt(cueStep, project.bpm)}` : 'Écouter le morceau'}
            aria-pressed={playing && !paused} onClick={() => togglePlay()}>
            <Icon name={playing && !paused ? 'pause' : 'play'} size={34} />
            <span>{starting && !playing ? 'Préparation…' : paused ? 'Reprendre' : playing ? 'Pause' : 'Écouter'}</span>
          </button>
          <button type="button" className="pb-skip" aria-label="Section suivante" onClick={() => jumpSection(1)}><Icon name="next" size={26} /></button>
          {(playing || cueStep > 0) && (
            <button type="button" className="pb-skip pb-stop" aria-label="Arrêter et revenir au début" onClick={() => stopPlayback()}>
              <Icon name="stop" size={22} />
            </button>
          )}
        </div>

        <div className="pb-row">
          <div className="seg" role="group" aria-label="Mode de lecture du lecteur">
            <button className={playMode === 'pattern' ? 'on' : ''} aria-pressed={playMode === 'pattern'} onClick={() => switchPlayMode('pattern')}>Pattern</button>
            <button className={playMode === 'song' ? 'on' : ''} aria-pressed={playMode === 'song'} onClick={() => switchPlayMode('song')}>Morceau</button>
          </div>
          <label className="pb-vol">
            <Icon name="speaker" size={18} /> Volume
            <input type="range" min={-24} max={6} step={0.5} value={project.master.volume}
              aria-label="Volume du morceau"
              onChange={(e) => useStore.getState().update((p) => { p.master.volume = +e.target.value; }, { coalesce: 'master:vol' })} />
            <span>{project.master.volume.toFixed(1)} dB</span>
          </label>
        </div>

        <div className="pb-actions">
          <button className="btn" disabled={!!busy} onClick={() => void run('Rendu du morceau…', () => exportWav(project, 'song', undefined, 24, (m) => useStore.getState().toast(m, 'error'), (m) => useStore.getState().toast(m)))}>
            <Icon name="download" /> Exporter WAV
          </button>
          <button className="btn" disabled={!!busy} onClick={() => void run('Rendu et encodage MP3…', () => exportMp3(project, 'song', undefined, (m) => useStore.getState().toast(m, 'error'), (m) => useStore.getState().toast(m)))}>
            <Icon name="download" /> Exporter MP3
          </button>
          <button className="btn" onClick={() => useStore.getState().setView('project')}>
            <Icon name="folder" /> Projet / exports
          </button>
          {busy && <span className="row small"><span className="spinner" /> {busy}</span>}
        </div>
      </div>
    </section>
  );
}
