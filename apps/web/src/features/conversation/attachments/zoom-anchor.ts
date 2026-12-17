/** 확대 기준점 계산(docprev-zoom Ctrl+휠·docprev-pinch 핀치·두 번 탭이 함께 쓴다). */

/** 확대 기준점: 본문 클라이언트 상자 기준 좌표(ax, ay)와 그 점이 가리키던 기준 요소(이미지·문서 쪽 슬롯) 안 비율(fx, fy). */
export interface Anchor {
  readonly ax: number;
  readonly ay: number;
  readonly fx: number;
  readonly fy: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** 화면 좌표 → 본문 클라이언트 상자 기준 좌표(점이 없으면 본문 가운데). */
function bodyPoint(body: HTMLElement, point?: Point): { readonly ax: number; readonly ay: number } {
  if (point === undefined) return { ax: body.clientWidth / 2, ay: body.clientHeight / 2 };
  const b = body.getBoundingClientRect();
  return { ax: point.x - b.left - body.clientLeft, ay: point.y - b.top - body.clientTop };
}

export function captureAnchor(body: HTMLElement, img: HTMLElement, point?: Point): Anchor {
  const b = body.getBoundingClientRect();
  const r = img.getBoundingClientRect();
  const { ax, ay } = bodyPoint(body, point);
  const vx = b.left + body.clientLeft + ax;
  const vy = b.top + body.clientTop + ay;
  return { ax, ay, fx: r.width > 0 ? (vx - r.left) / r.width : 0, fy: r.height > 0 ? (vy - r.top) / r.height : 0 };
}

/** 같은 이미지 지점(fx, fy)을 새 화면 점 아래로 — 핀치 중 중점 이동(팬). */
export function moveAnchor(body: HTMLElement, a: Anchor, point: Point): Anchor {
  return { ...a, ...bodyPoint(body, point) };
}

/** 새 크기에서 기준점이 같은 이미지 지점을 가리키도록 스크롤(가운데 정렬로 바뀐 이미지 위치도 반영). */
export function restoreAnchor(body: HTMLElement, img: HTMLElement, a: Anchor): void {
  const b = body.getBoundingClientRect();
  const r = img.getBoundingClientRect();
  const left = r.left - b.left - body.clientLeft + body.scrollLeft;
  const top = r.top - b.top - body.clientTop + body.scrollTop;
  body.scrollLeft = left + a.fx * r.width - a.ax;
  body.scrollTop = top + a.fy * r.height - a.ay;
}
