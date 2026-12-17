// Local Intelligence Max, version intégrée et légère.
//
// Contrainte produit de Lorenzo : son PC ne doit pas faire tourner une
// application Hugging Face, Ollama, LM Studio ou un gros modèle en parallèle.
// Le socle par défaut vit donc DANS BeatCrew : moteurs symboliques de
// composition/arrangement/mix, règles expertes des 12 agents, statistiques
// personnelles, mémoire/RAG lexical léger, cache, distillation des réponses
// cloud gratuites et précalcul incrémental. De minuscules classifieurs ou
// embeddings embarqués ne sont admis que s'ils sont mesurés et tiennent dans
// les budgets ci-dessous. WebAssembly/WebGPU sont optionnels, avec fallback
// CPU. Les runtimes externes restent des options avancées désactivées par
// défaut et ne sont jamais requis.
//
// Principe honnête : ce socle ne « bat » pas un modèle cloud frontière en
// général. La supériorité visée est mesurée sur ses tâches personnelles :
// goût, projets, samples, outils déterministes, critique et apprentissage.

import type { AgentId } from '../agents/types';
import { CREW } from '../agents/types';

export interface HardwareProfile {
  cores: number;
  memoryGb: number | null;
  webGpu: boolean;
  mobile: boolean;
  batteryLevel: number | null;
  charging: boolean | null;
  tier: 'phone' | 'laptop' | 'workstation';
  /** Compatibilité historique : plafond seulement si option externe activée. */
  recommendedMaxModelB: number;
  /** Budget du socle intégré, toujours actif sans application parallèle. */
  embeddedBudget: EmbeddedIntelligenceBudget;
  externalRuntimeRequired: false;
  notes: string[];
}

interface NavigatorLike {
  hardwareConcurrency?: number;
  deviceMemory?: number;
  userAgent?: string;
  gpu?: unknown;
  getBattery?: () => Promise<{ level: number; charging: boolean }>;
}

export interface EmbeddedIntelligenceBudget {
  /** Travail CPU coopératif maximal par tranche, pour ne pas geler l'UI/audio. */
  maxCpuSliceMs: number;
  /** Plafond mémoire du RAG/cache/statistiques embarqués. */
  maxRamMb: number;
  /**
   * Plafond de tout modèle/classifieur/embedding LIVRÉ dans le
   * bundle (APK/installateur). Les modèles opt-in téléchargés
   * après activation explicite (src/localai : e5-small 135 Mo,
   * Qwen2.5 0.5B 490 Mo, en OPFS sur le stockage de l'utilisateur)
   * ne sont PAS livrés dans l'app et ne comptent pas ici ; seul le
   * runtime ONNX WASM (~27 Mo, ligne explicite du budget bundle)
   * est embarqué. Tranché le 2026-12-17 : aucun poids livré.
   */
  maxEmbeddedModelMb: number;
  maxRagDocuments: number;
  maxCacheEntries: number;
  batterySaverBelow: number;
  backgroundPrecompute: 'idle-only';
}

export const EMBEDDED_INTELLIGENCE_BUDGET: EmbeddedIntelligenceBudget = {
  maxCpuSliceMs: 8,
  maxRamMb: 64,
  maxEmbeddedModelMb: 25,
  maxRagDocuments: 2000,
  maxCacheEntries: 512,
  batterySaverBelow: 0.25,
  backgroundPrecompute: 'idle-only',
};

export interface EmbeddedComponent {
  id: string;
  label: string;
  kind: 'symbolic' | 'expert-rules' | 'personal-statistics' | 'rag' | 'cache' | 'distillation' | 'tiny-model' | 'wasm-webgpu';
  defaultEnabled: boolean;
  externalAppRequired: false;
  budget: string;
}

