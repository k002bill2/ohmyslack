import { useCallback, useEffect, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ATTACHMENT_FILENAME_FALLBACK_STEM, PREVIEW_TEXT_MAX_BYTES, type AttachmentView } from '../../../../../../packages/shared/src/index.js';
import { createLatestRequests, type ActionFailure } from '../../../data/index.js';
import { ATTACHMENT_COPY, DOCUMENT_PREVIEW_COPY, documentOriginalName } from '../../../ui/copy.js';
import { Dialog, tabStops } from '../../../ui/Dialog.js';
import { isRetryable, prefixedFailureText } from '../../spaces/index.js';
import { attachmentUrl } from './attachment-url.js';
import { formatBytes } from './composer-upload.js';
import { csvTable, type CsvTable } from './csv-parse.js';
import { DownloadIcon } from './DownloadIcon.js';
import { isAttachmentGone } from './expiry-check.js';
import { documentFormat, documentKindLabel } from './file-kinds.js';
import { FileKindTile } from './FileKindTile.js';
import { decodePreviewText, fetchPreviewBytes, previewKindOf, renderUrl, type PreviewBytes, type PreviewKind } from './preview-load.js';
import { downloadLabel, useDocumentDownload } from './use-document-download.js';
import './doc-preview.css';

/** 미리보기 불가 코드(UI_STATES §2-21-3, S2 서버 계약 자리 — S1 웹은 만들지 않는다). */
export type UnavailableCode = keyof typeof DOCUMENT_PREVIEW_COPY.unavailable;

export type PreviewContent =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'csv'; readonly table: CsvTable; readonly bytesTruncated: boolean }
  | { readonly kind: 'html' };

/**
 * CMP-42 상태(`.doc-preview[data-state]` = `name`, UI_STATES §2-21-3). S1이 만드는 상태: loading·ready·partial·failed·expired.
 * converting·unavailable·busy는 S2 `/preview` 계약이 붙을 자리 — 렌더 분기는 명세대로 두고 서버 연결은 없다.
 */
export type PreviewState =
  | { readonly name: 'loading' }
  | { readonly name: 'converting' }
  | { readonly name: 'ready' | 'partial'; readonly content: PreviewContent }
  | { readonly name: 'unavailable'; readonly code: UnavailableCode }
  | { readonly name: 'expired' }
  | { readonly name: 'busy' }
  | { readonly name: 'failed'; readonly failure: ActionFailure };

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

function contentState(result: PreviewBytes, kind: PreviewKind, byteSize: number): PreviewState {
  if (result.kind === 'gone') return { name: 'expired' };
  if (result.kind === 'failed') return { name: 'failed', failure: result.failure };
  const bytesTruncated = byteSize > PREVIEW_TEXT_MAX_BYTES;
  const text = decodePreviewText(result.bytes, bytesTruncated);
  if (kind === 'csv') {
    const table = csvTable(text, bytesTruncated);
    const partial = bytesTruncated || table.truncatedRows || table.truncatedCols;
    return { name: partial ? 'partial' : 'ready', content: { kind: 'csv', table, bytesTruncated } };
  }
  return { name: bytesTruncated ? 'partial' : 'ready', content: { kind: 'text', text } };
}

const HTML_READY: PreviewState = { name: 'ready', content: { kind: 'html' } };

/**
 * 미리보기 상태 훅: 텍스트·CSV는 앞 바이트를 받아 상태로 바꾸고, HTML은 본문을 받지 않고 HEAD로 만료만 먼저 확인한 뒤 iframe(ready)
 * — 만료(404)면 iframe을 그리기 전에 expired(텍스트 경로의 gone과 같은 결과, P3-1). HEAD 실패·시간 초과는 기존대로 iframe.
 * 늦은 응답은 `createLatestRequests`로 버리고(REVIEW 3.13 — 「다시 시도」·닫기 뒤 이전 응답), 닫으면 진행 중 요청을 끊는다.
 */
