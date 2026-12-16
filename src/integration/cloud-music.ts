// Cloud musique gratuit/configurable côté BeatCrew.
// Aucun scraping, aucun bypass : endpoints personnels configurés par
// Lorenzo, import manuel pour Suno/Udio, MusicGen bloqué en commercial
// (licence non commerciale des poids), licences/quotas/provenance/Rights
// Ledger avant tout usage. Les offres gratuites changent : les conditions
// du fournisseur au moment de l'usage font foi.

export type CloudMusicProviderId =
  | 'ace-step' | 'stable-audio' | 'elevenlabs' | 'hf-endpoint'
  | 'musicgen' | 'suno-manual' | 'udio-manual';

export interface CloudMusicProvider {
  id: CloudMusicProviderId;
  label: string;
  mode: 'configurable-endpoint' | 'manual-import' | 'blocked-commercial';
  freePath: string;
  licenseNote: string;
  commercialUse: 'verify-terms' | 'blocked' | 'manual-verify';
  outputs: Array<'loop' | 'texture' | 'stem' | 'full-beat'>;
  warning: string;
}

export const CLOUD_MUSIC_PROVIDERS: CloudMusicProvider[] = [
  {
    id: 'ace-step', label: 'ACE-Step (endpoint personnel / HF Space)', mode: 'configurable-endpoint',
    freePath: 'Modèle ouvert à héberger sur un endpoint personnel ou un Space ; coût selon hébergement/quota.',
    licenseNote: 'Vérifier licence du modèle et des poids utilisés, conserver la provenance.',
    commercialUse: 'verify-terms', outputs: ['loop', 'texture', 'stem', 'full-beat'],
    warning: 'Endpoint personnel uniquement ; aucun contournement de quota.',
  },
  {
    id: 'stable-audio', label: 'Stable Audio (API/compte personnel)', mode: 'configurable-endpoint',
    freePath: 'Crédits/essai selon offre du moment ; sinon payant.',
    licenseNote: 'Droits d’usage selon plan et conditions Stability en vigueur.',
    commercialUse: 'verify-terms', outputs: ['loop', 'texture', 'stem'],
    warning: 'Ne pas supposer un gratuit permanent : vérifier quota et licence avant release.',
  },
  {
    id: 'elevenlabs', label: 'ElevenLabs Music/SFX (compte personnel)', mode: 'configurable-endpoint',
    freePath: 'Quota gratuit éventuel selon offre du moment.',
    licenseNote: 'Droits selon plan ; attention aux restrictions des plans gratuits.',
    commercialUse: 'verify-terms', outputs: ['loop', 'texture', 'stem'],
    warning: 'Vérifier si le plan gratuit autorise l’usage commercial visé.',
  },
  {
    id: 'hf-endpoint', label: 'Hugging Face Inference Endpoint personnel', mode: 'configurable-endpoint',
    freePath: 'Crédits/quotas éventuels ; endpoint dédié souvent payant à l’heure.',
    licenseNote: 'Licence propre à chaque modèle hébergé ; à enregistrer dans RightsLedger.',
    commercialUse: 'verify-terms', outputs: ['loop', 'texture', 'stem', 'full-beat'],
    warning: 'Choisir un modèle dont la licence autorise l’usage prévu.',
  },
  {
    id: 'musicgen', label: 'MusicGen / AudioCraft', mode: 'blocked-commercial',
    freePath: 'Code ouvert, mais poids sous licence non commerciale.',
    licenseNote: 'Poids MusicGen : CC-BY-NC — bloqué par défaut pour releases monétisées.',
    commercialUse: 'blocked', outputs: ['loop', 'texture'],
    warning: 'Expérimentation non commerciale seulement, jamais en release monétisée sans droits écrits.',
  },
  {
    id: 'suno-manual', label: 'Suno (import manuel)', mode: 'manual-import',
    freePath: 'Génération sur le site officiel avec le compte de Lorenzo, puis import du fichier.',
    licenseNote: 'Droits selon plan Suno au moment de la génération ; conserver preuve/plan.',
    commercialUse: 'manual-verify', outputs: ['loop', 'texture', 'stem', 'full-beat'],
    warning: 'Aucun scraping ni automatisation du site : import manuel seulement.',
  },
  {
    id: 'udio-manual', label: 'Udio (import manuel)', mode: 'manual-import',
    freePath: 'Génération sur le site officiel avec le compte de Lorenzo, puis import du fichier.',
    licenseNote: 'Droits selon plan Udio au moment de la génération ; conserver preuve/plan.',
    commercialUse: 'manual-verify', outputs: ['loop', 'texture', 'stem', 'full-beat'],
    warning: 'Aucun scraping ni automatisation du site : import manuel seulement.',
  },
];

