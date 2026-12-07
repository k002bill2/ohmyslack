/**
 * 스레드 알림 끄기 ID 집합(FR-MSG-15, TRD R3.16). 끄기는 sync·change log·WS 프레임에 없는 개인 상태라 버전이 없다:
 * 시작·재연결 복귀·스레드 패널 열기 때 `GET /api/threads/muted`로 통째로 맞추고, 그 사이에는 쓰기 응답 순서대로 덮어쓴다.
 * 첫 조회 전(그리고 세션 종료 뒤)은 `undefined` = 「확인 전」 — 화면은 토글을 `aria-disabled`로 둔다(UI_STATES §2-19-4).
 */
import { threadMutedResponseSchema } from '../../../../packages/shared/src/thread-mute.js';

export interface ThreadMuteState {
  /** 끈 스레드 원문 id. 첫 조회 성공 전이면 undefined(확인 전). */
  ids(): ReadonlySet<string> | undefined;
  /** 한 스레드의 꺼짐 여부를 바꾼다(쓰기 2xx). 확인 전이면 집합은 그대로(다음 조회가 맞춘다). 진행 중 조회는 쓰기 전 목록일 수 있어 그 조회의 쓰기 오버레이에 기록해 응답에 병합한다. 바뀌었으면 onChange. */
  apply(rootId: string, muted: boolean): void;
  /** `GET /api/threads/muted` — 결과 = 서버 목록 + 조회 중 반영된 쓰기(원문별 마지막). 더 늦게 시작한 조회가 있으면 이전 조회는 버린다. 실패는 조용히(마지막 값 유지, 다음 복귀·패널 열기가 다시 맞춘다). */
  refresh(): Promise<void>;
  /** 세션 종료: 확인 전으로 되돌리고 진행 중 조회를 무효화한다. */
  clear(): void;
}

/** `api.get`: 응답은 unknown으로 받아 shared 스키마로 검증한다(REVIEW 3.7). */
export function createThreadMuteState(api: { readonly get: (path: string) => Promise<unknown> }, onChange: () => void): ThreadMuteState {
  let ids: ReadonlySet<string> | undefined;
  let seq = 0;
  /** 진행 중 조회마다 하나: 조회 시작 뒤 반영된 쓰기(원문 id → muted, 마지막 쓰기가 이김). */
  const overlays = new Set<Map<string, boolean>>();
  return {
    ids: () => ids,
    apply(rootId, muted) {
      for (const overlay of overlays) overlay.set(rootId, muted);
      if (ids === undefined) return;
      if (ids.has(rootId) === muted) return;
      const next = new Set(ids);
      if (muted) next.add(rootId);
      else next.delete(rootId);
      ids = next;
      onChange();
    },
    async refresh() {
      seq += 1;
      const mine = seq;
      const overlay = new Map<string, boolean>();
      overlays.add(overlay);
      try {
        const parsed = threadMutedResponseSchema.safeParse(await api.get('/api/threads/muted'));
        if (!parsed.success || mine !== seq) return;
        const next = new Set(parsed.data.root_message_ids);
        for (const [rootId, muted] of overlay) {
          if (muted) next.add(rootId);
          else next.delete(rootId);
        }
        ids = next;
        onChange();
      } catch {
        // 네트워크·HTTP 실패: 표시는 그대로 두고 다음 복귀·패널 열기에서 다시 맞춘다(UI_STATES §2-19-4).
      } finally {
        overlays.delete(overlay);
      }
    },
    clear() {
      seq += 1;
      ids = undefined;
    },
  };
}
