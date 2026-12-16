// CrewModel Runtime côté BeatCrew : faire tourner des modèles dans
// l'écosystème, sur PC ou téléphone, sans application externe obligatoire.
// Catalogue GGUF/ONNX/LiteRT/ExecuTorch, adaptateurs llama.cpp / ONNX /
// WebGPU / WASM / CPU / pont natif Android-Electron, benchmark, cache et
// choix de modèle selon l'appareil. Les gros runtimes natifs passent par
// un pont natif à valider sur Xiaomi/PC réels ; le socle intégré léger
// reste toujours disponible hors ligne.

export type ModelFormat = 'gguf' | 'onnx' | 'litert' | 'executorch' | 'mlp-json' | 'symbolic';
export type RuntimeAdapterId =
  | 'integrated-symbolic' | 'wasm-cpu' | 'webgpu' | 'onnx-web'
  | 'llama-cpp-native' | 'onnx-native' | 'litert-android' | 'executorch-android';

export interface CrewModel {
  id: string;
  label: string;
  task: 'language' | 'music-symbolic' | 'audio-generation' | 'embeddings' | 'neural-dsp' | 'stems';
  format: ModelFormat;
  sizeMb: number;
  ramMb: number;
  quantization?: string;
  license: string;
  commercialUse: 'allowed' | 'verify' | 'blocked';
  quality: number; // 0..100 relatif à la tâche
  source: string;
  sha256?: string;
}

export const CREW_MODEL_CATALOG: CrewModel[] = [
  {
    id: 'the-brain-symbolic-v3', label: 'THE Brain symbolique intégré v3', task: 'music-symbolic',
    format: 'symbolic', sizeMb: 2, ramMb: 64, license: 'CrewOS/BeatCrew local',
    commercialUse: 'allowed', quality: 78, source: 'embarqué',
  },
  {
    id: 'crew-embeddings-hash-64', label: 'Embeddings hashing 64d + TF-IDF', task: 'embeddings',
    format: 'symbolic', sizeMb: 1, ramMb: 32, license: 'CrewOS/BeatCrew local',
    commercialUse: 'allowed', quality: 66, source: 'embarqué',
  },
  {
    id: 'crew-neural-dsp-mlp', label: 'Neural DSP MLP saturation/ampli', task: 'neural-dsp',
    format: 'mlp-json', sizeMb: 0.05, ramMb: 8, license: 'CrewOS/BeatCrew local',
    commercialUse: 'allowed', quality: 70, source: 'embarqué',
  },
  {
    id: 'qwen-small-gguf-q4', label: 'Petit LLM GGUF Q4 (classe 1.5-3B)', task: 'language',
    format: 'gguf', sizeMb: 1100, ramMb: 2200, quantization: 'Q4_K_M',
    license: 'Vérifier la licence exacte du modèle choisi avant téléchargement',
    commercialUse: 'verify', quality: 82, source: 'téléchargement opt-in, hash vérifié',
  },
  {
    id: 'llama-small-gguf-q4', label: 'Petit LLM GGUF Q4 (classe 3B)', task: 'language',
    format: 'gguf', sizeMb: 2000, ramMb: 3200, quantization: 'Q4_K_M',
    license: 'Licence communautaire du fournisseur : vérifier limites et attribution',
    commercialUse: 'verify', quality: 85, source: 'téléchargement opt-in, hash vérifié',
  },
  {
    id: 'onnx-embeddings-small', label: 'Embeddings ONNX multilingues petits', task: 'embeddings',
    format: 'onnx', sizeMb: 120, ramMb: 350, quantization: 'int8',
    license: 'Vérifier la licence exacte du modèle choisi',
    commercialUse: 'verify', quality: 84, source: 'téléchargement opt-in, hash vérifié',
  },
  {
    id: 'litert-audio-classifier', label: 'Classifieur audio LiteRT (tags/genre)', task: 'embeddings',
    format: 'litert', sizeMb: 45, ramMb: 180, quantization: 'int8',
    license: 'Vérifier la licence exacte du modèle choisi',
    commercialUse: 'verify', quality: 80, source: 'téléchargement opt-in, hash vérifié',
  },
  {
    id: 'executorch-small-llm', label: 'Petit LLM ExecuTorch Android', task: 'language',
    format: 'executorch', sizeMb: 900, ramMb: 1800, quantization: 'int4/int8',
    license: 'Vérifier la licence exacte du modèle choisi',
    commercialUse: 'verify', quality: 80, source: 'téléchargement opt-in, hash vérifié',
  },
  {
    id: 'ace-step-local', label: 'ACE-Step local/cluster (audio)', task: 'audio-generation',
    format: 'onnx', sizeMb: 3500, ramMb: 6000,
    license: 'Vérifier licence modèle/poids ACE-Step au moment de l’installation',
    commercialUse: 'verify', quality: 90, source: 'opt-in lourd : cluster ou endpoint personnel recommandé',
  },
  {
    id: 'musicgen-small', label: 'MusicGen small (non commercial)', task: 'audio-generation',
    format: 'onnx', sizeMb: 1200, ramMb: 3000,
    license: 'Poids CC-BY-NC : non commercial',
    commercialUse: 'blocked', quality: 84, source: 'expérimentation non commerciale seulement',
  },
  {
    id: 'stems-onnx-light', label: 'Séparation stems ONNX légère', task: 'stems',
    format: 'onnx', sizeMb: 180, ramMb: 700, quantization: 'fp16/int8',
    license: 'Vérifier la licence exacte du modèle choisi',
    commercialUse: 'verify', quality: 76, source: 'téléchargement opt-in, hash vérifié',
  },
];

