import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AttachmentSnapshot } from '../../../../../../packages/shared/src/index.js';
import { createLatestRequests, type ActionResult } from '../../../data/index.js';
import { previewStatusUrl } from './attachment-url.js';
import type { PreviewState } from './preview-state.js';
import { createPreviewPoller, previewErrorState, readSnapshotStatus, snapshotPoll } from './preview-status.js';

/** 스냅샷 요청(`POST /api/attachments/{id}/preview/snapshot`, TRD §6-1-2 (8)) — 데이터 경계(`DataSource.requestHtmlSnapshot`)가 CSRF·shared 스키마 판정을 맡는다. */
export type RequestSnapshot = (attachmentId: string) => Promise<ActionResult<AttachmentSnapshot>>;

export interface HtmlSnapshot {
  /** null = 아직 요청 전. 그 뒤는 뷰어 상태와 같은 모양(converting·ready/partial 페이지·unavailable·failed·busy·expired). */
  readonly state: PreviewState | null;
  /** 이 뷰어(열기 1회)에서 처음 한 번만 요청한다 — 회전·폭 재측정·보기 전환으로 다시 부르면 무시. */
  readonly request: () => void;
}

function failureState(result: Extract<ActionResult<AttachmentSnapshot>, { ok: false }>): PreviewState {
  if (result.status !== 'network') return previewErrorState(result.status, result.code);
  return { name: 'failed', failure: result.timedOut === true ? { status: 'network', timedOut: true } : { status: 'network' } };
}

/**
 * 좁은 화면 HTML 「전체 보기」 스냅샷(UI_STATES §2-21-5, ADR-005 §7 D1-a). 상태는 뷰어 상태와 분리한다 — 스냅샷이 실패·만료로 끝나도 뷰어(정화 iframe)는 그대로.
 * 요청 1회 → `pending`이면 `GET /preview`의 `rendered.snapshot`을 재조회(`createPreviewPoller` + `readSnapshotStatus`). 늦은 응답은 `createLatestRequests`가 버리고(REVIEW 3.13),
 * 언마운트(닫기)면 요청·재조회 타이머를 모두 끊는다. 요청 함수가 없으면(단독 카드·데이터 경계 없음) 기능 없음(undefined).
 */
export function useHtmlSnapshot(attachmentId: string, requestSnapshot: RequestSnapshot | undefined): HtmlSnapshot | undefined {
  const [state, setState] = useState<PreviewState | null>(null);
  const requested = useRef(false);
  const [requests] = useState(() => createLatestRequests<'snapshot'>());
  const poller = useMemo(() => createPreviewPoller(previewStatusUrl(attachmentId), setState, undefined, readSnapshotStatus), [attachmentId]);
  useEffect(
    () => () => {
      poller.stop();
      requests.abortAll();
    },
    [poller, requests],
  );
  const request = useCallback(() => {
    if (requested.current || requestSnapshot === undefined) return;
    requested.current = true;
    setState({ name: 'loading' });
    const flight = requests.start('snapshot');
    void requestSnapshot(attachmentId).then(
      (result) =>
        flight.settle(() => {
          if (!result.ok) return setState(failureState(result));
          const polled = snapshotPoll(result.value, null);
          if (polled.kind === 'pending') poller.resume(polled.retryAfterMs);
          else setState(polled.state);
        }),
      () => undefined,
    );
  }, [attachmentId, requestSnapshot, requests, poller]);
  return useMemo(() => (requestSnapshot === undefined ? undefined : { state, request }), [requestSnapshot, state, request]);
}
