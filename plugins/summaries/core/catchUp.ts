// Catch up: the unread banner's range written as a summary run is, sorted into sections and kept to what it cites; never stored.
import type { AiSettings } from '@plugin-sdk/shared';
import { CATCH_UP_SECTIONS, type CatchUpRequest, type CatchUpResult } from '../shared/catchUp';
import { namedText } from '../shared/people';
import type { SummarySettings } from '../shared/settings';
import type { SummaryItem } from '../shared/types';
import { EmptyRangeError, NOTHING_NOTABLE, type Summarizer } from './summarize';
import type { WrittenItem } from './summaryWrite';

/** `item` with only the citations to messages the model read, and only its parts that keep one; none when no part does. */
function grounded(item: WrittenItem, read: ReadonlySet<string>): WrittenItem[] {
  const parts = item.parts.flatMap((p) => {
    const citations = p.citations.filter((c) => read.has(c.messageId));
    return citations.length ? [{ ...p, citations }] : [];
  });
  return parts.length ? [{ ...item, parts }] : [];
}

/** Every section, in order, with its items. */
const sectionsOf = (items: WrittenItem[]): CatchUpResult['sections'] =>
  CATCH_UP_SECTIONS.map((title) => ({ title, items: items.filter((i) => i.section === title).map(({ section: _, ...i }): SummaryItem => i) }));

export async function catchUp(summarizer: Summarizer, req: CatchUpRequest, settings: AiSettings, prefs: SummarySettings): Promise<CatchUpResult> {
  const started = Date.now();
  let run: Awaited<ReturnType<Summarizer['catchUp']>>;
  try {
    run = await summarizer.catchUp(req, settings, prefs);
  } catch (err) {
    // No message in range has text to read: a recap with nothing in it, not a failure to retry.
    if (err instanceof EmptyRangeError) return { headline: NOTHING_NOTABLE, messageCount: 0, skippedCount: 0, sections: sectionsOf([]) };
    throw err;
  }
  const { plan, sent, model, written } = run;
  const read = new Set(sent.map((l) => l.citation.messageId));
  // "For you" needs the reader: with none known, anything there was guessed.
  const items = (written?.items ?? []).flatMap((i) => grounded(i, read)).filter((i) => plan.opts.reader?.length || i.section !== 'For you');
  // Privacy mode and people's names, as every summary leaves core.
  const shown = await summarizer.shown({
    id: 0, createdAt: started, provider: plan.providerId, model, sinceTs: req.firstTs, untilTs: req.untilTs, channelIds: plan.channelIds, scope: null,
    messageCount: sent.length, skippedCount: plan.lines.length - sent.length, durationMs: Date.now() - started,
    headline: written?.headline ?? NOTHING_NOTABLE, items, actions: [], grouping: plan.opts.grouping, trigger: 'manual',
    usage: null, apiCostUsd: null, apiCostEstimated: false, jevCostUsd: null, themes: null, people: {}, authors: {},
  });
  const named = (text: string): string => namedText(text, shown.people);
  return {
    headline: named(shown.headline),
    messageCount: shown.messageCount,
    skippedCount: shown.skippedCount,
    sections: sectionsOf((shown.items as WrittenItem[]).map((i) => ({ ...i, parts: i.parts.map((p) => ({ ...p, text: named(p.text) })) }))),
  };
}
