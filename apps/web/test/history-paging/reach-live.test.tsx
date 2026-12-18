/** 오래된 메시지까지 닿기 — 실제 http 데이터 소스 + 화면(LiveApp, 가짜 fetch/WS): 링크 대상·구분선이 첫 페이지 밖일 때. */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveApp } from '../../src/LiveApp.js';
import { createMemoryHistory, type MemoryHistory } from '../../src/app/route.js';
import { createHttpDataSource } from '../../src/data/http-source.js';
import { MESSAGE_ANCHOR_COPY } from '../../src/ui/copy.js';
import { CONV, FakeServer, MemoryStorage, U, flush, message, summary } from '../sync/fake-server.js';
import { installViewport } from '../helpers/viewport.js';

beforeEach(() => {
  installViewport(1400);
  const media = window.matchMedia;
  window.matchMedia = ((query: string) =>
    query === '(prefers-reduced-motion: reduce)' ? ({ matches: false } as MediaQueryList) : media(query)) as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

// 연쇄는 페이지 사이 실시간 간격(LOAD_OLDER_AUTO_GAP_MS 300ms)을 지키므로 조건 대기의 상한과 테스트 시간 제한을 CPU 경합 여유까지 넉넉히 둔다(상한은 성공을 늦추지 않는다).
const WAIT_MS = 15_000;
const TEST_TIMEOUT_MS = 20_000;

const settle = async (n = 30) => {
  for (let i = 0; i < n; i += 1) await act(flush);
};

/** seq 1..total 원문. before_seq 이전(없으면 끝) 최신 limit개 오름차순 + has_more. */
function paged(server: FakeServer, total: number) {
  server.on(`GET /api/conversations/${CONV}/messages`, (url) => {
    const before = Number(url.searchParams.get('before_seq') ?? total + 1);
    const limit = Number(url.searchParams.get('limit'));
    const all = Array.from({ length: Math.min(total, before - 1) }, (_, i) => i + 1);
    const page = all.slice(-limit);
    return { status: 200, body: { messages: page.map((n) => message(n)), has_more: page.length < all.length } };
  });
}

function mount(server: FakeServer, history: MemoryHistory) {
  const storage = new MemoryStorage();
  render(
    <LiveApp
      fetch={server.fetch}
      history={history}
      replacePath={() => undefined}
      createSource={(deps) =>
        createHttpDataSource({ ...deps, wsUrl: 'wss://oms.test/api/ws', createSocket: server.createSocket, storage, isOnline: () => true, setTimer: () => 0, clearTimer: () => undefined })
      }
    />,
  );
}

const befores = (server: FakeServer) => server.log.filter((l) => l.includes('before_seq=')).map((l) => /before_seq=(\d+)/.exec(l)?.[1]);

describe('실제 데이터 소스로 이어 받기', () => {
  it('링크 대상 seq 30(원문 250) → snapshot 재구성 뒤에도 before_seq 151·51까지 이어 받아 대상 강조, 「찾을 수 없음」 없음', async () => {
    const server = new FakeServer();
    paged(server, 250);
    mount(server, createMemoryHistory(`/c/${CONV}#message-${U(130)}`));
    // 연쇄의 다음 페이지는 직전 응답 뒤 LOAD_OLDER_AUTO_GAP_MS(실시간)를 기다린다(fix1 F4).
    await vi.waitFor(async () => {
      await settle(2);
      expect(document.querySelector(`[data-message-id="${U(130)}"]`)?.getAttribute('data-highlighted')).toBe('true');
    }, { timeout: WAIT_MS });
    // 첫 진입은 snapshot 재구성이 floor를 방문 단위로 다시 정해 151이 한 번 더 나갈 수 있다 — 그 뒤 51까지 이어 받아야 한다.
    const seen = befores(server);
    expect(seen.slice(seen.lastIndexOf('151'))).toEqual(['151', '51']);
    expect(document.querySelector(`[data-message-id="${U(130)}"]`)?.getAttribute('data-highlighted')).toBe('true');
    expect(document.body.textContent).not.toContain(MESSAGE_ANCHOR_COPY.notFound);
    expect(document.body.textContent).not.toContain(MESSAGE_ANCHOR_COPY.reaching);
  }, TEST_TIMEOUT_MS);

  it('미읽음 150(원문 250) → 이어 받은 뒤 구분선이 seq 101 앞', async () => {
    const server = new FakeServer();
    paged(server, 250);
    server.on('GET /api/conversations', () => ({ status: 200, body: { conversations: [summary({ last_seq: 250, last_read_seq: 100, unread_count: 150 })], next_cursor: null } }));
    mount(server, createMemoryHistory(`/c/${CONV}`));
    await settle();
    expect(befores(server)[0]).toBe('151');
    const divider = document.querySelector('.new-messages-divider');
    expect(divider?.nextElementSibling?.getAttribute('data-message-id')).toBe(U(201));
  });
});
