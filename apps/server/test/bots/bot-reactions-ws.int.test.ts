import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { as, req } from '../conversations/conv-int-harness.js';
import { send } from '../messages/msg-int-harness.js';
import { connected, subscribe } from '../realtime/ws-int-harness.js';
import { setupBotListener, teardownBotListener, type BotListenerContext } from './bot-listener-harness.js';
import { connectedBot, subscribeBot } from './bot-ws-harness.js';

/** FR-MSG-11 / TRD R3.13 §4: 반응 실시간 프레임은 사람 WS에만 간다. 봇 WS에는 reactions 프레임·필드가 없다. 참고 출처: 일반 관념. */
let lc: BotListenerContext;

beforeEach(async () => {
  lc = await setupBotListener({ humanWs: true });
});

afterEach(async () => {
  await teardownBotListener(lc);
});

describe('봇 WS 반응 비노출', () => {
  it('FR-MSG-11 봇이 참여한 DM에서 사람이 반응을 추가해도 봇 WS는 reactions 프레임·필드 0, 사람 WS는 1회 받는다', async () => {
    const dm = lc.bot.dmConversationId;
    const owner = await as(lc.conv.app, 'a');
    const humanWs = await connected(`ws://127.0.0.1:${lc.mainPort}`, { token: owner.token });
    const botWs = await connectedBot(lc.botPort, lc.token);
    try {
      expect((await subscribe(humanWs, dm)).type).toBe('conversation.subscribed');
      expect((await subscribeBot(botWs, dm)).type).toBe('conversation.subscribed');

      const root = await send(lc.conv.app, owner, dm, { body: '지시' });
      const res = await req(lc.conv.app, 'PUT', `/api/messages/${root.id}/reactions/${encodeURIComponent('👍')}`, owner);
      expect(res.statusCode).toBe(200);
      await humanWs.waitFor((f) => f.type === 'message.reactions_updated');
      // 반응 이후 보낸 표식 메시지가 봇에 도착한 뒤까지의 프레임을 모두 검사한다(순서 보장 뒤라 반응 프레임이 올 수 있었다면 이미 도착).
      await send(lc.conv.app, owner, dm, { body: '끝' });
      await botWs.waitFor((f) => f.type === 'message.created' && f.message.body === '끝');
      await humanWs.waitFor((f) => f.type === 'message.created' && f.message.body === '끝');

      expect(humanWs.frames.filter((f) => f.type === 'message.reactions_updated')).toHaveLength(1);
      expect(botWs.frames.filter((f) => f.type === 'message.reactions_updated')).toHaveLength(0);
      for (const frame of botWs.frames) {
        expect(JSON.stringify(frame)).not.toContain('reactions');
      }
    } finally {
      humanWs.close();
      botWs.close();
    }
  });
});