export interface DeviceCapabilities {
  platform: 'windows' | 'android' | 'web' | 'unknown';
  ramMb: number;
  storageFreeGb: number;
  cpuCores: number;
  webgpu: boolean;
  wasmSimd: boolean;
  nativeBridge: boolean; // Electron/Android plugin llama.cpp/ONNX/LiteRT, seulement si sondé prêt
  /** Moteur ONNX Runtime Web réellement embarqué/initialisé (WASM seul ne suffit pas). */
  onnxWebEngineReady?: boolean;
  /** Moteur WASM d'inférence réellement embarqué/initialisé. */
  wasmEngineReady?: boolean;
  batteryLevel: number | null;
  charging: boolean | null;
  thermal: 'cool' | 'warm' | 'hot' | 'unknown';
}

export const RUNTIME_ADAPTERS: Array<{
  id: RuntimeAdapterId; label: string; formats: ModelFormat[]; requires: string; note: string;
}> = [
  { id: 'integrated-symbolic', label: 'Intégré symbolique THE Brain', formats: ['symbolic', 'mlp-json'], requires: 'rien', note: 'Toujours disponible, hors ligne, PC faible OK.' },
  { id: 'wasm-cpu', label: 'WASM CPU (dans l’app)', formats: ['onnx', 'mlp-json'], requires: 'WebAssembly', note: 'Petits modèles, tranches coopératives bornées.' },
  { id: 'webgpu', label: 'WebGPU (dans l’app)', formats: ['onnx'], requires: 'GPU + navigateur/Electron compatible', note: 'Accélère ONNX quand disponible, fallback CPU.' },
  { id: 'onnx-web', label: 'ONNX Runtime Web', formats: ['onnx'], requires: 'WASM ou WebGPU', note: 'Embeddings/classifieurs/stems légers.' },
  { id: 'llama-cpp-native', label: 'llama.cpp via pont natif CrewOS', formats: ['gguf'], requires: 'Plugin natif Electron/Android CrewModel', note: 'GGUF quantifiés sur PC/Xiaomi, sans app externe ; à valider sur appareils.' },
  { id: 'onnx-native', label: 'ONNX Runtime natif via pont CrewOS', formats: ['onnx'], requires: 'Plugin natif Electron/Android CrewModel', note: 'NNAPI/DirectML/CPU selon appareil.' },
  { id: 'litert-android', label: 'LiteRT Android', formats: ['litert'], requires: 'Plugin Android CrewModel', note: 'Délégués GPU/NPU Android quand disponibles.' },
  { id: 'executorch-android', label: 'ExecuTorch Android', formats: ['executorch'], requires: 'Plugin Android CrewModel', note: 'Petits LLM/audio sur téléphone.' },
];

