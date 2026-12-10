import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ATTACHMENT_FILENAME_FALLBACK_STEM, PREVIEW_HTML_MAX_BYTES, PREVIEW_HTML_MIME, isAttachmentHwpMime, type AttachmentView } from '../../../../../../packages/shared/src/index.js';
import type { ActionFailure } from '../../../data/index.js';
import { ATTACHMENT_COPY, DOCUMENT_PREVIEW_COPY, documentOriginalName } from '../../../ui/copy.js';
import { Dialog, DialogFrame } from '../../../ui/Dialog.js';
import { isRetryable, prefixedFailureText } from '../../spaces/index.js';
import { formatBytes } from './composer-upload.js';
import type { CsvTable } from './csv-parse.js';
import { renderUrl } from './attachment-url.js';
import { DownloadIcon } from './DownloadIcon.js';
import { documentFormat, documentKindLabel } from './file-kinds.js';
import { FileKindTile } from './FileKindTile.js';
import { HTML_FIT_WIDTH, fitScale, useContentWidth, type HtmlFitMode } from './html-fit.js';
import { previewKindOf, type HtmlViewMode } from './preview-load.js';
import { PreviewPages } from './PreviewPages.js';
import type { PreviewContent, PreviewState } from './preview-state.js';
import { useDocumentPreview } from './use-document-preview.js';
import { downloadLabel, useDocumentDownload } from './use-document-download.js';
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
}

/**
 * 정화 HTML 보기(ADR-005 §7 D1, TRD §6-1-2 (7)): `/render`를 같은 출처 iframe으로 — `sandbox=""`(허용 토큰 0: 스크립트·폼·팝업·같은 출처 권한 없음),
 * `referrerpolicy="no-referrer"`, 이름 G-190 「{파일명} 미리보기」. 크기·바탕은 `.doc-preview-frame`(인라인 style 0 — CSP style-src 'self').
 * 잘린 HTML은 그리지 않는다 — `PREVIEW_HTML_MAX_BYTES` 초과는 서버가 `too_large`(G-197)로 답한다.
 * 키보드(QA P1-1): Tab으로 들어가고 나오는 길은 `DialogFrame` 보초가 Dialog 트랩에 잇는다. iframe 안 Esc는 부모에 닿지 않으므로(플랫폼 한계)
 * 그 안내 G-198을 숨긴 설명(`aria-describedby`)으로 붙인다.
 * 좁은 화면 맞춤 보기(UI_STATES §2-21-5, docprev-fit): `fit`이 있으면 래퍼 `data-fit` + CSS 사용자 정의 속성(`--doc-scale`·`--doc-fit-width`)을
 * CSSOM `setProperty`로만 넣는다 — style 속성 마크업이 아니라 CSP style-src 'self'가 막지 않는다. 문서 내용·정화 결과는 건드리지 않는다.
 */
function HtmlFrame({ attachmentId, name, fit }: { readonly attachmentId: string; readonly name: string; readonly fit: HtmlFit | null }) {
  const hintId = useId();
  const box = useRef<HTMLDivElement>(null);
  const scale = fit !== null && fit.mode === 'fit' ? fit.scale : null;
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    if (scale === null) {
      el.style.removeProperty('--doc-scale');
      el.style.removeProperty('--doc-fit-width');
      return;
    }
    el.style.setProperty('--doc-scale', String(scale));
    el.style.setProperty('--doc-fit-width', `${HTML_FIT_WIDTH}px`);
  }, [scale]);
  return (
    <div ref={box} className="doc-preview-fit" data-fit={fit?.mode}>
      <DialogFrame>
        <iframe
          className="doc-preview-frame"
          src={renderUrl(attachmentId)}
          sandbox=""
          referrerPolicy="no-referrer"
          loading="lazy"
          title={DOCUMENT_PREVIEW_COPY.region(name)}
          aria-describedby={hintId}
        />
      </DialogFrame>
      <p id={hintId} hidden>
        {DOCUMENT_PREVIEW_COPY.frameKeyboardHint}
      </p>
    </div>
  );
}

