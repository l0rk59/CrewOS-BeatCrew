// Per-request cost cap for the Claude crew (audit S1): the brake, its clean
// stop, the settings validation, and the bounded conversation history.
import { describe, expect, it } from 'vitest';
import { ClaudeCrew, trimHistory } from '../src/agents/claude/crew';
import {
  costCapReached,
  DEFAULT_MAX_COST_PER_REQUEST_USD,
  sanitizeMaxCostPerRequestUsd,
} from '../src/agents/claude/models';
import type { Workspace } from '../src/agents/claude/tools';
import { produceBeat } from '../src/agents/producer';
import { SampleStore } from '../src/audio/samples';
import type { AgentEvent } from '../src/agents/types';
import type { Project } from '../src/core/types';

type Block = Record<string, unknown>;
interface Reply {
  content: Block[];
  stop_reason: string;
  /** output tokens billed for this call (default: a small turn) */
  outputTokens?: number;
}

// Default fake usage on Opus (4 $/M in, 20 $/M out, 0.2 $/M cache read):
// 1000 in + 10000 out + 500 cache read = 0.2041 $ per call.
function fakeClient(script: (params: Record<string, unknown>, call: number) => Reply) {
  const calls: Array<Record<string, unknown>> = [];
  return {
    calls,
    beta: {
      messages: {
        stream(params: Record<string, unknown>) {
          calls.push({ ...params, messages: JSON.parse(JSON.stringify(params.messages)) });
          const reply = script(params, calls.length - 1);
          return {
            on() {
              return this;
            },
            async finalMessage() {
              return {
                id: `msg_${calls.length}`,
                type: 'message',
                role: 'assistant',
                model: params.model,
                content: reply.content,
                stop_reason: reply.stop_reason,
                usage: {
                  input_tokens: 1000,
                  output_tokens: reply.outputTokens ?? 10_000,
                  cache_read_input_tokens: 500,
                  cache_creation_input_tokens: 0,
                },
              };
            },
          };
        },
      },
    },
  };
}

async function setup() {
  const events: AgentEvent[] = [];
  let id = 0;
  const ctx = {
    samples: new SampleStore(),
    log: (agent: AgentEvent['agent'], kind: AgentEvent['kind'], text: string, detail?: string) =>
      events.push({ id: id++, agent, kind, text, detail, time: 0 }),
  };
  const project = await produceBeat(
    { genre: 'trap', mood: 'sombre', structure: 'loop', sampling: 'off', complexity: 0.5, energy: 0.5, seed: 3 },
    ctx,
  );
  const ws: Workspace = { project, ctx, commit: (p: Project) => { ws.project = p; } };
  return { ws, events };
}

function crewWith(ws: Workspace, client: unknown, maxCostPerRequestUsd?: number) {
  const crew = new ClaudeCrew(
    {
      apiKey: 'test',
      model: 'claude-opus-5-5',
      specialistModel: 'claude-opus-5-5',
      effort: 'high',
      specialistEffort: 'medium',
      maxTurns: 10,
      maxCostPerRequestUsd,
    },
    ws,
  );
  (crew as unknown as { client: unknown }).client = client;
  return crew;
}

type HistoryMessage = { role: string; content: Block[] | string };

function historyOf(crew: ClaudeCrew): HistoryMessage[] {
  return (crew as unknown as { history: HistoryMessage[] }).history;
}

/** Every tool_use is answered by a tool_result in the very next message. */
function expectValidHistory(history: HistoryMessage[]) {
  expect(history[0].role).toBe('user');
  for (let i = 0; i < history.length; i++) {
    const m = history[i];
    if (m.role !== 'assistant' || typeof m.content === 'string') continue;
    const uses = m.content.filter((b) => b.type === 'tool_use').map((b) => b.id);
    if (!uses.length) continue;
    const next = history[i + 1];
    expect(next?.role).toBe('user');
    const results = (next.content as Block[]).filter((b) => b.type === 'tool_result');
    expect(results.map((r) => r.tool_use_id)).toEqual(uses);
  }
}

