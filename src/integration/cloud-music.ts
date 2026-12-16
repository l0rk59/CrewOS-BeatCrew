// Cloud musique gratuit/configurable côté BeatCrew.
// Aucun scraping, aucun bypass : endpoints personnels configurés par
// Lorenzo, import manuel pour Suno/Udio, MusicGen bloqué en commercial
// (licence non commerciale des poids), licences/quotas/provenance/Rights
// Ledger avant tout usage. Les offres gratuites changent : les conditions
// du fournisseur au moment de l'usage font foi.
import { isLocalAiHost, normalizeAiBaseUrl, readBoundedBody } from './ai-gateway';

/** Hôtes officiels épinglés pour les fournisseurs nommés à clé. */
export const CLOUD_MUSIC_PINNED_HOSTS: Partial<Record<CloudMusicProviderId, string>> = {
  'stable-audio': 'api.stability.ai',
  elevenlabs: 'api.elevenlabs.io',
};

/** Endpoint normalisé (https, ou http local/LAN ; ni identifiants ni query). */
export function normalizeCloudMusicEndpoint(raw: unknown): string | null {
  return normalizeAiBaseUrl(raw);
}

/**
 * URL audio renvoyée par l'endpoint : https public uniquement, sans
 * identifiants, jamais un hôte local/privé (un endpoint compromis ne doit
 * pas faire télécharger l'app depuis le LAN). Elle reste en quarantaine.
 */
