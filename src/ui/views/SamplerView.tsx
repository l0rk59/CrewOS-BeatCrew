import { useEffect, useMemo, useRef, useState } from 'react';
import type { AudioData, Note } from '../../core/types';
import { Rng } from '../../core/random';
import { makeSamplerTrack } from '../../core/project';
import { keyLabel } from '../../core/theory';
import { samples } from '../../audio/samples';
import { engine } from '../../audio/engine/engine';
import { renderProject } from '../../audio/engine/render';
import { MicRecorder } from '../../audio/io';
import { detectKey, detectOnsets, estimateBpm, measureLoudness } from '../../audio/dsp/analysis';
import { durationOf, equalSlices, fadeAudio, gridSlices, limitSlices, normalizeAudio, pitchShift, resampleAudio, reverseAudio, sliceAudio, sliceEnd, timeStretch } from '../../audio/dsp/edit';
import { vinylize } from '../../audio/dsp/vinyl';
import { digRecord } from '../../agents/music/digger';
import type { DigStyle } from '../../agents/genres';
import { useStore, currentPattern } from '../../state/store';
import { importAudio } from '../../state/files';
import { deleteSampleFromLibrary } from '../../state/session';
import { pickFile, confirmAction } from '../../platform';
import { useFrame, useSamples } from '../hooks';
import { setSelectionBound } from '../a11y';
import { Icon } from '../Icon';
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

const DIG: Array<{ id: DigStyle; label: string }> = [
  { id: 'soul', label: 'Soul' },
  { id: 'jazz', label: 'Jazz' },
  { id: 'gospel', label: 'Gospel' },
  { id: 'orchestral', label: 'Orchestral' },
  { id: 'dreamy', label: 'Rêveur' },
  { id: 'choir', label: 'Chœurs' },
  { id: 'break', label: 'Break de batterie' },
];

function Waveform({ data, slices, sel, onSel, onTap }: { data: AudioData; slices: number[]; sel: [number, number] | null; onSel: (s: [number, number] | null) => void; onTap: (t: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const dur = durationOf(data);
  const drag = useRef<{ start: number; moved: boolean } | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const w = c.clientWidth;
    const h = c.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    c.width = w * dpr;
    c.height = h * dpr;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    if (sel) {
      g.fillStyle = 'rgba(139,108,255,0.22)';
      g.fillRect((sel[0] / dur) * w, 0, ((sel[1] - sel[0]) / dur) * w, h);
    }
    const ch = data.channels[0];
    const step = Math.max(1, Math.floor(ch.length / w));
    g.fillStyle = '#2ee6b6';
    for (let x = 0; x < w; x++) {
      let mn = 1;
      let mx = -1;
      const from = x * step;
      for (let i = from; i < from + step && i < ch.length; i += 4) {
        const v = ch[i];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      if (mx < mn) continue;
      g.fillRect(x, h / 2 - mx * h * 0.46, 1, Math.max(1, (mx - mn) * h * 0.46));
    }
    g.fillStyle = '#ffd166';
    g.font = '10px sans-serif';
    slices.forEach((s, i) => {
      const x = (s / dur) * w;
      g.fillRect(x, 0, 1, h);
      g.fillText(String(i + 1), x + 3, 11);
    });
  }, [data, slices, sel, dur]);

  const timeAt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(dur, ((e.clientX - r.left) / r.width) * dur));
  };
  return (
    <canvas
      ref={ref}
      className="wave"
      role="img"
      aria-label={`Forme d'onde, ${dur.toFixed(2)} secondes${sel ? `, sélection de ${sel[0].toFixed(2)} à ${sel[1].toFixed(2)} secondes` : ', pas de sélection'}. Glisser pour sélectionner, toucher pour écouter ; les champs Début et Fin ci-dessous font la même sélection au clavier.`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { start: timeAt(e), moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const t = timeAt(e);
        if (Math.abs(t - d.start) > dur * 0.005) {
          d.moved = true;
          onSel([Math.min(d.start, t), Math.max(d.start, t)]);
        }
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (d && !d.moved) {
          onSel(null);
          onTap(timeAt(e));
        }
      }}
    />
  );
}

