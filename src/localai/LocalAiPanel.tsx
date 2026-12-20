// IA locale embarquée : état réel, pas de faux bouton.
//
// Le runtime ONNX (Transformers.js 4.3.2 + WASM local ~27 Mo dans
// le bundle) est embarqué ; les modèles se téléchargent
// automatiquement en arrière-plan à l'ouverture (bannière discrète,
// pause possible, jamais sur données mobiles détectées ; réglage
// dans Réglages → Packs de contenu), stockés en OPFS, exécutés dans un
// worker, hors ligne, sans app parallèle et sans CDN. L'état
// affiché est sondé (capacités réelles + OPFS vérifié fichier par
// fichier), le bouton Tester lance une vraie inférence minuscule
// et dit la latence ou l'erreur. THE Brain intégré (symbolique)
// reste actif dans tous les cas.
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorFr } from '../core/util';
import { LOCAL_MODELS, NATIVE_LLM_MODEL, probeLocalAi, type LocalAiCaps, type LocalModel } from './manifest';
import { formatBytesFr } from '../ui/format';
import type { DownloadProgress } from './store';
import {
  deleteLocalModel,
  downloadLocalModel,
  localTierDemotions,
  nativeLlmState,
  type NativeLlmState,
  probeAllModelStates,
  subscribeLocalAi,
  testLocalModel,
  type LocalAiModelState,
  type LocalAiTestResult,
} from './runtime';
import {
  BIG_MUSIC_MODELS, bigModelVerdicts, createTiledJob, internalEngineVerdict,
  parseTiledJob, runTiledJob, serializeTiledJob, tiledJobProgress,
  type TiledJob,
} from '../integration/big-models';

const TILED_JOB_KEY = 'crewos-bigmodel-tiled-job';

/** Grands modèles type Suno : verdicts chiffrés + job par tuiles réel. */
function BigModelsSection({ caps }: { caps: LocalAiCaps | null }) {
  const [job, setJob] = useState<TiledJob | null>(() => {
    try { return parseTiledJob(localStorage.getItem(TILED_JOB_KEY)); } catch { return null; }
  });
  const [running, setRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const mobile = typeof navigator !== 'undefined'
    && /Android|iPhone|iPad/i.test(navigator.userAgent);
  const verdicts = caps ? bigModelVerdicts({
    webGpu: caps.webGpu, shaderF16: caps.shaderF16, mobile,
    clusterNodes: 0, aceEndpointConfigured: false,
  }) : [];
  const checkpoint = (j: TiledJob) => {
    setJob({ ...j, doneTiles: [...j.doneTiles] });
    try { localStorage.setItem(TILED_JOB_KEY, serializeTiledJob(j)); } catch { /* état dit */ }
  };
  const launch = async (resume: boolean) => {
    const current = resume && job ? job : createTiledJob('Morceau par tuiles (moteur interne)', 'moteur-interne', 180, 30);
    setRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const [{ produceBeat }, { SampleStore }] = await Promise.all([
        import('../agents/producer'), import('../audio/samples'),
      ]);
      await runTiledJob(current, async (tile, signal) => {
        // Vrai travail par tuile : une section complète générée par
        // les agents (graine par tuile), sans toucher au projet en
        // cours. Le même exécuteur accueillera l'endpoint ACE-Step.
        await produceBeat(
          { genre: 'trap', mood: 'sombre', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 1000 + tile.index },
          { samples: new SampleStore(), log: () => undefined, signal },
        );
      }, controller.signal, { onCheckpoint: checkpoint, onProgress: checkpoint });
    } finally {
      setRunning(false);
    }
  };
  const routeLabel: Record<string, string> = {
    'local-gpu': '✅ GPU', cluster: '🖧 Cluster', 'endpoint-officiel': '☁️ Endpoint',
    'moteur-interne': '🎛️ Moteur interne', 'impossible-ici': '⛔ Pas ici',
  };
  return (
    <div className="col" style={{ gap: 6, borderTop: '1px solid var(--border, #333)', paddingTop: 10 }}>
      <strong>Grands modèles musique (type Suno), chiffré</strong>
      <span className="small muted">
        Poids Suno/Udio non publics : impossibles ici. Mur = VRAM GPU +
        diffusion, pas ton stockage. Verdicts sondés :
      </span>
      {BIG_MUSIC_MODELS.map((model) => {
        const verdict = verdicts.find((v) => v.modelId === model.id);
        return (
          <span key={model.id} className="small muted">
            {verdict ? routeLabel[verdict.route] : '…'} <strong>{model.name}</strong>
            {model.paramsB ? ` · ${model.paramsB} Md · INT8 ~${model.weightsGb.int8} Go · VRAM ≥ ${model.minVramGb} Go` : ''}
            {' '}· {model.licence}. {verdict?.reason ?? model.note}
            {verdict?.estMinutes ? ` ~${verdict.estMinutes[0]}–${verdict.estMinutes[1]} min/3 min audio.` : ''}
          </span>
        );
      })}
      <span className="small muted">
        🎛️ <strong>Moteur par tuiles</strong> : {internalEngineVerdict().reason}
      </span>
      <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
        {!running && (
          <button className="btn small accent" onClick={() => void launch(false)}>
            Morceau par tuiles (arrière-plan)
          </button>
        )}
        {!running && job && job.status !== 'terminé' && job.doneTiles.length > 0 && (
          <button className="btn small" onClick={() => void launch(true)}>
            Reprendre ({job.doneTiles.length}/{job.tiles.length} tuiles)
          </button>
        )}
        {running && (
          <button className="btn small ghost" onClick={() => abortRef.current?.abort()}>
            Annuler le job
          </button>
        )}
        {job && (
          <span className="small" role="status">
            {job.label} : {job.status} · {job.doneTiles.length}/{job.tiles.length} tuiles
            ({Math.round(tiledJobProgress(job) * 100)} %){job.error ? ` · ${job.error}` : ''}
          </span>
        )}
      </div>
      <span className="small muted">
        Voie réelle : ACE-Step 1.5 (MIT), endpoint personnel/HF ou nœud GPU.
      </span>
    </div>
  );
}

