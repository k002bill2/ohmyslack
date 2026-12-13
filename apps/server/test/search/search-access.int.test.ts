import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { as, createChannel, openDm, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { send } from '../messages/msg-int-harness.js';
import { hitIds, search } from './search-int-harness.js';

/** FR-OPS-06 / TRD R3.39 검색 권한 범위(PRD 「권한 밖 결과 0건」). 참고 출처: 일반 관념(메신저 메시지 검색). */
let ctx: ConvIntContext;

beforeEach(async () => {
  ctx = await setupConvInt();
});

afterEach(async () => {
  await teardownConvInt(ctx);
});

const ok = (status: number): void => {
  expect(status).toBeGreaterThanOrEqual(200);
  expect(status).toBeLessThan(300);
};

describe('검색 권한 범위', () => {
  it('FR-OPS-06 SEARCH-SRV-01 비참여 채널·남의 DM 0건, 탈퇴하면 탈퇴 전 메시지도 0건, 재참여하면 다시 보인다, 스레드 답글 포함', async () => {
    const a = await as(ctx.app, 'a');
    const b = await as(ctx.app, 'b');
    const c = await as(ctx.app, 'c');
    const general = await createChannel(ctx.app, a, 'general');
    const secret = await createChannel(ctx.app, a, 'secret');
    ok((await req(ctx.app, 'POST', `/api/conversations/${general}/join`, b)).statusCode);
    const dmRes = await openDm(ctx.app, a, ctx.ids.c);
    ok(dmRes.statusCode);
    const dm = dmRes.json<{ id: string }>().id;

    const root = await send(ctx.app, a, general, { body: '권한키워드 일반 원문' });
    const reply = await send(ctx.app, a, general, { body: '권한키워드 답글', thread_root_id: root.id });
    const hidden = await send(ctx.app, a, secret, { body: '권한키워드 비참여 채널' });
    const dmMsg = await send(ctx.app, a, dm, { body: '권한키워드 남의 DM' });

    expect(new Set(await hitIds(ctx, b, '권한키워드'))).toEqual(new Set([root.id, reply.id]));
    expect(await hitIds(ctx, c, '권한키워드')).toEqual([dmMsg.id]);
    expect(new Set(await hitIds(ctx, a, '권한키워드'))).toEqual(new Set([root.id, reply.id, hidden.id, dmMsg.id]));
    const threadHit = (await search(ctx, b, { q: '권한키워드 답글' })).results;
    expect(threadHit.map((h) => [h.message_id, h.thread_root_id])).toEqual([[reply.id, root.id]]);

    ok((await req(ctx.app, 'DELETE', `/api/conversations/${general}/membership`, b)).statusCode);
    expect(await hitIds(ctx, b, '권한키워드')).toEqual([]);
    ok((await req(ctx.app, 'POST', `/api/conversations/${general}/join`, b)).statusCode);
    expect(new Set(await hitIds(ctx, b, '권한키워드'))).toEqual(new Set([root.id, reply.id]));
  });

  it('SEARCH-SRV-01 삭제된 메시지·삭제된 대화는 0건(작성자·소유자 포함)', async () => {
    const a = await as(ctx.app, 'a');
    const b = await as(ctx.app, 'b');
    const general = await createChannel(ctx.app, a, 'general');
    const doomed = await createChannel(ctx.app, a, 'doomed');
    for (const id of [general, doomed]) ok((await req(ctx.app, 'POST', `/api/conversations/${id}/join`, b)).statusCode);
    const gone = await send(ctx.app, a, general, { body: '삭제키워드 메시지' });
    const kept = await send(ctx.app, a, general, { body: '삭제키워드 남는 메시지' });
    await send(ctx.app, a, doomed, { body: '삭제키워드 삭제될 채널' });
    const ghost = await createChannel(ctx.app, a, 'ghost');
    ok((await req(ctx.app, 'POST', `/api/conversations/${ghost}/join`, b)).statusCode);
    await send(ctx.app, a, ghost, { body: '삭제키워드 멤버십이 남은 삭제 대화' });
    expect(await hitIds(ctx, b, '삭제키워드')).toHaveLength(4);

    ok((await req(ctx.app, 'DELETE', `/api/messages/${gone.id}`, a)).statusCode);
    ok((await req(ctx.app, 'DELETE', `/api/conversations/${doomed}`, a)).statusCode);
    // 방어: 대화 deleted_at만 있고 멤버십(left_at)은 열린 상태여도 0건 — 멤버십 필터와 독립으로 대화 삭제 조건을 고정한다.
    await ctx.schema.pool.query('UPDATE conversations SET deleted_at = now(), deleted_by = $2 WHERE id = $1', [ghost, ctx.ids.a]);
    for (const who of [a, b]) expect(await hitIds(ctx, who, '삭제키워드')).toEqual([kept.id]);
  });

  it('SEARCH-SRV-07 수정된 메시지는 새 본문으로만 검색되고 수정 전 본문으로는 0건', async () => {
    const a = await as(ctx.app, 'a');
    const general = await createChannel(ctx.app, a, 'general');
    const msg = await send(ctx.app, a, general, { body: '수정전단어 본문' });
    ok((await req(ctx.app, 'PATCH', `/api/messages/${msg.id}`, a, { body: '수정후단어 본문' })).statusCode);
    expect(await hitIds(ctx, a, '수정전단어')).toEqual([]);
    const after = await search(ctx, a, { q: '수정후단어' });
    expect(after.results.map((h) => [h.message_id, h.body])).toEqual([[msg.id, '수정후단어 본문']]);
  });
});
