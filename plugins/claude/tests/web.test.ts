import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookCallback, HookInput, Options } from '@anthropic-ai/claude-agent-sdk';
import { plugin } from '../shared';

type QueryInput = { prompt: string; options: Options };
const requests: QueryInput[] = [];
let messages: unknown[] = [];
vi.mock('@core/ai/asyncCli', () => ({ resolveCliAsync: async () => ({ command: 'test-claude', args: [] }) }));
vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>(),
  query: (input: QueryInput) => {
    requests.push(input);
    return { close: () => undefined, [Symbol.asyncIterator]: async function* () {
      for (const message of messages) {
        if (typeof message === 'function') await message();
        else yield message;
      }
    } };
  },
}));
const { ClaudeProvider } = await import('../core/claude');
const provider = () => new ClaudeProvider({ id: 'claude', auth: 'cli', apiKey: () => null, dir: null });
const RESULT = { type: 'result', subtype: 'success', result: 'From the web.', total_cost_usd: 0.01,
  usage: { input_tokens: 4, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 2 } };
const decisions: unknown[] = [];
/** Runs the query's hooks for `event` as Claude Code would. */
const hook = (event: 'PreToolUse' | 'PostToolUse', input: Record<string, unknown>) => async () => {
  const callback = requests[0]!.options.hooks![event]![0]!.hooks[0] as HookCallback;
  decisions.push(await callback({ hook_event_name: event, tool_use_id: 'call', session_id: 's', transcript_path: '', cwd: '', ...input } as HookInput, 'call', { signal: new AbortController().signal }));
};
const denied = (d: unknown) => (d as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision === 'deny';

afterEach(() => { requests.length = 0; messages = []; decisions.length = 0; });

describe('Claude web', () => {
  it('declares search and fetch', () => {
    expect(plugin.providers[0]!.web).toEqual({ search: true, fetch: true });
  });

  it('searches with only WebSearch, once, sending only the approved query, and reports its pages', async () => {
    const response = { results: ['commentary', { content: [{ url: 'https://a.example/', title: 'A' }, { url: 'https://a.example/', title: 'dup' }, { title: 'no url' }] }] };
    messages = [hook('PreToolUse', { tool_name: 'WebSearch', tool_input: { query: 'q' } }), hook('PostToolUse', { tool_name: 'WebSearch', tool_input: {}, tool_response: response }),
      hook('PreToolUse', { tool_name: 'WebSearch', tool_input: { query: 'again' } }), hook('PreToolUse', { tool_name: 'Bash', tool_input: {} }), RESULT];
    const result = await provider().web({ action: { kind: 'search', query: 'solid signals' }, model: 'm' });
    expect(result).toEqual({ text: 'From the web.', sources: [{ url: 'https://a.example/', title: 'A' }], usage: { inputTokens: 4, cachedInputTokens: 0, outputTokens: 2 }, apiCostUsd: 0.01 });
    expect(requests[0]!.prompt).toBe('solid signals');
    expect(requests[0]!.options).toMatchObject({ tools: ['WebSearch'], allowedTools: ['WebSearch'], maxTurns: 2, mcpServers: {}, settingSources: [], model: 'm' });
    expect(decisions.map(denied)).toEqual([false, false, true, true]);
  });

  it('lets WebFetch read only the approved URL', async () => {
    messages = [hook('PreToolUse', { tool_name: 'WebFetch', tool_input: { url: 'https://other.example/' } }),
      hook('PreToolUse', { tool_name: 'WebFetch', tool_input: { url: 'https://a.example/page' } }),
      hook('PostToolUse', { tool_name: 'WebFetch', tool_input: {}, tool_response: { url: 'https://a.example/page' } }), RESULT];
    const result = await provider().web({ action: { kind: 'fetch', url: 'https://a.example/page' } });
    expect(decisions.map(denied)).toEqual([true, false, false]);
    expect(result.sources).toEqual([{ url: 'https://a.example/page', title: null }]);
  });

  it('fails when the tool never ran', async () => {
    messages = [RESULT];
    await expect(provider().web({ action: { kind: 'search', query: 'q' } })).rejects.toThrow('Claude ran no web search.');
  });
});
