// Boucle d'outils AI Gateway (phases 3 à 5, socle limité et honnête).
//
// Ce module sait faire tourner un modèle OpenAI-compatible (local gratuit
// ou cloud gratuit) en boucle d'appels d'outils bornée : routage hybride
// avant tout envoi (le sensible reste local, sinon refus propre), nombre
// d'itérations et d'appels plafonnés, arguments JSON parsés mais jamais
// crus, résultats d'outils tronqués, audit complet de chaque appel.
//
// L'exécution des outils est injectée par l'appelant : agent-tools.ts branche
// les outils projet des 12 agents avec rôles/permissions, approbations,
// budget de croissance, audit et undo unique côté session. Un modèle sans
// function calling fiable répond en texte seul : l'équipe locale prend le relais.

import {
  aiChatWithTools,
  isLocalAiEndpoint,
  routeAiTask,
  type AiGatewayConfig,
  type AiSensitivity,
  type AiToolCall,
  type AiToolDefinition,
  type AiToolMessage,
} from './ai-gateway';

export interface AiToolExecutor {
  /** Outils proposés au modèle (définitions seulement, aucun secret). */
  definitions: AiToolDefinition[];
  /**
   * Exécute un appel validé syntaxiquement. Doit valider les arguments
   * (schéma) avant tout effet : ils viennent du modèle, donc d'une source
   * non fiable. Le résultat renvoyé au modèle est tronqué par la boucle.
   */
  run(call: AiToolCall, args: unknown, signal?: AbortSignal): Promise<string> | string;
}

export interface AiToolAuditEntry {
  iteration: number;
  tool: string;
  ok: boolean;
  /** résumé court, sans arguments complets ni secret */
  detail: string;
}

export interface AiToolLoopResult {
  text: string;
  provenance: 'local' | 'cloud';
  model: string;
  iterations: number;
  audit: AiToolAuditEntry[];
  /** true si la boucle s'est arrêtée sur un plafond, pas sur une réponse finale */
  truncated: boolean;
}

export class AiToolLoopError extends Error {
  readonly kind: 'routing' | 'config';
  constructor(kind: 'routing' | 'config', message: string) {
    super(message);
    this.name = 'AiToolLoopError';
    this.kind = kind;
  }
}

const MAX_ITERATIONS_CAP = 8;
const MAX_TOOL_CALLS_CAP = 32;
const MAX_TOOL_RESULT_CHARS = 8000;

/**
 * Boucle bornée : au plus `maxIterations` tours modèle (défaut 4, plafond
 * 8) et `maxToolCalls` exécutions (défaut 16, plafond 32). Un outil inconnu
 * ou des arguments illisibles deviennent un résultat d'erreur pour le
 * modèle, jamais un crash ni une exécution devinée.
 */
