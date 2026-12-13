import type { StatusBoardPutRequest } from '../../shared.js';

/** 키를 재귀적으로 정렬한 JSON. 배열 순서는 의미가 있으므로 그대로 둔다(group 표시 순서 = 첫 등장 순서). */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * 「내용」 비교 키(TRD §3 status board PUT): title + items의 키 정렬 정규화 JSON. generated_at은 제외한다 —
 * 봇이 매 주기 계산 시각을 새로 넣어도 title·items가 같으면 내용 불변(revision 유지·프레임 0)이다.
 */
export function statusBoardContentKey(doc: Pick<StatusBoardPutRequest, 'title' | 'items'>): string {
  return canonical({ title: doc.title, items: doc.items });
}
