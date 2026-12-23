import { describe, expect, it } from 'vitest';
import { createLatestRequests } from '../../src/data/latest-request.js';

/** 지연 제어 응답: 테스트가 resolve 순서를 정한다. */
function deferred<T>() {
  let resolve: (v: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('createLatestRequests — 늦게 도착한 이전 응답은 새 상태를 덮지 않는다(REVIEW 3.13)', () => {
  it('재시도 뒤 이전 요청이 늦게 끝나도 화면 값은 새 요청의 결과를 유지한다', async () => {
    const requests = createLatestRequests<string>();
    let shown = 'idle';
    const first = deferred<string>();
    const second = deferred<string>();
    const load = (key: string, response: Promise<string>) => {
      const request = requests.start(key);
      return response.then((value) => request.settle(() => (shown = value)));
    };
    const a = load('chip', first.promise);
    const b = load('chip', second.promise);
    second.resolve('new');
    await b;
    first.resolve('old');
    await a;
    expect(shown).toBe('new');
  });

  it('새 요청을 시작하면 이전 요청을 끊고, abort·forget 뒤 응답은 반영되지 않는다', () => {
    const requests = createLatestRequests<number>();
    const old = requests.start(1);
    const next = requests.start(1);
    expect(old.signal.aborted).toBe(true);
    expect(requests.size()).toBe(1);
    requests.abort(1);
    expect(next.signal.aborted).toBe(true);
    expect(next.settle(() => undefined)).toBe(false);
    const kept = requests.start(2);
    requests.forget();
    expect(kept.signal.aborted).toBe(false);
    expect(kept.settle(() => undefined)).toBe(false);
    expect(requests.size()).toBe(0);
  });

  it('has는 그 키에 현재 요청이 있을 때만 true(settle·abort·forget 뒤 false, 다른 키와 무관)', () => {
    const requests = createLatestRequests<string>();
    const first = requests.start('a');
    expect([requests.has('a'), requests.has('b')]).toEqual([true, false]);
    first.settle(() => undefined);
    expect(requests.has('a')).toBe(false);
    requests.start('a');
    requests.start('b');
    requests.abort('a');
    expect([requests.has('a'), requests.has('b')]).toEqual([false, true]);
    requests.forget();
    expect(requests.has('b')).toBe(false);
  });

  it('키가 다르면 서로의 응답을 막지 않는다', () => {
    const requests = createLatestRequests<number>();
    const a = requests.start(1);
    const b = requests.start(2);
    const applied: number[] = [];
    expect(b.settle(() => applied.push(2))).toBe(true);
    expect(a.settle(() => applied.push(1))).toBe(true);
    expect(applied).toEqual([2, 1]);
    expect(requests.size()).toBe(0);
  });
});
