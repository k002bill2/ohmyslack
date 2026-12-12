/**
 * 사이드바 끌기 Pointer Events 상태 기계(UI_STATES §2-22-16-2): idle → pressed → (터치) lifted → dragging → idle.
 * 마우스·펜(P1) = 4px 넘게 움직이면 끌기. 터치(T1, 시트 모드) = 500ms 머물면 들림, 들린 뒤 움직이면 끌기,
 * 안 움직이고 떼면 메뉴(행 메뉴 길게 누르기와 같은 타이머·판정 — 끌기를 켜면 행의 길게 누르기 대신 이 훅이 맡는다).
 * 컨테이너(`.space-sections`) 위임 처리기 하나로 행·폴더 머리를 모두 받는다. 참고 출처: 일반 관념.
 */
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { LONG_PRESS_MS, MOVE_TOLERANCE_PX, swallowFollowingClick } from '../../ui/touch-actions.js';
import { autoScrollDelta, DND_START_PX, dropTarget, targetKey, type DragItem, type DropLayout, type DropTarget } from './dnd.js';

export interface DragView {
  readonly item: DragItem;
  readonly label: string;
  readonly target: DropTarget;
  readonly layout: DropLayout;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SidebarDragOptions {
  readonly enabled: boolean;
  /** 터치 T1(들기 → 끌기 / 뗄 때 메뉴)을 쓸지 — compact·터치 우선(시트 모드)일 때만. */
  readonly sheet: boolean;
  readonly root: RefObject<HTMLElement | null>;
  /** 끌 수 있는 요소면 끄는 것 + 이름. 아니면 null(DM·나간 채널·「⋯」 등). */
  readonly itemOf: (el: HTMLElement) => { readonly item: DragItem; readonly label: string } | null;
  readonly measure: () => DropLayout;
  readonly onStart: (item: DragItem, label: string) => void;
  readonly onDrop: (item: DragItem, target: DropTarget) => void;
  readonly onCancel: (item: DragItem) => void;
  /** T1: 들린 뒤 움직이지 않고 뗌 = 메뉴. */
  readonly onMenu: (el: HTMLElement, at: { readonly x: number; readonly y: number }) => void;
}

const DRAGGABLE = '.space-folder-toggle[data-folder-id], .space-item[data-space-id]';
const CURSOR_ATTR = 'data-dnd-cursor';

interface Press {
  readonly el: HTMLElement;
  readonly item: DragItem;
  readonly label: string;
  readonly pointerId: number;
  readonly touch: boolean;
  readonly x0: number;
  readonly y0: number;
  lifted: boolean;
  dragging: boolean;
  layout: DropLayout | null;
  target: DropTarget;
  x: number;
  y: number;
}

/** 위임 처리기 + 그릴 상태(끌기 중 표시·들린 요소). */
export function useSidebarDrag(options: SidebarDragOptions) {
  const opts = useRef(options);
  opts.current = options;
  const press = useRef<Press | null>(null);
  const teardown = useRef<(() => void) | null>(null);
  const swallowClick = useRef(false);
  const menuClick = useRef<(() => void) | null>(null);
  const [view, setView] = useState<DragView | null>(null);
  const [lifted, setLifted] = useState<DragItem | null>(null);

  const reset = () => {
    teardown.current?.();
    teardown.current = null;
    press.current = null;
    document.body.removeAttribute(CURSOR_ATTR);
    setView(null);
    setLifted(null);
  };
  useEffect(
    () => () => {
      reset();
      menuClick.current?.();
    },
    [],
  );
  // 끌기를 끄는 상태(레일·메뉴 열림 등)가 되면 진행 중 누르기를 조용히 접는다.
  useEffect(() => {
    if (!options.enabled && press.current !== null) {
      const p = press.current;
      reset();
      if (p.dragging) opts.current.onCancel(p.item);
    }
  }, [options.enabled]);

  const publish = (p: Press) => {
    if (p.layout === null) return;
    document.body.setAttribute(CURSOR_ATTR, p.target.kind === 'none' ? 'no-drop' : 'grabbing');
    const rect = p.el.getBoundingClientRect();
    setView({ item: p.item, label: p.label, target: p.target, layout: p.layout, x: p.x, y: p.y, width: rect.width, height: rect.height });
  };
  const retarget = (p: Press) => {
    if (p.layout === null) return;
    const next = dropTarget(p.layout, { x: p.x, y: p.y }, p.item);
    p.target = targetKey(next) === targetKey(p.target) ? p.target : next;
    publish(p);
  };
  const cancel = () => {
    const p = press.current;
    if (p === null) return;
    reset();
    if (p.dragging) opts.current.onCancel(p.item);
  };
  const begin = (p: Press) => {
    p.dragging = true;
    swallowClick.current = true;
    if (p.el.hasPointerCapture?.(p.pointerId) === false) p.el.setPointerCapture(p.pointerId);
    p.layout = opts.current.measure();
    setLifted(null);
    opts.current.onStart(p.item, p.label);
    retarget(p);
    const tick = () => {
      const cur = press.current;
      const box = opts.current.root.current;
      if (cur === null || !cur.dragging || box === null) return;
      const delta = autoScrollDelta(box.getBoundingClientRect(), cur.y);
      if (delta !== 0) {
        const max = Math.max(0, box.scrollHeight - box.clientHeight);
        const next = Math.min(max, Math.max(0, box.scrollTop + delta));
        if (next !== box.scrollTop) {
          box.scrollTop = next;
          cur.layout = opts.current.measure();
          retarget(cur);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    let frame = requestAnimationFrame(tick);
    const prev = teardown.current;
    teardown.current = () => {
      cancelAnimationFrame(frame);
      prev?.();
    };
  };

  const listen = (p: Press) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const move = (e: PointerEvent) => {
      if (e.pointerId !== p.pointerId) return;
      p.x = e.clientX;
      p.y = e.clientY;
      if (p.dragging) return retarget(p);
      const dist = Math.hypot(e.clientX - p.x0, e.clientY - p.y0);
      if (!p.touch) {
        if (dist > DND_START_PX) begin(p);
      } else if (dist > MOVE_TOLERANCE_PX) {
        // 들기 전 = 스크롤 경로(끌기 0), 들린 뒤 = 끌기 시작.
        if (p.lifted) begin(p);
        else reset();
      }
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== p.pointerId) return;
      if (p.dragging) {
        const target = p.layout === null ? p.target : dropTarget(p.layout, { x: e.clientX, y: e.clientY }, p.item);
        reset();
        opts.current.onDrop(p.item, target);
        return;
      }
      if (p.lifted) {
        // 메뉴(포털 시트)가 손가락 아래에 열린다 — 따라오는 클릭은 사이드바 밖(시트 항목)에 떨어지므로 문서 전체에서 삼킨다.
        menuClick.current?.();
        menuClick.current = swallowFollowingClick(true);
        reset();
        opts.current.onMenu(p.el, { x: p.x0, y: p.y0 });
        return;
      }
      reset();
    };
    const pointerCancel = (e: PointerEvent) => {
      if (e.pointerId === p.pointerId) cancel();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !p.dragging) return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    };
    const hidden = () => {
      if (document.visibilityState === 'hidden') cancel();
    };
    // 들린 뒤·끄는 중 터치 스크롤 막기(non-passive). 들기 전에는 막지 않는다(스크롤 그대로).
    const touchMove = (e: TouchEvent) => {
      if (p.lifted || p.dragging) e.preventDefault();
    };
    const scroll = () => {
      if (p.dragging) {
        p.layout = opts.current.measure();
        retarget(p);
      } else if (p.touch && !p.lifted) reset();
    };
    const secondPointer = (e: PointerEvent) => {
      if (e.pointerId !== p.pointerId) cancel();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', pointerCancel);
    window.addEventListener('pointerdown', secondPointer, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('touchmove', touchMove, { passive: false });
    window.addEventListener('scroll', scroll, true);
    if (p.touch) {
      timer = setTimeout(() => {
        timer = null;
        p.lifted = true;
        setLifted(p.item);
      }, LONG_PRESS_MS);
    }
    teardown.current = () => {
      if (timer !== null) clearTimeout(timer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', pointerCancel);
      window.removeEventListener('pointerdown', secondPointer, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('touchmove', touchMove);
      window.removeEventListener('scroll', scroll, true);
    };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    swallowClick.current = false;
    const o = opts.current;
    if (!o.enabled || press.current !== null || e.button !== 0 || e.isPrimary === false) return;
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>(DRAGGABLE) : null;
    if (el === null || !e.currentTarget.contains(el)) return;
    const touch = e.pointerType === 'touch';
    if (touch && !o.sheet) return;
    const found = o.itemOf(el);
    if (found === null) return;
    const p: Press = { el, ...found, pointerId: e.pointerId, touch, x0: e.clientX, y0: e.clientY, lifted: false, dragging: false, layout: null, target: { kind: 'none' }, x: e.clientX, y: e.clientY };
    press.current = p;
    listen(p);
  };
  /** 끌기 뒤 따라오는 클릭 1회를 삼킨다(행 선택·폴더 토글 0 — DND-AC-01). 들린 뒤 뗀 메뉴 경로는 `swallowFollowingClick`. */
  const onClickCapture = (e: ReactMouseEvent<HTMLElement>) => {
    // 포털(시트·메뉴)의 클릭도 React 트리로 올라온다 — DOM상 사이드바 안의 클릭만 삼킨다.
    if (!swallowClick.current || !(e.target instanceof Node) || !e.currentTarget.contains(e.target)) return;
    swallowClick.current = false;
    e.preventDefault();
    e.stopPropagation();
  };
  /** 키보드 활성화(Enter·Space)는 끌기와 무관 — 남아 있는 삼키기를 푼다(클릭이 따라오지 않은 취소 뒤). */
  const onKeyDownCapture = () => {
    swallowClick.current = false;
  };
  /** 터치 누르는 중 contextmenu(안드로이드 길게 누르기)는 막는다 — 메뉴는 뗄 때 연다. 끄는 중 우클릭 = 취소. */
  const onContextMenuCapture = (e: ReactMouseEvent<HTMLElement>) => {
    const p = press.current;
    if (p === null) return;
    e.preventDefault();
    e.stopPropagation();
    if (p.dragging) cancel();
  };

  // 처리기는 늘 단다: 놓은 순간 끌기가 꺼져도 따라오는 클릭 1회는 삼켜야 한다.
  return { view, lifted, handlers: { onPointerDown, onClickCapture, onContextMenuCapture, onKeyDownCapture } };
}
