import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createPgPreviewStore } from '../../src/modules/attachments/preview-repo.js';
import { PREVIEW_UNAVAILABLE_MEMO_MS } from '../../src/shared.js';
import { as, createChannel, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { fakeConverter, getPreview, previewRows, readyPages, settle, taggedPdf, uploadPdf } from './preview-harness.js';

/** FR-OPS-10 기동 때 Docker가 없던 서버의 자체 복구(TRD §6-1-2 (3) 가용성) — 라우트·권한 가드·실DB 캐시까지 통과시킨다. probe·시계는 가짜. */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

async function setup(options: { readonly up: boolean; readonly enabled?: boolean; readonly hold?: Promise<void> }) {
  const state = { up: options.up, probes: 0, now: Date.now() };
  const fake = fakeConverter(() => readyPages(1), true);
  const probe = async (): Promise<boolean> => {
    state.probes += 1;
    await options.hold;
    return state.up;
  };
  ctx = await setupConvInt({ clock: () => state.now, preview: { converter: fake.converter, enabled: options.enabled ?? true, available: false, probe } });
  const a = await as(ctx.app, 'a');
  const channel = await createChannel(ctx.app, a, 'reprobe');
  return { c: ctx, a, channel, fake, state };
}

const codeOf = (res: { json: <T>() => T }): string => res.json<{ error: { code: string } }>().error.code;

describe('미리보기 가용성 재확인(실DB)', () => {
  it('FR-OPS-10 기동 때 Docker가 없었어도 뜬 뒤에는 재시작 없이 503 → 202 → 200으로 복구된다', async () => {
    const { c, a, channel, state } = await setup({ up: false });
    const id = await uploadPdf(c.app, a, channel, taggedPdf('boot'));
    const down = await getPreview(c.app, a, id);
    expect([down.statusCode, codeOf(down)]).toEqual([503, 'preview_unavailable']);
    state.up = true;
    expect((await getPreview(c.app, a, id)).statusCode).toBe(503);
    expect(state.probes).toBe(1);
    state.now += PREVIEW_UNAVAILABLE_MEMO_MS;
    expect((await getPreview(c.app, a, id)).statusCode).toBe(202);
    const done = await settle(c.app, a, id);
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ status: 'ready', page_count: 1 });
    expect(state.probes).toBe(2);
  });

  it('FR-OPS-10 스냅샷 POST도 재확인해 202 → 200으로 이어진다', async () => {
    const { c, a, channel, fake, state } = await setup({ up: true });
    const id = await uploadPdf(c.app, a, channel, Buffer.from('<!doctype html><p>x</p>'), 'page.html', 'application/octet-stream');
    expect(await createPgPreviewStore(c.schema.pool).saveHtmlIfAlive(id, { status: 'ready', html: Buffer.from('<p>x</p>') }, new Date(state.now))).toBe(true);
    const post = () => req(c.app, 'POST', `/api/attachments/${id}/preview/snapshot`, a);
    expect((await post()).statusCode).toBe(202);
    await expect.poll(async () => (await post()).statusCode).toBe(200);
    expect(fake.calls.map((call) => call.filter)).toEqual(['html-snap']);
    expect(state.probes).toBe(1);
  });

  it('FR-OPS-10 probe가 계속 false면 캐시 없는 첨부는 503, 캐시 있는 첨부는 재확인 없이 200', async () => {
    const { c, a, channel, state } = await setup({ up: false });
    const cached = await uploadPdf(c.app, a, channel, taggedPdf('cached'));
    const fresh = await uploadPdf(c.app, a, channel, taggedPdf('fresh'));
    await createPgPreviewStore(c.schema.pool).saveIfAlive(cached, { status: 'failed', code: 'encrypted' }, new Date(state.now));
    expect((await getPreview(c.app, a, cached)).statusCode).toBe(200);
    expect(state.probes).toBe(0);
    for (let i = 1; i <= 3; i += 1) {
      expect((await getPreview(c.app, a, fresh)).statusCode).toBe(503);
      expect(state.probes).toBe(i);
      state.now += PREVIEW_UNAVAILABLE_MEMO_MS;
    }
    expect((await getPreview(c.app, a, cached)).statusCode).toBe(200);
    expect(await previewRows(c.schema)).toEqual({ previews: 1, pages: 0 });
  });

  it.each([
    { change: '메시지 삭제', route: 'preview', expected: [200, { status: 'unavailable', code: 'expired' }] },
    { change: '메시지 삭제', route: 'snapshot', expected: [404, 'not_found'] },
    { change: '대화 접근 상실', route: 'preview', expected: [404, 'not_found'] },
    { change: '대화 접근 상실', route: 'snapshot', expected: [404, 'not_found'] },
  ] as const)('FR-OPS-10 재확인을 기다리는 사이 $change: $route 응답은 새 요청과 같고 변환 0건', async ({ change, route, expected }) => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { c, a, channel, fake, state } = await setup({ up: true, hold });
    const b = await as(c.app, 'b');
    expect((await req(c.app, 'POST', `/api/conversations/${channel}/join`, b)).statusCode).toBeLessThan(300);
    const html = route === 'snapshot';
    const id = html
      ? await uploadPdf(c.app, a, channel, Buffer.from('<!doctype html><p>x</p>'), 'page.html', 'application/octet-stream')
      : await uploadPdf(c.app, a, channel, taggedPdf('waiting'));
    if (html) expect(await createPgPreviewStore(c.schema.pool).saveHtmlIfAlive(id, { status: 'ready', html: Buffer.from('<p>x</p>') }, new Date(state.now))).toBe(true);
    const posted = await req(c.app, 'POST', `/api/conversations/${channel}/messages`, a, { client_message_id: randomUUID(), body: 'x', attachment_ids: [id] });
    expect(posted.statusCode).toBe(201);
    const ask = async () => {
      const res = await (html ? req(c.app, 'POST', `/api/attachments/${id}/preview/snapshot`, b) : getPreview(c.app, b, id));
      return [res.statusCode, res.statusCode < 400 ? res.json<unknown>() : codeOf(res)];
    };

    const waiting = ask();
    await expect.poll(() => state.probes).toBe(1);
    const changed =
      change === '메시지 삭제'
        ? await req(c.app, 'DELETE', `/api/messages/${posted.json<{ message: { id: string } }>().message.id}`, a)
        : await req(c.app, 'DELETE', `/api/conversations/${channel}/membership`, b);
    expect(changed.statusCode).toBeLessThan(300);
    release();

    expect(await waiting).toEqual(expected);
    expect(await ask()).toEqual(expected);
    // 실행 슬롯은 1개·선착순이라, 뒤에 낸 작업이 끝났는데 변환이 그 1건뿐이면 앞선 요청은 작업을 내지 않았다.
    const after = await uploadPdf(c.app, a, channel, taggedPdf('after'));
    expect((await settle(c.app, a, after)).statusCode).toBe(200);
    expect(fake.calls.map((call) => call.bytes.toString('latin1').includes('%after'))).toEqual([true]);
  });

  it('FR-OPS-10 권한 없는 사용자는 404, 킬 스위치는 503이고 둘 다 재확인 0회', async () => {
    const { c, a, channel, state } = await setup({ up: true });
    const id = await uploadPdf(c.app, a, channel, taggedPdf('private'));
    const b = await as(c.app, 'b');
    expect((await getPreview(c.app, b, id)).statusCode).toBe(404);
    expect((await req(c.app, 'POST', `/api/attachments/${id}/preview/snapshot`, b)).statusCode).toBe(404);
    expect(state.probes).toBe(0);
    await teardownConvInt(ctx);
    ctx = undefined;
    const off = await setup({ up: true, enabled: false });
    const blocked = await getPreview(off.c.app, off.a, await uploadPdf(off.c.app, off.a, off.channel, taggedPdf('off')));
    expect([blocked.statusCode, codeOf(blocked)]).toEqual([503, 'preview_unavailable']);
    expect(off.state.probes).toBe(0);
  });
});
