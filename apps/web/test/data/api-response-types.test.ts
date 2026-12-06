/**
 * REVIEW 3.7(B5): 서버 응답 타입은 api 호출의 반환 문맥(변수 주석·함수 반환 타입)에서 추론되지 않는다 —
 * 타입 인자 없이 부르면 `unknown`이고, shared 응답 스키마로 safeParse해야 쓸 수 있다.
 * `@ts-expect-error` 줄이 컴파일되면(추론이 다시 열리면) `pnpm -r typecheck`가 실패한다(correct-p3, QA P3-1 a·b).
 * 참고 출처: TypeScript 5.4 `NoInfer` 공개 문서.
 */
import { describe, expect, it } from 'vitest';
import { createApi } from '../../src/data/api.js';

interface Foo {
  readonly id: string;
}

const api = createApi({
  fetch: async () => new Response(JSON.stringify({ id: 'x' }), { status: 200 }),
  onUnauthorized: () => undefined,
});

describe('api response types (REVIEW 3.7)', () => {
  it('returns unknown when no type argument is given, whatever the call site expects', async () => {
    // @ts-expect-error (a) 변수 주석이 T를 Foo로 추론시키지 않는다
    const a: Foo = await api.get('/x');
    // @ts-expect-error (b) 함수 반환 타입이 T를 Foo로 추론시키지 않는다
    const b = async (): Promise<Foo> => api.post('/x', {});
    // @ts-expect-error (b) put/patch/del/upload도 같다
    const c = async (): Promise<Foo> => api.put('/x', {});
    // @ts-expect-error (b)
    const d = async (): Promise<Foo> => api.patch('/x', {});
    // @ts-expect-error (b)
    const e = async (): Promise<Foo> => api.del('/x');
    // @ts-expect-error (b)
    const f = async (): Promise<Foo> => api.upload('/x', new Blob(), 'text/plain');
    const plain: unknown = await api.get('/x');
    expect([a, plain]).toEqual([{ id: 'x' }, { id: 'x' }]);
    expect([b, c, d, e, f].every((fn) => typeof fn === 'function')).toBe(true);
  });
});
