import { useId, useRef, type ReactElement } from 'react';
import type { StatusBoardItemView, StatusBoardView } from '../../data';
import { STATUS_BOARD_COPY } from '../../ui/copy.js';
import { StateGlyph } from './icons.js';
import { hasCopy, itemHref, rowFocusTarget } from './StatusBoardRow.js';
import { StatusRowCopyChip } from './StatusRowCopyChip.js';
import { StatusRowDismissButton, StatusRowNote, useRowDismiss, type StatusDismissHandler } from './StatusRowDismiss.js';
import { StatusRowFocus, isFocusableLane, type LaneFocus } from './StatusRowFocus.js';
import { groupStages, laneMeta, requestMeta, type StageLanes, type StageRequest, type StageUnlinked } from './stages.js';
import './status-board.css';
import './status-stages.css';

type ItemState = StatusBoardItemView['state'];
type OpenHandler = (href: string, item: { readonly botUserId: string; readonly itemId: string }) => void;

export interface StatusStagesProps {
  readonly board: StatusBoardView;
  /** 경과 계산 시계 — 화면 표시 시계(`useStatusLiveness`), 끊김이면 updated_at(경과가 멈춤). */
  readonly clock: number;
  readonly reachable: (conversationId: string) => boolean;
  readonly onOpen: OpenHandler;
  readonly onDismiss?: StatusDismissHandler;
  readonly onDismissGone?: () => void;
  readonly laneFocus?: LaneFocus;
}

interface EntryProps {
  readonly botUserId: string;
  readonly entryKey: string;
  readonly kind: 'request' | 'lane';
  readonly state: ItemState;
  readonly label: string;
  readonly meta: string;
  /** 실제 항목(번호 칩·detail·「확인」). 종결된 요청(항목 없음)은 null. */
  readonly item: StatusBoardItemView | null;
  readonly href: string | null;
  readonly onOpen: OpenHandler;
  readonly onDismiss?: StatusDismissHandler;
  readonly onDismissGone?: () => void;
  readonly laneFocus?: LaneFocus;
}

/** 항목 이름 「{상태}: {label}」(상태는 숨김 텍스트). */
function EntryTitle({ state, label }: { readonly state: ItemState; readonly label: string }) {
  return (
    <>
      <span className="visually-hidden">{`${STATUS_BOARD_COPY.state[state]}${STATUS_BOARD_COPY.stateSeparator}`}</span>
      <span className="status-row-label">{label}</span>
    </>
  );
}

/**
 * 단계 보기 항목 1개(요청 또는 레인). 목록 행(§2-24-3)과 같은 상호작용: stretched link(`<a>`는 상태 이름 + label만, `::after`가 항목 전체),
 * 번호 칩·「확인」은 링크 밖 형제(z-index 1). 링크 이름 = 「{상태}: {label}」, 설명(aria-describedby) = 메타 줄 + detail.
 */
