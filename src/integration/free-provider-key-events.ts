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
 * Le repli « clé AI Gateway » des réglages BeatCrew ne concerne que
 * groq/openrouter : effacer ce fournisseur doit aussi effacer ce repli
 * quand il vise le même fournisseur, sinon il ressuscite la clé.
 */
export function shouldClearAiGatewayKey(freeProviderId: string, gatewayProvider: string): boolean {
  return (freeProviderId === 'groq' && gatewayProvider === 'groq')
    || (freeProviderId === 'openrouter-free' && gatewayProvider === 'openrouter');
}

/** Message honnête après un effacement depuis les Réglages. */
export function freeProviderEraseNote(
  outcome: 'erased' | 'vault-failed' | 'vault' | 'session',
  clearedGatewayFallback: boolean,
): string {
  if (outcome === 'vault-failed') {
    return '⚠ Effacement non confirmé par le coffre (relecture) : la clé peut encore être présente, réessaie. Session locale effacée, aucun succès prétendu.';
  }
  if (outcome !== 'erased') {
    return '⚠ Effacement non confirmé : réessaie, aucun succès prétendu.';
  }
  return clearedGatewayFallback
    ? 'Clé effacée du coffre (vérifié par relecture), de la session, de l’état CrewOS et du repli clé AI Gateway.'
    : 'Clé effacée du coffre (vérifié par relecture), de la session et de l’état CrewOS.';
}
