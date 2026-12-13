import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import type { Space } from '../../data';
import { ClockIcon } from '../../ui/icons.js';
import { HashIcon, PlusIcon, SearchIcon } from '../sidebar';
import { normalizeSearchQuery, SEARCH_QUERY_MAX } from '../../../../../packages/shared/src/search.js';
import { SEARCH_COPY } from './copy.js';
import type { SearchSession } from './session.js';
import './search.css';

/** 확정 Enter 창(D §7-4 순위 2) — 작성기와 같은 제안값. */
const JUST_COMPOSED_WINDOW_MS = 100;
/** 대화 제안 최대 개수(§2-23-2). */
export const SEARCH_SUGGESTIONS_MAX = 5;

/** IME 조합 중 Enter·화살표는 IME가 먼저(D §7-4 순위 1). */
function composing(e: KeyboardEvent, active: boolean): boolean {
  return active || e.nativeEvent.isComposing || e.keyCode === 229 || e.key === 'Process';
}

/** 조합 상태와 확정 Enter 창(`compositionend` → 다음 `keyup` 또는 100ms). Composer와 같은 규칙(옛 전환기에서 이동, 동작 변경 0). */
function useImeWindow() {
  const active = useRef(false);
  const justComposed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const end = () => {
    justComposed.current = false;
    clearTimeout(timer.current);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    active,
    justComposed,
    handlers: {
      onCompositionStart: () => {
        active.current = true;
        end();
      },
      onCompositionEnd: () => {
        active.current = false;
        justComposed.current = true;
        clearTimeout(timer.current);
        timer.current = setTimeout(end, JUST_COMPOSED_WINDOW_MS);
      },
      onKeyUp: end,
    },
  };
}

/** 입력이 이름(또는 `#이름`)에 들어 있는 공간 — 대소문자 무시, 목록 순서 유지(옛 전환기에서 이동, 동작 변경 0). */
export function matchSpaces(spaces: readonly Space[], titleOf: (space: Space) => string, query: string): readonly Space[] {
  const q = query.trim().toLocaleLowerCase();
  if (q === '') return spaces;
  return spaces.filter((s) => s.name.toLocaleLowerCase().includes(q) || titleOf(s).toLocaleLowerCase().includes(q));
}

export interface SearchBoxProps {
  readonly session: SearchSession;
  /** 사이드바 표시 순서(폴더 → 채널 → 대화)의 공간. */
  readonly spaces: readonly Space[];
  readonly titleOf: (space: Space) => string;
  /** 옵션 0(검색 실행). 정규화·trim한 검색어. */
  readonly onSearch: (q: string) => void;
  /** 대화 제안 선택(F4 — 셸이 작성기로 포커스). */
  readonly onPickSpace: (conversationId: string) => void;
  /** 입력 행 왼쪽(compact 「뒤로」, §2-23-3 구성 1). 드롭다운은 이 행 아래 블록이다. */
  readonly lead?: ReactNode;
}

