// Summaries: archived recaps, scheduled rules, citations and notifications.
import { defineChannels, definePlugin, definePreference, finiteOr, type AppUsage, type ProviderId } from '@plugin-sdk/shared';
import { decodePrompts, decodeSpending } from './calls';
import type { CatchUpRequest, CatchUpResult } from './catchUp';
import { decodeComparisonId, decodeCompareRequest, decodeNoArgs, type Comparison, type ComparisonHead, type CompareProgress, type CompareRequest } from './compare';
import { summarize } from './rules';
import { SUMMARY_FEATURES, SUMMARY_QUERIES } from './queries';
import { decodeFailureRef, decodeSummaryRequest } from './request';
import type { Summary, SummaryEstimate, SummaryFailure, SummaryPageQuery, SummaryProgress, SummaryPrompts, SummaryRequest, SummaryRunFailure, SummarySpend } from './types';
import { DEFAULT_SUMMARY_SETTINGS, normalizeSummarySettings, type SummaryRuleOptions, type SummaryTrigger } from './settings';

/** Typed calls for desktop, phone and notification delivery. */
export interface SummaryCalls {
  summarize(request: SummaryRequest): Promise<Summary>;
  page(query: SummaryPageQuery): Summary[];
  /** Timed summaries that failed and are still owed, oldest first. */
  failures(): SummaryRunFailure[];
  /** Runs a failed timed summary again now; false when it is no longer owed. */
  retryFailure(runId: number, actionId: string): Promise<boolean>;
  estimate(request: SummaryRequest): SummaryEstimate | null;
  /** The system prompts a run would send; a rule's own options over Settings. */
  prompts(own?: SummaryRuleOptions): SummaryPrompts;
  usageSince(provider: ProviderId, sinceTs: number): AppUsage;
  /** What runs since each time cost, in order. */
  spending(sinceTs: number[]): SummarySpend[];
  /** The owner names a person: summary `id`'s `written` (a whole word or phrase) becomes `userId`; how many it linked. */
  linkPerson(id: number, written: string, userId: string): number;
  notifyAuto(): boolean;
  /** Runs a comparison and stores it. */
  compare(request: CompareRequest): Promise<Comparison>;
  /** Stops every comparison running, storing none of them; whether one was running. */
  cancelCompare(): boolean;
  /** Stored comparisons, newest first. */
  comparisons(): ComparisonHead[];
  comparison(id: number): Comparison | null;
  deleteComparison(id: number): boolean;
  /** Recaps the Archive unread banner's range once synced; nothing is stored or announced. */
  catchUp(request: CatchUpRequest): Promise<CatchUpResult>;
}

/** Main's calls, from desktop windows. */
export interface SummaryMainCalls {
  /** Resolves once `channelId`'s history reaches back to `sinceTs`; throws why when sync stops or fails first. */
  syncBackTo(channelId: string, sinceTs: number): Promise<void>;
}

/** Run progress and results; main only receives events that may notify. */
export interface SummaryEvents {
  progress: SummaryProgress;
  added: Summary;
  /** A stored run worth a notice: every one but a rule's older missed windows while it catches up. */
  announced: Summary;
  failed: SummaryFailure;
  compareProgress: CompareProgress;
  /** A comparison was stored or deleted. */
  comparisonsChanged: null;
}

/** Stable identities and legacy storage adoption. */

