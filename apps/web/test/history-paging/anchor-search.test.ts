/** CMP-06 앵커 탐색(firstVisibleItem) — 직계 메시지 li 이분 탐색이 선형 탐색과 같은 결과(Codex r3 P3). */
import { afterEach, describe, expect, it } from 'vitest';
import { firstVisibleItem } from '../../src/features/conversation/index.js';

/** jsdom은 레이아웃이 없다 — 직계 자식 높이를 정해 두고 top = 앞 형제 높이 합 - scrollTop(상자 top = 0). */
function build(heights: readonly { readonly kind: 'msg' | 'sep' | 'status'; readonly h: number }[]) {
  const ul = document.createElement('ul');
  let scrollTop = 0;
  const kids = heights.map((x, i) => {
    const li = document.createElement('li');
    if (x.kind === 'msg') li.dataset.messageId = `m${i}`;
    else li.className = x.kind === 'sep' ? 'date-separator' : 'message-history-status';
    ul.append(li);
    return li;
  });
  const offsets = heights.reduce<number[]>((acc, x, i) => [...acc, (acc[i] as number) + x.h], [0]);
  kids.forEach((li, i) => {
    li.getBoundingClientRect = () => {
      const top = (offsets[i] as number) - scrollTop;
      const h = (heights[i] as { h: number }).h;
      return { top, bottom: top + h, left: 0, right: 0, width: 0, height: h, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    };
  });
  ul.getBoundingClientRect = () => ({ top: 0, bottom: 300, left: 0, right: 0, width: 0, height: 300, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  document.body.append(ul);
  return { ul, total: offsets[offsets.length - 1] as number, at: (v: number) => { scrollTop = v; } };
}
/** 비교 기준: 예전 선형 탐색. */
const linear = (ul: HTMLElement) => Array.from(ul.querySelectorAll<HTMLElement>('li[data-message-id]')).find((li) => li.getBoundingClientRect().bottom > ul.getBoundingClientRect().top);

afterEach(() => {
  document.body.innerHTML = '';
});

describe('firstVisibleItem', () => {
  it('250개(높이 제각각·하루 구분선 섞임·맨 위 상태 행)에서 여러 scrollTop마다 선형 탐색과 같다', () => {
    const rows = [{ kind: 'status' as const, h: 40 }, ...Array.from({ length: 250 }, (_, i) => [...(i % 50 === 0 ? [{ kind: 'sep' as const, h: 32 }] : []), { kind: 'msg' as const, h: i % 7 === 0 ? 320 : 60 + (i % 5) * 10 }]).flat()];
    const { ul, total, at } = build(rows);
    const tops = [0, 1, 39, 40, 41, 100, 371, 999, 5000, 12345, total - 300, total - 1, total];
    for (const v of [...tops, ...Array.from({ length: 60 }, (_, i) => Math.floor((total * i) / 60))]) {
      at(v);
      expect(firstVisibleItem(ul)?.dataset.messageId).toBe(linear(ul)?.dataset.messageId);
    }
  });

  it('앵커가 구분선 바로 아래: 구분선이 위쪽 가장자리에 걸쳐도 그 아래 첫 메시지', () => {
    const { ul, at } = build([{ kind: 'msg', h: 100 }, { kind: 'sep', h: 32 }, { kind: 'msg', h: 100 }, { kind: 'msg', h: 100 }]);
    at(110); // m0 끝(100) 지나 구분선(100–132) 안
    expect(firstVisibleItem(ul)?.dataset.messageId).toBe('m2');
    expect(linear(ul)?.dataset.messageId).toBe('m2');
    at(99);
    expect(firstVisibleItem(ul)?.dataset.messageId).toBe('m0');
  });

  it('메시지가 없으면(상태 행만) undefined', () => {
    const { ul } = build([{ kind: 'status', h: 40 }]);
    expect(firstVisibleItem(ul)).toBeUndefined();
  });
});
