/** 진행 현황 행 「번호 칩」(UI_STATES §2-24-3 구성 6 번호 칩, TRD R3.43 `copy`). 참고 출처: 일반 관념(목록 행 식별자 복사 칩). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StatusBoardRow, StatusBoardScreen, type StatusBoardScreenProps } from '../../src/features/status-board/index.js';
import { toStatusBoardView, type StatusBoardItemView } from '../../src/data/status-boards.js';
import type { Space } from '../../src/data/index.js';
import { COPY_NOTE_MS } from '../../src/features/conversation/index.js';
import { MESSAGE_MENU_COPY, STATUS_BOARD_COPY } from '../../src/ui/copy.js';
import { CONV } from '../sync/fake-server.js';
import { loadRules, cascaded, rulesOf } from './css-cascade.js';
import { BOT_A, NOW, board, minutesAgo } from './fixtures.js';

const css = readFileSync(resolve(__dirname, '../../src/features/status-board/status-board.css'), 'utf8');
/** 선택자 목록에 selector가 든 모든 규칙 본문(@media 안 포함). */
function ruleBody(selector: string, source: string = css): string {
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const bodies = [...stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => (m[1] ?? '').split(',').some((s) => s.trim() === selector))
    .map((m) => m[2] ?? '');
  if (bodies.length === 0) throw new Error(`rule not found: ${selector}`);
  return bodies.join('\n');
}

const HREF = `/c/${CONV}`;
const ITEM: StatusBoardItemView = Object.freeze({ id: 'r1', state: 'running', group: '레인', label: 'stboard-spec 명세 작성', detail: 'Designer · tier M', startedAt: minutesAgo(12), copy: '%cd6a' });

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderRow(item: StatusBoardItemView = ITEM, href: string | null = HREF) {
  const onOpen = vi.fn();
  render(
    <ul>
      <StatusBoardRow botUserId={BOT_A} item={item} now={NOW.getTime()} href={href} onOpen={onOpen} />
    </ul>,
  );
  return { onOpen };
}
const chip = () => screen.getByRole('button', { name: STATUS_BOARD_COPY.copyLabel('%cd6a') });
const face = () => chip().querySelector('[data-face][data-active]')!;
const note = () => document.querySelector('.status-row [role="status"]')!;
const flushAsync = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

describe('번호 칩 표시', () => {
  it('SB-COPY-1 copy 있음 → 칩(보이는 글자 %cd6a, 접근 이름·title 「%cd6a 복사」, type=button), detail 줄 안·<a> 밖', () => {
    renderRow();
    const c = chip();
    expect(face().textContent).toBe('%cd6a');
    expect(c.getAttribute('title')).toBe('%cd6a 복사');
    expect(c.getAttribute('type')).toBe('button');
    expect(c.closest('a')).toBeNull();
    expect(c.closest('.status-row-sub')).not.toBeNull();
    expect(c.closest('.status-row-detail')).toBeNull();
  });

  it('SB-COPY-2 copy 없음 → 칩 0·낭독 영역 0', () => {
    renderRow({ id: ITEM.id, state: ITEM.state, group: ITEM.group, label: ITEM.label, detail: ITEM.detail ?? '' });
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.querySelector('.status-row-copy')).toBeNull();
    expect(document.querySelector('[role="status"]')).toBeNull();
  });

  it('SB-COPY-3 detail 없는 항목·실패 행·비링크 행도 label 아래 한 줄에 칩만', () => {
    renderRow({ id: ITEM.id, state: 'failed', group: ITEM.group, label: ITEM.label, copy: '%cd6a' }, null);
    const c = chip();
    expect(c.closest('.status-row-sub')).not.toBeNull();
    expect(document.querySelector('.status-row-detail')).toBeNull();
    expect(document.querySelector('a')).toBeNull();
  });
});

