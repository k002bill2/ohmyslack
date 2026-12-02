/** FR-MSG-13 새 글 그룹 요청 큐: 동시 4개 이하·같은 대화 진행 중 요청 공유(UI_STATES §2-17-6). 참고 출처: 일반 관념. */
import { describe, expect, it } from 'vitest';
import { createUnreadLoader } from '../../src/features/unreads/loader.js';
import type { ActionResult, UnreadPage } from '../../src/data/index.js';

type Res = ActionResult<UnreadPage>;
const empty: Res = { ok: true, value: { messages: [], hasMore: false, lastRawSeq: 0 } };
function deferred() {
  let resolve!: (v: Res) => void;
  const promise = new Promise<Res>((r) => (resolve = r));
  return { promise, resolve };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('FR-MSG-13 createUnreadLoader', () => {
  it('동시 요청은 4개 이하 — 하나가 끝나면 다음을 시작한다', async () => {
    const started: string[] = [];
    const pending = new Map<string, ReturnType<typeof deferred>>();
    const loader = createUnreadLoader((id) => {
      started.push(id);
      const d = deferred();
      pending.set(id, d);
      return d.promise;
    });
    const results = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => loader.load(id, 0));
    await flush();
    expect(started).toEqual(['a', 'b', 'c', 'd']);
    pending.get('a')!.resolve(empty);
    await flush();
    expect(started).toEqual(['a', 'b', 'c', 'd', 'e']);
    for (const id of ['b', 'c', 'd', 'e']) pending.get(id)!.resolve(empty);
    await flush();
    pending.get('f')!.resolve(empty);
    expect((await Promise.all(results)).every((r) => r.ok)).toBe(true);
    expect(started).toHaveLength(6);
  });

  it('같은 대화의 진행 중 요청은 공유한다(중복 0)', async () => {
    let calls = 0;
    const d = deferred();
    const loader = createUnreadLoader(() => {
      calls += 1;
      return d.promise;
    });
    const first = loader.load('a', 0);
    const second = loader.load('a', 0);
    await flush();
    expect(calls).toBe(1);
    d.resolve(empty);
    expect(await first).toEqual(await second);
    // 끝난 뒤 새 요청은 다시 간다.
    void loader.load('a', 0);
    await flush();
    expect(calls).toBe(2);
  });

  it('요청이 throw해도 자리를 돌려주고 네트워크 실패로 바꾼다', async () => {
    const loader = createUnreadLoader(() => Promise.reject(new Error('boom')));
    expect(await loader.load('a', 0)).toEqual({ ok: false, status: 'network' });
  });
});
