/** CMP-43 사이드바 폴더 수용 기준(UI_STATES §2-22-15 FOLDER-AC). 참고 출처: 일반 관념(사이드바 사용자 정의 섹션). */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SIDEBAR_FOLDER_ERROR_CODES, SIDEBAR_FOLDER_LIMIT } from '../../../../packages/shared/src/sidebar-folders.js';
import { Sidebar } from '../../src/features/sidebar';
import { SIDEBAR_FOLDER_COPY } from '../../src/features/sidebar/copy.js';
import { ch, dm, flush, harness, raw, uuid } from './folders-harness.js';

afterEach(cleanup);

const C = { a: ch(1, '기획'), b: ch(2, '디자인'), c: ch(3, '공지'), d: ch(4, '운영') };
const D1 = dm(1, '검증 오너');
const BEL = String.fromCharCode(7);
const folderHead = (name: string) => document.querySelector<HTMLButtonElement>('.space-folder-toggle[title="' + name + '"]')!;
const row = (id: string) => document.querySelector<HTMLElement>('.space-item[data-space-id="' + id + '"]')!;
const sectionTitles = () =>
  [...document.querySelectorAll('.space-section')].map((s) => s.querySelector('.space-folder-toggle')?.getAttribute('title') ?? s.querySelector('h2')?.textContent);
const rowsIn = (el: Element | null | undefined) => [...(el?.querySelectorAll<HTMLElement>('.space-item[data-space-id]') ?? [])].map((r) => r.dataset['spaceId']);
const folderSection = (name: string) => folderHead(name).closest('section');
const channelsSection = () => [...document.querySelectorAll('.space-section')].find((s) => s.querySelector('h2')?.textContent === '채널') ?? null;
const shiftF10 = (el: HTMLElement) => act(() => void fireEvent.keyDown(el, { key: 'F10', shiftKey: true }));
const click = async (el: Element) => {
  await act(async () => void fireEvent.click(el));
  await flush();
};
const strip = (html: string) => html.replace(/ (id|aria-labelledby|aria-controls)="[^"]*"/g, '');

