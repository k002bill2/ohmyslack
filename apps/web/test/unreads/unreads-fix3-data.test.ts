/** FR-MSG-13 새 글 데이터 계층 수정 3차(Codex r2 P2-1·P2-2·P2-3, QA2 Q1). 참고 출처: 일반 관념. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeCheckpoint } from '../../src/features/sync/index.js';
import { CONV, ME, U, flush, message, setup, summary } from '../sync/fake-server.js';

const settle = async (n = 10) => {
  for (let i = 0; i < n; i += 1) await flush();
};
const lifecycle = () => ({ doc: Object.assign(new EventTarget(), { visibilityState: 'visible' }), win: new EventTarget() });
const readBody = (init?: RequestInit) => JSON.parse(String(init?.body)) as { last_read_seq: number };
const CONV_B = U(11);

afterEach(() => {
  vi.useRealTimers();
});

describe('FR-MSG-13 r2-1 진행 중 명시 읽음은 확정 성공이 아니다', () => {
  it('seq 20 요청이 지연 중일 때 같은 키를 다시 누르면 같은 결과를 공유한다(첫 요청 실패 → 둘 다 실패)', async () => {
    const gate: { release: (() => void) | null } = { release: null };
    let first = true;
    const h = setup({
      lifecycle: lifecycle(),
      setTimer: () => 0,
      fetch: (input, init) => {
        if (init?.method === 'PUT' && String(input).includes('/api/read-state') && readBody(init).last_read_seq === 20 && first) {
          first = false;
          return new Promise<Response>((resolve) => {
            gate.release = () => resolve(new Response(JSON.stringify({ error: { code: 'internal' } }), { status: 500 }));
          });
        }
        return h.server.fetch(String(input), init);
      },
    });
    h.server.on('GET /api/conversations', () => ({ status: 200, body: { conversations: [summary({ last_seq: 20, unread_count: 20 })], next_cursor: null } }));
    writeCheckpoint(ME, 0, h.storage);
    expect(await h.ds.start()).toBe(true);
    await settle();
    const p1 = h.ds.markReadUpTo!(CONV, 20);
    await settle();
    const p2 = h.ds.markReadUpTo!(CONV, 20);
    await settle();
    gate.release?.();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.ok).toBe(false);
    expect(r2.ok).toBe(false);
  });
});

/** A·B 두 그룹이 같은 미지 작성자를 쓰는 세계. */
function twoGroupWorld(members: readonly { id: string; display_name: string; role: string }[]) {
  const h = setup();
  h.server.on('GET /api/conversations', () => ({
    status: 200,
    body: { conversations: [summary({ last_seq: 4, unread_count: 1 }), summary({ id: CONV_B, name: 'b', last_seq: 4, unread_count: 1 })], next_cursor: null },
  }));
  const msg = (conv: string) => ({ status: 200, body: { messages: [message(4, { conversation_id: conv, author_id: 'u-late' })], has_more: false } });
  h.server.on(`GET /api/conversations/${CONV}/messages`, () => msg(CONV));
  h.server.on(`GET /api/conversations/${CONV_B}/messages`, () => msg(CONV_B));
  h.server.on(`GET /api/conversations/${CONV}/members`, () => ({ status: 200, body: { members } }));
  h.server.on(`GET /api/conversations/${CONV_B}/members`, () => ({ status: 200, body: { members } }));
  const rev = (c: string) => h.ds.getSnapshot().unreadsRevision?.get(c) ?? 0;
  return { h, rev };
}

describe('FR-MSG-13 r2-2 같은 미지 작성자를 쓰는 모든 그룹의 세대', () => {
  it('A·B 그룹이 같은 미지 작성자 → 이름이 도착하면 두 그룹 모두 세대가 오르고 이름이 보인다', async () => {
    const { h, rev } = twoGroupWorld([{ id: 'u-late', display_name: '늦은이름', role: 'member' }]);
    expect(await h.ds.resume()).toBe(true);
    await settle();
    const [a0, b0] = [rev(CONV), rev(CONV_B)];
    const [ra, rb] = await Promise.all([h.ds.listUnread!(CONV, 0), h.ds.listUnread!(CONV_B, 0)]);
    expect(ra.ok && ra.value.messages[0]?.author).toBe('');
    expect(rb.ok && rb.value.messages[0]?.author).toBe('');
    await settle();
    expect(rev(CONV)).toBeGreaterThan(a0);
    expect(rev(CONV_B)).toBeGreaterThan(b0);
    const rb2 = await h.ds.listUnread!(CONV_B, 0);
    expect(rb2.ok && rb2.value.messages[0]?.author).toBe('늦은이름');
  });
});