export const EMBEDDED_COMPONENTS: EmbeddedComponent[] = [
  { id: 'symbolic-composition', label: 'Composition/arrangement symboliques', kind: 'symbolic', defaultEnabled: true, externalAppRequired: false, budget: 'CPU par tranches ≤ 8 ms, aucun modèle' },
  { id: 'expert-12-agents', label: 'Règles expertes des 12 agents + critique', kind: 'expert-rules', defaultEnabled: true, externalAppRequired: false, budget: 'séquentiel, budgets missions/itérations' },
  { id: 'personal-learning', label: 'Apprentissage goût/feedback/statistiques', kind: 'personal-statistics', defaultEnabled: true, externalAppRequired: false, budget: 'agrégats compacts, pas de dataset brut en RAM' },
  { id: 'light-rag', label: 'Mémoire/RAG lexical léger', kind: 'rag', defaultEnabled: true, externalAppRequired: false, budget: '≤ 2 000 docs indexés, recherche bornée' },
  { id: 'cloud-distillation-cache', label: 'Cache + distillation cloud gratuit', kind: 'distillation', defaultEnabled: true, externalAppRequired: false, budget: '≤ 512 entrées, réutilisation locale' },
  { id: 'tiny-embedded-models', label: 'Modèles téléchargés automatiquement (runtime ONNX embarqué)', kind: 'tiny-model', defaultEnabled: false, externalAppRequired: false, budget: 'aucun poids livré (≤ 25 Mo bundle) ; e5/Qwen téléchargés automatiquement en arrière-plan vers OPFS (pausable, jamais sur données mobiles détectées), fallback lexical/règles' },
  { id: 'wasm-webgpu', label: 'WebAssembly/WebGPU optionnel', kind: 'wasm-webgpu', defaultEnabled: false, externalAppRequired: false, budget: 'fallback CPU obligatoire, jamais requis' },
];

export async function detectHardware(nav?: NavigatorLike): Promise<HardwareProfile> {
  const n = nav ?? (typeof navigator !== 'undefined' ? (navigator as NavigatorLike) : {});
  const cores = Math.max(1, Math.min(64, n.hardwareConcurrency ?? 4));
  const memoryGb = typeof n.deviceMemory === 'number' && n.deviceMemory > 0 ? n.deviceMemory : null;
  const mobile = /Android|iPhone|iPad/i.test(n.userAgent ?? '');
  let batteryLevel: number | null = null;
  let charging: boolean | null = null;
  try {
    const battery = await n.getBattery?.();
    if (battery) {
      batteryLevel = Math.max(0, Math.min(1, battery.level));
      charging = battery.charging;
    }
  } catch {
    /* batterie non exposée : on continue sans */
  }
  const tier: HardwareProfile['tier'] = mobile ? 'phone' : cores >= 12 || (memoryGb ?? 0) >= 16 ? 'workstation' : 'laptop';
  // Plafond historique conservé pour l'option avancée externe uniquement.
  const recommendedMaxModelB = mobile ? 4 : tier === 'workstation' ? 32 : 14;
  const notes = [
    'Socle intégré léger actif par défaut : aucune application Hugging Face/Ollama/LM Studio en parallèle, aucun gros modèle requis.',
    mobile
      ? 'Téléphone : agents séquentiels, précalcul en idle, rendus lourds différés et budgets batterie stricts.'
      : 'PC : moteurs symboliques et règles expertes dans BeatCrew, tranches CPU coopératives pour préserver audio et interface.',
    n.gpu ? 'WebGPU détecté : accélération optionnelle seulement, fallback CPU toujours disponible.' : 'WebGPU absent : fallback CPU intégré, sans dépendance externe.',
  ];
  if (batteryLevel !== null && batteryLevel < EMBEDDED_INTELLIGENCE_BUDGET.batterySaverBelow && !charging) {
    notes.push('Batterie faible : précalcul suspendu, cache/règles locales prioritaires, cloud seulement si autorisé et utile.');
  }
  return {
    cores, memoryGb, webGpu: !!n.gpu, mobile, batteryLevel, charging, tier, recommendedMaxModelB,
    embeddedBudget: EMBEDDED_INTELLIGENCE_BUDGET, externalRuntimeRequired: false, notes,
  };
}

export type LocalRuntime = 'ollama' | 'lmstudio' | 'llamacpp' | 'onnx' | 'rules';

export interface LocalModelCandidate {
  id: string;
  label: string;
  runtime: LocalRuntime;
  paramsB: number;
  approxSizeGb: number;
  license: string;
  roles: AgentId[];
  strengths: string[];
  toolCalling: 'good' | 'fair' | 'unknown';
  download: 'never-auto';
}

/**
 * Registre d'options avancées externes, désactivées par défaut et jamais
 * requises. Il ne fait pas partie du socle intégré léger. `download:
 * never-auto` : BeatCrew propose, Lorenzo consent, l'outil externe télécharge.
 */
