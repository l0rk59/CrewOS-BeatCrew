// Manifest unique des modèles locaux (remplace les trois
// catalogues parallèles incohérents). Révisions épinglées, tailles
// exactes et sha256 (fichiers LFS) vérifiés via l'API Hugging Face
// aux révisions épinglées le 2026-12-17, licences vérifiées.
// Téléchargement automatique en arrière-plan à l'ouverture (demande
// de Lorenzo 2026-12-17), visible dans la bannière, pausable, jamais
// sur données mobiles détectées ; réglage « automatique » dans
// Réglages → Packs de contenu. Aucun poids n'est livré dans l'APK /
// l'installateur : seuls le runtime ONNX (WASM ~27 Mo, ligne
// explicite du budget bundle) et ce manifest sont embarqués ; les
// modèles vivent en OPFS après téléchargement automatique. Paliers
// (2026-12-17, Lorenzo a déjà fait tourner des modèles d'au moins
// 2 Go sur son Xiaomi 15T Pro 1 To) : embeddings e5-small/base/large,
// discussion Qwen2.5 0.5B/1.5B puis Qwen3.5-4B (classe du modèle ≥2 Go déjà tourné par Lorenzo sur son Xiaomi : « Qwen 3.5 -4B Q4_k_m », GGUF natif préparé ci-dessous, ONNX q4f16 branché). Le palier choisi
// dépend des capacités sondées (RAM exposée, WebGPU/shader-f16,
// threads) ; le quota OPFS estimé ne bloque jamais (estimation
// navigateur parfois fausse, distincte de l'espace libre réel) :
// si le stockage refuse vraiment, l'erreur OPFS est dite et le
// palier inférieur prend le relais. C'est ce qui
// réconcilie le budget « modèle embarqué ≤ 25 Mo » de
// local-intelligence.ts (poids LIVRÉS dans l'app : aucun) avec ces
// modèles TÉLÉCHARGÉS automatiquement (135 / 490 Mo sur le stockage de
// l'utilisateur, jamais dans le bundle).
export interface LocalModelFile {
  path: string;
  sizeBytes: number;
  url: string;
  /** sha256 du fichier (oid LFS Hugging Face), quand il est publié. */
  sha256?: string;
}
export interface LocalModel {
  id: string;
  /** Dépôt Hugging Face exact, passé à Transformers.js. */
  repoId: string;
  /** Tâche Transformers.js. */
  task: 'feature-extraction' | 'text-generation';
  /** dtype Transformers.js : q8 → onnx/model_quantized.onnx, q4f16 → onnx/model_q4f16.onnx. */
  dtype: 'q8' | 'q4f16';
  /** Device d'exécution : WASM CPU pour e5, WebGPU pour Qwen. */
  device: 'wasm' | 'webgpu';
  name: string;
  licence: string;
  revision: string;
  files: LocalModelFile[];
  totalBytes: number;
  requiresWebGpu: boolean;
  /** q4f16 exige l'extension WebGPU shader-f16. */
  requiresShaderF16: boolean;
  note: string;
  /** Palier dans sa tâche : 0 = base/repli, 1 = plus, 2 = max. */
  tier: 0 | 1 | 2;
  /** RAM exposée minimale (deviceMemory, Go) ; absente = pas d'exigence. */
  minRamGb?: number;
  /** true si la RAM doit être exposée (inconnue = palier écarté). */
  ramMustBeKnown?: boolean;
  minThreads?: number;
}

const HF = 'https://huggingface.co';
type FileTuple = [string, number, string?];

function files(repo: string, rev: string, list: FileTuple[]): LocalModelFile[] {
  return list.map(([path, sizeBytes, sha256]) => ({
    path, sizeBytes, url: `${HF}/${repo}/resolve/${rev}/${path}`,
    ...(sha256 ? { sha256 } : {}),
  }));
}

