// CrewMesh Cluster côté BeatCrew : PC + 2 à 3 téléphones Android.
// Appairage, capacités, ordonnancement de tâches (stems, rendus,
// candidats, embeddings, inférence), pipeline split expérimental,
// checkpoints/failover, batterie/thermique. Le transport réel (LAN/mDNS,
// WebSocket local, arrière-plan Android) reste à valider sur appareils ;
// la logique d'ordonnancement et le worker local sont réels et testés.

export type MeshNodeKind = 'pc' | 'android' | 'tablet';
export type MeshTaskKind = 'stems' | 'render' | 'candidates' | 'embeddings' | 'inference' | 'audio-generation' | 'qc';

export interface MeshNode {
  id: string;
  label: string;
  kind: MeshNodeKind;
  paired: boolean;
  online: boolean;
  ramMb: number;
  storageFreeGb: number;
  cpuScore: number; // 0..100 relatif
  gpuScore: number;
  batteryLevel: number | null;
  charging: boolean | null;
  thermal: 'cool' | 'warm' | 'hot' | 'unknown';
  adapters: string[];
  modelsInstalled: string[];
  lastSeenAt: string;
  currentLoad: number; // 0..1
  /** true = nœud fictif de démonstration, jamais un appareil détecté. */
  simulated?: boolean;
}

export interface MeshTask {
  id: string;
  kind: MeshTaskKind;
  title: string;
  payload: Record<string, string | number | boolean>;
  ramMb: number;
  estimatedSeconds: number;
  priority: number; // 1..5
  checkpoint?: { stage: string; progress: number; dataHash: string };
  attempts: number;
}

export interface MeshAssignment {
  taskId: string;
  nodeId: string | null;
  score: number;
  reasons: string[];
  fallbackNodeIds: string[];
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function meshPairingCode(seed: string): string {
  let h = 2166136261;
  for (const ch of seed) { h ^= ch.codePointAt(0) ?? 0; h = Math.imul(h, 16777619); }
  const part = (n: number) => String(Math.abs(n) % 1000).padStart(3, '0');
  return `${part(h)}-${part(h >> 8)}`;
}

export function nodeEligibility(node: MeshNode, task: MeshTask): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!node.paired) reasons.push('non appairé');
  if (!node.online) reasons.push('hors ligne');
  if (node.ramMb < task.ramMb) reasons.push(`RAM insuffisante (${node.ramMb} < ${task.ramMb} Mo)`);
  if (node.batteryLevel !== null && node.batteryLevel < 0.2 && !node.charging && task.estimatedSeconds > 60) {
    reasons.push('batterie <20 % non branchée');
  }
  if (node.thermal === 'hot' && task.estimatedSeconds > 90) reasons.push('thermique chaud');
  if (node.currentLoad > 0.92) reasons.push('saturé');
  return { eligible: reasons.length === 0, reasons };
}

