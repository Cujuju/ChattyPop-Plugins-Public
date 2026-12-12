// The message log a summary run reads: one line per archived message with text, and its digest for the cache key.
import { USER_MENTION } from '@plugin-sdk/core';
import { createHash } from 'node:crypto';
import type { SummaryGrouping } from '../shared/settings';
import type { ArchiveRead } from '@plugin-sdk/core';
import { REPLY_MESSAGE_TYPE } from '@plugin-sdk/shared';
import { clipMessage } from '@plugin-sdk/core';
import { isFiller } from './filler';
import type { LogLine } from './summaryJev';
import { stamp } from './summaryPrompt';
import { markedTag, personTag, type TaggedPerson } from './people';

/** Precedes what a message links to (a fetched post's text, a preview), so the model tells it from what was said. */
const LINKED_MARK = '↳ links to:';

/**
 * Builds chronological or channel-grouped logs with short message refs, person tags, resolved mentions, multi-day dates, and clipped linked text.
 * `firstId`: the log starts at that message, leaving out those before it at `sinceTs` (log order: time, then numeric id).
 */
export async function readLog(read: ArchiveRead, channelIds: string[], sinceTs: number, untilTs: number, grouping: SummaryGrouping, skipObviousFiller = false, firstId?: string): Promise<LogLine[]> {
  if (!channelIds.length) return [];
  const from = firstId === undefined ? { sql: 'm.ts >= ?', params: [sinceTs] } : { sql: 'm.ts >= ? AND (m.ts, length(m.id), m.id) >= (?, ?, ?)', params: [sinceTs, sinceTs, firstId.length, firstId] };
  const rows = await read<{ id: string; channelId: string; channelName: string; ts: number; content: string; linked: string;
    deletedAt: number | null; author: string; authorId: string; isReply: number | null }>(`SELECT m.id, m.channel_id AS channelId, c.name AS channelName, m.ts, m.text AS content, m.linked,
    ${skipObviousFiller ? `json_extract(msg_json(m.raw_json), '$.type') = ${REPLY_MESSAGE_TYPE}` : 'NULL'} AS isReply,
    m.deleted_at AS deletedAt, m.author_plain_name AS author, m.author_id AS authorId
    FROM archive_all_messages m JOIN archive_all_channels c ON c.id = m.channel_id
    WHERE m.channel_id IN (${channelIds.map(() => '?').join(',')}) AND ${from.sql} AND m.ts <= ? AND (m.text != '' OR m.linked != '')
    ORDER BY m.ts, length(m.id), m.id`, [...channelIds, ...from.params, untilTs]);
  if (!rows.length) return [];
  if (grouping === 'channel') {
    const firstAt = new Map<string, number>();
    rows.forEach((r, i) => firstAt.has(r.channelId) || firstAt.set(r.channelId, i));
    rows.sort((a, b) => firstAt.get(a.channelId)! - firstAt.get(b.channelId)!); // stable: chronological within a channel
  }
  const ids = [...new Set(rows.flatMap((r) => [...r.content.matchAll(USER_MENTION)].map((m) => m[1]!)))];
  const names: Record<string, string> = Object.fromEntries(ids.length ? (await read<{ id: string; display_name: string }>(
    `SELECT id, display_name FROM archive_users WHERE id IN (${ids.map(() => '?').join(',')})`, ids)).map((r) => [r.id, r.display_name]) : []);
  const tags = new Map<string, TaggedPerson>();
  const person = (userId: string, name: string): TaggedPerson => {
    const known = tags.get(userId) ?? { tag: personTag(tags.size + 1), userId, name };
    tags.set(userId, known);
    return known;
  };
  const named = (text: string, tagged: boolean): string =>
    text.replace(USER_MENTION, (raw, id: string) => (names[id] ? `@${names[id]}${tagged ? ` ${markedTag(person(id, names[id]).tag)}` : ''}` : raw));
  const withDate = new Date(sinceTs).toDateString() !== new Date(untilTs).toDateString();
  const said = (r: (typeof rows)[number], tagged: boolean): string => {
    const own = clipMessage(named(r.content, tagged));
    return r.linked ? `${own} ${LINKED_MARK} ${clipMessage(r.linked)}`.trim() : own;
  };
  return rows.map((r, i) => {
    const ref = `m${i + 1}`;
    const deleted = r.deletedAt ? ' (deleted)' : '';
    const author = person(r.authorId, r.author);
    const tagged = `${r.author} ${markedTag(author.tag)}${deleted}: ${said(r, true)}`;
    return {
      ref,
      citation: { messageId: r.id, channelId: r.channelId, channelName: r.channelName, ts: r.ts },
      text: `[${ref}] #${r.channelName} ${stamp(r.ts, withDate)} ${tagged}`,
      plain: `${r.author}${deleted}: ${said(r, false)}`,
      // A bare link is no filler when its post has text.
      filler: skipObviousFiller && !r.linked && isFiller(r.content, r.isReply === 1),
      people: [author, ...[...r.content.matchAll(USER_MENTION)].flatMap((m) => (names[m[1]!] ? [tags.get(m[1]!)!] : []))],
    };
  });
}

/** Each message and its text: a new message, an edit, or a transcript or linked text arriving later each mean a new summary. */
export const logDigest = (lines: LogLine[]): string => createHash('sha256').update(JSON.stringify(lines.map((l) => [l.citation.messageId, l.plain]))).digest('hex');
