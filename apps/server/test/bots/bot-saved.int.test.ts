import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SavedListResponse } from '../../src/shared.js';
import { as, req } from '../conversations/conv-int-harness.js';
import { send } from '../messages/msg-int-harness.js';
import { connected, subscribe } from '../realtime/ws-int-harness.js';
import { bot, setupBotListener, teardownBotListener, type BotListenerContext } from './bot-listener-harness.js';
import { connectedBot, subscribeBot } from './bot-ws-harness.js';

/** FR-MSG-12 / TRD R3.14 §4: saved.changed는 그 사용자 본인의 사람 연결에만 간다. 봇 리스너에는 저장 라우트·프레임이 없다. 참고 출처: 일반 관념. */
let lc: BotListenerContext;

beforeEach(async () => {
  lc = await setupBotListener({ humanWs: true });
});

afterEach(async () => {
  await teardownBotListener(lc);
});

describe('저장 실시간·봇 비노출', () => {
  it('FR-MSG-12 saved.changed는 본인의 두 연결에 각 1회, 다른 사용자·봇 연결 0, 봇 리스너 저장 라우트 404', async () => {
    const dm = lc.bot.dmConversationId;
    const owner1 = await as(lc.conv.app, 'a');
    const owner2 = await as(lc.conv.app, 'a');
    const other = await as(lc.conv.app, 'b');
    const base = `ws://127.0.0.1:${lc.mainPort}`;
    const ws1 = await connected(base, { token: owner1.token });
    const ws2 = await connected(base, { token: owner2.token });
    const wsOther = await connected(base, { token: other.token });
    const botWs = await connectedBot(lc.botPort, lc.token);
    try {
      expect((await subscribe(ws1, dm)).type).toBe('conversation.subscribed');
      expect((await subscribeBot(botWs, dm)).type).toBe('conversation.subscribed');
      const root = await send(lc.conv.app, owner1, dm, { body: '지시' });

      const res = await req(lc.conv.app, 'PUT', `/api/messages/${root.id}/saved`, owner1);
      expect(res.statusCode).toBe(200);
      const savedAt = res.json<{ saved_at: string }>().saved_at;
      const expected = { type: 'saved.changed', message_id: root.id, saved: true, saved_at: savedAt };
      expect(await ws1.waitFor((f) => f.type === 'saved.changed')).toEqual(expected);
      expect(await ws2.waitFor((f) => f.type === 'saved.changed')).toEqual(expected);
      expect((await req(lc.conv.app, 'DELETE', `/api/messages/${root.id}/saved`, owner2)).statusCode).toBe(200);
      await ws1.waitFor((f) => f.type === 'saved.changed' && !f.saved);
      await ws2.waitFor((f) => f.type === 'saved.changed' && !f.saved);

      // 표식 메시지가 봇에 도착한 뒤까지의 프레임을 모두 검사한다(연결별 큐 순서 보장).
      await send(lc.conv.app, owner1, dm, { body: '끝' });
      await botWs.waitFor((f) => f.type === 'message.created' && f.message.body === '끝');
      await ws1.waitFor((f) => f.type === 'message.created' && f.message.body === '끝');
      expect(ws1.frames.filter((f) => f.type === 'saved.changed')).toHaveLength(2);
      expect(ws2.frames.filter((f) => f.type === 'saved.changed')).toHaveLength(2);
      expect(wsOther.frames.filter((f) => f.type === 'saved.changed')).toHaveLength(0);
      for (const frame of botWs.frames) expect(JSON.stringify(frame)).not.toContain('saved');

      // DM 항목: conversation.name null(대화 목록과 같은 규칙).
      expect((await req(lc.conv.app, 'PUT', `/api/messages/${root.id}/saved`, owner1)).statusCode).toBe(200);
      const listed = (await req(lc.conv.app, 'GET', '/api/saved', owner1)).json<SavedListResponse>();
      expect(listed.items.map((i) => [i.message_id, i.conversation])).toEqual([[root.id, { kind: 'dm', name: null }]]);

      // 봇 리스너에는 저장 라우트가 없다.
      expect((await bot(lc, 'PUT', `messages/${root.id}/saved`)).status).toBe(404);
      expect((await bot(lc, 'DELETE', `messages/${root.id}/saved`)).status).toBe(404);
      expect((await bot(lc, 'GET', 'saved')).status).toBe(404);
      expect((await bot(lc, 'GET', 'saved/ids')).status).toBe(404);
    } finally {
      ws1.close();
      ws2.close();
      wsOther.close();
      botWs.close();
    }
  });
});
