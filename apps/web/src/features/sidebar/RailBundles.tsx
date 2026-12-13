/**
 * 접힌 레일(72px) 공간 목록 자리 — 「폴더(있을 때)·채널·대화」 묶음 버튼 + 비모달 플라이아웃(RAIL-FLY, UI_STATES §2-3-1).
 * disclosure 버튼(`aria-expanded`·`aria-controls`) + `role="region"` 패널. 패널은 트리거 바로 다음 형제(포털 아님)라
 * Tab 순서가 「트리거 → 패널 행 → 다음 묶음」이다. 참고 출처: 일반 관념(아이콘 레일 + 호버 플라이아웃).
 */
import { useEffect, useId, useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { Space } from '../../data';
import { COLLAPSED_LABEL_SEPARATOR, ERROR_COPY, SIDEBAR_COPY } from '../../ui/copy.js';
import { ErrorState } from '../../ui/ErrorState.js';
import { useTouchActions } from '../../ui/touch-actions.js';
import { SIDEBAR_FOLDER_COPY, SIDEBAR_RAIL_COPY, SIDEBAR_SHELL_COPY } from './copy.js';
import { FolderIcon, HashIcon, MessageSquareIcon } from './icons.js';
import { railBundles, useRailFlyout, type RailBundle, type RailBundleKey } from './rail-flyout.js';
import { SpaceListItem } from './SpaceListItem.js';
import { BADGE_CAP, mentionLabel } from './UnreadBadge.js';
import type { SidebarProps } from './Sidebar.js';

const LABEL: Readonly<Record<RailBundleKey, string>> = {
  folders: SIDEBAR_RAIL_COPY.folders,
  channels: SIDEBAR_SHELL_COPY.sectionChannels,
  dms: SIDEBAR_SHELL_COPY.sectionDms,
};
const ICON: Readonly<Record<RailBundleKey, () => ReactNode>> = {
  folders: () => <FolderIcon />,
  channels: () => <HashIcon />,
  dms: () => <MessageSquareIcon />,
};

/** 트리거 접근 이름 = 보이는 라벨 + 상태(기존 `collapsedLabel` 구분자). */
export function bundleLabel(b: RailBundle): string {
  const parts = [LABEL[b.key]];
  if (b.summary.mentions > 0) parts.push(mentionLabel(b.summary.mentions));
  if (b.summary.unread) parts.push(SIDEBAR_RAIL_COPY.unread);
  if (b.current) parts.push(SIDEBAR_RAIL_COPY.current);
  return parts.join(COLLAPSED_LABEL_SEPARATOR);
}

function BundleMark({ b }: { readonly b: RailBundle }) {
  const { mentions, unread } = b.summary;
  if (mentions > 0) {
    return (
      <span className="unread-badge" aria-hidden="true">
        {mentions > BADGE_CAP ? `${BADGE_CAP}+` : mentions}
      </span>
    );
  }
  return unread ? <span className="rail-bundle-dot" aria-hidden="true" /> : null;
}

const rowsOf = (panel: HTMLElement | null) => Array.from(panel?.querySelectorAll<HTMLButtonElement>('.space-item[data-space-id]') ?? []);

interface PanelProps {
  readonly id: string;
  readonly bundle: RailBundle;
  readonly trigger: HTMLButtonElement | null;
  readonly sidebar: SidebarProps;
  readonly error: boolean;
  readonly focusPanel: boolean;
  readonly onFocused: () => void;
  /** 패널 안 포커스 진입 → 고정(오버로 열린 패널도 유예 타이머로 닫히지 않게). */
  readonly onFocusIn: () => void;
  readonly onClose: () => void;
  readonly onPointerEnter: () => void;
  readonly onPointerLeave: () => void;
}

/** 패널 위치 = CSSOM 사용자 속성(CSP style-src 'self', SidebarMenu 방식). 레일 오른쪽 끝·트리거 위 + 뷰포트 안 clamp는 CSS. */
function placePanel(el: HTMLElement | null, trigger: HTMLElement | null) {
  if (el === null || trigger === null) return;
  const rail = trigger.closest('.sidebar')?.getBoundingClientRect() ?? trigger.getBoundingClientRect();
  el.style.setProperty('--rail-fly-x', `${rail.right}px`);
  el.style.setProperty('--rail-fly-y', `${trigger.getBoundingClientRect().top}px`);
  el.style.setProperty('--rail-fly-h', `${el.offsetHeight}px`);
}

/** 렌더마다 + 열려 있는 동안 `.rail-bundles` 스크롤·window resize마다 다시 잰다(트리거가 움직이면 패널도 따라감). */
function usePanelPosition(panel: React.RefObject<HTMLDivElement | null>, trigger: HTMLElement | null) {
  useLayoutEffect(() => placePanel(panel.current, trigger));
  useEffect(() => {
    if (trigger === null) return;
    const sync = () => placePanel(panel.current, trigger);
    const scroller = trigger.closest('.rail-bundles');
    scroller?.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync, { passive: true });
    return () => {
      scroller?.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
    };
  }, [panel, trigger]);
}

