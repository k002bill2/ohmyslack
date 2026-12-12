import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { SIDEBAR_FOLDER_ITEMS_LIMIT, SIDEBAR_FOLDER_LIMIT, type SidebarFolder, type SidebarFoldersResponse } from '../../src/shared.js';
import type { Session } from '../auth/members-int-harness.js';
import { bot, setupBotListener, teardownBotListener, type BotListenerContext } from '../bots/bot-listener-harness.js';
import { connectedBot } from '../bots/bot-ws-harness.js';
import { connected } from '../realtime/ws-int-harness.js';
import { as, createChannel, openDm, req, setupConvInt, teardownConvInt, type ConvIntContext } from './conv-int-harness.js';

/** FR-CONV-07 / TRD §3: 사이드바 폴더(사용자 개인 상태). 참고 출처: 일반 관념(사이드바 사용자 정의 섹션). */
let ctx: ConvIntContext | undefined;
let lc: BotListenerContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
  await teardownBotListener(lc);
  lc = undefined;
});

const BASE = '/api/sidebar-folders';
const code = (res: { json: <T>() => T }): string => res.json<{ error: { code: string } }>().error.code;

async function list(app: FastifyInstance, who: Session): Promise<SidebarFolder[]> {
  const res = await req(app, 'GET', BASE, who);
  if (res.statusCode !== 200) throw new Error(`목록 실패: ${res.statusCode}`);
  return res.json<SidebarFoldersResponse>().folders;
}

async function folder(app: FastifyInstance, who: Session, name: string): Promise<SidebarFolder> {
  const res = await req(app, 'POST', BASE, who, { name });
  if (res.statusCode !== 201) throw new Error(`폴더 생성 실패: ${res.statusCode}`);
  return res.json<SidebarFolder>();
}

const place = (app: FastifyInstance, who: Session, folderId: string, conversationId: string, body?: Record<string, unknown>) =>
  req(app, 'PUT', `${BASE}/${folderId}/conversations/${conversationId}`, who, body);
const unplace = (app: FastifyInstance, who: Session, conversationId: string) => req(app, 'DELETE', `/api/conversations/${conversationId}/sidebar-folder`, who);

