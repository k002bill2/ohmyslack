/** 진행 현황 칸반 보기 순수 함수(UI_STATES §2-24-23, STSTAGE-AC-02–04 · STKANBAN-AC-02·04). 참고 출처: 일반 관념(칸반 보드·스윔레인). */
import { describe, expect, it } from 'vitest';
import type { StatusBoardItemView } from '../../src/data/index.js';
import { groupStages, isRequestItem, laneMeta, requestMeta, rollup, stageOrder } from '../../src/features/status-board/stages.js';
import { NOW } from './fixtures.js';

const MIN = 60_000;
const now = NOW.getTime();
const ago = (n: number) => new Date(now - n * MIN).toISOString();
const R = 'm-root-1';
const R2 = 'm-root-2';
const item = (id: string, extra: Partial<StatusBoardItemView> = {}): StatusBoardItemView => ({ id, state: 'running', group: '레인', label: id, ...extra });
const lane = (id: string, root: string | undefined, extra: Partial<StatusBoardItemView> = {}) =>
  item(id, { ...(root === undefined ? {} : { link: { conversationId: 'c1', messageId: root } }), ...extra });
const req = (extra: Partial<StatusBoardItemView> = {}) => item('%' + R, { link: { conversationId: 'c1', messageId: R }, label: '요청', ...extra });

describe('STSTAGE-AC-02 묶기', () => {
  it('STSTAGE-AC-02 %R 요청 + 레인 3(running·done·failed) → 한 행, 레인 칸 1, 완료 칸 1, 실패 칸 1', () => {
    const items = [
      lane('l-fail', R, { state: 'failed', startedAt: ago(20), endedAt: ago(10) }),
      req(),
      lane('l-run', R, { startedAt: ago(5) }),
      lane('l-done', R, { state: 'done', startedAt: ago(40), endedAt: ago(30) }),
    ];
    const g = groupStages(items);
    expect(g.requests).toHaveLength(1);
    const r = g.requests[0]!;
    expect([r.kind, r.key, r.state]).toEqual(['open', '%' + R, 'running']);
    expect(r.running.map((l) => l.id)).toEqual(['l-run']);
    expect(r.done.map((l) => l.id)).toEqual(['l-done']);
    expect(r.failed.map((l) => l.id)).toEqual(['l-fail']);
    expect(g.unlinked).toBeNull();
  });

  it('STSTAGE-AC-02 요청 없는 루트 → 「종결된 요청」 행(롤업 글리프), link 없는 레인 → 요청 미연결', () => {
    const items = [
      lane('c-done', R2, { state: 'done', startedAt: ago(40), endedAt: ago(35) }),
      lane('free', undefined, { startedAt: ago(3) }),
      lane('c-fail', R2, { state: 'failed', startedAt: ago(20), endedAt: ago(10) }),
      req(),
    ];
    const g = groupStages(items);
    expect(g.requests.map((r) => [r.kind, r.key])).toEqual([
      ['open', '%' + R],
      ['closed', 'closed:' + R2],
    ]);
    const closed = g.requests[1]!;
    expect(closed.item).toBeNull();
    expect(closed.state).toBe('failed');
    expect(closed.link).toEqual({ conversationId: 'c1', messageId: R2 });
    expect(g.unlinked?.running.map((l) => l.id)).toEqual(['free']);
    expect([g.unlinked?.state, g.unlinked?.lanes.length, g.unlinked?.done, g.unlinked?.failed]).toEqual(['running', 1, [], []]);
    expect(stageOrder(items)).toEqual(['%' + R, 'closed:' + R2, 'c-done', 'c-fail', 'free']);
  });

  it('STSTAGE-AC-02 요청 미연결 = requests와 분리된 묶음: 칸 배정·칸 안 시작 순(시작 없음은 뒤)·글리프 롤업(종결된 요청과 같음)', () => {
    const items = [
      lane('u-fail', undefined, { state: 'failed', startedAt: ago(45), endedAt: ago(20) }),
      lane('u-queued', undefined, { state: 'queued' }),
      lane('u-done2', undefined, { state: 'done', startedAt: ago(30), endedAt: ago(25) }),
      lane('u-run', undefined, { startedAt: ago(10) }),
      // 대화 link만 있고 message_id 없는 레인도 요청 미연결.
      item('u-wait', { state: 'waiting', link: { conversationId: 'c1' }, startedAt: ago(15) }),
      lane('u-attention', undefined, { state: 'attention', startedAt: ago(50) }),
      lane('u-done1', undefined, { state: 'done', startedAt: ago(70), endedAt: ago(60) }),
    ];
    const g = groupStages(items);
    expect(g.requests).toEqual([]);
    const u = g.unlinked!;
    expect(u.running.map((l) => l.id)).toEqual(['u-attention', 'u-wait', 'u-run', 'u-queued']);
    expect(u.done.map((l) => l.id)).toEqual(['u-done1', 'u-done2']);
    expect(u.failed.map((l) => l.id)).toEqual(['u-fail']);
    expect(u.lanes).toHaveLength(7);
    expect(u.state).toBe('failed');
    const state = (ids: readonly string[]) => groupStages(items.filter((i) => ids.includes(i.id))).unlinked?.state;
    expect([state(['u-done1', 'u-run', 'u-attention']), state(['u-done1', 'u-queued']), state(['u-done1', 'u-done2'])]).toEqual(['attention', 'running', 'done']);
  });

  it('STSTAGE-AC-02 요청 판정은 id === "%" + link.message_id 일 때만, 롤업 failed > attention > running > done', () => {
    expect(isRequestItem(req())).toBe(true);
    expect(isRequestItem(item('x' + R, { link: { conversationId: 'c1', messageId: R } }))).toBe(false);
    expect(isRequestItem(item('%' + R, { link: { conversationId: 'c1' } }))).toBe(false);
    const roll = (states: StatusBoardItemView['state'][]) => rollup(states.map((state, i) => lane('l' + i, R2, { state })));
    expect(roll(['done', 'attention', 'running'])).toBe('attention');
    expect(roll(['done', 'waiting'])).toBe('running');
    expect(roll(['done', 'queued'])).toBe('running');
    expect(roll(['done', 'done'])).toBe('done');
    expect(roll(['attention', 'failed'])).toBe('failed');
  });
});