/**
 * Adaptateurs pouvant réellement charger un modèle maintenant. Détecter
 * WASM/WebGPU est une capacité, pas un moteur : wasm-cpu/webgpu/onnx-web
 * ne sont listés que si un moteur embarqué est déclaré initialisé, et les
 * adaptateurs natifs que si le pont a été sondé prêt (nativeBridge).
 * Voir native-runtime.ts pour les états détaillés affichés à l'utilisateur.
 */
export function availableAdapters(device: DeviceCapabilities): RuntimeAdapterId[] {
  const out: RuntimeAdapterId[] = ['integrated-symbolic'];
  if (device.wasmEngineReady) out.push('wasm-cpu');
  if (device.onnxWebEngineReady) out.push('onnx-web');
  if (device.onnxWebEngineReady && device.webgpu) out.push('webgpu');
  if (device.nativeBridge) out.push('llama-cpp-native', 'onnx-native');
  if (device.nativeBridge && device.platform === 'android') out.push('litert-android', 'executorch-android');
  return out;
}

export interface ModelChoice {
  model: CrewModel;
  adapter: RuntimeAdapterId;
  score: number;
  reasons: string[];
  warnings: string[];
}

export function chooseModel(input: {
  task: CrewModel['task'];
  device: DeviceCapabilities;
  commercialRelease?: boolean;
  maxSizeMb?: number;
  installedIds?: string[];
}): ModelChoice | null {
  const adapters = availableAdapters(input.device);
  const candidates = CREW_MODEL_CATALOG.filter((model) => model.task === input.task)
    .filter((model) => !(input.commercialRelease && model.commercialUse === 'blocked'))
    .filter((model) => model.ramMb <= Math.max(256, input.device.ramMb * 0.65))
    .filter((model) => model.sizeMb <= (input.maxSizeMb ?? Number.POSITIVE_INFINITY))
    .filter((model) => model.sizeMb / 1024 <= Math.max(0.2, input.device.storageFreeGb - 8));
  const scored = candidates.map((model) => {
    const adapter = RUNTIME_ADAPTERS.find((a) => adapters.includes(a.id) && a.formats.includes(model.format));
    if (!adapter) return null;
    let score = model.quality;
    const reasons = [`Qualité relative ${model.quality}/100`, `Adaptateur ${adapter.label}`];
    const warnings: string[] = [];
    if (input.installedIds?.includes(model.id)) { score += 8; reasons.push('Déjà en cache local.'); }
    if (model.format === 'symbolic' || model.format === 'mlp-json') { score += 6; reasons.push('Aucun téléchargement, hors ligne.'); }
    if (model.ramMb > input.device.ramMb * 0.45) { score -= 12; warnings.push('RAM élevée pour cet appareil : cluster recommandé.'); }
    if (input.device.batteryLevel !== null && input.device.batteryLevel < 0.25 && !input.device.charging && model.ramMb > 500) {
      score -= 20; warnings.push('Batterie faible non branchée : différer ou brancher.');
    }
    if (input.device.thermal === 'hot' && model.ramMb > 500) { score -= 18; warnings.push('Appareil chaud : réduire ou répartir en cluster.'); }
    if (model.commercialUse === 'verify') warnings.push(model.license);
    score -= Math.min(15, model.sizeMb / 500);
    return { model, adapter: adapter.id, score: Math.round(score), reasons, warnings };
  }).filter((v): v is ModelChoice => v !== null)
    .sort((a, b) => b.score - a.score);
  return scored[0] ?? null;
}

