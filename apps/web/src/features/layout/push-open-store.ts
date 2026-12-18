import { parseMessageAnchor } from './message-anchor.js';
import type { OpenThread } from './open-target.js';

/**
 * UI_STATES §3-3 T7 알림 진입 1회 보장·스레드 인계(B7 예외: sessionStorage, 이 파일만).
 * 저장 값은 nonce 문자열과 대화·메시지 id·시각뿐 — 본문·인증 응답은 넣지 않는다. 탭을 닫으면 사라진다.
 */
const DONE = 'oms.pushOpen.done';
const PENDING = 'oms.pushOpen.pending';
/** 인계 유효 시간(브리프 설계값: 60초). */
export const PENDING_TTL_MS = 60_000;

export interface PendingThread extends OpenThread {
  readonly n: string;
  readonly at: number;
}

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function get(key: string): string | null {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function set(key: string, value: string): boolean {
  try {
    storage()?.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** 이미 이동한 nonce(없으면 null). */
export function readDone(): string | null {
  return get(DONE);
}

/** 기록 실패면 false — 호출자는 이동하지 않는다(재진입 반복 방지). */
export function markDone(nonce: string): boolean {
  return set(DONE, nonce);
}

export function writePending(value: PendingThread): boolean {
  return set(PENDING, JSON.stringify(value));
}

const isId = (value: unknown): value is string => typeof value === 'string' && parseMessageAnchor(`#message-${value}`) !== null;

/** 인계 읽기(지우지 않음). 형식이 다르면 null. */
export function readPending(): PendingThread | null {
  const raw = get(PENDING);
  if (raw === null) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null) return null;
    const { conv, thread, message, n, at } = v as Record<string, unknown>;
    if (typeof conv !== 'string' || conv === '' || !isId(thread) || !(message === null || isId(message))) return null;
    if (typeof n !== 'string' || typeof at !== 'number' || !Number.isFinite(at)) return null;
    return { conv, thread, message, n, at };
  } catch {
    return null;
  }
}

export function clearPending(): boolean {
  try {
    storage()?.removeItem(PENDING);
    return true;
  } catch {
    return false;
  }
}