const changeCount = async (c: ConvIntContext): Promise<number> =>
  (await c.schema.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM conversation_changes')).rows[0]?.n ?? -1;

const summary = (folders: readonly SidebarFolder[]): [string, number, string[]][] => folders.map((f) => [f.name, f.position, f.conversation_ids]);

describe('사이드바 폴더', () => {
  it('FR-CONV-07 만들기·이름 바꾸기·접기·삭제, 이름 중복(trim+대소문자) 409, 잘못된 이름 400, 남의·없는 폴더 404, position 재번호', async () => {
    const c = (ctx = await setupConvInt());
    const a = await as(c.app, 'a');
    const b = await as(c.app, 'b');
    const changesBefore = await changeCount(c);
    const work = await folder(c.app, a, '  Work  ');
    expect(work).toMatchObject({ name: 'Work', position: 0, collapsed: false, conversation_ids: [] });
    const dup = await req(c.app, 'POST', BASE, a, { name: ' work ' });
    expect(dup.statusCode).toBe(409);
    expect(code(dup)).toBe('sidebar_folder_name_taken');
    expect((await req(c.app, 'POST', BASE, a, { name: '  ' })).statusCode).toBe(400);
    expect((await req(c.app, 'POST', BASE, a, { name: 'a\nb' })).statusCode).toBe(400);
    // 다른 사용자는 같은 이름을 쓸 수 있다(사용자 안에서만 유일).
    expect((await folder(c.app, b, 'Work')).position).toBe(0);

    const two = await folder(c.app, a, '둘');
    const three = await folder(c.app, a, '셋');
    expect(summary(await list(c.app, a)).map(([n, p]) => [n, p])).toEqual([['Work', 0], ['둘', 1], ['셋', 2]]);

    // 위/아래 이동: 0-based 목표 인덱스, 범위 밖은 끝.
    const moved = await req(c.app, 'PATCH', `${BASE}/${three.id}`, a, { position: 0 });
    expect(moved.statusCode).toBe(200);
    expect(moved.json<SidebarFolder>().position).toBe(0);
    expect(summary(await list(c.app, a)).map(([n, p]) => [n, p])).toEqual([['셋', 0], ['Work', 1], ['둘', 2]]);
    expect((await req(c.app, 'PATCH', `${BASE}/${three.id}`, a, { position: 99 })).json<SidebarFolder>().position).toBe(2);

    const renamed = await req(c.app, 'PATCH', `${BASE}/${work.id}`, a, { name: 'WORK', collapsed: true });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json<SidebarFolder>()).toMatchObject({ name: 'WORK', collapsed: true });
    const clash = await req(c.app, 'PATCH', `${BASE}/${two.id}`, a, { name: 'work' });
    expect(clash.statusCode).toBe(409);
    expect(code(clash)).toBe('sidebar_folder_name_taken');
    expect((await req(c.app, 'PATCH', `${BASE}/${two.id}`, a, {})).statusCode).toBe(400);

    // 남의 폴더·없는 폴더·형식 틀린 ID는 404(존재 은폐).
    expect((await req(c.app, 'PATCH', `${BASE}/${work.id}`, b, { collapsed: false })).statusCode).toBe(404);
    expect((await req(c.app, 'DELETE', `${BASE}/${work.id}`, b)).statusCode).toBe(404);
    expect((await req(c.app, 'DELETE', `${BASE}/00000000-0000-4000-8000-000000000000`, a)).statusCode).toBe(404);
    expect((await req(c.app, 'DELETE', `${BASE}/not-a-uuid`, a)).statusCode).toBe(404);

    expect((await req(c.app, 'DELETE', `${BASE}/${work.id}`, a)).statusCode).toBe(204);
    expect(summary(await list(c.app, a)).map(([n, p]) => [n, p])).toEqual([['둘', 0], ['셋', 1]]);
    expect(await list(c.app, b)).toHaveLength(1);
    // 폴더 쓰기는 conversation_changes(sync)에 기록하지 않는다(개인 상태).
    expect(await changeCount(c)).toBe(changesBefore);
  });

  it('FR-CONV-07 상한 409, 상한 직전 동시 생성 2건은 1건만 성공', async () => {
    const c = (ctx = await setupConvInt());
    const a = await as(c.app, 'a');
    for (let i = 0; i < SIDEBAR_FOLDER_LIMIT - 1; i += 1) await folder(c.app, a, `f${i}`);
    const [x, y] = await Promise.all([req(c.app, 'POST', BASE, a, { name: 'x' }), req(c.app, 'POST', BASE, a, { name: 'y' })]);
    expect([x.statusCode, y.statusCode].sort()).toEqual([201, 409]);
    expect(code(x.statusCode === 409 ? x : y)).toBe('sidebar_folder_limit');
    const over = await req(c.app, 'POST', BASE, a, { name: 'z' });
    expect(over.statusCode).toBe(409);
    expect(code(over)).toBe('sidebar_folder_limit');
    const folders = await list(c.app, a);
    expect(folders).toHaveLength(SIDEBAR_FOLDER_LIMIT);
    expect(folders.map((f) => f.position)).toEqual(Array.from({ length: SIDEBAR_FOLDER_LIMIT }, (_, i) => i));
  });

  it('FR-CONV-07 배치 총수 상한: 새 배치 409 sidebar_folder_items_limit, 기존 배치 이동 교체는 204', async () => {
    const c = (ctx = await setupConvInt());
    const a = await as(c.app, 'a');
    const ch1 = await createChannel(c.app, a, 'items-one');
    const ch2 = await createChannel(c.app, a, 'items-two');
    const f1 = await folder(c.app, a, '하나');
    const f2 = await folder(c.app, a, '둘');
    // 대량 시드는 SQL로 직접: 나간·안 보이는 채널 행도 상한에 센다(TRD §5).
    await c.schema.pool.query(
      `WITH seeded AS (
         INSERT INTO conversations (id, workspace_id, kind, name, name_norm, created_at)
         SELECT gen_random_uuid(), workspace_id, 'channel', 'seed-' || g, 'seed-' || g, now()
         FROM conversations, generate_series(1, $3::int) AS g WHERE id = $1
         RETURNING id)
       INSERT INTO sidebar_folder_items (user_id, conversation_id, folder_id, created_at) SELECT $2, id, $4, now() FROM seeded`,
      [ch1, c.ids.a, SIDEBAR_FOLDER_ITEMS_LIMIT - 1, f1.id],
    );
    expect((await place(c.app, a, f1.id, ch1)).statusCode).toBe(204);
    const over = await place(c.app, a, f1.id, ch2);
    expect(over.statusCode).toBe(409);
    expect(code(over)).toBe('sidebar_folder_items_limit');
    // 이동(교체)은 개수 불변이라 허용, 같은 폴더 재배치는 멱등 204.
    expect((await place(c.app, a, f2.id, ch1)).statusCode).toBe(204);
    expect((await place(c.app, a, f2.id, ch1)).statusCode).toBe(204);
    expect(summary(await list(c.app, a))).toEqual([['하나', 0, []], ['둘', 1, [ch1]]]);
    // 빼서 자리가 나면 새 배치 가능.
    expect((await unplace(c.app, a, ch1)).statusCode).toBe(204);
    expect((await place(c.app, a, f1.id, ch2)).statusCode).toBe(204);
    expect((await c.schema.pool.query('SELECT 1 FROM sidebar_folder_items WHERE user_id = $1', [c.ids.a])).rowCount).toBe(SIDEBAR_FOLDER_ITEMS_LIMIT);
  });

  it('FR-CONV-07 채널 배치·이동 교체·빼기(멱등), DM 400, 비멤버 대화 404, 폴더 삭제 시 배치 삭제, 나간 채널 제외·재참여 복원, 채널 삭제 시 배치 삭제', async () => {
    const c = (ctx = await setupConvInt());
    const a = await as(c.app, 'a');
    const b = await as(c.app, 'b');
    const ch1 = await createChannel(c.app, a, 'folder-one');
    const ch2 = await createChannel(c.app, a, 'folder-two');
    const hidden = await createChannel(c.app, a, 'folder-hidden');
    expect((await req(c.app, 'POST', `/api/conversations/${ch1}/join`, b)).statusCode).toBe(200);
    const dm = (await openDm(c.app, a, c.ids.b)).json<{ id: string }>().id;
    const f1 = await folder(c.app, a, '하나');
    const f2 = await folder(c.app, a, '둘');
    const fb = await folder(c.app, b, 'B 폴더');

    expect((await place(c.app, a, f1.id, ch1)).statusCode).toBe(204);
    expect((await place(c.app, a, f1.id, ch1)).statusCode).toBe(204);
    expect((await place(c.app, a, f1.id, ch2)).statusCode).toBe(204);
    // 본문 없는 넣기 = 폴더 끝(R3.38 — 넣은 순서).
    expect(summary(await list(c.app, a))).toEqual([['하나', 0, [ch1, ch2]], ['둘', 1, []]]);
    // 이동 = 기존 배치 교체(대화 1개는 폴더 1개).
    expect((await place(c.app, a, f2.id, ch2)).statusCode).toBe(204);
    expect(summary(await list(c.app, a))).toEqual([['하나', 0, [ch1]], ['둘', 1, [ch2]]]);

    const onDm = await place(c.app, a, f1.id, dm);
    expect(onDm.statusCode).toBe(400);
    expect(code(onDm)).toBe('sidebar_folder_target_invalid');
    // B는 hidden 채널 비멤버, A의 DM 비멤버(C 기준), 남의 폴더 → 404.
    expect((await place(c.app, b, fb.id, hidden)).statusCode).toBe(404);
    expect((await place(c.app, b, fb.id, '00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
    expect((await place(c.app, b, f1.id, ch1)).statusCode).toBe(404);
    const cSession = await as(c.app, 'c');
    expect((await unplace(c.app, cSession, dm)).statusCode).toBe(404);

    // 빼기: 멱등.
    expect((await unplace(c.app, a, ch2)).statusCode).toBe(204);
    expect((await unplace(c.app, a, ch2)).statusCode).toBe(204);
    expect(summary(await list(c.app, a))).toEqual([['하나', 0, [ch1]], ['둘', 1, []]]);

    // B의 배치는 A와 독립(개인 상태).
    expect((await place(c.app, b, fb.id, ch1)).statusCode).toBe(204);
    expect((await list(c.app, b))[0]?.conversation_ids).toEqual([ch1]);

    // 나간 채널: 응답에서 제외, 행 보존 → 재참여 시 복원.
    expect((await req(c.app, 'DELETE', `/api/conversations/${ch1}/membership`, b)).statusCode).toBe(204);
    expect((await list(c.app, b))[0]?.conversation_ids).toEqual([]);
    expect((await c.schema.pool.query('SELECT 1 FROM sidebar_folder_items WHERE user_id = $1', [c.ids.b])).rowCount).toBe(1);
    expect((await req(c.app, 'POST', `/api/conversations/${ch1}/join`, b)).statusCode).toBe(200);
    expect((await list(c.app, b))[0]?.conversation_ids).toEqual([ch1]);

    // 폴더 삭제: 배치 행 함께 삭제, 채널은 그대로.
    expect((await place(c.app, a, f2.id, ch2)).statusCode).toBe(204);
    expect((await req(c.app, 'DELETE', `${BASE}/${f2.id}`, a)).statusCode).toBe(204);
    expect((await c.schema.pool.query('SELECT 1 FROM sidebar_folder_items WHERE folder_id = $1', [f2.id])).rowCount).toBe(0);
    expect((await req(c.app, 'GET', '/api/conversations', a)).json<{ conversations: { id: string }[] }>().conversations.map((x) => x.id)).toContain(ch2);

    // 채널 삭제: 전 사용자 배치 행 삭제(폴더는 남는다).
    expect((await req(c.app, 'DELETE', `/api/conversations/${ch1}`, a)).statusCode).toBe(204);
    expect((await c.schema.pool.query('SELECT 1 FROM sidebar_folder_items WHERE conversation_id = $1', [ch1])).rowCount).toBe(0);
    expect(summary(await list(c.app, a))).toEqual([['하나', 0, []]]);
    expect(summary(await list(c.app, b))).toEqual([['B 폴더', 0, []]]);
  });

  it('FR-CONV-07 DND-AC-22 같은 폴더 앵커 재배치: 순서 바뀜 + 프레임 1회 + GET position 순, 같은 자리·자기 앵커는 변화 0·프레임 0', async () => {
    const l = (lc = await setupBotListener({ humanWs: true }));
    const a = await as(l.conv.app, 'a');
    const ws = await connected(`ws://127.0.0.1:${l.mainPort}`, { token: a.token });
    try {
      const [x, y, z] = [await createChannel(l.conv.app, a, 'order-x'), await createChannel(l.conv.app, a, 'order-y'), await createChannel(l.conv.app, a, 'order-z')];
      const f = await folder(l.conv.app, a, '순서');
      for (const id of [x, y, z]) expect((await place(l.conv.app, a, f.id, id)).statusCode).toBe(204);
      expect((await list(l.conv.app, a))[0]?.conversation_ids).toEqual([x, y, z]);
      const framesOf = () => ws.frames.filter((fr) => fr.type === 'sidebar_folders.changed');
      await ws.waitFor(() => framesOf().length === 4);

      // z를 x 앞으로 → [z, x, y], 프레임 1회(같은 순서).
      expect((await place(l.conv.app, a, f.id, z, { before_conversation_id: x })).statusCode).toBe(204);
      await ws.waitFor(() => framesOf().length === 5);
      expect(framesOf().at(-1)).toEqual({ type: 'sidebar_folders.changed', folders: [{ ...f, conversation_ids: [z, x, y] }] });
      expect((await list(l.conv.app, a))[0]?.conversation_ids).toEqual([z, x, y]);

      // 같은 자리(이미 x 앞)·자기 자신 앵커·본문 없음이 아닌 null(이미 끝인 y) → 변화 0·프레임 0.
      expect((await place(l.conv.app, a, f.id, z, { before_conversation_id: x })).statusCode).toBe(204);
      expect((await place(l.conv.app, a, f.id, x, { before_conversation_id: x })).statusCode).toBe(204);
      expect((await place(l.conv.app, a, f.id, y, { before_conversation_id: null })).statusCode).toBe(204);
      expect((await place(l.conv.app, a, f.id, y)).statusCode).toBe(204);
      // 표식: 다음 실제 변화 프레임이 6번째(위 4건은 프레임 0).
      expect((await req(l.conv.app, 'PATCH', `${BASE}/${f.id}`, a, { collapsed: true })).statusCode).toBe(200);
      await ws.waitFor((fr) => fr.type === 'sidebar_folders.changed' && fr.folders[0]?.collapsed === true);
      expect(framesOf()).toHaveLength(6);
      expect((await list(l.conv.app, a))[0]?.conversation_ids).toEqual([z, x, y]);
      expect((await l.conv.schema.pool.query('SELECT conversation_id, position FROM sidebar_folder_items WHERE folder_id = $1 ORDER BY position', [f.id])).rows).toEqual([
        { conversation_id: z, position: 0 },
        { conversation_id: x, position: 1 },
        { conversation_id: y, position: 2 },
      ]);
    } finally {
      ws.close();
    }
  });

  it('FR-CONV-07 DND-AC-22 앵커가 폴더 밖·나간 채널·본문 없음 → 끝, 다른 폴더로 앵커 지정 이동, 본문 형식 오류 400', async () => {
    const c = (ctx = await setupConvInt());
    const owner = await as(c.app, 'a');
    // 행위자 = 멤버 B(채널을 나갈 수 있는 비소유자). 채널은 소유자 A가 만들고 B가 참여한다.
    const a = await as(c.app, 'b');
    const [p, q, r, s, gone] = [
      await createChannel(c.app, owner, 'anchor-p'),
      await createChannel(c.app, owner, 'anchor-q'),
      await createChannel(c.app, owner, 'anchor-r'),
      await createChannel(c.app, owner, 'anchor-s'),
      await createChannel(c.app, owner, 'anchor-gone'),
    ];
    for (const id of [p, q, r, s, gone]) expect((await req(c.app, 'POST', `/api/conversations/${id}/join`, a)).statusCode).toBe(200);
    const f1 = await folder(c.app, a, '하나');
    const f2 = await folder(c.app, a, '둘');
    for (const id of [p, gone, q]) expect((await place(c.app, a, f1.id, id)).statusCode).toBe(204);
    expect((await place(c.app, a, f2.id, r)).statusCode).toBe(204);
    // 나간 채널(gone): 행은 f1에 남고 응답에서 빠진다 — 앵커로 써도 끝.
    expect((await req(c.app, 'DELETE', `/api/conversations/${gone}/membership`, a)).statusCode).toBe(204);
    expect((await list(c.app, a))[0]?.conversation_ids).toEqual([p, q]);

    expect((await place(c.app, a, f1.id, s, { before_conversation_id: gone })).statusCode).toBe(204);
    expect((await list(c.app, a))[0]?.conversation_ids).toEqual([p, q, s]);
    // 폴더 밖 앵커(r은 f2) → 끝. 이미 끝이라 변화 0.
    expect((await place(c.app, a, f1.id, s, { before_conversation_id: r })).statusCode).toBe(204);
    // 없는 대화 앵커 → 끝: p를 끝으로.
    expect((await place(c.app, a, f1.id, p, { before_conversation_id: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(204);
    expect((await list(c.app, a))[0]?.conversation_ids).toEqual([q, s, p]);

    // 다른 폴더로 앵커 지정 이동: r을 f1의 s 앞으로(교체 + 위치). f2는 비고, f1은 0..n-1(숨은 행 포함).
    expect((await place(c.app, a, f1.id, r, { before_conversation_id: s.toUpperCase() })).statusCode).toBe(204);
    expect(summary(await list(c.app, a))).toEqual([['하나', 0, [q, r, s, p]], ['둘', 1, []]]);
    const positions = (await c.schema.pool.query<{ position: number }>('SELECT position FROM sidebar_folder_items WHERE folder_id = $1 ORDER BY position', [f1.id])).rows;
    expect(positions.map((row) => row.position)).toEqual([0, 1, 2, 3, 4]);
    // 다른 폴더로 본문 없이 이동 → 그 폴더 끝.
    expect((await place(c.app, a, f2.id, q)).statusCode).toBe(204);
    expect((await place(c.app, a, f2.id, s)).statusCode).toBe(204);
    expect(summary(await list(c.app, a))).toEqual([['하나', 0, [r, p]], ['둘', 1, [q, s]]]);

    // 본문 형식 오류 400(기존 코드), 경로 형식 404가 먼저.
    const bad = await place(c.app, a, f1.id, q, { before_conversation_id: 'nope' });
    expect(bad.statusCode).toBe(400);
    expect(code(bad)).toBe('invalid_request');
    expect((await place(c.app, a, 'nope', q, { before_conversation_id: 'nope' })).statusCode).toBe(404);
    expect(summary(await list(c.app, a))).toEqual([['하나', 0, [r, p]], ['둘', 1, [q, s]]]);
  });

  it('FR-CONV-07 DND-AC-22 구 코드 INSERT(position DEFAULT 0) 중복 행: GET 순서 결정적(position, id), 다음 쓰기에서 0..n-1 재번호', async () => {
    const c = (ctx = await setupConvInt());
    const a = await as(c.app, 'a');
    const ids = [await createChannel(c.app, a, 'legacy-1'), await createChannel(c.app, a, 'legacy-2'), await createChannel(c.app, a, 'legacy-3')];
    const f = await folder(c.app, a, '구버전');
    // 구 코드 INSERT는 position을 모른다 → DEFAULT 0 3행.
    for (const id of ids) {
      await c.schema.pool.query('INSERT INTO sidebar_folder_items (user_id, conversation_id, folder_id, created_at) VALUES ($1, $2, $3, now())', [c.ids.a, id, f.id]);
    }
    const sorted = [...ids].sort();
    expect((await list(c.app, a))[0]?.conversation_ids).toEqual(sorted);
    expect((await list(c.app, a))[0]?.conversation_ids).toEqual(sorted);
    const [first, second, third] = sorted as [string, string, string];
    expect((await place(c.app, a, f.id, third, { before_conversation_id: second })).statusCode).toBe(204);
    expect((await list(c.app, a))[0]?.conversation_ids).toEqual([first, third, second]);
    const rows = (await c.schema.pool.query<{ conversation_id: string; position: number }>('SELECT conversation_id, position FROM sidebar_folder_items WHERE folder_id = $1 ORDER BY position', [f.id])).rows;
    expect(rows).toEqual([
      { conversation_id: first, position: 0 },
      { conversation_id: third, position: 1 },
      { conversation_id: second, position: 2 },
    ]);
  });

  it('FR-CONV-07 DND-AC-22 동시 재배치 2건: 마지막 프레임 = 최종 GET 순서', async () => {
    const l = (lc = await setupBotListener({ humanWs: true }));
    const a = await as(l.conv.app, 'a');
    const ws = await connected(`ws://127.0.0.1:${l.mainPort}`, { token: a.token });
    try {
      const [x, y, z] = [await createChannel(l.conv.app, a, 'race-x'), await createChannel(l.conv.app, a, 'race-y'), await createChannel(l.conv.app, a, 'race-z')];
      const f = await folder(l.conv.app, a, '경합');
      for (const id of [x, y, z]) expect((await place(l.conv.app, a, f.id, id)).statusCode).toBe(204);
      const [one, two] = await Promise.all([
        place(l.conv.app, a, f.id, z, { before_conversation_id: x }),
        place(l.conv.app, a, f.id, y, { before_conversation_id: x }),
      ]);
      expect([one.statusCode, two.statusCode]).toEqual([204, 204]);
      const final = (await list(l.conv.app, a))[0]?.conversation_ids;
      // 가능한 직렬화 결과는 둘뿐: z 먼저 → [z, y, x], y 먼저 → [y, z, x].
      expect([[z, y, x], [y, z, x]]).toContainEqual(final);
      await ws.waitFor((fr) => fr.type === 'sidebar_folders.changed' && JSON.stringify(fr.folders[0]?.conversation_ids) === JSON.stringify(final));
      // 표식 뒤에도 마지막 프레임 = 최종 목록(오래된 프레임이 뒤에 오지 않음).
      expect((await req(l.conv.app, 'PATCH', `${BASE}/${f.id}`, a, { collapsed: true })).statusCode).toBe(200);
      await ws.waitFor((fr) => fr.type === 'sidebar_folders.changed' && fr.folders[0]?.collapsed === true);
      const changed = ws.frames.filter((fr) => fr.type === 'sidebar_folders.changed');
      expect(changed.at(-2)).toEqual({ type: 'sidebar_folders.changed', folders: [{ ...f, conversation_ids: final }] });
    } finally {
      ws.close();
    }
  });

  it('FR-CONV-07 sidebar_folders.changed는 본인의 두 연결에 전체 목록, 다른 사용자·봇 연결 0, 봇 리스너 폴더 라우트 404', async () => {
    const l = (lc = await setupBotListener({ humanWs: true }));
    const owner1 = await as(l.conv.app, 'a');
    const owner2 = await as(l.conv.app, 'a');
    const other = await as(l.conv.app, 'b');
    const base = `ws://127.0.0.1:${l.mainPort}`;
    const ws1 = await connected(base, { token: owner1.token });
    const ws2 = await connected(base, { token: owner2.token });
    const wsOther = await connected(base, { token: other.token });
    const botWs = await connectedBot(l.botPort, l.token);
    try {
      const created = await req(l.conv.app, 'POST', BASE, owner1, { name: '비밀 폴더' });
      expect(created.statusCode).toBe(201);
      const f = created.json<SidebarFolder>();
      const expected = { type: 'sidebar_folders.changed', folders: [f] };
      expect(await ws1.waitFor((x) => x.type === 'sidebar_folders.changed')).toEqual(expected);
      expect(await ws2.waitFor((x) => x.type === 'sidebar_folders.changed')).toEqual(expected);
      expect((await req(l.conv.app, 'PATCH', `${BASE}/${f.id}`, owner2, { collapsed: true })).statusCode).toBe(200);
      await ws1.waitFor((x) => x.type === 'sidebar_folders.changed' && x.folders[0]?.collapsed === true);

      // 표식: 다른 사용자 연결의 큐가 비워진 뒤에도 폴더 프레임 0.
      expect((await req(l.conv.app, 'POST', BASE, other, { name: '표식' })).statusCode).toBe(201);
      await wsOther.waitFor((x) => x.type === 'sidebar_folders.changed');
      expect(wsOther.frames.filter((x) => x.type === 'sidebar_folders.changed')).toHaveLength(1);
      expect(ws1.frames.filter((x) => x.type === 'sidebar_folders.changed')).toHaveLength(2);
      for (const frame of [...botWs.frames, ...wsOther.frames]) expect(JSON.stringify(frame)).not.toContain('비밀 폴더');

      expect((await bot(l, 'GET', 'sidebar-folders')).status).toBe(404);
      expect((await bot(l, 'POST', 'sidebar-folders', { name: 'x' })).status).toBe(404);
      expect((await bot(l, 'DELETE', `sidebar-folders/${f.id}`)).status).toBe(404);
    } finally {
      ws1.close();
      ws2.close();
      wsOther.close();
      botWs.close();
    }
  });
});
