/** 대화 헤더 「대화 더보기」 → 「폴더로 이동…」(UI_STATES §2-22-6, FOLDER2-02). 참고 출처: 일반 관념(사이드바 사용자 정의 섹션). */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult, SidebarFolderView } from '../../src/data';
import { HeaderMenu } from '../../src/features/layout/HeaderMenu.js';
import { useHeaderFolderMenu, type HeaderFolderMove } from '../../src/features/layout/header-folder-menu.js';
import { SIDEBAR_FOLDER_COPY } from '../../src/features/sidebar/copy.js';

afterEach(cleanup);

const folder = (id: string, name: string, position: number, ids: string[] = []): SidebarFolderView => ({ id, name, position, collapsed: false, conversationIds: ids });
const CH = { id: 'c-1', name: '기획' };
const OTHER = { id: 'c-2', name: '운영' };

function deferred() {
  let resolve: (v: ActionResult<null>) => void = () => undefined;
  const promise = new Promise<ActionResult<null>>((r) => (resolve = r));
  return { promise, resolve };
}

function setup(opts: { readonly row?: boolean; readonly folders?: readonly SidebarFolderView[] } = {}) {
  const calls = { place: [] as string[][], unplace: [] as string[], create: [] as string[] };
  let placeImpl: () => Promise<ActionResult<null>> = () => Promise.resolve({ ok: true, value: null });
  const announce = vi.fn<(t: string) => void>();
  const move: HeaderFolderMove = {
    folders: opts.folders ?? [folder('f-1', '프로젝트', 0, [CH.id]), folder('f-2', '보관', 1)],
    announce,
    api: {
      place: (f, c) => {
        calls.place.push([f, c]);
        return placeImpl();
      },
      unplace: (c) => {
        calls.unplace.push(c);
        return Promise.resolve({ ok: true, value: null });
      },
      create: (name) => {
        calls.create.push(name);
        return Promise.resolve({ ok: true, value: 'f-new' });
      },
    },
  };
  function Host({ channel }: { readonly channel: { readonly id: string; readonly name: string } }) {
    const menu = useHeaderFolderMenu(move, channel);
    return (
      <>
        {opts.row !== false && (
          <nav className="sidebar">
            <button type="button" className="space-item" data-space-id={channel.id}>
              {channel.name}
            </button>
          </nav>
        )}
        <HeaderMenu {...(menu.screen === undefined ? {} : { folderScreen: menu.screen })} />
        {menu.dialog}
      </>
    );
  }
  const utils = render(<Host channel={CH} />);
  return {
    calls,
    announce,
    setPlace: (fn: typeof placeImpl) => (placeImpl = fn),
    switchTo: (channel: typeof CH) => utils.rerender(<Host channel={channel} />),
  };
}

const more = () => screen.getByRole('button', { name: '대화 더보기' });
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
async function openFolders() {
  await act(async () => void fireEvent.click(more()));
  await act(async () => void fireEvent.click(screen.getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.moveToMenu })));
}

describe('FOLDER2-02 대화 헤더 「폴더로 이동…」', () => {
  it('FOLDER2-02 더보기 → 「폴더로 이동…」 → 같은 자리 2단 메뉴: radio(현재 checked)·새 폴더…·폴더에서 빼기, 첫 항목 포커스', async () => {
    setup();
    await openFolders();
    const menu = screen.getByRole('menu', { name: SIDEBAR_FOLDER_COPY.moveTo });
    expect(menu.closest('.header-menu')).not.toBeNull();
    const radios = within(menu).getAllByRole('menuitemradio');
    expect(radios.map((r) => [r.textContent?.replace('✓', ''), r.getAttribute('aria-checked')])).toEqual([
      ['프로젝트', 'true'],
      ['보관', 'false'],
    ]);
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual([SIDEBAR_FOLDER_COPY.create, SIDEBAR_FOLDER_COPY.removeFromFolder]);
    expect(document.activeElement).toBe(radios[0]);
    expect(more().getAttribute('aria-expanded')).toBe('true');
  });

  it('FOLDER2-02 폴더 선택 → PUT 1회·G-216·포커스 = 사이드바 그 채널 행(FF6). 같은 폴더 = 요청 0. Esc = 「대화 더보기」로', async () => {
    const h = setup();
    await openFolders();
    await act(async () => void fireEvent.click(screen.getByRole('menuitemradio', { name: /프로젝트/ })));
    await flush();
    expect(h.calls.place).toEqual([]);
    await openFolders();
    await act(async () => void fireEvent.click(screen.getByRole('menuitemradio', { name: /보관/ })));
    await flush();
    expect(h.calls.place).toEqual([['f-2', CH.id]]);
    expect(h.announce).toHaveBeenCalledWith(SIDEBAR_FOLDER_COPY.moved(CH.name, '보관'));
    expect(document.activeElement).toBe(document.querySelector('.sidebar .space-item'));
    await openFolders();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await flush();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(more());
  });

  it('FOLDER2-06 compact·터치에서도 「폴더로 이동…」은 같은 팝오버 안 2단 화면 — 별도 시트(dialog) 0, 메뉴는 늘 하나, Esc = 「대화 더보기」', async () => {
    const h = setup({ row: false });
    await act(async () => void fireEvent.click(more()));
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    await act(async () => void fireEvent.click(screen.getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.moveToMenu })));
    expect(screen.queryByRole('dialog')).toBeNull();
    const menus = screen.getAllByRole('menu');
    expect(menus).toHaveLength(1);
    expect(menus[0]!.getAttribute('aria-label')).toBe(SIDEBAR_FOLDER_COPY.moveTo);
    expect(menus[0]!.closest('.header-menu')).not.toBeNull();
    expect(document.activeElement).toBe(within(menus[0]!).getAllByRole('menuitemradio')[0]);
    await act(async () => void fireEvent.click(within(menus[0]!).getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.removeFromFolder })));
    await flush();
    expect(h.calls.unplace).toEqual([CH.id]);
    expect(document.activeElement).toBe(more());
    await openFolders();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await flush();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(more());
  });

  it('FOLDER2-02 늦은 응답: PUT 대기 중 다른 대화로 옮기면 응답이 와도 낭독·포커스 이동 0', async () => {
    const h = setup();
    const d = deferred();
    h.setPlace(() => d.promise);
    await openFolders();
    await act(async () => void fireEvent.click(screen.getByRole('menuitemradio', { name: /보관/ })));
    h.switchTo(OTHER);
    await flush();
    more().focus();
    await act(async () => d.resolve({ ok: true, value: null }));
    await flush();
    expect(h.announce).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(more());
  });

  it('FOLDER2-02 「새 폴더…」 → 만들기 Dialog(채널 보조 문장) → POST + PUT → 포커스 그 채널 행', async () => {
    const h = setup();
    await openFolders();
    await act(async () => void fireEvent.click(screen.getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.create })));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain(SIDEBAR_FOLDER_COPY.createFromChannel(CH.name));
    fireEvent.change(within(dialog).getByLabelText(SIDEBAR_FOLDER_COPY.nameLabel), { target: { value: '업무' } });
    await act(async () => void fireEvent.click(within(dialog).getByRole('button', { name: SIDEBAR_FOLDER_COPY.createSubmit })));
    await flush();
    await flush();
    expect(h.calls.create).toEqual(['업무']);
    expect(h.calls.place).toEqual([['f-new', CH.id]]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('.sidebar .space-item'));
  });
});
