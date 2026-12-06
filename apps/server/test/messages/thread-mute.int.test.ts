import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { THREAD_MUTE_MAX_PER_USER, type ThreadMuteWriteResponse } from '../../src/shared.js';
import { SESSION_COOKIE } from '../../src/modules/auth/routes.js';
import { HOST, ORIGIN } from '../support/auth-app.js';
import { as, createChannel, req } from '../conversations/conv-int-harness.js';
import { PUSH_COALESCE_WINDOW_MS } from '../../src/shared.js';
import { flush, sendAs, setupPushInt, teardownPushInt, type PushIntContext } from '../push/push-harness.js';
import { channelWithBot, errorCode, mute, mutePath, mutedIds, muteRows, threadsOf, unmute } from './thread-mute-int-harness.js';

/** FR-MSG-15 / TRD R3.16: 스레드 알림 끄기(사용자 개인 상태). 주입 시계로 muted_at을 고정한다. 참고 출처: 일반 관념. */
let ctx: PushIntContext | undefined;

afterEach(async () => {
  await teardownPushInt(ctx);
  ctx = undefined;
});

const BRIEFING = '[BR-000031] 아침 브리핑\n오늘 일정 2건';

/** 앞 전송이 채운 묶음 창(60초)을 넘긴다 — 「0건」 판정이 묶음에 가려지지 않게. */
function pastWindow(c: PushIntContext): void {
  c.received.splice(0);
  c.now += PUSH_COALESCE_WINDOW_MS + 1_000;
}

const pathsOf = (c: PushIntContext): string[] => c.received.map((r) => (r.path.includes('-a-') ? 'a' : r.path.includes('-b-') ? 'b' : '?')).sort();

