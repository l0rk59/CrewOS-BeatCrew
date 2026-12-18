// Audit de complétude BeatCrew : fonctionnalités qui accompagnent
// Realistic Audio, cloud musique, CrewModel Runtime, CrewMesh et THE Brain.
// Onboarding, téléchargements modèles, file de génération, offline,
// diagnostics expurgés, backup/migrations/rollback et aide FR.

import type { CrewModel } from './model-runtime';
import { SECRET_KEY_RE as SECRET_KEY } from '../core/util';

export type CompletenessStatus = 'implemente' | 'partiel' | 'validation-appareil' | 'manuel-approbation';

export interface CompletenessItem {
  area: string;
  feature: string;
  status: CompletenessStatus;
  evidence: string;
  remaining: string;
}

// CI(area, feature, status, evidence, remaining) — lot E marge bundle.
const CI = (area: string, feature: string, status: CompletenessItem['status'], evidence: string, remaining: string): CompletenessItem =>
  ({ area, feature, status, evidence, remaining });
export const COMPLETENESS_MATRIX: CompletenessItem[] = [
  CI('Studio', 'Séquenceur, patterns, sections, song mode, transport, swing/humanisation', 'implemente', 'SequencerView/SongView + tests musique', 'Validation tactile Xiaomi et latence audio'),
  CI('Studio', 'Piano roll, édition notes, vélocités, gammes/tonalités, microtons cents/ornements éditables', 'implemente', 'PianoRollView + théorie musicale + ornaments rendus', 'Contrôleur MIDI physique'),
  CI('Studio', 'Pads, kits, drums synthétisés/modélisés, layering', 'implemente', 'PadsView + DSP drums/membranes', 'Écoute A/B kits'),
  CI('Studio', 'Sampler, slices, chromatic, soundfonts/banks, import quotas', 'implemente', 'SamplerView + soundfont/banks tests', 'Grosses banques réelles 1 To'),
  CI('Studio', 'Mixer, sends/returns, sidechain, automation, snapshots A/B', 'implemente', 'MixerView + rack effets', 'Surface de contrôle physique'),
  CI('Studio', 'Mastering, presets signature, QC, loudness/true-peak approximatifs', 'partiel', 'Audio Excellence + QC', 'LUFS/true-peak certifiés et écoute subjective'),
  CI('Studio', 'Exports WAV/MP3/stems/MIDI/MusicXML/DAW pack', 'implemente', 'ProjectView/files/DAW Bridge', 'FL Studio/Ableton/Reaper réels'),
  CI('Agents', '12 agents spécialisés, débat/critique, outils permissionnés, undo cycle', 'implemente', 'AgentsView + ai-tool-loop tests', 'Quotas/clés IA réels'),
  CI('Agents', 'Goût, signature, feedback, apprentissage contextuel', 'implemente', 'THE Brain + taste', 'Long terme avec usage réel de Lorenzo'),
  CI('Phases 2-5', 'MixCheck, DrumLab/BassLab/MelodyLab/ChordForge, ArrangementMap, RightsLedger, HearingGuard, SampleChopLab exécuteurs réels vers BeatCrew', 'implemente', 'module-executors + ExecutorPanels, application undo, tests', 'Validation écoute Xiaomi/PC'),
  CI('Phase 6', 'LAN, deep links, DAW, MIDI, automation, collaboration, sync licensing, voix, live, SDK', 'partiel', 'Protocoles/validations Studio OS', 'LAN/mDNS, temps réel et appareils physiques'),
  CI('Phase 7', 'Signature, originalité, Xiaomi control, carrière, audience, visuel, render, bandmates, legacy, contrôleurs, Open Crew', 'partiel', 'Exécuteurs locaux réels ou étiquette partiel honnête par module (reality)', 'Services externes et validation terrain'),
  CI('THE Brain', 'Perception, mémoires, monde studio, raisonnement, créativité, critique, apprentissage, action, langage, méta-cognition', 'implemente', 'THE Brain v1-v3 + benchmarks', 'Pas LLM frontière ni écoute humaine'),
  CI('Autonomie', 'Objectifs, missions, budgets, pause/kill switch source unique (arrête la crew auto), snapshot/rollback, approbations sensibles', 'implemente', 'autonomy-source + Autonomous Studio Mode', 'Arrière-plan Android prolongé'),
  CI('Spotify', 'TasteBridge métadonnées, seed rap FR, OAuth PKCE', 'partiel', 'Spotify TasteBridge', 'Client ID + redirect déclarés par Lorenzo dans son app Spotify, autorisation réelle sur Xiaomi/PC à valider'),
  CI('Ressources', 'ResourceHunter Openverse + Wikimedia sans clé CC0/CC-BY, quarantaine SHA-256, approbation 1 tap SampleVault, provenance', 'implemente', 'resourceHunter + tests parse/429/quarantaine/approbation', 'Validation réseau réel Xiaomi/PC'),
  CI('Audio/effets', 'Synthèse propre, sampler, reverb/delay/etc auto-assisté-manuel verrous', 'implemente', 'Audio Excellence + rack effets', 'Qualité subjective casque/enceintes/voiture'),
  CI('Runtime/cluster/cloud', 'CrewModel, CrewMesh PC+Android, cloud musique gratuit', 'partiel', 'Client WS LAN signé + contrats runtime testés en mocks', 'Serveur/pair réel, ponts natifs mDNS/runtime, comptes et modèles réels'),
  CI('DAW/MIDI', 'Web MIDI, MIDI Learn, CC, DAW guides/manifest', 'partiel', 'midi-input + DAW Bridge', 'Contrôleurs et DAW physiques'),
  CI('Packaging', 'Android APK/AAB, Windows NSIS/portable, CI, icônes, signature par secrets', 'partiel', 'docs/PACKAGING.md + runs CI réels verts, artefacts non signés', 'Keystore/signature, publication store'),
  CI('Accessibilité', 'ARIA, clavier, focus, responsive mobile/PC', 'partiel', 'Tests accessibilité + UI', 'Lecteur écran et tactile réels'),
  CI('Sécurité', 'Coffre secrets, imports hostiles, quotas, expurgation CrewLink/LAN/mesh/diagnostics', 'implemente', 'Tests sécurité/hostile-import', 'Audit externe avant publication large'),
  CI('Données', 'Autosave, IndexedDB/fichiers, migrations, backup/rollback, GC samples', 'partiel', 'State/db/files/sample-gc', 'Restauration complète et gros volumes réels'),
  CI('Sync CrewOS', 'CrewLink format 1, collections phases 2-8, secrets retirés, aller-retour', 'implemente', 'crewos.ts + tests CrewLink', 'Alignement final CrewOS phase 8 et synchro LAN réelle'),
  CI('Onboarding', 'Parcours premier lancement FR, choix autonomie, stockage, cluster, cloud', 'implemente', 'Checklist persistable + Studio OS', 'Test utilisateur Xiaomi/PC'),
  CI('Modèles', 'Catalogue GGUF/ONNX/LiteRT/ExecuTorch, licences, RAM, taille', 'implemente', 'Catalogue + états adaptateurs honnêtes (aucun modèle chargé sans pont sondé)', 'Pont natif llama.cpp/ONNX/LiteRT/ExecuTorch sur appareils'),
  CI('Modèles', 'Téléchargement reprenable, hash SHA-256, cache LRU, épinglage', 'partiel', 'Plan chunks/hash/cache testé', 'Téléchargeur natif arrière-plan Android/Windows'),
  CI('Cloud', 'Clés coffre système, quotas documentés auto + en-têtes rate-limit, fallback multi-fournisseurs, renfort consenti, sensible local', 'implemente', 'free-provider-gateway + free-cloud-auto tests', 'Comptes/clés réels de Lorenzo, quotas réels'),
  CI('Cloud', 'File génération, annulation, reprise, retry, quarantaine', 'implemente', 'File persistable testée', 'Webhooks fournisseurs selon endpoint'),
  CI('Offline', 'Socle intégré, projets/samples locaux, fallback sans réseau', 'implemente', 'THE Brain symbolique + DSP local', 'Test mode avion Xiaomi'),
  CI('Cluster', 'Worker, appairage, sécurité enveloppes, batterie/thermique, failover', 'partiel', 'Scheduler/worker + client WS LAN signé (HMAC, expiration, replay, heartbeat, file/checkpoints, reconnexion bornée) testés en mocks', 'Pair/serveur réel, mDNS natif absent, arrière-plan Android, validation Xiaomi/PC'),
  CI('Stockage', 'Niveaux 1 To, quotas, dédup, nettoyage sûr, synchro sélective', 'implemente', 'Intelligence storage', 'Espace réel Xiaomi/PC'),
  CI('Droits', 'Provenance, licences, quarantaine, blocage non commercial', 'implemente', 'Cloud/resources/RightsLedger CrewLink', 'Revue juridique si release commerciale'),
  CI('Import/export', 'DAW pack, MIDI, MusicXML, stems, WAV 16/24/32 float', 'implemente', 'DAW Bridge + exports existants', 'FL/Ableton/Reaper réels'),
  CI('Audio', 'Presets, A/B, undo, snapshots, freeze/bounce réversible', 'implemente', 'Realistic Audio + mixer snapshots + undo store', 'Écoute A/B aveugle Lorenzo'),
  CI('Effets', 'Auto/assisté/manuel, verrous paramètres, automation, MIDI Learn', 'implemente', 'Rack effets + THE Brain v3 guard', 'Contrôleur MIDI physique'),
  CI('Accessibilité', 'Labels ARIA, clavier, mobile/PC responsive, messages live', 'partiel', 'UI existante + tests accessibilité', 'Lecteur d’écran + tactile Xiaomi'),
  CI('Diagnostics', 'Rapport expurgé sans secrets, état runtime/cluster/stockage', 'implemente', 'Diagnostics completeness testés', 'Envoi support opt-in si souhaité'),
  CI('Backup', 'Manifest backup, migrations, rollback, restauration testable', 'partiel', 'Plan backup/migration testé', 'Restauration complète sur copie réelle'),
  CI('Aide', 'Aide FR intégrée par sujet', 'implemente', 'HELP_TOPICS_FR', 'Vidéos/tutoriels si Lorenzo veut'),
  CI('Tests', 'Parcours unitaires/intégration DSP/cloud/runtime/mesh/brain/CrewLink', 'implemente', 'Vitest', 'E2E appareils + DAW/MIDI physiques'),
];

