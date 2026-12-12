// Contract: an opened Catch up syncs its channel back to the first unread message before recapping the frozen range; a failure
// shows why and retries the same range, and a stale attempt or a closed instance changes nothing.
import { createRoot } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatchUpRequest, CatchUpResult } from '../shared/catchUp';

vi.mock('solid-js', async () => { const clientBuild = 'solid-js/dist/solid.cjs'; return import(clientBuild); });
const calls = vi.hoisted(() => ({ syncBackTo: vi.fn(), catchUp: vi.fn() }));
vi.mock('@plugin-sdk/renderer', async () => ({
  ...(await import('@plugin-sdk/renderer/containment')),
  mainClient: () => ({ syncBackTo: calls.syncBackTo }),
  desktopCoreClient: () => ({ catchUp: calls.catchUp }),
}));
vi.mock('@plugin-sdk/renderer/kit', () => ({ errorText: (err: Error) => err.message }));

/** The module's members these tests use; imported by path so the node type-check doesn't follow the SDK. */
interface CatchUp {
  status(): 'syncing' | 'summarizing' | 'ready' | 'error';
  result(): CatchUpResult | null;
  error(): string | null;
  retry(): void;
}
const statePath = '../renderer/catchUpState.ts';
const { createCatchUp } = (await import(statePath)) as { createCatchUp(props: CatchUpRequest & { count: number; onClose(): void }): CatchUp };

const RANGE: CatchUpRequest = { channelId: '200000000000000001', firstId: '300000000000000001', firstTs: 1_000, untilTs: 2_000 };
const RESULT: CatchUpResult = { headline: 'h', messageCount: 1, skippedCount: 0, sections: [] };

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const settle = (): Promise<void> => new Promise((r) => setTimeout(r));

function open() {
  return createRoot((dispose) => ({ run: createCatchUp({ ...RANGE, count: 1, onClose: () => undefined }), dispose }));
}

beforeEach(() => {
  calls.syncBackTo.mockReset();
  calls.catchUp.mockReset().mockResolvedValue(RESULT);
});

describe('catch up state', () => {
  it('syncs to the first unread message, then recaps the frozen range', async () => {
    const sync = deferred<void>();
    calls.syncBackTo.mockReturnValue(sync.promise);
    const { run } = open();
    expect(run.status()).toBe('syncing');
    expect(calls.syncBackTo).toHaveBeenCalledWith(RANGE.channelId, RANGE.firstTs);
    expect(calls.catchUp).not.toHaveBeenCalled();
    sync.resolve();
    await settle();
    expect(calls.catchUp).toHaveBeenCalledWith(RANGE);
    expect([run.status(), run.result()]).toEqual(['ready', RESULT]);
  });

  it('shows why sync failed without recapping, and a retry runs the same range again', async () => {
    calls.syncBackTo.mockRejectedValueOnce(new Error('Sync stopped before reaching the first unread message.')).mockResolvedValue(undefined);
    const { run } = open();
    await settle();
    expect([run.status(), run.error()]).toEqual(['error', 'Sync stopped before reaching the first unread message.']);
    expect(calls.catchUp).not.toHaveBeenCalled();
    run.retry();
    expect([run.status(), run.error()]).toEqual(['syncing', null]);
    await settle();
    expect(calls.syncBackTo.mock.calls).toEqual([[RANGE.channelId, RANGE.firstTs], [RANGE.channelId, RANGE.firstTs]]);
    expect(calls.catchUp).toHaveBeenCalledWith(RANGE);
    expect(run.status()).toBe('ready');
  });

  it('lets only the latest attempt change what shows', async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    calls.syncBackTo.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { run } = open();
    run.retry();
    second.resolve();
    await settle();
    first.reject(new Error('late'));
    await settle();
    expect(calls.catchUp).toHaveBeenCalledTimes(1);
    expect([run.status(), run.error()]).toEqual(['ready', null]);
  });

  it('never recaps once closed before sync answers', async () => {
    const sync = deferred<void>();
    calls.syncBackTo.mockReturnValue(sync.promise);
    const { run, dispose } = open();
    dispose();
    sync.resolve();
    await settle();
    expect(calls.catchUp).not.toHaveBeenCalled();
    expect(run.status()).toBe('syncing');
  });
});
