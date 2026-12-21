import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ATTACHMENT_FILENAME_FALLBACK_STEM, PREVIEW_HTML_MAX_BYTES, PREVIEW_HTML_MIME, isAttachmentHwpMime, type AttachmentView } from '../../../../../../packages/shared/src/index.js';
import type { ActionFailure } from '../../../data/index.js';
import { ATTACHMENT_COPY, DIALOG_CLOSE_LABEL, DOCUMENT_PREVIEW_COPY, documentOriginalName } from '../../../ui/copy.js';
import { Dialog, DialogFrame } from '../../../ui/Dialog.js';
import { CloseIcon } from '../../../ui/icons.js';
import { isRetryable, prefixedFailureText } from '../../spaces/index.js';
import { formatBytes } from './composer-upload.js';
import type { CsvTable } from './csv-parse.js';
import { renderUrl } from './attachment-url.js';
import { DownloadIcon } from './DownloadIcon.js';
import { documentFormat, documentKindLabel } from './file-kinds.js';
import { FileKindTile } from './FileKindTile.js';
import { HTML_FIT_WIDTH, useContentWidth, type HtmlSizeMode } from './html-fit.js';
import { previewKindOf, type HtmlViewMode } from './preview-load.js';
import { ImageZoomControls } from './ImageZoom.js';
import { captureSpot, PreviewPages, restoreSpot, type SpotKeeper } from './PreviewPages.js';
import type { PreviewContent, PreviewState } from './preview-state.js';
import { useDocumentPreview } from './use-document-preview.js';
import { usePagesZoom, type PagesZoomLayout } from './use-pages-zoom.js';
import { useHtmlSnapshot, type HtmlSnapshot, type RequestSnapshot } from './use-html-snapshot.js';
import { downloadLabel, useDocumentDownload } from './use-document-download.js';
import { useSplitLostFocus } from './use-split-lost-focus.js';
import './doc-preview.css';

export type { PreviewContent, PreviewState, UnavailableCode } from './preview-state.js';

function failedText(failure: ActionFailure): string {
  return prefixedFailureText(DOCUMENT_PREVIEW_COPY.failed, DOCUMENT_PREVIEW_COPY.unconfirmed, failure);
}

/** 종료 상태 낭독 문장(§2-21-7): `converting`을 거친 준비 완료만 G-193, 처음부터 ready면 낭독 0. */
export function previewAnnouncement(state: PreviewState, viaConverting: boolean): string {
  switch (state.name) {
    case 'converting':
      return DOCUMENT_PREVIEW_COPY.converting;
    case 'ready':
    case 'partial':
      return viaConverting ? DOCUMENT_PREVIEW_COPY.ready : '';
    case 'unavailable':
      return DOCUMENT_PREVIEW_COPY.unavailable[state.code][0];
    case 'expired':
      return ATTACHMENT_COPY.expired;
    case 'busy':
      return DOCUMENT_PREVIEW_COPY.busy;
    case 'failed':
      return failedText(state.failure);
    default:
      return '';
  }
}

