import { describe, expect, it } from 'vitest';
import { THREAD_MUTE_MAX_PER_USER, THREAD_MUTE_WRITES_PER_MINUTE } from '../../src/shared.js';
import { createThreadMuteService } from '../../src/modules/messages/thread-mute-service.js';
import type { ThreadMuteResult, ThreadMuteStore, ThreadMuteWrite } from '../../src/modules/messages/store.js';

/** FR-MSG-15(TRD §3·§5 R3.16): 결과 → HTTP 오류 매핑, admit 버킷(60초 창), ids 상한 전달. 참고 출처: 일반 관념. */
const ROOT = '11111111-1111-4111-8111-111111111111';

function fakeStore(result: (w: ThreadMuteWrite) => ThreadMuteResult): { store: ThreadMuteStore; limits: number[] } {
  const limits: number[] = [];
  const run = (w: ThreadMuteWrite): Promise<ThreadMuteResult> => Promise.resolve(result(w));
  return { store: { mute: run, unmute: run, mutedRootIds: (_u, limit) => (limits.push(limit), Promise.resolve([ROOT])) }, limits };
}

const statusOf = async (p: Promise<unknown>): Promise<unknown> => p.then(() => 200, (e: { statusCode?: number; code?: string }) => [e.statusCode, e.code]);

describe('FR-MSG-15 스레드 알림 끄기 서비스', () => {
  it('저장소 결과를 404·400·429·409로 옮기고, 변경·무변경은 200 응답 값이 된다', async () => {
    for (const [kind, expected] of [
      ['not_found', [404, 'not_found']],
      ['not_root', [400, 'invalid_request']],
      ['rate_limited', [429, 'rate_limited']],
      ['limit', [409, 'thread_mute_limit']],
    ] as const) {
      const svc = createThreadMuteService({ store: fakeStore(() => ({ kind })).store, clock: () => 0 });
      expect(await statusOf(svc.write('u', ROOT, 'mute'))).toEqual(expected);
    }
    const at = new Date(5);
    const svc = createThreadMuteService({ store: fakeStore((w) => ({ kind: 'changed', mutedAt: w.at })).store, clock: () => 5 });
    expect(await svc.write('u', ROOT, 'mute')).toEqual({ rootId: ROOT, muted: true, mutedAt: at });
    const off = createThreadMuteService({ store: fakeStore(() => ({ kind: 'unchanged', mutedAt: null })).store, clock: () => 5 });
    expect(await off.write('u', ROOT, 'unmute')).toEqual({ rootId: ROOT, muted: false, mutedAt: null });
  });

  it('admit은 계정별 60초 창에 THREAD_MUTE_WRITES_PER_MINUTE회까지 true, 창이 지나면 다시 true', async () => {
    let now = 0;
    const admitted: boolean[] = [];
    const { store } = fakeStore((w) => (admitted.push(w.admit()), { kind: 'unchanged', mutedAt: null }));
    const svc = createThreadMuteService({ store, clock: () => now });
    for (let i = 0; i <= THREAD_MUTE_WRITES_PER_MINUTE; i += 1) await svc.write('u', ROOT, 'mute');
    await svc.write('other', ROOT, 'mute');
    expect(admitted.filter((a) => a)).toHaveLength(THREAD_MUTE_WRITES_PER_MINUTE + 1);
    expect(admitted.at(-2)).toBe(false);
    now = 60_000;
    await svc.write('u', ROOT, 'unmute');
    expect(admitted.at(-1)).toBe(true);
  });

  it('ids는 THREAD_MUTE_MAX_PER_USER 상한으로 조회한다', async () => {
    const f = fakeStore(() => ({ kind: 'unchanged', mutedAt: null }));
    expect(await createThreadMuteService({ store: f.store, clock: () => 0 }).mutedRootIds('u')).toEqual([ROOT]);
    expect(f.limits).toEqual([THREAD_MUTE_MAX_PER_USER]);
  });
});
