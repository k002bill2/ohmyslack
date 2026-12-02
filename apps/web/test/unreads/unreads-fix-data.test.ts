/** FR-MSG-14 새 글 데이터 계층 수정(Codex r1 P1-1·P2-3·P2-4·P2-5·P2-6·P2-7). 참고 출처: 일반 관념. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REQUEST_TIMEOUT_MS } from '../../src/data/api.js';
import { writeCheckpoint } from '../../src/features/sync/index.js';
import { CONV, ME, flush, message, setup, summary } from '../sync/fake-server.js';

const settle = async (n = 10) => {
  for (let i = 0; i < n; i += 1) await flush();
};
const lifecycle = () => ({ doc: Object.assign(new EventTarget(), { visibilityState: 'visible' }), win: new EventTarget() });
const readBody = (init?: RequestInit) => JSON.parse(String(init?.body)) as { last_read_seq: number };

afterEach(() => {
  vi.useRealTimers();
});

/** 대화 화면 읽음(markRead)·새 글 읽음(markReadUpTo)이 같은 큐를 타는 세계. PUT 20의 첫 요청은 테스트가 풀 때까지 멈춘다. */
function readWorld() {
  const timers: (() => void)[] = [];
  let release: ((ok: boolean) => void) | null = null;
  let held = true;
  const puts: number[] = [];
  const h = setup({
    lifecycle: lifecycle(),
    setTimer: (fn) => timers.push(fn),
    fetch: (input, init) => {
      if (init?.method === 'PUT' && String(input).includes('/api/read-state')) {
        const seq = readBody(init).last_read_seq;
        puts.push(seq);
        if (seq === 20 && held) {
          held = false;
          return new Promise<Response>((resolve) => {
            release = (ok) =>
              resolve(ok ? new Response(JSON.stringify({ conversation_id: CONV, thread_root_id: null, last_read_seq: 20, updated_at: '2026-12-02T00:00:00Z' }), { status: 200 })
                : new Response(JSON.stringify({ error: { code: 'internal' } }), { status: 500 }));
          });
        }
      }
      return h.server.fetch(String(input), init);
    },
  });
  h.server.on('GET /api/conversations', () => ({ status: 200, body: { conversations: [summary({ last_seq: 20, unread_count: 20 })], next_cursor: null } }));
  h.server.on('PUT /api/read-state', (_url, init) => ({
    status: 200,
    body: { conversation_id: CONV, thread_root_id: null, last_read_seq: readBody(init).last_read_seq, updated_at: '2026-12-02T00:00:00Z' },
  }));
  writeCheckpoint(ME, 0, h.storage);
  const fire = () => timers.splice(0).forEach((fn) => fn());
  return { ...h, puts, fire, settle20: (ok: boolean) => release?.(ok) };
}

describe('FR-MSG-14 P1-1 명시 읽음과 대화 화면 읽음은 같은 큐', () => {
  it('대화에서 본 10이 대기 중일 때 /unreads에서 20을 표시하고 20이 실패하면 10은 결국 전송되고, 20 재시도는 단조', async () => {
    const w = readWorld();
    w.ds.open?.(CONV);
    expect(await w.ds.start()).toBe(true);
    await settle();
    w.ds.markRead?.(CONV, null, 10);
    const pending = w.ds.markReadUpTo!(CONV, 20);
    await settle();
    // 20 진행 중 묶음 타이머가 돌아도 10은 아직 보내지 않는다(20이 덮을 수 있다).
    w.fire();
    await settle();
    w.settle20(false);
    const result = await pending;
    expect(result.ok).toBe(false);
    await settle();
    // 실패 → 20 때문에 보류한 10을 되살려 재시도한다.
    w.fire();
    await settle();
    expect(w.puts).toContain(10);
    expect(w.puts.indexOf(10)).toBeGreaterThan(w.puts.indexOf(20));
    // 사용자가 다시 누르면 20이 간다 — 보낸 순서는 단조(10 → 20).
    expect((await w.ds.markReadUpTo!(CONV, 20)).ok).toBe(true);
    await settle();
    expect(w.puts.slice(w.puts.indexOf(10))).toEqual([10, 20]);
    expect(w.ds.getSnapshot().spaces[0]?.lastReadSeq).toBe(20);
  });

  it('명시 20이 진행 중일 때 대화에서 본 15도 20이 실패하면 되살아난다', async () => {
    const w = readWorld();
    w.ds.open?.(CONV);
    expect(await w.ds.start()).toBe(true);
    await settle();
    const pending = w.ds.markReadUpTo!(CONV, 20);
    await settle();
    w.ds.markRead?.(CONV, null, 15);
    w.fire();
    await settle();
    w.settle20(false);
    await pending;
    await settle();
    w.fire();
    await settle();
    expect(w.puts).toEqual([20, 15]);
  });

  it('연결됨이 아니면 명시 읽음은 보내지 않고 실패로 끝난다(무한 대기 없음)', async () => {
    const w = readWorld();
    const result = await w.ds.markReadUpTo!(CONV, 20);
    expect(result.ok).toBe(false);
    expect(w.puts).toEqual([]);
  });
});

