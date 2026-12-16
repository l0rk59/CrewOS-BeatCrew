// Manifest unique des modèles locaux embarqués (remplace les trois
// catalogues parallèles incohérents). Révisions épinglées, tailles
// réelles, licences vérifiées. Aucun téléchargement silencieux :
// taille + licence affichées = consentement en 1 tap.
export interface LocalModelFile {
  path: string;
  sizeBytes: number;
  url: string;
}
export interface LocalModel {
  id: string;
  name: string;
  role: string;
  licence: string;
  revision: string;
  files: LocalModelFile[];
  totalBytes: number;
  requiresWebGpu: boolean;
  note: string;
}

const HF = 'https://huggingface.co';

export const LOCAL_MODELS: LocalModel[] = [
  {
    id: 'e5-small',
    name: 'Embeddings multilingues e5-small (q8)',
    role: 'Comprendre le sens : recherche projets/samples, goût, mémoire des agents — en français, hors ligne.',
    licence: 'MIT',
    revision: '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
    files: [
      {
        path: 'onnx/model_quantized.onnx',
        sizeBytes: 118_308_185,
        url: `${HF}/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78/onnx/model_quantized.onnx`,
      },
      {
        path: 'tokenizer.json',
        sizeBytes: 17_082_730,
        url: `${HF}/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78/tokenizer.json`,
      },
    ],
    totalBytes: 135_390_915,
    requiresWebGpu: false,
    note: 'Préfixes query:/passage: obligatoires (gérés par l’app). Tourne en WASM mono-thread dans un worker.',
  },
  {
    id: 'qwen25-05b',
    name: 'Petit LLM Qwen2.5 0.5B Instruct (q4f16)',
    role: 'Renfort texte borné : reformuler un brief en JSON, critique courte. Jamais les notes : le producteur déterministe reste maître.',
    licence: 'Apache-2.0',
    revision: '22942cb7d7ba4cc81bb4673549ca4d4614469b5e',
    files: [
      {
        path: 'onnx/model_q4f16.onnx',
        sizeBytes: 483_003_582,
        url: `${HF}/onnx-community/Qwen2.5-0.5B-Instruct/resolve/22942cb7d7ba4cc81bb4673549ca4d4614469b5e/onnx/model_q4f16.onnx`,
      },
      {
        path: 'tokenizer.json',
        sizeBytes: 7_031_673,
        url: `${HF}/onnx-community/Qwen2.5-0.5B-Instruct/resolve/22942cb7d7ba4cc81bb4673549ca4d4614469b5e/tokenizer.json`,
      },
    ],
    totalBytes: 490_035_255,
    requiresWebGpu: true,
    note: 'Seulement si WebGPU répond sur l’appareil ; sinon la raison est affichée, pas un bouton mort.',
  },
];

/** Sonde réelle des capacités de l'appareil (jamais supposées). */
export async function probeLocalAi(): Promise<{
  webGpu: boolean;
  wasm: boolean;
  opfs: boolean;
  storageQuota: number | null;
  hardwareConcurrency: number;
}> {
  let webGpu = false;
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
    if (gpu) webGpu = !!(await gpu.requestAdapter());
  } catch {
    webGpu = false;
  }
  let opfs = false;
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
  } catch {
    storageQuota = null;
  }
  return {
    webGpu,
    wasm: typeof WebAssembly === 'object',
    opfs,
    storageQuota,
    hardwareConcurrency: navigator.hardwareConcurrency ?? 0,
  };
}
