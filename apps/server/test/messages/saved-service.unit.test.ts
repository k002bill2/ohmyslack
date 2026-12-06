import { describe, expect, it } from 'vitest';
import { HttpError } from '../../src/http/errors.js';
import { createMessageEvents, type SavedChanged } from '../../src/modules/messages/events.js';
import { createSavedService } from '../../src/modules/messages/saved-service.js';
import type { SavedEntry, SavedPageRequest, SavedResult, SavedStore, SavedWrite } from '../../src/modules/messages/store.js';
import { SAVED_MAX_PER_USER, SAVED_PAGE_LIMIT_DEFAULT, SAVED_WRITES_PER_MINUTE } from '../../src/shared.js';

const USER = '44444444-4444-4444-8444-444444444444';
const MSG = '55555555-5555-4555-8555-555555555555';
const AT = new Date('2026-12-01T00:00:00.000Z');

/** 결과를 정해 주는 가짜 저장소: 판정을 통과한 결과(changed/unchanged/limit)일 때만 admit()을 부른다(실저장소와 같은 순서). */
function fakeStore(next: () => SavedResult['kind']) {
  const calls: { op: string; write?: SavedWrite; page?: SavedPageRequest; limit?: number }[] = [];
  const settle = (op: string, write: SavedWrite): SavedResult => {
    calls.push({ op, write });
    const kind = next();
    if (kind === 'not_found') return { kind };
    if (!write.admit()) return { kind: 'rate_limited' };
    if (kind === 'limit') return { kind };
    if (kind === 'rate_limited') return { kind };
    return { kind, savedAt: op === 'save' ? write.at : null };
  };
  let rows: readonly SavedEntry[] = [];
  const store: SavedStore = {
    save: async (w) => settle('save', w),
    unsave: async (w) => settle('unsave', w),
    list: async (_userId, page) => (calls.push({ op: 'list', page }), rows.slice(0, page.limit)),
    ids: async (_userId, limit) => (calls.push({ op: 'ids', limit }), rows.map((r) => r.messageId)),
  };
  return { store, calls, setRows: (r: readonly SavedEntry[]) => void (rows = r) };
}

function setup(next: () => SavedResult['kind'] = () => 'changed') {
  let now = AT.getTime();
  const events = createMessageEvents();
  const emitted: SavedChanged[] = [];
  events.on('saved', (e) => emitted.push(e));
  const fake = fakeStore(next);
  const service = createSavedService({ store: fake.store, events, clock: () => now });
  return { service, emitted, ...fake, advance: (ms: number) => void (now += ms) };
}

const entry = (i: number): SavedEntry => ({
  messageId: `66666666-6666-4666-8666-${String(i).padStart(12, '0')}`,
  conversationId: '77777777-7777-4777-8777-777777777777',
  conversationKind: 'channel',
  conversationName: 'general',
  rootId: null,
  authorId: USER,
  body: 'b',
  createdAt: AT,
  editedAt: null,
  attachmentCount: 0,
  savedAt: AT,
  savedAtMicros: String(AT.getTime() * 1000 - i),
});

const httpError = (status: number, code: string) => expect.objectContaining({ statusCode: status, code });