/** Fabrique compacte (budget bundle) : tâche/device/exigences dérivés. */
function lm(
  id: string, repoId: string, revision: string, tier: 0 | 1 | 2, embed: boolean,
  name: string, licence: string, list: FileTuple[], note: string,
  extra: Partial<LocalModel> = {},
): LocalModel {
  const modelFiles = files(repoId, revision, list);
  return {
    id, repoId, revision, tier, name, licence, note, ...extra,
    task: embed ? 'feature-extraction' : 'text-generation',
    dtype: embed ? 'q8' : 'q4f16',
    device: embed ? 'wasm' : 'webgpu',
    files: modelFiles,
    totalBytes: modelFiles.reduce((sum, f) => sum + f.sizeBytes, 0),
    requiresWebGpu: !embed,
    requiresShaderF16: !embed,
  };
}

const e5 = (config: number, tokConfig: number, special: number, tok: number,
  model: number, modelSha: string): FileTuple[] => [
  ['config.json', config], ['tokenizer.json', tok],
  ['tokenizer_config.json', tokConfig], ['special_tokens_map.json', special],
  ['onnx/model_quantized.onnx', model, modelSha],
];
const qwen = (config: number, model: number, modelSha: string): FileTuple[] => [
  ['config.json', config], ['generation_config.json', 242],
  ['tokenizer.json', 7_031_673], ['tokenizer_config.json', 7_849],
  ['special_tokens_map.json', 613], ['added_tokens.json', 605],
  ['onnx/model_q4f16.onnx', model, modelSha],
];
const Q35_DATA_SHA = 'fc1bb145d8839272a87c71e0cb4d34832a0d7bb4de06ab4fb74fea1aa6ddf7e5';

