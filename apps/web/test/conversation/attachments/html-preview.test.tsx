/**
 * FR-OPS-10 S4 웹 HTML 미리보기(ADR-005 §7 D1 개정, UI_STATES §2-21-2 HTML 행, COPY_GAPS G-196): 기본 = 「미리보기」(서버 격리 PNG 페이지 — 브라우저는 HTML을
 * 해석하지 않음), 「원문」 = S1 텍스트 뷰어 그대로(Range 1 MiB·textContent). 전환은 머리 아래 두 버튼(`role="group"`·`aria-pressed`), 본문 영역은 같은 요소.
 * 참고 출처: 일반 관념(파일 미리보기 뷰어·보기 전환 버튼).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PREVIEW_CONVERTED_MIMES, PREVIEW_TEXT_MAX_BYTES, type AttachmentView } from '../../../../../packages/shared/src/index.js';
import { DocumentAttachment } from '../../../src/features/conversation/attachments/DocumentAttachment.js';
import { previewKindOf } from '../../../src/features/conversation/attachments/preview-load.js';
import { DOCUMENT_PREVIEW_COPY } from '../../../src/ui/copy.js';
import { attachment } from './fixtures.js';

class NoopIO {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

type Call = { readonly url: string; readonly init: RequestInit | undefined };
let calls: Call[] = [];
let previewReplies: Array<Promise<Response> | (() => Response)> = [];
let sourceBody = '';

const readyJson = (count: number) =>
  new Response(JSON.stringify({ status: 'ready', page_count: count, truncated: false, pages: Array.from({ length: count }, (_, i) => ({ page_no: i + 1, width: 1131, height: 1600 })) }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

beforeEach(() => {
  calls = [];
  previewReplies = [];
  sourceBody = '';
  vi.stubGlobal('IntersectionObserver', NoopIO);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/preview')) {
        const next = previewReplies.shift();
        if (next === undefined) throw new Error(`응답 없음: ${url}`);
        return typeof next === 'function' ? next() : next;
      }
      return new Response(sourceBody, { status: 206 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function html(over: Partial<AttachmentView> = {}): AttachmentView {
  return attachment({ mime: 'text/html', filename: 'page.html', has_macros: false, byte_size: 120, ...over });
}

async function open(view: AttachmentView) {
  render(<DocumentAttachment attachment={view} />);
  const button = screen.getAllByRole('button').find((b) => b.getAttribute('aria-label')?.startsWith(`${view.filename ?? ''} 미리보기`));
  if (button === undefined) throw new Error('미리보기 버튼 없음');
  await act(async () => {
    fireEvent.click(button);
  });
}

const dialog = () => screen.getByRole('dialog');
const region = () => dialog().querySelector('.doc-preview-body') as HTMLElement;
const state = () => dialog().querySelector('.doc-preview')?.getAttribute('data-state');
const group = () => within(dialog()).getByRole('group', { name: DOCUMENT_PREVIEW_COPY.viewMode.group });
const modeButton = (mode: 'render' | 'source') => within(group()).getByRole('button', { name: DOCUMENT_PREVIEW_COPY.viewMode[mode] });
const pressed = () => within(group()).getAllByRole('button').map((b) => `${b.textContent}:${b.getAttribute('aria-pressed')}`);
const previewCalls = () => calls.filter((c) => c.url.endsWith('/preview')).length;
const sourceCalls = () => calls.filter((c) => !c.url.endsWith('/preview')).length;

describe('FR-OPS-10 HTML 미리보기(S4 — 격리 PNG 렌더 + 원문 전환)', () => {
  it('웹 진입 판정: text/html은 html 보기(렌더·원문 전환), 서버 변환 목록(shared PREVIEW_CONVERTED_MIMES)은 모두 pages 또는 html', () => {
    expect(previewKindOf('text/html')).toBe('html');
    for (const mime of PREVIEW_CONVERTED_MIMES) expect(['pages', 'html'], mime).toContain(previewKindOf(mime));
    expect(previewKindOf('text/plain')).toBe('text');
    expect(previewKindOf('text/csv')).toBe('csv');
  });

  it('FR-OPS-10 HTML 카드는 기본 「미리보기」 — /preview 페이지 이미지만 받고(원문 바이트 요청 0·iframe 0), 「원문」을 누르면 Range 1건으로 태그 문자열을 pre에 표시한다', async () => {
    const source = '<!doctype html><link rel="preconnect" href="https://probe.example"><a href="https://probe.example/x">링크</a><iframe src="https://probe.example/f"></iframe>';
    sourceBody = source;
    previewReplies = [() => readyJson(2)];
    const view = html({ byte_size: source.length });
    await open(view);
    await waitFor(() => expect(state()).toBe('ready'));
    expect(pressed()).toEqual([`${DOCUMENT_PREVIEW_COPY.viewMode.render}:true`, `${DOCUMENT_PREVIEW_COPY.viewMode.source}:false`]);
    expect(region().querySelectorAll('.doc-preview-page')).toHaveLength(2);
    expect(dialog().querySelector('iframe')).toBeNull();
    expect(sourceCalls()).toBe(0);
    // 원문으로: 같은 본문 영역, 누른 버튼에 포커스 유지, Range 1건.
    const body = region();
    modeButton('source').focus();
    await act(async () => {
      fireEvent.click(modeButton('source'));
    });
    await waitFor(() => expect(region().querySelector('pre.doc-preview-text')?.textContent).toBe(source));
    expect(region()).toBe(body);
    expect(document.activeElement).toBe(modeButton('source'));
    expect(pressed()).toEqual([`${DOCUMENT_PREVIEW_COPY.viewMode.render}:false`, `${DOCUMENT_PREVIEW_COPY.viewMode.source}:true`]);
    expect(region().querySelector('a, link, iframe')).toBeNull();
    expect(sourceCalls()).toBe(1);
    const range = calls.find((c) => !c.url.endsWith('/preview'));
    expect(range?.url).toBe(`/api/attachments/${view.id}`);
    expect(new Headers(range?.init?.headers).get('range')).toBe(`bytes=0-${PREVIEW_TEXT_MAX_BYTES - 1}`);
    // 다시 미리보기로: /preview 재조회, 원문 요청 추가 0. 이미 눌린 버튼을 다시 눌러도 요청 0.
    previewReplies.push(() => readyJson(2));
    await act(async () => {
      fireEvent.click(modeButton('render'));
    });
    await waitFor(() => expect(region().querySelectorAll('.doc-preview-page')).toHaveLength(2));
    const before = calls.length;
    await act(async () => {
      fireEvent.click(modeButton('render'));
    });
    expect(calls.length).toBe(before);
    expect(previewCalls()).toBe(2);
    expect(sourceCalls()).toBe(1);
  });

  it('REVIEW 3.13 「미리보기」 응답을 기다리는 중 「원문」으로 바꾸면 늦게 온 /preview 응답은 원문 화면을 덮지 않는다', async () => {
    sourceBody = '<p>원문</p>';
    let release!: (r: Response) => void;
    previewReplies = [new Promise<Response>((r) => (release = r))];
    await open(html());
    await act(async () => {
      fireEvent.click(modeButton('source'));
    });
    await waitFor(() => expect(region().querySelector('pre.doc-preview-text')?.textContent).toBe('<p>원문</p>'));
    await act(async () => {
      release(readyJson(3));
    });
    expect(region().querySelector('pre.doc-preview-text')?.textContent).toBe('<p>원문</p>');
    expect(region().querySelectorAll('.doc-preview-page')).toHaveLength(0);
  });

  it('원문 보기는 S1 규칙 그대로 — 1MiB를 넘으면 「일부만 표시」(G-184)', async () => {
    sourceBody = '<p>x</p>';
    previewReplies = [() => readyJson(1)];
    await open(html({ filename: 'big.htm', byte_size: PREVIEW_TEXT_MAX_BYTES + 1 }));
    await act(async () => {
      fireEvent.click(modeButton('source'));
    });
    await waitFor(() => expect(state()).toBe('partial'));
    expect(within(region()).getByRole('note').textContent).toBe(DOCUMENT_PREVIEW_COPY.truncatedText);
  });

  it('만료(/preview 404)면 원문도 받을 수 없어 보기 전환을 숨긴다', async () => {
    previewReplies = [() => new Response(null, { status: 404 })];
    await open(html());
    await waitFor(() => expect(state()).toBe('expired'));
    expect(within(dialog()).queryByRole('group')).toBeNull();
  });

  it('HTML이 아닌 형식(PDF·텍스트)에는 보기 전환이 없다', async () => {
    previewReplies = [() => readyJson(1)];
    await open(attachment({ mime: 'application/pdf', filename: 'a.pdf', has_macros: false, byte_size: 100 }));
    await waitFor(() => expect(state()).toBe('ready'));
    expect(within(dialog()).queryByRole('group')).toBeNull();
  });
});

describe('G-195 변환 차이 안내(뷰어 머리 아래 보조 줄, Office 승인 2026-12-10 · HWP·HTML 변형 승인 필요)', () => {
  const note = () => dialog().querySelector('.doc-preview-conv-note')?.textContent ?? null;
  it.each([
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '보고.docx', 'office'],
    ['application/vnd.ms-excel', '표.xls', 'office'],
    ['application/x-hwp', '공문.hwp', 'hwp'],
    ['application/hwp+zip', '공문.hwpx', 'hwp'],
    ['text/html', 'page.html', 'html'],
  ] as const)('%s 페이지 보기 ready → 형식별 안내 1줄', async (mime, filename, kind) => {
    previewReplies = [() => readyJson(1)];
    await open(attachment({ mime, filename, has_macros: false, byte_size: 100 }));
    await waitFor(() => expect(state()).toBe('ready'));
    expect(note()).toBe(DOCUMENT_PREVIEW_COPY.conversionNote[kind]);
  });

  it('PDF(원본 그대로 렌더)·변환 중·HTML 원문 보기에는 안내가 없다', async () => {
    previewReplies = [() => readyJson(1)];
    await open(attachment({ mime: 'application/pdf', filename: 'a.pdf', has_macros: false, byte_size: 100 }));
    await waitFor(() => expect(state()).toBe('ready'));
    expect(note()).toBeNull();
    cleanup();
    previewReplies = [() => new Response(JSON.stringify({ status: 'pending' }), { status: 202, headers: { 'content-type': 'application/json', 'retry-after': '60' } })];
    await open(attachment({ mime: 'application/msword', filename: 'b.doc', has_macros: false, byte_size: 100 }));
    await waitFor(() => expect(state()).toBe('converting'));
    expect(note()).toBeNull();
    cleanup();
    sourceBody = '<p>x</p>';
    previewReplies = [() => readyJson(1)];
    await open(html());
    await waitFor(() => expect(note()).toBe(DOCUMENT_PREVIEW_COPY.conversionNote.html));
    await act(async () => {
      fireEvent.click(modeButton('source'));
    });
    await waitFor(() => expect(region().querySelector('pre.doc-preview-text')).not.toBeNull());
    expect(note()).toBeNull();
  });

  it('Office 승인 문구는 COPY_GAPS G-195 승인본 그대로', () => {
    expect(DOCUMENT_PREVIEW_COPY.conversionNote.office).toBe('Office 문서는 글꼴·배치가 원본과 다를 수 있습니다');
  });
});
