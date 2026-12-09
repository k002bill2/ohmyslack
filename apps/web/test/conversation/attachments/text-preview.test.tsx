/**
 * FR-OPS-10 S1 웹(UI_STATES §2-21, COPY_GAPS G-179–G-193, TRD §6-1-2 (6)(7)): 문서 카드 미리보기 진입 → CMP-42 뷰어.
 * 텍스트 계열은 같은 출처 다운로드를 Range(앞 PREVIEW_TEXT_MAX_BYTES)로 받아 textContent로만, CSV는 표(상한 안 텍스트 셀), HTML도 원문 텍스트(S1 — iframe 렌더는 S2 정화 후, ADR-005 §7).
 * Office·HWP 카드는 진입 버튼 0(S3·S4 이후). PDF는 S2 페이지 뷰(pdf-preview.test.tsx).
 * 참고 출처: 일반 관념(파일 미리보기 뷰어·RFC 4180).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PREVIEW_CSV_MAX_COLS, PREVIEW_CSV_MAX_ROWS, PREVIEW_TEXT_MAX_BYTES, type AttachmentView } from '../../../../../packages/shared/src/index.js';
import { DocumentAttachment } from '../../../src/features/conversation/attachments/DocumentAttachment.js';
import { DocumentPreviewView, type PreviewState } from '../../../src/features/conversation/attachments/DocumentPreview.js';
import { ATTACHMENT_COPY, DOCUMENT_PREVIEW_COPY, ERROR_COPY } from '../../../src/ui/copy.js';
import { attachment } from './fixtures.js';

type Call = { readonly url: string; readonly init: RequestInit | undefined };
let calls: Call[] = [];

function respond(status: number, body: string | Uint8Array<ArrayBuffer> = '') {
  return vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(status === 416 ? null : body, { status });
  });
}

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function doc(over: Partial<AttachmentView>): AttachmentView {
  return attachment({ mime: 'text/plain', filename: 'notes.txt', has_macros: false, byte_size: 20, ...over });
}

function previewButton(name: string): HTMLElement {
  const found = screen.getAllByRole('button').find((b) => b.getAttribute('aria-label')?.startsWith(`${name} 미리보기`));
  if (found === undefined) throw new Error(`미리보기 버튼 없음: ${name}`);
  return found;
}

async function openPreview(view: AttachmentView) {
  render(<DocumentAttachment attachment={view} />);
  const button = previewButton(view.filename ?? '');
  button.focus();
  await act(async () => {
    fireEvent.click(button);
  });
  return button;
}

const dialog = () => screen.getByRole('dialog');
const region = () => dialog().querySelector('.doc-preview-body') as HTMLElement;
const state = () => dialog().querySelector('.doc-preview')?.getAttribute('data-state');

describe('FR-OPS-10 텍스트·CSV 미리보기', () => {
  it('FR-OPS-10 텍스트 계열은 앞 1MiB만 Range로 받아 textContent로만 표시하고 넘치면 일부만 표시이며 CSV는 행·열 상한 안에서 셀을 텍스트로만 그린다', async () => {
    // 텍스트: Range 요청, HTML처럼 보이는 문자열도 텍스트 노드로만.
    vi.stubGlobal('fetch', respond(206, '<b onclick="x()">굵게</b>\n# 제목'));
    await openPreview(doc({ filename: 'notes.md', mime: 'text/markdown' }));
    await waitFor(() => expect(state()).toBe('ready'));
    expect(calls).toHaveLength(1);
    expect(new Headers(calls[0]?.init?.headers).get('range')).toBe(`bytes=0-${PREVIEW_TEXT_MAX_BYTES - 1}`);
    const pre = region().querySelector('pre.doc-preview-text') as HTMLElement;
    expect(pre.textContent).toBe('<b onclick="x()">굵게</b>\n# 제목');
    expect(pre.children).toHaveLength(0);
    expect(region().querySelector('[role="note"]')).toBeNull();
    cleanup();

    // 1 MiB 초과(byte_size 기준) → partial + G-184.
    vi.stubGlobal('fetch', respond(206, 'a'.repeat(32)));
    await openPreview(doc({ filename: 'big.log', byte_size: PREVIEW_TEXT_MAX_BYTES + 1 }));
    await waitFor(() => expect(state()).toBe('partial'));
    expect(within(region()).getByRole('note').textContent).toBe(DOCUMENT_PREVIEW_COPY.truncatedText);
    cleanup();

    // CSV: 머리글 + 상한+1 데이터 행 → 상한 행 + G-192, 셀은 텍스트(요소 0), 수식 문자 그대로, 숫자 열 오른쪽 정렬 클래스.
    const rows = Array.from({ length: PREVIEW_CSV_MAX_ROWS + 1 }, (_, i) => `"<img src=x onerror=alert(1)>",=SUM(A${i}),${i}`);
    vi.stubGlobal('fetch', respond(206, `\u{FEFF}이름,수식,값\r\n${rows.join('\r\n')}\r\n`));
    await openPreview(doc({ filename: 'data.csv', mime: 'text/csv' }));
    await waitFor(() => expect(state()).toBe('partial'));
    const table = region().querySelector('table') as HTMLTableElement;
    expect([...table.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(['이름', '수식', '값']);
    expect(table.querySelectorAll('tbody tr')).toHaveLength(PREVIEW_CSV_MAX_ROWS);
    expect(table.querySelector('img')).toBeNull();
    const first = table.querySelectorAll('tbody tr')[0]?.querySelectorAll('td');
    expect(first?.[0]?.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(first?.[1]?.textContent).toBe('=SUM(A0)');
    expect(first?.[2]?.classList.contains('doc-preview-num')).toBe(true);
    expect(first?.[0]?.classList.contains('doc-preview-num')).toBe(false);
    const note = within(region()).getByRole('note');
    expect(note.textContent).toBe(DOCUMENT_PREVIEW_COPY.truncatedTable(true, false));
    // 표 위 안내(열 잘림이 끝에서 보이지 않으므로 — §2-21-2).
    expect(note.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('FR-OPS-10 CSV 잘림 안내(G-192)는 표 위 1줄 — 1MiB 잘림이면 행·열 상한과 겹쳐도 「1MB」를 함께 말한다(중복 없음)', async () => {
    const wide = Array.from({ length: PREVIEW_CSV_MAX_COLS + 1 }, (_, i) => `c${i}`).join(',');
    const notesOf = async (body: string, byteSize: number) => {
      vi.stubGlobal('fetch', respond(206, body));
      await openPreview(doc({ filename: 'data.csv', mime: 'text/csv', byte_size: byteSize }));
      await waitFor(() => expect(state()).toBe('partial'));
      const texts = within(region()).getAllByRole('note').map((n) => n.textContent);
      cleanup();
      return texts;
    };
    // (바이트, 열, 행 아님)
    expect(await notesOf(`${wide}\n${wide}\n${wide}\n`, PREVIEW_TEXT_MAX_BYTES + 1)).toEqual(['처음 1MB·50열만 표시합니다 — 전체는 원본을 받아 확인해 주세요']);
    // (바이트, 열 아님, 행 아님)
    expect(await notesOf('h\n1\n2\n', PREVIEW_TEXT_MAX_BYTES + 1)).toEqual(['처음 1MB만 표시합니다 — 전체는 원본을 받아 확인해 주세요']);
    // (바이트 아님, 열, 행)
    const many = Array.from({ length: PREVIEW_CSV_MAX_ROWS + 1 }, () => wide);
    expect(await notesOf([wide, ...many].join('\n'), 1000)).toEqual(['처음 500행·50열만 표시합니다 — 전체는 원본을 받아 확인해 주세요']);
    // 문구 정본은 copy 함수 하나 — 바이트만 잘린 꼴은 텍스트 잘림(G-184)과 같은 문장.
    expect(DOCUMENT_PREVIEW_COPY.truncatedTable(false, false, true)).toBe(DOCUMENT_PREVIEW_COPY.truncatedText);
  });

  it('잘린 지점의 불완전 UTF-8 바이트는 버리고(U+FFFD 0) 선두 BOM을 지운다', async () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('가나'), 0xeb, 0x8b]);
    vi.stubGlobal('fetch', respond(206, bytes));
    await openPreview(doc({ filename: 'cut.txt', byte_size: PREVIEW_TEXT_MAX_BYTES + 10 }));
    await waitFor(() => expect(state()).toBe('partial'));
    expect(region().querySelector('pre')?.textContent).toBe('가나');
  });

  it('빈 파일(416)은 빈 텍스트 ready, 404는 expired(「받기」 숨김·G-61), 500은 failed + 다시 시도', async () => {
    vi.stubGlobal('fetch', respond(416));
    await openPreview(doc({ filename: 'empty.txt', byte_size: 0 }));
    await waitFor(() => expect(state()).toBe('ready'));
    expect(region().querySelector('pre')?.textContent).toBe('');
    cleanup();

    vi.stubGlobal('fetch', respond(404));
    await openPreview(doc({ filename: 'gone.txt' }));
    await waitFor(() => expect(state()).toBe('expired'));
    expect(region().textContent).toContain(ATTACHMENT_COPY.expired);
    expect(dialog().querySelector('.dialog-header a[download]')).toBeNull();
    expect(dialog().querySelector('[role="status"]')?.textContent).toBe(ATTACHMENT_COPY.expired);
    cleanup();

    vi.stubGlobal('fetch', respond(500));
    await openPreview(doc({ filename: 'err.txt' }));
    await waitFor(() => expect(state()).toBe('failed'));
    expect(region().textContent).toContain(`${DOCUMENT_PREVIEW_COPY.failed} ${ERROR_COPY.server}`);
    const retry = within(region()).getByRole('button', { name: ATTACHMENT_COPY.retry });
    vi.stubGlobal('fetch', respond(206, 'ok'));
    await act(async () => {
      fireEvent.click(retry);
    });
    expect(document.activeElement).toBe(region());
    await waitFor(() => expect(state()).toBe('ready'));
  });

  it('늦은 응답: 닫은 뒤 도착한 응답은 반영되지 않는다', async () => {
    let release!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => (release = r))));
    const button = await openPreview(doc({ filename: 'slow.txt' }));
    expect(state()).toBe('loading');
    fireEvent.keyDown(region(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
    await act(async () => {
      release(new Response('late', { status: 206 }));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('만료로 끝난 뷰어를 닫으면 카드는 만료 자리표시자가 되고 포커스는 작성기 입력란으로 간다', async () => {
    vi.stubGlobal('fetch', respond(404));
    const view = doc({ filename: 'old.txt' });
    render(
      <div>
        <DocumentAttachment attachment={view} />
        <div data-composer="main">
          <textarea aria-label="메시지" />
        </div>
      </div>,
    );
    const button = previewButton('old.txt');
    button.focus();
    await act(async () => {
      fireEvent.click(button);
    });
    await waitFor(() => expect(state()).toBe('expired'));
    await act(async () => {
      fireEvent.keyDown(region(), { key: 'Escape' });
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: /미리보기/ })).toBeNull();
    expect(screen.getByText(ATTACHMENT_COPY.expired)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '메시지' }));
  });
});

describe('FR-OPS-10 뷰어가 열린 동안 카드 만료(P3-2)', () => {
  it('FR-OPS-10 뷰어가 열린 동안 카드가 만료로 바뀐 뒤 닫으면 포커스는 작성기 입력란으로 간다', async () => {
    vi.stubGlobal('fetch', respond(206, 'x'));
    const view = doc({ filename: 'live.txt' });
    const tree = (v: AttachmentView) => (
      <div>
        <DocumentAttachment attachment={v} />
        <div data-composer="main">
          <textarea aria-label="메시지" />
        </div>
      </div>
    );
    const { rerender } = render(tree(view));
    const button = previewButton('live.txt');
    button.focus();
    await act(async () => {
      fireEvent.click(button);
    });
    await waitFor(() => expect(state()).toBe('ready'));
    rerender(tree({ ...view, expired: true }));
    expect(screen.queryByRole('button', { name: /미리보기/ })).toBeNull();
    await act(async () => {
      fireEvent.keyDown(region(), { key: 'Escape' });
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '메시지' }));
  });
});

describe('FR-OPS-10 HTML 미리보기 = 원문 텍스트(S1, 렌더는 S2 정화 후)', () => {
  it('FR-OPS-10 HTML 첨부는 다운로드 Range 1건으로 받아 태그 문자열 그대로 pre에 표시하고 iframe은 0이다', async () => {
    const html = '<!doctype html><link rel="preconnect" href="https://probe.example"><a href="https://probe.example/x">링크</a><iframe src="https://probe.example/f"></iframe>';
    vi.stubGlobal('fetch', respond(206, html));
    const view = doc({ filename: 'page.html', mime: 'text/html', byte_size: html.length });
    await openPreview(view);
    await waitFor(() => expect(state()).toBe('ready'));
    expect(dialog().querySelector('iframe')).toBeNull();
    expect(region().querySelector('a, link')).toBeNull();
    expect(region().querySelector('pre.doc-preview-text')?.textContent).toBe(html);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`/api/attachments/${view.id}`);
    expect(calls[0]?.init?.method ?? 'GET').toBe('GET');
    expect(new Headers(calls[0]?.init?.headers).get('range')).toBe(`bytes=0-${PREVIEW_TEXT_MAX_BYTES - 1}`);
  });

  it('FR-OPS-10 1MiB를 넘는 HTML은 텍스트와 같이 일부만 표시이고 404면 expired다', async () => {
    vi.stubGlobal('fetch', respond(206, '<p>x</p>'));
    await openPreview(doc({ filename: 'big.htm', mime: 'text/html', byte_size: PREVIEW_TEXT_MAX_BYTES + 1 }));
    await waitFor(() => expect(state()).toBe('partial'));
    expect(within(region()).getByRole('note').textContent).toBe(DOCUMENT_PREVIEW_COPY.truncatedText);
    cleanup();
    vi.stubGlobal('fetch', respond(404));
    await openPreview(doc({ filename: 'gone.html', mime: 'text/html' }));
    await waitFor(() => expect(state()).toBe('expired'));
    expect(dialog().querySelector('iframe')).toBeNull();
  });
});

describe('FR-OPS-10 카드 진입(UI_STATES §2-21-1)', () => {
  it('텍스트 계열 카드: 미리보기 버튼(G-179) → 「받기」 순 탭 정류장, 버튼 안 role=status 0, 받기는 버튼 밖', () => {
    render(<DocumentAttachment attachment={doc({ filename: '회의록.txt', byte_size: 1200, has_macros: false })} />);
    const button = previewButton('회의록.txt');
    expect(button.getAttribute('aria-label')).toBe('회의록.txt 미리보기, TXT, 1KB');
    expect(button.querySelector('[role="status"]')).toBeNull();
    const link = screen.getByRole('link');
    expect(button.contains(link)).toBe(false);
    expect(button.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'b.docx'],
    ['application/vnd.ms-excel', 'c.xls'],
    ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'd.pptx'],
  ] as const)('%s(%s) 카드에는 S3부터 미리보기 버튼이 있고 「받기」는 버튼 밖 형제다', (mime, filename) => {
    render(<DocumentAttachment attachment={doc({ mime, filename })} />);
    const button = screen.getByRole('button');
    expect(button.classList.contains('doc-preview-open')).toBe(true);
    expect(button.contains(screen.getByRole('link'))).toBe(false);
  });

  it.each([
    ['application/x-hwp', 'e.hwp'],
    ['application/hwp+zip', 'f.hwpx'],
  ] as const)('%s(%s) 카드에는 S4 전까지 미리보기 버튼이 없다', (mime, filename) => {
    render(<DocumentAttachment attachment={doc({ mime, filename })} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('link')).toBeTruthy();
  });

  it('만료 카드에는 미리보기 버튼이 없다', () => {
    render(<DocumentAttachment attachment={doc({ expired: true })} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('열면 제목 = 전체 파일명, 초기 포커스 = 본문 영역(G-190 이름), Esc로 닫으면 카드 버튼으로 복귀', async () => {
    vi.stubGlobal('fetch', respond(206, 'x'));
    const button = await openPreview(doc({ filename: 'plan.yaml', mime: 'application/yaml' }));
    const box = dialog();
    expect(box.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(box.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('plan.yaml');
    expect(document.activeElement).toBe(region());
    expect(region().getAttribute('aria-label')).toBe(DOCUMENT_PREVIEW_COPY.region('plan.yaml'));
    fireEvent.keyDown(region(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});

describe('FR-OPS-10 상태 8종 data-state(UI-PV-18)', () => {
  const view = doc({ filename: 'r.txt' });
  const cases: readonly [PreviewState, string][] = [
    [{ name: 'loading' }, 'loading'],
    [{ name: 'converting' }, 'converting'],
    [{ name: 'ready', content: { kind: 'text', text: 'a' } }, 'ready'],
    [{ name: 'partial', content: { kind: 'text', text: 'a' } }, 'partial'],
    [{ name: 'unavailable', code: 'encrypted' }, 'unavailable'],
    [{ name: 'expired' }, 'expired'],
    [{ name: 'busy' }, 'busy'],
    [{ name: 'failed', failure: { status: 'network' } }, 'failed'],
  ];
  it.each(cases)('%o → data-state=%s', (s, name) => {
    render(<DocumentPreviewView attachment={view} state={s} onRetry={vi.fn()} onClose={vi.fn()} announce="" />);
    expect(dialog().querySelector('.doc-preview')?.getAttribute('data-state')).toBe(name);
  });

  it('unavailable 코드별 G-185 문장과 「원본 받기」 링크', () => {
    render(<DocumentPreviewView attachment={view} state={{ name: 'unavailable', code: 'encrypted' }} onRetry={vi.fn()} onClose={vi.fn()} announce="" />);
    expect(region().textContent).toContain(DOCUMENT_PREVIEW_COPY.unavailable.encrypted[0]);
    expect(within(region()).getByRole('link').getAttribute('href')).toBe(`/api/attachments/${view.id}`);
    expect(dialog().querySelector('.doc-preview')?.getAttribute('data-code')).toBe('encrypted');
  });
});