describe('스레드 알림 끄기', () => {
  it('FR-MSG-15 끄기·멱등 재끄기·켜기·멱등 재켜기, 답글 ID 400, 끈 스레드 새 답글은 unread_threads·푸시 0이고 멘션 답글은 남는다', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c);
    const root = await sendAs(c, c.conv.ids.b, channel, { body: 'B의 원문' });
    const reply0 = await sendAs(c, c.conv.ids.a, channel, { threadRootId: root, body: '첫 답글' });
    await flush(c);

    const first = await mute(c, b, root);
    expect(first.statusCode).toBe(200);
    const mutedAt = new Date(c.now).toISOString();
    expect(first.json<ThreadMuteWriteResponse>()).toEqual({ root_message_id: root, muted: true, muted_at: mutedAt });
    c.now += 5_000;
    const again = await mute(c, b, root);
    expect(again.statusCode).toBe(200);
    expect(again.json<ThreadMuteWriteResponse>()).toEqual({ root_message_id: root, muted: true, muted_at: mutedAt });
    expect(await mutedIds(c, b)).toEqual([root]);
    expect(await mutedIds(c, a)).toEqual([]);
    expect(await muteRows(c, c.conv.ids.b)).toBe(1);

    // 답글 ID는 400(읽을 수 있는 답글이라도).
    const onReply = await mute(c, b, reply0);
    expect(onReply.statusCode).toBe(400);
    expect(errorCode(onReply)).toBe('invalid_request');
    expect((await unmute(c, b, reply0)).statusCode).toBe(400);

    // 끈 스레드: 지난 답글의 미읽음도 unread_threads에서 빠진다(표시 필터).
    expect(await threadsOf(c, b, channel)).toEqual([]);

    const off = await unmute(c, b, root);
    expect(off.statusCode).toBe(200);
    expect(off.json<ThreadMuteWriteResponse>()).toEqual({ root_message_id: root, muted: false, muted_at: null });
    const offAgain = await unmute(c, b, root);
    expect(offAgain.statusCode).toBe(200);
    expect(offAgain.json<ThreadMuteWriteResponse>()).toEqual({ root_message_id: root, muted: false, muted_at: null });
    expect(await mutedIds(c, b)).toEqual([]);
    // 켜면 원래 집계로 복귀.
    expect((await threadsOf(c, b, channel)).map((t) => [t.root_message_id, t.unread_reply_count, t.mention_count])).toEqual([[root, 1, 0]]);

    expect((await mute(c, b, root)).statusCode).toBe(200);
    pastWindow(c);
    await sendAs(c, c.conv.ids.a, channel, { threadRootId: root, body: '둘째 답글' });
    await flush(c);
    expect(await threadsOf(c, b, channel)).toEqual([]);
    expect(c.received).toHaveLength(0);

    // 본인 대상 멘션 답글: 끈 스레드라도 unread_threads·푸시에 남는다.
    pastWindow(c);
    await sendAs(c, c.conv.ids.a, channel, { threadRootId: root, body: '@b 확인 부탁', mentionUserIds: [c.conv.ids.b] });
    await flush(c);
    expect((await threadsOf(c, b, channel)).map((t) => [t.root_message_id, t.unread_reply_count, t.mention_count])).toEqual([[root, 3, 1]]);
    expect(pathsOf(c)).toEqual(['b']);

    // 봇 원문 브리핑 스레드: 끈 사람 0·안 끈 사람 1(같은 전송).
    const briefRoot = await sendAs(c, c.botUserId, channel, { body: '📅 브리핑 스레드' });
    await flush(c);
    expect((await mute(c, b, briefRoot)).statusCode).toBe(200);
    pastWindow(c);
    await sendAs(c, c.botUserId, channel, { threadRootId: briefRoot, body: BRIEFING });
    await flush(c);
    expect(pathsOf(c)).toEqual(['a']);
    expect(await mutedIds(c, b)).toEqual([briefRoot, root]);
  });

  it('FR-MSG-15 CSRF 없는 쓰기 403·미인증 401, 비참여자·없는·형식 밖 id·삭제된 원문·삭제 채널 404(끄기·켜기 모두), 원문 삭제 뒤 행은 남는다', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c);
    const cUser = await as(c.conv.app, 'c');
    const root = await sendAs(c, c.conv.ids.a, channel, { body: '원문' });
    const noCsrf = await c.conv.app.inject({ method: 'PUT', url: mutePath(root), headers: { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${b.token}` } });
    expect(noCsrf.statusCode).toBe(403);
    expect((await req(c.conv.app, 'PUT', mutePath(root))).statusCode).toBe(401);
    expect((await req(c.conv.app, 'GET', '/api/threads/muted')).statusCode).toBe(401);
    for (const res of [await mute(c, cUser, root), await unmute(c, cUser, root), await mute(c, a, randomUUID()), await mute(c, a, 'not-a-uuid')]) {
      expect(res.statusCode).toBe(404);
      expect(errorCode(res)).toBe('not_found');
    }
    expect(await muteRows(c, c.conv.ids.c)).toBe(0);

    expect((await mute(c, b, root)).statusCode).toBe(200);
    expect((await req(c.conv.app, 'DELETE', `/api/messages/${root}`, a)).statusCode).toBe(200);
    // 저장과 다르게 행은 남는다(남은 답글 필터) — 쓰기는 404, ids는 원문 삭제와 무관하게 유지.
    expect(await muteRows(c, c.conv.ids.b)).toBe(1);
    expect((await mute(c, b, root)).statusCode).toBe(404);
    expect((await unmute(c, b, root)).statusCode).toBe(404);
    expect(await mutedIds(c, b)).toEqual([root]);

    const gone = await createChannel(c.conv.app, a, 'gone');
    await req(c.conv.app, 'POST', `/api/conversations/${gone}/join`, b);
    const doomed = await sendAs(c, c.conv.ids.a, gone, { body: '사라질 채널' });
    c.now += 1;
    expect((await mute(c, b, doomed)).statusCode).toBe(200);
    expect(await mutedIds(c, b)).toEqual([doomed, root]);
    expect((await req(c.conv.app, 'DELETE', `/api/conversations/${gone}`, a)).statusCode).toBe(204);
    expect(await mutedIds(c, b)).toEqual([root]);
    expect((await mute(c, b, doomed)).statusCode).toBe(404);
    expect((await unmute(c, b, doomed)).statusCode).toBe(404);
  });

  it('FR-MSG-15 같은 사용자 같은 원문 동시 끄기 2회는 행 1, 답글 0개 원문도 끌 수 있다', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c);
    const root = await sendAs(c, c.conv.ids.a, channel, { body: '답글 없는 원문' });
    const [x, y] = await Promise.all([mute(c, b, root), mute(c, b, root)]);
    expect([x.statusCode, y.statusCode]).toEqual([200, 200]);
    expect(x.json<ThreadMuteWriteResponse>().muted_at).toBe(y.json<ThreadMuteWriteResponse>().muted_at);
    expect(await muteRows(c, c.conv.ids.b)).toBe(1);
    expect((await mute(c, a, root)).statusCode).toBe(200);
  });

  it('FR-MSG-15 사용자당 끄기 상한: 새 끄기는 409 thread_mute_limit·행 불변, 이미 끈 원문 재끄기는 200, 켠 뒤 새 끄기는 다시 허용', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c);
    const target = await sendAs(c, c.conv.ids.a, channel, { body: '대상' });
    const seeded = await c.conv.schema.pool.query<{ id: string }>(
      `INSERT INTO messages (id, conversation_id, seq, author_id, client_message_id, body, created_at)
       SELECT gen_random_uuid(), $1, 100000 + g, $2, gen_random_uuid(), 'seed', now() FROM generate_series(1, $3::int) g RETURNING id`,
      [channel, c.conv.ids.a, THREAD_MUTE_MAX_PER_USER],
    );
    await c.conv.schema.pool.query('INSERT INTO thread_mutes (user_id, root_message_id, muted_at) SELECT $1, unnest($2::uuid[]), now()', [
      c.conv.ids.b,
      seeded.rows.map((r) => r.id),
    ]);
    expect(await muteRows(c, c.conv.ids.b)).toBe(THREAD_MUTE_MAX_PER_USER);

    const over = await mute(c, b, target);
    expect(over.statusCode).toBe(409);
    expect(errorCode(over)).toBe('thread_mute_limit');
    expect(await muteRows(c, c.conv.ids.b)).toBe(THREAD_MUTE_MAX_PER_USER);
    const existing = seeded.rows[0]?.id as string;
    expect((await mute(c, b, existing)).statusCode).toBe(200);
    expect((await mutedIds(c, b)).length).toBe(THREAD_MUTE_MAX_PER_USER);
    expect((await unmute(c, b, existing)).statusCode).toBe(200);
    expect((await mute(c, b, target)).statusCode).toBe(200);
    expect(await muteRows(c, c.conv.ids.b)).toBe(THREAD_MUTE_MAX_PER_USER);
    // 다른 사용자는 영향 없음.
    expect((await mute(c, a, target)).statusCode).toBe(200);
  });

  it('FR-MSG-15 탈퇴하면 ids에서 빠지고 켜기 404(행은 유지), 재가입하면 다시 보인다', async () => {
    const c = (ctx = await setupPushInt());
    const { b, channel } = await channelWithBot(c);
    const root = await sendAs(c, c.conv.ids.a, channel, { body: '원문' });
    expect((await mute(c, b, root)).statusCode).toBe(200);
    expect((await req(c.conv.app, 'DELETE', `/api/conversations/${channel}/membership`, b)).statusCode).toBe(204);
    expect(await mutedIds(c, b)).toEqual([]);
    expect((await unmute(c, b, root)).statusCode).toBe(404);
    expect(await muteRows(c, c.conv.ids.b)).toBe(1);
    expect((await req(c.conv.app, 'POST', `/api/conversations/${channel}/join`, b)).statusCode).toBe(200);
    expect(await mutedIds(c, b)).toEqual([root]);
  });
});