function CsvView({ table, bytesTruncated }: { readonly table: CsvTable; readonly bytesTruncated: boolean }) {
  const width = Math.max(table.header.length, ...table.body.map((r) => r.length), 0);
  const cols = Array.from({ length: width }, (_, c) => c);
  const cellClass = (c: number) => (table.numeric[c] === true ? 'doc-preview-num' : undefined);
  return (
    <>
      {(bytesTruncated || table.truncatedRows || table.truncatedCols) && (
        <p role="note" className="doc-preview-note">
          {DOCUMENT_PREVIEW_COPY.truncatedTable(table.truncatedRows, table.truncatedCols, bytesTruncated)}
        </p>
      )}
      <table className="doc-preview-table">
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c} scope="col" className={cellClass(c)}>
                {table.header[c] ?? ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.body.map((row, r) => (
            <tr key={r}>
              {cols.map((c) => (
                <td key={c} className={cellClass(c)}>
                  {row[c] ?? ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

interface PagesHooks {
  readonly attachmentId: string;
  readonly name: string;
  readonly root: RefObject<HTMLElement | null>;
  readonly onCurrent: (n: number) => void;
  readonly onFailures: (count: number) => void;
  readonly onPageError: () => void;
  readonly zoom: PagesZoomLayout | null;
  readonly keeper: RefObject<SpotKeeper>;
  readonly decidedWidth: () => number;
}

/**
 * 정화 HTML 보기(ADR-005 §7 D1, TRD §6-1-2 (7)): `/render`를 같은 출처 iframe으로 — `sandbox=""`(허용 토큰 0: 스크립트·폼·팝업·같은 출처 권한 없음),
 * `referrerpolicy="no-referrer"`, 이름 G-190 「{파일명} 미리보기」. 크기·바탕은 `.doc-preview-frame`(인라인 style 0 — CSP style-src 'self').
 * 잘린 HTML은 그리지 않는다 — `PREVIEW_HTML_MAX_BYTES` 초과는 서버가 `too_large`(G-197)로 답한다.
 * 키보드(QA P1-1): Tab으로 들어가고 나오는 길은 `DialogFrame` 보초가 Dialog 트랩에 잇는다. iframe 안 Esc는 부모에 닿지 않으므로(플랫폼 한계)
 * 그 안내 G-198을 숨긴 설명(`aria-describedby`)으로 붙인다. 좁은 화면 「실제 크기」도 이 iframe 그대로(변형 없는 본문 폭 — UI_STATES §2-21-5).
 */
function HtmlFrame({ attachmentId, name }: { readonly attachmentId: string; readonly name: string }) {
  const hintId = useId();
  const split = useContext(SplitViewer);
  const frame = (
    <iframe
      className="doc-preview-frame"
      src={renderUrl(attachmentId)}
      sandbox=""
      referrerPolicy="no-referrer"
      loading="lazy"
      title={DOCUMENT_PREVIEW_COPY.region(name)}
      aria-describedby={hintId}
    />
  );
  return (
    <>
      {split ? frame : <DialogFrame>{frame}</DialogFrame>}
      <p id={hintId} hidden>
        {DOCUMENT_PREVIEW_COPY.frameKeyboardHint}
      </p>
    </>
  );
}

/**
 * 모달 뷰어의 포커스 소실 복구(UI_STATES §2-21-3 만료 행 「포커스: 본문 영역 유지」). 「받기」·보기 전환이 사라지면 `Dialog`의 안전망은 상자(`.dialog-viewer`)로 보내므로,
 * 본문 영역으로 보내는 분할과 같은 판정(`useSplitLostFocus`)을 모달에도 건다. `Dialog`의 자식이라 이 관찰자가 `Dialog`의 것보다 먼저 만들어져(자식 effect 먼저)
 * 같은 변경 묶음에서 먼저 실행된다 — 본문 영역이 포커스를 받으면 `Dialog`의 판정(BODY·추적 요소일 때만)은 건드리지 않는다. `ui/` 무수정.
 */
function ModalLostFocus({ body }: { readonly body: RefObject<HTMLElement | null> }) {
  const box = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    box.current = body.current?.closest<HTMLElement>('[role="dialog"]') ?? null;
  }, [body]);
  useSplitLostFocus(box, body);
  return null;
}

/** 분할(비모달) 뷰어 안이면 true — 트랩이 없으니 iframe 보초(`DialogFrame`)를 두지 않는다(보초가 빈 Tab 정지점으로 남음). */
const SplitViewer = createContext(false);

function ContentView({ state, pages }: { readonly state: Extract<PreviewState, { readonly content: PreviewContent }>; readonly pages: PagesHooks }) {
  const { content } = state;
  if (content.kind === 'csv') return <CsvView table={content.table} bytesTruncated={content.bytesTruncated} />;
  if (content.kind === 'pages') return <PreviewPages {...pages} pageCount={content.pageCount} truncated={content.truncated} pages={content.pages} />;
  if (content.kind === 'html') return <HtmlFrame attachmentId={pages.attachmentId} name={pages.name} />;
  return (
    <>
      <pre className="doc-preview-text">{content.text}</pre>
      {state.name === 'partial' && (
        <p role="note" className="doc-preview-note">
          {DOCUMENT_PREVIEW_COPY.truncatedText}
        </p>
      )}
    </>
  );
}

function Center({ cause, hint, children }: { readonly cause: string; readonly hint?: string; readonly children?: ReactNode }) {
  return (
    <div className="doc-preview-center">
      <p className="doc-preview-cause">{cause}</p>
      {hint !== undefined && <p className="doc-preview-hint">{hint}</p>}
      {children}
    </div>
  );
}

export interface DocumentPreviewViewProps {
  readonly attachment: AttachmentView;
  /**
   * 분할 자리(UI_STATES §2-21 A′): wide·스레드 열림이면 셸이 넘기는 셸 안 슬롯 — 뷰어를 Dialog 대신 비모달 영역으로 그 안에 그린다.
   * 없으면(null·생략) 지금처럼 `Dialog` 모달.
   */
  readonly splitSlot?: HTMLElement | null;
  readonly state: PreviewState;
  readonly announce: string;
  readonly onRetry: () => void;
  /** `pointer`가 true면 분할 「닫기」를 마우스·터치로 누른 것(키보드 Enter/Space·Esc는 아님) — 닫힘 포커스 복귀가 스레드 스크롤을 건드리지 않게 한다. */
  readonly onClose: (pointer?: boolean) => void;
  /** 「받기」 HEAD 확인·공유 경로가 만료를 알게 됨. */
  readonly onGone?: () => void;
  /** 쪽 이미지 오류 — 컨테이너가 `/preview`를 1회 재확인한다(§2-21-3 페이지 404 행). */
  readonly onPageError?: () => void;
  /** HTML 첨부의 보기 방식(G-196). 없으면 보기 전환을 그리지 않는다(HTML이 아닌 형식). */
  readonly htmlMode?: HtmlViewMode;
  readonly onHtmlMode?: (mode: HtmlViewMode) => void;
  /** 좁은 화면 「전체 보기」 스냅샷(ADR-005 §7 D1-a). 없으면(HTML 아님·요청 경로 없음) 「보기 크기」 전환을 그리지 않는다. */
  readonly snapshot?: HtmlSnapshot;
}

const HTML_VIEW_MODES: readonly HtmlViewMode[] = Object.freeze(['render', 'source']);
const HTML_SIZE_MODES: readonly HtmlSizeMode[] = Object.freeze(['actual', 'pages']);
/** 스냅샷 진행·준비 상태(그 밖 = 실패: unavailable·failed·busy·expired). */
const SNAPSHOT_LIVE: ReadonlySet<PreviewState['name']> = new Set(['loading', 'converting', 'ready', 'partial']);

/** G-195 안내 종류 — LibreOffice가 다시 그린 형식(Office·HWP)과 정화 HTML(외부 자원·스크립트·링크 미표시). PDF는 원본 그대로라 null. */
function conversionNoteOf(mime: string): string | null {
  if (mime === 'application/pdf') return null;
  if (mime === PREVIEW_HTML_MIME) return DOCUMENT_PREVIEW_COPY.conversionNote.html;
  if (isAttachmentHwpMime(mime)) return DOCUMENT_PREVIEW_COPY.conversionNote.hwp;
  return previewKindOf(mime) === 'pages' ? DOCUMENT_PREVIEW_COPY.conversionNote.office : null;
}

/** HTML 보기 전환(UI_STATES §2-21-2 HTML 행, G-196): 두 버튼 `aria-pressed`. 본문 영역 밖(머리 아래 줄)이라 전환해도 누른 버튼의 포커스가 남는다. */
function HtmlViewToggle({ mode, onMode }: { readonly mode: HtmlViewMode; readonly onMode: (mode: HtmlViewMode) => void }) {
  return (
    <div className="doc-preview-view" role="group" aria-label={DOCUMENT_PREVIEW_COPY.viewMode.group}>
      {HTML_VIEW_MODES.map((m) => (
        <button key={m} type="button" className="doc-preview-view-btn" aria-pressed={mode === m} onClick={() => onMode(m)}>
          {DOCUMENT_PREVIEW_COPY.viewMode[m]}
        </button>
      ))}
    </div>
  );
}

/** 좁은 화면 HTML 보기 크기 전환(UI_STATES §2-21-2·§2-21-5, G-200·G-201): 「보기 방식」과 같은 `aria-pressed` 두 버튼 묶음, 본문 영역 밖(보조 줄). */
function HtmlSizeToggle({ mode, onMode, fallbackFocus }: { readonly mode: HtmlSizeMode; readonly onMode: (mode: HtmlSizeMode) => void; readonly fallbackFocus: RefObject<HTMLElement | null> }) {
  const group = useRef<HTMLDivElement>(null);
  // W ≥ 기준 폭이 되거나 스냅샷이 실패해 전환이 사라질 때 포커스가 전환 버튼에 있었다면 BODY로 빠지지 않게 본문 영역(대화상자 안)으로 옮긴다.
  useLayoutEffect(() => {
    const el = group.current;
    return () => {
      if (el !== null && el.contains(document.activeElement)) fallbackFocus.current?.focus();
    };
  }, [fallbackFocus]);
  return (
    <div ref={group} className="doc-preview-view" role="group" aria-label={DOCUMENT_PREVIEW_COPY.sizeMode.group}>
      {HTML_SIZE_MODES.map((m) => (
        <button key={m} type="button" className="doc-preview-view-btn" aria-pressed={mode === m} onClick={() => onMode(m)}>
          {DOCUMENT_PREVIEW_COPY.sizeMode[m]}
        </button>
      ))}
    </div>
  );
}

/**
 * CMP-42 DocumentPreview 화면(UI_STATES §2-21): `Dialog size="viewer"` + 머리 [형식 타일][제목·메타][받기][닫기] + 본문 영역 하나.
 * 본문 영역(`.doc-preview-body`)은 모든 상태에서 같은 요소라 포커스가 유지되고, `role="status"`는 열 때부터 마운트한다(§2-21-7).
 */
export function DocumentPreviewView({ attachment, splitSlot = null, state, announce, onRetry, onClose, onGone, onPageError, htmlMode, onHtmlMode, snapshot }: DocumentPreviewViewProps) {
  const body = useRef<HTMLDivElement>(null);
  const name = attachment.filename ?? ATTACHMENT_FILENAME_FALLBACK_STEM;
  const format = documentFormat(attachment.mime, attachment.filename);
  const kind = documentKindLabel(attachment.mime, attachment.filename) ?? '';
  const size = formatBytes(attachment.byte_size);
  const macros = attachment.has_macros === true;
  const download = useDocumentDownload(attachment, onGone ?? (() => undefined));
  const [currentPage, setCurrentPage] = useState(1);
  const [failedPages, setFailedPages] = useState(0);
  // 다시 불러와 본문이 바뀌면(「다시 시도」 → loading → 새 ready) 이전 쪽 실패 수·현재 쪽을 렌더 중에 버린다 — 새 본문 첫 렌더부터 옛 `partial`·쪽 번호 0(review3 P3-1).
  const loaded = 'content' in state ? state.content : null;
  const [shownContent, setShownContent] = useState(loaded);
  if (shownContent !== loaded) {
    setShownContent(loaded);
    setCurrentPage(1);
    setFailedPages(0);
  }
  // 좁은 화면 보기 크기(§2-21-5): 정화 HTML iframe이 보일 때만 본문 영역 content-box 폭을 재고, 서버가 스냅샷을 지원하고(`rendered.snapshot`)
  // 기준 폭보다 좁을 때만 스냅샷을 1회 요청하고 「실제 크기 / 전체 보기」 전환을 보인다. 넓은 화면은 요청·전환 0(지금 동작 그대로).
  const bodyWidth = useContentWidth(body, loaded?.kind === 'html', splitSlot);
  const narrow = loaded?.kind === 'html' && loaded.snapshot && snapshot !== undefined && bodyWidth !== null && bodyWidth < HTML_FIT_WIDTH;
  const requestSnapshot = snapshot?.request;
  useEffect(() => {
    if (narrow) requestSnapshot?.();
  }, [narrow, requestSnapshot]);
  const [sizeMode, setSizeMode] = useState<HtmlSizeMode>('actual');
  const snap = snapshot?.state ?? null;
  // 스냅샷 실패(G-203)면 전환을 숨기고 「실제 크기」(iframe)를 유지한다 — 뷰어 상태(state)는 바꾸지 않는다.
  const snapFailed = narrow && snap !== null && !SNAPSHOT_LIVE.has(snap.name);
  const sizeToggle = narrow && !snapFailed;
  const showPages = sizeToggle && sizeMode === 'pages';
  const snapPages = showPages && snap !== null && 'content' in snap && snap.content.kind === 'pages' ? snap.content : null;
  const pageCount = 'content' in state && state.content.kind === 'pages' ? state.content.pageCount : (snapPages?.pageCount ?? null);
  // 문서 확대(docprev-pages): 페이지 보기(PDF·Office·HWP·HTML 「전체 보기」)가 그려질 때만. 다른 본문(다시 시도·보기 크기 전환)이면 100%로.
  const viewing = state.name === 'ready' || state.name === 'partial';
  const zoomPages = !viewing ? null : showPages ? (snapPages?.pages ?? null) : loaded?.kind === 'pages' ? loaded.pages : null;
  const zoom = usePagesZoom(body, zoomPages, splitSlot);
  const keeper = useRef<SpotKeeper>({ spot: null, due: false });
  // G-195: 페이지 보기·정화 HTML 보기가 보일 때만(변환 중·실패·HTML 원문에는 없음).
  const note = loaded !== null && (loaded.kind === 'pages' || loaded.kind === 'html') ? conversionNoteOf(attachment.mime) : null;
  // G-196: 만료면 원문도 받을 수 없어 전환을 숨긴다(UI_STATES §2-21-2 보조 줄).
  const toggle = htmlMode !== undefined && state.name !== 'expired';
  // G-204(전체 보기 안내)·G-203(스냅샷 실패) — 보조 줄 한 줄.
  const sizeNote = showPages ? DOCUMENT_PREVIEW_COPY.snapshot.note : snapFailed ? DOCUMENT_PREVIEW_COPY.snapshot.failed : null;
  // 페이지 이미지 일부 실패도 `partial`(UI_STATES §2-21-3 부분 행).
  const shownState = state.name === 'ready' && pageCount !== null && failedPages > 0 ? 'partial' : state.name;
  const pagesHooks: PagesHooks = { attachmentId: attachment.id, name, root: body, onCurrent: setCurrentPage, onFailures: setFailedPages, onPageError: onPageError ?? (() => undefined), zoom: zoom.layout, keeper, decidedWidth: zoom.decidedWidth };
  const retry = () => {
    body.current?.focus();
    onRetry();
  };
  // 분할 ↔ 모달 전환(구간 전환·스레드 닫힘)은 감싸개 아래를 다시 마운트한다 — 이 컴포넌트의 상태(보기 크기·현재 쪽)는 남고,
  // 새 본문 영역의 스크롤만 직전 현재 쪽 머리로 되돌린다(자식 PreviewPages의 관찰 시작보다 먼저 — layout effect).
  // 확대 중이면 쪽 머리 대신 보던 자리(쪽 + 쪽 안 비율)로 — 새 --doc-body-w(·상한 하향 배율)가 DOM에 커밋된 직후에만(리뷰 P1-1).
  // 폭 변경(PreviewPages가 due 표시)·분할 전환 모두 이 effect가 커밋을 확인하고 복원한다. 줌 직후(스크롤 이벤트 전)에도 자리를 잡는다(리뷰 P3-3).
  const split = splitSlot !== null;
  const latestView = useRef({ layout: zoom.layout, max: zoom.maxFactor, page: currentPage, decided: zoom.decidedWidth });
  latestView.current = { layout: zoom.layout, max: zoom.maxFactor, page: currentPage, decided: zoom.decidedWidth };
  const shownView = useRef({ split, factor: 1 });
  const zoomWidth = zoom.layout?.bodyWidth ?? null;
  const zoomFactor = zoom.layout?.factor ?? 1;
  useLayoutEffect(() => {
    const root = body.current;
    const { layout, max, page, decided } = latestView.current;
    const splitChanged = shownView.current.split !== split;
    const factorChanged = shownView.current.factor !== zoomFactor;
    shownView.current = { split, factor: zoomFactor };
    const k = keeper.current;
    if (root === null) return;
    if (layout === null) {
      k.due = false;
      k.spot = null;
      const slot = splitChanged ? root.querySelector<HTMLElement>(`[data-page="${page}"]`) : null;
      if (slot !== null) root.scrollTop += slot.getBoundingClientRect().top - root.getBoundingClientRect().top;
      return;
    }
    if (splitChanged) k.due = true;
    if (!k.due) {
      if (factorChanged) k.spot = captureSpot(root);
      return;
    }
    if (decided() !== zoomWidth || layout.factor > max + 1e-6) return;
    k.due = false;
    restoreSpot(root, k.spot);
  }, [split, zoomWidth, zoomFactor]);
  const retryButton = (
    <button type="button" className="btn btn-secondary" onClick={retry}>
      {ATTACHMENT_COPY.retry}
    </button>
  );
  const original = (
    <a className="btn btn-primary doc-preview-original" href={download.href} download="" onClick={download.onClick} aria-label={documentOriginalName(kind, size)}>
      {DOCUMENT_PREVIEW_COPY.downloadOriginal}
    </a>
  );
  const content = (() => {
    switch (state.name) {
      case 'loading':
        return <div className="skeleton doc-preview-skeleton" aria-hidden="true" />;
      case 'converting':
        return (
          <Center cause={DOCUMENT_PREVIEW_COPY.converting} hint={DOCUMENT_PREVIEW_COPY.convertingHint}>
            <span className="doc-preview-spinner" aria-hidden="true" />
          </Center>
        );
      case 'ready':
      case 'partial':
        if (showPages) {
          // 「전체 보기」: 준비되면 기존 페이지 뷰어(지연 로드·alt G-182·20쪽 G-183), 그 전에는 기존 변환 중 자리(G-202).
          if (snapPages !== null) return <PreviewPages {...pagesHooks} pageCount={snapPages.pageCount} truncated={snapPages.truncated} pages={snapPages.pages} />;
          return (
            <Center cause={DOCUMENT_PREVIEW_COPY.snapshot.converting} hint={DOCUMENT_PREVIEW_COPY.snapshot.convertingHint}>
              <span className="doc-preview-spinner" aria-hidden="true" />
            </Center>
          );
        }
        return <ContentView state={state} pages={pagesHooks} />;
      case 'unavailable': {
        const [cause, hint] = DOCUMENT_PREVIEW_COPY.unavailable[state.code];
        return (
          <Center cause={cause} hint={hint}>
            {original}
          </Center>
        );
      }
      case 'expired':
        return <Center cause={ATTACHMENT_COPY.expired} />;
      case 'busy':
        return (
          <Center cause={DOCUMENT_PREVIEW_COPY.busy} hint={DOCUMENT_PREVIEW_COPY.busyHint}>
            {retryButton}
          </Center>
        );
      case 'failed':
        return <Center cause={failedText(state.failure)}>{isRetryable(state.failure) ? retryButton : original}</Center>;
      default:
        return null;
    }
  })();
  const headerStart = format === null ? undefined : <FileKindTile kind={format.kind} ext={format.ext} />;
  const headerActions = (
    <>
      <span className="doc-preview-meta">
        <span>{kind}</span>
        <span aria-hidden="true">·</span>
        <span>{size}</span>
        {macros && <span className="doc-macros">{ATTACHMENT_COPY.macros}</span>}
        {pageCount !== null && (
          <>
            <span aria-hidden="true">·</span>
            <span className="doc-preview-page-of" aria-live="off">
              {DOCUMENT_PREVIEW_COPY.pageOf(currentPage, pageCount)}
            </span>
          </>
        )}
      </span>
      {state.name !== 'expired' && (
        <a
          className="doc-download doc-preview-download"
          href={download.href}
          download=""
          onClick={download.onClick}
          aria-label={downloadLabel(download.shareState, name, kind, size, macros)}
        >
          <DownloadIcon />
          <span className="visually-hidden">{ATTACHMENT_COPY.download}</span>
        </a>
      )}
    </>
  );
  const main = (
    <div className={previewKindOf(attachment.mime) === 'html' ? 'doc-preview doc-preview-html' : 'doc-preview'} data-state={shownState} data-code={state.name === 'unavailable' ? state.code : undefined}>
      <p className="visually-hidden" role="status">
        {announce}
      </p>
      {zoom.enabled && (
        <p className="visually-hidden doc-preview-zoom-status" role="status">
          {zoom.announce}
        </p>
      )}
      {(toggle || note !== null || sizeToggle || sizeNote !== null || zoom.enabled) && (
        <div className="doc-preview-bar">
          {note !== null && <p className="doc-preview-conv-note">{note}</p>}
          {sizeNote !== null && <p className="doc-preview-conv-note">{sizeNote}</p>}
          {toggle && <HtmlViewToggle mode={htmlMode} onMode={onHtmlMode ?? (() => undefined)} />}
          {sizeToggle && <HtmlSizeToggle mode={sizeMode} onMode={setSizeMode} fallbackFocus={body} />}
          {zoom.enabled && <ImageZoomControls zoom={zoom} label={DOCUMENT_PREVIEW_COPY.zoomGroup} fallbackFocus={body} />}
        </div>
      )}
      <div
        ref={body}
        className={zoom.enabled ? 'doc-preview-body doc-preview-body-pages' : 'doc-preview-body'}
        tabIndex={0}
        role="region"
        aria-label={DOCUMENT_PREVIEW_COPY.region(name)}
        aria-busy={state.name === 'loading' ? true : undefined}
        onKeyDown={zoom.enabled ? zoom.onBodyKeyDown : undefined}
      >
        {content}
      </div>
    </div>
  );
  if (splitSlot !== null) {
    return createPortal(
      <SplitFrame title={name} onClose={onClose} initialFocus={body} headerStart={headerStart} headerActions={headerActions}>
        <SplitViewer.Provider value>{main}</SplitViewer.Provider>
      </SplitFrame>,
      splitSlot,
    );
  }
  return createPortal(
    <Dialog title={name} size="viewer" onClose={(e?: { readonly detail?: number }) => onClose((e?.detail ?? 0) > 0)} initialFocus={body} headerStart={headerStart} headerActions={headerActions}>
      {main}
      <ModalLostFocus body={body} />
    </Dialog>,
    document.body,
  );
}

interface SplitFrameProps {
  readonly title: string;
  readonly onClose: (pointer?: boolean) => void;
  readonly initialFocus: RefObject<HTMLElement | null>;
  readonly headerStart: ReactNode;
  readonly headerActions: ReactNode;
  readonly children: ReactNode;
}

/**
 * 분할 감싸개(UI_STATES §2-21 A′, docprev-split): 스레드 옆 비모달 영역 — 트랩·배경 inert·스크롤 잠금 없음(덮인 사이드바·본문 inert는 셸 몫).
 * 머리는 Dialog 머리와 같은 마크업·클래스(`.dialog-viewer > .dialog-header` 규칙 공유). 열 때 본문 영역으로 포커스 —
 * 모달에서 바뀐 경우 Dialog 정리(트리거 복귀, passive)가 끝난 뒤여야 하므로 passive effect. 영역 안 Esc(IME 조합 제외)·「닫기」 = onClose.
 * 스레드 패널 안 키는 이 영역을 거치지 않는다(스레드 규칙 그대로). 영역은 tabIndex -1 — 포커스할 수 없는 곳을 눌러도 영역이 포커스를 받아 Esc가 닿는다.
 * 이름은 머리 제목(aria-labelledby) — 안쪽 본문 영역 이름(「파일명 미리보기」)과 겹치지 않는다. 포커스 요소가 사라지면 본문 영역으로(useSplitLostFocus).
 */
function SplitFrame({ title, onClose, initialFocus, headerStart, headerActions, children }: SplitFrameProps) {
  const frame = useRef<HTMLElement>(null);
  const titleId = useId();
  useSplitLostFocus(frame, initialFocus);
  useEffect(() => {
    initialFocus.current?.focus();
  }, [initialFocus]);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (!(e.target instanceof Node) || !e.currentTarget.contains(e.target)) return;
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    e.stopPropagation();
    onClose();
  };
  return (
    <section ref={frame} className="doc-preview-split dialog-viewer" role="region" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="dialog-header">
        {headerStart}
        <h2 id={titleId} className="dialog-title">
          {title}
        </h2>
        {headerActions}
        <button type="button" className="dialog-close" aria-label={DIALOG_CLOSE_LABEL} title={DIALOG_CLOSE_LABEL} onClick={(e) => onClose(e.detail > 0)}>
          <CloseIcon />
        </button>
      </div>
      {children}
    </section>
  );
}

/** CMP-42 컨테이너: 상태 훅 + 낭독. 닫을 때 만료로 끝났는지 알린다(카드가 만료 자리표시자로 바뀌고 포커스는 작성기로 — §2-21-3). */
export function DocumentPreview({
  attachment,
  splitSlot = null,
  onClose,
  requestSnapshot,
}: {
  readonly attachment: AttachmentView;
  /** 분할 자리(셸 안 슬롯) — 있으면 비모달 분할, 없으면 모달. 바뀌어도 이 컨테이너(상태·요청)는 그대로다. */
  readonly splitSlot?: HTMLElement | null;
  readonly onClose: (expired: boolean, pointer?: boolean) => void;
  /** 좁은 화면 HTML 스냅샷 요청(데이터 경계). 없으면 「보기 크기」 전환 0. */
  readonly requestSnapshot?: RequestSnapshot | undefined;
}) {
  const html = previewKindOf(attachment.mime) === 'html';
  // 정화 입력 상한을 넘는 HTML은 잘라 그리지 않는다 — 「원문」(앞 1 MiB)으로 열고, 「미리보기」를 누르면 서버 too_large 안내(G-197).
  const [htmlMode, setHtmlMode] = useState<HtmlViewMode>(() => (attachment.byte_size > PREVIEW_HTML_MAX_BYTES ? 'source' : 'render'));
  const { state, retry, markGone, recheckPages } = useDocumentPreview(attachment, htmlMode);
  const snapshot = useHtmlSnapshot(attachment.id, html ? requestSnapshot : undefined);
  const [viaConverting, setViaConverting] = useState(false);
  useEffect(() => {
    if (state.name === 'converting') setViaConverting(true);
    else if (state.name === 'loading') setViaConverting(false);
  }, [state.name]);
  return (
    <DocumentPreviewView
      attachment={attachment}
      splitSlot={splitSlot}
      state={state}
      announce={previewAnnouncement(state, viaConverting || state.name === 'converting')}
      onRetry={retry}
      onGone={markGone}
      onPageError={recheckPages}
      {...(html ? { htmlMode, onHtmlMode: setHtmlMode } : {})}
      {...(snapshot === undefined ? {} : { snapshot })}
      onClose={(pointer) => onClose(state.name === 'expired', pointer === true)}
    />
  );
}
