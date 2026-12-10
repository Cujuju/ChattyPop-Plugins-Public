import { rollupRange, rollupView, type ArchiveRead } from '@plugin-sdk/core';
import { POSTERS_TOP, STATS_TOP, ATTACHMENT_KINDS, EDIT_DELAY_BUCKETS, type ActivityQuery } from '../shared/types';
import { AnalyticsPending } from './pending';
import { countWork } from './countWork';
import { COUNT_DATA, COUNT_VIEW, COUNT_ROLLUP_VERSION, ROLLUP_VERSION, type StatsRollups } from './rollups';
import { plugin } from '../shared';
import { scopeSql } from './stats';
import { cachedStats } from './readCache';
import { countProjection } from './countProjection';
import { PERSON_SILENCE_DAYS, QUIET_MIN_MESSAGES } from '../shared/personHistory';
import { VOICE_PEOPLE } from '../shared/voice';
import { REPEATED_LINK_MIN_SHARES } from '../shared/repeatedLinks';
import { MS_PER_DAY } from '@plugin-sdk/shared';
import type { TextQuery } from './query';


const SHARE_VIEW = rollupView(plugin, 'shares', ROLLUP_VERSION);
const COUNT_LIVE = rollupView(plugin, 'counts', COUNT_ROLLUP_VERSION, 'live');
const SHARE_LIVE = rollupView(plugin, 'shares', ROLLUP_VERSION, 'live');
const MENTION_VIEW = rollupView(plugin, 'mentions', ROLLUP_VERSION);
const MENTION_LIVE = rollupView(plugin, 'mentions', ROLLUP_VERSION, 'live');
const WEEK_DAYS = 7; // Calendar weeks contain seven local days.
const DAY_HOURS = 24; // Heatmap columns cover the local clock's twenty-four hours.
const DAY_BUCKETS_MAX_DAYS = 120; // Four months is the existing chart's switch to weekly bars.
// Read for everyone; a picked person narrows the projection (mentions: made or received).
const PEOPLE_MEMBERS = new Set(['peopleStats', 'personHistory', 'voiceStats', 'mentionStats']);

export async function projectCounts<T>(read: ArchiveRead, query: TextQuery, member: string, rollups?: StatsRollups, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const q = PEOPLE_MEMBERS.has(member) ? { ...query, authorId: null } : query;
  const scope = await scopeSql(read, { ...q, sinceTs: null, ...(q.scope === 'channels' ? { untilTs: null } : {}) });
  const places = await scopeSql(read, { ...q, authorId: null, sinceTs: null, ...(q.scope === 'channels' ? { untilTs: null } : {}) });
  signal?.throwIfAborted();
  // Beside counts, one per-target rollup: mentions for the mentions read, link shares otherwise.
  const forMentions = member === 'mentionStats';
  const targets = forMentions ? rollups?.mentions : rollups?.links;
  const countToken = rollups?.counts.snapshot(), targetToken = targets?.snapshot(), now = Date.now();
  const token = countToken && targetToken ? countToken + '/' + targetToken : null;
  const cuts = [...(query.sinceTs === null ? [] : [query.sinceTs, query.sinceTs - (now - query.sinceTs), now]),
    ...(query.scope === 'channels' && query.untilTs !== null ? [query.untilTs + 1] : [])];
  const needsTargets = member === 'activityStats' || member === 'repeatedLinks' || member === 'mentionStats';
  const columns = 'm.author_id, m.date, m.kind, m.url, m.n, m.text_n, m.edited_n, m.attachment_n, m.linked_n, m.first_ts, m.last_ts, m.first_id, m.name, m.payload';
  const targetRows = forMentions ? `SELECT m.channel_id, m.day, ${columns} FROM ${MENTION_VIEW} m` : `SELECT m.channel_id, m.day, ${columns} FROM ${SHARE_VIEW} m`;
  const targetLive = forMentions ? `SELECT m.channel_id, m.day FROM ${MENTION_LIVE} m` : `SELECT m.channel_id, m.day FROM ${SHARE_LIVE} m`;
  const rowsSql = `SELECT m.channel_id, m.day, ${columns} FROM ${COUNT_VIEW} m WHERE ${scope.sql} AND m.day NOT IN (SELECT value FROM json_each(?))`
    + (needsTargets ? ` UNION ALL ${targetRows} WHERE ${scope.sql}`
      + ' AND m.day NOT IN (SELECT value FROM json_each(?))' : '');
  const days = JSON.stringify([...new Set(cuts.flatMap((ts) => rollupRange(ts, ts).boundaryDays))]);
  const rowsParams = [...scope.params, days, ...(needsTargets ? [...scope.params, days] : [])];
  const load = async (view?: string) => (await read<T>('SELECT 1', [], { signal, priority: view ? 'interactive' : 'background', fold: {
    source: countWork.toString(), data: { ...COUNT_DATA, timeZone, mode: 'read', sql: scope.sql, params: scope.params, cuts, view, rowsSql, rowsParams,
      liveSql: rollups?.counts.liveView ? `SELECT m.channel_id, m.day FROM ${COUNT_LIVE} m WHERE ${places.sql} UNION ${targetLive} WHERE ${places.sql}` : undefined,
      liveParams: [...places.params, ...places.params],
      channelsSql: `SELECT DISTINCT m.channel_id FROM ${COUNT_VIEW} m WHERE ${scope.sql} UNION SELECT m.channel_id FROM ${COUNT_LIVE} m WHERE ${places.sql}`, channelsParams: [...scope.params, ...places.params],
      projector: countProjection.toString(), config: { query, member, now, timeZone, dayMs: MS_PER_DAY, weekDays: WEEK_DAYS, dayHours: DAY_HOURS,
        maxDayBuckets: DAY_BUCKETS_MAX_DAYS, top: STATS_TOP, postersTop: POSTERS_TOP, editIds: EDIT_DELAY_BUCKETS.map((b) => b.id), kinds: ATTACHMENT_KINDS,
        silenceDays: PERSON_SILENCE_DAYS, quietMin: QUIET_MIN_MESSAGES, voicePeople: VOICE_PEOPLE, minShares: REPEATED_LINK_MIN_SHARES } },
  } }))[0]!;
  const current = () => Boolean(token && rollups!.counts.snapshot() + '/' + targets!.snapshot() === token);
  return cachedStats(read, token ? JSON.stringify([member, query, token, member === 'activityStats' && query.sinceTs !== null ? now : null]) : null, current, async () => {
    const result = await load(rollups ? COUNT_VIEW : undefined);
    if (Intl.DateTimeFormat().resolvedOptions().timeZone !== timeZone) throw new AnalyticsPending();
    return result;
  });
}
