import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PREVIEW_TEXT_MAX_BYTES, type AttachmentView } from '../../../../../../packages/shared/src/index.js';
import { createLatestRequests } from '../../../data/index.js';
import { attachmentUrl, previewStatusUrl } from './attachment-url.js';
import { csvTable } from './csv-parse.js';
import { decodePreviewText, fetchPreviewBytes, previewKindOf, type HtmlViewMode, type PreviewBytes, type PreviewKind } from './preview-load.js';
import type { PreviewState } from './preview-state.js';
import { createPreviewPoller, expectContent, fetchPreviewStatus } from './preview-status.js';

/** 실제로 불러올 뷰: HTML은 보기 방식에 따라 정화 HTML iframe(render → `html`, `/preview` 재조회) 또는 원문 텍스트(source → `text`). */
type LoadKind = PreviewKind;

function loadKindOf(mime: string, htmlMode: HtmlViewMode): LoadKind {
  const kind = previewKindOf(mime) ?? 'text';
  if (kind !== 'html') return kind;
  return htmlMode === 'source' ? 'text' : 'html';
}

function contentState(result: PreviewBytes, kind: 'text' | 'csv', byteSize: number): PreviewState {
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

/**
 * 미리보기 상태 훅(UI_STATES §2-21-8). 텍스트 계열·HTML 원문은 앞 바이트(Range)를 받아 상태로 바꾸고(S1), 페이지형(`PREVIEW_PAGE_MIMES`)과
 * HTML 미리보기(서버 정화 → `rendered`, ADR-005 §7 D1)는 `/preview`를 재조회한다(S2, `createPreviewPoller`). 준비 응답의 본문 종류가 형식과
 * 다르면(문서에 `rendered`, HTML에 페이지) 결과 미확인 실패(`expectContent`). 늦은 응답은 `createLatestRequests`로 버리고(REVIEW 3.13 — 「다시 시도」·닫기 뒤
 * 이전 응답), 닫거나 다른 첨부로 바뀌거나 HTML 보기 방식이 바뀌면 진행 중 요청·재조회 타이머를 모두 끊는다(바뀐 `load`가 effect를 다시 돌림).
 * deps는 원시값만(같은 첨부의 새 projection 객체로 재시작하지 않게).
 */
export function useDocumentPreview(attachment: AttachmentView, htmlMode: HtmlViewMode = 'render') {
  const kind = loadKindOf(attachment.mime, htmlMode);
  const { id, byte_size: byteSize } = attachment;
  const [state, setState] = useState<PreviewState>({ name: 'loading' });
  const [requests] = useState(() => createLatestRequests<'load' | 'recheck'>());
  const rechecked = useRef(false);
  const polled = kind === 'html' ? 'html' : 'pages';
  const poller = useMemo(() => createPreviewPoller(previewStatusUrl(id), (next) => setState(expectContent(next, polled))), [id, polled]);
  const stop = useCallback(() => {
    poller.stop();
    requests.abortAll();
  }, [poller, requests]);
  const load = useCallback(() => {
    requests.abort('recheck');
    rechecked.current = false;
    setState({ name: 'loading' });
    if (kind === 'pages' || kind === 'html') {
      poller.start();
      return;
    }
    const request = requests.start('load');
    void fetchPreviewBytes(attachmentUrl(id), request.signal).then(
      (result) => request.settle(() => setState(contentState(result, kind, byteSize))),
      () => undefined,
    );
  }, [id, byteSize, kind, requests, poller]);
  useEffect(() => {
    load();
    return stop;
  }, [load, stop]);
  const markGone = useCallback(() => {
    stop();
    setState({ name: 'expired' });
  }, [stop]);
  /**
   * 쪽 이미지 오류(`<img>` onerror는 상태 코드를 모름) → `/preview`를 뷰어(열기·「다시 시도」)당 한 번만 다시 묻는다. 진행 중이거나 이미 물었으면
   * 새 요청 없이 합류. 404·`unavailable` `expired`면 뷰어 전체 `expired`, 그 밖이면 쪽 자리(G-191)를 그대로 둔다(UI_STATES §2-21-3).
   */
  const recheckPages = useCallback(() => {
    if (rechecked.current) return;
    rechecked.current = true;
    const request = requests.start('recheck');
    void fetchPreviewStatus(previewStatusUrl(id), request.signal).then(
      (result) =>
        request.settle(() => {
          if (result.kind === 'state' && result.state.name === 'expired') setState(result.state);
        }),
      () => undefined,
    );
  }, [id, requests]);
  return { state, retry: load, markGone, recheckPages };
}