export const LOCAL_MODELS: LocalModel[] = [
  lm('e5-small', 'Xenova/multilingual-e5-small', '761b726dd34fb83930e26aab4e9ac3899aa1fa78', 0, true,
    'e5-small (q8) — base',
    'MIT',
    e5(658, 443, 167, 17_082_730,
      118_308_185, 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193'),
    'WASM, repli des paliers supérieurs.'),
  // intfloat/multilingual-e5-base MIT, ONNX Xenova vérifié API HF 2026-12-17.
  lm('e5-base', 'Xenova/multilingual-e5-base', '1ec9243030a27d1a115d5c340572074c125b58b2', 1, true,
    'e5-base (q8) — plus',
    'MIT',
    e5(686, 418, 280, 17_082_660,
      278_647_662, 'df7a9a29309e3ad491e1783adf8baee710262cc06079c7cbab63c630277fac94'),
    'Auto si ≥ 4 threads.',
    { minThreads: 4 }),
  lm('e5-large', 'Xenova/multilingual-e5-large', '00fc3aeb3dbb95842de2ac1961d33c6319acf57b', 2, true,
    'e5-large (q8) — max',
    'MIT',
    e5(792, 418, 280, 17_082_660,
      561_768_762, '0a8d65db9a36f810ba5da15249f13145fcdc7890e6656f1fd38cd8b7c4db1fca'),
    'RAM ≥ 4 Go, ≥ 8 threads.',
    { minRamGb: 4, ramMustBeKnown: true, minThreads: 8 }),
  lm('qwen25-05b', 'onnx-community/Qwen2.5-0.5B-Instruct', '22942cb7d7ba4cc81bb4673549ca4d4614469b5e', 0, false,
    'Qwen2.5 0.5B (q4f16) — base',
    'Apache-2.0',
    qwen(678, 483_003_582, 'b11c1dd99efd57e6c6e5bc4443a019931a5fbd5dd500d48644d8225f5ce0b2cb'),
    'Repli, WebGPU + shader-f16.'),
  // Base Qwen/Qwen2.5-1.5B-Instruct Apache-2.0. Le 3B est sous
  // licence Qwen « other » sans dépôt onnx-community : écarté.
  lm('qwen25-15b', 'onnx-community/Qwen2.5-1.5B-Instruct', 'd54957e3af1be04546436e874a60fe386041b244', 1, false,
    'Qwen2.5 1.5B (q4f16) — plus',
    'Apache-2.0',
    qwen(809, 1_221_878_940, '19dec9f63488016185ba997d5e4492b5ac5b4f7ef1abb45243a91de958838dcd'),
    'WebGPU + shader-f16, RAM ≥ 4 Go/inconnue.',
    { minRamGb: 4, minThreads: 4 }),
  // Base officielle Qwen/Qwen3.5-4B Apache-2.0. Transformers.js
  // 4.3.2 connaît qwen3_5 : text-generation charge ForCausalLM en
  // text-only (embed_tokens + decoder, pas la vision), données
  // externes q4f16 déclarées dans son config. Même classe 4B que
  // le GGUF Q4_K_M de Lorenzo, en format navigateur WebGPU.
  lm('qwen35-4b', 'onnx-community/Qwen3.5-4B-ONNX', '23ac3352f288351eddcdf141b32f4f66587f7e2d', 2, false,
    'Qwen3.5-4B (q4f16 WebGPU) — max',
    'Apache-2.0',
    [['config.json', 3_198], ['generation_config.json', 248], ['chat_template.jinja', 7_756],
      ['tokenizer_config.json', 10_070],
      ['tokenizer.json', 19_226_111],
      ['onnx/embed_tokens_q4f16.onnx', 1_064],
      ['onnx/embed_tokens_q4f16.onnx_data', 367_513_600, Q35_DATA_SHA],
      ['onnx/decoder_model_merged_q4f16.onnx', 1_421_099],
      ['onnx/decoder_model_merged_q4f16.onnx_data', 2_067_208_192, '846fad79745d84482f8baba2d5db2d907ce42704c1b0323a3467a52288c4165b'],
      ['onnx/decoder_model_merged_q4f16.onnx_data_1', 367_513_600, Q35_DATA_SHA]],
    'RAM ≥ 8 Go, ≥ 6 threads, WebGPU.',
    { minRamGb: 8, ramMustBeKnown: true, minThreads: 6 }),
];

/**
 * Palier natif Android PRÉPARÉ, pas actif tant que la bibliothèque
 * llama.cpp n'est pas compilée dans l'APK et sondée par le pont
 * Capacitor (voir android/.../NativeLlmPlugin.java et
 * docs/MODELES-LOCAUX.md) : artefact exact du modèle de Lorenzo,
 * ggml-org/Qwen3.5-4B-GGUF Q4_K_M @8d43d97, Apache-2.0, vérifié
 * via l'API HF le 2026-12-17. Stockage app-private Android,
 * téléchargement reprenable par le pont natif, jamais OPFS.
 */
export const NATIVE_LLM_MODEL = {
  id: 'qwen35-4b-gguf',
  repoId: 'ggml-org/Qwen3.5-4B-GGUF',
  revision: '8d43d974efc48399cb58957ad49c8b26bf5a109c',
  fileName: 'Qwen3.5-4B-Q4_K_M.gguf',
  sizeBytes: 3_032_091_584,
  sha256: '217002fa8008ef4fc6d548353a3aebef055a96e6ff8e0e2c0953ef8254a89c14',
  licence: 'Apache-2.0',
  name: 'Qwen3.5-4B Q4_K_M natif',
} as const;

export function localModelById(id: string): LocalModel | undefined {
  return LOCAL_MODELS.find((m) => m.id === id);
}

export interface LocalAiCaps {
  /** true seulement si requestAdapter ET requestDevice réussissent. */
  webGpu: boolean;
  /** Extension shader-f16 présente sur l'adapter (requise par q4f16). */
  shaderF16: boolean;
  wasm: boolean;
  opfs: boolean;
  /** Quota OPFS estimé par le navigateur (≠ espace libre réel du
   *  téléphone, parfois très sous-estimé) : informatif, jamais bloquant. */
  storageQuota: number | null;
  hardwareConcurrency: number;
  /** RAM exposée en Go (deviceMemory, plafonnée ~8 par Chrome) ou null si non exposée. */
  deviceMemoryGb: number | null;
}

interface GpuLike {
  requestAdapter: () => Promise<{
    features?: { has: (name: string) => boolean };
    requestDevice: () => Promise<{ destroy?: () => void }>;
  } | null>;
}

/** Sonde réelle des capacités de l'appareil (jamais supposées). */
export async function probeLocalAi(): Promise<LocalAiCaps> {
  let webGpu = false;
  let shaderF16 = false;
  try {
    const gpu = (navigator as unknown as { gpu?: GpuLike }).gpu;
    const adapter = gpu ? await gpu.requestAdapter() : null;
    if (adapter) {
      shaderF16 = adapter.features?.has('shader-f16') === true;
      // Un adapter sans device utilisable (WebView bridée, pilote
      // absent) ne doit pas faire semblant : on demande un vrai
      // device, puis on le détruit aussitôt (sonde, pas session).
      const device = await adapter.requestDevice();
      webGpu = true;
      device.destroy?.();
    }
  } catch {
    webGpu = false;
    shaderF16 = false;
  }
  let opfs: boolean;
  try {
    opfs = typeof navigator.storage?.getDirectory === 'function';
    if (opfs) await navigator.storage.getDirectory();
  } catch {
    opfs = false;
  }
  let storageQuota: number | null = null;
  try {
    const est = await navigator.storage?.estimate?.();
    storageQuota = typeof est?.quota === 'number' ? est.quota : null;
  } catch { /* estimation indisponible : on avance sans elle */ }
  const ram = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
  return {
    webGpu,
    shaderF16,
    wasm: typeof WebAssembly === 'object',
    opfs,
    storageQuota,
    hardwareConcurrency: navigator.hardwareConcurrency ?? 0,
    deviceMemoryGb: typeof ram === 'number' && ram > 0 ? ram : null,
  };
}

/** Raison honnête si le modèle ne peut pas tourner ici, sinon null. */
export function localModelBlockReason(model: LocalModel, caps: LocalAiCaps): string | null {
  if (!caps.opfs) {
    return 'OPFS indisponible ici (Electron file:// ou WebView ancienne) : modèle non gardable proprement, aucun faux « prêt ».';
  }
  if (!caps.wasm) return 'WebAssembly indisponible ici : runtime ONNX impossible.';
  if (model.requiresWebGpu && !caps.webGpu) {
    return 'WebGPU ne répond pas ici : ce modèle ne tournera pas, pas de téléchargement inutile.';
  }
  if (model.requiresShaderF16 && !caps.shaderF16) {
    return 'WebGPU sans shader-f16 : q4f16 impossible ici, pas de téléchargement inutile.';
  }
  return null;
}

/**
 * Éligibilité d'un palier sur cet appareil (capacités sondées).
 * Le quota OPFS estimé n'entre JAMAIS dans la décision : il peut
 * annoncer quelques centaines de Mo sur un téléphone de 1 To.
 * Seul un vrai refus OPFS au téléchargement/inférence compte, et
 * il déclenche le repli, pas un faux « prêt ».
 */
export function localModelTierBlockReason(model: LocalModel, caps: LocalAiCaps): string | null {
  const base = localModelBlockReason(model, caps);
  if (base) return base;
  const out = (why: string) => `${model.name} écarté ici : ${why}. Repli inférieur.`;
  if (model.minThreads && caps.hardwareConcurrency > 0 && caps.hardwareConcurrency < model.minThreads) {
    return out(`${caps.hardwareConcurrency} threads, ${model.minThreads} visés`);
  }
  if (model.minRamGb) {
    if (caps.deviceMemoryGb === null && model.ramMustBeKnown) {
      return out(`RAM non exposée, ${model.minRamGb} Go visés invérifiables`);
    }
    if (caps.deviceMemoryGb !== null && caps.deviceMemoryGb < model.minRamGb) {
      return out(`RAM exposée ${caps.deviceMemoryGb} Go, ${model.minRamGb} Go visés`);
    }
  }
  return null;
}

/**
 * Candidats d'une tâche, du palier le plus haut éligible et prêt
 * au palier base : c'est l'ordre d'essai/repli du runtime.
 * `demotedIds` = paliers mis en pause après échec/lenteur réel
 * sur cet appareil (jamais le palier base : il reste le repli).
 */
function eligibleTiers(task: LocalModel['task'], caps: LocalAiCaps, demotedIds: ReadonlySet<string>): LocalModel[] {
  return LOCAL_MODELS
    .filter((m) => m.task === task && localModelTierBlockReason(m, caps) === null
      && (m.tier === 0 || !demotedIds.has(m.id)))
    .sort((a, b) => b.tier - a.tier);
}

export function orderedLocalCandidates(
  task: LocalModel['task'],
  caps: LocalAiCaps,
  readyIds: ReadonlySet<string>,
  demotedIds: ReadonlySet<string> = new Set(),
): LocalModel[] {
  return eligibleTiers(task, caps, demotedIds).filter((m) => readyIds.has(m.id));
}
