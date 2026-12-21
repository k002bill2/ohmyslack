import { hasColdMark } from './cold-mark.js';
import { hasOpenParam } from './open-target.js';

/** T7 문서 1(UI_STATES §3-3): 종료된 앱을 알림으로 연 목록 문서 `/?open=<경로>&n=<nonce>`(값 검증 전). */
export function isOpenEntry(pathname: string, search: string): boolean {
  return pathname === '/' && hasOpenParam(search);
}

/** 알림으로 연 종료 앱 창(콜드 창): 문서 1 또는 콜드 표식(`cold=1`)이 붙은 문서 2. 콜드 창 기록 정책 판정에 쓴다. */
export function isColdEntry(pathname: string, search: string): boolean {
  return hasColdMark(search) || isOpenEntry(pathname, search);
}