describe('FR-MSG-13 Q1 새 이름을 가져오지 못했으면 세대 불변', () => {
  it('이름 조회가 작성자를 찾지 못하면(변화 없음) 두 그룹의 세대가 오르지 않아 재조회가 없다', async () => {
    const { h, rev } = twoGroupWorld([]);
    expect(await h.ds.resume()).toBe(true);
    await settle();
    const [a0, b0] = [rev(CONV), rev(CONV_B)];
    await Promise.all([h.ds.listUnread!(CONV, 0), h.ds.listUnread!(CONV_B, 0)]);
    await settle();
    expect(rev(CONV)).toBe(a0);
    expect(rev(CONV_B)).toBe(b0);
  });

  it('이미 알던 작성자뿐이면 그룹당 GET 1회(재조회 0)', async () => {
    const { h, rev } = twoGroupWorld([{ id: 'u-late', display_name: '늦은이름', role: 'member' }]);
    h.server.on('GET /api/members', () => ({ status: 200, body: { members: [{ id: 'u-late', display_name: '늦은이름', role: 'member' }] } }));
    expect(await h.ds.resume()).toBe(true);
    await settle();
    // 이름을 먼저 배운다(한 그룹 조회 → 이름 도착) 뒤, 새로 두 그룹을 조회한다.
    await h.ds.listUnread!(CONV, 0);
    await settle();
    const a0 = rev(CONV);
    const b0 = rev(CONV_B);
    const before = h.server.log.length;
    const [ra, rb] = await Promise.all([h.ds.listUnread!(CONV, 0), h.ds.listUnread!(CONV_B, 0)]);
    await settle();
    expect(ra.ok && ra.value.messages[0]?.author).toBe('늦은이름');
    expect(rb.ok && rb.value.messages[0]?.author).toBe('늦은이름');
    expect(rev(CONV)).toBe(a0);
    expect(rev(CONV_B)).toBe(b0);
    expect(h.server.log.slice(before).filter((l) => l.includes('/messages'))).toHaveLength(2);
    expect(h.server.log.slice(before).filter((l) => l.includes('/members'))).toEqual([]);
  });
});

describe('FR-MSG-13 r2-3 응답 뒤 세션 종료 재확인', () => {
  it('listUnread 응답 지연 중 로그아웃하면 응답 뒤 members/messages GET이 0', async () => {
    const gate: { release: (() => void) | null } = { release: null };
    const h = setup({
      fetch: (input, init) => {
        if (String(input).includes(`/api/conversations/${CONV}/messages`)) {
          return new Promise<Response>((resolve) => {
            gate.release = () => resolve(new Response(JSON.stringify({ messages: [message(4, { author_id: 'u-late' })], has_more: false }), { status: 200 }));
          });
        }
        return h.server.fetch(String(input), init);
      },
    });
    h.server.on('POST /api/auth/logout', () => ({ status: 204 }));
    h.server.on(`GET /api/conversations/${CONV}/members`, () => ({ status: 200, body: { members: [{ id: 'u-late', display_name: '늦은이름', role: 'member' }] } }));
    expect(await h.ds.resume()).toBe(true);
    await settle();
    const pending = h.ds.listUnread!(CONV, 0);
    await settle();
    await h.ds.logout();
    const before = h.server.log.length;
    gate.release?.();
    const result = await pending;
    await settle();
    expect(result.ok).toBe(false);
    expect(h.server.log.slice(before).filter((l) => l.includes('/members') || l.includes('/messages'))).toEqual([]);
  });
});
