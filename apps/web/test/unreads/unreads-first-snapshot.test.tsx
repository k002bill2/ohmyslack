/** FR-MSG-14 직접 로드 첫 렌더: 목록을 받기 전 첫 snapshot은 로딩 — 빈 상태가 한두 프레임 번쩍이지 않는다(QA9 P3). 참고 출처: 일반 관념. */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHttpDataSource } from '../../src/data/http-source.js';
import { createUnreadLoader, UnreadsScreen } from '../../src/features/unreads/index.js';
import { createSessionBus } from '../../src/features/sync/index.js';
import type { ActionResult } from '../../src/data/index.js';
import { UNREADS_COPY } from '../../src/ui/copy.js';
import { FakeServer, MemoryStorage } from '../sync/fake-server.js';

afterEach(cleanup);

function source() {
  const server = new FakeServer();
  return createHttpDataSource({
    fetch: server.fetch,
    wsUrl: 'wss://oms.test/api/ws',
    createSocket: server.createSocket,
    session: createSessionBus(() => undefined),
    storage: new MemoryStorage(),
    isOnline: () => true,
    setTimer: () => 0,
    clearTimer: () => undefined,
  });
}

describe('FR-MSG-14 직접 로드 첫 snapshot(목록 미수신) → 로딩, 빈 상태 렌더 0', () => {
  it('데이터 소스 첫 snapshot의 listState는 loading이다', () => {
    expect(source().getSnapshot().listState).toBe('loading');
  });

  it('첫 snapshot을 AppShell처럼 넘기면 새 글 화면 첫 렌더는 로딩이고 빈 상태가 없다', async () => {
    const snap = source().getSnapshot();
    const load = vi.fn(async (): Promise<never> => new Promise(() => undefined));
    render(
      <UnreadsScreen
        spaces={snap.spaces}
        {...(snap.listState === undefined ? {} : { listState: snap.listState })}
        connection={snap.connection}
        loader={createUnreadLoader(load)}
        markRead={vi.fn(async (): Promise<ActionResult<null>> => ({ ok: true, value: null }))}
        announce={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    // 첫 커밋(effect 전) 시점부터 빈 상태가 없어야 한다 — 그 프레임이 페인트된다.
    expect(screen.queryByText(UNREADS_COPY.emptyTitle)).toBeNull();
    expect(screen.queryByText(UNREADS_COPY.emptyHint)).toBeNull();
    expect(document.querySelector('.saved-skeleton')).not.toBeNull();
    await act(async () => await new Promise((r) => setTimeout(r, 0)));
    expect(screen.queryByText(UNREADS_COPY.emptyTitle)).toBeNull();
  });
});
