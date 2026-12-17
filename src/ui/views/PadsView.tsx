import { useEffect, useMemo, useRef, useState } from 'react';
import type { Track } from '../../core/types';
import { midiToName, scaleRange } from '../../core/theory';
import { stepSeconds } from '../../core/project';
import { engine } from '../../audio/engine/engine';
import { useStore, currentPattern } from '../../state/store';
import { startPlayback } from '../../state/session';
import { Icon } from '../Icon';
import { togglePlay } from '../Transport';
import { enableMidi, midiState, onMidiNote, onMidiState, padOfNote } from '../../audio/midi-input';
import { HeldKeys } from '../held-keys';
import { CREW, type AgentId } from '../../agents/types';


/** Mini-présence agents (direction C discrète, locale à cette vue). */
function CrewMini({ ids }: { ids: AgentId[] }) {
  return (
    <ul className="sb-crew" aria-label="Agents présents sur cet écran">
      {ids.map((id) => (
        <li key={id}>
          <span className="sb-avatar" style={{ ['--agent' as string]: CREW[id].color }} aria-hidden="true">{CREW[id].name.charAt(0)}</span>
          <span className="sb-crew-who"><b>{CREW[id].name}</b><span>{CREW[id].role}</span></span>
        </li>
      ))}
    </ul>
  );
}

const KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyZ', 'KeyX', 'KeyC', 'KeyV'];
const KEY_LABELS = ['1', '2', '3', '4', 'A', 'Z', 'E', 'R', 'Q', 'S', 'D', 'F', 'W', 'X', 'C', 'V'];
const RATES: Array<{ label: string; steps: number }> = [
  { label: '1/8', steps: 2 },
  { label: '1/16', steps: 1 },
  { label: '1/32', steps: 0.5 },
  { label: '1/16 T', steps: 2 / 3 },
];

interface PadDef {
  track: Track;
  pitch: number;
  label: string;
}

