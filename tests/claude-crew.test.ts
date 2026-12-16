// The Claude crew's loop with a scripted fake client: tool calls, delegation
// to a specialist, tool errors, usage, and a conversation that stays valid.
import { describe, expect, it } from 'vitest';
import { ClaudeCrew } from '../src/agents/claude/crew';
import type { Workspace } from '../src/agents/claude/tools';
import { produceBeat } from '../src/agents/producer';
import { SampleStore } from '../src/audio/samples';
import type { AgentEvent } from '../src/agents/types';
import type { Project } from '../src/core/types';

type Block = Record<string, unknown>;
interface Reply {
  content: Block[];
  stop_reason: string;
}

function fakeClient(script: (params: Record<string, unknown>, call: number) => Reply) {
  const calls: Array<Record<string, unknown>> = [];
  return {
    calls,
    beta: {
      messages: {
        stream(params: Record<string, unknown>) {
          // keep a snapshot: the crew appends to the same array afterwards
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
                usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 500, cache_creation_input_tokens: 0 },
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
    log: (agent: AgentEvent['agent'], kind: AgentEvent['kind'], text: string, detail?: string) => events.push({ id: id++, agent, kind, text, detail, time: 0 }),
  };
  const project = await produceBeat({ genre: 'trap', mood: 'sombre', structure: 'loop', sampling: 'off', complexity: 0.5, energy: 0.5, seed: 3 }, ctx);
  const commits: Project[] = [];
  const ws: Workspace = { project, ctx, commit: (p) => { ws.project = p; commits.push(p); } };
  return { ws, events, commits };
}

describe('claude crew loop', () => {
  it('runs tools, delegates to a specialist and keeps a valid conversation', async () => {
    const { ws, events, commits } = await setup();
    const hat = ws.project.tracks.find((t) => t.role === 'hat')!;
    const A = ws.project.patterns[0];
    const client = fakeClient((params, call) => {
      const system = JSON.stringify(params.system);
      if (system.includes('You are Kicko')) {
        const msgs = params.messages as Array<{ role: string }>;
        if (msgs.length === 1) {
          return {
            stop_reason: 'tool_use',
            content: [{ type: 'tool_use', id: 'k1', name: 'write_drum_steps', input: { pattern_id: A.id, track_id: hat.id, steps: 'x.x.x.x.x.x.x2x.' } }],
          };
        }
        return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hats en croches avec un roll à la fin.' }] };
      }
      switch (call) {
        case 0:
          return {
            stop_reason: 'tool_use',
            content: [
              { type: 'thinking', thinking: 'Je regarde le projet.', signature: 'sig' },
              { type: 'text', text: 'Je regarde le projet.' },
              { type: 'tool_use', id: 't1', name: 'get_project', input: {} },
              { type: 'tool_use', id: 't2', name: 'get_notes', input: { pattern_id: 'nope', track_id: 'nope' } },
            ],
          };
        case 1:
          return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't3', name: 'delegate', input: { agent: 'drummer', task: 'Refais les hi-hats du refrain en croches avec un roll.' } }] };
        default:
          if (!JSON.stringify(params.messages).includes('t4')) {
            return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't4', name: 'set_tempo_and_key', input: { bpm: 152 } }] };
          }
          return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Fini : hats refaits, tempo à 152.' }] };
      }
    });
    const crew = new ClaudeCrew({ apiKey: 'test', model: 'claude-opus-5-5', specialistModel: 'claude-sonnet-5-5', effort: 'high', specialistEffort: 'medium', maxTurns: 10 }, ws);
    (crew as unknown as { client: unknown }).client = client;

    const answer = await crew.ask('Refais les hats et accélère un peu.');
    expect(answer).toBe('Fini : hats refaits, tempo à 152.');
    expect(ws.project.bpm).toBe(152);
    const hats = ws.project.patterns[0].notes[hat.id];
    // "x.x.x.x.x.x.x2x." = 7 hits + a roll of 2 + 1 hit, in every bar of the pattern
    expect(hats.length).toBe(10 * (ws.project.patterns[0].length / 16));
    expect(commits.length).toBeGreaterThanOrEqual(2);

    // request settings
    const first = client.calls[0] as Record<string, unknown>;
    expect(first.model).toBe('claude-opus-5-5');
    expect(first.fallbacks).toBe('default');
    expect((first.tools as Array<{ name: string; eager_input_streaming?: boolean }>).some((t) => t.name === 'delegate')).toBe(true);
    expect((first.tools as Array<{ eager_input_streaming?: boolean }>).every((t) => t.eager_input_streaming)).toBe(true);
    const kickoCall = client.calls.find((c) => JSON.stringify(c.system).includes('You are Kicko'))!;
    expect(kickoCall.model).toBe('claude-sonnet-5-5');
    expect((kickoCall.tools as Array<{ name: string }>).some((t) => t.name === 'delegate')).toBe(false);

    // every tool_use got its tool_result in the next message, errors flagged
    const last = client.calls[client.calls.length - 1].messages as Array<{ role: string; content: Block[] | string }>;
    for (let i = 0; i < last.length; i++) {
      const m = last[i];
      if (m.role !== 'assistant' || typeof m.content === 'string') continue;
      const uses = m.content.filter((b) => b.type === 'tool_use').map((b) => b.id);
      if (!uses.length) continue;
      const next = last[i + 1];
      const results = (next.content as Block[]).filter((b) => b.type === 'tool_result');
      expect(results.map((r) => r.tool_use_id)).toEqual(uses);
    }
    const errorResult = (last[2].content as Block[]).find((b) => b.tool_use_id === 't2');
    expect(errorResult?.is_error).toBe(true);

    expect(crew.usage.input).toBeGreaterThan(0);
    expect(crew.usage.cost).toBeGreaterThan(0);
    expect(events.some((e) => e.agent === 'drums' && e.kind === 'tool')).toBe(true);
    expect(events.some((e) => e.agent === 'producer' && e.kind === 'think')).toBe(true);
  });

  it('rejects invalid tool input without running it, and survives a refusal', async () => {
    const { ws } = await setup();
    const before = ws.project.bpm;
    const client = fakeClient((_p, call) => {
      if (call === 0) return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'x1', name: 'set_tempo_and_key', input: { bpm: 'vite' } }] };
      return { stop_reason: 'refusal', content: [] };
    });
    const crew = new ClaudeCrew({ apiKey: 'test', model: 'claude-haiku-5-5', specialistModel: 'claude-haiku-5-5', effort: 'low', specialistEffort: 'low', maxTurns: 5 }, ws);
    (crew as unknown as { client: unknown }).client = client;
    await expect(crew.ask('change le tempo')).rejects.toThrow(/refusée/);
    expect(ws.project.bpm).toBe(before);
    // Haiku 5.5 has no server-side fallback
    expect((client.calls[0] as Record<string, unknown>).fallbacks).toBeUndefined();
    const second = client.calls[1].messages as Array<{ content: Block[] }>;
    const result = (second[2].content as Block[])[0];
    expect(result.is_error).toBe(true);
    expect(String(result.content)).toContain('INVALID_JSON');
    // the failed exchange was dropped: a new request starts clean
    const okClient = fakeClient(() => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Ok.' }] }));
    (crew as unknown as { client: unknown }).client = okClient;
    expect(await crew.ask('salut')).toBe('Ok.');
    expect((okClient.calls[0].messages as unknown[]).length).toBe(1);
  });
});