/** Benchmark CPU réel et borné (matmul + hashing), pour comparer appareils. */
export function benchmarkDevice(iterations = 240): {
  iterations: number; elapsedMs: number; opsPerSecond: number; tier: 'leger' | 'moyen' | 'fort';
  recommendation: string;
} {
  const n = Math.max(20, Math.min(2000, Math.round(iterations)));
  const size = 24;
  const a = new Float32Array(size * size).map((_, i) => Math.sin(i) * 0.1);
  const b = new Float32Array(size * size).map((_, i) => Math.cos(i) * 0.1);
  const c = new Float32Array(size * size);
  const start = performance.now();
  for (let iter = 0; iter < n; iter++) {
    for (let i = 0; i < size; i++) {
      for (let k = 0; k < size; k++) {
        const aik = a[i * size + k];
        for (let j = 0; j < size; j++) c[i * size + j] += aik * b[k * size + j];
      }
    }
  }
  const elapsedMs = Math.max(0.1, performance.now() - start);
  const ops = n * size * size * size * 2;
  const opsPerSecond = Math.round(ops / (elapsedMs / 1000));
  const tier = opsPerSecond > 900_000_000 ? 'fort' : opsPerSecond > 250_000_000 ? 'moyen' : 'leger';
  return {
    iterations: n,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    opsPerSecond,
    tier,
    recommendation: tier === 'fort'
      ? 'Peut héberger un petit GGUF/ONNX local ou être nœud cluster principal.'
      : tier === 'moyen'
        ? 'Petits modèles quantifiés + cluster pour l’audio lourd.'
        : 'Socle intégré + cluster/cloud gratuit pour les modèles lourds.',
  };
}

export interface ModelCacheEntry {
  modelId: string;
  sizeMb: number;
  lastUsedAt: string;
  pinned: boolean;
}

export function planModelCache(input: {
  entries: ModelCacheEntry[];
  budgetMb: number;
  wanted: CrewModel;
}): { keep: string[]; evict: string[]; fits: boolean; usedMb: number; reason: string } {
  const sorted = [...input.entries].sort((a, b) =>
    Number(b.pinned) - Number(a.pinned) || Date.parse(b.lastUsedAt) - Date.parse(a.lastUsedAt));
  const keep: string[] = [];
  const evict: string[] = [];
  let usedMb = input.wanted.sizeMb;
  for (const entry of sorted) {
    if (entry.modelId === input.wanted.id) continue;
    if (entry.pinned || usedMb + entry.sizeMb <= input.budgetMb) {
      keep.push(entry.modelId);
      usedMb += entry.sizeMb;
    } else {
      evict.push(entry.modelId);
    }
  }
  const fits = input.wanted.sizeMb <= input.budgetMb;
  return {
    keep, evict, fits, usedMb: Math.round(usedMb),
    reason: fits
      ? `Cache modèles ${Math.round(usedMb)}/${input.budgetMb} Mo ; éviction LRU des non épinglés si besoin.`
      : `Modèle ${input.wanted.sizeMb} Mo supérieur au budget cache ${input.budgetMb} Mo : augmenter le budget (1 To Xiaomi) ou choisir plus petit.`,
  };
}

export interface NativeRuntimeRequest {
  kind: 'crewmodel-runtime';
  version: 1;
  adapter: RuntimeAdapterId;
  modelId: string;
  task: CrewModel['task'];
  prompt: string;
  maxTokens?: number;
  temperature?: number;
  timeoutMs: number;
}

/** Requête vers le pont natif (Electron/Android) ; aucun secret, bornée. */
export function nativeRuntimeRequest(input: Omit<NativeRuntimeRequest, 'kind' | 'version' | 'timeoutMs'> & { timeoutMs?: number }): NativeRuntimeRequest {
  return {
    kind: 'crewmodel-runtime', version: 1,
    adapter: input.adapter,
    modelId: input.modelId.slice(0, 120),
    task: input.task,
    prompt: input.prompt.slice(0, 8000),
    maxTokens: Math.max(16, Math.min(4096, input.maxTokens ?? 512)),
    temperature: Math.max(0, Math.min(1.5, input.temperature ?? 0.7)),
    timeoutMs: Math.max(1000, Math.min(300000, input.timeoutMs ?? 120000)),
  };
}

export function detectWebCapabilities(): Pick<DeviceCapabilities, 'webgpu' | 'wasmSimd' | 'cpuCores'> {
  const nav = typeof navigator !== 'undefined' ? navigator as Navigator & { gpu?: unknown } : undefined;
  let wasmSimd: boolean;
  try {
    // Module SIMD minimal : v128.const + drop.
    wasmSimd = typeof WebAssembly !== 'undefined'
      && WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 9, 1, 7, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 26, 11]));
  } catch {
    wasmSimd = false;
  }
  return {
    webgpu: Boolean(nav?.gpu),
    wasmSimd,
    cpuCores: nav?.hardwareConcurrency ?? 4,
  };
}
