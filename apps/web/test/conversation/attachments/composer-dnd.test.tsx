/** 작성기 끌어다 놓기 첨부 + 전역 드롭 가드(브리프 composer-dnd 사양 1~6). */
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ATTACHMENTS_PER_MESSAGE_MAX, type AttachmentView } from '../../../../../packages/shared/src/index.js';
import type { ActionResult } from '../../../src/data/index.js';
import { Composer, useFileDropGuard } from '../../../src/features/conversation';
import { installFileDropGuard } from '../../../src/features/conversation/attachments/drop-guard.js';
import { attachment } from './fixtures.js';

afterEach(cleanup);

type Result = ActionResult<AttachmentView>;

function file(name: string, type: string): File {
  return new File([new Uint8Array(4)], name, { type });
}

/** jsdom에는 DataTransfer가 없어 모양만 흉내 낸다. */
function transfer(files: readonly File[], types: readonly string[] = ['Files']) {
  return { types: [...types], files: [...files], items: [], dropEffect: 'copy' };
}
const textDrag = () => transfer([], ['text/plain']);

function mount(upload?: (f: File) => Promise<Result>) {
  render(<Composer label="메시지" onSend={vi.fn()} {...(upload === undefined ? {} : { onUpload: upload })} />);
  const box = () => screen.getByRole('textbox', { name: '메시지' });
  const card = () => box().closest('.composer') as HTMLElement;
  /** 이벤트를 보내고 기본 동작이 막혔는지 돌려준다. */
  const fire = async (type: 'dragEnter' | 'dragOver' | 'dragLeave' | 'drop', el: Element, data: ReturnType<typeof transfer>) => {
    const ev = createEvent[type](el, { dataTransfer: data });
    await act(async () => {
      fireEvent(el, ev);
    });
    return ev.defaultPrevented;
  };
  return { box, card, fire };
}

const ok = () => vi.fn(async () => ({ ok: true, value: attachment({ mime: 'image/png' }) }) as Result);

describe('Composer 끌어다 놓기', () => {
  it('파일 드래그 진입 → data-dropping=true, 자식 위 이동에도 유지, 이탈하면 해제', async () => {
    const { box, card, fire } = mount(ok());
    const data = transfer([file('cat.png', 'image/png')]);
    expect(card().hasAttribute('data-dropping')).toBe(false);
    await fire('dragEnter', card(), data);
    expect(card().getAttribute('data-dropping')).toBe('true');
    expect(await fire('dragOver', card(), data)).toBe(true);
    // 자식(textarea)으로 이동: 자식 진입 → 부모 이탈 순서. 깜빡이지 않는다.
    await fire('dragEnter', box(), data);
    await fire('dragLeave', card(), data);
    expect(card().getAttribute('data-dropping')).toBe('true');
    await fire('dragLeave', box(), data);
    expect(card().hasAttribute('data-dropping')).toBe(false);
  });

  it('드롭 → preventDefault, 칩 생성·업로드 호출, 강조 해제, 입력란 포커스', async () => {
    const upload = ok();
    const { box, card, fire } = mount(upload);
    const data = transfer([file('cat.png', 'image/png')]);
    await fire('dragEnter', box(), data);
    expect(await fire('drop', box(), data)).toBe(true);
    expect(screen.getByTitle('cat.png')).toBeTruthy();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(card().hasAttribute('data-dropping')).toBe(false);
    expect(document.activeElement).toBe(box());
  });

  it('텍스트와 함께 끌어도 파일을 첨부한다(드롭은 파일 우선)', async () => {
    const upload = ok();
    const { card, fire } = mount(upload);
    await fire('drop', card(), transfer([file('cat.png', 'image/png')], ['text/plain', 'Files']));
    expect(screen.getByTitle('cat.png')).toBeTruthy();
  });

  it('가득 차면(full) 강조 없음·dropEffect=none, 드롭해도 추가 0', async () => {
    const upload = vi.fn(() => new Promise<Result>(() => {}));
    const { card, fire } = mount(upload);
    const many = Array.from({ length: ATTACHMENTS_PER_MESSAGE_MAX }, (_, i) => file(`f${i}.png`, 'image/png'));
    await fire('drop', card(), transfer(many));
    const calls = upload.mock.calls.length;
    const data = transfer([file('extra.png', 'image/png')]);
    await fire('dragEnter', card(), data);
    expect(card().hasAttribute('data-dropping')).toBe(false);
    await fire('dragOver', card(), data);
    expect(data.dropEffect).toBe('none');
    expect(await fire('drop', card(), data)).toBe(true);
    expect(screen.queryByTitle('extra.png')).toBeNull();
    expect(upload.mock.calls.length).toBe(calls);
  });

  it('텍스트 드래그는 반응하지 않는다(기본 동작 유지)', async () => {
    const upload = ok();
    const { card, fire } = mount(upload);
    await fire('dragEnter', card(), textDrag());
    expect(card().hasAttribute('data-dropping')).toBe(false);
    expect(await fire('dragOver', card(), textDrag())).toBe(false);
    expect(await fire('drop', card(), textDrag())).toBe(false);
    expect(upload).not.toHaveBeenCalled();
  });

  it('onUpload 없으면 반응하지 않는다', async () => {
    const { card, fire } = mount();
    const data = transfer([file('cat.png', 'image/png')]);
    await fire('dragEnter', card(), data);
    expect(card().hasAttribute('data-dropping')).toBe(false);
    expect(await fire('drop', card(), data)).toBe(false);
    expect(screen.queryByTitle('cat.png')).toBeNull();
  });
});

