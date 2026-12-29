import { PREVIEW_UNAVAILABLE_MEMO_MS } from '../../shared.js';
import type { OpsLogger } from '../ops/logger.js';

/**
 * 미리보기 가용성 상태(정본: TRD §6-1-2 (3) 가용성). 기동 판정이 false여도 요청이 다시 확인해 복구한다(재부팅 때 서버가 Docker보다 먼저 뜨는 경우).
 * 한 번 true가 되면 유지한다 — 실행 중 docker 불가는 게이트의 unavailable 기억이 맡는다(preview-gate.ts).
 */
export interface PreviewAvailability {
  isAvailable(): boolean;
  /** 다시 확인한다. 동시 호출은 1건에 합류하고, 실패가 끝난 뒤 PREVIEW_UNAVAILABLE_MEMO_MS 동안은 확인 없이 false. 던지지 않는다. */
  recheck(): Promise<boolean>;
}

export interface PreviewAvailabilityDeps {
  /** 기동 시 판정 결과. */
  readonly initial: boolean;
  /** 재확인 함수. 없으면 기동 판정을 유지한다. */
  readonly probe?: (() => Promise<boolean>) | undefined;
  readonly clock: () => number;
  readonly logger?: OpsLogger | undefined;
}

export function createPreviewAvailability(deps: PreviewAvailabilityDeps): PreviewAvailability {
  const { probe, clock } = deps;
  let available = deps.initial;
  let failedAt: number | undefined;
  let inFlight: Promise<boolean> | undefined;
  const log = (code: 'unavailable_at_startup' | 'recovered'): void => deps.logger?.log({ event: 'preview_availability', error_code: code });

  /** 시계가 뒤로 갔으면(부팅 직후 시각 보정) 간격을 믿지 않고 다시 확인한다. */
  const failedRecently = (): boolean => {
    if (failedAt === undefined) return false;
    const elapsed = clock() - failedAt;
    return elapsed >= 0 && elapsed < PREVIEW_UNAVAILABLE_MEMO_MS;
  };

  const run = async (check: () => Promise<boolean>): Promise<boolean> => {
    try {
      available = await check();
    } catch {
      available = false;
    }
    if (available) log('recovered');
    else failedAt = clock();
    return available;
  };

  if (!available && probe !== undefined) log('unavailable_at_startup');
  return {
    isAvailable: () => available,
    async recheck() {
      if (available) return true;
      if (inFlight !== undefined) return inFlight;
      if (probe === undefined || failedRecently()) return false;
      inFlight = run(probe).finally(() => {
        inFlight = undefined;
      });
      return inFlight;
    },
  };
}
