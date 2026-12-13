import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { as, createChannel, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { send } from '../messages/msg-int-harness.js';
import { search } from './search-int-harness.js';

/** 후보 3(TRD R3.40): 저장 body는 정규화하지 않으므로 검색어를 NFC·NFD 두 형태로 찾는다. 참고 출처: 일반 관념(메신저 메시지 검색). */
let ctx: ConvIntContext;
let now = 0;

beforeEach(async () => {
  now = Date.parse('2026-12-13T00:00:00.000Z');
  ctx = await setupConvInt({ clock: () => now });
});

afterEach(async () => {
  await teardownConvInt(ctx);
});

const nfd = (s: string): string => s.normalize('NFD');
const nfc = (s: string): string => s.normalize('NFC');

async function post(bodies: readonly string[]): Promise<{ who: Awaited<ReturnType<typeof as>>; ids: string[] }> {
  const a = await as(ctx.app, 'a');
  const general = await createChannel(ctx.app, a, 'general');
  const ids: string[] = [];
  for (const body of bodies) {
    now += 1_000;
    ids.push((await send(ctx.app, a, general, { body })).id);
  }
  return { who: a, ids };
}

describe('검색 NFD 본문 일치', () => {
  it('SEARCH2-HARD-05 NFD 분해형 본문을 NFC 검색어로 찾고 matches는 원문 body UTF-16 오프셋, 구문 점수·total 포함', async () => {
    const body = `새 ${nfd('위젯')}을 추가`;
    expect(body).not.toBe(nfc(body));
    const phrase = `${nfd('위젯 추가')} 완료`;
    const { who, ids } = await post([body, phrase, '위젯 그리고 추가']);
    now += 2_001;
    const res = await search(ctx, who, { q: '위젯' });
    const hit = res.results.find((h) => h.message_id === ids[0]);
    expect(hit?.body).toBe(body);
    expect(hit?.matches).toEqual([{ start: 2, length: nfd('위젯').length }]);
    expect(res.total).toBe(3);
    now += 2_001;
    // 구문 연속 일치(+2)는 NFD 본문(ids[1])이 더 오래돼도 관련도 첫 행.
    const ranked = await search(ctx, who, { q: '위젯 추가' });
    expect(ranked.results.map((h) => h.message_id)).toEqual([ids[1], ids[2], ids[0]]);
  });

  it('SEARCH2-HARD-06 NFC 본문을 NFD 검색어로 찾는다', async () => {
    const { who, ids } = await post(['새 위젯을 추가']);
    now += 2_001;
    const res = await search(ctx, who, { q: nfd('위젯') });
    expect(res.results.map((h) => h.message_id)).toEqual([ids[0]]);
    expect(res.results[0]?.matches).toEqual([{ start: 2, length: 2 }]);
  });

  it('SEARCH2-HARD-07 한 본문에 NFC·NFD가 섞여 있으면 두 형태 모두 matches(정렬·병합 규칙 유지)', async () => {
    const body = `위젯 그리고 ${nfd('위젯')}${nfd('위젯')}`;
    const { who, ids } = await post([body]);
    now += 2_001;
    const res = await search(ctx, who, { q: '위젯' });
    expect(res.results.map((h) => h.message_id)).toEqual([ids[0]]);
    const n = nfd('위젯').length;
    expect(res.results[0]?.matches).toEqual([
      { start: 0, length: 2 },
      { start: 7, length: n * 2 },
    ]);
  });
});