function StageEntry({ botUserId, entryKey, kind, state, label, meta, item, href, onOpen, onDismiss, onDismissGone, laneFocus }: EntryProps) {
  const baseId = useId();
  const li = useRef<HTMLLIElement>(null);
  const dismissable = item?.dismiss === true && onDismiss !== undefined;
  const dismiss = useRowDismiss(onDismiss, dismissable, botUserId, entryKey, () => {
    // 404로 버튼이 사라지기 전: 버튼에 있던 포커스를 같은 항목 링크 → 번호 칩 → 상태판 h2로(STF3, body 금지).
    const el = li.current;
    const active = document.activeElement;
    if (el !== null && active instanceof HTMLElement && active.matches('.status-row-dismiss') && el.contains(active)) {
      const target = rowFocusTarget(el.parentElement ?? el, { botUserId, itemId: entryKey }) ?? el.closest('[data-status-board]')?.querySelector<HTMLElement>('h2');
      target?.focus({ preventScroll: true });
    }
    onDismissGone?.();
  });
  const withButton = dismissable && dismiss.state.kind !== 'gone';
  const focus = item !== null && isFocusableLane(item) ? laneFocus : undefined;
  const detail = item?.detail ?? '';
  const metaId = `${baseId}-meta`;
  const detailId = `${baseId}-detail`;
  const noteId = `${baseId}-note`;
  const describedBy = detail === '' ? metaId : `${metaId} ${detailId}`;
  const title = <EntryTitle state={state} label={label} />;
  return (
    <li ref={li} className={`status-stage-item is-${kind}`} data-status-item={entryKey} data-status-bot={botUserId} data-state={state}>
      <span className={`status-row-glyph is-${state}`}>
        <StateGlyph state={state} />
      </span>
      <span className="status-stage-main">
        {href === null ? (
          <span className="status-stage-title">{title}</span>
        ) : (
          <a
            className="status-row-link"
            href={href}
            aria-describedby={describedBy}
            onClick={(e) => {
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              onOpen(href, { botUserId, itemId: entryKey });
            }}
          >
            {title}
          </a>
        )}
        <span className="status-stage-sub">
          <span className="status-stage-meta" id={metaId}>
            {meta}
          </span>
          {item !== null && hasCopy(item) && <StatusRowCopyChip code={item.copy ?? ''} />}
        </span>
        {detail !== '' && (
          <span className="status-stage-detail" id={detailId} title={detail}>
            {detail}
          </span>
        )}
        {dismissable && <StatusRowNote id={noteId} state={dismiss.state} />}
      </span>
      {(withButton || focus !== undefined) && (
        <span className="status-stage-end">
          {focus !== undefined && (
            <StatusRowFocus label={label} state={focus.stateOf(botUserId, entryKey)} noteId={`${baseId}-focus`} onClick={() => focus.press(botUserId, entryKey)} />
          )}
          {withButton && <StatusRowDismissButton label={label} state={dismiss.state} noteId={noteId} onClick={dismiss.start} />}
        </span>
      )}
    </li>
  );
}

/** 「요청 미연결」 행 머리: 실제 항목이 아니라 텍스트만 — 링크·번호 칩·data-status-item(포커스 추적 키) 없음. */
function UnlinkedHead({ unlinked }: { readonly unlinked: StageUnlinked }) {
  const { state, lanes } = unlinked;
  return (
    <li className="status-stage-item is-request" data-state={state}>
      <span className={`status-row-glyph is-${state}`}>
        <StateGlyph state={state} />
      </span>
      <span className="status-stage-main">
        <span className="status-stage-title">
          <EntryTitle state={state} label={STATUS_BOARD_COPY.stageUnlinked} />
        </span>
        <span className="status-stage-sub">
          <span className="status-stage-meta">{STATUS_BOARD_COPY.stageLaneCount(lanes.length)}</span>
        </span>
      </span>
    </li>
  );
}

/** 칸 1개: 단계 이름(항상 DOM — 넓은 배치는 시각적으로만 숨김, 항목 칸은 aria-hidden) + 그 이름으로 labelled된 목록, 비면 「—」(is-empty — 쌓기 배치에서 칸째 숨김)·「레인 없음」. */
function StageCell({ stage, nameId, name, empty, children }: { readonly stage: 'intake' | 'run' | 'done' | 'fail'; readonly nameId: string; readonly name: string; readonly empty: string; readonly children: readonly ReactElement[] }) {
  const blank = children.length === 0 && empty === STATUS_BOARD_COPY.stageEmptyCell;
  return (
    <div className={`status-stage-cell is-${stage}${blank ? ' is-empty' : ''}`}>
      {/* 항목 칸은 ul이 aria-labelledby로 이 이름을 읽으므로 span은 접근 트리에서 뺀다(중복 낭독 0 — labelledby는 hidden 요소도 이름 계산). 빈 칸은 「—」·「레인 없음」 맥락으로 남긴다. */}
      <span className="status-stage-name" id={nameId} {...(children.length > 0 ? { 'aria-hidden': true } : {})}>
        {name}
      </span>
      {children.length > 0 ? (
        <ul className="status-stage-items" role="list" aria-labelledby={nameId}>
          {children}
        </ul>
      ) : (
        <p className="status-stage-none">{empty}</p>
      )}
    </div>
  );
}