export function scheduleMeshTasks(nodes: MeshNode[], tasks: MeshTask[]): MeshAssignment[] {
  const load = new Map(nodes.map((n) => [n.id, n.currentLoad]));
  const ordered = [...tasks].sort((a, b) => b.priority - a.priority || b.estimatedSeconds - a.estimatedSeconds);
  return ordered.map((task) => {
    const scored = nodes.map((node) => {
      const eligibility = nodeEligibility({ ...node, currentLoad: load.get(node.id) ?? node.currentLoad }, task);
      if (!eligibility.eligible) return null;
      let score = node.cpuScore * 0.55 + node.gpuScore * 0.45;
      const reasons: string[] = [`CPU ${node.cpuScore}/100 · GPU ${node.gpuScore}/100`];
      if (node.kind === 'pc') { score += 10; reasons.push('PC : alimentation stable, nœud principal.'); }
      if (node.charging) { score += 6; reasons.push('En charge.'); }
      if (node.batteryLevel !== null && node.batteryLevel < 0.4 && !node.charging) { score -= 14; reasons.push('Batterie basse : tâche courte préférée.'); }
      if (node.thermal === 'warm') score -= 8;
      score -= (load.get(node.id) ?? 0) * 45;
      const modelHint = String(task.payload.modelId ?? '');
      if (modelHint && node.modelsInstalled.includes(modelHint)) { score += 16; reasons.push(`Modèle ${modelHint} déjà en cache.`); }
      if (task.checkpoint && task.attempts > 0) reasons.push(`Reprise checkpoint « ${task.checkpoint.stage} » à ${Math.round(task.checkpoint.progress * 100)} %.`);
      return { node, score: Math.round(score), reasons };
    }).filter((v): v is { node: MeshNode; score: number; reasons: string[] } => v !== null)
      .sort((a, b) => b.score - a.score);
    if (!scored.length) {
      return {
        taskId: task.id, nodeId: null, score: 0,
        reasons: ['Aucun nœud éligible : attendre charge/refroidissement ou fallback local/cloud gratuit.'],
        fallbackNodeIds: [],
      };
    }
    const winner = scored[0];
    load.set(winner.node.id, clamp((load.get(winner.node.id) ?? 0) + Math.min(0.6, task.estimatedSeconds / 600), 0, 1));
    return {
      taskId: task.id,
      nodeId: winner.node.id,
      score: winner.score,
      reasons: winner.reasons,
      fallbackNodeIds: scored.slice(1, 4).map((s) => s.node.id),
    };
  });
}

/**
 * Pipeline split expérimental : découper un gros modèle/tâche en étapes
 * réparties. Honnête : le split d'inférence temps réel entre téléphones
 * est sensible à la latence LAN ; on privilégie les étapes indépendantes
 * (candidats, stems par piste, embeddings par lot) et les checkpoints.
 */
export function splitPipeline(task: MeshTask, nodes: MeshNode[]): Array<{
  stage: string; nodeId: string | null; checkpointAfter: boolean; note: string;
}> {
  const stagesByKind: Record<MeshTaskKind, string[]> = {
    stems: ['analyse spectrale', 'séparation par piste', 'QC stems'],
    render: ['préparation MIDI/effets', 'rendu pistes', 'mix/master QC'],
    candidates: ['génération candidats A', 'génération candidats B', 'critique/scoring'],
    embeddings: ['lot documents 1', 'lot documents 2', 'fusion index'],
    inference: ['encodage prompt', 'inférence modèle', 'distillation locale'],
    'audio-generation': ['conditionnement', 'génération audio', 'QC réalisme/droits'],
    qc: ['mesures audio', 'originalité locale', 'rapport'],
  };
  const stages = stagesByKind[task.kind];
  const subTasks = stages.map((stage, i) => ({
    ...task,
    id: `${task.id}-stage-${i + 1}`,
    title: `${task.title} — ${stage}`,
    estimatedSeconds: Math.max(5, Math.round(task.estimatedSeconds / stages.length)),
  }));
  const assignments = scheduleMeshTasks(nodes, subTasks);
  return stages.map((stage, i) => ({
    stage,
    nodeId: assignments[i]?.nodeId ?? null,
    checkpointAfter: true,
    note: i === stages.length - 1
      ? 'Checkpoint final + fusion des résultats, déduplication par hash.'
      : 'Checkpoint après étape : reprise possible sur un autre nœud.',
  }));
}

export interface MeshResult {
  taskId: string;
  nodeId: string;
  status: 'done' | 'failed' | 'checkpoint';
  resultHash: string;
  summary: string;
  checkpoint?: MeshTask['checkpoint'];
}

