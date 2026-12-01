import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REACTION_DISTINCT_MAX, REACTION_EMOJI, type MessageView } from '../../src/shared.js';
import { as, createChannel, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { history, replies, send } from './msg-int-harness.js';

let ctx: ConvIntContext;

beforeEach(async () => {
  ctx = await setupConvInt();
});

afterEach(async () => {
  await teardownConvInt(ctx);
});

type Who = Awaited<ReturnType<typeof as>>;
const path = (id: string, emoji: string): string => `/api/messages/${id}/reactions/${encodeURIComponent(emoji)}`;
const put = (who: Who, id: string, emoji: string) => req(ctx.app, 'PUT', path(id, emoji), who);
const del = (who: Who, id: string, emoji: string) => req(ctx.app, 'DELETE', path(id, emoji), who);
const reactOps = async (id: string): Promise<string[]> =>
  (await ctx.schema.pool.query<{ op: string }>('SELECT op FROM conversation_changes WHERE message_id = $1 ORDER BY change_id', [id])).rows.map((r) => r.op);

async function channelWithTwo(): Promise<{ a: Who; b: Who; c: Who; general: string }> {
  const a = await as(ctx.app, 'a');
  const b = await as(ctx.app, 'b');
  const c = await as(ctx.app, 'c');
  const general = await createChannel(ctx.app, a, 'general');
  await req(ctx.app, 'POST', `/api/conversations/${general}/join`, b);
  return { a, b, c, general };
}

describe('메시지 반응', () => {
  it('FR-MSG-11 추가·멱등 재추가·제거·멱등 재제거, 집계 정렬·count·user_ids, 이벤트는 커밋 후 변경 1건당 1회, edited_at 불변', async () => {
    const { a, b, general } = await channelWithTwo();
    const events: { changeId: number; messageId: string }[] = [];
    ctx.app.messageEvents.on('reactions', (e) => events.push({ changeId: e.changeId, messageId: e.messageId }));
    const created: unknown[] = [];
    ctx.app.messageEvents.on('created', (e) => created.push(e));
    const root = await send(ctx.app, a, general, { body: '원문' });
    const createdBefore = created.length;

    const first = await put(b, root.id, '👀');
    expect(first.statusCode).toBe(200);
    const firstJson = first.json<{ change_id: number | null; reactions: unknown[] }>();
    expect(firstJson.change_id).toEqual(expect.any(Number));
    expect(firstJson.reactions).toEqual([{ emoji: '👀', count: 1, user_ids: [ctx.ids.b] }]);
    // 멱등 재추가: 변화 0, change 0, 이벤트 0.
    const again = await put(b, root.id, '👀');
    expect(again.statusCode).toBe(200);
    expect(again.json<{ change_id: number | null }>().change_id).toBeNull();
    await put(a, root.id, '👍');
    await put(a, root.id, '👀');

    const page = await history(ctx.app, a, general);
    const view = page.messages.find((m) => m.id === root.id) as MessageView;
    expect(view.reactions).toEqual([
      { emoji: '👀', count: 2, user_ids: [ctx.ids.b, ctx.ids.a] },
      { emoji: '👍', count: 1, user_ids: [ctx.ids.a] },
    ]);
    expect(view.edited_at).toBeNull();

    const removed = await del(b, root.id, '👀');
    expect(removed.statusCode).toBe(200);
    // 정렬 기준은 **남아 있는** 행의 첫 반응 시각: b의 👀가 빠지면 a의 👀(👍 뒤)가 기준이 된다.
    expect(removed.json<{ reactions: unknown[] }>().reactions).toEqual([
      { emoji: '👍', count: 1, user_ids: [ctx.ids.a] },
      { emoji: '👀', count: 1, user_ids: [ctx.ids.a] },
    ]);
    const removedAgain = await del(b, root.id, '👀');
    expect(removedAgain.statusCode).toBe(200);
    expect(removedAgain.json<{ change_id: number | null }>().change_id).toBeNull();

    expect(await reactOps(root.id)).toEqual(['create', 'react', 'react', 'react', 'react']);
    expect(events).toHaveLength(4);
    expect(new Set(events.map((e) => e.changeId)).size).toBe(4);
    // unread·멘션·push 영향 0: 생성 이벤트(푸시·unread의 입력)는 늘지 않고 seq·edited_at도 그대로다.
    expect(created.length).toBe(createdBefore);
    const after = (await history(ctx.app, a, general)).messages.find((m) => m.id === root.id) as MessageView;
    expect(after.seq).toBe(root.seq);
    expect(after.edited_at).toBeNull();
    expect(after.mention_user_ids).toEqual([]);
  });

  it('FR-MSG-11 허용 밖 이모지 400·저장 0, 변형 선택자 차이는 같은 반응, 비참여자·없는 메시지 404, 삭제 메시지 404·반응 행 정리', async () => {
    const { a, b, c, general } = await channelWithTwo();
    const root = await send(ctx.app, a, general, { body: '원문' });
    for (const bad of ['x', '🦄🦄', '<script>', 'ab']) {
      const res = await put(a, root.id, bad);
      expect(res.statusCode).toBe(400);
      expect(res.json<{ error: { code: string } }>().error.code).toBe('invalid_reaction');
    }
    // 하트 기본형(변형 선택자 없음)과 이모지 표시형은 같은 반응이다.
    const bareHeart = String.fromCodePoint(0x2764);
    expect((await put(a, root.id, bareHeart)).statusCode).toBe(200);
    expect((await put(a, root.id, bareHeart + String.fromCodePoint(0xfe0f))).json<{ change_id: number | null }>().change_id).toBeNull();
    expect((await put(c, root.id, '👍')).statusCode).toBe(404);
    expect((await put(a, '00000000-0000-4000-8000-000000000000', '👍')).statusCode).toBe(404);
    const rows = await ctx.schema.pool.query('SELECT emoji FROM message_reactions WHERE message_id = $1', [root.id]);
    expect(rows.rowCount).toBe(1);

    const reply = await send(ctx.app, b, general, { body: '답글', thread_root_id: root.id });
    expect((await put(a, reply.id, '🎉')).statusCode).toBe(200);
    expect((await replies(ctx.app, a, root.id)).replies[0]?.reactions).toEqual([{ emoji: '🎉', count: 1, user_ids: [ctx.ids.a] }]);

    expect((await req(ctx.app, 'DELETE', `/api/messages/${root.id}`, a)).statusCode).toBe(200);
    expect((await put(b, root.id, '👍')).statusCode).toBe(404);
    expect((await ctx.schema.pool.query('SELECT 1 FROM message_reactions WHERE message_id = $1', [root.id])).rowCount).toBe(0);
    const tomb = (await history(ctx.app, a, general)).messages.find((m) => m.id === root.id) as MessageView;
    expect(tomb.reactions).toEqual([]);
  });

  it(`FR-MSG-11 서로 다른 이모지 ${REACTION_DISTINCT_MAX}개 상한: 새 이모지는 409 reaction_limit, 기존 이모지에 사람 추가는 허용`, async () => {
    const { a, b, general } = await channelWithTwo();
    const root = await send(ctx.app, a, general, { body: '원문' });
    for (const emoji of REACTION_EMOJI.slice(0, REACTION_DISTINCT_MAX)) expect((await put(a, root.id, emoji)).statusCode).toBe(200);
    const over = await put(b, root.id, REACTION_EMOJI[REACTION_DISTINCT_MAX] as string);
    expect(over.statusCode).toBe(409);
    expect(over.json<{ error: { code: string } }>().error.code).toBe('reaction_limit');
    expect((await put(b, root.id, REACTION_EMOJI[0] as string)).statusCode).toBe(200);
    const distinct = await ctx.schema.pool.query('SELECT DISTINCT emoji FROM message_reactions WHERE message_id = $1', [root.id]);
    expect(distinct.rowCount).toBe(REACTION_DISTINCT_MAX);
  });

  it('FR-MSG-11 같은 사람 같은 이모지 동시 2회는 행 1·change 1', async () => {
    const { a, general } = await channelWithTwo();
    const root = await send(ctx.app, a, general, { body: '원문' });
    const [x, y] = await Promise.all([put(a, root.id, '🔥'), put(a, root.id, '🔥')]);
    expect([x.statusCode, y.statusCode]).toEqual([200, 200]);
    expect((await ctx.schema.pool.query('SELECT 1 FROM message_reactions WHERE message_id = $1', [root.id])).rowCount).toBe(1);
    expect(await reactOps(root.id)).toEqual(['create', 'react']);
  });

  it('FR-MSG-11 sync catch-up: 단절 중 반응 변경이 누락·중복 없이 현재 집계로 접히고, 봇 경로(excludeOps react)는 반응 변경을 보지 않는다', async () => {
    const { a, b, general } = await channelWithTwo();
    const root = await send(ctx.app, a, general, { body: '원문' });
    const cursor = (await req(ctx.app, 'GET', '/api/sync?after=0', b)).json<{ through_cursor: number }>().through_cursor;
    await put(a, root.id, '✅');
    await put(b, root.id, '✅');
    await del(a, root.id, '✅');
    const res = await req(ctx.app, 'GET', `/api/sync?after=${cursor}`, b);
    expect(res.statusCode).toBe(200);
    const body = res.json<{ changes: { op: string; message: MessageView }[] }>();
    expect(body.changes).toHaveLength(1);
    expect(body.changes[0]?.op).toBe('react');
    expect(body.changes[0]?.message.reactions).toEqual([{ emoji: '✅', count: 1, user_ids: [ctx.ids.b] }]);
    const services = ctx.app.domainServices;
    if (services === undefined) throw new Error('domainServices 없음');
    const botView = await services.sync.sync(ctx.ids.b, cursor, undefined, undefined, ['react']);
    expect(botView.changes).toHaveLength(0);
  });
});
