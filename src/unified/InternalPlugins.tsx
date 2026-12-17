import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store';
import {
  INTERNAL_PLUGINS, PLUGIN_CONFLICT_RULE, instantiatePlugin, instrumentTrackCompatibility,
  isPluginParamWired, measurePluginQuality, midiLearnValue, pluginPlacement,
  recallPluginSnapshot, setPluginParam,
  suiteReport, togglePluginLock, type PluginInstance,
} from '../audio/plugins/internalSuite';
import { enableMidi, onMidiMessage } from '../audio/midi-input';
import { engine } from '../audio/engine/engine';
import { INSTRUMENT_PLUGIN_FAMILIES } from '../audio/plugins/realtime';
import { applyMidiCcToAttached, pluginStateKey } from './internal-plugins-state';
import { CrewMini } from './CrewMini';

type WorkletStatus = 'not-needed' | 'pending' | 'ready' | 'unavailable' | 'no-context';
const WORKLET_LABELS: Record<WorkletStatus, string> = {
  'no-context': 'moteur audio pas encore démarré (premier toucher/lecture)',
  'not-needed': 'aucun insert worklet requis par ce projet',
  pending: 'chargement du worklet d’inserts…',
  ready: 'worklet d’inserts prêt (gate, de-esser, restauration, pitch/formant audibles)',
  unavailable: '⚠ worklet indisponible : ces inserts sonnent secs, le reste de la chaîne joue',
};