/**
 * 진행 현황 「칸반」 보기(UI_STATES §2-24-23): 상태판 카드 안 요청 행(스윔레인)마다 요청 → 레인 → 완료 → 실패 칸, 레인 항목 = 카드. 요청 없는 레인은 마지막 「요청 미연결」 행.
 * 열 배치는 카드 container query(`stgstage`, < 44rem이면 1열 쌓기 + 칸마다 단계 이름, 빈 칸 숨김). 표(table) 아님 — 요청 li > 칸 ul.
 */
export function StatusStages({ board, clock, reachable, onOpen, onDismiss, onDismissGone, laneFocus }: StatusStagesProps) {
  const baseId = useId();
  const c = STATUS_BOARD_COPY;
  const { requests, unlinked } = groupStages(board.items);
  const shared = { botUserId: board.botUserId, onOpen, ...(onDismiss === undefined ? {} : { onDismiss }), ...(onDismissGone === undefined ? {} : { onDismissGone }), ...(laneFocus === undefined ? {} : { laneFocus }) };
  const lane = (l: StatusBoardItemView) => (
    <StageEntry key={l.id} {...shared} entryKey={l.id} kind="lane" state={l.state} label={l.label} meta={laneMeta(l, clock)} item={l} href={itemHref(l, reachable)} />
  );
  const requestHref = (r: StageRequest) => (r.item !== null ? itemHref(r.item, reachable) : itemHref({ id: r.key, state: r.state, group: '', label: '', link: r.link }, reachable));
  const row = (key: string, idKey: string, kind: StageRequest['kind'] | 'unlinked', head: ReactElement, r: StageLanes) => {
    const id = (stage: string) => `${baseId}-${idKey}-${stage}`;
    return (
      <li key={key} className="status-stage-row" data-stage-kind={kind}>
        <StageCell stage="intake" nameId={id('intake')} name={c.stageIntake} empty={c.stageEmptyCell}>
          {[head]}
        </StageCell>
        <StageCell stage="run" nameId={id('run')} name={c.stageRunning} empty={r.lanes.length === 0 ? c.stageNoLanes : c.stageEmptyCell}>
          {r.running.map(lane)}
        </StageCell>
        <StageCell stage="done" nameId={id('done')} name={c.stageDone} empty={c.stageEmptyCell}>
          {r.done.map(lane)}
        </StageCell>
        <StageCell stage="fail" nameId={id('fail')} name={c.stageFailed} empty={c.stageEmptyCell}>
          {r.failed.map(lane)}
        </StageCell>
      </li>
    );
  };
  const requestRow = (r: StageRequest, i: number) =>
    row(
      r.key,
      String(i),
      r.kind,
      <StageEntry
        key={r.key}
        {...shared}
        entryKey={r.key}
        kind="request"
        state={r.state}
        label={r.item?.label ?? c.stageClosedRequest}
        meta={requestMeta(r, clock)}
        item={r.item}
        href={requestHref(r)}
      />,
      r,
    );
  return (
    <div className="status-stage">
      {(requests.length > 0 || unlinked !== null) && (
        <>
          <div className="status-stage-head" aria-hidden="true">
            <span>{c.stageIntake}</span>
            <span>{c.stageRunning}</span>
            <span>{c.stageDone}</span>
            <span>{c.stageFailed}</span>
          </div>
          <ul className="status-stage-list" role="list">
            {requests.map(requestRow)}
            {unlinked !== null && row('unlinked', 'unlinked', 'unlinked', <UnlinkedHead key="unlinked" unlinked={unlinked} />, unlinked)}
          </ul>
        </>
      )}
    </div>
  );
}
