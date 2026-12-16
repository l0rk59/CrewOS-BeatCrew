// The automation lane of a track: draw a curve of volume, pan or filter over
// the current pattern. Tap to add a point, drag it, double-tap (or right
// click) to remove it; ready-made shapes for the classic moves.

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { AutoParam, AutoPoint, Track } from '../core/types';
import { AUTO_PARAMS, AUTO_PARAM_LIST, autoLabel, autoShape, laneOf, setLane, type AutoShape } from '../core/automation';
import { currentPattern, useStore } from '../state/store';
import { Icon } from './Icon';

const H = 96;
const PAD = 5;

const SHAPES: Record<AutoParam, Array<[AutoShape, string]>> = {
  volume: [['fadeIn', 'Fondu entrant'], ['fadeOut', 'Fondu sortant'], ['dip', 'Creux']],
  pan: [['swing', 'Balance'], ['rise', 'Vers la droite'], ['fall', 'Vers la gauche']],
  filter: [['rise', 'Ouverture'], ['fall', 'Fermeture'], ['dip', 'Creux']],
  reverb: [['throw', 'Envoi en fin de phrase'], ['rise', 'Montée'], ['fall', 'Descente']],
  delay: [['throw', 'Delay throw'], ['rise', 'Montée'], ['fall', 'Descente']],
};

