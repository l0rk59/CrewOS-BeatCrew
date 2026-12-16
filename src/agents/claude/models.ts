// Claude models the crew can run on, with list prices to show an estimate
// of what a session costs (the bill itself is on the user's Anthropic account).

export interface ClaudeModel {
  id: string;
  label: string;
  /** dollars per million tokens */
  input: number;
  output: number;
  cacheRead: number;
  /** supports server-side refusal fallbacks ("default") */
  fallbacks: boolean;
  note: string;
}

export const CLAUDE_MODELS: ClaudeModel[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', input: 4, output: 20, cacheRead: 0.2, fallbacks: true, note: 'Recommandé : le meilleur équilibre qualité / prix.' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', input: 8, output: 40, cacheRead: 0.2, fallbacks: true, note: 'Le plus capable, plus cher et plus lent.' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', input: 2, output: 10, cacheRead: 0.1, fallbacks: true, note: 'Plus rapide et moins cher.' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', input: 0.1, output: 0.5, cacheRead: 0.01, fallbacks: false, note: 'Très économique, pour les petites retouches.' },
];

export const DEFAULT_MODEL = 'claude-opus-5-5';

/**
 * Plafond de coût par demande par défaut, en USD. Aux prix ci-dessus, un tour
 * Opus typique (quelques milliers de jetons de sortie, entrée surtout en cache)
 * coûte quelques centimes : 5 $ laissent la place à une demande complète de
 * Maestro (40 tours) plus plusieurs délégations, tout en arrêtant une boucle
 * qui enchaînerait sinon des centaines d'appels. 0 = aucun plafond, et ce
 * n'est jamais que le résultat d'un choix explicite (voir la validation).
 */
export const DEFAULT_MAX_COST_PER_REQUEST_USD = 5;
/** Borne haute du réglage : une valeur corrompue ne peut pas le désarmer. */
export const MAX_COST_PER_REQUEST_USD_LIMIT = 1000;
/** Plus petit plafond positif : en dessous, même un appel court ne tient pas. */
export const MIN_POSITIVE_MAX_COST_PER_REQUEST_USD = 0.1;

/**
 * Valide un plafond relu depuis le stockage (ou passé à l'équipe). Toute
 * valeur absente, non numérique, non finie ou négative retombe sur le défaut
 * prudent plutôt que de désactiver le plafond ; un 0 explicite le désactive ;
 * les valeurs positives sont bornées à [0,1 ; 1000] et arrondies au centime.
 */
export function sanitizeMaxCostPerRequestUsd(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return DEFAULT_MAX_COST_PER_REQUEST_USD;
  if (value === 0) return 0;
  const clamped = Math.min(MAX_COST_PER_REQUEST_USD_LIMIT, Math.max(MIN_POSITIVE_MAX_COST_PER_REQUEST_USD, value));
  return Math.round(clamped * 100) / 100;
}

/** Vrai quand la dépense estimée de la demande a atteint son plafond. Un plafond de 0 ne déclenche jamais. */
export function costCapReached(spentUsd: number, capUsd: number): boolean {
  return capUsd > 0 && Number.isFinite(spentUsd) && spentUsd >= capUsd;
}

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export function modelInfo(id: string): ClaudeModel {
  return CLAUDE_MODELS.find((m) => m.id === id) ?? CLAUDE_MODELS[0];
}

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}

export function emptyUsage(): Usage {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
}

export function addUsage(
  total: Usage,
  model: string,
  u: { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null },
): void {
  const m = modelInfo(model);
  const input = u.input_tokens ?? 0;
  const output = u.output_tokens ?? 0;
  const read = u.cache_read_input_tokens ?? 0;
  const write = u.cache_creation_input_tokens ?? 0;
  total.input += input;
  total.output += output;
  total.cacheRead += read;
  total.cacheWrite += write;
  total.cost += (input * m.input + output * m.output + read * m.cacheRead + write * m.input * 1.25) / 1e6;
}
