/**
 * jsdom용 `matchMedia` 목. 앱이 만든 실제 쿼리 문자열(§5-1 범위 문법)을 폭에 대해 평가한다 —
 * 구간 이름으로 결과를 정하지 않으므로 쿼리·상수가 틀리면 테스트가 잡는다.
 */
import { TOUCH_FIRST_QUERY } from '../../src/ui/no-auto-keyboard.js';
import { STANDALONE_QUERY } from '../../src/features/layout/edge-swipe-guard.js';

type Listener = (e: MediaQueryListEvent) => void;

const LE = /^\(width <= ([\d.]+)px\)$/;
const GE = /^\(width >= ([\d.]+)px\)$/;
const BETWEEN = /^\(([\d.]+)px < width < ([\d.]+)px\)$/;
/** `ui/no-auto-keyboard.ts`의 터치 우선 쿼리 — 폭과 무관하게 `setCoarsePointer`로 정한다(기본 false = 데스크톱). */
const COARSE = TOUCH_FIRST_QUERY;
let coarse = false;
/** 홈 화면 앱(standalone 표시 모드) 흉내 — 폭과 무관하게 `setStandalone`으로 정한다(기본 false = 브라우저 탭). */
let standalone = false;

/** 홈 화면 앱 흉내. `installViewport`가 false로 되돌리므로 그 뒤에 부른다. */
export function setStandalone(next: boolean): void {
  standalone = next;
}

/** 터치 우선 기기 흉내. `installViewport`가 false로 되돌리므로 그 뒤에 부른다. */
export function setCoarsePointer(next: boolean): void {
  coarse = next;
}

export function evaluate(query: string, width: number): boolean {
  if (query === COARSE) return coarse;
  if (query === STANDALONE_QUERY) return standalone;
  if (query === '(prefers-reduced-motion: reduce)') return false;
  const le = LE.exec(query);
  if (le) return width <= Number(le[1]);
  const ge = GE.exec(query);
  if (ge) return width >= Number(ge[1]);
  const between = BETWEEN.exec(query);
  if (between) return Number(between[1]) < width && width < Number(between[2]);
  throw new Error(`지원하지 않는 쿼리: ${query}`);
}

let width = 1280;
const lists = new Set<{ query: string; listeners: Set<Listener>; last: boolean }>();

export function installViewport(initial: number): void {
  width = initial;
  coarse = false;
  standalone = false;
  lists.clear();
  window.matchMedia = ((query: string) => {
    const entry = { query, listeners: new Set<Listener>(), last: evaluate(query, width) };
    lists.add(entry);
    return {
      get matches() {
        return evaluate(query, width);
      },
      media: query,
      onchange: null,
      addEventListener: (_: string, l: Listener) => entry.listeners.add(l),
      removeEventListener: (_: string, l: Listener) => entry.listeners.delete(l),
      addListener: (l: Listener) => entry.listeners.add(l),
      removeListener: (l: Listener) => entry.listeners.delete(l),
      dispatchEvent: () => true,
    } as unknown as MediaQueryList;
  }) as typeof window.matchMedia;
}

/** 런타임에 터치 우선 여부를 바꾸고 결과가 바뀐 쿼리의 change 리스너를 부른다(실제 구독 경로). */
export function flipCoarsePointer(next: boolean): void {
  coarse = next;
  notifyChanged();
}

function notifyChanged(): void {
  for (const entry of lists) {
    const now = evaluate(entry.query, width);
    if (now !== entry.last) {
      entry.last = now;
      entry.listeners.forEach((l) => l({ matches: now, media: entry.query } as MediaQueryListEvent));
    }
  }
}

/** 폭을 바꾸고 결과가 바뀐 쿼리의 change 리스너를 부른다. */
export function resizeTo(next: number): void {
  width = next;
  for (const entry of lists) {
    const now = evaluate(entry.query, width);
    if (now !== entry.last) {
      entry.last = now;
      entry.listeners.forEach((l) => l({ matches: now, media: entry.query } as MediaQueryListEvent));
    }
  }
}
