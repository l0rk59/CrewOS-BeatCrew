/**
 * Local Intelligence Max — intelligence locale spécialisée CrewOS.
 *
 * Options avancées externes désactivées par défaut. Le moteur par défaut est
 * intégré et léger (voir integratedIntel.ts), sans Hugging Face/Ollama requis.
 * Objectif honnête : ne pas prétendre battre les modèles cloud frontière en
 * général, mais viser une supériorité mesurée sur les tâches personnelles et
 * musicales de Lorenzo grâce à la mémoire, au goût, aux outils déterministes,
 * au RAG local, à l'ensemble multi-modèles et à la distillation des succès.
 */
import { explainMemory } from './connectivity';
import type { WorkspaceState } from './types';

export type IntelTask = 'raisonnement' | 'code' | 'embeddings' | 'audio' | 'vision' | 'transcription' | 'musique' | 'agents';
export type RuntimeKind = 'Ollama' | 'LM Studio' | 'llama.cpp' | 'ONNX Runtime' | 'WebGPU' | 'règles locales';

export interface HardwareProfile {
  ramGb: number | null;
  cpuThreads: number | null;
  gpu: string | null;
  npu: string | null;
  batteryLevel: number | null;
  charging: boolean | null;
  thermal: 'froid' | 'normal' | 'chaud' | 'inconnu';
  platform: string;
  limits: string[];
}

export async function detectHardware(): Promise<HardwareProfile> {
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    gpu?: { requestAdapter: () => Promise<{ info?: { vendor?: string; architecture?: string; device?: string; description?: string } } | null> };
    getBattery?: () => Promise<{ level: number; charging: boolean }>;
  };
  let gpu: string | null = null;
  try {
    const adapter = await nav.gpu?.requestAdapter();
    const info = adapter?.info;
    gpu = info ? [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' ') || 'WebGPU disponible' : null;
  } catch { /* WebGPU indisponible : gpu reste null */ }
  let batteryLevel: number | null = null;
  let charging: boolean | null = null;
  try {
    const battery = await nav.getBattery?.();
    if (battery) { batteryLevel = battery.level; charging = battery.charging; }
  } catch { /* API batterie indisponible */ }
  return {
    ramGb: nav.deviceMemory ?? null,
    cpuThreads: nav.hardwareConcurrency ?? null,
    gpu,
    npu: null,
    batteryLevel,
    charging,
    thermal: 'inconnu',
    platform: navigator.userAgent,
    limits: [
      'RAM navigateur approximative ou absente selon plateforme',
      'NPU non exposé de façon fiable au web/Electron/Capacitor sans plugin natif',
      'thermique réelle à valider sur Xiaomi/PC',
    ],
  };
}

export interface LocalModel {
  id: string;
  name: string;
  tasks: IntelTask[];
  runtime: RuntimeKind[];
  sizeGb: number;
  quantization: string;
  minRamGb: number;
  contextTokens?: number;
  licence: string;
  strengths: string[];
  caution: string;
}

