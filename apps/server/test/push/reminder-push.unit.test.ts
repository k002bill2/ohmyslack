import { randomUUID } from 'node:crypto';
import { generateVAPIDKeys } from 'web-push';
import { describe, expect, it } from 'vitest';
import { PUSH_PAYLOAD_KEYS, REMINDER_LATE_PUSH_MAX_MS, pushPayloadSchema } from '../../src/shared.js';
import { createPushService, parsePushConfig, type PushConfig, type PushSend, type PushSendOptions, type PushStore } from '../../src/modules/push/index.js';
import type { MessageChange } from '../../src/modules/messages/events.js';

/** FR-MSG-16 / TRD §6-2 R3.17: 나중에 알림 push — payload kind:"reminder"·키 집합, Topic 없음, 대화별 60초 묶음 맵 읽기·쓰기 0. 참고 출처: 일반 관념. */
function vapid(): PushConfig {
  const keys = generateVAPIDKeys();
  const config = parsePushConfig(JSON.stringify({ public_key: keys.publicKey, private_key: keys.privateKey }), 'mailto:ops@example.test');
  if (config === undefined) throw new Error('VAPID 설정 생성 실패');
  return config;
}

const target = (path: string) => ({ id: randomUUID(), userId: randomUUID(), endpoint: `https://web.push.apple.com/${path}`, p256dh: 'p', auth: 'a' });

interface Sent {
  readonly endpoint: string;
  readonly payload: Record<string, unknown>;
  readonly options: PushSendOptions;
}

const NOW = 1_000_000;

/** 선점 식별(선점 시각)과 예정 시각 — 기본은 지금 예정·지금 선점. */
const due = (fields: { readonly id: string; readonly conversationId: string; readonly threadRootId: string | null; readonly fromBot: boolean }, remindAt = NOW) => ({
  ...fields,
  remindAt: new Date(remindAt),
  claimedAt: new Date(NOW),
});

function harness(
  opts: { readonly config?: PushConfig | undefined; readonly live?: (subscriptionId: string) => boolean; readonly clock?: () => number; readonly schedule?: (task: () => void) => void } = {},
) {
  const sub = target('dev');
  const queries: unknown[][] = [];
  const store = {
    context: () => Promise.resolve({ botDm: true, channel: false, rootAuthorId: null, rootAuthorKind: null }),
    targets: () => Promise.resolve([sub]),
    reminderTargets: (...args: unknown[]) => {
      queries.push(args);
      return Promise.resolve([sub]);
    },
    isLive: (_messageId: string, subscriptionId: string) => Promise.resolve(opts.live?.(subscriptionId) ?? true),
    markSuccess: () => Promise.resolve(),
    deleteById: () => Promise.resolve(),
  } as unknown as PushStore;
  const sent: Sent[] = [];
  const send: PushSend = (s, payload, options) => {
    sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload) as Record<string, unknown>, options });
    return Promise.resolve(201);
  };
  const config = 'config' in opts ? opts.config : vapid();
  const service = createPushService({ store, logger: { log: () => undefined }, clock: opts.clock ?? (() => NOW), ...(config === undefined ? {} : { config }), send, schedule: opts.schedule ?? ((task) => task()) });
  return { service, sent, sub, queries, config };
}

function created(conversationId: string): MessageChange {
  return {
    changeId: 1,
    message: { id: randomUUID(), conversationId, threadRootId: null, seq: 1, authorId: randomUUID(), authorKind: 'bot', mentionUserIds: [], deletedAt: null, body: 'x' },
  } as unknown as MessageChange;
}

