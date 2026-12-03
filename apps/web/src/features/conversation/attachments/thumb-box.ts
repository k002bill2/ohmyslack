import type { CSSProperties } from 'react';

/**
 * 로드 전 자리 확보(QA3 D-1 방어): 서버가 판정한 가로·세로가 있으면 로드 뒤와 같은 상자를 미리 잡는다 — 늦게 0 → 썸네일 높이로
 * 커지며 위쪽 내용을 미는 레이아웃 변화 자체를 없앤다(위치 보정·측정이 그 사이를 보지 않게). 크기 상한은 CSS 변수가 정본.
 */
export function reservedBox(width: number | null | undefined, height: number | null | undefined): CSSProperties | null {
  if (typeof width !== 'number' || typeof height !== 'number' || width <= 0 || height <= 0) return null;
  return { '--attachment-thumb-natural-width': `${width}px`, '--attachment-thumb-ratio': String(width / height) } as CSSProperties;
}