/**
 * Champ début/fin de la sélection (secondes). Le texte tapé est gardé tel
 * quel pendant la frappe (« 1. » puis « 1.5 ») ; hors focus, le champ suit
 * la sélection, y compris quand elle est faite au pointeur sur la forme
 * d'onde. Vider le champ puis en sortir efface la sélection.
 */
function SelectionField({ label, ariaLabel, value, placeholder, max, onCommit, onClear }: {
  label: string;
  ariaLabel: string;
  value: number | null;
  placeholder: string;
  max: number;
  onCommit: (v: number) => void;
  onClear: () => void;
}) {
  const [text, setText] = useState(value === null ? '' : value.toFixed(2));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value === null ? '' : value.toFixed(2));
  }, [value]);
  return (
    <label className="row small" style={{ gap: 6 }}>
      {label}
      <input
        className="input"
        type="number"
        min={0}
        max={max}
        step={0.01}
        value={text}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onFocus={() => { focused.current = true; }}
        onBlur={() => {
          focused.current = false;
          if (text.trim() === '') onClear();
          else setText(value === null ? '' : value.toFixed(2));
        }}
        onChange={(e) => {
          setText(e.target.value);
          const v = parseFloat(e.target.value.replace(',', '.'));
          if (Number.isFinite(v)) onCommit(v);
        }}
      />
    </label>
  );
}