/** Catalogue curé d'exemples ouverts ; licence/taille à revérifier avant téléchargement. */
export const LOCAL_MODEL_CATALOG: LocalModel[] = [
  { id: 'qwen3-8b-q4', name: 'Qwen3 8B', tasks: ['raisonnement', 'code', 'musique', 'agents'], runtime: ['Ollama', 'LM Studio', 'llama.cpp'], sizeGb: 5.2, quantization: 'Q4_K_M', minRamGb: 8, contextTokens: 32768, licence: 'Apache-2.0 (vérifier fiche modèle)', strengths: ['français', 'outils', 'raisonnement'], caution: 'qualité variable selon quantization' },
  { id: 'qwen3-14b-q4', name: 'Qwen3 14B', tasks: ['raisonnement', 'code', 'agents'], runtime: ['Ollama', 'LM Studio', 'llama.cpp'], sizeGb: 9.3, quantization: 'Q4_K_M', minRamGb: 16, contextTokens: 32768, licence: 'Apache-2.0 (vérifier fiche modèle)', strengths: ['planification', 'critique'], caution: 'plus lent sur mobile' },
  { id: 'llama31-8b-q4', name: 'Llama 3.1 8B Instruct', tasks: ['raisonnement', 'musique', 'agents'], runtime: ['Ollama', 'LM Studio', 'llama.cpp'], sizeGb: 4.9, quantization: 'Q4_K_M', minRamGb: 8, contextTokens: 131072, licence: 'Llama Community License (vérifier)', strengths: ['contexte long', 'écosystème'], caution: 'licence non Apache' },
  { id: 'mistral-small-q4', name: 'Mistral Small', tasks: ['raisonnement', 'code', 'musique'], runtime: ['Ollama', 'LM Studio', 'llama.cpp'], sizeGb: 14, quantization: 'Q4_K_M', minRamGb: 24, licence: 'Apache-2.0 selon version (vérifier)', strengths: ['français', 'vitesse PC'], caution: 'gros pour téléphone' },
  { id: 'phi4-mini-q4', name: 'Phi-4 Mini', tasks: ['raisonnement', 'agents'], runtime: ['Ollama', 'LM Studio', 'llama.cpp', 'ONNX Runtime'], sizeGb: 2.5, quantization: 'Q4', minRamGb: 6, licence: 'MIT (vérifier fiche modèle)', strengths: ['léger', 'mobile/PC modeste'], caution: 'moins créatif' },
  { id: 'gemma3-4b-q4', name: 'Gemma 3 4B', tasks: ['vision', 'raisonnement', 'musique'], runtime: ['Ollama', 'LM Studio', 'llama.cpp'], sizeGb: 3.3, quantization: 'Q4', minRamGb: 8, licence: 'Gemma Terms (vérifier)', strengths: ['multimodal selon variante'], caution: 'licence spécifique' },
  { id: 'deepseek-r1-distill-7b-q4', name: 'DeepSeek-R1 Distill 7B', tasks: ['raisonnement', 'code'], runtime: ['Ollama', 'LM Studio', 'llama.cpp'], sizeGb: 4.7, quantization: 'Q4_K_M', minRamGb: 8, licence: 'MIT (vérifier fiche modèle)', strengths: ['vérificateur', 'raisonnement'], caution: 'réponses longues' },
  { id: 'nomic-embed', name: 'Nomic Embed Text', tasks: ['embeddings'], runtime: ['Ollama', 'LM Studio', 'ONNX Runtime'], sizeGb: 0.3, quantization: 'F16/Q8', minRamGb: 2, licence: 'Apache-2.0 (vérifier)', strengths: ['RAG local', 'rapide'], caution: 'embeddings texte seulement' },
  { id: 'bge-m3', name: 'BGE-M3', tasks: ['embeddings'], runtime: ['ONNX Runtime', 'llama.cpp'], sizeGb: 2.2, quantization: 'F16', minRamGb: 4, licence: 'MIT (vérifier)', strengths: ['multilingue', 'RAG'], caution: 'plus lourd' },
  { id: 'whisper-small', name: 'Whisper Small', tasks: ['transcription', 'audio'], runtime: ['ONNX Runtime', 'llama.cpp'], sizeGb: 0.5, quantization: 'Q8/FP16', minRamGb: 4, licence: 'MIT (vérifier)', strengths: ['transcription locale'], caution: 'pas de paroles ciblées dans CrewOS' },
  { id: 'clap-audio', name: 'CLAP audio embeddings', tasks: ['audio', 'embeddings', 'musique'], runtime: ['ONNX Runtime'], sizeGb: 1.5, quantization: 'FP16', minRamGb: 6, licence: 'selon checkpoint (vérifier)', strengths: ['recherche son par description'], caution: 'checkpoint/licence à valider' },
  { id: 'musicgen-small', name: 'MusicGen Small', tasks: ['audio', 'musique'], runtime: ['ONNX Runtime'], sizeGb: 2, quantization: 'FP16', minRamGb: 8, licence: 'CC-BY-NC selon modèle (vérifier)', strengths: ['génération audio locale'], caution: 'usage commercial souvent restreint' },
];

