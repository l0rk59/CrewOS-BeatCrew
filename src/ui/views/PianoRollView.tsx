import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Note, Track } from '../../core/types';
import { midiToName, mod, scalePitchClasses } from '../../core/theory';
import { engine } from '../../audio/engine/engine';
import { useStore, currentPattern } from '../../state/store';
import { useFrame } from '../hooks';
import { Icon } from '../Icon';
import { CREW, type AgentId } from '../../agents/types';
import { clampRollCursor, cycleNote, moveRollCursor, noteAtCursor, noteFromCursor, type RollBounds, type RollCursor } from '../a11y';
import { ORNAMENT_CHOICES } from '../../audio/engine/ornaments';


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

function PianoHero({ trackName, notesCount }: { trackName?: string; notesCount?: number }) {
  return (
    <header className="sb-hero">
      <div className="sb-hero-main">
        <span className="sb-eyebrow">Studio · Étape 3 — la mélodie</span>
        <h2 className="sb-title">Piano roll</h2>
        <p className="sb-guide">Touche la grille pour poser une note, tire-la pour l’allonger, touche-la pour la régler sans la déplacer par accident.</p>
        <CrewMini ids={['melody', 'harmony']} />
      </div>
      {trackName && (
        <div className="sb-hero-side">
          <span className="sb-stats">{trackName} · {notesCount ?? 0} note{(notesCount ?? 0) > 1 ? 's' : ''}</span>
        </div>
      )}
    </header>
  );
}

const LOW = 24;
const HIGH = 96;
const BLACK = new Set([1, 3, 6, 8, 10]);
const SNAPS: Array<{ label: string; v: number }> = [
  { label: '1/4', v: 4 },
  { label: '1/8', v: 2 },
  { label: '1/16', v: 1 },
  { label: '1/32', v: 0.5 },
  { label: '1/16 T', v: 2 / 3 },
];

type Drag =
  | { kind: 'new'; index: number; startStep: number }
  | { kind: 'move'; index: number; dStep: number; dPitch: number; moved: boolean; orig: Note }
  | { kind: 'resize'; index: number; moved: boolean }
  | { kind: 'erase' };

