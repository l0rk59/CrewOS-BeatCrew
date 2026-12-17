import { memo, useEffect, useState } from 'react';
import type { Note, Track } from '../../core/types';
import { BASS_PRESETS, DRUM_LABELS, SYNTH_PRESETS } from '../../core/presets';
import { makeBassTrack, makeDrumTrack, makeSamplerTrack, makeSynthTrack } from '../../core/project';
import { uid } from '../../core/random';
import { engine } from '../../audio/engine/engine';
import { useStore, currentPattern } from '../../state/store';
import { usePlayhead, useSamples } from '../hooks';
import { Icon } from '../Icon';
import { TrackEditor } from '../TrackEditor';
import { CREW, type AgentId } from '../../agents/types';


/** Mini-présence agents (direction C discrète, locale à cette vue ;
 *  données CREW, sans dépendre de CrewPresence créé en parallèle). */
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

type Tool = 'note' | 'accent' | 'ghost' | 'roll2' | 'roll3' | 'trip';

const TOOLS: Array<{ id: Tool; label: string }> = [
  { id: 'note', label: 'Note' },
  { id: 'accent', label: 'Accent' },
  { id: 'ghost', label: 'Ghost' },
  { id: 'roll2', label: 'Roll ×2' },
  { id: 'roll3', label: 'Roll ×3' },
  { id: 'trip', label: 'Triolet' },
];

function notesFor(tool: Tool, step: number): Note[] {
  switch (tool) {
    case 'accent':
      return [{ step, len: 1, pitch: 60, vel: 1 }];
    case 'ghost':
      return [{ step, len: 1, pitch: 60, vel: 0.45 }];
    case 'roll2':
      return [0, 0.5].map((o, i) => ({ step: step + o, len: 0.5, pitch: 60, vel: 0.6 + i * 0.25 }));
    case 'roll3':
      return [0, 1 / 3, 2 / 3].map((o, i) => ({ step: step + o, len: 1 / 3, pitch: 60, vel: 0.55 + i * 0.17 }));
    case 'trip':
      return [0, 2 / 3, 4 / 3].map((o, i) => ({ step: step + o, len: 2 / 3, pitch: 60, vel: 0.6 + i * 0.15 }));
    default:
      return [{ step, len: 1, pitch: 60, vel: 0.85 }];
  }
}

function toggleDrum(trackId: string, cell: number, tool: Tool): void {
  const st = useStore.getState();
  const patternId = st.patternId;
  const track = st.project.tracks.find((t) => t.id === trackId);
  st.update((p) => {
    const pt = p.patterns.find((x) => x.id === patternId);
    if (!pt) return;
    const list = pt.notes[trackId] ?? [];
    const span = tool === 'trip' ? 2 : 1;
    const inCell = list.filter((n) => n.step >= cell - 0.001 && n.step < cell + span - 0.001);
    const rest = list.filter((n) => !inCell.includes(n));
    const want = notesFor(tool, cell);
    const same = inCell.length === want.length && inCell.every((n, i) => Math.abs(n.vel - want[i].vel) < 0.12);
    pt.notes[trackId] = same ? rest : [...rest, ...want].sort((a, b) => a.step - b.step);
  });
  if (track && !engine.playing) void engine.preview(track, 60, tool === 'ghost' ? 0.45 : tool === 'accent' ? 1 : 0.85);
}

interface RowProps {
  track: Track;
  notes: Note[];
  start: number;
  count: number;
  tool: Tool;
  selected: boolean;
  low: number;
  high: number;
  /** cycle monde du pattern : accents qui marquent les temps, pas c % 4 */
  cycle?: { cycleSteps: number; accents: number[]; name: string };
  /** position of the row in the grid (keyboard navigation) */
  rowIndex: number;
  /** the grid's single tab stop: the first cell of the first row */
  tabStop: boolean;
}

