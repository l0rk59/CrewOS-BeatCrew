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
import { LOCAL_MODELS, probeLocalAi, type LocalAiCaps, type LocalModel } from './manifest';
import type { DownloadProgress } from './store';
import {
  deleteLocalModel,
  downloadLocalModel,
  ONNX_RUNTIME_EMBEDDED,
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
    storageFreeGb: caps.storageQuota ? caps.storageQuota / 1e9 : undefined,
  }) : [];
  const checkpoint = (j: TiledJob) => {
    setJob({ ...j, doneTiles: [...j.doneTiles] });
    try { localStorage.setItem(TILED_JOB_KEY, serializeTiledJob(j)); } catch { /* dit par l'état */ }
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
    'local-gpu': '✅ GPU local', cluster: '🖧 Cluster', 'endpoint-officiel': '☁️ Endpoint officiel',
    'moteur-interne': '🎛️ Moteur interne', 'impossible-ici': '⛔ Pas ici',
  };
  return (
    <div className="col" style={{ gap: 6, borderTop: '1px solid var(--border, #333)', paddingTop: 10 }}>
      <strong>Grands modèles musique (type Suno) : ce qui peut tourner, chiffré</strong>
      <span className="small muted">
        Les poids de Suno/Udio sont propriétaires et non publics : impossible de les faire
        tourner ici, aucun découpage ne change ça. Les modèles ouverts ci-dessous sont
        réels ; le mur n’est pas ton stockage (les poids tiennent dans 1 To), c’est la
        VRAM GPU et le calcul de diffusion. Verdicts pour cet appareil, capacités sondées :
      </span>
      {BIG_MUSIC_MODELS.map((model) => {
        const verdict = verdicts.find((v) => v.modelId === model.id);
        return (
          <span key={model.id} className="small muted">
            {verdict ? routeLabel[verdict.route] : '…'} <strong>{model.name}</strong>
            {model.paramsB ? ` · ${model.paramsB} Md paramètres · poids INT8 ~${model.weightsGb.int8} Go · VRAM min ${model.minVramGb} Go` : ''}
            {' '}· {model.licence}. {verdict?.reason ?? model.note}
            {verdict?.estMinutes ? ` Estimation ~${verdict.estMinutes[0]}–${verdict.estMinutes[1]} min pour 3 min d’audio.` : ''}
          </span>
        );
      })}
      <span className="small muted">
        🎛️ <strong>Moteur interne par tuiles</strong> : {internalEngineVerdict().reason}
      </span>
      <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
        {!running && (
          <button type="button" className="btn small accent" onClick={() => void launch(false)}>
            Lancer un morceau par tuiles (arrière-plan)
          </button>
        )}
        {!running && job && job.status !== 'terminé' && job.doneTiles.length > 0 && (
          <button type="button" className="btn small" onClick={() => void launch(true)}>
            Reprendre ({job.doneTiles.length}/{job.tiles.length} tuiles)
          </button>
        )}
        {running && (
          <button type="button" className="btn small ghost" onClick={() => abortRef.current?.abort()}>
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
        Voie « chanson complète » réelle : ACE-Step 1.5 (MIT) sur un endpoint personnel/HF
        officiel ou un nœud GPU du cluster — le job par tuiles ci-dessus est la même file,
        l’exécuteur changera sans changer ton parcours. Aucun modèle n’est simulé.
      </span>
    </div>
  );
}

export { ONNX_RUNTIME_EMBEDDED };

function fmt(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2).replace('.', ',')} Go`;
  return `${(bytes / 1e6).toFixed(0)} Mo`;
}

function fmtMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1).replace('.', ',')} s` : `${ms} ms`;
}

