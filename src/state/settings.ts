import { CLAUDE_MODELS, DEFAULT_MAX_COST_PER_REQUEST_USD, DEFAULT_MODEL, sanitizeMaxCostPerRequestUsd, type Effort } from '../agents/claude/models';
import { secretGet, secretSet, secretStoreKind } from '../platform';
import { planKeyStorage } from './secret-storage';
import { DEFAULT_AI_GATEWAY, type AiPolicy, type AiProviderId } from '../integration/ai-gateway-config';
import { quarantineRaw } from './quarantine';
import { currentDeviceBudgetProfile } from '../integration/device-budgets';
import { isSubgenreId } from '../agents/subgenre-ids';
import { clamp } from '../core/util'; // clamp unique (lot inf12, factorisation bundle)

export type AgentMode = 'local' | 'claude' | 'gateway';

export interface Settings {
  apiKey: string;
  model: string;
  specialistModel: string;
  effort: Effort;
  specialistEffort: Effort;
  maxTurns: number;
  /** plafond de coût estimé par demande Claude, en USD ; 0 = aucun plafond (choix explicite) */
  maxCostPerRequestUsd: number;
  agentMode: AgentMode;
  metronome: boolean;
  /**
   * Nom d'artiste écrit dans les métadonnées des exports (WAV/MP3/
   * FLAC/un tap/pro/promo). Réglable dans Préférences ; vide = défaut
   * neutre « BeatCrew » (jamais un prénom codé en dur). Les
   * installations existantes d'avant ce réglage gardent « Lorenzo »
   * par migration douce (voir loadSettings) : rien ne change pour
   * elles tant que le champ n'est pas touché.
   */
  artistName: string;
  /** note names in the piano roll: C D E or Do Ré Mi */
  frenchNotes: boolean;
  /** the crew may play the recorded instruments and kits of the imported banks */
  useBanks: boolean;
  /**
   * Consentement explicite à garder la clé API sans vrai coffre système
   * (en clair dans le localStorage, ou obfusquée basic_text sous Linux),
   * coché dans les réglages après l'avertissement (audit S4). Sans lui, la
   * clé reste en mémoire pour la session seulement.
   */
  clearKeyConsent?: boolean;
  lastProjectId?: string;
  /** AI Gateway CrewOS : IA gratuite locale/cloud, hybride par défaut */
  aiGatewayEnabled: boolean;
  aiPolicy: AiPolicy;
  aiProvider: AiProviderId;
  aiBaseUrl: string;
  aiModel: string;
  /** clé du fournisseur cloud gratuit, même coffre/consentement que la clé Claude */
  aiApiKey: string;
  aiClearKeyConsent?: boolean;
  /** Renfort cloud gratuit consenti (hybride par défaut, sensible = local). */
  freeCloudReinforcement: boolean;
  /** Autonomous Studio Mode : 0 manuel … 4 studio autonome borné */
  autonomyLevel: 0 | 1 | 2 | 3 | 4;
  /**
   * Crew autonome à l'ouverture (défaut : activée). À l'ouverture de
   * l'app, les agents créent d'eux-mêmes un morceau complet (proposition
   * séparée si un projet est en cours, jamais d'écrasement), au plus une
   * fois par jour, app ouverte uniquement. Pause possible à tout moment
   * depuis la bannière d'accueil ou les réglages.
   */
  autoCrew: boolean;
  /**
   * Téléchargement automatique des packs de contenu et des modèles IA
   * locale (défaut : activé, demande de Lorenzo 2026-12-17 « sa serait
   * bien que ce soit fait en automatique »). En arrière-plan dès
   * l'ouverture, progression discrète, pause/annulation faciles,
   * reprise après coupure, jamais sur données mobiles détectées ni
   * économie de données sans son feu vert explicite.
   */
  autoDownloads: boolean;
  /** Palier de contenu visé par le téléchargement automatique. */
  autoDownloadTier: 'essentiel' | 'monde' | 'complet';
  /** Local Intelligence Max : RAG/outils/benchmarks locaux prioritaires */
  localIntelligenceEnabled: boolean;
  /** Spotify TasteBridge : Client ID public de l'app Spotify de Lorenzo */
  spotifyClientId: string;
  spotifyRedirectUri: string;
  /** Stockage intelligence Xiaomi 1 To / PC, budgets configurables en Go */
  intelligenceDeviceCapacityGb: number;
  intelligenceReserveFreeGb: number;
  intelligenceHotGb: number;
  intelligenceWarmGb: number;
  intelligenceColdGb: number;
  /**
   * Verrou de style de Lorenzo : sous-genre + intensité fixés à sa
   * guise, respectés par la crew autonome et les générations (le
   * prompt/goût/rotation ne les écrasent pas). Absent = automatique.
   */
  styleLock?: { subgenre: string; intensity: number };
}

