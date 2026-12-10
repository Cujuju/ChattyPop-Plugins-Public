import { For, Show } from 'solid-js';
import { look } from '@plugin-sdk/renderer/kit';
import { mentions, namesChannelId, statsAuthor } from './state';
import { PosterIdentity, PosterRow } from './PosterRow';
import { Building, SHARE_ROW, Subheading, countLabel, formatCount, share } from './section';
import styles from './Stats.module.css';

/** Most mentioned people and who mentions whom; with a person picked, the mentions they made or received. */
export function Mentions() {
  return <section class={styles.section} aria-label="Mentions" aria-busy={mentions.loading}>
    <Show when={mentions.failure}><p class="cp-error" role="alert">Couldn't load Mentions. {mentions.failure}</p></Show>
    <Show when={mentions.loading && !mentions()}><p class={look.text} data-size="sm" data-tone="muted" role="status">Loading Mentions…</p></Show>
    <Building label="Mentions" read={mentions.result()} loading={mentions.loading} />
    <Show when={mentions()}>{(stats) => <>
      <p class={look.text} data-size="xs" data-tone="muted">Counts messages that @mention a person, replies that ping their author included.</p>
      <Subheading>{statsAuthor() === null ? 'Most mentioned' : 'Mentions most'}</Subheading>
      <ol class={styles.list}>
        <For each={stats().mentioned}>{(person, index) => <PosterRow poster={person} channelId={namesChannelId()} rank={index() + 1}
          max={stats().mentioned[0]?.count ?? 0} value={countLabel(person.count, 'mention')} />}</For>
      </ol>
      <Show when={!stats().mentioned.length}><p class={look.text} data-size="sm" data-tone="muted">No mentions in this range.</p></Show>
      <Subheading>Who mentions whom</Subheading>
      <ol class={styles.list}>
        <For each={stats().pairs}>{(pair, index) => <li class={`${styles.row} ${look.shareBar} ${look.text}`} {...SHARE_ROW} style={share(pair.count, stats().pairs[0]?.count ?? 0)}>
          <span class={styles.rowLead}>
            <span class={styles.rowCount}>{formatCount(index() + 1)}.</span>
            <PosterIdentity poster={pair.from} channelId={namesChannelId()} />
            <span>mentions</span>
            <PosterIdentity poster={pair.to} channelId={namesChannelId()} />
          </span>
          <span class={`${styles.rowCount} ${look.text}`} data-size="xs" data-tone="muted">{countLabel(pair.count, 'message')}</span>
        </li>}</For>
      </ol>
      <Show when={!stats().pairs.length}><p class={look.text} data-size="sm" data-tone="muted">No mentions in this range.</p></Show>
    </>}</Show>
  </section>;
}