describe('cost cap setting validation', () => {
  it('falls back to the prudent default for anything unusable', () => {
    for (const bad of [undefined, null, '2', NaN, Infinity, -Infinity, -1, {}]) {
      expect(sanitizeMaxCostPerRequestUsd(bad)).toBe(DEFAULT_MAX_COST_PER_REQUEST_USD);
    }
    expect(DEFAULT_MAX_COST_PER_REQUEST_USD).toBe(5);
  });

  it('keeps an explicit 0 as "no cap" and clamps positive values', () => {
    expect(sanitizeMaxCostPerRequestUsd(0)).toBe(0);
    expect(sanitizeMaxCostPerRequestUsd(0.01)).toBe(0.1);
    expect(sanitizeMaxCostPerRequestUsd(2.5)).toBe(2.5);
    expect(sanitizeMaxCostPerRequestUsd(5000)).toBe(1000);
  });

  it('triggers at or above the cap, never when disabled', () => {
    expect(costCapReached(0.99, 1)).toBe(false);
    expect(costCapReached(1, 1)).toBe(true);
    expect(costCapReached(2, 1)).toBe(true);
    expect(costCapReached(1000, 0)).toBe(false);
  });
});

describe('claude crew cost cap', () => {
  it('stops Maestro before the call that would pass the cap, cleanly', async () => {
    const { ws, events } = await setup();
    // 0.2041 $/call, cap 0.25 $: first call ok, second allowed (0.2041 < 0.25),
    // then 0.4082 $ spent, so the third call must never happen.
    const client = fakeClient((_p, call) => ({
      stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: `t${call}`, name: 'get_project', input: {} }],
    }));
    const crew = crewWith(ws, client, 0.25);
    const answer = await crew.ask('Boucle sans fin, s’il te plaît.');
    expect(client.calls.length).toBe(2);
    expect(answer).toMatch(/Plafond de coût atteint/);
    expect(answer).toMatch(/relever le plafond dans les réglages/);
    expect(events.some((e) => e.agent === 'producer' && e.kind === 'warn' && /Plafond de coût/.test(e.text))).toBe(true);
    expectValidHistory(historyOf(crew));

    // The cap is per request: a new request starts from zero even though the
    // session total is already above the cap, and the history stayed usable.
    const okClient = fakeClient(() => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Ok.' }] }));
    (crew as unknown as { client: unknown }).client = okClient;
    expect(await crew.ask('salut')).toBe('Ok.');
    expect(okClient.calls.length).toBe(1);
  });

  it('stops a specialist mid-delegation and answers the delegate tool_use', async () => {
    const { ws } = await setup();
    const client = fakeClient((params, call) => {
      const system = JSON.stringify(params.system);
      if (system.includes('You are Kicko')) {
        // specialist call: spends the second 0.2041 $, crossing the 0.25 $ cap
        return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'k1', name: 'get_project', input: {} }] };
      }
      if (call === 0) {
        return {
          stop_reason: 'tool_use',
          content: [{ type: 'tool_use', id: 'd1', name: 'delegate', input: { agent: 'drummer', task: 'Refais les hi-hats du refrain en croches.' } }],
        };
      }
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Ne doit jamais être demandé.' }] };
    });
    const crew = crewWith(ws, client, 0.25);
    const answer = await crew.ask('Délègue la batterie.');
    // Maestro once, specialist once: no second specialist call, no Maestro follow-up.
    expect(client.calls.length).toBe(2);
    expect(answer).toMatch(/Plafond de coût atteint/);
    const history = historyOf(crew);
    expectValidHistory(history);
    const last = history[history.length - 1];
    const result = (last.content as Block[]).find((b) => b.tool_use_id === 'd1');
    expect(result?.is_error).toBe(true);
    expect(String(result?.content)).toMatch(/cost cap/);
  });

  it('does not even start a delegation once the cap is already reached', async () => {
    const { ws } = await setup();
    // Cap (the 0.1 $ minimum) below Maestro's first call (0.2041 $): the delegate
    // tool_use is answered with an error, the specialist is never called.
    const client = fakeClient(() => ({
      stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: 'd1', name: 'delegate', input: { agent: 'drummer', task: 'Refais les hi-hats du refrain en croches.' } }],
    }));
    const crew = crewWith(ws, client, 0.1);
    const answer = await crew.ask('Délègue la batterie.');
    expect(client.calls.length).toBe(1);
    expect(answer).toMatch(/Plafond de coût atteint/);
    expectValidHistory(historyOf(crew));
  });

  it('applies the default cap when none is configured, and none at 0', async () => {
    const { ws } = await setup();
    // One huge call: 1M output tokens on Opus = 20 $, way past the 5 $ default.
    const looping = () =>
      fakeClient((_p, call) =>
        call === 0
          ? { stop_reason: 'tool_use', outputTokens: 1_000_000, content: [{ type: 'tool_use', id: 't0', name: 'get_project', input: {} }] }
          : { stop_reason: 'end_turn', outputTokens: 1_000_000, content: [{ type: 'text', text: 'Fini.' }] },
      );
    const cappedClient = looping();
    const capped = crewWith(ws, cappedClient, undefined);
    expect(await capped.ask('Travaille fort.')).toMatch(/Plafond de coût atteint/);
    expect(cappedClient.calls.length).toBe(1);

    const freeClient = looping();
    const free = crewWith(ws, freeClient, 0);
    expect(await free.ask('Travaille fort.')).toBe('Fini.');
    expect(freeClient.calls.length).toBe(2);
  });

  it('picks up a raised cap via updateConfig without losing the conversation', async () => {
    const { ws } = await setup();
    const client = fakeClient((_p, call) => ({
      stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: `t${call}`, name: 'get_project', input: {} }],
    }));
    const crew = crewWith(ws, client, 0.25);
    expect(await crew.ask('Boucle.')).toMatch(/Plafond de coût atteint/);
    const before = historyOf(crew).length;
    crew.updateConfig({
      apiKey: 'test',
      model: 'claude-opus-5-5',
      specialistModel: 'claude-opus-5-5',
      effort: 'high',
      specialistEffort: 'medium',
      maxTurns: 10,
      maxCostPerRequestUsd: 50,
    });
    const okClient = fakeClient(() => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Ok.' }] }));
    (crew as unknown as { client: unknown }).client = okClient;
    expect(await crew.ask('continue')).toBe('Ok.');
    expect(historyOf(crew).length).toBeGreaterThan(before);
    expectValidHistory(historyOf(crew));
  });
});

