/**
 * 홈 화면 앱(standalone) 문서 「받기」 → iOS 공유 시트(UI_STATES §2-13 「받기 · 홈 화면 앱 공유」 행, COPY_GAPS G-176–G-178).
 * 참고 출처: 일반 관념(Web Share API Level 2 files), 저장소 내부 문서, Jarvis 실기 프로브 2026-12-07.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentView } from '../../../../../packages/shared/src/index.js';
import { AttachmentList } from '../../../src/features/conversation/attachments/index.js';
import { canShareDocumentFile, type ShareNavigator } from '../../../src/features/conversation/attachments/share-download.js';
import { ATTACHMENT_COPY } from '../../../src/ui/copy.js';
import { attachment } from './fixtures.js';

const PDF = 'application/pdf';
const BYTES = new Uint8Array(190).fill(7);
const pdf = (over: Partial<AttachmentView> = {}) => attachment({ mime: PDF, byte_size: BYTES.length, filename: '견적서.pdf', has_macros: false, ...over });
const link = (c: HTMLElement) => c.querySelector('a.doc-download') as HTMLAnchorElement;

type ShareFn = (data: { files: File[] }) => Promise<void>;

function stubShareNavigator(share: ShareFn, { standalone = true, canShare = true } = {}) {
  const shareSpy = vi.fn(share);
  Object.defineProperty(window.navigator, 'standalone', { value: standalone, configurable: true });
  Object.defineProperty(window.navigator, 'share', { value: shareSpy, configurable: true });
  Object.defineProperty(window.navigator, 'canShare', { value: () => canShare, configurable: true });
  return shareSpy;
}

afterEach(() => {
  cleanup();
  for (const key of ['standalone', 'share', 'canShare']) Reflect.deleteProperty(window.navigator, key);
  vi.restoreAllMocks();
});

/** 링크에 도착한 click 이벤트마다 React 처리 뒤 기본 동작이 막혔는지 기록한다. */
function recordClicks() {
  const log: boolean[] = [];
  const onClick = (e: Event) => {
    if ((e.target as Element).closest('a.doc-download') !== null) {
      log.push(e.defaultPrevented);
      e.preventDefault();
    }
  };
  document.addEventListener('click', onClick);
  return { log, stop: () => document.removeEventListener('click', onClick) };
}

const flush = () => act(async () => {
  for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 0));
});

const ok = () => Promise.resolve(new Response(BYTES, { status: 200 }));
const domError = (name: string) => Promise.reject(new DOMException(name, name));

describe('PDFSHARE-AC-01 공유 경로 판정(클릭 시점, 순수 함수)', () => {
  const yes = () => true;
  const share = () => Promise.resolve();
  it.each<[string, ShareNavigator, boolean]>([
    ['standalone + share + canShare(files)=true', { standalone: true, share, canShare: yes }, true],
    ['standalone 아님(false)', { standalone: false, share, canShare: yes }, false],
    ['standalone 없음(데스크톱·Android)', { share, canShare: yes }, false],
    ['share 없음', { standalone: true, canShare: yes }, false],
    ['canShare 없음', { standalone: true, share }, false],
    ['canShare(files)=false', { standalone: true, share, canShare: () => false }, false],
    ['canShare가 예외', { standalone: true, share, canShare: () => { throw new TypeError('x'); } }, false],
  ])('%s → %s', (_n, nav, expected) => {
    expect(canShareDocumentFile(nav, '견적서.pdf', PDF)).toBe(expected);
  });

  it('canShare에는 파일명·mime을 가진 빈 File 하나를 넘긴다', () => {
    const seen: File[] = [];
    canShareDocumentFile({ standalone: true, share: () => Promise.resolve(), canShare: (d) => { seen.push(...(d?.files ?? [])); return true; } }, '견적서.pdf', PDF);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.name).toBe('견적서.pdf');
    expect(seen[0]?.type).toBe(PDF);
  });
});

