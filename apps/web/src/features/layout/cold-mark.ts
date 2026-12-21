/**
 * T7 콜드 표식(UI_STATES §3-3): 종료된 앱을 알림으로 연 목록 문서가 replace로 여는 문서 2 첫 항목 URL에만 붙는 쿼리 `cold=1`.
 * 라우트·스레드 해석은 이 쿼리를 무시하고, 가장자리 스와이프 가드만 읽는다. 앵커 처리(해시 제거)는 보존한다 — 뒤로 재로드에도 남게.
 */
export const COLD_PARAM = 'cold';
export const COLD_VALUE = '1';

/** 현재 주소 쿼리에 콜드 표식이 있는가. */
export function hasColdMark(search: string): boolean {
  return new URLSearchParams(search).get(COLD_PARAM) === COLD_VALUE;
}
