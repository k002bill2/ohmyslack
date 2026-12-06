import type { LightMyRequestResponse } from 'fastify';
import type { ConversationSummary, ThreadMutedResponse } from '../../src/shared.js';
import { as, createChannel, req } from '../conversations/conv-int-harness.js';
import { conversations } from '../sync/sync-int-harness.js';
import { device, subscribe, type Device, type PushIntContext, type Session } from '../push/push-harness.js';

/** 스레드 알림 끄기(FR-MSG-15) int 테스트 공통 호출. 참고 출처: 일반 관념. */
export const mutePath = (rootId: string): string => `/api/threads/${rootId}/mute`;

export const mute = (c: PushIntContext, who: Session, rootId: string): Promise<LightMyRequestResponse> => req(c.conv.app, 'PUT', mutePath(rootId), who);
export const unmute = (c: PushIntContext, who: Session, rootId: string): Promise<LightMyRequestResponse> => req(c.conv.app, 'DELETE', mutePath(rootId), who);

export async function mutedIds(c: PushIntContext, who: Session): Promise<string[]> {
  const res = await req(c.conv.app, 'GET', '/api/threads/muted', who);
  if (res.statusCode !== 200) throw new Error(`muted 실패: ${res.statusCode}`);
  return res.json<ThreadMutedResponse>().root_message_ids;
}

export async function muteRows(c: PushIntContext, userId: string): Promise<number> {
  return (await c.conv.schema.pool.query('SELECT 1 FROM thread_mutes WHERE user_id = $1', [userId])).rowCount ?? -1;
}

/** 그 대화 목록 항목의 unread_threads(원문 id → 집계). */
export async function threadsOf(c: PushIntContext, who: Session, conversationId: string): Promise<ConversationSummary['unread_threads']> {
  const found = (await conversations(c.conv.app, who)).find((x) => x.id === conversationId);
  if (found === undefined) throw new Error('목록에 대화 없음');
  return found.unread_threads;
}

export const errorCode = (res: { json: <T>() => T }): string => res.json<{ error: { code: string } }>().error.code;

export interface MuteFixture {
  readonly a: Session;
  readonly b: Session;
  readonly aDevice: Device;
  readonly bDevice: Device;
  readonly channel: string;
}

/** 채널(owner A + 멤버 B + 봇), A·B 모두 구독. */
export async function channelWithBot(c: PushIntContext, name = 'mute-room'): Promise<MuteFixture> {
  const a = await as(c.conv.app, 'a');
  const b = await as(c.conv.app, 'b');
  const channel = await createChannel(c.conv.app, a, name);
  if ((await req(c.conv.app, 'POST', `/api/conversations/${channel}/join`, b)).statusCode !== 200) throw new Error('B 참여 실패');
  if ((await req(c.conv.app, 'POST', `/api/conversations/${channel}/bots`, a, { bot_user_id: c.botUserId })).statusCode !== 201) throw new Error('봇 추가 실패');
  const aDevice = device('a');
  const bDevice = device('b');
  await subscribe(c, a, aDevice);
  await subscribe(c, b, bDevice);
  return { a, b, aDevice, bDevice, channel };
}
