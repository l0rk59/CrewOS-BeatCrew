// Budgets par appareil (vague 5).
//
// Avant : un seul budget pour tout le monde — RAM cible 150 Mo, 32
// candidats, index 20 000 docs, et des tiers de stockage calés sur le
// Xiaomi 1 To même sur un PC faible. Ici, le profil est dérivé des
// capacités détectées (mobile/PC, RAM annoncée, cœurs) : téléphone
// puissant = budgets larges, PC faible = budgets prudents, inconnu =
// anciens défauts (aucune régression silencieuse). Aucune capacité
// n'est inventée : deviceMemory est plafonné par les navigateurs et
// l'étiquette le dit.

export interface DeviceCaps {
  /** true/false si connu, undefined si indétectable */
  mobile?: boolean;
  /** RAM annoncée en Go (deviceMemory, plafonnée par le navigateur) */
  ramGb?: number;
  cores?: number;
}

export interface DeviceBudgetProfile {
  id: 'xiaomi-large' | 'mobile' | 'pc-faible' | 'pc' | 'inconnu';
  label: string;
  ramMbTarget: number;
  cpuMsPerInteractiveTask: number;
  cpuMsPerBackgroundTask: number;
  embeddingDim: number;
  maxCachedAnswers: number;
  maxGenerationCandidates: number;
  maxIndexedDocsInMemory: number;
  /** tiers de stockage intelligence (Go) */
  intelligence: {
    deviceCapacityGb: number;
    reserveFreeGb: number;
    hotGb: number;
    warmGb: number;
    coldGb: number;
  };
}

const LEGACY: DeviceBudgetProfile = {
  id: 'inconnu',
  label: 'Appareil non détecté : budgets historiques prudents',
  ramMbTarget: 150,
  cpuMsPerInteractiveTask: 50,
  cpuMsPerBackgroundTask: 250,
  embeddingDim: 64,
  maxCachedAnswers: 500,
  maxGenerationCandidates: 32,
  maxIndexedDocsInMemory: 20000,
  intelligence: { deviceCapacityGb: 1024, reserveFreeGb: 128, hotGb: 4, warmGb: 64, coldGb: 384 },
};

export function deviceBudgetProfile(caps: DeviceCaps = {}): DeviceBudgetProfile {
  const { mobile, ramGb, cores } = caps;
  if (mobile === undefined && ramGb === undefined && cores === undefined) return LEGACY;
  const ram = ramGb ?? 0;
  const cpu = cores ?? 0;
  if (mobile && (ram >= 8 || cpu >= 8)) {
    return {
      ...LEGACY,
      id: 'xiaomi-large',
      label: 'Téléphone puissant (type Xiaomi 15T Pro) : stockage intelligence large, calcul borné batterie',
      ramMbTarget: 220,
      cpuMsPerBackgroundTask: 200,
      maxGenerationCandidates: 24,
      maxIndexedDocsInMemory: 30000,
    };
  }
  if (mobile) {
    return {
      id: 'mobile',
      label: 'Téléphone standard : budgets prudents, batterie d’abord',
      ramMbTarget: 110,
      cpuMsPerInteractiveTask: 40,
      cpuMsPerBackgroundTask: 150,
      embeddingDim: 64,
      maxCachedAnswers: 300,
      maxGenerationCandidates: 16,
      maxIndexedDocsInMemory: 10000,
      intelligence: { deviceCapacityGb: 256, reserveFreeGb: 32, hotGb: 2, warmGb: 24, coldGb: 96 },
    };
  }
  if ((ram > 0 && ram <= 4) || (cpu > 0 && cpu <= 4)) {
    return {
      id: 'pc-faible',
      label: 'PC faible : intelligence légère, aucun modèle lourd en parallèle',
      ramMbTarget: 120,
      cpuMsPerInteractiveTask: 50,
      cpuMsPerBackgroundTask: 200,
      embeddingDim: 64,
      maxCachedAnswers: 300,
      maxGenerationCandidates: 16,
      maxIndexedDocsInMemory: 12000,
      intelligence: { deviceCapacityGb: 256, reserveFreeGb: 48, hotGb: 2, warmGb: 24, coldGb: 96 },
    };
  }
  return {
    id: 'pc',
    label: 'PC standard : budgets confortables',
    ramMbTarget: 200,
    cpuMsPerInteractiveTask: 50,
    cpuMsPerBackgroundTask: 300,
    embeddingDim: 96,
    maxCachedAnswers: 800,
    maxGenerationCandidates: 40,
    maxIndexedDocsInMemory: 30000,
    intelligence: { deviceCapacityGb: 512, reserveFreeGb: 64, hotGb: 4, warmGb: 48, coldGb: 256 },
  };
}

/** Capacités du navigateur courant (undefined hors navigateur). */
export function detectDeviceCaps(): DeviceCaps {
  if (typeof navigator === 'undefined') return {};
  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } };
  const mobile = nav.userAgentData?.mobile
    ?? (/Android|iPhone|iPad|Mobile/i.test(nav.userAgent) ? true : false);
  return {
    mobile,
    ramGb: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
    cores: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined,
  };
}

export function currentDeviceBudgetProfile(): DeviceBudgetProfile {
  return deviceBudgetProfile(detectDeviceCaps());
}