export interface CloudMusicConfig {
  providerId: CloudMusicProviderId;
  endpointUrl?: string;
  model?: string;
  /** Jamais exporté dans CrewLink/logs ; lu depuis le coffre au moment de l'appel. */
  hasApiKey: boolean;
  monthlyQuotaUnits: number;
  usedUnits: number;
  commercialRelease: boolean;
  licenseConfirmed: boolean;
}

export interface CloudMusicDecision {
  allowed: boolean;
  route: 'cloud' | 'manual-import' | 'local-fallback' | 'cluster-fallback' | 'blocked';
  reasons: string[];
  remainingUnits: number;
}

export function cloudMusicDecision(config: CloudMusicConfig, units = 1): CloudMusicDecision {
  const provider = CLOUD_MUSIC_PROVIDERS.find((p) => p.id === config.providerId);
  const remainingUnits = Math.max(0, config.monthlyQuotaUnits - config.usedUnits);
  if (!provider) return { allowed: false, route: 'blocked', reasons: ['Fournisseur inconnu.'], remainingUnits };
  const reasons: string[] = [provider.licenseNote, provider.warning];
  if (provider.mode === 'blocked-commercial' && config.commercialRelease) {
    return { allowed: false, route: 'blocked', reasons: [...reasons, 'Bloqué : licence non commerciale pour une release monétisée.'], remainingUnits };
  }
  if (provider.mode === 'manual-import') {
    return {
      allowed: config.licenseConfirmed,
      route: 'manual-import',
      reasons: [...reasons, config.licenseConfirmed ? 'Import manuel autorisé, droits confirmés.' : 'Confirmer les droits du plan avant import.'],
      remainingUnits,
    };
  }
  if (!config.endpointUrl || !/^https:\/\//i.test(config.endpointUrl)) {
    return { allowed: false, route: 'local-fallback', reasons: [...reasons, 'Endpoint HTTPS personnel non configuré : fallback local/cluster.'], remainingUnits };
  }
  if (!config.hasApiKey) {
    return { allowed: false, route: 'local-fallback', reasons: [...reasons, 'Clé API absente du coffre : fallback local/cluster.'], remainingUnits };
  }
  if (remainingUnits < units) {
    return { allowed: false, route: 'cluster-fallback', reasons: [...reasons, 'Quota gratuit épuisé : fallback cluster/local, aucun contournement.'], remainingUnits };
  }
  if (config.commercialRelease && !config.licenseConfirmed) {
    return { allowed: false, route: 'blocked', reasons: [...reasons, 'Licence commerciale non confirmée : génération bloquée pour release monétisée.'], remainingUnits };
  }
  return { allowed: true, route: 'cloud', reasons, remainingUnits };
}

export interface CloudMusicJob {
  id: string;
  providerId: CloudMusicProviderId;
  prompt: string;
  output: 'loop' | 'texture' | 'stem' | 'full-beat';
  bpm?: number;
  key?: string;
  seconds: number;
  status: 'planned' | 'running' | 'quarantine' | 'approved' | 'blocked' | 'failed';
  provenance: string;
  license: string;
  quotaUnits: number;
  createdAt: string;
}

export function planCloudMusicJob(input: {
  config: CloudMusicConfig; prompt: string; output: CloudMusicJob['output'];
  bpm?: number; key?: string; seconds?: number; now?: Date;
}): { job: CloudMusicJob; decision: CloudMusicDecision } {
  const provider = CLOUD_MUSIC_PROVIDERS.find((p) => p.id === input.config.providerId)!;
  const decision = cloudMusicDecision(input.config, 1);
  const now = input.now ?? new Date();
  // Aucune parole demandée : instrumental explicite dans chaque prompt.
  const prompt = `${input.prompt.trim().slice(0, 600)} — instrumental only, no vocals, no lyrics`.slice(0, 700);
  return {
    decision,
    job: {
      id: `cloud-music-${now.getTime().toString(36)}`,
      providerId: input.config.providerId,
      prompt,
      output: input.output,
      bpm: input.bpm,
      key: input.key,
      seconds: Math.max(2, Math.min(120, input.seconds ?? 16)),
      status: decision.allowed ? 'planned' : 'blocked',
      provenance: `${provider.label} · ${input.config.model ?? 'modèle par défaut'} · compte personnel de Lorenzo`,
      license: provider.licenseNote,
      quotaUnits: 1,
      createdAt: now.toISOString(),
    },
  };
}

