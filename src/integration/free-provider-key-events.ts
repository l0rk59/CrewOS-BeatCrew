// Invalidation croisée des clés free-provider-* (vague 5A).
//
// Une même clé vit à plusieurs endroits : coffre système
// `free-provider-<id>`, état React CrewOS (aiStore), clés de session
// BeatCrew (free-provider-ui) et repli clé AI Gateway (réglages
// BeatCrew, groq/openrouter). Effacer à un endroit doit invalider les
// autres, sinon la clé « effacée » ressuscite au prochain appel.
// Bus d'événements en mémoire (même page) : aucun secret ne transite,
// seulement l'identifiant fournisseur et l'origine de l'effacement.

export interface FreeProviderKeyErasedEvent {
  /** Identifiant free-provider (groq, openrouter-free, gemini, cloudflare). */
  providerId: string;
  source: 'settings' | 'crewos';
  /**
   * Portée de l'effacement (résidu vague 5) :
   * - 'full' (défaut) : effacement complet — coffre, session BeatCrew,
   *   état CrewOS et repli clé AI Gateway sont purgés ;
   * - 'vault-only' : purge de la seule copie coffre (décochage du
   *   consentement basic_text) — la clé reste en mémoire pour la session,
   *   comme promis à l'utilisateur. Les abonnés ne doivent alors PAS
   *   vider leurs copies de session ; seul un chargement coffre encore
   *   en cours ne doit pas la réinjecter (epoch aiStore).
   */
  scope?: 'full' | 'vault-only';
}

type Listener = (event: FreeProviderKeyErasedEvent) => void;
const listeners = new Set<Listener>();

export function onFreeProviderKeyErased(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function emitFreeProviderKeyErased(event: FreeProviderKeyErasedEvent): void {
  for (const listener of [...listeners]) {
    try { listener(event); } catch { /* un abonné cassé ne bloque pas l'effacement */ }
  }
}

/** free-provider id → id fournisseur CrewOS (aiStore), null si inconnu. */
export function crewosIdForFreeProvider(providerId: string): string | null {
  switch (providerId) {
    case 'groq': return 'groq';
    case 'openrouter-free': return 'openrouter';
    case 'gemini': return 'gemini';
    case 'cloudflare': return 'cloudflare';
    default: return null;
  }
}

/** Id fournisseur CrewOS → free-provider id, null si sans clé partagée. */
export function freeProviderIdForCrewos(providerId: string): string | null {
  switch (providerId) {
    case 'groq': return 'groq';
    case 'openrouter': return 'openrouter-free';
    case 'gemini': return 'gemini';
    case 'cloudflare': return 'cloudflare';
    default: return null;
  }
}

/**
 * Fournisseur free-provider correspondant à la clé AI Gateway des
 * réglages, ou null. Fournisseurs nommés groq/openrouter, plus le cas
 * 'custom' pointant exactement sur l'hôte épinglé Groq/OpenRouter
 * (même host pinning que ai-gateway : AI_PROVIDER_PINNED_HOSTS) : cette
 * clé-là est la même clé partagée, son effacement doit invalider en
 * croix aussi. Hôte exact seulement, jamais un sous-domaine approchant.
 */
export function freeProviderIdForGateway(gatewayProvider: string, baseUrl?: string): string | null {
  if (gatewayProvider === 'groq') return 'groq';
  if (gatewayProvider === 'openrouter') return 'openrouter-free';
  if (gatewayProvider === 'custom' && baseUrl) {
    let host: string;
    try { host = new URL(baseUrl).hostname.toLowerCase(); } catch { return null; }
    if (host === 'api.groq.com') return 'groq';
    if (host === 'openrouter.ai') return 'openrouter-free';
  }
  return null;
}

/**
 * Le repli « clé AI Gateway » des réglages BeatCrew ne concerne que
 * groq/openrouter (nommés, ou custom épinglé sur leur hôte) : effacer
 * ce fournisseur doit aussi effacer ce repli quand il vise le même
 * fournisseur, sinon il ressuscite la clé.
 */
export function shouldClearAiGatewayKey(
  freeProviderId: string, gatewayProvider: string, baseUrl?: string,
): boolean {
  return freeProviderIdForGateway(gatewayProvider, baseUrl) === freeProviderId;
}

/** Message honnête après un effacement depuis les Réglages. */
export function freeProviderEraseNote(
  outcome: 'erased' | 'vault-failed' | 'vault' | 'session',
  clearedGatewayFallback: boolean,
  /** false = aucun coffre sur cet appareil (mode 'none') : ne pas prétendre une purge/vérification coffre. */
  vaultPresent = true,
): string {
  if (outcome === 'vault-failed') {
    return '⚠ Effacement non confirmé par le coffre (relecture) : la clé peut encore être présente, réessaie. Session locale effacée, aucun succès prétendu.';
  }
  if (outcome !== 'erased') {
    return '⚠ Effacement non confirmé : réessaie, aucun succès prétendu.';
  }
  if (!vaultPresent) {
    return clearedGatewayFallback
      ? 'Clé effacée de la session, de l’état CrewOS et du repli clé AI Gateway. Aucun coffre sur cet appareil : il n’y avait pas de copie coffre à purger ni à vérifier.'
      : 'Clé effacée de la session et de l’état CrewOS. Aucun coffre sur cet appareil : il n’y avait pas de copie coffre à purger ni à vérifier.';
  }
  return clearedGatewayFallback
    ? 'Clé effacée du coffre (vérifié par relecture), de la session, de l’état CrewOS et du repli clé AI Gateway.'
    : 'Clé effacée du coffre (vérifié par relecture), de la session et de l’état CrewOS.';
}