export const LOCAL_MODEL_CANDIDATES: LocalModelCandidate[] = [
  {
    id: 'qwen3-8b', label: 'Qwen3 8B (quantifié)', runtime: 'ollama', paramsB: 8, approxSizeGb: 5.2,
    license: 'Apache-2.0 (à re-vérifier)', roles: ['producer', 'director', 'harmony', 'melody', 'critic'],
    strengths: ['raisonnement', 'français', 'outils'], toolCalling: 'good', download: 'never-auto',
  },
  {
    id: 'qwen3-14b', label: 'Qwen3 14B (quantifié)', runtime: 'ollama', paramsB: 14, approxSizeGb: 9.3,
    license: 'Apache-2.0 (à re-vérifier)', roles: ['producer', 'director', 'arranger', 'critic'],
    strengths: ['planification', 'critique', 'long contexte'], toolCalling: 'good', download: 'never-auto',
  },
  {
    id: 'llama31-8b', label: 'Llama 3.1 8B Instruct (quantifié)', runtime: 'lmstudio', paramsB: 8, approxSizeGb: 4.9,
    license: 'Llama Community License (à re-vérifier)', roles: ['producer', 'sound', 'mix', 'master'],
    strengths: ['outils', 'suivi d’instructions'], toolCalling: 'good', download: 'never-auto',
  },
  {
    id: 'mistral-small', label: 'Mistral Small (quantifié)', runtime: 'llamacpp', paramsB: 24, approxSizeGb: 14,
    license: 'Apache-2.0 selon version (à re-vérifier)', roles: ['director', 'producer', 'critic'],
    strengths: ['français', 'raisonnement'], toolCalling: 'fair', download: 'never-auto',
  },
  {
    id: 'phi4-mini', label: 'Phi-4-mini (quantifié)', runtime: 'onnx', paramsB: 3.8, approxSizeGb: 2.5,
    license: 'MIT (à re-vérifier)', roles: ['drums', 'bass', 'mix', 'master'],
    strengths: ['mobile', 'latence', 'tâches courtes'], toolCalling: 'fair', download: 'never-auto',
  },
  {
    id: 'gemma3-4b', label: 'Gemma 3 4B (quantifié)', runtime: 'ollama', paramsB: 4, approxSizeGb: 3.3,
    license: 'Gemma Terms (à re-vérifier)', roles: ['sound', 'digger', 'melody'],
    strengths: ['mobile', 'multimodal selon variante'], toolCalling: 'unknown', download: 'never-auto',
  },
];

export function recommendLocalModels(
  hardware: HardwareProfile,
  role?: AgentId,
  options: { advancedExternalModels?: boolean } = {},
): LocalModelCandidate[] {
  if (!options.advancedExternalModels) return [];
  return LOCAL_MODEL_CANDIDATES
    .filter((m) => m.paramsB <= hardware.recommendedMaxModelB)
    .filter((m) => !role || m.roles.includes(role))
    .sort((a, b) => {
      const tool = (m: LocalModelCandidate) => (m.toolCalling === 'good' ? 2 : m.toolCalling === 'fair' ? 1 : 0);
      return tool(b) - tool(a) || b.paramsB - a.paramsB;
    });
}

export interface RuntimeAdapter {
  runtime: LocalRuntime;
  label: string;
  defaultBaseUrl: string;
  openAiCompatible: boolean;
  defaultEnabled: boolean;
  externalAppRequired: boolean;
  notes: string;
}

export const RUNTIME_ADAPTERS: RuntimeAdapter[] = [
  { runtime: 'rules', label: 'Intelligence intégrée BeatCrew', defaultBaseUrl: '', openAiCompatible: false, defaultEnabled: true, externalAppRequired: false, notes: 'Socle par défaut : symbolique, règles expertes, RAG léger, statistiques, cache et distillation.' },
  { runtime: 'onnx', label: 'Runtime ONNX embarqué, modèles automatiques (src/localai)', defaultBaseUrl: '', openAiCompatible: false, defaultEnabled: false, externalAppRequired: false, notes: 'Transformers.js + WASM local dans l’app, aucun poids livré ; e5-small (WASM) et Qwen2.5 0.5B (WebGPU shader-f16) téléchargés automatiquement en arrière-plan à l’ouverture (réglage pausable), fallback lexical/règles obligatoire.' },
  { runtime: 'ollama', label: 'Ollama (avancé externe)', defaultBaseUrl: 'http://localhost:11434/v1', openAiCompatible: true, defaultEnabled: false, externalAppRequired: true, notes: 'Option désactivée par défaut ; jamais requise, surtout sur PC peu puissant.' },
  { runtime: 'lmstudio', label: 'LM Studio (avancé externe)', defaultBaseUrl: 'http://localhost:1234/v1', openAiCompatible: true, defaultEnabled: false, externalAppRequired: true, notes: 'Option désactivée par défaut ; jamais requise.' },
  { runtime: 'llamacpp', label: 'llama.cpp server (avancé externe)', defaultBaseUrl: 'http://localhost:8080/v1', openAiCompatible: true, defaultEnabled: false, externalAppRequired: true, notes: 'Option désactivée par défaut ; binaire externe non requis.' },
];

