import { useCallback, useEffect, useMemo, useState } from 'react';
import { PREVIEW_TEXT_MAX_BYTES, type AttachmentView } from '../../../../../../packages/shared/src/index.js';
import { createLatestRequests } from '../../../data/index.js';
import { attachmentUrl, previewStatusUrl } from './attachment-url.js';
import { csvTable } from './csv-parse.js';
import { decodePreviewText, fetchPreviewBytes, previewKindOf, type PreviewBytes, type PreviewKind } from './preview-load.js';
import type { PreviewState } from './preview-state.js';
import { createPreviewPoller } from './preview-status.js';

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

/**
 * 미리보기 상태 훅(UI_STATES §2-21-8). 텍스트 계열은 앞 바이트(Range)를 받아 상태로 바꾸고(S1), 페이지형(PDF — `PREVIEW_PAGE_MIMES`)은
 * `/preview`를 재조회한다(S2, `createPreviewPoller`). 늦은 응답은 `createLatestRequests`로 버리고(REVIEW 3.13 — 「다시 시도」·닫기 뒤
 * 이전 응답), 닫거나 다른 첨부로 바뀌면 진행 중 요청·재조회 타이머를 모두 끊는다. deps는 원시값만(같은 첨부의 새 projection 객체로 재시작하지 않게).
 */
export function useDocumentPreview(attachment: AttachmentView) {
  const kind = previewKindOf(attachment.mime) ?? 'text';
  const { id, byte_size: byteSize } = attachment;
  const [state, setState] = useState<PreviewState>({ name: 'loading' });
  const [requests] = useState(() => createLatestRequests<'load'>());
  const poller = useMemo(() => createPreviewPoller(previewStatusUrl(id), setState), [id]);
  const stop = useCallback(() => {
    poller.stop();
    requests.abortAll();
  }, [poller, requests]);
  const load = useCallback(() => {
    setState({ name: 'loading' });
    if (kind === 'pages') {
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
  return { state, retry: load, markGone };
}
