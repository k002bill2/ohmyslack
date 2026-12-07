/**
 * 홈 화면 앱(standalone)의 문서 「받기」 → 공유 시트(UI_STATES §2-13 「받기 · 홈 화면 앱 공유」 행, TRD §6-1-1 (6)).
 * iOS 홈 화면 앱은 다운로드 응답이 앱 창 전체를 차지하고 돌아오면 페이지가 다시 로드된다(Jarvis 실기 프로브 2026-12-07) —
 * 같은 URL을 받아 메모리의 File로 `navigator.share`에 넘기면 시트가 앱 위에 뜨고 페이지가 그대로 남는다.
 * 바이트는 호출한 컴포넌트 메모리에만 둔다(Cache·IndexedDB·storage 없음 — B7).
 * 참고 출처: 일반 관념(Web Share API Level 2 files), 저장소 내부 문서, Jarvis 실기 프로브 2026-12-07.
 */

/** 판정에 쓰는 navigator 부분(테스트 주입용). */
export interface ShareNavigator {
  readonly standalone?: boolean;
  readonly share?: (data: { files: File[] }) => Promise<void>;
  readonly canShare?: (data?: { files?: File[] }) => boolean;
}

/** 클릭 시점 판정: iOS 홈 화면 앱(`navigator.standalone === true`)이고 파일 공유가 가능할 때만 공유 경로. */
export function canShareDocumentFile(nav: ShareNavigator, filename: string, mime: string): boolean {
  if (nav.standalone !== true || typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return false;
  try {
    return nav.canShare({ files: [new File([], filename, { type: mime })] }) === true;
  } catch {
    return false;
  }
}

/** 공유 경로 받기 결과. `gone` = 만료·삭제(404, HEAD 사전 확인과 같은 판정). */
export type FetchedDocument = { readonly kind: 'file'; readonly file: File } | { readonly kind: 'gone' } | { readonly kind: 'failed' };

const GONE_STATUS = 404;

/** 같은 다운로드 URL을 GET으로 받아 File로 만든다. 중단(abort)은 그대로 던진다. */
export async function fetchDocumentFile(url: string, filename: string, mime: string, signal: AbortSignal): Promise<FetchedDocument> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: 'include', cache: 'no-store', signal });
  } catch (err) {
    if (signal.aborted) throw err;
    return { kind: 'failed' };
  }
  if (res.status === GONE_STATUS) return { kind: 'gone' };
  if (!res.ok) return { kind: 'failed' };
  try {
    const bytes = await res.arrayBuffer();
    return { kind: 'file', file: new File([bytes], filename, { type: mime }) };
  } catch (err) {
    if (signal.aborted) throw err;
    return { kind: 'failed' };
  }
}

/** 공유 시트 결과: 닫힘·완료(`done`) / 탭 활성화 만료(`retry` — 같은 File로 다시 누르면 즉시 열 수 있음) / 그 밖(`failed`). */
export type ShareOutcome = 'done' | 'retry' | 'failed';

export async function shareDocumentFile(nav: ShareNavigator, file: File): Promise<ShareOutcome> {
  try {
    await nav.share?.({ files: [file] });
    return 'done';
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    if (name === 'AbortError') return 'done';
    if (name === 'NotAllowedError') return 'retry';
    return 'failed';
  }
}