export function completenessSummary(): Record<CompletenessStatus, number> & { total: number; percentImplemented: number } {
  const counts = { implemente: 0, partiel: 0, 'validation-appareil': 0, 'manuel-approbation': 0 };
  for (const item of COMPLETENESS_MATRIX) counts[item.status]++;
  return {
    ...counts,
    total: COMPLETENESS_MATRIX.length,
    percentImplemented: Math.round((counts.implemente / COMPLETENESS_MATRIX.length) * 100),
  };
}

/* -------------------------------------------------------------- onboarding */

export interface OnboardingState {
  version: 1;
  done: string[];
  autonomy: 'manuel' | 'assiste' | 'autonome-creatif' | 'autonome-studio';
  storageGb: number;
  clusterPlanned: boolean;
  cloudPlanned: boolean;
}

export const ONBOARDING_STEPS = [
  { id: 'bienvenue', label: 'Bienvenue et signature rap FR', help: 'Goût Spotify comme référence, sans copier un artiste.' },
  { id: 'autonomie', label: 'Choisir le niveau d’autonomie', help: 'Manuel, assisté ou autonome ; approbations sensibles toujours requises.' },
  { id: 'effets', label: 'Effets auto/assisté/manuel et verrous', help: 'Tu peux tout toucher ; verrouille ce que les agents ne doivent pas écraser.' },
  { id: 'stockage', label: 'Stockage Xiaomi 1 To', help: 'Mémoire intelligence par niveaux avec réserve libre.' },
  { id: 'modeles', label: 'Modèles locaux optionnels', help: 'Aucun runtime externe obligatoire ; téléchargements automatiques en arrière-plan (pausables, jamais sur données mobiles détectées) avec licence/hash.' },
  { id: 'cloud', label: 'Cloud musique gratuit optionnel', help: 'Endpoint personnel, quotas, licences, quarantaine.' },
  { id: 'cluster', label: 'Cluster PC + téléphones Android', help: 'Appairage, batterie/thermique, checkpoints/failover.' },
  { id: 'export', label: 'Exports DAW/MIDI/stems/WAV', help: 'Pack DAW et droits avant envoi.' },
  { id: 'backup', label: 'Backup et rollback', help: 'Archive formats ouverts + test de restauration.' },
] as const;