describe('나중에 알림 push 경로', () => {
  it('payload는 kind:"reminder"·식별자만(키 집합 불변), Topic 없음, 대상은 그 사용자·현재 VAPID 키 구독', async () => {
    const { service, sent, sub, queries, config } = harness();
    const userId = randomUUID();
    const conversationId = randomUUID();
    const id = randomUUID();
    const root = randomUUID();
    service.notifyReminder(userId, due({ id, conversationId, threadRootId: null, fromBot: false }));
    service.notifyReminder(userId, due({ id, conversationId, threadRootId: root, fromBot: true }));
    await service.idle();
    expect(sent.map((s) => s.endpoint)).toEqual([sub.endpoint, sub.endpoint]);
    expect(sent.map((s) => s.payload)).toEqual([
      { v: 1, kind: 'reminder', conversation_id: conversationId, message_id: id, from_bot: false },
      { v: 1, kind: 'reminder', conversation_id: conversationId, message_id: id, thread_root_id: root, from_bot: true },
    ]);
    for (const s of sent) {
      expect(pushPayloadSchema.safeParse(s.payload).success).toBe(true);
      expect(Object.keys(s.payload).every((k) => (PUSH_PAYLOAD_KEYS as readonly string[]).includes(k))).toBe(true);
      expect('topic' in s.options).toBe(false);
    }
    expect(queries[0]?.slice(0, 2)).toEqual([userId, config?.keyId]);
  });

  it('같은 대화의 메시지 알림 60초 묶음과 서로 간섭하지 않는다(리마인더는 묶음 맵을 읽지도 쓰지도 않는다)', async () => {
    const { service, sent } = harness();
    const conversationId = randomUUID();
    const reminder = due({ id: randomUUID(), conversationId, threadRootId: null, fromBot: false });
    // 리마인더 먼저 → 같은 대화 메시지 알림은 묶이지 않고 나간다(리마인더가 맵을 쓰지 않음).
    service.notifyReminder(randomUUID(), reminder);
    service.onMessageCreated(created(conversationId));
    await service.idle();
    expect(sent.map((s) => s.payload.kind)).toEqual(['reminder', 'message']);
    expect(sent[1]?.options.topic).toBe(conversationId.replaceAll('-', ''));
    // 메시지 알림 직후(같은 60초 창) → 리마인더는 묶음에 먹히지 않는다(맵을 읽지 않음). 메시지 알림은 여전히 묶인다.
    service.notifyReminder(randomUUID(), reminder);
    service.onMessageCreated(created(conversationId));
    await service.idle();
    expect(sent.map((s) => s.payload.kind)).toEqual(['reminder', 'message', 'reminder']);
  });

  it('push 비활성이면 전송 0, 전송 직전 재확인이 false인 구독은 건너뛴다', async () => {
    const off = harness({ config: undefined });
    off.service.notifyReminder(randomUUID(), due({ id: randomUUID(), conversationId: randomUUID(), threadRootId: null, fromBot: false }));
    await off.service.idle();
    expect(off.sent).toEqual([]);
    expect(off.queries).toEqual([]);

    const dead = harness({ live: () => false });
    dead.service.notifyReminder(randomUUID(), due({ id: randomUUID(), conversationId: randomUUID(), threadRootId: null, fromBot: false }));
    await dead.service.idle();
    expect(dead.sent).toEqual([]);
  });

  it('스케줄러 판정 뒤 전송 작업 실행 전에 시계가 12시간을 넘기면(잠자기) 보내지 않는다, 정확히 12시간은 보낸다(TRD §6-4 ⑤ 발송 직전 재판정)', async () => {
    let now = NOW;
    const tasks: (() => void)[] = [];
    const { service, sent } = harness({ clock: () => now, schedule: (task) => tasks.push(task) });
    const fields = { conversationId: randomUUID(), threadRootId: null, fromBot: false };
    const stale = due({ id: randomUUID(), ...fields });
    const edge = due({ id: randomUUID(), ...fields }, NOW + 60 * 60_000);
    service.notifyReminder(randomUUID(), stale);
    service.notifyReminder(randomUUID(), edge);
    // 판정은 통과(예약됨) → 작업 실행 전 13시간 잠자기.
    now = NOW + 13 * 60 * 60_000;
    for (const task of tasks.splice(0)) task();
    await service.idle();
    expect(sent.map((s) => s.payload.message_id)).toEqual([edge.id]);
    expect(now - edge.remindAt.getTime()).toBe(REMINDER_LATE_PUSH_MAX_MS);
  });
});
