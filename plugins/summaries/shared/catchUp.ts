// Catch up: an on-demand recap of the Archive unread banner's range, shown above the log and never stored.
import type { SummaryItem } from './types';

/** The recap's sections, in the order shown; every one is listed, empty or not. */
export const CATCH_UP_SECTIONS = ['For you', 'Decisions', 'Discussions', 'Shared content'] as const;
export type CatchUpSection = (typeof CATCH_UP_SECTIONS)[number];

/** The banner's range, frozen at the click: one channel from its first unread message (inclusive) through `untilTs`. */
export interface CatchUpRequest {
  channelId: string;
  firstId: string;
  firstTs: number;
  untilTs: number;
}

export interface CatchUpResult {
  headline: string;
  /** Messages the model read. */
  messageCount: number;
  /** Messages in range left out as filler. */
  skippedCount: number;
  /** Each item cites only messages the model read. */
  sections: { title: CatchUpSection; items: SummaryItem[] }[];
}
