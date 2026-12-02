import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SAVED_MAX_PER_USER, SAVED_PAGE_LIMIT_MAX, type MessageView, type SavedIdsResponse, type SavedListResponse } from '../../src/shared.js';
import { SESSION_COOKIE } from '../../src/modules/auth/routes.js';
import { HOST, ORIGIN } from '../support/auth-app.js';
import { as, createChannel, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { history, send } from './msg-int-harness.js';

/** FR-MSG-12 / TRD R3.14: 저장된 항목(사용자 개인 상태). 주입 시계로 saved_at 동률을 만든다. 참고 출처: 일반 관념. */
let ctx: ConvIntContext;
let now = 0;

beforeEach(async () => {
  now = Date.parse('2026-12-02T00:00:00.000Z');
  ctx = await setupConvInt({ clock: () => now });
});

afterEach(async () => {
  await teardownConvInt(ctx);
});

type Who = Awaited<ReturnType<typeof as>>;
const path = (id: string): string => `/api/messages/${id}/saved`;
const put = (who: Who, id: string) => req(ctx.app, 'PUT', path(id), who);
const del = (who: Who, id: string) => req(ctx.app, 'DELETE', path(id), who);
const list = async (who: Who, query = ''): Promise<SavedListResponse> => {
  const res = await req(ctx.app, 'GET', `/api/saved${query}`, who);
  if (res.statusCode !== 200) throw new Error(`목록 실패: ${res.statusCode}`);
  return res.json();
};
const ids = async (who: Who): Promise<string[]> => {
  const res = await req(ctx.app, 'GET', '/api/saved/ids', who);
  if (res.statusCode !== 200) throw new Error(`ids 실패: ${res.statusCode}`);
  return res.json<SavedIdsResponse>().message_ids;
};
const rows = async (userId: string): Promise<number> =>
  (await ctx.schema.pool.query('SELECT 1 FROM saved_messages WHERE user_id = $1', [userId])).rowCount ?? -1;
const changeCount = async (): Promise<number> => (await ctx.schema.pool.query('SELECT 1 FROM conversation_changes')).rowCount ?? -1;
const code = (res: { json: <T>() => T }): string => res.json<{ error: { code: string } }>().error.code;

async function channelWithTwo(): Promise<{ a: Who; b: Who; c: Who; general: string }> {
  const a = await as(ctx.app, 'a');
  const b = await as(ctx.app, 'b');
  const c = await as(ctx.app, 'c');
  const general = await createChannel(ctx.app, a, 'general');
  await req(ctx.app, 'POST', `/api/conversations/${general}/join`, b);
  return { a, b, c, general };
}

describe('저장된 항목', () => {
  it('FR-MSG-12 저장·멱등 재저장·해제·멱등 재해제, 원문·답글 모두, saved.changed 이벤트는 변경 1건당 1회, conversation_changes·edited_at 불변', async () => {
    const { a, b, general } = await channelWithTwo();
    const events: { userId: string; messageId: string; saved: boolean }[] = [];
    ctx.app.messageEvents.on('saved', (e) => events.push({ userId: e.userId, messageId: e.messageId, saved: e.saved }));
    const root = await send(ctx.app, a, general, { body: '원문' });
    const reply = await send(ctx.app, a, general, { body: '답글', thread_root_id: root.id });
    const changesBefore = await changeCount();

    const first = await put(b, root.id);
    expect(first.statusCode).toBe(200);
    const savedAt = new Date(now).toISOString();
    expect(first.json()).toEqual({ message_id: root.id, saved: true, saved_at: savedAt });
    // 멱등 재저장: 기존 saved_at 그대로, 이벤트 0.
    now += 5_000;
    const again = await put(b, root.id);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ message_id: root.id, saved: true, saved_at: savedAt });
    expect((await put(b, reply.id)).statusCode).toBe(200);
    expect(await ids(b)).toEqual([reply.id, root.id]);
    expect(await ids(a)).toEqual([]);

    const removed = await del(b, root.id);
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toEqual({ message_id: root.id, saved: false, saved_at: null });
    const removedAgain = await del(b, root.id);
    expect(removedAgain.statusCode).toBe(200);
    expect(removedAgain.json()).toEqual({ message_id: root.id, saved: false, saved_at: null });

    expect(events).toEqual([
      { userId: ctx.ids.b, messageId: root.id, saved: true },
      { userId: ctx.ids.b, messageId: reply.id, saved: true },
      { userId: ctx.ids.b, messageId: root.id, saved: false },
    ]);
    expect(await rows(ctx.ids.b)).toBe(1);
    // 개인 상태: change log 0, 메시지 projection 불변(saved 필드 없음, edited_at null).
    expect(await changeCount()).toBe(changesBefore);
    const view = (await history(ctx.app, a, general)).messages.find((m) => m.id === root.id) as MessageView;
    expect(view.edited_at).toBeNull();
    expect('saved' in view).toBe(false);
  });

  it('FR-MSG-12 CSRF 없는 쓰기 403·미인증 401, 비참여자·없는·형식 밖 id·삭제된 메시지 404, 메시지 삭제는 저장 행을 지운다', async () => {
    const { a, b, c, general } = await channelWithTwo();
    const root = await send(ctx.app, a, general, { body: '원문' });
    const noCsrf = await ctx.app.inject({ method: 'PUT', url: path(root.id), headers: { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${b.token}` } });
    expect(noCsrf.statusCode).toBe(403);
    expect((await req(ctx.app, 'GET', '/api/saved')).statusCode).toBe(401);
    expect((await req(ctx.app, 'GET', '/api/saved/ids')).statusCode).toBe(401);
    for (const res of [await put(c, root.id), await del(c, root.id), await put(a, '00000000-0000-4000-8000-000000000000'), await put(a, 'not-a-uuid')]) {
      expect(res.statusCode).toBe(404);
      expect(code(res)).toBe('not_found');
    }
    expect(await rows(ctx.ids.c)).toBe(0);

    expect((await put(b, root.id)).statusCode).toBe(200);
    expect(await rows(ctx.ids.b)).toBe(1);
    expect((await req(ctx.app, 'DELETE', `/api/messages/${root.id}`, a)).statusCode).toBe(200);
    expect(await rows(ctx.ids.b)).toBe(0);
    expect((await put(b, root.id)).statusCode).toBe(404);
    expect((await del(b, root.id)).statusCode).toBe(404);
    expect(await ids(b)).toEqual([]);
  });

  it('FR-MSG-12 같은 사용자 같은 메시지 동시 저장 2회는 행 1·이벤트 1', async () => {
    const { a, b, general } = await channelWithTwo();
    const root = await send(ctx.app, a, general, { body: '원문' });
    let fired = 0;
    ctx.app.messageEvents.on('saved', () => {
      fired += 1;
    });
    const [x, y] = await Promise.all([put(b, root.id), put(b, root.id)]);
    expect([x.statusCode, y.statusCode]).toEqual([200, 200]);
    expect(await rows(ctx.ids.b)).toBe(1);
    expect(fired).toBe(1);
  });

  it('FR-MSG-12 사용자당 저장 상한: 새 저장은 409 saved_limit·행 불변, 이미 저장한 메시지 재저장은 200, 해제 후 새 저장은 다시 허용', async () => {
    const { a, b, general } = await channelWithTwo();
    const target = await send(ctx.app, a, general, { body: '대상' });
    const seeded = await ctx.schema.pool.query<{ id: string }>(
      `INSERT INTO messages (id, conversation_id, seq, author_id, client_message_id, body, created_at)
       SELECT gen_random_uuid(), $1, 100000 + g, $2, gen_random_uuid(), 'seed', now() FROM generate_series(1, $3::int) g RETURNING id`,
      [general, ctx.ids.a, SAVED_MAX_PER_USER],
    );
    await ctx.schema.pool.query('INSERT INTO saved_messages (user_id, message_id, saved_at) SELECT $1, unnest($2::uuid[]), now()', [
      ctx.ids.b,
      seeded.rows.map((r) => r.id),
    ]);
    expect(await rows(ctx.ids.b)).toBe(SAVED_MAX_PER_USER);

    const over = await put(b, target.id);
    expect(over.statusCode).toBe(409);
    expect(code(over)).toBe('saved_limit');
    expect(await rows(ctx.ids.b)).toBe(SAVED_MAX_PER_USER);
    const existing = seeded.rows[0]?.id as string;
    expect((await put(b, existing)).statusCode).toBe(200);
    expect((await ids(b)).length).toBe(SAVED_MAX_PER_USER);
    expect((await del(b, existing)).statusCode).toBe(200);
    expect((await put(b, target.id)).statusCode).toBe(200);
    expect(await rows(ctx.ids.b)).toBe(SAVED_MAX_PER_USER);
  });

  it('FR-MSG-12 목록은 최근 저장 순 키셋 페이지(동시각 동률은 message_id 내림차순, 누락·중복 0), 항목 필드, 잘못된 cursor·limit 400', async () => {
    const { a, b, general } = await channelWithTwo();
    const root = await send(ctx.app, a, general, { body: '원문' });
    const reply = await send(ctx.app, a, general, { body: '답글 본문', thread_root_id: root.id });
    const m2 = await send(ctx.app, a, general, { body: '둘' });
    const m3 = await send(ctx.app, a, general, { body: '셋' });
    // root·reply·m2는 같은 시각(동률), m3는 1ms 뒤.
    for (const id of [root.id, reply.id, m2.id]) expect((await put(b, id)).statusCode).toBe(200);
    now += 1;
    expect((await put(b, m3.id)).statusCode).toBe(200);
    const tied = [root.id, reply.id, m2.id].sort().reverse();
    const expected = [m3.id, ...tied];

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: SavedListResponse = await list(b, `?limit=2${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
      expect(page.items.length).toBeLessThanOrEqual(2);
      seen.push(...page.items.map((i) => i.message_id));
      cursor = page.next_cursor;
      pages += 1;
    } while (cursor !== null && pages < 10);
    expect(seen).toEqual(expected);
    expect(await ids(b)).toEqual(expected);

    const all = await list(b);
    expect(all.next_cursor).toBeNull();
    const item = all.items.find((i) => i.message_id === reply.id);
    expect(item).toEqual({
      message_id: reply.id,
      conversation_id: general,
      conversation: { kind: 'channel', name: 'general' },
      root_id: root.id,
      author_id: ctx.ids.a,
      body: '답글 본문',
      created_at: reply.created_at,
      edited_at: null,
      attachment_count: 0,
      saved_at: new Date(now - 1).toISOString(),
    });
    expect(all.items.find((i) => i.message_id === root.id)?.root_id).toBeNull();

    for (const bad of ['?cursor=garbage', `?cursor=${Buffer.from('x:y').toString('base64url')}`, '?limit=0', `?limit=${SAVED_PAGE_LIMIT_MAX + 1}`, '?limit=abc']) {
      const res = await req(ctx.app, 'GET', `/api/saved${bad}`, b);
      expect(res.statusCode).toBe(400);
    }
    expect((await list(b, `?limit=${SAVED_PAGE_LIMIT_MAX}`)).items.length).toBe(4);
  });

  it('FR-MSG-12 탈퇴하면 목록·ids에서 빠지고 해제 404(행은 유지), 재가입하면 다시 보인다, 삭제 채널의 항목은 제외', async () => {
    const { a, b, general } = await channelWithTwo();
    const msg = await send(ctx.app, a, general, { body: '원문' });
    expect((await put(b, msg.id)).statusCode).toBe(200);
    expect((await req(ctx.app, 'DELETE', `/api/conversations/${general}/membership`, b)).statusCode).toBe(204);
    expect((await list(b)).items).toEqual([]);
    expect(await ids(b)).toEqual([]);
    expect((await del(b, msg.id)).statusCode).toBe(404);
    expect(await rows(ctx.ids.b)).toBe(1);
    expect((await req(ctx.app, 'POST', `/api/conversations/${general}/join`, b)).statusCode).toBe(200);
    expect((await list(b)).items.map((i) => i.message_id)).toEqual([msg.id]);
    expect(await ids(b)).toEqual([msg.id]);

    const gone = await createChannel(ctx.app, a, 'gone');
    await req(ctx.app, 'POST', `/api/conversations/${gone}/join`, b);
    const doomed = await send(ctx.app, a, gone, { body: '사라질 채널' });
    // 고정 시계에서 saved_at 동률이면 순서가 무작위 UUID(message_id DESC)에 달려 간헐 실패한다 — 나중 저장을 1ms 뒤로.
    now += 1;
    expect((await put(b, doomed.id)).statusCode).toBe(200);
    expect(await ids(b)).toEqual([doomed.id, msg.id]);
    expect((await req(ctx.app, 'DELETE', `/api/conversations/${gone}`, a)).statusCode).toBe(204);
    expect(await ids(b)).toEqual([msg.id]);
    expect((await list(b)).items.map((i) => i.message_id)).toEqual([msg.id]);
    expect((await put(b, doomed.id)).statusCode).toBe(404);
  });
});