const fmt = formatBytesFr;

export function LocalAiPanel() {
  const [caps, setCaps] = useState<LocalAiCaps | null>(null);
  const [states, setStates] = useState<Record<string, LocalAiModelState>>({});
  const [progress, setProgress] = useState<Record<string, DownloadProgress>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, LocalAiTestResult>>({});
  const [msg, setMsg] = useState('');
  const [native, setNative] = useState<NativeLlmState | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    const [probedCaps, probedStates, probedNative] = await Promise.all([
      probeLocalAi(), probeAllModelStates(), nativeLlmState().catch(() => null),
    ]);
    setCaps(probedCaps);
    setNative(probedNative);
    setStates(Object.fromEntries(probedStates.map((s) => [s.modelId, s])));
  }, []);

  useEffect(() => {
    void refresh();
    return subscribeLocalAi(() => void refresh());
  }, [refresh]);

  const download = async (model: LocalModel) => {
    setBusyId(model.id);
    setMsg('');
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const r = await downloadLocalModel(
        model,
        (p) => setProgress((prev) => ({ ...prev, [model.id]: p })),
        ctrl.signal,
        setMsg,
      );
      setMsg(`${model.name} téléchargé (${fmt(r.bytes)}), prêt hors ligne — Tester pour le prouver.`);
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === 'AbortError';
      setMsg(aborted ? 'Téléchargement annulé. Modèle non prêt.' : errorFr(e));
    } finally {
      setBusyId(null);
      abortRef.current = null;
      void refresh();
    }
  };

  const remove = async (model: LocalModel) => {
    try {
      await deleteLocalModel(model);
    } catch (e) {
      // Suppression refusée pendant un téléchargement (inf20) : dite.
      setMsg(errorFr(e));
      return;
    }
    setTestResults((prev) => ({ ...prev, [model.id]: undefined as unknown as LocalAiTestResult }));
    void refresh();
  };

  const test = async (model: LocalModel) => {
    setTestingId(model.id);
    setMsg('');
    try {
      const result = await testLocalModel(model.id);
      setTestResults((prev) => ({ ...prev, [model.id]: result }));
    } finally {
      setTestingId(null);
      void refresh();
    }
  };

  return (
    <section aria-label="IA locale embarquée" className="col" style={{ gap: 10 }}>
      <h3>IA locale dans l’app</h3>
      <p className="muted">
        Paliers automatiques selon les capacités sondées, hors ligne
        après téléchargement auto.
      </p>
      {caps && (
        <p className="small muted">
          WebGPU {caps.webGpu ? '✅' : '❌'} · shader-f16 {caps.shaderF16 ? '✅' : '❌'} · WASM {caps.wasm ? '✅' : '❌'} ·
          OPFS {caps.opfs ? '✅' : '❌'} · {caps.hardwareConcurrency} threads · RAM exposée{' '}
          {caps.deviceMemoryGb ? `${caps.deviceMemoryGb} Go` : 'non exposée'}
          {caps.storageQuota ? ` · quota estimé ≈ ${fmt(caps.storageQuota)} (jamais bloquant)` : ''}
        </p>
      )}
      {LOCAL_MODELS.map((model) => {
        const state = states[model.id];
        const p = progress[model.id];
        const pct = p ? Math.min(100, Math.round((p.received / p.total) * 100)) : null;
        const ready = state?.status === 'ready' || state?.status === 'error';
        const blocked = state?.status === 'unavailable' && caps !== null
          && (!caps.opfs || (model.requiresWebGpu && !caps.webGpu) || (model.requiresShaderF16 && caps.webGpu && !caps.shaderF16));
        const testResult = testResults[model.id];
        return (
          <div key={model.id} className="col" style={{ gap: 4, borderTop: '1px solid var(--border, #333)', paddingTop: 8 }}>
            <strong>{model.name}</strong>
            <span className="small muted">
              {fmt(model.totalBytes)} · licence {model.licence} · révision épinglée {model.revision.slice(0, 8)} ·
              {' '}{model.device === 'webgpu' ? 'WebGPU' : 'WASM CPU'} {model.dtype} · {model.note}
            </span>
            {state && <span className="small muted">État sondé : {state.reason}</span>}
            {localTierDemotions()[model.id] && (
              <span className="small muted">⏸️ En pause ici : {localTierDemotions()[model.id].reason} Test réussi = réactivé.</span>
            )}
            {ready ? (
              <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
                <span className="small">
                  {state?.status === 'error' ? '⚠️ Dernière inférence en erreur' : '✅ Prêt hors ligne'}
                  {state ? ` (${fmt(state.bytesOnDevice)})` : ''}
                </span>
                <button
                  className="btn small accent"
                  disabled={testingId !== null || busyId !== null}
                  onClick={() => void test(model)}
                >
                  {testingId === model.id ? 'Test en cours…' : 'Tester'}
                </button>
                <button className="btn small ghost" onClick={() => void remove(model)}>Supprimer</button>
              </div>
            ) : blocked ? (
              <span className="small muted">⏳ {state?.reason}</span>
            ) : (
              <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
                <button
                  className="btn small accent"
                  disabled={busyId !== null}
                  onClick={() => void download(model)}
                >
                  {busyId === model.id ? `Téléchargement… ${pct ?? 0} %` : `Activer · ${fmt(model.totalBytes)} · ${model.licence}`}
                </button>
                {busyId === model.id && (
                  <button className="btn small ghost" onClick={() => abortRef.current?.abort()}>Annuler</button>
                )}
                {p && busyId === model.id && <span className="small muted">{p.file} · {fmt(p.received)} / {fmt(p.total)}</span>}
              </div>
            )}
            {testResult && (
              <span className="small" role="status">
                {testResult.ok ? '✅' : '❌'} Test réel : {(testResult.latencyMs / 1000).toFixed(1).replace('.', ',')} s
                {' '}— {testResult.detail}
              </span>
            )}
          </div>
        );
      })}
      <p className="small muted">
        <strong>{NATIVE_LLM_MODEL.name} — max natif</strong> · {fmt(NATIVE_LLM_MODEL.sizeBytes)} · {NATIVE_LLM_MODEL.licence}.{' '}
        {native === null ? 'Vérification du pont…'
          : native.nativeCompiled && native.modelReady
            ? `✅ Compilé, modèle présent (${fmt(native.bytesOnDevice)}) : discussion en premier.`
            : native.nativeCompiled ? 'Pont compilé, modèle en téléchargement auto (Wi-Fi).'
              : `⏳ Préparé, pas actif : ${native.reason}`}
      </p>
      <BigModelsSection caps={caps} />
      <p className="small muted">
        Limites : RAM/GPU téléphone/PC modeste, WASM mono-thread, un modèle
        à la fois. Validation Xiaomi/PC indispensable.
      </p>
      {msg && <p role="status" className="sent-note">{msg}</p>}
    </section>
  );
}