describe('저장 서비스 — 결과 매핑과 이벤트', () => {
  it('실제 변화(changed)일 때만 본인 saved 이벤트를 내고, unchanged는 같은 응답이지만 이벤트 없음', async () => {
    const kinds: SavedResult['kind'][] = ['changed', 'unchanged', 'changed'];
    const { service, emitted } = setup(() => kinds.shift() ?? 'changed');
    await expect(service.write(USER, MSG, 'save')).resolves.toEqual({ messageId: MSG, saved: true, savedAt: AT });
    await expect(service.write(USER, MSG, 'save')).resolves.toEqual({ messageId: MSG, saved: true, savedAt: AT });
    await expect(service.write(USER, MSG, 'unsave')).resolves.toEqual({ messageId: MSG, saved: false, savedAt: null });
    expect(emitted).toEqual([
      { userId: USER, messageId: MSG, saved: true, savedAt: AT },
      { userId: USER, messageId: MSG, saved: false, savedAt: null },
    ]);
  });

  it('저장소 판정 not_found → 404, limit → 409 saved_limit — 이벤트 없음', async () => {
    const kinds: SavedResult['kind'][] = ['not_found', 'limit'];
    const { service, emitted } = setup(() => kinds.shift() ?? 'changed');
    const notFound = service.write(USER, MSG, 'save');
    await expect(notFound).rejects.toBeInstanceOf(HttpError);
    await expect(notFound).rejects.toEqual(httpError(404, 'not_found'));
    await expect(service.write(USER, MSG, 'save')).rejects.toEqual(httpError(409, 'saved_limit'));
    expect(emitted).toEqual([]);
  });

  it('분당 쓰기 상한을 넘으면 429, 60초가 지나면 다시 허용 — 다른 사용자는 독립', async () => {
    const { service, advance } = setup();
    for (let i = 0; i < SAVED_WRITES_PER_MINUTE; i += 1) await service.write(USER, MSG, i % 2 === 0 ? 'save' : 'unsave');
    await expect(service.write(USER, MSG, 'save')).rejects.toEqual(httpError(429, 'rate_limited'));
    await expect(service.write('88888888-8888-4888-8888-888888888888', MSG, 'save')).resolves.toMatchObject({ saved: true });
    advance(60_000);
    await expect(service.write(USER, MSG, 'save')).resolves.toMatchObject({ saved: true });
  });

  it('존재 은폐: not_found(404)는 쓰기 상한 버킷을 소비하지 않는다', async () => {
    let kind: SavedResult['kind'] = 'not_found';
    const { service } = setup(() => kind);
    for (let i = 0; i < SAVED_WRITES_PER_MINUTE + 5; i += 1) await expect(service.write(USER, MSG, 'save')).rejects.toEqual(httpError(404, 'not_found'));
    kind = 'changed';
    // 404가 버킷을 먹었다면 여기서 429가 났을 것이다.
    await expect(service.write(USER, MSG, 'save')).resolves.toMatchObject({ saved: true });
  });
});

describe('저장 서비스 — 목록 페이지', () => {
  it('limit+1행을 요청해 다음 페이지가 있으면 마지막 항목(last)을 돌려준다', async () => {
    const { service, calls, setRows } = setup();
    setRows([entry(1), entry(2), entry(3)]);
    const page = await service.list(USER, undefined, 2);
    expect(page.items.map((e) => e.messageId)).toEqual([entry(1).messageId, entry(2).messageId]);
    expect(page.last).toEqual(entry(2));
    expect(calls.at(-1)).toEqual({ op: 'list', page: { limit: 3 } });
  });

  it('마지막 페이지면 last가 없고, cursor(after)는 저장소에 그대로 전달, limit 생략 시 기본 크기', async () => {
    const { service, calls, setRows } = setup();
    setRows([entry(1)]);
    const after = { savedAtMicros: entry(9).savedAtMicros, messageId: entry(9).messageId };
    const page = await service.list(USER, after, undefined);
    expect(page).toEqual({ items: [entry(1)] });
    expect('last' in page).toBe(false);
    expect(calls.at(-1)).toEqual({ op: 'list', page: { after, limit: SAVED_PAGE_LIMIT_DEFAULT + 1 } });
  });

  it('ids는 사용자별 저장 상한까지만 저장소에 요청한다', async () => {
    const { service, calls, setRows } = setup();
    setRows([entry(1), entry(2)]);
    await expect(service.ids(USER)).resolves.toEqual([entry(1).messageId, entry(2).messageId]);
    expect(calls.at(-1)).toEqual({ op: 'ids', limit: SAVED_MAX_PER_USER });
  });
});
