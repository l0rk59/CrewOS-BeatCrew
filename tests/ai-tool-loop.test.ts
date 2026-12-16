import { describe, expect, it, vi } from 'vitest';
import type { AiGatewayConfig } from '../src/integration/ai-gateway';
import { AiToolLoopError, runAiToolLoop, type AiToolExecutor } from '../src/integration/ai-tool-loop';

const local: AiGatewayConfig = {
  enabled: true, policy: 'hybrid', provider: 'ollama',
  baseUrl: 'http://localhost:11434/v1', model: 'qwen-test',
};
const cloud: AiGatewayConfig = {
  enabled: true, policy: 'hybrid', provider: 'groq',
  baseUrl: 'https://api.groq.com/openai/v1', model: 'modele-gratuit',
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200, headers: { 'content-type': 'application/json' },
  });
}

function toolCallResponse(name: string, args: string) {
  return jsonResponse({
    model: 'qwen-test',
    choices: [{
      message: {
        content: null,
        tool_calls: [{ id: 'call-1', type: 'function', function: { name, arguments: args } }],
      },
    }],
  });
}

function textResponse(text: string) {
  return jsonResponse({ model: 'qwen-test', choices: [{ message: { content: text } }] });
}

const executor: AiToolExecutor = {
  definitions: [{
    name: 'project_summary',
    description: 'Résumé du projet',
    parameters: { type: 'object', properties: {} },
  }],
  run: (call) => `résultat de ${call.name}`,
};

describe('AI Gateway : boucle d’outils bornée (mocks)', () => {
  it('exécute un appel d’outil puis rend la réponse finale avec audit', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(toolCallResponse('project_summary', '{}'))
      .mockResolvedValueOnce(textResponse('Voici le résumé.'));
    const result = await runAiToolLoop({
      config: local, apiKey: '', system: 'Tu es un assistant musical.',
      prompt: 'Résume le projet', sensitivity: 'personal', executor, fetchFn,
    });
    expect(result.text).toBe('Voici le résumé.');
    expect(result.provenance).toBe('local');
    expect(result.iterations).toBe(2);
    expect(result.truncated).toBe(false);
    expect(result.audit).toEqual([
      { iteration: 1, tool: 'project_summary', ok: true, detail: 'résultat de project_summary' },
    ]);
    // Le second appel renvoie le résultat d'outil au modèle.
    const secondBody = JSON.parse(String(fetchFn.mock.calls[1][1].body)) as {
      messages: Array<{ role: string; tool_call_id?: string }>;
      tools: unknown[];
    };
    expect(secondBody.messages.some((m) => m.role === 'tool' && m.tool_call_id === 'call-1')).toBe(true);
    expect(secondBody.tools).toHaveLength(1);
  });

  it('outil inconnu ou arguments illisibles : erreur pour le modèle, pas d’exécution', async () => {
    const run = vi.fn(() => 'ne doit pas tourner');
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(toolCallResponse('outil_invente', '{}'))
      .mockResolvedValueOnce(toolCallResponse('project_summary', 'pas du json'))
      .mockResolvedValueOnce(textResponse('Compris, je conclus sans outil.'));
    const result = await runAiToolLoop({
      config: local, apiKey: '', system: 's', prompt: 'p',
      sensitivity: 'public', executor: { ...executor, run }, fetchFn,
    });
    expect(run).not.toHaveBeenCalled();
    expect(result.audit.map((a) => a.ok)).toEqual([false, false]);
    expect(result.text).toContain('sans outil');
  });

  it('plafond d’itérations : arrêt propre et signalé', async () => {
    const fetchFn = vi.fn(async () => toolCallResponse('project_summary', '{}'));
    const result = await runAiToolLoop({
      config: local, apiKey: '', system: 's', prompt: 'p',
      sensitivity: 'public', executor, fetchFn, maxIterations: 3,
    });
    expect(result.truncated).toBe(true);
    expect(result.iterations).toBe(3);
    expect(result.audit).toHaveLength(3);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('le sensible ne part jamais vers un endpoint cloud sans autorisation', async () => {
    const fetchFn = vi.fn(async () => textResponse('ne doit pas partir'));
    await expect(runAiToolLoop({
      config: cloud, apiKey: 'cle-test', system: 's', prompt: 'notes privées',
      sensitivity: 'private-notes', executor, fetchFn,
    })).rejects.toBeInstanceOf(AiToolLoopError);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('un modèle sans support des outils répond en texte seul, résultat valide', async () => {
    const fetchFn = vi.fn(async () => textResponse('Réponse directe.'));
    const result = await runAiToolLoop({
      config: cloud, apiKey: 'cle-test', system: 's', prompt: 'idée de structure',
      sensitivity: 'public', heavy: true, executor, fetchFn,
    });
    expect(result.text).toBe('Réponse directe.');
    expect(result.provenance).toBe('cloud');
    expect(result.audit).toEqual([]);
  });
});
