import { randomUUID } from 'node:crypto';
import { generateVAPIDKeys } from 'web-push';
import { describe, expect, it } from 'vitest';
import { createPushService, parsePushConfig, type PushStore } from '../../src/modules/push/index.js';
import type { PushTargetQuery } from '../../src/modules/push/repo.js';
import type { MessageChange } from '../../src/modules/messages/events.js';

/** FR-MSG-15(TRD §6-2 R3.16): 대상 질의에 끄기 예외(결정 요청은 봇 답글만, 멘션은 이 답글의 멘션 대상만)를 넘긴다. 참고 출처: 일반 관념. */
const ROOT_AUTHOR = randomUUID();
const MENTIONED = randomUUID();

function reply(authorKind: 'bot' | 'human', body: string, mentionUserIds: string[] = []): MessageChange {
  return {
    changeId: 1,
    message: {
      id: randomUUID(), conversationId: randomUUID(), threadRootId: randomUUID(), seq: 2, authorId: randomUUID(), authorKind, body, mentionUserIds, deletedAt: null,
    },
  } as unknown as MessageChange;
}

async function queryFor(event: MessageChange, botDm = false): Promise<PushTargetQuery | undefined> {
  const keys = generateVAPIDKeys();
  const config = parsePushConfig(JSON.stringify({ public_key: keys.publicKey, private_key: keys.privateKey }), 'mailto:ops@example.test');
  if (config === undefined) throw new Error('VAPID 설정 생성 실패');
  let seen: PushTargetQuery | undefined;
  const store = {
    context: () => Promise.resolve({ botDm, channel: !botDm, rootAuthorId: ROOT_AUTHOR, rootAuthorKind: 'human' }),
    targets: (q: PushTargetQuery) => {
      seen = q;
      return Promise.resolve([]);
    },
  } as unknown as PushStore;
  const service = createPushService({ store, logger: { log: () => undefined }, clock: () => 0, config, schedule: (task) => task() });
  service.onMessageCreated(event);
  await service.idle();
  return seen;
}

describe('FR-MSG-15 push 대상 질의 — 끄기 예외 전달', () => {
  it('봇 결정 요청 답글은 decisionRequest true, 브리핑 답글은 false', async () => {
    expect((await queryFor(reply('bot', '❓ 어느 쪽?')))?.decisionRequest).toBe(true);
    expect((await queryFor(reply('bot', '[결정 필요] 순서')))?.decisionRequest).toBe(true);
    expect((await queryFor(reply('bot', '[BR-000001] 브리핑')))?.decisionRequest).toBe(false);
  });

  it('사람이 쓴 ❓ 답글은 결정 요청 예외가 아니다(Jarvis DM 사람 답글 → 원문 작성자 대상이지만 decisionRequest false)', async () => {
    const q = await queryFor(reply('human', '❓ 이거 맞아?'), true);
    expect(q?.userIds).toEqual([ROOT_AUTHOR]);
    expect(q?.decisionRequest).toBe(false);
  });

  it('멘션 예외는 이 답글의 멘션 대상만 — 원문 작성자(대상 집합)는 포함하지 않는다', async () => {
    const q = await queryFor(reply('bot', '❓ 확인', [MENTIONED]));
    expect(new Set(q?.userIds)).toEqual(new Set([MENTIONED, ROOT_AUTHOR]));
    expect(q?.mentionUserIds).toEqual([MENTIONED]);
  });
});