export function defaultOnboarding(): OnboardingState {
  return { version: 1, done: [], autonomy: 'assiste', storageGb: 1024, clusterPlanned: true, cloudPlanned: false };
}

export function normalizeOnboarding(raw: unknown): OnboardingState {
  const base = defaultOnboarding();
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return base;
  const r = raw as Partial<OnboardingState>;
  const valid = new Set(ONBOARDING_STEPS.map((s) => s.id));
  return {
    version: 1,
    done: Array.isArray(r.done) ? r.done.filter((id): id is string => typeof id === 'string' && valid.has(id as never)).slice(0, 32) : [],
    autonomy: ['manuel', 'assiste', 'autonome-creatif', 'autonome-studio'].includes(String(r.autonomy)) ? r.autonomy! : base.autonomy,
    storageGb: Math.max(16, Math.min(4096, Math.round(Number(r.storageGb) || base.storageGb))),
    clusterPlanned: Boolean(r.clusterPlanned),
    cloudPlanned: Boolean(r.cloudPlanned),
  };
}

export function nextOnboardingStep(state: OnboardingState): typeof ONBOARDING_STEPS[number] | null {
  return ONBOARDING_STEPS.find((step) => !state.done.includes(step.id)) ?? null;
}

/* --------------------------------------------------- téléchargement modèle */