export interface CloudMusicResult {
  status: 'quarantine' | 'failed';
  audioUrl?: string;
  audioBase64?: string;
  message: string;
  rightsLedgerEntry: Record<string, string | number | boolean>;
}

/**
 * Appel endpoint personnel configurable (JSON générique type HF/ACE-Step).
 * La clé est fournie au moment de l'appel depuis le coffre, jamais stockée
 * ici ni journalisée. Réponse bornée, résultat en quarantaine obligatoire.
 */
export async function runCloudMusicJob(input: {
  config: CloudMusicConfig;
  job: CloudMusicJob;
  apiKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<CloudMusicResult> {
  const decision = cloudMusicDecision(input.config, input.job.quotaUnits);
  const rightsLedgerEntry = {
    provider: input.job.providerId,
    prompt: input.job.prompt,
    output: input.job.output,
    provenance: input.job.provenance,
    license: input.job.license,
    commercialRelease: input.config.commercialRelease,
    licenseConfirmed: input.config.licenseConfirmed,
    quotaUnits: input.job.quotaUnits,
    status: 'quarantine',
  };
  if (!decision.allowed || decision.route !== 'cloud') {
    return { status: 'failed', message: decision.reasons.join(' '), rightsLedgerEntry };
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, Math.min(180000, input.timeoutMs ?? 120000)));
  try {
    const response = await fetchImpl(input.config.endpointUrl!, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${input.apiKey}`,
      },
      body: JSON.stringify({
        inputs: input.job.prompt,
        prompt: input.job.prompt,
        model: input.config.model,
        bpm: input.job.bpm,
        key: input.job.key,
        duration_seconds: input.job.seconds,
        output: input.job.output,
        instrumental: true,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      return { status: 'failed', message: `Endpoint cloud : HTTP ${response.status}. Fallback local/cluster.`, rightsLedgerEntry };
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('audio/')) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > 64 * 1024 * 1024) return { status: 'failed', message: 'Audio cloud trop volumineux (>64 Mo), refusé.', rightsLedgerEntry };
      let binary = '';
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return { status: 'quarantine', audioBase64: btoa(binary), message: 'Audio reçu en quarantaine : QC, droits et écoute avant import.', rightsLedgerEntry };
    }
    const json = (await response.json()) as Record<string, unknown>;
    const audioUrl = typeof json.audio_url === 'string' ? json.audio_url
      : typeof json.url === 'string' ? json.url : undefined;
    const audioBase64 = typeof json.audio_base64 === 'string' && json.audio_base64.length < 90_000_000
      ? json.audio_base64 : undefined;
    if (!audioUrl && !audioBase64) {
      return { status: 'failed', message: 'Réponse cloud sans audio exploitable. Fallback local/cluster.', rightsLedgerEntry };
    }
    return { status: 'quarantine', audioUrl, audioBase64, message: 'Résultat cloud en quarantaine : QC, droits et écoute avant import.', rightsLedgerEntry };
  } catch (error) {
    return {
      status: 'failed',
      message: `Échec cloud (${error instanceof Error ? error.message : String(error)}). Fallback local/cluster.`,
      rightsLedgerEntry,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Import manuel Suno/Udio : fichier de Lorenzo + preuve de plan, quarantaine. */
export function manualImportCheck(input: {
  providerId: 'suno-manual' | 'udio-manual';
  fileName: string;
  bytes: number;
  planName: string;
  commercialRightsConfirmed: boolean;
}): { allowed: boolean; status: 'quarantine' | 'blocked'; reasons: string[] } {
  const reasons: string[] = [];
  if (!/\.(wav|mp3|flac|m4a|ogg)$/i.test(input.fileName)) reasons.push('Format audio non reconnu.');
  if (input.bytes <= 0 || input.bytes > 256 * 1024 * 1024) reasons.push('Taille de fichier hors limites.');
  if (!input.planName.trim()) reasons.push('Nom du plan fournisseur manquant pour la provenance.');
  if (!input.commercialRightsConfirmed) reasons.push('Droits commerciaux du plan non confirmés.');
  return {
    allowed: reasons.length === 0,
    status: reasons.length === 0 ? 'quarantine' : 'blocked',
    reasons: reasons.length ? reasons : ['Import manuel accepté en quarantaine : QC/originalité/écoute avant usage.'],
  };
}
