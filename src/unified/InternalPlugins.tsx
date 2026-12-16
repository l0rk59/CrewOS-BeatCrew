import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../state/store';
import {
  INTERNAL_PLUGINS, instantiatePlugin, measurePluginQuality, setPluginParam,
  suiteReport, type PluginInstance,
} from '../audio/plugins/internalSuite';
import { engine } from '../audio/engine/engine';
import { INSTRUMENT_PLUGIN_FAMILIES } from '../audio/plugins/realtime';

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
  const attached = plugin.kind === 'mastering'
    ? project.masterPlugins?.find((x) => x.pluginId === selectedId)
    : track?.plugins?.find((x) => x.pluginId === selectedId);
  const inst = attached ?? instances[selectedId] ?? instantiatePlugin(selectedId);
  const quality = useMemo(() => {
    try { return measurePluginQuality(selectedId); } catch { return null; }
  }, [selectedId]);
  const update = (next: PluginInstance) => {
    setInstances((m) => ({ ...m, [selectedId]: next }));
    if (!attached) return;
    useStore.getState().update((draft) => {
      const list = plugin.kind === 'mastering' ? draft.masterPlugins : draft.tracks.find((t) => t.id === track?.id)?.plugins;
      const i = list?.findIndex((x) => x.pluginId === selectedId) ?? -1;
      if (list && i >= 0) list[i] = next;
    });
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
  const attach = () => {
    useStore.getState().update((draft) => {
      if (plugin.kind === 'mastering') {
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
      if (plugin.kind === 'mastering') draft.masterPlugins = (draft.masterPlugins ?? []).filter((x) => x.pluginId !== selectedId);
      else {
        const t = draft.tracks.find((x) => x.id === track?.id);
        if (t) t.plugins = (t.plugins ?? []).filter((x) => x.pluginId !== selectedId);
      }
    });
  };

  return (
    <section aria-label="Suite de plugins internes">
      <h2>Plugins internes CrewOS BeatCrew</h2>
      <p>
        {report.plugins} plugins ({report.instruments} instruments, {report.effects} effets, mastering/QC),
        presets pour {report.blueprintPresets} blueprints musique du monde.
        Hébergement VST externe : extension future seulement.
      </p>
      <div className="row wrap" role="list" aria-label="Plugins">
        {INTERNAL_PLUGINS.map((p) => (
          <button key={p.id} type="button" className={p.id === selectedId ? 'chip on' : 'chip'}
            aria-pressed={p.id === selectedId} onClick={() => setSelectedId(p.id)}>
            {p.name}
          </button>
        ))}
      </div>
      <article>
        <h3>{plugin.name}</h3>
        <p>{plugin.description}</p>
        <p>
          CPU estimé {plugin.cpuPercentEstimate} % · latence {plugin.latencySamples} échantillons ·
          oversampling {plugin.oversampling}x
          {plugin.articulations.length ? ` · articulations : ${plugin.articulations.join(', ')}` : ''}
        </p>
        <p role="status">
          {plugin.kind === 'instrument'
            ? attached
              ? `Instrument branché sur la piste ${track?.name ?? ''} : le scheduler le joue en temps réel (famille ${INSTRUMENT_PLUGIN_FAMILIES[selectedId] ?? plugin.family}, paramètres/automation/verrous ci-dessous).`
              : `Instrument non branché : attache-le à la piste ${track?.name ?? ''} pour qu'elle le joue${attachedInstrument ? ` (remplacera « ${INTERNAL_PLUGINS.find((x) => x.id === attachedInstrument.pluginId)?.name ?? attachedInstrument.pluginId} », un seul instrument par piste)` : ''}.`
            : attached
              ? `Branché en temps réel sur ${plugin.kind === 'mastering' ? 'le bus master' : `la piste ${track?.name ?? ''}`} (live + export, automation au step, bypass, verrous).`
              : `Non branché : attache-le à ${plugin.kind === 'mastering' ? 'le bus master' : `la piste ${track?.name ?? ''}`} pour l'entendre en temps réel.`}
        </p>
        <div className="row wrap">
          {attached
            ? <button type="button" className="chip" onClick={detach}>Détacher</button>
            : <button type="button" className="chip on" onClick={attach}>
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
          <button type="button" className="chip" onClick={() => update({ ...inst, snapshotB: { ...inst.params } })}>Snapshot B</button>
        </div>
        {plugin.params.map((spec) => (
          <div key={spec.id} className="row" style={{ alignItems: 'center', gap: 8 }}>
            <label className="grow">
              {spec.label} : {inst.params[spec.id]} {spec.unit}
              <input type="range" min={spec.min} max={spec.max} step={(spec.max - spec.min) / 200}
                value={inst.params[spec.id]} aria-label={spec.label}
                onChange={(e) => update(setPluginParam(inst, spec.id, Number(e.target.value), 'manuel'))} />
            </label>
            <span>{inst.locked.includes(spec.id) ? '🔒 verrouillé' : 'automation + MIDI Learn'}</span>
          </div>
        ))}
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
