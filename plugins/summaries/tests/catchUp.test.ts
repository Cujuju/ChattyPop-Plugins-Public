// Contract: Catch up reads only its channel from the first unread message through the click, keeps what it cites, stores nothing,
// and main answers its wait for history only once sync reached the first unread message.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aiSettingsFrom } from '@shared/aiProviders';
import { snowflakeFromMs, snowflakeToMs } from '@shared/discord';
import type { Archive } from '@core/archive';
import { ARRIVAL } from '@core/arrival';
import type { Db } from '@core/db';
import type { CompletionRequest } from '@core/ai/types';
import { archiveRead } from '@core/plugins/pluginDb';
import { archivePayloads } from '@core/plugins/archivePayloads';
import type { MainContext } from '@plugin-sdk/main';
import { rawMessage, seedArchive, tempDb } from '@chattypop/host-testing';
import { catchUp } from '../core/catchUp';
import { SUMMARIES_TABLE } from '../core/schema';
import { Summarizer } from '../core/summarize';
import summariesMain from '../main';
import { CATCH_UP_SECTIONS, type CatchUpRequest } from '../shared/catchUp';
import { plugin, type SummaryMainCalls } from '../shared';
import { adoptSummaries, fakeRegistry, TEST_PREFS } from './summariesHarness';

// The provider plugins this plugin asks: stand-ins, since only the plugin under check is in the registry.
vi.mock('virtual:bundled-plugins/shared', async (build) => (await import('@chattypop/host-testing/fixtureProviders')).withFixtureProviders(build));
vi.mock('electron', () => ({ dialog: {} }));
vi.mock('@main/diagnostics', () => ({ diag: vi.fn() }));

const GENERAL = '200000000000000001';
const OTHER = '200000000000000002';
const THREAD = '200000000000000003';
/** A Discord public thread's channel type. */
const PUBLIC_THREAD = 11;
/** A fresh profile's AI settings: Claude, hosted, is the default. */
const FRESH_AI = aiSettingsFrom({});
/** Small enough that an 800-message log is summarized in several parts and merged. */
const SMALL_INPUT_CHARS = 10_000;
/** Discord user ids are numeric: summary text names people by them. */
const ALICE = { id: '400000000000000001', username: 'alice', global_name: 'Alice' };
/** The banner's first unread message is the first of a seeded run of messages, one per millisecond from here. */
const START = Date.UTC(2026, 11, 1, 9);

let db: Db;
let archive: Archive;
beforeEach(() => {
  db = adoptSummaries(tempDb());
  archive = seedArchive(db, [{ id: GENERAL }, { id: OTHER }]);
  archive.upsertThreads([{ id: THREAD, name: 'side talk', type: PUBLIC_THREAD, parent_id: GENERAL, last_message_id: null }], 0);
});

/** `count` messages in GENERAL from START, the first being the banner's first unread one. */
function seed(count: number): CatchUpRequest {
  archive.ingestMessages(Array.from({ length: count }, (_, i) => rawMessage(GENERAL, START + i, `message ${i}`, { author: ALICE })), ARRIVAL.gateway);
  return { channelId: GENERAL, firstId: snowflakeFromMs(START), firstTs: START, untilTs: START + count };
}

function summarizer(json: (req: CompletionRequest) => unknown, maxInputChars?: number, reader: () => string[] | null = () => ['Alice']) {
  const emitted: unknown[] = [];
  const { calls, registry } = fakeRegistry(() => db, json, undefined, maxInputChars);
  const s = new Summarizer(db, archiveRead(() => db), (ids) => archivePayloads(db, ids), registry, (e) => void emitted.push(e), reader);
  return { s, calls, emitted };
}

const refsIn = (text: string): string[] => [...text.matchAll(/\bm\d+\b/g)].map((m) => m[0]);
const idAt = (i: number): string => snowflakeFromMs(START + i);

