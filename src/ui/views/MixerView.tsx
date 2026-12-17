import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Track } from '../../core/types';
import { engine } from '../../audio/engine/engine';
import { renderProject } from '../../audio/engine/render';
import { measureLoudness } from '../../audio/dsp/analysis';
import { useStore } from '../../state/store';
import { loadLocalJson, persistLocalJson } from '../../state/storage-alerts';
import { learnManualLocks, quickAction } from '../../state/session';
import { useFrame } from '../hooks';
import { distributeLevels, meterHeight, type MeterElement } from '../meters';
import { Icon } from '../Icon';
import { Slider, TrackEditor } from '../TrackEditor';
import type { ChannelSettings, LoudnessGoal } from '../../core/types';
import {
  applyAutoEffectsRack,
  EFFECT_LABELS,
  EFFECT_PRESETS,
  effectsAutomationLane,
  effectsCpuBudget,
  learnManualCorrection,
  lockContextOf,
  normalizeEffectsRackState,
  roleLockFor,
  setRoleLock,
  suggestEffects,
  suggestReturnsAndMaster,
  type EffectId,
  type EffectsMode,
  type EffectsRackState,
} from '../../integration/effects-rack';
import { enableMidi, onMidiMessage } from '../../audio/midi-input';
import { CREW, type AgentId } from '../../agents/types';
import { PlayerB } from './PlayerB';
import { RoutingPanel } from '../Vague6Panel';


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

const DELAYS: Array<{ v: number; label: string }> = [
  { v: 1, label: '1/16' },
  { v: 2, label: '1/8' },
  { v: 3, label: '1/8 pointée' },
  { v: 4, label: '1/4' },
  { v: 6, label: '1/4 pointée' },
  { v: 8, label: '1/2' },
];

function setMix(id: string, key: string, fn: (t: Track) => void): void {
  useStore.getState().update((p) => {
    const t = p.tracks.find((x) => x.id === id);
    if (t) fn(t as Track);
  }, { coalesce: `mix:${id}:${key}` });
}

function Strip({ track, selected, meterRef }: { track: Track; selected: boolean; meterRef: (id: string, el: HTMLElement | null) => void }) {
  const m = track.mixer;
  const registerMeter = useCallback((el: HTMLElement | null) => { meterRef(track.id, el); }, [meterRef, track.id]);
  return (
    <div className={`strip sb-strip ${selected ? 'sel' : ''}`}>
      {/* le nom est le bouton de sélection de la piste (audit X1) */}
      <button type="button" className="nm" title={track.name} aria-pressed={selected} aria-label={`Sélectionner la piste ${track.name}`} onClick={() => useStore.getState().selectTrack(track.id)}>
        <span className="dot" style={{ background: track.color }} />
        <span className="nm-text">{track.name}</span>
      </button>
      <div className="fader-wrap">
        <input type="range" min={-40} max={6} step={0.5} value={m.volume} onChange={(e) => setMix(track.id, 'vol', (t) => { t.mixer.volume = +e.target.value; })} aria-label={`Volume ${track.name}`} />
        <div className="meter"><i ref={registerMeter} style={{ height: 0 }} /></div>
      </div>
      <div className="db">{m.volume > 0 ? '+' : ''}{m.volume.toFixed(1)} dB</div>
      <label>Pan</label>
      <input type="range" min={-1} max={1} step={0.01} value={m.pan} onChange={(e) => setMix(track.id, 'pan', (t) => { t.mixer.pan = +e.target.value; })} onDoubleClick={() => setMix(track.id, 'pan', (t) => { t.mixer.pan = 0; })} aria-label={`Panoramique ${track.name}`} />
      <label>Reverb {Math.round(m.reverb * 100)} %</label>
      <input type="range" min={0} max={1} step={0.01} value={m.reverb} onChange={(e) => setMix(track.id, 'rev', (t) => { t.mixer.reverb = +e.target.value; })} aria-label={`Reverb ${track.name}`} />
      <label>Delay {Math.round(m.delay * 100)} %</label>
      <input type="range" min={0} max={1} step={0.01} value={m.delay} onChange={(e) => setMix(track.id, 'del', (t) => { t.mixer.delay = +e.target.value; })} aria-label={`Delay ${track.name}`} />
      <div className="ms" style={{ justifyContent: 'center' }}>
        <button className={`m ${m.mute ? 'on' : ''}`} aria-pressed={m.mute} onClick={() => setMix(track.id, 'mute', (t) => { t.mixer.mute = !t.mixer.mute; })} aria-label={`Muet ${track.name}`} title={`Muet ${track.name}`}>M</button>
        <button className={`s ${m.solo ? 'on' : ''}`} aria-pressed={m.solo} onClick={() => setMix(track.id, 'solo', (t) => { t.mixer.solo = !t.mixer.solo; })} aria-label={`Solo ${track.name}`} title={`Solo ${track.name}`}>S</button>
      </div>
    </div>
  );
}