const KEY = 'beatcrew.settings';

export const DEFAULT_SETTINGS: Settings = {
  apiKey: '',
  model: DEFAULT_MODEL,
  specialistModel: DEFAULT_MODEL,
  effort: 'high',
  specialistEffort: 'medium',
  maxTurns: 40,
  maxCostPerRequestUsd: DEFAULT_MAX_COST_PER_REQUEST_USD,
  agentMode: 'local',
  metronome: false,
  artistName: '',
  frenchNotes: true,
  // Consentement explicite requis avant tout envoi cloud (hybride
  // disponible en un tap dans Réglages, jamais présumé).
  freeCloudReinforcement: false,
  useBanks: true,
  aiGatewayEnabled: DEFAULT_AI_GATEWAY.enabled,
  aiPolicy: DEFAULT_AI_GATEWAY.policy,
  aiProvider: DEFAULT_AI_GATEWAY.provider,
  aiBaseUrl: DEFAULT_AI_GATEWAY.baseUrl,
  aiModel: DEFAULT_AI_GATEWAY.model,
  aiApiKey: '',
  autonomyLevel: 2,
  autoCrew: true,
  autoDownloads: true,
  autoDownloadTier: 'complet',
  localIntelligenceEnabled: true,
  spotifyClientId: '',
  spotifyRedirectUri: '',
  intelligenceDeviceCapacityGb: 1024,
  intelligenceReserveFreeGb: 128,
  intelligenceHotGb: 4,
  intelligenceWarmGb: 64,
  intelligenceColdGb: 384,
};

const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/**
 * Validation complète des réglages relus (audit R12), dans le même esprit
 * que normalizeProject : types vérifiés champ par champ, énumérations en
 * liste blanche, nombres bornés, champs inconnus abandonnés. L'UI borne à
 * la saisie, mais le stockage peut contenir n'importe quoi (ancienne
 * version, corruption, édition manuelle) et rien ne doit passer tel quel —
 * en particulier le plafond de coût Claude (un 0 explicite survit, le
 * reste retombe sur le défaut prudent) et le consentement de stockage de
 * la clé (vrai seulement s'il vaut exactement true ; absent, il reste
 * absent pour la migration douce de loadSettings ; présent mais illisible,
 * il vaut refus).
 */
const deviceIntelligence = currentDeviceBudgetProfile().intelligence;

