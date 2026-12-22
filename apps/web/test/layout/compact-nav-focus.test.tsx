/** compact에서 작업 버튼이 머리로 가도 복귀 포커스 기본 대상은 그대로(UI_STATES §2-16-4): 채널 삭제 뒤·일반 화면 「뒤로」. 참고 출처: 일반 관념. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LiveApp } from '../../src/LiveApp.js';
import { createHttpDataSource } from '../../src/data/http-source.js';
import { DELETE_CHANNEL_COPY, HEADER_MENU_COPY, SAVED_COPY, SIDEBAR_COPY, SIDEBAR_TOGGLE_COPY, UNREADS_COPY } from '../../src/ui/copy.js';
import { installViewport, setCoarsePointer } from '../helpers/viewport.js';
import { CONV, FakeServer, ME, MemoryStorage, flush, summary } from '../sync/fake-server.js';

afterEach(cleanup);

const nav = () => screen.getByRole('navigation', { name: '공간' });
/** compact 이동 링크는 사이드바 밖 하단 바에 있다. */
const bar = () => screen.getByRole('navigation', { name: '이동' });
const settle = async () => {
  for (let i = 0; i < 8; i += 1) await act(flush);
};

/** 채널 1개짜리 관리자 계정 — 그 채널을 지우면 이동 대상이 없다. */
async function open(width: number) {
  installViewport(width);
  setCoarsePointer(width <= 640);
  window.history.replaceState(null, '', '/');
  const server = new FakeServer();
  let deleted = false;
  server.on('GET /api/me', () => ({ status: 200, body: { user: { id: ME, email: 'a@x', display_name: 'A', role: 'owner' }, csrf_token: 'csrf-1' } }));
  server.on('GET /api/conversations', () => ({ status: 200, body: { conversations: deleted ? [] : [summary()], next_cursor: null } }));
  server.on(`GET /api/conversations/${CONV}/messages`, () => ({ status: 200, body: { messages: [], has_more: false } }));
  server.on(`GET /api/conversations/${CONV}/members`, () => ({ status: 200, body: { members: [{ id: ME, display_name: 'A' }] } }));
  server.on(`DELETE /api/conversations/${CONV}`, () => {
    deleted = true;
    return { status: 204 };
  });
  server.on('PUT /api/read-state', () => ({ status: 204 }));
  render(
    <LiveApp
      fetch={server.fetch}
      createSource={(deps) =>
        createHttpDataSource({
          ...deps,
          wsUrl: 'wss://oms.test/api/ws',
          createSocket: server.createSocket,
          storage: new MemoryStorage(),
          isOnline: () => true,
          setTimer: () => undefined,
          clearTimer: () => undefined,
          lifecycle: { doc: Object.assign(new EventTarget(), { visibilityState: 'visible' }), win: new EventTarget() },
        })
      }
    />,
  );
  await settle();
}

async function deleteOnlyChannel() {
  fireEvent.click(within(nav()).getByRole('button', { name: 'general' }));
  await settle();
  fireEvent.click(screen.getByRole('button', { name: HEADER_MENU_COPY.more }));
  fireEvent.click(screen.getByRole('menuitem', { name: HEADER_MENU_COPY.deleteChannel }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: DELETE_CHANNEL_COPY.confirm }));
  await settle();
  expect(window.location.pathname).toBe('/');
  // 작업 버튼은 화면에 있다 — 그래도 기본 대상이 아니어야 한다.
  expect(within(nav()).getByRole('button', { name: SIDEBAR_COPY.browseChannels })).toBeTruthy();
}

describe('복귀 포커스 기본 대상', () => {
  it('compact 마지막 채널 삭제 뒤 = 「검색」', async () => {
    await open(390);
    await deleteOnlyChannel();
    expect(document.activeElement?.getAttribute('href')).toBe('/search');
  });

  it('medium 마지막 채널 삭제 뒤 = 「검색」', async () => {
    await open(768);
    await deleteOnlyChannel();
    expect(document.activeElement?.getAttribute('href')).toBe('/search');
  });

  it('wide 마지막 채널 삭제 뒤 = 「사이드바 접기」', async () => {
    await open(1280);
    await deleteOnlyChannel();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: SIDEBAR_TOGGLE_COPY.collapse }));
  });

  it.each([SAVED_COPY.title, UNREADS_COPY.title])('compact 「%s」 화면 뒤로 = 「저장된 항목」', async (title) => {
    await open(390);
    fireEvent.click(within(bar()).getByRole('link', { name: title }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    await settle();
    expect(document.activeElement).toBe(within(bar()).getByRole('link', { name: SAVED_COPY.title }));
  });
});