describe('PDFSHARE 홈 화면 앱 「받기」 → 공유 시트', () => {
  it('PDFSHARE-AC-02 200 → GET 1회 후 share 1회(파일명·type·크기), 링크 기본 동작 막힘·재클릭 없음', async () => {
    const share = stubShareNavigator(() => Promise.resolve());
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(ok);
    const a = pdf();
    const { container } = render(<AttachmentList attachments={[a]} />);
    const clicks = recordClicks();
    fireEvent.click(link(container));
    await flush();
    clicks.stop();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe(`/api/attachments/${a.id}`);
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.credentials).toBe('include');
    expect(init?.cache).toBe('no-store');
    expect(share).toHaveBeenCalledTimes(1);
    const file = share.mock.calls[0]?.[0].files[0];
    expect(file?.name).toBe('견적서.pdf');
    expect(file?.type).toBe(PDF);
    expect(file?.size).toBe(BYTES.length);
    expect(clicks.log).toEqual([true]);
    expect(link(container).getAttribute('aria-busy')).toBeNull();
  });

  it('PDFSHARE-AC-02 파일명이 없으면 대체 이름 + 형식 확장자', async () => {
    const share = stubShareNavigator(() => Promise.resolve());
    vi.spyOn(globalThis, 'fetch').mockImplementation(ok);
    const { container } = render(<AttachmentList attachments={[pdf({ filename: null })]} />);
    fireEvent.click(link(container));
    await flush();
    expect(share.mock.calls[0]?.[0].files[0]?.name).toBe('document.pdf');
  });

  it('PDFSHARE-AC-03 404 → 만료 자리표시자(「받기」 숨김), share 없음', async () => {
    const share = stubShareNavigator(() => Promise.resolve());
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }));
    const { container } = render(<AttachmentList attachments={[pdf()]} />);
    fireEvent.click(link(container));
    await flush();
    expect(share).not.toHaveBeenCalled();
    expect(screen.getByText(ATTACHMENT_COPY.expired)).toBeTruthy();
    expect(container.querySelector('a.doc-download')).toBeNull();
  });

  it('PDFSHARE-AC-04 사용자가 시트를 닫음(AbortError) → 준비 상태 그대로, 문구 없음', async () => {
    stubShareNavigator(() => domError('AbortError'));
    vi.spyOn(globalThis, 'fetch').mockImplementation(ok);
    const { container } = render(<AttachmentList attachments={[pdf()]} />);
    const before = link(container).getAttribute('aria-label');
    fireEvent.click(link(container));
    await flush();
    expect(link(container).getAttribute('aria-label')).toBe(before);
    expect(screen.queryByText(ATTACHMENT_COPY.downloadReady)).toBeNull();
    expect(screen.queryByText(ATTACHMENT_COPY.downloadFailed)).toBeNull();
  });

  it('PDFSHARE-AC-05 NotAllowedError(탭 활성화 만료) → 「다시 눌러 열기」, 2차 탭은 fetch 없이 share', async () => {
    const results = [() => domError('NotAllowedError'), () => Promise.resolve()];
    const share = stubShareNavigator(() => (results.shift() ?? (() => Promise.resolve()))());
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(ok);
    const { container } = render(<AttachmentList attachments={[pdf()]} />);
    fireEvent.click(link(container));
    await flush();
    expect(screen.getByText(ATTACHMENT_COPY.downloadReady)).toBeTruthy();
    expect(link(container).getAttribute('aria-label')).toBe('견적서.pdf 열기, PDF, 1KB');
    const clicks = recordClicks();
    fireEvent.click(link(container));
    await flush();
    clicks.stop();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledTimes(2);
    expect(share.mock.calls[1]?.[0].files[0]?.name).toBe('견적서.pdf');
    expect(clicks.log).toEqual([true]);
    expect(screen.queryByText(ATTACHMENT_COPY.downloadReady)).toBeNull();
    expect(link(container).getAttribute('aria-label')).toBe('견적서.pdf 받기, PDF, 1KB');
  });

  it.each([
    ['네트워크 오류', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['500', () => Promise.resolve(new Response(null, { status: 500 }))],
  ])('PDFSHARE-AC-06 %s → 「받지 못했습니다」, 다시 누르면 다시 받는다', async (_n, impl) => {
    const share = stubShareNavigator(() => Promise.resolve());
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(impl).mockImplementation(ok);
    const { container } = render(<AttachmentList attachments={[pdf()]} />);
    fireEvent.click(link(container));
    await flush();
    expect(screen.getByText(ATTACHMENT_COPY.downloadFailed)).toBeTruthy();
    expect(share).not.toHaveBeenCalled();
    fireEvent.click(link(container));
    await flush();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(share).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(ATTACHMENT_COPY.downloadFailed)).toBeNull();
  });

  it('PDFSHARE-AC-06 share의 그 밖 오류(TypeError) → 「받지 못했습니다」', async () => {
    stubShareNavigator(() => Promise.reject(new TypeError('bad')));
    vi.spyOn(globalThis, 'fetch').mockImplementation(ok);
    const { container } = render(<AttachmentList attachments={[pdf()]} />);
    fireEvent.click(link(container));
    await flush();
    expect(screen.getByText(ATTACHMENT_COPY.downloadFailed)).toBeTruthy();
  });

  it('PDFSHARE-AC-07 받는 중 중복 탭 → fetch 1회, aria-busy·접근 이름 「, 받는 중」', async () => {
    stubShareNavigator(() => Promise.resolve());
    let resolve!: (r: Response) => void;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>((r) => {
      resolve = r;
    }));
    const { container } = render(<AttachmentList attachments={[pdf()]} />);
    fireEvent.click(link(container));
    await flush();
    expect(link(container).getAttribute('aria-busy')).toBe('true');
    expect(link(container).getAttribute('aria-label')).toBe(`견적서.pdf 받기, PDF, 1KB, ${ATTACHMENT_COPY.downloading}`);
    const clicks = recordClicks();
    fireEvent.click(link(container));
    clicks.stop();
    expect(clicks.log).toEqual([true]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    resolve(new Response(BYTES, { status: 200 }));
    await flush();
    expect(link(container).getAttribute('aria-busy')).toBeNull();
  });

  it('PDFSHARE-AC-08 받는 중 언마운트 → 요청 abort', async () => {
    stubShareNavigator(() => Promise.resolve());
    let signal: AbortSignal | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation((_u, init) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    const { container, unmount } = render(<AttachmentList attachments={[pdf()]} />);
    fireEvent.click(link(container));
    await flush();
    expect(signal?.aborted).toBe(false);
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it.each([
    ['standalone 아님', { standalone: false, canShare: true }],
    ['canShare(files)=false', { standalone: true, canShare: false }],
  ])('PDFSHARE-AC-09 %s → 기존 HEAD 만료 확인 경로(share 없음)', async (_n, opts) => {
    const share = stubShareNavigator(() => Promise.resolve(), opts);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const { container } = render(<AttachmentList attachments={[pdf()]} />);
    const clicks = recordClicks();
    fireEvent.click(link(container));
    await flush();
    clicks.stop();
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe('HEAD');
    expect(share).not.toHaveBeenCalled();
    expect(clicks.log).toEqual([true, false]);
  });
});

describe('PDFSHARE-AC-10 상태 안내 live region은 미리 마운트(WAI-ARIA live region — 리뷰 P2)', () => {
  const statusOf = (c: HTMLElement) => within(c).getByRole('status');

  it.each([
    ['네트워크 오류(받기 실패)', () => Promise.reject(new TypeError('Failed to fetch')), () => Promise.resolve(), ATTACHMENT_COPY.downloadFailed],
    ['NotAllowedError(다시 눌러 열기)', ok, () => domError('NotAllowedError'), ATTACHMENT_COPY.downloadReady],
  ])('%s: 클릭 전 빈 status가 있고, 같은 노드에 문구가 들어간다', async (_n, fetchImpl, shareImpl, text) => {
    stubShareNavigator(shareImpl);
    vi.spyOn(globalThis, 'fetch').mockImplementation(fetchImpl);
    const { container } = render(<AttachmentList attachments={[pdf()]} />);
    const before = statusOf(container);
    expect(before.textContent).toBe('');
    fireEvent.click(link(container));
    await flush();
    expect(statusOf(container)).toBe(before);
    expect(before.textContent).toBe(text);
  });

  it('받기 실패 상태 「받기」 접근 이름 끝에 「, 받지 못했습니다」', async () => {
    stubShareNavigator(() => Promise.resolve());
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')));
    const { container } = render(<AttachmentList attachments={[pdf()]} />);
    fireEvent.click(link(container));
    await flush();
    expect(link(container).getAttribute('aria-label')).toBe(`견적서.pdf 받기, PDF, 1KB, ${ATTACHMENT_COPY.downloadFailed}`);
  });

  it('만료 카드에는 status가 없다', () => {
    const { container } = render(<AttachmentList attachments={[pdf({ expired: true })]} />);
    expect(within(container).queryByRole('status')).toBeNull();
  });
});
