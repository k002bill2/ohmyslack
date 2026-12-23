/**
 * REVIEW.md 3.13: 키마다 진행 중 요청 하나만 「현재」다. 새 요청·취소 뒤 늦게 도착한 이전 응답은 상태를 갱신하지 못한다.
 * 응답 반영은 `settle(apply)`로만 한다 — 현재 요청일 때만 `apply`가 실행되고, 손으로 컨트롤러·순번을 비교하지 않는다.
 */
export interface LatestRequest {
  readonly signal: AbortSignal;
  /** 이 요청이 아직 키의 현재 요청이면 해제하고 `apply`를 실행해 true. 취소·교체·forget 뒤면 아무것도 하지 않고 false. */
  readonly settle: (apply: () => void) => boolean;
}

export interface LatestRequests<K> {
  /** 키의 이전 요청을 끊고 새 현재 요청을 연다. */
  readonly start: (key: K) => LatestRequest;
  /** 키의 현재 요청을 끊는다(늦은 settle은 무시된다). */
  readonly abort: (key: K) => void;
  /** 모든 현재 요청을 끊는다. */
  readonly abortAll: () => void;
  /** 끊지 않고 손잡이만 버린다(요청은 끝까지 가지만 settle은 무시된다). */
  readonly forget: () => void;
  /** 키에 진행 중(현재) 요청이 있는가. */
  readonly has: (key: K) => boolean;
  /** 진행 중(현재) 요청 수. */
  readonly size: () => number;
}

export function createLatestRequests<K>(): LatestRequests<K> {
  let current: ReadonlyMap<K, AbortController> = new Map();
  const without = (key: K) => new Map([...current].filter(([k]) => k !== key));

  const abort = (key: K) => {
    current.get(key)?.abort();
    current = without(key);
  };

  return Object.freeze({
    start: (key: K): LatestRequest => {
      abort(key);
      const controller = new AbortController();
      current = new Map(current).set(key, controller);
      return Object.freeze({
        signal: controller.signal,
        settle: (apply: () => void) => {
          if (current.get(key) !== controller) return false;
          current = without(key);
          apply();
          return true;
        },
      });
    },
    abort,
    abortAll: () => {
      current.forEach((c) => c.abort());
      current = new Map();
    },
    forget: () => {
      current = new Map();
    },
    has: (key: K) => current.has(key),
    size: () => current.size,
  });
}
