import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { ActionResult, Member, SearchAuthorFn, Space } from '../../data';
import { createLatestRequests } from '../../data/latest-request.js';
import { BotBadge } from '../../ui/BotBadge.js';
import { AUTHOR_NAME_COPY } from '../../ui/copy.js';
import { ChevronRightIcon, HashIcon, PlusIcon } from '../sidebar';
import { SEARCH_COPY } from './copy.js';
import { EMPTY_SEARCH_FILTERS, hasSearchFilters, type SearchDateFilter, type SearchFilters as Filters } from './filters.js';
import { DatePopover, ListPopover, presetLabel, type FilterOption } from './FilterPopover.js';

type FilterKey = 'conversation' | 'author' | 'date';
const KEYS: readonly FilterKey[] = ['conversation', 'author', 'date'];
const LABEL: Readonly<Record<FilterKey, string>> = Object.freeze({ conversation: SEARCH_COPY.filterConversation, author: SEARCH_COPY.filterAuthor, date: SEARCH_COPY.filterDate });
const TITLE: Readonly<Record<FilterKey, string>> = Object.freeze({ conversation: SEARCH_COPY.pickConversation, author: SEARCH_COPY.pickAuthor, date: SEARCH_COPY.pickDate });
const OFFSET_MS = 9 * 3_600_000;

export interface SearchFilterSources {
  /** 사이드바 표시 순서 공간(나간 대화 제외). */
  readonly spaces: readonly Space[];
  readonly titleOf: (space: Space) => string;
  readonly me?: { readonly id: string; readonly displayName: string };
  readonly listMembers?: () => Promise<ActionResult<readonly Member[]>>;
  /** 현재 결과에 나온 작성자(이름 캐시, §2-23-15 — 비활성 포함). */
  readonly hitAuthors: readonly string[];
  readonly authorOf: SearchAuthorFn;
}

export interface SearchFiltersProps extends SearchFilterSources {
  readonly value: Filters;
  readonly onChange: (next: Filters) => void;
  /** 429 대기 중(첫 페이지·「더 보기」 모두, ★수정안 ②): 대기 문장(G-235)을 만든다. 있으면 필터 변경 불가 — 칩·×·「필터 모두 지우기」·팝오버 선택이 `aria-disabled`. */
  readonly blockedNotice?: (() => string) | null;
}

/** 「12월 1일」(올해가 아니면 「2025년 12월 1일」) — KST 달력 날짜 문자열을 그대로 읽는다(기기 시간대 무관). */
function dayLabel(date: string, nowMs: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const thisYear = Number(new Date(nowMs + OFFSET_MS).toISOString().slice(0, 4));
  return `${y === thisYear ? '' : `${y}년 `}${m}월 ${d}일`;
}

export function dateValueLabel(v: SearchDateFilter, nowMs: number = Date.now()): string {
  if ('preset' in v) return presetLabel(v.preset);
  if (v.after !== null && v.before !== null) return SEARCH_COPY.rangeLabel(dayLabel(v.after, nowMs), dayLabel(v.before, nowMs));
  return v.after !== null ? SEARCH_COPY.fromLabel(dayLabel(v.after, nowMs)) : SEARCH_COPY.untilLabel(dayLabel(v.before ?? '', nowMs));
}

export interface ChipLabelContext {
  readonly spaces: readonly Space[];
  readonly titleOf: (space: Space) => string;
  readonly me?: { readonly id: string; readonly displayName: string };
  readonly authorOf: SearchAuthorFn;
  readonly members?: readonly Member[];
}

/** 칩 값 라벨(없으면 null) — 사라진 대화 G-231, 모르는 작성자 G-51. */
export function chipValue(key: FilterKey, value: Filters, ctx: ChipLabelContext): string | null {
  if (key === 'conversation') {
    if (value.conversationId === null) return null;
    const s = ctx.spaces.find((x) => x.id === value.conversationId);
    return s === undefined ? SEARCH_COPY.unknownConversation : ctx.titleOf(s);
  }
  if (key === 'author') {
    const id = value.authorId;
    if (id === null) return null;
    if (ctx.me !== undefined && id === ctx.me.id) return ctx.me.displayName;
    return ctx.members?.find((m) => m.id === id)?.displayName ?? (ctx.authorOf(id).name || AUTHOR_NAME_COPY.unknown);
  }
  return value.date === null ? null : dateValueLabel(value.date);
}

/** 활성 칩 라벨 「대화: #이름」 목록(G-248 `{filters}`). */
export const activeChipLabels = (value: Filters, ctx: ChipLabelContext): string[] =>
  KEYS.flatMap((key) => {
    const v = chipValue(key, value, ctx);
    return v === null ? [] : [SEARCH_COPY.chipActive(LABEL[key], v)];
  });

type MembersState = { readonly status: 'idle' | 'loading' | 'failed' } | { readonly status: 'ready'; readonly members: readonly Member[] };

