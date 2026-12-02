/**
 * 분할선 사용자 폭 저장(B7 예외 — features/layout/split-prefs.ts). 값은 레이아웃 숫자 3필드 JSON만.
 */
import { describe, expect, it } from 'vitest';
import { readSplitPrefs, SPLIT_PREFS_KEY, writeSplitPrefs, type PrefsStorage } from '../../src/features/layout/split-prefs.js';
import { splitLimits } from '../../src/ui/tokens.js';

function mem(initial: Record<string, string> = {}): PrefsStorage & { readonly data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}

const EMPTY = { navW: null, navCollapsed: false, threadW: null };

describe('split-prefs', () => {
  it('쓴 값을 그대로 읽는다', () => {
    const s = mem();
    writeSplitPrefs({ navW: 300, navCollapsed: true, threadW: 500 }, s);
    expect(readSplitPrefs(s)).toEqual({ navW: 300, navCollapsed: true, threadW: 500 });
  });

  it('저장 값은 허용 3필드만 가진다(추가 키를 넣어도 버린다)', () => {
    const s = mem();
    const extra = { navW: 240, navCollapsed: false, threadW: null, body: '본문', userId: 'u1' };
    writeSplitPrefs(extra, s);
    const raw = s.data.get(SPLIT_PREFS_KEY);
    expect(raw).toBeDefined();
    expect(Object.keys(JSON.parse(raw ?? '{}')).sort()).toEqual(['navCollapsed', 'navW', 'threadW']);
  });

  it('저장 값도 읽기 규칙으로 정규화한다(문자열·비불리언·비정수는 null/false로 저장)', () => {
    const s = mem();
    writeSplitPrefs({ navW: '안녕하세요' as unknown as number, navCollapsed: 'x' as unknown as boolean, threadW: 1.5 }, s);
    const raw = s.data.get(SPLIT_PREFS_KEY) ?? '';
    expect(raw).not.toContain('안녕하세요');
    expect(JSON.parse(raw)).toEqual(EMPTY);
  });

  it('값이 없거나 JSON이 깨졌으면 기본값', () => {
    expect(readSplitPrefs(mem())).toEqual(EMPTY);
    expect(readSplitPrefs(mem({ [SPLIT_PREFS_KEY]: '{not json' }))).toEqual(EMPTY);
    expect(readSplitPrefs(mem({ [SPLIT_PREFS_KEY]: '[1,2]' }))).toEqual(EMPTY);
    expect(readSplitPrefs(mem({ [SPLIT_PREFS_KEY]: 'null' }))).toEqual(EMPTY);
  });

  it('타입 불일치·비정수·음수·범위 밖 필드는 그 필드만 버린다', () => {
    const read = (v: unknown) => readSplitPrefs(mem({ [SPLIT_PREFS_KEY]: JSON.stringify(v) }));
    expect(read({ navW: '300', navCollapsed: 'yes', threadW: 400 })).toEqual({ navW: null, navCollapsed: false, threadW: 400 });
    expect(read({ navW: 250.5, navCollapsed: true, threadW: -400 })).toEqual({ navW: null, navCollapsed: true, threadW: null });
    expect(read({ navW: splitLimits.navMin - 1, threadW: splitLimits.threadMin - 1 })).toEqual(EMPTY);
    expect(read({ navW: splitLimits.navMax + 1, threadW: 1e20 })).toEqual(EMPTY);
    expect(read({ navW: splitLimits.navMin, threadW: splitLimits.threadMin })).toEqual({
      navW: splitLimits.navMin,
      navCollapsed: false,
      threadW: splitLimits.threadMin,
    });
  });

  it('저장소 접근 예외(개인 모드·용량 초과)는 삼키고 기본값/무시', () => {
    const throwing: PrefsStorage = {
      getItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    expect(readSplitPrefs(throwing)).toEqual(EMPTY);
    expect(() => writeSplitPrefs({ navW: 300, navCollapsed: false, threadW: null }, throwing)).not.toThrow();
    expect(readSplitPrefs(null)).toEqual(EMPTY);
    expect(() => writeSplitPrefs(EMPTY, null)).not.toThrow();
  });
});
