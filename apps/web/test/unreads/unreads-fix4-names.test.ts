/** FR-MSG-14 새 글 이름 갱신 단일 경로(Codex r3 P2). 참고 출처: 일반 관념. */
import { describe, expect, it } from 'vitest';
import { CONV, flush, message, setup, summary, U } from '../sync/fake-server.js';

const settle = async (n = 10) => {
  for (let i = 0; i < n; i += 1) await flush();
};
const CONV_B = U(11);
const DM = U(12);
const PEER = 'u-peer';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** 이름 응답을 직접 풀어 주는 게이트가 달린 세계 — 두 그룹(A·B)과 DM 하나. */
function world(opts: { gateNames?: boolean; gateMembers?: boolean; author: string; dmPeer?: string }) {
  const gates: { names: (() => void) | null; members: (() => void) | null } = { names: null, members: null };
  const body = { users: [{ id: PEER, display_name: '상대이름', status: 'active', kind: 'human' }] };
  const h = setup({
    fetch: (input, init) => {
      const url = String(input);
      if (opts.gateNames === true && url.includes('/api/users/names')) {
        return new Promise<Response>((resolve) => {
          gates.names = () => resolve(json(body));
        });
      }
      if (opts.gateMembers === true && /\/api\/conversations\/[^/]+\/members/.test(url)) {
        return new Promise<Response>((resolve) => {
          gates.members = () => resolve(json({ members: [] }));
        });
      }
      return h.server.fetch(url, init);
    },
  });
  const convs = [summary({ last_seq: 4, unread_count: 1 }), summary({ id: CONV_B, name: 'b', last_seq: 4, unread_count: 1 })];
  if (opts.dmPeer !== undefined) convs.push(summary({ id: DM, kind: 'dm', name: null, peer_user_id: opts.dmPeer }));
  h.server.on('GET /api/conversations', () => ({ status: 200, body: { conversations: convs, next_cursor: null } }));
  const msgs = (c: string) => ({ status: 200, body: { messages: [message(4, { conversation_id: c, author_id: opts.author })], has_more: false } });
  h.server.on(`GET /api/conversations/${CONV}/messages`, () => msgs(CONV));
  h.server.on(`GET /api/conversations/${CONV_B}/messages`, () => msgs(CONV_B));
  const rev = (c: string) => h.ds.getSnapshot().unreadsRevision?.get(c) ?? 0;
  return { h, gates, rev };
}

describe('FR-MSG-14 r3 DM 상대 경로(notePeers)로 확인된 늦은 이름', () => {
  it('멤버 목록에 없는 DM 상대 U의 글이 있는 A·B 그룹 → 이름 응답 완료 뒤 두 그룹 모두 U 이름', async () => {
    const { h, gates, rev } = world({ gateNames: true, author: PEER, dmPeer: PEER });
    expect(await h.ds.resume()).toBe(true);
    await settle();
    expect(gates.names).not.toBeNull();
    const [a0, b0] = [rev(CONV), rev(CONV_B)];
    const [ra, rb] = await Promise.all([h.ds.listUnread!(CONV, 0), h.ds.listUnread!(CONV_B, 0)]);
    expect(ra.ok && ra.value.messages[0]?.author).toBe('');
    expect(rb.ok && rb.value.messages[0]?.author).toBe('');
    gates.names?.();
    await settle();
    expect(rev(CONV)).toBe(a0 + 1);
    expect(rev(CONV_B)).toBe(b0 + 1);
    const [ra2, rb2] = await Promise.all([h.ds.listUnread!(CONV, 0), h.ds.listUnread!(CONV_B, 0)]);
    expect(ra2.ok && ra2.value.messages[0]?.author).toBe('상대이름');
    expect(rb2.ok && rb2.value.messages[0]?.author).toBe('상대이름');
  });

  it('이미 이름을 알면 재조회·세대 변화 0(갱신이 반복돼도 그룹 GET 수 불변)', async () => {
    const { h, gates, rev } = world({ gateNames: true, author: PEER, dmPeer: PEER });
    expect(await h.ds.resume()).toBe(true);
    await settle();
    await Promise.all([h.ds.listUnread!(CONV, 0), h.ds.listUnread!(CONV_B, 0)]);
    gates.names?.();
    await settle();
    const [a1, b1] = [rev(CONV), rev(CONV_B)];
    const before = h.server.log.length;
    await h.ds.resume();
    await settle();
    expect(rev(CONV)).toBe(a1);
    expect(rev(CONV_B)).toBe(b1);
    expect(h.server.log.slice(before).filter((l) => /conversations\/[^/]+\/members|users\/names/.test(l))).toEqual([]);
  });
});

describe('FR-MSG-14 r3 이름 변경 경로마다 그룹 세대가 정확히 1회', () => {
  it('fetchNames 경로(대화 멤버 조회) → +1', async () => {
    const { h, rev } = world({ author: 'u-late' });
    h.server.on(`GET /api/conversations/${CONV}/members`, () => ({ status: 200, body: { members: [{ id: 'u-late', display_name: '늦은', role: 'member' }] } }));
    h.server.on(`GET /api/conversations/${CONV_B}/members`, () => ({ status: 200, body: { members: [{ id: 'u-late', display_name: '늦은', role: 'member' }] } }));
    expect(await h.ds.resume()).toBe(true);
    await settle();
    const [a0, b0] = [rev(CONV), rev(CONV_B)];
    await Promise.all([h.ds.listUnread!(CONV, 0), h.ds.listUnread!(CONV_B, 0)]);
    await settle();
    expect(rev(CONV)).toBe(a0 + 1);
    expect(rev(CONV_B)).toBe(b0 + 1);
  });

  it('멤버 목록 경로(listMembers) → +1', async () => {
    const { h, gates, rev } = world({ gateMembers: true, author: 'u-late' });
    expect(await h.ds.resume()).toBe(true);
    await settle();
    const [a0, b0] = [rev(CONV), rev(CONV_B)];
    await Promise.all([h.ds.listUnread!(CONV, 0), h.ds.listUnread!(CONV_B, 0)]);
    await settle();
    expect(gates.members).not.toBeNull();
    expect(rev(CONV)).toBe(a0);
    h.server.on('GET /api/members', () => ({ status: 200, body: { members: [{ id: 'u-late', display_name: '늦은', role: 'member', kind: 'human' }] } }));
    await h.ds.listMembers!();
    await settle();
    expect(rev(CONV)).toBe(a0 + 1);
    expect(rev(CONV_B)).toBe(b0 + 1);
  });

  it('새 이름이 없는 갱신(조회가 못 찾음)은 세대 불변', async () => {
    const { h, rev } = world({ author: 'u-none', dmPeer: 'u-none' });
    expect(await h.ds.resume()).toBe(true);
    await settle();
    const [a0, b0] = [rev(CONV), rev(CONV_B)];
    await Promise.all([h.ds.listUnread!(CONV, 0), h.ds.listUnread!(CONV_B, 0)]);
    await settle();
    expect(rev(CONV)).toBe(a0);
    expect(rev(CONV_B)).toBe(b0);
  });
});
