// CrewModel Runtime — contrats/états honnêtes des adaptateurs natifs.
//
// Règle : aucun modèle n'est « chargé », aucun adaptateur natif n'est
// « prêt » sans réponse explicite d'un pont natif (plugin Android
// CrewModelRuntime ou coquille Electron). Détecter WebGPU/WASM est une
// capacité, pas un moteur d'inférence : sans moteur ONNX embarqué, ces
// adaptateurs restent « capability-detected-no-engine ». Le socle
// symbolique intégré est le seul toujours prêt (modèles embarqués).

import {
  RUNTIME_ADAPTERS,
  type NativeRuntimeRequest,
  type RuntimeAdapterId,
} from './model-runtime';

export type RuntimeAdapterState =
  | 'ready-embedded'
  | 'capability-detected-no-engine'
  | 'capability-absent'
  | 'bridge-absent'
  | 'bridge-ready'
  | 'bridge-error';

export interface LoadedModelClaim {
  modelId: string;
  adapter: RuntimeAdapterId;
  loadedAtMs: number;
  sha256?: string;
}

/**
 * Contrat du pont natif. `probe` doit décrire ce que le pont sait
 * réellement faire ; `run` n'est appelé que si le pont s'est déclaré
 * prêt pour l'adaptateur demandé.
 */
export interface CrewModelRuntimeBridge {
  probe(): Promise<{
    available: boolean;
    version?: number;
    adapters?: string[];
    loadedModels?: Array<{ modelId: string; adapter: string; loadedAtMs?: number; sha256?: string }>;
    reason?: string;
  }>;
  run?(request: NativeRuntimeRequest): Promise<unknown>;
}

export interface NativeRuntimeProbe {
  status: 'absent' | 'ready' | 'error';
  simulated: false;
  adapters: RuntimeAdapterId[];
  loadedModels: LoadedModelClaim[];
  reason: string;
}

const NATIVE_ADAPTERS: RuntimeAdapterId[] = [
  'llama-cpp-native', 'onnx-native', 'litert-android', 'executorch-android',
];
const ALL_ADAPTERS = new Set<string>(RUNTIME_ADAPTERS.map((a) => a.id));