export function AutomationEditor({ track }: { track: Track }) {
  const pattern = useStore(currentPattern);
  const [param, setParam] = useState<AutoParam>('filter');
  const [width, setWidth] = useState(600);
  const [readout, setReadout] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);
  /** the chosen point: buttons and arrow keys move it, no dragging needed */
  const [sel, setSel] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth || 600));
    ro.observe(el);
    setWidth(el.clientWidth || 600);
    return () => ro.disconnect();
  }, []);

  const lane = laneOf(pattern, track.id, param);
  const points = lane?.points ?? [];
  const L = pattern.length;
  const xOf = (step: number) => (step / L) * width;
  const yOf = (v: number) => PAD + (1 - v) * (H - 2 * PAD);

  const write = (pts: AutoPoint[], coalesce?: string) =>
    useStore.getState().update(
      (p) => {
        const pt = p.patterns.find((x) => x.id === pattern.id);
        if (pt) setLane(pt, track.id, param, pts);
      },
      coalesce ? { coalesce } : undefined,
    );

  const local = (e: ReactPointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width };
  };
  const pointAt = (e: ReactPointerEvent): AutoPoint => {
    const { x, y, w } = local(e);
    // a quarter of a step is the finest grid (a sixteenth split in four)
    const step = Math.max(0, Math.min(L, Math.round(((x / w) * L) * 4) / 4));
    const value = Math.max(0, Math.min(1, 1 - (y - PAD) / (H - 2 * PAD)));
    return { step, value: Math.round(value * 100) / 100 };
  };
  const nearest = (e: ReactPointerEvent) => {
    const { x, y } = local(e);
    return points.findIndex((p) => Math.abs(xOf(p.step) - x) < 10 && Math.abs(yOf(p.value) - y) < 10);
  };

  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    const i = nearest(e);
    if (e.button === 2) {
      if (i >= 0) write(points.filter((_, k) => k !== i));
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    if (i >= 0) {
      drag.current = i;
      setSel(i);
      setReadout(autoLabel(param, points[i].value));
      return;
    }
    const pt = pointAt(e);
    const next = [...points, pt].sort((a, b) => a.step - b.step);
    drag.current = next.indexOf(pt);
    setSel(next.indexOf(pt));
    write(next);
    setReadout(autoLabel(param, pt.value));
  };
  const chosen = sel !== null && points[sel] ? sel : null;
  const nudge = (dStep: number, dValue: number) => {
    if (chosen === null) return;
    const lo = chosen > 0 ? points[chosen - 1].step : 0;
    const hi = chosen + 1 < points.length ? points[chosen + 1].step : L;
    const p = points[chosen];
    const moved = { step: Math.max(lo, Math.min(hi, p.step + dStep)), value: Math.round(Math.max(0, Math.min(1, p.value + dValue)) * 100) / 100 };
    write(points.map((x, k) => (k === chosen ? moved : x)), `auto:${track.id}:${param}`);
    setReadout(autoLabel(param, moved.value));
  };
  const removeChosen = () => {
    if (chosen === null) return;
    write(points.filter((_, k) => k !== chosen));
    setSel(null);
  };
  const onKey = (e: ReactKeyboardEvent) => {
    const keys: Record<string, () => void> = {
      ArrowLeft: () => (chosen === null ? setSel(points.length ? points.length - 1 : null) : nudge(e.shiftKey ? -4 : -1, 0)),
      ArrowRight: () => (chosen === null ? setSel(points.length ? 0 : null) : nudge(e.shiftKey ? 4 : 1, 0)),
      ArrowUp: () => nudge(0, e.shiftKey ? 0.1 : 0.02),
      ArrowDown: () => nudge(0, e.shiftKey ? -0.1 : -0.02),
      Tab: () => undefined,
      Delete: removeChosen,
      Backspace: removeChosen,
      Enter: () => {
        // a new point in the middle of the gap after the chosen one (or of the lane)
        const a = chosen !== null ? points[chosen].step : 0;
        const b = chosen !== null && chosen + 1 < points.length ? points[chosen + 1].step : L;
        const pt = { step: Math.round(((a + b) / 2) * 4) / 4, value: chosen !== null ? points[chosen].value : AUTO_PARAMS[param].neutral };
        const next = [...points, pt].sort((x, y) => x.step - y.step);
        write(next);
        setSel(next.indexOf(pt));
      },
      Escape: () => setSel(null),
    };
    const f = keys[e.key];
    if (f && e.key !== 'Tab') {
      e.preventDefault();
      f();
    }
  };
  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const i = drag.current;
    if (i === null || !points[i]) return;
    const pt = pointAt(e);
    // a point stays between its neighbours
    const lo = i > 0 ? points[i - 1].step : 0;
    const hi = i + 1 < points.length ? points[i + 1].step : L;
    const moved = points.map((p, k) => (k === i ? { step: Math.max(lo, Math.min(hi, pt.step)), value: pt.value } : p));
    write(moved, `auto:${track.id}:${param}`);
    setReadout(autoLabel(param, pt.value));
  };
  const onUp = () => {
    drag.current = null;
    setTimeout(() => setReadout(null), 900);
  };

  const neutral = AUTO_PARAMS[param].neutral;
  const line = points.length
    ? [`0,${yOf(points[0].value)}`, ...points.map((p) => `${xOf(p.step)},${yOf(p.value)}`), `${width},${yOf(points[points.length - 1].value)}`].join(' ')
    : '';

  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row wrap" style={{ gap: 6 }}>
        <div className="seg" role="group" aria-label="Paramètre automatisé">
          {AUTO_PARAM_LIST.map((p) => (
            <button key={p} className={param === p ? 'on' : ''} aria-pressed={param === p} onClick={() => setParam(p)}>
              {AUTO_PARAMS[p].label}
              {laneOf(pattern, track.id, p)?.points.length ? ' •' : ''}
            </button>
          ))}
        </div>
        {SHAPES[param].map(([shape, label]) => (
          <button key={shape} className="chip" onClick={() => write(autoShape(param, shape, L))}>{label}</button>
        ))}
        {points.length > 0 && <button className="chip" onClick={() => write([])}>Effacer</button>}
        {readout && <span className="small" style={{ color: 'var(--accent-2)' }}>{readout}</span>}
      </div>
      <div ref={box} className="auto-lane" style={{ height: H }}>
        <svg
          width={width}
          height={H}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onDoubleClick={(e) => {
            const i = nearest(e as unknown as ReactPointerEvent);
            if (i >= 0) write(points.filter((_, k) => k !== i));
          }}
          onContextMenu={(e) => e.preventDefault()}
          onKeyDown={onKey}
          tabIndex={0}
          role="application"
          aria-label={`Courbe de ${AUTO_PARAMS[param].label.toLowerCase()} de ${track.name}, ${points.length} points. ${chosen !== null ? `Point choisi : ${autoLabel(param, points[chosen].value)}. ` : ''}Flèches : choisir et déplacer un point, Entrée : ajouter un point, Suppr : l’enlever.`}
        >
          {Array.from({ length: Math.floor(L / 16) + 1 }, (_, b) => (
            <line key={b} x1={xOf(b * 16)} x2={xOf(b * 16)} y1={0} y2={H} stroke="var(--line)" strokeWidth={1} />
          ))}
          <line x1={0} x2={width} y1={yOf(neutral)} y2={yOf(neutral)} stroke="var(--faint)" strokeDasharray="4 4" strokeWidth={1} />
          {line && <polyline points={line} fill="none" stroke="var(--accent)" strokeWidth={2} />}
          {points.map((p, i) => (
            <circle key={i} cx={xOf(p.step)} cy={yOf(p.value)} r={i === chosen ? 7 : 5} fill={i === chosen ? 'var(--accent-2)' : 'var(--accent)'} stroke={i === chosen ? '#ffffff' : 'var(--bg)'} strokeWidth={i === chosen ? 2 : 1.5} />
          ))}
        </svg>
      </div>
      {chosen !== null && (
        <div className="row wrap" role="toolbar" aria-label="Point choisi">
          <span className="small">Point {chosen + 1} : <b>{autoLabel(param, points[chosen].value)}</b></span>
          <button className="btn icon small" onClick={() => nudge(-1, 0)} aria-label="Plus tôt"><Icon name="chevronL" /></button>
          <button className="btn icon small" onClick={() => nudge(1, 0)} aria-label="Plus tard"><Icon name="chevronR" /></button>
          <button className="btn icon small" onClick={() => nudge(0, 0.05)} aria-label="Plus haut">▲</button>
          <button className="btn icon small" onClick={() => nudge(0, -0.05)} aria-label="Plus bas">▼</button>
          <button className="btn small danger" onClick={removeChosen}><Icon name="trash" /> Enlever</button>
        </div>
      )}
      <p className="tiny muted">
        Courbe de la partie « {pattern.name} ». Touche pour ajouter un point, puis fais-le glisser ou utilise les boutons (ou les flèches du clavier). Clic droit ou deux touches : l’enlever. La ligne pointillée est la position neutre.
      </p>
    </div>
  );
}
