/**
 * FR-OPS-10 웹 HTML 미리보기(ADR-005 §7 D1 원안 복귀 2026-12-10, UI_STATES §2-21-2 HTML 행, COPY_GAPS G-196): 기본 = 「미리보기」(서버가 격리 컨테이너에서
 * 정화한 HTML을 `/render` sandbox iframe으로 — `/preview`가 `rendered`로 답한 뒤에만 iframe을 붙인다), 「원문」 = S1 텍스트 뷰어 그대로(Range 1 MiB·textContent).
 * 전환은 머리 아래 두 버튼(`role="group"`·`aria-pressed`), 본문 영역은 같은 요소.
 * 참고 출처: 일반 관념(HTML 허용 목록 정화·iframe sandbox·CSP·파일 미리보기 뷰어·보기 전환 버튼).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PREVIEW_CONVERTED_MIMES, PREVIEW_HTML_MAX_BYTES, PREVIEW_HTML_MIME, PREVIEW_TEXT_MAX_BYTES, type AttachmentView } from '../../../../../packages/shared/src/index.js';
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

const renderedJson = () => new Response(JSON.stringify({ status: 'rendered' }), { status: 200, headers: { 'content-type': 'application/json' } });
const pendingJson = (retryAfter: string) =>
  new Response(JSON.stringify({ status: 'pending' }), { status: 202, headers: { 'content-type': 'application/json', 'retry-after': retryAfter } });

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
const frame = () => region().querySelector('iframe');

describe('FR-OPS-10 HTML 미리보기(정화 HTML sandbox iframe + 원문 전환)', () => {
  it('웹 진입 판정: text/html은 html 보기(렌더·원문 전환), 서버 PNG 변환 목록(shared PREVIEW_CONVERTED_MIMES)은 모두 pages이고 HTML을 포함하지 않는다', () => {
    expect(PREVIEW_HTML_MIME).toBe('text/html');
    expect(previewKindOf(PREVIEW_HTML_MIME)).toBe('html');
    for (const mime of PREVIEW_CONVERTED_MIMES) expect(previewKindOf(mime), mime).toBe('pages');
    expect(PREVIEW_CONVERTED_MIMES as readonly string[]).not.toContain(PREVIEW_HTML_MIME);
    expect(previewKindOf('text/plain')).toBe('text');
    expect(previewKindOf('text/csv')).toBe('csv');
  });

  it('FR-OPS-10 HTML 카드는 기본 「미리보기」 — /preview가 rendered면 /render sandbox iframe(허용 토큰 0·no-referrer·lazy·제목)을 붙이고 원문 바이트 요청은 0', async () => {
    previewReplies = [() => renderedJson()];
    const view = html();
    await open(view);
    await waitFor(() => expect(state()).toBe('ready'));
    expect(pressed()).toEqual([`${DOCUMENT_PREVIEW_COPY.viewMode.render}:true`, `${DOCUMENT_PREVIEW_COPY.viewMode.source}:false`]);
    const f = frame();
    expect(f).not.toBeNull();
    expect(f?.getAttribute('src')).toBe(`/api/attachments/${view.id}/render`);
    expect(f?.getAttribute('sandbox')).toBe('');
    expect(f?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(f?.getAttribute('loading')).toBe('lazy');
    expect(f?.getAttribute('title')).toBe(DOCUMENT_PREVIEW_COPY.region('page.html'));
    expect(f?.classList.contains('doc-preview-frame')).toBe(true);
    expect(f?.hasAttribute('style')).toBe(false);
    expect(f?.hasAttribute('allow')).toBe(false);
    expect(f?.hasAttribute('srcdoc')).toBe(false);
    // QA P1-1: 키보드 트랩 보초가 iframe 앞뒤에 있고, iframe 안 Esc 안내(G-198)를 숨긴 설명으로 단다.
    expect(f?.previousElementSibling?.getAttribute('data-frame-guard')).toBe('before');
    expect(f?.nextElementSibling?.getAttribute('data-frame-guard')).toBe('after');
    expect(document.getElementById(f?.getAttribute('aria-describedby') ?? '')?.textContent).toBe(DOCUMENT_PREVIEW_COPY.frameKeyboardHint);
    expect(dialog().querySelectorAll('iframe')).toHaveLength(1);
    expect(region().querySelectorAll('.doc-preview-page')).toHaveLength(0);
    // 페이지형이 아니므로 머리 메타에 「페이지 n / N」 없음.
    expect(dialog().querySelector('.doc-preview-page-of')).toBeNull();
    expect(previewCalls()).toBe(1);
    expect(sourceCalls()).toBe(0);
  });

  it('FR-OPS-10 HTML 뷰어는 「미리보기」·「원문」 두 모드 모두 폭 수정자(doc-preview-html)를 갖는다 — 모드 전환으로 대화상자 폭이 바뀌지 않는다', async () => {
    sourceBody = '<p>원문</p>';
    previewReplies = [() => renderedJson()];
    await open(html());
    await waitFor(() => expect(state()).toBe('ready'));
    expect(frame()).not.toBeNull();
    expect(dialog().querySelector('.doc-preview')?.classList.contains('doc-preview-html')).toBe(true);
    await act(async () => {
      fireEvent.click(modeButton('source'));
    });
    await waitFor(() => expect(region().textContent).toContain('원문'));
    expect(frame()).toBeNull();
    expect(dialog().querySelector('.doc-preview')?.classList.contains('doc-preview-html')).toBe(true);
  });

  it('변환(정화) 중에는 converting 상태이고 iframe을 붙이지 않는다 — rendered가 온 뒤에만 iframe', async () => {
    let release!: (r: Response) => void;
    previewReplies = [() => pendingJson('0'), new Promise<Response>((r) => (release = r))];
    await open(html());
    await waitFor(() => expect(state()).toBe('converting'));
    await waitFor(() => expect(previewCalls()).toBe(2));
    expect(frame()).toBeNull();
    await act(async () => {
      release(renderedJson());
    });
    await waitFor(() => expect(state()).toBe('ready'));
    expect(frame()).not.toBeNull();
    expect(previewCalls()).toBe(2);
  });

  it('원문 상한(1 MiB)을 넘어도 정화 입력 상한(PREVIEW_HTML_MAX_BYTES) 이하면 잘림 없이 ready + iframe(「일부만 표시」 안내 0)', async () => {
    previewReplies = [() => renderedJson()];
    await open(html({ byte_size: PREVIEW_TEXT_MAX_BYTES + 1 }));
    await waitFor(() => expect(frame()).not.toBeNull());
    expect(state()).toBe('ready');
    expect(within(region()).queryByRole('note')).toBeNull();
  });

  it('PREVIEW_HTML_MAX_BYTES 초과 HTML은 「원문」으로 연다(/preview 0, Range 1건·G-184), 「미리보기」를 누르면 too_large 안내(G-197)·원본 받기·iframe 0', async () => {
    sourceBody = '<p>큰 문서</p>';
    previewReplies = [() => new Response(JSON.stringify({ status: 'unavailable', code: 'too_large' }), { status: 200, headers: { 'content-type': 'application/json' } })];
    await open(html({ filename: 'huge.html', byte_size: PREVIEW_HTML_MAX_BYTES + 1 }));
    await waitFor(() => expect(region().querySelector('pre.doc-preview-text')?.textContent).toBe('<p>큰 문서</p>'));
    expect(pressed()).toEqual([`${DOCUMENT_PREVIEW_COPY.viewMode.render}:false`, `${DOCUMENT_PREVIEW_COPY.viewMode.source}:true`]);
    expect(state()).toBe('partial');
    expect(within(region()).getByRole('note').textContent).toBe(DOCUMENT_PREVIEW_COPY.truncatedText);
    expect(previewCalls()).toBe(0);
    expect(sourceCalls()).toBe(1);
    await act(async () => {
      fireEvent.click(modeButton('render'));
    });
    await waitFor(() => expect(state()).toBe('unavailable'));
    expect(dialog().querySelector('.doc-preview')?.getAttribute('data-code')).toBe('too_large');
    expect(within(region()).getByText(DOCUMENT_PREVIEW_COPY.unavailable.too_large[0])).toBeTruthy();
    expect(within(region()).getByText(DOCUMENT_PREVIEW_COPY.unavailable.too_large[1])).toBeTruthy();
    expect(within(region()).getByRole('link', { name: /원본 받기/ })).toBeTruthy();
    expect(dialog().querySelector('iframe')).toBeNull();
  });

  it('「원문」을 누르면 iframe을 떼고 Range 1건으로 태그 문자열을 pre에 표시, 다시 「미리보기」면 /preview 재조회 후 iframe', async () => {
    const source = '<!doctype html><link rel="preconnect" href="https://probe.example"><a href="https://probe.example/x">링크</a><iframe src="https://probe.example/f"></iframe>';
    sourceBody = source;
    previewReplies = [() => renderedJson()];
    const view = html({ byte_size: source.length });
    await open(view);
    await waitFor(() => expect(frame()).not.toBeNull());
    // 원문으로: 같은 본문 영역, 누른 버튼에 포커스 유지, Range 1건, iframe 0.
    const body = region();
    modeButton('source').focus();
    await act(async () => {
      fireEvent.click(modeButton('source'));
    });
    await waitFor(() => expect(region().querySelector('pre.doc-preview-text')?.textContent).toBe(source));
    expect(region()).toBe(body);
    expect(document.activeElement).toBe(modeButton('source'));
    expect(pressed()).toEqual([`${DOCUMENT_PREVIEW_COPY.viewMode.render}:false`, `${DOCUMENT_PREVIEW_COPY.viewMode.source}:true`]);
    expect(dialog().querySelector('iframe')).toBeNull();
    expect(region().querySelector('a, link, iframe')).toBeNull();
    expect(sourceCalls()).toBe(1);
    const range = calls.find((c) => !c.url.endsWith('/preview'));
    expect(range?.url).toBe(`/api/attachments/${view.id}`);
    expect(new Headers(range?.init?.headers).get('range')).toBe(`bytes=0-${PREVIEW_TEXT_MAX_BYTES - 1}`);
    // 다시 미리보기로: /preview 재조회, 원문 요청 추가 0. 이미 눌린 버튼을 다시 눌러도 요청 0.
    previewReplies.push(() => renderedJson());
    await act(async () => {
      fireEvent.click(modeButton('render'));
    });
    await waitFor(() => expect(frame()).not.toBeNull());
    expect(region().querySelector('pre.doc-preview-text')).toBeNull();
    const before = calls.length;
    await act(async () => {
      fireEvent.click(modeButton('render'));
    });
    expect(calls.length).toBe(before);
    expect(previewCalls()).toBe(2);
    expect(sourceCalls()).toBe(1);
  });

  it('REVIEW 3.13 「미리보기」 응답을 기다리는 중 「원문」으로 바꾸면 늦게 온 /preview rendered 응답은 iframe을 붙이지 않는다', async () => {
    sourceBody = '<p>원문</p>';
    let release!: (r: Response) => void;
    previewReplies = [new Promise<Response>((r) => (release = r))];
    await open(html());
    await act(async () => {
      fireEvent.click(modeButton('source'));
    });
    await waitFor(() => expect(region().querySelector('pre.doc-preview-text')?.textContent).toBe('<p>원문</p>'));
    await act(async () => {
      release(renderedJson());
    });
    expect(region().querySelector('pre.doc-preview-text')?.textContent).toBe('<p>원문</p>');
    expect(dialog().querySelector('iframe')).toBeNull();
  });

  it('원문 보기는 S1 규칙 그대로 — 1MiB를 넘으면 「일부만 표시」(G-184)', async () => {
    sourceBody = '<p>x</p>';
    previewReplies = [() => renderedJson()];
    await open(html({ filename: 'big.htm', byte_size: PREVIEW_TEXT_MAX_BYTES + 1 }));
    await act(async () => {
      fireEvent.click(modeButton('source'));
    });
    await waitFor(() => expect(region().querySelector('pre.doc-preview-text')).not.toBeNull());
    expect(state()).toBe('partial');
    expect(within(region()).getByRole('note').textContent).toBe(DOCUMENT_PREVIEW_COPY.truncatedText);
  });

  it('unavailable conversion_failed면 기존 미리보기 불가 화면(원본 받기), iframe 0, 「원문」 전환은 그대로', async () => {
    previewReplies = [() => new Response(JSON.stringify({ status: 'unavailable', code: 'conversion_failed' }), { status: 200, headers: { 'content-type': 'application/json' } })];
    await open(html());
    await waitFor(() => expect(state()).toBe('unavailable'));
    expect(dialog().querySelector('.doc-preview')?.getAttribute('data-code')).toBe('conversion_failed');
    expect(within(region()).getByText(DOCUMENT_PREVIEW_COPY.unavailable.conversion_failed[0])).toBeTruthy();
    expect(within(region()).getByRole('link', { name: /원본 받기/ })).toBeTruthy();
    expect(dialog().querySelector('iframe')).toBeNull();
    expect(modeButton('source')).toBeTruthy();
  });

  it('계약 불일치: HTML에 페이지 ready가 오면 결과 미확인 실패(iframe·페이지 0)', async () => {
    previewReplies = [() => readyJson(2)];
    await open(html());
    await waitFor(() => expect(state()).toBe('failed'));
    expect(region().textContent).toContain(DOCUMENT_PREVIEW_COPY.unconfirmed);
    expect(dialog().querySelector('iframe')).toBeNull();
    expect(region().querySelectorAll('.doc-preview-page')).toHaveLength(0);
  });

  it('계약 불일치: PDF에 rendered가 오면 결과 미확인 실패(iframe 0)', async () => {
    previewReplies = [() => renderedJson()];
    await open(attachment({ mime: 'application/pdf', filename: 'a.pdf', has_macros: false, byte_size: 100 }));
    await waitFor(() => expect(state()).toBe('failed'));
    expect(region().textContent).toContain(DOCUMENT_PREVIEW_COPY.unconfirmed);
    expect(dialog().querySelector('iframe')).toBeNull();
  });

  it('만료(/preview 404)면 원문도 받을 수 없어 보기 전환을 숨긴다', async () => {
    previewReplies = [() => new Response(null, { status: 404 })];
    await open(html());
    await waitFor(() => expect(state()).toBe('expired'));
    expect(within(dialog()).queryByRole('group')).toBeNull();
    expect(dialog().querySelector('iframe')).toBeNull();
  });

  it('HTML이 아닌 형식(PDF·텍스트)에는 보기 전환이 없다', async () => {
    previewReplies = [() => readyJson(1)];
    await open(attachment({ mime: 'application/pdf', filename: 'a.pdf', has_macros: false, byte_size: 100 }));
    await waitFor(() => expect(state()).toBe('ready'));
    // PDF 보조 줄에는 문서 확대 그룹(docprev-pages)만 — 보기 방식·보기 크기 전환은 0.
    expect(within(dialog()).queryByRole('group', { name: DOCUMENT_PREVIEW_COPY.viewMode.group })).toBeNull();
    expect(within(dialog()).queryByRole('group', { name: DOCUMENT_PREVIEW_COPY.sizeMode.group })).toBeNull();
    expect(within(dialog()).getByRole('group', { name: DOCUMENT_PREVIEW_COPY.zoomGroup })).toBeTruthy();
  });
});

describe('G-195 안내(뷰어 머리 아래 보조 줄 — Office·HWP 변환 차이 승인 2026-12-10, HTML 정화 안내는 승인 필요)', () => {
  const note = () => dialog().querySelector('.doc-preview-conv-note')?.textContent ?? null;
  it.each([
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '보고.docx', 'office'],
    ['application/vnd.ms-excel', '표.xls', 'office'],
    ['application/x-hwp', '공문.hwp', 'hwp'],
    ['application/hwp+zip', '공문.hwpx', 'hwp'],
  ] as const)('%s 페이지 보기 ready → 형식별 안내 1줄', async (mime, filename, kind) => {
    previewReplies = [() => readyJson(1)];
    await open(attachment({ mime, filename, has_macros: false, byte_size: 100 }));
    await waitFor(() => expect(state()).toBe('ready'));
    expect(note()).toBe(DOCUMENT_PREVIEW_COPY.conversionNote[kind]);
  });

  it('HTML 「미리보기」 ready → 정화 안내 1줄(외부 자원·스크립트·링크 미표시), 낭독 0', async () => {
    previewReplies = [() => renderedJson()];
    await open(html());
    await waitFor(() => expect(state()).toBe('ready'));
    expect(note()).toBe(DOCUMENT_PREVIEW_COPY.conversionNote.html);
    expect(DOCUMENT_PREVIEW_COPY.conversionNote.html).toBe('외부 이미지·글꼴·스크립트·링크는 표시하지 않습니다.');
    const el = dialog().querySelector('.doc-preview-conv-note');
    expect(el?.closest('[role="status"], [aria-live]')).toBeNull();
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
    previewReplies = [() => renderedJson()];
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
