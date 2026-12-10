/**
 * docprev-rotate(UI_STATES §2-21 구간 전환 유지): 휴대폰 회전처럼 레이아웃 구간이 바뀌어 메시지 패널이 다시 마운트돼도
 * 열린 문서 미리보기는 같은 첨부로 유지되고(dialog 1→1), 닫으면 포커스가 BODY가 아니라 같은 첨부의 새 카드 버튼으로 간다.
 * 원격 삭제(G-61 1회 + 작성기)·항목 사라짐(낭독 0) 닫힘은 그대로. 실브라우저처럼 inert 조상 안 focus()를 무시하는 스텁을 쓴다.
 * 참고 출처: docprev-fit REPORT 확인 필요 1.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentView } from '../../../../../packages/shared/src/index.js';
import { App } from '../../../src/App.js';
import type { DataSource, Snapshot } from '../../../src/data/index.js';
import { ATTACHMENT_COPY, DOCUMENT_PREVIEW_COPY } from '../../../src/ui/copy.js';
import { T0, memory, seed } from '../../helpers/fixtures.js';
import { installViewport, resizeTo } from '../../helpers/viewport.js';
import { attachment } from './fixtures.js';

function inertBlocked(el: Element): boolean {
  for (let e: Element | null = el; e !== null; e = e.parentElement) if ((e as HTMLElement).inert === true || e.hasAttribute('inert')) return true;
  return false;
}
const realFocus = HTMLElement.prototype.focus;

beforeEach(() => {
  HTMLElement.prototype.focus = function focus(this: HTMLElement, options?: FocusOptions) {
    if (!inertBlocked(this)) realFocus.call(this, options);
  };
  // 응답이 오지 않는 fetch — 뷰어는 loading으로 열린 채 남는다.
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
});

afterEach(() => {
  HTMLElement.prototype.focus = realFocus;
  cleanup();
  vi.unstubAllGlobals();
});

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** 스냅숏을 바꿀 수 있는 셸(원격 삭제·항목 사라짐 흉내). */
function mountShell(width: number, doc: AttachmentView) {
  installViewport(width);
  const base = memory();
  let snap: Snapshot = seed({
    messages: [
      { id: 'm1', conversationId: 'c1', author: '홍길동', createdAt: T0, body: '보고서', replyCount: 0, attachments: [doc] },
      { id: 'm2', conversationId: 'c1', author: '김철수', createdAt: T0, body: '반갑습니다', replyCount: 0 },
    ],
  });
  const listeners = new Set<() => void>();
  const ds: DataSource = {
    ...base,
    getSnapshot: () => snap,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  render(<App dataSource={ds} />);
  const update = (next: (s: Snapshot) => Snapshot) =>
    act(() => {
      snap = next(snap);
      listeners.forEach((l) => l());
    });
  return { update };
}

/** 메시지 m1의 첨부 카드 미리보기 버튼(구간 전환 뒤에는 새로 마운트된 카드). */
function openButton(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[data-message-id="m1"] .doc-preview-open');
  if (el === null) throw new Error('미리보기 버튼 없음');
  return el;
}

async function openPreview() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'general' }));
  });
  const button = openButton();
  button.focus();
  act(() => {
    fireEvent.click(button);
  });
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
}

function rotate(width: number) {
  act(() => {
    resizeTo(width);
  });
}

function layout(): string | undefined {
  return document.querySelector<HTMLElement>('.app-shell')?.dataset.layout;
}

const pdf = () => attachment({ mime: 'application/pdf', filename: '보고서.pdf', has_macros: false, byte_size: 3_800 });

describe('레이아웃 구간 전환에도 문서 미리보기 유지(docprev-rotate)', () => {
  it('compact 390 → medium 844 → compact 390: dialog 1개·같은 첨부 유지, 닫으면 같은 첨부 카드 버튼으로 포커스', async () => {
    const doc = pdf();
    mountShell(390, doc);
    await openPreview();
    rotate(844);
    expect(layout()).toBe('medium');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: '보고서.pdf' })).toBeTruthy();
    rotate(390);
    expect(layout()).toBe('compact');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    act(() => {
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(openButton());
  });

  it('wide 1920 → compact 390: 유지, 닫기 버튼으로 닫아도 포커스는 BODY가 아니다', async () => {
    const doc = pdf();
    mountShell(1920, doc);
    await openPreview();
    rotate(390);
    expect(layout()).toBe('compact');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(openButton());
  });

  it('HTML 「원문」 선택은 구간 전환 뒤에도 유지된다', async () => {
    const doc = attachment({ mime: 'text/html', filename: 'page.html', has_macros: false, byte_size: 2_000 });
    mountShell(390, doc);
    await openPreview();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: DOCUMENT_PREVIEW_COPY.viewMode.source }));
    });
    rotate(844);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('button', { name: DOCUMENT_PREVIEW_COPY.viewMode.source }).getAttribute('aria-pressed')).toBe('true');
  });

  it('구간 전환 뒤 원격 삭제: 뷰어 닫힘 + 작성기 포커스 + G-61 1회', async () => {
    const doc = pdf();
    const { update } = mountShell(390, doc);
    await openPreview();
    rotate(844);
    update((s) => ({ ...s, messages: s.messages.map((m) => (m.id === 'm1' ? { ...m, deleted: true } : m)) }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-composer="main"] textarea'));
    const live = document.querySelector('div.visually-hidden[aria-live="polite"]');
    expect(live?.textContent).toBe(ATTACHMENT_COPY.expired);
  });

  it('메시지 항목째 사라지면(목록 재구성·대화 전환) 닫히고 낭독 0', async () => {
    const doc = pdf();
    const { update } = mountShell(844, doc);
    await openPreview();
    update((s) => ({ ...s, messages: s.messages.filter((m) => m.id !== 'm1') }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    const live = document.querySelector('div.visually-hidden[aria-live="polite"]');
    expect(live?.textContent).toBe('');
  });
});
