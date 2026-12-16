import { useRef, useState } from 'react';
import { engine } from '../audio/engine/engine';
import { keyShort } from '../core/theory';
import { useStore } from '../state/store';
import { startPlayback } from '../state/session';
import { fmtPos, usePlayhead } from './hooks';
import { Icon } from './Icon';

export function togglePlay(): void {
  const s = useStore.getState();
  // a start still warming up counts as playing: pressing again cancels it
  if (engine.playing || engine.starting) engine.stop();
  else startPlayback(s.playMode, s.patternId);
}

/** Pattern/Morceau, relance immédiate si lecture en cours (transport mini mobile inclus). */
export function switchPlayMode(m: 'pattern' | 'song'): void {
  useStore.getState().setPlayMode(m);
  if (engine.playing || engine.starting) startPlayback(m, useStore.getState().patternId);
}

export function Transport() {
  const playing = useStore((s) => s.playing);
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

  const pickPattern = (id: string) => {
    useStore.getState().selectPattern(id);
    if ((engine.playing || engine.starting) && useStore.getState().playMode === 'pattern') startPlayback('pattern', id);
  };

  return (
    <div className="transport grow">
      <button className={`play ${playing ? 'on' : ''}`} onClick={() => void togglePlay()} title="Lecture / stop (espace)" aria-label={playing ? 'Stop' : 'Lecture'}>
        <Icon name={playing ? 'stop' : 'play'} />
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
