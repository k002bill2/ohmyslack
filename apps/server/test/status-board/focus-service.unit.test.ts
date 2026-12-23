import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStatusBoardService, type StatusBoardService } from '../../src/modules/status-board/service.js';
import { STATUS_BOARD_BOT_INACTIVE, type StatusBoardStore } from '../../src/modules/status-board/store.js';
import { STATUS_BOARD_FOCUS_WAIT_MS } from '../../src/shared.js';

/** 서버가 만든 request_id. claim 전 id는 어떤 응답에도 나오지 않아 만드는 곳에서 잡는다. */
const { made } = vi.hoisted(() => ({ made: [] as string[] }));
vi.mock('node:crypto', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:crypto')>();
  return {
    ...real,
    randomUUID: () => {
      const id = real.randomUUID();
      made.push(id);
      return id;
    },
  };
});

/** 「Orca에서 보기」 result의 DB 전 판정(ADR-008 §8, TRD §3·§5). */
const BOT = { botUserId: '00000000-0000-4000-8000-0000000000b1', tokenId: 'token-1' };
const OTHER = { botUserId: '00000000-0000-4000-8000-0000000000b2', tokenId: 'token-2' };
const UNKNOWN = '00000000-0000-4000-8000-000000000000';
const NOT_FOUND = { statusCode: 404, code: 'not_found' };

let now: number;
let live: boolean;
let service: StatusBoardService;
const whileTokenLive = vi.fn();

beforeEach(() => {
  now = Date.parse('2026-12-23T00:00:00.000Z');
  live = true;
  made.length = 0;
  whileTokenLive.mockReset().mockImplementation(async (_bot: unknown, run: () => unknown) => (live ? run() : STATUS_BOARD_BOT_INACTIVE));
  const row = (botUserId: string) => ({
    botUserId,
    doc: { title: '진행 현황', items: [{ id: 'run-1', state: 'running', group: '레인', label: '작업', focus: true }], generated_at: '2026-12-23T00:00:00.000Z' },
    revision: 1,
    updatedAt: new Date(now),
  });
  const store = { listForOwner: async () => [row(BOT.botUserId), row(OTHER.botUserId)], whileTokenLive } as unknown as StatusBoardStore;
  service = createStatusBoardService({ store, conversations: { assertAccess: vi.fn() }, events: { changed: vi.fn() } as never, logger: { log: vi.fn() }, clock: () => now });
});

// 대기 중 요청의 타이머를 남기지 않는다.
afterEach(() => service.closeFocus());

/** 사람 1명이 기다리는 요청의 id. */
async function waiting(botUserId: string): Promise<string> {
  const before = made.length;
  void service.focus('owner', botUserId, 'run-1', new AbortController().signal);
  await vi.waitFor(() => expect(made.length).toBe(before + 1));
  return made[before] ?? '';
}
const report = (request_id: string, bot = BOT) => service.reportFocus(bot, { request_id, outcome: 'opened' });

describe('focus result의 DB 전 판정', () => {
  it('SBFOCUS-AC-09 모르는·claim 안 한·남의·만료된 id의 result는 404이고 DB를 읽지 않는다', async () => {
    await expect(report(UNKNOWN)).rejects.toMatchObject(NOT_FOUND);
    await expect(report(await waiting(BOT.botUserId))).rejects.toMatchObject(NOT_FOUND);
    expect(whileTokenLive).not.toHaveBeenCalled();

    const mine = (await service.claimFocus(BOT)).request?.request_id ?? '';
    await waiting(OTHER.botUserId);
    const theirs = (await service.claimFocus(OTHER)).request?.request_id ?? '';
    whileTokenLive.mockClear();
    await expect(report(theirs)).rejects.toMatchObject(NOT_FOUND);
    now += STATUS_BOARD_FOCUS_WAIT_MS;
    await expect(report(mine)).rejects.toMatchObject(NOT_FOUND);
    expect(whileTokenLive).not.toHaveBeenCalled();
  });

  it('SBFOCUS-AC-09 폐기된 토큰의 result는 claim된 id면 401, 모르는 id면 404', async () => {
    await waiting(BOT.botUserId);
    const id = (await service.claimFocus(BOT)).request?.request_id ?? '';
    live = false;
    await expect(report(id)).rejects.toMatchObject({ statusCode: 401, code: 'unauthenticated' });
    await expect(report(UNKNOWN)).rejects.toMatchObject(NOT_FOUND);
    // 401은 요청을 소비하지 않는다.
    live = true;
    await expect(report(id.toUpperCase())).resolves.toBeUndefined();
  });

  it('SBFOCUS-AC-09 DB 확인 중에 만료되면 트랜잭션 안의 최종 판정이 404', async () => {
    await waiting(BOT.botUserId);
    const id = (await service.claimFocus(BOT)).request?.request_id ?? '';
    // claim도 whileTokenLive를 부른다 — result 몫만 센다.
    whileTokenLive.mockClear().mockImplementation(async (_bot: unknown, run: () => unknown) => {
      now += STATUS_BOARD_FOCUS_WAIT_MS;
      return run();
    });
    await expect(report(id)).rejects.toMatchObject(NOT_FOUND);
    // 사전 확인을 통과해 트랜잭션까지 갔다.
    expect(whileTokenLive).toHaveBeenCalledTimes(1);
  });
});
