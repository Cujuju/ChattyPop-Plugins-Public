import type { StatsIdentity, StatsPoster } from './types';

/** One person mentioning another: `count` is the messages from `from` that mention `to`. */
export interface MentionPair {
  from: StatsIdentity;
  to: StatsIdentity;
  count: number;
}

/** Who gets mentioned (count: messages mentioning them) and who mentions whom, most first. With a person picked, only their mentions, made or received. */
export interface MentionStats {
  mentioned: StatsPoster[];
  pairs: MentionPair[];
}