export interface ModelDownloadPlan {
  allowed: boolean;
  chunks: number;
  chunkMb: number;
  resumeSupported: boolean;
  verifySha256: boolean;
  warnings: string[];
  steps: string[];
}

export function planModelDownload(input: {
  model: CrewModel;
  storageFreeGb: number;
  ramMb: number;
  wifi: boolean;
  charging: boolean | null;
  batteryLevel: number | null;
  licenseAccepted: boolean;
  commercialRelease: boolean;
}): ModelDownloadPlan {
  const warnings: string[] = [];
  if (!input.licenseAccepted) warnings.push('Licence du modèle non acceptée.');
  if (input.commercialRelease && input.model.commercialUse === 'blocked') warnings.push('Licence non commerciale bloquée pour release monétisée.');
  if (input.model.commercialUse === 'verify') warnings.push(input.model.license);
  if (input.model.sizeMb / 1024 > Math.max(0, input.storageFreeGb - 8)) warnings.push('Stockage insuffisant avec réserve de sécurité.');
  if (input.model.ramMb > input.ramMb * 0.65) warnings.push('RAM probablement insuffisante : choisir plus petit ou cluster.');
  if (!input.wifi && input.model.sizeMb > 250) warnings.push('Gros téléchargement hors Wi-Fi déconseillé.');
  if (input.batteryLevel !== null && input.batteryLevel < 0.3 && !input.charging) warnings.push('Batterie faible : brancher avant téléchargement/inférence.');
  if (!input.model.sha256) warnings.push('SHA-256 absent du catalogue : exiger le hash officiel avant installation.');
  const chunkMb = 16;
  return {
    allowed: !warnings.some((w) => /non acceptée|bloquée|insuffisant/.test(w)),
    chunks: Math.max(1, Math.ceil(input.model.sizeMb / chunkMb)),
    chunkMb,
    resumeSupported: true,
    verifySha256: true,
    warnings,
    steps: [
      'Vérifier licence et usage commercial',
      'Télécharger par chunks reprenables (Wi-Fi + charge recommandés)',
      'Vérifier SHA-256 avant activation',
      'Benchmark appareil puis choix adaptateur',
      'Cache LRU avec épinglage des modèles signature',
    ],
  };
}

/* ------------------------------------------------------- file de génération */

export type GenerationJobStatus = 'queued' | 'running' | 'paused' | 'cancelled' | 'quarantine' | 'done' | 'failed';

export interface GenerationJob {
  id: string;
  kind: 'cloud-music' | 'cluster-render' | 'stems' | 'inference' | 'realistic-render';
  title: string;
  status: GenerationJobStatus;
  progress: number;
  attempts: number;
  checkpoint: string;
  createdAt: string;
  updatedAt: string;
  error?: string;
}

export function enqueueGenerationJob(
  queue: GenerationJob[],
  job: Omit<GenerationJob, 'status' | 'progress' | 'attempts' | 'checkpoint' | 'createdAt' | 'updatedAt'>,
  now = new Date(),
): GenerationJob[] {
  if (queue.some((j) => j.id === job.id && !['cancelled', 'done', 'failed'].includes(j.status))) return queue;
  const next: GenerationJob = {
    ...job, status: 'queued', progress: 0, attempts: 0, checkpoint: 'queued',
    createdAt: now.toISOString(), updatedAt: now.toISOString(),
  };
  return [...queue, next].slice(-100);
}