const LOUDNESS: Array<{ id: LoudnessGoal; label: string; hint: string }> = [
  { id: 'streaming', label: 'Streaming', hint: 'Dynamique, vers -13 LUFS : les plateformes baissent les morceaux plus forts, celui-ci garde tout son punch.' },
  { id: 'balanced', label: 'Équilibré', hint: 'Fort mais vivant : le limiteur ne prend que 3 dB aux crêtes (comme les productions que l’équipe a écoutées).' },
  { id: 'loud', label: 'Fort', hint: 'Niveau club ou beat store : plus fort, au prix d’un peu de punch.' },
];

function MasterPanel() {
  const master = useStore((s) => s.project.master);
  const fx = useStore((s) => s.project.fx);
  const playing = useStore((s) => s.playing);
  const meter = useRef<HTMLElement>(null);
  const [lufs, setLufs] = useState<string>('');
  const [measuring, setMeasuring] = useState(false);
  useFrame(() => {
    if (meter.current) meter.current.style.height = meterHeight(engine.masterLevel());
  }, playing);
  const up = (key: string, fn: (p: ReturnType<typeof useStore.getState>['project']) => void) =>
    useStore.getState().update((p) => fn(p as never), { coalesce: `master:${key}` });
  const pct = (v: number) => `${Math.round(v * 100)} %`;
  const measure = async () => {
    setMeasuring(true);
    try {
      const st = useStore.getState();
      const audio = await renderProject(st.project, { mode: st.playMode, patternId: st.patternId, loops: 2, tail: 0.5 });
      const l = measureLoudness(audio);
      const scope = st.playMode === 'song' ? 'morceau entier' : 'pattern courant ×2';
      setLufs(`${l.lufs.toFixed(1)} LUFS intégrés (${scope}) · max court terme ${l.shortTermMax.toFixed(1)} · crête vraie ${l.truePeakDb.toFixed(1)} dBTP`);
    } catch (e) {
      setLufs(`Mesure impossible : ${e instanceof Error ? e.message : 'rendu refusé par le navigateur'}. Ton mix n’a pas été modifié.`);
    } finally {
      setMeasuring(false);
    }
  };
  return (
    <div className="grid2 sb-mix-master">
      <div className="card col sb-card">
        <div className="row">
          <h2 className="h3 grow">Master</h2>
          <div className="meter" style={{ height: 40, width: 10 }}><i ref={meter} style={{ height: 0 }} /></div>
        </div>
        <Slider label="Volume" value={master.volume} min={-24} max={6} step={0.5} fmt={(v) => `${v.toFixed(1)} dB`} onChange={(v) => up('vol', (p) => { p.master.volume = v; })} />
        <Slider label="Gain limiteur" value={master.drive} min={-20} max={18} step={0.5} fmt={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`} onChange={(v) => up('drive', (p) => { p.master.drive = v; })} />
        <Slider label="Plafond" value={master.ceiling} min={-6} max={0} step={0.1} fmt={(v) => `${v.toFixed(1)} dB`} onChange={(v) => up('ceil', (p) => { p.master.ceiling = v; })} />
        <Slider label="Glue" value={master.glue} min={0} max={1} fmt={pct} onChange={(v) => up('glue', (p) => { p.master.glue = v; })} />
        <Slider label="Saturation" value={master.saturation} min={0} max={1} fmt={pct} onChange={(v) => up('sat', (p) => { p.master.saturation = v; })} />
        <Slider label="Vinyle" value={master.lofi} min={0} max={1} fmt={pct} onChange={(v) => up('lofi', (p) => { p.master.lofi = v; })} />
        <Slider label="Largeur" value={master.width} min={0} max={2} fmt={pct} onChange={(v) => up('width', (p) => { p.master.width = v; })} />
        <Slider label="Graves" value={master.eqLow} min={-12} max={12} step={0.5} fmt={(v) => `${v.toFixed(1)} dB`} onChange={(v) => up('eql', (p) => { p.master.eqLow = v; })} />
        <Slider label="Bas-médium" value={master.eqLowMid ?? 0} min={-8} max={8} step={0.5} fmt={(v) => `${v.toFixed(1)} dB`} onChange={(v) => up('eqlm', (p) => { p.master.eqLowMid = v; })} />
        <Slider label="Présence" value={master.eqPresence ?? 0} min={-8} max={8} step={0.5} fmt={(v) => `${v.toFixed(1)} dB`} onChange={(v) => up('eqp', (p) => { p.master.eqPresence = v; })} />
        <Slider label="Aigus" value={master.eqHigh} min={-12} max={12} step={0.5} fmt={(v) => `${v.toFixed(1)} dB`} onChange={(v) => up('eqh', (p) => { p.master.eqHigh = v; })} />
        <div className="field">
          <label>Volume visé par le master auto</label>
          <div className="seg" role="group" aria-label="Volume visé">
            {LOUDNESS.map((g) => (
              <button key={g.id} className={(master.loudness ?? 'balanced') === g.id ? 'on' : ''} aria-pressed={(master.loudness ?? 'balanced') === g.id} title={g.hint} onClick={() => up('goal', (p) => { p.master.loudness = g.id; })}>{g.label}</button>
            ))}
          </div>
          <p className="tiny muted">{LOUDNESS.find((g) => g.id === (master.loudness ?? 'balanced'))!.hint}</p>
        </div>
        <div className="row wrap">
          <button className="btn small" onClick={() => void measure()} disabled={measuring}>{measuring ? <span className="spinner" /> : <Icon name="info" />} Mesurer le volume</button>
          <button className="btn small accent" onClick={() => void quickAction('master')}><Icon name="wand" /> Master auto</button>
        </div>
        {lufs && <p className="small muted">{lufs}</p>}
      </div>
      <div className="card col sb-card">
        <h2 className="h3">Retours d’effets</h2>
        <Slider label="Taille reverb" value={fx.reverbSize} min={0.3} max={8} step={0.1} fmt={(v) => `${v.toFixed(1)} s`} onChange={(v) => up('rsize', (p) => { p.fx.reverbSize = v; })} />
        <Slider label="Couleur reverb" value={fx.reverbTone} min={0} max={1} fmt={pct} onChange={(v) => up('rtone', (p) => { p.fx.reverbTone = v; })} />
        <div className="slider">
          <span>Delay</span>
          <select value={fx.delaySteps} onChange={(e) => up('dsteps', (p) => { p.fx.delaySteps = +e.target.value; })} aria-label="Temps de delay">
            {DELAYS.map((d) => <option key={d.v} value={d.v}>{d.label}</option>)}
          </select>
          <span />
        </div>
        <Slider label="Répétitions" value={fx.delayFeedback} min={0} max={0.85} fmt={pct} onChange={(v) => up('dfb', (p) => { p.fx.delayFeedback = v; })} />
        <Slider label="Couleur delay" value={fx.delayTone} min={0} max={1} fmt={pct} onChange={(v) => up('dtone', (p) => { p.fx.delayTone = v; })} />
        <button className="btn small accent" onClick={() => void quickAction('mix')}><Icon name="wand" /> Mix auto (Mixo écoute chaque piste)</button>
      </div>
    </div>
  );
}

const RACK_KEY = 'beatcrew.effects-rack.v1';

function loadRack(): EffectsRackState {
  // Rack corrompu : quarantaine + alerte, pas de reset muet.
  return normalizeEffectsRackState(loadLocalJson(RACK_KEY, null, { label: 'le rack d’effets du mixer' }));
}

function EffectsRackPanel({ track }: { track: Track }) {
  const project = useStore((s) => s.project);
  const patternId = useStore((s) => s.patternId);
  const [rack, setRack] = useState<EffectsRackState>(loadRack);
  const [message, setMessage] = useState('');
  const [midiLearn, setMidiLearn] = useState<keyof ChannelSettings | null>(null);
  const suggestions = useMemo(() => suggestEffects(project, rack).filter((s) => s.trackId === track.id), [project, rack, track.id]);
  const returnsSuggestion = useMemo(() => suggestReturnsAndMaster(project), [project]);
  const cpu = useMemo(() => effectsCpuBudget(project), [project]);
  const mode = track.mixer.fxMode ?? rack.trackModes[track.id] ?? rack.projectMode;
  const roleLock = roleLockFor(rack, project, track);
  const locked = new Set([
    ...(track.mixer.lockedFxParams ?? []),
    ...(rack.lockedParams[track.id] ?? []),
    ...Object.keys(roleLock?.params ?? {}),
  ]);

  const persist = (next: EffectsRackState) => {
    setRack(next);
    persistLocalJson(RACK_KEY, next, 'le rack d’effets du mixer');
  };

  useEffect(() => onMidiMessage((msg) => {
    if (!midiLearn || msg.kind !== 'cc') return;
    const value = msg.value / 127;
    useStore.getState().update((p) => {
      const t = p.tracks.find((x) => x.id === track.id);
      if (t) (t.mixer as unknown as Record<string, unknown>)[midiLearn] = value;
    }, { coalesce: `midi:${track.id}:${midiLearn}` });
    setMessage(`MIDI Learn CC ${msg.number} → ${String(midiLearn)} = ${Math.round(value * 100)} %`);
  }), [midiLearn, track.id]);

  const setProjectMode = (nextMode: EffectsMode) => persist({ ...rack, projectMode: nextMode });
  const setTrackMode = (nextMode: EffectsMode) => {
    // Mode persistant par rôle+genre/blueprint : la génération suivante
    // du même contexte hérite du mode (et, en manuel, des valeurs exactes).
    const fxParams = ['reverb', 'delay', 'eqLow', 'eqMid', 'eqHigh', 'lowCut', 'highCut',
      'comp', 'drive', 'chorus', 'phaser', 'flanger', 'width', 'transient', 'sidechain', 'crush'] as const;
    const snapshotParams = Object.fromEntries(fxParams
      .map((param) => [param, Number(track.mixer[param] ?? 0)] as const)
      .filter(([, value]) => Number.isFinite(value)));
    persist(setRoleLock(
      { ...rack, trackModes: { ...rack.trackModes, [track.id]: nextMode } },
      project, track.role,
      nextMode === 'manual'
        ? { mode: 'manual', params: snapshotParams }
        : { mode: nextMode === 'assisted' ? 'assisted' : null },
    ));
    useStore.getState().update((p) => {
      const t = p.tracks.find((x) => x.id === track.id);
      if (t) t.mixer.fxMode = nextMode;
    });
  };
  const toggleLock = (param: string) => {
    const nextLocked = locked.has(param)
      ? [...locked].filter((p) => p !== param)
      : [...locked, param];
    // Verrou persistant par rôle+genre/blueprint, valeur exacte : il
    // protégera aussi la prochaine génération (nouveaux track.id).
    const value = Number((track.mixer as unknown as Record<string, unknown>)[param]);
    persist(setRoleLock(
      { ...rack, lockedParams: { ...rack.lockedParams, [track.id]: nextLocked } },
      project, track.role,
      locked.has(param)
        ? { removeParams: [param] }
        : { params: Number.isFinite(value) ? { [param]: value } : {} },
    ));
    if (!locked.has(param)) {
      setMessage(`Verrou ${param} posé pour le rôle ${track.role} (${lockContextOf(project) || 'sans contexte'}) : il protégera aussi les prochaines générations de ce contexte.`);
    }
    useStore.getState().update((p) => {
      const t = p.tracks.find((x) => x.id === track.id);
      if (t) t.mixer.lockedFxParams = nextLocked;
    });
    // Poser un verrou apprend au goût du style (valeurs de référence).
    if (!locked.has(param)) learnManualLocks();
  };
  const manualParam = (effect: EffectId, param: keyof ChannelSettings, value: number) => {
    const before = Number(track.mixer[param] ?? 0);
    useStore.getState().update((p) => {
      const t = p.tracks.find((x) => x.id === track.id);
      if (t) (t.mixer as unknown as Record<string, unknown>)[param] = value;
    }, { coalesce: `fx:${track.id}:${param}` });
    if (locked.has(String(param))) {
      // Lorenzo déplace un paramètre verrouillé : la valeur persistante
      // du verrou suit sa main, jamais l'inverse.
      persist(setRoleLock(rack, project, track.role, { params: { [String(param)]: value } }));
    } else if (Math.abs(value - before) > 0.02) {
      persist(learnManualCorrection(rack, { track, effect, param: String(param), before, after: value }));
    }
  };
  const applyAuto = () => {
    // Même moteur que le pipeline de génération. Le master n'est pas
    // retouché ici : aucun paramètre ne change après le mastering sans
    // remesure — « Master auto » remesure sur les nouveaux réglages.
    const result = applyAutoEffectsRack(project, rack);
    useStore.getState().replaceProject(result.project);
    setMessage([
      `${result.applied} réglage(s) auto appliqué(s), ${result.skipped} ignoré(s) par mode/verrou/bypass. Master intact : lance « Master auto » pour remesurer sur ces réglages.`,
      ...result.explanations.slice(0, 8),
    ].join(' '));
  };
  const snapshot = (label: string) => {
    const next = {
      ...rack,
      snapshots: [...rack.snapshots, {
        id: `fx-${Date.now()}`,
        label,
        at: new Date().toISOString(),
        project: JSON.parse(JSON.stringify(project)) as typeof project,
      }].slice(-24),
    };
    persist(next);
    setMessage(`Snapshot effets ${label} enregistré.`);
  };
  const pct = (v: number) => `${Math.round(v * 100)} %`;
  const sliders: Array<{ effect: EffectId; param: keyof ChannelSettings; label: string; min: number; max: number; step?: number; fmt?: (v: number) => string }> = [
    { effect: 'reverb', param: 'reverb', label: 'Reverb send', min: 0, max: 1, fmt: pct },
    { effect: 'delay', param: 'delay', label: 'Delay send', min: 0, max: 1, fmt: pct },
    { effect: 'eq', param: 'eqLow', label: 'EQ graves', min: -12, max: 12, step: 0.5, fmt: (v) => `${v.toFixed(1)} dB` },
    { effect: 'eq', param: 'eqMid', label: 'EQ médiums', min: -12, max: 12, step: 0.5, fmt: (v) => `${v.toFixed(1)} dB` },
    { effect: 'eq', param: 'eqHigh', label: 'EQ aigus', min: -12, max: 12, step: 0.5, fmt: (v) => `${v.toFixed(1)} dB` },
    { effect: 'compression', param: 'comp', label: 'Compression', min: 0, max: 1, fmt: pct },
    { effect: 'saturation', param: 'drive', label: 'Saturation', min: 0, max: 1, fmt: pct },
    { effect: 'transient', param: 'transient', label: 'Transient', min: -1, max: 1, fmt: pct },
    { effect: 'sidechain', param: 'sidechain', label: 'Sidechain', min: 0, max: 1, fmt: pct },
    { effect: 'crush', param: 'crush', label: 'Crush', min: 0, max: 1, fmt: pct },
    { effect: 'chorus', param: 'chorus', label: 'Chorus', min: 0, max: 1, fmt: pct },
    { effect: 'phaser', param: 'phaser', label: 'Phaser', min: 0, max: 1, fmt: pct },
    { effect: 'flanger', param: 'flanger', label: 'Flanger', min: 0, max: 1, fmt: pct },
    { effect: 'width', param: 'width', label: 'Largeur', min: 0, max: 1, fmt: pct },
  ];
  // Familles repliables (lot C) : Sends/retours en premier et toujours
  // ouverts ; en mobile les autres familles démarrent repliées.
  const families: Array<{ id: string; label: string; params: Array<keyof ChannelSettings> }> = [
    { id: 'sends', label: 'Sends / retours', params: ['reverb', 'delay'] },
    { id: 'eq', label: 'Égalisation', params: ['eqLow', 'eqMid', 'eqHigh'] },
    { id: 'dyn', label: 'Dynamique et couleur', params: ['comp', 'drive', 'transient', 'sidechain', 'crush'] },
    { id: 'mod', label: 'Modulation et espace', params: ['chorus', 'phaser', 'flanger', 'width'] },
  ];
  const [openFamilies, setOpenFamilies] = useState<Set<string>>(
    () => new Set(window.innerWidth > 820 ? families.map((f) => f.id) : ['sends']));

  return (
    <section className="card col sb-rack" style={{ gap: 12 }} aria-label="Rack d’effets auto et manuel">
      <div className="row wrap">
        <h2 className="h3 grow">Rack d’effets — {track.name}</h2>
        <span className="tiny muted">CPU estimé {cpu.estimatedPercent} % · {cpu.advice}</span>
      </div>
      <p className="small muted">
        Auto : les agents/THE Brain règlent. Assisté : suggestions seulement. Manuel total : Lorenzo touche, les agents n’écrasent pas.
        Les verrous protègent chaque paramètre, même en Auto.
      </p>
      <div className="row wrap">
        <span className="small"><b>Projet</b></span>
        {(['auto', 'assisted', 'manual'] as EffectsMode[]).map((m) => (
          <button key={m} className={`chip ${rack.projectMode === m ? 'on' : ''}`} aria-pressed={rack.projectMode === m} onClick={() => setProjectMode(m)}>
            {m === 'auto' ? 'Auto agents' : m === 'assisted' ? 'Assisté' : 'Manuel total'}
          </button>
        ))}
        <span className="small"><b>Piste</b></span>
        {(['auto', 'assisted', 'manual'] as EffectsMode[]).map((m) => (
          <button key={m} className={`chip ${mode === m ? 'on' : ''}`} aria-pressed={mode === m} onClick={() => setTrackMode(m)}>
            {m === 'auto' ? 'Auto' : m === 'assisted' ? 'Assisté' : 'Manuel'}
          </button>
        ))}
        <button className={`chip ${track.mixer.fxBypass ? 'on' : ''}`} aria-pressed={!!track.mixer.fxBypass} onClick={() => {
          useStore.getState().update((p) => {
            const t = p.tracks.find((x) => x.id === track.id);
            if (t) t.mixer.fxBypass = !t.mixer.fxBypass;
          });
        }}>Bypass rack</button>
      </div>
      <div className="row wrap">
        <button className="btn small accent" onClick={applyAuto}>Appliquer Auto agents/THE Brain</button>
        <button className="btn small ghost" onClick={() => snapshot('A')}>Snapshot A</button>
        <button className="btn small ghost" onClick={() => snapshot('B')}>Snapshot B</button>
        {rack.snapshots.slice(-4).map((snap) => (
          <button key={snap.id} className="btn small ghost" onClick={() => {
            useStore.getState().replaceProject(snap.project);
            setMessage(`Snapshot ${snap.label} restauré, undo disponible.`);
          }}>Restaurer {snap.label}</button>
        ))}
        {Object.entries(EFFECT_PRESETS).map(([id, preset]) => (
          <button key={id} className="btn small ghost" onClick={() => {
            useStore.getState().update((p) => {
              const t = p.tracks.find((x) => x.id === track.id);
              if (t) Object.assign(t.mixer, preset.mixer);
              if (preset.fx) Object.assign(p.fx, preset.fx);
            });
            setMessage(`Preset ${preset.label} appliqué manuellement.`);
          }}>{preset.label}</button>
        ))}
      </div>
      <div className="grid2 sb-rack-grid">
        <div className="col" style={{ gap: 8 }}>
          <h3 className="h3">Manuel — touche tout, verrouille ce que tu veux</h3>
          {families.map((family) => (
          <details
            key={family.id}
            className="rack-family"
            open={openFamilies.has(family.id)}
            onToggle={(e) => {
              const isOpen = e.currentTarget.open;
              setOpenFamilies((prev) => {
                if (prev.has(family.id) === isOpen) return prev;
                const next = new Set(prev);
                if (isOpen) next.add(family.id); else next.delete(family.id);
                return next;
              });
            }}
          >
            <summary>{family.label}</summary>
            <div className="col" style={{ gap: 8 }}>
          {sliders.filter((slider) => family.params.includes(slider.param)).map((slider) => (
            <div key={String(slider.param)} className="row" style={{ alignItems: 'center', gap: 8 }}>
              <div className="grow">
                <Slider
                  label={slider.label}
                  value={Number(track.mixer[slider.param] ?? 0)}
                  min={slider.min}
                  max={slider.max}
                  step={slider.step ?? 0.01}
                  fmt={slider.fmt ?? pct}
                  onChange={(v) => manualParam(slider.effect, slider.param, v)}
                />
              </div>
              <button
                className={`chip ${locked.has(String(slider.param)) ? 'on' : ''}`}
                aria-pressed={locked.has(String(slider.param))}
                aria-label={`${locked.has(String(slider.param)) ? 'Déverrouiller' : 'Verrouiller'} ${slider.label} contre les agents`}
                title="Verrouiller contre les agents"
                onClick={() => toggleLock(String(slider.param))}
              >🔒</button>
              <button
                className={`chip ${midiLearn === slider.param ? 'on' : ''}`}
                aria-pressed={midiLearn === slider.param}
                aria-label={`MIDI Learn pour ${slider.label}`}
                title="MIDI Learn : bouge ensuite un contrôleur CC"
                onClick={() => {
                  setMidiLearn(slider.param);
                  void enableMidi();
                  setMessage(`MIDI Learn armé pour ${slider.label} : bouge un CC.`);
                }}
              >MIDI</button>
            </div>
          ))}
            </div>
          </details>
          ))}
        </div>
        <div className="col" style={{ gap: 8 }}>
          <h3 className="h3">Suggestions agents expliquées</h3>
          {suggestions.map((suggestion) => (
            <p key={`${suggestion.effect}-${suggestion.reason}`} className="small" style={{ margin: 0 }}>
              <b>{EFFECT_LABELS[suggestion.effect]}</b> · {suggestion.reason}
              {suggestion.blockedByLock ? ' · bloqué par verrou/manuel' : ''}
              {suggestion.mode === 'assisted' ? ' · assisté, non appliqué auto' : ''}
            </p>
          ))}
          <p className="small muted">{returnsSuggestion.explanations.join(' ')}</p>
          <div className="row wrap">
            <button className="btn small ghost" onClick={() => {
              useStore.getState().update((p) => {
                const pattern = p.patterns.find((x) => x.id === patternId) ?? p.patterns[0];
                pattern.automation = {
                  ...(pattern.automation ?? {}),
                  [track.id]: [
                    ...((pattern.automation?.[track.id] ?? []).filter((lane) => lane.param !== 'reverb' && lane.param !== 'delay')),
                    { param: 'reverb', points: effectsAutomationLane('reverb', Math.max(1, pattern.length / 16)) },
                    { param: 'delay', points: effectsAutomationLane('delay', Math.max(1, pattern.length / 16)) },
                  ],
                };
              });
              setMessage('Automation reverb/delay ajoutée au pattern, annulable.');
            }}>Automation reverb/delay</button>
            <span className="tiny muted">Corrections manuelles apprises : {rack.learnedCorrections.length}</span>
          </div>
          {message && <p className="small" role="status">{message}</p>}
        </div>
      </div>
    </section>
  );
}


export function MixerView() {
  const tracks = useStore((s) => s.project.tracks);
  const selectedId = useStore((s) => s.selectedTrackId);
  const playing = useStore((s) => s.playing);
  const selected = tracks.find((t) => t.id === selectedId);
  // Un seul useFrame pour tous les mètres (audit P1) : chaque piste est lue
  // une fois par frame et écrite directement dans le DOM, sans rendu React.
  // Avant, chaque strip avait sa boucle et relisait toutes les pistes.
  const meters = useRef(new Map<string, MeterElement>());
  const meterRef = useCallback((id: string, el: HTMLElement | null) => {
    if (el) meters.current.set(id, el);
    else meters.current.delete(id);
  }, []);
  useFrame(() => {
    distributeLevels(meters.current, (id) => engine.level(id));
  }, playing);
  return (
    <div className="view sb-view sb-mix">
      <PlayerB />
      <header className="sb-hero">
        <div className="sb-hero-main">
          <span className="sb-eyebrow">Mix · Équilibre et finition</span>
          <h2 className="sb-title">Mix</h2>
          <p className="sb-guide">Volumes, panoramiques et sends d’abord. Touche le nom d’une piste : son rack d’effets s’ouvre, verrouillable paramètre par paramètre.</p>
          <CrewMini ids={['mix', 'master']} />
        </div>
        <div className="sb-hero-side">
          <span className="sb-stats">{tracks.length} piste{tracks.length > 1 ? 's' : ''}{selected ? ` · sélectionnée : ${selected.name}` : ''}</span>
        </div>
      </header>
      <div className="sb-stage sb-mix-strips">
        <div className="mixer">
          {tracks.map((t) => <Strip key={t.id} track={t} selected={t.id === selectedId} meterRef={meterRef} />)}
        </div>
        {tracks.length === 0 && <div className="empty">Aucune piste à mixer. Crée un beat dans le Studio ou lance les agents.</div>}
      </div>
      {selected && <EffectsRackPanel track={selected} />}
      <MasterPanel />
      <RoutingPanel />
      {selected && (
        <section className="sb-inspector sb-mix-editor" aria-label="Réglages de la piste sélectionnée">
          <TrackEditor track={selected} />
        </section>
      )}
    </div>
  );
}