const Row = memo(function Row({ track, notes, start, count, tool, selected, low, high, cycle, rowIndex, tabStop }: RowProps) {
  const cells = Array.from({ length: count }, (_, i) => start + i);
  const isDrum = track.kind === 'drum';
  const byCell = new Map<number, Note[]>();
  for (const n of notes) {
    const c = Math.floor(n.step + 0.001);
    if (c < start || c >= start + count) continue;
    const arr = byCell.get(c) ?? [];
    arr.push(n);
    byCell.set(c, arr);
  }
  const toggle = (k: 'mute' | 'solo') => useStore.getState().update((p) => {
    const t = p.tracks.find((x) => x.id === track.id);
    if (t) t.mixer[k] = !t.mixer[k];
  });
  return (
    <div className="seq-row">
      <div className={`track-head ${selected ? 'sel' : ''}`}>
        {/* le nom est le bouton de sélection de la piste (audit X1) */}
        <button type="button" className="name" title={track.name} aria-pressed={selected} aria-label={`Sélectionner la piste ${track.name}`} onClick={() => useStore.getState().selectTrack(track.id)}>
          <span className="dot" style={{ background: track.color }} />
          <span className="nm-text">{track.name}</span>
        </button>
        <span className="ms">
          <button className={`m ${track.mixer.mute ? 'on' : ''}`} aria-pressed={track.mixer.mute} onClick={() => toggle('mute')} title={`Muet ${track.name}`} aria-label={`Muet ${track.name}`}>M</button>
          <button className={`s ${track.mixer.solo ? 'on' : ''}`} aria-pressed={track.mixer.solo} onClick={() => toggle('solo')} title={`Solo ${track.name}`} aria-label={`Solo ${track.name}`}>S</button>
        </span>
      </div>
      <div className="steps" style={{ gridTemplateColumns: `repeat(${count}, 1fr)`, ['--cells' as string]: count }} role="group" aria-label={`Pas de ${track.name}`}>
        {cells.map((c) => {
          const list = byCell.get(c) ?? [];
          const beat = cycle ? cycle.accents.includes(c % cycle.cycleSteps) : c % 4 === 0;
          if (isDrum) {
            const on = list.length > 0;
            const vel = on ? Math.max(...list.map((n) => n.vel)) : 0;
            return (
              <button
                key={c}
                className={`step ${beat ? 'beat' : ''} ${on ? 'on' : ''}`}
                style={{ ['--c' as string]: track.color }}
                onClick={() => toggleDrum(track.id, c, tool)}
                // le texte visible « ×N » du roll doit être DANS le nom
                // accessible (WCAG 2.5.3 label-content-name-mismatch, CI #16)
                aria-label={`${track.name}, pas ${c + 1}${list.length > 1 ? `, roll ×${list.length}` : ''}${cycle && beat ? `, accent du cycle ${cycle.name}` : ''}`}
                aria-pressed={on}
                data-r={rowIndex}
                data-c={c}
                tabIndex={tabStop && c === start ? 0 : -1}
              >
                {on && <span className="vel" style={{ height: `${Math.round((1 - vel) * 100)}%` }} />}
                {list.length > 1 && <span className="roll">×{list.length}</span>}
              </button>
            );
          }
          return (
            <button
              type="button"
              key={c}
              className={`melodic-cell ${beat ? 'beat' : ''}`}
              style={{ ['--c' as string]: track.color, background: beat ? 'var(--panel3)' : undefined }}
              aria-label={`${track.name}, pas ${c + 1}${list.length ? `, ${list.length} note${list.length > 1 ? 's' : ''}` : ''}${list.some((n) => n.slide) ? ', glissé ↗' : ''} : ouvrir dans le piano roll`}
              data-r={rowIndex}
              data-c={c}
              tabIndex={tabStop && c === start ? 0 : -1}
              onClick={() => {
                useStore.getState().selectTrack(track.id);
                useStore.getState().setView('pianoroll');
              }}
            >
              {list.map((n, i) => {
                const y = 1 - (n.pitch - low) / Math.max(1, high - low);
                return (
                  <span
                    key={i}
                    className="n"
                    style={{ left: `${((n.step - c) * 100).toFixed(1)}%`, width: `${Math.min(100 * n.len, 400)}%`, top: `${Math.max(2, Math.min(30, y * 30))}px` }}
                  />
                );
              })}
              {list.some((n) => n.slide) && <span className="slide">↗</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
});

function Playhead({ start, count }: { start: number; count: number }) {
  const pos = usePlayhead();
  const playMode = useStore((s) => s.playMode);
  if (pos < 0 || playMode !== 'pattern') return null;
  const cell = Math.floor(pos);
  if (cell < start || cell >= start + count) return null;
  return <div className="playhead" style={{ left: `calc(${((cell - start) / count) * 100}% )`, width: `calc(100% / ${count})` }} />;
}

function AddTrack() {
  const samples = useSamples();
  const add = (value: string) => {
    if (!value) return;
    const [kind, name] = value.split(':');
    let t: Track;
    if (kind === 'drum') t = makeDrumTrack(name as keyof typeof DRUM_LABELS, { sound: { seed: Math.floor(Math.random() * 9999) } });
    else if (kind === 'synth') t = makeSynthTrack('melody', name, SYNTH_PRESETS[name].label);
    else if (kind === 'bass') t = makeBassTrack(name);
    else t = makeSamplerTrack(name, { name: samples.find((s) => s.id === name)?.name ?? 'Sample', role: 'sample', sampler: { mode: 'chromatic' } });
    useStore.getState().update((p) => {
      p.tracks.push(t);
      for (const pt of p.patterns) pt.notes[t.id] = [];
    });
    useStore.getState().selectTrack(t.id);
  };
  return (
    <select value="" onChange={(e) => add(e.target.value)} aria-label="Ajouter une piste" style={{ maxWidth: 140 }}>
      <option value="">+ Piste</option>
      <optgroup label="Batterie">
        {Object.entries(DRUM_LABELS).map(([k, v]) => <option key={k} value={`drum:${k}`}>{v}</option>)}
      </optgroup>
      <optgroup label="Synthés">
        {Object.entries(SYNTH_PRESETS).map(([k, v]) => <option key={k} value={`synth:${k}`}>{v.label}</option>)}
      </optgroup>
      <optgroup label="Basses">
        {Object.entries(BASS_PRESETS).map(([k, v]) => <option key={k} value={`bass:${k}`}>{v.label}</option>)}
      </optgroup>
      {samples.length > 0 && (
        <optgroup label="Samples">
          {samples.map((s) => <option key={s.id} value={`sampler:${s.id}`}>{s.name}</option>)}
        </optgroup>
      )}
    </select>
  );
}

export function SequencerView() {
  const project = useStore((s) => s.project);
  const pattern = useStore(currentPattern);
  const page = useStore((s) => s.page);
  const selectedId = useStore((s) => s.selectedTrackId);
  const [tool, setTool] = useState<Tool>('note');
  const [wide, setWide] = useState(() => window.innerWidth >= 1300);
  // Mobile (lot C) : 8 pas par page, la grille tient sans scroll
  // horizontal. Les cycles monde ne sont jamais coupés (voir perPage).
  const [narrow, setNarrow] = useState(() => window.innerWidth <= 820);
  const [editorOpen, setEditorOpen] = useState(() => window.innerWidth > 820);
  const [moreOpen, setMoreOpen] = useState(() => window.innerWidth > 820);
  useEffect(() => {
    const on = () => { setWide(window.innerWidth >= 1300); setNarrow(window.innerWidth <= 820); };
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const cycle = pattern.cycle;
  // Page = un cycle entier (compás 24, aksak 14…) : paginer par 16
  // coupait le cycle en plein milieu et faussait la lecture des accents.
  const perPage = cycle
    ? (wide && cycle.cycleSteps * 2 <= 64 && pattern.length >= cycle.cycleSteps * 2 ? cycle.cycleSteps * 2 : cycle.cycleSteps)
    : (wide && pattern.length >= 32 ? 32 : narrow ? 8 : 16);
  const pages = Math.max(1, Math.ceil(pattern.length / perPage));
  const curPage = Math.min(page, pages - 1);
  const start = curPage * perPage;
  const count = Math.min(perPage, pattern.length - start);
  const selected = project.tracks.find((t) => t.id === selectedId) ?? null;

  const setLength = (len: number) => useStore.getState().update((p) => {
    const pt = p.patterns.find((x) => x.id === pattern.id);
    if (!pt) return;
    if (len > pt.length) {
      // grow by repeating what is there
      for (const id of Object.keys(pt.notes)) {
        const src = pt.notes[id];
        const out = [...src];
        for (let o = pt.length; o < len; o += pt.length) for (const n of src) if (n.step + o < len) out.push({ ...n, step: n.step + o });
        pt.notes[id] = out;
      }
    } else {
      for (const id of Object.keys(pt.notes)) pt.notes[id] = pt.notes[id].filter((n) => n.step < len);
    }
    pt.length = len;
  });

  const newPattern = (copy: boolean) => {
    const id = uid('pat');
    useStore.getState().update((p) => {
      const src = p.patterns.find((x) => x.id === pattern.id)!;
      const notes: Record<string, Note[]> = {};
      for (const t of p.tracks) notes[t.id] = copy ? JSON.parse(JSON.stringify(src.notes[t.id] ?? [])) : [];
      p.patterns.push({
        id,
        name: `${copy ? src.name + ' (copie)' : 'Pattern ' + String.fromCharCode(65 + p.patterns.length)}`,
        length: src.length, notes,
        // la copie garde le cycle monde (sinon signature/accents perdus)
        ...(copy && src.cycle ? { cycle: JSON.parse(JSON.stringify(src.cycle)) } : {}),
        ...(copy && src.automation ? { automation: JSON.parse(JSON.stringify(src.automation)) } : {}),
      });
      if (copy && p.chords[src.id]) p.chords[id] = JSON.parse(JSON.stringify(p.chords[src.id]));
    });
    useStore.getState().selectPattern(id);
  };

  const clearTrack = () => {
    if (!selected) return;
    useStore.getState().update((p) => {
      const pt = p.patterns.find((x) => x.id === pattern.id);
      if (pt) pt.notes[selected.id] = [];
    });
  };

  const renamePattern = (name: string) => useStore.getState().update((p) => {
    const pt = p.patterns.find((x) => x.id === pattern.id);
    if (pt) pt.name = name;
  }, { coalesce: `pname:${pattern.id}` });

  const melodic = project.tracks.filter((t) => t.kind !== 'drum');
  const ranges = new Map<string, [number, number]>();
  for (const t of melodic) {
    const ps = (pattern.notes[t.id] ?? []).map((n) => n.pitch);
    ranges.set(t.id, ps.length ? [Math.min(...ps) - 1, Math.max(...ps) + 1] : [48, 72]);
  }

  // the step grid is one stop for the Tab key; the arrows move inside it (WAI-ARIA roving tabindex)
  const firstRow = project.tracks[0]?.id;
  const onGridKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    const r = el.dataset.r;
    const c = el.dataset.c;
    if (r === undefined || c === undefined) return;
    const move: Record<string, [number, number]> = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
    let target: HTMLElement | null = null;
    if (move[e.key]) {
      const [dr, dc] = move[e.key];
      let rr = +r + dr;
      // every row has cells (drum steps, melodic shortcuts): none is skipped
      while (rr >= 0 && rr < project.tracks.length && !target) {
        target = e.currentTarget.querySelector(`[data-r="${rr}"][data-c="${+c + dc}"]`);
        if (!target && dr === 0) break;
        rr += dr || 1;
      }
    } else if (e.key === 'Home' || e.key === 'End') {
      const row = e.currentTarget.querySelectorAll<HTMLElement>(`[data-r="${r}"]`);
      target = e.key === 'Home' ? row[0] : row[row.length - 1];
    }
    if (target) {
      e.preventDefault();
      el.tabIndex = -1;
      target.tabIndex = 0;
      target.focus();
    }
  };

  return (
    <div className="view sb-view sb-seq">
      <header className="sb-hero">
        <div className="sb-hero-main">
          <span className="sb-eyebrow">Studio · Étape 1 — le groove</span>
          <h2 className="sb-title">Séquenceur</h2>
          <p className="sb-guide">Touche un pas pour poser ou retirer un coup. Les pistes mélodiques s’ouvrent dans le piano roll d’un tap.</p>
          <CrewMini ids={['drums', 'bass']} />
        </div>
        <div className="sb-hero-side">
          <span className="sb-stats">{pattern.length} pas · {project.tracks.length} piste{project.tracks.length > 1 ? 's' : ''}{cycle ? ` · cycle ${cycle.name}` : ''}</span>
        </div>
      </header>
      <section className="sb-panel sb-seq-tools" aria-label="Pattern et outils">
      <div className="row seq-toolbar sb-primary-row">
        <input className="input" value={pattern.name} onChange={(e) => renamePattern(e.target.value)} style={{ width: 150 }} aria-label="Nom du pattern" />
        <select value={pattern.length} onChange={(e) => setLength(+e.target.value)} aria-label="Longueur">
          {cycle
            ? [...new Set([cycle.cycleSteps, cycle.cycleSteps * 2, cycle.cycleSteps * 4, cycle.cycleSteps * 8, pattern.length])]
                .sort((a, b) => a - b)
                .map((n) => <option key={n} value={n}>{n / cycle.cycleSteps} cycle{n > cycle.cycleSteps ? 's' : ''} {cycle.name} ({n} pas)</option>)
            : [16, 32, 64, 128].map((n) => <option key={n} value={n}>{n / 16} mesure{n > 16 ? 's' : ''}</option>)}
        </select>
        {cycle && <span className="small muted">Cycle {cycle.name} · {cycle.cycleSteps} pas · accents {cycle.accents.map((a) => a + 1).join('-')}</span>}
      </div>
      <div className="row seq-toolbar sb-primary-row">
        <div className="seg" role="group" aria-label="Outil">
          {TOOLS.map((t) => (
            <button key={t.id} className={tool === t.id ? 'on' : ''} aria-pressed={tool === t.id} onClick={() => setTool(t.id)}>{t.label}</button>
          ))}
        </div>
        <div className="spacer" />
        <div className="pager">
          <button className="btn icon small" disabled={curPage === 0} onClick={() => useStore.getState().setPage(curPage - 1)} aria-label={cycle ? 'Cycles précédents' : 'Mesures précédentes'}><Icon name="chevronL" /></button>
          <span className="small muted">
            {cycle
              ? `Cycle${perPage > cycle.cycleSteps ? 's' : ''} ${start / cycle.cycleSteps + 1}${perPage > cycle.cycleSteps ? `–${(start + count) / cycle.cycleSteps}` : ''} / ${pattern.length / cycle.cycleSteps}`
              : perPage < 16
                ? `Pas ${start + 1}–${start + count} / ${pattern.length}`
                : `Mesure${perPage > 16 ? 's' : ''} ${start / 16 + 1}${perPage > 16 ? `–${(start + count) / 16}` : ''} / ${pattern.length / 16}`}
          </span>
          <button className="btn icon small" disabled={curPage >= pages - 1} onClick={() => useStore.getState().setPage(curPage + 1)} aria-label={cycle ? 'Cycles suivants' : 'Mesures suivantes'}><Icon name="chevronR" /></button>
        </div>
      </div>
      <details className="sb-more" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
        <summary>Patterns et pistes</summary>
        <div className="sb-more-body">
          <button className="btn small" onClick={() => newPattern(false)}><Icon name="plus" /> Pattern</button>
          <button className="btn small" onClick={() => newPattern(true)}><Icon name="copy" /> Dupliquer</button>
          <AddTrack />
          <span className="small muted">Ajoute batterie, synthé, basse ou sample ; le nouvel instrument devient la piste sélectionnée.</span>
        </div>
      </details>
      </section>
      <div className="sb-stage sb-seq-stage">
      <div className="seq-scroll">
      <div className="seq" onKeyDown={onGridKey}>
        {project.tracks.map((t, i) => (
          <Row
            key={t.id}
            track={t}
            notes={pattern.notes[t.id] ?? []}
            start={start}
            count={count}
            tool={tool}
            selected={t.id === selectedId}
            cycle={cycle}
            low={ranges.get(t.id)?.[0] ?? 48}
            high={ranges.get(t.id)?.[1] ?? 72}
            rowIndex={i}
            tabStop={t.id === firstRow}
          />
        ))}
        <div className="seq-row" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
          <div />
          <div style={{ position: 'relative' }}>
            <Playhead start={start} count={count} />
          </div>
        </div>
      </div>
      </div>
      </div>
      {project.tracks.length === 0 && <div className="empty sb-seq-empty">Aucune piste. Ajoute-en une, ou demande un beat aux agents.</div>}
      {selected && (
        <section className="sb-inspector" aria-label="Inspecteur de piste">
          <div className="row">
            <span className="small muted grow">Piste sélectionnée : réglages du son et du mixage. Les pistes mélodiques s’éditent dans le piano roll.</span>
            <button className="btn small" onClick={clearTrack}><Icon name="eraser" /> Vider dans ce pattern</button>
          </div>
          {/* replié en mobile : la grille reste l'écran principal,
              l'éditeur s'ouvre d'un tap sans long scroll pour l'atteindre */}
          <details className="track-editor-fold" open={editorOpen} onToggle={(e) => setEditorOpen(e.currentTarget.open)}>
            <summary>Réglages de la piste {selected.name}</summary>
            <TrackEditor track={selected} />
          </details>
        </section>
      )}
    </div>
  );
}