export function PadsView() {
  const project = useStore((s) => s.project);
  const pattern = useStore(currentPattern);
  const recording = useStore((s) => s.recording);
  const playing = useStore((s) => s.playing);
  const playMode = useStore((s) => s.playMode);
  const [source, setSource] = useState('kit');
  const [vel, setVel] = useState(0.9);
  const [repeat, setRepeat] = useState(false);
  const [rate, setRate] = useState(1);
  const [quant, setQuant] = useState(1);
  /** offset microtonal des pads mélodiques (cents, quart de ton = ±50) */
  const [padCents, setPadCents] = useState(0);
  const [lit, setLit] = useState<Set<number>>(new Set());
  const [midi, setMidi] = useState(midiState());
  const [moreOpen, setMoreOpen] = useState(() => window.innerWidth > 820);
  const timers = useRef(new Map<number, ReturnType<typeof setInterval>>());

  const choppers = project.tracks.filter((t) => t.kind === 'sampler' && t.sampler?.mode === 'slices');
  const melodic = project.tracks.filter((t) => t.kind === 'synth' || t.kind === 'bass' || (t.kind === 'sampler' && t.sampler?.mode !== 'slices'));

  const pads: Array<PadDef | null> = useMemo(() => {
    const out: Array<PadDef | null> = [];
    if (source === 'kit') {
      for (const t of project.tracks.filter((x) => x.kind === 'drum').slice(0, 16)) out.push({ track: t, pitch: 60, label: t.name });
    } else if (source.startsWith('chops:')) {
      const t = project.tracks.find((x) => x.id === source.slice(6));
      if (t?.sampler) t.sampler.slices.slice(0, 16).forEach((_, i) => out.push({ track: t, pitch: 60 + i, label: `Chop ${i + 1}` }));
    } else if (source.startsWith('keys:')) {
      const t = project.tracks.find((x) => x.id === source.slice(5));
      if (t) {
        const base = t.kind === 'bass' ? 28 : 55;
        scaleRange(project.key, base, base + 30).slice(0, 16).forEach((p) => out.push({ track: t, pitch: p, label: midiToName(p) }));
      }
    }
    while (out.length < 16) out.push(null);
    return out;
  }, [source, project.tracks, project.key]);

  const record = (pad: PadDef, velocity = vel) => {
    const st = useStore.getState();
    if (!st.recording || !engine.playing || st.playMode !== 'pattern' || engine.countingIn()) return;
    const pos = engine.position();
    if (pos < 0) return;
    const L = pattern.length;
    const step = ((Math.round(pos / quant) * quant) % L + L) % L;
    st.update((p) => {
      const pt = p.patterns.find((x) => x.id === st.patternId);
      if (!pt) return;
      const list = pt.notes[pad.track.id] ?? [];
      const cents = source.startsWith('keys:') && padCents ? padCents : undefined;
      if (list.some((n) => Math.abs(n.step - step) < 0.01 && n.pitch === pad.pitch && (n.cents ?? 0) === (cents ?? 0))) return;
      pt.notes[pad.track.id] = [...list, { step, len: pad.track.kind === 'drum' ? 1 : Math.max(1, quant * 2), pitch: pad.pitch, vel: velocity, ...(cents ? { cents } : {}) }].sort((a, b) => a.step - b.step);
    }, { coalesce: 'pads-rec' });
  };

  const trigger = (i: number, velocity = vel, pitch?: number) => {
    const base = pads[i];
    if (!base) return;
    // a keyboard plays its own notes on a melodic source
    const pad = pitch !== undefined && source.startsWith('keys:') ? { ...base, pitch } : base;
    void engine.preview(pad.track, pad.pitch + (source.startsWith('keys:') ? padCents / 100 : 0), velocity, pad.track.kind === 'drum' ? 0.5 : 0.35);
    record(pad, velocity);
    setLit((s) => new Set(s).add(i));
    setTimeout(() => setLit((s) => {
      const n = new Set(s);
      n.delete(i);
      return n;
    }), 110);
  };

  const down = (i: number) => {
    trigger(i);
    if (repeat) {
      const previous = timers.current.get(i);
      if (previous) clearInterval(previous);
      const ms = stepSeconds(project.bpm) * rate * 1000;
      const id = setInterval(() => trigger(i), ms);
      timers.current.set(i, id);
    }
  };

  const up = (i: number) => {
    const id = timers.current.get(i);
    if (id) clearInterval(id);
    timers.current.delete(i);
  };

  // Les handlers du rendu courant, lus par les listeners ci-dessous. Ceux-ci
  // sont abonnés une seule fois (audit P5) : avant, les deux useEffect
  // n'avaient pas de tableau de dépendances, donc réabonnement à chaque
  // rendu, anti-répétition recréé vide (la répétition système repartait
  // après un rendu intermédiaire) et intervalles de note-repeat coupés par
  // le cleanup à chaque rendu — y compris celui du pad qui s'allume.
  const latest = useRef({ trigger, down, up });
  useEffect(() => {
    latest.current = { trigger, down, up };
  });

  // MIDI controllers: the first pad is note 36, as on MPCs; the velocity is the hit's
  useEffect(() => {
    const offNote = onMidiNote((note, velocity) => latest.current.trigger(padOfNote(note), Math.max(0.05, velocity), note));
    const offState = onMidiState(setMidi);
    return () => {
      offNote();
      offState();
    };
  }, []);

  useEffect(() => {
    const held = new HeldKeys();
    const repeatTimers = timers.current;
    const kd = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return; // le pad focalisé a pris Entrée/Espace
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable || e.ctrlKey || e.metaKey) return;
      // Espace/Entrée sur un bouton focalisé l'active, ce n'est pas lecture/stop
      if ((e.code === 'Space' || e.code === 'Enter') && t.closest('button, a, summary, [role="button"]')) return;
      // répétition système d'une touche tenue : jamais un nouvel appui,
      // y compris pour Espace (qui basculait lecture/arrêt en rafale)
      if (e.repeat) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
        return;
      }
      const i = KEYS.indexOf(e.code);
      if (i < 0 || !held.press(i)) return;
      e.preventDefault();
      latest.current.down(i);
    };
    const ku = (e: KeyboardEvent) => {
      const i = KEYS.indexOf(e.code);
      if (i < 0) return;
      held.release(i);
      latest.current.up(i);
    };
    // perte de focus : les keyup ne viendront pas, on relâche tout pour ne
    // pas laisser un pad tenu (et sa répétition) coincé
    const blur = () => {
      for (const i of held.clear()) latest.current.up(i);
    };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
      window.removeEventListener('blur', blur);
      for (const id of repeatTimers.values()) clearInterval(id);
      repeatTimers.clear();
    };
  }, []);

  return (
    <div className="view sb-view sb-pads">
      <header className="sb-hero">
        <div className="sb-hero-main">
          <span className="sb-eyebrow">Studio · Étape 2 — jouer</span>
          <h2 className="sb-title">Pads</h2>
          <p className="sb-guide">Frappe les pads pour entendre le kit, les chops ou la gamme. Arme l’enregistrement et ce que tu joues entre dans le pattern.</p>
          <CrewMini ids={['drums', 'digger']} />
        </div>
        <div className="sb-hero-side">
          <span className="sb-stats">{recording ? 'Enregistrement armé' : 'Écoute libre'} · {pattern.name}</span>
        </div>
      </header>
      <section className="sb-panel sb-pads-panel" aria-label="Contrôles des pads">
      <div className="row pads-controls sb-primary-row">
        <select className="grow" value={source} onChange={(e) => setSource(e.target.value)} aria-label="Source des pads">
          <option value="kit">Kit de batterie</option>
          {choppers.map((t) => <option key={t.id} value={`chops:${t.id}`}>Chops : {t.name}</option>)}
          {melodic.map((t) => <option key={t.id} value={`keys:${t.id}`}>Gamme : {t.name}</option>)}
        </select>
        <button
          className={`btn sb-cta ${recording ? 'on' : 'accent'}`}
          aria-pressed={recording}
          onClick={() => {
            const st = useStore.getState();
            st.setRecording(!recording);
            // armed while stopped: one bar of count-in, then the pattern loops and records
            if (!recording && !engine.playing && !engine.starting) {
              st.setPlayMode('pattern');
              startPlayback('pattern', st.patternId, 0, 1);
            }
          }}
          title="Enregistre ce que tu joues dans le pattern ; à l’arrêt, une mesure de décompte d’abord"
          style={recording ? { borderColor: 'var(--danger)', color: '#ffb3c0' } : undefined}
        >
          <Icon name="record" /> Enregistrer
        </button>
      </div>
      <details className="sb-more" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
        <summary>Quantification, repeat, MIDI et vélocité</summary>
        <div className="sb-more-body">
        <select value={quant} onChange={(e) => setQuant(+e.target.value)} aria-label="Quantification">
          <option value={1}>Quantif. 1/16</option>
          <option value={2}>Quantif. 1/8</option>
          <option value={0.5}>Quantif. 1/32</option>
          <option value={0.001}>Sans quantif.</option>
        </select>
        <button className={`chip ${repeat ? 'on' : ''}`} aria-pressed={repeat} onClick={() => setRepeat(!repeat)}>Note repeat</button>
        {repeat && (
          <div className="seg">
            {RATES.map((r) => <button key={r.label} className={rate === r.steps ? 'on' : ''} aria-pressed={rate === r.steps} aria-label={`Répétition ${r.label}`} onClick={() => setRate(r.steps)}>{r.label}</button>)}
          </div>
        )}
        <button className={`chip ${midi.ok ? 'on' : ''}`} aria-pressed={midi.ok} onClick={() => void enableMidi().then(setMidi)} title={midi.reason ?? 'Contrôleurs à pads et claviers MIDI'}>
          {midi.ok ? `MIDI : ${midi.inputs.length ? midi.inputs.join(', ') : 'aucun contrôleur branché'}` : 'Activer le MIDI'}
        </button>
        {midi.reason && <span className="tiny muted">{midi.reason}</span>}
        <label className="row small" style={{ gap: 6 }}>
          Vélocité
          <input type="range" min={0.1} max={1} step={0.01} value={vel} onChange={(e) => setVel(+e.target.value)} style={{ width: 100 }} aria-label="Vélocité des pads" />
        </label>
        {source.startsWith('keys:') && (
          <span className="row small" style={{ gap: 6 }} role="group" aria-label="Offset microtonal des pads mélodiques">
            Microton
            {[-50, 0, 50].map((preset) => (
              <button key={preset} className={`chip ${padCents === preset ? 'on' : ''}`} aria-pressed={padCents === preset}
                onClick={() => setPadCents(preset)}>
                {preset > 0 ? `+${preset}` : preset} cents
              </button>
            ))}
          </span>
        )}
        </div>
      </details>
      </section>
      {recording && (!playing || playMode !== 'pattern') && (
        <p className="small sb-pads-warn" style={{ color: 'var(--warn)' }}>Lance la lecture en mode Pattern pour enregistrer ce que tu joues (ou réarme : une mesure de décompte, puis l’enregistrement).</p>
      )}
      {pads.every((p) => p === null) && (
        <p className="small sb-pads-warn" role="status">
          {source === 'kit'
            ? 'Aucune piste de batterie dans ce projet : les pads sont vides. Lance les agents ou ajoute un kit dans le séquenceur, ils se rempliront tout seuls.'
            : 'La piste source de ces pads n’existe plus dans le projet : choisis une autre source ci-dessus (kit, chops ou gamme).'}
        </p>
      )}
      <div className="sb-stage sb-pads-stage"><div className="pads">
        {pads.map((p, i) => (
          <button
            type="button"
            key={i}
            className={`pad ${lit.has(i) ? 'hit' : ''}`}
            style={{ ['--c' as string]: p?.track.color ?? 'var(--panel3)', opacity: p ? 1 : 0.35 }}
            disabled={!p}
            aria-label={p ? `${p.label}${KEY_LABELS[i]}, pad ${i + 1}` : `—${KEY_LABELS[i]}, pad vide ${i + 1}`}
            onPointerDown={(e) => {
              e.preventDefault();
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              down(i);
            }}
            onPointerUp={() => up(i)}
            onPointerCancel={() => up(i)}
            onKeyDown={(e) => {
              // Entrée/Espace sur le pad focalisé le joue, comme un appui
              if (e.key !== 'Enter' && e.key !== ' ') return;
              e.preventDefault();
              if (!e.repeat) down(i);
            }}
            onKeyUp={(e) => {
              if (e.key === 'Enter' || e.key === ' ') up(i);
            }}
            onBlur={() => up(i)}
          >
            <span className="bar" />
            <b>{p ? `${p.label}${source.startsWith('keys:') && padCents ? ` ${padCents > 0 ? '+' : ''}${padCents}¢` : ''}` : '—'}</b>
            <span>{KEY_LABELS[i]}</span>
          </button>
        ))}
      </div></div>
      <p className="keyboard-hint" style={{ textAlign: 'center' }}>Clavier : rangées 1-4, A-R, Q-F, W-V (selon la position des touches), ou Tab jusqu’à un pad puis Entrée/Espace. Espace hors des boutons : lecture.</p>
    </div>
  );
}