describe('FR-MSG-14 P2-7 명시 읽음 결과 미확인', () => {
  it('timedOut이면 실패를 단정하지 않고 GET /api/conversations를 1회 다시 읽는다', async () => {
    const h = setup({
      lifecycle: lifecycle(),
      fetch: (input, init) => {
        if (init?.method === 'PUT' && String(input).includes('/api/read-state')) {
          return new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
        }
        return h.server.fetch(String(input), init);
      },
    });
    h.server.on('GET /api/conversations', () => ({ status: 200, body: { conversations: [summary({ last_seq: 5, unread_count: 5 })], next_cursor: null } }));
    writeCheckpoint(ME, 0, h.storage);
    expect(await h.ds.start()).toBe(true);
    await settle();
    const lists = () => h.server.log.filter((l) => l === 'GET /api/conversations').length;
    const before = lists();
    vi.useFakeTimers();
    const pending = h.ds.markReadUpTo!(CONV, 5);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 10);
    const result = await pending;
    await vi.advanceTimersByTimeAsync(10);
    expect(result).toEqual({ ok: false, status: 'network', timedOut: true });
    expect(lists() - before).toBe(1);
  });
});

describe('FR-MSG-14 P2-3·P2-5·P2-6·P2-4 listUnread·세대 신호', () => {
  it('listUnread는 거르기 전 has_more·마지막 seq를 함께 준다(tombstone만 있는 페이지)', async () => {
    const h = setup();
    h.server.on(`GET /api/conversations/${CONV}/messages`, () => ({
      status: 200,
      body: { messages: [4, 5, 6].map((n) => message(n, { body: null, deleted_at: '2026-12-02T00:00:00Z' })), has_more: true },
    }));
    expect(await h.ds.resume()).toBe(true);
    const result = await h.ds.listUnread!(CONV, 3);
    expect(result).toEqual({ ok: true, value: { messages: [], hasMore: true, lastRawSeq: 6 } });
  });

  it('로그아웃 뒤 listUnread는 GET을 보내지 않는다', async () => {
    const h = setup();
    h.server.on('POST /api/auth/logout', () => ({ status: 204 }));
    expect(await h.ds.resume()).toBe(true);
    await h.ds.logout();
    const before = h.server.log.length;
    const result = await h.ds.listUnread!(CONV, 0);
    expect(result.ok).toBe(false);
    expect(h.server.log.slice(before).filter((l) => l.includes('/messages'))).toEqual([]);
  });

  it('늦게 확인된 작성자 이름은 그 대화 세대를 올려 다시 조회하게 하고, 다시 받으면 이름이 있다', async () => {
    const h = setup();
    h.server.on(`GET /api/conversations/${CONV}/messages`, () => ({ status: 200, body: { messages: [message(4, { author_id: 'u-late' })], has_more: false } }));
    h.server.on(`GET /api/conversations/${CONV}/members`, () => ({ status: 200, body: { members: [{ id: 'u-late', display_name: '늦은이름', role: 'member' }] } }));
    expect(await h.ds.resume()).toBe(true);
    await settle();
    const rev = () => h.ds.getSnapshot().unreadsRevision?.get(CONV) ?? 0;
    const before = rev();
    const first = await h.ds.listUnread!(CONV, 0);
    expect(first.ok && first.value.messages[0]?.author).toBe('');
    await settle();
    expect(rev()).toBeGreaterThan(before);
    const second = await h.ds.listUnread!(CONV, 0);
    expect(second.ok && second.value.messages[0]?.author).toBe('늦은이름');
  });

  it('남의 메시지 수정·삭제 프레임은 그 대화 세대를 올린다', async () => {
    const h = setup();
    writeCheckpoint(ME, 0, h.storage);
    h.ds.open?.(CONV);
    expect(await h.ds.start()).toBe(true);
    await settle();
    const rev = () => h.ds.getSnapshot().unreadsRevision?.get(CONV) ?? 0;
    const r0 = rev();
    h.server.socket.push({ type: 'message.updated', conversation_id: CONV, change_id: 7, message: message(4, { body: '고침', edited_at: '2026-12-02T00:01:00Z' }) });
    await settle();
    const r1 = rev();
    expect(r1).toBeGreaterThan(r0);
    h.server.socket.push({ type: 'message.deleted', conversation_id: CONV, change_id: 8, message_id: message(4).id, seq: 4, deleted_at: '2026-12-02T00:02:00Z' });
    await settle();
    expect(rev()).toBeGreaterThan(r1);
  });

  it('410 snapshot 재초기화는 전체 세대(unreadsEpoch)를 올린다', async () => {
    const h = setup();
    let gone = true;
    h.server.on('GET /api/sync', (url) => {
      if (gone) {
        gone = false;
        return { status: 410, body: { error: { code: 'cursor_expired' } } };
      }
      return { status: 200, body: { changes: [], through_cursor: Number(url.searchParams.get('after')), scanned_through: 0, has_more: false, next_cursor: 0 } };
    });
    writeCheckpoint(ME, 5, h.storage);
    const before = h.ds.getSnapshot().unreadsEpoch ?? 0;
    expect(await h.ds.start()).toBe(true);
    await settle();
    expect(h.ds.getSnapshot().unreadsEpoch ?? 0).toBeGreaterThan(before);
  });
});
