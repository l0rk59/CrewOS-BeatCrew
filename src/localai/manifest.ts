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
// modèles vivent en OPFS après téléchargement automatique. C'est ce qui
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
  role: string;
  licence: string;
  revision: string;
  files: LocalModelFile[];
  totalBytes: number;
  requiresWebGpu: boolean;
  /** q4f16 exige l'extension WebGPU shader-f16. */
  requiresShaderF16: boolean;
  note: string;
}

const HF = 'https://huggingface.co';

function file(repoId: string, revision: string, path: string, sizeBytes: number, sha256?: string): LocalModelFile {
  return {
    path,
    sizeBytes,
    url: `${HF}/${repoId}/resolve/${revision}/${path}`,
    ...(sha256 ? { sha256 } : {}),
  };
}

const E5_REPO = 'Xenova/multilingual-e5-small';
const E5_REV = '761b726dd34fb83930e26aab4e9ac3899aa1fa78';
const QWEN_REPO = 'onnx-community/Qwen2.5-0.5B-Instruct';
const QWEN_REV = '22942cb7d7ba4cc81bb4673549ca4d4614469b5e';

export const LOCAL_MODELS: LocalModel[] = [
  {
    id: 'e5-small',
    repoId: E5_REPO,
    task: 'feature-extraction',
    dtype: 'q8',
    device: 'wasm',
    name: 'Embeddings multilingues e5-small (q8)',
    role: 'Comprendre le sens : recherche projets/samples, goût, mémoire des agents — en français, hors ligne.',
    licence: 'MIT',
    revision: E5_REV,
    files: [
      file(E5_REPO, E5_REV, 'config.json', 658),
      file(E5_REPO, E5_REV, 'tokenizer.json', 17_082_730, '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39'),
      file(E5_REPO, E5_REV, 'tokenizer_config.json', 443),
      file(E5_REPO, E5_REV, 'special_tokens_map.json', 167),
      file(E5_REPO, E5_REV, 'onnx/model_quantized.onnx', 118_308_185, 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193'),
    ],
    totalBytes: 135_392_183,
    requiresWebGpu: false,
    requiresShaderF16: false,
    note: 'Préfixes query:/passage: obligatoires (gérés par l’app). Tourne en WASM mono-thread dans un worker.',
  },
  {
    id: 'qwen25-05b',
    repoId: QWEN_REPO,
    task: 'text-generation',
    dtype: 'q4f16',
    device: 'webgpu',
    name: 'Petit LLM Qwen2.5 0.5B Instruct (q4f16)',
    role: 'Renfort texte borné : reformuler un brief en JSON, critique courte. Jamais les notes : le producteur déterministe reste maître.',
    licence: 'Apache-2.0',
    revision: QWEN_REV,
    files: [
      file(QWEN_REPO, QWEN_REV, 'config.json', 678),
      file(QWEN_REPO, QWEN_REV, 'generation_config.json', 242),
      file(QWEN_REPO, QWEN_REV, 'tokenizer.json', 7_031_673),
      file(QWEN_REPO, QWEN_REV, 'tokenizer_config.json', 7_849),
      file(QWEN_REPO, QWEN_REV, 'special_tokens_map.json', 613),
      file(QWEN_REPO, QWEN_REV, 'added_tokens.json', 605),
      file(QWEN_REPO, QWEN_REV, 'onnx/model_q4f16.onnx', 483_003_582, 'b11c1dd99efd57e6c6e5bc4443a019931a5fbd5dd500d48644d8225f5ce0b2cb'),
    ],
    totalBytes: 490_045_242,
    requiresWebGpu: true,
    requiresShaderF16: true,
    note: 'Seulement si WebGPU + shader-f16 répondent sur l’appareil ; sinon la raison est affichée, pas un bouton mort.',
  },
];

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
  storageQuota: number | null;
  hardwareConcurrency: number;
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
  let storageQuota: number | null;
  try {
    const est = await navigator.storage?.estimate?.();
    storageQuota = typeof est?.quota === 'number' ? est.quota : null;
  } catch {
    storageQuota = null;
  }
  return {
    webGpu,
    shaderF16,
    wasm: typeof WebAssembly === 'object',
    opfs,
    storageQuota,
    hardwareConcurrency: navigator.hardwareConcurrency ?? 0,
  };
}

/** Raison honnête si le modèle ne peut pas tourner ici, sinon null. */
export function localModelBlockReason(model: LocalModel, caps: LocalAiCaps): string | null {
  if (!caps.opfs) {
    return 'Stockage OPFS indisponible ici (Electron file:// ou WebView trop ancienne) : le modèle ne peut pas être gardé proprement sur cet appareil. Aucun faux « prêt » affiché.';
  }
  if (!caps.wasm) return 'WebAssembly indisponible sur cet appareil : le runtime ONNX ne peut pas démarrer.';
  if (model.requiresWebGpu && !caps.webGpu) {
    return 'WebGPU ne répond pas sur cet appareil (adapter/device refusés) : ce modèle ne tournera pas ici, pas de téléchargement inutile.';
  }
  if (model.requiresShaderF16 && !caps.shaderF16) {
    return 'WebGPU répond mais sans shader-f16 : le format q4f16 de ce modèle ne tournera pas ici, pas de téléchargement inutile.';
  }
  return null;
}
