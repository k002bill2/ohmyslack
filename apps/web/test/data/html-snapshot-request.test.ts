/** 좁은 화면 HTML 스냅샷 요청(TRD §6-1-2 (8), ADR-005 §7 D1-a): 데이터 경계가 CSRF를 붙여 POST하고 shared 스키마로 판정한다. 참고 출처: docprev-snap 스파이크·영환님 결정 2026-12-10. */
import { describe, expect, it } from 'vitest';
import { flush, setup } from '../sync/fake-server.js';

const ID = '00000000-0000-4000-8000-0000000000aa';
const ROUTE = `POST /api/attachments/${ID}/preview/snapshot`;

describe('requestHtmlSnapshot', () => {
  it('세션 CSRF를 붙여 POST하고 202 pending·200 ready를 shared 스키마 값으로 돌려준다', async () => {
    const h = setup();
    await h.ds.resume();
    for (let i = 0; i < 8; i += 1) await flush();
    let csrf: string | null = null;
    h.server.on(ROUTE, (_url, init) => {
      csrf = new Headers(init?.headers).get('x-csrf-token');
      return { status: 202, body: { status: 'pending' } };
    });
    expect(await h.ds.requestHtmlSnapshot?.(ID)).toEqual({ ok: true, value: { status: 'pending' } });
    expect(csrf).toBe('csrf-1');
    h.server.on(ROUTE, () => ({ status: 200, body: { status: 'ready', page_count: 1, truncated: false, pages: [{ page_no: 1, width: 1138, height: 1600 }] } }));
    expect(await h.ds.requestHtmlSnapshot?.(ID)).toEqual({ ok: true, value: { status: 'ready', page_count: 1, truncated: false, pages: [{ page_no: 1, width: 1138, height: 1600 }] } });
  });

  it('스냅샷 쪽 1920×2700(DPR 1.5, PREVIEW_SNAPSHOT_MAX_EDGE_PX)은 받고 긴 변 2701은 계약 밖(docprev-sharp)', async () => {
    const h = setup();
    await h.ds.resume();
    for (let i = 0; i < 8; i += 1) await flush();
    const ready = (height: number) => ({ status: 'ready', page_count: 1, truncated: false, pages: [{ page_no: 1, width: 1920, height }] });
    h.server.on(ROUTE, () => ({ status: 200, body: ready(2700) }));
    expect(await h.ds.requestHtmlSnapshot?.(ID)).toEqual({ ok: true, value: ready(2700) });
    h.server.on(ROUTE, () => ({ status: 200, body: ready(2701) }));
    expect((await h.ds.requestHtmlSnapshot?.(ID))?.ok).toBe(false);
  });

  it('계약 밖 본문은 결과 미확인 실패, 오류 상태는 status·code 그대로', async () => {
    const h = setup();
    await h.ds.resume();
    for (let i = 0; i < 8; i += 1) await flush();
    h.server.on(ROUTE, () => ({ status: 200, body: { status: 'ready' } }));
    const bad = await h.ds.requestHtmlSnapshot?.(ID);
    expect(bad?.ok).toBe(false);
    h.server.on(ROUTE, () => ({ status: 503, body: { error: { code: 'preview_busy' } } }));
    expect(await h.ds.requestHtmlSnapshot?.(ID)).toEqual({ ok: false, status: 503, code: 'preview_busy' });
  });
});