export function LocalAiPanel() {
  const [caps, setCaps] = useState<LocalAiCaps | null>(null);
  const [states, setStates] = useState<Record<string, LocalAiModelState>>({});
  const [progress, setProgress] = useState<Record<string, DownloadProgress>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, LocalAiTestResult>>({});
  const [msg, setMsg] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    const [probedCaps, probedStates] = await Promise.all([probeLocalAi(), probeAllModelStates()]);
    setCaps(probedCaps);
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
      );
      setMsg(`${model.name} téléchargé (${fmt(r.bytes)}), vérifié sur l’appareil. Moteur ONNX embarqué : prêt hors ligne, bouton Tester pour le prouver ici.`);
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === 'AbortError';
      setMsg(aborted ? 'Téléchargement annulé. Modèle non prêt.' : e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
      abortRef.current = null;
      void refresh();
    }
  };

  const remove = async (model: LocalModel) => {
    await deleteLocalModel(model);
    setTestResults((prev) => ({ ...prev, [model.id]: undefined as unknown as LocalAiTestResult }));
    setMsg(`${model.name} supprimé de l’appareil.`);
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
      <h3>IA locale dans l’app (sans app parallèle)</h3>
      <p className="muted">
        Petits modèles exécutés directement ici, stockés sur ton appareil
        (ton 1 To sert au contenu et aux modèles, pas au calcul). Moteur
        d’inférence ONNX embarqué dans l’app (aucun CDN, hors ligne après
        téléchargement) ; les modèles arrivent tout seuls en arrière-plan (pause dans la bannière ou les réglages), le bouton ci-dessous sert à forcer tout de suite.
        THE Brain intégré (symbolique, goût, règles des 12 agents) tourne
        déjà, sans rien télécharger, et reste le repli si un modèle échoue.
      </p>
      {caps && (
        <p className="small muted">
          Cet appareil : WebGPU {caps.webGpu ? '✅' : '❌'} · shader-f16 {caps.shaderF16 ? '✅' : '❌'} ·
          WASM {caps.wasm ? '✅' : '❌'} · stockage OPFS {caps.opfs ? '✅' : '❌'} · {caps.hardwareConcurrency} threads
          {caps.storageQuota ? ` · quota app ≈ ${fmt(caps.storageQuota)}` : ''}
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
            <span className="small muted">{model.role}</span>
            <span className="small muted">
              {fmt(model.totalBytes)} · licence {model.licence} · révision épinglée {model.revision.slice(0, 8)} ·
              {' '}{model.device === 'webgpu' ? 'WebGPU' : 'WASM CPU'} {model.dtype} · {model.note}
            </span>
            {state && <span className="small muted">État sondé : {state.reason}</span>}
            {ready ? (
              <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
                <span className="small">
                  {state?.status === 'error' ? '⚠️ Sur l’appareil, dernière inférence en erreur' : '✅ Sur l’appareil · prêt hors ligne'}
                  {state ? ` (${fmt(state.bytesOnDevice)})` : ''}
                </span>
                <button
                  type="button"
                  className="btn small accent"
                  disabled={testingId !== null || busyId !== null}
                  onClick={() => void test(model)}
                >
                  {testingId === model.id ? 'Test en cours…' : 'Tester'}
                </button>
                <button type="button" className="btn small ghost" onClick={() => void remove(model)}>Supprimer</button>
              </div>
            ) : blocked ? (
              <span className="small muted">⏳ {state?.reason}</span>
            ) : (
              <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn small accent"
                  disabled={busyId !== null}
                  onClick={() => void download(model)}
                >
                  {busyId === model.id ? `Téléchargement… ${pct ?? 0} %` : `Activer · ${fmt(model.totalBytes)} · ${model.licence}`}
                </button>
                {busyId === model.id && (
                  <button type="button" className="btn small ghost" onClick={() => abortRef.current?.abort()}>Annuler</button>
                )}
                {p && busyId === model.id && <span className="small muted">{p.file} · {fmt(p.received)} / {fmt(p.total)}</span>}
              </div>
            )}
            {testResult && (
              <span className="small" role="status">
                {testResult.ok ? '✅' : '❌'} Test réel : {fmtMs(testResult.latencyMs)}
                {testResult.loadMs > 0 ? ` (dont chargement du modèle ${fmtMs(testResult.loadMs)})` : ' (modèle déjà chargé)'}
                {' '}— {testResult.detail}
              </span>
            )}
          </div>
        );
      })}
      <BigModelsSection caps={caps} />
      <p className="small muted">
        Limites dites : pas de gros modèle frontière ni de génération audio type ACE-Step sur
        téléphone/PC modeste (RAM/GPU, pas stockage) ; inférence WASM mono-thread sans
        COOP/COEP ; un seul modèle chargé à la fois ; sous Electron file://, OPFS peut être
        absent et l’état le dira au lieu de simuler. Validation réelle Xiaomi/PC indispensable
        (bouton Tester, latences, mémoire, thermique).
      </p>
      {msg && <p role="status" className="sent-note">{msg}</p>}
    </section>
  );
}