export async function probeNativeRuntimeBridge(
  bridge: CrewModelRuntimeBridge | null | undefined,
): Promise<NativeRuntimeProbe> {
  if (!bridge) {
    return {
      status: 'absent', simulated: false, adapters: [], loadedModels: [],
      reason: 'Pont natif CrewModelRuntime absent (aucun plugin enregistré) : aucun modèle natif chargé.',
    };
  }
  try {
    const raw = await bridge.probe();
    if (!raw?.available) {
      return {
        status: 'absent', simulated: false, adapters: [], loadedModels: [],
        reason: raw?.reason ?? 'Pont natif déclaré indisponible : aucun modèle natif chargé.',
      };
    }
    if (raw.version !== undefined && raw.version !== 1) {
      return {
        status: 'error', simulated: false, adapters: [], loadedModels: [],
        reason: `Version de pont natif non supportée : ${String(raw.version)}.`,
      };
    }
    const adapters = [...new Set((raw.adapters ?? []).filter(
      (a): a is RuntimeAdapterId => NATIVE_ADAPTERS.includes(a as RuntimeAdapterId),
    ))];
    const loadedModels: LoadedModelClaim[] = [];
    for (const claim of (raw.loadedModels ?? []).slice(0, 16)) {
      // Un modèle n'est « chargé » que si le pont le déclare, pour un
      // adaptateur natif qu'il déclare aussi prêt, avec un horodatage.
      if (!claim || typeof claim.modelId !== 'string' || !claim.modelId
        || !adapters.includes(claim.adapter as RuntimeAdapterId)
        || typeof claim.loadedAtMs !== 'number' || !Number.isFinite(claim.loadedAtMs)) continue;
      loadedModels.push({
        modelId: claim.modelId.slice(0, 120),
        adapter: claim.adapter as RuntimeAdapterId,
        loadedAtMs: claim.loadedAtMs,
        sha256: typeof claim.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(claim.sha256)
          ? claim.sha256.toLowerCase() : undefined,
      });
    }
    return {
      status: adapters.length ? 'ready' : 'absent',
      simulated: false,
      adapters,
      loadedModels,
      reason: adapters.length
        ? `Pont natif prêt : ${adapters.join(', ')} ; ${loadedModels.length} modèle(s) déclaré(s) chargé(s) par le pont.`
        : 'Pont présent mais aucun adaptateur natif déclaré prêt : aucun modèle chargé.',
    };
  } catch (error) {
    return {
      status: 'error', simulated: false, adapters: [], loadedModels: [],
      reason: `Pont natif en erreur : ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export interface RuntimeAdapterReport {
  id: RuntimeAdapterId;
  label: string;
  state: RuntimeAdapterState;
  /** true seulement si un moteur réel peut charger un modèle maintenant. */
  canLoadModel: boolean;
  loadedModelIds: string[];
  note: string;
}

export function resolveRuntimeAdapters(input: {
  webgpu: boolean;
  wasm: boolean;
  /** Moteur ONNX Runtime Web réellement embarqué et initialisé (pas juste WASM). */
  onnxWebEngineReady?: boolean;
  nativeProbe: NativeRuntimeProbe;
}): RuntimeAdapterReport[] {
  return RUNTIME_ADAPTERS.map((adapter) => {
    const loadedModelIds = input.nativeProbe.loadedModels
      .filter((m) => m.adapter === adapter.id)
      .map((m) => m.modelId);
    if (adapter.id === 'integrated-symbolic') {
      return {
        id: adapter.id, label: adapter.label, state: 'ready-embedded' as const,
        canLoadModel: true,
        loadedModelIds: ['the-brain-symbolic-v3', 'crew-embeddings-hash-64', 'crew-neural-dsp-mlp'],
        note: 'Socle embarqué actif hors ligne ; ce sont les seuls modèles garantis chargés sans pont.',
      };
    }
    if (adapter.id === 'wasm-cpu' || adapter.id === 'webgpu' || adapter.id === 'onnx-web') {
      const capability = adapter.id === 'webgpu' ? input.webgpu : input.wasm;
      if (adapter.id === 'onnx-web' && input.onnxWebEngineReady) {
        return {
          id: adapter.id, label: adapter.label, state: 'bridge-ready' as const,
          canLoadModel: true, loadedModelIds,
          note: 'Moteur ONNX Runtime Web initialisé ; modèle chargé seulement après chargement explicite vérifié.',
        };
      }
      return {
        id: adapter.id, label: adapter.label,
        state: capability ? 'capability-detected-no-engine' as const : 'capability-absent' as const,
        canLoadModel: false, loadedModelIds: [],
        note: capability
          ? 'Capacité détectée, mais aucun moteur d’inférence embarqué/initialisé : aucun modèle chargé par cet adaptateur.'
          : 'Capacité non détectée sur cet appareil/navigateur.',
      };
    }
    // Adaptateurs natifs : tout dépend du pont.
    if (input.nativeProbe.status === 'ready' && input.nativeProbe.adapters.includes(adapter.id)) {
      return {
        id: adapter.id, label: adapter.label, state: 'bridge-ready' as const,
        canLoadModel: true, loadedModelIds,
        note: loadedModelIds.length
          ? `Pont prêt, modèle(s) déclaré(s) chargé(s) par le pont : ${loadedModelIds.join(', ')}.`
          : 'Pont prêt pour cet adaptateur, mais aucun modèle déclaré chargé.',
      };
    }
    return {
      id: adapter.id, label: adapter.label,
      state: input.nativeProbe.status === 'error' ? 'bridge-error' as const : 'bridge-absent' as const,
      canLoadModel: false, loadedModelIds: [],
      note: input.nativeProbe.reason,
    };
  });
}

/** Un modèle est chargé uniquement s'il apparaît dans un rapport fondé sur le pont/embarqué. */
export function isModelLoaded(reports: RuntimeAdapterReport[], modelId: string): boolean {
  return reports.some((r) => r.loadedModelIds.includes(modelId));
}

export interface NativeRuntimeResponse {
  status: 'done' | 'failed';
  adapter: RuntimeAdapterId;
  modelId: string;
  output: string;
  elapsedMs?: number;
}

/** Valide la réponse du pont : correspondance requête/réponse, sortie bornée. */
export function validateNativeRuntimeResponse(
  raw: unknown,
  request: NativeRuntimeRequest,
): { ok: true; response: NativeRuntimeResponse } | { ok: false; reason: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, reason: 'Réponse du pont natif non objet.' };
  }
  const r = raw as Record<string, unknown>;
  if (r.adapter !== request.adapter || r.modelId !== request.modelId) {
    return { ok: false, reason: 'Réponse du pont pour un autre adaptateur/modèle que la requête.' };
  }
  if (r.status !== 'done' && r.status !== 'failed') return { ok: false, reason: 'Statut de réponse inconnu.' };
  const output = typeof r.output === 'string' ? r.output.slice(0, 32_000) : '';
  if (r.status === 'done' && !output) return { ok: false, reason: 'Réponse « done » sans sortie.' };
  return {
    ok: true,
    response: {
      status: r.status,
      adapter: request.adapter,
      modelId: request.modelId,
      output,
      elapsedMs: typeof r.elapsedMs === 'number' && Number.isFinite(r.elapsedMs)
        ? Math.max(0, r.elapsedMs) : undefined,
    },
  };
}

/**
 * Exécute via le pont seulement s'il s'est déclaré prêt pour
 * l'adaptateur ; sinon échec explicite, jamais de sortie fabriquée.
 */
export async function runNativeRuntime(
  bridge: CrewModelRuntimeBridge | null | undefined,
  probe: NativeRuntimeProbe,
  request: NativeRuntimeRequest,
): Promise<{ ok: true; response: NativeRuntimeResponse } | { ok: false; reason: string }> {
  if (!bridge?.run) return { ok: false, reason: 'Pont natif absent : exécution impossible, fallback intégré/cluster.' };
  if (probe.status !== 'ready' || !probe.adapters.includes(request.adapter)) {
    return { ok: false, reason: `Adaptateur ${request.adapter} non déclaré prêt par le pont : aucun modèle prétendu chargé.` };
  }
  if (!ALL_ADAPTERS.has(request.adapter)) return { ok: false, reason: 'Adaptateur inconnu.' };
  try {
    return validateNativeRuntimeResponse(await bridge.run(request), request);
  } catch (error) {
    return { ok: false, reason: `Pont natif en erreur : ${error instanceof Error ? error.message : String(error)}` };
  }
}