export async function runAiToolLoop(input: {
  config: AiGatewayConfig;
  apiKey: string;
  system: string;
  prompt: string;
  sensitivity: AiSensitivity;
  heavy?: boolean;
  userApprovedCloud?: boolean;
  executor: AiToolExecutor;
  maxIterations?: number;
  maxToolCalls?: number;
  fetchFn?: (input: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
  /** Délai total de la boucle (modèle + outils), ms. Défaut borné. */
  overallTimeoutMs?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<AiToolLoopResult> {
  const { config } = input;
  const localAvailable = config.enabled && isLocalAiEndpoint(config.baseUrl) && !!config.model.trim();
  const cloudAvailable = config.enabled && !isLocalAiEndpoint(config.baseUrl) && !!config.model.trim()
    && (!!input.apiKey.trim() || config.provider === 'custom');
  const route = routeAiTask({
    policy: config.policy,
    sensitivity: input.sensitivity,
    heavy: input.heavy,
    localAvailable,
    cloudAvailable,
    userApprovedCloud: input.userApprovedCloud,
  });
  if (route.target === 'rules' || route.target === 'ask') {
    throw new AiToolLoopError(
      'routing',
      route.target === 'ask'
        ? `Autorisation requise avant le cloud gratuit : ${route.reason}`
        : `Aucun moteur IA autorisé pour cette tâche : ${route.reason}`,
    );
  }
  // Le routage décide du moteur, mais l'appel part vers l'endpoint configuré :
  // si le routage exige du local et que l'endpoint est cloud, on refuse
  // plutôt que d'envoyer du sensible dehors.
  const endpointIsLocal = isLocalAiEndpoint(config.baseUrl);
  if (route.target === 'local' && !endpointIsLocal) {
    throw new AiToolLoopError('routing', 'Routage local exigé mais l’endpoint configuré est cloud : aucun envoi.');
  }
  if (route.target === 'cloud' && endpointIsLocal) {
    // Repli local acceptable et plus sûr : on continue en local.
  }

  const maxIterations = Math.max(1, Math.min(MAX_ITERATIONS_CAP, Math.round(input.maxIterations ?? 4)));
  const perCallMs = Math.max(1000, Math.min(120000, Math.round(input.timeoutMs ?? 60000)));
  const overallMs = Math.max(perCallMs, Math.min(10 * 60000, Math.round(input.overallTimeoutMs ?? perCallMs * maxIterations)));
  const deadline = Date.now() + overallMs;
  const remainingMs = () => deadline - Date.now();
  const maxToolCalls = Math.max(0, Math.min(MAX_TOOL_CALLS_CAP, Math.round(input.maxToolCalls ?? 16)));
  const known = new Set(input.executor.definitions.map((d) => d.name));
  const messages: AiToolMessage[] = [
    { role: 'system', content: input.system.slice(0, 8000) },
    { role: 'user', content: input.prompt.slice(0, 24000) },
  ];
  const audit: AiToolAuditEntry[] = [];
  let toolCallsRun = 0;
  let lastText = '';
  let model = config.model;
  let provenance: 'local' | 'cloud' = endpointIsLocal ? 'local' : 'cloud';

  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    if (input.signal?.aborted) throw new DOMException('Arrêté', 'AbortError');
    if (remainingMs() <= 0) {
      audit.push({ iteration, tool: '(boucle)', ok: false, detail: `délai total de ${Math.round(overallMs / 1000)} s épuisé avant l’itération ${iteration}` });
      return {
        text: lastText || 'Boucle d’outils arrêtée au délai total, sans réponse finale du modèle.',
        provenance, model, iterations: iteration - 1, audit, truncated: true,
      };
    }
    const result = await aiChatWithTools(config, input.apiKey, messages, input.executor.definitions, {
      fetchFn: input.fetchFn,
      timeoutMs: Math.min(perCallMs, remainingMs()),
      maxTokens: input.maxTokens ?? 4096,
      signal: input.signal,
    });
    model = result.model;
    provenance = result.provenance;
    if (result.text) lastText = result.text;
    if (!result.toolCalls.length) {
      return { text: lastText, provenance, model, iterations: iteration, audit, truncated: false };
    }
    messages.push({ role: 'assistant', content: result.text, toolCalls: result.toolCalls });
    for (const call of result.toolCalls) {
      let content: string;
      if (!known.has(call.name)) {
        content = `Erreur : outil inconnu « ${call.name} ». Utilise uniquement les outils proposés.`;
        audit.push({ iteration, tool: call.name, ok: false, detail: 'outil inconnu, non exécuté' });
      } else if (toolCallsRun >= maxToolCalls) {
        content = 'Erreur : budget d’appels d’outils épuisé pour cette demande. Conclus avec ce qui est en place.';
        audit.push({ iteration, tool: call.name, ok: false, detail: 'budget d’appels épuisé' });
      } else {
        let args: unknown;
        try {
          args = JSON.parse(call.argumentsJson || '{}') as unknown;
        } catch {
          args = undefined;
        }
        if (args === undefined || typeof args !== 'object' || args === null || Array.isArray(args)) {
          content = 'Erreur : arguments JSON illisibles. Renvoie un objet JSON valide.';
          audit.push({ iteration, tool: call.name, ok: false, detail: 'arguments illisibles, non exécuté' });
        } else {
          toolCallsRun += 1;
          try {
            // Outil borné par le délai restant : un outil pendu ne pend pas
            // la boucle ; le signal lui est transmis pour annulation propre.
            const toolController = new AbortController();
            const onAbort = () => toolController.abort();
            if (input.signal?.aborted) toolController.abort();
            else input.signal?.addEventListener('abort', onAbort, { once: true });
            let toolTimer: ReturnType<typeof setTimeout> | undefined;
            const output = await Promise.race([
              Promise.resolve().then(() => input.executor.run(call, args, toolController.signal)),
              new Promise<never>((_resolve, reject) => {
                toolTimer = setTimeout(() => {
                  toolController.abort();
                  reject(new Error(`outil ${call.name} interrompu : délai total de la boucle épuisé`));
                }, Math.max(1, remainingMs()));
              }),
            ]).finally(() => {
              if (toolTimer) clearTimeout(toolTimer);
              input.signal?.removeEventListener('abort', onAbort);
            });
            content = String(output).slice(0, MAX_TOOL_RESULT_CHARS);
            audit.push({ iteration, tool: call.name, ok: true, detail: content.slice(0, 160) });
          } catch (e) {
            content = `Erreur d’outil : ${e instanceof Error ? e.message : String(e)}`.slice(0, MAX_TOOL_RESULT_CHARS);
            audit.push({ iteration, tool: call.name, ok: false, detail: content.slice(0, 160) });
          }
        }
      }
      messages.push({ role: 'tool', content, toolCallId: call.id });
    }
    if (iteration === maxIterations) {
      return {
        text: lastText || 'Boucle d’outils arrêtée au plafond d’itérations, sans réponse finale du modèle.',
        provenance,
        model,
        iterations: iteration,
        audit,
        truncated: true,
      };
    }
  }
  // Inatteignable (la boucle retourne toujours), mais TypeScript l'exige.
  return { text: lastText, provenance, model, iterations: maxIterations, audit, truncated: true };
}
