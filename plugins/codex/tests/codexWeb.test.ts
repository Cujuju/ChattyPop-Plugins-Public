import { describe, expect, it, vi } from 'vitest';
import { plugin } from '../shared';
import { fakeLaunch, harness, REQUEST } from './codexServer';

vi.mock('@core/ai/asyncCli', () => ({ resolveCliAsync: async () => fakeLaunch() }));

const threadConfig = async (c: Awaited<ReturnType<typeof harness>>) =>
  (await c.requests()).find((request) => request.method === 'thread/start')?.params as { config: Record<string, unknown>; baseInstructions: string };

describe('Codex web search', () => {
  it('declares search only', () => {
    expect(plugin.providers[0]!.web).toEqual({ search: true });
  });

  it('keeps web search off in completion threads with the top-level switch', async () => {
    const c = await harness();
    const result = c.provider.complete(REQUEST);
    const [thread] = await c.threads();
    await c.message(thread!, 'answer');
    await c.finish(thread!);
    await result;
    const { config } = await threadConfig(c);
    expect(config.web_search).toBe('disabled');
    expect(config).not.toHaveProperty('tools');
  });

  it('turns search on for one thread whose only prompt is the approved query, and reports its pages', async () => {
    const c = await harness();
    const result = c.provider.web({ action: { kind: 'search', query: 'solid signals' }, effort: 'high' });
    const [thread] = await c.threads();
    await c.notify('item/completed', { threadId: thread, turnId: `turn-${thread}`, completedAtMs: 0, item: { id: 'search', type: 'webSearch', action: { type: 'search', query: 'solid signals' },
      results: [{ url: 'https://a.example/', title: 'A' }, { url: 'https://a.example/', title: 'dup' }, { title: 'no url' }] } });
    await c.notify('item/completed', { threadId: 'other', turnId: 'x', completedAtMs: 0, item: { id: 's2', type: 'webSearch', results: [{ url: 'https://b.example/' }] } });
    await c.message(thread!, 'From the web.');
    await c.finish(thread!);
    await expect(result).resolves.toEqual({ text: 'From the web.', sources: [{ url: 'https://a.example/', title: 'A' }] });
    const { config, baseInstructions } = await threadConfig(c);
    expect(config.web_search).toBe('live');
    expect(baseInstructions).toMatch(/^Search the web/);
    expect((await c.requests()).find((request) => request.method === 'turn/start')?.params).toEqual({
      threadId: thread, effort: 'high', input: [{ type: 'text', text: 'solid signals', text_elements: [] }],
    });
  });

  it('fails an answer given without a search action (a page read alone), and refuses a page read', async () => {
    const c = await harness();
    const result = expect(c.provider.web({ action: { kind: 'search', query: 'q' } })).rejects.toThrow('Codex answered without searching the web.');
    const [thread] = await c.threads();
    await c.notify('item/completed', { threadId: thread, turnId: `turn-${thread}`, completedAtMs: 0, item: { id: 'open', type: 'webSearch', action: { type: 'openPage', url: 'https://a.example/' } } });
    await c.message(thread!, 'From memory.');
    await c.finish(thread!);
    await result;
    await expect(c.provider.web({ action: { kind: 'fetch', url: 'https://a.example/' } })).rejects.toThrow('Codex cannot read a single web page.');
  });
});
