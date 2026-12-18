/** CMP-06·CMP-09 조건까지 이전 페이지 연쇄(reachOlder) — http-source 데이터 계약(FR-MSG-04 웹 측, UI_STATES §2-10). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HISTORY_REACH_MAX_PAGES, type Message } from '../../src/data';
import { writeCheckpoint } from '../../src/features/sync';
import { LOAD_OLDER_AUTO_GAP_MS } from '../../src/features/conversation/index.js';
import { advanceDataUntil, finish, useGapClock } from '../helpers/gap-clock.js';
import { CONV, ME, U, flush, message, setup, summary, type FakeServer } from '../sync/fake-server.js';

const settle = async (n = 6) => {
  for (let i = 0; i < n; i += 1) await (vi.isFakeTimers() ? vi.advanceTimersByTimeAsync(0) : flush());
};

/** 연쇄 간격을 지키는 describe는 가짜 시계에서 돈다(실시간 대기 없음). */
const gapClock = () => {
  beforeEach(() => {
    useGapClock();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
};

const requests = (server: FakeServer, conv = CONV) => server.log.filter((l) => l.startsWith(`GET /api/conversations/${conv}/messages`));
const befores = (server: FakeServer) => requests(server).map((l) => /before_seq=(\d+)/.exec(l)?.[1]).filter((s) => s !== undefined);
const has = (seq: number) => (roots: readonly Message[]) => roots.some((m) => m.seq === seq);
const roots = (ds: ReturnType<typeof setup>['ds'], conv = CONV) =>
  ds.getSnapshot().messages.filter((m) => m.conversationId === conv && m.rootId === undefined).map((m) => m.seq);

/** seq 1..total 원문 대화. before_seq 이전(없으면 끝) 최신 limit개를 오름차순으로, has_more 포함. */
function paged(server: FakeServer, total: number, conv = CONV) {
  server.on(`GET /api/conversations/${conv}/messages`, (url) => {
    const before = Number(url.searchParams.get('before_seq') ?? total + 1);
    const limit = Number(url.searchParams.get('limit'));
    const all = Array.from({ length: Math.min(total, before - 1) }, (_, i) => i + 1);
    const page = all.slice(-limit);
    return { status: 200, body: { messages: page.map((n) => message(n, { conversation_id: conv })), has_more: page.length < all.length } };
  });
}

async function opened(total: number) {
  const ctx = setup({ now: () => Date.now() });
  writeCheckpoint(ME, 5, ctx.storage);
  paged(ctx.server, total);
  ctx.ds.open?.(CONV);
  await settle();
  return ctx;
}

/** before_seq 요청만 release() 전까지 붙잡는다. sent는 서버 도달 전(보낸 시점)의 before_seq 값. */
async function gated(total: number) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  const box: { server?: FakeServer } = {};
  const sent: string[] = [];
  const fetch = (...args: Parameters<FakeServer['fetch']>) => {
    const s = box.server as FakeServer;
    const before = /before_seq=(\d+)/.exec(String(args[0]))?.[1];
    if (before === undefined) return s.fetch(...args);
    sent.push(before);
    return gate.then(() => s.fetch(...args));
  };
  const ctx = setup({ fetch, now: () => Date.now() });
  box.server = ctx.server;
  writeCheckpoint(ME, 5, ctx.storage);
  paged(ctx.server, total);
  ctx.ds.open?.(CONV);
  await settle();
  return { ...ctx, sent, release: () => release() };
}

describe('조건까지 이전 페이지(reachOlder)', () => {
  gapClock();
  it('원문 250개·대상 seq 30: 첫 페이지 151..250 → before_seq=151·51 연쇄 2건 → reached, 대상이 snapshot에', async () => {
    const { server, ds } = await opened(250);
    expect(roots(ds)[0]).toBe(151);
    expect(await finish(ds.reachOlder?.(CONV, has(30)))).toBe('reached');
    expect(befores(server)).toEqual(['151', '51']);
    expect(roots(ds)).toContain(30);
    expect(roots(ds)).toEqual(Array.from({ length: 250 }, (_, i) => i + 1));
  });

  it('상한: maxPages=1이면 before_seq 정확히 1건 뒤 limit', async () => {
    const { server, ds } = await opened(250);
    expect(await finish(ds.reachOlder?.(CONV, has(30), 1))).toBe('limit');
    expect(befores(server)).toEqual(['151']);
    expect(roots(ds)).not.toContain(30);
    expect(ds.getSnapshot().olderHistory?.state).toBe('idle');
  });

  it('첫 before_seq 응답이 네트워크 오류 → error, olderHistory error, 이후 요청 0건(자동 재시도 없음)', async () => {
    const { server, ds } = await opened(250);
    server.on(`GET /api/conversations/${CONV}/messages`, () => 'network');
    expect(await ds.reachOlder?.(CONV, has(30))).toBe('error');
    expect(ds.getSnapshot().olderHistory).toEqual({ conversationId: CONV, state: 'error', failure: { status: 'network' } });
    expect(requests(server)).toHaveLength(2);
    // 이미 error면 요청 없이 error.
    expect(await ds.reachOlder?.(CONV, has(30))).toBe('error');
    await settle();
    expect(requests(server)).toHaveLength(2);
  });

  it('요청 중 대화 전환 → cancelled, 응답 뒤 before_seq 추가 요청 0건', async () => {
    const { ds, sent, release } = await gated(250);
    const p = ds.reachOlder?.(CONV, has(30));
    await settle();
    expect(sent).toEqual(['151']);
    ds.open?.(null);
    release();
    expect(await p).toBe('cancelled');
    await settle();
    expect(sent).toEqual(['151']);
  });

  it('다른 대화로 전환해도 cancelled', async () => {
    const { server, ds, sent, release } = await gated(250);
    const OTHER = U(11);
    server.on('GET /api/conversations', () => ({ status: 200, body: { conversations: [summary(), summary({ id: OTHER, name: 'b' })], next_cursor: null } }));
    paged(server, 3, OTHER);
    const p = ds.reachOlder?.(CONV, has(30));
    await settle();
    ds.open?.(OTHER);
    release();
    expect(await p).toBe('cancelled');
    await settle();
    expect(sent).toEqual(['151']);
  });

  it('이미 조건 충족 → reached, before_seq 0건', async () => {
    const { server, ds } = await opened(250);
    expect(await ds.reachOlder?.(CONV, has(200))).toBe('reached');
    expect(befores(server)).toEqual([]);
  });

  it('이력을 다 받았는데(has_more=false) 대상 없음 → done, before_seq 0건', async () => {
    const { server, ds } = await opened(30);
    expect(ds.getSnapshot().olderHistory?.state).toBe('done');
    expect(await ds.reachOlder?.(CONV, has(999))).toBe('done');
    expect(befores(server)).toEqual([]);
  });

  it('끝까지 받아도 대상 없음 → done', async () => {
    const { server, ds } = await opened(250);
    expect(await finish(ds.reachOlder?.(CONV, () => false))).toBe('done');
    expect(befores(server)).toEqual(['151', '51']);
  });

  it('첫 이력 응답 전 → cancelled, 요청 0건', async () => {
    const { server, ds, storage } = setup();
    writeCheckpoint(ME, 5, storage);
    paged(server, 250);
    ds.open?.(CONV);
    expect(await ds.reachOlder?.(CONV, has(30))).toBe('cancelled');
    await settle();
    expect(befores(server)).toEqual([]);
  });

  it('기본 상한은 HISTORY_REACH_MAX_PAGES(10): 원문 1,200개·대상 seq 1 → before_seq 10건 뒤 limit', async () => {
    const { server, ds } = await opened(1200);
    expect(await finish(ds.reachOlder?.(CONV, has(1)))).toBe('limit');
    expect(befores(server)).toHaveLength(HISTORY_REACH_MAX_PAGES);
    expect(roots(ds)).not.toContain(1);
  });

  it('요청 중 전환 후 복귀한 새 reachOlder는 옛 연쇄를 기다리지 않는다', async () => {
    const { ds, sent, release } = await gated(250);
    const p1 = ds.reachOlder?.(CONV, has(30));
    await settle();
    ds.open?.(null);
    ds.open?.(CONV);
    await settle();
    const p2 = ds.reachOlder?.(CONV, has(30));
    await settle();
    expect(sent).toEqual(['151', '151']);
    release();
    expect(await p1).toBe('cancelled');
    expect(await finish(p2)).toBe('reached');
  });

  it('겹침: loadOlder와 reachOlder 동시 → 첫 페이지 before_seq 요청 1건(중복 없음) → reached', async () => {
    const { ds, sent, release } = await gated(250);
    ds.loadOlder?.(CONV);
    const p = ds.reachOlder?.(CONV, has(30));
    await settle();
    expect(sent).toEqual(['151']);
    release();
    expect(await finish(p)).toBe('reached');
    expect(sent).toEqual(['151', '51']);
  });

  it('reachOlder 동시 2회 → 둘 다 끝나고 요청 중복 없음', async () => {
    const { server, ds } = await opened(250);
    const a = ds.reachOlder?.(CONV, has(120));
    const b = ds.reachOlder?.(CONV, has(30));
    expect(await finish(Promise.all([a, b]))).toEqual(['reached', 'reached']);
    expect(befores(server)).toEqual(['151', '51']);
  });

  it('같은 조건 동시 2회도 중복 요청 없음', async () => {
    const { server, ds } = await opened(250);
    const [a, b] = (await finish(Promise.all([ds.reachOlder?.(CONV, has(30)), ds.reachOlder?.(CONV, has(30))]))) ?? [];
    expect([a, b]).toEqual(['reached', 'reached']);
    expect(befores(server)).toEqual(['151', '51']);
  });

  it('요청 중 전환 후 복귀하면 loadOlder는 새 before_seq 요청을 보낸다(옛 진행 중 요청에 묶이지 않음)', async () => {
    const { ds, sent } = await gated(250);
    ds.loadOlder?.(CONV);
    await settle();
    expect(sent).toEqual(['151']);
    ds.open?.(null);
    ds.open?.(CONV);
    await settle();
    ds.loadOlder?.(CONV);
    await settle();
    expect(sent).toEqual(['151', '151']);
  });
});

describe('snapshot 재구성 틈(floor 없음·첫 이력 재조회 중)', () => {
  gapClock();
  it('그 틈에 시작한 reach는 새 첫 페이지를 기다린 뒤 이어 받는다 — 진전 없음 done으로 끝나지 않는다', async () => {
    let hold = false;
    let release: () => void = () => undefined;
    const box: { server?: FakeServer } = {};
    const fetch = (...args: Parameters<FakeServer['fetch']>) => {
      const s = box.server as FakeServer;
      if (hold && String(args[0]).includes('/messages?limit=')) {
        hold = false;
        return new Promise<Awaited<ReturnType<FakeServer['fetch']>>>((r) => (release = () => r(s.fetch(...args))));
      }
      return s.fetch(...args);
    };
    const ctx = setup({ fetch, now: () => Date.now() });
    box.server = ctx.server;
    writeCheckpoint(ME, 5, ctx.storage);
    paged(ctx.server, 250);
    ctx.ds.open?.(CONV);
    await settle();
    ctx.server.on('GET /api/sync', (url) =>
      url.searchParams.get('after') === '5'
        ? { status: 410 }
        : { status: 200, body: { changes: [], through_cursor: 40, scanned_through: 40, has_more: false, next_cursor: 40 } },
    );
    ctx.server.on('GET /api/sync/snapshot', () => ({ status: 200, body: { snapshot_cursor: 30, conversation_id: CONV, messages: [message(250)], has_more: false, next_before_seq: null } }));
    hold = true;
    expect(await ctx.ds.resume()).toBe(true);
    // 첫 페이지 재조회가 붙잡혀 floor가 비어 있다(loadedHistory는 그대로).
    expect(ctx.ds.getSnapshot().loadedHistory).toBe(CONV);
    let outcome: string | undefined;
    void ctx.ds.reachOlder?.(CONV, has(30)).then((o) => (outcome = o));
    await settle();
    expect(outcome).toBeUndefined();
    const before = befores(ctx.server).length;
    release();
    await advanceDataUntil(() => outcome !== undefined);
    expect(outcome).toBe('reached');
    expect(befores(ctx.server).slice(before)).toEqual(['151', '51']);
  });
});

/** 재구성 틈에서 snapshot 요청을 붙잡는다(release(응답)로 푼다). */
async function heldRebuild() {
  let release: (res: 'ok' | 'fail' | 'gone') => void = () => undefined;
  let hold = false;
  const box: { server?: FakeServer } = {};
  const fetch = (...args: Parameters<FakeServer['fetch']>) => {
    const s = box.server as FakeServer;
    if (hold && String(args[0]).includes('/api/sync/snapshot')) {
      hold = false;
      return new Promise<Awaited<ReturnType<FakeServer['fetch']>>>((r) => {
        release = (res) => {
          if (res === 'fail') s.on('GET /api/sync/snapshot', () => ({ status: 500 }));
          if (res === 'gone') s.on('GET /api/sync/snapshot', () => ({ status: 404 }));
          r(s.fetch(...args));
        };
      });
    }
    return s.fetch(...args);
  };
  const ctx = setup({ fetch });
  box.server = ctx.server;
  writeCheckpoint(ME, 5, ctx.storage);
  paged(ctx.server, 250);
  ctx.ds.open?.(CONV);
  await settle();
  ctx.server.on('GET /api/sync', (url) =>
    url.searchParams.get('after') === '5'
      ? { status: 410 }
      : { status: 200, body: { changes: [], through_cursor: 40, scanned_through: 40, has_more: false, next_cursor: 40 } },
  );
  ctx.server.on('GET /api/sync/snapshot', () => ({ status: 200, body: { snapshot_cursor: 30, conversation_id: CONV, messages: [message(250)], has_more: false, next_before_seq: null } }));
  hold = true;
  void ctx.ds.resume().catch(() => undefined);
  await settle();
  let outcome: string | undefined;
  void ctx.ds.reachOlder?.(CONV, has(30)).then((o) => (outcome = o));
  await settle();
  return { ...ctx, outcome: () => outcome, release: (res: 'ok' | 'fail' | 'gone') => release(res) };
}

describe('F3: 재구성 틈 대기는 끝난다(영원히 기다리는 reach 없음)', () => {
  it('snapshot 500 → error', async () => {
    const h = await heldRebuild();
    expect(h.outcome()).toBeUndefined();
    h.release('fail');
    await vi.waitFor(() => expect(h.outcome()).toBe('error'));
  });

  it('대기 중 채널 나가기 → cancelled', async () => {
    const h = await heldRebuild();
    h.server.on(`DELETE /api/conversations/${CONV}/membership`, () => ({ status: 204 }));
    expect(h.outcome()).toBeUndefined();
    await h.ds.leaveChannel?.(CONV);
    await vi.waitFor(() => expect(h.outcome()).toBe('cancelled'));
  });

  it('대기 중 접근 상실(snapshot 404 → release) → cancelled', async () => {
    const h = await heldRebuild();
    expect(h.outcome()).toBeUndefined();
    h.release('gone');
    await vi.waitFor(() => expect(h.outcome()).toBe('cancelled'));
  });
});

describe('F4: 연쇄의 다음 페이지도 직전 응답 뒤 LOAD_OLDER_AUTO_GAP_MS(UI_STATES §2-4)', () => {
  const adv = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 6; i += 1) await vi.advanceTimersByTimeAsync(0);
  };
  async function fakeOpened(total: number) {
    const ctx = setup({ now: () => Date.now() });
    writeCheckpoint(ME, 5, ctx.storage);
    paged(ctx.server, total);
    ctx.ds.open?.(CONV);
    await adv(0);
    return ctx;
  }

  it('2페이지 사이 시작 간격 ≥300ms: 299ms 시점 요청 0, 300ms에 1', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const { server, ds } = await fakeOpened(250);
      const p = ds.reachOlder?.(CONV, has(30));
      await adv(0);
      expect(befores(server)).toEqual(['151']);
      await adv(LOAD_OLDER_AUTO_GAP_MS - 1);
      expect(befores(server)).toEqual(['151']);
      await adv(1);
      expect(befores(server)).toEqual(['151', '51']);
      await adv(0);
      expect(await p).toBe('reached');
    } finally {
      vi.useRealTimers();
    }
  });

  it('연쇄 중 사용자 스크롤(loadOlder)이 겹쳐도 요청은 간격 하나로 1건', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const { server, ds } = await fakeOpened(250);
      const p = ds.reachOlder?.(CONV, has(30));
      await adv(0);
      await adv(LOAD_OLDER_AUTO_GAP_MS - 1);
      expect(befores(server)).toEqual(['151']);
      await vi.advanceTimersByTimeAsync(1);
      ds.loadOlder?.(CONV);
      await adv(0);
      expect(befores(server)).toEqual(['151', '51']);
      expect(await p).toBe('reached');
      await adv(LOAD_OLDER_AUTO_GAP_MS * 3);
      expect(befores(server)).toEqual(['151', '51']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('fix2 G1: 이전 세대 재구성 실패는 새 세대의 대기를 깨우지 않는다(REVIEW §3-13)', () => {
  gapClock();
  it('재구성 A 보류 → 새 복귀 절차(재구성 B) → reach가 새 첫 이력 대기 → A snapshot 500 → reach는 error 아님, B 뒤 reached', async () => {
    const gates: ((res: 'ok' | 'fail') => void)[] = [];
    const box: { server?: FakeServer } = {};
    const fetch = (...args: Parameters<FakeServer['fetch']>) => {
      const s = box.server as FakeServer;
      if (!String(args[0]).includes('/api/sync/snapshot')) return s.fetch(...args);
      return new Promise<Awaited<ReturnType<FakeServer['fetch']>>>((r) => {
        gates.push((res) => {
          if (res === 'ok') return r(s.fetch(...args));
          s.on('GET /api/sync/snapshot', () => ({ status: 500 }));
          const out = s.fetch(...args);
          s.on('GET /api/sync/snapshot', okSnap);
          r(out);
        });
      });
    };
    const okSnap = () => ({ status: 200, body: { snapshot_cursor: 30, conversation_id: CONV, messages: [message(250)], has_more: false, next_before_seq: null } });
    const ctx = setup({ fetch, now: () => Date.now() });
    box.server = ctx.server;
    writeCheckpoint(ME, 5, ctx.storage);
    paged(ctx.server, 250);
    ctx.ds.open?.(CONV);
    await settle();
    ctx.server.on('GET /api/sync', (url) =>
      url.searchParams.get('after') === '5'
        ? { status: 410 }
        : { status: 200, body: { changes: [], through_cursor: 40, scanned_through: 40, has_more: false, next_cursor: 40 } },
    );
    ctx.server.on('GET /api/sync/snapshot', okSnap);
    void ctx.ds.resume().catch(() => undefined);
    await settle();
    void ctx.ds.resume().catch(() => undefined);
    await settle();
    expect(gates).toHaveLength(2);
    let outcome: string | undefined;
    void ctx.ds.reachOlder?.(CONV, has(30)).then((o) => (outcome = o));
    await settle();
    expect(outcome).toBeUndefined();
    // 옛 세대(A)의 늦은 실패: 지금 세대(B)를 기다리는 reach를 깨우지 않는다.
    gates[0]?.('fail');
    await settle();
    expect(outcome).toBeUndefined();
    gates[1]?.('ok');
    await advanceDataUntil(() => outcome !== undefined);
    expect(outcome).toBe('reached');
    expect(roots(ctx.ds)).toContain(30);
  });
});

describe('fix2: 보내기 직전 한 곳에서 최신 상태로 판정(G2·G3)', () => {
  const adv = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 6; i += 1) await vi.advanceTimersByTimeAsync(0);
  };
  async function fakeOpened(total: number) {
    const ctx = setup({ now: () => Date.now() });
    writeCheckpoint(ME, 5, ctx.storage);
    paged(ctx.server, total);
    ctx.ds.open?.(CONV);
    await adv(0);
    return ctx;
  }
  const at = (server: FakeServer, t0: number, log: { seq: string; t: number }[]) => {
    const seen = new Set(log.map((l) => l.seq));
    for (const s of befores(server)) if (!seen.has(s)) log.push({ seq: s, t: Date.now() - t0 });
  };

  it('G2: 원문 350·대상 30, UI 요청이 간격 만료 직전에 완료 → 세 번째 요청은 두 번째 응답 + 300ms 이후', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const { server, ds } = await fakeOpened(350);
      const t0 = Date.now();
      const log: { seq: string; t: number }[] = [];
      let outcome: string | undefined;
      void ds.reachOlder?.(CONV, has(30)).then((o) => (outcome = o));
      await adv(0);
      at(server, t0, log);
      await adv(LOAD_OLDER_AUTO_GAP_MS - 1);
      // 사용자 스크롤(UI)이 간격 만료 직전에 다음 페이지를 받아 끝낸다 — 응답 시각이 새로 정해진다.
      ds.loadOlder?.(CONV);
      await adv(0);
      at(server, t0, log);
      expect(befores(server)).toEqual(['251', '151']);
      await adv(1);
      at(server, t0, log);
      // 깨어나도 최신 응답(299ms) + 300ms 전이면 보내지 않는다.
      expect(befores(server)).toEqual(['251', '151']);
      await adv(LOAD_OLDER_AUTO_GAP_MS - 2);
      expect(befores(server)).toEqual(['251', '151']);
      await adv(1);
      at(server, t0, log);
      expect(befores(server)).toEqual(['251', '151', '51']);
      expect(log.map((l) => l.t)).toEqual([0, LOAD_OLDER_AUTO_GAP_MS - 1, 2 * LOAD_OLDER_AUTO_GAP_MS - 1]);
      await adv(0);
      expect(outcome).toBe('reached');
    } finally {
      vi.useRealTimers();
    }
  });

  it('G3: 간격 중 UI 페이지가 대상을 가져오면 깨어난 뒤 최신 roots로 reached — 다음 요청 0', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const { server, ds } = await fakeOpened(350);
      let outcome: string | undefined;
      void ds.reachOlder?.(CONV, has(100)).then((o) => (outcome = o));
      await adv(0);
      await adv(LOAD_OLDER_AUTO_GAP_MS - 1);
      ds.loadOlder?.(CONV);
      await adv(0);
      expect(roots(ds)).toContain(100);
      await adv(LOAD_OLDER_AUTO_GAP_MS * 4);
      expect(outcome).toBe('reached');
      expect(befores(server)).toEqual(['251', '151']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('G3: 강조 보류(hold)가 간격 중 켜지면 다음 페이지를 보내지 않고 limit — 그 뒤 요청 0', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const { server, ds } = await fakeOpened(350);
      let held = false;
      let outcome: string | undefined;
      void ds.reachOlder?.(CONV, has(30), undefined, () => held).then((o) => (outcome = o));
      await adv(0);
      expect(befores(server)).toEqual(['251']);
      await adv(100);
      held = true;
      await adv(LOAD_OLDER_AUTO_GAP_MS);
      expect(outcome).toBe('limit');
      await adv(LOAD_OLDER_AUTO_GAP_MS * 10);
      expect(befores(server)).toEqual(['251']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('G3: 간격을 기다리는 중 무효(나가기)면 타이머를 해제하고 바로 cancelled — 간격 만료를 기다리지 않는다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const { server, ds } = await fakeOpened(350);
      server.on(`DELETE /api/conversations/${CONV}/membership`, () => ({ status: 204 }));
      let outcome: string | undefined;
      void ds.reachOlder?.(CONV, has(30)).then((o) => (outcome = o));
      await adv(0);
      expect(befores(server)).toEqual(['251']);
      await adv(10);
      void ds.leaveChannel?.(CONV);
      await adv(0);
      expect(outcome).toBe('cancelled');
      await adv(LOAD_OLDER_AUTO_GAP_MS * 4);
      expect(befores(server)).toEqual(['251']);
    } finally {
      vi.useRealTimers();
    }
  });
});