/** 좁은 화면 맞춤 보기 상태 — 본문 영역 폭이 `HTML_FIT_WIDTH` 이상이면 null(지금 동작 그대로). */
interface HtmlFit {
  readonly scale: number;
  readonly mode: HtmlFitMode;
}

function ContentView({ state, pages, fit }: { readonly state: Extract<PreviewState, { readonly content: PreviewContent }>; readonly pages: PagesHooks; readonly fit: HtmlFit | null }) {
  const { content } = state;
  if (content.kind === 'csv') return <CsvView table={content.table} bytesTruncated={content.bytesTruncated} />;
  if (content.kind === 'pages') return <PreviewPages {...pages} pageCount={content.pageCount} truncated={content.truncated} pages={content.pages} />;
  if (content.kind === 'html') return <HtmlFrame attachmentId={pages.attachmentId} name={pages.name} fit={fit} />;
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
  readonly state: PreviewState;
  readonly announce: string;
  readonly onRetry: () => void;
  readonly onClose: () => void;
  /** 「받기」 HEAD 확인·공유 경로가 만료를 알게 됨. */
  readonly onGone?: () => void;
  /** 쪽 이미지 오류 — 컨테이너가 `/preview`를 1회 재확인한다(§2-21-3 페이지 404 행). */
  readonly onPageError?: () => void;
  /** HTML 첨부의 보기 방식(G-196). 없으면 보기 전환을 그리지 않는다(HTML이 아닌 형식). */
  readonly htmlMode?: HtmlViewMode;
  readonly onHtmlMode?: (mode: HtmlViewMode) => void;
}

const HTML_VIEW_MODES: readonly HtmlViewMode[] = Object.freeze(['render', 'source']);
const HTML_FIT_MODES: readonly HtmlFitMode[] = Object.freeze(['fit', 'actual']);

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

/** 좁은 화면 HTML 보기 크기 전환(UI_STATES §2-21-2·§2-21-5, G-200): 「보기 방식」과 같은 `aria-pressed` 두 버튼 묶음, 본문 영역 밖(보조 줄). */
function HtmlFitToggle({ mode, onMode, fallbackFocus }: { readonly mode: HtmlFitMode; readonly onMode: (mode: HtmlFitMode) => void; readonly fallbackFocus: RefObject<HTMLElement | null> }) {
  const group = useRef<HTMLDivElement>(null);
  // W ≥ 기준 폭이 되어 전환이 사라질 때 포커스가 전환 버튼에 있었다면 BODY로 빠지지 않게 본문 영역(대화상자 안)으로 옮긴다.
  useLayoutEffect(() => {
    const el = group.current;
    return () => {
      if (el !== null && el.contains(document.activeElement)) fallbackFocus.current?.focus();
    };
  }, [fallbackFocus]);
  return (
    <div ref={group} className="doc-preview-view" role="group" aria-label={DOCUMENT_PREVIEW_COPY.fitMode.group}>
      {HTML_FIT_MODES.map((m) => (
        <button key={m} type="button" className="doc-preview-view-btn" aria-pressed={mode === m} onClick={() => onMode(m)}>
          {DOCUMENT_PREVIEW_COPY.fitMode[m]}
        </button>
      ))}
    </div>
  );
}

/**
 * CMP-42 DocumentPreview 화면(UI_STATES §2-21): `Dialog size="viewer"` + 머리 [형식 타일][제목·메타][받기][닫기] + 본문 영역 하나.
 * 본문 영역(`.doc-preview-body`)은 모든 상태에서 같은 요소라 포커스가 유지되고, `role="status"`는 열 때부터 마운트한다(§2-21-7).
 */
