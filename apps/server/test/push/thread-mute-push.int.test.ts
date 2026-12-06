import { afterEach, describe, expect, it } from 'vitest';
import { PUSH_COALESCE_WINDOW_MS } from '../../src/shared.js';
import { channelWithBot, mute } from '../messages/thread-mute-int-harness.js';
import { decrypt, flush, sendAs, setupPushInt, teardownPushInt, type Device, type PushIntContext } from './push-harness.js';

/**
 * FR-MSG-15 / TRD §6-2 R3.16: 끈 스레드의 답글은 푸시 대상에서 빠진다. 예외 — 이 답글의 멘션 대상, 봇 결정 요청 답글.
 * 최상위 원문 알림 영향 0, payload 모양 불변. 참고 출처: 일반 관념.
 */
const BRIEFING = '[BR-000040] 아침 브리핑\n오늘 일정 1건';
const NOTICE = '[알림] 점검 실패 1건';
const CLARIFY = '❓ 어느 쪽으로 진행할까요?';
const DECISION = '[결정 필요] 배포 순서 확인';
let ctx: PushIntContext | undefined;

afterEach(async () => {
  await teardownPushInt(ctx);
  ctx = undefined;
});

function pastWindow(c: PushIntContext): void {
  c.received.splice(0);
  c.now += PUSH_COALESCE_WINDOW_MS + 1_000;
}

const who = (c: PushIntContext): string[] => c.received.map((r) => (r.path.includes('-a-') ? 'a' : r.path.includes('-b-') ? 'b' : '?')).sort();

function payloadOf(c: PushIntContext, d: Device, tag: string): Record<string, unknown> {
  const body = c.received.find((r) => r.path.includes(`-${tag}-`))?.body;
  return JSON.parse(decrypt(d, body ?? Buffer.alloc(0))) as Record<string, unknown>;
}

/** 채널 봇 원문 스레드, B가 끈 상태. */
async function mutedBriefingThread(): Promise<{ c: PushIntContext; channel: string; root: string; aDevice: Device; bDevice: Device }> {
  const c = (ctx = await setupPushInt());
  const f = await channelWithBot(c, 'agent-briefs');
  const root = await sendAs(c, c.botUserId, f.channel, { body: '📅 2026-12-06 브리핑' });
  await flush(c);
  expect((await mute(c, f.b, root)).statusCode).toBe(200);
  return { c, channel: f.channel, root, aDevice: f.aDevice, bDevice: f.bDevice };
}

describe('FR-MSG-15 푸시 대상 필터', () => {
  it('브리핑·[알림] 답글은 끈 사람 0·안 끈 사람 1, payload 모양은 기존과 같다', async () => {
    const { c, channel, root, aDevice } = await mutedBriefingThread();
    pastWindow(c);
    const reply = await sendAs(c, c.botUserId, channel, { threadRootId: root, body: BRIEFING });
    await flush(c);
    expect(who(c)).toEqual(['a']);
    expect(payloadOf(c, aDevice, 'a')).toEqual({ v: 1, kind: 'message', conversation_id: channel, message_id: reply, thread_root_id: root, from_bot: true });
    pastWindow(c);
    await sendAs(c, c.botUserId, channel, { threadRootId: root, body: NOTICE });
    await flush(c);
    expect(who(c)).toEqual(['a']);
  });

  it('봇 결정 요청(❓·[결정 필요]) 답글은 끈 사람에게도 보낸다', async () => {
    const { c, channel, root, bDevice } = await mutedBriefingThread();
    pastWindow(c);
    const reply = await sendAs(c, c.botUserId, channel, { threadRootId: root, body: CLARIFY });
    await flush(c);
    expect(who(c)).toEqual(['a', 'b']);
    expect(payloadOf(c, bDevice, 'b')).toEqual({ v: 1, kind: 'message', conversation_id: channel, message_id: reply, thread_root_id: root, from_bot: true });
    pastWindow(c);
    await sendAs(c, c.botUserId, channel, { threadRootId: root, body: DECISION });
    await flush(c);
    expect(who(c)).toEqual(['a', 'b']);
  });

  it('끈 사람을 멘션한 답글은 그 사람에게 보낸다(진행 표시라도 멘션 대상 유지)', async () => {
    const { c, channel, root } = await mutedBriefingThread();
    pastWindow(c);
    await sendAs(c, c.botUserId, channel, { threadRootId: root, body: '💻 Running git status', mentionUserIds: [c.conv.ids.b] });
    await flush(c);
    expect(who(c)).toEqual(['b']);
  });

  it('최상위 원문 알림은 영향 0 — 끈 스레드가 있어도 채널 봇 새 원문은 전원에게 간다', async () => {
    const { c, channel } = await mutedBriefingThread();
    pastWindow(c);
    await sendAs(c, c.botUserId, channel, { body: '📅 다음 날 브리핑' });
    await flush(c);
    expect(who(c)).toEqual(['a', 'b']);
  });

  it('봇 결정 요청 답글은 끈 원문 작성자에게도 간다(사람 ❓ 경로는 thread-mute-query.unit 단위 테스트가 근거)', async () => {
    const c = (ctx = await setupPushInt());
    const f = await channelWithBot(c, 'human-root');
    // 사람 원문 + 봇 결정 요청 답글은 원문 작성자에게 간다(B 원문, B가 끔 → 예외로 1).
    const root = await sendAs(c, c.conv.ids.b, f.channel, { body: 'B 원문' });
    await flush(c);
    expect((await mute(c, f.b, root)).statusCode).toBe(200);
    pastWindow(c);
    await sendAs(c, c.botUserId, f.channel, { threadRootId: root, body: CLARIFY });
    await flush(c);
    expect(who(c)).toEqual(['b']);
    // 봇 브리핑 답글은 원문 작성자 대상이지만 끈 상태라 0.
    pastWindow(c);
    await sendAs(c, c.botUserId, f.channel, { threadRootId: root, body: BRIEFING });
    await flush(c);
    expect(who(c)).toEqual([]);
  });
});