/** CMP-44 SearchBox — 검색 페이지 머리 입력 combobox + 드롭다운(APG combobox 목록 자동완성, §2-23-1·2). 입력만으로는 서버 요청 0(★D10). */
export function SearchBox({ session, spaces, titleOf, onSearch, onPickSpace, lead }: SearchBoxProps) {
  const draft = useSyncExternalStore(session.subscribe, () => session.get().draft, () => session.get().draft);
  const recent = useSyncExternalStore(session.subscribe, () => session.get().recent, () => session.get().recent);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(0);
  /** 최근 검색 활성 옵션(-1 = 없음 — 빈 입력 Enter는 동작 0, §2-23-18). */
  const [recentActive, setRecentActive] = useState(-1);
  const listId = useId();
  const hintId = useId();
  const list = useRef<HTMLUListElement>(null);
  const ime = useImeWindow();
  const q = normalizeSearchQuery(draft);
  // 빈 입력 + 최근 ≥ 1이면 「최근 검색」(★D22), 아니면 1단계: 포커스 + 빈 아닌 검색어(QA D3 — compact도 blur·결과 복귀 때 닫힘).
  const recentMode = q === '' && recent.length > 0;
  const open = focused && !dismissed && (q !== '' || recentMode);
  const currentRecent = Math.min(recentActive, recent.length - 1);
  const recentId = (i: number) => `${listId}-r${i}`;
  const suggestions = q === '' ? [] : matchSpaces(spaces, titleOf, q).slice(0, SEARCH_SUGGESTIONS_MAX);
  const count = 1 + suggestions.length;
  const current = Math.min(active, count - 1);
  const tooLong = q.length > SEARCH_QUERY_MAX;
  const optionId = (i: number) => `${listId}-${i}`;
  const activeOption = !open ? null : recentMode ? (currentRecent >= 0 ? recentId(currentRecent) : null) : optionId(current);
  useEffect(() => {
    if (activeOption === null) return;
    list.current?.querySelector<HTMLElement>(`[id="${activeOption}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeOption, q]);

  const choose = (index: number) => {
    if (index === 0) {
      if (q === '' || tooLong) return;
      setDismissed(true);
      onSearch(q);
      return;
    }
    const picked = suggestions[index - 1];
    if (picked === undefined) return;
    session.setDraft('');
    setActive(0);
    onPickSpace(picked.id);
  };

  const runRecent = (item: string) => {
    session.setDraft(item);
    setDismissed(true);
    setRecentActive(-1);
    onSearch(item);
  };
  /** 최근 항목 삭제(SF19): 활성은 다음 항목(없으면 이전), 포커스 입력 유지, 요청 0. */
  const removeRecent = (index: number) => {
    const item = recent[index];
    if (item === undefined) return;
    session.removeRecent(item);
    if (recentActive >= 0) setRecentActive(Math.min(index, recent.length - 2));
  };
  const onRecentKey = (e: KeyboardEvent<HTMLInputElement>): boolean => {
    if (!open || !recentMode) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setRecentActive(e.key === 'ArrowDown' ? Math.min(currentRecent + 1, recent.length - 1) : Math.max(currentRecent - 1, -1));
      return true;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const item = recent[currentRecent];
      if (item !== undefined) runRecent(item);
      return true;
    }
    if (e.key === 'Delete' && currentRecent >= 0) {
      e.preventDefault();
      removeRecent(currentRecent);
      return true;
    }
    return false;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // 조합 중 키는 IME 몫 — 자체 키 처리보다 먼저(SEARCH-AC-11).
    if (composing(e, ime.active.current)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter' && ime.justComposed.current) {
      e.preventDefault();
      ime.justComposed.current = false;
      return;
    }
    if (onRecentKey(e)) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        if (e.key === 'ArrowDown' && (q !== '' || recent.length > 0)) {
          setDismissed(false);
          setActive(0);
          setRecentActive(-1);
        }
        return;
      }
      setActive(e.key === 'ArrowDown' ? Math.min(current + 1, count - 1) : Math.max(current - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(open ? current : 0);
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setDismissed(true);
      } else if (draft !== '') {
        e.preventDefault();
        e.stopPropagation();
        session.setDraft('');
      }
    }
  };

  const recentDropdown = open && recentMode && (
    <ul ref={list} id={listId} role="listbox" aria-label={SEARCH_COPY.listboxLabel} className="search-dropdown search-recent">
      <li role="presentation" className="search-group-label">
        {SEARCH_COPY.recentGroup}
      </li>
      {recent.map((item, i) => (
        <li
          key={item}
          id={recentId(i)}
          role="option"
          aria-selected={currentRecent === i}
          aria-label={SEARCH_COPY.recentOption(item)}
          aria-describedby={hintId}
          className="search-option search-recent-option"
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => runRecent(item)}
        >
          <span className="search-option-row">
            <span className="search-glyph" aria-hidden="true">
              <ClockIcon />
            </span>
            <span className="search-option-label">{item}</span>
            <span
              className="search-recent-remove"
              aria-hidden="true"
              title={SEARCH_COPY.recentRemove}
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                removeRecent(i);
              }}
            >
              <PlusIcon />
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
  const dropdown = open && !recentMode && (
    <ul ref={list} id={listId} role="listbox" aria-label={SEARCH_COPY.listboxLabel} className="search-dropdown">
      <li
        id={optionId(0)}
        role="option"
        aria-selected={current === 0}
        {...(tooLong ? { 'aria-disabled': true } : {})}
        className="search-option search-option-results"
        onPointerDown={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => choose(0)}
      >
        <span className="search-option-row">
          <span className="search-glyph" aria-hidden="true">
            <SearchIcon />
          </span>
          <span className="search-option-label">{SEARCH_COPY.showResults(q)}</span>
          <span className="search-enter" aria-hidden="true">
            {SEARCH_COPY.enterHint}
          </span>
        </span>
        {tooLong && <span className="search-too-long">{SEARCH_COPY.tooLong()}</span>}
      </li>
      {suggestions.length > 0 && (
        <li role="presentation" className="search-group-label">
          {SEARCH_COPY.suggestionsGroup}
        </li>
      )}
      {suggestions.map((space, i) => (
        <li
          key={space.id}
          id={optionId(i + 1)}
          role="option"
          aria-selected={current === i + 1}
          className="search-option"
          data-unread={space.unreadCount > 0 ? 'true' : 'false'}
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => choose(i + 1)}
        >
          <span className="search-option-row">
            <span className="search-glyph" aria-hidden="true">
              {space.kind === 'channel' ? <HashIcon /> : null}
            </span>
            <span className="search-option-label">{space.name}</span>
            <span className="search-option-kind">{space.kind === 'channel' ? SEARCH_COPY.channelKind : SEARCH_COPY.dmKind}</span>
          </span>
        </li>
      ))}
    </ul>
  );
  // 드롭다운은 입력 행 다음 블록(wide: 입력 폭 absolute, compact: 흐름 — §2-23-2). landmark = role="search"(Baseline 폴백).
  return (
    <div role="search" className="search-field">
      <div className="search-field-row">
        {lead}
        <div className="search-box">
          <span className="search-glyph" aria-hidden="true">
            <SearchIcon />
          </span>
          <input
            className="search-input"
            type="search"
            role="combobox"
            aria-label={SEARCH_COPY.inputLabel}
            placeholder={SEARCH_COPY.placeholder}
            autoComplete="off"
            enterKeyHint="search"
            spellCheck={false}
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={listId}
            aria-keyshortcuts="Control+K Meta+K"
            {...(activeOption === null ? {} : { 'aria-activedescendant': activeOption })}
            value={draft}
            onChange={(e) => {
              session.setDraft(e.target.value);
              setDismissed(false);
              setActive(0);
              setRecentActive(-1);
            }}
            onFocus={() => {
              setFocused(true);
              setDismissed(false);
              setRecentActive(-1);
            }}
            onBlur={() => setFocused(false)}
            onKeyDown={onKeyDown}
            {...ime.handlers}
          />
        </div>
      </div>
      {dropdown}
      {recentDropdown}
      <span id={hintId} hidden>
        {SEARCH_COPY.recentDeleteHint}
      </span>
    </div>
  );
}
