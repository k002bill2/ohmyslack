import { useEffect, useRef, useState, type FocusEvent, type RefObject } from 'react';

/**
 * 런타임 터치↔비터치 전환(UI_STATES §2-15-2 규칙 3): `sheetMode`가 이전 값과 달라지면(첫 렌더 제외)
 * 열린 액션 표면(메뉴·반응 선택기·시트)을 닫고, 표면이 열려 있었거나 포커스가 항목 안에 있었다면
 * 표면이 언마운트된 뒤 포커스를 항목으로 돌린다 — 이미 다른 유효한 곳에 있으면 건드리지 않는다(REVIEW §3-14).
 * 「항목 안」은 focusin/focusout으로 유지한 ref로 판정한다(제거된 요소는 focusout을 안 보낼 수 있어 표면 상태가 우선).
 */
export function useModeFlipCleanup(opts: {
  readonly item: RefObject<HTMLElement | null>;
  readonly sheetMode: boolean;
  readonly open: boolean;
  readonly close: () => void;
}) {
  const { item, sheetMode, open, close } = opts;
  const last = useRef(sheetMode);
  const within = useRef(false);
  const [refocus, setRefocus] = useState(false);
  useEffect(() => {
    if (last.current === sheetMode) return;
    last.current = sheetMode;
    if (!open && !within.current) return;
    close();
    setRefocus(true);
  }, [sheetMode, open, close]);
  useEffect(() => {
    if (!refocus || open) return;
    setRefocus(false);
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && active.isConnected) return;
    item.current?.focus({ preventScroll: true });
  }, [refocus, open, item]);
  return {
    onFocus: () => {
      within.current = true;
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) within.current = false;
    },
  };
}