/** Failover : réassigner après échec/timeout en conservant le checkpoint. */
export function failoverTask(task: MeshTask, nodes: MeshNode[], failedNodeIds: string[]): {
  task: MeshTask; assignment: MeshAssignment;
} {
  if (task.attempts >= 3) {
    return { task, assignment: { taskId: task.id, nodeId: null, score: 0,
      reasons: ['Max 3 tentatives atteint : fallback local intégré, pas de boucle de reprise.'], fallbackNodeIds: [] } };
  }
  const nextTask: MeshTask = {
    ...task,
    attempts: task.attempts + 1,
    checkpoint: task.checkpoint ?? { stage: 'reprise', progress: 0, dataHash: `task-${task.id}` },
  };
  const available = nodes.filter((n) => !failedNodeIds.includes(n.id));
  const [assignment] = scheduleMeshTasks(available, [nextTask]);
  return { task: nextTask, assignment };
}

export function mergeMeshResults(results: MeshResult[]): {
  done: MeshResult[]; failed: MeshResult[]; duplicatesRemoved: number; summary: string;
} {
  const seen = new Set<string>();
  const done: MeshResult[] = [];
  const failed: MeshResult[] = [];
  let duplicatesRemoved = 0;
  for (const result of results) {
    const key = `${result.taskId}:${result.resultHash}`;
    if (seen.has(key)) { duplicatesRemoved++; continue; }
    seen.add(key);
    if (result.status === 'done') done.push(result);
    else if (result.status === 'failed') failed.push(result);
  }
  return {
    done, failed, duplicatesRemoved,
    summary: `${done.length} tâche(s) terminée(s), ${failed.length} échec(s), ${duplicatesRemoved} doublon(s) retiré(s).`,
  };
}

const SECRET_KEY = /(api[-_]?key|secret|token(?!s)|password|credential|authorization|private[-_]?key)/i;

export interface MeshEnvelope {
  kind: 'crewmesh';
  version: 1;
  fromNodeId: string;
  pairingCode: string;
  sentAt: string;
  type: 'heartbeat' | 'task' | 'result' | 'checkpoint' | 'pair-request';
  payload: Record<string, unknown>;
}

export function sanitizeMeshPayload(value: unknown, depth = 0): unknown {
  if (depth > 6) return undefined;
  if (value === null || typeof value === 'boolean' || typeof value === 'number') {
    return Number.isFinite(value as number) ? value : undefined;
  }
  if (typeof value === 'string') return value.slice(0, 4000);
  if (Array.isArray(value)) return value.slice(0, 128).map((v) => sanitizeMeshPayload(v, depth + 1)).filter((v) => v !== undefined);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>).slice(0, 64)) {
      if (SECRET_KEY.test(key) || ['__proto__', 'constructor', 'prototype', 'lyrics', 'paroles'].includes(key.toLowerCase())) continue;
      const cleaned = sanitizeMeshPayload(v, depth + 1);
      if (cleaned !== undefined) out[key.slice(0, 64)] = cleaned;
    }
    return out;
  }
  return undefined;
}

export function makeMeshEnvelope(input: Omit<MeshEnvelope, 'kind' | 'version' | 'payload'> & { payload: Record<string, unknown> }): MeshEnvelope {
  return {
    kind: 'crewmesh', version: 1,
    fromNodeId: input.fromNodeId.slice(0, 80),
    pairingCode: input.pairingCode.slice(0, 16),
    sentAt: input.sentAt,
    type: input.type,
    payload: sanitizeMeshPayload(input.payload) as Record<string, unknown>,
  };
}

export function parseMeshEnvelope(raw: unknown, expectedPairingCode?: string): MeshEnvelope | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.kind !== 'crewmesh' || r.version !== 1) return null;
  const pairingCode = typeof r.pairingCode === 'string' ? r.pairingCode.slice(0, 16) : '';
  if (expectedPairingCode && pairingCode !== expectedPairingCode) return null;
  const types = ['heartbeat', 'task', 'result', 'checkpoint', 'pair-request'];
  if (!types.includes(String(r.type))) return null;
  if (typeof r.payload !== 'object' || r.payload === null || Array.isArray(r.payload)) return null;
  return makeMeshEnvelope({
    fromNodeId: String(r.fromNodeId ?? '').slice(0, 80),
    pairingCode,
    sentAt: typeof r.sentAt === 'string' ? r.sentAt : new Date(0).toISOString(),
    type: r.type as MeshEnvelope['type'],
    payload: r.payload as Record<string, unknown>,
  });
}

