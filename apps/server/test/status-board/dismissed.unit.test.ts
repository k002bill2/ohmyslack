import { describe, expect, it } from 'vitest';
import { planDismiss, planPut, reconcilePut, withoutReserved, DISMISSED_KEY } from '../../src/modules/status-board/dismissed.js';
import { STATUS_BOARD_DISMISS_TTL_MS, STATUS_BOARD_DISMISSED_MAX, type StatusBoardPutRequest } from '../../src/shared.js';

/** 상태판 「확인」(dismiss) 보류 계산(정본: TRD §2 `_dismissed`·§3 PUT 처리 순서·§5 상한·TTL). 순수 함수라 DB 없이 고정한다. */
const NOW = Date.parse('2026-12-19T00:00:00.000Z');
const at = (ms: number): string => new Date(ms).toISOString();
const item = (id: string, dismiss = true): StatusBoardPutRequest['items'][number] => ({ id, state: 'failed', group: '실패', label: `항목 ${id}`, ...(dismiss ? { dismiss: true as const } : {}) });
const body = (items: StatusBoardPutRequest['items']): StatusBoardPutRequest => ({ title: '진행 현황', items, generated_at: '2026-12-19T00:00:00.000Z' });

describe('상태판 dismiss 보류 계산', () => {
  it('SBD-AC-03 보류 중인 id는 PUT 항목에서 걸러지고 dismissed에 남는다', () => {
    const plan = planPut([{ id: 'a', at: at(NOW) }], [item('a'), item('b')], NOW + 1_000);
    expect(plan.items.map((i) => i.id)).toEqual(['b']);
    expect(plan.dismissed).toEqual(['a']);
    expect(plan.pending).toEqual([{ id: 'a', at: at(NOW) }]);
  });

  it('SBD-AC-04 PUT에 그 id가 없으면 보류에서 지워진다', () => {
    const plan = planPut([{ id: 'a', at: at(NOW) }, { id: 'c', at: at(NOW) }], [item('c')], NOW + 1_000);
    expect(plan.pending.map((p) => p.id)).toEqual(['c']);
    expect(plan.dismissed).toEqual(['c']);
    expect(plan.items).toEqual([]);
  });

  it('SBD-AC-05 24h가 지난 보류는 만료된다(거르기 → 해제 → 만료: 만료 PUT은 마지막으로 거르고 dismissed로 알린 뒤 보류에서 지움)', () => {
    const pending = [{ id: 'a', at: at(NOW) }];
    const before = planPut(pending, [item('a')], NOW + STATUS_BOARD_DISMISS_TTL_MS - 1);
    expect([before.items.length, before.dismissed, before.pending]).toEqual([0, ['a'], pending]);
    const expiring = planPut(pending, [item('a')], NOW + STATUS_BOARD_DISMISS_TTL_MS);
    expect([expiring.items, expiring.dismissed, expiring.pending]).toEqual([[], ['a'], []]);
    const next = planPut(expiring.pending, [item('a')], NOW + STATUS_BOARD_DISMISS_TTL_MS + 1);
    expect([next.items.map((i) => i.id), next.dismissed]).toEqual([['a'], []]);
  });

  it('SBD-AC-05 보류 상한 50 — 넘치면 가장 오래된 것부터 버린다', () => {
    const pending = Array.from({ length: STATUS_BOARD_DISMISSED_MAX }, (_, i) => ({ id: `p${i}`, at: at(NOW + i) }));
    const plan = planDismiss({ ...body([item('new')]), [DISMISSED_KEY]: pending }, 'new', NOW + 100);
    if (plan.kind !== 'dismissed') throw new Error(plan.kind);
    const kept = (plan.doc as Record<string, unknown>)[DISMISSED_KEY] as { id: string }[];
    expect(kept).toHaveLength(STATUS_BOARD_DISMISSED_MAX);
    expect(kept[0]?.id).toBe('p1');
    expect(kept.at(-1)).toEqual({ id: 'new', at: at(NOW + 100) });
  });

  it('SBD-AC-01 dismiss 판정: 플래그 없는 항목·없는 항목은 not_found, 보류 중이면 already', () => {
    const doc = { ...body([item('a'), item('b', false)]), [DISMISSED_KEY]: [{ id: 'z', at: at(NOW) }] };
    expect(planDismiss(doc, 'b', NOW).kind).toBe('not_found');
    expect(planDismiss(doc, 'nope', NOW).kind).toBe('not_found');
    expect(planDismiss(doc, 'z', NOW).kind).toBe('already');
    expect(planDismiss(null, 'a', NOW).kind).toBe('not_found');
    const ok = planDismiss(doc, 'a', NOW);
    if (ok.kind !== 'dismissed') throw new Error(ok.kind);
    expect(ok.doc).toEqual({ ...body([item('b', false)]), [DISMISSED_KEY]: [{ id: 'z', at: at(NOW) }, { id: 'a', at: at(NOW) }] });
  });

  it('SBD-AC-03 내용 불변 비교는 거른 뒤의 문서로 — 보류 해제만 바뀌면 same이고 doc의 보류만 갱신', () => {
    const previous = { ...body([item('b')]), [DISMISSED_KEY]: [{ id: 'a', at: at(NOW) }] };
    const again = reconcilePut(previous, { ...body([item('a'), item('b')]), generated_at: '2026-12-19T00:01:00.000Z' }, NOW + 1);
    expect([again.same, again.dismissed]).toEqual([true, ['a']]);
    expect(again.doc).toEqual(previous);
    const released = reconcilePut(previous, body([item('b')]), NOW + 1);
    expect([released.same, released.dismissed, released.doc]).toEqual([true, [], body([item('b')])]);
    const changed = reconcilePut(previous, body([item('c')]), NOW + 1);
    expect([changed.same, changed.doc]).toEqual([false, body([item('c')])]);
  });

  it('SBD-AC-06 읽기용 문서에서 예약 키를 제거한다(형식이 깨진 보류는 무시)', () => {
    expect(withoutReserved({ ...body([]), [DISMISSED_KEY]: [{ id: 'a', at: at(NOW) }] })).toEqual(body([]));
    const broken = reconcilePut({ ...body([item('a')]), [DISMISSED_KEY]: 'garbage' }, body([item('a')]), NOW);
    expect([broken.same, broken.dismissed]).toEqual([true, []]);
  });
});
