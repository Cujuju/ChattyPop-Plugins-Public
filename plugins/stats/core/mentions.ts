import type { ArchiveRead } from '@plugin-sdk/core';
import type { MentionStats } from '../shared/mentions';
import type { ActivityQuery } from '../shared/types';
import type { StatsRollups } from './rollups';
import { projectCounts } from './countRead';

export async function mentionStats(read: ArchiveRead, query: ActivityQuery, rollups?: StatsRollups): Promise<MentionStats> {
  return projectCounts(read, query, 'mentionStats', rollups);
}
