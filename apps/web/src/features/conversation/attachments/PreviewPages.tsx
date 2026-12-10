import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { ATTACHMENT_COPY, DOCUMENT_PREVIEW_COPY } from '../../../ui/copy.js';
import { previewPageUrl } from './attachment-url.js';
import type { PreviewPage } from './preview-state.js';
import { largestVisiblePage } from './preview-status.js';

/** 보이는 면적 갱신 단계(IntersectionObserver threshold) — 0, 0.1 … 1. */
const VISIBLE_STEPS = Object.freeze(Array.from({ length: 11 }, (_, i) => i / 10));

function pageNoOf(el: Element): number {
  return Number((el as HTMLElement).dataset['page']);
}

function withPage(set: ReadonlySet<number>, n: number, on: boolean): ReadonlySet<number> {
  const next = new Set(set);
  if (on) next.add(n);
  else next.delete(n);
  return next;
}

interface Observed {
  readonly near: ReadonlySet<number>;
  readonly slots: RefObject<Map<number, HTMLElement>>;
}

/**
 * 페이지 지연 로드·현재 페이지(UI_STATES §2-21-2): 처음엔 1쪽만, 이후 본문 영역 기준 `rootMargin` 위아래 화면 1장 안에 들어온 쪽만 요청한다.
 * 현재 페이지 = 본문 영역에서 보이는 면적이 가장 큰 쪽. IntersectionObserver가 없으면(구형) 모든 쪽을 두고 브라우저 `loading="lazy"`에 맡긴다.
 */
function useObservedPages(root: RefObject<HTMLElement | null>, pages: readonly PreviewPage[], onCurrent: (n: number) => void): Observed {
  const slots = useRef(new Map<number, HTMLElement>());
  const [near, setNear] = useState<ReadonlySet<number>>(() => new Set([1]));
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      setNear(new Set(pages.map((p) => p.pageNo)));
      return undefined;
    }
    const options = { root: root.current };
    const loader = new IntersectionObserver(
      (entries) => {
        const seen = entries.filter((e) => e.isIntersecting).map((e) => pageNoOf(e.target));
        if (seen.length > 0) setNear((prev) => new Set([...prev, ...seen]));
      },
      { ...options, rootMargin: '100% 0px' },
    );
    const areas = new Map<number, number>();
    const viewer = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => areas.set(pageNoOf(e.target), e.isIntersecting ? e.intersectionRect.width * e.intersectionRect.height : 0));
        const best = largestVisiblePage(areas);
        if (best !== null) onCurrent(best);
      },
      { ...options, threshold: [...VISIBLE_STEPS] },
    );
    slots.current.forEach((el) => {
      loader.observe(el);
      viewer.observe(el);
    });
    return () => {
      loader.disconnect();
      viewer.disconnect();
    };
  }, [root, pages, onCurrent]);
  return { near, slots };
}

/**
 * 본문 영역 폭이 바뀌면(회전·창 크기, QA P3-1) 직전 현재 쪽의 머리로 되돌린다 — 쪽 이미지는 폭에 비례해 커지는데 scrollTop은 그대로라 다른 쪽이 보였다.
 * 첫 알림(관찰 시작)과 같은 폭은 건드리지 않는다. `scrollIntoView`는 대화상자·창까지 굴릴 수 있어 본문 영역 scrollTop만 고친다. ResizeObserver가 없으면 아무것도 안 한다.
 */
