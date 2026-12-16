// IA locale embarquée : état réel, pas de faux bouton.
// Aujourd'hui : sonde appareil réelle, manifest épinglé,
// téléchargement OPFS avec progression/annulation/suppression.
// Le runtime d'inférence ONNX (Transformers.js + WASM ~28 Mo)
// n'est pas encore embarqué dans le build : tant qu'il ne l'est
// pas, le panneau dit « modèle téléchargé, moteur à embarquer »
// au lieu de prétendre faire tourner quoi que ce soit. Le moteur
// intégré symbolique (THE Brain) reste actif dans tous les cas.
import { useEffect, useRef, useState } from 'react';
import { LOCAL_MODELS, probeLocalAi, type LocalModel } from './manifest';
import { deleteModel, downloadModel, loadLocalAiState, type DownloadProgress } from './store';

/** Le runtime ONNX n'est pas dans ce build (dépendance non embarquée). */
export const ONNX_RUNTIME_EMBEDDED = false;

function fmt(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2).replace('.', ',')} Go`;
  return `${(bytes / 1e6).toFixed(0)} Mo`;
}

export function LocalAiPanel() {
  const [caps, setCaps] = useState<Awaited<ReturnType<typeof probeLocalAi>> | null>(null);
  const [state, setState] = useState(loadLocalAiState);
  const [progress, setProgress] = useState<Record<string, DownloadProgress>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    void probeLocalAi().then(setCaps);
  }, []);

  const download = async (model: LocalModel) => {
    setBusyId(model.id);
    setMsg('');
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const r = await downloadModel(
        model,
        (p) => setProgress((prev) => ({ ...prev, [model.id]: p })),
        ctrl.signal,
      );
      setState(loadLocalAiState());
      setMsg(
        `${model.name} téléchargé (${fmt(r.bytes)}) et gardé sur l’appareil. ` +
          (ONNX_RUNTIME_EMBEDDED
            ? 'Moteur prêt hors ligne.'
            : 'Le moteur d’inférence ONNX n’est pas encore embarqué dans ce build : le modèle attend sur ton stockage, THE Brain intégré continue de travailler.'),
      );
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === 'AbortError';
      setMsg(aborted ? 'Téléchargement annulé. Modèle non prêt.' : e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
      abortRef.current = null;
    }
  };

  const remove = async (model: LocalModel) => {
    await deleteModel(model);
    setState(loadLocalAiState());
    setMsg(`${model.name} supprimé de l’appareil.`);
  };

  return (
    <section aria-label="IA locale embarquée" className="col" style={{ gap: 10 }}>
      <h3>IA locale dans l’app (sans app parallèle)</h3>
      <p className="muted">
        Objectif : faire tourner de petits modèles directement ici, stockés sur ton appareil
        (ton 1 To sert au contenu et aux modèles, pas au calcul). État honnête de ce build :
        sonde et téléchargement réels ci-dessous ; moteur d’inférence ONNX
        {ONNX_RUNTIME_EMBEDDED ? ' embarqué.' : ' pas encore embarqué — aucun faux « modèle » simulé.'}
        {' '}THE Brain intégré (symbolique, goût, règles des 12 agents) tourne déjà, hors ligne, sans rien télécharger.
      </p>
      {caps && (
        <p className="small muted">
          Cet appareil : WebGPU {caps.webGpu ? '✅' : '❌'} · WASM {caps.wasm ? '✅' : '❌'} ·
          stockage OPFS {caps.opfs ? '✅' : '❌'} · {caps.hardwareConcurrency} threads
          {caps.storageQuota ? ` · quota app ≈ ${fmt(caps.storageQuota)}` : ''}
        </p>
      )}
      {LOCAL_MODELS.map((model) => {
        const done = state.downloaded[model.id];
        const p = progress[model.id];
        const pct = p ? Math.min(100, Math.round((p.received / p.total) * 100)) : null;
        const blocked = model.requiresWebGpu && caps !== null && !caps.webGpu;
        return (
          <div key={model.id} className="col" style={{ gap: 4, borderTop: '1px solid var(--border, #333)', paddingTop: 8 }}>
            <strong>{model.name}</strong>
            <span className="small muted">{model.role}</span>
            <span className="small muted">
              {fmt(model.totalBytes)} · licence {model.licence} · révision épinglée {model.revision.slice(0, 8)} · {model.note}
            </span>
            {done ? (
              <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
                <span className="small">
                  ✅ Sur l’appareil ({fmt(done.bytes)})
                  {ONNX_RUNTIME_EMBEDDED ? ' · prêt hors ligne' : ' · moteur ONNX à embarquer pour l’exécuter'}
                </span>
                <button type="button" className="btn small ghost" onClick={() => void remove(model)}>Supprimer</button>
              </div>
            ) : blocked ? (
              <span className="small muted">⏳ WebGPU ne répond pas sur cet appareil : ce modèle ne tournera pas ici, pas de téléchargement inutile.</span>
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
          </div>
        );
      })}
      <p className="small muted">
        Limites dites : pas de gros modèle frontière ni de génération audio type ACE-Step sur
        téléphone/PC modeste (RAM/GPU, pas stockage) ; inférence WASM mono-thread sans
        COOP/COEP ; un seul modèle chargé à la fois. Validation réelle Xiaomi/PC indispensable.
      </p>
      {msg && <p role="status" className="sent-note">{msg}</p>}
    </section>
  );
}