/** 포커스한 행이 목록 갱신으로 사라지면 같은 자리 다음 행, 없으면 트리거(body 금지 — REVIEW 3.14). */
function useFocusRescue(panel: React.RefObject<HTMLDivElement | null>, trigger: HTMLElement | null) {
  const last = useRef<{ readonly id: string; readonly index: number } | null>(null);
  useLayoutEffect(() => {
    const at = last.current;
    if (at === null) return;
    const rows = rowsOf(panel.current);
    if (rows.some((r) => r.dataset['spaceId'] === at.id)) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected) return;
    const next = rows[Math.min(at.index, rows.length - 1)];
    last.current = null;
    (next ?? trigger)?.focus();
  });
  return (e: FocusEvent<HTMLElement>) => {
    const rows = rowsOf(panel.current);
    const index = rows.indexOf(e.target as HTMLButtonElement);
    last.current = index < 0 ? null : { id: rows[index]!.dataset['spaceId'] ?? '', index };
  };
}

/** 빈 묶음 행동. 트리거로 먼저 → 닫기 → Dialog 열기 — Dialog가 트리거를 복귀 대상으로 잡는다(취소해도 body 금지, REVIEW 3.14). */
function PanelEmpty({ bundle, sidebar, backToTrigger }: { readonly bundle: RailBundle; readonly sidebar: SidebarProps; readonly backToTrigger: () => void }) {
  const dms = bundle.key === 'dms';
  const owner = sidebar.account?.role === 'owner';
  const action = dms
    ? sidebar.onStartDm && { label: SIDEBAR_COPY.startDm, run: sidebar.onStartDm }
    : owner && sidebar.onCreateChannel
      ? { label: SIDEBAR_COPY.createChannel, run: sidebar.onCreateChannel }
      : sidebar.onBrowseChannels && { label: SIDEBAR_COPY.browseChannels, run: sidebar.onBrowseChannels };
  return (
    <div className="rail-flyout-empty">
      <p>{dms ? SIDEBAR_RAIL_COPY.emptyDms : SIDEBAR_RAIL_COPY.emptyChannels}</p>
      {action && (
        <button type="button" className="btn btn-secondary rail-flyout-action"
          onClick={() => {
            backToTrigger();
            action.run();
          }}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}

function RailFlyout(p: PanelProps) {
  const panel = useRef<HTMLDivElement>(null);
  const { bundle, sidebar, trigger } = p;
  usePanelPosition(panel, trigger);
  const onRowFocus = useFocusRescue(panel, trigger);
  useEffect(() => {
    if (!p.focusPanel) return;
    p.onFocused();
    const rows = rowsOf(panel.current);
    const target = rows.find((r) => r.dataset['spaceId'] === sidebar.selectedId) ?? rows[0] ?? panel.current?.querySelector<HTMLElement>('button');
    target?.focus();
  });
  const backToTrigger = () => {
    if (trigger?.isConnected === true) trigger.focus();
    p.onClose();
  };
  const choose = (id: string) => {
    // 트리거로 먼저(행이 언마운트되어도 body로 떨어지지 않게) → 닫기 → 선택. 다른 대화면 AppShell 규칙이 이어받는다.
    backToTrigger();
    if (id !== sidebar.selectedId) sidebar.onSelect(id);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const rows = rowsOf(panel.current);
    const index = rows.indexOf(document.activeElement as HTMLButtonElement);
    const move = (next: number) => {
      e.preventDefault();
      rows[(next + rows.length) % rows.length]?.focus();
    };
    if (e.key === 'ArrowDown') move(index + 1);
    else if (e.key === 'ArrowUp') move(index < 0 ? rows.length - 1 : index - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(rows.length - 1);
    else if (e.key === 'Escape' || e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      backToTrigger();
    }
  };
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    const to = e.relatedTarget as Node | null;
    if (to === null || panel.current?.contains(to) === true || trigger?.contains(to) === true) return;
    p.onClose();
  };
  const row = (space: Space) => (
    <SpaceListItem key={space.id} space={space} selected={space.id === sidebar.selectedId} collapsed={false} onSelect={choose} {...(sidebar.onRejoin ? { onRejoin: sidebar.onRejoin } : {})} />
  );
  return (
    <div ref={panel} id={p.id} role="region" aria-label={SIDEBAR_RAIL_COPY.panelLabel(LABEL[bundle.key])} className="rail-flyout" onKeyDown={onKeyDown} onBlur={onBlur} onFocus={(e) => {
        p.onFocusIn();
        onRowFocus(e);
      }} onPointerEnter={p.onPointerEnter} onPointerLeave={p.onPointerLeave}>
      <div className="rail-flyout-head">
        <span className="rail-flyout-title">{LABEL[bundle.key]}</span>
        <span className="rail-flyout-count">{SIDEBAR_RAIL_COPY.count(bundle.spaces.length)}</span>
      </div>
      <div className="rail-flyout-body">
        {p.error ? (
          <ErrorState message={ERROR_COPY.network} {...(sidebar.onRetryList ? { onRetry: sidebar.onRetryList } : {})} />
        ) : bundle.spaces.length === 0 && bundle.key !== 'folders' ? (
          <PanelEmpty bundle={bundle} sidebar={sidebar} backToTrigger={backToTrigger} />
        ) : (
          bundle.sections.map((s) => (
            <section key={s.key} className="space-section">
              {s.title !== undefined && <h3 className="space-section-title">{s.title}</h3>}
              <ul className="space-list">{s.spaces.map(row)}</ul>
              {s.title !== undefined && s.spaces.length === 0 && <p className="space-folder-empty">{SIDEBAR_FOLDER_COPY.empty}</p>}
            </section>
          ))
        )}
      </div>
    </div>
  );
}

/** 바깥 pointerdown이면 닫는다(트리거·패널 안은 제외 — 트리거 재클릭은 토글이 처리). */
function useOutsideClose(root: React.RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (root.current?.contains(e.target as Node) !== true) close();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [root, open, close]);
}

/** 열린 묶음이 사라지면(폴더 0개·조회 실패로 「폴더」 묶음 제거) 닫고, 포커스가 body로 떨어졌으면 「채널」 트리거로(REVIEW 3.14). */
function useVanishedBundle(open: RailBundleKey | null, list: readonly RailBundle[], close: () => void, fallback: () => HTMLElement | null) {
  useLayoutEffect(() => {
    if (open === null || list.some((b) => b.key === open)) return;
    close();
    if (document.activeElement === null || document.activeElement === document.body) fallback()?.focus();
  });
}

/** 레일 안 포커스 추적(Sidebar가 펼침 전환 때 포커스를 펼친 목록으로 넘기는 데 쓴다). */
export interface RailFocusWithin {
  readonly onFocus: () => void;
  readonly onBlur: (e: FocusEvent<HTMLElement>) => void;
}

/** 레일 묶음 목록. 오류(목록 0 + 요청 실패)면 「채널」 묶음 1개 + 패널 안 ErrorState(72px 폭에서 문장 불가). */
export function RailBundles({ sidebar, error, focusWithin }: { readonly sidebar: SidebarProps; readonly error: boolean; readonly focusWithin?: RailFocusWithin }) {
  const hover = !useTouchActions();
  const fly = useRailFlyout(hover);
  const root = useRef<HTMLDivElement>(null);
  const triggers = useRef(new Map<RailBundleKey, HTMLButtonElement>());
  const panelId = useId();
  useOutsideClose(root, fly.state.open !== null, fly.close);
  const folderList = sidebar.folderApi !== undefined && sidebar.folders?.status === 'ready' ? sidebar.folders.folders : null;
  const all = railBundles(sidebar.spaces, folderList, sidebar.selectedId);
  const list = error ? all.filter((b) => b.key === 'channels') : all;
  useVanishedBundle(fly.state.open, list, fly.close, () => triggers.current.get('channels') ?? null);
  const onKeyDown = (key: RailBundleKey) => (e: KeyboardEvent<HTMLButtonElement>) => {
    // 클릭으로 고정한 패널은 포커스가 트리거에 남는다 — 여기서도 Esc·←로 닫고(포커스 유지), 바깥으로 전파하지 않는다.
    if ((e.key === 'Escape' || e.key === 'ArrowLeft') && fly.state.open === key) {
      e.preventDefault();
      e.stopPropagation();
      fly.close();
      return;
    }
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight' || (e.key === 'ArrowDown' && fly.state.open === key)) {
      e.preventDefault();
      fly.openByKeyboard(key);
    }
  };
  return (
    <div ref={root} className="rail-bundles" onFocus={focusWithin?.onFocus} onBlur={focusWithin?.onBlur}>
      {list.map((b) => {
        const open = fly.state.open === b.key;
        const id = `${panelId}-${b.key}`;
        return (
          <div key={b.key} className="rail-bundle-slot">
            <button
              ref={(el) => void (el === null ? triggers.current.delete(b.key) : triggers.current.set(b.key, el))}
              type="button"
              className="rail-bundle"
              data-bundle={b.key}
              aria-expanded={open}
              aria-controls={id}
              aria-label={bundleLabel(b)}
              {...(b.current ? { 'data-current': 'true' } : {})}
              {...(open ? { 'data-open': 'true' } : {})}
              onClick={() => fly.toggle(b.key)}
              onKeyDown={onKeyDown(b.key)}
              onKeyUp={(e) => e.key === ' ' && e.preventDefault()}
              onFocus={(e) => e.currentTarget.scrollIntoView?.({ block: 'nearest' })}
              onPointerEnter={() => fly.enter(b.key)}
              onPointerLeave={fly.leave}
            >
              <span className="rail-bundle-icon" aria-hidden="true">
                {ICON[b.key]()}
              </span>
              <span className="rail-bundle-label">{LABEL[b.key]}</span>
              <BundleMark b={b} />
            </button>
            {open && (
              <RailFlyout
                id={id}
                bundle={b}
                trigger={triggers.current.get(b.key) ?? null}
                sidebar={sidebar}
                error={error}
                focusPanel={fly.state.focusPanel}
                onFocused={fly.focused}
                onFocusIn={fly.pin}
                onClose={fly.close}
                onPointerEnter={fly.keep}
                onPointerLeave={fly.leave}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