export function DocumentPreviewView({ attachment, state, announce, onRetry, onClose, onGone, onPageError, htmlMode, onHtmlMode }: DocumentPreviewViewProps) {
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
  const pageCount = 'content' in state && state.content.kind === 'pages' ? state.content.pageCount : null;
  // G-195: 페이지 보기·정화 HTML 보기가 보일 때만(변환 중·실패·HTML 원문에는 없음).
  const note = loaded !== null && (loaded.kind === 'pages' || loaded.kind === 'html') ? conversionNoteOf(attachment.mime) : null;
  // G-196: 만료면 원문도 받을 수 없어 전환을 숨긴다(UI_STATES §2-21-2 보조 줄).
  const toggle = htmlMode !== undefined && state.name !== 'expired';
  // 맞춤 보기(§2-21-5): 정화 HTML iframe이 보일 때만 본문 영역 content-box 폭을 재고, 기준 폭보다 좁을 때만 축소·「보기 크기」 전환.
  const bodyWidth = useContentWidth(body, loaded?.kind === 'html');
  const scale = fitScale(bodyWidth ?? HTML_FIT_WIDTH);
  const [fitMode, setFitMode] = useState<HtmlFitMode>('actual');
  const fit: HtmlFit | null = loaded?.kind === 'html' && scale < 1 ? { scale, mode: fitMode } : null;
  // 페이지 이미지 일부 실패도 `partial`(UI_STATES §2-21-3 부분 행).
  const shownState = state.name === 'ready' && pageCount !== null && failedPages > 0 ? 'partial' : state.name;
  const pagesHooks: PagesHooks = { attachmentId: attachment.id, name, root: body, onCurrent: setCurrentPage, onFailures: setFailedPages, onPageError: onPageError ?? (() => undefined) };
  const retry = () => {
    body.current?.focus();
    onRetry();
  };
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
        return <ContentView state={state} pages={pagesHooks} fit={fit} />;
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
  return createPortal(
    <Dialog
      title={name}
      size="viewer"
      onClose={onClose}
      initialFocus={body}
      headerStart={format === null ? undefined : <FileKindTile kind={format.kind} ext={format.ext} />}
      headerActions={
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
      }
    >
      <div className={previewKindOf(attachment.mime) === 'html' ? 'doc-preview doc-preview-html' : 'doc-preview'} data-state={shownState} data-code={state.name === 'unavailable' ? state.code : undefined}>
        <p className="visually-hidden" role="status">
          {announce}
        </p>
        {(toggle || note !== null || fit !== null) && (
          <div className="doc-preview-bar">
            {note !== null && <p className="doc-preview-conv-note">{note}</p>}
            {toggle && <HtmlViewToggle mode={htmlMode} onMode={onHtmlMode ?? (() => undefined)} />}
            {fit !== null && <HtmlFitToggle mode={fit.mode} onMode={setFitMode} fallbackFocus={body} />}
          </div>
        )}
        <div
          ref={body}
          className="doc-preview-body"
          tabIndex={0}
          role="region"
          aria-label={DOCUMENT_PREVIEW_COPY.region(name)}
          aria-busy={state.name === 'loading' ? true : undefined}
        >
          {content}
        </div>
      </div>
    </Dialog>,
    document.body,
  );
}

/** CMP-42 컨테이너: 상태 훅 + 낭독. 닫을 때 만료로 끝났는지 알린다(카드가 만료 자리표시자로 바뀌고 포커스는 작성기로 — §2-21-3). */
export function DocumentPreview({ attachment, onClose }: { readonly attachment: AttachmentView; readonly onClose: (expired: boolean) => void }) {
  const html = previewKindOf(attachment.mime) === 'html';
  // 정화 입력 상한을 넘는 HTML은 잘라 그리지 않는다 — 「원문」(앞 1 MiB)으로 열고, 「미리보기」를 누르면 서버 too_large 안내(G-197).
  const [htmlMode, setHtmlMode] = useState<HtmlViewMode>(() => (attachment.byte_size > PREVIEW_HTML_MAX_BYTES ? 'source' : 'render'));
  const { state, retry, markGone, recheckPages } = useDocumentPreview(attachment, htmlMode);
  const [viaConverting, setViaConverting] = useState(false);
  useEffect(() => {
    if (state.name === 'converting') setViaConverting(true);
    else if (state.name === 'loading') setViaConverting(false);
  }, [state.name]);
  return (
    <DocumentPreviewView
      attachment={attachment}
      state={state}
      announce={previewAnnouncement(state, viaConverting || state.name === 'converting')}
      onRetry={retry}
      onGone={markGone}
      onPageError={recheckPages}
      {...(html ? { htmlMode, onHtmlMode: setHtmlMode } : {})}
      onClose={() => onClose(state.name === 'expired')}
    />
  );
}
