import { useId, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { SEARCH_DATE_PRESETS, type SearchDatePreset } from '../../../../../packages/shared/src/search.js';
import { RETRY_LABEL } from '../../ui/copy.js';
import { SEARCH_COPY } from './copy.js';
import type { SearchDateFilter } from './filters.js';

/** 찾기 목록 옵션(§2-23-17 대화·작성자). id null = 「모든 …」(해제). */
export interface FilterOption {
  readonly id: string | null;
  readonly label: string;
  /** 찾기 비교 대상(대화는 `#이름`도). */
  readonly match: readonly string[];
  readonly glyph?: ReactNode;
  readonly tail?: ReactNode;
}

export interface ListPopoverProps {
  readonly title: string;
  readonly placeholder: string;
  readonly noMatch: string;
  readonly options: readonly FilterOption[];
  readonly selected: string | null;
  /** 작성자 목록 로딩·실패(§2-23-19). 옵션 아래에 그린다. */
  readonly status?: 'loading' | 'failed' | 'ready';
  readonly onRetry?: () => void;
  readonly onPick: (id: string | null) => void;
  /** 429 대기 중 선택 불가(`aria-disabled` — 고르기는 부모가 막고 안내한다). */
  readonly disabled?: boolean;
}

/** IME 조합 중 키는 IME 몫(§2-23-2 규칙 1). */
const composing = (e: KeyboardEvent): boolean => e.nativeEvent.isComposing || e.keyCode === 229 || e.key === 'Process';

/** 대화·작성자 팝오버 본문: 찾기 combobox + 단일 선택 listbox(APG combobox, ★D18). 첫 옵션(해제)은 찾기와 무관하게 남는다. */
export function ListPopover({ title, placeholder, noMatch, options, selected, status = 'ready', onRetry, onPick, disabled = false }: ListPopoverProps) {
  const [query, setQuery] = useState('');
  const listId = useId();
  const q = query.trim().toLocaleLowerCase();
  const [first, ...rest] = options;
  const matched = q === '' ? rest : rest.filter((o) => o.match.some((m) => m.toLocaleLowerCase().includes(q)));
  const shown = first === undefined || (q !== '' && matched.length === 0) ? matched : [first, ...matched];
  const [active, setActive] = useState(() => Math.max(0, shown.findIndex((o) => o.id === selected)));
  const current = Math.min(active, shown.length - 1);
  const optionId = (i: number) => `${listId}-${i}`;

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (composing(e)) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(e.key === 'ArrowDown' ? Math.min(current + 1, shown.length - 1) : Math.max(current - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const picked = shown[current];
      if (picked !== undefined) onPick(picked.id);
    }
  };
  return (
    <>
      <input
        className="search-filter-find"
        type="text"
        role="combobox"
        aria-label={placeholder}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        aria-autocomplete="list"
        aria-expanded="true"
        aria-controls={listId}
        {...(shown.length > 0 && current >= 0 ? { 'aria-activedescendant': optionId(current) } : {})}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      {shown.length === 0 ? (
        <p className="search-filter-note" role="status">
          {noMatch}
        </p>
      ) : (
        <ul id={listId} role="listbox" aria-label={title} className="search-filter-list">
          {shown.map((o, i) => (
            <li
              key={o.id ?? ''}
              id={optionId(i)}
              role="option"
              aria-selected={o.id === selected}
              {...(disabled ? { 'aria-disabled': true } : {})}
              data-active={i === current ? 'true' : 'false'}
              className="search-filter-option"
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(o.id)}
            >
              <span className="search-glyph" aria-hidden="true">
                {o.glyph}
              </span>
              <span className="search-filter-option-label">{o.label}</span>
              {o.tail}
            </li>
          ))}
        </ul>
      )}
      {status === 'loading' && (
        <div role="status" className="search-filter-loading">
          {[0, 1, 2].map((i) => (
            <span key={i} className="skeleton search-filter-skeleton" aria-hidden="true" />
          ))}
        </div>
      )}
      {status === 'failed' && (
        <div role="status" className="search-filter-note">
          <p>{SEARCH_COPY.listFailed}</p>
          <button type="button" className="btn btn-secondary" onClick={onRetry}>
            {RETRY_LABEL}
          </button>
        </div>
      )}
    </>
  );
}

type DateChoice = SearchDatePreset | 'custom';
const PRESET_COPY: Readonly<Record<SearchDatePreset, string>> = Object.freeze({ today: SEARCH_COPY.today, last7: SEARCH_COPY.last7, last30: SEARCH_COPY.last30 });
export const presetLabel = (p: SearchDatePreset): string => PRESET_COPY[p];

export interface DatePopoverProps {
  readonly value: SearchDateFilter | null;
  readonly onApply: (value: SearchDateFilter) => void;
  /** 429 대기 중 「적용」 불가(`aria-disabled`). */
  readonly disabled?: boolean;
}

/** 날짜 팝오버(§2-23-17): radiogroup 4행 — 화살표는 선택만, 확정은 「적용」·라디오 Enter. 직접 지정 오류는 요청 0. */
export function DatePopover({ value, onApply, disabled = false }: DatePopoverProps) {
  const [choice, setChoice] = useState<DateChoice>(value === null ? 'today' : 'preset' in value ? value.preset : 'custom');
  const [after, setAfter] = useState(value !== null && !('preset' in value) ? (value.after ?? '') : '');
  const [before, setBefore] = useState(value !== null && !('preset' in value) ? (value.before ?? '') : '');
  const [error, setError] = useState<string | null>(null);
  const name = useId();
  const errId = useId();
  const apply = () => {
    if (choice !== 'custom') {
      onApply({ preset: choice });
      return;
    }
    if (after === '' && before === '') return setError(SEARCH_COPY.dateRequired);
    if (after !== '' && before !== '' && after > before) return setError(SEARCH_COPY.dateOrder);
    onApply({ after: after === '' ? null : after, before: before === '' ? null : before });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    apply();
  };
  const described = error === null ? {} : { 'aria-describedby': errId, 'aria-invalid': true };
  return (
    <form className="search-filter-date" onSubmit={submit} noValidate>
      <div
        role="radiogroup"
        aria-label={SEARCH_COPY.pickDate}
        className="search-filter-radios"
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement) || e.target.type !== 'radio') return;
          e.preventDefault();
          apply();
        }}
      >
        {[...SEARCH_DATE_PRESETS, 'custom' as const].map((c) => (
          <label key={c} className="search-filter-radio">
            <input
              type="radio"
              name={name}
              value={c}
              checked={choice === c}
              onChange={() => {
                setChoice(c);
                setError(null);
              }}
            />
            {c === 'custom' ? SEARCH_COPY.custom : presetLabel(c)}
          </label>
        ))}
      </div>
      {choice === 'custom' && (
        <div className="search-filter-range">
          <label className="search-filter-field">
            {SEARCH_COPY.startDate}
            <input type="date" value={after} onChange={(e) => (setAfter(e.target.value), setError(null))} {...described} />
          </label>
          <label className="search-filter-field">
            {SEARCH_COPY.endDate}
            <input type="date" value={before} onChange={(e) => (setBefore(e.target.value), setError(null))} {...described} />
          </label>
        </div>
      )}
      {error !== null && (
        <p id={errId} className="search-filter-error">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary search-filter-apply" {...(disabled ? { 'aria-disabled': true } : {})}>
        {SEARCH_COPY.apply}
      </button>
    </form>
  );
}
