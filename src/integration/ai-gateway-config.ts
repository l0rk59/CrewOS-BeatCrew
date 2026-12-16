// Configuration AI Gateway — module LÉGER (vague 4 bundle) : les
// réglages d'entrée n'ont besoin que des défauts ; le client réseau
// complet vit dans ai-gateway.ts, chargé par les vues paresseuses.
export type AiPolicy = 'hybrid' | 'local' | 'cloud' | 'ask';
export type AiProviderId = 'ollama' | 'lmstudio' | 'groq' | 'openrouter' | 'custom';

export interface AiGatewayConfig {
  enabled: boolean;
  policy: AiPolicy;
  provider: AiProviderId;
  baseUrl: string;
  model: string;
  /**
   * Hôte exact auquel la clé est épinglée quand le fournisseur nommé est
   * transporté en 'custom' (Gemini, Cloudflare côté CrewOS) : la clé ne
   * part jamais vers un autre hôte, même si l'URL a été modifiée.
   */
  pinnedHost?: string;
}

export const DEFAULT_AI_GATEWAY: AiGatewayConfig = {
  enabled: true,
  policy: 'hybrid',
  provider: 'ollama',
  baseUrl: 'http://localhost:11434/v1',
  model: '',
};
