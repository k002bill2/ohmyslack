/** push-open-store: 알림 진입 1회 표식·스레드 인계(sessionStorage, B7 예외) — id·nonce·시각만, 형식 이상은 버린다(UI_STATES §3-3 T7). */
import { afterEach, describe, expect, it } from 'vitest';
import { clearPending, markDone, readDone, readPending, writePending } from '../../src/features/layout/push-open-store.js';

const C = '11111111-1111-4111-8111-111111111111';
const R = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const M = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

afterEach(() => sessionStorage.clear());

describe('POA-STORE 알림 진입 저장소', () => {
  it('done은 nonce 문자열만, sessionStorage에만 쓴다', () => {
    expect(readDone()).toBeNull();
    expect(markDone('ab12cd34')).toBe(true);
    expect(readDone()).toBe('ab12cd34');
    expect(localStorage.length).toBe(0);
  });

  it('pending은 conv·thread·message·n·at 5필드만 저장하고 그대로 읽는다', () => {
    writePending({ conv: C, thread: R, message: M, n: 'ab12cd34', at: 5 });
    expect(Object.keys(JSON.parse(sessionStorage.getItem('oms.pushOpen.pending') ?? '{}')).sort()).toEqual(['at', 'conv', 'message', 'n', 'thread']);
    expect(readPending()).toEqual({ conv: C, thread: R, message: M, n: 'ab12cd34', at: 5 });
    expect(clearPending()).toBe(true);
    expect(readPending()).toBeNull();
  });

  it.each([
    ['JSON 아님', '{'],
    ['스레드 id 형식 이상', JSON.stringify({ conv: C, thread: 'x', message: null, n: 'ab12cd34', at: 1 })],
    ['메시지 id 형식 이상', JSON.stringify({ conv: C, thread: R, message: 'y', n: 'ab12cd34', at: 1 })],
    ['시각 숫자 아님', JSON.stringify({ conv: C, thread: R, message: null, n: 'ab12cd34', at: '1' })],
    ['대화 비어 있음', JSON.stringify({ conv: '', thread: R, message: null, n: 'ab12cd34', at: 1 })],
  ])('형식 이상(%s) → null', (_name, raw) => {
    sessionStorage.setItem('oms.pushOpen.pending', raw);
    expect(readPending()).toBeNull();
  });
});