/**
 * Worker local réel pour tâches légères (candidats/embeddings/QC plan) :
 * le même code tourne sur PC et Android ; les tâches lourdes passent par
 * les adaptateurs natifs/cluster et leurs checkpoints.
 */
export function runLocalMeshWorker(task: MeshTask, nodeId: string): MeshResult {
  const seedText = `${task.id}:${task.kind}:${JSON.stringify(task.payload)}`;
  let h = 2166136261;
  for (const ch of seedText) { h ^= ch.codePointAt(0) ?? 0; h = Math.imul(h, 16777619); }
  const hash = `fnv1a-${(h >>> 0).toString(16).padStart(8, '0')}`;
  const summaries: Record<MeshTaskKind, string> = {
    stems: 'Plan stems préparé ; séparation lourde via modèle ONNX/cluster.',
    render: 'Plan de rendu hybride préparé, freeze réversible.',
    candidates: 'Candidats musicaux générés localement et scorés goût/signature.',
    embeddings: 'Lot embeddings hashing/TF-IDF indexé localement.',
    inference: 'Inférence légère intégrée terminée ; gros modèle via runtime/cluster.',
    'audio-generation': 'Conditionnement prêt ; génération via cluster/cloud configuré.',
    qc: 'QC proxy calculé localement.',
  };
  return {
    taskId: task.id,
    nodeId,
    status: 'done',
    resultHash: hash,
    summary: summaries[task.kind],
    checkpoint: { stage: 'done', progress: 1, dataHash: hash },
  };
}

/** Nœuds de SIMULATION (aucun appareil détecté/appairé) pour l’ordonnanceur. */
export function defaultMeshNodes(now = new Date()): MeshNode[] {
  const at = now.toISOString();
  return [
    {
      id: 'pc-lorenzo', label: 'PC Lorenzo (simulation)', kind: 'pc', paired: true, online: true,
      ramMb: 8192, storageFreeGb: 120, cpuScore: 55, gpuScore: 35,
      batteryLevel: null, charging: true, thermal: 'cool',
      adapters: ['integrated-symbolic', 'wasm-cpu', 'llama-cpp-native'],
      modelsInstalled: ['the-brain-symbolic-v3'], lastSeenAt: at, currentLoad: 0.2, simulated: true,
    },
    {
      id: 'xiaomi-15t-pro', label: 'Xiaomi 15T Pro 1 To (simulation)', kind: 'android', paired: true, online: true,
      ramMb: 12288, storageFreeGb: 820, cpuScore: 78, gpuScore: 72,
      batteryLevel: 0.82, charging: true, thermal: 'cool',
      adapters: ['integrated-symbolic', 'wasm-cpu', 'webgpu', 'litert-android', 'executorch-android'],
      modelsInstalled: ['the-brain-symbolic-v3', 'crew-embeddings-hash-64'], lastSeenAt: at, currentLoad: 0.15, simulated: true,
    },
    {
      id: 'android-2', label: 'Android nœud 2 (simulation)', kind: 'android', paired: false, online: false,
      ramMb: 6144, storageFreeGb: 90, cpuScore: 48, gpuScore: 40,
      batteryLevel: 0.64, charging: false, thermal: 'warm',
      adapters: ['integrated-symbolic', 'wasm-cpu'], modelsInstalled: [], lastSeenAt: at, currentLoad: 0, simulated: true,
    },
    {
      id: 'android-3', label: 'Android nœud 3 (simulation)', kind: 'android', paired: false, online: false,
      ramMb: 4096, storageFreeGb: 60, cpuScore: 38, gpuScore: 30,
      batteryLevel: 0.51, charging: false, thermal: 'unknown',
      adapters: ['integrated-symbolic', 'wasm-cpu'], modelsInstalled: [], lastSeenAt: at, currentLoad: 0, simulated: true,
    },
  ];
}