describe('STSTAGE-AC-03 칸 배정', () => {
  it('STSTAGE-AC-03 queued·waiting·attention → 레인 칸, failed(끝 시각 없음 포함) → 실패 칸, done → 완료 칸, 시작 없음은 칸 안 뒤', () => {
    const items = [
      req(),
      lane('q', R, { state: 'queued' }),
      lane('w', R, { state: 'waiting', startedAt: ago(9) }),
      lane('a', R, { state: 'attention', startedAt: ago(30) }),
      lane('f', R, { state: 'failed', startedAt: ago(15) }),
      lane('d', R, { state: 'done', endedAt: ago(1) }),
    ];
    const r = groupStages(items).requests[0]!;
    expect(r.running.map((l) => l.id)).toEqual(['a', 'w', 'q']);
    expect(r.done.map((l) => l.id)).toEqual(['d']);
    expect(r.failed.map((l) => l.id)).toEqual(['f']);
  });

  it('STSTAGE-AC-03 레인 0개 요청 → 레인·완료·실패 칸 모두 빈 배열, 열린 요청 글리프 = 요청 state', () => {
    const r = groupStages([req({ state: 'waiting' })]).requests[0]!;
    expect([r.lanes.length, r.running.length, r.done.length, r.failed.length, r.state]).toEqual([0, 0, 0, 0, 'waiting']);
  });
});

describe('STSTAGE-AC-04 메타 문구', () => {
  it('STSTAGE-AC-04 레인 6 state 메타', () => {
    expect(laneMeta(lane('r', R, { state: 'running', startedAt: ago(21) }), now)).toBe('오후 2:39 시작 · 21분 경과');
    expect(laneMeta(lane('w', R, { state: 'waiting', startedAt: ago(75) }), now)).toBe('오후 1:45 시작 · 1시간 15분 경과');
    expect(laneMeta(lane('a', R, { state: 'attention', startedAt: ago(0.5) }), now)).toBe('오후 2:59 시작 · 1분 미만 경과');
    expect(laneMeta(lane('q', R, { state: 'queued', startedAt: ago(3) }), now)).toBe('시작 전');
    expect(laneMeta(lane('d', R, { state: 'done', startedAt: ago(62), endedAt: ago(47) }), now)).toBe('오후 1:58–2:13 · 15분');
    expect(laneMeta(lane('f', R, { state: 'failed', startedAt: ago(22), endedAt: ago(10) }), now)).toBe('오후 2:38–2:50 · 12분');
  });

  it('STSTAGE-AC-04 레인 시각 빠짐: 시작 없음 → 「시작 시각 없음」, 끝만 → 「{t} 종료」, 종결인데 끝 없음 → 「{t} 시작」, 오전→오후 범위는 끝에도 오후', () => {
    expect(laneMeta(lane('r', R, { state: 'running' }), now)).toBe('시작 시각 없음');
    expect(laneMeta(lane('d', R, { state: 'done', endedAt: ago(5) }), now)).toBe('오후 2:55 종료');
    expect(laneMeta(lane('f', R, { state: 'failed', startedAt: ago(5) }), now)).toBe('오후 2:55 시작');
    expect(laneMeta(lane('d2', R, { state: 'done', startedAt: ago(190), endedAt: ago(150) }), now)).toBe('오전 11:50–오후 12:30 · 40분');
  });

  it('STSTAGE-AC-04 요청: started_at 있음 → 「{t} 접수 · {d} 경과」, 없음 → 「첫 레인 {t} 기준」, 둘 다 없음 → 「시작 시각 없음」', () => {
    const own = groupStages([req({ startedAt: ago(50) }), lane('a', R, { startedAt: ago(20) })]).requests[0]!;
    expect([own.startSource, own.start]).toEqual(['request', now - 50 * MIN]);
    expect(requestMeta(own, now)).toBe('오후 2:10 접수 · 50분 경과');
    const derived = groupStages([req(), lane('a', R, { startedAt: ago(20) }), lane('b', R, { startedAt: ago(44), state: 'failed' })]).requests[0]!;
    expect([derived.startSource, derived.start]).toEqual(['lanes', now - 44 * MIN]);
    expect(requestMeta(derived, now)).toBe('첫 레인 오후 2:16 기준');
    const none = groupStages([req(), lane('q', R, { state: 'queued' })]).requests[0]!;
    expect([none.startSource, none.start]).toEqual(['none', undefined]);
    expect(requestMeta(none, now)).toBe('시작 시각 없음');
  });

  it('STSTAGE-AC-04 경과는 주어진 시계(가짜 now·끊김이면 updated_at) 기준', () => {
    const r = lane('r', R, { startedAt: ago(21) });
    expect(laneMeta(r, now + 60_000)).toBe('오후 2:39 시작 · 22분 경과');
    const own = groupStages([req({ startedAt: ago(50) })]).requests[0]!;
    expect(requestMeta(own, now - 10 * MIN)).toBe('오후 2:10 접수 · 40분 경과');
  });
});