export function recommendModels(hardware: HardwareProfile, task: IntelTask, opts: { batterySaver?: boolean; maxSizeGb?: number } = {}) {
  const ram = hardware.ramGb ?? 8;
  return LOCAL_MODEL_CATALOG
    .filter((m) => m.tasks.includes(task))
    .filter((m) => !opts.maxSizeGb || m.sizeGb <= opts.maxSizeGb)
    .map((m) => {
      let score = 100 - Math.abs(ram - m.minRamGb) * 4 - m.sizeGb * 2;
      if (ram >= m.minRamGb) score += 25; else score -= 40;
      if (hardware.gpu) score += 8;
      if (opts.batterySaver || (hardware.batteryLevel !== null && hardware.batteryLevel < 0.25 && !hardware.charging)) score -= m.sizeGb * 4;
      if (hardware.thermal === 'chaud') score -= m.sizeGb * 3;
      return { model: m, score: Math.round(score), fits: ram >= m.minRamGb };
    })
    .sort((a, b) => b.score - a.score);
}

export interface EnsembleRoute {
  primary: string;
  critic: string;
  verifier: string;
  tools: string[];
  cache: boolean;
  cloudFallback: boolean;
  reason: string;
}

export function ensembleRoute(input: {
  task: IntelTask;
  sensitive: boolean;
  heavy: boolean;
  cloudConfigured: boolean;
  batteryLevel?: number | null;
  charging?: boolean | null;
  quality: 'éco' | 'équilibré' | 'max';
}): EnsembleRoute {
  const lowBattery = input.batteryLevel !== null && input.batteryLevel !== undefined && input.batteryLevel < 0.25 && !input.charging;
  if (input.sensitive) {
    return { primary: 'modèle local principal', critic: 'agent critique local', verifier: 'outils déterministes + règles', tools: ['RAG local', 'QC audio', 'droits', 'recherche'], cache: true, cloudFallback: false, reason: 'données sensibles : local uniquement' };
  }
  if (lowBattery || input.quality === 'éco') {
    return { primary: 'petit modèle local / règles', critic: 'critique léger', verifier: 'outils déterministes', tools: ['cache', 'recherche', 'QC'], cache: true, cloudFallback: false, reason: 'batterie/énergie prioritaire' };
  }
  if (input.heavy && input.cloudConfigured && input.quality === 'max') {
    return { primary: 'ensemble local spécialisé', critic: 'modèle local critique', verifier: 'cloud gratuit seulement si non sensible et budget OK', tools: ['RAG', 'outils agents', 'benchmark'], cache: true, cloudFallback: true, reason: 'qualité max avec garde-fous confidentialité/budget' };
  }
  return { primary: 'modèle local principal', critic: 'second modèle local', verifier: 'outils déterministes', tools: ['RAG mémoire/goût/projets', 'recherche', 'QC'], cache: true, cloudFallback: false, reason: 'local spécialisé d’abord' };
}