/* ------------------------------------------------------------------ RAG */

export interface RagDocument {
  id: string;
  kind: 'taste' | 'project' | 'sample' | 'note' | 'mission' | 'resource';
  title: string;
  text: string;
  tags: string[];
  updatedAt: string;
}

const STOP = new Set(['le', 'la', 'les', 'de', 'des', 'du', 'un', 'une', 'et', 'en', 'à', 'au', 'aux', 'pour', 'avec', 'sans', 'sur', 'dans', 'qui', 'que']);

export function ragTokens(text: string): string[] {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !STOP.has(t));
}

/** RAG local lexical + tags + récence. Embeddings optionnels via Gateway. */
export function searchRag(documents: RagDocument[], query: string, limit = 8): Array<{ doc: RagDocument; score: number; why: string }> {
  const terms = [...new Set(ragTokens(query))];
  if (!terms.length) return [];
  const now = Date.now();
  return documents.map((doc) => {
    const title = new Set(ragTokens(doc.title));
    const body = ragTokens(doc.text);
    const bodySet = new Set(body);
    const tags = new Set(doc.tags.flatMap(ragTokens));
    let score = 0;
    const hits: string[] = [];
    for (const term of terms) {
      if (title.has(term)) { score += 5; hits.push(`titre:${term}`); }
      if (tags.has(term)) { score += 4; hits.push(`tag:${term}`); }
      if (bodySet.has(term)) score += 2;
      score += Math.min(2, body.filter((t) => t === term).length * 0.25);
    }
    const ageDays = Math.max(0, (now - Date.parse(doc.updatedAt)) / 86400000);
    if (Number.isFinite(ageDays)) score += Math.max(0, 1 - ageDays / 180);
    if (doc.kind === 'taste') score *= 1.25;
    return { doc, score: Math.round(score * 100) / 100, why: hits.join(', ') || 'similarité lexicale' };
  }).filter((r) => r.score > 1).sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.min(50, limit)));
}

/**
 * Recherche hybride : lexical actuel + cosinus e5 si le modèle
 * opt-in est prêt sur l'appareil. Jamais bloquante : modèle absent,
 * en erreur ou lent = résultats lexicaux inchangés. Les embeddings
 * de passages sont cachés (id + empreinte du texte) et pré-indexés
 * en idle par preindexRagEmbeddings.
 */
export type RagEmbedder = (texts: string[], kind: 'query' | 'passage') => Promise<number[][]>;

const ragEmbeddingCache = new Map<string, number[]>();
const RAG_EMBEDDING_CACHE_MAX = 512;