export function validateCloudAudioUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  if (isLocalAiHost(url.hostname)) return null;
  return url.href;
}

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
  // Quotas normalisés fail-closed : illisible/négatif = 0 restant.
  const quota = typeof config.monthlyQuotaUnits === 'number' && Number.isFinite(config.monthlyQuotaUnits)
    ? Math.max(0, Math.floor(config.monthlyQuotaUnits)) : 0;
  const used = typeof config.usedUnits === 'number' && Number.isFinite(config.usedUnits)
    ? Math.max(0, Math.floor(config.usedUnits)) : quota;
  const remainingUnits = Math.max(0, quota - used);
  const wanted = typeof units === 'number' && Number.isFinite(units) && units > 0 ? Math.ceil(units) : 1;
  // Consentements/licence stricts ; commercial inconnu = traité commercial.
  const licenseConfirmed = config.licenseConfirmed === true;
  const commercialRelease = config.commercialRelease !== false;
  if (!provider) return { allowed: false, route: 'blocked', reasons: ['Fournisseur inconnu.'], remainingUnits };
  const reasons: string[] = [provider.licenseNote, provider.warning];
  if (provider.mode === 'blocked-commercial' && commercialRelease) {
    return { allowed: false, route: 'blocked', reasons: [...reasons, 'Bloqué : licence non commerciale pour une release monétisée.'], remainingUnits };
  }
  if (provider.mode === 'manual-import') {
    return {
      allowed: licenseConfirmed,
      route: 'manual-import',
      reasons: [...reasons, licenseConfirmed ? 'Import manuel autorisé, droits confirmés.' : 'Confirmer les droits du plan avant import.'],
      remainingUnits,
    };
  }
  const endpoint = normalizeCloudMusicEndpoint(config.endpointUrl);
  if (!endpoint) {
    return { allowed: false, route: 'local-fallback', reasons: [...reasons, 'Endpoint personnel invalide ou non configuré (https requis hors réseau local, sans identifiants ni query) : fallback local/cluster.'], remainingUnits };
  }
  const pinnedHost = CLOUD_MUSIC_PINNED_HOSTS[config.providerId];
  if (pinnedHost && new URL(endpoint).hostname.toLowerCase() !== pinnedHost) {
    return { allowed: false, route: 'blocked', reasons: [...reasons, `Hôte refusé : la clé ${provider.label} ne part que vers ${pinnedHost} (host pinning).`], remainingUnits };
  }
  if (config.hasApiKey !== true) {
    return { allowed: false, route: 'local-fallback', reasons: [...reasons, 'Clé API absente du coffre : fallback local/cluster.'], remainingUnits };
  }
  if (remainingUnits < wanted) {
    return { allowed: false, route: 'cluster-fallback', reasons: [...reasons, 'Quota gratuit épuisé : fallback cluster/local, aucun contournement.'], remainingUnits };
  }
  if (commercialRelease && !licenseConfirmed) {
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
  if (!input.apiKey?.trim()) {
    return { status: 'failed', message: 'Clé API absente au moment de l’appel : aucun envoi. Fallback local/cluster.', rightsLedgerEntry };
  }
  const endpoint = normalizeCloudMusicEndpoint(input.config.endpointUrl)!;
  const fetchImpl = input.fetchImpl ?? fetch;
  const controller = new AbortController();
  // Le timeout couvre les en-têtes ET la lecture du corps (streamé, plafonné).
  const timer = setTimeout(() => controller.abort(), Math.max(1000, Math.min(180000, input.timeoutMs ?? 120000)));
  try {
    const body = JSON.stringify({
      inputs: input.job.prompt,
      prompt: input.job.prompt,
      model: input.config.model,
      bpm: input.job.bpm,
      key: input.job.key,
      duration_seconds: input.job.seconds,
      output: input.job.output,
      instrumental: true,
    });
    // Redirections même origine uniquement : la clé ne suit jamais un 30x
    // vers un autre hôte.
    let currentUrl = endpoint;
    let response: Response | null = null;
    for (let hop = 0; hop <= 3; hop++) {
      response = await fetchImpl(currentUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${input.apiKey.trim()}`,
        },
        body,
        redirect: 'manual',
        signal: controller.signal,
      });
      if (response.status < 300 || response.status >= 400) break;
      const location = response.headers?.get?.('location') ?? '';
      try { await response.body?.cancel(); } catch { /* déjà fermé */ }
      if (hop === 3 || !location) {
        return { status: 'failed', message: 'Redirection de l’endpoint cloud refusée (boucle ou sans destination). Fallback local/cluster.', rightsLedgerEntry };
      }
      let next: URL;
      try { next = new URL(location, currentUrl); } catch {
        return { status: 'failed', message: 'Redirection de l’endpoint cloud illisible : refusée.', rightsLedgerEntry };
      }
      if (next.origin !== new URL(currentUrl).origin || next.username || next.password) {
        return { status: 'failed', message: `Redirection vers ${next.host} refusée : la clé reste sur ${new URL(currentUrl).host}. Fallback local/cluster.`, rightsLedgerEntry };
      }
      currentUrl = next.href;
      response = null;
    }
    if (!response) return { status: 'failed', message: 'Redirection de l’endpoint cloud refusée.', rightsLedgerEntry };
    if (!response.ok) {
      try { await response.body?.cancel(); } catch { /* déjà fermé */ }
      return { status: 'failed', message: `Endpoint cloud : HTTP ${response.status}. Fallback local/cluster.`, rightsLedgerEntry };
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('audio/')) {
      const bytes = await readBoundedBody(response, 64 * 1024 * 1024, controller.signal);
      if (!bytes.length) return { status: 'failed', message: 'Audio cloud vide, refusé.', rightsLedgerEntry };
      let binary = '';
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return { status: 'quarantine', audioBase64: btoa(binary), message: 'Audio reçu en quarantaine : QC, droits et écoute avant import.', rightsLedgerEntry };
    }
    const jsonBytes = await readBoundedBody(response, 96 * 1024 * 1024, controller.signal);
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(new TextDecoder().decode(jsonBytes)) as Record<string, unknown>;
    } catch {
      return { status: 'failed', message: 'Réponse cloud illisible. Fallback local/cluster.', rightsLedgerEntry };
    }
    const rawAudioUrl = typeof json.audio_url === 'string' ? json.audio_url
      : typeof json.url === 'string' ? json.url : undefined;
    const audioUrl = rawAudioUrl ? validateCloudAudioUrl(rawAudioUrl) ?? undefined : undefined;
    if (rawAudioUrl && !audioUrl) {
      return { status: 'failed', message: 'audio_url refusée (https public sans identifiants ni hôte local/privé requis). Fallback local/cluster.', rightsLedgerEntry };
    }
    const rawBase64 = typeof json.audio_base64 === 'string' ? json.audio_base64 : undefined;
    const audioBase64 = rawBase64 && rawBase64.length <= 90_000_000
      && /^[A-Za-z0-9+/]+={0,2}$/.test(rawBase64) ? rawBase64 : undefined;
    if (rawBase64 && !audioBase64) {
      return { status: 'failed', message: 'audio_base64 refusé (format ou taille). Fallback local/cluster.', rightsLedgerEntry };
    }
    if (!audioUrl && !audioBase64) {
      return { status: 'failed', message: 'Réponse cloud sans audio exploitable. Fallback local/cluster.', rightsLedgerEntry };
    }
    return { status: 'quarantine', audioUrl, audioBase64, message: 'Résultat cloud en quarantaine : QC, droits et écoute avant import.', rightsLedgerEntry };
  } catch (error) {
    // Message générique : ni clé, ni URL d'endpoint, ni corps fournisseur.
    const detail = controller.signal.aborted
      ? 'délai dépassé (en-têtes ou corps)'
      : error instanceof Error && /anormalement grosse|plafond/.test(error.message)
        ? 'réponse trop volumineuse, lecture interrompue au plafond'
        : 'endpoint injoignable ou réponse interrompue';
    return {
      status: 'failed',
      message: `Échec cloud (${detail}). Fallback local/cluster.`,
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
