import type { Attachment415Code } from '../../shared.js';

/**
 * 문서 판정기 공통 실패·예산(정본: TRD §6-1-1 (2)). 목록 판정기(zip-list·ole-list)는 컨테이너 서명이 맞는데 규칙을 어기면
 * DocSniffError를 던진다(→ 415). `reason`은 ops 로그 허용 값(본문·파일명 미포함)이다.
 */
export type DocSniffCode = Extract<Attachment415Code, 'unsupported_media_type' | 'encrypted_document'>;

export class DocSniffError extends Error {
  constructor(
    readonly code: DocSniffCode,
    readonly reason: string,
  ) {
    super(reason);
    this.name = 'DocSniffError';
  }
}

/** 누적 읽기 바이트 계측(내장 개체 검사 총량 상한, TRD §6-1-1 (3)). 목록 판정기가 읽기 **전에** 더한다 — 거부로 끝나도 센다. */
export interface ReadMeter {
  bytes: number;
}

/** 벽시계 보조 상한(1차 통제는 단계 상한). 테스트는 가짜 `now`를 주입한다. `meter`가 있으면 목록 판정기가 읽는 바이트를 더한다. */
export interface SniffBudget {
  readonly now: () => number;
  readonly deadline: number;
  readonly meter?: ReadMeter;
}

/** 목록 판정기가 deadline을 확인하는 주기(레코드·단계 수). */
export const SNIFF_DEADLINE_EVERY = 256;

export function chargeRead(budget: SniffBudget, bytes: number): void {
  if (budget.meter !== undefined) budget.meter.bytes += bytes;
}

export function checkDeadline(budget: SniffBudget): void {
  if (budget.now() > budget.deadline) throw new DocSniffError('unsupported_media_type', 'sniff_deadline');
}

export const reject = (reason: string): DocSniffError => new DocSniffError('unsupported_media_type', reason);
