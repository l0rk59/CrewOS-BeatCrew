import { useRef, useState } from 'react';
import { engine } from '../audio/engine/engine';
import { keyShort } from '../core/theory';
import { useStore } from '../state/store';
import { startPlayback } from '../state/session';
import { fmtPos, usePlayhead } from './hooks';
import { Icon } from './Icon';

/**
 * Lecture / pause / reprise, honnête sur l'état réel du moteur :
 * en lecture -> pause réelle (reprise au même endroit), en pause ->
 * reprise, à l'arrêt -> départ du cue posé par le scrub (ou du début).
 * Un démarrage en warm-up s'annule ; pendant un enregistrement armé,
 * l'appui arrête (jamais de pause au milieu d'une prise).
 */
export function togglePlay(): void {
  const s = useStore.getState();
  if (engine.starting || s.recording) engine.stop();
  else if (engine.paused) engine.resume();
  else if (engine.playing) engine.pause();
  else startPlayback(s.playMode, s.patternId, engine.cueFor(s.playMode, s.patternId));
}

/** Arrêt complet : retour au début, cue effacé. */
export function stopPlayback(): void {
  engine.stop();
}

/**
 * Seek dans le morceau entier. En lecture/pause morceau : seek synchrone
 * du moteur, sans relance. À l'arrêt : `autoplay` lance depuis ce pas
 * (clic de section), sinon pose un cue que Écouter consommera (scrub).
 */
export function seekSong(step: number, autoplay: boolean): void {
  useStore.getState().setPlayMode('song');
  if (engine.playing && engine.mode === 'song') engine.seek(step);
  else if (autoplay) startPlayback('song', undefined, step);
  else engine.setCue(step, 'song', undefined);
}

/** Choisir un pattern, relance immédiate si lecture Pattern en cours. */
export function pickPattern(id: string): void {
  useStore.getState().selectPattern(id);
  if ((engine.playing || engine.starting) && useStore.getState().playMode === 'pattern') startPlayback('pattern', id);
}

/** Pattern/Morceau, relance immédiate si lecture en cours (transport mini mobile inclus). */
export function switchPlayMode(m: 'pattern' | 'song'): void {
  useStore.getState().setPlayMode(m);
  if (engine.playing || engine.starting) startPlayback(m, useStore.getState().patternId);
}

export function Transport() {
  const playing = useStore((s) => s.playing);
  const paused = useStore((s) => s.paused);
  const bpm = useStore((s) => s.project.bpm);
  const swing = useStore((s) => s.project.swing);
  const key = useStore((s) => s.project.key);
  const name = useStore((s) => s.project.name);
  const playMode = useStore((s) => s.playMode);
  const patternId = useStore((s) => s.patternId);
  const patterns = useStore((s) => s.project.patterns);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const metronome = useStore((s) => s.settings.metronome);
  const pos = usePlayhead();
  const [bpmText, setBpmText] = useState(String(bpm));
  // Resynchronisation quand le BPM change ailleurs (agents, tap tempo) :
  // ajustement d'état pendant le rendu, motif recommandé par React,
  // plutôt qu'un effet qui déclenche un rendu en cascade.
  const [prevBpm, setPrevBpm] = useState(bpm);
  if (bpm !== prevBpm) {
    setPrevBpm(bpm);
    setBpmText(String(bpm));
  }

  const setBpm = (v: number) => {
    if (!Number.isFinite(v)) return;
    const b = Math.max(40, Math.min(240, Math.round(v * 10) / 10));
    useStore.getState().update((p) => {
      p.bpm = b;
    }, { coalesce: 'bpm' });
  };

  // tap tempo: the average of the last taps, a pause of two seconds starts over
  const taps = useRef<number[]>([]);
  const tap = () => {
    const now = performance.now();
    const list = taps.current.filter((t) => now - t < 2000 * 4);
    if (list.length && now - list[list.length - 1] > 2000) list.length = 0;
    list.push(now);
    taps.current = list.slice(-6);
    if (taps.current.length >= 3) {
      const gaps = taps.current.slice(1).map((t, i) => t - taps.current[i]);
      setBpm(Math.round(60000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length)));
    }
  };

  const switchMode = switchPlayMode;

  return (
    <div className="transport grow">
      <button className={`play ${playing && !paused ? 'on' : ''}`} onClick={() => void togglePlay()} title="Lecture / pause (espace)" aria-label={paused ? 'Reprendre' : playing ? 'Pause' : 'Lecture'}>
        <Icon name={playing && !paused ? 'pause' : 'play'} />
      </button>
      <button className="btn icon small" onClick={() => stopPlayback()} title="Arrêter et revenir au début" aria-label="Arrêter et revenir au début">
        <Icon name="stop" />
      </button>
      <div className="seg" role="group" aria-label="Mode de lecture">
        <button className={playMode === 'pattern' ? 'on' : ''} aria-pressed={playMode === 'pattern'} onClick={() => switchMode('pattern')}>Pattern</button>
        <button className={playMode === 'song' ? 'on' : ''} aria-pressed={playMode === 'song'} onClick={() => switchMode('song')}>Morceau</button>
      </div>
      {playMode === 'pattern' && (
        <select value={patternId} onChange={(e) => pickPattern(e.target.value)} aria-label="Pattern" style={{ maxWidth: 150 }}>
          {patterns.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      )}
      <div className="bpm" title="Tempo">
        <button className="btn ghost icon small hidden-mobile" onClick={() => setBpm(bpm - 1)} aria-label="Moins vite"><Icon name="minus" /></button>
        <input
          value={bpmText}
          inputMode="decimal"
          onChange={(e) => setBpmText(e.target.value)}
          onBlur={() => setBpm(parseFloat(bpmText))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
          aria-label="BPM"
        />
        <span className="hidden-mobile">BPM</span>
        <button className="btn ghost icon small hidden-mobile" onClick={() => setBpm(bpm + 1)} aria-label="Plus vite"><Icon name="plus" /></button>
        <button className="btn ghost small hidden-mobile" onClick={tap} title="Tape le tempo (trois fois ou plus)">Tap</button>
      </div>
      <span className="pos hidden-mobile">{fmtPos(pos)}</span>
      <span className="badge hidden-mobile" title="Tonalité">{keyShort(key)}</span>
      <span className="badge hidden-mobile" title="Swing">swing {swing}</span>
      <span className="title hidden-mobile" title={name}>{name}</span>
      <div className="spacer" />
      <button className={`btn icon small ${metronome ? 'on' : ''}`} aria-pressed={metronome} onClick={() => useStore.getState().setSettings({ metronome: !metronome })} title="Métronome" aria-label="Métronome">
        <Icon name="metronome" />
      </button>
      <button className="btn icon small" disabled={!canUndo} onClick={() => useStore.getState().undo()} title="Annuler (Ctrl+Z)" aria-label="Annuler">
        <Icon name="undo" />
      </button>
      <button className="btn icon small" disabled={!canRedo} onClick={() => useStore.getState().redo()} title="Rétablir (Ctrl+Y)" aria-label="Rétablir">
        <Icon name="redo" />
      </button>
    </div>
  );
}