/** Suite de plugins internes : registre, paramètres, verrous, A/B, qualité. */
export function InternalPlugins() {
  const report = suiteReport();
  const [selectedId, setSelectedId] = useState('reverb');
  const [instances, setInstances] = useState<Record<string, PluginInstance>>({});
  const project = useStore((s) => s.project);
  const selectedTrackId = useStore((s) => s.selectedTrackId);
  const track = project.tracks.find((t) => t.id === selectedTrackId) ?? project.tracks[0];
  const plugin = INTERNAL_PLUGINS.find((p) => p.id === selectedId) ?? INTERNAL_PLUGINS[0]!;
  const placement = pluginPlacement(selectedId);
  const [targetChoice, setTargetChoice] = useState<'track' | 'master'>('track');
  const target: 'track' | 'master' = !placement.track ? 'master'
    : !placement.master ? 'track' : targetChoice;
  const attached = target === 'master'
    ? project.masterPlugins?.find((x) => x.pluginId === selectedId)
    : track?.plugins?.find((x) => x.pluginId === selectedId);
  // État non attaché clé plugin+PISTE : les réglages préparés pour une
  // piste ne fuient pas sur une autre piste (ni sur le master).
  const stateKey = pluginStateKey(target === 'master' ? null : track?.id, selectedId);
  const inst = attached ?? instances[stateKey] ?? instantiatePlugin(selectedId);
  const quality = useMemo(() => {
    try { return measurePluginQuality(selectedId); } catch { return null; }
  }, [selectedId]);
  const update = (next: PluginInstance, coalesce?: string) => {
    setInstances((m) => ({ ...m, [stateKey]: next }));
    if (!attached) return;
    useStore.getState().update((draft) => {
      const list = target === 'master' ? draft.masterPlugins : draft.tracks.find((t) => t.id === track?.id)?.plugins;
      const i = list?.findIndex((x) => x.pluginId === selectedId) ?? -1;
      if (list && i >= 0) list[i] = next;
    }, coalesce ? { coalesce } : undefined);
  };
  const [workletStatus, setWorkletStatus] = useState<WorkletStatus>('no-context');
  useEffect(() => {
    const read = () => setWorkletStatus(engine.graph?.pluginWorkletStatus ?? 'no-context');
    read();
    const timer = window.setInterval(read, 1000);
    return () => window.clearInterval(timer);
  }, []);
  const checkWorklet = async () => {
    try {
      await engine.ensure();
      setWorkletStatus(engine.graph?.pluginWorkletStatus ?? 'no-context');
    } catch {
      setWorkletStatus(engine.graph?.pluginWorkletStatus ?? 'unavailable');
    }
  };
  // Instrument déjà branché sur la piste (le scheduler joue le premier
  // non-bypassé) : attacher un autre le remplace, jamais d'empilement muet.
  const attachedInstrument = track?.plugins?.find(
    (x) => !x.bypass && x.pluginId in INSTRUMENT_PLUGIN_FAMILIES,
  );
  // MIDI Learn branché : armer un paramètre, bouger un CC -> assignation
  // persistée dans l'instance ; ensuite chaque CC pilote le paramètre
  // (midiLearnValue, verrou manuel comme un geste à la main).
  const [learnArmed, setLearnArmed] = useState<string | null>(null);
  const [midiNote, setMidiNote] = useState('');
  const liveRef = useRef({ inst, update, learnArmed, selectedId, attached: !!attached });
  useEffect(() => { liveRef.current = { inst, update, learnArmed, selectedId, attached: !!attached }; });
  useEffect(() => onMidiMessage((msg) => {
    if (msg.kind !== 'cc') return;
    const live = liveRef.current;
    if (live.learnArmed) {
      live.update({ ...live.inst, midiLearn: { ...live.inst.midiLearn, [live.learnArmed]: msg.number } });
      setMidiNote(`MIDI Learn : CC ${msg.number} assigné à ${live.learnArmed}. Bouge le contrôleur pour piloter le paramètre.`);
      setLearnArmed(null);
      return;
    }
    // Le CC pilote toutes les instances ATTACHÉES qui l'ont appris
    // (toutes pistes + master), pas seulement celle sélectionnée ici.
    const st = useStore.getState();
    const driven = applyMidiCcToAttached(st.project, msg.number, msg.value);
    if (driven) {
      st.replaceProject(driven.project, { history: false });
      setMidiNote(
        `CC ${msg.number} → ${driven.driven.length} instance(s) attachée(s) pilotée(s) : `
        + driven.driven.map((d) => `${d.pluginId}${d.trackId ? '' : ' (master)'}`).join(', ') + '.',
      );
      return;
    }
    // Aucune attachée n'écoute : l'instance en préparation à l'écran suit.
    if (!live.attached && Object.values(live.inst.midiLearn).includes(msg.number)) {
      live.update(midiLearnValue(live.inst, msg.number, msg.value), `plugin-midi:${live.selectedId}:${msg.number}`);
    }
  }), []);
  const armLearn = async (param: string) => {
    if (learnArmed === param) { setLearnArmed(null); setMidiNote(''); return; }
    const state = await enableMidi();
    if (!state.ok) {
      setMidiNote(`MIDI Learn indisponible : ${state.reason ?? 'pas de contrôleur'} (Web MIDI : Windows/Chrome/Edge).`);
      return;
    }
    setLearnArmed(param);
    setMidiNote(`MIDI Learn armé pour ${param} : bouge un contrôleur CC${state.inputs.length ? ` (${state.inputs.join(', ')})` : ''}.`);
  };
  const compat = track && target === 'track' ? instrumentTrackCompatibility(selectedId, track.kind) : { ok: true as boolean, warning: undefined as string | undefined };
  const attach = () => {
    useStore.getState().update((draft) => {
      if (target === 'master') {
        draft.masterPlugins = [...(draft.masterPlugins ?? []).filter((x) => x.pluginId !== selectedId), inst];
      } else {
        const t = draft.tracks.find((x) => x.id === track?.id);
        if (t) {
          t.plugins = [
            ...(t.plugins ?? []).filter((x) => x.pluginId !== selectedId
              && (plugin.kind !== 'instrument' || !(x.pluginId in INSTRUMENT_PLUGIN_FAMILIES))),
            inst,
          ];
        }
      }
    });
    void checkWorklet();
  };
  const detach = () => {
    useStore.getState().update((draft) => {
      if (target === 'master') draft.masterPlugins = (draft.masterPlugins ?? []).filter((x) => x.pluginId !== selectedId);
      else {
        const t = draft.tracks.find((x) => x.id === track?.id);
        if (t) t.plugins = (t.plugins ?? []).filter((x) => x.pluginId !== selectedId);
      }
    });
  };

  return (
    <section className="plugins-page" aria-label="Effets et instruments internes">
      <div className="ux-head">
        <div className="ux-head-main">
          <p className="ux-eyebrow">Bibliothèque</p>
          <h1 className="ux-title">Effets et instruments internes</h1>
          <p className="ux-guide">
            {report.plugins} plugins maison ({report.instruments} instruments, {report.effects} effets, mastering et contrôle qualité),
            presets pour {report.blueprintPresets} styles du monde. Auto, assisté ou manuel :
            tes verrous ne sont jamais écrasés. Hébergement VST externe : extension future seulement.
          </p>
        </div>
        <CrewMini />
      </div>
      {/* group, pas list : les enfants sont des boutons de sélection, pas des listitem (axe aria-required-children, CI #16) */}
      <div className="row wrap" role="group" aria-label="Plugins">
        {INTERNAL_PLUGINS.map((p) => (
          <button key={p.id} type="button" className={p.id === selectedId ? 'chip on' : 'chip'}
            aria-pressed={p.id === selectedId} onClick={() => setSelectedId(p.id)}>
            {p.name}
          </button>
        ))}
      </div>
      <article className="plugins-detail">
        <h2>{plugin.name}</h2>
        <p>{plugin.description}</p>
        <p>
          CPU estimé {plugin.cpuPercentEstimate} % · latence {plugin.latencySamples} échantillons
          {plugin.latencySamples > 0 ? ' (compensée entre pistes par le graphe, PDC)' : ''} ·
          oversampling {plugin.oversampling}x
          {plugin.articulations.length ? ` · articulations : ${plugin.articulations.join(', ')}` : ''}
        </p>
        <p role="status">
          {plugin.kind === 'instrument'
            ? attached
              ? `Instrument branché sur la piste ${track?.name ?? ''} : le scheduler le joue en temps réel (famille ${INSTRUMENT_PLUGIN_FAMILIES[selectedId] ?? plugin.family}, paramètres/automation/verrous ci-dessous).`
              : `Instrument non branché : attache-le à la piste ${track?.name ?? ''} pour qu'elle le joue${attachedInstrument ? ` (remplacera « ${INTERNAL_PLUGINS.find((x) => x.id === attachedInstrument.pluginId)?.name ?? attachedInstrument.pluginId} », un seul instrument par piste)` : ''}.`
            : attached
              ? `Branché en temps réel sur ${target === 'master' ? 'le bus master' : `la piste ${track?.name ?? ''}`} (live + export, automation au step, bypass, verrous).`
              : `Non branché : attache-le à ${target === 'master' ? 'le bus master' : `la piste ${track?.name ?? ''}`} pour l'entendre en temps réel.`}
        </p>
        <p role="status">Placement : {placement.note} {PLUGIN_CONFLICT_RULE}</p>
        <div className="row wrap" style={{ alignItems: 'center', gap: 8 }}>
          <span>Destination</span>
          <button type="button" className={target === 'track' ? 'chip on' : 'chip'}
            aria-pressed={target === 'track'} disabled={!placement.track}
            title={placement.track ? undefined : placement.note}
            onClick={() => setTargetChoice('track')}>
            Piste{placement.track ? '' : ' (impossible)'}
          </button>
          <button type="button" className={target === 'master' ? 'chip on' : 'chip'}
            aria-pressed={target === 'master'} disabled={!placement.master}
            title={placement.master ? undefined : placement.note}
            onClick={() => setTargetChoice('master')}>
            Master{placement.master ? '' : ' (impossible)'}
          </button>
          {target === 'track' && (
            <>
              <label htmlFor="plugin-track">Piste cible</label>
              <select id="plugin-track" value={track?.id ?? ''}
                onChange={(e) => useStore.getState().selectTrack(e.target.value)}>
                {project.tracks.map((t) => (
                  <option key={t.id} value={t.id}>{t.name} · {t.kind}</option>
                ))}
              </select>
            </>
          )}
        </div>
        {compat.warning && (
          <p role={compat.ok ? 'status' : 'alert'}>{compat.ok ? '⚠ ' : '⛔ '}{compat.warning}</p>
        )}
        <div className="row wrap">
          {attached
            ? <button type="button" className="chip" onClick={detach}>Détacher</button>
            : <button type="button" className="chip on" onClick={attach} disabled={!compat.ok}
                title={compat.ok ? undefined : compat.warning}>
                {plugin.kind === 'instrument' ? `Attacher l’instrument à ${track?.name ?? 'la piste'}` : 'Attacher en temps réel'}
              </button>}
        </div>
        <p role={workletStatus === 'unavailable' ? 'alert' : 'status'}>
          Worklet d’inserts : {WORKLET_LABELS[workletStatus]}.
          {' '}<button type="button" className="chip" onClick={() => void checkWorklet()}>Vérifier / préparer</button>
        </p>
        <div className="row wrap">
          {(['auto', 'assisté', 'manuel'] as const).map((m) => (
            <button key={m} type="button" className={inst.mode === m ? 'chip on' : 'chip'}
              aria-pressed={inst.mode === m} onClick={() => update({ ...inst, mode: m })}>{m}</button>
          ))}
          <button type="button" className={inst.bypass ? 'chip on' : 'chip'} aria-pressed={inst.bypass}
            onClick={() => update({ ...inst, bypass: !inst.bypass })}>Bypass</button>
          <button type="button" className="chip" onClick={() => update({ ...inst, snapshotA: { ...inst.params } })}>Snapshot A</button>
          <button type="button" className="chip" disabled={!inst.snapshotA}
            title={inst.snapshotA ? 'Réappliquer les paramètres du snapshot A (verrouillés)' : 'Aucun snapshot A enregistré'}
            onClick={() => update(recallPluginSnapshot(inst, 'A'))}>Rappeler A</button>
          <button type="button" className="chip" onClick={() => update({ ...inst, snapshotB: { ...inst.params } })}>Snapshot B</button>
          <button type="button" className="chip" disabled={!inst.snapshotB}
            title={inst.snapshotB ? 'Réappliquer les paramètres du snapshot B (verrouillés)' : 'Aucun snapshot B enregistré'}
            onClick={() => update(recallPluginSnapshot(inst, 'B'))}>Rappeler B</button>
        </div>
        {midiNote && <p role="status">{midiNote}</p>}
        {plugin.params.map((spec) => {
          const wired = isPluginParamWired(selectedId, spec.id);
          return (
          <div key={spec.id} className="row" style={{ alignItems: 'center', gap: 8 }}>
            <label className="grow">
              {spec.label} : {inst.params[spec.id]} {spec.unit}
              {!wired && <span> — non branché (conservé dans le projet, sans effet sonore)</span>}
              <input type="range" min={spec.min} max={spec.max} step={(spec.max - spec.min) / 200}
                value={inst.params[spec.id]} aria-label={spec.label} disabled={!wired}
                title={wired ? undefined : 'Paramètre non branché sur le moteur : conservé, sans effet sonore'}
                onChange={(e) => update(setPluginParam(inst, spec.id, Number(e.target.value), 'manuel'), `plugin:${stateKey}:${spec.id}`)} />
            </label>
            <button type="button" className={inst.locked.includes(spec.id) ? 'chip on' : 'chip'}
              aria-pressed={inst.locked.includes(spec.id)}
              aria-label={`${inst.locked.includes(spec.id) ? 'Déverrouiller' : 'Verrouiller'} ${spec.label}`}
              title={inst.locked.includes(spec.id)
                ? 'Déverrouiller : automation et agents reprennent la main sur ce paramètre'
                : 'Verrouiller : ni agent ni automation ne toucheront ce paramètre'}
              onClick={() => update(togglePluginLock(inst, spec.id))}>
              {inst.locked.includes(spec.id) ? '🔒 déverrouiller' : '🔓 verrouiller'}
            </button>
            <button type="button" className={learnArmed === spec.id ? 'chip on' : 'chip'}
              aria-pressed={learnArmed === spec.id}
              aria-label={learnArmed === spec.id
                ? `MIDI Learn… bouge un CC — MIDI Learn pour ${spec.label}`
                : inst.midiLearn[spec.id] !== undefined
                  ? `MIDI CC ${inst.midiLearn[spec.id]} — MIDI Learn pour ${spec.label}`
                  : `MIDI Learn pour ${spec.label}`}
              title="MIDI Learn : arme, puis bouge un contrôleur CC"
              onClick={() => void armLearn(spec.id)}>
              {learnArmed === spec.id ? 'MIDI Learn… bouge un CC' : inst.midiLearn[spec.id] !== undefined ? `MIDI CC ${inst.midiLearn[spec.id]}` : 'MIDI Learn'}
            </button>
            {inst.midiLearn[spec.id] !== undefined && (
              <button type="button" className="chip" aria-label={`✕ CC — Effacer l’assignation MIDI de ${spec.label}`}
                onClick={() => {
                  const midiLearn = { ...inst.midiLearn };
                  delete midiLearn[spec.id];
                  update({ ...inst, midiLearn });
                }}>✕ CC</button>
            )}
          </div>
          );
        })}
        {quality && (
          <p role="status">
            Qualité mesurée (proxy) : {quality.verdict}, peak {quality.peakDb.toFixed(1)} dB,
            crest {quality.crestDb.toFixed(1)} dB, rendu {quality.renderMs} ms, latence {quality.latencyMs} ms.
            {quality.limits}
          </p>
        )}
      </article>
    </section>
  );
}