export function normalizeSettings(raw: unknown): Settings {
  const p: Record<string, unknown> =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const model = (v: unknown): string =>
    typeof v === 'string' && CLAUDE_MODELS.some((m) => m.id === v) ? v : DEFAULT_MODEL;
  const effort = (v: unknown, fallback: Effort): Effort =>
    typeof v === 'string' && (EFFORTS as readonly string[]).includes(v) ? (v as Effort) : fallback;
  const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
  const num = (v: unknown, lo: number, hi: number, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fallback;
  const settings: Settings = {
    apiKey: typeof p.apiKey === 'string' ? p.apiKey.slice(0, 1024) : '',
    model: model(p.model),
    specialistModel: model(p.specialistModel),
    effort: effort(p.effort, DEFAULT_SETTINGS.effort),
    specialistEffort: effort(p.specialistEffort, DEFAULT_SETTINGS.specialistEffort),
    maxTurns:
      typeof p.maxTurns === 'number' && Number.isFinite(p.maxTurns)
        ? clamp(Math.round(p.maxTurns), 5, 120)
        : DEFAULT_SETTINGS.maxTurns,
    maxCostPerRequestUsd: sanitizeMaxCostPerRequestUsd(p.maxCostPerRequestUsd),
    agentMode: p.agentMode === 'claude' ? 'claude' : p.agentMode === 'gateway' ? 'gateway' : 'local',
    metronome: bool(p.metronome, DEFAULT_SETTINGS.metronome),
    // Pas de trim ici : la saisie contrôlée perdrait l'espace en cours
    // (« Jean Luc » deviendrait « JeanLuc ») ; resolveArtistName trimme.
    artistName: typeof p.artistName === 'string' ? p.artistName.slice(0, 120) : '',
    frenchNotes: p.frenchNotes !== false, // Do Ré Mi par défaut ; seul un choix explicite repasse en C D E
    freeCloudReinforcement: p.freeCloudReinforcement === true,
    useBanks: bool(p.useBanks, DEFAULT_SETTINGS.useBanks),
    aiGatewayEnabled: bool(p.aiGatewayEnabled, DEFAULT_SETTINGS.aiGatewayEnabled),
    aiPolicy: (['hybrid', 'local', 'cloud', 'ask'] as const).includes(p.aiPolicy as AiPolicy)
      ? (p.aiPolicy as AiPolicy)
      : DEFAULT_SETTINGS.aiPolicy,
    aiProvider: (['ollama', 'lmstudio', 'groq', 'openrouter', 'custom'] as const).includes(p.aiProvider as AiProviderId)
      ? (p.aiProvider as AiProviderId)
      : DEFAULT_SETTINGS.aiProvider,
    // L'adresse est validée avant tout appel (normalizeAiBaseUrl) ; ici on
    // garde la saisie en cours, sinon taper une URL serait impossible.
    aiBaseUrl: typeof p.aiBaseUrl === 'string' ? p.aiBaseUrl.trim().slice(0, 512) : DEFAULT_SETTINGS.aiBaseUrl,
    aiModel: typeof p.aiModel === 'string' ? p.aiModel.trim().slice(0, 200) : '',
    aiApiKey: typeof p.aiApiKey === 'string' ? p.aiApiKey.slice(0, 1024) : '',
    autonomyLevel: ([0, 1, 2, 3, 4] as const).includes(p.autonomyLevel as 0 | 1 | 2 | 3 | 4)
      ? (p.autonomyLevel as 0 | 1 | 2 | 3 | 4) : DEFAULT_SETTINGS.autonomyLevel,
    // Absent (anciens réglages) = activée : l'automatique est le défaut.
    autoCrew: p.autoCrew !== false,
    // Absent = activé (zéro geste par défaut) ; seul un refus explicite coupe.
    autoDownloads: p.autoDownloads !== false,
    autoDownloadTier: (['essentiel', 'monde', 'complet'] as const).includes(p.autoDownloadTier as 'essentiel' | 'monde' | 'complet')
      ? (p.autoDownloadTier as 'essentiel' | 'monde' | 'complet') : DEFAULT_SETTINGS.autoDownloadTier,
    localIntelligenceEnabled: bool(p.localIntelligenceEnabled, DEFAULT_SETTINGS.localIntelligenceEnabled),
    spotifyClientId: typeof p.spotifyClientId === 'string' ? p.spotifyClientId.trim().slice(0, 128) : '',
    spotifyRedirectUri: typeof p.spotifyRedirectUri === 'string' ? p.spotifyRedirectUri.trim().slice(0, 512) : '',
    // Tiers absents (nouvelle installation / anciens réglages) : profil
    // de CET appareil, pas les 1 To du Xiaomi imposés à un PC faible.
    intelligenceDeviceCapacityGb: num(p.intelligenceDeviceCapacityGb, 16, 4096, deviceIntelligence.deviceCapacityGb),
    intelligenceReserveFreeGb: num(p.intelligenceReserveFreeGb, 8, 2048, deviceIntelligence.reserveFreeGb),
    intelligenceHotGb: num(p.intelligenceHotGb, 0.1, 1024, deviceIntelligence.hotGb),
    intelligenceWarmGb: num(p.intelligenceWarmGb, 0.1, 2048, deviceIntelligence.warmGb),
    intelligenceColdGb: num(p.intelligenceColdGb, 0.1, 4096, deviceIntelligence.coldGb),
  };
  if (p.clearKeyConsent !== undefined) settings.clearKeyConsent = p.clearKeyConsent === true;
  if (p.aiClearKeyConsent !== undefined) settings.aiClearKeyConsent = p.aiClearKeyConsent === true;
  if (typeof p.lastProjectId === 'string' && p.lastProjectId) settings.lastProjectId = p.lastProjectId.slice(0, 200);
  const lock = typeof p.styleLock === 'object' && p.styleLock !== null && !Array.isArray(p.styleLock)
    ? p.styleLock as Record<string, unknown> : null;
  if (lock && typeof lock.subgenre === 'string' && isSubgenreId(lock.subgenre)) {
    settings.styleLock = {
      subgenre: lock.subgenre,
      intensity: num(lock.intensity, 0, 1, 0.7),
    };
  }
  return settings;
}

export function loadSettings(): Settings {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as unknown;
    const settings = normalizeSettings(parsed);
    // Migration douce artiste (audit vécu) : une installation qui avait
    // déjà des réglages exportait sous « Lorenzo » codé en dur ; on le
    // garde comme valeur réglable au lieu de changer ses tags en
    // silence. Nouvelle installation (aucun réglage) = défaut neutre.
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      && !('artistName' in parsed)) {
      settings.artistName = 'Lorenzo';
    }
    // Migration douce (audit S4) : une clé déjà gardée en clair par une
    // version précédente reste gardée — l'utilisateur l'avait saisie, même
    // si l'avertissement d'alors était discret. L'écran des réglages montre
    // désormais l'avertissement en permanence, avec effacement en un clic ;
    // toute NOUVELLE clé sans coffre exige le consentement explicite.
    if (settings.apiKey && settings.clearKeyConsent === undefined) settings.clearKeyConsent = true;
    return settings;
  } catch {
    // Réglages illisibles : quarantaine (clés API expurgées — la copie ne
    // doit jamais dupliquer un secret) avant que le prochain saveSettings
    // n'écrase l'original avec les valeurs par défaut.
    if (raw) {
      quarantineRaw(KEY, raw, 'Réglages illisibles (JSON corrompu), repartis sur les valeurs par défaut.', (text) =>
        text.replace(/"(apiKey|aiApiKey)"\s*:\s*"[^"]*"/g, '"$1":"[expurgé]"'),
      );
    }
    return { ...DEFAULT_SETTINGS };
  }
}

