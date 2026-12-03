/**
 * FR-MSG-14 · FR-SYNC-07 「새 글」 그룹 조회 실패 폭주 0(unreads-storm, UI_STATES §2-18-6·§5-2 C6) — 실제 api → http-source → 훅 경로.
 * 그룹 GET 2개 이상이 계속 실패해도 연결 상태가 바뀌지 않고(끊김→복귀→재조회 고리 0), 대화당 GET은 유한하다. 참고 출처: 일반 관념.
 */
import { useMemo, useSyncExternalStore } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createUnreadLoader, UnreadsScreen } from '../../src/features/unreads/index.js';
import type { ConnectionState } from '../../src/data/index.js';
import type { HttpDataSource } from '../../src/data/http-source.js';
import { CONV, U, flush, message, setup, summary, type Reply } from '../sync/fake-server.js';

afterEach(cleanup);

const CONV_B = U(11);
const CONVS = [CONV, CONV_B] as const;
/** 고리가 있으면 테스트가 끝나지 않을 수 있다 — 대화당 이 횟수를 넘으면 성공으로 바꿔 고리를 끊고 횟수로 판정한다. */
const LOOP_GUARD = 40;
const settle = async (ms: number) => {
  const until = Date.now() + ms;
  while (Date.now() < until) await act(async () => await flush());
};

function Live({ ds }: { readonly ds: HttpDataSource }) {
  const snap = useSyncExternalStore((l) => ds.subscribe(l), () => ds.getSnapshot());
  const loader = useMemo(() => createUnreadLoader((id: string, after: number) => ds.listUnread!(id, after)), [ds]);
  return (
    <UnreadsScreen
      spaces={snap.spaces}
      connection={snap.connection}
      loader={loader}
      {...(snap.unreadsRevision === undefined ? {} : { revision: snap.unreadsRevision })}
      {...(snap.unreadsEpoch === undefined ? {} : { epoch: snap.unreadsEpoch })}
      markRead={async () => ({ ok: true, value: null })}
      announce={() => undefined}
      onOpen={() => undefined}
    />
  );
}

/** 안 읽은 원글이 있는 대화 2개. 그룹 GET은 `fail`로 계속 실패한다(LOOP_GUARD 뒤 성공). */
function storm(fail: Reply, online = { value: true }) {
  const win = new EventTarget();
  const h = setup({
    isOnline: () => online.value,
    setTimer: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimer: (t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>),
    lifecycle: { doc: Object.assign(new EventTarget(), { visibilityState: 'visible' }), win },
  });
  h.server.on('GET /api/conversations', () => ({
    status: 200,
    body: {
      conversations: [
        summary({ last_seq: 2, unread_count: 2 }),
        summary({ id: CONV_B, name: 'random', last_seq: 2, unread_count: 2 }),
      ],
      next_cursor: null,
    },
  }));
  const calls = new Map<string, number>();
  let failing = true;
  for (const id of CONVS) {
    h.server.on(`GET /api/conversations/${id}/messages`, () => {
      const n = (calls.get(id) ?? 0) + 1;
      calls.set(id, n);
      if (failing && n <= LOOP_GUARD) return fail;
      return { status: 200, body: { messages: [message(1, { conversation_id: id, body: `새 글 ${id}` }), message(2, { conversation_id: id })], has_more: false } };
    });
  }
  const states: ConnectionState[] = [];
  h.ds.subscribe(() => {
    const c = h.ds.getSnapshot().connection;
    if (states.at(-1) !== c) states.push(c);
  });
  /** 경로 요청 수(쿼리 무시, 다른 경로의 접두 일치 제외). */
  const count = (route: string) => h.server.log.filter((l) => l === route || l.startsWith(`${route}?`)).length;
  return { ...h, win, calls, states, count, heal: () => (failing = false) };
}

describe('FR-MSG-14 · FR-SYNC-07 그룹 GET 지속 실패 → 폭주 0', () => {
  it.each<[string, Reply]>([
    ['네트워크 오류', 'network'],
    ['502', { status: 502 }],
    ['503', { status: 503 }],
    ['504', { status: 504 }],
    ['500', { status: 500, body: { error: { code: 'internal' } } }],
  ])('직접 로드(A), 그룹 2개 %s: 연결 상태 불변, 대화당 GET ≤ 2, 재동기화 반복 0', async (_name, fail) => {
    const h = storm(fail);
    render(<Live ds={h.ds} />);
    await act(async () => void (await h.ds.start()));
    await settle(400);
    expect(h.states.includes('offline')).toBe(false);
    for (const id of CONVS) expect(h.calls.get(id) ?? 0).toBeLessThanOrEqual(2);
    expect(h.count('GET /api/sync')).toBeLessThanOrEqual(1);
    expect(h.count('GET /api/me')).toBeLessThanOrEqual(1);
  });

  it('끊긴 채 진입(B) → 그룹 차단 유지한 채 복귀: 대화당 GET ≤ 2, 끊김 재진입 0', async () => {
    const online = { value: true };
    const h = storm('network', online);
    await h.ds.start();
    await settle(50);
    online.value = false;
    await act(async () => void h.win.dispatchEvent(new Event('offline')));
    render(<Live ds={h.ds} />);
    await settle(50);
    expect(h.ds.getSnapshot().connection).toBe('offline');
    const before = h.states.length;
    online.value = true;
    await act(async () => void h.win.dispatchEvent(new Event('online')));
    await settle(400);
    expect(h.states.slice(before).includes('offline')).toBe(false);
    for (const id of CONVS) expect(h.calls.get(id) ?? 0).toBeLessThanOrEqual(2);
  });

  it('실패가 풀린 뒤 진짜 끊김 → 복귀: 오류 그룹이 「다시 시도」 없이 회복된다(R2)', async () => {
    const online = { value: true };
    const h = storm('network', online);
    const view = render(<Live ds={h.ds} />);
    await act(async () => void (await h.ds.start()));
    await settle(100);
    expect(view.queryAllByRole('button', { name: '다시 시도' }).length).toBe(2);
    h.heal();
    online.value = false;
    await act(async () => void h.win.dispatchEvent(new Event('offline')));
    await settle(30);
    online.value = true;
    await act(async () => void h.win.dispatchEvent(new Event('online')));
    await settle(200);
    expect(h.ds.getSnapshot().connection).toBe('connected');
    expect(view.queryAllByRole('button', { name: '다시 시도' }).length).toBe(0);
    expect(view.getByText(`새 글 ${CONV}`)).toBeTruthy();
    expect(view.getByText(`새 글 ${CONV_B}`)).toBeTruthy();
  });
});