describe('사이드바 폴더 FOLDER-AC', () => {
  it('FOLDER-AC-01 폴더 0개: 섹션·행·클래스가 기능 전과 같고 추가 요소는 상단 동작 줄 「새 폴더…」 버튼 1개', async () => {
    const before = render(<Sidebar spaces={[C.a, C.c, D1]} selectedId={null} collapsed={false} onSelect={() => undefined} />);
    const plain = strip(before.container.querySelector('.space-sections')!.outerHTML);
    before.unmount();
    await harness({ spaces: [C.a, C.c, D1], folders: [] });
    const entry = screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.create });
    expect(strip(document.querySelector('.space-sections')!.outerHTML)).toBe(plain);
    expect(entry.parentElement?.className).toBe('sidebar-actions');
    const paths = [...entry.querySelectorAll('svg path')].map((p) => p.getAttribute('d'));
    expect(paths).toHaveLength(3);
    expect(paths.slice(0, 2)).toEqual(['M8 6.67v4', 'M6 8.67h4']);
  });

  // 폴더 안 순서: 「대화 목록 순서」 → `conversation_ids`(서버 position) 순서로 대체(UI_STATES §2-22-16-0 ★1안, dnd-web).
  it('FOLDER-AC-02 표시 순서 = 폴더(position 0) → 폴더(1) → 「채널」 → 「대화」, 폴더 안은 conversation_ids 순서', async () => {
    await harness({ spaces: [C.a, C.b, C.c, D1], folders: [raw(2, '뒤', 1, [C.a.id]), raw(1, '앞', 0, [C.b.id])] });
    expect(sectionTitles()).toEqual(['앞', '뒤', '채널', '대화']);
    cleanup();
    await harness({ spaces: [C.b, C.a, C.c], folders: [raw(1, '묶음', 0, [C.a.id, C.b.id])] });
    expect(rowsIn(folderSection('묶음'))).toEqual([C.a.id, C.b.id]);
  });

  it('FOLDER-AC-03 머리 = h2 > button[aria-expanded], aria-controls = 목록 ul, 클릭하면 즉시 토글 + PATCH {collapsed} 1회', async () => {
    const h = await harness({ spaces: [C.a], folders: [raw(1, '프로젝트', 0, [C.a.id])] });
    const btn = folderHead('프로젝트');
    expect(btn.parentElement?.tagName).toBe('H2');
    expect(btn.type).toBe('button');
    expect(document.getElementById(btn.getAttribute('aria-controls')!)?.tagName).toBe('UL');
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    act(() => void fireEvent.click(btn));
    expect(folderHead('프로젝트').getAttribute('aria-expanded')).toBe('false');
    await flush();
    expect(h.calls.patch).toEqual([{ id: uuid(1), collapsed: true }]);
  });

  it('FOLDER-AC-04 접기 연타 3회 → PATCH 3회·최종 = 마지막 값, 늦은 첫 응답 무시. 실패면 원래 값 + G-215 1회', async () => {
    const h = await harness({ spaces: [C.a], folders: [raw(1, '운영', 0, [C.a.id])] });
    const resolvers: (() => void)[] = [];
    h.setCollapsePatch(() => new Promise((res) => resolvers.push(() => res({ ok: true, value: null }))));
    for (let i = 0; i < 3; i += 1) act(() => void fireEvent.click(folderHead('운영')));
    expect(h.calls.patch).toHaveLength(3);
    expect(folderHead('운영').getAttribute('aria-expanded')).toBe('false');
    await act(async () => resolvers[2]!());
    await act(async () => resolvers[0]!());
    await act(async () => resolvers[1]!());
    await flush();
    expect(folderHead('운영').getAttribute('aria-expanded')).toBe('false');
    h.setCollapsePatch(() => Promise.resolve({ ok: false, status: 503 }));
    await click(folderHead('운영'));
    expect(folderHead('운영').getAttribute('aria-expanded')).toBe('false');
    expect(h.announce.mock.calls.filter(([t]) => t.startsWith(SIDEBAR_FOLDER_COPY.writeFailed))).toHaveLength(1);
  });

  it('FOLDER-AC-05 접힌 폴더 합계: 멘션 합 배지·굵게·↳ 1개·접근 이름 꼬리, 99+ 상한, 펼치면 합계 0', async () => {
    const spaces = [ch(1, 'x', { mentionCount: 2, unreadCount: 1 }), ch(2, 'y', { unreadThreadCount: 1 }), ch(3, 'z', { mentionCount: 5, left: true })];
    await harness({ spaces, folders: [raw(1, '운영', 0, spaces.map((s) => s.id), true)] });
    const btn = folderHead('운영');
    expect(btn.querySelector('.unread-badge')?.textContent).toBe('2');
    expect(btn.querySelector('.unread-badge')?.getAttribute('aria-hidden')).toBe('true');
    expect(btn.classList.contains('space-folder-unread')).toBe(true);
    expect(btn.querySelectorAll('.thread-dot')).toHaveLength(1);
    expect(btn.querySelector('.visually-hidden')?.textContent).toBe(', 멘션 2개, 안 읽은 채널 있음, 새 답글 있음');
    expect(screen.getByRole('button', { name: '운영, 멘션 2개, 안 읽은 채널 있음, 새 답글 있음' })).toBe(btn);
    cleanup();
    const many = [ch(1, 'x', { mentionCount: 120 })];
    await harness({ spaces: many, folders: [raw(1, '많음', 0, [many[0]!.id], true)] });
    expect(folderHead('많음').querySelector('.unread-badge')?.textContent).toBe('99+');
    await click(folderHead('많음'));
    expect(folderHead('많음').querySelector('.unread-badge')).toBeNull();
    expect(folderHead('많음').querySelector('.visually-hidden')).toBeNull();
  });

  it('FOLDER-AC-06 현재 대화가 접힌 폴더 안 → 그 행 1개만(aria-current), 머리 접힘, 합계에서 제외', async () => {
    const a = ch(1, 'x', { mentionCount: 3 });
    const b = ch(2, 'y', { mentionCount: 1 });
    await harness({ spaces: [a, b], selectedId: a.id, folders: [raw(1, '운영', 0, [a.id, b.id], true)] });
    expect(rowsIn(folderSection('운영'))).toEqual([a.id]);
    expect(row(a.id).getAttribute('aria-current')).toBe('page');
    expect(folderHead('운영').getAttribute('aria-expanded')).toBe('false');
    expect(folderHead('운영').querySelector('.unread-badge')?.textContent).toBe('1');
  });

  it('FOLDER-AC-07 빈 폴더(펼침) → 「비어 있음」 p 1개·탭 정류장 추가 0, 접힘이면 p 0', async () => {
    await harness({ spaces: [C.a], folders: [raw(1, '보관', 0, []), raw(2, '접힘', 1, [], true)] });
    const empty = folderSection('보관')!.querySelectorAll('p.space-folder-empty');
    expect(empty).toHaveLength(1);
    expect(empty[0]!.textContent).toBe(SIDEBAR_FOLDER_COPY.empty);
    expect(empty[0]!.hasAttribute('tabindex')).toBe(false);
    expect(folderSection('접힘')!.querySelectorAll('p.space-folder-empty')).toHaveLength(0);
  });

  it('FOLDER-AC-08 로딩: 목록 2xx·폴더 GET 대기 → Skeleton 유지(채널 행 0), 폴더 2xx 뒤 한 번에 묶인 목록', async () => {
    const h = await harness({ spaces: [C.a, C.c], folders: [raw(1, '묶음', 0, [C.a.id])], firstGet: 'pending' });
    expect(document.querySelectorAll('.space-item[data-space-id]')).toHaveLength(0);
    expect(document.querySelector('.space-sections .space-list')).not.toBeNull();
    await h.releaseGet();
    expect(rowsIn(folderSection('묶음'))).toEqual([C.a.id]);
    expect(rowsIn(channelsSection())).toEqual([C.c.id]);
  });

  it('FOLDER-AC-09 폴더 GET 실패 → 평면 목록 + role=status G-214 + 「다시 시도」, 진입점·폴더 메뉴 0, 다시 시도 → GET +1·폴더 표시', async () => {
    const h = await harness({ spaces: [C.a, C.c, D1], folders: [raw(1, '묶음', 0, [C.a.id])], firstGet: 'fail' });
    const status = screen.getByRole('status');
    expect(status.textContent).toContain(SIDEBAR_FOLDER_COPY.loadFailed);
    expect(rowsIn(channelsSection())).toEqual([C.a.id, C.c.id]);
    expect(screen.queryByRole('button', { name: SIDEBAR_FOLDER_COPY.create })).toBeNull();
    shiftF10(row(C.a.id));
    expect(screen.queryByRole('menu')).toBeNull();
    const gets = h.calls.get;
    await click(within(status).getByRole('button', { name: '다시 시도' }));
    expect(h.calls.get).toBe(gets + 1);
    expect(screen.queryByText(SIDEBAR_FOLDER_COPY.loadFailed)).toBeNull();
    expect(rowsIn(folderSection('묶음'))).toEqual([C.a.id]);
  });

  it('FOLDER-AC-10 만들기 검증: 빈 이름·41자·제어문자 → 문구 + aria-invalid + 요청 0, maxlength 0, IME 조합 중 Enter 제출 0', async () => {
    const h = await harness({ spaces: [C.a], folders: [] });
    await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.create }));
    const input = screen.getByLabelText(SIDEBAR_FOLDER_COPY.nameLabel) as HTMLInputElement;
    expect(input.hasAttribute('maxlength')).toBe(false);
    const submit = screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.createSubmit });
    for (const [value, text] of [
      ['   ', SIDEBAR_FOLDER_COPY.errors.empty],
      ['가'.repeat(41), SIDEBAR_FOLDER_COPY.errors.tooLong],
      ['a' + BEL + 'b', SIDEBAR_FOLDER_COPY.errors.invalidChars],
    ] as const) {
      fireEvent.change(input, { target: { value } });
      await click(submit);
      expect(screen.getByRole('alert').textContent).toBe(text);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(input);
    }
    fireEvent.change(input, { target: { value: '업무' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    await flush();
    expect(h.calls.post).toHaveLength(0);
  });

  it('FOLDER-AC-11 409 이름 중복·상한 → 각 문장·Dialog 유지·포커스 입력란, 30개면 입력란 0 + 상한 문장 + 「닫기」, POST 0', async () => {
    const h = await harness({ spaces: [C.a], folders: [] });
    await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.create }));
    const input = screen.getByLabelText(SIDEBAR_FOLDER_COPY.nameLabel);
    h.fail.post = () => ({ ok: false, status: 409, code: SIDEBAR_FOLDER_ERROR_CODES.nameTaken }) as never;
    fireEvent.change(input, { target: { value: '업무' } });
    await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.createSubmit }));
    expect(screen.getByRole('alert').textContent).toBe(SIDEBAR_FOLDER_COPY.errors.nameTaken);
    expect(document.activeElement).toBe(input);
    h.fail.post = () => ({ ok: false, status: 409, code: SIDEBAR_FOLDER_ERROR_CODES.limit }) as never;
    await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.createSubmit }));
    expect(screen.getByRole('dialog').textContent).toContain(SIDEBAR_FOLDER_COPY.errors.limit);
    cleanup();
    const full = Array.from({ length: SIDEBAR_FOLDER_LIMIT }, (_, i) => raw(i + 1, 'f' + i, i));
    const h2 = await harness({ spaces: [C.a], folders: full });
    await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.create }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    expect(dialog.textContent).toContain(SIDEBAR_FOLDER_COPY.errors.limit);
    expect(within(dialog).getAllByRole('button', { name: '닫기' }).length).toBeGreaterThan(0);
    expect(h2.calls.post).toHaveLength(0);
  });

  it('FOLDER-AC-12 만들기 201 → Dialog 닫힘·새 폴더 머리가 「채널」 바로 위·포커스 새 머리·G-216 1회', async () => {
    const h = await harness({ spaces: [C.a], folders: [raw(1, '기존', 0)] });
    await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.create }));
    fireEvent.change(screen.getByLabelText(SIDEBAR_FOLDER_COPY.nameLabel), { target: { value: ' 업무 ' } });
    await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.createSubmit }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h.calls.post).toEqual(['업무']);
    expect(sectionTitles()).toEqual(['기존', '업무', '채널']);
    expect(document.activeElement).toBe(folderHead('업무'));
    expect(h.announce.mock.calls.filter(([t]) => t === SIDEBAR_FOLDER_COPY.created('업무'))).toHaveLength(1);
  });

  it('FOLDER-AC-13 폴더 메뉴 항목 4개 순서, 맨 위 「위로 이동」 aria-disabled(요청 0), 「아래로 이동」 → PATCH {position:i+1} 1회·포커스 같은 머리', async () => {
    const h = await harness({ spaces: [C.a], folders: [raw(1, '첫째', 0), raw(2, '둘째', 1)] });
    await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.menuLabel('첫째') }));
    const menu = screen.getByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual([SIDEBAR_FOLDER_COPY.rename, SIDEBAR_FOLDER_COPY.moveUp, SIDEBAR_FOLDER_COPY.moveDown, SIDEBAR_FOLDER_COPY.remove]);
    expect(items[1]!.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(items[0]);
    await click(items[1]!);
    expect(h.calls.patch).toHaveLength(0);
    if (screen.queryByRole('menu') === null) await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.menuLabel('첫째') }));
    await click(within(screen.getByRole('menu')).getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.moveDown }));
    expect(h.calls.patch).toEqual([{ id: uuid(1), position: 1 }]);
    expect(sectionTitles().slice(0, 2)).toEqual(['둘째', '첫째']);
    expect(document.activeElement).toBe(folderHead('첫째'));
  });

  it('FOLDER-AC-14 삭제 확인: 본문에 이름·채널 수, 「삭제」 → DELETE 1회 → 채널이 「채널」로·행 수 불변, 포커스 다음 머리', async () => {
    const h = await harness({ spaces: [C.a, C.b, C.c], folders: [raw(1, '지울것', 0, [C.a.id, C.b.id]), raw(2, '남음', 1)] });
    const rowsBefore = document.querySelectorAll('.space-item[data-space-id]').length;
    await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.menuLabel('지울것') }));
    await click(screen.getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.remove }));
    expect(screen.getByRole('dialog').textContent).toContain(SIDEBAR_FOLDER_COPY.deleteBody('지울것', 2));
    await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.deleteConfirm }));
    expect(h.calls.del).toEqual([uuid(1)]);
    expect(rowsIn(channelsSection())).toEqual([C.a.id, C.b.id, C.c.id]);
    expect(document.querySelectorAll('.space-item[data-space-id]').length).toBe(rowsBefore);
    expect(document.activeElement).toBe(folderHead('남음'));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('FOLDER-AC-15 채널 행 「⋯」(tabindex -1·이름)·Shift+F10·ContextMenu·우클릭 → 메뉴: 그룹 + radio(현재 checked) + 새 폴더… + 폴더에서 빼기, DM은 0', async () => {
    await harness({ spaces: [C.a, C.c, D1], folders: [raw(1, '하나', 0, [C.a.id]), raw(2, '둘', 1)] });
    const more = screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.channelMenuLabel(C.a.name) });
    expect(more.getAttribute('tabindex')).toBe('-1');
    expect(more.getAttribute('aria-haspopup')).toBe('menu');
    for (const open of [() => fireEvent.keyDown(row(C.a.id), { key: 'F10', shiftKey: true }), () => fireEvent.keyDown(row(C.a.id), { key: 'ContextMenu' }), () => fireEvent.contextMenu(row(C.a.id)), () => fireEvent.click(more)]) {
      act(() => void open());
      const menu = screen.getByRole('menu');
      const group = within(menu).getByRole('group', { name: SIDEBAR_FOLDER_COPY.moveTo });
      const radios = within(group).getAllByRole('menuitemradio');
      expect(radios.map((r) => [r.textContent?.replace('✓', ''), r.getAttribute('aria-checked')])).toEqual([['하나', 'true'], ['둘', 'false']]);
      // 폴더 안 채널은 그룹 앞에 「위로/아래로 이동」(G-221, §2-22-16-6)이 붙는다.
      expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual([
        SIDEBAR_FOLDER_COPY.channelMoveUp,
        SIDEBAR_FOLDER_COPY.channelMoveDown,
        SIDEBAR_FOLDER_COPY.create,
        SIDEBAR_FOLDER_COPY.removeFromFolder,
      ]);
      act(() => void fireEvent.keyDown(menu, { key: 'Escape' }));
      expect(document.activeElement).toBe(row(C.a.id));
    }
    shiftF10(row(C.c.id));
    expect(within(screen.getByRole('menu')).queryByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.removeFromFolder })).toBeNull();
    act(() => void fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' }));
    shiftF10(row(D1.id));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.queryByRole('button', { name: SIDEBAR_FOLDER_COPY.channelMenuLabel(D1.name) })).toBeNull();
  });

  it('FOLDER-AC-16 폴더 선택 → PUT 1회·행이 새 폴더·포커스 그 행, 접힌 대상이면 머리 + G-216, 같은 폴더 = 요청 0, 빼기 → DELETE 1회', async () => {
    const h = await harness({ spaces: [C.a, C.c], folders: [raw(1, '열림', 0), raw(2, '닫힘', 1, [], true)] });
    shiftF10(row(C.c.id));
    await click(screen.getByRole('menuitemradio', { name: '열림' }));
    expect(h.calls.put).toEqual([[uuid(1), C.c.id]]);
    expect(rowsIn(folderSection('열림'))).toEqual([C.c.id]);
    expect(document.activeElement).toBe(row(C.c.id));
    shiftF10(row(C.c.id));
    await click(screen.getByRole('menuitemradio', { name: '열림' }));
    expect(h.calls.put).toHaveLength(1);
    shiftF10(row(C.a.id));
    await click(screen.getByRole('menuitemradio', { name: '닫힘' }));
    expect(document.activeElement).toBe(folderHead('닫힘'));
    expect(h.announce).toHaveBeenCalledWith(SIDEBAR_FOLDER_COPY.moved(C.a.name, '닫힘'));
    shiftF10(row(C.c.id));
    await click(screen.getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.removeFromFolder }));
    expect(h.calls.del).toEqual([C.c.id]);
    expect(rowsIn(channelsSection())).toEqual([C.c.id]);
    expect(document.activeElement).toBe(row(C.c.id));
  });

  it('FOLDER-AC-17 채널 메뉴 「새 폴더…」 → 201 + PUT 204 → 포커스 옮긴 행. PUT 실패 → 폴더 남음·G-215·포커스 새 머리', async () => {
    const h = await harness({ spaces: [C.a, C.c], folders: [] });
    shiftF10(row(C.a.id));
    await click(screen.getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.create }));
    expect(screen.getByRole('dialog').textContent).toContain(SIDEBAR_FOLDER_COPY.createFromChannel(C.a.name));
    fireEvent.change(screen.getByLabelText(SIDEBAR_FOLDER_COPY.nameLabel), { target: { value: '새것' } });
    await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.createSubmit }));
    expect(h.calls.put).toEqual([[h.server()[0]!.id, C.a.id]]);
    expect(rowsIn(folderSection('새것'))).toEqual([C.a.id]);
    expect(document.activeElement).toBe(row(C.a.id));
    h.fail.put = () => ({ ok: false, status: 503 }) as never;
    shiftF10(row(C.c.id));
    await click(screen.getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.create }));
    fireEvent.change(screen.getByLabelText(SIDEBAR_FOLDER_COPY.nameLabel), { target: { value: '둘째' } });
    await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.createSubmit }));
    expect(folderHead('둘째')).toBeTruthy();
    expect(rowsIn(channelsSection())).toEqual([C.c.id]);
    expect(h.announce.mock.calls.some(([t]) => t.startsWith(SIDEBAR_FOLDER_COPY.writeFailed))).toBe(true);
    expect(document.activeElement).toBe(folderHead('둘째'));
  });

  it('FOLDER-AC-18 sidebar_folders.changed → 통째 교체, 열린 메뉴 닫힘·포커스 연 요소(사라졌으면 FF7), 진행 중 이전 GET 무시', async () => {
    const h = await harness({ spaces: [C.a], folders: [raw(1, '하나', 0), raw(2, '둘', 1)] });
    const opener = screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.menuLabel('둘') });
    await click(opener);
    expect(screen.getByRole('menu')).toBeTruthy();
    act(() => h.state.replace([raw(1, '하나', 0), raw(2, '둘', 1, [C.a.id])]));
    await flush();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(opener);
    await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.menuLabel('둘') }));
    act(() => h.state.replace([raw(1, '하나', 0)]));
    await flush();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(folderHead('하나'));
    h.setServer([]);
    let pending!: Promise<boolean>;
    act(() => void (pending = h.state.refresh()));
    act(() => h.state.replace([raw(3, '프레임', 0)]));
    await act(async () => void (await pending));
    expect(sectionTitles()[0]).toBe('프레임');
  });

  it('FOLDER-AC-19 레일(72px, RAIL-FLY §2-3-1로 교체): 행 대신 묶음(폴더·채널·대화), 폴더 플라이아웃 = 폴더 순서(접힌 폴더 포함)·폴더 토글 0, 「⋯」·진입점 0', async () => {
    await harness({ spaces: [C.a, C.b, C.c], collapsed: true, folders: [raw(1, '접힘', 0, [C.b.id], true), raw(2, '열림', 1, [C.a.id])] });
    const nav = screen.getByRole('navigation');
    expect([...nav.querySelectorAll<HTMLElement>('button.rail-bundle')].map((b) => b.dataset['bundle'])).toEqual(['folders', 'channels', 'dms']);
    expect(nav.querySelectorAll('.space-item[data-space-id], h2.visually-hidden, .space-folder-toggle')).toHaveLength(0);
    await click(nav.querySelector<HTMLElement>('button.rail-bundle[data-bundle="folders"]')!);
    const fly = within(nav).getByRole('region');
    expect([...fly.querySelectorAll('.space-section-title')].map((h) => h.textContent)).toEqual(['접힘', '열림']);
    expect([...fly.querySelectorAll<HTMLElement>('.space-item[data-space-id]')].map((r) => r.dataset['spaceId'])).toEqual([C.b.id, C.a.id]);
    expect(nav.querySelectorAll('.space-folder-toggle, .space-folder-menu, .space-row-menu')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: SIDEBAR_FOLDER_COPY.create })).toBeNull();
  });

  it('FOLDER-AC-25 메뉴 Esc(FF1)·Dialog 취소(FF2)·이름 바꾸기 성공(FF3) 뒤 activeElement는 body가 아니다', async () => {
    await harness({ spaces: [C.a], folders: [raw(1, '하나', 0)] });
    const opener = screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.menuLabel('하나') });
    await click(opener);
    act(() => void fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' }));
    expect(document.activeElement).toBe(opener);
    await click(opener);
    await click(screen.getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.rename }));
    const input = screen.getByLabelText(SIDEBAR_FOLDER_COPY.nameLabel) as HTMLInputElement;
    expect(input.value).toBe('하나');
    await click(screen.getByRole('button', { name: '취소' }));
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(opener);
    await click(opener);
    await click(screen.getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.rename }));
    fireEvent.change(screen.getByLabelText(SIDEBAR_FOLDER_COPY.nameLabel), { target: { value: '바뀜' } });
    await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.renameSubmit }));
    expect(document.activeElement).toBe(folderHead('바뀜'));
  });

  it('FOLDER-AC-25 머리 「⋯」 → 폴더 삭제… → Esc(FF2) 뒤 포커스 = 그 「⋯」, 메뉴는 닫힘(data-open 없음 — 숨김은 opacity라 focus 가능)', async () => {
    await harness({ spaces: [C.a], folders: [raw(1, '하나', 0)] });
    const opener = screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.menuLabel('하나') });
    await click(opener);
    await click(screen.getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.remove }));
    act(() => void fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' }));
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(opener.hasAttribute('data-open')).toBe(false);
  });
});