/** CMP-44 2단계 필터 줄(§2-23-17): 칩 3(단일 선택) + 활성 칩 해제 + 「필터 모두 지우기」 + 비모달 팝오버 하나. */
export function SearchFilters({ value, onChange, spaces, titleOf, me, listMembers, hitAuthors, authorOf, blockedNotice = null }: SearchFiltersProps) {
  const [open, setOpen] = useState<FilterKey | null>(null);
  const blocked = blockedNotice !== null;
  /** 막힌 동작을 처음 시도할 때 대기 문장을 칩 줄 live region에 1회 채운다(차단 시작 때 채우면 「더 보기」 쪽 status와 겹쳐 두 번 읽힘). */
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!blocked) setNotice('');
  }, [blocked]);
  const refuse = () => {
    if (blockedNotice !== null && notice === '') setNotice(blockedNotice());
  };
  const disabledAttr = blocked ? { 'aria-disabled': true } : {};
  const [members, setMembers] = useState<MembersState>({ status: 'idle' });
  const [focusKey, setFocusKey] = useState<{ key: FilterKey; tick: number } | null>(null);
  const triggers = useRef(new Map<FilterKey, HTMLButtonElement>());
  const slot = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const popId = useId();

  const [membersRequest] = useState(() => createLatestRequests<'members'>());
  const loadMembers = () => {
    if (listMembers === undefined) return;
    const req = membersRequest.start('members');
    setMembers({ status: 'loading' });
    void listMembers().then((r) => req.settle(() => setMembers(r.ok ? { status: 'ready', members: r.value } : { status: 'failed' })));
  };
  const focusChip = (key: FilterKey) => setFocusKey((f) => ({ key, tick: (f?.tick ?? 0) + 1 }));
  useLayoutEffect(() => {
    if (focusKey !== null) triggers.current.get(focusKey.key)?.focus();
  }, [focusKey]);

  // 팝오버 자리(wide): 칩 아래, 열 오른쪽 끝을 넘으면 오른쪽 끝을 열에 붙인다. compact는 CSS가 흐름 블록으로 바꾼다.
  useLayoutEffect(() => {
    const box = pop.current;
    const chip = open === null ? null : triggers.current.get(open)?.parentElement;
    if (box === null || chip === null || chip === undefined || slot.current === null) return;
    const s = slot.current.getBoundingClientRect();
    const c = chip.getBoundingClientRect();
    box.style.insetBlockStart = `${c.bottom - s.top}px`;
    box.style.insetInlineStart = `${Math.max(0, Math.min(c.left - s.left, s.width - box.offsetWidth))}px`;
  }, [open]);

  useEffect(() => {
    if (open === null) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!(slot.current?.contains(t) ?? false)) setOpen(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const openPop = (key: FilterKey) => {
    if (blocked) return refuse();
    setOpen(key);
    if (key === 'author' && (members.status === 'idle' || members.status === 'failed')) loadMembers();
  };
  const close = (refocus: boolean) => {
    const key = open;
    setOpen(null);
    if (refocus && key !== null) focusChip(key);
  };

  // 계정 전환(me.id 바뀜): 다시 마운트하지 않고 작성자 목록만 비운다 — 칩 노드가 남아 포커스가 BODY로 빠지지 않는다(REVIEW 3-14).
  const meId = me?.id;
  const accountOf = useRef(meId);
  useEffect(() => {
    if (accountOf.current === meId) return;
    accountOf.current = meId;
    membersRequest.abortAll();
    setMembers({ status: 'idle' });
    if (open === 'author') close(pop.current?.contains(document.activeElement) ?? false);
  });
  const commit = (key: FilterKey, next: Filters) => {
    if (blocked) return refuse();
    setOpen(null);
    focusChip(key);
    onChange(next);
  };

  const memberList = members.status === 'ready' ? members.members : [];
  const ctx: ChipLabelContext = { spaces, titleOf, authorOf, members: memberList, ...(me === undefined ? {} : { me }) };
  const valueLabel = (key: FilterKey): string | null => chipValue(key, value, ctx);

  const conversationOptions = (): FilterOption[] => [
    { id: null, label: SEARCH_COPY.anyConversation, match: [] },
    ...spaces.map((s) => ({
      id: s.id,
      label: s.name,
      match: [s.name, titleOf(s)],
      glyph: s.kind === 'channel' ? <HashIcon /> : null,
      tail: <span className="search-option-kind">{s.kind === 'channel' ? SEARCH_COPY.channelKind : SEARCH_COPY.dmKind}</span>,
    })),
  ];
  const authorOptions = (): FilterOption[] => {
    const active = new Set(memberList.map((m) => m.id));
    const people = new Map<string, FilterOption>();
    for (const m of memberList) {
      if (m.id !== me?.id) people.set(m.id, { id: m.id, label: m.displayName, match: [m.displayName], ...(m.kind === 'bot' ? { tail: <BotBadge /> } : {}) });
    }
    for (const id of hitAuthors) {
      const known = authorOf(id);
      if (id === me?.id || people.has(id) || known.name === '') continue;
      const inactive = members.status === 'ready' && !active.has(id);
      const tail = known.bot ? <BotBadge /> : inactive ? <span className="search-option-kind">{AUTHOR_NAME_COPY.inactiveSuffix}</span> : undefined;
      people.set(id, { id, label: known.name, match: [known.name], ...(tail === undefined ? {} : { tail }) });
    }
    const sorted = [...people.values()].sort((a, b) => a.label.localeCompare(b.label, 'ko'));
    return [
      { id: null, label: SEARCH_COPY.anyAuthor, match: [] },
      ...(me === undefined ? [] : [{ id: me.id, label: SEARCH_COPY.me(me.displayName), match: [me.displayName] }]),
      ...sorted,
    ];
  };

  const onTriggerKey = (key: FilterKey) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowDown') return;
    e.preventDefault();
    openPop(key);
  };
  const onPopKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close(true);
  };

  const popover = open !== null && (
    <div
      ref={pop}
      id={popId}
      role="dialog"
      aria-label={TITLE[open]}
      className="search-filter-pop"
      data-filter={open}
      onKeyDown={onPopKey}
      onBlur={(e) => {
        const next = e.relatedTarget;
        if (next instanceof Node && !e.currentTarget.contains(next)) setOpen(null);
      }}
    >
      {open === 'conversation' && (
        <ListPopover
          title={TITLE.conversation}
          placeholder={SEARCH_COPY.findConversation}
          noMatch={SEARCH_COPY.noConversation}
          options={conversationOptions()}
          selected={value.conversationId}
          disabled={blocked}
          onPick={(conversationId) => commit('conversation', { ...value, conversationId })}
        />
      )}
      {open === 'author' && (
        <ListPopover
          title={TITLE.author}
          placeholder={SEARCH_COPY.findPerson}
          noMatch={SEARCH_COPY.noPerson}
          options={authorOptions()}
          selected={value.authorId}
          status={members.status === 'ready' || listMembers === undefined ? 'ready' : members.status === 'failed' ? 'failed' : 'loading'}
          disabled={blocked}
          onRetry={loadMembers}
          onPick={(authorId) => commit('author', { ...value, authorId })}
        />
      )}
      {open === 'date' && <DatePopover value={value.date} disabled={blocked} onApply={(date) => commit('date', { ...value, date })} />}
    </div>
  );

  // 팝오버가 열리면 찾기 입력(대화·작성자) 또는 선택된 라디오(날짜)로 포커스(SF12).
  useLayoutEffect(() => {
    if (open === null) return;
    const box = pop.current;
    (box?.querySelector<HTMLElement>('input.search-filter-find') ?? box?.querySelector<HTMLElement>('input[type="radio"]:checked'))?.focus();
  }, [open]);

  return (
    <div ref={slot} className="search-filter-slot" data-slot="filters">
      <div role="group" aria-label={SEARCH_COPY.filterGroup} className="search-filter-chips">
        {KEYS.map((key) => {
          const v = valueLabel(key);
          return (
            <span key={key} className="search-filter-chip" data-active={v === null ? 'false' : 'true'} {...(blocked ? { 'data-disabled': 'true' } : {})}>
              <button
                ref={(el) => {
                  if (el === null) triggers.current.delete(key);
                  else triggers.current.set(key, el);
                }}
                type="button"
                className="search-filter-trigger"
                aria-haspopup="dialog"
                aria-expanded={open === key}
                {...disabledAttr}
                {...(open === key ? { 'aria-controls': popId } : {})}
                {...(v === null ? {} : { title: SEARCH_COPY.chipActive(LABEL[key], v) })}
                onClick={() => (open === key ? close(false) : openPop(key))}
                onKeyDown={onTriggerKey(key)}
              >
                {v === null ? (
                  <>
                    {LABEL[key]}
                    <span className="search-filter-chevron" aria-hidden="true">
                      <ChevronRightIcon />
                    </span>
                  </>
                ) : (
                  <>
                    {LABEL[key]}: <span className="search-filter-value">{v}</span>
                  </>
                )}
              </button>
              {v !== null && (
                <button
                  type="button"
                  className="search-filter-clear"
                  aria-label={SEARCH_COPY.chipRemove(LABEL[key])}
                  {...disabledAttr}
                  onClick={() => {
                    if (blocked) return refuse();
                    setOpen(null);
                    focusChip(key);
                    onChange(key === 'conversation' ? { ...value, conversationId: null } : key === 'author' ? { ...value, authorId: null } : { ...value, date: null });
                  }}
                >
                  <span className="search-filter-x" aria-hidden="true">
                    <PlusIcon />
                  </span>
                </button>
              )}
            </span>
          );
        })}
        {hasSearchFilters(value) && (
          <button
            type="button"
            className="search-filter-clear-all"
            {...disabledAttr}
            onClick={() => {
              if (blocked) return refuse();
              setOpen(null);
              focusChip('conversation');
              onChange(EMPTY_SEARCH_FILTERS);
            }}
          >
            {SEARCH_COPY.clearAll}
          </button>
        )}
      </div>
      <p className="visually-hidden" aria-live="polite">
        {blocked ? notice : ''}
      </p>
      {popover}
    </div>
  );
}
