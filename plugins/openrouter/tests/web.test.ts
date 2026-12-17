import { describe, expect, it } from 'vitest';
import { plugin } from '../shared';
import { KEY, MODEL, scripted } from './streamFixture';

const answer = (message: object, finish = 'stop', executed = 1) => Response.json({
  choices: [{ finish_reason: finish, message: { content: 'From the web.', ...message } }],
  usage: { prompt_tokens: 10, completion_tokens: 3, cost: 0.004, ...(executed ? { server_tool_use_details: { tool_calls_executed: executed } } : {}) },
});

describe('OpenRouter web', () => {
  it('declares search and fetch', () => {
    expect(plugin.providers[0]!.web).toEqual({ search: true, fetch: true });
  });

  it('searches with only its web search server tool, once, sending only the approved query', async () => {
    const annotations = [{ type: 'url_citation', url_citation: { url: 'https://a.example/', title: 'A' } },
      { type: 'url_citation', url_citation: { url: 'https://a.example/', title: 'dup' } }, { type: 'url_citation', url_citation: {} }, { type: 'other' }];
    const { provider, bodies, auths } = scripted([answer({ annotations })]);
    await expect(provider.web!({ action: { kind: 'search', query: 'solid signals' }, effort: 'low' })).resolves.toEqual({
      text: 'From the web.', sources: [{ url: 'https://a.example/', title: 'A' }], usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 3 }, apiCostUsd: 0.004,
    });
    expect(bodies).toEqual([{ model: MODEL, reasoning: { effort: 'low' }, tools: [{ type: 'openrouter:web_search', parameters: { engine: 'exa', max_uses: 1 } }],
      messages: [{ role: 'system', content: expect.stringMatching(/^Search the web once/) }, { role: 'user', content: 'solid signals' }] }]);
    expect(auths).toEqual([`Bearer ${KEY.key}`]);
  });

  it('fetches only the approved URL\'s domain', async () => {
    const { provider, bodies } = scripted([answer({})]);
    await expect(provider.web!({ action: { kind: 'fetch', url: 'https://a.example/page' } })).resolves.toMatchObject({ text: 'From the web.', sources: [] });
    expect((bodies[0] as { tools: unknown }).tools).toEqual([{ type: 'openrouter:web_fetch', parameters: { engine: 'openrouter', max_uses: 1, allowed_domains: ['a.example'] } }]);
  });

  it('fails an unfinished answer or one asking for another tool', async () => {
    const stopped = scripted([answer({}, 'length')]);
    await expect(stopped.provider.web!({ action: { kind: 'search', query: 'q' } })).rejects.toThrow('did not finish');
    const asked = scripted([answer({ tool_calls: [{ id: 'x' }] })]);
    await expect(asked.provider.web!({ action: { kind: 'search', query: 'q' } })).rejects.toThrow('a tool this web call does not offer');
  });

  it('fails an answer from memory: no server tool ran', async () => {
    for (const action of [{ kind: 'search', query: 'q' }, { kind: 'fetch', url: 'https://a.example/' }] as const) {
      const { provider } = scripted([answer({}, 'stop', 0)]);
      await expect(provider.web!({ action })).rejects.toThrow(`without running the web ${action.kind}`);
    }
  });
});
