import { randomUUID } from 'node:crypto';
import { generateVAPIDKeys } from 'web-push';
import { describe, expect, it } from 'vitest';
import { createPushService, parsePushConfig, type PushSend, type PushStore } from '../../src/modules/push/index.js';
import type { MessageChange } from '../../src/modules/messages/events.js';

/** TRD §6-2: 대상 조회 뒤 전송 직전 재확인은 대상별이다 — 한 대상이 무효가 돼도 나머지에는 계속 보낸다. */
function created(conversationId: string): MessageChange {
  return {
    changeId: 1,
    message: {
      id: randomUUID(), conversationId, threadRootId: null, seq: 1, authorId: randomUUID(), authorKind: 'bot', mentionUserIds: [], deletedAt: null,
    },
  } as unknown as MessageChange;
}

function target(path: string) {
  return { id: randomUUID(), userId: randomUUID(), endpoint: `https://web.push.apple.com/${path}`, p256dh: 'p', auth: 'a' };
}

describe('push 전송 직전 대상별 재확인', () => {
  it('조회 뒤 무효가 된 대상 하나만 건너뛰고 앞뒤 대상에는 보낸다', async () => {
    const keys = generateVAPIDKeys();
    const config = parsePushConfig(JSON.stringify({ public_key: keys.publicKey, private_key: keys.privateKey }), 'mailto:ops@example.test');
    if (config === undefined) throw new Error('VAPID 설정 생성 실패');
    const first = target('first');
    const gone = target('gone');
    const last = target('last');
    const store = {
      context: () => Promise.resolve({ botDm: false, channel: true, rootAuthorId: null, rootAuthorKind: null }),
      targets: () => Promise.resolve([first, gone, last]),
      isLive: (_messageId: string, subscriptionId: string) =>
        new Promise<boolean>((resolve) => setTimeout(() => resolve(subscriptionId !== gone.id), 2)),
      markSuccess: () => Promise.resolve(),
      deleteById: () => Promise.resolve(),
    } as unknown as PushStore;
    const sent: string[] = [];
    const send: PushSend = (sub) => {
      sent.push(sub.endpoint);
      return Promise.resolve(201);
    };
    const service = createPushService({ store, logger: { log: () => undefined }, clock: () => 0, config, send, schedule: (task) => task() });
    service.onMessageCreated(created(randomUUID()));
    await service.idle();
    expect(sent).toEqual([first.endpoint, last.endpoint]);
  });
});