export function transitionGenerationJob(
  queue: GenerationJob[],
  id: string,
  action: 'start' | 'pause' | 'resume' | 'cancel' | 'progress' | 'quarantine' | 'done' | 'fail' | 'retry',
  progress?: number,
  now = new Date(),
): GenerationJob[] {
  return queue.map((job) => {
    if (job.id !== id) return job;
    const base = { ...job, updatedAt: now.toISOString() };
    switch (action) {
      case 'start': return job.status === 'queued' || job.status === 'paused'
        ? { ...base, status: 'running', attempts: job.attempts + 1, checkpoint: job.checkpoint || 'running' } : job;
      case 'pause': return job.status === 'running' ? { ...base, status: 'paused', checkpoint: `paused-${Math.round(job.progress * 100)}` } : job;
      case 'resume': return job.status === 'paused' || job.status === 'failed'
        ? { ...base, status: 'queued', error: undefined } : job;
      case 'cancel': return ['done', 'quarantine'].includes(job.status) ? job : { ...base, status: 'cancelled', checkpoint: 'cancelled' };
      case 'progress': return job.status === 'running'
        ? { ...base, progress: Math.max(job.progress, Math.min(1, progress ?? job.progress)), checkpoint: `progress-${Math.round(Math.min(1, progress ?? 0) * 100)}` } : job;
      case 'quarantine': return { ...base, status: 'quarantine', progress: 1, checkpoint: 'quarantine-qc-droits' };
      case 'done': return job.status === 'quarantine' || job.status === 'running'
        ? { ...base, status: 'done', progress: 1, checkpoint: 'done' } : job;
      case 'fail': return { ...base, status: 'failed', error: 'Échec repris depuis checkpoint si possible.' };
      case 'retry': return job.status === 'failed' && job.attempts < 4
        ? { ...base, status: 'queued', error: undefined } : job;
      default: return job;
    }
  });
}

export function normalizeGenerationQueue(raw: unknown): GenerationJob[] {
  if (!Array.isArray(raw)) return [];
  const statuses: GenerationJobStatus[] = ['queued', 'running', 'paused', 'cancelled', 'quarantine', 'done', 'failed'];
  return raw.slice(-100).flatMap((item) => {
    if (typeof item !== 'object' || item === null) return [];
    const j = item as Partial<GenerationJob>;
    if (!j.id || !j.title || !j.kind) return [];
    return [{
      id: String(j.id).slice(0, 120),
      kind: j.kind,
      title: String(j.title).slice(0, 200),
      status: (statuses.includes(j.status as GenerationJobStatus)
        ? (j.status === 'running' ? 'paused' : j.status!) // reprise après fermeture
        : 'queued') as GenerationJobStatus,
      progress: Math.max(0, Math.min(1, Number(j.progress) || 0)),
      attempts: Math.max(0, Math.min(20, Math.round(Number(j.attempts) || 0))),
      checkpoint: String(j.checkpoint ?? 'queued').slice(0, 120),
      createdAt: String(j.createdAt ?? new Date(0).toISOString()),
      updatedAt: String(j.updatedAt ?? new Date(0).toISOString()),
      ...(j.error ? { error: String(j.error).slice(0, 300) } : {}),
    }];
  });
}

/* ------------------------------------------------------------- diagnostics */


export function redactDiagnostics(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[tronqué]';
  if (typeof value === 'string') return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  if (Array.isArray(value)) return value.slice(0, 64).map((v) => redactDiagnostics(v, depth + 1));
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>).slice(0, 64)) {
      out[key] = SECRET_KEY.test(key) ? '[expurgé]' : redactDiagnostics(v, depth + 1);
    }
    return out;
  }
  return value;
}

export function diagnosticsReport(input: Record<string, unknown>, now = new Date()): Record<string, unknown> {
  return {
    kind: 'beatcrew-diagnostics',
    version: 1,
    generatedAt: now.toISOString(),
    completeness: completenessSummary(),
    state: redactDiagnostics(input),
    note: 'Rapport expurgé : aucune clé, aucun token, aucun audio personnel.',
  };
}

/* ------------------------------------------------------- backup/migrations */