function useKeepPageOnResize(root: RefObject<HTMLElement | null>, slots: RefObject<Map<number, HTMLElement>>, current: RefObject<number>): void {
  useEffect(() => {
    const el = root.current;
    if (el === null || typeof ResizeObserver === 'undefined') return undefined;
    let width: number | null = null;
    const observer = new ResizeObserver((entries) => {
      const next = entries[entries.length - 1]?.contentRect.width;
      if (next === undefined || next === width) return;
      const first = width === null;
      width = next;
      const slot = slots.current.get(current.current);
      if (first || slot === undefined) return;
      el.scrollTop += slot.getBoundingClientRect().top - el.getBoundingClientRect().top;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [root, slots, current]);
}

/** 자리 확보용 빈 그림 — 속성 width·height·viewBox만으로 서버 페이지 비율을 갖는다(인라인 style 0, CSP style-src 'self'). */
function PageShape({ page, className }: { readonly page: PreviewPage; readonly className: string }) {
  return <svg className={className} width={page.width} height={page.height} viewBox={`0 0 ${page.width} ${page.height}`} aria-hidden="true" focusable="false" />;
}

export interface PreviewPagesProps {
  readonly attachmentId: string;
  readonly name: string;
  readonly pageCount: number;
  readonly truncated: boolean;
  readonly pages: readonly PreviewPage[];
  /** IntersectionObserver root = 본문 영역(스크롤 컨테이너). */
  readonly root: RefObject<HTMLElement | null>;
  readonly onCurrent: (n: number) => void;
  /** 실패한 페이지 수(0이면 전부 정상) — 뷰어가 `partial` 판정에 쓴다. */
  readonly onFailures: (count: number) => void;
  /** 쪽 이미지 오류(상태 코드 모름) — 뷰어가 만료인지 `/preview`로 재확인한다. */
  readonly onPageError: () => void;
}

/**
 * 이미지형 본문(UI_STATES §2-21-2): 서버 PNG를 `<img src>`로 직접(바이트를 JS로 받지 않음 — B7), alt G-182, `loading="lazy"` `decoding="async"`,
 * width·height = 서버 페이지 크기(자리 비율 → 레이아웃 이동 0). 한 쪽 실패 → 그 자리만 G-191 + 「다시 시도」(그 쪽만 다시 요청).
 * `truncated`면 마지막 쪽 뒤 G-183 안내. 참고 출처: 일반 관념(이미지 지연 로드).
 */
export function PreviewPages({ attachmentId, name, pageCount, truncated, pages, root, onCurrent, onFailures, onPageError }: PreviewPagesProps) {
  const current = useRef(1);
  const track = useCallback(
    (n: number) => {
      current.current = n;
      onCurrent(n);
    },
    [onCurrent],
  );
  const { near, slots } = useObservedPages(root, pages, track);
  useKeepPageOnResize(root, slots, current);
  const [failed, setFailed] = useState<ReadonlySet<number>>(() => new Set());
  const [attempts, setAttempts] = useState<ReadonlyMap<number, number>>(() => new Map());
  useEffect(() => onFailures(failed.size), [failed, onFailures]);
  const retryPage = (n: number) => {
    slots.current.get(n)?.focus();
    setFailed((prev) => withPage(prev, n, false));
    setAttempts((prev) => new Map(prev).set(n, (prev.get(n) ?? 0) + 1));
  };
  return (
    <div className="doc-preview-pages">
      {pages.map((page) => {
        const n = page.pageNo;
        return (
          <div
            key={n}
            className="doc-preview-page"
            data-page={n}
            tabIndex={-1}
            ref={(el) => {
              if (el === null) slots.current.delete(n);
              else slots.current.set(n, el);
            }}
          >
            {failed.has(n) ? (
              <div className="doc-preview-page-failed">
                <PageShape page={page} className="doc-preview-page-shape" />
                <div className="doc-preview-page-failed-body">
                  <p>{DOCUMENT_PREVIEW_COPY.pageFailed(n)}</p>
                  <button type="button" className="btn btn-secondary" onClick={() => retryPage(n)}>
                    {ATTACHMENT_COPY.retry}
                  </button>
                </div>
              </div>
            ) : near.has(n) ? (
              <img
                key={attempts.get(n) ?? 0}
                className="doc-preview-page-img"
                src={previewPageUrl(attachmentId, n)}
                alt={DOCUMENT_PREVIEW_COPY.pageAlt(name, n)}
                width={page.width}
                height={page.height}
                loading="lazy"
                decoding="async"
                onError={() => {
                  setFailed((prev) => withPage(prev, n, true));
                  onPageError();
                }}
              />
            ) : (
              <PageShape page={page} className="skeleton doc-preview-page-shape" />
            )}
          </div>
        );
      })}
      {truncated && (
        <p role="note" className="doc-preview-note">
          {DOCUMENT_PREVIEW_COPY.truncatedPages(pageCount)}
        </p>
      )}
    </div>
  );
}