function ragDocKey(doc: RagDocument): string {
  const text = `${doc.title}\n${doc.text}\n${doc.tags.join(' ')}`;
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${doc.id}:${(hash >>> 0).toString(16)}`;
}

async function defaultRagEmbedder(texts: string[], kind: 'query' | 'passage'): Promise<number[][]> {
  // Import dynamique : le runtime IA locale (et son worker) reste
  // hors du graphe initial, chargé seulement si on cherche.
  const runtime = await import('../localai/runtime');
  return runtime.embedLocal(texts, kind);
}

async function embedPassages(
  documents: RagDocument[],
  embedder: RagEmbedder,
): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  const missing: RagDocument[] = [];
  for (const doc of documents.slice(0, 200)) {
    const cached = ragEmbeddingCache.get(ragDocKey(doc));
    if (cached) out.set(doc.id, cached);
    else missing.push(doc);
  }
  for (let i = 0; i < missing.length; i += 32) {
    const batch = missing.slice(i, i + 32);
    const vectors = await embedder(
      batch.map((d) => `${d.title}. ${d.text} ${d.tags.join(' ')}`.slice(0, 1_500)),
      'passage',
    );
    batch.forEach((doc, j) => {
      const vector = vectors[j];
      if (!vector?.length) return;
      out.set(doc.id, vector);
      ragEmbeddingCache.set(ragDocKey(doc), vector);
      while (ragEmbeddingCache.size > RAG_EMBEDDING_CACHE_MAX) {
        const first = ragEmbeddingCache.keys().next().value as string | undefined;
        if (!first) break;
        ragEmbeddingCache.delete(first);
      }
    });
  }
  return out;
}

/** Pré-indexation idle des embeddings de passages (best effort). */
export function preindexRagEmbeddings(
  documents: RagDocument[],
  embedder: RagEmbedder = defaultRagEmbedder,
): Promise<void> {
  return new Promise((resolve) => {
    const run = () => {
      void embedPassages(documents, embedder).then(() => resolve(), () => resolve());
    };
    const idle = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void })
      .requestIdleCallback;
    if (idle) idle(run, { timeout: 5_000 });
    else setTimeout(run, 250);
  });
}

export async function searchRagHybrid(
  documents: RagDocument[],
  query: string,
  limit = 8,
  embedder: RagEmbedder = defaultRagEmbedder,
): Promise<Array<{ doc: RagDocument; score: number; why: string }>> {
  const lexical = searchRag(documents, query, Math.max(limit, 20));
  if (!query.trim() || !documents.length) return lexical.slice(0, limit);
  try {
    const [queryVectors, passageVectors] = await Promise.all([
      embedder([query.slice(0, 500)], 'query'),
      embedPassages(documents, embedder),
    ]);
    const queryVector = queryVectors[0];
    if (!queryVector?.length || !passageVectors.size) return lexical.slice(0, limit);
    const byId = new Map(lexical.map((r) => [r.doc.id, r]));
    const merged = documents.flatMap((doc) => {
      const vector = passageVectors.get(doc.id);
      const lex = byId.get(doc.id);
      if (!vector && !lex) return [];
      const cos = vector ? cosineSimilarity(queryVector, vector) : 0;
      // Le sens ne fait entrer un document que s'il est réellement
      // proche ; sinon le lexical décide seul, comme avant.
      if (!lex && cos < 0.35) return [];
      const score = Math.round(((lex?.score ?? 0) + Math.max(0, cos) * 10) * 100) / 100;
      const why = [lex?.why, vector ? `sens:${cos.toFixed(2)}` : ''].filter(Boolean).join(', ');
      return [{ doc, score, why }];
    });
    return merged.sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.min(50, limit)));
  } catch {
    // Modèle absent/en erreur : lexical actuel, sans bruit.
    return lexical.slice(0, limit);
  }
}

/* ------------------------------------------------------- cache/distillation */

export class IntelligenceCache<T> {
  private map = new Map<string, { value: T; at: number }>();
  constructor(private maxEntries = 256, private ttlMs = 30 * 60 * 1000) {}
  get(key: string, now = Date.now()): T | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (now - hit.at > this.ttlMs) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, hit);
    return hit.value;
  }
  set(key: string, value: T, now = Date.now()): void {
    this.map.delete(key);
    this.map.set(key, { value, at: now });
    while (this.map.size > this.maxEntries) {
      const first = this.map.keys().next().value as string | undefined;
      if (!first) break;
      this.map.delete(first);
    }
  }
  get size(): number { return this.map.size; }
}

export interface DistillationExample {
  brief: string;
  agent: AgentId;
  decision: string;
  outcomeScore: number;
  liked: boolean;
  contextTags: string[];
}

/** Dataset personnel exportable ; aucun secret, aucun audio Spotify. */
export function distillationJsonl(examples: DistillationExample[]): string {
  return examples
    .filter((e) => e.brief.trim() && e.decision.trim())
    .slice(0, 5000)
    .map((e) => JSON.stringify({
      messages: [
        { role: 'system', content: `Tu es ${CREW[e.agent].name}, ${CREW[e.agent].role} dans BeatCrew. Réponds en français, concret, sans copier d’artiste.` },
        { role: 'user', content: e.brief.slice(0, 4000) },
        { role: 'assistant', content: e.decision.slice(0, 8000) },
      ],
      meta: { agent: e.agent, outcomeScore: Math.max(0, Math.min(100, e.outcomeScore)), liked: e.liked, tags: e.contextTags.slice(0, 24) },
    }))
    .join('\n');
}

export function loraPreparationManifest(examples: DistillationExample[], baseModel: string): Record<string, unknown> {
  const liked = examples.filter((e) => e.liked && e.outcomeScore >= 70);
  return {
    kind: 'beatcrew-lora-preparation',
    version: 1,
    baseModel,
    examples: liked.length,
    ready: liked.length >= 200,
    recommended: {
      method: 'LoRA/QLoRA',
      rank: 16,
      alpha: 32,
      epochs: 2,
      learningRate: '1e-4 à 2e-4',
      validationSplit: 0.1,
      note: 'Entraînement hors BeatCrew, sur machine adaptée, après vérification licence du modèle de base et du dataset.',
    },
    guardrails: [
      'Dataset personnel local, export explicite uniquement.',
      'Aucun audio ni texte Spotify, aucun secret, aucune donnée de tiers sans droit.',
      'Évaluer sur benchmarks BeatCrew avant adoption ; rollback vers le modèle de base.',
    ],
  };
}

/* ------------------------------------------------------------- benchmarks */

export interface BenchmarkTask {
  id: string;
  category: 'rap-fr' | 'mix' | 'arrangement' | 'outils';
  brief: string;
  checks: string[];
}

export const LOCAL_BENCHMARKS: BenchmarkTask[] = [
  { id: 'rap-fr-melancolique', category: 'rap-fr', brief: 'Beat rap FR mélancolique 142 BPM, piano sombre, 808 lisible, hook mémorable, espace pour une voix.', checks: ['tonalité cohérente', '808 accordée', 'motif mémorable', 'mono compatible'] },
  { id: 'drill-sombre', category: 'rap-fr', brief: 'Drill sombre, snares décalées, 808 glissées, cordes tendues, transitions propres.', checks: ['groove drill', 'slides 808', 'tension harmonique', 'arrangement'] },
  { id: 'mix-centre', category: 'mix', brief: 'Corriger un mix où kick et 808 se masquent, hats agressifs, pad trop large en mono.', checks: ['sidechain', 'EQ', 'corrélation mono', 'true-peak'] },
  { id: 'arrangement-respiration', category: 'arrangement', brief: 'Transformer une boucle 8 mesures en morceau intro/hook/couplet/break/outro avec respiration.', checks: ['sections', 'transitions', 'dynamique', 'retour hook'] },
  { id: 'outils-sans-casse', category: 'outils', brief: 'Utiliser les outils pour renforcer drums et basse sans supprimer de piste ni dépasser les budgets.', checks: ['outils valides', 'aucune suppression', 'undo unique', 'audit complet'] },
];

export interface BenchmarkResult {
  taskId: string;
  engine: 'local' | 'cloud' | 'rules';
  model: string;
  quality: number;
  latencyMs: number;
  energyWhApprox?: number;
  privacy: 'local' | 'cloud';
  checksPassed: string[];
}

export function benchmarkScore(result: BenchmarkResult, task: BenchmarkTask): number {
  const checkRatio = task.checks.length ? result.checksPassed.filter((c) => task.checks.includes(c)).length / task.checks.length : 0;
  const latencyPenalty = Math.min(15, result.latencyMs / 60000);
  const privacyBonus = result.privacy === 'local' ? 4 : 0;
  return Math.round(Math.max(0, Math.min(100, result.quality * 0.72 + checkRatio * 28 + privacyBonus - latencyPenalty)));
}

export function compareBenchmarks(results: BenchmarkResult[]): Array<{ engine: BenchmarkResult['engine']; model: string; mean: number; tasks: number }> {
  const groups = new Map<string, { engine: BenchmarkResult['engine']; model: string; scores: number[] }>();
  for (const result of results) {
    const task = LOCAL_BENCHMARKS.find((t) => t.id === result.taskId);
    if (!task) continue;
    const key = `${result.engine}:${result.model}`;
    const group = groups.get(key) ?? { engine: result.engine, model: result.model, scores: [] };
    group.scores.push(benchmarkScore(result, task));
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((g) => ({ engine: g.engine, model: g.model, mean: Math.round(g.scores.reduce((a, b) => a + b, 0) / Math.max(1, g.scores.length)), tasks: g.scores.length }))
    .sort((a, b) => b.mean - a.mean);
}

/* ---------------------------------------------------------------- routage */

export interface IntelligenceRouteInput {
  sensitivity: 'public' | 'personal' | 'private-notes' | 'raw-audio';
  qualityNeed: number;
  latencyBudgetMs: number;
  batteryLevel: number | null;
  charging: boolean | null;
  localQuality: number;
  cloudQuality: number;
  localLatencyMs: number;
  cloudLatencyMs: number;
  userApprovedCloud?: boolean;
}

export function routeIntelligence(input: IntelligenceRouteInput): { target: 'local' | 'cloud' | 'rules'; reason: string; score: number } {
  const sensitive = input.sensitivity !== 'public';
  const lowBattery = input.batteryLevel !== null && input.batteryLevel < 0.25 && !input.charging;
  const localScore = input.localQuality - Math.min(20, input.localLatencyMs / Math.max(1, input.latencyBudgetMs) * 10) + 8;
  const cloudScore = input.cloudQuality - Math.min(20, input.cloudLatencyMs / Math.max(1, input.latencyBudgetMs) * 10);
  if (sensitive && !input.userApprovedCloud) {
    return input.localQuality > 0
      ? { target: 'local', reason: 'Confidentialité : intelligence intégrée légère + RAG + outils, sans application externe.', score: Math.round(localScore) }
      : { target: 'rules', reason: 'Confidentialité et pas de modèle local : moteurs déterministes BeatCrew.', score: 50 };
  }
  if (lowBattery && input.localQuality >= input.qualityNeed - 8) {
    return { target: 'local', reason: 'Énergie : batterie faible, local/cache/règles prioritaires.', score: Math.round(localScore) };
  }
  if (localScore >= cloudScore - 3) {
    return { target: 'local', reason: 'Qualité intégrée mesurée suffisante avec mémoire/outils, latence et confidentialité meilleures.', score: Math.round(localScore) };
  }
  if (input.cloudQuality >= input.qualityNeed) {
    return { target: 'cloud', reason: 'Renfort cloud gratuit ponctuel pour raisonnement lourd non sensible/autorisé ; résultat à distiller dans le cache local.', score: Math.round(cloudScore) };
  }
  return { target: 'rules', reason: 'Aucun moteur IA au niveau demandé : ensemble local déterministe + critique.', score: 50 };
}

/** Vote d'ensemble : critique/vérificateur pondérés plus fort. */
export function ensembleDecision(votes: Array<{ agent: AgentId; choice: string; confidence: number }>): { choice: string; score: number; dissent: string[] } {
  const weights: Partial<Record<AgentId, number>> = { producer: 1.4, director: 1.3, critic: 1.6, mix: 1.1, master: 1.1 };
  const scores = new Map<string, number>();
  for (const vote of votes) {
    const w = (weights[vote.agent] ?? 1) * Math.max(0, Math.min(1, vote.confidence));
    scores.set(vote.choice, (scores.get(vote.choice) ?? 0) + w);
  }
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  return {
    choice: ranked[0]?.[0] ?? 'aucune décision',
    score: Math.round((ranked[0]?.[1] ?? 0) * 100) / 100,
    dissent: ranked.slice(1).map(([choice]) => choice),
  };
}


/* ------------------------------------------- socle intégré mesurable */

/**
 * Embedding lexical minuscule et déterministe (hashing trick), sans modèle,
 * sans téléchargement et sans application parallèle. Il complète le RAG
 * lexical ; tout vrai embedding embarqué devra le battre en benchmark et
 * tenir dans maxEmbeddedModelMb.
 */
export function tinyHashEmbedding(text: string, dimensions = 64): number[] {
  const dims = Math.max(16, Math.min(256, Math.floor(dimensions)));
  const vector = new Array<number>(dims).fill(0);
  for (const token of ragTokens(text)) {
    let hash = 2166136261;
    for (let i = 0; i < token.length; i++) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const index = Math.abs(hash) % dims;
    vector[index] += (hash & 1) === 0 ? 1 : -1;
  }
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vector.map((v) => Math.round((v / norm) * 10000) / 10000);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  // Dimensions différentes = modèles d'embeddings différents
  // (e5-small 384 / base 768 / large 1024) : jamais de cosinus
  // tronqué silencieusement faux, le lexical décide seul.
  if (a.length !== b.length) return 0;
  const length = a.length;
  let dot = 0;
  for (let i = 0; i < length; i++) dot += a[i] * b[i];
  return Math.round(dot * 10000) / 10000;
}

export interface PersonalSignal {
  tag: string;
  liked: number;
  disliked: number;
  completions: number;
  skips: number;
}

/** Apprentissage personnel statistique compact : aucun entraînement lourd. */
export function personalTagScores(signals: PersonalSignal[]): Array<{ tag: string; score: number; confidence: number }> {
  return signals.map((signal) => {
    const positive = Math.max(0, signal.liked) * 2 + Math.max(0, signal.completions);
    const negative = Math.max(0, signal.disliked) * 2 + Math.max(0, signal.skips);
    const total = positive + negative;
    // Lissage bayésien simple : peu de données = score proche de 50.
    const score = Math.round(((positive + 2) / (total + 4)) * 100);
    const confidence = Math.round((total / (total + 8)) * 100) / 100;
    return { tag: signal.tag.slice(0, 80), score, confidence };
  }).sort((a, b) => b.score - a.score || b.confidence - a.confidence);
}

export interface PrecomputeTask {
  id: string;
  label: string;
  estimatedMs: number;
  priority: number;
  requiresCharging?: boolean;
}

/** Précalcul incrémental : seulement en idle, tranches CPU bornées. */
export function planIncrementalPrecompute(
  tasks: PrecomputeTask[],
  input: { idle: boolean; batteryLevel: number | null; charging: boolean | null; budget?: EmbeddedIntelligenceBudget },
): { run: PrecomputeTask[]; deferred: PrecomputeTask[]; reason: string } {
  const budget = input.budget ?? EMBEDDED_INTELLIGENCE_BUDGET;
  const sorted = [...tasks].sort((a, b) => b.priority - a.priority);
  if (!input.idle) return { run: [], deferred: sorted, reason: 'Précalcul différé : BeatCrew est actif, audio/UI prioritaires.' };
  if (input.batteryLevel !== null && input.batteryLevel < budget.batterySaverBelow && !input.charging) {
    return { run: [], deferred: sorted, reason: 'Précalcul suspendu : batterie faible et appareil non branché.' };
  }
  const run: PrecomputeTask[] = [];
  const deferred: PrecomputeTask[] = [];
  let used = 0;
  for (const task of sorted) {
    if (task.requiresCharging && !input.charging) { deferred.push(task); continue; }
    if (used + Math.max(0, task.estimatedMs) <= budget.maxCpuSliceMs) {
      run.push(task);
      used += Math.max(0, task.estimatedMs);
    } else deferred.push(task);
  }
  return { run, deferred, reason: `Tranche idle bornée à ${budget.maxCpuSliceMs} ms CPU coopératif.` };
}

export function cloudDistillationCacheKey(input: { brief: string; agent: AgentId; contextTags: string[] }): string {
  const normalized = `${input.agent}|${ragTokens(input.brief).join(' ')}|${[...input.contextTags].sort().join(',')}`;
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `distilled:${input.agent}:${(hash >>> 0).toString(16)}`;
}

export interface EmbeddedPerformanceSample {
  cpuSliceMs: number;
  ramMb: number;
  embeddedModelMb: number;
  ragDocuments: number;
  cacheEntries: number;
}

export function evaluateEmbeddedBudget(
  sample: EmbeddedPerformanceSample,
  budget: EmbeddedIntelligenceBudget = EMBEDDED_INTELLIGENCE_BUDGET,
): { ok: boolean; violations: string[] } {
  const violations: string[] = [];
  if (sample.cpuSliceMs > budget.maxCpuSliceMs) violations.push(`CPU ${sample.cpuSliceMs} ms > ${budget.maxCpuSliceMs} ms/tranche`);
  if (sample.ramMb > budget.maxRamMb) violations.push(`RAM intelligence ${sample.ramMb} Mo > ${budget.maxRamMb} Mo`);
  if (sample.embeddedModelMb > budget.maxEmbeddedModelMb) violations.push(`Modèle embarqué ${sample.embeddedModelMb} Mo > ${budget.maxEmbeddedModelMb} Mo`);
  if (sample.ragDocuments > budget.maxRagDocuments) violations.push(`RAG ${sample.ragDocuments} docs > ${budget.maxRagDocuments}`);
  if (sample.cacheEntries > budget.maxCacheEntries) violations.push(`Cache ${sample.cacheEntries} entrées > ${budget.maxCacheEntries}`);
  return { ok: violations.length === 0, violations };
}