export function useDocumentPreview(attachment: AttachmentView) {
  const kind = previewKindOf(attachment.mime) ?? 'text';
  const [state, setState] = useState<PreviewState>({ name: 'loading' });
  const [requests] = useState(() => createLatestRequests<'load'>());
  const { id, byte_size: byteSize } = attachment;
  const load = useCallback(() => {
    const request = requests.start('load');
    setState({ name: 'loading' });
    if (kind === 'html') {
      void isAttachmentGone(attachmentUrl(id)).then((gone) => request.settle(() => setState(gone ? { name: 'expired' } : HTML_READY)));
      return;
    }
    void fetchPreviewBytes(attachmentUrl(id), request.signal).then(
      (result) => request.settle(() => setState(contentState(result, kind, byteSize))),
      () => undefined,
    );
  }, [id, byteSize, kind, requests]);
  useEffect(() => {
    load();
    return () => requests.abortAll();
  }, [load, requests]);
  const markGone = useCallback(() => {
    requests.abortAll();
    setState({ name: 'expired' });
  }, [requests]);
  return { state, retry: load, markGone };
}

/** iframe 뒤 포커스 가드(§2-21-2): iframe 안에서 앞으로 Tab해 나오면 상자의 첫 정류장으로 — 트랩 밖(inert 배경)으로 새지 않게. */
function onGuardFocus(e: FocusEvent<HTMLSpanElement>): void {
  const box = e.currentTarget.closest<HTMLElement>('[role="dialog"]');
  if (box !== null) tabStops(box)[0]?.focus();
}

function HtmlView({ attachment, name }: { readonly attachment: AttachmentView; readonly name: string }) {
  return (
    <>
      <p className="doc-preview-html-notice">{DOCUMENT_PREVIEW_COPY.htmlNotice}</p>
      <iframe
        className="doc-preview-frame"
        src={renderUrl(attachment.id)}
        sandbox=""
        referrerPolicy="no-referrer"
        loading="lazy"
        title={DOCUMENT_PREVIEW_COPY.region(name)}
      />
      <span className="doc-preview-guard" tabIndex={0} data-focus-guard="" aria-hidden="true" onFocus={onGuardFocus} />
    </>
  );
}

function CsvView({ table, bytesTruncated }: { readonly table: CsvTable; readonly bytesTruncated: boolean }) {
  const width = Math.max(table.header.length, ...table.body.map((r) => r.length), 0);
  const cols = Array.from({ length: width }, (_, c) => c);
  const cellClass = (c: number) => (table.numeric[c] === true ? 'doc-preview-num' : undefined);
  return (
    <>
      {(table.truncatedRows || table.truncatedCols) && (
        <p role="note" className="doc-preview-note">
          {DOCUMENT_PREVIEW_COPY.truncatedTable(table.truncatedRows, table.truncatedCols)}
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
      {bytesTruncated && !table.truncatedRows && !table.truncatedCols && (
        <p role="note" className="doc-preview-note">
          {DOCUMENT_PREVIEW_COPY.truncatedText}
        </p>
      )}
    </>
  );
}

function ContentView({ attachment, name, state }: { readonly attachment: AttachmentView; readonly name: string; readonly state: Extract<PreviewState, { readonly content: PreviewContent }> }) {
  const { content } = state;
  if (content.kind === 'html') return <HtmlView attachment={attachment} name={name} />;
  if (content.kind === 'csv') return <CsvView table={content.table} bytesTruncated={content.bytesTruncated} />;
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
}

/**
 * CMP-42 DocumentPreview 화면(UI_STATES §2-21): `Dialog size="viewer"` + 머리 [형식 타일][제목·메타][받기][닫기] + 본문 영역 하나.
 * 본문 영역(`.doc-preview-body`)은 모든 상태에서 같은 요소라 포커스가 유지되고, `role="status"`는 열 때부터 마운트한다(§2-21-7).
 */
export function DocumentPreviewView({ attachment, state, announce, onRetry, onClose, onGone }: DocumentPreviewViewProps) {
  const body = useRef<HTMLDivElement>(null);
  const name = attachment.filename ?? ATTACHMENT_FILENAME_FALLBACK_STEM;
  const format = documentFormat(attachment.mime, attachment.filename);
  const kind = documentKindLabel(attachment.mime, attachment.filename) ?? '';
  const size = formatBytes(attachment.byte_size);
  const macros = attachment.has_macros === true;
  const download = useDocumentDownload(attachment, onGone ?? (() => undefined));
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
        return <ContentView attachment={attachment} name={name} state={state} />;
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
      <div className="doc-preview" data-state={state.name} data-code={state.name === 'unavailable' ? state.code : undefined}>
        <p className="visually-hidden" role="status">
          {announce}
        </p>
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
  const { state, retry, markGone } = useDocumentPreview(attachment);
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
      onClose={() => onClose(state.name === 'expired')}
    />
  );
}