export const plugin = definePlugin({
  aiTools: ['read'],
  coverage: {
    noun: 'summary',
    past: 'summarized',
  },
  aiRuns: {
    singular: 'summary',
    plural: 'summaries',
    active: 'Summarizing',
  },
  storedContent: 'summaries',
  manifest: {
    id: 'summaries',
    name: 'Summaries',
    version: '1.45.2',
    description: 'Cited recaps of archived conversations, on demand or on a schedule.',
  },
  channels: defineChannels<{ core: SummaryCalls; main: SummaryMainCalls; events: SummaryEvents }>()({
    core: {
      // A run stores its summary and spends the owner's AI plan.
      summarize: { audiences: ['renderer', 'phone'], syncReads: { reason: 'Indexed per-message or stored-result lookups within the shared Core budget.' }, writes: true, decode: decodeSummaryRequest },
      page: { audiences: ['renderer', 'phone'], reads: true, writes: false },
      failures: { audiences: ['renderer', 'phone'], writes: false },
      // A retry runs the summary again and spends the owner's AI plan.
      retryFailure: { audiences: ['renderer', 'phone'], writes: true, decode: decodeFailureRef },
      estimate: { audiences: ['renderer', 'phone'], reads: true, writes: false },
      prompts: { audiences: ['renderer', 'phone'], writes: false, decode: decodePrompts },
      usageSince: { audiences: ['renderer', 'phone'], reads: true, writes: false },
      spending: { audiences: ['renderer', 'phone'], reads: true, writes: false, decode: decodeSpending },
      linkPerson: { audiences: ['renderer'], syncReads: { reason: 'Indexed per-message or stored-result lookups within the shared Core budget.' } },
      notifyAuto: ['main'],
      // A comparison stores its columns and spends each model's plan.
      compare: { audiences: ['renderer', 'phone'], syncReads: { reason: 'Indexed per-message or stored-result lookups within the shared Core budget.' }, writes: true, decode: decodeCompareRequest },
      cancelCompare: { audiences: ['renderer', 'phone'], writes: true, decode: decodeNoArgs },
      comparisons: { audiences: ['renderer', 'phone'], reads: true, writes: false },
      comparison: { audiences: ['renderer', 'phone'], reads: true, writes: false, decode: decodeComparisonId },
      deleteComparison: { audiences: ['renderer', 'phone'], writes: true, decode: decodeComparisonId },
      // Spends the owner's AI plan; stores nothing.
      catchUp: { audiences: ['renderer'], syncReads: { reason: 'Indexed per-message or stored-result lookups within the shared Core budget.' } },
    },
    main: { syncBackTo: ['renderer'] },
    events: {
      progress: ['renderer', 'phone'],
      added: ['renderer', 'phone'],
      announced: ['main'],
      failed: ['renderer', 'phone', 'main'],
      compareProgress: ['renderer', 'phone'],
      comparisonsChanged: ['renderer', 'phone'],
    },
  }),
  panels: [{
    id: 'summary',
    title: 'Summary',
    importance: 'primary',
    dialog: false,
    iconPath: 'M11 3.5 12.8 8.2 17.5 10 12.8 11.8 11 16.5 9.2 11.8 4.5 10 9.2 8.2z M18.5 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z',
    after: 'channels',
    presets: [{
      id: 'stacked',
      after: 'provider',
      size: 1,
    }, {
      id: 'side-by-side',
      after: 'provider',
      size: 3,
    }, {
      id: 'tabbed',
      before: 'chat',
    }],
  }],
  settings: [{
    id: 'summaries',
    label: 'Summaries',
    tab: {
      // Image text anchors after Summaries, so Summaries sits between Archive and Image text.
      after: 'archive',
      iconPath: 'M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M9 10h6M9 14h6M9 18h4',
    },
  }],
  shortcuts: [{
    key: 'j',
    hint: 'next/prev source',
    name: 'next source',
    hintGroup: 'citations',
    after: 'back',
  }, {
    key: 'k',
    hint: 'next/prev source',
    name: 'previous source',
    hintGroup: 'citations',
    after: 'j',
  }],
  rules: { actions: [summarize] },
  jev: {
    queries: SUMMARY_QUERIES,
    features: SUMMARY_FEATURES,
  },
  // Core redacts summaries under privacy mode, so one made before it changed is not sent.
  notices: [{ kind: 'summary', privacyScoped: true, after: 'plugin' }],
  archiveRefs: { summaries: { channels: 'channel_ids' }, comparisons: { channels: 'channel_ids' } },
  slots: {
    statusBar: [{ id: 'status', after: 'disk' }],
    archiveUnread: [{ id: 'catchUp' }],
    phoneSections: [{ id: 'summary', before: 'archive' }],
    ruleTemplates: [
      { id: 'digest', after: 'tags.tags' },
      { id: 'catchUp', after: 'summaries.digest' },
    ],
  },
  // The phone's Summary section starts on the owner's range and marks the newest summary seen; not prompts or focus.
  preferences: {
    /** The Summary panel rail's channel column is folded away. */
    channelsHidden: definePreference<boolean>({ default: false, normalize: (v: unknown) => v === true }),
    settings: definePreference({ default: DEFAULT_SUMMARY_SETTINGS, normalize: normalizeSummarySettings, phone: ['defaultRange'] }),
    /** The newest summary seen; null until first stored. */
    seenId: definePreference<number | null>({ default: null, normalize: finiteOr(null), phone: true }),
    /** When the retired schedule last ran the digest (#96), read once into the digest rule. */
    lastDigestAt: definePreference<number | null>({ default: null, normalize: finiteOr(null) }),
    /** Set once the #96 rules exist, so a deleted one is never made again. */
    autoMigrated: definePreference({ default: false, normalize: (v: unknown) => v === true }),
  },
  adopts: {
    settingFields: [
      { key: 'legacy.summarySettings', field: 'skipObviousFiller', name: 'settings' },
      { key: 'legacy.summarySettings', field: 'jevRouting', name: 'settings' },
      { key: 'ai', field: 'skipObviousFiller', name: 'settings' },
      { key: 'ai', field: 'jevRouting', name: 'settings' },
      // The global default provider, retired: it seeds each feature's own choice.
      { key: 'ai', field: 'defaultProvider', name: 'settings', shared: true },
    ],
    tables: { summaries: 'summaries' },
    settings: {
      summary: 'settings',
      'summary.seenId': 'seenId',
      'summary.lastDigestAt': 'lastDigestAt',
      'rules.autoSummariesMigrated': 'autoMigrated',
    },
    // Stored switches and phones' notice choices from before Summaries was a plugin.
    jevFeatures: {
      summaryFilter: 'summaryFilter',
      citationCheck: 'citationCheck',
      skipQuietStretches: 'skipQuietStretches',
      conversationChunks: 'conversationChunks',
      keyThemes: 'keyThemes',
      modelRouting: 'modelRouting',
    },
    noticeKinds: { summary: 'summary' },
    // The phone's section was `summary` before slot ids were stamped: a phone may have stored it.
    phoneSections: { summary: 'summary' },
  },
});
export default plugin;
