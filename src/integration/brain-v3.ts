// THE Brain v3 BeatCrew : routage local / cluster / cloud gratuit.
// Choix selon qualité, coût, latence, licence, confidentialité, batterie
// et thermique. Les effets manuels verrouillés de Lorenzo sont intouchables :
// aucun routage automatique ne peut les écraser.

import type { EffectsMode } from './effects-rack';

export type BrainRouteKind = 'local-integrated' | 'local-model' | 'crewmesh-cluster' | 'cloud-free' | 'manual-import' | 'blocked';

export interface RouteOption {
  kind: BrainRouteKind;
  label: string;
  quality: number; // 0..100
  costUnits: number; // 0 = gratuit/local
  latencyMs: number;
  licenseOk: boolean;
  privacy: 'local' | 'lan' | 'cloud';
  available: boolean;
  reason: string;
}

export interface BrainV3Input {
  task: 'brief' | 'composition' | 'audio-generation' | 'stems' | 'mix-effects' | 'embeddings' | 'release';
  sensitivity: 'personal' | 'non-sensitive';
  commercialRelease: boolean;
  qualityNeed: number; // 0..100
  latencyBudgetMs: number;
  batteryLevel: number | null;
  charging: boolean | null;
  thermal: 'cool' | 'warm' | 'hot' | 'unknown';
  clusterNodesOnline: number;
  cloudConfigured: boolean;
  cloudQuotaRemaining: number;
  cloudLicenseConfirmed: boolean;
  localModelInstalled: boolean;
  effectsMode: EffectsMode;
  lockedEffectParams: string[];
}

export interface BrainV3Decision {
  route: BrainRouteKind;
  score: number;
  explanationFr: string;
  fallbackChain: BrainRouteKind[];
  options: Array<RouteOption & { score: number; rejected?: string }>;
  effectsGuard: string;
}

export function routeBrainV3(input: BrainV3Input): BrainV3Decision {
  const options: RouteOption[] = [
    {
      kind: 'local-integrated', label: 'THE Brain intégré local', quality: input.task === 'audio-generation' ? 62 : 80,
      costUnits: 0, latencyMs: 400, licenseOk: true, privacy: 'local', available: true,
      reason: 'Symbolique + physique + multisamples, hors ligne, PC faible OK.',
    },
    {
      kind: 'local-model', label: 'Modèle local CrewModel Runtime', quality: 86,
      costUnits: 0, latencyMs: 8000, licenseOk: true, privacy: 'local',
      available: input.localModelInstalled,
      reason: input.localModelInstalled ? 'GGUF/ONNX/LiteRT/ExecuTorch en cache.' : 'Aucun modèle local installé (opt-in).',
    },
    {
      kind: 'crewmesh-cluster', label: 'CrewMesh PC + Android', quality: 88,
      costUnits: 0, latencyMs: 15000, licenseOk: true, privacy: 'lan',
      available: input.clusterNodesOnline >= 2,
      reason: input.clusterNodesOnline >= 2
        ? `${input.clusterNodesOnline} nœuds en ligne : tâches réparties + checkpoints.`
        : 'Cluster incomplet : appairer PC + téléphones.',
    },
    {
      kind: 'cloud-free', label: 'Cloud musique/IA gratuit configuré', quality: 92,
      costUnits: 1, latencyMs: 45000,
      licenseOk: !input.commercialRelease || input.cloudLicenseConfirmed,
      privacy: 'cloud',
      available: input.cloudConfigured && input.cloudQuotaRemaining > 0,
      reason: !input.cloudConfigured
        ? 'Endpoint personnel non configuré.'
        : input.cloudQuotaRemaining <= 0
          ? 'Quota gratuit épuisé : aucun contournement.'
          : 'Renfort ponctuel non sensible, résultat en quarantaine + droits.',
    },
    {
      kind: 'manual-import', label: 'Import manuel (Suno/Udio/fichier)', quality: 90,
      costUnits: 0, latencyMs: 300000, licenseOk: input.cloudLicenseConfirmed,
      privacy: 'cloud', available: input.task === 'audio-generation',
      reason: 'Génération sur site officiel puis import ; aucun scraping.',
    },
  ];

  const scored = options.map((option) => {
    let score = option.quality;
    let rejected: string | undefined;
    if (!option.available) rejected = option.reason;
    if (!option.licenseOk) rejected = 'Licence non confirmée pour l’usage visé.';
    if (input.sensitivity === 'personal' && option.privacy === 'cloud') {
      rejected = 'Données personnelles/sensibles : cloud interdit par la politique hybride.';
    }
    if (option.latencyMs > input.latencyBudgetMs) score -= Math.min(35, (option.latencyMs - input.latencyBudgetMs) / 4000);
    score -= option.costUnits * 6;
    if (option.privacy === 'local') score += 7;
    if (option.privacy === 'lan') score += 4;
    if (input.qualityNeed >= 88 && option.quality < input.qualityNeed) score -= (input.qualityNeed - option.quality) * 1.4;
    if (input.batteryLevel !== null && input.batteryLevel < 0.25 && !input.charging
      && (option.kind === 'local-model' || option.kind === 'crewmesh-cluster')) {
      score -= 16;
    }
    if (input.thermal === 'hot' && option.kind === 'local-model') score -= 18;
    if (input.task === 'audio-generation' && option.kind === 'local-integrated') score -= 10;
    if (input.task === 'mix-effects' && option.kind === 'local-integrated') score += 12;
    return { ...option, score: Math.round(score), rejected };
  }).sort((a, b) => b.score - a.score);

  const usable = scored.filter((o) => !o.rejected);
  const winner = usable[0];
  const effectsGuard = input.lockedEffectParams.length
    ? `Effets ${input.effectsMode} : ${input.lockedEffectParams.length} paramètre(s) verrouillé(s) (${input.lockedEffectParams.slice(0, 6).join(', ')}) — aucun agent/routage ne peut les écraser.`
    : `Effets ${input.effectsMode} : aucun verrou actif ; les corrections manuelles de Lorenzo restent prioritaires et nourrissent l’apprentissage.`;

  if (!winner) {
    return {
      route: 'blocked', score: 0,
      explanationFr: 'Aucune route sûre : vérifier licence, quota, cluster ou rester en local intégré.',
      fallbackChain: ['local-integrated'],
      options: scored,
      effectsGuard,
    };
  }
  return {
    route: winner.kind,
    score: winner.score,
    explanationFr: `Route ${winner.label} (score ${winner.score}) : ${winner.reason} Qualité estimée ${winner.quality}/100, latence ~${Math.round(winner.latencyMs / 1000)} s, coût ${winner.costUnits} unité(s), confidentialité ${winner.privacy}.`,
    fallbackChain: usable.slice(1, 4).map((o) => o.kind),
    options: scored,
    effectsGuard,
  };
}
