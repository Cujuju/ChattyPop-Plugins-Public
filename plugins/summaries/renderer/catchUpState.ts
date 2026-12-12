// Catch up's run for one opened instance: sync its channel back to the first unread message, then recap the frozen range.
import { createSignal, type Accessor } from 'solid-js';
import { desktopCoreClient, mainClient, onCleanup, type ArchiveUnreadProps } from '@plugin-sdk/renderer';
import { errorText } from '@plugin-sdk/renderer/kit';
import { plugin } from '../shared';
import type { CatchUpRequest, CatchUpResult } from '../shared/catchUp';

const main = mainClient(plugin);
const core = desktopCoreClient(plugin);

export type CatchUpStatus = 'syncing' | 'summarizing' | 'ready' | 'error';

export interface CatchUp {
  status: Accessor<CatchUpStatus>;
  result: Accessor<CatchUpResult | null>;
  error: Accessor<string | null>;
  /** Runs again over the same range. */
  retry(): void;
}

/** Starts at once (the instance opens on the owner's click); an attempt that is no longer the latest, or outlives the instance, changes nothing. */
export function createCatchUp(props: ArchiveUnreadProps): CatchUp {
  // The host freezes the range for the instance's life.
  const range: CatchUpRequest = { channelId: props.channelId, firstId: props.firstId, firstTs: props.firstTs, untilTs: props.untilTs };
  const [status, setStatus] = createSignal<CatchUpStatus>('syncing');
  const [result, setResult] = createSignal<CatchUpResult | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  let latest = 0;
  let open = true;
  onCleanup(() => void (open = false));
  const run = async (): Promise<void> => {
    const attempt = ++latest;
    const current = (): boolean => open && attempt === latest;
    setStatus('syncing');
    setResult(null);
    setError(null);
    try {
      await main.syncBackTo(range.channelId, range.firstTs);
      if (!current()) return;
      setStatus('summarizing');
      const r = await core.catchUp(range);
      if (!current()) return;
      setResult(r);
      setStatus('ready');
    } catch (err) {
      if (!current()) return;
      setError(errorText(err));
      setStatus('error');
    }
  };
  void run();
  return { status, result, error, retry: () => void run() };
}