export function ragContext(state: WorkspaceState, query: string, limit = 12) {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  return explainMemory(state, '')
    .map((item) => ({
      ...item,
      score: tokens.reduce((acc, t) => acc + (`${item.title} ${item.text} ${item.reason}`.toLowerCase().includes(t) ? 1 : 0), 0),
    }))
    .filter((item) => item.score > 0 || !tokens.length)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export const DETERMINISTIC_TOOLS = [
  'recherche universelle', 'QC audio', 'validation droits/splits', 'MIDI encode', 'MusicXML',
  'audit connectivité', 'snapshot/rollback', 'licence ressources', 'budget IA', 'benchmarks',
] as const;

export function cacheKey(parts: unknown[]): string {
  const raw = JSON.stringify(parts);
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `crewos-cache-${(hash >>> 0).toString(16)}`;
}

export function distillSuccesses(state: WorkspaceState) {
  const usefulIds = new Set(state.learning.feedback.filter((f) => f.useful).map((f) => f.targetId));
  const examples = state.tasks
    .filter((t) => usefulIds.has(t.id) || t.status === 'terminée')
    .slice(0, 200)
    .map((t) => ({
      instruction: t.prompt,
      context: t.context.map((c) => `${c.kind}:${c.label}`),
      output: t.output,
      agentId: t.agentId,
      source: 'succès CrewOS validé/feedback',
    }));
  return {
    examples,
    jsonl: examples.map((e) => JSON.stringify(e)).join('\n'),
    loraPrep: {
      format: 'JSONL instruction/contexte/sortie',
      baseModel: 'choisir selon catalogue local et licence',
      method: 'LoRA/adaptateur local seulement, aucun entraînement cloud des données personnelles',
      checks: ['dédupliquer', 'retirer secrets', 'équilibrer agents/tâches', 'benchmark avant/après'],
    },
  };
}

export interface BenchmarkCase {
  id: string;
  task: IntelTask;
  prompt: string;
  criteria: string[];
}
export const MUSIC_BENCHMARKS: BenchmarkCase[] = [
  { id: 'brief-rap-fr', task: 'musique', prompt: 'Brief beat rap FR mélancolique 140 BPM, 808 accordée, pad sombre.', criteria: ['goût Lorenzo', 'structure', 'droits', 'mix'] },
  { id: 'kit-drill', task: 'agents', prompt: 'Choisir kit drill depuis samples disponibles et justifier.', criteria: ['samples réels', 'groove', 'licences'] },
  { id: 'mix-qc', task: 'audio', prompt: 'Diagnostiquer peak/corrélation/crest et proposer corrections.', criteria: ['mesures', 'mono', 'headroom'] },
  { id: 'droits-release', task: 'raisonnement', prompt: 'Vérifier splits, licences samples et métadonnées avant release.', criteria: ['total 100%', 'alertes', 'preuves'] },
  { id: 'code-crewlink', task: 'code', prompt: 'Valider un import CrewLink hostile sans perdre de données.', criteria: ['sécurité', 'fusion', 'tests'] },
];

export interface BenchmarkResult {
  caseId: string;
  engine: 'local' | 'cloud gratuit';
  quality: number;
  latencyMs: number;
  energy: number;
  privacy: number;
}
export function scoreBenchmark(results: BenchmarkResult[]) {
  const byEngine = new Map<string, BenchmarkResult[]>();
  for (const r of results) byEngine.set(r.engine, [...(byEngine.get(r.engine) ?? []), r]);
  return [...byEngine.entries()].map(([engine, rows]) => {
    const avg = (fn: (r: BenchmarkResult) => number) => rows.reduce((a, r) => a + fn(r), 0) / Math.max(1, rows.length);
    const quality = avg((r) => r.quality);
    const latency = avg((r) => r.latencyMs);
    const energy = avg((r) => r.energy);
    const privacy = avg((r) => r.privacy);
    return {
      engine,
      cases: rows.length,
      quality: Math.round(quality),
      latencyMs: Math.round(latency),
      energy: Math.round(energy),
      privacy: Math.round(privacy),
      total: Math.round(quality * 0.55 + privacy * 0.2 + Math.max(0, 100 - latency / 100) * 0.15 + Math.max(0, 100 - energy) * 0.1),
    };
  }).sort((a, b) => b.total - a.total);
}

export function modelDownloadGuard(model: LocalModel, input: { explicitConsent: boolean; sizeDisplayed: boolean; licenceDisplayed: boolean; freeStorageGb?: number }) {
  const reasons: string[] = [];
  if (!input.explicitConsent) reasons.push('consentement explicite requis');
  if (!input.sizeDisplayed) reasons.push(`taille à afficher : ${model.sizeGb} Go`);
  if (!input.licenceDisplayed) reasons.push(`licence à afficher : ${model.licence}`);
  if (input.freeStorageGb !== undefined && input.freeStorageGb < model.sizeGb * 1.3) reasons.push('stockage libre insuffisant avec marge');
  return { ok: reasons.length === 0, reasons, model: model.name, sizeGb: model.sizeGb, licence: model.licence };
}

export const RUNTIME_ADAPTERS = [
  { runtime: 'Ollama', endpoint: 'http://localhost:11434/v1', capabilities: ['chat', 'embeddings'], note: 'local PC, modèles gérés par Lorenzo' },
  { runtime: 'LM Studio', endpoint: 'http://localhost:1234/v1', capabilities: ['chat', 'embeddings'], note: 'local PC, quantization visible' },
  { runtime: 'llama.cpp', endpoint: 'http://localhost:8080/v1', capabilities: ['chat', 'embeddings selon build'], note: 'GGUF, contrôle fin CPU/GPU' },
  { runtime: 'ONNX Runtime', endpoint: 'local embarqué/plugin', capabilities: ['embeddings', 'audio', 'vision', 'transcription'], note: 'adaptateur natif à valider Android/Windows' },
] as const;