describe('catch up', () => {
  it('reads all 300 messages, lists every section in order, keeps only citations to messages sent, and stores nothing', async () => {
    const req = seed(300);
    const { s, calls, emitted } = summarizer(() => ({
      headline: 'Launch moved to Friday',
      items: [
        { section: 'Decisions', parts: [{ text: 'Ship Friday.', refs: ['m1', 'm300'] }, { text: 'Invented.', refs: ['m301'] }] },
        { section: 'For you', parts: [{ text: '{{p1}} asked you to review.', refs: ['m2'] }] },
        { section: 'Discussions', parts: [{ text: 'No source.', refs: [] }] },
        { section: 'Shared content', parts: [{ text: 'Made up.', refs: ['m9999'] }] },
      ],
    }));
    const r = await catchUp(s, req, FRESH_AI, TEST_PREFS);
    expect(calls).toHaveLength(1);
    expect(refsIn(calls[0]!.prompt)).toHaveLength(300);
    expect(r).toMatchObject({ headline: 'Launch moved to Friday', messageCount: 300, skippedCount: 0 });
    expect(r.sections.map((x) => x.title)).toEqual([...CATCH_UP_SECTIONS]);
    const [forYou, decisions, discussions, shared] = r.sections.map((x) => x.items);
    expect(decisions).toEqual([{ parts: [{ text: 'Ship Friday.', citations: [expect.objectContaining({ messageId: idAt(0) }), expect.objectContaining({ messageId: idAt(299) })] }] }]);
    expect(forYou![0]!.parts[0]!.text).toBe('Alice asked you to review.');
    expect([discussions, shared]).toEqual([[], []]);
    expect(emitted).toEqual([]);
    expect(db.prepare(`SELECT COUNT(*) FROM ${SUMMARIES_TABLE}`).pluck().get()).toBe(0);
  });

  it('merges an 800-message log summarized in parts, keeping each point in its section with its sources', async () => {
    const req = seed(800);
    const { s, calls } = summarizer((c) => {
      const refs = refsIn(c.prompt);
      return c.prompt.startsWith('Part 1:')
        ? { headline: 'Merged', items: [{ section: 'Decisions', parts: [{ text: 'Merged decision.', refs }] }, { section: 'Shared content', parts: [{ text: 'A link.', refs: ['m800'] }] }] }
        : { headline: 'Part', items: [{ section: 'Decisions', parts: [{ text: 'Part decision.', refs: [refs[0]!, refs.at(-1)!] }] }] };
    }, SMALL_INPUT_CHARS);
    const r = await catchUp(s, req, FRESH_AI, TEST_PREFS);
    const parts = calls.slice(0, -1);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.flatMap((c) => refsIn(c.prompt))).toEqual(Array.from({ length: 800 }, (_, i) => `m${i + 1}`));
    const merge = calls.at(-1)!.prompt;
    expect(merge.match(/\[Decisions\]/g)).toHaveLength(parts.length);
    expect(r.messageCount).toBe(800);
    const [, decisions, , shared] = r.sections.map((x) => x.items.flatMap((i) => i.parts.flatMap((p) => p.citations.map((c) => c.messageId))));
    expect(decisions).toContain(idAt(0));
    expect(decisions).toContain(idAt(799));
    expect(decisions!.length).toBe(2 * parts.length);
    expect(shared).toEqual([idAt(799)]);
  });

  it('starts at the first unread message, numerically among those at its time, and reads only its channel through the click', async () => {
    const FIRST = '100000000000000000';
    const ts = snowflakeToMs(FIRST);
    // At the same millisecond: numerically before the first unread message, though it sorts after it as text.
    const EARLIER = (BigInt(FIRST) - 1n).toString();
    expect(snowflakeToMs(EARLIER)).toBe(ts);
    const until = ts + 10;
    archive.ingestMessages([
      rawMessage(GENERAL, ts - 1, 'before'),
      rawMessage(GENERAL, ts, 'same time earlier', { id: EARLIER }),
      rawMessage(GENERAL, ts, 'first unread', { id: FIRST }),
      rawMessage(GENERAL, ts, 'same time later', { id: (BigInt(FIRST) + 1n).toString() }),
      rawMessage(GENERAL, until, 'at the click'),
      rawMessage(GENERAL, until + 1, 'too late'),
      rawMessage(OTHER, ts + 1, 'elsewhere'),
      rawMessage(THREAD, ts + 1, 'in a thread'),
    ], ARRIVAL.gateway);
    const { s, calls } = summarizer(() => ({ headline: 'h', items: [{ section: 'For you', parts: [{ text: 'Guessed.', refs: ['m1'] }] }] }), undefined, () => null);
    const r = await catchUp(s, { channelId: GENERAL, firstId: FIRST, firstTs: ts, untilTs: until }, FRESH_AI, TEST_PREFS);
    const prompt = calls[0]!.prompt;
    expect(prompt.split('\n').map((l) => l.replace(/^.*: /, ''))).toEqual(['first unread', 'same time later', 'at the click']);
    expect(prompt).toMatch(/^\[m1\] .*first unread/);
    // No reader known: nothing is put to them.
    expect(r.sections[0]!.items).toEqual([]);
  });

  it('answers a range with no text to read with every section empty, not a failure', async () => {
    archive.ingestMessages([rawMessage(GENERAL, START, '')], ARRIVAL.gateway);
    const { s, calls } = summarizer(() => ({ headline: 'h', items: [] }));
    const r = await catchUp(s, { channelId: GENERAL, firstId: snowflakeFromMs(START), firstTs: START, untilTs: START + 1 }, FRESH_AI, TEST_PREFS);
    expect(r).toMatchObject({ messageCount: 0, skippedCount: 0, sections: CATCH_UP_SECTIONS.map((title) => ({ title, items: [] })) });
    expect(calls).toEqual([]);
  });

  it('follows the provider policy: a local-only channel never reaches a hosted model, and no chosen provider is named', async () => {
    const req = seed(1);
    archive.setChannelPolicy(GENERAL, { localAiOnly: true, textTier: 'full' });
    const { s, calls } = summarizer(() => ({ headline: 'h', items: [] }));
    await expect(catchUp(s, req, FRESH_AI, TEST_PREFS)).rejects.toThrow(/local AI only/);
    await expect(catchUp(s, req, FRESH_AI, { ...TEST_PREFS, defaultProvider: null })).rejects.toThrow(/No AI provider/);
    expect(calls).toEqual([]);
  });
});

describe("Catch up's wait for history (main)", () => {
  function served(outcome: { outcome: 'reached' | 'stopped' | 'failed'; message?: string }) {
    let calls: Partial<SummaryMainCalls> = {};
    const syncBackTo = vi.fn(async (channelIds: string[]) => channelIds.map((channelId) => ({ channelId, ...outcome })));
    summariesMain.activate({ syncBackTo, channels: { on: () => undefined, serve: (c: SummaryMainCalls) => void (calls = c) } } as unknown as MainContext<typeof plugin>);
    return { syncBackTo, syncBack: () => calls.syncBackTo!(GENERAL, START) };
  }

  it('resolves only when sync reached the first unread message', async () => {
    const reached = served({ outcome: 'reached' });
    await expect(reached.syncBack()).resolves.toBeUndefined();
    expect(reached.syncBackTo).toHaveBeenCalledWith([GENERAL], START);
    await expect(served({ outcome: 'stopped' }).syncBack()).rejects.toThrow(/stopped/);
    await expect(served({ outcome: 'failed', message: 'rate limited' }).syncBack()).rejects.toThrow(/rate limited/);
  });
});