const SECRET = 'anthropic-api-key';
const AI_SECRET = 'ai-gateway-api-key';

let onSecretSaveError: (() => void) | null = null;

/** Prévenu quand le coffre système refuse d'enregistrer la clé (jamais de repli en clair). */
export function setSecretSaveErrorHandler(fn: (() => void) | null): void {
  onSecretSaveError = fn;
}

let onSettingsSaveError: (() => void) | null = null;

/** Prévenu quand le localStorage refuse les réglages (quota plein) : jamais silencieux. */
export function setSettingsSaveErrorHandler(fn: (() => void) | null): void {
  onSettingsSaveError = fn;
}

/** Renvoie false si l'écriture localStorage a échoué (quota) — l'appelant peut le signaler. */
export function saveSettings(s: Settings): boolean {
  // Même validation qu'à la relecture : ce qui est écrit est déjà propre,
  // plafond de coût et consentements compris.
  const clean = normalizeSettings(s);
  const kind = secretStoreKind();
  const plan = planKeyStorage(kind, clean.apiKey, !!clean.clearKeyConsent);
  const aiPlan = planKeyStorage(kind, clean.aiApiKey, !!clean.aiClearKeyConsent);
  try {
    // Une clé ne touche le localStorage que dans le plan 'clear' (pas de
    // coffre + consentement explicite propre à cette clé). Dans tous les
    // autres cas, l'écriture ci-dessous efface aussi toute ancienne copie.
    localStorage.setItem(
      KEY,
      JSON.stringify({
        ...clean,
        apiKey: plan === 'clear' ? clean.apiKey : '',
        aiApiKey: aiPlan === 'clear' ? clean.aiApiKey : '',
      }),
    );
  } catch {
    onSettingsSaveError?.();
    return false;
  }
  const persist = (name: string, value: string, keyPlan: ReturnType<typeof planKeyStorage>) => {
    if (keyPlan === 'vault' || keyPlan === 'basic-vault') {
      // Écriture sérialisée + debounce côté platform.ts. Si le coffre échoue,
      // on prévient l'utilisateur : jamais de dégradation silencieuse vers le
      // clair (audit S4). La clé reste utilisable pour la session.
      void secretSet(name, value).then((ok) => {
        if (!ok) onSecretSaveError?.();
      });
    } else if ((keyPlan === 'erase' && kind !== 'none') || (keyPlan === 'memory-only' && kind === 'basic')) {
      // Effacement vérifié par relecture : une ancienne copie ne doit pas
      // ressusciter au prochain démarrage. Échec = alerte, jamais un
      // « effacé » de façade.
      void secretSet(name, '')
        .then(async (ok) => {
          const remaining = ok ? await secretGet(name) : 'inconnu';
          if (!ok || (remaining !== null && remaining !== '')) onSecretSaveError?.();
        })
        .catch(() => onSecretSaveError?.());
    }
  };
  persist(SECRET, clean.apiKey, plan);
  persist(AI_SECRET, clean.aiApiKey, aiPlan);
  return true;
}

