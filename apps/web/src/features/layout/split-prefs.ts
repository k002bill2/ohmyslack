import { splitLimits as L } from '../../ui/tokens.js';
import { RAIL_WIDTH } from './split-math.js';

/**
 * 분할선 사용자 폭 저장 — DEV_DESIGN §2-2 B7 예외: 이 파일만 layout 기능에서 localStorage를 쓴다.
 * 값은 레이아웃 숫자 3필드 JSON(`{ navW, navCollapsed, threadW }`)만 — 대화 본문·ID·사용자 정보는 넣지 않는다.
 * 로그아웃 때 지우지 않는다: 인증·본문이 아닌 기기별 UI 선호라서다.
 * 저장소 접근 불가(개인 모드·SecurityError·QuotaExceeded)는 삼키고 메모리 동작으로 폴백한다.
 */

export interface SplitPrefs {
  readonly navW: number | null;
  readonly navCollapsed: boolean;
  readonly threadW: number | null;
}

export interface PrefsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const SPLIT_PREFS_KEY = 'oms.split.v1';

const DEFAULT: SplitPrefs = Object.freeze({ navW: null, navCollapsed: false, threadW: null });

function defaultStorage(): PrefsStorage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

/** [min, max] 안의 안전 정수만 받는다. 상한은 토큰 상수 — 스레드는 고정 상한이 없어 안전 정수 상한만. */
function intIn(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

/** 저장값을 읽는다. 깨졌거나 범위 밖인 필드는 기본값(null/false)으로 버린다. */
export function readSplitPrefs(storage: PrefsStorage | null = defaultStorage()): SplitPrefs {
  let parsed: unknown;
  try {
    const raw = storage?.getItem(SPLIT_PREFS_KEY) ?? null;
    if (raw === null) return DEFAULT;
    parsed = JSON.parse(raw);
  } catch {
    return DEFAULT;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return DEFAULT;
  const p = parsed as Record<string, unknown>;
  return {
    // 내비 사용자 폭은 끌기 결과상 [navMin, navMax] — 레일(RAIL_WIDTH)보다 좁을 수 없다.
    navW: intIn(p['navW'], Math.max(RAIL_WIDTH, L.navMin), L.navMax),
    navCollapsed: p['navCollapsed'] === true,
    threadW: intIn(p['threadW'], L.threadMin, Number.MAX_SAFE_INTEGER),
  };
}

/** 허용 3필드만 골라 읽기와 같은 규칙으로 정규화해 저장한다(잘못된 값은 null/false). 저장 실패는 조용히 무시. */
export function writeSplitPrefs(prefs: SplitPrefs, storage: PrefsStorage | null = defaultStorage()): void {
  const value = JSON.stringify({
    navW: intIn(prefs.navW, Math.max(RAIL_WIDTH, L.navMin), L.navMax),
    navCollapsed: prefs.navCollapsed === true,
    threadW: intIn(prefs.threadW, L.threadMin, Number.MAX_SAFE_INTEGER),
  });
  try {
    storage?.setItem(SPLIT_PREFS_KEY, value);
  } catch {
    // 개인 모드·용량 초과 — 메모리 상태만으로 계속 동작한다.
  }
}