export function SamplerView() {
  const list = useSamples();
  const selectedId = useStore((s) => s.selectedSampleId);
  const project = useStore((s) => s.project);
  const pattern = useStore(currentPattern);
  const sel = list.find((s) => s.id === selectedId) ?? list[0];
  const entry = sel ? samples.get(sel.id) : undefined;
  const [slices, setSlices] = useState<number[]>([]);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [sens, setSens] = useState(0.5);
  const [count, setCount] = useState(8);
  const sampleInfo = (s: typeof sel) => (s ? [s.bpm ? `${Math.round(s.bpm * 10) / 10} BPM` : '', s.key ?? ''].filter(Boolean).join(' · ') : '');
  const [info, setInfo] = useState<string>(() => sampleInfo(sel));
  const [semis, setSemis] = useState(0);
  const [digStyle, setDigStyle] = useState<DigStyle>('soul');
  const [busy, setBusy] = useState('');
  const rec = useRef<MicRecorder | null>(null);
  const [recLevel, setRecLevel] = useState(0);
  const [recording, setRecording] = useState(false);
  const [editOpen, setEditOpen] = useState(() => window.innerWidth > 820);

  // Changement de sample : réinitialisation pendant le rendu (motif React)
  // plutôt qu'un effet setState + dépendance manquante sur `sel` entier —
  // seul l'id déclenche, un BPM détecté ensuite n'efface pas les chops.
  const [prevSelId, setPrevSelId] = useState(sel?.id);
  if (sel?.id !== prevSelId) {
    setPrevSelId(sel?.id);
    setSlices([]);
    setRange(null);
    setInfo(sampleInfo(sel));
  }

  useFrame(() => {
    if (rec.current) setRecLevel(rec.current.level());
  }, recording);

  const toast = useStore.getState().toast;
  const work = async (label: string, fn: () => Promise<void> | void) => {
    setBusy(label);
    await new Promise((r) => setTimeout(r, 20));
    try {
      await fn();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy('');
    }
  };

  const apply = (fn: (a: AudioData) => AudioData, label: string, patch: { bpm?: number } = {}) =>
    void work(label, () => {
      if (!sel || !entry) return;
      samples.update(sel.id, fn(entry.data), patch);
      setSlices([]);
      setRange(null);
    });

  const startRec = async () => {
    if (!MicRecorder.supported()) {
      toast('Le micro n’est pas disponible ici.', 'error');
      return;
    }
    try {
      const r = new MicRecorder();
      await r.start();
      rec.current = r;
      setRecording(true);
    } catch (e) {
      toast(`Micro refusé : ${(e as Error).message}`, 'error');
    }
  };

  const stopRec = async () => {
    const r = rec.current;
    rec.current = null;
    setRecording(false);
    if (!r) return;
    await work('Décodage…', async () => {
      const data = normalizeAudio(await r.stop(), 0.95);
      const meta = samples.add(data, { name: `Micro ${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`, source: 'mic' });
      useStore.getState().selectSample(meta.id);
    });
  };

  const dig = () =>
    void work('Crate presse un disque…', async () => {
      const ctx = { samples, log: (_a: string, _k: string, text: string) => setInfo(text), render: renderProject };
      const res = await digRecord({ style: digStyle, bpm: project.bpm, key: project.key }, new Rng(Date.now()), ctx as never);
      useStore.getState().selectSample(res.sampleId);
      setTimeout(() => setSlices(res.slices), 0);
      setInfo(`${Math.round(res.bpm)} BPM · ${res.style === 'break' ? 'break' : keyLabel(res.key)} · ${res.slices.length} chops`);
    });

  const analyse = () =>
    void work('Analyse…', () => {
      if (!sel || !entry) return;
      const bpm = estimateBpm(entry.data);
      const key = detectKey(entry.data);
      const loud = measureLoudness(entry.data);
      samples.setInfo(sel.id, { bpm: bpm.bpm, key: key.name });
      setInfo(`${bpm.bpm} BPM (confiance ${Math.round(bpm.confidence * 100)} %) · tonalité ${key.name} · ${loud.lufs.toFixed(1)} LUFS · crête ${loud.peakDb.toFixed(1)} dBFS`);
    });

  const chop = (mode: 'transients' | 'equal' | 'beats') => {
    if (!entry || !sel) return;
    const dur = durationOf(entry.data);
    const offset = range?.[0] ?? 0;
    const region = range ? sliceAudio(entry.data, range[0], range[1]) : entry.data;
    let s: number[];
    if (mode === 'transients') s = limitSlices(detectOnsets(region, { sensitivity: sens }), 32).map((t) => t + offset);
    else if (mode === 'equal') s = equalSlices(range ? range[1] - range[0] : dur, count).map((t) => t + offset);
    else s = gridSlices(range ? range[1] - range[0] : dur, sel.bpm ?? project.bpm, 1).slice(0, 32).map((t) => t + offset);
    if (!s.length || s[0] > offset + 0.02) s.unshift(offset);
    setSlices(s);
  };

  const playSlice = (i: number) => {
    if (!entry) return;
    const dur = durationOf(entry.data);
    const end = sliceEnd(slices, i, dur);
    void engine.previewAudio(entry.data, slices[i], end - slices[i]);
  };

  const makeTrack = (mode: 'slices' | 'chromatic', flip: boolean) => {
    if (!sel) return;
    const usable = mode === 'slices' ? (slices.length ? slices : equalSlices(sel.duration, 8)) : [];
    const t = makeSamplerTrack(sel.id, { name: mode === 'slices' ? `Chops (${sel.name})` : sel.name, role: mode === 'slices' ? 'chops' : 'sample', sampler: { mode, slices: usable, choke: mode === 'slices', rootNote: 60, sampleBpm: sel.bpm } });
    const notes: Note[] = [];
    if (flip && mode === 'slices') {
      const n = usable.length;
      const rhythm: Array<[number, number, number]> = [[0, 6, 0], [6, 2, 0], [8, 6, 1], [14, 2, 1]];
      for (let b = 0; b < pattern.length / 16; b++) for (const [at, len, k] of rhythm) notes.push({ step: b * 16 + at, len, pitch: 60 + ((b * 2 + k) % n), vel: at === 0 ? 0.92 : 0.8 });
    }
    useStore.getState().update((p) => {
      p.tracks.push(t);
      for (const pt of p.patterns) pt.notes[t.id] = pt.id === pattern.id ? notes : [];
    });
    useStore.getState().selectTrack(t.id);
    toast(flip ? 'Piste de chops créée et flippée dans le pattern.' : 'Piste créée : joue-la dans les pads ou le piano roll.');
  };

  const bounce = () =>
    void work('Bounce du pattern…', async () => {
      const audio = await renderProject(project, { mode: 'pattern', patternId: pattern.id, loops: 1, tail: 1 });
      const meta = samples.add(audio, { name: `Bounce ${pattern.name}`, source: 'resample', bpm: project.bpm, key: keyLabel(project.key) });
      useStore.getState().selectSample(meta.id);
    });

  const remove = () => {
    if (!sel) return;
    if (project.tracks.some((t) => t.sampleId === sel.id)) {
      toast('Ce sample est utilisé par une piste : supprime d’abord la piste.', 'error');
      return;
    }
    if (!confirmAction(`Supprimer « ${sel.name} » ?`)) return;
    // Retiré de la bibliothèque, puis purgé du stockage s'il est devenu
    // orphelin (audit R7) ; partagé avec un autre projet, il y survit.
    void deleteSampleFromLibrary(sel.id)
      .then((result) => {
        if (result === 'kept') toast('Sample retiré de ce projet. Il reste sur l’appareil : un autre projet ou l’historique d’annulation l’utilise encore.');
      })
      .catch(() => toast('Sample retiré de ce projet, mais sa purge du stockage a échoué.', 'error'));
  };

  const dur = entry ? durationOf(entry.data) : 0;
  const sampleBpm = sel?.bpm;
  const stretchFactor = useMemo(() => (sampleBpm ? sampleBpm / project.bpm : 1), [sampleBpm, project.bpm]);

  return (
    <div className="view sb-view sb-sampler-view">
      <header className="sb-hero">
        <div className="sb-hero-main">
          <span className="sb-eyebrow">Studio · Étape 4 — la matière</span>
          <h2 className="sb-title">Sampler</h2>
          <p className="sb-guide">Écoute la forme d’onde, découpe en chops, puis crée la piste : pads ou piano roll la jouent aussitôt.</p>
          <CrewMini ids={['digger']} />
        </div>
        <div className="sb-hero-side">
          <span className="sb-stats">{list.length} sample{list.length > 1 ? 's' : ''} dans la bibliothèque</span>
          <div className="sb-hero-actions">
            <button className="btn accent sb-cta" onClick={() => void pickFile('audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aac', true).then((f) => void (f.length > 0 && work('Import…', async () => {
              const metas = await importAudio(f);
              if (metas[0]) useStore.getState().selectSample(metas[0].id);
            })))}>
              <Icon name="upload" /> Importer
            </button>
            {recording ? (
              <button className="btn danger sb-cta" onClick={() => void stopRec()}><Icon name="stop" /> Stop ({Math.round(recLevel * 100)} %)</button>
            ) : (
              <button className="btn sb-cta" onClick={() => void startRec()}><Icon name="mic" /> Micro</button>
            )}
            <button className="btn sb-cta" onClick={bounce}><Icon name="layers" /> Bounce</button>
          </div>
        </div>
      </header>
      <div className={`sampler sb-sampler ${list.length ? 'has-samples' : ''}`}>
        <div className="col sb-sampler-side">
          <div className="card tight col sb-card">
            <span className="label">Digger un disque (Crate)</span>
            <div className="row">
              <select value={digStyle} onChange={(e) => setDigStyle(e.target.value as DigStyle)} className="grow" aria-label="Style du disque">
                {DIG.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
              </select>
              <button className="btn small accent" onClick={dig}><Icon name="vinyl" /> Digger</button>
            </div>
            <p className="tiny muted">Compose et presse un disque vintage libre de droits dans la tonalité et au tempo du projet.</p>
          </div>
          <div className="lib">
            {list.length === 0 && <div className="empty small">Bibliothèque vide : importe un son, enregistre le micro ou digge un disque.</div>}
            {list.map((s) => (
              <button type="button" key={s.id} className={`lib-item ${s.id === sel?.id ? 'sel' : ''}`} aria-pressed={s.id === sel?.id} aria-label={`Sample ${s.name}, ${s.duration.toFixed(1)} secondes`} onClick={() => useStore.getState().selectSample(s.id)}>
                <Icon name={s.source === 'mic' ? 'mic' : s.source === 'digger' ? 'vinyl' : 'wave'} size={18} />
                <span className="meta">
                  <b>{s.name}</b>
                  <span className="tiny muted">{s.duration.toFixed(1)} s{s.bpm ? ` · ${Math.round(s.bpm)} BPM` : ''}{s.key ? ` · ${s.key}` : ''}</span>
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="col sb-sampler-main" style={{ gap: 12 }}>
          {busy && <div className="row small"><span className="spinner" /> {busy}</div>}
          {!sel || !entry ? (
            <div className="empty">Choisis un sample dans la bibliothèque.</div>
          ) : (
            <>
              <div className="row">
                <input className="input grow" value={sel.name} onChange={(e) => samples.rename(sel.id, e.target.value)} aria-label="Nom du sample" />
                <button className="btn icon" onClick={() => void engine.previewAudio(entry.data, range?.[0] ?? 0, range ? range[1] - range[0] : undefined)} aria-label={`Écouter ${sel.name}${range ? ' (sélection)' : ''}`}><Icon name="play" /></button>
                <button className="btn icon" onClick={() => engine.stopPreview()} aria-label="Arrêter l’écoute"><Icon name="stop" /></button>
                <button className="btn icon danger" onClick={remove} aria-label={`Supprimer le sample ${sel.name}`}><Icon name="trash" /></button>
              </div>
              <Waveform data={entry.data} slices={slices} sel={range} onSel={setRange} onTap={(t) => void engine.previewAudio(entry.data, t)} />
              <div className="row wrap small muted">
                <span>{dur.toFixed(2)} s · {entry.data.sampleRate} Hz · {entry.data.channels.length === 2 ? 'stéréo' : 'mono'}</span>
                {range && <span>· sélection {range[0].toFixed(2)}–{range[1].toFixed(2)} s</span>}
                {info && <span>· {info}</span>}
              </div>
              {/* alternative numérique à la sélection au pointeur (audit X1),
                  synchronisée dans les deux sens avec la forme d'onde */}
              <div className="row wrap sel-fields" role="group" aria-label="Sélection en secondes">
                <SelectionField
                  label="Début"
                  ariaLabel="Début de la sélection (secondes)"
                  value={range ? range[0] : null}
                  placeholder="0.00"
                  max={dur}
                  onCommit={(v) => setRange(setSelectionBound(range, 'start', v, dur))}
                  onClear={() => setRange(null)}
                />
                <SelectionField
                  label="Fin"
                  ariaLabel="Fin de la sélection (secondes)"
                  value={range ? range[1] : null}
                  placeholder={dur.toFixed(2)}
                  max={dur}
                  onCommit={(v) => setRange(setSelectionBound(range, 'end', v, dur))}
                  onClear={() => setRange(null)}
                />
                <span className="small muted">secondes</span>
                <button className="btn small ghost" onClick={() => setRange([0, Math.round(dur * 1000) / 1000])}>Tout sélectionner</button>
                {range && <button className="btn small ghost" onClick={() => setRange(null)}>Effacer la sélection</button>}
              </div>
              <section className="card col sb-card" aria-label="Découper en chops">
                <span className="label">Découper (chops)</span>
                <div className="row wrap">
                  <button className="btn small" onClick={() => chop('transients')}><Icon name="scissors" /> Transitoires</button>
                  <input type="range" min={0} max={1} step={0.05} value={sens} onChange={(e) => setSens(+e.target.value)} style={{ width: 90 }} aria-label="Sensibilité" />
                  <button className="btn small" onClick={() => chop('equal')}><Icon name="scissors" /> Parts égales</button>
                  <select value={count} onChange={(e) => setCount(+e.target.value)} aria-label="Nombre de parts">
                    {[4, 8, 12, 16, 32].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                  <button className="btn small" onClick={() => chop('beats')}><Icon name="scissors" /> Par temps</button>
                  <button className="btn small" onClick={analyse}><Icon name="info" /> Analyser</button>
                </div>
                {slices.length > 0 && (
                  <div className="chops">
                    {slices.map((_, i) => (
                      <button
                        key={i}
                        onPointerDown={() => playSlice(i)}
                        onKeyDown={(e) => {
                          // le pointeur joue à l'appui ; le clavier aussi (Entrée/Espace)
                          if (e.key !== 'Enter' && e.key !== ' ') return;
                          e.preventDefault();
                          if (!e.repeat) playSlice(i);
                        }}
                      >
                        Chop {i + 1}
                      </button>
                    ))}
                  </div>
                )}
                <div className="row wrap">
                  <button className="btn primary sb-cta" onClick={() => makeTrack('slices', true)}><Icon name="wand" /> Créer + flipper les chops</button>
                  <button className="btn small" onClick={() => makeTrack('slices', false)}>Piste de chops (pads)</button>
                  <button className="btn small" onClick={() => makeTrack('chromatic', false)}>Piste chromatique</button>
                </div>
              </section>
              <details className="card col sb-card" open={editOpen} onToggle={(e) => setEditOpen(e.currentTarget.open)}>
                <summary className="label" style={{ cursor: 'pointer' }}>Éditer le sample</summary>
                <div className="row wrap">
                  {range && <button className="btn small" onClick={() => apply((a) => sliceAudio(a, range[0], range[1]), 'Rognage…')}>Garder la sélection</button>}
                  <button className="btn small" onClick={() => apply((a) => normalizeAudio(a), 'Normalisation…')}>Normaliser</button>
                  <button className="btn small" onClick={() => apply(reverseAudio, 'Inversion…')}><Icon name="reverse" /> À l’envers</button>
                  <button className="btn small" onClick={() => apply((a) => fadeAudio(a, 0.01, 0.08), 'Fondus…')}>Fondus</button>
                  <button className="btn small" onClick={() => apply((a) => vinylize(a, { amount: 0.6, seed: Date.now() % 9999 }), 'Pressage vinyle…')}><Icon name="vinyl" /> Vinyle</button>
                </div>
                <div className="row wrap">
                  <span className="small muted">Transposer</span>
                  <input type="range" min={-12} max={12} step={1} value={semis} onChange={(e) => setSemis(+e.target.value)} style={{ width: 120 }} aria-label="Demi-tons" />
                  <span className="small">{semis > 0 ? '+' : ''}{semis} dt</span>
                  <button className="btn small" disabled={!semis} onClick={() => apply((a) => pitchShift(a, semis), 'Transposition…')}>Même durée</button>
                  <button className="btn small" disabled={!semis} onClick={() => apply((a) => resampleAudio(a, Math.pow(2, semis / 12)), 'Vitesse…')}>Façon vinyle (vitesse)</button>
                </div>
                <div className="row wrap">
                  <span className="small muted">Tempo du sample</span>
                  <input className="input" type="number" value={sampleBpm ?? ''} placeholder="BPM ?" onChange={(e) => samples.setInfo(sel.id, { bpm: e.target.value ? +e.target.value : undefined })} style={{ width: 90 }} aria-label="BPM du sample" />
                  <button className="btn small" disabled={!sampleBpm} onClick={() => apply((a) => timeStretch(a, stretchFactor), 'Étirement…', { bpm: project.bpm })}>Caler sur {Math.round(project.bpm)} BPM</button>
                </div>
              </details>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