function Guarded({ children }: { readonly children?: React.ReactNode }) {
  useFileDropGuard();
  return <>{children}</>;
}

describe('전역 드롭 가드', () => {
  const fireOn = (type: 'dragOver' | 'drop', el: Element, data: ReturnType<typeof transfer>) => {
    const ev = createEvent[type](el, { dataTransfer: data });
    fireEvent(el, ev);
    return ev.defaultPrevented;
  };

  it('작성기 밖 파일 dragover/drop → 기본 동작만 막는다(첨부 없음)', () => {
    render(<Guarded />);
    const data = transfer([file('page.html', 'text/html')]);
    expect(fireOn('dragOver', document.body, data)).toBe(true);
    expect(fireOn('drop', document.body, data)).toBe(true);
  });

  it('파일이 아닌 드래그는 막지 않는다', () => {
    render(<Guarded />);
    expect(fireOn('dragOver', document.body, textDrag())).toBe(false);
    expect(fireOn('drop', document.body, textDrag())).toBe(false);
  });

  it('작성기 안 드롭과 충돌하지 않는다(첨부됨)', async () => {
    const upload = ok();
    render(
      <Guarded>
        <Composer label="메시지" onSend={vi.fn()} onUpload={upload} />
      </Guarded>,
    );
    await act(async () => {
      fireOn('drop', screen.getByRole('textbox', { name: '메시지' }), transfer([file('cat.png', 'image/png')]));
    });
    expect(screen.getByTitle('cat.png')).toBeTruthy();
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('언마운트하면 리스너를 해제한다', () => {
    const { unmount } = render(<Guarded />);
    unmount();
    expect(fireOn('drop', document.body, transfer([file('page.html', 'text/html')]))).toBe(false);
  });
});

describe('전역 가드 + 작성기 dropEffect (QA P2)', () => {
  it('window 가드가 걸려도 작성기 위 Files dragover의 최종 dropEffect는 copy, 밖은 none', async () => {
    const dispose = installFileDropGuard(window);
    try {
      const { card } = mount(ok());
      const over = (el: Element) => {
        const data = { ...transfer([file('cat.png', 'image/png')]), dropEffect: 'move' };
        const ev = createEvent.dragOver(el, { dataTransfer: data, bubbles: true });
        fireEvent(el, ev);
        return { data, prevented: ev.defaultPrevented };
      };
      const inside = over(card());
      expect(inside.data.dropEffect).toBe('copy');
      expect(inside.prevented).toBe(true);
      const outside = over(document.body);
      expect(outside.data.dropEffect).toBe('none');
      expect(outside.prevented).toBe(true);
    } finally {
      dispose();
    }
  });
});
