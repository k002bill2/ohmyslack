import { randomUUID } from 'node:crypto';
import { generateVAPIDKeys } from 'web-push';
import { describe, expect, it } from 'vitest';
import { PUSH_PAYLOAD_KEYS, pushPayloadSchema } from '../../src/shared.js';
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

function harness(opts: { readonly config?: PushConfig | undefined; readonly live?: (subscriptionId: string) => boolean } = {}) {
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
  const service = createPushService({ store, logger: { log: () => undefined }, clock: () => 1_000_000, ...(config === undefined ? {} : { config }), send, schedule: (task) => task() });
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
    service.notifyReminder(userId, { id, conversationId, threadRootId: null, fromBot: false });
    service.notifyReminder(userId, { id, conversationId, threadRootId: root, fromBot: true });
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
    const reminder = { id: randomUUID(), conversationId, threadRootId: null, fromBot: false };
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
    off.service.notifyReminder(randomUUID(), { id: randomUUID(), conversationId: randomUUID(), threadRootId: null, fromBot: false });
    await off.service.idle();
    expect(off.sent).toEqual([]);
    expect(off.queries).toEqual([]);

    const dead = harness({ live: () => false });
    dead.service.notifyReminder(randomUUID(), { id: randomUUID(), conversationId: randomUUID(), threadRootId: null, fromBot: false });
    await dead.service.idle();
    expect(dead.sent).toEqual([]);
  });
});
