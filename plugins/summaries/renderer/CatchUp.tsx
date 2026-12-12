import { For, Show, createSignal } from 'solid-js';
import type { ArchiveUnreadProps } from '@plugin-sdk/renderer';
import { clockTime, Icon, look, openArchive, shortDateTime } from '@plugin-sdk/renderer/kit';
import type { CatchUpResult } from '../shared/catchUp';
import { createCatchUp } from './catchUpState';
import { CHIP, CitationFlag, META } from './SummaryContent';
import summary from './Summary.module.css';
import styles from './CatchUp.module.css';

export function CatchUp(props: ArchiveUnreadProps) {
  const run = createCatchUp(props);
  const [collapsed, setCollapsed] = createSignal(false);
  const withDay = () => new Date(props.firstTs).toDateString() !== new Date(props.untilTs).toDateString();
  return (
    <section class={`${styles.panel} ${look.ruleBelow} ${look.text}`} data-size="sm" data-line="normal" aria-label="Catch up">
      <header class={styles.header}>
        <Icon name="summary" />
        <span class={`${styles.title} ${look.text}`} data-weight="semibold">Catch up</span>
        <Show when={run.status() === 'ready'}>
          <button type="button" class={look.quietLink} aria-expanded={!collapsed()} onClick={() => setCollapsed((v) => !v)}>
            {collapsed() ? 'Expand' : 'Collapse'}
          </button>
        </Show>
        <button type="button" class={`${styles.close} ${look.iconButton}`} data-variant="window" aria-label="Close catch up" title="Close" onClick={() => props.onClose()}>
          <Icon name="close" />
        </button>
      </header>
      <div class={styles.body} hidden={collapsed()}>
        <Show when={run.status() === 'syncing' || run.status() === 'summarizing'}>
          <div class={styles.note} role="status">
            {run.status() === 'syncing' ? 'Syncing messages before summarizing…' : 'Summarizing messages…'}
          </div>
        </Show>
        <Show when={run.status() === 'error'}>
          <div class={styles.note} role="alert">
            {run.error()} <button type="button" class={look.link} onClick={() => run.retry()}>Retry</button>
          </div>
        </Show>
        <Show when={run.result()} keyed>
          {(result) => <Recap result={result} count={props.count} withDay={withDay()} />}
        </Show>
      </div>
    </section>
  );
}

function Recap(props: { result: CatchUpResult; count: number; withDay: boolean }) {
  const first = () => props.result.sections.find((section) => section.items.length);
  const headline = () => {
    if (first()) return props.result.headline;
    if (props.result.messageCount) return 'No highlights with sources.';
    return props.result.skippedCount ? 'All messages were filtered.' : 'No messages to summarize.';
  };
  return (
    <>
      <div class={styles.note} role="status">
        <div class={`${summary.itemText} ${look.text}`} data-size="md" data-tone="primary">
          {headline()}
        </div>
        <div class={`${styles.counts} ${look.text}`} {...META}>
          {props.count} unread · {props.result.messageCount} summarized · {props.result.skippedCount} filtered
        </div>
      </div>
      <Show when={first()}>
        <For each={props.result.sections}>
          {(section) => (
            <details class={look.ruleAbove} data-rule="subtle" open={section === first()}>
              <summary class={`${styles.group} ${look.row} ${look.text}`} data-weight="semibold">
                {section.title} <span class={look.text} {...META}>{section.items.length}</span>
              </summary>
              <For each={section.items} fallback={<div class={styles.note}>No highlights in this section.</div>}>
                {(item) => (
                  <p class={`${styles.point} ${summary.itemText} ${look.text}`} data-tone="secondary" data-line="relaxed">
                    <For each={item.parts}>
                      {(part, index) => (
                        <>
                          {index() ? ' ' : ''}{part.text}
                          <For each={part.citations}>
                            {(c) => (
                              <button
                                type="button"
                                class={`${summary.cite} ${look.citation} ${look.text}`}
                                {...CHIP}
                                title="Open this message in the Archive"
                                onClick={() => void openArchive(c.channelId, c.messageId)}
                              >
                                {props.withDay ? shortDateTime(c.ts) : clockTime(c.ts)}
                              </button>
                            )}
                          </For>
                        </>
                      )}
                    </For>
                    <CitationFlag item={item} />
                  </p>
                )}
              </For>
            </details>
          )}
        </For>
      </Show>
    </>
  );
}
