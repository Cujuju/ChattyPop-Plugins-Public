import { analyticsClient } from './analyticsClient';
import { describe, expect, it, onTestFinished } from 'vitest';
import { testPlugin, type SeedArchive } from '@plugin-sdk/core/testing';
import statsCore from '../core';
import { STATS_TOP, type ActivityQuery } from '../shared/types';

const CHANNEL: ActivityQuery = { scope: 'channel', channelId: 'c1', sinceTs: null };
const mention = (...ids: string[]) => ({ mentions: ids.map((id) => ({ id, username: id })) });
const who = (userId: string, name = userId) => ({ userId, name, avatar: null });

function start(messages: SeedArchive['messages']) {
  const t = testPlugin(statsCore, { archive: { channels: [{ id: 'c1' }, { id: 't1', parentId: 'c1' }, { id: 'c2' }, { id: 'hidden', hidden: true }], messages } });
  onTestFinished(() => t.dispose());
  return { t, core: analyticsClient(t) };
}

describe('Analytics mentions', () => {
  it('ranks the most mentioned and who mentions whom, counting messages, threads included', async () => {
    const { core } = start([
      { channelId: 'c1', ts: 0, authorId: 'a', content: '<@b> <@c>', extra: mention('b', 'c') },
      { channelId: 'c1', ts: 1, authorId: 'a', content: '<@b>', extra: mention('b') },
      { channelId: 't1', ts: 2, authorId: 'c', content: '<@b>', extra: mention('b') },
      { channelId: 'c2', ts: 3, authorId: 'c', content: '<@a>', extra: mention('a') },
      { channelId: 'c1', ts: 4, authorId: 'b', content: 'no one' },
    ]);
    expect(await core.mentionStats(CHANNEL)).toEqual({
      mentioned: [{ ...who('b'), count: 3 }, { ...who('c'), count: 1 }],
      pairs: [{ from: who('a'), to: who('b'), count: 2 }, { from: who('a'), to: who('c'), count: 1 }, { from: who('c'), to: who('b'), count: 1 }],
    });
    expect((await core.mentionStats({ ...CHANNEL, scope: 'all', channelId: null })).mentioned).toEqual([{ ...who('b'), count: 3 }, { ...who('a'), count: 1 }, { ...who('c'), count: 1 }]);
  });

  it('narrows to a picked person’s mentions, made or received, and to the range', async () => {
    const { core } = start([
      { channelId: 'c1', ts: 0, authorId: 'a', content: '<@b>', extra: mention('b') },
      { channelId: 'c1', ts: 1, authorId: 'b', content: '<@c>', extra: mention('c') },
      { channelId: 'c1', ts: 2, authorId: 'c', content: '<@a>', extra: mention('a') },
    ]);
    expect(await core.mentionStats({ ...CHANNEL, authorId: 'b' })).toEqual({
      mentioned: [{ ...who('c'), count: 1 }],
      pairs: [{ from: who('a'), to: who('b'), count: 1 }, { from: who('b'), to: who('c'), count: 1 }],
    });
    expect((await core.mentionStats({ ...CHANNEL, sinceTs: 2 })).pairs).toEqual([{ from: who('c'), to: who('a'), count: 1 }]);
  });

  it('follows edits and leaves out hidden channels', async () => {
    const { t, core } = start([
      { channelId: 'c1', ts: 0, authorId: 'a', content: '<@b>', extra: mention('b') },
      { channelId: 'hidden', ts: 1, authorId: 'a', content: '<@secret>', extra: mention('secret') },
    ]);
    t.archive.setPrivacyMode(true);
    expect((await core.mentionStats({ ...CHANNEL, scope: 'all', channelId: null })).mentioned).toEqual([{ ...who('b'), count: 1 }]);
    const [id] = t.archive.arrive([{ channelId: 'c1', ts: 5, authorId: 'a', content: '<@c>', extra: mention('c') }]);
    t.archive.arrive([{ id, channelId: 'c1', ts: 5, authorId: 'a', content: '<@d>', extra: { ...mention('d'), edited_timestamp: new Date(6).toISOString() } }]);
    await expect.poll(async () => (await core.mentionStats(CHANNEL)).mentioned.map((p) => p.userId).sort()).toEqual(['b', 'd']);
  });

  it('bounds both lists to the top entries', async () => {
    const ids = Array.from({ length: STATS_TOP + 2 }, (_, n) => `p${String(n).padStart(2, '0')}`);
    const { core } = start(ids.map((id, n) => ({ channelId: 'c1', ts: n, authorId: 'a', content: `<@${id}>`, extra: mention(id) })));
    const stats = await core.mentionStats(CHANNEL);
    expect(stats.mentioned.map((p) => p.userId)).toEqual(ids.slice(0, STATS_TOP));
    expect(stats.pairs).toHaveLength(STATS_TOP);
  });
});
