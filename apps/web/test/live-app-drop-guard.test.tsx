/** LiveApp 루트가 전역 파일 드롭 가드를 마운트한다(QA P3). */
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LiveApp } from '../src/LiveApp.js';
import { createHttpDataSource } from '../src/data/http-source.js';
import { FakeServer, MemoryStorage, flush } from './sync/fake-server.js';
import { installViewport } from './helpers/viewport.js';

afterEach(cleanup);

describe('LiveApp — 전역 드롭 가드', () => {
  it('로그인 화면에서도 window로 올라온 Files drop의 기본 동작을 막는다', async () => {
    installViewport(1280);
    const server = new FakeServer();
    server.on('GET /api/me', () => ({ status: 401 }));
    const storage = new MemoryStorage();
    render(
      <LiveApp
        fetch={server.fetch}
        createSource={(deps) =>
          createHttpDataSource({
            ...deps,
            wsUrl: 'wss://oms.test/api/ws',
            createSocket: server.createSocket,
            storage,
            isOnline: () => true,
            setTimer: () => 0,
            clearTimer: () => undefined,
          })
        }
      />,
    );
    for (let i = 0; i < 6; i += 1) await act(flush);
    expect(screen.getByLabelText('이메일')).toBeTruthy();
    const data = { types: ['Files'], files: [new File(['x'], 'page.html', { type: 'text/html' })], items: [], dropEffect: 'copy' };
    const ev = createEvent.drop(document.body, { dataTransfer: data, bubbles: true });
    fireEvent(document.body, ev);
    expect(ev.defaultPrevented).toBe(true);
  });
});
