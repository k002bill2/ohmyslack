/**
 * QA12 확인 필요 1: 높이 0 스켈레톤 → 실제 내용 모양(UI_STATES §2-1 CMP-17 「텍스트 줄 3개」, §2-18-5 「그룹 자리」).
 * 각 화면 로딩 상태: 보이는 크기 클래스(줄/행)가 붙은 `.skeleton` 항목, 항목은 aria-hidden, 감싼 컨테이너는 aria-busy. 참고 출처: 일반 관념.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemberAdmin } from '../../src/features/members';
import { InviteDialog } from '../../src/features/members/InviteDialog.js';
import { SessionList } from '../../src/features/sessions';
import { Sidebar } from '../../src/features/sidebar';
import { ChannelBrowser, DmStarter } from '../../src/features/spaces';
import { createUnreadLoader, UnreadsScreen } from '../../src/features/unreads/index.js';
import { SESSION_LIST_COPY } from '../../src/ui/copy.js';

afterEach(cleanup);

const never = (): Promise<never> => new Promise(() => undefined);

/** 로딩 자리 모양: kind 클래스 항목 n개, 전부 aria-hidden, 각각 aria-busy 컨테이너 안. */
function expectShape(root: ParentNode, kind: 'skeleton-line' | 'skeleton-row', n: number): void {
  const items = [...root.querySelectorAll(`.skeleton.${kind}`)];
  expect(items).toHaveLength(n);
  for (const el of items) {
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.closest('[aria-busy="true"]')).not.toBeNull();
  }
}

describe('스켈레톤 모양(CMP-17)', () => {
  it('사이드바 목록 로딩: 대화 행 3개', () => {
    const { container } = render(<Sidebar spaces={[]} selectedId={null} collapsed={false} onSelect={vi.fn()} listState="loading" />);
    expectShape(container, 'skeleton-row', 3);
  });

  // QA14 P1·P3: 추정 여백·44px 대신 실제 행과 같은 컨테이너·클래스 구조(.space-sections > ul.space-list > .space-item) — 위치·폭·높이 규칙을 공유.
  it('사이드바 목록 로딩: 행은 실제 대화 행과 같은 목록 구조·클래스', () => {
    const { container } = render(<Sidebar spaces={[]} selectedId={null} collapsed={false} onSelect={vi.fn()} listState="loading" />);
    const rows = container.querySelectorAll('.sidebar > .space-sections > ul.space-list > li.skeleton-row.space-item');
    expect(rows).toHaveLength(3);
  });

  it('멤버 관리 로딩: 행 3개', () => {
    const { container } = render(<MemberAdmin account={{ id: 'u1', role: 'owner' }} load={never} createInvite={vi.fn()} deactivate={vi.fn()} origin="https://h.test" />);
    expectShape(container, 'skeleton-row', 3);
  });

  // QA14 P3: 멤버 관리·로그인한 기기 행 높이 = .member-row 규칙(73px)과 공유.
  it('멤버 관리·로그인한 기기 로딩: 행은 ul.member-list 안 li.member-row', () => {
    const { container } = render(<MemberAdmin account={{ id: 'u1', role: 'owner' }} load={never} createInvite={vi.fn()} deactivate={vi.fn()} origin="https://h.test" />);
    expect(container.querySelectorAll('ul.member-list > li.skeleton-row.member-row')).toHaveLength(3);
    cleanup();
    render(<SessionList load={never} revoke={vi.fn()} logoutThisDevice={vi.fn()} />);
    const list = screen.getByRole('list', { name: SESSION_LIST_COPY.title });
    expect(list.querySelectorAll(':scope > li.skeleton-row.member-row')).toHaveLength(3);
  });

  it('멤버 관리 부팅 중(account 없음): 행 3개', () => {
    const { container } = render(<MemberAdmin account={undefined} load={never} createInvite={vi.fn()} deactivate={vi.fn()} origin="https://h.test" />);
    expectShape(container, 'skeleton-row', 3);
  });

  it('로그인한 기기 로딩: 이름 있는 목록 aria-busy + 행 3개(li, aria-hidden)', () => {
    render(<SessionList load={never} revoke={vi.fn()} logoutThisDevice={vi.fn()} />);
    const list = screen.getByRole('list', { name: SESSION_LIST_COPY.title });
    expect(list.getAttribute('aria-busy')).toBe('true');
    expectShape(list, 'skeleton-row', 3);
    expect(list.querySelectorAll('li.skeleton-row')).toHaveLength(3);
  });

  it('초대 링크 대화상자 로딩: 줄 3개', () => {
    render(<InviteDialog view={{ kind: 'loading' }} onRetry={vi.fn()} onClose={vi.fn()} />);
    expectShape(screen.getByRole('dialog'), 'skeleton-line', 3);
  });

  it('채널 찾기 로딩: 줄 3개', () => {
    const { container } = render(<ChannelBrowser load={never} join={vi.fn()} onJoined={vi.fn()} />);
    expectShape(container, 'skeleton-line', 3);
  });

  it('DM 시작 로딩: 줄 3개', () => {
    const { container } = render(<DmStarter labelledBy="t" selfId="u1" load={never} start={vi.fn()} onStarted={vi.fn()} />);
    expectShape(container, 'skeleton-line', 3);
  });

  it('「새 글」 첫 로드: 그룹 머리 줄 1개 + 항목 행 2개(저장 목록 항목 높이)', () => {
    const { container } = render(
      <UnreadsScreen
        spaces={[]}
        listState="loading"
        connection="connected"
        loader={createUnreadLoader(vi.fn(never))}
        markRead={vi.fn()}
        announce={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    expectShape(container, 'skeleton-line', 1);
    expectShape(container, 'skeleton-row', 2);
    expect(container.querySelectorAll('.skeleton-row.saved-skeleton')).toHaveLength(2);
  });
});