describe('history trimming', () => {
  type Messages = Parameters<typeof trimHistory>[0];
  const exchange = (n: number, filler: number): Messages => [
    { role: 'user', content: [{ type: 'text', text: `demande ${n} ${'x'.repeat(filler)}` }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: `u${n}`, name: 'get_project', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: `u${n}`, content: 'y'.repeat(filler) }] },
    { role: 'assistant', content: [{ type: 'text', text: `réponse ${n}` }] },
  ];

  it('drops oldest whole exchanges, keeping tool pairs intact', () => {
    const history = [...exchange(1, 400), ...exchange(2, 400), ...exchange(3, 400)];
    const trimmed = trimHistory(history, 1200);
    expect(trimmed.length).toBeLessThan(history.length);
    expectValidHistory(trimmed as HistoryMessage[]);
    const first = trimmed[0];
    expect(first.role).toBe('user');
    const head = Array.isArray(first.content) ? first.content[0] : undefined;
    expect(head?.type).toBe('text');
    expect(head && 'text' in head ? head.text : '').toMatch(/Earlier exchanges were dropped/);
    // the most recent exchange survives whole
    expect(JSON.stringify(trimmed)).toContain('demande 3');
    expect(JSON.stringify(trimmed)).not.toContain('demande 1');
  });

  it('keeps the last exchange even if it alone exceeds the bound', () => {
    const history = [...exchange(1, 400), ...exchange(2, 5000)];
    const trimmed = trimHistory(history, 1200);
    expect(trimmed.length).toBe(4);
    expect(JSON.stringify(trimmed)).toContain('demande 2');
    expectValidHistory(trimmed as HistoryMessage[]);
  });

  it('leaves a history that fits untouched', () => {
    const history = [...exchange(1, 10), ...exchange(2, 10)];
    expect(trimHistory(history, 120_000)).toBe(history);
  });
});