describe('번호 칩 동작', () => {
  it('SB-COPY-4 칩 클릭 → writeClipboard(%cd6a) · onOpen 미호출, 수정키·가운데 클릭 → onOpen 0·기본 이동 유지, 일반 클릭 → onOpen', async () => {
    const { onOpen } = renderRow();
    fireEvent.click(chip());
    await flushAsync();
    expect(writeText).toHaveBeenCalledWith('%cd6a');
    expect(onOpen).not.toHaveBeenCalled();
    const link = screen.getByRole('link');
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      expect(fireEvent.click(link, init)).toBe(true); // 기본 이동(새 탭 등) 유지 — preventDefault 0
      expect(onOpen).not.toHaveBeenCalled();
    }
    expect(fireEvent.click(link)).toBe(false);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(HREF, { botUserId: BOT_A, itemId: 'r1' });
  });

  it('SB-COPY-5 성공 → 칩 「복사됨」·role=status 「복사됨」, 접근 이름 고정·포커스 칩 유지, COPY_NOTE_MS 뒤 원복', async () => {
    renderRow();
    expect(note().textContent).toBe('');
    chip().focus();
    fireEvent.click(chip());
    await flushAsync();
    expect(face().textContent).toBe(STATUS_BOARD_COPY.copied);
    expect(note().textContent).toBe(STATUS_BOARD_COPY.copied);
    expect(chip().getAttribute('aria-label')).toBe('%cd6a 복사');
    expect(document.activeElement).toBe(chip());
    act(() => void vi.advanceTimersByTime(COPY_NOTE_MS - 1));
    expect(face().textContent).toBe(STATUS_BOARD_COPY.copied);
    act(() => void vi.advanceTimersByTime(1));
    expect(face().textContent).toBe('%cd6a');
    expect(note().textContent).toBe('');
  });

  it('SB-COPY-6 거부 → 칩 「실패」·낭독 MESSAGE_MENU_COPY.copyFailed', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'));
    renderRow();
    fireEvent.click(chip());
    await flushAsync();
    expect(face().textContent).toBe(STATUS_BOARD_COPY.copyFailedShort);
    expect(note().textContent).toBe(MESSAGE_MENU_COPY.copyFailed);
    expect(chip().getAttribute('data-state')).toBe('failed');
  });

  it('SB-COPY-7 칩 폭 유지: 세 글자(번호·복사됨·실패)를 늘 같은 칸에 겹쳐 두고 보이는 것만 바꾼다(폭 = 가장 긴 글자)', async () => {
    renderRow();
    const faces = () => [...chip().querySelectorAll('[data-face]')].map((f) => [f.getAttribute('data-face'), f.textContent, f.hasAttribute('data-active')]);
    expect(faces()).toEqual([['idle', '%cd6a', true], ['copied', STATUS_BOARD_COPY.copied, false], ['failed', STATUS_BOARD_COPY.copyFailedShort, false]]);
    fireEvent.click(chip());
    await flushAsync();
    expect(faces()).toEqual([['idle', '%cd6a', false], ['copied', STATUS_BOARD_COPY.copied, true], ['failed', STATUS_BOARD_COPY.copyFailedShort, false]]);
    expect(ruleBody('.status-row-copy')).toMatch(/display: inline-grid/);
    expect(ruleBody('.status-row-copy-face')).toMatch(/grid-area: 1 \/ 1/);
    expect(ruleBody('.status-row-copy-face')).toMatch(/visibility: hidden/);
    expect(ruleBody('.status-row-copy-face[data-active]')).toMatch(/visibility: visible/);
  });

  it('SB-COPY-8 언마운트 시 타이머 정리(남은 타이머 0)', async () => {
    const view = render(
      <ul>
        <StatusBoardRow botUserId={BOT_A} item={ITEM} now={NOW.getTime()} href={HREF} onOpen={vi.fn()} />
      </ul>,
    );
    fireEvent.click(chip());
    await flushAsync();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('번호 칩 응답 경합(REVIEW 3.13)', () => {
  const deferred = () => {
    let reject: (e: Error) => void = () => undefined;
    let resolve: () => void = () => undefined;
    const promise = new Promise<undefined>((res, rej) => {
      resolve = () => res(undefined);
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  it('SB-COPY-18 앞 쓰기가 늦게 실패·뒤 쓰기가 먼저 성공 → 「복사됨」 유지(늦은 실패가 덮지 않음)', async () => {
    const first = deferred();
    writeText.mockImplementationOnce(() => first.promise).mockImplementationOnce(async () => undefined);
    renderRow();
    fireEvent.click(chip());
    fireEvent.click(chip());
    await flushAsync();
    expect(face().textContent).toBe(STATUS_BOARD_COPY.copied);
    first.reject(new Error('denied'));
    await flushAsync();
    expect(face().textContent).toBe(STATUS_BOARD_COPY.copied);
    expect(note().textContent).toBe(STATUS_BOARD_COPY.copied);
    expect(chip().getAttribute('data-state')).toBe('copied');
  });

  it('SB-COPY-19 code 변경 → 「복사됨」 잔상 원복, 변경 전 진행 중 응답은 무시', async () => {
    const view = render(
      <ul>
        <StatusBoardRow botUserId={BOT_A} item={ITEM} now={NOW.getTime()} href={HREF} onOpen={vi.fn()} />
      </ul>,
    );
    fireEvent.click(chip());
    await flushAsync();
    expect(face().textContent).toBe(STATUS_BOARD_COPY.copied);
    const next = { ...ITEM, copy: '%ef12' };
    view.rerender(
      <ul>
        <StatusBoardRow botUserId={BOT_A} item={next} now={NOW.getTime()} href={HREF} onOpen={vi.fn()} />
      </ul>,
    );
    const chip2 = () => screen.getByRole('button', { name: STATUS_BOARD_COPY.copyLabel('%ef12') });
    const face2 = () => chip2().querySelector('[data-face][data-active]')!;
    expect(face2().textContent).toBe('%ef12');
    expect(note().textContent).toBe('');
    const pending = deferred();
    writeText.mockImplementationOnce(() => pending.promise);
    fireEvent.click(chip2());
    view.rerender(
      <ul>
        <StatusBoardRow botUserId={BOT_A} item={ITEM} now={NOW.getTime()} href={HREF} onOpen={vi.fn()} />
      </ul>,
    );
    pending.resolve();
    await flushAsync();
    expect(face().textContent).toBe('%cd6a');
    expect(note().textContent).toBe('');
    expect(chip().getAttribute('data-state')).toBe('idle');
  });
});

describe('링크 접근 이름·구조', () => {
  it('SB-COPY-9 링크 이름 = 상태 이름 + label(칩 글자 0), aria-describedby = detail·시각(칩 0)', async () => {
    renderRow();
    const link = screen.getByRole('link');
    expect(link.textContent).toBe(`${STATUS_BOARD_COPY.state.running}${STATUS_BOARD_COPY.stateSeparator}${ITEM.label}`);
    expect(link.textContent).not.toContain('%cd6a');
    const ids = link.getAttribute('aria-describedby')!.split(' ');
    expect(ids.map((id) => document.getElementById(id)!.textContent)).toEqual([ITEM.detail, '12분 경과']);
    ids.forEach((id) => expect(document.getElementById(id)!.contains(chip())).toBe(false));
    // jsdom 이름 계산은 인라인 자식 끝 공백을 다듬는다(브라우저는 「진행 중: 」 공백 유지) — 공백 유무만 허용하고 나머지는 정확히.
    const sep = STATUS_BOARD_COPY.stateSeparator.trim();
    expect(screen.getByRole('link', { name: (n) => n.replace(`${sep} `, sep) === `${STATUS_BOARD_COPY.state.running}${sep}${ITEM.label}` })).toBe(link);
  });

  it('SB-COPY-10 detail·시각 없는 링크 행 → aria-describedby 없음', () => {
    renderRow({ id: 'x', state: 'queued', group: 'g', label: 'x' });
    expect(screen.getByRole('link').hasAttribute('aria-describedby')).toBe(false);
  });
});

describe('CSS 계약(앱 CSS 전체 캐스케이드 승자 — css-cascade.ts)', () => {
  /** 실제 행 DOM(링크 행, 칩 있음) — compact면 [data-layout='compact'] 조상 아래. */
  const mountRow = (compact = false, href: string | null = HREF) => {
    render(
      <div {...(compact ? { 'data-layout': 'compact' } : {})}>
        <ul className="status-list">
          <StatusBoardRow botUserId={BOT_A} item={ITEM} now={NOW.getTime()} href={href} onOpen={vi.fn()} />
        </ul>
      </div>,
    );
    const q = (sel: string) => document.querySelector(sel)!;
    return { row: q('.status-row'), body: q('.status-row-body'), link: q('.status-row-link'), detail: q('.status-row-detail'), sub: q('.status-row-sub'), copy: q('.status-row-copy') };
  };
  const rules = loadRules();
  const fine = { media: (m: string) => !/pointer: coarse/u.test(m) };
  const coarse = { media: (m: string) => /pointer: coarse/u.test(m) || !/pointer: fine/u.test(m) };

  it('SB-COPY-11 a::after inset 0 행 덮기, 칩 relative + z-index 1(::after 위), 칩 flex:none·detail min-width 0 말줄임(최소 폭 flex-basis는 SB-COPY-17) — 캐스케이드 승자', () => {
    const { row, link, copy, detail, sub } = mountRow();
    expect(cascaded(row, rules, 'position', fine)).toBe('relative');
    expect(cascaded(link, rules, 'position', { ...fine, pseudo: '::after' })).toBe('absolute');
    expect(cascaded(link, rules, 'inset', { ...fine, pseudo: '::after' })).toBe('0');
    expect(cascaded(copy, rules, 'position', fine)).toBe('relative');
    expect(cascaded(copy, rules, 'z-index', fine)).toBe('1');
    expect(cascaded(copy, rules, 'z-index', coarse)).toBe('1');
    expect(cascaded(copy, rules, 'flex', fine)).toBe('none');
    expect(cascaded(detail, rules, 'min-width', fine)).toBe('0');
    expect(cascaded(sub, rules, 'overflow', fine)).toBeUndefined();
    const refresh = readFileSync(resolve(__dirname, '../../src/features/layout/refresh.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const redeclared = [...refresh.matchAll(/([^{}]+)\{/g)].filter((m) => (m[1] ?? '').split(',').some((s) => s.trim() === '.status-row'));
    expect(redeclared).toHaveLength(0);
  });

  it('SB-COPY-17 좁은 행: .status-row-sub flex-wrap: wrap, detail flex-basis 0 아님(최소 폭 미만이면 칩이 다음 줄)', () => {
    const { detail, sub, copy } = mountRow();
    expect(cascaded(sub, rules, 'flex-wrap', fine)).toBe('wrap');
    expect(cascaded(sub, rules, 'white-space', fine)).not.toBe('nowrap');
    expect(['normal', undefined]).toContain(cascaded(sub, rules, 'white-space', fine));
    expect(cascaded(detail, rules, 'flex', fine)).toBe('1 1 10em');
    expect(cascaded(detail, rules, 'max-inline-size', fine)).toBe('fit-content');
    expect(cascaded(detail, rules, 'min-width', fine)).toBe('0');
    expect(cascaded(copy, rules, 'flex', fine)).toBe('none');
  });

  it('SB-COPY-12 히트 영역 ::after(padding box 18px 기준) 세로 24(정밀)·32(compact·coarse), 칩 최소 폭 24, 음수 margin으로 detail 줄 높이 유지 — 캐스케이드 승자', () => {
    const { copy } = mountRow();
    expect(cascaded(copy, rules, 'min-block-size', fine)).toBe('18px');
    expect(cascaded(copy, rules, 'margin', fine)).toBe('-1.5px 0');
    expect(cascaded(copy, rules, 'min-inline-size', fine)).toBe('24px');
    expect(cascaded(copy, rules, 'inset', { ...fine, pseudo: '::after' })).toBe('-3px 0');
    expect(cascaded(copy, rules, 'inset', { ...coarse, pseudo: '::after' })).toBe('-7px 0');
    cleanup();
    const compact = mountRow(true);
    expect(cascaded(compact.copy, rules, 'inset', { ...fine, pseudo: '::after' })).toBe('-7px 0');
  });

  it('SB-COPY-13 대비: 테두리 없음·면 --bg-elevated, hover --bg-hover-strong, 복사됨 면 --bg-app + --success-text, 실패 면 --bg-elevated + --danger-text(hover 중에도) — 캐스케이드 승자', () => {
    const { copy } = mountRow();
    const at = (prop: string, hovered = false) => [fine, coarse].map((m) => cascaded(copy, rules, prop, { ...m, hover: hovered ? [copy] : [] }));
    expect(at('background')).toEqual(['var(--bg-elevated)', 'var(--bg-elevated)']);
    expect(at('border')).toEqual(['0', '0']);
    expect(at('border-color', true)).toEqual([undefined, undefined]);
    expect(at('border', true)).toEqual(['0', '0']);
    expect(at('color')).toEqual(['var(--text)', 'var(--text)']);
    expect(at('background', true)).toEqual(['var(--bg-hover-strong)', 'var(--bg-hover-strong)']);
    copy.setAttribute('data-state', 'copied');
    expect(at('background', true)).toEqual(['var(--bg-app)', 'var(--bg-app)']);
    expect(at('color', true)).toEqual(['var(--success-text)', 'var(--success-text)']);
    copy.setAttribute('data-state', 'failed');
    expect(at('background', true)).toEqual(['var(--bg-elevated)', 'var(--bg-elevated)']);
    expect(at('color', true)).toEqual(['var(--danger-text)', 'var(--danger-text)']);
  });

  it('SB-COPY-25 칩 세로 중심 = detail 첫 줄 중심: detail line-height 고정 15px(레이어 14px, 이모지가 첫 줄을 키우지 못함), .status-row-sub align-items flex-start, 칩 margin-block 음수 대칭 — 캐스케이드 승자', () => {
    const { detail, sub, copy } = mountRow();
    for (const m of [fine, coarse]) {
      expect(cascaded(detail, rules, 'line-height', m)).toBe('15px');
      expect(cascaded(sub, rules, 'align-items', m)).toBe('flex-start');
      expect(cascaded(copy, rules, 'margin', m)).toBe('-1.5px 0');
    }
    cleanup();
    render(
      <section className="status-layer">
        <ul className="status-list">
          <StatusBoardRow botUserId={BOT_A} item={ITEM} now={NOW.getTime()} href={HREF} onOpen={vi.fn()} />
        </ul>
      </section>,
    );
    const layerDetail = document.querySelector('.status-row-detail')!;
    const layerCopy = document.querySelector('.status-row-copy')!;
    expect(cascaded(layerDetail, rules, 'line-height', fine)).toBe('14px');
    expect(cascaded(layerCopy, rules, 'margin-block', fine)).toBe('-2px');
  });

  it('SB-COPY-24 칩 hover 중에도 행 hover 면 --bg-hover 유지(칩 면은 칩 hover 토큰), 아무것도 hover 아니면 행 면 없음', () => {
    const { body, link, copy } = mountRow();
    expect(cascaded(body, rules, 'background', fine)).toBeUndefined();
    expect(cascaded(body, rules, 'background', { ...fine, hover: [link] })).toBe('var(--bg-hover)');
    expect(cascaded(body, rules, 'background', { ...fine, hover: [copy] })).toBe('var(--bg-hover)');
    expect(cascaded(copy, rules, 'background', { ...fine, hover: [copy] })).toBe('var(--bg-hover-strong)');
  });

  it('SB-COPY-24b 비링크 행(href null)은 칩 hover에도 행 body 배경 없음(UI_STATES §2-24-3 「hover 없음」)', () => {
    const { body, copy } = mountRow(false, null);
    expect(cascaded(body, rules, 'background', fine)).toBeUndefined();
    expect(cascaded(body, rules, 'background', { ...fine, hover: [copy] })).toBeUndefined();
    expect(cascaded(copy, rules, 'background', { ...fine, hover: [copy] })).toBe('var(--bg-hover-strong)');
  });

  it('계산기 자체 점검: @media 조건·의사 요소·hover 표식', () => {
    const { copy } = mountRow();
    const r = rulesOf(['.status-row-copy::after { inset: 1px; } @media (pointer: coarse) { .status-row-copy::after { inset: 2px; } } .status-row-copy:hover { color: red; }']);
    expect(cascaded(copy, r, 'inset', { ...fine, pseudo: '::after' })).toBe('1px');
    expect(cascaded(copy, r, 'inset', { ...coarse, pseudo: '::after' })).toBe('2px');
    expect(cascaded(copy, r, 'inset')).toBeUndefined();
    expect(cascaded(copy, r, 'color')).toBeUndefined();
    expect(cascaded(copy, r, 'color', { hover: [copy] })).toBe('red');
    expect(copy.hasAttribute('data-cascade-hover')).toBe(false);
    expect(rulesOf(['.a:has(.b:hover, .c:hover), .d { color: red; }'])[0]?.selectors).toEqual(['.a:has(.b:hover, .c:hover)', '.d']);
  });
});

describe('데이터 매핑', () => {
  it('SB-COPY-15 toStatusBoardView: wire copy → 화면 copy, 없으면 키 없음', () => {
    const v = toStatusBoardView(board({ items: [{ id: 'a', state: 'running', group: 'g', label: 'a', copy: '%cd6a' }, { id: 'b', state: 'running', group: 'g', label: 'b' }] }));
    expect(v.items[0]!.copy).toBe('%cd6a');
    expect('copy' in v.items[1]!).toBe(false);
  });
});

describe('포커스 복원', () => {
  it('SB-COPY-14 칩에 포커스 중 항목이 다른 group으로 옮겨 행이 다시 만들어져도 포커스가 body로 빠지지 않고 그 항목 링크로', () => {
    const SPACES: readonly Space[] = [{ id: CONV, kind: 'channel', name: '일반', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 }];
    const item = { id: 'm', state: 'running' as const, group: '레인', label: '항목 m', copy: '#95d2', link: { conversation_id: CONV } };
    const props: StatusBoardScreenProps = { view: { boards: [toStatusBoardView(board({ items: [item] }))], error: null }, refresh: vi.fn(async () => undefined), spaces: SPACES, onOpen: vi.fn() };
    const view = render(<StatusBoardScreen {...props} />);
    const c = screen.getByRole('button', { name: STATUS_BOARD_COPY.copyLabel('#95d2') });
    act(() => c.focus());
    expect(document.activeElement).toBe(c);
    const moved = toStatusBoardView(board({ revision: 2, items: [{ ...item, state: 'done', group: '최근 종결' }] }));
    view.rerender(<StatusBoardScreen {...props} view={{ boards: [moved], error: null }} />);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(document.querySelector('[data-status-item="m"] .status-row-link'));
  });

  const SPACES2: readonly Space[] = [{ id: CONV, kind: 'channel', name: '일반', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 }];
  const linked = (id: string, extra: object = {}) => ({ id, state: 'running' as const, group: '레인', label: `항목 ${id}`, link: { conversation_id: CONV }, ...extra });
  const plain = (id: string, extra: object = {}) => ({ id, state: 'running' as const, group: '레인', label: `항목 ${id}`, copy: `#${id}`, ...extra });
  const screenWith = (items: readonly object[]) => {
    const props: StatusBoardScreenProps = { view: { boards: [toStatusBoardView(board({ items: items as never }))], error: null }, refresh: vi.fn(async () => undefined), spaces: SPACES2, onOpen: vi.fn() };
    const view = render(<StatusBoardScreen {...props} />);
    let revision = 1;
    const push = (next: readonly object[]) => {
      revision += 1;
      view.rerender(<StatusBoardScreen {...props} view={{ boards: [toStatusBoardView(board({ revision, items: next as never }))], error: null }} />);
    };
    return { push };
  };
  const copyChip = (id: string) => document.querySelector<HTMLElement>(`[data-status-item="${id}"] .status-row-copy`);
  const rowLink = (id: string) => document.querySelector<HTMLElement>(`[data-status-item="${id}"] .status-row-link`);

  it('SB-COPY-20 비링크 행 칩에 포커스 중 그 항목이 다른 group으로 옮겨 재마운트 → 같은 항목 칩(STF3)', () => {
    const { push } = screenWith([linked('r1'), plain('r2'), linked('r3')]);
    act(() => copyChip('r2')!.focus());
    expect(document.activeElement).toBe(copyChip('r2'));
    push([linked('r1'), plain('r2', { group: '대기' }), linked('r3')]);
    expect(document.activeElement).toBe(copyChip('r2'));
  });

  it('SB-COPY-21 비링크 칩 행 삭제 → 다음 포커스 가능 행(비링크 칩 행 포함) → 이전 → h2', () => {
    const { push } = screenWith([linked('r1'), plain('r2'), plain('r3'), linked('r4')]);
    act(() => copyChip('r2')!.focus());
    push([linked('r1'), plain('r3'), linked('r4')]);
    expect(document.activeElement).toBe(copyChip('r3'));
    push([linked('r1'), linked('r4')]);
    expect(document.activeElement).toBe(rowLink('r4'));
    push([linked('r1')]);
    expect(document.activeElement).toBe(rowLink('r1'));
    push([plain('x', { copy: undefined })]);
    expect(document.activeElement).toBe(document.querySelector('[data-status-board] h2'));
  });
});