export function PianoRollView() {
  const project = useStore((s) => s.project);
  const pattern = useStore(currentPattern);
  const selectedId = useStore((s) => s.selectedTrackId);
  const frenchNotes = useStore((s) => s.settings.frenchNotes);
  const melodic = project.tracks.filter((t) => t.kind !== 'drum');
  const track: Track | undefined = melodic.find((t) => t.id === selectedId) ?? melodic[0];
  const [tool, setTool] = useState<'draw' | 'erase'>('draw');
  const [snap, setSnap] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [vel, setVel] = useState(0.85);
  const [slide, setSlide] = useState(false);
  /** offset microtonal des notes créées (cents, quart de ton = ±50) */
  const [drawCents, setDrawCents] = useState(0);
  const [ghosts, setGhosts] = useState(true);
  const [scaleOnly, setScaleOnly] = useState(true);
  /** the note chosen by a tap: the toolbar and the arrow keys move it (no dragging needed) */
  const [sel, setSel] = useState<{ step: number; pitch: number } | null>(null);
  /** curseur de grille du clavier (audit X1), rattaché à sa piste */
  const [cursor, setCursor] = useState<{ trackId: string; step: number; pitch: number } | null>(null);
  const [gridFocused, setGridFocused] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [moreOpen, setMoreOpen] = useState(() => typeof window !== 'undefined' && window.innerWidth > 820);
  const mobile = typeof window !== 'undefined' && window.innerWidth < 820;
  const rowH = mobile ? 20 : 16;
  const cellW = 22 * zoom * (mobile ? 1.1 : 1);
  const slices = track?.kind === 'sampler' && track.sampler?.mode === 'slices' ? track.sampler.slices.length : 0;
  const low = slices ? 60 : LOW;
  const high = slices ? 60 + Math.max(1, slices) - 1 : HIGH;
  const rows = high - low + 1;
  const width = pattern.length * cellW;
  const height = rows * rowH;
  const gridRef = useRef<HTMLCanvasElement>(null);
  const keysRef = useRef<HTMLCanvasElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const notes = useMemo(() => (track ? pattern.notes[track.id] ?? [] : []), [pattern, track]);
  const scale = useMemo(() => new Set(scalePitchClasses(project.key)), [project.key]);
  const chords = project.chords[pattern.id] ?? [];
  const bounds: RollBounds = { length: pattern.length, low, high, snap };
  // curseur par défaut : début du pattern, hauteur centrale dans la gamme
  let defaultPitch = 60;
  if (!slices) while (defaultPitch > low && !scale.has(mod(defaultPitch, 12))) defaultPitch--;
  const cursorEff: RollCursor = clampRollCursor(
    cursor && track && cursor.trackId === track.id ? cursor : { step: 0, pitch: defaultPitch },
    bounds,
  );

  const yOf = useCallback((pitch: number) => (high - pitch) * rowH, [high, rowH]);
  const pitchAt = (y: number) => high - Math.floor(y / rowH);
  const stepAt = (x: number) => x / cellW;
  const snapStep = (s: number) => Math.max(0, Math.floor(s / snap + 1e-6) * snap);

  const setNotes = useCallback(
    (fn: (list: Note[]) => Note[], coalesce?: string) => {
      if (!track) return;
      useStore.getState().update((p) => {
        const pt = p.patterns.find((x) => x.id === pattern.id);
        if (!pt) return;
        pt.notes[track.id] = fn(pt.notes[track.id] ?? []).filter((n) => n.step < pt.length).sort((a, b) => a.step - b.step);
      }, coalesce ? { coalesce } : undefined);
    },
    [track, pattern.id],
  );

  // draw
  useEffect(() => {
    const c = gridRef.current;
    const k = keysRef.current;
    if (!c || !k) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.ceil(width * dpr);
    c.height = Math.ceil(height * dpr);
    c.style.width = `${width}px`;
    c.style.height = `${height}px`;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (let p = low; p <= high; p++) {
      const y = yOf(p);
      const pc = mod(p, 12);
      const inScale = scale.has(pc);
      g.fillStyle = BLACK.has(pc) ? '#11141c' : '#161a25';
      if (scaleOnly && inScale && !slices) g.fillStyle = BLACK.has(pc) ? '#171c2a' : '#1c2233';
      if (pc === mod(project.key.root, 12) && !slices) g.fillStyle = '#232a40';
      g.fillRect(0, y, width, rowH);
      g.fillStyle = '#0f1219';
      g.fillRect(0, y + rowH - 1, width, 1);
    }
    for (let s = 0; s <= pattern.length; s += snap >= 1 ? snap : 1) {
      const x = Math.round(s * cellW);
      g.fillStyle = s % 16 === 0 ? '#3a4360' : s % 4 === 0 ? '#2a3146' : '#1d2333';
      g.fillRect(x, 0, 1, height);
    }
    if (ghosts && track) {
      g.fillStyle = 'rgba(255,255,255,0.08)';
      for (const t of project.tracks) {
        if (t.id === track.id || t.kind === 'drum' || (t.kind === 'sampler' && t.sampler?.mode === 'slices')) continue;
        for (const n of pattern.notes[t.id] ?? []) {
          if (n.pitch < low || n.pitch > high) continue;
          g.fillRect(n.step * cellW + 1, yOf(n.pitch) + 2, Math.max(3, n.len * cellW - 2), rowH - 4);
        }
      }
    }
    if (track) {
      for (const n of notes) {
        if (n.pitch < low || n.pitch > high) continue;
        const x = n.step * cellW;
        const y = yOf(n.pitch);
        const w = Math.max(4, n.len * cellW - 1);
        g.globalAlpha = 0.45 + n.vel * 0.55;
        g.fillStyle = track.color;
        g.beginPath();
        g.roundRect(x + 0.5, y + 1, w, rowH - 2, 3);
        g.fill();
        g.globalAlpha = 1;
        if (sel && n.step === sel.step && n.pitch === sel.pitch) {
          g.strokeStyle = '#ffffff';
          g.lineWidth = 2;
          g.beginPath();
          g.roundRect(x + 1, y + 1.5, Math.max(3, w - 1), rowH - 3, 3);
          g.stroke();
        }
        g.fillStyle = 'rgba(0,0,0,0.35)';
        g.fillRect(x + w - 3, y + 3, 2, rowH - 6);
        if (n.slide) {
          g.fillStyle = '#0b0d12';
          g.font = `${rowH - 6}px sans-serif`;
          g.fillText('↗', x + 3, y + rowH - 4);
        }
      }
    }
    // curseur clavier : visible quand la grille a le focus (audit X1)
    if (gridFocused) {
      const cx = cursorEff.step * cellW;
      const cy = yOf(cursorEff.pitch);
      const cw = Math.max(cellW * snap, 12);
      g.fillStyle = 'rgba(46,230,182,0.14)';
      g.fillRect(cx, cy, cw, rowH);
      g.strokeStyle = '#2ee6b6';
      g.lineWidth = 2;
      g.strokeRect(cx + 1, cy + 1, cw - 2, rowH - 2);
    }
    // keys
    const kw = 52;
    k.width = Math.ceil(kw * dpr);
    k.height = Math.ceil(height * dpr);
    k.style.width = `${kw}px`;
    k.style.height = `${height}px`;
    const kg = k.getContext('2d')!;
    kg.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (let p = low; p <= high; p++) {
      const y = yOf(p);
      const pc = mod(p, 12);
      kg.fillStyle = slices ? '#1c2130' : BLACK.has(pc) ? '#0d0f14' : '#d8dce6';
      kg.fillRect(0, y, kw, rowH - 1);
      kg.fillStyle = slices ? '#c9cfdd' : BLACK.has(pc) ? '#8c94a8' : '#1a1f2d';
      kg.font = `${Math.min(11, rowH - 5)}px sans-serif`;
      const label = slices ? `Chop ${p - 59}` : pc === 0 || rowH >= 18 ? midiToName(p, frenchNotes) : '';
      if (label) kg.fillText(label, 4, y + rowH - 5);
    }
  }, [width, height, rowH, cellW, low, high, notes, pattern, project.tracks, project.key, scale, scaleOnly, ghosts, track, snap, slices, frenchNotes, sel, gridFocused, cursorEff.step, cursorEff.pitch, yOf]);

  // keep the keys aligned with the grid
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      if (keysRef.current) keysRef.current.style.transform = `translateY(${-el.scrollTop}px)`;
      if (headRef.current) headRef.current.style.transform = `translateX(${-el.scrollLeft}px)`;
    };
    el.addEventListener('scroll', onScroll);
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  // start centred on the notes
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ps = notes.map((n) => n.pitch);
    const center = ps.length ? (Math.min(...ps) + Math.max(...ps)) / 2 : 60;
    el.scrollTop = Math.max(0, yOf(Math.round(center)) - el.clientHeight / 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id]);

  const playhead = useRef<HTMLDivElement>(null);
  const playing = useStore((s) => s.playing);
  const playMode = useStore((s) => s.playMode);
  useFrame(() => {
    const el = playhead.current;
    if (!el) return;
    const pos = engine.position();
    el.style.display = pos >= 0 && playMode === 'pattern' ? 'block' : 'none';
    el.style.transform = `translateX(${pos * cellW}px)`;
  }, playing);

  const hit = (x: number, y: number) => {
    const s = stepAt(x);
    const p = pitchAt(y);
    for (let i = notes.length - 1; i >= 0; i--) {
      const n = notes[i];
      if (n.pitch === p && s >= n.step && s <= n.step + n.len) return { index: i, nearEnd: (n.step + n.len - s) * cellW < Math.min(10, n.len * cellW * 0.35) };
    }
    return null;
  };

  const audition = (pitch: number) => {
    if (track && !engine.playing) void engine.preview(track, pitch, vel, 0.35);
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!track) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    e.currentTarget.setPointerCapture(e.pointerId);
    setCursor({ trackId: track.id, step: snapStep(stepAt(x)), pitch: Math.max(low, Math.min(high, pitchAt(y))) });
    const h = hit(x, y);
    if (tool === 'erase' || e.button === 2) {
      drag.current = { kind: 'erase' };
      if (h) setNotes((l) => l.filter((_, i) => i !== h.index), 'erase');
      return;
    }
    if (h) {
      const n = notes[h.index];
      drag.current = h.nearEnd ? { kind: 'resize', index: h.index, moved: false } : { kind: 'move', index: h.index, dStep: stepAt(x) - n.step, dPitch: 0, moved: false, orig: n };
      setSel({ step: n.step, pitch: n.pitch });
      audition(n.pitch);
      return;
    }
    setSel(null);
    let pitch = pitchAt(y);
    if (scaleOnly && !slices && !scale.has(mod(pitch, 12))) pitch = pitch - 1;
    const step = snapStep(stepAt(x));
    const len = Math.max(snap, track.kind === 'bass' ? 2 : snap);
    const note: Note = { step, len, pitch, vel, ...(slide ? { slide: true } : {}), ...(drawCents ? { cents: drawCents } : {}) };
    setNotes((l) => [...l, note]);
    const index = [...notes, note].sort((a, b) => a.step - b.step).indexOf(note);
    drag.current = { kind: 'new', index, startStep: step };
    audition(pitch);
  };

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d || !track) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    if (d.kind === 'erase') {
      const h = hit(x, y);
      if (h) setNotes((l) => l.filter((_, i) => i !== h.index), 'erase');
      return;
    }
    const current = useStore.getState().project.patterns.find((p) => p.id === pattern.id)?.notes[track.id] ?? [];
    if (d.kind === 'new' || d.kind === 'resize') {
      const n = current[d.index];
      if (!n) return;
      const end = Math.max(n.step + snap, snapStep(stepAt(x)) + snap);
      if (Math.abs(end - n.step - n.len) > 1e-6) {
        if (d.kind === 'resize') d.moved = true;
        setNotes((l) => l.map((m, i) => (i === d.index ? { ...m, len: end - m.step } : m)), `len:${d.index}`);
      }
    } else if (d.kind === 'move') {
      const step = snapStep(stepAt(x) - d.dStep + snap / 2);
      let pitch = Math.max(low, Math.min(high, pitchAt(y)));
      if (scaleOnly && !slices && !scale.has(mod(pitch, 12))) pitch -= 1;
      const n = current[d.index];
      if (!n) return;
      if (n.step !== step || n.pitch !== pitch) {
        d.moved = true;
        if (n.pitch !== pitch) audition(pitch);
        setNotes((l) => l.map((m, i) => (i === d.index ? { ...m, step, pitch } : m)), `move:${d.index}`);
        // the list is re-sorted: follow the note
        const after = useStore.getState().project.patterns.find((p) => p.id === pattern.id)?.notes[track.id] ?? [];
        const ni = after.findIndex((m) => m.step === step && m.pitch === pitch);
        if (ni >= 0) d.index = ni;
      }
    }
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    // the note that was moved stays chosen (a tap only chooses it: nothing is deleted by accident)
    if (d && (d.kind === 'move' || d.kind === 'resize' || d.kind === 'new') && track) {
      const after = useStore.getState().project.patterns.find((p) => p.id === pattern.id)?.notes[track.id] ?? [];
      const n = after[d.index];
      if (n) setSel({ step: n.step, pitch: n.pitch });
    }
  };

  // ---- the chosen note, without dragging: toolbar buttons and arrow keys
  const chosen = sel ? notes.findIndex((n) => n.step === sel.step && n.pitch === sel.pitch) : -1;
  const chosenNote = chosen >= 0 ? notes[chosen] : null;
  const stepPitch = (pitch: number, dir: 1 | -1) => {
    let p = pitch + dir;
    if (scaleOnly && !slices) while (p > low && p < high && !scale.has(mod(p, 12))) p += dir;
    return Math.max(low, Math.min(high, p));
  };
  const editAt = (index: number, change: (n: Note) => Note | null) => {
    const before = notes[index];
    if (!before) return;
    const next = change(before);
    setNotes((l) => (next ? l.map((m, i) => (i === index ? next : m)) : l.filter((_, i) => i !== index)), `sel:${index}`);
    setSel(next ? { step: next.step, pitch: next.pitch } : null);
    if (next && track) setCursor({ trackId: track.id, step: next.step, pitch: next.pitch });
    if (next && next.pitch !== before.pitch) audition(next.pitch);
  };
  const editChosen = (change: (n: Note) => Note | null) => {
    if (chosen >= 0) editAt(chosen, change);
  };
  const move = (dStep: number, dir: 0 | 1 | -1) =>
    editChosen((n) => ({ ...n, step: Math.max(0, Math.min(pattern.length - n.len, n.step + dStep)), pitch: dir ? stepPitch(n.pitch, dir) : n.pitch }));
  const resize = (d: number) => editChosen((n) => ({ ...n, len: Math.max(snap, Math.min(pattern.length - n.step, n.len + d)) }));

  // ---- modèle clavier complet (audit X1, voir a11y.ts) : le curseur se
  // déplace aux flèches, Entrée crée ou choisit, Alt+flèches déplace la note
  // choisie (ou celle sous le curseur), Maj+←/→ la redimensionne.
  const pitchName = (pitch: number) => (slices ? `Chop ${pitch - 59}` : midiToName(pitch, frenchNotes));
  const describeCursor = (c: RollCursor, list: Note[] = notes) => {
    const pas = Math.round((c.step % 16) * 100) / 100 + 1;
    const here = noteAtCursor(list, c);
    return `Curseur mesure ${Math.floor(c.step / 16) + 1}, pas ${pas}, ${pitchName(c.pitch)} : ${here ? 'note présente' : 'vide'}.`;
  };
  const reveal = (c: RollCursor) => {
    const el = scrollRef.current;
    if (!el) return;
    const x = c.step * cellW;
    const y = yOf(c.pitch);
    if (x < el.scrollLeft) el.scrollLeft = x;
    else if (x + cellW > el.scrollLeft + el.clientWidth) el.scrollLeft = x + cellW - el.clientWidth;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + rowH > el.scrollTop + el.clientHeight) el.scrollTop = y + rowH - el.clientHeight;
  };
  const placeCursor = (c: RollCursor, hear = false) => {
    if (!track) return;
    const next = clampRollCursor(c, bounds);
    setCursor({ trackId: track.id, ...next });
    reveal(next);
    setAnnouncement(describeCursor(next));
    if (hear) audition(next.pitch);
  };
  const targetIndex = chosen >= 0 ? chosen : notes.findIndex((n) => n === noteAtCursor(notes, cursorEff));
  const moveTarget = (dStep: number, dir: 0 | 1 | -1) => {
    if (targetIndex < 0) return;
    editAt(targetIndex, (n) => ({ ...n, step: Math.max(0, Math.min(pattern.length - n.len, n.step + dStep)), pitch: dir ? stepPitch(n.pitch, dir) : n.pitch }));
    const n = notes[targetIndex];
    setAnnouncement(`Note déplacée : ${pitchName(dir ? stepPitch(n.pitch, dir) : n.pitch)}.`);
  };
  const resizeTarget = (d: number) => {
    if (targetIndex < 0) return;
    editAt(targetIndex, (n) => ({ ...n, len: Math.max(snap, Math.min(pattern.length - n.step, n.len + d)) }));
  };
  const createOrSelect = () => {
    if (!track) return;
    const existing = noteAtCursor(notes, cursorEff);
    if (existing) {
      setSel({ step: existing.step, pitch: existing.pitch });
      setAnnouncement(`Note choisie : ${pitchName(existing.pitch)}, mesure ${Math.floor(existing.step / 16) + 1}. Alt et flèches pour la déplacer, Suppr pour l’effacer.`);
      audition(existing.pitch);
      return;
    }
    if (tool === 'erase') {
      setAnnouncement('Pas de note au curseur à effacer.');
      return;
    }
    let pitch = cursorEff.pitch;
    if (scaleOnly && !slices) while (pitch > low && !scale.has(mod(pitch, 12))) pitch--;
    const note = noteFromCursor({ step: cursorEff.step, pitch }, bounds, {
      len: Math.max(snap, track.kind === 'bass' ? 2 : snap),
      vel,
      slide,
    });
    if (drawCents) note.cents = drawCents;
    setNotes((l) => [...l, note]);
    setSel({ step: note.step, pitch: note.pitch });
    setCursor({ trackId: track.id, step: note.step, pitch: note.pitch });
    setAnnouncement(`Note créée : ${pitchName(note.pitch)}, mesure ${Math.floor(note.step / 16) + 1}.`);
    audition(note.pitch);
  };
  const cycleSelection = (dir: 1 | -1) => {
    const n = cycleNote(notes, sel, dir);
    if (!n || !track) {
      setAnnouncement('Aucune note dans cette piste.');
      return;
    }
    setSel({ step: n.step, pitch: n.pitch });
    const c = { step: n.step, pitch: n.pitch };
    setCursor({ trackId: track.id, ...c });
    reveal(c);
    setAnnouncement(`Note choisie : ${pitchName(n.pitch)}, mesure ${Math.floor(n.step / 16) + 1}, pas ${Math.round((n.step % 16) * 100) / 100 + 1}.`);
    audition(n.pitch);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, 1],
      ArrowDown: [0, -1],
    };
    if (arrows[e.key]) {
      e.preventDefault();
      const [dx, dy] = arrows[e.key];
      if (e.altKey) moveTarget(dx * snap, dy === 0 ? 0 : dy > 0 ? 1 : -1);
      else if (e.shiftKey && dx !== 0) resizeTarget(dx * snap);
      else if (e.shiftKey && dy !== 0) placeCursor({ step: cursorEff.step, pitch: cursorEff.pitch + dy * 12 }, true);
      else placeCursor(moveRollCursor(cursorEff, dx, dy, bounds, stepPitch), dy !== 0);
      return;
    }
    const keys: Record<string, () => void> = {
      Enter: createOrSelect,
      Delete: () => {
        if (targetIndex >= 0) {
          editAt(targetIndex, () => null);
          setAnnouncement('Note effacée.');
        }
      },
      Backspace: () => {
        if (targetIndex >= 0) {
          editAt(targetIndex, () => null);
          setAnnouncement('Note effacée.');
        }
      },
      Escape: () => {
        setSel(null);
        setAnnouncement(describeCursor(cursorEff));
      },
      Home: () => placeCursor({ step: 0, pitch: cursorEff.pitch }),
      End: () => placeCursor({ step: pattern.length - snap, pitch: cursorEff.pitch }),
      PageUp: () => placeCursor({ step: cursorEff.step, pitch: cursorEff.pitch + 12 }, true),
      PageDown: () => placeCursor({ step: cursorEff.step, pitch: cursorEff.pitch - 12 }, true),
      ',': () => cycleSelection(-1),
      '.': () => cycleSelection(1),
    };
    const f = keys[e.key];
    if (f) {
      e.preventDefault();
      f();
    }
  };

  if (!track) {
    return (
      <div className="view sb-view sb-piano">
        <PianoHero />
        <div className="empty">Pas de piste mélodique. Ajoute un synthé, une basse ou un sample dans le séquenceur, ou lance les agents.</div>
      </div>
    );
  }

  return (
    <div className="view fill sb-view sb-piano">
      <PianoHero trackName={track.name} notesCount={notes.length} />
      <section className="sb-panel" aria-label="Outils du piano roll">
      <div className="row wrap sb-primary-row">
        <select value={track.id} onChange={(e) => useStore.getState().selectTrack(e.target.value)} aria-label="Piste">
          {melodic.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <div className="seg" role="group" aria-label="Outil">
          <button className={tool === 'draw' ? 'on' : ''} aria-pressed={tool === 'draw'} aria-label="Dessiner" onClick={() => setTool('draw')} title="Dessiner"><Icon name="pencil" size={16} /></button>
          <button className={tool === 'erase' ? 'on' : ''} aria-pressed={tool === 'erase'} aria-label="Effacer" onClick={() => setTool('erase')} title="Effacer"><Icon name="eraser" size={16} /></button>
        </div>
        <select value={snap} onChange={(e) => setSnap(+e.target.value)} aria-label="Grille">
          {SNAPS.map((s) => <option key={s.label} value={s.v}>Grille {s.label}</option>)}
        </select>
        <div className="spacer" />
        <button className="btn icon small" onClick={() => setZoom((z) => Math.max(0.4, z / 1.25))} aria-label="Dézoomer"><Icon name="minus" /></button>
        <button className="btn icon small" onClick={() => setZoom((z) => Math.min(4, z * 1.25))} aria-label="Zoomer"><Icon name="plus" /></button>
        <button className="btn small" onClick={() => setNotes(() => [])}><Icon name="trash" /> Vider</button>
      </div>
      <details className="sb-more" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
        <summary>Vélocité, gamme et pistes fantômes</summary>
        <div className="sb-more-body">
        <label className="row small" style={{ gap: 6 }}>
          Vélocité
          <input type="range" min={0.1} max={1} step={0.01} value={vel} onChange={(e) => setVel(+e.target.value)} style={{ width: 90 }} aria-label="Vélocité des notes créées" />
        </label>
        {track.kind === 'bass' && <button className={`chip ${slide ? 'on' : ''}`} aria-pressed={slide} onClick={() => setSlide(!slide)}>Glissé</button>}
        <label className="row small" style={{ gap: 6 }}>
          Microton création
          <select value={drawCents} onChange={(e) => setDrawCents(+e.target.value)} aria-label="Offset microtonal des notes créées, en cents">
            <option value={-50}>−50 cents (quart de ton bas)</option>
            <option value={0}>0 cent (tempérament égal)</option>
            <option value={50}>+50 cents (quart de ton haut)</option>
          </select>
        </label>
        <button className={`chip ${scaleOnly ? 'on' : ''}`} aria-pressed={scaleOnly} onClick={() => setScaleOnly(!scaleOnly)}>Gamme</button>
        <button className={`chip ${ghosts ? 'on' : ''}`} aria-pressed={ghosts} onClick={() => setGhosts(!ghosts)}>Autres pistes</button>
        </div>
      </details>
      </section>
      <div style={{ overflow: 'hidden', marginLeft: 53, height: 20, position: 'relative' }}>
        <div ref={headRef} style={{ position: 'absolute', left: 0, top: 0, height: 20, width }}>
          {chords.map((c, i) => (
            <span key={i} className="tiny" style={{ position: 'absolute', left: c.bar * 16 * cellW + 4, top: 2, color: 'var(--accent-2)', fontWeight: 700 }}>{c.name}</span>
          ))}
          {Array.from({ length: pattern.length / 16 }, (_, b) => (
            <span key={`b${b}`} className="tiny faint" style={{ position: 'absolute', left: b * 16 * cellW + 4, top: 2, transform: 'translateY(0)', marginLeft: chords.some((c) => c.bar === b) ? 44 : 0 }}>{b + 1}</span>
          ))}
        </div>
      </div>
      <div className="roll-wrap">
        <div className="roll-keys" style={{ width: 52 }}>
          <canvas ref={keysRef} onPointerDown={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            audition(pitchAt(e.clientY - r.top));
          }} />
        </div>
        <div
          className="roll-scroll"
          ref={scrollRef}
          tabIndex={0}
          role="region"
          aria-label={`Grille du piano roll de ${track.name}. ${describeCursor(cursorEff)} Flèches : déplacer le curseur. Entrée : créer une note au curseur ou choisir celle qui s’y trouve. Alt et flèches : déplacer la note choisie. Maj et flèches gauche/droite : sa longueur. Suppr : l’effacer. Virgule et point : note précédente ou suivante.`}
          onKeyDown={onKey}
          onFocus={() => setGridFocused(true)}
          onBlur={() => setGridFocused(false)}
        >
          <div style={{ position: 'relative', width, height }}>
            <canvas
              ref={gridRef}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              onContextMenu={(e) => e.preventDefault()}
            />
            <div ref={playhead} style={{ position: 'absolute', top: 0, left: 0, width: 2, height, background: 'var(--accent-2)', pointerEvents: 'none', display: 'none' }} />
          </div>
        </div>
      </div>
      {chosenNote && (
        <div className="row wrap note-tools sb-note-tools" role="toolbar" aria-label="Note choisie">
          <span className="small">
            <b>{midiToName(chosenNote.pitch, frenchNotes)}{chosenNote.cents ? ` ${chosenNote.cents > 0 ? '+' : ''}${chosenNote.cents} cents` : ''}</b> <span className="muted">mesure {Math.floor(chosenNote.step / 16) + 1}, pas {Math.round((chosenNote.step % 16) * 100) / 100 + 1}{chosenNote.ornament ? ` · ${chosenNote.ornament}` : ''}</span>
          </span>
          <button className="btn icon small" onClick={() => move(-snap, 0)} aria-label="Plus tôt" title="Plus tôt (Alt+←)"><Icon name="chevronL" /></button>
          <button className="btn icon small" onClick={() => move(snap, 0)} aria-label="Plus tard" title="Plus tard (Alt+→)"><Icon name="chevronR" /></button>
          <button className="btn icon small" onClick={() => move(0, 1)} aria-label="Plus aigu" title="Plus aigu (Alt+↑)">▲</button>
          <button className="btn icon small" onClick={() => move(0, -1)} aria-label="Plus grave" title="Plus grave (Alt+↓)">▼</button>
          <button className="btn icon small" onClick={() => resize(-snap)} aria-label="Plus courte" title="Plus courte (Maj + ←)"><Icon name="minus" /></button>
          <button className="btn icon small" onClick={() => resize(snap)} aria-label="Plus longue" title="Plus longue (Maj + →)"><Icon name="plus" /></button>
          <label className="row small" style={{ gap: 6 }}>
            Cents
            <input type="range" min={-100} max={100} step={5} value={chosenNote.cents ?? 0}
              aria-label="Offset microtonal de la note choisie, en cents"
              aria-valuetext={`${chosenNote.cents ?? 0} cents`}
              onChange={(e) => {
                const cents = +e.target.value;
                editChosen((n) => ({ ...n, ...(cents ? { cents } : { cents: undefined }) }));
              }}
              onPointerUp={() => { if (track) void engine.preview(track, chosenNote.pitch + (chosenNote.cents ?? 0) / 100, chosenNote.vel, 0.5); }}
              style={{ width: 110 }} />
            <span className="val">{chosenNote.cents ?? 0}</span>
          </label>
          {[-50, 0, 50].map((preset) => (
            <button key={preset} className={`chip ${(chosenNote.cents ?? 0) === preset ? 'on' : ''}`}
              aria-pressed={(chosenNote.cents ?? 0) === preset}
              onClick={() => {
                editChosen((n) => ({ ...n, ...(preset ? { cents: preset } : { cents: undefined }) }));
                if (track) void engine.preview(track, chosenNote.pitch + preset / 100, chosenNote.vel, 0.5);
              }}>
              {preset > 0 ? `+${preset}` : preset}
            </button>
          ))}
          <select value={chosenNote.ornament ?? ''} aria-label="Ornement de la note choisie"
            onChange={(e) => {
              const ornament = e.target.value;
              editChosen((n) => ({ ...n, ...(ornament ? { ornament } : { ornament: undefined }) }));
            }}>
            {ORNAMENT_CHOICES.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            {chosenNote.ornament && !ORNAMENT_CHOICES.some((o) => o.id === chosenNote.ornament) && (
              <option value={chosenNote.ornament}>{chosenNote.ornament} (blueprint)</option>
            )}
          </select>
          <button className="btn small danger" onClick={() => editChosen(() => null)}><Icon name="trash" /> Effacer</button>
          <button className="btn small ghost" onClick={() => setSel(null)}>Fermer</button>
        </div>
      )}
      <p className="sr-only" aria-live="polite">{announcement}</p>
      <p className="keyboard-hint">
        Clique ou glisse pour créer une note (la tirer l’allonge), gomme ou clic droit pour effacer. Au clavier : Tab jusqu’à la grille, flèches pour déplacer le curseur ({pitchName(cursorEff.pitch)}, mesure {Math.floor(cursorEff.step / 16) + 1}), Entrée pour créer ou choisir une note, Alt+flèches pour déplacer la note choisie, Maj+←/→ pour sa longueur, Suppr pour l’effacer, « , » et « . » pour passer d’une note à l’autre.
      </p>
    </div>
  );
}