export interface BackupManifest {
  kind: 'beatcrew-backup';
  version: 1;
  createdAt: string;
  includes: string[];
  excludesSecrets: true;
  formats: string[];
  restoreSteps: string[];
  rollback: string;
}

export function backupManifest(now = new Date()): BackupManifest {
  return {
    kind: 'beatcrew-backup', version: 1, createdAt: now.toISOString(),
    includes: ['projets .beatcrew', 'samples licenciés', 'CrewLink', 'presets/effets verrous', 'mémoire THE Brain exportable', 'droits/provenance'],
    excludesSecrets: true,
    formats: ['beatcrew', 'crewlink.json', 'wav24', 'wav32f', 'midi', 'musicxml', 'json'],
    restoreSteps: [
      'Snapshot de l’état actuel avant restauration',
      'Importer dans un profil/projet de test',
      'Vérifier projets, samples, droits, effets verrouillés et QC',
      'Basculer seulement après validation',
    ],
    rollback: 'Rollback = restaurer le snapshot pré-migration ; les secrets restent dans le coffre système, jamais dans le backup.',
  };
}

export function migrationPlan(fromVersion: number, toVersion: number): {
  allowed: boolean; steps: string[]; warnings: string[];
} {
  const warnings: string[] = [];
  if (!Number.isInteger(fromVersion) || !Number.isInteger(toVersion) || fromVersion < 0 || toVersion < fromVersion) {
    warnings.push('Versions de migration invalides.');
  }
  if (toVersion - fromVersion > 3) warnings.push('Saut de version important : migrer par étapes avec snapshots.');
  return {
    allowed: warnings.length === 0 || toVersion > fromVersion,
    steps: [
      'Snapshot/backup formats ouverts',
      'Migration champ par champ avec valeurs par défaut sûres',
      'Validation CrewLink/projet/effets verrouillés',
      'Tests parcours + QC',
      'Rollback snapshot si validation échoue',
    ],
    warnings,
  };
}

export function offlineReadiness(input: {
  localBrain: boolean; localDsp: boolean; projectsLocal: boolean; samplesLocal: boolean;
  cloudConfigured: boolean; clusterOnline: boolean;
}): { ready: boolean; score: number; messageFr: string } {
  const checks = [input.localBrain, input.localDsp, input.projectsLocal, input.samplesLocal];
  const score = Math.round((checks.filter(Boolean).length / checks.length) * 100);
  return {
    ready: score >= 75,
    score,
    messageFr: score >= 75
      ? `Offline prêt (${score}/100) : composer, effets, THE Brain local et exports sans réseau${input.clusterOnline ? ', cluster LAN en bonus' : ''}.`
      : `Offline incomplet (${score}/100) : vérifier projets/samples locaux avant de couper le réseau.`,
  };
}

export const HELP_TOPICS_FR = [
  { id: 'effets', title: 'Effets auto, assisté, manuel', body: 'Auto laisse les agents régler reverb/delay/etc. Assisté propose. Manuel te donne tout. Verrouille un paramètre pour empêcher tout écrasement.' },
  { id: 'realiste', title: 'Audio réaliste', body: 'Cordes/membranes modélisées, multisamples licenciés, convolution et neural DSP léger. Le cloud/cluster sert aux textures lourdes.' },
  { id: 'cloud', title: 'Cloud musique gratuit', body: 'Configure ton endpoint personnel, vérifie licence et quota, résultat en quarantaine. Suno/Udio : import manuel seulement.' },
  { id: 'modeles', title: 'Modèles locaux', body: 'Aucun modèle externe obligatoire. GGUF/ONNX/LiteRT/ExecuTorch arrivent automatiquement en arrière-plan quand l’appareil les peut, avec licence, hash, RAM et cache ; pause dans Réglages → Packs de contenu.' },
  { id: 'cluster', title: 'Cluster PC + Android', body: 'Appaire le PC et 2 à 3 téléphones, branche-les si possible, surveille batterie/thermique. Les checkpoints permettent la reprise.' },
  { id: 'droits', title: 'Droits et provenance', body: 'Toute ressource externe passe par licence, provenance et quarantaine. Le non commercial est bloqué pour les releases monétisées.' },
  { id: 'backup', title: 'Backup et rollback', body: 'Exporte formats ouverts, teste la restauration, garde les secrets dans le coffre système.' },
] as const;