/**
 * The API key from the system's encrypted store (desktop app, Android), if any.
 * En 'basic' (obfuscation), un consentement explicitement refusé
 * (false) ne charge PAS la copie coffre : décocher doit tenir au
 * redémarrage. Consentement absent (undefined) = migration douce,
 * l'appelant présume l'accord pour la clé existante et avertit.
 */
export async function loadSecretKey(clearConsent?: boolean): Promise<string | null> {
  if (secretStoreKind() === 'none') return null;
  if (secretStoreKind() === 'basic' && clearConsent === false) return null;
  return secretGet(SECRET);
}

/** La clé du fournisseur IA gratuit (AI Gateway), depuis le même coffre. */
export async function loadSecretAiKey(clearConsent?: boolean): Promise<string | null> {
  if (secretStoreKind() === 'none') return null;
  if (secretStoreKind() === 'basic' && clearConsent === false) return null;
  return secretGet(AI_SECRET);
}

/** Défaut neutre du tag artiste quand aucun nom n'est réglé. */
export const NEUTRAL_ARTIST_NAME = 'BeatCrew';

/**
 * Nom d'artiste effectif des exports : le réglage s'il est rempli,
 * sinon le défaut neutre. Jamais de prénom codé en dur dans un tag.
 */
export function resolveArtistName(settings?: Pick<Settings, 'artistName'>): string {
  const name = (settings ?? loadSettings()).artistName?.trim();
  return name || NEUTRAL_ARTIST_NAME;
}