describe('STKANBAN 칸 배정·렌더 순서', () => {
  it('STKANBAN-AC-02 같은 요청의 done → 완료 칸, failed(끝 시각 있음·없음) → 실패 칸, 칸 안 started_at 오름차순', () => {
    const items = [
      req(),
      lane('f2', R, { state: 'failed', startedAt: ago(8) }),
      lane('d2', R, { state: 'done', startedAt: ago(12), endedAt: ago(9) }),
      lane('f1', R, { state: 'failed', startedAt: ago(30), endedAt: ago(25) }),
      lane('d1', R, { state: 'done', startedAt: ago(50), endedAt: ago(40) }),
      lane('r1', R, { state: 'running', startedAt: ago(4) }),
    ];
    const g = groupStages(items);
    expect(g.requests).toHaveLength(1);
    const r = g.requests[0]!;
    expect(r.running.map((l) => l.id)).toEqual(['r1']);
    expect(r.done.map((l) => l.id)).toEqual(['d1', 'd2']);
    expect(r.failed.map((l) => l.id)).toEqual(['f1', 'f2']);
  });

  it('STKANBAN-AC-04 stageOrder = 요청 → 레인 칸 → 완료 칸 → 실패 칸(행마다) → 요청 미연결', () => {
    const items = [
      lane('free', undefined, { startedAt: ago(1) }),
      lane('f', R, { state: 'failed', startedAt: ago(30), endedAt: ago(20) }),
      lane('d', R, { state: 'done', startedAt: ago(40), endedAt: ago(35) }),
      req(),
      lane('r', R, { startedAt: ago(5) }),
      lane('c-fail', R2, { state: 'failed', startedAt: ago(60) }),
      lane('c-done', R2, { state: 'done', startedAt: ago(70), endedAt: ago(65) }),
    ];
    expect(stageOrder(items)).toEqual(['%' + R, 'r', 'd', 'f', 'closed:' + R2, 'c-done', 'c-fail', 'free']);
  });
});

describe('STKANBAN-AC-04 요청 미연결 행 렌더 순서', () => {
  it('STKANBAN-AC-04 뒤섞인 미연결 running·done·failed → 마지막에 레인 → 완료 → 실패, 칸 안 시작 순, 행 머리 합성 키 없음', () => {
    const items = [
      lane('u-fail', undefined, { state: 'failed', startedAt: ago(90), endedAt: ago(80) }),
      lane('u-done', undefined, { state: 'done', startedAt: ago(70), endedAt: ago(60) }),
      lane('u-run2', undefined, { startedAt: ago(5) }),
      req(),
      lane('u-run1', undefined, { startedAt: ago(20) }),
      lane('r', R, { startedAt: ago(5) }),
    ];
    expect(stageOrder(items)).toEqual(['%' + R, 'r', 'u-run1', 'u-run2', 'u-done', 'u-fail']);
  });
});

describe('STFIX1-P3-2 시각 이상값 경과 0 클램프(UI_STATES §2-24-5)', () => {
  it('STFIX1-P3-2 ended_at < started_at → 범위 그대로 + 경과 「1분 미만」(음수 0)', () => {
    expect(laneMeta(lane('d', R, { state: 'done', startedAt: ago(10), endedAt: ago(30) }), now)).toBe('오후 2:50–2:30 · 1분 미만');
    expect(laneMeta(lane('f', R, { state: 'failed', startedAt: ago(5), endedAt: ago(65) }), now)).toBe('오후 2:55–1:55 · 1분 미만');
  });

  it('STFIX1-P3-2 미래 started_at(시계 < 시작) → 레인·요청 경과 「1분 미만」(음수 0)', () => {
    expect(laneMeta(lane('r', R, { state: 'running', startedAt: ago(-30) }), now)).toBe('오후 3:30 시작 · 1분 미만 경과');
    const own = groupStages([req({ startedAt: ago(-90) })]).requests[0]!;
    expect(requestMeta(own, now)).toBe('오후 4:30 접수 · 1분 미만 경과');
  });
});
