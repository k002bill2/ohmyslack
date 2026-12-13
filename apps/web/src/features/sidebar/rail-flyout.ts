/**
 * 접힌 사이드바 레일 묶음 + 플라이아웃(RAIL-FLY, UI_STATES §2-3-1). 참고 출처: 일반 관념(아이콘 레일 + 호버 플라이아웃).
 * 묶음 = 기존 `groupSpaces()`(폴더 → 채널 → 대화), 배지 = 기존 `collapsedSummary()`. 새 데이터 규칙 없음.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SidebarFolderView, Space } from '../../data';
import { collapsedSummary, groupSpaces, pinBotDms, type CollapsedSummary } from './folders.js';

/** 레일을 지나가기만 하는 포인터로 열리지 않게 하는 오버 지연(의도 판정). */
export const RAIL_FLYOUT_OPEN_DELAY_MS = 150;
/** 대각선 이동·안전 영역 이탈을 용서하는 닫힘 유예(WCAG 1.4.13 Hoverable). */
export const RAIL_FLYOUT_CLOSE_GRACE_MS = 300;

export type RailBundleKey = 'folders' | 'channels' | 'dms';

export interface RailSection {
  readonly key: string;
  /** 폴더 이름(폴더 묶음만). 없으면 제목 없는 평면 목록. */
  readonly title?: string;
  readonly spaces: readonly Space[];
}

export interface RailBundle {
  readonly key: RailBundleKey;
  readonly sections: readonly RailSection[];
  /** 묶음 안 전부(표시 순서). */
  readonly spaces: readonly Space[];
  readonly summary: CollapsedSummary;
  /** 선택 항목이 이 묶음 안에 있음. */
  readonly current: boolean;
}

function bundle(key: RailBundleKey, sections: readonly RailSection[], selectedId: string | null): RailBundle {
  const spaces = sections.flatMap((s) => s.spaces);
  return { key, sections, spaces, summary: collapsedSummary(spaces), current: spaces.some((s) => s.id === selectedId) };
}

/**
 * 묶음 목록. `folders`가 null(폴더 UI 없음·조회 실패·로딩)이거나 0개면 「폴더」 묶음 없음 — 모든 채널은 「채널」.
 * 폴더 접힘(`folder.collapsed`)은 무시하고 폴더 안 채널을 모두 담는다(레일 자체가 줄인 보기).
 */
export function railBundles(spaces: readonly Space[], folders: readonly SidebarFolderView[] | null, selectedId: string | null): readonly RailBundle[] {
  const g = groupSpaces(spaces, folders ?? [], selectedId);
  const dms = bundle('dms', [{ key: 'dms', spaces: pinBotDms(g.dms) }], selectedId);
  const channels = bundle('channels', [{ key: 'channels', spaces: g.channels }], selectedId);
  if (g.folders.length === 0) return [channels, dms];
  const folderSections = g.folders.map((f) => ({ key: f.folder.id, title: f.folder.name, spaces: f.all }));
  return [bundle('folders', folderSections, selectedId), channels, dms];
}

export interface RailFlyoutState {
  readonly open: RailBundleKey | null;
  /** 클릭·탭·키보드로 연 경우, 또는 패널 안으로 포커스가 들어온 경우 — 포인터 이탈로 닫히지 않는다. */
  readonly pinned: boolean;
  /** 키보드로 열어 패널 항목에 포커스를 보내야 함. */
  readonly focusPanel: boolean;
}

const CLOSED: RailFlyoutState = { open: null, pinned: false, focusPanel: false };

/** 열림 대기·오버 열림·고정·닫힘 유예 상태 기계(§2-3-1 상태표). `hover = false`(coarse 포인터)면 오버로 열지 않는다. */
export function useRailFlyout(hover: boolean) {
  const [state, setState] = useState<RailFlyoutState>(CLOSED);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = useCallback(() => {
    if (openTimer.current !== null) clearTimeout(openTimer.current);
    if (closeTimer.current !== null) clearTimeout(closeTimer.current);
    openTimer.current = null;
    closeTimer.current = null;
  }, []);
  useEffect(() => clear, [clear]);
  const close = useCallback(() => {
    clear();
    setState(CLOSED);
  }, [clear]);
  const enter = (key: RailBundleKey) => {
    if (!hover) return;
    clear();
    if (state.open === key || (state.open !== null && state.pinned)) return;
    // 오버로 이미 열려 있으면 의도가 확인됨 — 지연 없이 교체.
    if (state.open !== null) setState({ open: key, pinned: false, focusPanel: false });
    else openTimer.current = setTimeout(() => setState({ open: key, pinned: false, focusPanel: false }), RAIL_FLYOUT_OPEN_DELAY_MS);
  };
  const leave = () => {
    if (openTimer.current !== null) clearTimeout(openTimer.current);
    openTimer.current = null;
    if (state.open === null || state.pinned) return;
    if (closeTimer.current !== null) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setState(CLOSED), RAIL_FLYOUT_CLOSE_GRACE_MS);
  };
  const keep = () => {
    if (closeTimer.current !== null) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const toggle = (key: RailBundleKey) => {
    clear();
    setState(state.open === key && state.pinned ? CLOSED : { open: key, pinned: true, focusPanel: false });
  };
  const openByKeyboard = (key: RailBundleKey) => {
    clear();
    setState({ open: key, pinned: true, focusPanel: true });
  };
  const focused = () => setState((s) => (s.focusPanel ? { ...s, focusPanel: false } : s));
  /** 오버로 연 패널에 키보드 포커스가 들어오면 고정 — 유예 타이머가 포커스한 행을 언마운트하지 않게(REVIEW 3.14). */
  const pin = () => {
    keep();
    setState((s) => (s.open !== null && !s.pinned ? { ...s, pinned: true } : s));
  };
  return { state, enter, leave, keep, toggle, openByKeyboard, close, focused, pin };
}
