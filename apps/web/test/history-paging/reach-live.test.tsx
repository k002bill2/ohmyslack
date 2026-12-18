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
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// 연쇄는 페이지 사이 간격(LOAD_OLDER_AUTO_GAP_MS 300ms, setTimeout·Date.now)을 지키므로 그 시계만 가짜로 두고 직접 진행한다 — 실시간·CPU 경합에 의존하지 않는다.
const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
const GAP_STEP_MS = 100;
const MAX_STEPS = 200;

async function advanceUntil(done: () => boolean) {
  for (let i = 0; i < MAX_STEPS && !done(); i += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(GAP_STEP_MS);
    });
  }
}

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
    fakeClock();
    const server = new FakeServer();
    paged(server, 250);
    mount(server, createMemoryHistory(`/c/${CONV}#message-${U(130)}`));
    // 연쇄의 다음 페이지는 직전 응답 뒤 LOAD_OLDER_AUTO_GAP_MS를 기다린다(fix1 F4) — 가짜 시계로 진행.
    await advanceUntil(() => document.querySelector(`[data-message-id="${U(130)}"]`)?.getAttribute('data-highlighted') === 'true');
    // 첫 진입은 snapshot 재구성이 floor를 방문 단위로 다시 정해 151이 한 번 더 나갈 수 있다 — 그 뒤 51까지 이어 받아야 한다.
    const seen = befores(server);
    expect(seen.slice(seen.lastIndexOf('151'))).toEqual(['151', '51']);
    expect(document.querySelector(`[data-message-id="${U(130)}"]`)?.getAttribute('data-highlighted')).toBe('true');
    expect(document.body.textContent).not.toContain(MESSAGE_ANCHOR_COPY.notFound);
    expect(document.body.textContent).not.toContain(MESSAGE_ANCHOR_COPY.reaching);
  });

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
